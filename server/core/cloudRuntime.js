/**
 * J.A.S.P.E.R. Sprint 01 — Part 4: Dedicated Cloud Execution Runtime
 *
 * Responsibilities:
 *   - Cloud AI inference (Gemini / OpenAI / open-knowledge fallback)
 *   - Online research & public data APIs (OSINT, NASA GIBS, public cameras)
 *   - Configurable AI provider selection
 *   - Per-provider sliding-window rate limiting
 *   - Timeout & safe retry policies (ONLY for transient idempotent errors)
 *   - HTTPS enforcement & private-local-data transmission guard
 *
 * Security invariants:
 *   - API keys remain strictly server-side (never logged or returned).
 *   - Plain HTTP and private/metadata IPs are rejected for external cloud calls.
 *   - Private local documents are NEVER transmitted to cloud providers without explicit approval.
 */
'use strict';

const { logEvent } = require('./logger');

const DEFAULT_CLOUD_TIMEOUT_MS = 20000;
const RATE_LIMIT_WINDOW_MS = 60 * 1000;
const DEFAULT_MAX_RPM = 60;

function isSafeExternalHttpsUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    // Block localhost, loopback, link-local metadata, and RFC1918 private networks
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host === '169.254.169.254' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
      host.endsWith('.local')
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function isTransientError(err) {
  const msg = String(err?.message || err || '').toLowerCase();
  return (
    err?.code === 'ETIMEDOUT' ||
    err?.code === 'ECONNRESET' ||
    err?.status === 429 ||
    err?.status === 502 ||
    err?.status === 503 ||
    err?.status === 504 ||
    msg.includes('timed out') ||
    msg.includes('temporarily unavailable') ||
    msg.includes('rate limit')
  );
}

function createCloudRuntime(deps = {}) {
  const {
    agentEngine,
    knowledgeEngine,
    osintService,
    satelliteService,
    surveillanceService,
    maxRequestsPerMinute = DEFAULT_MAX_RPM,
    defaultTimeoutMs = DEFAULT_CLOUD_TIMEOUT_MS
  } = deps;

  const rateBuckets = new Map(); // provider -> timestamp[]
  const stats = {
    calls: 0,
    succeeded: 0,
    failed: 0,
    retries: 0,
    rateLimited: 0,
    privacyBlocked: 0
  };

  function getConfiguredProviders() {
    const geminiConfigured = Boolean((process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '').trim().length > 10);
    const openaiConfigured = Boolean((process.env.OPENAI_API_KEY || '').trim().length > 10);
    return {
      gemini: geminiConfigured,
      openai: openaiConfigured,
      open_knowledge: Boolean(knowledgeEngine?.resolveUniversalQuery),
      osint: Boolean(osintService?.searchOsint),
      satellite: Boolean(satelliteService),
      public_cameras: Boolean(surveillanceService?.discoverPublicCameras),
      anyLlmConfigured: geminiConfigured || openaiConfigured
    };
  }

  function checkRateLimit(provider = 'cloud') {
    const now = Date.now();
    const history = (rateBuckets.get(provider) || []).filter(ts => now - ts < RATE_LIMIT_WINDOW_MS);
    if (history.length >= maxRequestsPerMinute) {
      rateBuckets.set(provider, history);
      const retryAfterMs = Math.max(1000, RATE_LIMIT_WINDOW_MS - (now - history[0]));
      stats.rateLimited += 1;
      return { allowed: false, retryAfterMs };
    }
    history.push(now);
    rateBuckets.set(provider, history);
    return { allowed: true, remaining: maxRequestsPerMinute - history.length };
  }

  async function withTimeoutAndRetry(fn, { timeoutMs = defaultTimeoutMs, maxRetries = 1, idempotent = true, label = 'cloud_op' } = {}) {
    let lastErr = null;
    const attempts = idempotent ? 1 + Math.max(0, Math.min(2, maxRetries)) : 1;

    for (let attempt = 1; attempt <= attempts; attempt++) {
      let timer = null;
      try {
        const res = await new Promise((resolve, reject) => {
          timer = setTimeout(() => reject(Object.assign(new Error(`${label} timed out after ${timeoutMs}ms`), { code: 'ETIMEDOUT' })), timeoutMs);
          Promise.resolve().then(fn).then(
            v => { clearTimeout(timer); resolve(v); },
            e => { clearTimeout(timer); reject(e); }
          );
        });
        return res;
      } catch (err) {
        if (timer) clearTimeout(timer);
        lastErr = err;
        if (attempt < attempts && isTransientError(err)) {
          stats.retries += 1;
          await new Promise(r => setTimeout(r, 80 * attempt));
          continue;
        }
        throw err;
      }
    }
    throw lastErr;
  }

  function verifyPrivacyPolicy({ dataSensitivity = 'PUBLIC', externalTransmissionApproved = false } = {}) {
    const sens = String(dataSensitivity || 'PUBLIC').toUpperCase();
    if ((sens === 'PRIVATE_LOCAL' || sens === 'SECRET') && externalTransmissionApproved !== true) {
      stats.privacyBlocked += 1;
      return {
        allowed: false,
        error_code: 'PRIVACY_APPROVAL_REQUIRED',
        error: `Blocked cloud transmission of ${sens} data. Explicit user approval is required before sending private local content to external cloud services.`
      };
    }
    return { allowed: true };
  }

  async function runAiInference({
    query,
    provider = 'auto',
    model = 'gemini-2.5-flash',
    userKey = '',
    timezone = 'Asia/Kolkata',
    sessionId = 'default',
    userId = 'jwalant',
    previousStep = null,
    dataSensitivity = 'PUBLIC',
    externalTransmissionApproved = false,
    timeoutMs = defaultTimeoutMs,
    maxRetries = 1
  } = {}) {
    stats.calls += 1;

    // 1. Strict privacy gate for private local documents
    const priv = verifyPrivacyPolicy({ dataSensitivity, externalTransmissionApproved });
    if (!priv.allowed) {
      stats.failed += 1;
      logEvent('warn', 'cloud_runtime.privacy_blocked', { dataSensitivity });
      return { ok: false, error_code: priv.error_code, error: priv.error };
    }

    // 2. Per-provider rate limit check
    const bucketKey = provider === 'auto' ? 'llm_auto' : provider;
    const rl = checkRateLimit(bucketKey);
    if (!rl.allowed) {
      stats.failed += 1;
      return {
        ok: false,
        error_code: 'RATE_LIMITED',
        error: `Cloud AI rate limit exceeded. Retry in ${Math.ceil(rl.retryAfterMs / 1000)}s.`,
        retryAfterMs: rl.retryAfterMs
      };
    }

    // 3. Execute with timeout & idempotent transient retry
    try {
      const output = await withTimeoutAndRetry(async () => {
        if (provider !== 'open_knowledge' && agentEngine?.processQuery) {
          const effectiveModel = provider === 'openai' ? (model.startsWith('gpt') ? model : 'gpt-4o-mini') : model;
          const res = await agentEngine.processQuery({
            query,
            model: effectiveModel,
            userKey,
            timezone,
            sessionId,
            userId,
            previousStep
          });
          const text = (res?.response || res?.text || '').trim();
          if (text) return { text, source: provider === 'openai' ? 'openai' : 'agentEngine' };
        }
        if (knowledgeEngine?.resolveUniversalQuery) {
          const text = await knowledgeEngine.resolveUniversalQuery(query, { userName: userId || 'Sir', timezone });
          return { text: text || 'No answer available.', source: 'knowledgeEngine' };
        }
        throw new Error('No cloud AI or knowledge provider is available in this runtime.');
      }, { timeoutMs, maxRetries, idempotent: true, label: 'cloud_ai_inference' });

      stats.succeeded += 1;
      return { ok: true, ...output };
    } catch (err) {
      stats.failed += 1;
      logEvent('error', 'cloud_runtime.inference_failed', { provider, error: err.message });
      return {
        ok: false,
        error_code: err.code === 'ETIMEDOUT' ? 'TIMEOUT' : 'CLOUD_INFERENCE_ERROR',
        error: err.message
      };
    }
  }

  async function runOnlineResearch({ url = null, query = '', timeoutMs = defaultTimeoutMs } = {}) {
    stats.calls += 1;
    if (url && !isSafeExternalHttpsUrl(url)) {
      stats.failed += 1;
      return { ok: false, error_code: 'UNSAFE_URL', error: 'Cloud research requires a valid public HTTPS URL (HTTP, localhost, and private IPs are blocked).' };
    }
    const rl = checkRateLimit('osint');
    if (!rl.allowed) {
      stats.failed += 1;
      return { ok: false, error_code: 'RATE_LIMITED', error: 'Online research rate limit exceeded.', retryAfterMs: rl.retryAfterMs };
    }
    if (!osintService?.searchOsint) {
      stats.failed += 1;
      return { ok: false, error_code: 'SERVICE_UNAVAILABLE', error: 'OSINT online research service is unavailable.' };
    }
    try {
      const data = await withTimeoutAndRetry(
        () => osintService.searchOsint(query || url),
        { timeoutMs, maxRetries: 1, idempotent: true, label: 'cloud_online_research' }
      );
      stats.succeeded += 1;
      return { ok: true, data };
    } catch (err) {
      stats.failed += 1;
      return { ok: false, error_code: 'CLOUD_RESEARCH_ERROR', error: err.message };
    }
  }

  return {
    isSafeExternalHttpsUrl,
    getConfiguredProviders,
    checkRateLimit,
    verifyPrivacyPolicy,
    runAiInference,
    runOnlineResearch,
    getStatus: () => ({
      mode: 'CLOUD',
      providers: getConfiguredProviders(),
      maxRequestsPerMinute,
      stats: { ...stats }
    })
  };
}

module.exports = {
  isSafeExternalHttpsUrl,
  isTransientError,
  createCloudRuntime
};
