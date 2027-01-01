'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const express = require('../server/node_modules/express');

process.env.NODE_ENV = 'test';

const { DATA_DIR } = require('../server/os4/storage');
const argos = require('../server/argos/argosManager');
const { createArgosRouter } = require('../server/argos/argosRouter');

const FILES = ['argos_sources.json', 'argos_graphs.json', 'argos_cases.json', 'argos_watchlists.json'];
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

test('ARGOS: Sources, Entities (no auto-merge), GeoJSON, Timeline & Correlation', async () => {
  // Reliability scoring & SSRF block on source registration
  assert.equal(argos.sources.registerSource({ name: 'Bad', url: 'http://169.254.169.254/latest' }).ok, false);
  const okSrc = argos.sources.registerSource({ name: 'NASA Earth', url: 'https://www.nasa.gov/earth', sourceType: 'OFFICIAL_INSTITUTIONAL' });
  assert.equal(okSrc.ok, true);
  assert.equal(okSrc.source.reliability.label, 'OFFICIAL_INSTITUTIONAL');

  // Public search wrapper (mocked adapter)
  const sr = await argos.sources.searchPublicSources('space telescope', {
    osintAdapter: { searchOsint: async () => ({ wikipedia: { results: [{ title: 'JWST', url: 'https://en.wikipedia.org/wiki/JWST', snippet: 'Observatory' }] }, news: { articles: [] }, locations: [] }) }
  });
  assert.equal(sr.ok, true);
  assert.equal(sr.total, 1);

  // Entities never auto-merge similar names
  const ents = argos.entities.extractEntities('Global Energy Agency met with Global Energy Council regarding Port of Rotterdam.');
  const dups = argos.entities.detectPotentialDuplicates(ents);
  assert.ok(ents.length >= 2);
  if (dups.length > 0) assert.equal(dups[0].autoMerged, false);

  // GeoJSON validation & roundtrip
  const geo = argos.geo.toGeoJson([{ lat: 19.076, lon: 72.8777, title: 'Mumbai' }, { lat: 999, lon: 0, title: 'Invalid' }]);
  assert.equal(geo.features.length, 1);
  assert.equal(argos.geo.fromGeoJson(geo).importedCount, 1);

  // Timeline separates eventDate vs publicationDate
  const ev = argos.timeline.buildTimelineEvent({ title: 'Press Release', publicationDate: '2026-10-01' });
  assert.equal(ev.eventDate, null);
  assert.equal(ev.dateEstimated, true);

  // Correlation: same-domain repetition is NOT independent corroboration
  const corrSame = argos.planner.correlateEvidence([
    { title: 'Claim X', originDomain: 'example.com', sourceUrl: 'https://example.com/1' },
    { title: 'Claim X', originDomain: 'example.com', sourceUrl: 'https://example.com/2' }
  ]);
  assert.equal(corrSame.independentlyCorroboratedFacts.length, 0);
  const corrMulti = argos.planner.correlateEvidence([
    { title: 'Claim X', originDomain: 'nasa.gov', sourceUrl: 'https://nasa.gov/1' },
    { title: 'Claim X', originDomain: 'wikipedia.org', sourceUrl: 'https://wikipedia.org/2' }
  ]);
  assert.equal(corrMulti.independentlyCorroboratedFacts.length, 1);
});

test('ARGOS API: Auth 401, case isolation, graph attribution, 14-section report & PDF export, watchlist guard', async () => {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const t = req.headers['x-test-token'];
    if (t === 'alice') req.auth = { verified: true, userId: 'alice', role: 'user' };
    else if (t === 'bob') req.auth = { verified: true, userId: 'bob', role: 'user' };
    else req.auth = { verified: false, userId: null, role: 'anonymous' };
    next();
  });
  app.use('/api/argos', createArgosRouter());
  const srv = http.createServer(app);
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}/api/argos`;

  try {
    assert.equal((await fetch(`${base}/overview`, { headers: { 'x-user-id': 'alice' } })).status, 401);

    // Create case & evidence (Alice)
    const cRes = await (await fetch(`${base}/cases`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-test-token': 'alice' },
      body: JSON.stringify({ title: 'Port Study', objective: 'Public maritime infra review' })
    })).json();
    const cid = cRes.investigation.caseId;

    // Cross-user isolation
    assert.equal((await fetch(`${base}/cases/${cid}`, { headers: { 'x-test-token': 'bob' } })).status, 403);

    // Add evidence with SHA-256 hash
    const evRes = await (await fetch(`${base}/cases/${cid}/evidence`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-test-token': 'alice' },
      body: JSON.stringify({ title: 'OSM Port Record', sourceUrl: 'https://www.openstreetmap.org', excerpt: 'Public dock data' })
    })).json();
    assert.equal(evRes.success, true);
    assert.ok(evRes.evidence.contentHash);

    // Graph requires sourceUrl for DOCUMENTED edges
    const n1 = (await (await fetch(`${base}/cases/${cid}/graph/nodes`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-test-token': 'alice' }, body: JSON.stringify({ label: 'Port Authority' }) })).json()).node;
    const n2 = (await (await fetch(`${base}/cases/${cid}/graph/nodes`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-test-token': 'alice' }, body: JSON.stringify({ label: 'Dock A', type: 'infrastructure' }) })).json()).node;
    assert.equal((await fetch(`${base}/cases/${cid}/graph/edges`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-test-token': 'alice' }, body: JSON.stringify({ fromNodeId: n1.nodeId, toNodeId: n2.nodeId, relationship: 'operates', basis: 'DOCUMENTED' }) })).status, 400);
    assert.equal((await fetch(`${base}/cases/${cid}/graph/edges`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-test-token': 'alice' }, body: JSON.stringify({ fromNodeId: n1.nodeId, toNodeId: n2.nodeId, relationship: 'operates', basis: 'DOCUMENTED', sourceUrl: 'https://www.openstreetmap.org' }) })).status, 201);

    // 14-section report & real PDF buffer
    const rep = await (await fetch(`${base}/cases/${cid}/report`, { method: 'POST', headers: { 'x-test-token': 'alice' } })).json();
    assert.equal(rep.success, true);
    assert.equal(Object.keys(rep.report.sections).length, 14);
    const pdf = argos.reports.exportReportPdf(cRes.investigation);
    assert.equal(pdf.ok, true);
    assert.match(pdf.buffer.toString('utf8'), /^%PDF-1\.4/);

    // Watchlist blocks private individual monitoring
    const privWatch = await fetch(`${base}/watchlists`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-test-token': 'alice' },
      body: JSON.stringify({ name: 'Private Person', url: 'https://example.com', category: 'private_individual' })
    });
    assert.equal(privWatch.status, 403);
  } finally {
    srv.close();
  }
});
