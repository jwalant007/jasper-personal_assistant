/**
 * J.A.S.P.E.R. OS — Sprint 06 Parts 02–05, 07–08: Capability-Based Device Adapters
 *
 * Wraps existing server/tvController.js, server/phoneController.js, and
 * Sprint 03 desktop/app modules. Reports honest availability — never fakes hardware.
 */
'use strict';

const os = require('os');
const desktop = require('../automation/desktop/desktopController');
const apps = require('../automation/applications/appManager');
const registry = require('./deviceRegistry');

function getAndroidAdapterStatus() {
  return {
    adapter: 'android_companion',
    companionProjectPath: 'client/android',
    capabilities: ['pair', 'status', 'notifications', 'voice_relay', 'share_files'],
    protectedSettingsWarning: 'Protected Android OS settings, accessibility services, and OS permission prompts cannot be bypassed.',
    liveDeviceConnected: false
  };
}

function getDesktopAdapterStatus() {
  const env = desktop.getEnvironmentStatus();
  return {
    adapter: 'windows_desktop_bridge',
    platform: env.platform,
    arch: env.arch,
    capabilities: env.capabilities,
    allowlistedApps: apps.listRegistry().map(a => ({ id: a.id, label: a.label, installed: a.installed })),
    covertMonitoringDisabled: true
  };
}

function getSmartTvAdapterStatus() {
  let configured = false;
  let activeTarget = null;
  try {
    const tv = require('../tvController');
    configured = Boolean(tv?.config?.tvIp || tv?.config?.jioStbIp);
    activeTarget = tv?.config?.activeTarget || null;
  } catch {}
  return {
    adapter: 'smart_tv',
    supportedTypes: ['android_tv', 'google_tv', 'samsung_tizen', 'jio_stb'],
    configured,
    activeTarget,
    capabilities: configured ? ['power', 'volume', 'mute', 'media_keys', 'app_launch'] : [],
    note: configured
      ? 'Local TV config detected. Verify device pairing on LAN before issuing commands.'
      : 'No TV paired. Register a supported TV on your local network to enable control.'
  };
}

function getBluetoothAdapterStatus() {
  return {
    adapter: 'bluetooth_ble',
    available: false,
    platform: os.platform(),
    note: 'Native BLE radio adapter (e.g., noble/Web Bluetooth) is not bundled on server. Use browser Web Bluetooth or companion app where supported.'
  };
}

function getWearableAdapterStatus() {
  return {
    adapter: 'wearable_smartwatch',
    available: false,
    supportedPaths: ['android_health_connect', 'official_vendor_api', 'authorized_companion'],
    healthDataConsentRequired: true,
    note: 'Health and activity metrics are never collected without explicit user consent and an authorized vendor bridge.'
  };
}

async function executeDeviceAction({ ownerId, deviceId, action, permissionVerified = false } = {}) {
  const devRes = registry.getDevice({ ownerId, deviceId });
  if (!devRes.ok) return devRes;
  const dev = devRes.device;

  if (dev.permissionStatus !== 'AUTHORIZED') {
    return { ok: false, error_code: 'DEVICE_NOT_PAIRED', error: `Device "${dev.name}" is not paired/authorized (${dev.permissionStatus}).` };
  }
  if (!dev.capabilities.includes(action)) {
    return { ok: false, error_code: 'CAPABILITY_UNSUPPORTED', error: `Device "${dev.name}" does not advertise capability "${action}".` };
  }
  const highRisk = /power_off|reset|unlock|lock|uninstall|close|delete/i.test(action);
  if (highRisk && !permissionVerified) {
    return { ok: false, error_code: 'PERMISSION_REQUIRED', error: `Action "${action}" requires explicit user approval.` };
  }

  // Record honest dispatch state (physical adapters require live transport)
  return {
    ok: false,
    error_code: 'TRANSPORT_UNAVAILABLE',
    error: `Device "${dev.name}" passed authorization & capability checks for "${action}", but no live physical transport bridge is currently connected.`,
    deviceId: dev.deviceId,
    action
  };
}

module.exports = {
  getAndroidAdapterStatus,
  getDesktopAdapterStatus,
  getSmartTvAdapterStatus,
  getBluetoothAdapterStatus,
  getWearableAdapterStatus,
  executeDeviceAction
};
