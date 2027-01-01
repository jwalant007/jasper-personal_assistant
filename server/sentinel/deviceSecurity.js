/**
 * J.A.S.P.E.R. OS — Sprint 04 Part 10: Device & Environment Security Inventory
 */
'use strict';

const os = require('os');
const crypto = require('crypto');
const { readJson, writeJsonAtomic } = require('../os4/storage');
const monitor = require('./securityMonitor');

const DEVICES_FILE = 'sentinel_devices.json';

function getLocalEnvironment() {
  return {
    platform: os.platform(),
    arch: os.arch(),
    release: os.release(),
    hostname: os.hostname(),
    nodeVersion: process.version,
    isCloud: Boolean(process.env.RENDER || process.env.NODE_ENV === 'production'),
    remoteMonitoringActive: false,
    note: 'Local host metadata reported honestly; remote Android/TV/IoT security monitoring requires live paired hardware bridges.'
  };
}

function loadDevices() {
  const list = readJson(DEVICES_FILE, []);
  return Array.isArray(list) ? list : [];
}

function saveDevices(list) {
  writeJsonAtomic(DEVICES_FILE, list.slice(0, 100));
}

function registerDevice({ ownerId, name, type = 'desktop', trusted = false, permissions = [] } = {}) {
  const owner = String(ownerId || '').trim().toLowerCase();
  const device = {
    deviceId: `dev_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
    ownerId: owner,
    name: String(name || 'Unnamed Device').slice(0, 80),
    type: ['desktop', 'linux', 'android', 'smart_tv', 'wearable', 'iot', 'unknown'].includes(type) ? type : 'unknown',
    trusted: Boolean(trusted),
    status: 'REGISTERED',
    permissions: Array.isArray(permissions) ? permissions.map(String).slice(0, 20) : [],
    lastSeenAt: new Date().toISOString(),
    createdAt: new Date().toISOString()
  };
  const list = loadDevices();
  list.unshift(device);
  saveDevices(list);
  if (!device.trusted) {
    monitor.recordSecurityEvent({
      ownerId: owner,
      category: 'device',
      eventType: 'device.unknown_registered',
      severity: 'MEDIUM',
      message: `Untrusted/new device registered: ${device.name} (${device.type}).`
    });
  }
  return { ok: true, device };
}

function listDevices({ ownerId, isOwner = false } = {}) {
  const owner = String(ownerId || '').trim().toLowerCase();
  const list = loadDevices();
  return isOwner ? list : list.filter(d => d.ownerId === owner);
}

function removeDevice({ ownerId, deviceId, isOwner = false } = {}) {
  const list = loadDevices();
  const found = list.find(d => d.deviceId === deviceId);
  if (!found) return { ok: false, statusCode: 404, error: 'Device not found.' };
  if (!isOwner && found.ownerId !== String(ownerId || '').trim().toLowerCase()) {
    return { ok: false, statusCode: 403, error: 'Cannot remove another user\'s device.' };
  }
  saveDevices(list.filter(d => d.deviceId !== deviceId));
  return { ok: true, removedId: deviceId };
}

module.exports = {
  getLocalEnvironment,
  registerDevice,
  listDevices,
  removeDevice
};
