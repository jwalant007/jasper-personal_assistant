/**
 * J.A.S.P.E.R. OS — Sprint 05 Part 07: Timeline & Event Analysis
 *
 * Separates publicationDate from eventDate; flags uncertain/estimated dates.
 */
'use strict';

const crypto = require('crypto');

function normalizeIsoDate(raw) {
  if (!raw) return null;
  const ms = Date.parse(String(raw));
  if (Number.isNaN(ms)) return null;
  return new Date(ms).toISOString();
}

function buildTimelineEvent({
  title,
  eventDate = null,
  publicationDate = null,
  estimated = false,
  location = null,
  entities = [],
  sourceUrl = null,
  description = ''
} = {}) {
  const normEvent = normalizeIsoDate(eventDate);
  const normPub = normalizeIsoDate(publicationDate);
  return {
    eventId: `evt_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
    title: String(title || 'Event').slice(0, 140),
    eventDate: normEvent,
    publicationDate: normPub,
    dateEstimated: Boolean(estimated || (!normEvent && normPub)),
    chronologyNote: normEvent ? 'Explicit event date recorded.' : (normPub ? 'Event date unavailable — showing publication date only (do not treat as verified chronology).' : 'No verified date available.'),
    location: location || null,
    entities: Array.isArray(entities) ? entities.map(String).slice(0, 15) : [],
    sourceUrl: sourceUrl || null,
    description: String(description || '').slice(0, 500)
  };
}

function sortAndFilterTimeline(events = [], { fromDate = null, toDate = null } = {}) {
  const fromMs = fromDate ? Date.parse(fromDate) : null;
  const toMs = toDate ? Date.parse(toDate) : null;
  const seen = new Set();
  const deduped = [];

  for (const e of (Array.isArray(events) ? events : [])) {
    const sortKey = e.eventDate || e.publicationDate || '';
    const key = `${String(e.title || '').toLowerCase()}|${sortKey.slice(0, 10)}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const ms = sortKey ? Date.parse(sortKey) : NaN;
    if (fromMs && !Number.isNaN(ms) && ms < fromMs) continue;
    if (toMs && !Number.isNaN(ms) && ms > toMs) continue;
    deduped.push(e);
  }

  deduped.sort((a, b) => {
    const ta = Date.parse(a.eventDate || a.publicationDate || '') || 0;
    const tb = Date.parse(b.eventDate || b.publicationDate || '') || 0;
    return ta - tb;
  });
  return deduped;
}

module.exports = {
  normalizeIsoDate,
  buildTimelineEvent,
  sortAndFilterTimeline
};
