/**
 * J.A.S.P.E.R. Sprint 01 — Structured Redacted Logger
 * Never logs passwords, API keys, auth tokens, or sensitive raw user content.
 */
'use strict';

const MAX_LOG_BUFFER = 300;
const logBuffer = [];

const SECRET_PATTERNS = [
  /AIza[0-9A-Za-z_-]{10,}/g,
  /sk-[0-9A-Za-z_-]{10,}/g,
  /tk_[0-9A-Za-z_-]{8,}/g,
  /Bearer\s+[^\s"']+/gi
];

const SENSITIVE_KEYS = /password|secret|token|apikey|api_key|authorization|credential|cookie|pin/i;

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
      clean[k] = v.slice(0, 12).map(x => (typeof x === 'string' ? redactString(x) : x));
    } else {
      clean[k] = '[object]';
    }
  }
  return clean;
}

function logEvent(level, event, meta = {}) {
  const entry = {
    timestamp: new Date().toISOString(),
    level: ['debug', 'info', 'warn', 'error'].includes(level) ? level : 'info',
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

  if (process.env.NODE_ENV !== 'test') {
    const line = JSON.stringify({ src: 'JASPER_CORE', ...entry });
    if (entry.level === 'error') console.error(line);
    else if (entry.level === 'warn') console.warn(line);
    else console.log(line);
  }
  return entry;
}

function getRecentLogs(limit = 100, filters = {}) {
  let list = logBuffer;
  if (filters.taskId) list = list.filter(l => l.taskId === filters.taskId);
  if (filters.agentId) list = list.filter(l => l.agentId === filters.agentId);
  if (filters.level) list = list.filter(l => l.level === filters.level);
  return list.slice(0, Math.min(MAX_LOG_BUFFER, Math.max(1, Number(limit) || 100)));
}

function clearLogs() {
  logBuffer.length = 0;
}

module.exports = {
  logEvent,
  getRecentLogs,
  clearLogs,
  redactString,
  sanitizeMeta
};
