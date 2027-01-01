/**
 * J.A.S.P.E.R. OS — Sprint 02 Parts 3, 4, 5 & 12
 * - Short-Term & Long-Term Memory (per-user isolated, secret-guarded, dedup, conflict, expiry, source trust)
 * - Context Manager (token budget, prioritization, older-turn summarization, strict conversation isolation)
 * - Personalization & User Preferences (safety invariants cannot be overridden)
 * - Persistent Conversation History (create, rename, search, delete, resume; preserves memories on convo delete)
 */
'use strict';

const { readJson, writeJsonAtomic } = require('../os4/storage');
const { makeUuid } = require('../core/protocol');
const { estimateTokens } = require('./modelManager');

const MEMORIES_FILE = 'intel_memories.json';
const CONVERSATIONS_FILE = 'intel_conversations.json';
const PREFERENCES_FILE = 'intel_preferences.json';

const VALID_SCOPES = new Set(['short_term', 'long_term', 'project', 'task']);
const VALID_CATEGORIES = new Set(['preference', 'fact', 'project', 'workflow', 'instruction', 'general']);
const VALID_SOURCES = new Set(['user_verified', 'ai_inferred']);

const SECRET_BLOCK_RX = [
  /password\s*[:=]/i,
  /api[_-]?key\s*[:=]/i,
  /AIza[0-9A-Za-z_-]{12,}/,
  /sk-[0-9A-Za-z_-]{12,}/,
  /ptk_[0-9A-Fa-f]{12,}/,
  /Bearer\s+[A-Za-z0-9._-]{12,}/i,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\b\d{4}[-\s]?\d{4}[-\s]?\d{4}[-\s]?\d{4}\b/ // card-like numbers
];

const DO_NOT_REMEMBER_RX = /\b(don'?t remember|do not remember|never save|forget this|off the record)\b/i;

const DEFAULT_PREFERENCES = Object.freeze({
  responseLength: 'balanced', // 'concise' | 'balanced' | 'detailed'
  communicationStyle: 'professional', // 'professional' | 'casual' | 'technical' | 'concise'
  language: 'en-IN',
  preferredProvider: 'gemini',
  preferredModel: 'gemini-2.5-flash',
  voiceName: 'default',
  voiceSpeed: 1.0,
  wakeWord: 'JASPER',
  wakeWordEnabled: false,
  wakeWordSensitivity: 0.6,
  accessibilityHighContrast: false,
  reducedMotion: false,
  preferredWorkflows: [],
  allowMemoryAutoSave: false,
  // Security invariant: preferences NEVER override safety or permission checks
  overrideSecurityRestrictions: false
});

function tokenize(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s_-]/g, ' ')
    .split(/\s+/)
    .filter(t => t.length >= 2);
}

function jaccardSim(a, b) {
  const sa = new Set(tokenize(a));
  const sb = new Set(tokenize(b));
  if (!sa.size || !sb.size) return 0;
  let inter = 0;
  for (const t of sa) if (sb.has(t)) inter += 1;
  return inter / Math.max(sa.size, sb.size);
}

function containsSensitiveSecret(text) {
  return SECRET_BLOCK_RX.some(rx => rx.test(String(text || '')));
}

// ── Part 3: Short-Term & Long-Term Persistent Memory ────────────────────────

function loadMemoriesRaw() {
  const list = readJson(MEMORIES_FILE, []);
  return Array.isArray(list) ? list : [];
}

function saveMemoriesRaw(list) {
  writeJsonAtomic(MEMORIES_FILE, list.slice(0, 1500));
}

function pruneExpiredMemories(list) {
  const now = Date.now();
  return list.filter(m => !m.expiresAt || new Date(m.expiresAt).getTime() > now);
}

function listMemories({ ownerId, scope = null, category = null, query = '' } = {}) {
  const owner = String(ownerId || '').toLowerCase();
  const raw = loadMemoriesRaw();
  const fresh = pruneExpiredMemories(raw);
  if (fresh.length !== raw.length) saveMemoriesRaw(fresh);

  let items = fresh.filter(m => m.ownerId === owner);
  if (scope) items = items.filter(m => m.scope === scope);
  if (category) items = items.filter(m => m.category === category);

  if (query && String(query).trim()) {
    const tokens = tokenize(query);
    items = items
      .map(m => {
        const hay = `${m.text} ${m.category} ${m.scope} ${m.conversationId || ''}`.toLowerCase();
        let relevance = 0;
        for (const t of tokens) if (hay.includes(t)) relevance += 2;
        relevance += jaccardSim(m.text, query) * 5;
        if (m.source === 'user_verified') relevance += 0.5;
        return { ...m, relevance: +relevance.toFixed(2) };
      })
      .filter(m => m.relevance > 0)
      .sort((a, b) => b.relevance - a.relevance || b.importance - a.importance);
  } else {
    items.sort((a, b) => b.importance - a.importance || Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  }
  return items;
}

function addMemory({
  ownerId,
  text,
  scope = 'long_term',
  category = 'general',
  importance = 5,
  confidence = 0.9,
  source = 'user_verified',
  conversationId = null,
  expiresAt = null,
  doNotRemember = false
} = {}) {
  const owner = String(ownerId || '').toLowerCase();
  if (!owner) return { ok: false, statusCode: 400, error: 'ownerId is required.' };
  const clean = String(text || '').trim();
  if (!clean) return { ok: false, statusCode: 400, error: 'Memory text is required.' };
  if (doNotRemember || DO_NOT_REMEMBER_RX.test(clean)) {
    return { ok: false, statusCode: 400, error_code: 'MEMORY_SUPPRESSED', error: 'Respecting explicit instruction not to remember this information.' };
  }
  if (containsSensitiveSecret(clean)) {
    return { ok: false, statusCode: 400, error_code: 'SENSITIVE_SECRET_BLOCKED', error: 'Passwords, API keys, tokens, and highly sensitive secrets are never stored in memory.' };
  }

  const list = pruneExpiredMemories(loadMemoriesRaw());
  const mine = list.filter(m => m.ownerId === owner);
  const dup = mine.find(m => m.scope === scope && jaccardSim(m.text, clean) >= 0.85);
  const conflict = mine.find(m => m.category === category && m.text !== clean && jaccardSim(m.text, clean) >= 0.45 && jaccardSim(m.text, clean) < 0.85);

  const safeSource = VALID_SOURCES.has(source) ? source : 'ai_inferred';
  const entry = {
    id: makeUuid(),
    ownerId: owner,
    text: clean.slice(0, 1200),
    scope: VALID_SCOPES.has(scope) ? scope : 'long_term',
    category: VALID_CATEGORIES.has(category) ? category : 'general',
    importance: Math.min(10, Math.max(1, Number(importance) || 5)),
    confidence: Math.min(1, Math.max(0.1, Number(confidence) || (safeSource === 'user_verified' ? 0.95 : 0.6))),
    source: safeSource, // AI assumptions are NEVER marked user_verified automatically
    verified: safeSource === 'user_verified',
    conversationId: scope === 'short_term' ? (conversationId || null) : null,
    expiresAt: expiresAt || (scope === 'short_term' ? new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString() : null),
    duplicateOf: dup ? dup.id : null,
    possibleConflictWith: conflict ? conflict.id : null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };

  list.unshift(entry);
  saveMemoriesRaw(list);
  return { ok: true, memory: entry, duplicateWarning: Boolean(dup), conflictWarning: Boolean(conflict) };
}

function updateMemory({ ownerId, id, patch = {}, isOwnerRole = false } = {}) {
  const list = loadMemoriesRaw();
  const idx = list.findIndex(m => m.id === id);
  if (idx === -1) return { ok: false, statusCode: 404, error: 'Memory not found.' };
  const cur = list[idx];
  if (!isOwnerRole && cur.ownerId !== String(ownerId || '').toLowerCase()) {
    return { ok: false, statusCode: 403, error: 'Cannot modify another user\'s memory.' };
  }
  if (patch.text !== undefined) {
    if (DO_NOT_REMEMBER_RX.test(patch.text)) {
      return { ok: false, statusCode: 400, error_code: 'MEMORY_SUPPRESSED', error: 'Respecting explicit instruction not to remember this information.' };
    }
    if (containsSensitiveSecret(patch.text)) {
      return { ok: false, statusCode: 400, error_code: 'SENSITIVE_SECRET_BLOCKED', error: 'Secrets cannot be saved in memory.' };
    }
    cur.text = String(patch.text).trim().slice(0, 1200);
  }
  if (patch.scope && VALID_SCOPES.has(patch.scope)) cur.scope = patch.scope;
  if (patch.category && VALID_CATEGORIES.has(patch.category)) cur.category = patch.category;
  if (patch.importance !== undefined) cur.importance = Math.min(10, Math.max(1, Number(patch.importance) || 5));
  if (patch.verified === true) { cur.verified = true; cur.source = 'user_verified'; cur.confidence = 1; }
  if (patch.expiresAt !== undefined) cur.expiresAt = patch.expiresAt;
  cur.updatedAt = new Date().toISOString();
  list[idx] = cur;
  saveMemoriesRaw(list);
  return { ok: true, memory: cur };
}

function deleteMemory({ ownerId, id, isOwnerRole = false } = {}) {
  const list = loadMemoriesRaw();
  const found = list.find(m => m.id === id);
  if (!found) return { ok: false, statusCode: 404, error: 'Memory not found.' };
  if (!isOwnerRole && found.ownerId !== String(ownerId || '').toLowerCase()) {
    return { ok: false, statusCode: 403, error: 'Cannot delete another user\'s memory.' };
  }
  saveMemoriesRaw(list.filter(m => m.id !== id));
  return { ok: true, deletedId: id };
}

// ── Part 5: Personalization & User Preferences ──────────────────────────────

function loadPrefsMap() {
  const obj = readJson(PREFERENCES_FILE, {});
  return obj && typeof obj === 'object' && !Array.isArray(obj) ? obj : {};
}

function getPreferences(ownerId) {
  const owner = String(ownerId || '').toLowerCase();
  const map = loadPrefsMap();
  const saved = map[owner] || {};
  return {
    ...DEFAULT_PREFERENCES,
    ...saved,
    overrideSecurityRestrictions: false // Hard invariant — never overrides safety
  };
}

function updatePreferences(ownerId, patch = {}) {
  const owner = String(ownerId || '').toLowerCase();
  const map = loadPrefsMap();
  const cur = getPreferences(owner);
  const blockedSecurityAttempt = patch.overrideSecurityRestrictions === true;
  const next = {
    responseLength: ['concise', 'balanced', 'detailed'].includes(patch.responseLength) ? patch.responseLength : cur.responseLength,
    communicationStyle: ['professional', 'casual', 'technical', 'concise'].includes(patch.communicationStyle) ? patch.communicationStyle : cur.communicationStyle,
    language: typeof patch.language === 'string' && patch.language.trim() ? patch.language.trim().slice(0, 20) : cur.language,
    preferredProvider: typeof patch.preferredProvider === 'string' ? patch.preferredProvider.trim().slice(0, 40) : cur.preferredProvider,
    preferredModel: typeof patch.preferredModel === 'string' ? patch.preferredModel.trim().slice(0, 80) : cur.preferredModel,
    voiceName: typeof patch.voiceName === 'string' ? patch.voiceName.trim().slice(0, 120) : cur.voiceName,
    voiceSpeed: Number.isFinite(Number(patch.voiceSpeed)) ? Math.max(0.5, Math.min(2.0, Number(patch.voiceSpeed))) : cur.voiceSpeed,
    wakeWord: typeof patch.wakeWord === 'string' && patch.wakeWord.trim() ? patch.wakeWord.trim().toUpperCase().slice(0, 24) : cur.wakeWord,
    wakeWordEnabled: typeof patch.wakeWordEnabled === 'boolean' ? patch.wakeWordEnabled : cur.wakeWordEnabled,
    wakeWordSensitivity: Number.isFinite(Number(patch.wakeWordSensitivity)) ? Math.max(0.1, Math.min(1.0, Number(patch.wakeWordSensitivity))) : cur.wakeWordSensitivity,
    accessibilityHighContrast: typeof patch.accessibilityHighContrast === 'boolean' ? patch.accessibilityHighContrast : cur.accessibilityHighContrast,
    reducedMotion: typeof patch.reducedMotion === 'boolean' ? patch.reducedMotion : cur.reducedMotion,
    preferredWorkflows: Array.isArray(patch.preferredWorkflows) ? patch.preferredWorkflows.map(String).slice(0, 20) : cur.preferredWorkflows,
    allowMemoryAutoSave: typeof patch.allowMemoryAutoSave === 'boolean' ? patch.allowMemoryAutoSave : cur.allowMemoryAutoSave,
    overrideSecurityRestrictions: false, // Locked false
    updatedAt: new Date().toISOString()
  };
  map[owner] = next;
  writeJsonAtomic(PREFERENCES_FILE, map);
  return {
    ok: true,
    preferences: next,
    warning: blockedSecurityAttempt ? 'User preferences cannot override security or permission restrictions.' : null
  };
}

// ── Part 12: Persistent Conversation History ────────────────────────────────

function loadConvosRaw() {
  const list = readJson(CONVERSATIONS_FILE, []);
  return Array.isArray(list) ? list : [];
}

function saveConvosRaw(list) {
  writeJsonAtomic(CONVERSATIONS_FILE, list.slice(0, 300));
}

function listConversations({ ownerId, search = '' } = {}) {
  const owner = String(ownerId || '').toLowerCase();
  let list = loadConvosRaw().filter(c => c.ownerId === owner);
  if (search && String(search).trim()) {
    const q = String(search).trim().toLowerCase();
    list = list.filter(c =>
      String(c.title || '').toLowerCase().includes(q) ||
      (c.messages || []).some(m => String(m.content || '').toLowerCase().includes(q))
    );
  }
  return list
    .map(c => ({
      id: c.id,
      title: c.title,
      messageCount: (c.messages || []).length,
      summary: c.summary || '',
      createdAt: c.createdAt,
      updatedAt: c.updatedAt
    }))
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
}

function createConversation({ ownerId, title = 'New Conversation' } = {}) {
  const owner = String(ownerId || '').toLowerCase();
  const list = loadConvosRaw();
  const now = new Date().toISOString();
  const convo = {
    id: makeUuid(),
    ownerId: owner,
    title: String(title || 'New Conversation').trim().slice(0, 120),
    messages: [],
    summary: '',
    createdAt: now,
    updatedAt: now
  };
  list.unshift(convo);
  saveConvosRaw(list);
  return { ok: true, conversation: convo };
}

function getConversation({ ownerId, id, isOwnerRole = false } = {}) {
  const convo = loadConvosRaw().find(c => c.id === id);
  if (!convo) return { ok: false, statusCode: 404, error: 'Conversation not found.' };
  if (!isOwnerRole && convo.ownerId !== String(ownerId || '').toLowerCase()) {
    return { ok: false, statusCode: 403, error: 'Cannot access another user\'s conversation.' };
  }
  return { ok: true, conversation: convo };
}

function renameConversation({ ownerId, id, title, isOwnerRole = false } = {}) {
  const list = loadConvosRaw();
  const idx = list.findIndex(c => c.id === id);
  if (idx === -1) return { ok: false, statusCode: 404, error: 'Conversation not found.' };
  if (!isOwnerRole && list[idx].ownerId !== String(ownerId || '').toLowerCase()) {
    return { ok: false, statusCode: 403, error: 'Cannot rename another user\'s conversation.' };
  }
  list[idx].title = String(title || list[idx].title).trim().slice(0, 120);
  list[idx].updatedAt = new Date().toISOString();
  saveConvosRaw(list);
  return { ok: true, conversation: list[idx] };
}

function deleteConversation({ ownerId, id, isOwnerRole = false } = {}) {
  const list = loadConvosRaw();
  const found = list.find(c => c.id === id);
  if (!found) return { ok: false, statusCode: 404, error: 'Conversation not found.' };
  if (!isOwnerRole && found.ownerId !== String(ownerId || '').toLowerCase()) {
    return { ok: false, statusCode: 403, error: 'Cannot delete another user\'s conversation.' };
  }
  // Explicitly does NOT delete persistent long-term memories!
  saveConvosRaw(list.filter(c => c.id !== id));
  return { ok: true, deletedId: id, longTermMemoriesPreserved: true };
}

function appendMessage({ ownerId, conversationId, role, content, isOwnerRole = false } = {}) {
  const list = loadConvosRaw();
  const idx = list.findIndex(c => c.id === conversationId);
  if (idx === -1) return { ok: false, statusCode: 404, error: 'Conversation not found.' };
  if (!isOwnerRole && list[idx].ownerId !== String(ownerId || '').toLowerCase()) {
    return { ok: false, statusCode: 403, error: 'Cannot post to another user\'s conversation.' };
  }
  const msg = {
    id: makeUuid(),
    role: role === 'assistant' ? 'assistant' : 'user',
    content: String(content || '').slice(0, 8000),
    timestamp: new Date().toISOString()
  };
  list[idx].messages.push(msg);
  if (list[idx].messages.length > 200) {
    const older = list[idx].messages.slice(0, list[idx].messages.length - 160);
    list[idx].summary = summarizeTurns(older, list[idx].summary);
    list[idx].messages = list[idx].messages.slice(-160);
  }
  list[idx].updatedAt = msg.timestamp;
  saveConvosRaw(list);
  return { ok: true, message: msg, conversationId };
}

function summarizeTurns(turns, existingSummary = '') {
  const snippets = turns.slice(-10).map(t => `${t.role === 'user' ? 'U' : 'A'}: ${String(t.content).slice(0, 60)}`);
  const combined = [existingSummary, snippets.join(' | ')].filter(Boolean).join(' • ');
  return combined.slice(0, 600);
}

// ── Part 4: Token-Budgeted Isolated Context Manager ─────────────────────────

function buildContext({
  ownerId,
  conversationId = null,
  query = '',
  activeTasks = [],
  documents = [],
  tokenBudget = 2000
} = {}) {
  const owner = String(ownerId || '').toLowerCase();
  const budget = Math.max(200, Math.min(16000, Number(tokenBudget) || 2000));
  const seenTexts = new Set();
  let usedTokens = 0;

  const takeUnique = (text) => {
    const norm = String(text || '').trim().toLowerCase();
    if (!norm || seenTexts.has(norm)) return false;
    seenTexts.add(norm);
    return true;
  };

  // 1. Only load the requested conversation (strict conversation isolation!)
  let messages = [];
  let conversationSummary = '';
  if (conversationId) {
    const cRes = getConversation({ ownerId: owner, id: conversationId });
    if (cRes.ok) {
      conversationSummary = cRes.conversation.summary || '';
      const rawMsgs = [...(cRes.conversation.messages || [])].reverse();
      const kept = [];
      for (const m of rawMsgs) {
        const tok = estimateTokens(m.content);
        if (usedTokens + tok > Math.floor(budget * 0.55)) {
          // Summarize overflow instead of dropping silently
          if (!conversationSummary) conversationSummary = summarizeTurns(rawMsgs.slice(kept.length));
          break;
        }
        if (takeUnique(`${m.role}:${m.content}`)) {
          kept.push({ role: m.role, content: m.content });
          usedTokens += tok;
        }
      }
      messages = kept.reverse();
    }
  }

  // 2. Relevant memories ONLY (never dump the entire memory database!)
  const retrieved = listMemories({ ownerId: owner, query });
  const memories = [];
  for (const mem of retrieved.slice(0, 6)) {
    const tok = estimateTokens(mem.text);
    if (usedTokens + tok > Math.floor(budget * 0.85)) break;
    // Exclude short_term memories belonging to a different conversation
    if (mem.scope === 'short_term' && mem.conversationId && mem.conversationId !== conversationId) continue;
    if (takeUnique(mem.text)) {
      memories.push({ id: mem.id, text: mem.text, scope: mem.scope, category: mem.category, source: mem.source, verified: mem.verified });
      usedTokens += tok;
    }
  }

  // 3. Active tasks & documents within remaining budget
  const tasks = [];
  for (const t of (Array.isArray(activeTasks) ? activeTasks : []).slice(0, 3)) {
    const label = String(t.userRequest || t.title || '').slice(0, 120);
    const tok = estimateTokens(label);
    if (usedTokens + tok <= budget && takeUnique(label)) {
      tasks.push({ taskId: t.taskId, status: t.status, summary: label });
      usedTokens += tok;
    }
  }

  const docs = [];
  for (const d of (Array.isArray(documents) ? documents : []).slice(0, 3)) {
    const snippet = String(d.text || d.name || '').slice(0, 400);
    const tok = estimateTokens(snippet);
    if (usedTokens + tok <= budget && takeUnique(snippet)) {
      docs.push({ name: d.name || 'document', excerpt: snippet });
      usedTokens += tok;
    }
  }

  return {
    conversationId,
    conversationSummary,
    messages,
    memories,
    tasks,
    documents: docs,
    estimatedTokens: usedTokens,
    tokenBudget: budget,
    totalUserMemoriesInDb: listMemories({ ownerId: owner }).length
  };
}

module.exports = {
  DEFAULT_PREFERENCES,
  containsSensitiveSecret,
  listMemories,
  addMemory,
  updateMemory,
  deleteMemory,
  getPreferences,
  updatePreferences,
  listConversations,
  createConversation,
  getConversation,
  renameConversation,
  deleteConversation,
  appendMessage,
  buildContext
};
