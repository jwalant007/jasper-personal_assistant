/**
 * J.A.S.P.E.R. OS — Sprint 03 Part 14: Automation History & Audit Log
 *
 * Security invariants:
 *   - Strict per-user isolation on reads and searches
 *   - Secrets, API keys, tokens, and passwords automatically redacted before persistence
 *   - Immutable history records (no edit/delete API exposed to users or agents)
 *   - Honest rollbackAvailability flag
 */
'use strict';

const crypto = require('crypto');
const { readJson, writeJsonAtomic } = require('../os4/storage');
const { redactString } = require('../core/logger');

const HISTORY_FILE = 'automation_history.json';
const MAX_RECORDS = 500;

function loadHistory() {
  const list = readJson(HISTORY_FILE, []);
  return Array.isArray(list) ? list : [];
}

function saveHistory(list) {
  writeJsonAtomic(HISTORY_FILE, list.slice(0, MAX_RECORDS));
}

function sanitizeDeep(value, depth = 0) {
  if (depth > 4) return '[TRUNCATED]';
  if (typeof value === 'string') return redactString(value).slice(0, 1200);
  if (Array.isArray(value)) return value.slice(0, 25).map(v => sanitizeDeep(v, depth + 1));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (/password|token|secret|api[_-]?key|authorization|cookie/i.test(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = sanitizeDeep(v, depth + 1);
      }
    }
    return out;
  }
  return value;
}

function recordEntry({
  ownerId,
  taskId = null,
  action,
  category = 'automation',
  approvalStatus = 'NOT_REQUIRED',
  status = 'COMPLETED',
  summary = '',
  error = null,
  modifiedFiles = [],
  backupIds = [],
  rollbackAvailable = false,
  details = {}
} = {}) {
  const owner = String(ownerId || '').trim().toLowerCase();
  if (!owner) return null;

  const entry = {
    historyId: `hist_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
    ownerId: owner,
    taskId,
    action: String(action || 'unknown').slice(0, 80),
    category: String(category || 'automation').slice(0, 40),
    approvalStatus: String(approvalStatus || 'NOT_REQUIRED'),
    status: String(status || 'COMPLETED'),
    summary: redactString(String(summary || '')).slice(0, 400),
    error: error ? redactString(String(error)).slice(0, 400) : null,
    modifiedFiles: Array.isArray(modifiedFiles) ? modifiedFiles.map(f => redactString(String(f))).slice(0, 50) : [],
    backupIds: Array.isArray(backupIds) ? backupIds.map(String).slice(0, 25) : [],
    rollbackAvailable: Boolean(rollbackAvailable && Array.isArray(backupIds) && backupIds.length > 0),
    details: sanitizeDeep(details),
    timestamp: new Date().toISOString()
  };

  const list = loadHistory();
  list.unshift(entry);
  saveHistory(list);
  return entry;
}

function listHistory({ ownerId, query = '', action = null, status = null, limit = 100 } = {}) {
  const owner = String(ownerId || '').trim().toLowerCase();
  let items = loadHistory().filter(h => h.ownerId === owner);
  if (action) items = items.filter(h => h.action === action);
  if (status) items = items.filter(h => h.status === status);
  if (query && String(query).trim()) {
    const q = String(query).trim().toLowerCase();
    items = items.filter(h =>
      String(h.summary || '').toLowerCase().includes(q) ||
      String(h.action || '').toLowerCase().includes(q) ||
      String(h.taskId || '').toLowerCase().includes(q) ||
      (h.modifiedFiles || []).some(f => f.toLowerCase().includes(q))
    );
  }
  return items.slice(0, Math.min(200, Math.max(1, Number(limit) || 100)));
}

function getHistoryEntry({ ownerId, historyId } = {}) {
  const owner = String(ownerId || '').trim().toLowerCase();
  const entry = loadHistory().find(h => h.historyId === historyId);
  if (!entry) return { ok: false, statusCode: 404, error: 'History record not found.' };
  if (entry.ownerId !== owner) return { ok: false, statusCode: 403, error: 'Cannot view another user\'s automation history.' };
  return { ok: true, entry };
}

module.exports = {
  recordEntry,
  listHistory,
  getHistoryEntry
};
