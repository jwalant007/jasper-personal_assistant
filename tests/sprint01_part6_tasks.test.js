'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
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

const protocol = require('../server/core/protocol');
const taskManager = require('../server/core/taskManager');
const { createTaskQueue } = require('../server/core/taskQueue');
const { createCoreOrchestrator } = require('../server/core/orchestrator');
const { createCoreRouter } = require('../server/core/coreRouter');

test('1-4. Task creation, unique UUIDs, valid 10-state lifecycle, and invalid transition rejection', () => {
  const e1 = protocol.createTaskEnvelope({ destinationAgent: 'intelligence', userRequest: 'apiKey=AIzaFakeSecret1234567890 explain tcp' });
  const e2 = protocol.createTaskEnvelope({ destinationAgent: 'sentinel', userRequest: 'check posture' });
  assert.notEqual(e1.taskId, e2.taskId);

  const t1 = taskManager.createTask(e1);
  assert.equal(t1.status, 'RECEIVED');
  assert.ok(!t1.userRequest.includes('AIzaFakeSecret1234567890'), 'Secrets must NEVER be persisted in task records');

  // Valid lifecycle: RECEIVED -> ANALYSING -> QUEUED -> EXECUTING -> COMPLETED
  assert.equal(taskManager.transitionTask(t1.taskId, 'ANALYSING').ok, true);
  assert.equal(taskManager.transitionTask(t1.taskId, 'QUEUED').ok, true);
  assert.equal(taskManager.transitionTask(t1.taskId, 'EXECUTING').ok, true);
  assert.equal(taskManager.transitionTask(t1.taskId, 'COMPLETED').ok, true);

  // Invalid transition from terminal COMPLETED -> EXECUTING rejected
  const bad1 = taskManager.transitionTask(t1.taskId, 'EXECUTING');
  assert.equal(bad1.ok, false);
  assert.equal(bad1.statusCode, 409);
  assert.equal(bad1.error_code, 'INVALID_TRANSITION');

  // CANCELLED -> EXECUTING strictly rejected
  const t2 = taskManager.createTask(e2);
  assert.equal(taskManager.cancelTask(t2.taskId).ok, true);
  const bad2 = taskManager.transitionTask(t2.taskId, 'EXECUTING');
  assert.equal(bad2.ok, false);
  assert.equal(bad2.error_code, 'INVALID_TRANSITION');
  // updateTask also refuses illegal transition out of CANCELLED
  assert.equal(taskManager.updateTask(t2.taskId, { status: 'EXECUTING' }).status, 'CANCELLED');
});

test('5, 6, 12. Persistence, restart recovery marks in-flight INTERRUPTED and preserves waiting approvals', () => {
  const tRun = taskManager.createTask(protocol.createTaskEnvelope({ destinationAgent: 'intelligence', userRequest: 'running task' }));
  taskManager.transitionTask(tRun.taskId, 'EXECUTING');

  const tQueued = taskManager.createTask(protocol.createTaskEnvelope({ destinationAgent: 'sentinel', userRequest: 'queued task' }));
  taskManager.transitionTask(tQueued.taskId, 'QUEUED');

  const tWait = taskManager.createTask(protocol.createTaskEnvelope({ destinationAgent: 'automation', userRequest: 'awaiting approval', riskLevel: 'HIGH' }));
  taskManager.transitionTask(tWait.taskId, 'ANALYSING');
  taskManager.transitionTask(tWait.taskId, 'WAITING_FOR_APPROVAL');

  const rec = taskManager.recoverStaleTasksOnStartup();
  assert.ok(rec.recoveredCount >= 2);
  assert.ok(rec.waitingApprovalsPreserved >= 1);

  assert.equal(taskManager.getTask(tRun.taskId).status, 'INTERRUPTED');
  assert.equal(taskManager.getTask(tQueued.taskId).status, 'INTERRUPTED');
  assert.equal(taskManager.getTask(tWait.taskId).status, 'WAITING_FOR_APPROVAL');

  // Worker lock prevents two workers executing same task simultaneously
  assert.equal(taskManager.acquireWorkerLock(tRun.taskId, 'worker_A').ok, true);
  assert.equal(taskManager.acquireWorkerLock(tRun.taskId, 'worker_B').ok, false);
  taskManager.releaseWorkerLock(tRun.taskId, 'worker_A');
  assert.equal(taskManager.acquireWorkerLock(tRun.taskId, 'worker_B').ok, true);
  taskManager.releaseWorkerLock(tRun.taskId, 'worker_B');
});

test('7-10. Priority queue scheduling, concurrency limit, duplicate prevention, and queue cancellation', async () => {
  const order = [];
  const q = createTaskQueue({ maxConcurrent: 1 });

  const pLow = q.enqueue({ taskId: 'q_low', priority: 'LOW', run: async () => { await new Promise(r => setTimeout(r, 40)); order.push('LOW'); } });
  const pCancel = q.enqueue({ taskId: 'q_cancel', priority: 'NORMAL', run: async () => { order.push('CANCELLED_SHOULD_NOT_RUN'); } });
  const pHigh = q.enqueue({ taskId: 'q_high', priority: 'HIGH', run: async () => { order.push('HIGH'); } });
  const pCrit = q.enqueue({ taskId: 'q_crit', priority: 'CRITICAL', run: async () => { order.push('CRITICAL'); } });
  const pDup = await q.enqueue({ taskId: 'q_high', priority: 'CRITICAL', run: async () => { order.push('DUP'); } });

  assert.equal(pDup.skipped, true);
  assert.equal(pDup.reason, 'DUPLICATE_IN_QUEUE');

  const cancelRes = q.cancel('q_cancel');
  assert.equal(cancelRes.removedFromQueue, true);

  await Promise.all([pLow, pCancel, pHigh, pCrit]);
  assert.deepEqual(order, ['LOW', 'CRITICAL', 'HIGH']);
});

test('11. Retry system enforces retry limits, exponential backoff, action-change guard, and blocks destructive/cancelled', () => {
  const tFail = taskManager.createTask(protocol.createTaskEnvelope({ destinationAgent: 'intelligence', userRequest: 'retryable query' }), { maxRetries: 2 });
  taskManager.transitionTask(tFail.taskId, 'FAILED');

  const r1 = taskManager.canRetryTask(taskManager.getTask(tFail.taskId));
  assert.equal(r1.ok, true);
  assert.equal(r1.backoffMs, 1000);

  taskManager.updateTask(tFail.taskId, { retries: 1 });
  const r2 = taskManager.canRetryTask(taskManager.getTask(tFail.taskId));
  assert.equal(r2.ok, true);
  assert.equal(r2.backoffMs, 2000);

  // Action changed requires renewed approval
  assert.equal(taskManager.canRetryTask(taskManager.getTask(tFail.taskId), { actionChanged: true }).ok, false);

  // Limit reached
  taskManager.updateTask(tFail.taskId, { retries: 2 });
  assert.equal(taskManager.canRetryTask(taskManager.getTask(tFail.taskId)).ok, false);

  // Cancelled tasks never auto-retry
  const tCan = taskManager.createTask(protocol.createTaskEnvelope({ destinationAgent: 'intelligence', userRequest: 'cancelled query' }));
  taskManager.cancelTask(tCan.taskId);
  assert.equal(taskManager.canRetryTask(taskManager.getTask(tCan.taskId)).ok, false);
});

test('13-15. Agent crash recovery, history filtering, real stats, and WebSocket events via /api/core', async () => {
  const events = [];
  const orch = createCoreOrchestrator({
    agentEngine: {
      processQuery: async ({ query }) => {
        if (query.includes('CRASH_ME')) throw new Error('worker_segfault');
        return { response: `OK: ${query}` };
      }
    },
    broadcastFn: (e) => events.push(e)
  });

  const okTask = await orch.submit({ message: 'Explain solar eclipses' });
  const crashTask = await orch.submit({ message: 'CRASH_ME test' });
  assert.equal(okTask.task.status, 'COMPLETED');
  assert.equal(crashTask.task.status, 'FAILED');
  assert.ok(Array.isArray(okTask.task.events) && okTask.task.events.length >= 3);

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.auth = { verified: true, userId: 'jwalant', role: 'owner' }; next(); });
  app.use('/api/core', createCoreRouter({ orchestrator: orch }));
  const srv = http.createServer(app);
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}/api/core`;

  try {
    const filtered = await (await fetch(`${base}/tasks?status=FAILED&search=CRASH_ME`)).json();
    assert.equal(filtered.success, true);
    assert.ok(filtered.tasks.some(t => t.taskId === crashTask.task.taskId));
    assert.ok(filtered.stats.completed >= 1 && filtered.stats.failed >= 1);

    const qStatus = await (await fetch(`${base}/queue/status`)).json();
    assert.equal(qStatus.success, true);
    assert.equal(qStatus.maxConcurrent, 4);

    assert.ok(events.some(e => e.type === 'CORE_QUEUE_UPDATED'));
    assert.ok(events.some(e => e.type === 'CORE_TASK_UPDATED' && e.task.status === 'QUEUED'));
  } finally {
    srv.close();
  }
});
