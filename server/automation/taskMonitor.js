/**
 * J.A.S.P.E.R. OS — Sprint 03 Part 12: Persistent Task Execution Monitor
 *
 * Truthful task statuses (no fake progress indicators):
 *   Pending | Planning | Awaiting Approval | Running | Paused |
 *   Completed | Failed | Cancelled | Partially Completed
 *
 * Features:
 *   - Strict per-user isolation
 *   - Atomic JSON persistence (automation_tasks.json)
 *   - Accurate step-based progress percentage
 *   - Safe cancellation flags
 */
'use strict';

const crypto = require('crypto');
const { readJson, writeJsonAtomic } = require('../os4/storage');

const TASKS_FILE = 'automation_tasks.json';
const MAX_TASKS = 250;

const STATUS = Object.freeze({
  PENDING: 'Pending',
  PLANNING: 'Planning',
  AWAITING_APPROVAL: 'Awaiting Approval',
  RUNNING: 'Running',
  PAUSED: 'Paused',
  COMPLETED: 'Completed',
  FAILED: 'Failed',
  CANCELLED: 'Cancelled',
  PARTIALLY_COMPLETED: 'Partially Completed'
});

const listeners = new Set();
const cancelFlags = new Set();

function loadTasks() {
  const list = readJson(TASKS_FILE, []);
  return Array.isArray(list) ? list : [];
}

function saveTasks(list) {
  writeJsonAtomic(TASKS_FILE, list.slice(0, MAX_TASKS));
}

function emit(event, payload) {
  for (const fn of listeners) {
    try { fn({ type: event, ...payload, timestamp: new Date().toISOString() }); } catch {}
  }
}

function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function computeProgress(steps) {
  if (!Array.isArray(steps) || steps.length === 0) return 0;
  const done = steps.filter(s => ['Completed', 'Failed', 'Cancelled', 'Skipped'].includes(s.status)).length;
  return Math.round((done / steps.length) * 100);
}

function createTask({ ownerId, name, request, plan = null, status = STATUS.PENDING } = {}) {
  const owner = String(ownerId || '').trim().toLowerCase();
  const now = new Date().toISOString();
  const task = {
    taskId: `task_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
    ownerId: owner,
    name: String(name || request || 'Automation Task').slice(0, 140),
    request: String(request || '').slice(0, 1000),
    status,
    progress: 0,
    currentOperation: status === STATUS.PLANNING ? 'Generating execution plan' : 'Queued',
    plan,
    steps: plan?.steps ? plan.steps.map(s => ({ ...s })) : [],
    requiredApprovals: [],
    errors: [],
    backupIds: [],
    createdAt: now,
    startedAt: null,
    completedAt: null,
    updatedAt: now
  };
  const list = loadTasks();
  list.unshift(task);
  saveTasks(list);
  emit('AUTOMATION_TASK_UPDATED', { task });
  return task;
}

function updateTask(taskId, patch = {}) {
  const list = loadTasks();
  const idx = list.findIndex(t => t.taskId === taskId);
  if (idx === -1) return null;
  const cur = list[idx];
  const next = { ...cur, ...patch, updatedAt: new Date().toISOString() };
  if (Array.isArray(next.steps)) {
    next.progress = computeProgress(next.steps);
  }
  if (next.status === STATUS.RUNNING && !next.startedAt) next.startedAt = next.updatedAt;
  if ([STATUS.COMPLETED, STATUS.FAILED, STATUS.CANCELLED, STATUS.PARTIALLY_COMPLETED].includes(next.status) && !next.completedAt) {
    next.completedAt = next.updatedAt;
  }
  list[idx] = next;
  saveTasks(list);
  emit('AUTOMATION_TASK_UPDATED', { task: next });
  return next;
}

function getTask({ ownerId, taskId } = {}) {
  const task = loadTasks().find(t => t.taskId === taskId);
  if (!task) return { ok: false, statusCode: 404, error: 'Task not found.' };
  if (task.ownerId !== String(ownerId || '').trim().toLowerCase()) {
    return { ok: false, statusCode: 403, error: 'Cannot access another user\'s task.' };
  }
  return { ok: true, task };
}

function listTasks({ ownerId, status = null, limit = 50 } = {}) {
  const owner = String(ownerId || '').trim().toLowerCase();
  let items = loadTasks().filter(t => t.ownerId === owner);
  if (status) items = items.filter(t => t.status === status);
  return items.slice(0, Math.min(150, Math.max(1, Number(limit) || 50)));
}

function requestCancel({ ownerId, taskId } = {}) {
  const res = getTask({ ownerId, taskId });
  if (!res.ok) return res;
  if ([STATUS.COMPLETED, STATUS.CANCELLED, STATUS.FAILED].includes(res.task.status)) {
    return { ok: false, statusCode: 409, error: `Task already in terminal state "${res.task.status}".` };
  }
  cancelFlags.add(taskId);
  const updated = updateTask(taskId, {
    status: STATUS.CANCELLED,
    currentOperation: 'Cancelled by user'
  });
  return { ok: true, task: updated };
}

function isCancelled(taskId) {
  return cancelFlags.has(taskId);
}

function clearCancel(taskId) {
  cancelFlags.delete(taskId);
}

function recoverInterruptedTasks() {
  const list = loadTasks();
  let changed = false;
  for (const t of list) {
    if (t.status === STATUS.RUNNING) {
      t.status = STATUS.PAUSED;
      t.currentOperation = 'Interrupted by server restart — review before resuming';
      t.updatedAt = new Date().toISOString();
      changed = true;
    }
  }
  if (changed) saveTasks(list);
}

module.exports = {
  STATUS,
  subscribe,
  createTask,
  updateTask,
  getTask,
  listTasks,
  requestCancel,
  isCancelled,
  clearCancel,
  recoverInterruptedTasks
};
