'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const express = require('../server/node_modules/express');

process.env.NODE_ENV = 'test';

const { DATA_DIR } = require('../server/os4/storage');
const sentinel = require('../server/sentinel/sentinelManager');
const { createSentinelRouter } = require('../server/sentinel/sentinelRouter');

const FILES = ['sentinel_events.json', 'sentinel_sessions.json', 'sentinel_incidents.json', 'sentinel_devices.json'];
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

test('SENTINEL: Auth 401, sessions (hashed, drift, revoke, CSRF), incidents (dedup, cross-user 403) & devices', async () => {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const t = req.headers['x-test-token'];
    if (t === 'alice') req.auth = { verified: true, userId: 'alice', role: 'user' };
    else if (t === 'bob') req.auth = { verified: true, userId: 'bob', role: 'user' };
    else if (t === 'owner') req.auth = { verified: true, userId: 'jwalant', role: 'owner' };
    else req.auth = { verified: false, userId: null, role: 'anonymous' };
    next();
  });
  app.use('/api/sentinel', createSentinelRouter());
  const srv = http.createServer(app);
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}/api/sentinel`;

  try {
    // 1. Unauthenticated 401
    assert.equal((await fetch(`${base}/overview`, { headers: { 'x-user-id': 'jwalant' } })).status, 401);

    // 2. Session lifecycle: hashed at rest, CSRF check, IP drift alert, revocation
    const created = await (await fetch(`${base}/sessions`, { method: 'POST', headers: { 'x-test-token': 'alice', 'user-agent': 'AgentA/1.0' } })).json();
    assert.equal(created.success, true);
    assert.ok(created.sessionToken);
    assert.equal(sentinel.sessions.verifyCsrf({ sessionId: created.sessionId, csrfToken: created.csrfToken }), true);
    assert.equal(sentinel.sessions.verifyCsrf({ sessionId: created.sessionId, csrfToken: 'wrong' }), false);

    // Raw token never stored in JSON
    const rawFile = fs.readFileSync(path.join(DATA_DIR, 'sentinel_sessions.json'), 'utf8');
    assert.equal(rawFile.includes(created.sessionToken), false);

    // Drift detection
    const drift = sentinel.sessions.validateSession({ sessionToken: created.sessionToken, ip: '203.0.113.99', userAgent: 'OtherAgent/9.9' });
    assert.equal(drift.ok, true);
    assert.equal(drift.suspicious, true);

    // Cross-user revoke blocked
    assert.equal((await fetch(`${base}/sessions/${created.sessionId}/revoke`, { method: 'POST', headers: { 'x-test-token': 'bob' } })).status, 403);
    // Owner revoke succeeds
    assert.equal((await fetch(`${base}/sessions/${created.sessionId}/revoke`, { method: 'POST', headers: { 'x-test-token': 'alice' } })).status, 200);
    assert.equal(sentinel.sessions.validateSession({ sessionToken: created.sessionToken }).error_code, 'SESSION_REVOKED');

    // 3. Incidents deduplication & cross-user 403
    const inc1 = sentinel.incidents.createIncident({ ownerId: 'alice', title: 'Repeated Probe', severity: 'HIGH', dedupKey: 'probe_1' });
    const inc2 = sentinel.incidents.createIncident({ ownerId: 'alice', title: 'Repeated Probe', severity: 'HIGH', dedupKey: 'probe_1' });
    assert.equal(inc2.deduplicated, true);
    assert.equal(inc2.incident.occurrenceCount, 2);
    assert.equal((await fetch(`${base}/incidents/${inc1.incident.incidentId}`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json', 'x-test-token': 'bob' }, body: JSON.stringify({ status: 'RESOLVED' })
    })).status, 403);

    // 4. Device registration & isolation
    const dev = await (await fetch(`${base}/devices`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-test-token': 'alice' }, body: JSON.stringify({ name: 'Alice Phone', type: 'android' })
    })).json();
    assert.equal(dev.success, true);
    assert.equal((await fetch(`${base}/devices/${dev.device.deviceId}`, { method: 'DELETE', headers: { 'x-test-token': 'bob' } })).status, 403);

    // 5. Overview returns real counts
    const ov = await (await fetch(`${base}/overview`, { headers: { 'x-test-token': 'owner' } })).json();
    assert.equal(ov.success, true);
    assert.ok(ov.events.total >= 1);
  } finally {
    srv.close();
  }
});
