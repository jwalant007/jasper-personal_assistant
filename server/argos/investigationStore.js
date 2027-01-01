/**
 * J.A.S.P.E.R. OS — Sprint 05 Parts 09 & 10: Investigation Workspace & Evidence Provenance
 *
 * Strictly authenticated per-user case isolation. Preserves source provenance,
 * SHA-256 content hashes, verification state, and annotation history.
 */
'use strict';

const crypto = require('crypto');
const { readJson, writeJsonAtomic } = require('../os4/storage');
const { validateSafeExternalUrl } = require('../sentinel/apiSecurity');

const CASES_FILE = 'argos_cases.json';
const CASE_STATUSES = Object.freeze(['Draft', 'Active', 'Under review', 'Completed', 'Archived']);

function loadCases() {
  const list = readJson(CASES_FILE, []);
  return Array.isArray(list) ? list : [];
}

function saveCases(list) {
  writeJsonAtomic(CASES_FILE, list.slice(0, 200));
}

function createCase({ ownerId, title, description = '', objective = '' } = {}) {
  const owner = String(ownerId || '').trim().toLowerCase();
  if (!owner) return { ok: false, statusCode: 400, error: 'ownerId is required.' };
  if (!title || !String(title).trim()) return { ok: false, statusCode: 400, error: 'Investigation title is required.' };

  const now = new Date().toISOString();
  const c = {
    caseId: `case_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
    ownerId: owner,
    title: String(title).trim().slice(0, 140),
    description: String(description || '').slice(0, 1000),
    objective: String(objective || '').slice(0, 600),
    status: 'Draft',
    entities: [],
    evidence: [],
    locations: [],
    timeline: [],
    notes: [],
    auditTrail: [{ action: 'CASE_CREATED', actor: owner, timestamp: now }],
    createdAt: now,
    updatedAt: now
  };
  const list = loadCases();
  list.unshift(c);
  saveCases(list);
  return { ok: true, investigation: c };
}

function listCases({ ownerId, status = null } = {}) {
  const owner = String(ownerId || '').trim().toLowerCase();
  let items = loadCases().filter(c => c.ownerId === owner);
  if (status) items = items.filter(c => c.status === status);
  return items;
}

function getCase({ ownerId, caseId } = {}) {
  const c = loadCases().find(x => x.caseId === caseId);
  if (!c) return { ok: false, statusCode: 404, error: 'Investigation case not found.' };
  if (c.ownerId !== String(ownerId || '').trim().toLowerCase()) {
    return { ok: false, statusCode: 403, error: 'Cannot access another user\'s investigation.' };
  }
  return { ok: true, investigation: c };
}

function updateCaseStatus({ ownerId, caseId, status } = {}) {
  if (!CASE_STATUSES.includes(status)) return { ok: false, statusCode: 400, error: `Invalid status. Allowed: ${CASE_STATUSES.join(', ')}.` };
  const list = loadCases();
  const c = list.find(x => x.caseId === caseId);
  if (!c) return { ok: false, statusCode: 404, error: 'Case not found.' };
  if (c.ownerId !== String(ownerId || '').trim().toLowerCase()) return { ok: false, statusCode: 403, error: 'Forbidden.' };
  c.status = status;
  c.auditTrail.push({ action: `STATUS_${status.toUpperCase()}`, actor: c.ownerId, timestamp: new Date().toISOString() });
  c.updatedAt = new Date().toISOString();
  saveCases(list);
  return { ok: true, investigation: c };
}

function addEvidence({ ownerId, caseId, title, sourceUrl, excerpt = '', publicationDate = null, confidence = 'UNVERIFIED', annotation = '' } = {}) {
  const list = loadCases();
  const c = list.find(x => x.caseId === caseId);
  if (!c) return { ok: false, statusCode: 404, error: 'Case not found.' };
  if (c.ownerId !== String(ownerId || '').trim().toLowerCase()) return { ok: false, statusCode: 403, error: 'Forbidden.' };

  const urlCheck = validateSafeExternalUrl(sourceUrl);
  if (!urlCheck.ok) return { ok: false, statusCode: 400, ...urlCheck };

  const now = new Date().toISOString();
  const cleanExcerpt = String(excerpt || '').slice(0, 2000);
  const ev = {
    evidenceId: `ev_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
    title: String(title || urlCheck.host).slice(0, 140),
    sourceUrl: urlCheck.url,
    originDomain: urlCheck.host,
    excerpt: cleanExcerpt,
    contentHash: crypto.createHash('sha256').update(`${urlCheck.url}|${cleanExcerpt}`).digest('hex'),
    retrievedAt: now,
    publicationDate: publicationDate || null,
    verificationStatus: 'PENDING_REVIEW',
    confidence: String(confidence || 'UNVERIFIED'),
    sourceAvailability: 'RECORDED',
    annotations: annotation ? [{ text: String(annotation).slice(0, 400), author: c.ownerId, timestamp: now }] : []
  };
  c.evidence.push(ev);
  c.auditTrail.push({ action: 'EVIDENCE_ADDED', evidenceId: ev.evidenceId, actor: c.ownerId, timestamp: now });
  c.updatedAt = now;
  saveCases(list);
  return { ok: true, evidence: ev };
}

function deleteCase({ ownerId, caseId } = {}) {
  const list = loadCases();
  const found = list.find(x => x.caseId === caseId);
  if (!found) return { ok: false, statusCode: 404, error: 'Case not found.' };
  if (found.ownerId !== String(ownerId || '').trim().toLowerCase()) return { ok: false, statusCode: 403, error: 'Forbidden.' };
  saveCases(list.filter(x => x.caseId !== caseId));
  return { ok: true, deletedId: caseId };
}

module.exports = {
  CASE_STATUSES,
  createCase,
  listCases,
  getCase,
  updateCaseStatus,
  addEvidence,
  deleteCase
};
