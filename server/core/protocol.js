/**
 * J.A.S.P.E.R. Sprint 01 — Standard Agent Communication Protocol (v1.0)
 * Defines validated, versioned task envelopes and agent response contracts.
 * Security rule: Untrusted instructions/code inside agent responses are never auto-executed.
 */
'use strict';

const crypto = require('crypto');

const SCHEMA_VERSION = '1.0';

const TASK_STATUSES = Object.freeze({
  RECEIVED: 'RECEIVED',
  ANALYSING: 'ANALYSING',
  WAITING_FOR_APPROVAL: 'WAITING_FOR_APPROVAL',
  APPROVED: 'APPROVED',
  EXECUTING: 'EXECUTING',
  COMPLETED: 'COMPLETED',
  FAILED: 'FAILED',
  CANCELLED: 'CANCELLED'
});

const RISK_LEVELS = Object.freeze({
  LOW: 'LOW',
  MEDIUM: 'MEDIUM',
  HIGH: 'HIGH'
});

const ENVIRONMENTS = Object.freeze({
  LOCAL: 'LOCAL',
  CLOUD: 'CLOUD'
});

const VALID_AGENTS = new Set(['core', 'automation', 'intelligence', 'sentinel', 'argos_atlas']);

function makeEnvelopeId(prefix) {
  return `${prefix}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
}

function createTaskEnvelope({
  taskId = makeEnvelopeId('tsk'),
  requestId = makeEnvelopeId('req'),
  sourceAgent = 'core',
  destinationAgent = 'intelligence',
  userRequest = '',
  taskType = 'general_query',
  action = 'intelligence:query',
  targetResource = 'general',
  executionEnvironment = ENVIRONMENTS.CLOUD,
  requiredPermissions = [],
  riskLevel = RISK_LEVELS.LOW,
  status = TASK_STATUSES.RECEIVED,
  payload = {},
  idempotencyKey = null,
  ownerId = 'jwalant'
} = {}) {
  const dest = VALID_AGENTS.has(destinationAgent) ? destinationAgent : 'intelligence';
  const src = VALID_AGENTS.has(sourceAgent) ? sourceAgent : 'core';
  const env = Object.values(ENVIRONMENTS).includes(executionEnvironment) ? executionEnvironment : ENVIRONMENTS.CLOUD;
  const risk = Object.values(RISK_LEVELS).includes(riskLevel) ? riskLevel : RISK_LEVELS.LOW;
  const st = Object.values(TASK_STATUSES).includes(status) ? status : TASK_STATUSES.RECEIVED;

  return {
    schemaVersion: SCHEMA_VERSION,
    taskId,
    requestId,
    sourceAgent: src,
    destinationAgent: dest,
    userRequest: String(userRequest || '').slice(0, 4000),
    taskType: String(taskType || 'general_query'),
    action: String(action || 'intelligence:query'),
    targetResource: String(targetResource || 'general').slice(0, 300),
    executionEnvironment: env,
    requiredPermissions: Array.isArray(requiredPermissions) ? requiredPermissions.map(String) : [],
    riskLevel: risk,
    createdAt: new Date().toISOString(),
    status: st,
    payload: payload && typeof payload === 'object' ? payload : {},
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
  // Never propagate executable instruction markers from agent responses
  let safeResult = result;
  if (safeResult && typeof safeResult === 'object') {
    const { __execute, __eval, __shell, ...clean } = safeResult;
    safeResult = clean;
  }

  return {
    schemaVersion: SCHEMA_VERSION,
    taskId: String(taskId || ''),
    agentId: VALID_AGENTS.has(agentId) ? agentId : 'core',
    status: Object.values(TASK_STATUSES).includes(status) ? status : TASK_STATUSES.FAILED,
    result: safeResult,
    error: error ? { message: String(error.message || error).slice(0, 300), code: error.code || 'AGENT_ERROR' } : null,
    durationMs: Math.max(0, Math.round(Number(durationMs) || 0)),
    environment: Object.values(ENVIRONMENTS).includes(environment) ? environment : ENVIRONMENTS.CLOUD,
    completedAt: new Date().toISOString()
  };
}

module.exports = {
  SCHEMA_VERSION,
  TASK_STATUSES,
  RISK_LEVELS,
  ENVIRONMENTS,
  VALID_AGENTS,
  makeEnvelopeId,
  createTaskEnvelope,
  validateTaskEnvelope,
  createAgentResponse
};
