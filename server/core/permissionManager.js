/**
 * J.A.S.P.E.R. Sprint 01 — Part 5: Central Permission & Approval Manager
 *
 * Four Risk Levels:
 *   LOW      — Answering questions, reading permitted info, public research, system stats
 *   MEDIUM   — Creating/moving files, modifying docs, changing app settings, approved scripts
 *   HIGH     — Deleting files, installing software, external messages, private data upload,
 *              changing firewall settings, administrative/privileged commands
 *   CRITICAL — Disabling security protections, changing authentication credentials,
 *              modifying security policies, destructive system-wide operations
 *
 * Security invariants:
 *   - No agent may independently grant permissions or modify token scopes.
 *   - CRITICAL risk actions ALWAYS require manual approval + explicit destructive confirmation.
 *   - Approvals generate short-lived, single-use SHA-256-hashed permission tokens bound to:
 *     userId + taskId + requestId + exactAction + targetResource + allowedScope + expiresAt.
 *   - Rejected, pending, or expired requests NEVER receive valid permission tokens.
 *   - Audit trail records every decision without ever logging raw tokens or secrets.
 */
'use strict';

const crypto = require('crypto');
const { readJson, writeJsonAtomic } = require('../os4/storage');
const { RISK_LEVELS, makeUuid } = require('./protocol');
const { logEvent } = require('./logger');

const APPROVALS_FILE = 'core_approvals.json';
const SETTINGS_FILE = 'core_permission_settings.json';
const AUDIT_FILE = 'core_permission_audit.json';
const MAX_APPROVAL_RECORDS = 200;
const MAX_AUDIT_RECORDS = 300;
const DEFAULT_APPROVAL_TTL_MS = 10 * 60 * 1000; // 10 minutes
const DEFAULT_TOKEN_TTL_MS = 5 * 60 * 1000; // 5 minutes (short-lived)

const DEFAULT_PERMISSION_SETTINGS = Object.freeze({
  autoApproveLowRisk: true,
  requireApprovalMediumRisk: true,
  requireApprovalHighRisk: true,
  requireManualConfirmCritical: true, // Immutable invariant — never false
  tokenTtlMs: DEFAULT_TOKEN_TTL_MS
});

const ACTION_RISK_MAP = {
  // LOW RISK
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

  // MEDIUM RISK
  'automation:files_move': RISK_LEVELS.MEDIUM,
  'automation:files_create': RISK_LEVELS.MEDIUM,
  'automation:files_modify': RISK_LEVELS.MEDIUM,
  'automation:files_organize': RISK_LEVELS.MEDIUM,
  'automation:script_run': RISK_LEVELS.MEDIUM,
  'automation:settings_change': RISK_LEVELS.MEDIUM,
  'automation:app_control': RISK_LEVELS.MEDIUM,
  'automation:workflow_run': RISK_LEVELS.MEDIUM,

  // HIGH RISK
  'automation:files_delete': RISK_LEVELS.HIGH,
  'automation:software_install': RISK_LEVELS.HIGH,
  'automation:external_message': RISK_LEVELS.HIGH,
  'automation:privileged_command': RISK_LEVELS.HIGH,
  'sentinel:firewall_change': RISK_LEVELS.HIGH,
  'core:private_data_upload': RISK_LEVELS.HIGH,
  'intelligence:finance_transaction': RISK_LEVELS.HIGH,

  // CRITICAL RISK (never auto-approved)
  'sentinel:security_settings_change': RISK_LEVELS.CRITICAL,
  'sentinel:disable_protections': RISK_LEVELS.CRITICAL,
  'core:credentials_change': RISK_LEVELS.CRITICAL,
  'core:destructive_system_op': RISK_LEVELS.CRITICAL,
  'automation:system_power': RISK_LEVELS.CRITICAL
};

function hashToken(rawToken) {
  return crypto.createHash('sha256').update(String(rawToken || '')).digest('hex');
}

function classifyRisk(action) {
  return ACTION_RISK_MAP[action] || RISK_LEVELS.MEDIUM;
}

function getPermissionSettings() {
  const saved = readJson(SETTINGS_FILE, {});
  const ttl = Number(saved?.tokenTtlMs);
  return {
    autoApproveLowRisk: typeof saved?.autoApproveLowRisk === 'boolean' ? saved.autoApproveLowRisk : DEFAULT_PERMISSION_SETTINGS.autoApproveLowRisk,
    requireApprovalMediumRisk: typeof saved?.requireApprovalMediumRisk === 'boolean' ? saved.requireApprovalMediumRisk : DEFAULT_PERMISSION_SETTINGS.requireApprovalMediumRisk,
    requireApprovalHighRisk: typeof saved?.requireApprovalHighRisk === 'boolean' ? saved.requireApprovalHighRisk : DEFAULT_PERMISSION_SETTINGS.requireApprovalHighRisk,
    // HARD INVARIANT: Critical actions ALWAYS require manual confirmation
    requireManualConfirmCritical: true,
    tokenTtlMs: Number.isFinite(ttl) ? Math.max(30000, Math.min(15 * 60 * 1000, ttl)) : DEFAULT_TOKEN_TTL_MS
  };
}

function updatePermissionSettings(patch = {}, { actorId = 'jwalant', fromAgent = null } = {}) {
  if (fromAgent) {
    recordAudit({ event: 'SETTINGS_CHANGE_BLOCKED', agentId: fromAgent, actorId, reason: 'Agents cannot modify permission settings.' });
    return { ok: false, statusCode: 403, error: 'Agents are not allowed to modify permission settings.' };
  }
  const current = getPermissionSettings();
  const requestedCriticalAuto = patch.requireManualConfirmCritical === false;
  const ttl = patch.tokenTtlMs !== undefined ? Number(patch.tokenTtlMs) : current.tokenTtlMs;
  const next = {
    autoApproveLowRisk: typeof patch.autoApproveLowRisk === 'boolean' ? patch.autoApproveLowRisk : current.autoApproveLowRisk,
    requireApprovalMediumRisk: typeof patch.requireApprovalMediumRisk === 'boolean' ? patch.requireApprovalMediumRisk : current.requireApprovalMediumRisk,
    requireApprovalHighRisk: typeof patch.requireApprovalHighRisk === 'boolean' ? patch.requireApprovalHighRisk : current.requireApprovalHighRisk,
    requireManualConfirmCritical: true, // Always locked true
    tokenTtlMs: Number.isFinite(ttl) ? Math.max(30000, Math.min(15 * 60 * 1000, ttl)) : current.tokenTtlMs,
    updatedAt: new Date().toISOString(),
    updatedBy: actorId
  };
  writeJsonAtomic(SETTINGS_FILE, next);
  recordAudit({
    event: 'PERMISSION_SETTINGS_UPDATED',
    actorId,
    riskLevel: RISK_LEVELS.LOW,
    note: requestedCriticalAuto ? 'Attempt to disable critical manual confirmation was blocked.' : 'Updated permission policy.'
  });
  return {
    ok: true,
    settings: next,
    warning: requestedCriticalAuto ? 'CRITICAL risk actions cannot be set to automatic approval; manual confirmation remains locked ON.' : null
  };
}

function loadApprovals() {
  const list = readJson(APPROVALS_FILE, []);
  return Array.isArray(list) ? list : [];
}

function saveApprovals(list) {
  writeJsonAtomic(APPROVALS_FILE, list.slice(0, MAX_APPROVAL_RECORDS));
}

function recordAudit(entry = {}) {
  const list = readJson(AUDIT_FILE, []);
  const safeList = Array.isArray(list) ? list : [];
  const rec = {
    auditId: makeUuid(),
    timestamp: new Date().toISOString(),
    event: entry.event || 'PERMISSION_EVENT',
    approvalId: entry.approvalId || null,
    tokenId: entry.tokenId || null,
    taskId: entry.taskId || null,
    requestId: entry.requestId || null,
    agentId: entry.agentId || null,
    action: entry.action || null,
    targetResource: entry.targetResource || null,
    riskLevel: entry.riskLevel || null,
    actorId: entry.actorId || null,
    decision: entry.decision || null,
    note: entry.note || entry.reason || null
  };
  safeList.unshift(rec);
  writeJsonAtomic(AUDIT_FILE, safeList.slice(0, MAX_AUDIT_RECORDS));
  return rec;
}

function getAuditLog(limit = 50) {
  const list = readJson(AUDIT_FILE, []);
  const safeList = Array.isArray(list) ? list : [];
  return safeList.slice(0, Math.min(MAX_AUDIT_RECORDS, Math.max(1, Number(limit) || 50)));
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
    if (item.token && !item.token.used && new Date(item.token.expiresAt).getTime() <= now) {
      item.token.expired = true;
      changed = true;
    }
  }
  return changed;
}

function sanitizeApprovalPublic(item) {
  if (!item) return null;
  const copy = { ...item };
  if (copy.token) {
    // Never expose tokenHash in API responses
    const { tokenHash, ...meta } = copy.token;
    copy.token = meta;
  }
  return copy;
}

function checkRequiresApproval(action) {
  const riskLevel = classifyRisk(action);
  const settings = getPermissionSettings();

  if (riskLevel === RISK_LEVELS.LOW) {
    return {
      riskLevel,
      requiresApproval: !settings.autoApproveLowRisk,
      requiresStrongConfirm: false,
      reason: settings.autoApproveLowRisk
        ? 'LOW risk read-only or public operation.'
        : 'User policy requires manual approval even for LOW risk operations.'
    };
  }
  if (riskLevel === RISK_LEVELS.MEDIUM) {
    return {
      riskLevel,
      requiresApproval: settings.requireApprovalMediumRisk,
      requiresStrongConfirm: false,
      reason: settings.requireApprovalMediumRisk
        ? 'MEDIUM risk action modifies state or executes approved scripts.'
        : 'User policy allows automatic execution for MEDIUM risk operations.'
    };
  }
  if (riskLevel === RISK_LEVELS.HIGH) {
    return {
      riskLevel,
      requiresApproval: settings.requireApprovalHighRisk,
      requiresStrongConfirm: true,
      reason: 'HIGH risk destructive, external, or privileged action requires explicit confirmation.'
    };
  }
  // CRITICAL: always requires manual approval + destructive confirmation, ignoring toggles
  return {
    riskLevel: RISK_LEVELS.CRITICAL,
    requiresApproval: true,
    requiresStrongConfirm: true,
    reason: 'CRITICAL risk security-policy, credential, or destructive system-wide action ALWAYS requires manual confirmation.'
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
  requiredPermissions = [],
  ttlMs = DEFAULT_APPROVAL_TTL_MS,
  ownerId = 'jwalant',
  executionEnvironment = 'CLOUD'
}) {
  const list = loadApprovals();
  expireStaleApprovals(list);

  const normalizedRisk = Object.values(RISK_LEVELS).includes(riskLevel) ? riskLevel : RISK_LEVELS.MEDIUM;
  const approval = {
    approvalId: `apr_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
    taskId,
    requestId,
    agentId,
    proposedAction,
    targetResource: String(targetResource || 'general').slice(0, 300),
    description: String(description || proposedAction).slice(0, 400),
    reason: String(reason || `Requires ${normalizedRisk} risk approval.`).slice(0, 300),
    riskLevel: normalizedRisk,
    requiredPermissions: Array.isArray(requiredPermissions) ? requiredPermissions.map(String) : [],
    requiresStrongConfirm: normalizedRisk === RISK_LEVELS.HIGH || normalizedRisk === RISK_LEVELS.CRITICAL,
    executionEnvironment,
    ownerId,
    status: 'PENDING', // PENDING | APPROVED | REJECTED | CANCELLED | EXPIRED | CONSUMED
    token: null, // Populated strictly upon APPROVED decision
    createdAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + Math.max(30000, ttlMs)).toISOString(),
    decidedAt: null,
    decidedBy: null,
    consumedAt: null
  };

  list.unshift(approval);
  saveApprovals(list);
  recordAudit({
    event: 'APPROVAL_REQUESTED',
    approvalId: approval.approvalId,
    taskId,
    requestId,
    agentId,
    action: proposedAction,
    targetResource: approval.targetResource,
    riskLevel: normalizedRisk,
    actorId: ownerId
  });
  logEvent('info', 'permission.approval_requested', {
    requestId,
    taskId,
    agentId,
    environment: executionEnvironment,
    riskLevel: normalizedRisk,
    action: proposedAction
  });
  return sanitizeApprovalPublic(approval);
}

function mintSingleUseToken(item) {
  const settings = getPermissionSettings();
  const rawToken = `ptk_${crypto.randomBytes(24).toString('hex')}`;
  const tokenId = makeUuid();
  const expiresAt = new Date(Date.now() + settings.tokenTtlMs).toISOString();
  item.token = {
    tokenId,
    tokenHash: hashToken(rawToken),
    userId: item.ownerId,
    taskId: item.taskId,
    requestId: item.requestId,
    exactAction: item.proposedAction,
    targetResource: item.targetResource,
    allowedScope: item.executionEnvironment,
    issuedAt: new Date().toISOString(),
    expiresAt,
    used: false,
    expired: false,
    consumedAt: null
  };
  return rawToken;
}

function decideApproval(approvalId, { decision, decidedBy = 'jwalant', confirmDestructive = false, taskId, action, targetResource, fromAgent = null } = {}) {
  if (fromAgent) {
    recordAudit({ event: 'AGENT_SELF_APPROVAL_BLOCKED', approvalId, agentId: fromAgent, actorId: decidedBy });
    return { ok: false, statusCode: 403, error: 'Agents are strictly prohibited from granting or deciding permissions.' };
  }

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
    item.status = normalized === 'cancel' ? 'CANCELLED' : 'REJECTED';
    item.token = null; // Rejected/cancelled requests NEVER receive valid tokens
    item.decidedAt = new Date().toISOString();
    item.decidedBy = decidedBy;
    saveApprovals(list);
    recordAudit({
      event: item.status === 'CANCELLED' ? 'APPROVAL_CANCELLED' : 'APPROVAL_REJECTED',
      approvalId: item.approvalId,
      taskId: item.taskId,
      requestId: item.requestId,
      agentId: item.agentId,
      action: item.proposedAction,
      targetResource: item.targetResource,
      riskLevel: item.riskLevel,
      actorId: decidedBy,
      decision: item.status
    });
    logEvent('info', 'permission.approval_rejected', {
      requestId: item.requestId,
      taskId: item.taskId,
      agentId: item.agentId,
      riskLevel: item.riskLevel
    });
    return { ok: true, decision: item.status, approval: sanitizeApprovalPublic(item), permissionToken: null };
  }

  if (normalized !== 'approve') {
    return { ok: false, statusCode: 400, error: 'Decision must be "approve", "reject", or "cancel".' };
  }

  if (item.requiresStrongConfirm && confirmDestructive !== true) {
    return {
      ok: false,
      statusCode: 400,
      error: `${item.riskLevel} risk action requires explicit confirmDestructive: true acknowledgement.`
    };
  }

  item.status = 'APPROVED';
  item.decidedAt = new Date().toISOString();
  item.decidedBy = decidedBy;
  const permissionToken = mintSingleUseToken(item);
  saveApprovals(list);

  recordAudit({
    event: 'APPROVAL_GRANTED',
    approvalId: item.approvalId,
    tokenId: item.token.tokenId,
    taskId: item.taskId,
    requestId: item.requestId,
    agentId: item.agentId,
    action: item.proposedAction,
    targetResource: item.targetResource,
    riskLevel: item.riskLevel,
    actorId: decidedBy,
    decision: 'APPROVED'
  });
  logEvent('info', 'permission.approval_granted', {
    requestId: item.requestId,
    taskId: item.taskId,
    agentId: item.agentId,
    riskLevel: item.riskLevel
  });
  return { ok: true, decision: 'APPROVED', approval: sanitizeApprovalPublic(item), permissionToken };
}

/**
 * Validate and consume a short-lived, single-use permission token exactly once.
 */
function validateAndConsumeToken(rawToken, { userId, taskId, requestId, action, targetResource, scope } = {}) {
  if (!rawToken || typeof rawToken !== 'string') {
    return { ok: false, error_code: 'TOKEN_MISSING', error: 'Permission token is required.' };
  }
  const incomingHash = hashToken(rawToken);
  const list = loadApprovals();
  const changed = expireStaleApprovals(list);
  const item = list.find(a => a.token && a.token.tokenHash && a.token.tokenHash.length === incomingHash.length &&
    crypto.timingSafeEqual(Buffer.from(a.token.tokenHash, 'hex'), Buffer.from(incomingHash, 'hex')));

  if (!item || !item.token) {
    if (changed) saveApprovals(list);
    return { ok: false, error_code: 'TOKEN_INVALID', error: 'Permission token is invalid or unrecognized.' };
  }
  if (item.status !== 'APPROVED') {
    return { ok: false, error_code: 'TOKEN_NOT_ACTIVE', error: `Token cannot be used while approval status is ${item.status}.` };
  }
  if (item.token.used) {
    return { ok: false, error_code: 'TOKEN_ALREADY_USED', error: 'Permission token has already been consumed and cannot be reused.' };
  }
  if (item.token.expired || new Date(item.token.expiresAt).getTime() <= Date.now()) {
    item.token.expired = true;
    saveApprovals(list);
    return { ok: false, error_code: 'TOKEN_EXPIRED', error: 'Permission token has expired.' };
  }
  if (userId && item.token.userId !== userId) {
    return { ok: false, error_code: 'TOKEN_USER_MISMATCH', error: 'Permission token user mismatch.' };
  }
  if (taskId && item.token.taskId !== taskId) {
    return { ok: false, error_code: 'TOKEN_TASK_MISMATCH', error: 'Permission token taskId mismatch.' };
  }
  if (requestId && item.token.requestId !== requestId) {
    return { ok: false, error_code: 'TOKEN_REQUEST_MISMATCH', error: 'Permission token requestId mismatch.' };
  }
  if (action && item.token.exactAction !== action) {
    return { ok: false, error_code: 'TOKEN_ACTION_MISMATCH', error: 'Permission token cannot authorize a different action.' };
  }
  if (targetResource && item.token.targetResource !== targetResource) {
    return { ok: false, error_code: 'TOKEN_RESOURCE_MISMATCH', error: 'Permission token cannot authorize a different resource.' };
  }
  if (scope && item.token.allowedScope !== scope) {
    return { ok: false, error_code: 'TOKEN_SCOPE_MISMATCH', error: 'Permission token execution scope mismatch.' };
  }

  // Consume single-use token atomically
  item.token.used = true;
  item.token.consumedAt = new Date().toISOString();
  item.status = 'CONSUMED';
  item.consumedAt = item.token.consumedAt;
  saveApprovals(list);

  recordAudit({
    event: 'TOKEN_CONSUMED',
    approvalId: item.approvalId,
    tokenId: item.token.tokenId,
    taskId: item.taskId,
    requestId: item.requestId,
    agentId: item.agentId,
    action: item.proposedAction,
    targetResource: item.targetResource,
    riskLevel: item.riskLevel,
    actorId: item.ownerId
  });
  return { ok: true, approval: sanitizeApprovalPublic(item), tokenId: item.token.tokenId };
}

function consumeApprovalForExecution(approvalId, { taskId, action, targetResource, permissionToken = null }) {
  const list = loadApprovals();
  expireStaleApprovals(list);
  const item = list.find(a => a.approvalId === approvalId);
  if (!item) return { ok: false, error: 'Approval not found.' };
  if (permissionToken) {
    return validateAndConsumeToken(permissionToken, { taskId, action, targetResource });
  }
  if (item.status !== 'APPROVED') return { ok: false, error: `Approval status is ${item.status}; execution blocked.` };
  if (item.taskId !== taskId || item.proposedAction !== action || item.targetResource !== targetResource) {
    return { ok: false, error: 'Approval scope mismatch; execution blocked.' };
  }
  item.status = 'CONSUMED';
  item.consumedAt = new Date().toISOString();
  if (item.token) {
    item.token.used = true;
    item.token.consumedAt = item.consumedAt;
  }
  saveApprovals(list);
  return { ok: true, approval: sanitizeApprovalPublic(item) };
}

function listApprovals({ status = null, limit = 50 } = {}) {
  const list = loadApprovals();
  if (expireStaleApprovals(list)) saveApprovals(list);
  const filtered = status ? list.filter(a => a.status === status) : list;
  return filtered.slice(0, Math.min(200, Math.max(1, Number(limit) || 50))).map(sanitizeApprovalPublic);
}

module.exports = {
  ACTION_RISK_MAP,
  DEFAULT_PERMISSION_SETTINGS,
  classifyRisk,
  getPermissionSettings,
  updatePermissionSettings,
  checkRequiresApproval,
  createApprovalRequest,
  decideApproval,
  validateAndConsumeToken,
  consumeApprovalForExecution,
  listApprovals,
  getAuditLog
};
