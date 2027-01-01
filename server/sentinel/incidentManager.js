/**
 * J.A.S.P.E.R. OS — Sprint 04 Part 12: Intrusion Alerts & Incident Response
 *
 * Supports deduplicated incident creation, severity classification,
 * investigation notes, acknowledgement, escalation, and safe response plans.
 */
'use strict';

const crypto = require('crypto');
const { readJson, writeJsonAtomic } = require('../os4/storage');
const monitor = require('./securityMonitor');

const INCIDENTS_FILE = 'sentinel_incidents.json';
const MAX_INCIDENTS = 200;
const SEVERITIES = Object.freeze(['INFO', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL']);
const STATUSES = Object.freeze(['OPEN', 'ACKNOWLEDGED', 'INVESTIGATING', 'RESOLVED', 'ESCALATED']);

function loadIncidents() {
  const list = readJson(INCIDENTS_FILE, []);
  return Array.isArray(list) ? list : [];
}

function saveIncidents(list) {
  writeJsonAtomic(INCIDENTS_FILE, list.slice(0, MAX_INCIDENTS));
}

function createIncident({ ownerId, title, category = 'security', severity = 'MEDIUM', description = '', dedupKey = null } = {}) {
  const owner = String(ownerId || '').trim().toLowerCase();
  const sev = SEVERITIES.includes(String(severity).toUpperCase()) ? String(severity).toUpperCase() : 'MEDIUM';
  const list = loadIncidents();

  // Deduplicate open incidents sharing the same dedupKey
  if (dedupKey) {
    const existing = list.find(i => i.ownerId === owner && i.dedupKey === dedupKey && i.status === 'OPEN');
    if (existing) {
      existing.occurrenceCount = (existing.occurrenceCount || 1) + 1;
      existing.updatedAt = new Date().toISOString();
      saveIncidents(list);
      return { ok: true, deduplicated: true, incident: existing };
    }
  }

  const now = new Date().toISOString();
  const incident = {
    incidentId: `inc_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
    ownerId: owner,
    title: String(title || 'Security Incident').slice(0, 140),
    category: String(category || 'security').slice(0, 40),
    severity: sev,
    status: 'OPEN',
    description: String(description || '').slice(0, 600),
    dedupKey: dedupKey || null,
    occurrenceCount: 1,
    notes: [],
    recommendedActions: sev === 'CRITICAL' || sev === 'HIGH'
      ? ['Review active sessions & revoke suspicious tokens', 'Inspect recent automation history', 'Rotate affected API credentials']
      : ['Review event metadata and acknowledge once verified'],
    disruptiveActionRequiresApproval: true,
    createdAt: now,
    updatedAt: now
  };

  list.unshift(incident);
  saveIncidents(list);
  monitor.recordSecurityEvent({
    ownerId: owner,
    category: 'incident',
    eventType: 'incident.created',
    severity: sev,
    message: `Incident created: ${incident.title}`
  });
  return { ok: true, deduplicated: false, incident };
}

function listIncidents({ ownerId, isOwner = false, status = null } = {}) {
  const owner = String(ownerId || '').trim().toLowerCase();
  let items = isOwner ? loadIncidents() : loadIncidents().filter(i => i.ownerId === owner);
  if (status) items = items.filter(i => i.status === String(status).toUpperCase());
  return items;
}

function updateIncident({ ownerId, isOwner = false, incidentId, status = null, note = null } = {}) {
  const list = loadIncidents();
  const inc = list.find(i => i.incidentId === incidentId);
  if (!inc) return { ok: false, statusCode: 404, error: 'Incident not found.' };
  if (!isOwner && inc.ownerId !== String(ownerId || '').trim().toLowerCase()) {
    return { ok: false, statusCode: 403, error: 'Cannot modify another user\'s incident.' };
  }
  if (status && STATUSES.includes(String(status).toUpperCase())) {
    inc.status = String(status).toUpperCase();
  }
  if (note && String(note).trim()) {
    inc.notes.push({ author: String(ownerId || '').toLowerCase(), text: String(note).trim().slice(0, 500), timestamp: new Date().toISOString() });
  }
  inc.updatedAt = new Date().toISOString();
  saveIncidents(list);
  return { ok: true, incident: inc };
}

module.exports = {
  SEVERITIES,
  STATUSES,
  createIncident,
  listIncidents,
  updateIncident
};
