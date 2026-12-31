/**
 * J.A.S.P.E.R. – Daily Rotating Password System via ntfy
 *
 * Security guarantees:
 *   - CSPRNG password generation via crypto.randomInt() (16–24 chars, all 4 character classes)
 *   - Salted scrypt password hashing (64-byte derived key, 16-byte random salt, timingSafeEqual)
 *   - Plaintext passwords are NEVER written to disk, logs, or API responses
 *   - Authenticated HTTPS ntfy delivery using server env vars ONLY (never exposed to frontend)
 *   - Existing password is NEVER invalidated unless the new password is generated, hashed,
 *     persisted safely, and delivered via ntfy (prevents lockout)
 *   - Expired password hashes are retained for explicit rejection & non-reuse enforcement
 *   - In-process lock + persisted rotation timestamp prevent duplicate rotations across restarts
 */

'use strict';

const crypto = require('crypto');
const https = require('https');
const { URL } = require('url');
const { readJson, writeJsonAtomic } = require('./os4/storage');

const STATE_FILE = 'daily_password_state.json';
const MAX_HISTORY_HASHES = 30;
const CHECK_INTERVAL_MS = 60 * 1000;
const RETRY_BACKOFF_MS = 5 * 60 * 1000; // 5 minutes between background delivery retries
const MAX_RETRY_ATTEMPTS = 5;

const UPPER_FULL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const LOWER_FULL = 'abcdefghijklmnopqrstuvwxyz';
const DIGITS = '0123456789';
const SPECIAL = '!@#$%^&*()-_=+[]{}.,?';
const ALL_CHARS = UPPER_FULL + LOWER_FULL + DIGITS + SPECIAL;

let rotationLock = false;
let schedulerTimer = null;

function sanitizeError(errMsg, secrets = []) {
  let out = String(errMsg || 'Unknown error');
  for (const s of secrets) {
    if (s && typeof s === 'string' && s.length >= 4) {
      out = out.split(s).join('***');
    }
  }
  return out
    .replace(/tk_[A-Za-z0-9_-]+/g, '***')
    .replace(/Bearer\s+\S+/gi, 'Bearer ***')
    .slice(0, 180);
}

function clampLength(val) {
  const n = Math.round(Number(val) || 20);
  return Math.min(24, Math.max(16, n));
}

function validateResetTime(val) {
  const s = String(val || '06:00').trim();
  const m = s.match(/^([01]\d|2[0-3]):([0-5]\d)$/);
  return m ? s : '06:00';
}

function validateTimezone(tz) {
  const fallback = 'Asia/Kolkata';
  if (!tz || typeof tz !== 'string') return fallback;
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz.trim() });
    return tz.trim();
  } catch {
    return fallback;
  }
}

function getDatePartsInTz(date, timeZone) {
  const dtf = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false
  });
  const parts = {};
  for (const p of dtf.formatToParts(date)) {
    parts[p.type] = p.value;
  }
  const hour = parts.hour === '24' ? 0 : Number(parts.hour);
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour,
    minute: Number(parts.minute),
    second: Number(parts.second),
    dateKey: `${parts.year}-${parts.month}-${parts.day}`
  };
}

/**
 * Compute the next scheduled UTC ISO timestamp matching resetTime (HH:MM) in timezone.
 */
function computeNextRotationIso(resetTime, timeZone, fromDate = new Date()) {
  const [targetH, targetM] = validateResetTime(resetTime).split(':').map(Number);
  const nowParts = getDatePartsInTz(fromDate, timeZone);

  // Estimate UTC offset at fromDate by comparing formatted wall-clock vs UTC
  const wallAsUtcMs = Date.UTC(nowParts.year, nowParts.month - 1, nowParts.day, nowParts.hour, nowParts.minute, nowParts.second);
  const offsetMs = wallAsUtcMs - fromDate.getTime();

  let targetDayOffset = 0;
  if (nowParts.hour > targetH || (nowParts.hour === targetH && nowParts.minute >= targetM)) {
    targetDayOffset = 1;
  }

  const candidateWallUtcMs = Date.UTC(nowParts.year, nowParts.month - 1, nowParts.day + targetDayOffset, targetH, targetM, 0);
  let targetUtcMs = candidateWallUtcMs - offsetMs;

  // Guard against DST edge cases returning a timestamp in the past
  if (targetUtcMs <= fromDate.getTime()) {
    targetUtcMs += 24 * 60 * 60 * 1000;
  }
  return new Date(targetUtcMs).toISOString();
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('base64');
  const derived = crypto.scryptSync(String(password), Buffer.from(salt, 'base64'), 64).toString('base64');
  return { alg: 'scrypt', salt, hash: derived };
}

function verifyPasswordHash(password, record) {
  if (!password || !record || record.alg !== 'scrypt' || !record.salt || !record.hash) {
    return false;
  }
  try {
    const expected = Buffer.from(record.hash, 'base64');
    const actual = crypto.scryptSync(String(password), Buffer.from(record.salt, 'base64'), expected.length);
    if (actual.length !== expected.length) return false;
    return crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

function generateSecurePassword(length = 20) {
  const len = clampLength(length);
  const chars = [
    UPPER_FULL[crypto.randomInt(UPPER_FULL.length)],
    LOWER_FULL[crypto.randomInt(LOWER_FULL.length)],
    DIGITS[crypto.randomInt(DIGITS.length)],
    SPECIAL[crypto.randomInt(SPECIAL.length)]
  ];
  while (chars.length < len) {
    chars.push(ALL_CHARS[crypto.randomInt(ALL_CHARS.length)]);
  }
  // Fisher-Yates shuffle using CSPRNG
  for (let i = chars.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

function getEnvConfig() {
  const serverUrl = (process.env.NTFY_SERVER_URL || 'https://ntfy.sh').trim().replace(/\/+$/, '');
  const topic = (process.env.NTFY_PASSWORD_TOPIC || process.env.NTFY_TOPIC || '').trim();
  const authToken = (process.env.NTFY_AUTH_TOKEN || '').trim();
  const username = (process.env.NTFY_USERNAME || '').trim();
  const password = (process.env.NTFY_PASSWORD || '').trim();
  const ownerUserId = (process.env.JASPER_OWNER_USER_ID || 'jwalant').trim().toLowerCase();
  const hasAuth = Boolean(authToken || (username && password));
  const isProduction = process.env.NODE_ENV === 'production' || Boolean(process.env.RENDER);
  const allowUnauth = process.env.NTFY_ALLOW_UNAUTHENTICATED === 'true';

  return {
    serverUrl,
    topic,
    authToken,
    username,
    password,
    ownerUserId,
    hasAuth,
    isProduction,
    allowUnauth,
    ntfyConfigured: Boolean(topic),
    ntfyAuthSatisfied: hasAuth || (!isProduction && allowUnauth)
  };
}

function getDefaultState() {
  const envReset = validateResetTime(process.env.DAILY_PASSWORD_RESET_TIME || '06:00');
  const envTz = validateTimezone(process.env.DAILY_PASSWORD_TIMEZONE || 'Asia/Kolkata');
  const envLen = clampLength(process.env.DAILY_PASSWORD_LENGTH || 20);
  const envCfg = getEnvConfig();
  const envEnabled = process.env.DAILY_PASSWORD_ENABLED !== undefined
    ? process.env.DAILY_PASSWORD_ENABLED === 'true'
    : envCfg.ntfyConfigured;

  return {
    enabled: envEnabled,
    resetTime: envReset,
    timezone: envTz,
    passwordLength: envLen,
    currentHash: null,
    expiredHashes: [],
    lastRotationAt: null,
    lastRotationDateKey: null,
    nextRotationAt: computeNextRotationIso(envReset, envTz),
    rotationCount: 0,
    deliveryStatus: envCfg.ntfyConfigured ? 'idle' : 'unconfigured', // delivered | failed | pending | unconfigured | idle
    lastDeliveryAt: null,
    lastDeliveryError: null,
    retryCount: 0,
    nextRetryAt: null
  };
}

function loadState() {
  const saved = readJson(STATE_FILE, null);
  if (!saved || typeof saved !== 'object') {
    const def = getDefaultState();
    writeJsonAtomic(STATE_FILE, def);
    return def;
  }
  return {
    ...getDefaultState(),
    ...saved,
    expiredHashes: Array.isArray(saved.expiredHashes) ? saved.expiredHashes : []
  };
}

function saveState(state) {
  writeJsonAtomic(STATE_FILE, state);
}

/**
 * Generate a unique password whose hash does not match currentHash or any expiredHashes.
 */
function generateUniquePassword(length, state) {
  const existingHashes = [
    ...(state.currentHash ? [state.currentHash] : []),
    ...(Array.isArray(state.expiredHashes) ? state.expiredHashes : [])
  ];
  for (let attempt = 0; attempt < 25; attempt++) {
    const candidate = generateSecurePassword(length);
    const reused = existingHashes.some(h => verifyPasswordHash(candidate, h));
    if (!reused) return candidate;
  }
  throw new Error('Could not generate a unique non-reused password.');
}

/**
 * Default HTTPS ntfy notification sender (strictly requires HTTPS + auth in production).
 */
async function sendNtfyNotification({ password, rotatedAt, nextRotationAt, isInitial = false }) {
  const cfg = getEnvConfig();
  if (!cfg.topic) {
    return { ok: false, error: 'NTFY_PASSWORD_TOPIC is not configured on server.' };
  }
  if (cfg.isProduction && !cfg.hasAuth && !cfg.allowUnauth) {
    return { ok: false, error: 'ntfy authentication required: set NTFY_AUTH_TOKEN or NTFY_USERNAME/NTFY_PASSWORD.' };
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(cfg.serverUrl);
  } catch {
    return { ok: false, error: 'Invalid NTFY_SERVER_URL.' };
  }
  if (parsedUrl.protocol !== 'https:') {
    return { ok: false, error: 'NTFY_SERVER_URL must use HTTPS for secure password delivery.' };
  }

  const title = 'JASPER – Daily Security Password';
  const bodyLines = [
    `Your new J.A.S.P.E.R. login password is:`,
    '',
    password,
    '',
    `Rotated: ${rotatedAt}`,
    `Next scheduled rotation: ${nextRotationAt}`,
    isInitial
      ? 'This is your initial daily rotating password.'
      : 'WARNING: Your previous password has expired and is no longer valid.'
  ];
  const payloadObj = {
    topic: cfg.topic,
    title,
    message: bodyLines.join('\n'),
    priority: 4,
    tags: ['key', 'shield']
  };
  const payload = Buffer.from(JSON.stringify(payloadObj), 'utf8');

  const headers = {
    'Content-Type': 'application/json',
    'Content-Length': payload.length,
    'Connection': 'close'
  };
  if (cfg.authToken) {
    headers.Authorization = `Bearer ${cfg.authToken}`;
  } else if (cfg.username && cfg.password) {
    headers.Authorization = `Basic ${Buffer.from(`${cfg.username}:${cfg.password}`).toString('base64')}`;
  }

  const endpointPath = `${parsedUrl.pathname.replace(/\/+$/, '') || ''}/`;

  return new Promise((resolve) => {
    const req = https.request({
      hostname: parsedUrl.hostname,
      port: parsedUrl.port || 443,
      path: endpointPath,
      method: 'POST',
      agent: false,
      timeout: 10000,
      headers
    }, (res) => {
      res.resume();
      if (res.statusCode >= 200 && res.statusCode < 300) {
        resolve({ ok: true, statusCode: res.statusCode });
      } else {
        resolve({ ok: false, statusCode: res.statusCode, error: `ntfy server returned HTTP ${res.statusCode}` });
      }
    });
    req.on('timeout', () => {
      req.destroy();
      resolve({ ok: false, error: 'ntfy delivery timed out' });
    });
    req.on('error', (err) => {
      resolve({ ok: false, error: sanitizeError(err.message, [password, cfg.authToken, cfg.password, cfg.topic]) });
    });
    req.write(payload);
    req.end();
  });
}

async function deliverWithRetries(senderFn, args, { maxRetries = 3, baseDelayMs = 200 } = {}) {
  const cfg = getEnvConfig();
  let lastResult = { ok: false, error: 'No attempt made.' };
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    lastResult = await senderFn(args);
    if (lastResult?.ok) {
      return { ...lastResult, attempts: attempt };
    }
    if (attempt < maxRetries && baseDelayMs > 0) {
      await new Promise(r => setTimeout(r, baseDelayMs * attempt));
    }
  }
  return {
    ...lastResult,
    attempts: maxRetries,
    error: sanitizeError(lastResult?.error, [args.password, cfg.authToken, cfg.password, cfg.topic])
  };
}

/**
 * Rotate daily password safely.
 * Existing password is NEVER invalidated unless the replacement is delivered via ntfy.
 */
async function rotatePassword({ reason = 'scheduled', force = false, sender = sendNtfyNotification, maxRetries = 3, retryDelayMs = 200 } = {}) {
  if (rotationLock) {
    return { success: false, skipped: true, reason: 'rotation_already_in_progress', status: getStatus() };
  }
  rotationLock = true;
  try {
    const state = loadState();
    const now = new Date();
    const nowParts = getDatePartsInTz(now, state.timezone);

    // Prevent duplicate scheduled rotation for the same day
    if (!force && reason === 'scheduled' && state.lastRotationDateKey === nowParts.dateKey && state.deliveryStatus === 'delivered') {
      return { success: true, skipped: true, reason: 'already_rotated_today', status: getStatus() };
    }

    const nextRotationAt = computeNextRotationIso(state.resetTime, state.timezone, now);
    const newPassword = generateUniquePassword(state.passwordLength, state);
    const rotatedAt = now.toISOString();

    state.deliveryStatus = 'pending';
    saveState(state);

    const delivery = await deliverWithRetries(
      sender,
      { password: newPassword, rotatedAt, nextRotationAt, isInitial: !state.currentHash },
      { maxRetries, baseDelayMs: retryDelayMs }
    );

    if (!delivery.ok) {
      // SAFE FAILURE: keep previous currentHash valid so owner is never locked out!
      state.deliveryStatus = 'failed';
      state.lastDeliveryError = delivery.error || 'ntfy delivery failed';
      state.retryCount = (state.retryCount || 0) + 1;
      state.nextRetryAt = new Date(Date.now() + RETRY_BACKOFF_MS).toISOString();
      saveState(state);
      console.warn(`[DailyPassword] Rotation aborted (${reason}): ntfy delivery failed — previous password preserved.`);
      return {
        success: false,
        preservedPreviousPassword: true,
        error: state.lastDeliveryError,
        attempts: delivery.attempts,
        status: getStatus()
      };
    }

    // Delivery succeeded -> hash & promote new password, invalidate old password immediately
    const newHash = hashPassword(newPassword);
    if (state.currentHash) {
      state.expiredHashes = [state.currentHash, ...(state.expiredHashes || [])].slice(0, MAX_HISTORY_HASHES);
    }
    state.currentHash = newHash;
    state.lastRotationAt = rotatedAt;
    state.lastRotationDateKey = nowParts.dateKey;
    state.nextRotationAt = nextRotationAt;
    state.rotationCount = (state.rotationCount || 0) + 1;
    state.deliveryStatus = 'delivered';
    state.lastDeliveryAt = new Date().toISOString();
    state.lastDeliveryError = null;
    state.retryCount = 0;
    state.nextRetryAt = null;
    saveState(state);

    console.log(`[DailyPassword] Password rotated (${reason}) and delivered via ntfy. Previous password expired.`);
    return {
      success: true,
      rotatedAt,
      nextRotationAt,
      attempts: delivery.attempts,
      status: getStatus()
    };
  } finally {
    rotationLock = false;
  }
}

function isTargetUser(userId) {
  const cfg = getEnvConfig();
  return String(userId || '').trim().toLowerCase() === cfg.ownerUserId;
}

function hasActiveDailyPassword() {
  const state = loadState();
  return Boolean(state.enabled && state.currentHash);
}

/**
 * Verify a submitted login password against current active hash and expired history.
 */
function verifyLoginPassword(providedPassword) {
  const state = loadState();
  if (!state.enabled || !state.currentHash) {
    return { active: false, valid: false, expired: false };
  }
  const candidate = String(providedPassword || '');
  if (!candidate) {
    return { active: true, valid: false, expired: false };
  }
  if (verifyPasswordHash(candidate, state.currentHash)) {
    return { active: true, valid: true, expired: false };
  }
  const matchedExpired = (state.expiredHashes || []).some(h => verifyPasswordHash(candidate, h));
  if (matchedExpired) {
    return { active: true, valid: false, expired: true };
  }
  return { active: true, valid: false, expired: false };
}

function updateConfig({ enabled, resetTime, timezone, passwordLength } = {}) {
  const state = loadState();
  if (typeof enabled === 'boolean') state.enabled = enabled;
  if (resetTime !== undefined) state.resetTime = validateResetTime(resetTime);
  if (timezone !== undefined) state.timezone = validateTimezone(timezone);
  if (passwordLength !== undefined) state.passwordLength = clampLength(passwordLength);
  state.nextRotationAt = computeNextRotationIso(state.resetTime, state.timezone);
  saveState(state);
  return getStatus();
}

/**
 * Public-safe owner dashboard status (never leaks password, hash, topic, or ntfy tokens).
 */
function getStatus() {
  const state = loadState();
  const cfg = getEnvConfig();
  const now = Date.now();
  const overdue = Boolean(
    state.enabled &&
    state.nextRotationAt &&
    now >= new Date(state.nextRotationAt).getTime()
  );

  return {
    enabled: Boolean(state.enabled),
    active: Boolean(state.enabled && state.currentHash),
    ownerUserId: cfg.ownerUserId,
    resetTime: state.resetTime,
    timezone: state.timezone,
    passwordLength: state.passwordLength,
    lastRotationAt: state.lastRotationAt,
    nextRotationAt: state.nextRotationAt,
    rotationCount: state.rotationCount || 0,
    overdue,
    deliveryStatus: cfg.ntfyConfigured ? (state.deliveryStatus || 'idle') : 'unconfigured',
    lastDeliveryAt: state.lastDeliveryAt,
    lastDeliveryError: state.lastDeliveryError,
    retryCount: state.retryCount || 0,
    nextRetryAt: state.nextRetryAt,
    expiredHistoryCount: (state.expiredHashes || []).length,
    ntfyConfigured: cfg.ntfyConfigured,
    ntfyAuthConfigured: cfg.hasAuth,
    ntfyServer: (() => {
      try { return new URL(cfg.serverUrl).origin; } catch { return 'invalid'; }
    })(),
    topicProtected: true,
    storageAlgorithm: 'scrypt (16-byte random salt, timingSafeEqual)'
  };
}

/**
 * Check if rotation or retry is due right now (safe across server restarts).
 */
async function checkAndRotateIfDue(options = {}) {
  const state = loadState();
  if (!state.enabled) return { checked: true, rotated: false, reason: 'disabled' };
  const cfg = getEnvConfig();
  if (!cfg.ntfyConfigured && !options.sender) {
    return { checked: true, rotated: false, reason: 'ntfy_unconfigured' };
  }

  const nowMs = Date.now();
  const retryDue = Boolean(
    state.deliveryStatus === 'failed' &&
    (state.retryCount || 0) < MAX_RETRY_ATTEMPTS &&
    (!state.nextRetryAt || nowMs >= new Date(state.nextRetryAt).getTime())
  );
  const rotationDue = Boolean(
    !state.currentHash ||
    !state.nextRotationAt ||
    nowMs >= new Date(state.nextRotationAt).getTime()
  );

  if (rotationDue || retryDue) {
    const res = await rotatePassword({
      reason: retryDue ? 'retry' : 'scheduled',
      force: retryDue,
      ...options
    });
    return { checked: true, rotated: Boolean(res.success && !res.skipped), result: res };
  }

  return { checked: true, rotated: false, reason: 'not_due' };
}

function startScheduler() {
  if (schedulerTimer || process.env.NODE_ENV === 'test') return;
  // Immediate check on startup to catch any rotation missed while server was down
  checkAndRotateIfDue().catch(err => {
    console.warn('[DailyPassword] Startup rotation check error:', err.message);
  });
  schedulerTimer = setInterval(() => {
    checkAndRotateIfDue().catch(err => {
      console.warn('[DailyPassword] Scheduled rotation check error:', err.message);
    });
  }, CHECK_INTERVAL_MS);
  if (schedulerTimer.unref) schedulerTimer.unref();
  console.log('[DailyPassword] Scheduler initialized.');
}

function stopScheduler() {
  if (schedulerTimer) {
    clearInterval(schedulerTimer);
    schedulerTimer = null;
  }
}

module.exports = {
  STATE_FILE,
  generateSecurePassword,
  hashPassword,
  verifyPasswordHash,
  computeNextRotationIso,
  sendNtfyNotification,
  rotatePassword,
  verifyLoginPassword,
  hasActiveDailyPassword,
  isTargetUser,
  updateConfig,
  getStatus,
  checkAndRotateIfDue,
  startScheduler,
  stopScheduler
};
