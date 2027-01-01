/**
 * J.A.S.P.E.R. OS — Sprint 06 Part 06: Home Assistant REST Adapter
 *
 * Env-only credentials (HOME_ASSISTANT_URL, HOME_ASSISTANT_TOKEN).
 * Never exposes tokens to frontend or logs.
 */
'use strict';

const { isLocalPrivateIp } = require('./ecosystemSecurity');

function getHomeAssistantStatus() {
  const rawUrl = (process.env.HOME_ASSISTANT_URL || '').trim();
  const hasToken = Boolean((process.env.HOME_ASSISTANT_TOKEN || '').trim().length >= 16);
  let validUrl = false;
  let isHttps = false;
  let isLocal = false;
  try {
    if (rawUrl) {
      const u = new URL(rawUrl);
      validUrl = u.protocol === 'https:' || u.protocol === 'http:';
      isHttps = u.protocol === 'https:';
      isLocal = isLocalPrivateIp(u.hostname);
    }
  } catch {}
  return {
    configured: validUrl && hasToken,
    hasUrl: validUrl,
    hasToken,
    isHttps,
    isLocal,
    status: validUrl && hasToken ? 'CONFIGURED' : 'REQUIRES_CONFIG',
    note: validUrl && hasToken
      ? 'Home Assistant credentials configured server-side.'
      : 'Set HOME_ASSISTANT_URL and HOME_ASSISTANT_TOKEN in server environment variables.'
  };
}

async function callService({ domain, service, entityId, permissionVerified = false, fetchFn = fetch } = {}) {
  const st = getHomeAssistantStatus();
  if (!st.configured) {
    return { ok: false, error_code: 'HOME_ASSISTANT_NOT_CONFIGURED', error: st.note };
  }
  if (!permissionVerified) {
    return { ok: false, error_code: 'PERMISSION_REQUIRED', error: 'Explicit approval required before controlling Home Assistant devices.' };
  }
  if (!/^[a-z_]+$/.test(String(domain || '')) || !/^[a-z_]+$/.test(String(service || ''))) {
    return { ok: false, error_code: 'INVALID_SERVICE', error: 'Invalid Home Assistant domain or service name.' };
  }
  const base = process.env.HOME_ASSISTANT_URL.trim().replace(/\/+$/, '');
  const token = process.env.HOME_ASSISTANT_TOKEN.trim();
  try {
    const res = await fetchFn(`${base}/api/services/${domain}/${service}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(entityId ? { entity_id: String(entityId) } : {}),
      signal: AbortSignal.timeout(8000)
    });
    if (!res.ok) return { ok: false, error_code: `HA_HTTP_${res.status}`, error: `Home Assistant returned HTTP ${res.status}.` };
    return { ok: true, domain, service, entityId: entityId || null };
  } catch (err) {
    return { ok: false, error_code: 'HA_ERROR', error: err.message };
  }
}

module.exports = {
  getHomeAssistantStatus,
  callService
};
