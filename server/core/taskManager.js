/**
 * J.A.S.P.E.R. Sprint 01 — Part 6: Persistent Task Management System
 *
 * 10-Status Lifecycle with strict validated transitions:
 *   RECEIVED → ANALYSING → WAITING_FOR_APPROVAL → APPROVED → QUEUED → EXECUTING
 *   Terminal: COMPLETED | CANCELLED | FAILED (retry-eligible if non-destructive) | INTERRUPTED (recovery-eligible if safe)
 *
 * Guarantees:
 *   - Persisted atomically in server/data/core_tasks.json
 *   - Secrets, passwords, API keys, and raw tokens are NEVER stored in task records
 *   - Invalid transitions (e.g., CANCELLED → EXECUTING) are strictly rejected
 *   - Worker lock prevents two workers from executing the same task simultaneously
 *   - Startup recovery marks unsafe in-flight tasks INTERRUPTED and preserves waiting approvals
 *   - Exponential backoff retry limits; HIGH/CRITICAL destructive tasks never auto-retry
 */
'use strict';

const { readJson, writeJsonAtomic } = require('../os4/storage');
const { TASK_STATUSES, RISK_LEVELS } = require('./protocol');
const { logEvent } = require('./logger');

const TASKS_FILE = 'core_tasks.json';
const MAX_TASKS = 300;
const DEFAULT_MAX_RETRIES = 3;
const BASE_RETRY_BACKOFF_MS = 1000;
const LOCK_TTL_MS = 60 * 1000;

const activeAbortControllers = new Map();

const ALLOWED_TRANSITIONS = Object.freeze({
  [TASK_STATUSES.RECEIVED]: new Set([
    TASK_STATUSES.ANALYSING, TASK_STATUSES.QUEUED, TASK_STATUSES.CANCELLED, TASK_STATUSES.FAILED, TASK_STATUSES.INTERRUPTED
  ]),
  [TASK_STATUSES.ANALYSING]: new Set([
    TASK_STATUSES.WAITING_FOR_APPROVAL, TASK_STATUSES.QUEUED, TASK_STATUSES.EXECUTING,
    TASK_STATUSES.COMPLETED, TASK_STATUSES.FAILED, TASK_STATUSES.CANCELLED, TASK_STATUSES.INTERRUPTED
  ]),
  [TASK_STATUSES.WAITING_FOR_APPROVAL]: new Set([
    TASK_STATUSES.APPROVED, TASK_STATUSES.CANCELLED, TASK_STATUSES.FAILED, TASK_STATUSES.INTERRUPTED
  ]),
  [TASK_STATUSES.APPROVED]: new Set([
    TASK_STATUSES.QUEUED, TASK_STATUSES.EXECUTING, TASK_STATUSES.CANCELLED, TASK_STATUSES.FAILED, TASK_STATUSES.INTERRUPTED
  ]),
  [TASK_STATUSES.QUEUED]: new Set([
    TASK_STATUSES.EXECUTING, TASK_STATUSES.CANCELLED, TASK_STATUSES.FAILED, TASK_STATUSES.INTERRUPTED
  ]),
  [TASK_STATUSES.EXECUTING]: new Set([
    TASK_STATUSES.COMPLETED, TASK_STATUSES.FAILED, TASK_STATUSES.CANCELLED, TASK_STATUSES.INTERRUPTED
  ]),
  [TASK_STATUSES.INTERRUPTED]: new Set([
    TASK_STATUSES.QUEUED, TASK_STATUSES.CANCELLED, TASK_STATUSES.FAILED
  ]),
  [TASK_STATUSES.FAILED]: new Set([
    TASK_STATUSES.RECEIVED, TASK_STATUSES.QUEUED, TASK_STATUSES.CANCELLED
  ]),
  [TASK_STATUSES.COMPLETED]: new Set([]),
  [TASK_STATUSES.CANCELLED]: new Set([])
});

function isValidTransition(fromStatus, toStatus) {
  if (fromStatus === toStatus) return true;
  const allowed = ALLOWED_TRANSITIONS[fromStatus];
  return Boolean(allowed && allowed.has(toStatus));
}

function scrubSecretText(text) {
  if (typeof text !== 'string') return text;
  return text
    .replace(/ptk_[0-9a-f]{16,}/gi, '[REDACTED_TOKEN]')
    .replace(/sk-[A-Za-z0-9_-]{12,}/g, '[REDACTED_KEY]')
    .replace(/AIza[A-Za-z0-9_-]{16,}/g, '[REDACTED_KEY]')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
    .replace(/(password|api[_-]?key|secret|token)\s*[:=]\s*[^\s,;]+/gi, '$1=[REDACTED]');
}

function loadTasks() {
  const list = readJson(TASKS_FILE, []);
  return Array.isArray(list) ? list : [];
}

function saveTasks(list) {
  writeJsonAtomic(TASKS_FILE, list.slice(0, MAX_TASKS));
}

function appendTaskEvent(task, type, note = '') {
  if (!Array.isArray(task.events)) task.events = [];
  task.events.push({
    type,
    status: task.status,
    note: scrubSecretText(String(note || '')).slice(0, 240),
    timestamp: new Date().toISOString()
  });
  if (task.events.length > 50) task.events = task.events.slice(-50);
}

function findByIdempotencyKey(key) {
  if (!key) return null;
  return loadTasks().find(t => t.idempotencyKey && t.idempotencyKey === key) || null;
}

function createTask(envelope, { executionMode = 'sequential', parentTaskId = null, maxRetries = DEFAULT_MAX_RETRIES, idempotent = true } = {}) {
  const list = loadTasks();
  // Prevent duplicate task IDs
  const existingById = list.find(t => t.taskId === envelope.taskId);
  if (existingById) return existingById;

  const now = envelope.createdAt || new Date().toISOString();
  const task = {
    taskId: envelope.taskId,
    requestId: envelope.requestId,
    idempotencyKey: envelope.idempotencyKey || null,
    parentTaskId: parentTaskId || null,
    ownerId: envelope.ownerId || 'jwalant',
    userId: envelope.ownerId || 'jwalant',
    userRequest: scrubSecretText(envelope.userRequest),
    primaryAgent: envelope.destinationAgent,
    assignedAgent: envelope.destinationAgent,
    involvedAgents: [envelope.destinationAgent],
    action: envelope.action,
    taskCategory: envelope.taskType || 'general_query',
    targetResource: scrubSecretText(envelope.targetResource),
    executionEnvironment: envelope.executionEnvironment,
    executionMode,
    riskLevel: envelope.riskLevel,
    priority: envelope.priority || 'NORMAL',
    status: TASK_STATUSES.RECEIVED,
    progress: 5,
    subtasks: [],
    approvalId: null,
    response: null,
    error: null,
    errorCode: null,
    createdAt: now,
    startedAt: null,
    updatedAt: now,
    completedAt: null,
    durationMs: null,
    retries: 0,
    maxRetries: Math.max(0, Math.min(5, Number(maxRetries) || DEFAULT_MAX_RETRIES)),
    nextRetryAt: null,
    idempotent: Boolean(idempotent),
    lockedBy: null,
    lockExpiresAt: null,
    events: [{ type: 'TASK_CREATED', status: TASK_STATUSES.RECEIVED, note: `Assigned to ${envelope.destinationAgent}`, timestamp: now }]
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

/**
 * Validated status transition helper. Rejects invalid transitions (e.g., CANCELLED → EXECUTING).
 */
function transitionTask(taskId, nextStatus, { note = '', patch = {} } = {}) {
  if (!Object.values(TASK_STATUSES).includes(nextStatus)) {
    return { ok: false, statusCode: 400, error_code: 'INVALID_STATUS', error: `Unknown task status: ${nextStatus}` };
  }
  const list = loadTasks();
  const idx = list.findIndex(t => t.taskId === taskId);
  if (idx === -1) return { ok: false, statusCode: 404, error_code: 'NOT_FOUND', error: 'Task not found.' };

  const current = list[idx];
  if (!isValidTransition(current.status, nextStatus)) {
    return {
      ok: false,
      statusCode: 409,
      error_code: 'INVALID_TRANSITION',
      error: `Invalid state transition: ${current.status} → ${nextStatus}.`
    };
  }

  const now = new Date().toISOString();
  const updated = {
    ...current,
    ...patch,
    status: nextStatus,
    updatedAt: now
  };
  if (typeof updated.response === 'string') updated.response = scrubSecretText(updated.response);
  if (typeof updated.error === 'string') updated.error = scrubSecretText(updated.error);
  if (nextStatus === TASK_STATUSES.EXECUTING && !updated.startedAt) updated.startedAt = now;
  if ([TASK_STATUSES.COMPLETED, TASK_STATUSES.FAILED, TASK_STATUSES.CANCELLED, TASK_STATUSES.INTERRUPTED].includes(nextStatus) && !updated.completedAt) {
    updated.completedAt = now;
  }
  appendTaskEvent(updated, `TRANSITION_${nextStatus}`, note || `${current.status} → ${nextStatus}`);

  list[idx] = updated;
  saveTasks(list);
  return { ok: true, task: updated };
}

function updateTask(taskId, patch = {}) {
  const list = loadTasks();
  const idx = list.findIndex(t => t.taskId === taskId);
  if (idx === -1) return null;
  const current = list[idx];

  // Strictly block illegal transitions even on updateTask (e.g., CANCELLED → EXECUTING)
  if (patch.status && !isValidTransition(current.status, patch.status)) {
    logEvent('warn', 'task.invalid_transition_blocked', { taskId, from: current.status, to: patch.status });
    return current;
  }

  const now = new Date().toISOString();
  const statusChanged = patch.status && patch.status !== current.status;
  const updated = {
    ...current,
    ...patch,
    updatedAt: now
  };
  if (typeof updated.response === 'string') updated.response = scrubSecretText(updated.response);
  if (typeof updated.error === 'string') updated.error = scrubSecretText(updated.error);
  if (updated.status === TASK_STATUSES.EXECUTING && !updated.startedAt) updated.startedAt = now;
  if ([TASK_STATUSES.COMPLETED, TASK_STATUSES.FAILED, TASK_STATUSES.CANCELLED, TASK_STATUSES.INTERRUPTED].includes(updated.status) && !updated.completedAt) {
    updated.completedAt = now;
  }
  if (statusChanged) {
    appendTaskEvent(updated, `TRANSITION_${updated.status}`, patch.error || `${current.status} → ${updated.status}`);
  }
  list[idx] = updated;
  saveTasks(list);
  return updated;
}

function acquireWorkerLock(taskId, workerId = 'core_worker') {
  const list = loadTasks();
  const task = list.find(t => t.taskId === taskId);
  if (!task) return { ok: false, error: 'Task not found.' };
  const now = Date.now();
  if (task.lockedBy && task.lockedBy !== workerId && task.lockExpiresAt && task.lockExpiresAt > now) {
    return { ok: false, error: `Task is currently locked by worker "${task.lockedBy}".` };
  }
  task.lockedBy = workerId;
  task.lockExpiresAt = now + LOCK_TTL_MS;
  saveTasks(list);
  return { ok: true, task };
}

function releaseWorkerLock(taskId, workerId = 'core_worker') {
  const list = loadTasks();
  const task = list.find(t => t.taskId === taskId);
  if (!task) return;
  if (task.lockedBy === workerId || !workerId) {
    task.lockedBy = null;
    task.lockExpiresAt = null;
    saveTasks(list);
  }
}

function getTask(taskId) {
  return loadTasks().find(t => t.taskId === taskId) || null;
}

function getTaskStats() {
  const list = loadTasks();
  const activeStatuses = new Set([TASK_STATUSES.RECEIVED, TASK_STATUSES.ANALYSING, TASK_STATUSES.APPROVED, TASK_STATUSES.EXECUTING]);
  return {
    total: list.length,
    active: list.filter(t => activeStatuses.has(t.status)).length,
    queued: list.filter(t => t.status === TASK_STATUSES.QUEUED).length,
    waitingApproval: list.filter(t => t.status === TASK_STATUSES.WAITING_FOR_APPROVAL).length,
    completed: list.filter(t => t.status === TASK_STATUSES.COMPLETED).length,
    failed: list.filter(t => t.status === TASK_STATUSES.FAILED).length,
    cancelled: list.filter(t => t.status === TASK_STATUSES.CANCELLED).length,
    interrupted: list.filter(t => t.status === TASK_STATUSES.INTERRUPTED).length
  };
}

function listTasks({
  status = null,
  agentId = null,
  category = null,
  environment = null,
  riskLevel = null,
  search = null,
  dateFrom = null,
  dateTo = null,
  limit = 50
} = {}) {
  let list = loadTasks();
  if (status) list = list.filter(t => t.status === status);
  if (agentId) list = list.filter(t => t.primaryAgent === agentId || (Array.isArray(t.involvedAgents) && t.involvedAgents.includes(agentId)));
  if (category) list = list.filter(t => t.taskCategory === category);
  if (environment) list = list.filter(t => t.executionEnvironment === environment);
  if (riskLevel) list = list.filter(t => t.riskLevel === riskLevel);
  if (dateFrom) {
    const fromMs = Date.parse(dateFrom);
    if (!Number.isNaN(fromMs)) list = list.filter(t => Date.parse(t.createdAt) >= fromMs);
  }
  if (dateTo) {
    const toMs = Date.parse(dateTo);
    if (!Number.isNaN(toMs)) list = list.filter(t => Date.parse(t.createdAt) <= toMs);
  }
  if (search && String(search).trim()) {
    const q = String(search).trim().toLowerCase();
    list = list.filter(t =>
      String(t.userRequest || '').toLowerCase().includes(q) ||
      String(t.taskId || '').toLowerCase().includes(q) ||
      String(t.primaryAgent || '').toLowerCase().includes(q) ||
      String(t.error || '').toLowerCase().includes(q)
    );
  }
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
    return { ok: false, statusCode: 409, error: `Task already in terminal state ${task.status}; cannot cancel.` };
  }
  const controller = activeAbortControllers.get(taskId);
  if (controller) {
    try { controller.abort(); } catch {}
    activeAbortControllers.delete(taskId);
  }
  const res = transitionTask(taskId, TASK_STATUSES.CANCELLED, {
    note: `Cancelled by ${actorId}.`,
    patch: { progress: 100, error: `Cancelled by ${actorId}.`, lockedBy: null, lockExpiresAt: null }
  });
  if (!res.ok) return res;
  logEvent('info', 'task.cancelled', {
    requestId: task.requestId,
    taskId,
    agentId: task.primaryAgent,
    environment: task.executionEnvironment
  });
  return { ok: true, task: res.task };
}

function canRetryTask(task, { actionChanged = false } = {}) {
  if (!task) return { ok: false, reason: 'Task not found.' };
  if (task.riskLevel === RISK_LEVELS.HIGH || task.riskLevel === RISK_LEVELS.CRITICAL) {
    return { ok: false, reason: `${task.riskLevel} risk / destructive tasks are never auto-retried for safety.` };
  }
  if (task.status === TASK_STATUSES.CANCELLED) {
    return { ok: false, reason: 'CANCELLED tasks cannot be restarted automatically.' };
  }
  if (task.status !== TASK_STATUSES.FAILED && task.status !== TASK_STATUSES.INTERRUPTED) {
    return { ok: false, reason: `Only FAILED or INTERRUPTED tasks can be retried (current: ${task.status}).` };
  }
  if (actionChanged) {
    return { ok: false, reason: 'Proposed action changed; renewed user approval is required.' };
  }
  const maxR = Number.isFinite(task.maxRetries) ? task.maxRetries : DEFAULT_MAX_RETRIES;
  if ((task.retries || 0) >= maxR) {
    return { ok: false, reason: `Retry limit reached (${task.retries}/${maxR}).` };
  }
  const backoffMs = BASE_RETRY_BACKOFF_MS * Math.pow(2, task.retries || 0);
  return { ok: true, backoffMs, attempt: (task.retries || 0) + 1 };
}

/**
 * Recover tasks left in non-terminal in-flight states after a backend restart/crash.
 * Marks uncertain/in-flight operations as INTERRUPTED and preserves WAITING_FOR_APPROVAL records.
 */
function recoverStaleTasksOnStartup() {
  const list = loadTasks();
  const inFlight = new Set([
    TASK_STATUSES.RECEIVED,
    TASK_STATUSES.ANALYSING,
    TASK_STATUSES.APPROVED,
    TASK_STATUSES.QUEUED,
    TASK_STATUSES.EXECUTING
  ]);
  const now = new Date().toISOString();
  let recoveredCount = 0;
  let waitingApprovalsPreserved = 0;

  for (const task of list) {
    if (task.status === TASK_STATUSES.WAITING_FOR_APPROVAL) {
      waitingApprovalsPreserved += 1;
      continue;
    }
    if (inFlight.has(task.status)) {
      const prevStatus = task.status;
      task.status = TASK_STATUSES.INTERRUPTED;
      task.progress = Math.max(task.progress || 0, 0);
      task.error = `Interrupted by backend restart while ${prevStatus} — review before resuming.`;
      task.errorCode = 'RESTART_RECOVERY';
      task.recoveredAt = now;
      task.lockedBy = null;
      task.lockExpiresAt = null;
      task.updatedAt = now;
      task.completedAt = now;
      appendTaskEvent(task, 'RESTART_INTERRUPTED', `Recovered from ${prevStatus} as INTERRUPTED`);
      recoveredCount += 1;
    }
  }
  if (recoveredCount > 0) {
    saveTasks(list);
    logEvent('warn', 'task.startup_recovery', { recoveredCount, waitingApprovalsPreserved });
  }
  return { recoveredCount, waitingApprovalsPreserved };
}

module.exports = {
  ALLOWED_TRANSITIONS,
  isValidTransition,
  scrubSecretText,
  createTask,
  transitionTask,
  updateTask,
  acquireWorkerLock,
  releaseWorkerLock,
  getTask,
  getTaskStats,
  listTasks,
  findByIdempotencyKey,
  registerAbortController,
  unregisterAbortController,
  cancelTask,
  canRetryTask,
  recoverStaleTasksOnStartup
};
