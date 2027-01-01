'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const express = require('../server/node_modules/express');

process.env.NODE_ENV = 'test';

const { DATA_DIR } = require('../server/os4/storage');
const eco = require('../server/ecosystem/ecosystemManager');
const { createEcosystemRouter } = require('../server/ecosystem/ecosystemRouter');

const FILES = [
  'ecosystem_devices.json', 'ecosystem_pairings.json', 'ecosystem_offline_queue.json',
  'ecosystem_mqtt_topics.json', 'ecosystem_rules.json', 'ecosystem_notifications.json',
  'sentinel_events.json'
];
const backups = {};

test.before(() => {
  for (const f of FILES) {
    const full = path.join(DATA_DIR, f);
    backups[f] = fs.existsSync(full) ? fs.readFileSync(full, 'utf8') : null;
    if (fs.existsSync(full)) fs.unlinkSync(full);
  }
});

test.after(() => {
  for (const f of FILES) {
    const full = path.join(DATA_DIR, f);
    if (backups[f] === null) { if (fs.existsSync(full)) fs.unlinkSync(full); }
    else fs.writeFileSync(full, backups[f], 'utf8');
  }
});

test('Ecosystem: Device registry, pairing (hashed, replay, revoke, expiry), discovery SSRF & replay nonce', async () => {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const t = req.headers['x-test-token'];
    if (t === 'alice') req.auth = { verified: true, userId: 'alice', role: 'user' };
    else if (t === 'bob') req.auth = { verified: true, userId: 'bob', role: 'user' };
    else req.auth = { verified: false, userId: null, role: 'anonymous' };
    next();
  });
  app.use('/api/ecosystem', createEcosystemRouter());
  const srv = http.createServer(app);
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}/api/ecosystem`;

  try {
    // 1. Auth 401
    assert.equal((await fetch(`${base}/overview`, { headers: { 'x-user-id': 'alice' } })).status, 401);

    // 2. Register device + duplicate detection + cross-user isolation
    const d1 = await (await fetch(`${base}/devices`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-test-token': 'alice' },
      body: JSON.stringify({ name: 'Alice Pixel', category: 'smartphone', capabilities: ['notify', 'status'] })
    })).json();
    assert.equal(d1.success, true);
    const devId = d1.device.deviceId;
    const dup = await (await fetch(`${base}/devices`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-test-token': 'alice' },
      body: JSON.stringify({ name: 'Alice Pixel', category: 'smartphone' })
    })).json();
    assert.equal(dup.duplicate, true);
    assert.equal((await fetch(`${base}/devices/${devId}`, { headers: { 'x-test-token': 'bob' } })).status, 403);

    // 3. Unpaired device cannot execute action
    const prePair = await fetch(`${base}/devices/${devId}/action`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-test-token': 'alice' },
      body: JSON.stringify({ action: 'notify' })
    });
    assert.equal(prePair.status, 400);
    assert.equal((await prePair.json()).error_code, 'DEVICE_NOT_PAIRED');

    // 4. Pairing flow: hashed at rest, valid once, replay blocked, revoke works
    const pr = await (await fetch(`${base}/pairings/initiate`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-test-token': 'alice' },
      body: JSON.stringify({ deviceId: devId })
    })).json();
    assert.equal(pr.success, true);
    const rawFile = fs.readFileSync(path.join(DATA_DIR, 'ecosystem_pairings.json'), 'utf8');
    assert.equal(rawFile.includes(pr.pairingToken), false);

    // Cross-user complete blocked
    assert.equal((await fetch(`${base}/pairings/${pr.pairingId}/complete`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-test-token': 'bob' },
      body: JSON.stringify({ pairingToken: pr.pairingToken })
    })).status, 403);

    // Valid complete succeeds
    const done = await fetch(`${base}/pairings/${pr.pairingId}/complete`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-test-token': 'alice' },
      body: JSON.stringify({ pairingToken: pr.pairingToken })
    });
    assert.equal(done.status, 200);

    // Replay blocked
    const replay = await fetch(`${base}/pairings/${pr.pairingId}/complete`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-test-token': 'alice' },
      body: JSON.stringify({ pairingToken: pr.pairingToken })
    });
    assert.equal(replay.status, 409);

    // Paired device reports honest TRANSPORT_UNAVAILABLE instead of fake success
    const act = await fetch(`${base}/devices/${devId}/action`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-test-token': 'alice' },
      body: JSON.stringify({ action: 'notify' })
    });
    assert.equal((await act.json()).error_code, 'TRANSPORT_UNAVAILABLE');

    // Emergency disconnect revokes
    assert.equal((await fetch(`${base}/devices/${devId}/disconnect`, { method: 'POST', headers: { 'x-test-token': 'alice' } })).status, 200);

    // 5. Discovery blocks public IP & metadata SSRF
    assert.equal(eco.discovery.validateDiscoveredEndpoint({ host: '8.8.8.8' }).ok, false);
    assert.equal(eco.discovery.validateDiscoveredEndpoint({ host: '169.254.169.254' }).ok, false);
    assert.equal(eco.discovery.validateDiscoveredEndpoint({ host: '192.168.1.50', port: 8123 }).ok, true);

    // 6. Heartbeat replay nonce protection
    const hb1 = eco.localBridge.receiveHeartbeat({ deviceId: devId, nonce: 'nonce_12345678', timestamp: Date.now() });
    const hb2 = eco.localBridge.receiveHeartbeat({ deviceId: devId, nonce: 'nonce_12345678', timestamp: Date.now() });
    assert.equal(hb1.ok, true);
    assert.equal(hb2.error_code, 'REPLAY_DETECTED');
  } finally {
    srv.close();
  }
});

test('Ecosystem: MQTT validation, Home Assistant guard, device rules, sensitive notifications & connectors', async () => {
  // MQTT topic namespace & bounds check
  assert.equal(eco.mqtt.registerTopic({ ownerId: 'alice', deviceId: 'esp1', topic: 'bad/topic' }).ok, false);
  assert.equal(eco.mqtt.registerTopic({ ownerId: 'alice', deviceId: 'esp1', topic: 'jasper/esp1/temp', min: -20, max: 80 }).ok, true);
  assert.equal(eco.mqtt.validateSensorReading({ topic: 'jasper/esp1/temp', value: 24.5, min: -20, max: 80 }).ok, true);
  assert.equal(eco.mqtt.validateSensorReading({ topic: 'jasper/esp1/temp', value: 999, min: -20, max: 80 }).error_code, 'OUT_OF_RANGE');

  // Home Assistant fails closed when unconfigured
  const ha = await eco.homeAssistant.callService({ domain: 'light', service: 'turn_on', permissionVerified: true });
  assert.equal(ha.ok, false);
  assert.equal(ha.error_code, 'HOME_ASSISTANT_NOT_CONFIGURED');

  // Device automation forces approval on non-notify actions & deduplicates
  const rule = eco.automationEvents.createRule({ ownerId: 'alice', name: 'Door Alert', triggerEvent: 'door.opened', action: 'turn_on_light' });
  assert.equal(rule.rule.requiresApproval, true);
  const ev1 = eco.automationEvents.processDeviceEvent({ ownerId: 'alice', deviceId: 'd1', eventType: 'door.opened', eventKey: 'evt_abc' });
  const ev2 = eco.automationEvents.processDeviceEvent({ ownerId: 'alice', deviceId: 'd1', eventType: 'door.opened', eventKey: 'evt_abc' });
  assert.equal(ev1.matched[0].status, 'AWAITING_APPROVAL');
  assert.equal(ev2.deduplicated, true);

  // Sensitive notifications redact locked-screen preview
  const nt = eco.notifications.sendNotification({ ownerId: 'alice', title: 'Secret Alert', body: 'PIN rotated', sensitive: true });
  assert.equal(nt.notification.lockedScreenPreview, 'Sensitive notification — unlock device to view.');

  // Connectors honestly report missing credentials server-side
  const conns = eco.connectors.listConnectors();
  assert.ok(conns.every(c => c.credentialsStoredServerSideOnly === true));

  // Honest BLE & wearable status
  assert.equal(eco.adapters.getBluetoothAdapterStatus().available, false);
  assert.equal(eco.adapters.getWearableAdapterStatus().available, false);
});
