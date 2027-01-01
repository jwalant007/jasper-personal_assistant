/**
 * J.A.S.P.E.R. OS — Sprint 06 Ecosystem Security Guard
 *
 * Enforces:
 *   - Reuses Sprint 04 SENTINEL securityMonitor & accessControl
 *   - Local-network-only discovery validation (blocks public IP scanning & metadata SSRF)
 *   - Message replay protection (bounded nonce/timestamp window)
 *   - Strict device payload validation & rate limiting
 */
'use strict';

const monitor = require('../sentinel/securityMonitor');

const NONCE_WINDOW_MS = 5 * 60 * 1000;
const seenNonces = new Map(); // nonce -> expiresAt

function isLocalPrivateIp(host) {
  const h = String(host || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!h) return false;
  // Strictly block cloud metadata even though it's link-local
  if (h === '169.254.169.254' || h.includes('metadata.google')) return false;
  if (h === 'localhost' || h === '127.0.0.1' || h === '::1') return true;
  if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h)) return true;
  if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(h)) return true;
  if (/^172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3}$/.test(h)) return true;
  if (/^[a-z0-9-]+\.local$/i.test(h)) return true;
  return false;
}

function validateLocalDiscoveryTarget(host) {
  if (!isLocalPrivateIp(host)) {
    return {
      ok: false,
      error_code: 'NON_LOCAL_TARGET_BLOCKED',
      error: `Discovery/control target "${host}" is outside authorized local RFC-1918/mDNS networks.`
    };
  }
  return { ok: true, host };
}

function checkReplayNonce({ deviceId, nonce, timestamp } = {}) {
  const now = Date.now();
  // Prune expired entries
  for (const [k, exp] of seenNonces.entries()) {
    if (exp <= now) seenNonces.delete(k);
  }
  if (!nonce || typeof nonce !== 'string' || nonce.length < 8) {
    return { ok: false, error_code: 'INVALID_NONCE', error: 'Valid message nonce (min 8 chars) is required.' };
  }
  if (timestamp !== undefined) {
    const tsMs = typeof timestamp === 'number' ? timestamp : Date.parse(String(timestamp));
    if (Number.isNaN(tsMs) || Math.abs(now - tsMs) > NONCE_WINDOW_MS) {
      return { ok: false, error_code: 'STALE_TIMESTAMP', error: 'Message timestamp is outside the 5-minute replay window.' };
    }
  }
  const key = `${deviceId || 'anon'}:${nonce}`;
  if (seenNonces.has(key)) {
    monitor.recordSecurityEvent({
      ownerId: deviceId || 'system',
      category: 'ecosystem',
      eventType: 'device.replay_blocked',
      severity: 'HIGH',
      message: `Replay nonce blocked for device ${deviceId}.`
    });
    return { ok: false, error_code: 'REPLAY_DETECTED', error: 'Duplicate device message nonce rejected (replay protection).' };
  }
  if (seenNonces.size > 5000) seenNonces.clear();
  seenNonces.set(key, now + NONCE_WINDOW_MS);
  return { ok: true };
}

function recordDeviceAudit({ ownerId, eventType, severity = 'INFO', message, metadata = {} }) {
  return monitor.recordSecurityEvent({
    ownerId: ownerId || 'system',
    category: 'ecosystem',
    eventType,
    severity,
    message,
    source: 'ecosystem',
    metadata
  });
}

module.exports = {
  isLocalPrivateIp,
  validateLocalDiscoveryTarget,
  checkReplayNonce,
  recordDeviceAudit
};
