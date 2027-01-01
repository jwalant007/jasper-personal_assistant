/**
 * J.A.S.P.E.R. OS — Sprint 06 Part 01: Universal Device Registry
 *
 * Standard schema across all 9 device categories with strict per-user ownership.
 */
'use strict';

const crypto = require('crypto');
const { readJson, writeJsonAtomic } = require('../os4/storage');
const { recordDeviceAudit } = require('./ecosystemSecurity');

const DEVICES_FILE = 'ecosystem_devices.json';

const DEVICE_CATEGORIES = Object.freeze([
  'smartphone', 'computer', 'smart_tv', 'smartwatch', 'smart_speaker',
  'iot_controller', 'sensor', 'bluetooth_peripheral', 'network_device'
]);

const DEFAULT_MAX_DEVICES = 100;

function loadDevices() {
  const list = readJson(DEVICES_FILE, []);
  return Array.isArray(list) ? list : [];
}

function saveDevices(list) {
  writeJsonAtomic(DEVICES_FILE, list.slice(0, DEFAULT_MAX_DEVICES));
}

function registerDevice({
  ownerId,
  name,
  category = 'network_device',
  manufacturer = 'unknown',
  connectionType = 'rest',
  endpoint = null,
  capabilities = [],
  externalKey = null
} = {}) {
  const owner = String(ownerId || '').trim().toLowerCase();
  if (!owner) return { ok: false, statusCode: 400, error: 'ownerId is required.' };
  if (!name || !String(name).trim()) return { ok: false, statusCode: 400, error: 'Device name is required.' };

  const safeCat = DEVICE_CATEGORIES.includes(category) ? category : 'network_device';
  const list = loadDevices();

  // Duplicate detection scoped per user
  const dupKey = externalKey || `${name.trim().toLowerCase()}|${safeCat}`;
  const existing = list.find(d => d.ownerId === owner && d.duplicateKey === dupKey);
  if (existing) {
    return { ok: true, duplicate: true, device: existing };
  }

  const now = new Date().toISOString();
  const device = {
    deviceId: `dev_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
    ownerId: owner,
    duplicateKey: dupKey,
    name: String(name).trim().slice(0, 100),
    category: safeCat,
    manufacturer: String(manufacturer || 'unknown').slice(0, 60),
    connectionType: String(connectionType || 'rest').slice(0, 32),
    connectionStatus: 'DISCONNECTED', // CONNECTED | DISCONNECTED | OFFLINE | ERROR
    endpoint: endpoint ? String(endpoint).slice(0, 200) : null,
    capabilities: Array.isArray(capabilities) ? [...new Set(capabilities.map(String))].slice(0, 30) : [],
    permissionStatus: 'PAIRING_REQUIRED', // PAIRING_REQUIRED | AUTHORIZED | REVOKED
    trusted: false,
    lastConnectedAt: null,
    lastSuccessfulAction: null,
    errorState: null,
    createdAt: now,
    updatedAt: now
  };

  list.unshift(device);
  saveDevices(list);
  recordDeviceAudit({ ownerId: owner, eventType: 'device.registered', message: `Registered device "${device.name}" (${device.category}).` });
  return { ok: true, duplicate: false, device };
}

function listDevices({ ownerId, category = null } = {}) {
  const owner = String(ownerId || '').trim().toLowerCase();
  let items = loadDevices().filter(d => d.ownerId === owner);
  if (category) items = items.filter(d => d.category === category);
  return items;
}

function getDevice({ ownerId, deviceId } = {}) {
  const d = loadDevices().find(x => x.deviceId === deviceId);
  if (!d) return { ok: false, statusCode: 404, error_code: 'DEVICE_NOT_FOUND', error: 'Device not found.' };
  if (d.ownerId !== String(ownerId || '').trim().toLowerCase()) {
    return { ok: false, statusCode: 403, error_code: 'FORBIDDEN_DEVICE', error: 'Cannot access another user\'s device.' };
  }
  return { ok: true, device: d };
}

function updateDevice({ ownerId, deviceId, patch = {} } = {}) {
  const list = loadDevices();
  const d = list.find(x => x.deviceId === deviceId);
  if (!d) return { ok: false, statusCode: 404, error_code: 'DEVICE_NOT_FOUND', error: 'Device not found.' };
  if (d.ownerId !== String(ownerId || '').trim().toLowerCase()) {
    return { ok: false, statusCode: 403, error_code: 'FORBIDDEN_DEVICE', error: 'Cannot modify another user\'s device.' };
  }
  if (patch.connectionStatus && ['CONNECTED', 'DISCONNECTED', 'OFFLINE', 'ERROR'].includes(patch.connectionStatus)) {
    d.connectionStatus = patch.connectionStatus;
    if (patch.connectionStatus === 'CONNECTED') d.lastConnectedAt = new Date().toISOString();
  }
  if (patch.permissionStatus && ['PAIRING_REQUIRED', 'AUTHORIZED', 'REVOKED'].includes(patch.permissionStatus)) {
    d.permissionStatus = patch.permissionStatus;
    d.trusted = patch.permissionStatus === 'AUTHORIZED';
  }
  if (patch.lastSuccessfulAction !== undefined) d.lastSuccessfulAction = patch.lastSuccessfulAction;
  if (patch.errorState !== undefined) d.errorState = patch.errorState;
  if (Array.isArray(patch.capabilities)) d.capabilities = [...new Set(patch.capabilities.map(String))].slice(0, 30);
  d.updatedAt = new Date().toISOString();
  saveDevices(list);
  return { ok: true, device: d };
}

function emergencyDisconnect({ ownerId, deviceId } = {}) {
  const out = updateDevice({
    ownerId,
    deviceId,
    patch: { connectionStatus: 'DISCONNECTED', permissionStatus: 'REVOKED', errorState: 'Disconnected by user (emergency revoke).' }
  });
  if (out.ok) {
    recordDeviceAudit({ ownerId, eventType: 'device.emergency_disconnect', severity: 'HIGH', message: `Emergency disconnect & revoke on ${deviceId}.` });
  }
  return out;
}

function removeDevice({ ownerId, deviceId } = {}) {
  const list = loadDevices();
  const found = list.find(x => x.deviceId === deviceId);
  if (!found) return { ok: false, statusCode: 404, error: 'Device not found.' };
  if (found.ownerId !== String(ownerId || '').trim().toLowerCase()) return { ok: false, statusCode: 403, error: 'Forbidden.' };
  saveDevices(list.filter(x => x.deviceId !== deviceId));
  recordDeviceAudit({ ownerId, eventType: 'device.removed', severity: 'MEDIUM', message: `Removed device ${deviceId}.` });
  return { ok: true, deletedId: deviceId };
}

module.exports = {
  DEVICE_CATEGORIES,
  registerDevice,
  listDevices,
  getDevice,
  updateDevice,
  emergencyDisconnect,
  removeDevice
};
