/**
 * J.A.S.P.E.R. OS — Sprint 04 Part 11: Automation Security Supervision
 *
 * Pre-execution deterministic gate integrating Sprint 03 securityPolicy +
 * SENTINEL RBAC + threatDetector + aiSecurity without bypassing approvalManager.
 */
'use strict';

const { classifyActionRisk, requiresApprovalForAction, checkFilePath, validateBrowserUrl } = require('../automation/securityPolicy');
const { hasPermission } = require('./accessControl');
const threatDetector = require('./threatDetector');
const aiSecurity = require('./aiSecurity');
const monitor = require('./securityMonitor');

function superviseAutomationAction({
  ownerId,
  role = 'user',
  action,
  targetResource = '',
  inputText = '',
  fromAgent = null,
  hasUserApproval = false
} = {}) {
  // 1. RBAC check (agents cannot self-escalate)
  const requiredPerm = fromAgent ? 'automation:execute_approved' : 'automation:execute';
  const rbac = hasPermission({ role, permission: requiredPerm, fromAgent });
  if (!rbac.allowed) {
    return { allowed: false, decision: 'DENY_RBAC', reason: `Role "${rbac.effectiveRole}" cannot execute "${action}".` };
  }

  // 2. Threat & prompt-injection inspection on target/input
  const threat = threatDetector.analyzeInput(`${targetResource} ${inputText}`, { ownerId, source: 'automation_guard' });
  if (threat.blocked) {
    return { allowed: false, decision: 'DENY_THREAT', threat, reason: `Blocked by deterministic threat rule: ${threat.matches.map(m => m.ruleId).join(', ')}` };
  }

  const aiCheck = aiSecurity.scanPrompt(inputText, { ownerId, source: fromAgent ? 'agent' : 'user_input' });
  if (aiCheck.blocked) {
    return { allowed: false, decision: 'DENY_AI_POLICY', aiCheck, reason: 'Blocked potential prompt injection or approval-bypass attempt.' };
  }

  // 3. Target resource validation
  if (action.startsWith('files:') && targetResource) {
    const fCheck = checkFilePath(targetResource);
    if (!fCheck.ok) {
      monitor.recordSecurityEvent({ ownerId, category: 'automation_guard', eventType: 'file_policy_blocked', severity: 'HIGH', message: fCheck.error });
      return { allowed: false, decision: 'DENY_FILE_POLICY', reason: fCheck.error };
    }
  }
  if (action.startsWith('browser:') && /^https?:/i.test(String(targetResource))) {
    const bCheck = validateBrowserUrl(targetResource, { action });
    if (!bCheck.ok) {
      return { allowed: false, decision: 'DENY_DOMAIN_POLICY', reason: bCheck.error };
    }
  }

  // 4. Risk & approval check (never bypasses approvalManager)
  const risk = classifyActionRisk(action);
  const gate = requiresApprovalForAction(action);
  if (gate.required && !hasUserApproval) {
    return {
      allowed: false,
      decision: 'REQUIRE_APPROVAL',
      riskLevel: risk,
      reason: gate.reason
    };
  }

  return {
    allowed: true,
    decision: 'ALLOW',
    riskLevel: risk,
    reason: 'Passed SENTINEL pre-execution supervision.'
  };
}

module.exports = {
  superviseAutomationAction
};
