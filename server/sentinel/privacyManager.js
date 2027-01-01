/**
 * J.A.S.P.E.R. OS — Sprint 04 Part 08: Data Privacy & Protection Layer
 *
 * Classifications: PUBLIC | INTERNAL | PERSONAL | SENSITIVE | RESTRICTED
 * Provides PII/secret detection, redaction, per-user data export, and retention policy.
 */
'use strict';

const { readJson, writeJsonAtomic } = require('../os4/storage');
const { redactString } = require('../core/logger');
const monitor = require('./securityMonitor');

const PRIVACY_FILE = 'sentinel_privacy_settings.json';

const DATA_CLASSES = Object.freeze(['PUBLIC', 'INTERNAL', 'PERSONAL', 'SENSITIVE', 'RESTRICTED']);

const PII_PATTERNS = Object.freeze([
  { type: 'email', severity: 'PERSONAL', rx: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g },
  { type: 'phone', severity: 'PERSONAL', rx: /\b(?:\+?\d{1,3}[\s-]?)?\d{10}\b/g },
  { type: 'card_number', severity: 'SENSITIVE', rx: /\b\d{4}[-\s]?\d{4}[-\s]?\d{4}[-\s]?\d{4}\b/g },
  { type: 'api_key', severity: 'RESTRICTED', rx: /(AIza[0-9A-Za-z_-]{16,}|sk-[0-9A-Za-z_-]{16,}|ptk_[0-9A-Fa-f]{16,})/g }
]);

function classifyAndRedact(text) {
  let out = String(text || '');
  const detected = [];
  const rank = { PUBLIC: 0, INTERNAL: 1, PERSONAL: 2, SENSITIVE: 3, RESTRICTED: 4 };
  let classification = 'PUBLIC';

  for (const p of PII_PATTERNS) {
    const hits = out.match(p.rx);
    if (hits && hits.length > 0) {
      detected.push({ type: p.type, count: hits.length, severity: p.severity });
      if (rank[p.severity] > rank[classification]) classification = p.severity;
      out = out.replace(p.rx, `[REDACTED_${p.type.toUpperCase()}]`);
    }
  }
  return { classification, detected, redactedText: redactString(out) };
}

function getPrivacySettings(ownerId) {
  const map = readJson(PRIVACY_FILE, {});
  const saved = map[String(ownerId || '').toLowerCase()] || {};
  return {
    retentionDays: Math.max(7, Math.min(365, Number(saved.retentionDays) || 90)),
    autoRedactLogs: true, // Hard invariant
    minimizeDataCollection: typeof saved.minimizeDataCollection === 'boolean' ? saved.minimizeDataCollection : true,
    allowMemoryExport: typeof saved.allowMemoryExport === 'boolean' ? saved.allowMemoryExport : true
  };
}

function updatePrivacySettings(ownerId, patch = {}) {
  const owner = String(ownerId || '').toLowerCase();
  const map = readJson(PRIVACY_FILE, {});
  const cur = getPrivacySettings(owner);
  const next = {
    retentionDays: patch.retentionDays !== undefined ? Math.max(7, Math.min(365, Number(patch.retentionDays) || cur.retentionDays)) : cur.retentionDays,
    autoRedactLogs: true,
    minimizeDataCollection: typeof patch.minimizeDataCollection === 'boolean' ? patch.minimizeDataCollection : cur.minimizeDataCollection,
    allowMemoryExport: typeof patch.allowMemoryExport === 'boolean' ? patch.allowMemoryExport : cur.allowMemoryExport,
    updatedAt: new Date().toISOString()
  };
  map[owner] = next;
  writeJsonAtomic(PRIVACY_FILE, map);
  return { ok: true, settings: next };
}

function exportUserData(ownerId) {
  const owner = String(ownerId || '').toLowerCase();
  const memories = (readJson('intel_memories.json', []) || []).filter(m => m.ownerId === owner);
  const conversations = (readJson('intel_conversations.json', []) || []).filter(c => c.ownerId === owner);
  const prefs = (readJson('intel_preferences.json', {}) || {})[owner] || {};
  const tasks = (readJson('automation_tasks.json', []) || []).filter(t => t.ownerId === owner);

  monitor.recordSecurityEvent({
    ownerId: owner,
    category: 'privacy',
    eventType: 'privacy.data_exported',
    severity: 'INFO',
    message: `User ${owner} exported personal data bundle.`
  });

  return {
    ok: true,
    ownerId: owner,
    exportedAt: new Date().toISOString(),
    memories,
    conversations,
    preferences: prefs,
    automationTasks: tasks
  };
}

module.exports = {
  DATA_CLASSES,
  classifyAndRedact,
  getPrivacySettings,
  updatePrivacySettings,
  exportUserData
};
