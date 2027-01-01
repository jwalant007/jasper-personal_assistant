'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const express = require('../server/node_modules/express');

process.env.NODE_ENV = 'test';

const DATA_DIR = path.join(__dirname, '..', 'server', 'data');
const FILES = ['core_tasks.json', 'core_approvals.json'];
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

const protocol = require('../server/core/protocol');
const registry = require('../server/core/agentRegistry');
const permissions = require('../server/core/permissionManager');
const executionRouter = require('../server/core/executionRouter');
const taskManager = require('../server/core/taskManager');
const logger = require('../server/core/logger');
const { createCoreOrchestrator } = require('../server/core/orchestrator');
const { createCoreRouter } = require('../server/core/coreRouter');

test('Protocol v1.0 validates task envelopes and strips executable response markers', () => {
  const env = protocol.createTaskEnvelope({
    destinationAgent: 'sentinel',
    userRequest: 'check security',
    action: 'sentinel:security_audit',
    riskLevel: protocol.RISK_LEVELS.LOW,
    executionEnvironment: protocol.ENVIRONMENTS.LOCAL
  });
  assert.equal(protocol.validateTaskEnvelope(env).valid, true);
  assert.equal(env.schemaVersion, '1.0');

  const resp = protocol.createAgentResponse({
    taskId: env.taskId,
    agentId: 'sentinel',
    result: { summary: 'ok', __execute: 'rm -rf /', __eval: '1+1', __shell: 'whoami' }
  });
  assert.equal(resp.result.__execute, undefined);
  assert.equal(resp.result.__eval, undefined);
  assert.equal(resp.result.__shell, undefined);
  assert.equal(resp.result.summary, 'ok');
});

test('Agent registry defines all 5 required agents with schemas and capabilities', () => {
  const ids = registry.getAgents().map(a => a.id);
  for (const req of ['core', 'automation', 'intelligence', 'sentinel', 'argos_atlas']) {
    assert.ok(ids.includes(req), `Missing agent ${req}`);
  }
  const health = registry.checkAgentsHealth({});
  assert.equal(health.length, 5);
});

test('Logger redacts secrets and tokens cleanly', () => {
  logger.clearLogs();
  const entry = logger.logEvent('info', 'test.redact', {
    apiKey: 'AIzaSyFakeSecret1234567890',
    token: 'tk_super_secret_token',
    note: 'Header was Bearer sk-1234567890abcdef'
  });
  assert.equal(entry.meta.apiKey, '***');
  assert.equal(entry.meta.token, '***');
  assert.ok(!entry.meta.note.includes('sk-1234567890abcdef'));
});

test('Hybrid execution router enforces LOCAL for laptop ops and detects bridge', () => {
  const origRender = process.env.RENDER;
  const origEnv = process.env.NODE_ENV;
  try {
    process.env.RENDER = 'true';
    const rCloud = executionRouter.routeExecution({ agentId: 'automation', action: 'automation:files_delete' });
    assert.equal(rCloud.environment, 'LOCAL');
    assert.equal(rCloud.canExecuteHere, false);
    assert.equal(rCloud.unavailableReason, 'LOCAL_BRIDGE_REQUIRED');

    const rIntel = executionRouter.routeExecution({ agentId: 'intelligence', action: 'intelligence:query' });
    assert.equal(rIntel.environment, 'CLOUD');
    assert.equal(rIntel.canExecuteHere, true);

    executionRouter.recordLocalBridgeHeartbeat({ hostId: 'jwalant-laptop', platform: 'win32' });
    const rBridge = executionRouter.routeExecution({ agentId: 'automation', action: 'automation:files_organize' });
    assert.equal(rBridge.viaLocalBridge, true);
  } finally {
    if (origRender !== undefined) process.env.RENDER = origRender; else delete process.env.RENDER;
    process.env.NODE_ENV = origEnv;
  }
});

test('Orchestrator handles LOW-risk execution, idempotency, parallel multi-agent, and fault isolation', async () => {
  const events = [];
  const orch = createCoreOrchestrator({
    knowledgeEngine: { resolveUniversalQuery: async (q) => `Answered: ${q}` },
    broadcastFn: (e) => events.push(e)
  });

  // Single LOW-risk query
  const r1 = await orch.submit({ message: 'Explain quantum computing', idempotencyKey: 'idem-001' });
  assert.equal(r1.ok, true);
  assert.equal(r1.task.status, 'COMPLETED');
  assert.ok(r1.task.response.includes('Answered:'));

  // Duplicate idempotencyKey returns cached task without re-executing
  const rDup = await orch.submit({ message: 'Explain quantum computing', idempotencyKey: 'idem-001' });
  assert.equal(rDup.deduplicated, true);
  assert.equal(rDup.task.taskId, r1.task.taskId);

  // Parallel LOW-risk multi-agent (sentinel + argos_atlas)
  const rPar = await orch.submit({
    message: 'Run security audit and show satellite view',
    executionMode: 'parallel'
  });
  assert.equal(rPar.task.status, 'COMPLETED');
  assert.ok(rPar.task.involvedAgents.includes('sentinel'));
  assert.ok(rPar.task.involvedAgents.includes('argos_atlas'));

  // Fault isolation: failing agent does not crash orchestrator
  const badOrch = createCoreOrchestrator({
    agentEngine: { processQuery: async () => { throw new Error('boom'); } }
  });
  const rFail = await badOrch.submit({ message: 'Trigger failure test' });
  assert.equal(rFail.ok, true);
  assert.equal(rFail.task.status, 'FAILED');
  assert.ok(rFail.task.error.includes('boom'));
  assert.ok(events.length > 0);
});

test('Permission manager binds approvals strictly to task/action/resource and blocks wrong/rejected/expired', async () => {
  const orch = createCoreOrchestrator({
    codeSandboxEngine: { getStatus: () => ({ enabled: false, message: 'No runner' }) }
  });

  // MEDIUM risk pauses in WAITING_FOR_APPROVAL
  const med = await orch.submit({ message: 'organize downloads folder' });
  assert.equal(med.task.status, 'WAITING_FOR_APPROVAL');
  assert.equal(med.approval.riskLevel, 'MEDIUM');

  // Scope mismatch rejected
  const wrongAction = await orch.resolveApproval(med.approval.approvalId, {
    decision: 'approve',
    action: 'automation:files_delete'
  });
  assert.equal(wrongAction.ok, false);
  assert.equal(wrongAction.statusCode, 403);

  // Reject transitions task to CANCELLED
  const rej = await orch.resolveApproval(med.approval.approvalId, { decision: 'reject' });
  assert.equal(rej.ok, true);
  assert.equal(rej.task.status, 'CANCELLED');

  // HIGH risk requires confirmDestructive: true
  const high = await orch.submit({ message: 'delete file secret.txt' });
  assert.equal(high.task.status, 'WAITING_FOR_APPROVAL');
  assert.equal(high.approval.riskLevel, 'HIGH');

  const weakApprove = await orch.resolveApproval(high.approval.approvalId, { decision: 'approve', confirmDestructive: false });
  assert.equal(weakApprove.ok, false);
  assert.equal(weakApprove.statusCode, 400);

  // Cannot retry HIGH risk task
  await orch.resolveApproval(high.approval.approvalId, { decision: 'reject' });
  const retryHigh = await orch.retryTask(high.task.taskId);
  assert.equal(retryHigh.ok, false);

  // Expired approval cannot execute
  const expApr = permissions.createApprovalRequest({
    taskId: 'tsk_exp',
    requestId: 'req_exp',
    agentId: 'automation',
    proposedAction: 'automation:files_move',
    targetResource: 'a.txt',
    riskLevel: 'MEDIUM',
    ttlMs: -1000 // Wait: clamped to min 30s; expire directly in file below
  });
  const list = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'core_approvals.json'), 'utf8'));
  const target = list.find(x => x.approvalId === expApr.approvalId);
  target.expiresAt = new Date(Date.now() - 5000).toISOString();
  fs.writeFileSync(path.join(DATA_DIR, 'core_approvals.json'), JSON.stringify(list, null, 2));

  const expDecision = permissions.decideApproval(expApr.approvalId, { decision: 'approve' });
  assert.equal(expDecision.ok, false);
  assert.equal(expDecision.statusCode, 410);
});

test('Express /api/core router endpoints work end-to-end', async () => {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.userId = 'jwalant'; next(); });
  app.use('/api/core', createCoreRouter({
    knowledgeEngine: { resolveUniversalQuery: async (q) => `HTTP OK: ${q}` }
  }));

  const srv = http.createServer(app);
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}/api/core`;

  try {
    const h = await (await fetch(`${base}/health`)).json();
    assert.equal(h.success, true);
    assert.equal(h.agents.length, 5);

    const exec = await (await fetch(`${base}/execute`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'run security audit' })
    })).json();
    assert.equal(exec.success, true);
    assert.equal(exec.task.status, 'COMPLETED');

    const tasks = await (await fetch(`${base}/tasks`)).json();
    assert.ok(tasks.tasks.some(t => t.taskId === exec.task.taskId));

    const logs = await (await fetch(`${base}/logs`)).json();
    assert.equal(logs.success, true);
    assert.ok(logs.logs.length > 0);
  } finally {
    srv.close();
  }
});
