'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

process.env.NODE_ENV = 'test';

const { DATA_DIR } = require('../server/os4/storage');
const scheduler = require('../server/automation/automationScheduler');

const DATA_FILES = ['automation_schedules.json', 'automation_settings.json', 'automation_history.json', 'core_approvals.json', 'automation_pending_payloads.json'];
const backups = {};

test.before(() => {
  for (const f of DATA_FILES) {
    const full = path.join(DATA_DIR, f);
    backups[f] = fs.existsSync(full) ? fs.readFileSync(full, 'utf8') : null;
    if (fs.existsSync(full)) fs.unlinkSync(full);
  }
});

test.after(() => {
  for (const f of DATA_FILES) {
    const full = path.join(DATA_DIR, f);
    if (backups[f] === null) {
      if (fs.existsSync(full)) fs.unlinkSync(full);
    } else {
      fs.writeFileSync(full, backups[f], 'utf8');
    }
  }
});

test('Scheduler: persistence, pause/resume/cancel, duplicate guard, HIGH-risk approval gate & kill-switch', async () => {
  let execCount = 0;

  // Create due LOW-risk one-time task
  const past = new Date(Date.now() - 60000).toISOString();
  const s1 = scheduler.createSchedule({
    ownerId: 'alice', name: 'Status Check', action: 'desktop:status', frequency: 'once', runAt: past, timezone: 'Asia/Kolkata'
  });
  assert.equal(s1.ok, true);
  assert.equal(s1.schedule.timezone, 'Asia/Kolkata');

  // Create due HIGH-risk task (MUST pause for approval, never execute unattended)
  const s2 = scheduler.createSchedule({
    ownerId: 'alice', name: 'Delete Temp', action: 'files:delete', frequency: 'once', runAt: past
  });
  assert.equal(s2.ok, true);
  assert.equal(s2.schedule.riskLevel, 'HIGH');

  // Run due schedules
  const run1 = await scheduler.runDueSchedules({
    executor: async () => { execCount += 1; return { ok: true }; }
  });
  assert.equal(run1.executed.length, 1);
  assert.equal(run1.awaitingApproval.length, 1);
  assert.equal(execCount, 1);

  // Re-running does NOT duplicate execution
  const run2 = await scheduler.runDueSchedules({
    executor: async () => { execCount += 1; return { ok: true }; }
  });
  assert.equal(run2.executed.length, 0);
  assert.equal(execCount, 1);

  // Pause / Resume / Cancel + cross-user protection
  const s3 = scheduler.createSchedule({ ownerId: 'alice', name: 'Daily Check', action: 'desktop:status', frequency: 'daily' }).schedule;
  assert.equal(scheduler.setScheduleStatus({ ownerId: 'bob', scheduleId: s3.scheduleId, status: 'PAUSED' }).statusCode, 403);
  assert.equal(scheduler.setScheduleStatus({ ownerId: 'alice', scheduleId: s3.scheduleId, status: 'PAUSED' }).schedule.status, 'PAUSED');
  assert.equal(scheduler.setScheduleStatus({ ownerId: 'alice', scheduleId: s3.scheduleId, status: 'ACTIVE' }).schedule.status, 'ACTIVE');
  assert.equal(scheduler.setScheduleStatus({ ownerId: 'alice', scheduleId: s3.scheduleId, status: 'CANCELLED' }).schedule.status, 'CANCELLED');

  // Global kill-switch blocks all execution
  scheduler.setGlobalDisabled(true);
  const kill = await scheduler.runDueSchedules({ executor: async () => ({ ok: true }) });
  assert.equal(kill.skippedAll, true);
});
