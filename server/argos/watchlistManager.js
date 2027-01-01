/**
 * J.A.S.P.E.R. OS — Sprint 05 Part 13: Public-Source Watchlists & Alerts
 *
 * Monitors permitted public URLs/RSS feeds only (never private individuals or restricted pages).
 */
'use strict';

const crypto = require('crypto');
const { readJson, writeJsonAtomic } = require('../os4/storage');
const { validateSafeExternalUrl } = require('../sentinel/apiSecurity');

const WATCH_FILE = 'argos_watchlists.json';

function loadWatches() {
  const list = readJson(WATCH_FILE, []);
  return Array.isArray(list) ? list : [];
}

function saveWatches(list) {
  writeJsonAtomic(WATCH_FILE, list.slice(0, 100));
}

function createWatch({ ownerId, name, url, category = 'public_rss', intervalMinutes = 60 } = {}) {
  const owner = String(ownerId || '').trim().toLowerCase();
  if (category === 'private_individual') {
    return { ok: false, statusCode: 403, error_code: 'PRIVATE_MONITORING_BLOCKED', error: 'Monitoring private individuals is prohibited.' };
  }
  const check = validateSafeExternalUrl(url);
  if (!check.ok) return { ok: false, statusCode: 400, ...check };

  const entry = {
    watchId: `wtc_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
    ownerId: owner,
    name: String(name || check.host).slice(0, 100),
    url: check.url,
    category: ['public_rss', 'public_page', 'organization', 'public_event'].includes(category) ? category : 'public_page',
    intervalMinutes: Math.max(15, Math.min(1440, Number(intervalMinutes) || 60)),
    status: 'ACTIVE',
    lastContentHash: null,
    lastCheckedAt: null,
    alerts: [],
    createdAt: new Date().toISOString()
  };
  const list = loadWatches();
  list.unshift(entry);
  saveWatches(list);
  return { ok: true, watch: entry };
}

function listWatches({ ownerId } = {}) {
  const owner = String(ownerId || '').trim().toLowerCase();
  return loadWatches().filter(w => w.ownerId === owner);
}

function setWatchStatus({ ownerId, watchId, status } = {}) {
  const list = loadWatches();
  const w = list.find(x => x.watchId === watchId);
  if (!w) return { ok: false, statusCode: 404, error: 'Watchlist entry not found.' };
  if (w.ownerId !== String(ownerId || '').trim().toLowerCase()) return { ok: false, statusCode: 403, error: 'Forbidden.' };
  if (!['ACTIVE', 'PAUSED'].includes(status)) return { ok: false, statusCode: 400, error: 'Status must be ACTIVE or PAUSED.' };
  w.status = status;
  saveWatches(list);
  return { ok: true, watch: w };
}

function deleteWatch({ ownerId, watchId } = {}) {
  const list = loadWatches();
  const found = list.find(x => x.watchId === watchId);
  if (!found) return { ok: false, statusCode: 404, error: 'Watchlist entry not found.' };
  if (found.ownerId !== String(ownerId || '').trim().toLowerCase()) return { ok: false, statusCode: 403, error: 'Forbidden.' };
  saveWatches(list.filter(x => x.watchId !== watchId));
  return { ok: true, deletedId: watchId };
}

module.exports = {
  createWatch,
  listWatches,
  setWatchStatus,
  deleteWatch
};
