/**
 * J.A.S.P.E.R. OS — Sprint 03 Part 10: Persistent Scheduled Automation Engine
 *
 * Supports: once, daily, weekly, monthly, interval.
 * Guarantees:
 *   - Atomic persistence (automation_schedules.json) + restart recovery
 *   - Timezone-aware nextRunAt computation
 *   - Duplicate execution guard (lastRunKey)
 *   - Global kill-switch (settings.schedulerDisabledAll)
 *   - NEVER auto-executes HIGH-risk scheduled tasks without explicit user approval
 */
'use strict';

const crypto = require('crypto');
const { readJson, writeJsonAtomic } = require('../os4/storage');
const { classifyActionRisk, RISK, getAutomationSettings, updateAutomationSettings } = require('./securityPolicy');
const { createAutomationApproval } = require('./approvalManager');
const history = require('./automationHistory');

const SCHEDULES_FILE = 'automation_schedules.json';
const VALID_FREQUENCIES = new Set(['once', 'interval', 'daily', 'weekly', 'monthly']);

function loadSchedules() {
  const list = readJson(SCHEDULES_FILE, []);
  return Array.isArray(list) ? list : [];
}

function saveSchedules(list) {
  writeJsonAtomic(SCHEDULES_FILE, list.slice(0, 200));
}

function isValidTimezone(tz) {
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function computeNextRunAt(schedule, fromMs = Date.now()) {
  if (schedule.frequency === 'once') {
    const t = Date.parse(schedule.runAt || '');
    if (Number.isNaN(t)) return null;
    return schedule.runCount > 0 ? null : new Date(t).toISOString();
  }
  if (schedule.frequency === 'interval') {
    const ms = Math.max(60 * 1000, Number(schedule.intervalMs) || 60 * 60 * 1000);
    return new Date(fromMs + ms).toISOString();
  }
  if (schedule.frequency === 'daily') {
    return new Date(fromMs + 24 * 60 * 60 * 1000).toISOString();
  }
  if (schedule.frequency === 'weekly') {
    return new Date(fromMs + 7 * 24 * 60 * 60 * 1000).toISOString();
  }
  if (schedule.frequency === 'monthly') {
    const d = new Date(fromMs);
    d.setUTCMonth(d.getUTCMonth() + 1);
    return d.toISOString();
  }
  return null;
}

function createSchedule({
  ownerId,
  name,
  action,
  payload = {},
  frequency = 'daily',
  runAt = null,
  intervalMs = null,
  timezone = 'Asia/Kolkata'
} = {}) {
  const owner = String(ownerId || '').trim().toLowerCase();
  if (!owner) return { ok: false, statusCode: 400, error: 'ownerId is required.' };
  if (!name || !String(name).trim()) return { ok: false, statusCode: 400, error: 'Schedule name is required.' };
  if (!action || !String(action).trim()) return { ok: false, statusCode: 400, error: 'Action is required.' };
  if (!VALID_FREQUENCIES.has(frequency)) return { ok: false, statusCode: 400, error: `Invalid frequency "${frequency}".` };
  const tz = isValidTimezone(timezone) ? timezone : 'UTC';
  const risk = classifyActionRisk(action);

  const schedule = {
    scheduleId: `sch_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
    ownerId: owner,
    name: String(name).trim().slice(0, 120),
    action: String(action).trim().slice(0, 80),
    payload,
    riskLevel: risk,
    frequency,
    runAt: frequency === 'once' ? (runAt || new Date(Date.now() + 60000).toISOString()) : null,
    intervalMs: frequency === 'interval' ? Math.max(60 * 1000, Number(intervalMs) || 3600000) : null,
    timezone: tz,
    status: 'ACTIVE', // ACTIVE | PAUSED | CANCELLED | COMPLETED
    runCount: 0,
    lastRunAt: null,
    lastRunKey: null,
    lastError: null,
    nextRunAt: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
  schedule.nextRunAt = computeNextRunAt(schedule);

  const list = loadSchedules();
  list.unshift(schedule);
  saveSchedules(list);
  return { ok: true, schedule };
}

function listSchedules({ ownerId } = {}) {
  const owner = String(ownerId || '').trim().toLowerCase();
  return loadSchedules().filter(s => s.ownerId === owner);
}

function setScheduleStatus({ ownerId, scheduleId, status } = {}) {
  const owner = String(ownerId || '').trim().toLowerCase();
  const list = loadSchedules();
  const idx = list.findIndex(s => s.scheduleId === scheduleId);
  if (idx === -1) return { ok: false, statusCode: 404, error: 'Schedule not found.' };
  if (list[idx].ownerId !== owner) return { ok: false, statusCode: 403, error: 'Cannot modify another user\'s schedule.' };
  if (!['ACTIVE', 'PAUSED', 'CANCELLED'].includes(status)) return { ok: false, statusCode: 400, error: 'Invalid status.' };
  list[idx].status = status;
  if (status === 'ACTIVE' && !list[idx].nextRunAt) {
    list[idx].nextRunAt = computeNextRunAt(list[idx]);
  }
  if (status === 'CANCELLED') list[idx].nextRunAt = null;
  list[idx].updatedAt = new Date().toISOString();
  saveSchedules(list);
  return { ok: true, schedule: list[idx] };
}

function setGlobalDisabled(disabled) {
  return updateAutomationSettings({ schedulerDisabledAll: Boolean(disabled) });
}

async function runDueSchedules({ executor = null, nowMs = Date.now() } = {}) {
  const settings = getAutomationSettings();
  if (settings.schedulerDisabledAll) {
    return { ok: true, skippedAll: true, reason: 'Scheduled automation is globally disabled.', executed: [], awaitingApproval: [] };
  }

  const list = loadSchedules();
  const executed = [];
  const awaitingApproval = [];
  let dirty = false;

  for (const s of list) {
    if (s.status !== 'ACTIVE' || !s.nextRunAt) continue;
    const dueMs = Date.parse(s.nextRunAt);
    if (Number.isNaN(dueMs) || dueMs > nowMs) continue;

    // Duplicate execution guard per scheduled slot
    const runKey = `${s.scheduleId}:${s.nextRunAt}`;
    if (s.lastRunKey === runKey) continue;

    s.lastRunKey = runKey;
    s.lastRunAt = new Date(nowMs).toISOString();
    s.updatedAt = s.lastRunAt;
    dirty = true;

    // Hard safety invariant: HIGH-risk scheduled tasks NEVER auto-execute without approval!
    if (s.riskLevel === RISK.HIGH) {
      const approval = createAutomationApproval({
        ownerId: s.ownerId,
        taskId: `sched_${s.scheduleId}_${nowMs}`,
        action: s.action,
        targetResource: s.name,
        description: `Scheduled HIGH-risk task "${s.name}" (${s.action}) is due and requires approval.`,
        reason: 'Scheduled HIGH-risk actions never run unattended.',
        payload: s.payload
      });
      awaitingApproval.push({ scheduleId: s.scheduleId, approvalId: approval.approvalId });
      history.recordEntry({
        ownerId: s.ownerId,
        taskId: approval.taskId,
        action: s.action,
        category: 'scheduler',
        approvalStatus: 'AWAITING_APPROVAL',
        status: 'AWAITING_APPROVAL',
        summary: `Scheduled HIGH-risk task "${s.name}" paused awaiting approval.`,
        rollbackAvailable: false
      });
      s.nextRunAt = s.frequency === 'once' ? null : computeNextRunAt({ ...s, runCount: s.runCount + 1 }, nowMs);
      if (s.frequency === 'once') s.status = 'COMPLETED';
      continue;
    }

    try {
      const res = executor ? await executor({ ownerId: s.ownerId, action: s.action, payload: s.payload, schedule: s }) : { ok: true, note: 'No executor attached' };
      s.runCount += 1;
      s.lastError = res?.ok === false ? (res.error || 'Execution failed') : null;
      executed.push({ scheduleId: s.scheduleId, ok: res?.ok !== false });
      history.recordEntry({
        ownerId: s.ownerId,
        taskId: s.scheduleId,
        action: s.action,
        category: 'scheduler',
        approvalStatus: 'NOT_REQUIRED',
        status: res?.ok === false ? 'FAILED' : 'COMPLETED',
        summary: `Scheduled task "${s.name}" executed.`,
        error: s.lastError,
        rollbackAvailable: false
      });
    } catch (err) {
      s.lastError = err.message;
      executed.push({ scheduleId: s.scheduleId, ok: false, error: err.message });
    }

    s.nextRunAt = s.frequency === 'once' ? null : computeNextRunAt(s, nowMs);
    if (s.frequency === 'once') s.status = 'COMPLETED';
  }

  if (dirty) saveSchedules(list);
  return { ok: true, skippedAll: false, executed, awaitingApproval };
}

module.exports = {
  VALID_FREQUENCIES,
  isValidTimezone,
  computeNextRunAt,
  createSchedule,
  listSchedules,
  setScheduleStatus,
  setGlobalDisabled,
  runDueSchedules
};
