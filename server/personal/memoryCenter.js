/**
 * J.A.S.P.E.R. OS — Sprint 07 Part 01: Unified Long-Term Memory Center
 * Extends Sprint 02 memoryContextManager.js (zero duplicate storage engine) with:
 * - Structured Sprint 07 categories
 * - Selective extraction candidate detection (never saves every sentence)
 * - Temporary context cleanup
 * - Privacy & sensitive-attribute guards
 */
'use strict';

const intelMemory = require('../intelligence/memoryContextManager');
const { recordSecurityEvent } = require('../sentinel/securityMonitor');

const CATEGORY_MAP = Object.freeze({
  personal_preference: { scope: 'long_term', baseCategory: 'preference' },
  personal_context: { scope: 'long_term', baseCategory: 'fact' },
  project_memory: { scope: 'project', baseCategory: 'project' },
  conversational_memory: { scope: 'long_term', baseCategory: 'general' },
  temporary_context: { scope: 'short_term', baseCategory: 'workflow' }
});

const SENSITIVE_ATTR_RX = /\b(my (ssn|aadhaar|pan card|passport number|bank account|cvv|credit card|medical diagnosis|religion|political party))\b/i;
const EXTRACTION_SIGNALS = [
  { rx: /\b(i prefer|always reply|call me|my preferred|keep responses)\b/i, category: 'personal_preference', confidence: 0.88 },
  { rx: /\b(we decided|decision:|constraint:|architecture:|milestone completed)\b/i, category: 'project_memory', confidence: 0.82 },
  { rx: /\b(my goal is|i am working on|i work as|my timezone)\b/i, category: 'personal_context', confidence: 0.78 },
  { rx: /\b(remind me to|todo:|next step:|commit to)\b/i, category: 'conversational_memory', confidence: 0.72 }
];

function extractMemoryCandidates(text = '') {
  const clean = String(text || '').trim();
  if (clean.length < 10 || clean.length > 2000) return [];
  if (/\b(don'?t remember|do not remember|never save|off the record|forget this)\b/i.test(clean)) return [];
  if (SENSITIVE_ATTR_RX.test(clean)) return [];

  const candidates = [];
  for (const sig of EXTRACTION_SIGNALS) {
    if (sig.rx.test(clean)) {
      candidates.push({
        category: sig.category,
        content: clean.slice(0, 400),
        confidence: sig.confidence,
        source: 'ai_inferred',
        requiresConfirmation: sig.confidence < 0.85
      });
      break;
    }
  }
  return candidates;
}

function saveStructuredMemory({
  ownerId,
  category = 'personal_context',
  content,
  source = 'user_verified',
  projectId = null,
  privacyClass = 'private',
  ttlMinutes = null,
  allowSensitive = false
} = {}) {
  if (!ownerId) return { ok: false, statusCode: 401, error_code: 'OWNER_REQUIRED', error: 'Verified owner required.' };
  const mapped = CATEGORY_MAP[category] || CATEGORY_MAP.personal_context;
  if (!allowSensitive && SENSITIVE_ATTR_RX.test(String(content || ''))) {
    recordSecurityEvent({
      type: 'memory_sensitive_blocked',
      severity: 'medium',
      userId: ownerId,
      message: 'Blocked automatic storage of sensitive personal attribute without explicit consent.'
    });
    return {
      ok: false,
      statusCode: 403,
      error_code: 'SENSITIVE_CONSENT_REQUIRED',
      error: 'Sensitive personal attribute requires explicit user consent.'
    };
  }
  const expiresAt = category === 'temporary_context'
    ? new Date(Date.now() + Math.max(5, Number(ttlMinutes) || 120) * 60000).toISOString()
    : (ttlMinutes ? new Date(Date.now() + Number(ttlMinutes) * 60000).toISOString() : null);

  const res = intelMemory.addMemory({
    ownerId,
    text: String(content || ''),
    scope: mapped.scope,
    category: mapped.baseCategory,
    source: source === 'ai_inferred' ? 'ai_inferred' : 'user_verified',
    conversationId: projectId ? `project:${projectId}` : null,
    expiresAt
  });
  if (!res.ok) return res;
  return {
    ...res,
    memory: {
      ...res.memory,
      content: res.memory.text,
      sprint07Category: category,
      projectId,
      privacyClass
    }
  };
}

function listMemories({ ownerId, category = null, projectId = null, query = '', limit = 50 } = {}) {
  if (!ownerId) return [];
  let items = intelMemory.listMemories({
    ownerId,
    category: category && CATEGORY_MAP[category] ? CATEGORY_MAP[category].baseCategory : null,
    query
  });
  if (projectId) {
    items = items.filter(m => m.conversationId === `project:${projectId}`);
  }
  return items.slice(0, Math.min(200, Number(limit) || 50)).map(m => ({ ...m, content: m.text }));
}

function updateMemory({ ownerId, memoryId, content } = {}) {
  if (!ownerId || !memoryId) return { ok: false, statusCode: 400, error: 'ownerId and memoryId required.' };
  if (SENSITIVE_ATTR_RX.test(String(content || ''))) {
    return { ok: false, statusCode: 403, error_code: 'SENSITIVE_CONSENT_REQUIRED', error: 'Sensitive personal attribute blocked.' };
  }
  return intelMemory.updateMemory({ ownerId, isOwnerRole: false, id: memoryId, patch: { text: String(content || '') } });
}

function deleteMemory({ ownerId, memoryId } = {}) {
  return intelMemory.deleteMemory({ ownerId, isOwnerRole: false, id: memoryId });
}

function clearTemporaryContext({ ownerId } = {}) {
  if (!ownerId) return { ok: false, statusCode: 401, error: 'Verified owner required.' };
  const temps = intelMemory.listMemories({ ownerId, scope: 'short_term' });
  let deleted = 0;
  for (const m of temps) {
    const r = intelMemory.deleteMemory({ ownerId, isOwnerRole: false, id: m.id });
    if (r.ok) deleted += 1;
  }
  return { ok: true, deleted };
}

module.exports = {
  CATEGORY_MAP,
  extractMemoryCandidates,
  saveStructuredMemory,
  listMemories,
  updateMemory,
  deleteMemory,
  clearTemporaryContext
};
