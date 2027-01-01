/**
 * J.A.S.P.E.R. Sprint 01 — Central Permission & Approval Manager
 *
 * Risk tiers:
 *   LOW    — Answering questions, reading permitted telemetry, public search, reports (auto-execute)
 *   MEDIUM — Moving files, creating files, approved scripts, changing app settings (approval required)
 *   HIGH   — Deleting files, installing software, external messages, security settings,
 *            uploading private data, privileged commands (approval + destructive confirmation required)
 *
 * Security invariants:
 *   - Every approval is bound to: taskId + exact proposedAction + targetResource + expiresAt.
 *   - Approval for one task/action/resource NEVER authorizes unrelated actions.
 *   - Rejected or expired approvals NEVER execute.
 *   - Approvals are persisted atomically across server restarts.
 */
'use strict';

const crypto = require('crypto');
const { readJson, writeJsonAtomic } = require('../os4/storage');
const { RISK_LEVELS } = require('./protocol');
const { logEvent } = require('./logger');

const APPROVALS_FILE = 'core_approvals.json';
const MAX_APPROVAL_RECORDS = 200;
const APPROVAL_TTL_MS = 10 * 60 * 1000; // 10 minutes

const ACTION_RISK_MAP = {
  // LOW RISK (auto-execute)
  'core:status': RISK_LEVELS.LOW,
  'intelligence:query': RISK_LEVELS.LOW,
  'intelligence:research': RISK_LEVELS.LOW,
  'intelligence:analyze': RISK_LEVELS.LOW,
  'intelligence:studio_3d': RISK_LEVELS.LOW,
  'intelligence:studio_creative': RISK_LEVELS.LOW,
  'intelligence:briefing': RISK_LEVELS.LOW,
  'sentinel:security_audit': RISK_LEVELS.LOW,
  'sentinel:system_monitor': RISK_LEVELS.LOW,
  'sentinel:report': RISK_LEVELS.LOW,
  'atlas:geospatial_query': RISK_LEVELS.LOW,
  'atlas:satellite_view': RISK_LEVELS.LOW,
  'atlas:public_cameras': RISK_LEVELS.LOW,
  'atlas:iss_tracking': RISK_LEVELS.LOW,
  'atlas:osint_search': RISK_LEVELS.LOW,
  'automation:files_list': RISK_LEVELS.LOW,
  'automation:files_preview': RISK_LEVELS.LOW,
  'automation:device_status': RISK_LEVELS.LOW,
  'automation:code_studio_status': RISK_LEVELS.LOW,

  // MEDIUM RISK (explicit approval required)
  'automation:files_move': RISK_LEVELS.MEDIUM,
  'automation:files_create': RISK_LEVELS.MEDIUM,
  'automation:files_organize': RISK_LEVELS.MEDIUM,
  'automation:script_run': RISK_LEVELS.MEDIUM,
  'automation:settings_change': RISK_LEVELS.MEDIUM,
  'automation:app_control': RISK_LEVELS.MEDIUM,
  'automation:workflow_run': RISK_LEVELS.MEDIUM,

  // HIGH RISK (explicit approval + stronger destructive confirmation required)
  'automation:files_delete': RISK_LEVELS.HIGH,
  'automation:software_install': RISK_LEVELS.HIGH,
  'automation:external_message': RISK_LEVELS.HIGH,
  'automation:privileged_command': RISK_LEVELS.HIGH,
  'sentinel:security_settings_change': RISK_LEVELS.HIGH,
  'core:private_data_upload': RISK_LEVELS.HIGH,
  'automation:system_power': RISK_LEVELS.HIGH,
  'intelligence:finance_transaction': RISK_LEVELS.HIGH
};

function classifyRisk(action) {
  return ACTION_RISK_MAP[action] || RISK_LEVELS.MEDIUM;
}

function loadApprovals() {
  const list = readJson(APPROVALS_FILE, []);
  return Array.isArray(list) ? list : [];
}

function saveApprovals(list) {
  writeJsonAtomic(APPROVALS_FILE, list.slice(0, MAX_APPROVAL_RECORDS));
}

function expireStaleApprovals(list) {
  const now = Date.now();
  let changed = false;
  for (const item of list) {
    if (item.status === 'PENDING' && new Date(item.expiresAt).getTime() <= now) {
      item.status = 'EXPIRED';
      item.decidedAt = new Date().toISOString();
      changed = true;
    }
  }
  return changed;
}

function checkRequiresApproval(action) {
  const riskLevel = classifyRisk(action);
  if (riskLevel === RISK_LEVELS.LOW) {
    return { riskLevel, requiresApproval: false, requiresStrongConfirm: false, reason: 'LOW risk read-only or public operation.' };
  }
  if (riskLevel === RISK_LEVELS.MEDIUM) {
    return { riskLevel, requiresApproval: true, requiresStrongConfirm: false, reason: 'MEDIUM risk action modifies state or executes approved scripts.' };
  }
  return {
    riskLevel: RISK_LEVELS.HIGH,
    requiresApproval: true,
    requiresStrongConfirm: true,
    reason: 'HIGH risk destructive, external, or privileged action requires explicit confirmation.'
  };
}

function createApprovalRequest({
  taskId,
  requestId,
  agentId,
  proposedAction,
  targetResource = 'general',
  description = '',
  reason = '',
  riskLevel = RISK_LEVELS.MEDIUM,
  ttlMs = APPROVAL_TTL_MS,
  ownerId = 'jwalant',
  executionEnvironment = 'CLOUD'
}) {
  const list = loadApprovals();
  expireStaleApprovals(list);

  const approval = {
    approvalId: `apr_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
    taskId,
    requestId,
    agentId,
    proposedAction,
    targetResource: String(targetResource || 'general').slice(0, 300),
    description: String(description || proposedAction).slice(0, 400),
    reason: String(reason || `Requires ${riskLevel} risk approval.`).slice(0, 300),
    riskLevel,
    requiresStrongConfirm: riskLevel === RISK_LEVELS.HIGH,
    executionEnvironment,
    ownerId,
    status: 'PENDING', // PENDING | APPROVED | REJECTED | EXPIRED | CONSUMED
    createdAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + Math.max(30000, ttlMs)).toISOString(),
    decidedAt: null,
    decidedBy: null,
    consumedAt: null
  };

  list.unshift(approval);
  saveApprovals(list);
  logEvent('info', 'permission.approval_requested', {
    requestId,
    taskId,
    agentId,
    environment: executionEnvironment,
    riskLevel,
    action: proposedAction
  });
  return approval;
}

function decideApproval(approvalId, { decision, decidedBy = 'jwalant', confirmDestructive = false, taskId, action, targetResource } = {}) {
  const list = loadApprovals();
  const changed = expireStaleApprovals(list);
  const item = list.find(a => a.approvalId === approvalId);
  if (!item) {
    if (changed) saveApprovals(list);
    return { ok: false, statusCode: 404, error: 'Approval request not found.' };
  }
  if (item.status === 'EXPIRED') {
    saveApprovals(list);
    return { ok: false, statusCode: 410, error: 'Approval request has expired and cannot be executed.' };
  }
  if (item.status !== 'PENDING') {
    return { ok: false, statusCode: 409, error: `Approval already finalized with status ${item.status}.` };
  }

  // Strict scope binding checks when caller supplies context
  if (taskId && taskId !== item.taskId) {
    return { ok: false, statusCode: 403, error: 'Approval taskId mismatch: approval cannot authorize another task.' };
  }
  if (action && action !== item.proposedAction) {
    return { ok: false, statusCode: 403, error: 'Approval action mismatch: approval cannot authorize a different action.' };
  }
  if (targetResource && targetResource !== item.targetResource) {
    return { ok: false, statusCode: 403, error: 'Approval targetResource mismatch: approval cannot authorize a different resource.' };
  }

  const normalized = String(decision || '').toLowerCase();
  if (normalized === 'reject' || normalized === 'cancel' || normalized === 'deny') {
    item.status = 'REJECTED';
    item.decidedAt = new Date().toISOString();
    item.decidedBy = decidedBy;
    saveApprovals(list);
    logEvent('info', 'permission.approval_rejected', {
      requestId: item.requestId,
      taskId: item.taskId,
      agentId: item.agentId,
      riskLevel: item.riskLevel
    });
    return { ok: true, decision: 'REJECTED', approval: item };
  }

  if (normalized !== 'approve') {
    return { ok: false, statusCode: 400, error: 'Decision must be "approve" or "reject".' };
  }

  if (item.requiresStrongConfirm && confirmDestructive !== true) {
    return {
      ok: false,
      statusCode: 400,
      error: 'HIGH risk action requires explicit confirmDestructive: true acknowledgement.'
    };
  }

  item.status = 'APPROVED';
  item.decidedAt = new Date().toISOString();
  item.decidedBy = decidedBy;
  saveApprovals(list);
  logEvent('info', 'permission.approval_granted', {
    requestId: item.requestId,
    taskId: item.taskId,
    agentId: item.agentId,
    riskLevel: item.riskLevel
  });
  return { ok: true, decision: 'APPROVED', approval: item };
}

function consumeApprovalForExecution(approvalId, { taskId, action, targetResource }) {
  const list = loadApprovals();
  expireStaleApprovals(list);
  const item = list.find(a => a.approvalId === approvalId);
  if (!item) return { ok: false, error: 'Approval not found.' };
  if (item.status !== 'APPROVED') return { ok: false, error: `Approval status is ${item.status}; execution blocked.` };
  if (item.taskId !== taskId || item.proposedAction !== action || item.targetResource !== targetResource) {
    return { ok: false, error: 'Approval scope mismatch; execution blocked.' };
  }
  item.status = 'CONSUMED';
  item.consumedAt = new Date().toISOString();
  saveApprovals(list);
  return { ok: true, approval: item };
}

function listApprovals({ status = null, limit = 50 } = {}) {
  const list = loadApprovals();
  if (expireStaleApprovals(list)) saveApprovals(list);
  const filtered = status ? list.filter(a => a.status === status) : list;
  return filtered.slice(0, Math.min(200, Math.max(1, Number(limit) || 50)));
}

module.exports = {
  ACTION_RISK_MAP,
  classifyRisk,
  checkRequiresApproval,
  createApprovalRequest,
  decideApproval,
  consumeApprovalForExecution,
  listApprovals
};
