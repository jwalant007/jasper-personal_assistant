/**
 * J.A.S.P.E.R. OS — Sprint 04 Part 05: API Security & Network Protection Posture
 */
'use strict';

const { isPrivateOrMetadataHost } = require('../automation/securityPolicy');

function validateSafeExternalUrl(rawUrl) {
  let u;
  try {
    u = new URL(String(rawUrl || '').trim());
  } catch {
    return { ok: false, error_code: 'INVALID_URL', error: 'Invalid URL format.' };
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') {
    return { ok: false, error_code: 'UNSAFE_SCHEME', error: `Scheme "${u.protocol}" is blocked.` };
  }
  if (isPrivateOrMetadataHost(u.hostname)) {
    return { ok: false, error_code: 'SSRF_BLOCKED', error: `Host "${u.hostname}" is private, loopback, or cloud metadata.` };
  }
  return { ok: true, url: u.toString(), host: u.hostname };
}

function getApiSecurityPosture() {
  return {
    helmetEnabled: true,
    xContentTypeOptions: 'nosniff',
    frameguard: 'SAMEORIGIN',
    referrerPolicy: 'strict-origin-when-cross-origin',
    cspEnabled: false,
    cspLimitation: 'CSP intentionally disabled to preserve external Leaflet, NASA GIBS, Three.js, and public CCTV camera tile compatibility.',
    rateLimitingActive: true,
    rateLimitScope: 'in_memory_single_instance',
    jsonBodyLimitDefault: '100kb',
    ssrfGuardActive: true,
    corsMode: 'configured_origin_allowlist',
    verifiedAuthEnforcedOn: ['/api/core', '/api/intelligence', '/api/automation', '/api/sentinel']
  };
}

module.exports = {
  validateSafeExternalUrl,
  getApiSecurityPosture
};
