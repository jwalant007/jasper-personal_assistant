/**
 * J.A.S.P.E.R. – ARGOS ATLAS: SURVEILLANCE INTELLIGENCE SERVICE
 *
 * Strictly ethical, authorized-only camera management and public discovery:
 *   - Discovers real, officially published public traffic/weather cameras:
 *       1. Transport for London (TfL) JamCam Open API (UK, no key required)
 *       2. Fintraffic Digitraffic Weathercam API (Finland, CC BY 4.0)
 *       3. Hong Kong Transport Dept Traffic Snapshot XML (HK Gov Open Data)
 *       4. City of Austin TX Mobility CCTV API (US Open Data)
 *       5. Singapore LTA Traffic Images API (data.gov.sg, no key required)
 *       6. Windy Webcams API v3 (only when WINDY_API_KEY env var is configured)
 *   - Manages user-owned / explicitly authorized cameras (HTTPS/MJPEG/HLS/MP4,
 *     RTSP, ONVIF, and consent-gated local webcam)
 *   - Encrypts private camera credentials at rest using AES-256-GCM
 *   - Never exposes plaintext credentials in API responses or logs
 *   - Never bypasses authentication, probes unauthorized networks, or enables
 *     facial recognition / covert recording
 *   - Performs honest TCP/RTSP OPTIONS and ONVIF GetSystemDateAndTime probes
 *   - Maintains audit logs, connection history, monitoring rules, and alerts
 */

'use strict';

const crypto = require('crypto');
const net = require('net');
const http = require('http');
const https = require('https');
const { URL } = require('url');
const { readJson, writeJsonAtomic, makeId } = require('./os4/storage');

const CAMERAS_FILE = 'surveillance_cameras.json';
const AUDIT_FILE = 'surveillance_audit.json';
const ALERTS_FILE = 'surveillance_alerts.json';
const RULES_FILE = 'surveillance_rules.json';
const SNAPSHOTS_FILE = 'surveillance_snapshots.json';
const OS3_CAMERAS_FILE = 'os3_cameras.json';

const MAX_AUDIT_ENTRIES = 500;
const MAX_ALERT_ENTRIES = 300;
const MAX_SNAPSHOT_ENTRIES = 200;
const DISCOVERY_CACHE_TTL_MS = 5 * 60 * 1000;

const ALLOWED_PROTOCOLS = new Set(['http:', 'https:', 'rtsp:', 'rtsps:']);
const ALLOWED_CAMERA_TYPES = new Set([
  'device_webcam',
  'public_traffic',
  'public_weather',
  'authorized_http',
  'authorized_hls',
  'authorized_mjpeg',
  'authorized_rtsp',
  'authorized_onvif'
]);
const ALLOWED_CATEGORIES = new Set(['traffic', 'weather', 'security', 'personal', 'infrastructure']);

// Process-scoped random fallback key if env var is unset (never hardcoded secret)
let ephemeralFallbackKey = null;

function getEncryptionKey() {
  const secret =
    process.env.JASPER_CAMERA_ENCRYPTION_KEY ||
    process.env.JASPER_AUTH_TOKEN ||
    process.env.JASPER_AUTH_SECRET ||
    null;
  if (secret && secret.trim().length >= 4) {
    return crypto.createHash('sha256').update(`jasper-cam-v1:${secret.trim()}`).digest();
  }
  if (!ephemeralFallbackKey) {
    ephemeralFallbackKey = crypto.randomBytes(32);
    console.warn('[Surveillance] No JASPER_CAMERA_ENCRYPTION_KEY or JASPER_AUTH_TOKEN set; using ephemeral key (stored credentials will not persist across restarts).');
  }
  return ephemeralFallbackKey;
}

function encryptSecret(plaintext) {
  if (!plaintext || typeof plaintext !== 'string') return null;
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    alg: 'aes-256-gcm',
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    data: enc.toString('base64')
  };
}

function decryptSecret(payload) {
  if (!payload || payload.alg !== 'aes-256-gcm' || !payload.iv || !payload.tag || !payload.data) {
    return null;
  }
  try {
    const key = getEncryptionKey();
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      key,
      Buffer.from(payload.iv, 'base64')
    );
    decipher.setAuthTag(Buffer.from(payload.tag, 'base64'));
    const dec = Buffer.concat([
      decipher.update(Buffer.from(payload.data, 'base64')),
      decipher.final()
    ]);
    return dec.toString('utf8');
  } catch {
    return null;
  }
}

function maskUrlCredentials(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.username || parsed.password) {
      parsed.username = parsed.username ? '***' : '';
      parsed.password = parsed.password ? '***' : '';
    }
    return parsed.toString();
  } catch {
    return rawUrl.replace(/\/\/[^@/]+@/, '//***:***@');
  }
}

function stripUrlCredentials(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return { cleanUrl: '', username: '', password: '' };
  try {
    const parsed = new URL(rawUrl.trim());
    const username = decodeURIComponent(parsed.username || '');
    const password = decodeURIComponent(parsed.password || '');
    parsed.username = '';
    parsed.password = '';
    return { cleanUrl: parsed.toString(), username, password };
  } catch {
    return { cleanUrl: rawUrl.trim(), username: '', password: '' };
  }
}

function isBlockedHost(hostname, allowPrivateLan = false) {
  if (!hostname) return true;
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');

  // Always block cloud metadata & link-local addresses
  if (
    h === '169.254.169.254' ||
    h === 'metadata.google.internal' ||
    h === 'metadata.internal' ||
    h.startsWith('169.254.') ||
    h.startsWith('fe80:')
  ) {
    return true;
  }

  if (allowPrivateLan) return false;

  // Block loopback & RFC1918 private networks for public probes/proxy
  if (h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '0.0.0.0' || h.endsWith('.local')) {
    return true;
  }
  const m = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
  }
  return false;
}

function validateCameraUrl(rawUrl, options = {}) {
  const { allowPrivateLan = false } = options;
  if (!rawUrl || typeof rawUrl !== 'string') {
    return { ok: false, error: 'Feed URL is required.' };
  }
  const trimmed = rawUrl.trim();
  if (trimmed.length > 1024) {
    return { ok: false, error: 'Feed URL exceeds maximum length (1024).' };
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Invalid URL syntax.' };
  }
  if (!ALLOWED_PROTOCOLS.has(parsed.protocol)) {
    return { ok: false, error: 'Only http://, https://, rtsp://, and rtsps:// protocols are permitted.' };
  }
  if (isBlockedHost(parsed.hostname, allowPrivateLan)) {
    return {
      ok: false,
      error: allowPrivateLan
        ? 'Cloud metadata and link-local addresses are strictly blocked.'
        : 'Private/loopback hosts are blocked unless explicitly registered as an authorized LAN camera by an owner/admin.'
    };
  }
  return { ok: true, parsed };
}

// ── RBAC Helpers ─────────────────────────────────────────────────────────────
function resolveUserRole(user) {
  const role = String(user?.role || 'viewer').toLowerCase();
  if (role === 'owner' || role === 'admin' || role === 'analyst' || role === 'viewer' || role === 'user') {
    return role;
  }
  return 'viewer';
}

function getPermissionsForRole(role) {
  const r = resolveUserRole({ role });
  const isAdmin = r === 'owner' || r === 'admin';
  const isAnalyst = isAdmin || r === 'analyst';
  return {
    role: r,
    canViewPublic: true,
    canViewAuthorized: isAnalyst,
    canManageCameras: isAdmin,
    canProbePrivate: isAdmin,
    canViewAudit: isAdmin,
    canManageRules: isAdmin,
    canAckAlerts: isAnalyst,
    canRunAiSummary: true,
    // Strictly prohibited system-wide
    facialRecognitionAllowed: false,
    covertSurveillanceAllowed: false,
    unauthorizedRecordingAllowed: false
  };
}

// ── Audit Log ────────────────────────────────────────────────────────────────
function getAuditLog(limit = 100) {
  const list = readJson(AUDIT_FILE, []);
  return (Array.isArray(list) ? list : []).slice(0, Math.min(MAX_AUDIT_ENTRIES, Math.max(1, limit)));
}

function appendAudit({ action, actorId = 'system', actorRole = 'system', cameraId = null, cameraName = null, status = 'ok', detail = '' }) {
  const list = readJson(AUDIT_FILE, []);
  const entry = {
    id: makeId('aud'),
    timestamp: new Date().toISOString(),
    action: String(action || 'event'),
    actorId: String(actorId || 'system'),
    actorRole: String(actorRole || 'system'),
    cameraId: cameraId || null,
    cameraName: cameraName ? String(cameraName).slice(0, 80) : null,
    status,
    // Never allow accidental password echo in audit logs
    detail: maskUrlCredentials(String(detail || '').slice(0, 300))
  };
  const next = [entry, ...(Array.isArray(list) ? list : [])].slice(0, MAX_AUDIT_ENTRIES);
  writeJsonAtomic(AUDIT_FILE, next);
  return entry;
}

// ── Alerts & Monitoring Rules ────────────────────────────────────────────────
function getAlerts(limit = 100) {
  const list = readJson(ALERTS_FILE, []);
  return (Array.isArray(list) ? list : []).slice(0, Math.min(MAX_ALERT_ENTRIES, Math.max(1, limit)));
}

function createAlert({ severity = 'WARNING', type = 'camera_offline', cameraId = null, cameraName = null, message, ruleId = null }) {
  const list = readJson(ALERTS_FILE, []);
  const alert = {
    id: makeId('alt'),
    timestamp: new Date().toISOString(),
    severity,
    type,
    cameraId,
    cameraName,
    ruleId,
    message: maskUrlCredentials(String(message || '').slice(0, 300)),
    acknowledged: false,
    acknowledgedAt: null,
    acknowledgedBy: null
  };
  const next = [alert, ...(Array.isArray(list) ? list : [])].slice(0, MAX_ALERT_ENTRIES);
  writeJsonAtomic(ALERTS_FILE, next);
  return alert;
}

function acknowledgeAlert(alertId, actorId = 'owner') {
  const list = readJson(ALERTS_FILE, []);
  const arr = Array.isArray(list) ? list : [];
  const target = arr.find(a => a.id === alertId);
  if (!target) return null;
  target.acknowledged = true;
  target.acknowledgedAt = new Date().toISOString();
  target.acknowledgedBy = actorId;
  writeJsonAtomic(ALERTS_FILE, arr);
  return target;
}

function getDefaultRules() {
  return [
    {
      id: 'rule_offline_default',
      name: 'Authorized Camera Offline Alert',
      condition: 'status_offline',
      severity: 'HIGH',
      thresholdMs: 0,
      enabled: true,
      createdAt: new Date().toISOString()
    },
    {
      id: 'rule_scene_change_default',
      name: 'Authorized Snapshot Scene-Change Notice',
      condition: 'scene_change',
      severity: 'INFO',
      thresholdPct: 12,
      enabled: true,
      createdAt: new Date().toISOString()
    }
  ];
}

function getRules() {
  const list = readJson(RULES_FILE, null);
  if (!Array.isArray(list) || list.length === 0) {
    const defaults = getDefaultRules();
    writeJsonAtomic(RULES_FILE, defaults);
    return defaults;
  }
  return list;
}

function addRule({ name, condition = 'status_offline', severity = 'WARNING', thresholdMs = 0, thresholdPct = 15, cameraId = null }, actor) {
  if (!name || !String(name).trim()) throw new Error('Rule name is required.');
  const allowedConditions = new Set(['status_offline', 'latency_high', 'scene_change', 'auth_failure']);
  if (!allowedConditions.has(condition)) throw new Error('Unsupported rule condition.');
  const rules = getRules();
  const rule = {
    id: makeId('rule'),
    name: String(name).trim().slice(0, 80),
    condition,
    severity: ['INFO', 'WARNING', 'HIGH', 'CRITICAL'].includes(severity) ? severity : 'WARNING',
    thresholdMs: Math.max(0, Number(thresholdMs) || 0),
    thresholdPct: Math.min(100, Math.max(1, Number(thresholdPct) || 15)),
    cameraId: cameraId || null,
    enabled: true,
    createdBy: actor?.userId || 'owner',
    createdAt: new Date().toISOString()
  };
  rules.push(rule);
  writeJsonAtomic(RULES_FILE, rules);
  appendAudit({
    action: 'rule_created',
    actorId: actor?.userId,
    actorRole: actor?.role,
    detail: `Rule "${rule.name}" (${rule.condition}, ${rule.severity})`
  });
  return rule;
}

function deleteRule(ruleId, actor) {
  const rules = getRules();
  const target = rules.find(r => r.id === ruleId);
  if (!target) return false;
  const next = rules.filter(r => r.id !== ruleId);
  writeJsonAtomic(RULES_FILE, next);
  appendAudit({
    action: 'rule_deleted',
    actorId: actor?.userId,
    actorRole: actor?.role,
    detail: `Deleted rule "${target.name}"`
  });
  return true;
}

// ── Camera Store (Synced with OS 3.0 Built-in Entry) ─────────────────────────
function getDefaultCameras() {
  return [
    {
      id: 'cam_local_webcam',
      name: 'Local Workstation Camera',
      type: 'device_webcam',
      category: 'personal',
      location: 'This Device (Requires Browser Permission)',
      lat: null,
      lon: null,
      feedUrl: '',
      source: 'Browser MediaDevices API',
      feedKind: 'local_webcam',
      playbackMode: 'browser_media_devices',
      authorized: true,
      isPrivate: true,
      isLocalLan: false,
      isBuiltin: true,
      allowRecording: false,
      encryptedCredentials: null,
      status: 'local_ready',
      lastCheckedAt: null,
      lastConnectedAt: null,
      latencyMs: null,
      lastProbeMessage: 'Available locally via explicit browser camera permission.',
      notes: 'Runs strictly inside your browser. Never transmits video externally.',
      addedAt: new Date().toISOString()
    }
  ];
}

function loadRawCameras() {
  const saved = readJson(CAMERAS_FILE, null);
  let cameras = Array.isArray(saved) && saved.length > 0 ? saved : null;
  if (!cameras) {
    cameras = getDefaultCameras();
    // Migrate any non-builtin entries from legacy os3_cameras.json without duplicating
    const legacy = readJson(OS3_CAMERAS_FILE, []);
    if (Array.isArray(legacy)) {
      for (const old of legacy) {
        if (!old || old.isBuiltin || cameras.some(c => c.id === old.id)) continue;
        const { cleanUrl, username, password } = stripUrlCredentials(old.feedUrl || '');
        const hasCreds = Boolean(username || password);
        cameras.push({
          id: old.id || makeId('cam'),
          name: old.name || 'Imported Camera',
          type: ALLOWED_CAMERA_TYPES.has(old.type) ? old.type : 'authorized_http',
          category: ALLOWED_CATEGORIES.has(old.category) ? old.category : 'security',
          location: old.location || 'Unspecified',
          lat: Number.isFinite(Number(old.lat)) ? Number(old.lat) : null,
          lon: Number.isFinite(Number(old.lon)) ? Number(old.lon) : null,
          feedUrl: cleanUrl,
          videoUrl: old.videoUrl || '',
          source: old.source || 'Migrated OS 3.0 Entry',
          feedKind: old.type === 'public_traffic' || old.type === 'public_weather' ? 'public_live' : 'authorized_private',
          playbackMode: (cleanUrl || '').startsWith('rtsp') ? 'requires_local_relay' : 'direct_browser',
          authorized: old.authorized === true,
          isPrivate: old.type !== 'public_traffic' && old.type !== 'public_weather',
          isLocalLan: false,
          isBuiltin: false,
          allowRecording: false,
          encryptedCredentials: hasCreds ? encryptSecret(JSON.stringify({ username, password })) : null,
          status: (cleanUrl || '').startsWith('rtsp') ? 'requires_relay' : 'unknown',
          lastCheckedAt: null,
          lastConnectedAt: null,
          latencyMs: null,
          lastProbeMessage: 'Migrated from OS 3.0 camera registry.',
          notes: old.notes || '',
          addedAt: old.addedAt || new Date().toISOString()
        });
      }
    }
    writeJsonAtomic(CAMERAS_FILE, cameras);
  }
  return cameras;
}

function sanitizeCameraForClient(cam) {
  if (!cam) return null;
  const { encryptedCredentials, ...rest } = cam;
  return {
    ...rest,
    feedUrl: maskUrlCredentials(rest.feedUrl || ''),
    videoUrl: maskUrlCredentials(rest.videoUrl || ''),
    hasCredentials: Boolean(encryptedCredentials),
    // Never allow facial recognition
    facialRecognitionEnabled: false
  };
}

function listCamerasForRole(role) {
  const perms = getPermissionsForRole(role);
  const all = loadRawCameras();
  const visible = perms.canViewAuthorized
    ? all
    : all.filter(c => !c.isPrivate || c.feedKind === 'local_webcam' || c.feedKind === 'public_live');
  return visible.map(sanitizeCameraForClient);
}

function getCameraByIdRaw(camId) {
  return loadRawCameras().find(c => c.id === camId) || null;
}

function addCamera(input, actor) {
  const {
    name,
    type = 'authorized_http',
    category = 'security',
    location = '',
    lat = null,
    lon = null,
    feedUrl = '',
    videoUrl = '',
    onvifUrl = '',
    username = '',
    password = '',
    notes = '',
    authorized = false,
    isLocalLan = false,
    allowRecording = false,
    facialRecognition = false
  } = input || {};

  if (facialRecognition === true) {
    const err = new Error('Facial recognition is strictly disabled by JASPER privacy policy.');
    err.statusCode = 403;
    throw err;
  }
  if (!name || typeof name !== 'string' || !name.trim()) {
    const err = new Error('Camera name is required.');
    err.statusCode = 400;
    throw err;
  }
  if (authorized !== true) {
    const err = new Error('Explicit authorization confirmation is required before registering a camera.');
    err.statusCode = 403;
    throw err;
  }
  const safeType = ALLOWED_CAMERA_TYPES.has(type) ? type : 'authorized_http';
  const safeCategory = ALLOWED_CATEGORIES.has(category) ? category : 'security';

  let cleanUrl = '';
  let embeddedUser = '';
  let embeddedPass = '';
  if (safeType !== 'device_webcam') {
    const check = validateCameraUrl(feedUrl, { allowPrivateLan: Boolean(isLocalLan) });
    if (!check.ok) {
      const err = new Error(check.error);
      err.statusCode = 400;
      throw err;
    }
    const stripped = stripUrlCredentials(feedUrl);
    cleanUrl = stripped.cleanUrl;
    embeddedUser = stripped.username;
    embeddedPass = stripped.password;
  }

  let cleanVideoUrl = '';
  if (videoUrl && String(videoUrl).trim()) {
    const vc = validateCameraUrl(videoUrl, { allowPrivateLan: Boolean(isLocalLan) });
    if (vc.ok) cleanVideoUrl = stripUrlCredentials(videoUrl).cleanUrl;
  }

  let cleanOnvifUrl = '';
  if (onvifUrl && String(onvifUrl).trim()) {
    const oc = validateCameraUrl(onvifUrl, { allowPrivateLan: Boolean(isLocalLan) });
    if (oc.ok) cleanOnvifUrl = stripUrlCredentials(onvifUrl).cleanUrl;
  }

  const finalUser = String(username || embeddedUser || '').trim();
  const finalPass = String(password || embeddedPass || '');
  const hasCreds = Boolean(finalUser || finalPass);

  const isRtsp = cleanUrl.startsWith('rtsp://') || cleanUrl.startsWith('rtsps://');
  const isPublic = safeType === 'public_traffic' || safeType === 'public_weather';
  const parsedLat = lat !== '' && lat !== null && lat !== undefined ? parseFloat(lat) : null;
  const parsedLon = lon !== '' && lon !== null && lon !== undefined ? parseFloat(lon) : null;

  const newCam = {
    id: makeId('cam'),
    name: name.trim().slice(0, 80),
    type: safeType,
    category: safeCategory,
    location: String(location || '').trim().slice(0, 120) || 'Unspecified',
    lat: Number.isFinite(parsedLat) && parsedLat >= -90 && parsedLat <= 90 ? parsedLat : null,
    lon: Number.isFinite(parsedLon) && parsedLon >= -180 && parsedLon <= 180 ? parsedLon : null,
    feedUrl: cleanUrl,
    videoUrl: cleanVideoUrl,
    onvifUrl: cleanOnvifUrl,
    source: isPublic ? 'Official Public Feed' : 'User-Authorized Camera',
    feedKind: safeType === 'device_webcam' ? 'local_webcam' : (isPublic ? 'public_live' : 'authorized_private'),
    playbackMode: safeType === 'device_webcam'
      ? 'browser_media_devices'
      : (isRtsp ? 'requires_local_relay' : (cleanVideoUrl.endsWith('.mp4') ? 'direct_video' : 'direct_browser')),
    authorized: true,
    isPrivate: !isPublic,
    isLocalLan: Boolean(isLocalLan),
    isBuiltin: false,
    allowRecording: Boolean(allowRecording) && !isPublic,
    encryptedCredentials: hasCreds ? encryptSecret(JSON.stringify({ username: finalUser, password: finalPass })) : null,
    status: isRtsp ? 'requires_relay' : (safeType === 'device_webcam' ? 'local_ready' : 'unknown'),
    lastCheckedAt: null,
    lastConnectedAt: null,
    latencyMs: null,
    lastProbeMessage: isRtsp
      ? 'RTSP stream saved with encrypted credentials. Use a local RTSP->HLS/WebRTC relay (MediaMTX / FFmpeg) for browser playback.'
      : 'Saved. Run connectivity check to verify live status.',
    notes: String(notes || '').trim().slice(0, 300),
    addedBy: actor?.userId || 'owner',
    addedAt: new Date().toISOString()
  };

  const cameras = loadRawCameras();
  cameras.push(newCam);
  writeJsonAtomic(CAMERAS_FILE, cameras);
  appendAudit({
    action: 'camera_added',
    actorId: actor?.userId,
    actorRole: actor?.role,
    cameraId: newCam.id,
    cameraName: newCam.name,
    detail: `Type=${newCam.type}, Category=${newCam.category}, CredentialsEncrypted=${hasCreds}`
  });
  return sanitizeCameraForClient(newCam);
}

function updateCamera(camId, patch, actor) {
  const cameras = loadRawCameras();
  const idx = cameras.findIndex(c => c.id === camId);
  if (idx === -1) {
    const err = new Error('Camera not found.');
    err.statusCode = 404;
    throw err;
  }
  const existing = cameras[idx];
  if (patch?.facialRecognition === true) {
    const err = new Error('Facial recognition is strictly disabled by JASPER privacy policy.');
    err.statusCode = 403;
    throw err;
  }
  const allowPrivateLan = patch.isLocalLan !== undefined ? Boolean(patch.isLocalLan) : Boolean(existing.isLocalLan);
  if (typeof patch.name === 'string' && patch.name.trim()) existing.name = patch.name.trim().slice(0, 80);
  if (typeof patch.location === 'string') existing.location = patch.location.trim().slice(0, 120);
  if (typeof patch.notes === 'string') existing.notes = patch.notes.trim().slice(0, 300);
  if (ALLOWED_CATEGORIES.has(patch.category)) existing.category = patch.category;
  if (patch.lat !== undefined) {
    const v = parseFloat(patch.lat);
    existing.lat = Number.isFinite(v) && v >= -90 && v <= 90 ? v : null;
  }
  if (patch.lon !== undefined) {
    const v = parseFloat(patch.lon);
    existing.lon = Number.isFinite(v) && v >= -180 && v <= 180 ? v : null;
  }
  if (typeof patch.allowRecording === 'boolean' && existing.isPrivate) {
    existing.allowRecording = patch.allowRecording;
  }
  existing.isLocalLan = allowPrivateLan;

  if (typeof patch.feedUrl === 'string' && patch.feedUrl.trim() && existing.type !== 'device_webcam') {
    const check = validateCameraUrl(patch.feedUrl, { allowPrivateLan });
    if (!check.ok) {
      const err = new Error(check.error);
      err.statusCode = 400;
      throw err;
    }
    const stripped = stripUrlCredentials(patch.feedUrl);
    existing.feedUrl = stripped.cleanUrl;
    existing.playbackMode = stripped.cleanUrl.startsWith('rtsp') ? 'requires_local_relay' : 'direct_browser';
  }
  if (typeof patch.onvifUrl === 'string') {
    if (!patch.onvifUrl.trim()) {
      existing.onvifUrl = '';
    } else {
      const oc = validateCameraUrl(patch.onvifUrl, { allowPrivateLan });
      if (oc.ok) existing.onvifUrl = stripUrlCredentials(patch.onvifUrl).cleanUrl;
    }
  }
  if (patch.clearCredentials === true) {
    existing.encryptedCredentials = null;
  } else if (patch.username !== undefined || patch.password !== undefined) {
    const current = decryptSecret(existing.encryptedCredentials);
    let parsed = {};
    try { parsed = current ? JSON.parse(current) : {}; } catch {}
    const nextUser = patch.username !== undefined ? String(patch.username).trim() : (parsed.username || '');
    const nextPass = patch.password !== undefined ? String(patch.password) : (parsed.password || '');
    existing.encryptedCredentials = (nextUser || nextPass)
      ? encryptSecret(JSON.stringify({ username: nextUser, password: nextPass }))
      : null;
  }

  existing.updatedAt = new Date().toISOString();
  cameras[idx] = existing;
  writeJsonAtomic(CAMERAS_FILE, cameras);
  appendAudit({
    action: 'camera_updated',
    actorId: actor?.userId,
    actorRole: actor?.role,
    cameraId: existing.id,
    cameraName: existing.name,
    detail: 'Camera configuration updated (credentials never logged).'
  });
  return sanitizeCameraForClient(existing);
}

function deleteCamera(camId, actor) {
  const cameras = loadRawCameras();
  const target = cameras.find(c => c.id === camId);
  if (!target) {
    const err = new Error('Camera not found.');
    err.statusCode = 404;
    throw err;
  }
  if (target.isBuiltin) {
    const err = new Error('Built-in local workstation camera entry cannot be deleted.');
    err.statusCode = 400;
    throw err;
  }
  const next = cameras.filter(c => c.id !== camId);
  writeJsonAtomic(CAMERAS_FILE, next);
  appendAudit({
    action: 'camera_deleted',
    actorId: actor?.userId,
    actorRole: actor?.role,
    cameraId: target.id,
    cameraName: target.name,
    detail: `Deleted camera entry (${target.type})`
  });
  return next.map(sanitizeCameraForClient);
}

// ── Honest Connectivity Probes (HTTP / RTSP OPTIONS / ONVIF SOAP) ────────────
function probeRtsp(rawUrl, timeoutMs = 4500) {
  return new Promise((resolve) => {
    const started = Date.now();
    let parsed;
    try {
      parsed = new URL(rawUrl);
    } catch {
      return resolve({ ok: false, status: 'offline', protocol: 'RTSP', latencyMs: 0, message: 'Invalid RTSP URL.' });
    }
    const port = Number(parsed.port) || (parsed.protocol === 'rtsps:' ? 322 : 554);
    const host = parsed.hostname;
    const socket = new net.Socket();
    let settled = false;
    let buffer = '';

    const finish = (result) => {
      if (settled) return;
      settled = true;
      try { socket.destroy(); } catch {}
      resolve({ ...result, protocol: parsed.protocol.replace(':', '').toUpperCase(), latencyMs: Date.now() - started });
    };

    socket.setTimeout(timeoutMs);
    socket.on('connect', () => {
      if (parsed.protocol === 'rtsps:') {
        // TCP reachable on RTSPS port without bypassing TLS
        return finish({
          ok: true,
          status: 'requires_relay',
          message: `RTSPS port ${port} reachable on ${host}. Use a TLS-enabled MediaMTX/FFmpeg relay for browser playback.`
        });
      }
      const req = `OPTIONS ${parsed.origin}${parsed.pathname || '/'} RTSP/1.0\r\nCSeq: 1\r\nUser-Agent: JASPER-ArgosAtlas/1.0\r\n\r\n`;
      socket.write(req);
    });
    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      const firstLine = (buffer.split('\r\n')[0] || '').trim();
      if (/RTSP\/1\.\d\s+200/i.test(firstLine)) {
        const publicMatch = buffer.match(/Public:\s*([^\r\n]+)/i);
        return finish({
          ok: true,
          status: 'requires_relay',
          rtspStatus: 200,
          methods: publicMatch ? publicMatch[1].trim() : null,
          message: `RTSP OPTIONS 200 OK (${publicMatch ? publicMatch[1].trim() : 'server active'}). Requires local RTSP->HLS/WebRTC relay for browser video.`
        });
      }
      if (/RTSP\/1\.\d\s+401/i.test(firstLine)) {
        return finish({
          ok: true,
          status: 'auth_required',
          rtspStatus: 401,
          message: 'RTSP endpoint reachable — authentication required (401). Encrypted credentials are used only by your authorized relay.'
        });
      }
      if (firstLine) {
        return finish({
          ok: false,
          status: 'degraded',
          message: `RTSP server responded: ${firstLine.slice(0, 80)}`
        });
      }
    });
    socket.on('timeout', () => finish({ ok: false, status: 'offline', message: `RTSP connection timed out (${host}:${port}).` }));
    socket.on('error', (err) => finish({ ok: false, status: 'offline', message: `RTSP unreachable: ${err.message}` }));
    socket.on('end', () => {
      if (!settled) {
        finish({ ok: false, status: 'degraded', message: 'TCP port open, but RTSP server closed connection without response.' });
      }
    });
    socket.connect(port, host);
  });
}

function probeOnvif(rawUrl, timeoutMs = 4500) {
  return new Promise((resolve) => {
    const started = Date.now();
    let parsed;
    try {
      parsed = new URL(rawUrl);
    } catch {
      return resolve({ ok: false, status: 'offline', protocol: 'ONVIF', latencyMs: 0, message: 'Invalid ONVIF URL.' });
    }
    const lib = parsed.protocol === 'https:' ? https : http;
    // Standard unauthenticated ONVIF Core capability check (never bypasses auth)
    const soapBody = `<?xml version="1.0" encoding="UTF-8"?>
<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope">
  <s:Body xmlns:tds="http://www.onvif.org/ver10/device/wsdl">
    <tds:GetSystemDateAndTime/>
  </s:Body>
</s:Envelope>`;

    const req = lib.request({
      hostname: parsed.hostname,
      port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
      path: parsed.pathname && parsed.pathname !== '/' ? parsed.pathname : '/onvif/device_service',
      method: 'POST',
      timeout: timeoutMs,
      headers: {
        'Content-Type': 'application/soap+xml; charset=utf-8',
        'Content-Length': Buffer.byteLength(soapBody),
        'User-Agent': 'JASPER-ArgosAtlas-ONVIF/1.0'
      }
    }, (res) => {
      let data = '';
      res.on('data', (c) => { if (data.length < 16000) data += c; });
      res.on('end', () => {
        const latencyMs = Date.now() - started;
        if (res.statusCode === 401 || res.statusCode === 403) {
          return resolve({
            ok: true,
            status: 'auth_required',
            protocol: 'ONVIF',
            httpStatus: res.statusCode,
            latencyMs,
            message: `ONVIF endpoint reachable — authentication required (${res.statusCode}).`
          });
        }
        const looksOnvif = /GetSystemDateAndTimeResponse|UTCDateTime|onvif\.org/i.test(data);
        if (res.statusCode >= 200 && res.statusCode < 300 && looksOnvif) {
          return resolve({
            ok: true,
            status: 'online',
            protocol: 'ONVIF',
            httpStatus: res.statusCode,
            onvifCompatible: true,
            latencyMs,
            message: 'ONVIF GetSystemDateAndTime responded validly.'
          });
        }
        return resolve({
          ok: false,
          status: 'degraded',
          protocol: 'ONVIF',
          httpStatus: res.statusCode,
          onvifCompatible: false,
          latencyMs,
          message: `Endpoint returned HTTP ${res.statusCode} (not a recognized ONVIF SOAP response).`
        });
      });
    });
    req.on('timeout', () => {
      req.destroy();
      resolve({ ok: false, status: 'offline', protocol: 'ONVIF', latencyMs: Date.now() - started, message: 'ONVIF probe timed out.' });
    });
    req.on('error', (err) => {
      resolve({ ok: false, status: 'offline', protocol: 'ONVIF', latencyMs: Date.now() - started, message: `ONVIF unreachable: ${err.message}` });
    });
    req.write(soapBody);
    req.end();
  });
}

async function probeHttpCamera(rawUrl, encryptedCredentials = null, timeoutMs = 6000) {
  const started = Date.now();
  const headers = { 'User-Agent': 'JASPER-ArgosAtlas/1.0' };
  if (encryptedCredentials) {
    const raw = decryptSecret(encryptedCredentials);
    if (raw) {
      try {
        const { username, password } = JSON.parse(raw);
        if (username || password) {
          headers.Authorization = `Basic ${Buffer.from(`${username || ''}:${password || ''}`).toString('base64')}`;
        }
      } catch {}
    }
  }
  try {
    const res = await fetch(rawUrl, {
      method: 'HEAD',
      headers,
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs)
    });
    const latencyMs = Date.now() - started;
    if (res.status === 401 || res.status === 403) {
      return {
        ok: false,
        status: 'auth_required',
        protocol: 'HTTP',
        httpStatus: res.status,
        latencyMs,
        message: `HTTP ${res.status} — valid camera credentials required.`
      };
    }
    if (res.ok) {
      const contentType = res.headers.get('content-type') || 'unknown';
      return {
        ok: true,
        status: 'online',
        protocol: 'HTTP',
        httpStatus: res.status,
        contentType,
        latencyMs,
        lastModified: res.headers.get('last-modified') || null,
        message: `Live (${res.status}, ${contentType}, ${latencyMs} ms).`
      };
    }
    // Some cameras disallow HEAD; try lightweight Range GET
    if (res.status === 405 || res.status === 400) {
      const g = await fetch(rawUrl, {
        method: 'GET',
        headers: { ...headers, Range: 'bytes=0-1024' },
        signal: AbortSignal.timeout(timeoutMs)
      });
      const ct = g.headers.get('content-type') || 'unknown';
      if (g.ok || g.status === 206) {
        return { ok: true, status: 'online', protocol: 'HTTP', httpStatus: g.status, contentType: ct, latencyMs: Date.now() - started, message: `Live (${g.status}, ${ct}).` };
      }
    }
    return {
      ok: false,
      status: 'offline',
      protocol: 'HTTP',
      httpStatus: res.status,
      latencyMs,
      message: `Camera returned HTTP ${res.status}.`
    };
  } catch (err) {
    return {
      ok: false,
      status: 'offline',
      protocol: 'HTTP',
      latencyMs: Date.now() - started,
      message: `Connection failed: ${err.message}`
    };
  }
}

async function checkAndUpdateCamera(camId, actor = { userId: 'system', role: 'system' }) {
  const cameras = loadRawCameras();
  const idx = cameras.findIndex(c => c.id === camId);
  if (idx === -1) {
    const err = new Error('Camera not found.');
    err.statusCode = 404;
    throw err;
  }
  const cam = cameras[idx];
  const prevStatus = cam.status;

  if (cam.type === 'device_webcam') {
    const probe = {
      ok: true,
      status: 'local_ready',
      protocol: 'Browser MediaDevices',
      latencyMs: 0,
      message: 'Local webcam uses browser permission and never probes network hosts.'
    };
    cam.lastCheckedAt = new Date().toISOString();
    cam.lastProbeMessage = probe.message;
    cameras[idx] = cam;
    writeJsonAtomic(CAMERAS_FILE, cameras);
    return { camera: sanitizeCameraForClient(cam), probe };
  }

  let probe;
  const checkUrl = cam.onvifUrl && cam.type === 'authorized_onvif' ? cam.onvifUrl : cam.feedUrl;
  const valid = validateCameraUrl(checkUrl, { allowPrivateLan: Boolean(cam.isLocalLan) });
  if (!valid.ok) {
    probe = { ok: false, status: 'offline', protocol: 'BLOCKED', latencyMs: 0, message: valid.error };
  } else if (cam.type === 'authorized_onvif' || cam.onvifUrl) {
    const onvifTarget = cam.onvifUrl || cam.feedUrl;
    const onvifResult = await probeOnvif(onvifTarget);
    if (cam.feedUrl && cam.feedUrl.startsWith('rtsp')) {
      const rtspResult = await probeRtsp(cam.feedUrl);
      probe = { ...rtspResult, onvif: onvifResult, message: `${rtspResult.message} | ONVIF: ${onvifResult.message}` };
    } else {
      probe = onvifResult;
    }
  } else if (cam.feedUrl.startsWith('rtsp://') || cam.feedUrl.startsWith('rtsps://')) {
    probe = await probeRtsp(cam.feedUrl);
  } else {
    probe = await probeHttpCamera(cam.feedUrl, cam.encryptedCredentials);
  }

  cam.status = probe.status;
  cam.lastCheckedAt = new Date().toISOString();
  cam.latencyMs = probe.latencyMs ?? null;
  cam.lastProbeMessage = probe.message;
  if (probe.ok || probe.status === 'online' || probe.status === 'requires_relay') {
    cam.lastConnectedAt = cam.lastCheckedAt;
  }

  cameras[idx] = cam;
  writeJsonAtomic(CAMERAS_FILE, cameras);

  // Evaluate monitoring rules & generate honest alerts
  const rules = getRules().filter(r => r.enabled && (!r.cameraId || r.cameraId === cam.id));
  const generatedAlerts = [];
  for (const rule of rules) {
    if (rule.condition === 'status_offline' && probe.status === 'offline' && prevStatus !== 'offline') {
      generatedAlerts.push(createAlert({
        severity: rule.severity || 'HIGH',
        type: 'camera_offline',
        cameraId: cam.id,
        cameraName: cam.name,
        ruleId: rule.id,
        message: `Authorized camera "${cam.name}" went OFFLINE: ${probe.message}`
      }));
    } else if (rule.condition === 'auth_failure' && probe.status === 'auth_required') {
      generatedAlerts.push(createAlert({
        severity: rule.severity || 'WARNING',
        type: 'auth_required',
        cameraId: cam.id,
        cameraName: cam.name,
        ruleId: rule.id,
        message: `Camera "${cam.name}" requires valid credentials (${probe.message}).`
      }));
    } else if (rule.condition === 'latency_high' && rule.thresholdMs > 0 && (probe.latencyMs || 0) > rule.thresholdMs) {
      generatedAlerts.push(createAlert({
        severity: rule.severity || 'WARNING',
        type: 'latency_high',
        cameraId: cam.id,
        cameraName: cam.name,
        ruleId: rule.id,
        message: `High latency (${probe.latencyMs} ms > ${rule.thresholdMs} ms) on "${cam.name}".`
      }));
    }
  }

  appendAudit({
    action: 'camera_probed',
    actorId: actor?.userId,
    actorRole: actor?.role,
    cameraId: cam.id,
    cameraName: cam.name,
    status: probe.status,
    detail: probe.message
  });

  return { camera: sanitizeCameraForClient(cam), probe, alerts: generatedAlerts };
}

async function checkAllCameras(actor) {
  const cams = loadRawCameras();
  const results = [];
  for (const cam of cams) {
    try {
      results.push(await checkAndUpdateCamera(cam.id, actor));
    } catch (e) {
      results.push({ camera: sanitizeCameraForClient(cam), probe: { ok: false, status: 'offline', message: e.message }, alerts: [] });
    }
  }
  return results;
}

// ── Snapshot Hash & Scene-Change Check (Authorized Feeds Only) ───────────────
function getSnapshotHistory(cameraId = null, limit = 40) {
  const list = readJson(SNAPSHOTS_FILE, []);
  const filtered = cameraId ? (Array.isArray(list) ? list : []).filter(s => s.cameraId === cameraId) : (Array.isArray(list) ? list : []);
  return filtered.slice(0, limit);
}

function recordSnapshotEvent({ cameraId, cameraName, byteSize = 0, sha256 = null, sourceUrl = '', actor }) {
  const list = readJson(SNAPSHOTS_FILE, []);
  const arr = Array.isArray(list) ? list : [];
  const prev = arr.find(s => s.cameraId === cameraId);
  const changed = Boolean(prev && sha256 && prev.sha256 && prev.sha256 !== sha256);
  const sizeDeltaPct = prev && prev.byteSize > 0 && byteSize > 0
    ? +((Math.abs(byteSize - prev.byteSize) / prev.byteSize) * 100).toFixed(1)
    : 0;

  const entry = {
    id: makeId('snap'),
    cameraId,
    cameraName: String(cameraName || cameraId).slice(0, 80),
    sourceUrl: maskUrlCredentials(sourceUrl),
    byteSize,
    sha256,
    changed,
    sizeDeltaPct,
    capturedBy: actor?.userId || 'owner',
    timestamp: new Date().toISOString()
  };

  writeJsonAtomic(SNAPSHOTS_FILE, [entry, ...arr].slice(0, MAX_SNAPSHOT_ENTRIES));
  appendAudit({
    action: 'snapshot_captured',
    actorId: actor?.userId,
    actorRole: actor?.role,
    cameraId,
    cameraName: entry.cameraName,
    detail: `Authorized snapshot logged (size=${byteSize}B, delta=${sizeDeltaPct}%)`
  });

  if (changed && sizeDeltaPct >= 12) {
    const rule = getRules().find(r => r.enabled && r.condition === 'scene_change');
    if (rule && sizeDeltaPct >= (rule.thresholdPct || 12)) {
      createAlert({
        severity: rule.severity || 'INFO',
        type: 'scene_change',
        cameraId,
        cameraName: entry.cameraName,
        ruleId: rule.id,
        message: `Scene byte-delta of ${sizeDeltaPct}% detected between authorized snapshots for "${entry.cameraName}".`
      });
    }
  }

  return entry;
}

// ── Public Camera Discovery (REAL Official APIs Only) ────────────────────────
const discoveryCache = {
  tfl: { ts: 0, data: [] },
  digitraffic: { ts: 0, data: [] },
  hongkong: { ts: 0, data: [] },
  austin: { ts: 0, data: [] },
  singapore: { ts: 0, data: [] },
  windy: { ts: 0, data: [] }
};

function decodeXmlEntities(str = '') {
  return String(str)
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function extractXmlTag(block, tag) {
  const m = block.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, 'i'));
  return m ? decodeXmlEntities(m[1].trim()) : '';
}

async function fetchHongKongCameras(forceRefresh = false) {
  if (!forceRefresh && discoveryCache.hongkong.data.length > 0 && Date.now() - discoveryCache.hongkong.ts < DISCOVERY_CACHE_TTL_MS) {
    return { ok: true, cached: true, cameras: discoveryCache.hongkong.data, checkedAt: new Date(discoveryCache.hongkong.ts).toISOString() };
  }
  try {
    const res = await fetch('https://static.data.gov.hk/td/traffic-snapshot-images/code/Traffic_Camera_Locations_En.xml', {
      headers: { 'User-Agent': 'JASPER-ArgosAtlas/1.0' },
      signal: AbortSignal.timeout(12000)
    });
    if (!res.ok) throw new Error(`HK Gov API HTTP ${res.status}`);
    const xml = await res.text();
    const blocks = xml.match(/<image>[\s\S]*?<\/image>/gi) || [];
    const checkedAt = new Date().toISOString();
    const list = blocks.map((b) => {
      const key = extractXmlTag(b, 'key');
      const region = extractXmlTag(b, 'region');
      const district = extractXmlTag(b, 'district');
      const desc = extractXmlTag(b, 'description');
      const lat = Number(extractXmlTag(b, 'latitude'));
      const lon = Number(extractXmlTag(b, 'longitude'));
      const url = extractXmlTag(b, 'url');
      if (!key || !url || !url.startsWith('https://')) return null;
      return {
        id: `hk_${key}`,
        externalId: key,
        name: desc || `HK Traffic Cam ${key}`,
        provider: 'hongkong',
        providerName: 'Hong Kong Transport Dept',
        license: 'DATA.GOV.HK Open Data Licence',
        category: 'traffic',
        location: [district, region, 'Hong Kong'].filter(Boolean).join(', '),
        lat,
        lon,
        feedUrl: url,
        videoUrl: '',
        feedKind: 'public_live',
        playbackMode: 'direct_browser',
        status: 'online',
        available: true,
        lastConnectedAt: checkedAt,
        lastCheckedAt: checkedAt
      };
    }).filter(c => c && Number.isFinite(c.lat) && Number.isFinite(c.lon));

    discoveryCache.hongkong = { ts: Date.now(), data: list };
    return { ok: true, cached: false, cameras: list, checkedAt: new Date(discoveryCache.hongkong.ts).toISOString() };
  } catch (err) {
    return { ok: false, error: err.message, cameras: discoveryCache.hongkong.data || [], checkedAt: new Date().toISOString() };
  }
}

async function fetchAustinCameras(forceRefresh = false) {
  if (!forceRefresh && discoveryCache.austin.data.length > 0 && Date.now() - discoveryCache.austin.ts < DISCOVERY_CACHE_TTL_MS) {
    return { ok: true, cached: true, cameras: discoveryCache.austin.data, checkedAt: new Date(discoveryCache.austin.ts).toISOString() };
  }
  try {
    const res = await fetch('https://data.austintexas.gov/resource/b4k4-adkb.json?camera_status=TURNED_ON', {
      headers: { 'User-Agent': 'JASPER-ArgosAtlas/1.0' },
      signal: AbortSignal.timeout(12000)
    });
    if (!res.ok) throw new Error(`Austin DOT API HTTP ${res.status}`);
    const rows = await res.json();
    const checkedAt = new Date().toISOString();
    const list = (Array.isArray(rows) ? rows : []).map((row) => {
      const coords = row?.location?.coordinates || [];
      const lon = Number(coords[0]);
      const lat = Number(coords[1]);
      const url = row.screenshot_address || '';
      if (!row.camera_id || !url.startsWith('https://')) return null;
      return {
        id: `atx_${row.camera_id}`,
        externalId: String(row.camera_id),
        name: String(row.location_name || `Austin Cam ${row.camera_id}`).trim(),
        provider: 'austin',
        providerName: 'Austin TX Mobility DOT',
        license: 'City of Austin Open Data (Public Domain)',
        category: 'traffic',
        location: [row.signal_eng_area ? `${row.signal_eng_area} Austin` : 'Austin', 'TX, USA'].join(', '),
        lat,
        lon,
        feedUrl: url,
        videoUrl: '',
        feedKind: 'public_live',
        playbackMode: 'direct_browser',
        status: row.camera_status === 'TURNED_ON' ? 'online' : 'offline',
        available: row.camera_status === 'TURNED_ON',
        lastConnectedAt: row.modified_date || checkedAt,
        lastCheckedAt: checkedAt
      };
    }).filter(c => c && Number.isFinite(c.lat) && Number.isFinite(c.lon));

    discoveryCache.austin = { ts: Date.now(), data: list };
    return { ok: true, cached: false, cameras: list, checkedAt: new Date(discoveryCache.austin.ts).toISOString() };
  } catch (err) {
    return { ok: false, error: err.message, cameras: discoveryCache.austin.data || [], checkedAt: new Date().toISOString() };
  }
}

async function fetchSingaporeCameras(forceRefresh = false) {
  // Shorter cache TTL (60s) because Singapore rotates signed image URLs frequently
  if (!forceRefresh && discoveryCache.singapore.data.length > 0 && Date.now() - discoveryCache.singapore.ts < 60 * 1000) {
    return { ok: true, cached: true, cameras: discoveryCache.singapore.data, checkedAt: new Date(discoveryCache.singapore.ts).toISOString() };
  }
  try {
    const res = await fetch('https://api.data.gov.sg/v1/transport/traffic-images', {
      headers: { 'User-Agent': 'JASPER-ArgosAtlas/1.0' },
      signal: AbortSignal.timeout(10000)
    });
    if (!res.ok) throw new Error(`Singapore API HTTP ${res.status}`);
    const data = await res.json();
    const cams = data?.items?.[0]?.cameras || [];
    const checkedAt = new Date().toISOString();
    const list = cams.map((c) => {
      const lat = Number(c?.location?.latitude);
      const lon = Number(c?.location?.longitude);
      if (!c.camera_id || !c.image || !c.image.startsWith('https://')) return null;
      const resLabel = c.image_metadata ? ` (${c.image_metadata.width}×${c.image_metadata.height})` : '';
      return {
        id: `sg_${c.camera_id}`,
        externalId: String(c.camera_id),
        name: `Singapore LTA Cam ${c.camera_id}${resLabel}`,
        provider: 'singapore',
        providerName: 'Singapore LTA (data.gov.sg)',
        license: 'Singapore Open Data Licence',
        category: 'traffic',
        location: 'Singapore Expressway Network',
        lat,
        lon,
        feedUrl: c.image,
        videoUrl: '',
        feedKind: 'public_live',
        playbackMode: 'direct_browser',
        status: 'online',
        available: true,
        lastConnectedAt: c.timestamp || data?.items?.[0]?.timestamp || checkedAt,
        lastCheckedAt: checkedAt
      };
    }).filter(c => c && Number.isFinite(c.lat) && Number.isFinite(c.lon));

    discoveryCache.singapore = { ts: Date.now(), data: list };
    return { ok: true, cached: false, cameras: list, checkedAt: new Date(discoveryCache.singapore.ts).toISOString() };
  } catch (err) {
    return { ok: false, error: err.message, cameras: discoveryCache.singapore.data || [], checkedAt: new Date().toISOString() };
  }
}

function interleaveGroups(groups) {
  const result = [];
  let maxLen = 0;
  for (const g of groups) if (g.length > maxLen) maxLen = g.length;
  for (let i = 0; i < maxLen; i++) {
    for (const g of groups) {
      if (i < g.length) result.push(g[i]);
    }
  }
  return result;
}

function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

async function fetchTflCameras(forceRefresh = false) {
  if (!forceRefresh && discoveryCache.tfl.data.length > 0 && Date.now() - discoveryCache.tfl.ts < DISCOVERY_CACHE_TTL_MS) {
    return { ok: true, cached: true, cameras: discoveryCache.tfl.data, checkedAt: new Date(discoveryCache.tfl.ts).toISOString() };
  }
  try {
    const res = await fetch('https://api.tfl.gov.uk/Place/Type/JamCam', {
      headers: { 'User-Agent': 'JASPER-ArgosAtlas/1.0' },
      signal: AbortSignal.timeout(12000)
    });
    if (!res.ok) throw new Error(`TfL API HTTP ${res.status}`);
    const places = await res.json();
    const list = (Array.isArray(places) ? places : []).map((p) => {
      const props = {};
      let lastModified = null;
      for (const ap of (p.additionalProperties || [])) {
        props[ap.key] = ap.value;
        if (ap.modified && (!lastModified || ap.modified > lastModified)) lastModified = ap.modified;
      }
      const available = props.available === 'true';
      return {
        id: `tfl_${p.id}`,
        externalId: p.id,
        name: p.commonName || p.id,
        provider: 'tfl',
        providerName: 'Transport for London (JamCam)',
        license: 'Open Government Licence v2 (Powered by TfL Open Data)',
        category: 'traffic',
        location: `London, UK${props.view ? ` (${props.view})` : ''}`,
        lat: Number(p.lat),
        lon: Number(p.lon),
        feedUrl: props.imageUrl || '',
        videoUrl: props.videoUrl || '',
        feedKind: 'public_live',
        playbackMode: props.videoUrl ? 'direct_video' : 'direct_browser',
        status: available ? 'online' : 'offline',
        available,
        lastConnectedAt: available ? lastModified : null,
        lastCheckedAt: new Date().toISOString(),
        direction: props.view || null
      };
    }).filter(c => Number.isFinite(c.lat) && Number.isFinite(c.lon) && c.feedUrl);

    discoveryCache.tfl = { ts: Date.now(), data: list };
    return { ok: true, cached: false, cameras: list, checkedAt: new Date(discoveryCache.tfl.ts).toISOString() };
  } catch (err) {
    return { ok: false, error: err.message, cameras: discoveryCache.tfl.data || [], checkedAt: new Date().toISOString() };
  }
}

async function fetchDigitrafficCameras(forceRefresh = false) {
  if (!forceRefresh && discoveryCache.digitraffic.data.length > 0 && Date.now() - discoveryCache.digitraffic.ts < DISCOVERY_CACHE_TTL_MS) {
    return { ok: true, cached: true, cameras: discoveryCache.digitraffic.data, checkedAt: new Date(discoveryCache.digitraffic.ts).toISOString() };
  }
  try {
    const res = await fetch('https://tie.digitraffic.fi/api/weathercam/v1/stations', {
      headers: {
        'User-Agent': 'JASPER-ArgosAtlas/1.0',
        'Digitraffic-User': 'JASPER-ArgosAtlas/1.0'
      },
      signal: AbortSignal.timeout(12000)
    });
    if (!res.ok) throw new Error(`Digitraffic API HTTP ${res.status}`);
    const geo = await res.json();
    const features = Array.isArray(geo?.features) ? geo.features : [];
    const list = features.map((f) => {
      const coords = f?.geometry?.coordinates || [];
      const lon = Number(coords[0]);
      const lat = Number(coords[1]);
      const p = f?.properties || {};
      const presets = Array.isArray(p.presets) ? p.presets : [];
      const primary = presets.find(x => x.inCollection) || presets[0];
      if (!primary?.id) return null;
      const gathering = p.collectionStatus === 'GATHERING';
      return {
        id: `fin_${p.id || f.id}`,
        externalId: primary.id,
        name: (p.name || f.id || 'Station').replace(/_/g, ' '),
        provider: 'digitraffic',
        providerName: 'Fintraffic Digitraffic (Finland)',
        license: 'Creative Commons Attribution 4.0 (CC BY 4.0)',
        category: 'weather',
        location: `Finland — Station ${p.id || f.id}`,
        lat,
        lon,
        feedUrl: `https://weathercam.digitraffic.fi/${primary.id}.jpg`,
        videoUrl: '',
        presets: presets.slice(0, 4).map(pr => ({
          id: pr.id,
          url: `https://weathercam.digitraffic.fi/${pr.id}.jpg`,
          active: Boolean(pr.inCollection)
        })),
        feedKind: 'public_live',
        playbackMode: 'direct_browser',
        status: gathering ? 'online' : 'offline',
        available: gathering,
        lastConnectedAt: gathering ? (p.dataUpdatedTime || geo.dataUpdatedTime || null) : null,
        lastCheckedAt: new Date().toISOString()
      };
    }).filter(c => c && Number.isFinite(c.lat) && Number.isFinite(c.lon));

    discoveryCache.digitraffic = { ts: Date.now(), data: list };
    return { ok: true, cached: false, cameras: list, checkedAt: new Date(discoveryCache.digitraffic.ts).toISOString() };
  } catch (err) {
    return { ok: false, error: err.message, cameras: discoveryCache.digitraffic.data || [], checkedAt: new Date().toISOString() };
  }
}

async function fetchWindyCameras(q = '') {
  const apiKey = process.env.WINDY_API_KEY;
  if (!apiKey || !apiKey.trim()) {
    return {
      ok: false,
      status: 'api_key_required',
      error: 'WINDY_API_KEY is not configured in server environment.',
      cameras: [],
      checkedAt: new Date().toISOString()
    };
  }
  try {
    const params = new URLSearchParams({ limit: '25', include: 'images,location' });
    const res = await fetch(`https://api.windy.com/webcams/api/v3/webcams?${params.toString()}`, {
      headers: { 'x-windy-api-key': apiKey.trim(), 'User-Agent': 'JASPER-ArgosAtlas/1.0' },
      signal: AbortSignal.timeout(10000)
    });
    if (!res.ok) throw new Error(`Windy API HTTP ${res.status}`);
    const data = await res.json();
    const list = (Array.isArray(data?.webcams) ? data.webcams : []).map((w) => ({
      id: `windy_${w.webcamId}`,
      externalId: String(w.webcamId),
      name: w.title || `Webcam ${w.webcamId}`,
      provider: 'windy',
      providerName: 'Windy Webcams API',
      license: 'Windy API Terms',
      category: 'weather',
      location: [w.location?.city, w.location?.country].filter(Boolean).join(', ') || 'Public Webcam',
      lat: Number(w.location?.latitude),
      lon: Number(w.location?.longitude),
      feedUrl: w.images?.current?.preview || w.images?.current?.thumbnail || '',
      videoUrl: '',
      feedKind: 'public_live',
      playbackMode: 'direct_browser',
      status: w.status === 'active' ? 'online' : 'offline',
      available: w.status === 'active',
      lastConnectedAt: w.lastUpdatedOn || null,
      lastCheckedAt: new Date().toISOString()
    })).filter(c => Number.isFinite(c.lat) && Number.isFinite(c.lon) && c.feedUrl && (!q || c.name.toLowerCase().includes(q.toLowerCase()) || c.location.toLowerCase().includes(q.toLowerCase())));
    return { ok: true, cameras: list, checkedAt: new Date().toISOString() };
  } catch (err) {
    return { ok: false, status: 'offline', error: err.message, cameras: [], checkedAt: new Date().toISOString() };
  }
}

async function discoverPublicCameras({ provider = 'all', q = '', category = 'all', availableOnly = false, lat = null, lon = null, radiusKm = null, limit = 120, refresh = false } = {}) {
  const providersMeta = [];
  const providerGroups = [];

  const wantTfl = provider === 'all' || provider === 'tfl';
  const wantFin = provider === 'all' || provider === 'digitraffic';
  const wantHk = provider === 'all' || provider === 'hongkong';
  const wantAustin = provider === 'all' || provider === 'austin';
  const wantSg = provider === 'all' || provider === 'singapore';
  const wantWindy = provider === 'all' || provider === 'windy';

  const [tflRes, finRes, hkRes, austinRes, sgRes, windyRes] = await Promise.all([
    wantTfl ? fetchTflCameras(refresh) : Promise.resolve(null),
    wantFin ? fetchDigitrafficCameras(refresh) : Promise.resolve(null),
    wantHk ? fetchHongKongCameras(refresh) : Promise.resolve(null),
    wantAustin ? fetchAustinCameras(refresh) : Promise.resolve(null),
    wantSg ? fetchSingaporeCameras(refresh) : Promise.resolve(null),
    wantWindy ? fetchWindyCameras(q) : Promise.resolve(null)
  ]);

  const register = (id, name, res) => {
    if (!res) return;
    providersMeta.push({
      id,
      name,
      status: res.ok ? 'online' : (res.status || 'offline'),
      totalAvailable: res.cameras.length,
      cached: Boolean(res.cached),
      error: res.error || null,
      checkedAt: res.checkedAt
    });
    if (res.cameras.length > 0) providerGroups.push(res.cameras);
  };

  register('tfl', 'Transport for London (JamCam)', tflRes);
  register('digitraffic', 'Fintraffic Digitraffic (Finland)', finRes);
  register('hongkong', 'Hong Kong Transport Dept', hkRes);
  register('austin', 'Austin TX Mobility DOT', austinRes);
  register('singapore', 'Singapore LTA (data.gov.sg)', sgRes);
  register('windy', 'Windy Webcams API v3', windyRes);

  // Interleave across countries when browsing all so users see a diverse global feed immediately
  const query = String(q || '').trim().toLowerCase();
  const filterList = (list) => {
    let out = list;
    if (query) {
      out = out.filter(c =>
        c.name.toLowerCase().includes(query) ||
        c.location.toLowerCase().includes(query) ||
        c.providerName.toLowerCase().includes(query)
      );
    }
    if (category && category !== 'all') {
      out = out.filter(c => c.category === category);
    }
    if (availableOnly) {
      out = out.filter(c => c.available);
    }
    return out;
  };

  const filteredGroups = providerGroups.map(g => filterList(g)).filter(g => g.length > 0);
  // Keep live cameras ahead of offline inside each provider group
  for (const g of filteredGroups) g.sort((a, b) => Number(b.available) - Number(a.available));
  let combined = provider === 'all' ? interleaveGroups(filteredGroups) : filteredGroups.flat();

  const hasGeo = Number.isFinite(Number(lat)) && Number.isFinite(Number(lon)) && lat !== null && lon !== null;
  if (hasGeo) {
    const la = Number(lat);
    const lo = Number(lon);
    combined = combined.map(c => ({ ...c, distanceKm: +haversineKm(la, lo, c.lat, c.lon).toFixed(2) }));
    if (Number.isFinite(Number(radiusKm)) && Number(radiusKm) > 0) {
      combined = combined.filter(c => c.distanceKm <= Number(radiusKm));
    }
    combined.sort((a, b) => a.distanceKm - b.distanceKm);
  }

  const totalMatched = combined.length;
  const maxLimit = Math.min(300, Math.max(1, Number(limit) || 120));

  return {
    providers: providersMeta,
    totalMatched,
    returned: Math.min(totalMatched, maxLimit),
    cameras: combined.slice(0, maxLimit),
    fetchedAt: new Date().toISOString()
  };
}

// ── AI Summary Engine (Real Telemetry + Optional LLM Enrichment) ─────────────
async function generateAiSurveillanceSummary({ question = '', satelliteContext = null, agentEngine = null, userId = 'jwalant' } = {}) {
  const cameras = loadRawCameras().map(sanitizeCameraForClient);
  const alerts = getAlerts(50);
  const rules = getRules();
  const snapshots = getSnapshotHistory(null, 25);

  const stats = {
    totalRegistered: cameras.length,
    online: cameras.filter(c => c.status === 'online').length,
    offline: cameras.filter(c => c.status === 'offline').length,
    authRequired: cameras.filter(c => c.status === 'auth_required').length,
    requiresRelay: cameras.filter(c => c.status === 'requires_relay').length,
    localReady: cameras.filter(c => c.status === 'local_ready').length,
    unknown: cameras.filter(c => c.status === 'unknown').length,
    unackedAlerts: alerts.filter(a => !a.acknowledged).length,
    activeRules: rules.filter(r => r.enabled).length,
    sceneChangesDetected: snapshots.filter(s => s.changed).length,
    publicProvidersCached: {
      tfl: discoveryCache.tfl.data.length,
      digitraffic: discoveryCache.digitraffic.data.length,
      hongkong: discoveryCache.hongkong.data.length,
      austin: discoveryCache.austin.data.length,
      singapore: discoveryCache.singapore.data.length,
      windyConfigured: Boolean(process.env.WINDY_API_KEY)
    }
  };

  const failedCams = cameras
    .filter(c => c.status === 'offline' || c.status === 'degraded' || c.status === 'auth_required')
    .map(c => `- ${c.name} (${c.status}): ${c.lastProbeMessage || 'no details'}`);

  const deterministicLines = [
    `SURVEILLANCE AVAILABILITY BRIEFING (${new Date().toISOString()})`,
    `Registered Authorized Sources: ${stats.totalRegistered} | Online: ${stats.online} | Offline: ${stats.offline} | Auth Required: ${stats.authRequired} | RTSP Relay Needed: ${stats.requiresRelay} | Local Webcam Ready: ${stats.localReady} | Unchecked: ${stats.unknown}`,
    `Alerts: ${stats.unackedAlerts} unacknowledged | Active Rules: ${stats.activeRules} | Recent Scene Deltas: ${stats.sceneChangesDetected}`,
    `Public Discovery Cache: TfL=${stats.publicProvidersCached.tfl}, Finland=${stats.publicProvidersCached.digitraffic}, HongKong=${stats.publicProvidersCached.hongkong}, AustinTX=${stats.publicProvidersCached.austin}, Singapore=${stats.publicProvidersCached.singapore}, Windy=${stats.publicProvidersCached.windyConfigured ? 'configured' : 'key required'}`
  ];
  if (failedCams.length > 0) {
    deterministicLines.push('', 'Technical Issues Detected:', ...failedCams);
  } else {
    deterministicLines.push('', 'Technical Issues Detected: None among checked cameras.');
  }
  if (satelliteContext) {
    deterministicLines.push('', `Satellite Context: Layer=${satelliteContext.layer || 'trueColor'}, Date=${satelliteContext.date || 'latest'}, Source=${satelliteContext.source || 'NASA GIBS'}`);
  }
  const deterministicSummary = deterministicLines.join('\n');

  let aiNarrative = null;
  let source = 'deterministic_telemetry_summary';

  if (agentEngine?.processQuery && (question || '').trim()) {
    try {
      const prompt = `You are J.A.S.P.E.R. Sentinel AI analyzing authorized surveillance telemetry (NO credentials or personal identification).
Telemetry Summary:
${deterministicSummary}

User Question: ${String(question).trim()}

Provide a concise, factual operational assessment clearly distinguishing verified telemetry from analytical recommendations.`;
      const res = await agentEngine.processQuery({ query: prompt, userId });
      const text = (res?.response || res?.text || '').trim();
      if (text) {
        aiNarrative = text;
        source = 'agent_engine';
      }
    } catch {
      // Fall back honestly to deterministic telemetry summary
    }
  }

  return {
    source,
    stats,
    summary: aiNarrative || deterministicSummary,
    telemetryReport: deterministicSummary,
    generatedAt: new Date().toISOString()
  };
}

module.exports = {
  encryptSecret,
  decryptSecret,
  maskUrlCredentials,
  stripUrlCredentials,
  isBlockedHost,
  validateCameraUrl,
  resolveUserRole,
  getPermissionsForRole,
  getAuditLog,
  appendAudit,
  getAlerts,
  createAlert,
  acknowledgeAlert,
  getRules,
  addRule,
  deleteRule,
  listCamerasForRole,
  getCameraByIdRaw,
  sanitizeCameraForClient,
  addCamera,
  updateCamera,
  deleteCamera,
  probeRtsp,
  probeOnvif,
  probeHttpCamera,
  checkAndUpdateCamera,
  checkAllCameras,
  getSnapshotHistory,
  recordSnapshotEvent,
  discoverPublicCameras,
  generateAiSurveillanceSummary
};
