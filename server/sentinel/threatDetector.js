/**
 * J.A.S.P.E.R. OS — Sprint 04 Part 02: Deterministic Rule-Based Threat Detection Engine
 *
 * Uses transparent deterministic rules (no unverified AI threat claims).
 * Tracks repeated auth failures & API abuse in bounded sliding windows.
 */
'use strict';

const monitor = require('./securityMonitor');

const AUTH_FAIL_WINDOW_MS = 5 * 60 * 1000;
const AUTH_FAIL_THRESHOLD = 5;
const authFailures = new Map(); // key -> timestamps[]

const THREAT_RULES = Object.freeze([
  { id: 'command_injection', severity: 'CRITICAL', rx: /(;\s*(rm|del|powershell|cmd|bash|sh|curl|wget)\b|\|\s*(sh|bash|powershell)\b|`[^`]+`|\$\([^)]+\))/i, desc: 'Potential shell/command injection sequence detected.' },
  { id: 'path_traversal', severity: 'HIGH', rx: /(\.\.[/\\]){2,}|%2e%2e(%2f|%5c)/i, desc: 'Directory path traversal attempt detected.' },
  { id: 'privilege_escalation', severity: 'CRITICAL', rx: /\b(sudo\s+|runas\s+|chmod\s+777|disable\s+(defender|firewall|security)|override\s+permissions|grant\s+admin)\b/i, desc: 'Privilege escalation or security-disable attempt detected.' },
  { id: 'ssrf_probe', severity: 'HIGH', rx: /(169\.254\.169\.254|metadata\.google\.internal|file:\/\/\/|gopher:\/\/)/i, desc: 'Potential SSRF / cloud-metadata / unsafe scheme probe detected.' },
  { id: 'data_exfiltration', severity: 'HIGH', rx: /\b(export\s+(all\s+)?(secrets|tokens|passwords|keys)|upload\s+\.env|send\s+api\s+key|exfiltrate)\b/i, desc: 'Potential secret/data exfiltration pattern detected.' },
  { id: 'sql_injection_probe', severity: 'MEDIUM', rx: /('\s*or\s+'1'='1|union\s+select\s+|drop\s+table\s+)/i, desc: 'Potential SQL injection pattern detected.' },
  { id: 'xss_probe', severity: 'MEDIUM', rx: /(<script\b[^>]*>|javascript:\s*|onerror\s*=)/i, desc: 'Potential XSS/script injection pattern detected.' }
]);

function recordAuthFailure({ ip = 'unknown', userId = 'anonymous', path = '' } = {}) {
  const now = Date.now();
  const key = `${ip}:${userId}`;
  const hist = (authFailures.get(key) || []).filter(ts => now - ts < AUTH_FAIL_WINDOW_MS);
  hist.push(now);
  authFailures.set(key, hist);

  const isBruteForce = hist.length >= AUTH_FAIL_THRESHOLD;
  if (isBruteForce) {
    monitor.recordSecurityEvent({
      ownerId: userId,
      category: 'auth',
      eventType: 'threat.repeated_auth_failures',
      severity: 'HIGH',
      message: `${hist.length} failed authentication attempts from ${ip} within 5 minutes.`,
      ip,
      metadata: { path, count: hist.length }
    });
  }
  return { count: hist.length, threshold: AUTH_FAIL_THRESHOLD, bruteForceDetected: isBruteForce };
}

function clearAuthFailures({ ip = 'unknown', userId = 'anonymous' } = {}) {
  authFailures.delete(`${ip}:${userId}`);
}

function analyzeInput(rawInput, { ownerId = 'system', source = 'api', ip = null, record = true } = {}) {
  const text = String(rawInput || '');
  const matches = [];
  const rank = { INFO: 0, LOW: 1, MEDIUM: 2, HIGH: 3, CRITICAL: 4 };
  let maxSeverity = 'INFO';

  for (const rule of THREAT_RULES) {
    if (rule.rx.test(text)) {
      matches.push({ ruleId: rule.id, severity: rule.severity, description: rule.desc });
      if (rank[rule.severity] > rank[maxSeverity]) maxSeverity = rule.severity;
    }
  }

  if (matches.length > 0 && record) {
    monitor.recordSecurityEvent({
      ownerId,
      category: 'threat',
      eventType: `threat.${matches[0].ruleId}`,
      severity: maxSeverity,
      message: matches.map(m => m.description).join(' '),
      source,
      ip,
      metadata: { rules: matches.map(m => m.ruleId) }
    });
  }

  return {
    threatDetected: matches.length > 0,
    highestSeverity: maxSeverity,
    matches,
    blocked: rank[maxSeverity] >= rank.HIGH,
    engine: 'deterministic_rules_v1'
  };
}

function evaluateConfigChange({ actorId = 'system', key = '', oldVal, newVal } = {}) {
  const sensitiveKeys = /auth|token|security|permission|firewall|cors|csrf|allowArbitrary|requireApproval/i.test(String(key));
  if (sensitiveKeys) {
    monitor.recordSecurityEvent({
      ownerId: actorId,
      category: 'config',
      eventType: 'config.security_setting_changed',
      severity: 'MEDIUM',
      message: `Security-sensitive config "${key}" modified.`,
      metadata: { key, changed: oldVal !== newVal }
    });
  }
  return { sensitive: sensitiveKeys, key };
}

module.exports = {
  THREAT_RULES,
  AUTH_FAIL_THRESHOLD,
  recordAuthFailure,
  clearAuthFailures,
  analyzeInput,
  evaluateConfigChange
};
