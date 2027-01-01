'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('../server/node_modules/express');

process.env.NODE_ENV = 'test';

const rbac = require('../server/sentinel/accessControl');
const automationGuard = require('../server/sentinel/automationGuard');
const { createSentinelRouter } = require('../server/sentinel/sentinelRouter');

test('RBAC: 5 roles, least-privilege defaults, agent self-escalation blocked & ownership check', () => {
  assert.equal(rbac.hasPermission({ role: 'owner', permission: 'anything' }).allowed, true);
  assert.equal(rbac.hasPermission({ role: 'readonly', permission: 'automation:execute' }).allowed, false);
  assert.equal(rbac.hasPermission({ role: 'readonly', permission: 'sentinel:read' }).allowed, true);

  // Agent claiming owner role is ALWAYS downgraded to automation_agent
  const esc = rbac.hasPermission({ role: 'owner', permission: 'secrets:audit', fromAgent: 'automation' });
  assert.equal(esc.allowed, false);
  assert.equal(esc.effectiveRole, 'automation_agent');

  assert.equal(rbac.checkResourceOwnership({ callerUserId: 'alice', resourceOwnerId: 'bob', callerRole: 'owner', allowElevatedRead: false }).allowed, false);
  assert.equal(rbac.checkResourceOwnership({ callerUserId: 'alice', resourceOwnerId: 'alice' }).allowed, true);
});

test('Automation Guard: blocks RBAC, threats, SSRF, and enforces approval gate', () => {
  assert.equal(automationGuard.superviseAutomationAction({ ownerId: 'bob', role: 'readonly', action: 'files:create' }).decision, 'DENY_RBAC');
  assert.equal(automationGuard.superviseAutomationAction({ ownerId: 'alice', role: 'user', action: 'terminal:exec', inputText: 'foo; rm -rf /' }).decision, 'DENY_THREAT');
  assert.equal(automationGuard.superviseAutomationAction({ ownerId: 'alice', role: 'user', action: 'browser:navigate', targetResource: 'http://169.254.169.254/latest' }).decision, 'DENY_THREAT');
  assert.equal(automationGuard.superviseAutomationAction({ ownerId: 'alice', role: 'user', action: 'files:delete', hasUserApproval: false }).decision, 'REQUIRE_APPROVAL');
  assert.equal(automationGuard.superviseAutomationAction({ ownerId: 'alice', role: 'user', action: 'files:delete', hasUserApproval: true }).decision, 'ALLOW');
});

test('Secrets audit endpoint is strictly owner-only and reveals zero secret values', async () => {
  const prev = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = 'sk-SuperSecretSentinelTestKey12345';
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const t = req.headers['x-test-token'];
    req.auth = t === 'owner' ? { verified: true, userId: 'jwalant', role: 'owner' } : { verified: true, userId: 'alice', role: 'user' };
    next();
  });
  app.use('/api/sentinel', createSentinelRouter());
  const srv = http.createServer(app);
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}/api/sentinel`;
  try {
    assert.equal((await fetch(`${base}/secrets/audit`, { headers: { 'x-test-token': 'alice' } })).status, 403);
    const ownerRes = await (await fetch(`${base}/secrets/audit`, { headers: { 'x-test-token': 'owner' } })).json();
    assert.equal(ownerRes.success, true);
    assert.equal(ownerRes.envVars.OPENAI_API_KEY, true);
    assert.equal(JSON.stringify(ownerRes).includes('sk-SuperSecretSentinelTestKey12345'), false);
  } finally {
    srv.close();
    if (prev === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = prev;
  }
});
