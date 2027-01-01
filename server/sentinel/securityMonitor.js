/**
 * J.A.S.P.E.R. OS — Sprint 04 Part 01: Central SENTINEL Security Monitor
 *
 * Bounded persistent security event stream with secret redaction, severity
 * classification, alert generation, per-user isolation, and CORE audit forwarding.
 */
'use strict';

const crypto = require('crypto');
const { readJson, writeJsonAtomic } = require('../os4/storage');
const { redactString, logSecurityAudit } = require('../core/logger');

const EVENTS_FILE = 'sentinel_events.json';
const MAX_EVENTS = 500;
const SEVERITIES = Object.freeze(['INFO', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL']);
const SEVERITY_RANK = Object.freeze({ INFO: 0, LOW: 1, MEDIUM: 2, HIGH: 3, CRITICAL: 4 });

function loadEvents() {
  const list = readJson(EVENTS_FILE, []);
  return Array.isArray(list) ? list : [];
}

function saveEvents(list) {
  writeJsonAtomic(EVENTS_FILE, list.slice(0, MAX_EVENTS));
}

function sanitizeMeta(obj, depth = 0) {
  if (depth > 3) return '[TRUNCATED]';
  if (typeof obj === 'string') return redactString(obj).slice(0, 600);
  if (Array.isArray(obj)) return obj.slice(0, 20).map(v => sanitizeMeta(v, depth + 1));
  if (obj && typeof obj === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(obj)) {
      if (/password|token|secret|api[_-]?key|authorization|cookie|credential/i.test(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = sanitizeMeta(v, depth + 1);
      }
    }
    return out;
  }
  return obj;
}

function recordSecurityEvent({
  ownerId = 'system',
  category = 'general',
  eventType = 'security.event',
  severity = 'INFO',
  message = '',
  source = 'sentinel',
  ip = null,
  metadata = {}
} = {}) {
  const sev = SEVERITIES.includes(String(severity).toUpperCase()) ? String(severity).toUpperCase() : 'INFO';
  const entry = {
    eventId: `sev_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
    ownerId: String(ownerId || 'system').trim().toLowerCase(),
    category: String(category || 'general').slice(0, 40),
    eventType: String(eventType || 'security.event').slice(0, 80),
    severity: sev,
    message: redactString(String(message || '')).slice(0, 400),
    source: String(source || 'sentinel').slice(0, 40),
    ip: ip ? String(ip).slice(0, 64) : null,
    alertGenerated: SEVERITY_RANK[sev] >= SEVERITY_RANK.HIGH,
    metadata: sanitizeMeta(metadata),
    timestamp: new Date().toISOString()
  };

  try {
    const list = loadEvents();
    list.unshift(entry);
    saveEvents(list);
  } catch {
    // Monitoring persistence failure must never crash enforcement
  }

  if (SEVERITY_RANK[sev] >= SEVERITY_RANK.MEDIUM) {
    try {
      logSecurityAudit(`sentinel.${entry.eventType}`, { severity: sev, category: entry.category, ownerId: entry.ownerId, message: entry.message }, sev === 'CRITICAL' ? 'CRITICAL' : (sev === 'HIGH' ? 'ERROR' : 'WARNING'));
    } catch {}
  }

  return entry;
}

function listEvents({ ownerId, isOwner = false, category = null, severity = null, limit = 100 } = {}) {
  const owner = String(ownerId || '').trim().toLowerCase();
  let items = loadEvents();
  if (!isOwner) {
    items = items.filter(e => e.ownerId === owner);
  }
  if (category) items = items.filter(e => e.category === category);
  if (severity) items = items.filter(e => e.severity === String(severity).toUpperCase());
  return items.slice(0, Math.min(200, Math.max(1, Number(limit) || 100)));
}

function listAlerts({ ownerId, isOwner = false, limit = 50 } = {}) {
  return listEvents({ ownerId, isOwner, limit: 200 })
    .filter(e => e.alertGenerated)
    .slice(0, Math.min(100, Math.max(1, Number(limit) || 50)));
}

function getSummary({ ownerId, isOwner = false } = {}) {
  const events = listEvents({ ownerId, isOwner, limit: 200 });
  const counts = { INFO: 0, LOW: 0, MEDIUM: 0, HIGH: 0, CRITICAL: 0 };
  for (const e of events) counts[e.severity] = (counts[e.severity] || 0) + 1;
  return {
    total: events.length,
    alerts: events.filter(e => e.alertGenerated).length,
    bySeverity: counts,
    lastEventAt: events[0]?.timestamp || null
  };
}

module.exports = {
  SEVERITIES,
  SEVERITY_RANK,
  recordSecurityEvent,
  listEvents,
  listAlerts,
  getSummary
};
