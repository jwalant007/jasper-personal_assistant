/**
 * J.A.S.P.E.R. Sprint 01 — Persistent Task Management System
 *
 * Lifecycle states:
 *   RECEIVED → ANALYSING → WAITING_FOR_APPROVAL → APPROVED → EXECUTING → COMPLETED | FAILED | CANCELLED
 *
 * Guarantees:
 *   - Persisted atomically in server/data/core_tasks.json
 *   - Idempotency key support prevents duplicate execution
 *   - Refuses automatic retries on HIGH-risk / destructive tasks
 */
'use strict';

const { readJson, writeJsonAtomic } = require('../os4/storage');
const { TASK_STATUSES, RISK_LEVELS } = require('./protocol');
const { logEvent } = require('./logger');

const TASKS_FILE = 'core_tasks.json';
const MAX_TASKS = 250;
const activeAbortControllers = new Map();

function loadTasks() {
  const list = readJson(TASKS_FILE, []);
  return Array.isArray(list) ? list : [];
}

function saveTasks(list) {
  writeJsonAtomic(TASKS_FILE, list.slice(0, MAX_TASKS));
}

function findByIdempotencyKey(key) {
  if (!key) return null;
  return loadTasks().find(t => t.idempotencyKey && t.idempotencyKey === key) || null;
}

function createTask(envelope, { executionMode = 'sequential' } = {}) {
  const list = loadTasks();
  const task = {
    taskId: envelope.taskId,
    requestId: envelope.requestId,
    idempotencyKey: envelope.idempotencyKey || null,
    ownerId: envelope.ownerId || 'jwalant',
    userRequest: envelope.userRequest,
    primaryAgent: envelope.destinationAgent,
    involvedAgents: [envelope.destinationAgent],
    action: envelope.action,
    targetResource: envelope.targetResource,
    executionEnvironment: envelope.executionEnvironment,
    executionMode,
    riskLevel: envelope.riskLevel,
    status: TASK_STATUSES.RECEIVED,
    progress: 5,
    subtasks: [],
    approvalId: null,
    response: null,
    error: null,
    durationMs: null,
    retries: 0,
    createdAt: envelope.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    completedAt: null
  };
  list.unshift(task);
  saveTasks(list);
  logEvent('info', 'task.created', {
    requestId: task.requestId,
    taskId: task.taskId,
    agentId: task.primaryAgent,
    environment: task.executionEnvironment,
    riskLevel: task.riskLevel
  });
  return task;
}

function updateTask(taskId, patch = {}) {
  const list = loadTasks();
  const idx = list.findIndex(t => t.taskId === taskId);
  if (idx === -1) return null;
  const current = list[idx];
  const updated = {
    ...current,
    ...patch,
    updatedAt: new Date().toISOString()
  };
  if ([TASK_STATUSES.COMPLETED, TASK_STATUSES.FAILED, TASK_STATUSES.CANCELLED].includes(updated.status) && !updated.completedAt) {
    updated.completedAt = updated.updatedAt;
  }
  list[idx] = updated;
  saveTasks(list);
  return updated;
}

function getTask(taskId) {
  return loadTasks().find(t => t.taskId === taskId) || null;
}

function listTasks({ status = null, agentId = null, limit = 50 } = {}) {
  let list = loadTasks();
  if (status) list = list.filter(t => t.status === status);
  if (agentId) list = list.filter(t => t.primaryAgent === agentId || (Array.isArray(t.involvedAgents) && t.involvedAgents.includes(agentId)));
  return list.slice(0, Math.min(MAX_TASKS, Math.max(1, Number(limit) || 50)));
}

function registerAbortController(taskId, controller) {
  activeAbortControllers.set(taskId, controller);
}

function unregisterAbortController(taskId) {
  activeAbortControllers.delete(taskId);
}

function cancelTask(taskId, actorId = 'jwalant') {
  const task = getTask(taskId);
  if (!task) return { ok: false, statusCode: 404, error: 'Task not found.' };
  if ([TASK_STATUSES.COMPLETED, TASK_STATUSES.CANCELLED].includes(task.status)) {
    return { ok: false, statusCode: 409, error: `Task already in terminal state ${task.status}.` };
  }
  const controller = activeAbortControllers.get(taskId);
  if (controller) {
    try { controller.abort(); } catch {}
    activeAbortControllers.delete(taskId);
  }
  const updated = updateTask(taskId, {
    status: TASK_STATUSES.CANCELLED,
    progress: 100,
    error: `Cancelled by ${actorId}.`
  });
  logEvent('info', 'task.cancelled', {
    requestId: task.requestId,
    taskId,
    agentId: task.primaryAgent,
    environment: task.executionEnvironment
  });
  return { ok: true, task: updated };
}

function canRetryTask(task) {
  if (!task) return { ok: false, reason: 'Task not found.' };
  if (task.riskLevel === RISK_LEVELS.HIGH) {
    return { ok: false, reason: 'HIGH risk / destructive tasks are never auto-retried for safety.' };
  }
  if (task.status !== TASK_STATUSES.FAILED && task.status !== TASK_STATUSES.CANCELLED) {
    return { ok: false, reason: `Only FAILED or CANCELLED tasks can be retried (current: ${task.status}).` };
  }
  return { ok: true };
}

/**
 * Recover tasks left in non-terminal in-flight states after a backend restart/crash.
 * Preserves WAITING_FOR_APPROVAL, COMPLETED, FAILED, and CANCELLED tasks intact.
 */
function recoverStaleTasksOnStartup() {
  const list = loadTasks();
  const inFlight = new Set([
    TASK_STATUSES.RECEIVED,
    TASK_STATUSES.ANALYSING,
    TASK_STATUSES.APPROVED,
    TASK_STATUSES.EXECUTING
  ]);
  const now = new Date().toISOString();
  let recoveredCount = 0;
  for (const task of list) {
    if (inFlight.has(task.status)) {
      task.status = TASK_STATUSES.FAILED;
      task.progress = 100;
      task.error = 'Interrupted by backend restart — task state recovered safely.';
      task.errorCode = 'RESTART_RECOVERY';
      task.recoveredAt = now;
      task.updatedAt = now;
      task.completedAt = now;
      recoveredCount += 1;
    }
  }
  if (recoveredCount > 0) {
    saveTasks(list);
    logEvent('warn', 'task.startup_recovery', { recoveredCount });
  }
  return { recoveredCount };
}

module.exports = {
  createTask,
  updateTask,
  getTask,
  listTasks,
  findByIdempotencyKey,
  registerAbortController,
  unregisterAbortController,
  cancelTask,
  canRetryTask,
  recoverStaleTasksOnStartup
};
