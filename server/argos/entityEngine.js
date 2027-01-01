/**
 * J.A.S.P.E.R. OS — Sprint 05 Part 04: Entity Extraction & Resolution
 *
 * Extracts public entities only (organizations, institutions, locations, events,
 * infrastructure, public figures in public-interest context).
 * Never auto-merges entities merely because names look similar.
 */
'use strict';

const crypto = require('crypto');

const ENTITY_TYPES = Object.freeze(['organization', 'company', 'institution', 'public_figure', 'location', 'event', 'infrastructure']);

function normalizeEntityName(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/\b(inc|ltd|llc|corp|corporation|co|org|foundation|ministry|department)\b\.?/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenSimilarity(a, b) {
  const sa = new Set(normalizeEntityName(a).split(' ').filter(t => t.length >= 2));
  const sb = new Set(normalizeEntityName(b).split(' ').filter(t => t.length >= 2));
  if (!sa.size || !sb.size) return 0;
  let inter = 0;
  for (const t of sa) if (sb.has(t)) inter += 1;
  return +(inter / Math.max(sa.size, sb.size)).toFixed(2);
}

function inferEntityType(name) {
  const s = String(name || '').toLowerCase();
  if (/\b(ministry|agency|nasa|who|un|parliament|council|university|institute|bureau)\b/.test(s)) return 'institution';
  if (/\b(corp|inc|ltd|llc|company|technologies|motors|group)\b/.test(s)) return 'company';
  if (/\b(port|airport|bridge|dam|pipeline|station|highway|grid|satellite)\b/.test(s)) return 'infrastructure';
  if (/\b(summit|conference|election|earthquake|launch|protest|hearing|incident)\b/.test(s)) return 'event';
  return 'organization';
}

function extractEntities(text, { sourceUrl = null, sourceTitle = '' } = {}) {
  const s = String(text || '');
  const found = [];
  const seen = new Set();
  // Match capitalized multi-word public entity phrases (e.g. "United Nations", "Port of Rotterdam", "SpaceX Launch")
  const rx = /\b([A-Z][a-zA-Z0-9&.-]+(?:\s+(?:of|for|the|and|[A-Z][a-zA-Z0-9&.-]+)){1,4})\b/g;
  let m;
  while ((m = rx.exec(s)) && found.length < 30) {
    const raw = m[1].trim();
    const norm = normalizeEntityName(raw);
    if (!norm || norm.length < 3 || seen.has(norm)) continue;
    seen.add(norm);
    found.push({
      entityId: `ent_${crypto.createHash('sha1').update(norm).digest('hex').slice(0, 10)}`,
      name: raw,
      normalizedName: norm,
      type: inferEntityType(raw),
      confidence: raw.split(/\s+/).length >= 2 ? 0.72 : 0.5,
      sourceUrl,
      sourceTitle,
      context: s.slice(Math.max(0, m.index - 40), Math.min(s.length, m.index + raw.length + 40)).trim(),
      manuallyVerified: false
    });
  }
  return found;
}

function detectPotentialDuplicates(entities) {
  const candidates = [];
  const list = Array.isArray(entities) ? entities : [];
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const sim = tokenSimilarity(list[i].name, list[j].name);
      if (sim >= 0.55) {
        candidates.push({
          entityA: list[i].entityId,
          entityB: list[j].entityId,
          nameA: list[i].name,
          nameB: list[j].name,
          similarity: sim,
          autoMerged: false, // Never merge automatically solely on name similarity
          requiresManualConfirmation: true
        });
      }
    }
  }
  return candidates;
}

module.exports = {
  ENTITY_TYPES,
  normalizeEntityName,
  tokenSimilarity,
  extractEntities,
  detectPotentialDuplicates
};
