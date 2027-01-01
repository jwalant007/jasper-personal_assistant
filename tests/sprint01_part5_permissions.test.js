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

const permissions = require('../server/core/permissionManager');
const { createCoreOrchestrator } = require('../server/core/orchestrator');
const { createCoreRouter } = require('../server/core/coreRouter');

test('4-tier risk classification covers LOW, MEDIUM, HIGH, and CRITICAL', () => {
  assert.equal(permissions.classifyRisk('intelligence:query'), 'LOW');
  assert.equal(permissions.classifyRisk('automation:files_create'), 'MEDIUM');
  assert.equal(permissions.classifyRisk('automation:files_delete'), 'HIGH');
  assert.equal(permissions.classifyRisk('sentinel:disable_protections'), 'CRITICAL');
  assert.equal(permissions.classifyRisk('core:credentials_change'), 'CRITICAL');
  assert.equal(permissions.classifyRisk('core:destructive_system_op'), 'CRITICAL');
});

test('Agents cannot grant permissions or modify permission settings', () => {
  const settingsBlock = permissions.updatePermissionSettings({ requireApprovalHighRisk: false }, { fromAgent: 'automation' });
  assert.equal(settingsBlock.ok, false);
  assert.equal(settingsBlock.statusCode, 403);

  const apr = permissions.createApprovalRequest({
    taskId: 'tsk_agent_block',
    requestId: 'req_agent_block',
    agentId: 'automation',
    proposedAction: 'automation:files_move',
    targetResource: 'demo.txt',
    riskLevel: 'MEDIUM'
  });

  const selfApprove = permissions.decideApproval(apr.approvalId, { decision: 'approve', fromAgent: 'automation' });
  assert.equal(selfApprove.ok, false);
  assert.equal(selfApprove.statusCode, 403);

  const rej = permissions.decideApproval(apr.approvalId, { decision: 'reject', decidedBy: 'jwalant' });
  assert.equal(rej.ok, true);
  assert.equal(rej.permissionToken, null, 'Rejected requests must NEVER receive a permission token');
});

test('Single-use short-lived permission tokens are hashed at rest, scoped, non-reusable, and expire', () => {
  const apr = permissions.createApprovalRequest({
    taskId: 'tsk_tok_1',
    requestId: 'req_tok_1',
    agentId: 'automation',
    proposedAction: 'automation:files_move',
    targetResource: 'report.pdf',
    riskLevel: 'MEDIUM',
    requiredPermissions: ['automation:dispatch'],
    ownerId: 'jwalant',
    executionEnvironment: 'LOCAL'
  });

  const approved = permissions.decideApproval(apr.approvalId, { decision: 'approve', decidedBy: 'jwalant' });
  assert.equal(approved.ok, true);
  assert.ok(approved.permissionToken && approved.permissionToken.startsWith('ptk_'));

  // Raw token MUST NOT appear in persisted JSON or API listing
  const diskText = fs.readFileSync(path.join(DATA_DIR, 'core_approvals.json'), 'utf8');
  assert.ok(!diskText.includes(approved.permissionToken), 'Raw permission token must never be stored in plaintext');
  const listed = permissions.listApprovals().find(a => a.approvalId === apr.approvalId);
  assert.equal(listed.token.tokenHash, undefined, 'tokenHash must never be exposed in public API output');

  // Wrong user / task / request / action / resource / scope all rejected
  assert.equal(permissions.validateAndConsumeToken(approved.permissionToken, { userId: 'attacker' }).error_code, 'TOKEN_USER_MISMATCH');
  assert.equal(permissions.validateAndConsumeToken(approved.permissionToken, { taskId: 'tsk_other' }).error_code, 'TOKEN_TASK_MISMATCH');
  assert.equal(permissions.validateAndConsumeToken(approved.permissionToken, { requestId: 'req_other' }).error_code, 'TOKEN_REQUEST_MISMATCH');
  assert.equal(permissions.validateAndConsumeToken(approved.permissionToken, { action: 'automation:files_delete' }).error_code, 'TOKEN_ACTION_MISMATCH');
  assert.equal(permissions.validateAndConsumeToken(approved.permissionToken, { targetResource: 'other.pdf' }).error_code, 'TOKEN_RESOURCE_MISMATCH');
  assert.equal(permissions.validateAndConsumeToken(approved.permissionToken, { scope: 'CLOUD' }).error_code, 'TOKEN_SCOPE_MISMATCH');

  // Valid first consumption succeeds
  const used = permissions.validateAndConsumeToken(approved.permissionToken, {
    userId: 'jwalant',
    taskId: 'tsk_tok_1',
    requestId: 'req_tok_1',
    action: 'automation:files_move',
    targetResource: 'report.pdf',
    scope: 'LOCAL'
  });
  assert.equal(used.ok, true);

  // Second use strictly rejected
  const reused = permissions.validateAndConsumeToken(approved.permissionToken, {
    userId: 'jwalant',
    taskId: 'tsk_tok_1',
    action: 'automation:files_move',
    targetResource: 'report.pdf'
  });
  assert.equal(reused.ok, false);
  assert.ok(['TOKEN_ALREADY_USED', 'TOKEN_NOT_ACTIVE'].includes(reused.error_code));

  // Expired token rejected
  const aprExp = permissions.createApprovalRequest({
    taskId: 'tsk_tok_exp',
    requestId: 'req_tok_exp',
    agentId: 'automation',
    proposedAction: 'automation:files_create',
    targetResource: 'x.txt',
    riskLevel: 'MEDIUM'
  });
  const okExp = permissions.decideApproval(aprExp.approvalId, { decision: 'approve' });
  const rawList = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'core_approvals.json'), 'utf8'));
  rawList.find(a => a.approvalId === aprExp.approvalId).token.expiresAt = new Date(Date.now() - 2000).toISOString();
  fs.writeFileSync(path.join(DATA_DIR, 'core_approvals.json'), JSON.stringify(rawList, null, 2));
  assert.equal(permissions.validateAndConsumeToken(okExp.permissionToken, { taskId: 'tsk_tok_exp' }).error_code, 'TOKEN_EXPIRED');
});

test('CRITICAL risk actions NEVER auto-approve even when user disables lower risk gates', async () => {
  const upd = permissions.updatePermissionSettings({
    autoApproveLowRisk: true,
    requireApprovalMediumRisk: false,
    requireApprovalHighRisk: false,
    requireManualConfirmCritical: false // MUST BE REJECTED/FORCED TRUE
  }, { actorId: 'jwalant' });
  assert.equal(upd.ok, true);
  assert.equal(upd.settings.requireManualConfirmCritical, true);
  assert.ok(upd.warning && upd.warning.includes('CRITICAL'));

  const checkCrit = permissions.checkRequiresApproval('sentinel:disable_protections');
  assert.equal(checkCrit.riskLevel, 'CRITICAL');
  assert.equal(checkCrit.requiresApproval, true);
  assert.equal(checkCrit.requiresStrongConfirm, true);

  // Orchestrator gates CRITICAL request and refuses weak approval
  const orch = createCoreOrchestrator({});
  const critTask = await orch.submit({ message: 'disable security protections' });
  assert.equal(critTask.task.status, 'WAITING_FOR_APPROVAL');
  assert.equal(critTask.approval.riskLevel, 'CRITICAL');

  const weak = await orch.resolveApproval(critTask.approval.approvalId, { decision: 'approve', confirmDestructive: false });
  assert.equal(weak.ok, false);
  assert.equal(weak.statusCode, 400);

  const cancelled = await orch.resolveApproval(critTask.approval.approvalId, { decision: 'cancel' });
  assert.equal(cancelled.ok, true);
  assert.equal(cancelled.task.status, 'CANCELLED');

  // Cannot retry CRITICAL task
  const retryCrit = await orch.retryTask(critTask.task.taskId);
  assert.equal(retryCrit.ok, false);

  // Restore safe defaults and verify HTTP endpoints
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.auth = { verified: true, userId: 'jwalant', role: 'owner' }; next(); });
  app.use('/api/core', createCoreRouter({ orchestrator: orch }));
  const srv = http.createServer(app);
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}/api/core`;
  try {
    const put = await (await fetch(`${base}/permissions/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ requireApprovalMediumRisk: true, requireApprovalHighRisk: true, requireManualConfirmCritical: false })
    })).json();
    assert.equal(put.success, true);
    assert.equal(put.settings.requireManualConfirmCritical, true);

    const audit = await (await fetch(`${base}/permissions/audit`)).json();
    assert.equal(audit.success, true);
    assert.ok(audit.audit.length >= 3);
    assert.ok(!JSON.stringify(audit.audit).includes('ptk_'), 'Audit log must never expose raw tokens');
  } finally {
    srv.close();
  }
});
