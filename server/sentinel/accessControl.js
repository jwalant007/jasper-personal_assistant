/**
 * J.A.S.P.E.R. OS — Sprint 04 Part 04: Centralized Access Control & RBAC
 *
 * Roles: owner | admin | user | automation_agent | readonly
 * Least-privilege defaults; no agent may self-escalate privileges.
 */
'use strict';

const monitor = require('./securityMonitor');

const ROLES = Object.freeze({
  OWNER: 'owner',
  ADMIN: 'admin',
  USER: 'user',
  AUTOMATION_AGENT: 'automation_agent',
  READONLY: 'readonly'
});

const ROLE_PERMISSIONS = Object.freeze({
  owner: new Set(['*']),
  admin: new Set([
    'sentinel:read', 'sentinel:alerts', 'sentinel:incidents_manage', 'sentinel:sessions_read',
    'sentinel:sessions_revoke', 'sentinel:files_scan', 'sentinel:ai_scan', 'automation:read',
    'automation:execute', 'intelligence:read', 'intelligence:write', 'backup:read', 'backup:create'
  ]),
  user: new Set([
    'sentinel:read', 'sentinel:alerts', 'sentinel:sessions_read', 'sentinel:sessions_revoke',
    'sentinel:files_scan', 'sentinel:ai_scan', 'automation:read', 'automation:execute',
    'intelligence:read', 'intelligence:write', 'backup:read', 'backup:create', 'privacy:export'
  ]),
  automation_agent: new Set([
    'automation:read', 'automation:execute_approved', 'sentinel:files_scan', 'sentinel:ai_scan'
  ]),
  readonly: new Set([
    'sentinel:read', 'sentinel:alerts', 'automation:read', 'intelligence:read', 'backup:read'
  ])
});

function hasPermission({ role = 'readonly', permission, fromAgent = null } = {}) {
  const normRole = String(role || 'readonly').toLowerCase();
  // Agents are strictly capped at automation_agent least-privilege even if a request claims higher role
  const effectiveRole = fromAgent ? ROLES.AUTOMATION_AGENT : (ROLE_PERMISSIONS[normRole] ? normRole : ROLES.READONLY);
  const perms = ROLE_PERMISSIONS[effectiveRole];
  const allowed = perms.has('*') || perms.has(permission);

  if (!allowed) {
    monitor.recordSecurityEvent({
      ownerId: fromAgent || effectiveRole,
      category: 'rbac',
      eventType: 'rbac.permission_denied',
      severity: fromAgent ? 'HIGH' : 'MEDIUM',
      message: `Role "${effectiveRole}" denied permission "${permission}".`,
      metadata: { requestedRole: normRole, effectiveRole, permission, fromAgent: Boolean(fromAgent) }
    });
  }
  return { allowed, effectiveRole, permission };
}

function checkResourceOwnership({ callerUserId, resourceOwnerId, allowElevatedRead = false, callerRole = 'user' } = {}) {
  const caller = String(callerUserId || '').trim().toLowerCase();
  const owner = String(resourceOwnerId || '').trim().toLowerCase();
  if (!caller || !owner) return { allowed: false, reason: 'Missing caller or resource owner.' };
  if (caller === owner) return { allowed: true, reason: 'owner_match' };
  if (allowElevatedRead && String(callerRole).toLowerCase() === ROLES.OWNER) {
    return { allowed: true, reason: 'explicit_elevated_policy' };
  }
  return { allowed: false, reason: 'cross_user_denied' };
}

function getRoleMatrix() {
  const out = {};
  for (const [role, set] of Object.entries(ROLE_PERMISSIONS)) {
    out[role] = [...set];
  }
  return out;
}

module.exports = {
  ROLES,
  ROLE_PERMISSIONS,
  hasPermission,
  checkResourceOwnership,
  getRoleMatrix
};
