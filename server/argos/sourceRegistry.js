/**
 * J.A.S.P.E.R. OS — Sprint 05 Parts 02 & 03: Source Registry & Multi-Source Public OSINT Search
 *
 * Strictly public sources only (no private accounts, paywalls, CAPTCHAs, or restricted DBs).
 * Reliability scoring is explainable metadata — never proof that a claim is true.
 */
'use strict';

const crypto = require('crypto');
const { readJson, writeJsonAtomic } = require('../os4/storage');
const { validateSafeExternalUrl } = require('../sentinel/apiSecurity');
const osintService = require('../osintService');

const SOURCES_FILE = 'argos_sources.json';

const RELIABILITY_TIERS = Object.freeze({
  PRIMARY: { score: 0.9, label: 'PRIMARY', explanation: 'Direct official record, dataset, or primary publication.' },
  OFFICIAL_INSTITUTIONAL: { score: 0.85, label: 'OFFICIAL_INSTITUTIONAL', explanation: 'Government, intergovernmental, or accredited research institution.' },
  REPUTABLE_SECONDARY: { score: 0.72, label: 'REPUTABLE_SECONDARY', explanation: 'Established editorial, encyclopedic, or news organization.' },
  USER_SUBMITTED: { score: 0.45, label: 'USER_SUBMITTED', explanation: 'Material supplied directly by the user; requires independent verification.' },
  UNVERIFIED: { score: 0.25, label: 'UNVERIFIED', explanation: 'Unverified public web source; do not treat as confirmed fact.' }
});

const DEFAULT_SOURCES = Object.freeze([
  { sourceId: 'src_wikipedia', name: 'Wikipedia Open Encyclopedia', category: 'encyclopedia', url: 'https://en.wikipedia.org', sourceType: 'REPUTABLE_SECONDARY', retrievalMethod: 'rest_api', license: 'CC BY-SA 4.0', status: 'AVAILABLE', lastSuccessAt: null },
  { sourceId: 'src_osm_nominatim', name: 'OpenStreetMap Nominatim', category: 'geospatial', url: 'https://nominatim.openstreetmap.org', sourceType: 'PRIMARY', retrievalMethod: 'rest_api', license: 'ODbL', status: 'AVAILABLE', lastSuccessAt: null },
  { sourceId: 'src_open_meteo', name: 'Open-Meteo Public Weather', category: 'dataset', url: 'https://open-meteo.com', sourceType: 'OFFICIAL_INSTITUTIONAL', retrievalMethod: 'rest_api', license: 'CC BY 4.0', status: 'AVAILABLE', lastSuccessAt: null },
  { sourceId: 'src_gdelt_news', name: 'GDELT Public News Index', category: 'news', url: 'https://api.gdeltproject.org', sourceType: 'REPUTABLE_SECONDARY', retrievalMethod: 'rest_api', license: 'Open Public Data', status: 'AVAILABLE', lastSuccessAt: null },
  { sourceId: 'src_nasa_gibs', name: 'NASA GIBS Satellite Imagery', category: 'satellite', url: 'https://gibs.earthdata.nasa.gov', sourceType: 'OFFICIAL_INSTITUTIONAL', retrievalMethod: 'wmts_tiles', license: 'Public Domain', status: 'AVAILABLE', lastSuccessAt: null }
]);

function loadSources() {
  const custom = readJson(SOURCES_FILE, []);
  return [...DEFAULT_SOURCES, ...(Array.isArray(custom) ? custom : [])];
}

function registerSource({ name, category = 'web', url, sourceType = 'UNVERIFIED', retrievalMethod = 'http_get', license = 'Check source terms' } = {}) {
  const check = validateSafeExternalUrl(url);
  if (!check.ok) return check;
  const tier = RELIABILITY_TIERS[sourceType] ? sourceType : 'UNVERIFIED';
  const entry = {
    sourceId: `src_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
    name: String(name || check.host).slice(0, 100),
    category: String(category || 'web').slice(0, 40),
    url: check.url,
    sourceType: tier,
    retrievalMethod: String(retrievalMethod || 'http_get').slice(0, 40),
    license: String(license || 'Check source terms').slice(0, 80),
    status: 'REGISTERED',
    lastSuccessAt: null,
    createdAt: new Date().toISOString()
  };
  const custom = readJson(SOURCES_FILE, []);
  const list = Array.isArray(custom) ? custom : [];
  list.unshift(entry);
  writeJsonAtomic(SOURCES_FILE, list.slice(0, 100));
  return { ok: true, source: enrichSource(entry) };
}

function enrichSource(s) {
  const rel = RELIABILITY_TIERS[s.sourceType] || RELIABILITY_TIERS.UNVERIFIED;
  return {
    ...s,
    reliability: rel,
    disclaimer: 'Reliability classification reflects source type, not proof that an individual claim is true.'
  };
}

function listSources() {
  return loadSources().map(enrichSource);
}

function assessUrlReliability(rawUrl, sourceTypeOverride = null) {
  if (sourceTypeOverride && RELIABILITY_TIERS[sourceTypeOverride]) {
    return RELIABILITY_TIERS[sourceTypeOverride];
  }
  try {
    const host = new URL(String(rawUrl || '')).hostname.toLowerCase();
    if (/\.(gov|mil|edu)$/.test(host) || host.includes('nasa.gov') || host.includes('who.int') || host.includes('un.org')) {
      return RELIABILITY_TIERS.OFFICIAL_INSTITUTIONAL;
    }
    if (host.includes('openstreetmap.org') || host.includes('arxiv.org') || host.includes('open-meteo.com')) {
      return RELIABILITY_TIERS.PRIMARY;
    }
    if (host.includes('wikipedia.org') || host.includes('reuters.com') || host.includes('apnews.com') || host.includes('bbc.')) {
      return RELIABILITY_TIERS.REPUTABLE_SECONDARY;
    }
  } catch {}
  return RELIABILITY_TIERS.UNVERIFIED;
}

async function searchPublicSources(query, { osintAdapter = osintService } = {}) {
  const q = String(query || '').trim().slice(0, 220);
  if (!q) return { ok: false, error_code: 'EMPTY_QUERY', error: 'Search query is required.' };

  const retrievedAt = new Date().toISOString();
  const seenUrls = new Set();
  const results = [];

  const pushUnique = (item) => {
    const check = validateSafeExternalUrl(item.url);
    if (!check.ok) return;
    const key = check.url.split('#')[0];
    if (seenUrls.has(key)) return;
    seenUrls.add(key);
    results.push({
      ...item,
      url: check.url,
      retrievedAt,
      reliability: assessUrlReliability(check.url, item.sourceType),
      originDomain: check.host
    });
  };

  try {
    const raw = await osintAdapter.searchOsint(q);
    for (const w of (raw?.wikipedia?.results || []).slice(0, 6)) {
      const url = w.url || (w.title ? `https://en.wikipedia.org/wiki/${encodeURIComponent(w.title.replace(/\s+/g, '_'))}` : null);
      if (url) pushUnique({ title: String(w.title || 'Wikipedia'), url, excerpt: String(w.snippet || '').replace(/<[^>]+>/g, '').slice(0, 300), sourceType: 'REPUTABLE_SECONDARY', adapter: 'wikipedia', publicationDate: null });
    }
    for (const n of (raw?.news?.articles || []).slice(0, 6)) {
      if (n.url) pushUnique({ title: String(n.title || 'News'), url: n.url, excerpt: String(n.domain || '').slice(0, 180), sourceType: 'REPUTABLE_SECONDARY', adapter: 'news', publicationDate: n.seendate || null });
    }
    for (const loc of (raw?.locations || []).slice(0, 4)) {
      if (loc.lat !== undefined && loc.lon !== undefined) {
        pushUnique({
          title: String(loc.display_name || loc.name || 'Location'),
          url: `https://www.openstreetmap.org/?mlat=${loc.lat}&mlon=${loc.lon}#map=12/${loc.lat}/${loc.lon}`,
          excerpt: `Public geocoded region: ${loc.lat}, ${loc.lon}`,
          sourceType: 'PRIMARY',
          adapter: 'nominatim',
          coordinates: { lat: Number(loc.lat), lon: Number(loc.lon) },
          publicationDate: null
        });
      }
    }
  } catch (err) {
    return { ok: false, error_code: 'SOURCE_UNAVAILABLE', error: `Public OSINT retrieval failed gracefully: ${err.message}`, results: [] };
  }

  return {
    ok: true,
    query: q,
    total: results.length,
    results,
    retrievedAt,
    note: 'Strictly public open sources retrieved. No paywalls, auth gates, or CAPTCHAs bypassed.'
  };
}

module.exports = {
  RELIABILITY_TIERS,
  DEFAULT_SOURCES,
  listSources,
  registerSource,
  assessUrlReliability,
  searchPublicSources
};
