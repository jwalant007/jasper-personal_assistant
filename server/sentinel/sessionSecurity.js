/**
 * J.A.S.P.E.R. OS — Sprint 04 Part 03: Authentication & Session Protection
 *
 * Manages session metadata safely:
 *   - Stores SHA-256 hash of session tokens (NEVER plaintext tokens!)
 *   - Session expiration, revocation, concurrent session listing & activity history
 *   - Session-fixation protection (mints fresh session ID on every login/rotation)
 *   - Suspicious IP / User-Agent drift detection
 *   - CSRF token issuance & constant-time verification
 */
'use strict';

const crypto = require('crypto');
const { readJson, writeJsonAtomic } = require('../os4/storage');
const monitor = require('./securityMonitor');

const SESSIONS_FILE = 'sentinel_sessions.json';
const MAX_SESSIONS = 200;
const DEFAULT_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

function hashVal(v) {
  return crypto.createHash('sha256').update(String(v || '')).digest('hex');
}

function loadSessions() {
  const list = readJson(SESSIONS_FILE, []);
  return Array.isArray(list) ? list : [];
}

function saveSessions(list) {
  writeJsonAtomic(SESSIONS_FILE, list.slice(0, MAX_SESSIONS));
}

function pruneExpired(list) {
  const now = Date.now();
  let changed = false;
  for (const s of list) {
    if (s.status === 'ACTIVE' && Date.parse(s.expiresAt) <= now) {
      s.status = 'EXPIRED';
      changed = true;
    }
  }
  return changed;
}

function createSession({ ownerId, role = 'user', ip = null, userAgent = '', ttlMs = DEFAULT_TTL_MS } = {}) {
  const owner = String(ownerId || '').trim().toLowerCase();
  const sessionId = `ssn_${Date.now()}_${crypto.randomBytes(6).toString('hex')}`;
  const rawToken = `stk_${crypto.randomBytes(24).toString('hex')}`;
  const csrfToken = crypto.randomBytes(18).toString('hex');
  const now = new Date().toISOString();

  const session = {
    sessionId,
    ownerId: owner,
    role: String(role || 'user').toLowerCase(),
    tokenHash: hashVal(rawToken),
    csrfHash: hashVal(csrfToken),
    ip: ip ? String(ip).slice(0, 64) : null,
    userAgent: String(userAgent || '').slice(0, 180),
    status: 'ACTIVE', // ACTIVE | REVOKED | EXPIRED
    suspicious: false,
    createdAt: now,
    lastActivityAt: now,
    expiresAt: new Date(Date.now() + Math.max(60000, Number(ttlMs) || DEFAULT_TTL_MS)).toISOString()
  };

  const list = loadSessions();
  pruneExpired(list);
  list.unshift(session);
  saveSessions(list);

  monitor.recordSecurityEvent({
    ownerId: owner,
    category: 'session',
    eventType: 'session.created',
    severity: 'INFO',
    message: `New session created for ${owner}.`,
    ip
  });

  // Never store plaintext token; return rawToken once upon creation
  return {
    sessionId,
    sessionToken: rawToken,
    csrfToken,
    expiresAt: session.expiresAt,
    session: sanitizeSession(session)
  };
}

function sanitizeSession(s) {
  return {
    sessionId: s.sessionId,
    ownerId: s.ownerId,
    role: s.role,
    ip: s.ip,
    userAgent: s.userAgent,
    status: s.status,
    suspicious: Boolean(s.suspicious),
    createdAt: s.createdAt,
    lastActivityAt: s.lastActivityAt,
    expiresAt: s.expiresAt
  };
}

function validateSession({ sessionToken, ip = null, userAgent = '' } = {}) {
  if (!sessionToken || typeof sessionToken !== 'string') {
    return { ok: false, error_code: 'MISSING_SESSION_TOKEN', error: 'Session token required.' };
  }
  const list = loadSessions();
  pruneExpired(list);
  const h = hashVal(sessionToken);
  const s = list.find(x => x.tokenHash === h);
  if (!s) return { ok: false, error_code: 'SESSION_NOT_FOUND', error: 'Invalid session.' };
  if (s.status === 'REVOKED') return { ok: false, error_code: 'SESSION_REVOKED', error: 'Session has been revoked.' };
  if (s.status === 'EXPIRED' || Date.parse(s.expiresAt) <= Date.now()) {
    s.status = 'EXPIRED';
    saveSessions(list);
    return { ok: false, error_code: 'SESSION_EXPIRED', error: 'Session has expired.' };
  }

  // Detect suspicious IP / User-Agent drift
  let suspicious = false;
  if (s.ip && ip && s.ip !== ip) suspicious = true;
  if (s.userAgent && userAgent && s.userAgent.slice(0, 60) !== String(userAgent).slice(0, 60)) suspicious = true;
  if (suspicious) {
    s.suspicious = true;
    monitor.recordSecurityEvent({
      ownerId: s.ownerId,
      category: 'session',
      eventType: 'session.suspicious_drift',
      severity: 'HIGH',
      message: `Session ${s.sessionId} observed IP/User-Agent change.`,
      ip
    });
  }

  s.lastActivityAt = new Date().toISOString();
  saveSessions(list);
  return { ok: true, session: sanitizeSession(s), suspicious };
}

function verifyCsrf({ sessionId, csrfToken } = {}) {
  if (!sessionId || !csrfToken) return false;
  const s = loadSessions().find(x => x.sessionId === sessionId && x.status === 'ACTIVE');
  if (!s) return false;
  const a = Buffer.from(s.csrfHash, 'hex');
  const b = Buffer.from(hashVal(csrfToken), 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function listSessions({ ownerId, isOwner = false } = {}) {
  const list = loadSessions();
  if (pruneExpired(list)) saveSessions(list);
  const owner = String(ownerId || '').trim().toLowerCase();
  return (isOwner ? list : list.filter(s => s.ownerId === owner)).map(sanitizeSession);
}

function revokeSession({ ownerId, sessionId, isOwner = false } = {}) {
  const list = loadSessions();
  const s = list.find(x => x.sessionId === sessionId);
  if (!s) return { ok: false, statusCode: 404, error: 'Session not found.' };
  if (!isOwner && s.ownerId !== String(ownerId || '').trim().toLowerCase()) {
    return { ok: false, statusCode: 403, error: 'Cannot revoke another user\'s session.' };
  }
  s.status = 'REVOKED';
  s.revokedAt = new Date().toISOString();
  s.revokedBy = String(ownerId || '').toLowerCase();
  saveSessions(list);
  monitor.recordSecurityEvent({
    ownerId: s.ownerId,
    category: 'session',
    eventType: 'session.revoked',
    severity: 'MEDIUM',
    message: `Session ${sessionId} revoked by ${s.revokedBy}.`
  });
  return { ok: true, session: sanitizeSession(s) };
}

module.exports = {
  createSession,
  validateSession,
  verifyCsrf,
  listSessions,
  revokeSession
};
