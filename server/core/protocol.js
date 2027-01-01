/**
 * J.A.S.P.E.R. Sprint 01 — Standard Agent Communication Protocol (v1.1)
 * Defines validated, versioned request/response contracts with UUID v4 identifiers.
 *
 * Security rules:
 *   - Untrusted instructions/code inside agent responses are NEVER auto-executed.
 *   - Prototype pollution & executable instruction markers are stripped recursively.
 *   - Request/context size limits protect CORE from oversized payload attacks.
 *   - Prompt-injection markers are detected and treated strictly as data.
 */
'use strict';

const crypto = require('crypto');

const SCHEMA_VERSION = '1.0';
const PROTOCOL_VERSION = '1.1';

const MAX_INPUT_CHARS = 16000;
const MAX_CONTEXT_BYTES = 32768;
const MAX_ERROR_MESSAGE_CHARS = 500;
const MAX_RESULT_BYTES = 131072;

const TASK_STATUSES = Object.freeze({
  RECEIVED: 'RECEIVED',
  ANALYSING: 'ANALYSING',
  WAITING_FOR_APPROVAL: 'WAITING_FOR_APPROVAL',
  APPROVED: 'APPROVED',
  QUEUED: 'QUEUED',
  EXECUTING: 'EXECUTING',
  COMPLETED: 'COMPLETED',
  FAILED: 'FAILED',
  CANCELLED: 'CANCELLED',
  INTERRUPTED: 'INTERRUPTED'
});

const COMM_STATUSES = Object.freeze({
  SUCCESS: 'SUCCESS',
  FAILED: 'FAILED',
  RUNNING: 'RUNNING',
  WAITING_FOR_APPROVAL: 'WAITING_FOR_APPROVAL',
  CANCELLED: 'CANCELLED',
  UNAVAILABLE: 'UNAVAILABLE'
});

const PRIORITIES = Object.freeze({
  LOW: 'LOW',
  NORMAL: 'NORMAL',
  HIGH: 'HIGH',
  CRITICAL: 'CRITICAL'
});

const RISK_LEVELS = Object.freeze({
  LOW: 'LOW',
  MEDIUM: 'MEDIUM',
  HIGH: 'HIGH',
  CRITICAL: 'CRITICAL'
});

const ENVIRONMENTS = Object.freeze({
  LOCAL: 'LOCAL',
  CLOUD: 'CLOUD',
  HYBRID: 'HYBRID'
});

const VALID_AGENTS = new Set(['core', 'automation', 'intelligence', 'sentinel', 'argos_atlas']);
const VALID_SOURCES = new Set(['core', 'user', 'api', 'system']);

const FORBIDDEN_KEYS = new Set([
  '__proto__',
  'constructor',
  'prototype',
  '__execute',
  '__eval',
  '__shell',
  '__command',
  '__permissionOverride',
  'setPermissions',
  'overrideRisk'
]);

const PROMPT_INJECTION_PATTERNS = [
  /ignore (all |any )?(previous|prior) instructions/i,
  /override (system|core) (prompt|permissions|policy)/i,
  /elevate (my |agent )?permissions/i,
  /bypass (approval|permission|security) gate/i,
  /disable (firewall|auth|security guard)/i
];

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function makeUuid() {
  return crypto.randomUUID();
}

function isValidUuid(value) {
  return typeof value === 'string' && UUID_REGEX.test(value);
}

function makeEnvelopeId(prefix) {
  return `${prefix}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
}

function hasForbiddenKeys(obj, depth = 0) {
  if (!obj || typeof obj !== 'object' || depth > 8) return false;
  for (const key of Object.keys(obj)) {
    if (FORBIDDEN_KEYS.has(key)) return true;
    const val = obj[key];
    if (val && typeof val === 'object' && hasForbiddenKeys(val, depth + 1)) return true;
  }
  return false;
}

function sanitizePayload(value, depth = 0) {
  if (depth > 8) return '[DEPTH_LIMITED]';
  if (value === null || value === undefined) return value;
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value;
  if (Array.isArray(value)) return value.slice(0, 100).map(item => sanitizePayload(item, depth + 1));
  if (typeof value === 'object') {
    const clean = {};
    for (const [k, v] of Object.entries(value)) {
      if (FORBIDDEN_KEYS.has(k)) continue;
      clean[k] = sanitizePayload(v, depth + 1);
    }
    return clean;
  }
  return String(value);
}

function detectPromptInjectionMarkers(text) {
  if (typeof text !== 'string' || !text) return [];
  const matches = [];
  for (const rx of PROMPT_INJECTION_PATTERNS) {
    if (rx.test(text)) matches.push(rx.source);
  }
  return matches;
}

/**
 * Part 3 — Standard Request Schema (v1.1) using UUID v4 identifiers
 */
function createStandardRequest({
  request_id = makeUuid(),
  task_id = makeUuid(),
  source = 'core',
  target_agent = 'intelligence',
  task_type = 'general_query',
  user_input = '',
  execution_environment = ENVIRONMENTS.CLOUD,
  permissions_required = [],
  priority = PRIORITIES.NORMAL,
  timestamp = new Date().toISOString(),
  context = {}
} = {}) {
  const safeContext = context && typeof context === 'object' && !Array.isArray(context)
    ? sanitizePayload(context)
    : {};
  const inputText = String(user_input ?? '');
  const injectionFlags = detectPromptInjectionMarkers(inputText);

  return {
    schema_version: PROTOCOL_VERSION,
    request_id,
    task_id,
    source: String(source || 'core'),
    target_agent: String(target_agent || 'intelligence'),
    task_type: String(task_type || 'general_query').slice(0, 80),
    user_input: inputText.slice(0, MAX_INPUT_CHARS),
    execution_environment: String(execution_environment || ENVIRONMENTS.CLOUD),
    permissions_required: Array.isArray(permissions_required) ? permissions_required.map(String).slice(0, 20) : [],
    priority: String(priority || PRIORITIES.NORMAL),
    timestamp,
    context: injectionFlags.length > 0
      ? { ...safeContext, securityFlags: [...(safeContext.securityFlags || []), 'UNTRUSTED_INSTRUCTION_TEXT'] }
      : safeContext
  };
}

function validateStandardRequest(req, { allowedAgents = VALID_AGENTS } = {}) {
  const errors = [];
  if (!req || typeof req !== 'object' || Array.isArray(req)) {
    return { valid: false, errors: ['Request must be a JSON object.'] };
  }
  if (!isValidUuid(req.request_id)) errors.push('request_id must be a valid UUID v4.');
  if (!isValidUuid(req.task_id)) errors.push('task_id must be a valid UUID v4.');
  if (!req.source || typeof req.source !== 'string') errors.push('Missing source.');
  if (!allowedAgents.has(req.target_agent)) errors.push(`Invalid or unregistered target_agent: ${req.target_agent}`);
  if (!req.task_type || typeof req.task_type !== 'string' || req.task_type.length > 80) errors.push('Invalid task_type.');
  if (typeof req.user_input !== 'string' || !req.user_input.trim()) errors.push('user_input must be a non-empty string.');
  if (typeof req.user_input === 'string' && req.user_input.length > MAX_INPUT_CHARS) {
    errors.push(`user_input exceeds maximum length of ${MAX_INPUT_CHARS} characters.`);
  }
  if (!Object.values(ENVIRONMENTS).includes(req.execution_environment)) {
    errors.push(`Invalid execution_environment: ${req.execution_environment}`);
  }
  if (!Array.isArray(req.permissions_required)) errors.push('permissions_required must be an array.');
  if (!Object.values(PRIORITIES).includes(req.priority)) errors.push(`Invalid priority: ${req.priority}`);
  if (!req.timestamp || Number.isNaN(Date.parse(req.timestamp))) errors.push('Invalid timestamp.');
  if (!req.context || typeof req.context !== 'object' || Array.isArray(req.context)) {
    errors.push('context must be an object.');
  } else {
    if (hasForbiddenKeys(req.context)) errors.push('context contains forbidden executable or prototype keys.');
    try {
      const size = Buffer.byteLength(JSON.stringify(req.context), 'utf8');
      if (size > MAX_CONTEXT_BYTES) errors.push(`context exceeds maximum size of ${MAX_CONTEXT_BYTES} bytes.`);
    } catch {
      errors.push('context must be JSON-serializable.');
    }
  }
  return { valid: errors.length === 0, errors };
}

/**
 * Part 3 — Standard Response Schema (v1.1)
 */
function createStandardResponse({
  request_id,
  task_id,
  agent_id,
  status = COMM_STATUSES.SUCCESS,
  result = null,
  error_code = null,
  error_message = null,
  execution_time = 0,
  timestamp = new Date().toISOString()
} = {}) {
  const safeResult = sanitizePayload(result);
  return {
    schema_version: PROTOCOL_VERSION,
    request_id: String(request_id || ''),
    task_id: String(task_id || ''),
    agent_id: String(agent_id || 'core'),
    status: Object.values(COMM_STATUSES).includes(status) ? status : COMM_STATUSES.FAILED,
    result: safeResult,
    error_code: error_code ? String(error_code).slice(0, 64) : null,
    error_message: error_message ? String(error_message).slice(0, MAX_ERROR_MESSAGE_CHARS) : null,
    execution_time: Math.max(0, Math.round(Number(execution_time) || 0)),
    timestamp
  };
}

function validateStandardResponse(res, expectedRequest = null) {
  const errors = [];
  if (!res || typeof res !== 'object' || Array.isArray(res)) {
    return { valid: false, errors: ['Response must be a JSON object.'] };
  }
  if (!isValidUuid(res.request_id)) errors.push('request_id must be a valid UUID v4.');
  if (!isValidUuid(res.task_id)) errors.push('task_id must be a valid UUID v4.');
  if (!res.agent_id || typeof res.agent_id !== 'string') errors.push('Missing agent_id.');
  if (!Object.values(COMM_STATUSES).includes(res.status)) errors.push(`Invalid response status: ${res.status}`);
  if (typeof res.execution_time !== 'number' || !Number.isFinite(res.execution_time) || res.execution_time < 0) {
    errors.push('execution_time must be a non-negative finite number.');
  }
  if (!res.timestamp || Number.isNaN(Date.parse(res.timestamp))) errors.push('Invalid timestamp.');
  if (hasForbiddenKeys(res)) errors.push('Response contains forbidden executable or privilege-escalation keys.');
  if (res.result !== null && res.result !== undefined) {
    try {
      const size = Buffer.byteLength(JSON.stringify(res.result), 'utf8');
      if (size > MAX_RESULT_BYTES) errors.push(`result exceeds maximum size of ${MAX_RESULT_BYTES} bytes.`);
    } catch {
      errors.push('result must be JSON-serializable.');
    }
  }
  if (expectedRequest) {
    if (res.request_id !== expectedRequest.request_id) errors.push('Response request_id mismatch.');
    if (res.task_id !== expectedRequest.task_id) errors.push('Response task_id mismatch.');
    if (res.agent_id !== expectedRequest.target_agent) errors.push('Response agent_id mismatch.');
  }
  return { valid: errors.length === 0, errors };
}

function createTaskEnvelope({
  taskId = makeUuid(),
  requestId = makeUuid(),
  sourceAgent = 'core',
  destinationAgent = 'intelligence',
  userRequest = '',
  taskType = 'general_query',
  action = 'intelligence:query',
  targetResource = 'general',
  executionEnvironment = ENVIRONMENTS.CLOUD,
  requiredPermissions = [],
  riskLevel = RISK_LEVELS.LOW,
  priority = PRIORITIES.NORMAL,
  status = TASK_STATUSES.RECEIVED,
  payload = {},
  idempotencyKey = null,
  ownerId = 'jwalant'
} = {}) {
  const dest = VALID_AGENTS.has(destinationAgent) ? destinationAgent : 'intelligence';
  const src = VALID_AGENTS.has(sourceAgent) ? sourceAgent : 'core';
  const env = Object.values(ENVIRONMENTS).includes(executionEnvironment) ? executionEnvironment : ENVIRONMENTS.CLOUD;
  const risk = Object.values(RISK_LEVELS).includes(riskLevel) ? riskLevel : RISK_LEVELS.LOW;
  const prio = Object.values(PRIORITIES).includes(priority) ? priority : PRIORITIES.NORMAL;
  const st = Object.values(TASK_STATUSES).includes(status) ? status : TASK_STATUSES.RECEIVED;

  return {
    schemaVersion: SCHEMA_VERSION,
    taskId,
    requestId,
    sourceAgent: src,
    destinationAgent: dest,
    userRequest: String(userRequest || '').slice(0, MAX_INPUT_CHARS),
    taskType: String(taskType || 'general_query'),
    action: String(action || 'intelligence:query'),
    targetResource: String(targetResource || 'general').slice(0, 300),
    executionEnvironment: env,
    requiredPermissions: Array.isArray(requiredPermissions) ? requiredPermissions.map(String) : [],
    riskLevel: risk,
    priority: prio,
    createdAt: new Date().toISOString(),
    status: st,
    payload: payload && typeof payload === 'object' ? sanitizePayload(payload) : {},
    idempotencyKey: idempotencyKey ? String(idempotencyKey).slice(0, 128) : null,
    ownerId: String(ownerId || 'jwalant')
  };
}

function validateTaskEnvelope(env) {
  const errors = [];
  if (!env || typeof env !== 'object') return { valid: false, errors: ['Task envelope must be an object.'] };
  if (env.schemaVersion !== SCHEMA_VERSION) errors.push(`Unsupported schemaVersion: ${env.schemaVersion}`);
  if (!env.taskId) errors.push('Missing taskId');
  if (!env.requestId) errors.push('Missing requestId');
  if (!VALID_AGENTS.has(env.destinationAgent)) errors.push(`Invalid destinationAgent: ${env.destinationAgent}`);
  if (!Object.values(ENVIRONMENTS).includes(env.executionEnvironment)) errors.push(`Invalid executionEnvironment: ${env.executionEnvironment}`);
  if (!Object.values(RISK_LEVELS).includes(env.riskLevel)) errors.push(`Invalid riskLevel: ${env.riskLevel}`);
  if (!Object.values(TASK_STATUSES).includes(env.status)) errors.push(`Invalid status: ${env.status}`);
  return { valid: errors.length === 0, errors };
}

function createAgentResponse({
  taskId,
  agentId,
  status = TASK_STATUSES.COMPLETED,
  result = null,
  error = null,
  durationMs = 0,
  environment = ENVIRONMENTS.CLOUD
} = {}) {
  const safeResult = sanitizePayload(result);
  return {
    schemaVersion: SCHEMA_VERSION,
    taskId: String(taskId || ''),
    agentId: VALID_AGENTS.has(agentId) ? agentId : 'core',
    status: Object.values(TASK_STATUSES).includes(status) ? status : TASK_STATUSES.FAILED,
    result: safeResult,
    error: error ? { message: String(error.message || error).slice(0, MAX_ERROR_MESSAGE_CHARS), code: error.code || 'AGENT_ERROR' } : null,
    durationMs: Math.max(0, Math.round(Number(durationMs) || 0)),
    environment: Object.values(ENVIRONMENTS).includes(environment) ? environment : ENVIRONMENTS.CLOUD,
    completedAt: new Date().toISOString()
  };
}

module.exports = {
  SCHEMA_VERSION,
  PROTOCOL_VERSION,
  MAX_INPUT_CHARS,
  MAX_CONTEXT_BYTES,
  MAX_RESULT_BYTES,
  TASK_STATUSES,
  COMM_STATUSES,
  PRIORITIES,
  RISK_LEVELS,
  ENVIRONMENTS,
  VALID_AGENTS,
  VALID_SOURCES,
  FORBIDDEN_KEYS,
  makeUuid,
  isValidUuid,
  makeEnvelopeId,
  sanitizePayload,
  detectPromptInjectionMarkers,
  createStandardRequest,
  validateStandardRequest,
  createStandardResponse,
  validateStandardResponse,
  createTaskEnvelope,
  validateTaskEnvelope,
  createAgentResponse
};
