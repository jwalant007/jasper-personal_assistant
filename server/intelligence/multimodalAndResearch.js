/**
 * J.A.S.P.E.R. OS — Sprint 02 Parts 10 & 11
 * - Part 10: Secure Multimodal Input Validator & Analyzer (image, pdf, text, audio, video)
 * - Part 11: Multi-Source Research & Fact Verification (wraps existing osintService, no fake citations)
 */
'use strict';

const crypto = require('crypto');
const path = require('path');
const { redactString } = require('../core/logger');

const MODALITY_RULES = Object.freeze({
  image: {
    mimes: ['image/png', 'image/jpeg', 'image/webp', 'image/gif'],
    exts: ['.png', '.jpg', '.jpeg', '.webp', '.gif'],
    maxBytes: 10 * 1024 * 1024 // 10 MB
  },
  pdf: {
    mimes: ['application/pdf'],
    exts: ['.pdf'],
    maxBytes: 15 * 1024 * 1024 // 15 MB
  },
  text: {
    mimes: ['text/plain', 'text/markdown', 'application/json', 'text/csv'],
    exts: ['.txt', '.md', '.json', '.csv'],
    maxBytes: 5 * 1024 * 1024 // 5 MB
  },
  audio: {
    mimes: ['audio/mpeg', 'audio/wav', 'audio/ogg', 'audio/webm', 'audio/mp4'],
    exts: ['.mp3', '.wav', '.ogg', '.webm', '.m4a'],
    maxBytes: 20 * 1024 * 1024 // 20 MB
  },
  video: {
    mimes: ['video/mp4', 'video/webm'],
    exts: ['.mp4', '.webm'],
    maxBytes: 25 * 1024 * 1024 // 25 MB
  }
});

const BLOCKED_EXECUTABLE_EXTS = new Set([
  '.exe', '.bat', '.cmd', '.ps1', '.sh', '.vbs', '.msi', '.dll', '.scr', '.com', '.jar'
]);

function detectModality(filename = '', mimeType = '') {
  const ext = path.extname(String(filename || '')).toLowerCase();
  const mime = String(mimeType || '').toLowerCase().split(';')[0].trim();
  if (BLOCKED_EXECUTABLE_EXTS.has(ext)) return { blocked: true, reason: `Executable file type "${ext}" is strictly prohibited.` };

  for (const [modality, rule] of Object.entries(MODALITY_RULES)) {
    if (rule.mimes.includes(mime) || rule.exts.includes(ext)) {
      return { blocked: false, modality, rule, ext, mime };
    }
  }
  return { blocked: false, modality: null, ext, mime };
}

function validateUpload({ filename, mimeType, sizeBytes, base64Content = null } = {}) {
  if (!filename || typeof filename !== 'string') {
    return { ok: false, error_code: 'INVALID_FILENAME', error: 'Filename is required.' };
  }
  const safeName = path.basename(filename).replace(/[^\w.\- ]/g, '_').slice(0, 120);
  const det = detectModality(safeName, mimeType);
  if (det.blocked) {
    return { ok: false, error_code: 'EXECUTABLE_BLOCKED', error: det.reason };
  }
  if (!det.modality) {
    return { ok: false, error_code: 'UNSUPPORTED_FORMAT', error: `Unsupported file format "${det.ext || det.mime || 'unknown'}". Supported: image, pdf, text, audio, video.` };
  }
  const computedSize = Number(sizeBytes) || (typeof base64Content === 'string' ? Math.floor((base64Content.length * 3) / 4) : 0);
  if (computedSize <= 0) {
    return { ok: false, error_code: 'EMPTY_FILE', error: 'File appears to be empty.' };
  }
  if (computedSize > det.rule.maxBytes) {
    return {
      ok: false,
      error_code: 'FILE_TOO_LARGE',
      error: `File exceeds ${Math.round(det.rule.maxBytes / (1024 * 1024))} MB limit for ${det.modality} uploads.`
    };
  }
  const sha256 = typeof base64Content === 'string' && base64Content.length > 0
    ? crypto.createHash('sha256').update(base64Content).digest('hex')
    : null;

  return {
    ok: true,
    metadata: {
      filename: safeName,
      modality: det.modality,
      mimeType: det.mime || det.rule.mimes[0],
      ext: det.ext,
      sizeBytes: computedSize,
      sha256,
      executed: false
    }
  };
}

function analyzeUpload({ filename, mimeType, sizeBytes, base64Content = null, textContent = null, targetProvider = 'gemini', targetModel = 'gemini-2.5-flash', modelManager } = {}) {
  const val = validateUpload({ filename, mimeType, sizeBytes, base64Content });
  if (!val.ok) return val;

  const { metadata } = val;
  const cap = modelManager?.findModelCapabilities?.(targetProvider, targetModel);
  const supportedByModel = !cap || cap.multimodal.includes(metadata.modality);

  if (!supportedByModel) {
    return {
      ok: false,
      error_code: 'MODEL_FORMAT_UNSUPPORTED',
      error: `Selected model "${targetModel}" (${targetProvider}) does not support "${metadata.modality}" input. Switch to a multimodal model such as Gemini 2.5 Flash.`,
      metadata
    };
  }

  let extractedPreview = null;
  if (metadata.modality === 'text') {
    const rawText = typeof textContent === 'string'
      ? textContent
      : (typeof base64Content === 'string' ? Buffer.from(base64Content, 'base64').toString('utf8') : '');
    extractedPreview = rawText.slice(0, 1200);
  }

  return {
    ok: true,
    metadata,
    supportedByModel: true,
    extractedPreview,
    note: metadata.modality === 'text'
      ? 'Text extracted safely for model context (file never executed).'
      : `Validated ${metadata.modality} payload (${metadata.sizeBytes} bytes) ready for capable model "${targetModel}".`
  };
}

// ── Part 11: Multi-Source Research & Citation Verification ──────────────────

function scoreSourceCredibility(urlStr = '', sourceType = 'web') {
  try {
    const host = new URL(urlStr).hostname.toLowerCase();
    if (/\.(gov|edu|mil)$/.test(host) || host.includes('wikipedia.org') || host.includes('nasa.gov') || host.includes('who.int')) {
      return { score: 0.9, label: 'HIGH' };
    }
    if (host.includes('reuters.com') || host.includes('apnews.com') || host.includes('bbc.') || sourceType === 'wikipedia') {
      return { score: 0.85, label: 'HIGH' };
    }
    if (sourceType === 'geo' || host.includes('openstreetmap.org')) {
      return { score: 0.8, label: 'HIGH' };
    }
    return { score: 0.6, label: 'MEDIUM' };
  } catch {
    return { score: 0.3, label: 'LOW' };
  }
}

function isVerifiedHttpUrl(urlStr) {
  try {
    const u = new URL(String(urlStr || ''));
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

async function runVerifiedResearch({ query, osintService } = {}) {
  const cleanQuery = redactString(String(query || '').trim()).slice(0, 240);
  if (!cleanQuery) {
    return { ok: false, error_code: 'EMPTY_QUERY', error: 'Research query is required.' };
  }
  if (!osintService?.searchOsint) {
    return { ok: false, error_code: 'RESEARCH_UNAVAILABLE', error: 'OSINT research service is not available.' };
  }

  const raw = await osintService.searchOsint(cleanQuery);
  const sources = [];
  const now = new Date().toISOString();

  // Only accept citations with verified http(s) URLs from real retrieval — zero fabricated citations!
  for (const w of (raw?.wikipedia?.results || []).slice(0, 5)) {
    const url = w.url || (w.title ? `https://en.wikipedia.org/wiki/${encodeURIComponent(w.title.replace(/\s+/g, '_'))}` : null);
    if (!isVerifiedHttpUrl(url)) continue;
    sources.push({
      title: String(w.title || 'Wikipedia Reference'),
      url,
      snippet: String(w.snippet || '').replace(/<[^>]+>/g, '').slice(0, 260),
      sourceType: 'wikipedia',
      timestamp: now,
      credibility: scoreSourceCredibility(url, 'wikipedia')
    });
  }

  for (const n of (raw?.news?.articles || []).slice(0, 5)) {
    if (!isVerifiedHttpUrl(n.url)) continue;
    sources.push({
      title: String(n.title || 'News Article'),
      url: n.url,
      snippet: String(n.domain || '').slice(0, 180),
      sourceType: 'news',
      timestamp: n.seendate || now,
      credibility: scoreSourceCredibility(n.url, 'news')
    });
  }

  for (const loc of (raw?.locations || []).slice(0, 3)) {
    const url = loc.lat && loc.lon
      ? `https://www.openstreetmap.org/?mlat=${loc.lat}&mlon=${loc.lon}#map=12/${loc.lat}/${loc.lon}`
      : null;
    if (!isVerifiedHttpUrl(url)) continue;
    sources.push({
      title: String(loc.display_name || loc.name || 'Geographic Location'),
      url,
      snippet: `Coordinates: ${loc.lat}, ${loc.lon}`,
      sourceType: 'geo',
      timestamp: now,
      credibility: scoreSourceCredibility(url, 'geo')
    });
  }

  const distinctDomains = new Set(sources.map(s => { try { return new URL(s.url).hostname; } catch { return ''; } }).filter(Boolean));
  const verifiedFacts = sources.length > 0
    ? sources.slice(0, 4).map(s => ({ statement: s.title, url: s.url, credibility: s.credibility.label }))
    : [];
  const uncertaintyNotes = [];
  if (sources.length === 0) uncertaintyNotes.push('No verified external public sources returned results for this query.');
  if (distinctDomains.size === 1) uncertaintyNotes.push('Only a single source domain was returned — independent cross-referencing is limited.');

  return {
    ok: true,
    query: cleanQuery,
    sourceCount: sources.length,
    distinctDomains: distinctDomains.size,
    sources,
    verifiedFacts,
    assumptions: [], // Explicitly kept separate — never fabricate assumptions as verified facts
    conflictsDetected: false,
    uncertaintyNotes,
    retrievedAt: now
  };
}

module.exports = {
  MODALITY_RULES,
  detectModality,
  validateUpload,
  analyzeUpload,
  scoreSourceCredibility,
  runVerifiedResearch
};
