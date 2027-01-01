/**
 * J.A.S.P.E.R. OS — Sprint 06 Parts 02 & 09: Secure Device Pairing
 *
 * Short-lived, single-use, SHA-256-hashed pairing tokens (QR-ready payload).
 * Plaintext tokens are returned ONCE on issuance and NEVER persisted at rest.
 */
'use strict';

const crypto = require('crypto');
const { readJson, writeJsonAtomic } = require('../os4/storage');
const registry = require('./deviceRegistry');
const { recordDeviceAudit } = require('./ecosystemSecurity');

const PAIRING_FILE = 'ecosystem_pairings.json';
const DEFAULT_TTL_MS = 5 * 60 * 1000;

function sha256(v) {
  return crypto.createHash('sha256').update(String(v || '')).digest('hex');
}

function loadPairings() {
  const list = readJson(PAIRING_FILE, []);
  return Array.isArray(list) ? list : [];
}

function savePairings(list) {
  writeJsonAtomic(PAIRING_FILE, list.slice(0, 150));
}

function initiatePairing({ ownerId, deviceId, ttlMs = DEFAULT_TTL_MS } = {}) {
  const devRes = registry.getDevice({ ownerId, deviceId });
  if (!devRes.ok) return devRes;

  const pairingId = `pr_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const rawToken = `jpr_${crypto.randomBytes(18).toString('hex')}`;
  const expiresAt = new Date(Date.now() + Math.max(30000, Math.min(15 * 60 * 1000, Number(ttlMs) || DEFAULT_TTL_MS))).toISOString();

  const record = {
    pairingId,
    ownerId: devRes.device.ownerId,
    deviceId,
    tokenHash: sha256(rawToken),
    status: 'PENDING', // PENDING | PAIRED | EXPIRED | REVOKED
    createdAt: new Date().toISOString(),
    expiresAt,
    completedAt: null
  };
  const list = loadPairings();
  list.unshift(record);
  savePairings(list);

  recordDeviceAudit({ ownerId, eventType: 'pairing.initiated', message: `Pairing initiated for device ${deviceId}.` });
  return {
    ok: true,
    pairingId,
    deviceId,
    pairingToken: rawToken, // Returned once only — never stored plaintext
    expiresAt,
    qrPayload: JSON.stringify({ v: 1, pairingId, deviceId, token: rawToken, expiresAt })
  };
}

function completePairing({ ownerId, pairingId, pairingToken } = {}) {
  const list = loadPairings();
  const rec = list.find(p => p.pairingId === pairingId);
  if (!rec) return { ok: false, statusCode: 404, error_code: 'PAIRING_NOT_FOUND', error: 'Pairing request not found.' };
  if (rec.ownerId !== String(ownerId || '').trim().toLowerCase()) {
    return { ok: false, statusCode: 403, error_code: 'FORBIDDEN_PAIRING', error: 'Cannot complete another user\'s pairing.' };
  }
  if (rec.status === 'PAIRED') {
    return { ok: false, statusCode: 409, error_code: 'PAIRING_REPLAY_BLOCKED', error: 'Pairing token already used.' };
  }
  if (rec.status === 'REVOKED') {
    return { ok: false, statusCode: 403, error_code: 'PAIRING_REVOKED', error: 'Pairing request was revoked.' };
  }
  if (Date.parse(rec.expiresAt) <= Date.now()) {
    rec.status = 'EXPIRED';
    savePairings(list);
    return { ok: false, statusCode: 410, error_code: 'PAIRING_EXPIRED', error: 'Pairing token has expired.' };
  }
  const a = Buffer.from(rec.tokenHash, 'hex');
  const b = Buffer.from(sha256(pairingToken), 'hex');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { ok: false, statusCode: 401, error_code: 'INVALID_PAIRING_TOKEN', error: 'Invalid pairing token.' };
  }

  rec.status = 'PAIRED';
  rec.completedAt = new Date().toISOString();
  savePairings(list);

  const upd = registry.updateDevice({
    ownerId: rec.ownerId,
    deviceId: rec.deviceId,
    patch: { permissionStatus: 'AUTHORIZED', connectionStatus: 'CONNECTED', errorState: null }
  });

  recordDeviceAudit({ ownerId: rec.ownerId, eventType: 'pairing.completed', message: `Device ${rec.deviceId} paired successfully.` });
  return { ok: true, pairingId: rec.pairingId, device: upd.device };
}

function revokePairing({ ownerId, pairingId } = {}) {
  const list = loadPairings();
  const rec = list.find(p => p.pairingId === pairingId);
  if (!rec) return { ok: false, statusCode: 404, error: 'Pairing record not found.' };
  if (rec.ownerId !== String(ownerId || '').trim().toLowerCase()) return { ok: false, statusCode: 403, error: 'Forbidden.' };
  rec.status = 'REVOKED';
  savePairings(list);
  registry.updateDevice({ ownerId: rec.ownerId, deviceId: rec.deviceId, patch: { permissionStatus: 'REVOKED', connectionStatus: 'DISCONNECTED' } });
  recordDeviceAudit({ ownerId: rec.ownerId, eventType: 'pairing.revoked', severity: 'MEDIUM', message: `Revoked pairing ${pairingId}.` });
  return { ok: true, pairingId, status: 'REVOKED' };
}

function listPairings({ ownerId } = {}) {
  const owner = String(ownerId || '').trim().toLowerCase();
  return loadPairings()
    .filter(p => p.ownerId === owner)
    .map(({ tokenHash, ...pub }) => pub);
}

module.exports = {
  initiatePairing,
  completePairing,
  revokePairing,
  listPairings
};
