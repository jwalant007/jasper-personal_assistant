/**
 * J.A.S.P.E.R. OS — Sprint 06 Parts 04 & 10: Local-First Bridge & Offline Queue
 */
'use strict';

const os = require('os');
const crypto = require('crypto');
const { readJson, writeJsonAtomic } = require('../os4/storage');
const { checkReplayNonce } = require('./ecosystemSecurity');

const QUEUE_FILE = 'ecosystem_offline_queue.json';

function getLocalCloudStatus() {
  const isCloud = Boolean(process.env.RENDER || process.env.NODE_ENV === 'production');
  return {
    localHost: {
      platform: os.platform(),
      arch: os.arch(),
      hostname: os.hostname(),
      uptimeSec: Math.round(os.uptime())
    },
    mode: isCloud ? 'cloud' : 'local_first',
    offlineCapableFeatures: ['device_registry', 'pairing_validation', 'offline_message_queue', 'local_automation_rules'],
    cloudDependentFeatures: ['cloud_llm_inference', 'remote_osint_search', 'ntfy_push_delivery']
  };
}

function enqueueOfflineMessage({ ownerId, deviceId, action, payload = {} } = {}) {
  const list = readJson(QUEUE_FILE, []);
  const items = Array.isArray(list) ? list : [];
  const msg = {
    msgId: `off_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
    ownerId: String(ownerId || '').toLowerCase(),
    deviceId,
    action: String(action || '').slice(0, 80),
    payload,
    status: 'QUEUED',
    retries: 0,
    createdAt: new Date().toISOString()
  };
  items.push(msg);
  writeJsonAtomic(QUEUE_FILE, items.slice(-200));
  return { ok: true, message: msg };
}

function listOfflineQueue({ ownerId } = {}) {
  const owner = String(ownerId || '').toLowerCase();
  const list = readJson(QUEUE_FILE, []);
  return (Array.isArray(list) ? list : []).filter(m => m.ownerId === owner);
}

function receiveHeartbeat({ deviceId, nonce, timestamp } = {}) {
  const replay = checkReplayNonce({ deviceId, nonce, timestamp });
  if (!replay.ok) return replay;
  return { ok: true, deviceId, receivedAt: new Date().toISOString() };
}

module.exports = {
  getLocalCloudStatus,
  enqueueOfflineMessage,
  listOfflineQueue,
  receiveHeartbeat
};
