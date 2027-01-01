/**
 * J.A.S.P.E.R. INTELLIGENCE REPORT SERVICE
 * Generates structured intelligence reports in JSON and downloadable formats.
 * Uses only openly collected data. Clearly marks all source origins.
 */

'use strict';

const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

// Report store persisted to disk with atomic writes & per-user ownership isolation
const REPORTS_DIR = path.resolve(__dirname, 'data', 'intelligence_reports');
const MAX_REPORTS_PER_USER = 50;
const REPORT_ID_RX = /^REP-\d{10,16}-[A-Z0-9]{4,8}$/;
const VALID_INVESTIGATION_TYPES = new Set([
  'geographic', 'general', 'geospatial', 'osint', 'environmental', 'infrastructure', 'security'
]);

function normalizeOwnerId(ownerId) {
  const s = String(ownerId || '').trim().toLowerCase();
  return s || null;
}

function isValidReportId(reportId) {
  return typeof reportId === 'string' && REPORT_ID_RX.test(reportId);
}

function resolveReportPath(reportId) {
  if (!isValidReportId(reportId)) return null;
  const full = path.resolve(REPORTS_DIR, `${reportId}.json`);
  if (!full.startsWith(REPORTS_DIR + path.sep)) return null;
  return full;
}

function writeReportAtomic(reportPath, report) {
  const tmp = `${reportPath}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(report, null, 2), 'utf8');
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      fs.renameSync(tmp, reportPath);
      return;
    } catch (err) {
      if ((err.code === 'EPERM' || err.code === 'EBUSY' || err.code === 'EACCES') && attempt < 4) {
        const waitUntil = Date.now() + 15 * (attempt + 1);
        while (Date.now() < waitUntil) { /* brief sync backoff for Windows rename locks */ }
        continue;
      }
      try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch {}
      throw err;
    }
  }
}

function ensureReportsDir() {
  try {
    if (!fs.existsSync(REPORTS_DIR)) fs.mkdirSync(REPORTS_DIR, { recursive: true });
    return true;
  } catch (e) {
    return false;
  }
}

/**
 * Generate a structured intelligence report
 */
function generateReport(params) {
  const {
    title,
    investigationType = 'geographic',
    coordinates = null,
    locationName = null,
    findings = {},
    analystNotes = '',
    requestedBy = 'JASPER AI',
    ownerId,
    classification = 'UNCLASSIFIED // OPEN SOURCE'
  } = params || {};

  const safeOwner = normalizeOwnerId(ownerId);
  if (!safeOwner) {
    throw new Error('Verified ownerId is required to generate an intelligence report.');
  }

  const safeType = VALID_INVESTIGATION_TYPES.has(investigationType) ? investigationType : 'geographic';
  const reportId = `REP-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  const timestamp = new Date().toISOString();

  const report = {
    reportId,
    ownerId: safeOwner,
    metadata: {
      title: String(title || `Geographic Intelligence Report — ${timestamp}`).slice(0, 200),
      classification,
      investigationType: safeType,
      createdAt: timestamp,
      collectionPeriod: 'Single session',
      requestedBy: String(requestedBy || safeOwner).slice(0, 120),
      generatedBy: 'J.A.S.P.E.R. Intelligence Module v1.0',
      disclaimer: [
        'This report contains exclusively open-source, publicly available information.',
        'All data sources are clearly identified and cited.',
        'No private personal information was collected.',
        'No authentication systems were bypassed.',
        'No restricted datasets were accessed.',
        'Confidence levels indicate data quality, not certainty of conclusions.',
        'Analytical interpretations are marked separately from verified facts.'
      ]
    },
    subject: {
      coordinates,
      locationName,
      investigationType
    },
    findings: {
      geocoding: findingWithMetadata(findings.geocoding, 'Reverse Geocoding (OSM Nominatim)', 'VERIFIED_FACT'),
      environmental: findingWithMetadata(findings.environmental, 'Open-Meteo Weather Data', 'VERIFIED_FACT'),
      elevation: findingWithMetadata(findings.elevation, 'Open-Elevation / Open-Meteo DEM', 'VERIFIED_FACT'),
      infrastructure: findingWithMetadata(findings.infrastructure, 'OpenStreetMap Overpass API', 'VERIFIED_FACT'),
      timezone: findingWithMetadata(findings.timezone, 'Open-Meteo Timezone (IANA DB)', 'VERIFIED_FACT'),
      countryIntelligence: findingWithMetadata(findings.countryIntelligence, 'REST Countries API', 'VERIFIED_FACT'),
      historicalContext: findingWithMetadata(findings.historicalContext, 'Wikipedia Geosearch', 'ENCYCLOPEDIC'),
      satellite: findingWithMetadata(findings.satellite, 'NASA GIBS / ESA Copernicus', 'ANALYTICAL'),
      osint: findingWithMetadata(findings.osint, 'Open-source aggregation', 'ANALYTICAL')
    },
    analystNotes: analystNotes ? {
      content: analystNotes,
      type: 'ANALYST_INTERPRETATION',
      disclaimer: 'Analyst interpretations may contain uncertainty. Treat accordingly.'
    } : null,
    sources: [
      { name: 'OpenStreetMap Nominatim', url: 'https://nominatim.openstreetmap.org', license: 'ODbL' },
      { name: 'Open-Meteo', url: 'https://open-meteo.com', license: 'CC BY 4.0' },
      { name: 'OpenStreetMap Overpass', url: 'https://overpass-api.de', license: 'ODbL' },
      { name: 'REST Countries', url: 'https://restcountries.com', license: 'MPL 2.0' },
      { name: 'Wikipedia', url: 'https://wikipedia.org', license: 'CC BY-SA 4.0' },
      { name: 'NASA GIBS', url: 'https://earthdata.nasa.gov/eosdis/science-system-description/eosdis-components/gibs', license: 'Public Domain' },
      { name: 'ESA Copernicus', url: 'https://copernicus.eu', license: 'Copernicus Open Access' }
    ],
    confidence: {
      overall: calculateOverallConfidence(findings),
      breakdown: {
        geocoding: findings.geocoding && !findings.geocoding.error ? 'HIGH' : 'UNAVAILABLE',
        environmental: findings.environmental && !findings.environmental.error ? 'HIGH' : 'UNAVAILABLE',
        infrastructure: findings.infrastructure && !findings.infrastructure.error ? 'HIGH' : 'UNAVAILABLE',
        historicalContext: findings.historicalContext && !findings.historicalContext.error ? 'MEDIUM' : 'UNAVAILABLE'
      }
    },
    limitations: [
      'Open-source data may have collection lag (satellite imagery typically 1-3 days)',
      'Infrastructure data reflects OSM contributor coverage — rural areas may be incomplete',
      'Environmental data is forecast-based and subject to meteorological uncertainty',
      'Historical Wikipedia context reflects editorial coverage, not comprehensive history'
    ]
  };

  // Save atomically to disk and prune only this owner's oldest reports
  ensureReportsDir();
  const reportPath = resolveReportPath(reportId);
  if (!reportPath) {
    throw new Error('Failed to resolve safe report path.');
  }
  writeReportAtomic(reportPath, report);

  try {
    const ownedFiles = fs.readdirSync(REPORTS_DIR)
      .filter(f => f.endsWith('.json'))
      .map(f => {
        try {
          const full = path.join(REPORTS_DIR, f);
          const content = JSON.parse(fs.readFileSync(full, 'utf8'));
          if (normalizeOwnerId(content.ownerId) !== safeOwner) return null;
          return { full, time: Date.parse(content.metadata?.createdAt || '') || fs.statSync(full).mtimeMs };
        } catch {
          return null;
        }
      })
      .filter(Boolean)
      .sort((a, b) => a.time - b.time);

    if (ownedFiles.length > MAX_REPORTS_PER_USER) {
      ownedFiles.slice(0, ownedFiles.length - MAX_REPORTS_PER_USER).forEach(f => {
        try { fs.unlinkSync(f.full); } catch (_) {}
      });
    }
  } catch (_) {}

  return report;
}

function findingWithMetadata(data, source, type) {
  if (!data) return null;
  return {
    data,
    sourceSystem: source,
    findingType: type,
    typeLegend: {
      VERIFIED_FACT: 'Directly retrieved from authoritative public data source',
      ENCYCLOPEDIC: 'Sourced from collaborative encyclopedia — verify independently',
      ANALYTICAL: 'Derived or interpreted from raw data — treat as analysis'
    }[type]
  };
}

function calculateOverallConfidence(findings) {
  const sources = Object.values(findings).filter(Boolean);
  const total = sources.length;
  if (total === 0) return 'INSUFFICIENT_DATA';
  const available = sources.filter(s => !s.error).length;
  const ratio = available / total;
  if (ratio >= 0.8) return 'HIGH';
  if (ratio >= 0.5) return 'MEDIUM';
  return 'LOW';
}

/**
 * List saved reports strictly scoped to the verified caller (fail-closed)
 */
function listReports({ ownerId } = {}) {
  const safeOwner = normalizeOwnerId(ownerId);
  if (!safeOwner) {
    return { success: false, statusCode: 401, error_code: 'UNAUTHENTICATED', reports: [], total: 0, error: 'Verified ownerId is required.' };
  }
  try {
    ensureReportsDir();
    const files = fs.readdirSync(REPORTS_DIR)
      .filter(f => f.endsWith('.json'))
      .map(f => {
        try {
          const content = JSON.parse(fs.readFileSync(path.join(REPORTS_DIR, f), 'utf8'));
          // Fail-closed: only return reports explicitly owned by the verified caller
          if (normalizeOwnerId(content.ownerId) !== safeOwner) return null;
          return {
            reportId: content.reportId,
            title: content.metadata?.title,
            createdAt: content.metadata?.createdAt,
            investigationType: content.metadata?.investigationType,
            confidence: content.confidence?.overall,
            locationName: content.subject?.locationName,
            coordinates: content.subject?.coordinates
          };
        } catch (_) { return null; }
      })
      .filter(Boolean)
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    return { success: true, reports: files, total: files.length };
  } catch (e) {
    return { success: false, statusCode: 500, reports: [], total: 0, error: e.message };
  }
}

/**
 * Get a specific report by ID with strict ID validation & ownership check
 */
function getReport(reportId, { ownerId } = {}) {
  const safeOwner = normalizeOwnerId(ownerId);
  if (!safeOwner) {
    return { success: false, statusCode: 401, error_code: 'UNAUTHENTICATED', error: 'Verified ownerId is required.' };
  }
  if (!isValidReportId(reportId)) {
    return { success: false, statusCode: 400, error_code: 'INVALID_REPORT_ID', error: 'Invalid report ID format.' };
  }
  try {
    ensureReportsDir();
    const reportPath = resolveReportPath(reportId);
    if (!reportPath) return { success: false, statusCode: 400, error_code: 'INVALID_REPORT_ID', error: 'Invalid report ID.' };
    if (!fs.existsSync(reportPath)) return { success: false, statusCode: 404, error_code: 'NOT_FOUND', error: 'Report not found.' };
    const content = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
    // Strict per-user isolation: even elevated roles cannot read another user's private report
    if (normalizeOwnerId(content.ownerId) !== safeOwner) {
      return { success: false, statusCode: 403, error_code: 'FORBIDDEN_REPORT_ACCESS', error: 'Cannot access another user\'s intelligence report.' };
    }
    return { success: true, report: content };
  } catch (e) {
    return { success: false, statusCode: 500, error: `Could not retrieve report: ${e.message}` };
  }
}

/**
 * Delete a report with strict ID validation & ownership check
 */
function deleteReport(reportId, { ownerId } = {}) {
  const safeOwner = normalizeOwnerId(ownerId);
  if (!safeOwner) {
    return { success: false, statusCode: 401, error_code: 'UNAUTHENTICATED', error: 'Verified ownerId is required.' };
  }
  if (!isValidReportId(reportId)) {
    return { success: false, statusCode: 400, error_code: 'INVALID_REPORT_ID', error: 'Invalid report ID format.' };
  }
  try {
    ensureReportsDir();
    const reportPath = resolveReportPath(reportId);
    if (!reportPath) return { success: false, statusCode: 400, error_code: 'INVALID_REPORT_ID', error: 'Invalid report ID.' };
    if (!fs.existsSync(reportPath)) return { success: false, statusCode: 404, error_code: 'NOT_FOUND', error: 'Report not found.' };
    const content = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
    if (normalizeOwnerId(content.ownerId) !== safeOwner) {
      return { success: false, statusCode: 403, error_code: 'FORBIDDEN_REPORT_ACCESS', error: 'Cannot delete another user\'s intelligence report.' };
    }
    fs.unlinkSync(reportPath);
    return { success: true, deletedId: reportId };
  } catch (e) {
    return { success: false, statusCode: 500, error: e.message };
  }
}

/**
 * Generate a human-readable text summary of a report
 */
function formatReportSummary(report) {
  if (!report) return 'No report data available.';
  const lines = [];
  lines.push(`═══════════════════════════════════════════════════════════`);
  lines.push(`  J.A.S.P.E.R. INTELLIGENCE REPORT`);
  lines.push(`  ${report.metadata?.classification}`);
  lines.push(`═══════════════════════════════════════════════════════════`);
  lines.push(`  Report ID:  ${report.reportId}`);
  lines.push(`  Title:      ${report.metadata?.title}`);
  lines.push(`  Generated:  ${report.metadata?.createdAt}`);
  lines.push(`  Confidence: ${report.confidence?.overall}`);
  lines.push(``);

  if (report.subject?.coordinates) {
    const c = report.subject.coordinates;
    lines.push(`  COORDINATES: ${c.lat?.toFixed(6)}°, ${c.lon?.toFixed(6)}°`);
  }
  if (report.subject?.locationName) {
    lines.push(`  LOCATION: ${report.subject.locationName}`);
  }

  lines.push(`\n  DISCLAIMER:`);
  (report.metadata?.disclaimer || []).forEach(d => lines.push(`  • ${d}`));

  lines.push(`\n  DATA SOURCES:`);
  (report.sources || []).forEach(s => lines.push(`  • ${s.name} (${s.license})`));

  lines.push(`\n  LIMITATIONS:`);
  (report.limitations || []).forEach(l => lines.push(`  • ${l}`));

  lines.push(`═══════════════════════════════════════════════════════════`);
  return lines.join('\n');
}

module.exports = {
  REPORTS_DIR,
  VALID_INVESTIGATION_TYPES,
  isValidReportId,
  generateReport,
  listReports,
  getReport,
  deleteReport,
  formatReportSummary
};

