/**
 * J.A.S.P.E.R. OS — Sprint 06 Part 09: Restricted Local Device Discovery
 *
 * Strictly forbids public IP range scanning. Reports honest protocol capabilities.
 */
'use strict';

const lanBridge = require('../lanBridge');
const { validateLocalDiscoveryTarget } = require('./ecosystemSecurity');

function getDiscoveryCapabilities() {
  let localIp = null;
  try { localIp = lanBridge.getLocalIpAddress(); } catch {}
  return {
    localIp,
    protocols: {
      manualRegistration: true,
      qrPairing: true,
      mdns: false,
      ssdp: false,
      bluetooth: false
    },
    publicIpScanningAllowed: false,
    autoTrustDiscoveredDevices: false,
    note: 'Discovery is restricted to authorized local networks. mDNS/SSDP/BLE active radios require native host adapters.'
  };
}

function validateDiscoveredEndpoint({ host, port = null } = {}) {
  const hostCheck = validateLocalDiscoveryTarget(host);
  if (!hostCheck.ok) return hostCheck;
  if (port !== null) {
    const p = Number(port);
    if (!Number.isInteger(p) || p < 1 || p > 65535) {
      return { ok: false, error_code: 'INVALID_PORT', error: 'Port must be between 1 and 65535.' };
    }
  }
  return { ok: true, host: hostCheck.host, port, trusted: false, requiresPairing: true };
}

module.exports = {
  getDiscoveryCapabilities,
  validateDiscoveredEndpoint
};
