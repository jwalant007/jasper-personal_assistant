'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const express = require('../server/node_modules/express');

process.env.NODE_ENV = 'test';

const DATA_DIR = path.join(__dirname, '..', 'server', 'data');
const FILES = ['core_tasks.json', 'core_approvals.json', 'core_permission_settings.json', 'core_permission_audit.json'];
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

const logger = require('../server/core/logger');
const { createHealthMonitor, HEALTH_STATES } = require('../server/core/healthMonitor');
const { createCoreOrchestrator } = require('../server/core/orchestrator');
const { createCoreRouter } = require('../server/core/coreRouter');

test('Centralized logger supports all 5 severity levels, secret redaction, rotation, and immutable security audit', () => {
  logger.clearLogs();

  const eDebug = logger.logEvent('debug', 'diag.debug', { note: 'hello' });
  const eWarn = logger.logEvent('warning', 'diag.warn', { password: 'myPassword123', email: 'user@example.com' });
  const eCrit = logger.logEvent('critical', 'security.breach_test', { token: 'ptk_abcdef1234567890abcdef', privateMessage: 'secret diary' });

  assert.equal(eDebug.severity, 'DEBUG');
  assert.equal(eWarn.severity, 'WARNING');
  assert.equal(eWarn.meta.password, '***');
  assert.ok(!eWarn.meta.email.includes('user@example.com'));
  assert.equal(eCrit.severity, 'CRITICAL');
  assert.equal(eCrit.meta.token, '***');
  assert.equal(eCrit.meta.privateMessage, '***');

  // Security audit record is separate and immutable
  const auditRes = logger.getSecurityAuditLogs(10, { authorized: true });
  assert.equal(auditRes.ok, true);
  assert.ok(auditRes.records.some(r => r.event === 'security.breach_test'));
  assert.ok(auditRes.records[0].recordHash && auditRes.records[0].recordHash.length === 64);

  // Agents cannot read logs or security audit records, nor delete them
  assert.equal(logger.getRecentLogs(10, { fromAgent: 'automation' }).length, 0);
  assert.equal(logger.getSecurityAuditLogs(10, { fromAgent: 'automation' }).ok, false);
  assert.equal(logger.attemptModifyOrDeleteAudit({ fromAgent: 'automation' }).error_code, 'AUDIT_IMMUTABLE');

  // Log rotation test in temp dir
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jasper-rot-'));
  const logF = path.join(tmpDir, 'diag.jsonl');
  const rotF = path.join(tmpDir, 'diag.jsonl.1');
  try {
    fs.writeFileSync(logF, 'x'.repeat(200), 'utf8');
    assert.equal(logger.rotateIfNeeded(logF, rotF, 100), true);
    assert.equal(fs.existsSync(rotF), true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('HealthMonitor probes real states honestly (DB failure, WS unattached=UNKNOWN, metrics)', () => {
  // Simulate disconnected database & unattached WebSocket
  const monDown = createHealthMonitor({
    databaseProbeFn: () => ({ ok: false, error: 'connection refused' }),
    getWsClientCount: null
  });
  const downReport = monDown.checkAll();
  assert.equal(downReport.overall, HEALTH_STATES.UNAVAILABLE);
  assert.equal(downReport.components.find(c => c.id === 'database').state, HEALTH_STATES.UNAVAILABLE);
  assert.equal(downReport.components.find(c => c.id === 'websocket').state, HEALTH_STATES.UNKNOWN);

  // Record task & API metrics
  monDown.recordTaskMetric({ agentId: 'intelligence', environment: 'CLOUD', durationMs: 120, succeeded: true });
  monDown.recordTaskMetric({ agentId: 'sentinel', environment: 'LOCAL', durationMs: 40, succeeded: false, retries: 1 });
  monDown.recordApiLatency(55);
  const m = monDown.getMetrics();
  assert.equal(m.totalTasksMeasured, 2);
  assert.equal(m.failureRatePct, 50);
  assert.equal(m.retryCount, 1);
  assert.equal(m.avgApiLatencyMs, 55);
  assert.deepEqual(m.runtimeDistribution, { LOCAL: 1, CLOUD: 1, HYBRID: 0 });
});

test('End-to-end /api/core health/detailed, metrics, and log permission enforcement', async () => {
  const orch = createCoreOrchestrator({
    agentEngine: {
      processQuery: async ({ query }) => {
        if (query.includes('FAIL_API')) throw new Error('cloud API 503');
        return { response: `OK: ${query}` };
      }
    },
    getWsClientCount: () => 2
  });

  await orch.submit({ message: 'What is gravity?' });
  await orch.submit({ message: 'FAIL_API trigger' });

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.auth = { verified: true, userId: 'jwalant', role: 'owner' }; next(); });
  app.use('/api/core', createCoreRouter({ orchestrator: orch }));
  const srv = http.createServer(app);
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}/api/core`;

  try {
    const detailed = await (await fetch(`${base}/health/detailed`)).json();
    assert.equal(detailed.success, true);
    assert.ok(detailed.components.length >= 9);
    assert.equal(detailed.components.find(c => c.id === 'websocket').state, 'HEALTHY');
    assert.ok(detailed.components.find(c => c.id === 'websocket').detail.includes('2 connected client'));
    assert.ok(detailed.metrics.totalTasksMeasured >= 2);
    assert.ok(detailed.lastCheckedAt);

    // Agent header attempting to read logs or delete security audit -> 403
    const agentLogTry = await fetch(`${base}/logs`, { headers: { 'x-jasper-agent': 'automation' } });
    assert.equal(agentLogTry.status, 403);

    const agentAuditTry = await fetch(`${base}/security-audit`, { headers: { 'x-jasper-agent': 'sentinel' } });
    assert.equal(agentAuditTry.status, 403);

    const deleteAudit = await fetch(`${base}/security-audit`, { method: 'DELETE' });
    assert.equal(deleteAudit.status, 403);
    assert.equal((await deleteAudit.json()).error_code, 'AUDIT_IMMUTABLE');

    const metricsRes = await (await fetch(`${base}/metrics`)).json();
    assert.equal(metricsRes.success, true);
    assert.ok(metricsRes.metrics.totalTasksMeasured >= 2);
  } finally {
    srv.close();
  }
});
