/**
 * J.A.S.P.E.R. Sprint 01 — Part 7: Centralized Logging & Protected Security Audit Service
 *
 * Severity levels: DEBUG, INFO, WARNING, ERROR, CRITICAL
 *
 * Features:
 *   - Structured JSON logs with timestamps, requestId, taskId, agentId, environment, durationMs
 *   - Automatic redaction of passwords, API keys, tokens, auth headers & sensitive personal fields
 *   - Configurable log retention & file rotation (prevents unlimited growth)
 *   - Separate, append-only immutable Security Audit Log (agents cannot modify or delete!)
 *   - Permission guard preventing agents from accessing restricted audit records
 */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { DATA_DIR, ensureDir } = require('../os4/storage');

const MAX_LOG_BUFFER = Number(process.env.JASPER_LOG_BUFFER_SIZE) || 500;
const MAX_LOG_FILE_BYTES = Number(process.env.JASPER_LOG_MAX_BYTES) || 512 * 1024; // 512 KB
const MAX_RETENTION_DAYS = Number(process.env.JASPER_LOG_RETENTION_DAYS) || 7;

const DIAG_LOG_FILE = path.join(DATA_DIR, 'core_diagnostic.jsonl');
const DIAG_ROTATED_FILE = path.join(DATA_DIR, 'core_diagnostic.jsonl.1');
const SECURITY_AUDIT_FILE = path.join(DATA_DIR, 'core_security_audit.jsonl');

const logBuffer = [];
const securityAuditBuffer = [];

const SEVERITY_MAP = Object.freeze({
  debug: { level: 'debug', severity: 'DEBUG' },
  info: { level: 'info', severity: 'INFO' },
  warn: { level: 'warn', severity: 'WARNING' },
  warning: { level: 'warn', severity: 'WARNING' },
  error: { level: 'error', severity: 'ERROR' },
  critical: { level: 'critical', severity: 'CRITICAL' }
});

const SECRET_PATTERNS = [
  /AIza[0-9A-Za-z_-]{10,}/g,
  /sk-[0-9A-Za-z_-]{10,}/g,
  /tk_[0-9A-Za-z_-]{8,}/g,
  /ptk_[0-9A-Fa-f]{12,}/g,
  /Bearer\s+[^\s"']+/gi,
  /(password|api[_-]?key|access[_-]?token|secret|authorization)\s*[:=]\s*[^\s,;]+/gi,
  /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g
];

const SENSITIVE_KEYS = /password|secret|token|apikey|api_key|authorization|credential|cookie|pin|privatemessage|private_message|rawcontent|raw_content|ssn|cardnumber|phone/i;

function redactString(val) {
  let s = String(val ?? '');
  for (const rx of SECRET_PATTERNS) {
    s = s.replace(rx, '***');
  }
  return s.length > 400 ? `${s.slice(0, 400)}…` : s;
}

function sanitizeMeta(meta) {
  if (!meta || typeof meta !== 'object') return {};
  const clean = {};
  for (const [k, v] of Object.entries(meta)) {
    if (SENSITIVE_KEYS.test(k)) {
      clean[k] = '***';
    } else if (v === null || v === undefined || typeof v === 'boolean' || typeof v === 'number') {
      clean[k] = v;
    } else if (typeof v === 'string') {
      clean[k] = redactString(v);
    } else if (Array.isArray(v)) {
      clean[k] = v.slice(0, 12).map(x => (typeof x === 'string' ? redactString(x) : (typeof x === 'object' ? '[object]' : x)));
    } else {
      clean[k] = '[object]';
    }
  }
  return clean;
}

function rotateIfNeeded(filePath, rotatedPath, maxBytes = MAX_LOG_FILE_BYTES) {
  try {
    if (!fs.existsSync(filePath)) return false;
    const stat = fs.statSync(filePath);
    if (stat.size >= maxBytes) {
      if (fs.existsSync(rotatedPath)) fs.unlinkSync(rotatedPath);
      fs.renameSync(filePath, rotatedPath);
      return true;
    }
  } catch {}
  return false;
}

function appendJsonLine(filePath, record, rotatedPath = null) {
  if (process.env.NODE_ENV === 'test' && !process.env.JASPER_LOG_PERSIST_IN_TEST) return;
  try {
    ensureDir(DATA_DIR);
    if (rotatedPath) rotateIfNeeded(filePath, rotatedPath);
    fs.appendFileSync(filePath, `${JSON.stringify(record)}\n`, 'utf8');
  } catch {}
}

function pruneOldEntriesInMemory(buffer) {
  const cutoff = Date.now() - MAX_RETENTION_DAYS * 24 * 60 * 60 * 1000;
  while (buffer.length > 0 && Date.parse(buffer[buffer.length - 1].timestamp) < cutoff) {
    buffer.pop();
  }
}

function logEvent(rawLevel, event, meta = {}) {
  const norm = SEVERITY_MAP[String(rawLevel || 'info').toLowerCase()] || SEVERITY_MAP.info;
  const entry = {
    timestamp: new Date().toISOString(),
    level: norm.level,
    severity: norm.severity,
    event: String(event || 'core.event'),
    requestId: meta.requestId || null,
    taskId: meta.taskId || null,
    agentId: meta.agentId || 'core',
    environment: meta.environment || null,
    durationMs: typeof meta.durationMs === 'number' ? meta.durationMs : null,
    meta: sanitizeMeta(meta)
  };

  logBuffer.unshift(entry);
  if (logBuffer.length > MAX_LOG_BUFFER) logBuffer.length = MAX_LOG_BUFFER;
  pruneOldEntriesInMemory(logBuffer);
  appendJsonLine(DIAG_LOG_FILE, entry, DIAG_ROTATED_FILE);

  // Mirror security-related events automatically into the separate protected audit log
  if (
    entry.event.startsWith('permission.') ||
    entry.event.startsWith('comm.unauthorized') ||
    entry.event.startsWith('comm.direct_bypass') ||
    entry.event.startsWith('local_runtime.unauthorized') ||
    entry.event.startsWith('cloud_runtime.privacy_blocked') ||
    entry.severity === 'CRITICAL'
  ) {
    logSecurityAudit(entry.event, meta, entry.severity);
  }

  if (process.env.NODE_ENV !== 'test') {
    const line = JSON.stringify({ src: 'JASPER_CORE', ...entry });
    if (entry.level === 'error' || entry.level === 'critical') console.error(line);
    else if (entry.level === 'warn') console.warn(line);
    else console.log(line);
  }
  return entry;
}

/**
 * Append-only immutable Security Audit Record (separate from diagnostic logs).
 * Agents are strictly prohibited from modifying or deleting audit records.
 */
function logSecurityAudit(event, meta = {}, severity = 'INFO') {
  const prevHash = securityAuditBuffer[0]?.recordHash || 'GENESIS';
  const payload = {
    auditId: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    severity: SEVERITY_MAP[String(severity || 'info').toLowerCase()]?.severity || 'INFO',
    event: String(event || 'security.event'),
    requestId: meta.requestId || null,
    taskId: meta.taskId || null,
    agentId: meta.agentId || 'core',
    actorId: meta.actorId || null,
    meta: sanitizeMeta(meta),
    prevHash
  };
  const recordHash = crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');
  const record = { ...payload, recordHash };

  securityAuditBuffer.unshift(record);
  if (securityAuditBuffer.length > MAX_LOG_BUFFER) securityAuditBuffer.length = MAX_LOG_BUFFER;
  appendJsonLine(SECURITY_AUDIT_FILE, record, null); // Security audit never silently truncated on rotation
  return record;
}

function getRecentLogs(limit = 100, filters = {}) {
  if (filters.fromAgent) {
    logSecurityAudit('logs.unauthorized_agent_read', { agentId: filters.fromAgent }, 'WARNING');
    return [];
  }
  let list = logBuffer;
  if (filters.taskId) list = list.filter(l => l.taskId === filters.taskId);
  if (filters.agentId) list = list.filter(l => l.agentId === filters.agentId);
  if (filters.level) {
    const target = SEVERITY_MAP[String(filters.level).toLowerCase()]?.level || String(filters.level).toLowerCase();
    list = list.filter(l => l.level === target);
  }
  if (filters.severity) {
    const targetSev = String(filters.severity).toUpperCase();
    list = list.filter(l => l.severity === targetSev);
  }
  return list.slice(0, Math.min(MAX_LOG_BUFFER, Math.max(1, Number(limit) || 100)));
}

function getRecentErrors(limit = 20) {
  return logBuffer.filter(l => l.level === 'error' || l.level === 'critical').slice(0, Math.max(1, Number(limit) || 20));
}

function getSecurityAuditLogs(limit = 100, { fromAgent = null, authorized = true } = {}) {
  if (fromAgent || !authorized) {
    logSecurityAudit('audit.unauthorized_access_blocked', { agentId: fromAgent || 'unknown' }, 'WARNING');
    return { ok: false, statusCode: 403, error_code: 'AUDIT_ACCESS_DENIED', error: 'Access to security audit records is restricted.' };
  }
  return {
    ok: true,
    records: securityAuditBuffer.slice(0, Math.min(MAX_LOG_BUFFER, Math.max(1, Number(limit) || 100)))
  };
}

function attemptModifyOrDeleteAudit({ actorId = 'unknown', fromAgent = null } = {}) {
  logSecurityAudit('audit.tamper_attempt_blocked', { actorId, agentId: fromAgent || 'core' }, 'CRITICAL');
  return {
    ok: false,
    statusCode: 403,
    error_code: 'AUDIT_IMMUTABLE',
    error: 'Security audit records are immutable and cannot be modified or deleted.'
  };
}

function getLogConfig() {
  return {
    maxBuffer: MAX_LOG_BUFFER,
    maxFileBytes: MAX_LOG_FILE_BYTES,
    retentionDays: MAX_RETENTION_DAYS,
    diagnosticCount: logBuffer.length,
    securityAuditCount: securityAuditBuffer.length
  };
}

function clearLogs() {
  logBuffer.length = 0;
}

module.exports = {
  SEVERITY_MAP,
  logEvent,
  logSecurityAudit,
  getRecentLogs,
  getRecentErrors,
  getSecurityAuditLogs,
  attemptModifyOrDeleteAudit,
  rotateIfNeeded,
  getLogConfig,
  clearLogs,
  redactString,
  sanitizeMeta
};
