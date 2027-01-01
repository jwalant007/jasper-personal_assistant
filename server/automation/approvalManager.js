/**
 * J.A.S.P.E.R. OS — Sprint 03 Part 13: Centralized Automation Approval Manager
 *
 * Directly reuses Sprint 01 server/core/permissionManager.js (zero duplicate auth/approval engines).
 * Binds approvals to exact user + task + action + target resource, enforces TTL expiry,
 * single-use SHA-256 token replay protection, strict HIGH-risk confirmation,
 * and blocks agent self-approval.
 */
'use strict';

const permissionManager = require('../core/permissionManager');
const { readJson, writeJsonAtomic } = require('../os4/storage');
const { RISK, classifyActionRisk } = require('./securityPolicy');
const { logSecurityAudit } = require('../core/logger');

const PAYLOAD_FILE = 'automation_pending_payloads.json';

function loadPayloads() {
  const obj = readJson(PAYLOAD_FILE, {});
  return obj && typeof obj === 'object' && !Array.isArray(obj) ? obj : {};
}

function savePayloads(map) {
  writeJsonAtomic(PAYLOAD_FILE, map);
}

function mapActionToCore(action) {
  const risk = classifyActionRisk(action);
  if (action === 'files:delete' || action === 'files:overwrite') return 'automation:files_delete';
  if (action === 'files:create' || action === 'files:mkdir') return 'automation:files_create';
  if (action === 'files:rename' || action === 'files:move' || action === 'files:copy' || action === 'files:organize') return 'automation:files_move';
  if (action === 'terminal:install') return 'automation:software_install';
  if (action === 'terminal:exec' || action === 'terminal:modify' || action === 'terminal:kill') return 'automation:script_run';
  if (action === 'browser:submit_form' || action === 'browser:purchase' || action === 'browser:click_action') return 'automation:external_message';
  if (risk === RISK.HIGH) return 'automation:privileged_command';
  if (risk === RISK.MEDIUM) return 'automation:workflow_run';
  return 'automation:files_preview';
}

function createAutomationApproval({
  ownerId,
  taskId,
  action,
  targetResource,
  description,
  reason,
  payload = {},
  expiresInMs = 10 * 60 * 1000
} = {}) {
  const owner = String(ownerId || '').trim().toLowerCase();
  const riskLevel = classifyActionRisk(action);
  const coreAction = mapActionToCore(action);
  const approval = permissionManager.createApprovalRequest({
    taskId: taskId || `auto_${Date.now()}`,
    requestId: taskId || `auto_req_${Date.now()}`,
    agentId: 'automation',
    proposedAction: action,
    targetResource: String(targetResource || action).slice(0, 240),
    description: String(description || `${action} on ${targetResource}`).slice(0, 400),
    reason: String(reason || `${riskLevel}-risk automation action requires explicit user approval.`).slice(0, 300),
    riskLevel,
    requiredPermissions: [coreAction],
    ownerId: owner,
    executionEnvironment: 'LOCAL',
    ttlMs: Math.max(1000, Math.min(30 * 60 * 1000, Number(expiresInMs) || 10 * 60 * 1000))
  });

  // Store bound action payload server-side so caller cannot tamper with parameters after approval
  const map = loadPayloads();
  map[approval.approvalId] = {
    ownerId: owner,
    taskId: approval.taskId,
    action,
    targetResource: approval.targetResource,
    payload,
    createdAt: new Date().toISOString()
  };
  savePayloads(map);
  return approval;
}

function listApprovals({ ownerId, status = null } = {}) {
  const owner = String(ownerId || '').trim().toLowerCase();
  const all = permissionManager.listApprovals({ status: status || null });
  return all.filter(a => String(a.ownerId || '').toLowerCase() === owner);
}

function decideAndConsume({ approvalId, ownerId, decision, confirmedDestructive = false, fromAgent = null } = {}) {
  const owner = String(ownerId || '').trim().toLowerCase();
  if (fromAgent) {
    logSecurityAudit('automation.agent_self_approval_blocked', { approvalId, fromAgent, owner }, 'CRITICAL');
    return { ok: false, statusCode: 403, error_code: 'AGENT_SELF_APPROVAL_BLOCKED', error: 'Agents cannot approve automation operations.' };
  }

  const all = permissionManager.listApprovals({});
  const existing = all.find(a => a.approvalId === approvalId);
  if (!existing) return { ok: false, statusCode: 404, error_code: 'APPROVAL_NOT_FOUND', error: 'Approval request not found.' };
  if (String(existing.ownerId || '').toLowerCase() !== owner) {
    logSecurityAudit('automation.cross_user_approval_blocked', { approvalId, owner }, 'WARNING');
    return { ok: false, statusCode: 403, error_code: 'FORBIDDEN_APPROVAL', error: 'Cannot decide another user\'s approval request.' };
  }

  const normDecision = String(decision || '').toUpperCase();
  if (!['APPROVED', 'REJECTED', 'CANCELLED'].includes(normDecision)) {
    return { ok: false, statusCode: 400, error_code: 'INVALID_DECISION', error: 'Decision must be APPROVED, REJECTED, or CANCELLED.' };
  }

  // HIGH-risk operations require explicit confirmation flag
  if (normDecision === 'APPROVED' && existing.riskLevel === 'HIGH' && confirmedDestructive !== true) {
    return {
      ok: false,
      statusCode: 400,
      error_code: 'CONFIRMATION_REQUIRED',
      error: 'HIGH-risk operation requires explicit confirmation (confirmedDestructive: true).'
    };
  }

  const coreDecision = normDecision === 'APPROVED' ? 'approve' : (normDecision === 'CANCELLED' ? 'cancel' : 'reject');
  const decided = permissionManager.decideApproval(approvalId, {
    decision: coreDecision,
    decidedBy: owner,
    confirmDestructive: confirmedDestructive === true
  });
  if (!decided.ok) {
    const code = decided.error?.toLowerCase().includes('expired') ? 'APPROVAL_EXPIRED'
      : decided.error?.toLowerCase().includes('already') ? 'APPROVAL_REPLAY_BLOCKED'
      : 'APPROVAL_ERROR';
    return { ok: false, statusCode: decided.statusCode || 409, error_code: code, error: decided.error };
  }

  const map = loadPayloads();
  const stored = map[approvalId] || null;
  delete map[approvalId];
  savePayloads(map);

  if (normDecision !== 'APPROVED') {
    return { ok: true, decision: normDecision, approval: decided.approval, boundPayload: null };
  }

  // Single-use token verification & consumption (replay impossible)
  const consumed = permissionManager.consumeApprovalForExecution(approvalId, {
    taskId: existing.taskId,
    action: existing.proposedAction,
    targetResource: existing.targetResource,
    permissionToken: decided.permissionToken
  });
  if (!consumed.ok) {
    return { ok: false, statusCode: 409, error_code: 'TOKEN_CONSUMPTION_FAILED', error: consumed.error };
  }

  return {
    ok: true,
    decision: 'APPROVED',
    approval: consumed.approval,
    boundPayload: stored
  };
}

module.exports = {
  createAutomationApproval,
  listApprovals,
  decideAndConsume
};
