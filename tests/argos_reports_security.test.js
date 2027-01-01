'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const express = require('../server/node_modules/express');

process.env.NODE_ENV = 'test';

const intelligenceReportService = require('../server/intelligenceReportService');
const { createIntelligenceRouter } = require('../server/intelligence/intelligenceRouter');

const REPORTS_DIR = intelligenceReportService.REPORTS_DIR;
const createdIds = new Set();
let dirExistedBefore = false;

test.before(() => {
  dirExistedBefore = fs.existsSync(REPORTS_DIR);
});

test.after(() => {
  for (const id of createdIds) {
    const p = path.join(REPORTS_DIR, `${id}.json`);
    if (fs.existsSync(p)) fs.unlinkSync(p);
  }
  if (!dirExistedBefore && fs.existsSync(REPORTS_DIR) && fs.readdirSync(REPORTS_DIR).length === 0) {
    fs.rmdirSync(REPORTS_DIR);
  }
});

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const tok = req.headers['x-test-token'];
    if (tok === 'tok_owner') req.auth = { verified: true, userId: 'jwalant', role: 'owner' };
    else if (tok === 'tok_alice') req.auth = { verified: true, userId: 'alice', role: 'user' };
    else if (tok === 'tok_bob') req.auth = { verified: true, userId: 'bob', role: 'user' };
    else req.auth = { verified: false, userId: null, role: 'anonymous' };
    next();
  });
  app.use('/api/intelligence', createIntelligenceRouter({
    intelligenceReportService,
    osintService: {
      getLocationIntelligence: async (lat, lon) => ({
        geocoding: { displayName: `Mock ${lat},${lon}` },
        environmental: { tempC: 24 },
        elevation: { meters: 10 },
        infrastructure: {},
        timezone: { name: 'UTC' },
        countryIntelligence: {},
        historicalContext: {}
      })
    }
  }));
  return app;
}

async function withServer(fn) {
  const srv = http.createServer(makeApp());
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}/api/intelligence`;
  try {
    await fn(base);
  } finally {
    srv.close();
  }
}

test('ARGOS reports: unauthenticated & spoofed x-user-id rejected with 401 on all 4 routes', async () => {
  await withServer(async (base) => {
    const sampleId = 'REP-1790000000000-ABCD12';
    const headers = { 'Content-Type': 'application/json', 'x-user-id': 'jwalant' };

    const rPost = await fetch(`${base}/report?userId=jwalant`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ title: 'Unauth', ownerId: 'jwalant' })
    });
    assert.equal(rPost.status, 401);

    const rList = await fetch(`${base}/reports?userId=jwalant`, { headers });
    assert.equal(rList.status, 401);

    const rGet = await fetch(`${base}/reports/${sampleId}?userId=jwalant`, { headers });
    assert.equal(rGet.status, 401);

    const rDel = await fetch(`${base}/reports/${sampleId}?userId=jwalant`, { method: 'DELETE', headers });
    assert.equal(rDel.status, 401);
  });
});

test('ARGOS reports: owner isolation, spoofed ownerId ignored, validation, legacy ownerless fail-closed, and authorized lifecycle', async () => {
  await withServer(async (base) => {
    // 1. Validation: out-of-range coordinates rejected
    const badCoords = await fetch(`${base}/report`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-token': 'tok_alice' },
      body: JSON.stringify({ title: 'Bad Coords', coordinates: { lat: 999, lon: 10 } })
    });
    assert.equal(badCoords.status, 400);
    assert.equal((await badCoords.json()).error_code, 'INVALID_COORDINATES');

    // 2. Validation: malformed report ID rejected
    const badId = await fetch(`${base}/reports/..%2F..%2Fpackage.json`, {
      headers: { 'x-test-token': 'tok_alice' }
    });
    assert.ok(badId.status === 400 || badId.status === 404);
    const badId2 = await fetch(`${base}/reports/not-a-valid-id`, {
      headers: { 'x-test-token': 'tok_alice' }
    });
    assert.equal(badId2.status, 400);
    assert.equal((await badId2.json()).error_code, 'INVALID_REPORT_ID');

    // 3. Authenticated creation ignores spoofed ownerId / x-user-id and preserves format
    const createRes = await fetch(`${base}/report`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-token': 'tok_alice', 'x-user-id': 'jwalant' },
      body: JSON.stringify({
        title: 'Alice Port Analysis',
        lat: 19.076,
        lon: 72.8777,
        notes: 'Flat MapsWidget payload check',
        investigationType: 'geospatial',
        ownerId: 'jwalant'
      })
    });
    assert.equal(createRes.status, 200);
    const created = await createRes.json();
    assert.equal(created.success, true);
    assert.ok(created.summary);
    assert.equal(created.report.ownerId, 'alice');
    assert.equal(created.report.subject.coordinates.lat, 19.076);
    const aliceId = created.report.reportId;
    createdIds.add(aliceId);

    // 4. Bob cannot list, read, or delete Alice's report
    const bobList = await (await fetch(`${base}/reports`, { headers: { 'x-test-token': 'tok_bob' } })).json();
    assert.equal(bobList.reports.some(r => r.reportId === aliceId), false);

    const bobGet = await fetch(`${base}/reports/${aliceId}`, { headers: { 'x-test-token': 'tok_bob' } });
    assert.equal(bobGet.status, 403);
    assert.equal((await bobGet.json()).error_code, 'FORBIDDEN_REPORT_ACCESS');

    const bobDel = await fetch(`${base}/reports/${aliceId}`, { method: 'DELETE', headers: { 'x-test-token': 'tok_bob' } });
    assert.equal(bobDel.status, 403);

    // 5. Elevated owner role ALSO cannot read or delete Alice's private report
    const ownerGet = await fetch(`${base}/reports/${aliceId}`, { headers: { 'x-test-token': 'tok_owner' } });
    assert.equal(ownerGet.status, 403);
    const ownerDel = await fetch(`${base}/reports/${aliceId}`, { method: 'DELETE', headers: { 'x-test-token': 'tok_owner' } });
    assert.equal(ownerDel.status, 403);

    // 6. Legacy ownerless report file fails closed (hidden from list, 403 on read/delete)
    const legacyId = 'REP-1700000000000-LEGACY';
    if (!fs.existsSync(REPORTS_DIR)) fs.mkdirSync(REPORTS_DIR, { recursive: true });
    fs.writeFileSync(path.join(REPORTS_DIR, `${legacyId}.json`), JSON.stringify({
      reportId: legacyId,
      metadata: { title: 'Legacy Unowned', createdAt: new Date().toISOString() }
    }), 'utf8');
    createdIds.add(legacyId);

    const aliceListWithLegacy = await (await fetch(`${base}/reports`, { headers: { 'x-test-token': 'tok_alice' } })).json();
    assert.equal(aliceListWithLegacy.reports.some(r => r.reportId === legacyId), false);
    assert.equal(aliceListWithLegacy.reports.some(r => r.reportId === aliceId), true);
    assert.equal((await fetch(`${base}/reports/${legacyId}`, { headers: { 'x-test-token': 'tok_owner' } })).status, 403);
    assert.equal((await fetch(`${base}/reports/${legacyId}`, { method: 'DELETE', headers: { 'x-test-token': 'tok_owner' } })).status, 403);

    // 7. Alice can read and delete her own report; subsequent GET returns 404
    const aliceGet = await fetch(`${base}/reports/${aliceId}`, { headers: { 'x-test-token': 'tok_alice' } });
    assert.equal(aliceGet.status, 200);
    assert.equal((await aliceGet.json()).report.reportId, aliceId);

    const aliceDel = await fetch(`${base}/reports/${aliceId}`, { method: 'DELETE', headers: { 'x-test-token': 'tok_alice' } });
    assert.equal(aliceDel.status, 200);
    assert.equal((await aliceDel.json()).deletedId, aliceId);

    const afterDel = await fetch(`${base}/reports/${aliceId}`, { headers: { 'x-test-token': 'tok_alice' } });
    assert.equal(afterDel.status, 404);
  });
});

test('ARGOS reports: live server.js mounts routes strictly behind authGuard', async () => {
  const TEST_TOKEN = 'test_argos_auth_guard_token_1234567890';
  process.env.JASPER_AUTH_TOKEN = TEST_TOKEN;
  process.env.STRICT_AUTH = '1';
  const appModule = require('../server/server');
  const app = appModule.app || appModule;
  const srv = http.createServer(app);
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port;

  try {
    const r = await fetch(`http://127.0.0.1:${port}/api/intelligence/reports`, {
      headers: { 'x-user-id': 'jwalant' }
    });
    assert.equal(r.status, 401);

    const rPost = await fetch(`http://127.0.0.1:${port}/api/intelligence/report`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-user-id': 'jwalant' },
      body: JSON.stringify({ title: 'Should Fail' })
    });
    assert.equal(rPost.status, 401);

    const rAuth = await fetch(`http://127.0.0.1:${port}/api/intelligence/reports`, {
      headers: { 'x-jasper-token': TEST_TOKEN }
    });
    assert.equal(rAuth.status, 200);
    const body = await rAuth.json();
    assert.equal(body.success, true);
    assert.ok(Array.isArray(body.reports));
  } finally {
    srv.close();
  }
});
