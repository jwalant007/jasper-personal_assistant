'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

process.env.NODE_ENV = 'test';

const { DATA_DIR } = require('../server/os4/storage');
const approvals = require('../server/automation/approvalManager');

const DATA_FILES = ['core_approvals.json', 'automation_pending_payloads.json', 'core_permission_audit.json'];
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

test('Approvals: HIGH-risk confirmation gate, agent self-approval block, cross-user block, replay protection & expiry', async () => {
  const a1 = approvals.createAutomationApproval({
    ownerId: 'alice',
    taskId: 'task_test_1',
    action: 'files:delete',
    targetResource: 'report.txt',
    description: 'Delete report.txt',
    payload: { filePath: 'report.txt' }
  });
  assert.equal(a1.riskLevel, 'HIGH');

  // Agent cannot self-approve
  const selfApp = approvals.decideAndConsume({ approvalId: a1.approvalId, ownerId: 'alice', decision: 'APPROVED', confirmedDestructive: true, fromAgent: 'automation' });
  assert.equal(selfApp.ok, false);
  assert.equal(selfApp.error_code, 'AGENT_SELF_APPROVAL_BLOCKED');

  // Cross-user approval blocked
  const cross = approvals.decideAndConsume({ approvalId: a1.approvalId, ownerId: 'bob', decision: 'APPROVED', confirmedDestructive: true });
  assert.equal(cross.ok, false);
  assert.equal(cross.error_code, 'FORBIDDEN_APPROVAL');

  // HIGH-risk requires explicit confirmedDestructive: true
  const noConf = approvals.decideAndConsume({ approvalId: a1.approvalId, ownerId: 'alice', decision: 'APPROVED', confirmedDestructive: false });
  assert.equal(noConf.ok, false);
  assert.equal(noConf.error_code, 'CONFIRMATION_REQUIRED');

  // Valid approval succeeds once
  const ok = approvals.decideAndConsume({ approvalId: a1.approvalId, ownerId: 'alice', decision: 'APPROVED', confirmedDestructive: true });
  assert.equal(ok.ok, true);
  assert.equal(ok.decision, 'APPROVED');
  assert.equal(ok.boundPayload.action, 'files:delete');

  // Replay blocked
  const replay = approvals.decideAndConsume({ approvalId: a1.approvalId, ownerId: 'alice', decision: 'APPROVED', confirmedDestructive: true });
  assert.equal(replay.ok, false);
  assert.equal(replay.error_code, 'APPROVAL_REPLAY_BLOCKED');

  // Expiry enforced
  const exp = approvals.createAutomationApproval({
    ownerId: 'alice',
    taskId: 'task_test_exp',
    action: 'files:create',
    targetResource: 'temp.txt',
    expiresInMs: 1000
  });
  // Force expiresAt into the past in persisted approvals file for deterministic unit test
  const full = path.join(DATA_DIR, 'core_approvals.json');
  const list = JSON.parse(fs.readFileSync(full, 'utf8'));
  const target = list.find(x => x.approvalId === exp.approvalId);
  target.expiresAt = new Date(Date.now() - 5000).toISOString();
  fs.writeFileSync(full, JSON.stringify(list, null, 2), 'utf8');

  const expRes = approvals.decideAndConsume({ approvalId: exp.approvalId, ownerId: 'alice', decision: 'APPROVED' });
  assert.equal(expRes.ok, false);
  assert.equal(expRes.error_code, 'APPROVAL_EXPIRED');
});
