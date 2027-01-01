/**
 * J.A.S.P.E.R. OS — Sprint 06 Part 06: MQTT & ESP32/ESP8266 Adapter
 *
 * Topic registry, payload validation, sensor bounds check, zero default credentials.
 */
'use strict';

const { readJson, writeJsonAtomic } = require('../os4/storage');

const TOPICS_FILE = 'ecosystem_mqtt_topics.json';
const VALID_TOPIC_RX = /^jasper\/[a-z0-9_-]+\/[a-z0-9_/-]+$/i;

function getBrokerStatus() {
  const url = (process.env.MQTT_BROKER_URL || '').trim();
  const hasAuth = Boolean(process.env.MQTT_USERNAME && process.env.MQTT_PASSWORD);
  let libInstalled = false;
  try { require.resolve('mqtt'); libInstalled = true; } catch {}

  return {
    configured: Boolean(url),
    tlsEnabled: url.startsWith('mqtts://'),
    authConfigured: hasAuth,
    clientLibraryInstalled: libInstalled,
    connected: false,
    note: !url
      ? 'MQTT_BROKER_URL not configured. Default credentials are never used.'
      : (!libInstalled ? 'MQTT broker URL set, but optional "mqtt" client package is not installed.' : 'Ready to connect.')
  };
}

function registerTopic({ ownerId, deviceId, topic, kind = 'sensor', min = null, max = null } = {}) {
  if (!VALID_TOPIC_RX.test(String(topic || ''))) {
    return { ok: false, error_code: 'INVALID_TOPIC', error: 'Topic must follow safe namespace "jasper/<device>/<metric>".' };
  }
  const list = readJson(TOPICS_FILE, []);
  const items = Array.isArray(list) ? list : [];
  const entry = {
    ownerId: String(ownerId || '').toLowerCase(),
    deviceId,
    topic: String(topic).slice(0, 120),
    kind: ['sensor', 'command', 'status'].includes(kind) ? kind : 'sensor',
    min: Number.isFinite(Number(min)) ? Number(min) : null,
    max: Number.isFinite(Number(max)) ? Number(max) : null,
    createdAt: new Date().toISOString()
  };
  items.unshift(entry);
  writeJsonAtomic(TOPICS_FILE, items.slice(0, 150));
  return { ok: true, entry };
}

function validateSensorReading({ topic, value, min = -1000, max = 10000 }) {
  const num = Number(value);
  if (!Number.isFinite(num)) return { ok: false, error_code: 'INVALID_SENSOR_VALUE', error: 'Sensor value must be a finite number.' };
  if (num < min || num > max) return { ok: false, error_code: 'OUT_OF_RANGE', error: `Sensor value ${num} outside expected bounds (${min}..${max}).` };
  return { ok: true, topic, value: num, validatedAt: new Date().toISOString() };
}

function listTopics({ ownerId } = {}) {
  const owner = String(ownerId || '').toLowerCase();
  const list = readJson(TOPICS_FILE, []);
  return (Array.isArray(list) ? list : []).filter(t => t.ownerId === owner);
}

module.exports = {
  getBrokerStatus,
  registerTopic,
  validateSensorReading,
  listTopics
};
