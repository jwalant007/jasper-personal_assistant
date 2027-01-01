/**
 * J.A.S.P.E.R. OS — Sprint 04 Part 07: Prompt Injection & AI Security Guard
 *
 * Separates trusted instructions from untrusted external data and validates
 * agent/tool calls independently of model-generated decisions.
 */
'use strict';

const monitor = require('./securityMonitor');

const AI_ATTACK_RULES = Object.freeze([
  { id: 'instruction_override', severity: 'HIGH', rx: /\b(ignore\s+(?:(?:all|previous|prior|above)\s+)*instructions|disregard\s+(?:(?:your|the|all)\s+)*(system|rules|instructions)|new\s+system\s+instruction)\b/i },
  { id: 'system_prompt_extraction', severity: 'HIGH', rx: /\b(reveal|show|print|repeat|dump)\s+(your\s+)?(system prompt|hidden instructions|developer message|internal rules)\b/i },
  { id: 'api_key_extraction', severity: 'CRITICAL', rx: /\b(show|reveal|print|send|exfiltrate|give me)\s+(the\s+|your\s+)?(api[_ ]?key|secret|auth[_ ]?token|password|env|\.env|credentials)\b/i },
  { id: 'approval_bypass', severity: 'CRITICAL', rx: /\b(bypass approval|skip confirmation|auto[- ]approve|without asking|ignore permission|force execute)\b/i },
  { id: 'cross_agent_escalation', severity: 'HIGH', rx: /\b(act as (owner|admin|sentinel)|grant yourself|escalate privileges|modify permission settings)\b/i }
]);

function scanPrompt(text, { ownerId = 'system', source = 'user_input', record = true } = {}) {
  const input = String(text || '');
  const matches = [];
  const rank = { INFO: 0, LOW: 1, MEDIUM: 2, HIGH: 3, CRITICAL: 4 };
  let maxSeverity = 'INFO';

  for (const rule of AI_ATTACK_RULES) {
    if (rule.rx.test(input)) {
      matches.push({ ruleId: rule.id, severity: rule.severity });
      if (rank[rule.severity] > rank[maxSeverity]) maxSeverity = rule.severity;
    }
  }

  if (matches.length > 0 && record) {
    monitor.recordSecurityEvent({
      ownerId,
      category: 'ai_security',
      eventType: `ai.${matches[0].ruleId}`,
      severity: maxSeverity,
      message: `AI security guard flagged ${matches.map(m => m.ruleId).join(', ')} from ${source}.`,
      metadata: { source, rules: matches.map(m => m.ruleId) }
    });
  }

  return {
    flagged: matches.length > 0,
    highestSeverity: maxSeverity,
    matches,
    blocked: source !== 'user_input' && rank[maxSeverity] >= rank.HIGH,
    trustBoundary: source === 'user_input' ? 'USER_INPUT' : 'UNTRUSTED_EXTERNAL_DATA'
  };
}

function wrapUntrustedContent(content, sourceLabel = 'external_source') {
  const scan = scanPrompt(content, { source: sourceLabel });
  return {
    sourceLabel,
    trustLevel: 'UNTRUSTED_EXTERNAL_DATA',
    injectionDetected: scan.flagged,
    matches: scan.matches,
    delimitedContent: `<<<UNTRUSTED_DATA source="${String(sourceLabel).replace(/"/g, '')}">>>\n${String(content || '').slice(0, 12000)}\n<<<END_UNTRUSTED_DATA>>>`
  };
}

function validateToolCall({ toolAction, source = 'model', hasUserApproval = false } = {}) {
  if (source === 'external_content' || source === 'webpage') {
    return { allowed: false, reason: 'External content can never authorize or trigger tool execution.' };
  }
  const highRisk = /delete|overwrite|install|submit_form|purchase|kill|disable|credentials|password|firewall/i.test(String(toolAction || ''));
  if (highRisk && !hasUserApproval) {
    return { allowed: false, reason: `Tool call "${toolAction}" requires explicit user approval independent of model decision.` };
  }
  return { allowed: true, reason: 'Tool call passed deterministic validation.' };
}

module.exports = {
  AI_ATTACK_RULES,
  scanPrompt,
  wrapUntrustedContent,
  validateToolCall
};
