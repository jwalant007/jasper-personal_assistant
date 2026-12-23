/**
 * J.A.S.P.E.R. OS 4.0 — Features 2 & 8
 * - Memory 2.0 (scoped, categorized, importance-scored, duplicate/conflict detection, expiry, export)
 * - Personal Knowledge Vault (real workspace indexing, semantic/token search, hashing, knowledge graph)
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { WORKSPACE_ROOT, readJson, writeJsonAtomic, isSensitiveName, makeId } = require('./storage');

const MEMORY2_FILE = 'os4_memory_v2.json';
const VAULT_FILE = 'os4_knowledge_vault.json';

const VALID_SCOPES = ['short_term', 'long_term', 'project', 'agent_working'];
const VALID_CATEGORIES = [
  'preference', 'goal', 'project', 'conversation', 'command',
  'task', 'workflow', 'device', 'document', 'personal_approved'
];

function getMemoriesV2() {
  const data = readJson(MEMORY2_FILE, []);
  return Array.isArray(data) ? data : [];
}

function tokenize(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s_-]/g, ' ')
    .split(/\s+/)
    .filter(t => t.length >= 2);
}

function similarity(a, b) {
  const setA = new Set(tokenize(a));
  const setB = new Set(tokenize(b));
  if (setA.size === 0 || setB.size === 0) return 0;
  let inter = 0;
  for (const t of setA) if (setB.has(t)) inter++;
  return inter / Math.max(setA.size, setB.size);
}

function addMemoryV2({ text, scope = 'long_term', category = 'preference', importance = 5, agent = 'core', project = null, expiresAt = null, userApproved = false }) {
  const cleanText = String(text || '').trim();
  if (!cleanText) throw new Error('Memory text is required.');
  if (category === 'personal_approved' && !userApproved) {
    throw new Error('Explicit user approval is required before storing personal information.');
  }

  const list = getMemoriesV2();
  const duplicate = list.find(m => similarity(m.text, cleanText) >= 0.85);
  const conflict = list.find(m => m.category === category && m.text !== cleanText && similarity(m.text, cleanText) >= 0.45 && similarity(m.text, cleanText) < 0.85);

  const entry = {
    id: makeId('mem2'),
    text: cleanText,
    scope: VALID_SCOPES.includes(scope) ? scope : 'long_term',
    category: VALID_CATEGORIES.includes(category) ? category : 'preference',
    importance: Math.min(10, Math.max(1, Number(importance) || 5)),
    agent,
    project: project ? String(project).trim() : null,
    expiresAt: expiresAt || null,
    userApproved: Boolean(userApproved),
    duplicateOf: duplicate ? duplicate.id : null,
    possibleConflictWith: conflict ? conflict.id : null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };

  list.unshift(entry);
  if (list.length > 1000) list.length = 1000;
  writeJsonAtomic(MEMORY2_FILE, list);
  return { memory: entry, duplicateWarning: Boolean(duplicate), conflictWarning: Boolean(conflict) };
}

function updateMemoryV2(id, patch) {
  const list = getMemoriesV2();
  const idx = list.findIndex(m => m.id === id);
  if (idx === -1) throw new Error('Memory not found.');
  const cur = list[idx];
  list[idx] = {
    ...cur,
    ...(typeof patch.text === 'string' && patch.text.trim() ? { text: patch.text.trim() } : {}),
    ...(patch.scope && VALID_SCOPES.includes(patch.scope) ? { scope: patch.scope } : {}),
    ...(patch.category && VALID_CATEGORIES.includes(patch.category) ? { category: patch.category } : {}),
    ...(patch.importance !== undefined ? { importance: Math.min(10, Math.max(1, Number(patch.importance) || 5)) } : {}),
    ...(patch.expiresAt !== undefined ? { expiresAt: patch.expiresAt } : {}),
    updatedAt: new Date().toISOString()
  };
  writeJsonAtomic(MEMORY2_FILE, list);
  return list[idx];
}

function deleteMemoryV2(id) {
  const updated = getMemoriesV2().filter(m => m.id !== id);
  writeJsonAtomic(MEMORY2_FILE, updated);
  return updated;
}

function searchMemoryV2({ query = '', scope = null, category = null } = {}) {
  const now = Date.now();
  let list = getMemoriesV2().filter(m => !m.expiresAt || new Date(m.expiresAt).getTime() > now);
  if (scope) list = list.filter(m => m.scope === scope);
  if (category) list = list.filter(m => m.category === category);
  if (!query || !query.trim()) {
    return list.sort((a, b) => b.importance - a.importance);
  }
  const tokens = tokenize(query);
  return list
    .map(m => {
      const hay = `${m.text} ${m.category} ${m.project || ''} ${m.scope}`.toLowerCase();
      let score = 0;
      for (const t of tokens) if (hay.includes(t)) score += 2;
      score += similarity(m.text, query) * 5;
      return { ...m, score: +score.toFixed(2) };
    })
    .filter(m => m.score > 0)
    .sort((a, b) => b.score - a.score || b.importance - a.importance);
}

function getMemoryStatsV2() {
  const list = getMemoriesV2();
  const byScope = {};
  const byCategory = {};
  for (const m of list) {
    byScope[m.scope] = (byScope[m.scope] || 0) + 1;
    byCategory[m.category] = (byCategory[m.category] || 0) + 1;
  }
  return {
    total: list.length,
    duplicates: list.filter(m => m.duplicateOf).length,
    conflicts: list.filter(m => m.possibleConflictWith).length,
    byScope,
    byCategory
  };
}

// ── PERSONAL KNOWLEDGE VAULT (Feature 8) ─────────────────────────────────────
const INDEXABLE_EXTS = new Set(['.md', '.txt', '.json', '.js', '.jsx', '.ts', '.tsx', '.py', '.csv', '.yaml', '.yml']);
const MAX_INDEX_FILES = 250;
const MAX_FILE_BYTES = 128 * 1024;

function walkSafe(dir, acc = []) {
  if (acc.length >= MAX_INDEX_FILES) return acc;
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return acc; }
  for (const e of entries) {
    if (acc.length >= MAX_INDEX_FILES) break;
    if (isSensitiveName(e.name)) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      walkSafe(full, acc);
    } else if (e.isFile()) {
      const ext = path.extname(e.name).toLowerCase();
      if (INDEXABLE_EXTS.has(ext)) acc.push(full);
    }
  }
  return acc;
}

function inferTopic(relPath) {
  const p = relPath.toLowerCase();
  if (p.includes('osint') || p.includes('satellite') || p.includes('map')) return 'Geospatial & OSINT';
  if (p.includes('security') || p.includes('permission') || p.includes('sandbox')) return 'Security';
  if (p.includes('os4') || p.includes('os3') || p.includes('architecture')) return 'Architecture';
  if (p.includes('finance') || p.includes('payment')) return 'Finance';
  if (p.includes('telephony') || p.includes('social')) return 'Communications';
  if (p.includes('test')) return 'Testing';
  if (p.endsWith('.md')) return 'Documentation';
  return 'Code & Config';
}

function indexKnowledgeVault() {
  const files = walkSafe(WORKSPACE_ROOT);
  const hashSeen = new Map();
  const docs = [];
  let duplicateCount = 0;

  for (const full of files) {
    try {
      const stat = fs.statSync(full);
      if (stat.size > MAX_FILE_BYTES) continue;
      const content = fs.readFileSync(full, 'utf8');
      const rel = path.relative(WORKSPACE_ROOT, full).replace(/\\/g, '/');
      const sha = crypto.createHash('sha256').update(content).digest('hex').slice(0, 16);
      const isDup = hashSeen.has(sha);
      if (isDup) duplicateCount++;
      else hashSeen.set(sha, rel);

      const topic = inferTopic(rel);
      docs.push({
        id: `doc_${sha}_${docs.length}`,
        path: rel,
        name: path.basename(full),
        ext: path.extname(full).toLowerCase(),
        sizeBytes: stat.size,
        topic,
        sha256Short: sha,
        duplicateOf: isDup ? hashSeen.get(sha) : null,
        snippet: content.replace(/\s+/g, ' ').trim().slice(0, 260),
        indexedAt: new Date().toISOString()
      });
    } catch {}
  }

  // Build topic knowledge graph edges
  const topics = [...new Set(docs.map(d => d.topic))];
  const graph = {
    nodes: [
      ...topics.map(t => ({ id: `topic:${t}`, label: t, type: 'topic', count: docs.filter(d => d.topic === t).length })),
      ...docs.slice(0, 40).map(d => ({ id: d.path, label: d.name, type: 'document', topic: d.topic }))
    ],
    edges: docs.slice(0, 40).map(d => ({ from: `topic:${d.topic}`, to: d.path }))
  };

  const index = {
    indexedAt: new Date().toISOString(),
    totalIndexed: docs.length,
    duplicates: duplicateCount,
    ocrNote: 'Binary PDF/DOCX/Image OCR requires optional external parser (Tesseract/Poppler). Text, Markdown, Code, CSV, JSON & YAML are indexed live.',
    docs,
    graph
  };
  writeJsonAtomic(VAULT_FILE, index);
  return index;
}

function getKnowledgeVault() {
  const existing = readJson(VAULT_FILE, null);
  if (existing && Array.isArray(existing.docs)) return existing;
  return indexKnowledgeVault();
}

function searchKnowledgeVault(query = '', topic = null) {
  const vault = getKnowledgeVault();
  let docs = vault.docs || [];
  if (topic && topic !== 'all') docs = docs.filter(d => d.topic === topic);
  if (!query || !query.trim()) {
    return { ...vault, results: docs.slice(0, 60) };
  }
  const tokens = tokenize(query);
  const scored = docs
    .map(d => {
      const hay = `${d.path} ${d.name} ${d.topic} ${d.snippet}`.toLowerCase();
      let score = 0;
      for (const t of tokens) {
        if (d.name.toLowerCase().includes(t)) score += 4;
        if (hay.includes(t)) score += 1;
      }
      return { ...d, score };
    })
    .filter(d => d.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 50);

  return { ...vault, results: scored };
}

module.exports = {
  VALID_SCOPES,
  VALID_CATEGORIES,
  getMemoriesV2,
  addMemoryV2,
  updateMemoryV2,
  deleteMemoryV2,
  searchMemoryV2,
  getMemoryStatsV2,
  indexKnowledgeVault,
  getKnowledgeVault,
  searchKnowledgeVault
};
