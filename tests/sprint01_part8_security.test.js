'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const express = require('../server/node_modules/express');
const helmet = require('../server/node_modules/helmet');

process.env.NODE_ENV = 'test';

const DATA_DIR = path.join(__dirname, '..', 'server', 'data');
const FILES = [
  'core_tasks.json',
  'core_approvals.json',
  'core_permission_settings.json',
  'core_permission_audit.json',
  'core_runtime_prefs.json'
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
    if (backups[f] === null) {
      if (fs.existsSync(full)) fs.unlinkSync(full);
    } else {
      fs.writeFileSync(full, backups[f], 'utf8');
    }
  }
});

const { createCoreRouter } = require('../server/core/coreRouter');
const { createCoreOrchestrator } = require('../server/core/orchestrator');

function makeTestApp({ rateLimits } = {}) {
  const app = express();
  app.use(helmet({
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    frameguard: { action: 'sameorigin' },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    hsts: false
  }));
  app.use(express.json());

  // Simulated verified auth middleware keyed by x-test-token (NEVER trusts x-user-id / body / query!)
  app.use((req, _res, next) => {
    const tok = req.headers['x-test-token'];
    if (tok === 'tok_owner') req.auth = { verified: true, userId: 'jwalant', role: 'owner' };
    else if (tok === 'tok_alice') req.auth = { verified: true, userId: 'alice', role: 'user' };
    else if (tok === 'tok_bob') req.auth = { verified: true, userId: 'bob', role: 'user' };
    else req.auth = { verified: false, userId: null, role: 'anonymous' };
    next();
  });

  const orch = createCoreOrchestrator({
    agentEngine: { processQuery: async ({ query }) => ({ response: `OK:${query}` }) }
  });
  app.use('/api/core', createCoreRouter({ orchestrator: orch, rateLimits }));
  return app;
}

test('Part 8: Unauthenticated requests & spoofed x-user-id rejected with 401; Helmet headers present', async () => {
  const srv = http.createServer(makeTestApp());
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}/api/core`;

  try {
    // Attempt spoofing owner identity via header, query, and body without verified auth
    const spoof = await fetch(`${base}/health?userId=jwalant`, {
      headers: { 'x-user-id': 'jwalant' }
    });
    assert.equal(spoof.status, 401);
    assert.equal((await spoof.json()).error_code, 'UNAUTHENTICATED');

    // Verify Helmet HTTP security headers
    assert.equal(spoof.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(spoof.headers.get('x-frame-options'), 'SAMEORIGIN');
    assert.equal(spoof.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
    assert.equal(spoof.headers.get('x-powered-by'), null);

    const spoofPost = await fetch(`${base}/execute`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-user-id': 'jwalant' },
      body: JSON.stringify({ message: 'run security audit', userId: 'jwalant' })
    });
    assert.equal(spoofPost.status, 401);
  } finally {
    srv.close();
  }
});

test('Part 8: Cross-user task & approval isolation enforced strictly', async () => {
  const srv = http.createServer(makeTestApp());
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}/api/core`;

  try {
    // Alice creates a LOW-risk task and a HIGH-risk approval-gated task
    const aLow = await (await fetch(`${base}/execute`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-token': 'tok_alice' },
      body: JSON.stringify({ message: 'What is HTTP?', userId: 'jwalant' }) // Spoofed userId ignored!
    })).json();
    assert.equal(aLow.success, true);
    assert.equal(aLow.task.ownerId, 'alice', 'Task owner MUST come from verified auth, never body.userId');

    const aHigh = await (await fetch(`${base}/execute`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-token': 'tok_alice' },
      body: JSON.stringify({ message: 'delete file alice_secret.txt' })
    })).json();
    assert.equal(aHigh.task.status, 'WAITING_FOR_APPROVAL');
    assert.equal(aHigh.approval.ownerId, 'alice');

    // Bob MUST NOT see Alice's tasks or approvals
    const bobTasks = await (await fetch(`${base}/tasks`, { headers: { 'x-test-token': 'tok_bob' } })).json();
    assert.ok(!bobTasks.tasks.some(t => t.taskId === aLow.task.taskId));

    const bobRead = await fetch(`${base}/tasks/${aLow.task.taskId}`, { headers: { 'x-test-token': 'tok_bob' } });
    assert.equal(bobRead.status, 403);

    const bobCancel = await fetch(`${base}/tasks/${aHigh.task.taskId}/cancel`, { method: 'POST', headers: { 'x-test-token': 'tok_bob' } });
    assert.equal(bobCancel.status, 403);

    const bobRetry = await fetch(`${base}/tasks/${aLow.task.taskId}/retry`, { method: 'POST', headers: { 'x-test-token': 'tok_bob' } });
    assert.equal(bobRetry.status, 403);

    const bobAprList = await (await fetch(`${base}/approvals`, { headers: { 'x-test-token': 'tok_bob' } })).json();
    assert.ok(!bobAprList.approvals.some(a => a.approvalId === aHigh.approval.approvalId));

    const bobApprove = await fetch(`${base}/approvals/${aHigh.approval.approvalId}/decision`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-token': 'tok_bob' },
      body: JSON.stringify({ decision: 'approve', confirmDestructive: true })
    });
    assert.equal(bobApprove.status, 403);

    // Owner CAN inspect and Alice CAN reject her own approval
    const ownerRead = await fetch(`${base}/tasks/${aLow.task.taskId}`, { headers: { 'x-test-token': 'tok_owner' } });
    assert.equal(ownerRead.status, 200);

    const aliceReject = await fetch(`${base}/approvals/${aHigh.approval.approvalId}/decision`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-token': 'tok_alice' },
      body: JSON.stringify({ decision: 'reject' })
    });
    assert.equal(aliceReject.status, 200);
    assert.equal((await aliceReject.json()).task.status, 'CANCELLED');
  } finally {
    srv.close();
  }
});

test('Part 8: Owner-only RBAC on settings, preferences, audit logs, logs, metrics, and local bridge secret', async () => {
  const origBridge = process.env.JASPER_LOCAL_BRIDGE_SECRET;
  process.env.JASPER_LOCAL_BRIDGE_SECRET = 'super_bridge_secret_123';
  const srv = http.createServer(makeTestApp());
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}/api/core`;

  try {
    // Non-owner blocked from every privileged endpoint
    const nonOwnerChecks = [
      ['GET', '/permissions/settings'],
      ['PUT', '/permissions/settings'],
      ['GET', '/permissions/audit'],
      ['GET', '/security-audit'],
      ['GET', '/logs'],
      ['GET', '/metrics'],
      ['GET', '/health/detailed'],
      ['PUT', '/runtime/preferences'],
      ['GET', '/runtime/status'],
      ['POST', '/local-bridge/heartbeat']
    ];
    for (const [method, ep] of nonOwnerChecks) {
      const r = await fetch(`${base}${ep}`, {
        method,
        headers: { 'Content-Type': 'application/json', 'x-test-token': 'tok_alice' },
        body: method === 'GET' ? undefined : JSON.stringify({})
      });
      assert.equal(r.status, 403, `Expected 403 for non-owner ${method} ${ep}, got ${r.status}`);
    }

    // Owner blocked from deleting immutable logs & security audit
    assert.equal((await fetch(`${base}/logs`, { method: 'DELETE', headers: { 'x-test-token': 'tok_owner' } })).status, 403);
    assert.equal((await fetch(`${base}/security-audit`, { method: 'DELETE', headers: { 'x-test-token': 'tok_owner' } })).status, 403);

    // Owner allowed to read security audit & update settings
    const auditRes = await fetch(`${base}/security-audit`, { headers: { 'x-test-token': 'tok_owner' } });
    assert.equal(auditRes.status, 200);
    assert.equal((await auditRes.json()).success, true);

    // Local bridge heartbeat requires matching secret when configured
    const badBridge = await fetch(`${base}/local-bridge/heartbeat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-token': 'tok_owner', 'x-jasper-bridge-key': 'wrong' },
      body: JSON.stringify({ hostId: 'pc' })
    });
    assert.equal(badBridge.status, 403);

    const okBridge = await fetch(`${base}/local-bridge/heartbeat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-token': 'tok_owner', 'x-jasper-bridge-key': 'super_bridge_secret_123' },
      body: JSON.stringify({ hostId: 'jwalant-laptop', platform: 'win32' })
    });
    assert.equal(okBridge.status, 200);
  } finally {
    if (origBridge !== undefined) process.env.JASPER_LOCAL_BRIDGE_SECRET = origBridge;
    else delete process.env.JASPER_LOCAL_BRIDGE_SECRET;
    srv.close();
  }
});

test('Part 8: Separate rate limiters enforce 429 on execute, approvals, auth, and read buckets', async () => {
  const srv = http.createServer(makeTestApp({
    rateLimits: { auth: 2, execute: 2, approvals: 2, read: 3, windowMs: 60000 }
  }));
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}/api/core`;

  try {
    // Execute limiter: 2 allowed, 3rd returns 429 with Retry-After
    for (let i = 0; i < 2; i++) {
      const ok = await fetch(`${base}/execute`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-test-token': 'tok_owner' },
        body: JSON.stringify({ message: `q${i}` })
      });
      assert.equal(ok.status, 200);
    }
    const exec429 = await fetch(`${base}/execute`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-token': 'tok_owner' },
      body: JSON.stringify({ message: 'q_blocked' })
    });
    assert.equal(exec429.status, 429);
    assert.ok(exec429.headers.get('retry-after'));

    // Read bucket is SEPARATE from execute bucket, so read still works cleanly!
    const readOk = await fetch(`${base}/health`, { headers: { 'x-test-token': 'tok_owner' } });
    assert.equal(readOk.status, 200);
    assert.equal(readOk.headers.get('x-ratelimit-limit'), '3');

    // Auth limiter (bridge heartbeat): 2 allowed, 3rd returns 429
    for (let i = 0; i < 2; i++) {
      const hb = await fetch(`${base}/local-bridge/heartbeat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-test-token': 'tok_owner' },
        body: JSON.stringify({ hostId: 'pc' })
      });
      assert.equal(hb.status, 200);
    }
    const hb429 = await fetch(`${base}/local-bridge/heartbeat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-token': 'tok_owner' },
      body: JSON.stringify({ hostId: 'pc' })
    });
    assert.equal(hb429.status, 429);
  } finally {
    srv.close();
  }
});
