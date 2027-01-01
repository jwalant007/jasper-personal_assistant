/**
 * J.A.S.P.E.R. Sprint 01 — Part 8: Hardened Unified CORE Express Router (/api/core)
 *
 * Security controls enforced:
 *   - Verified server-side identity ONLY (req.auth set by authGuard; NEVER trusts client x-user-id/query/body).
 *   - Fail-closed 401 on every endpoint when caller identity is unverified.
 *   - Owner-only RBAC on global settings, preferences, security audit, logs, metrics, and local bridge.
 *   - Strict task & approval ownership checks (users cannot view/cancel/retry/approve another user's records).
 *   - Separate sliding-window rate limiters for auth, execution, approvals/mutations, and read-only routes.
 *   - Immutable diagnostic & security audit logs (DELETE always blocked with 403).
 */
'use strict';

const crypto = require('crypto');
const express = require('express');
const { getAgents } = require('./agentRegistry');
const permissions = require('./permissionManager');
const executionRouter = require('./executionRouter');
const taskManager = require('./taskManager');
const logger = require('./logger');
const { createCoreOrchestrator } = require('./orchestrator');

function createSlidingRateLimiter({ name, limit, windowMs = 60000 }) {
  const buckets = new Map(); // key -> timestamp[]
  return (req, res, next) => {
    const callerKey = req.auth?.userId || req.ip || 'unknown';
    const key = `${name}:${req.ip || 'unknown'}:${callerKey}`;
    const now = Date.now();
    const recent = (buckets.get(key) || []).filter(ts => now - ts < windowMs);
    if (recent.length >= limit) {
      const retryAfterSec = Math.max(1, Math.ceil((windowMs - (now - recent[0])) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.setHeader('X-RateLimit-Limit', String(limit));
      res.setHeader('X-RateLimit-Remaining', '0');
      logger.logSecurityAudit('rate_limit.exceeded', {
        limiter: name,
        path: req.path,
        actorId: req.auth?.userId || 'anonymous'
      }, 'WARNING');
      return res.status(429).json({
        success: false,
        error_code: 'RATE_LIMITED',
        error: `Too many ${name} requests. Retry after ${retryAfterSec}s.`
      });
    }
    recent.push(now);
    buckets.set(key, recent);
    res.setHeader('X-RateLimit-Limit', String(limit));
    res.setHeader('X-RateLimit-Remaining', String(Math.max(0, limit - recent.length)));
    return next();
  };
}

/**
 * Derive verified identity strictly from server-populated req.auth (never client headers/query/body).
 */
function getVerifiedCaller(req) {
  if (req.auth && req.auth.verified === true && typeof req.auth.userId === 'string' && req.auth.userId.trim()) {
    const userId = req.auth.userId.trim().toLowerCase();
    const role = String(req.auth.role || 'user').toLowerCase();
    return { verified: true, userId, role, isOwner: role === 'owner' };
  }
  return null;
}

function safeTokenEquals(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false;
  const ha = crypto.createHash('sha256').update(a).digest();
  const hb = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function createCoreRouter(deps = {}) {
  const router = express.Router();
  const orchestrator = deps.orchestrator || createCoreOrchestrator(deps);

  const limits = deps.rateLimits || {};
  const authLimiter = createSlidingRateLimiter({ name: 'auth', limit: limits.auth || 10, windowMs: limits.windowMs || 60000 });
  const executeLimiter = createSlidingRateLimiter({ name: 'execute', limit: limits.execute || 20, windowMs: limits.windowMs || 60000 });
  const approvalLimiter = createSlidingRateLimiter({ name: 'approvals', limit: limits.approvals || 15, windowMs: limits.windowMs || 60000 });
  const readLimiter = createSlidingRateLimiter({ name: 'read', limit: limits.read || 120, windowMs: limits.windowMs || 60000 });

  // Strict authentication gate — reject every unverified caller (ignores client-supplied x-user-id)
  router.use((req, res, next) => {
    const caller = getVerifiedCaller(req);
    if (!caller) {
      logger.logSecurityAudit('core.unauthenticated_access_blocked', { path: req.path }, 'WARNING');
      return res.status(401).json({
        success: false,
        error_code: 'UNAUTHENTICATED',
        error: 'Verified authentication required for /api/core endpoints.'
      });
    }
    req.caller = caller;
    req.userId = caller.userId;
    next();
  });

  function requireOwner(req, res, next) {
    if (!req.caller?.isOwner) {
      logger.logSecurityAudit('core.rbac_owner_denied', {
        path: req.path,
        actorId: req.caller?.userId || 'unknown'
      }, 'WARNING');
      return res.status(403).json({
        success: false,
        error_code: 'FORBIDDEN_OWNER_ONLY',
        error: 'Owner privileges are required for this resource.'
      });
    }
    return next();
  }

  function blockAgentHeader(req, res, next) {
    if (req.query.fromAgent || req.headers['x-jasper-agent']) {
      logger.logSecurityAudit('core.agent_header_blocked', {
        path: req.path,
        agentId: String(req.query.fromAgent || req.headers['x-jasper-agent']).slice(0, 60),
        actorId: req.caller?.userId
      }, 'WARNING');
      return res.status(403).json({
        success: false,
        error_code: 'AGENT_ACCESS_DENIED',
        error: 'Agents are not permitted to access or modify this endpoint directly.'
      });
    }
    return next();
  }

  // Health & agent availability
  router.get('/health', readLimiter, (req, res) => {
    res.json({ success: true, ...orchestrator.getHealth() });
  });

  // Part 7 — Detailed 10-component real health probe & metrics (owner-only)
  router.get('/health/detailed', readLimiter, requireOwner, (req, res) => {
    res.json({ success: true, ...orchestrator.getDetailedHealth() });
  });

  router.get('/metrics', readLimiter, requireOwner, (req, res) => {
    res.json({ success: true, metrics: orchestrator.getPerformanceMetrics(), logConfig: logger.getLogConfig() });
  });

  // Agent registry definitions + live status
  router.get('/agents', readLimiter, (req, res) => {
    const health = orchestrator.getHealth().agents;
    const defs = getAgents().map(a => {
      const live = health.find(h => h.id === a.id) || {};
      return { ...a, status: live.status || a.status, detail: live.detail || '' };
    });
    res.json({ success: true, runtimeMode: executionRouter.getCurrentRuntimeMode(), agents: defs });
  });

  // Unified CORE execution entrypoint (separate execute rate limit)
  router.post('/execute', executeLimiter, async (req, res) => {
    try {
      const {
        message,
        manualAgent = null,
        executionMode = 'sequential',
        idempotencyKey = null,
        sessionId = 'default',
        timezone = null,
        model = null,
        userKey = ''
      } = req.body || {};
      if (typeof message !== 'string' || !message.trim()) {
        return res.status(400).json({ success: false, error: 'message must be a non-empty string.' });
      }
      if (message.length > 16000) {
        return res.status(413).json({ success: false, error: 'message exceeds maximum allowed length (16000 chars).' });
      }
      const result = await orchestrator.submit({
        message,
        manualAgent,
        executionMode,
        idempotencyKey,
        ownerId: req.caller.userId, // Strictly derived from verified auth
        requestContext: {
          sessionId: String(sessionId || 'default').slice(0, 80),
          timezone: timezone || req.headers['x-timezone'] || 'Asia/Kolkata',
          model: model || 'gemini-2.5-flash',
          userKey: typeof userKey === 'string' ? userKey : ''
        }
      });
      if (!result.ok) {
        return res.status(result.statusCode || 400).json({ success: false, error: result.error });
      }
      res.json({ success: true, ...result });
    } catch (err) {
      logger.logEvent('error', 'api.execute_error', { error: err.message });
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // Persistent task management & searchable history (strictly ownership-scoped)
  router.get('/tasks', readLimiter, (req, res) => {
    const all = taskManager.listTasks({
      status: req.query.status || null,
      agentId: req.query.agentId || null,
      category: req.query.category || null,
      environment: req.query.environment || null,
      riskLevel: req.query.riskLevel || null,
      search: req.query.search || null,
      dateFrom: req.query.dateFrom || null,
      dateTo: req.query.dateTo || null,
      limit: req.query.limit || 50
    });
    const tasks = req.caller.isOwner ? all : all.filter(t => t.ownerId === req.caller.userId);
    const stats = req.caller.isOwner ? taskManager.getTaskStats() : {
      total: tasks.length,
      completed: tasks.filter(t => t.status === 'COMPLETED').length,
      failed: tasks.filter(t => t.status === 'FAILED').length,
      cancelled: tasks.filter(t => t.status === 'CANCELLED').length
    };
    res.json({ success: true, tasks, total: tasks.length, stats });
  });

  router.get('/tasks/stats', readLimiter, requireOwner, (req, res) => {
    res.json({ success: true, stats: taskManager.getTaskStats(), queue: orchestrator.getQueueStatus() });
  });

  router.get('/queue/status', readLimiter, requireOwner, (req, res) => {
    res.json({ success: true, ...orchestrator.getQueueStatus() });
  });

  router.get('/tasks/:id', readLimiter, (req, res) => {
    const task = taskManager.getTask(req.params.id);
    if (!task) return res.status(404).json({ success: false, error: 'Task not found.' });
    if (!req.caller.isOwner && task.ownerId !== req.caller.userId) {
      logger.logSecurityAudit('core.cross_user_task_read_blocked', { taskId: task.taskId, actorId: req.caller.userId }, 'WARNING');
      return res.status(403).json({ success: false, error_code: 'FORBIDDEN_TASK_ACCESS', error: 'Cannot access another user\'s task.' });
    }
    res.json({ success: true, task });
  });

  router.post('/tasks/:id/cancel', approvalLimiter, (req, res) => {
    const task = taskManager.getTask(req.params.id);
    if (!task) return res.status(404).json({ success: false, error: 'Task not found.' });
    if (!req.caller.isOwner && task.ownerId !== req.caller.userId) {
      logger.logSecurityAudit('core.cross_user_task_cancel_blocked', { taskId: task.taskId, actorId: req.caller.userId }, 'WARNING');
      return res.status(403).json({ success: false, error_code: 'FORBIDDEN_TASK_ACCESS', error: 'Cannot cancel another user\'s task.' });
    }
    const result = orchestrator.cancelTask(req.params.id, req.caller.userId);
    if (!result.ok) return res.status(result.statusCode || 400).json({ success: false, error: result.error });
    res.json({ success: true, task: result.task });
  });

  router.post('/tasks/:id/retry', approvalLimiter, async (req, res) => {
    try {
      const task = taskManager.getTask(req.params.id);
      if (!task) return res.status(404).json({ success: false, error: 'Task not found.' });
      if (!req.caller.isOwner && task.ownerId !== req.caller.userId) {
        logger.logSecurityAudit('core.cross_user_task_retry_blocked', { taskId: task.taskId, actorId: req.caller.userId }, 'WARNING');
        return res.status(403).json({ success: false, error_code: 'FORBIDDEN_TASK_ACCESS', error: 'Cannot retry another user\'s task.' });
      }
      const result = await orchestrator.retryTask(req.params.id);
      if (!result.ok) return res.status(result.statusCode || 400).json({ success: false, error: result.error });
      res.json({ success: true, ...result });
    } catch (err) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // Persistent task-bound approvals (strictly ownership-scoped)
  router.get('/approvals', readLimiter, (req, res) => {
    const all = permissions.listApprovals({
      status: req.query.status || null,
      limit: req.query.limit || 50
    });
    const approvals = req.caller.isOwner ? all : all.filter(a => a.ownerId === req.caller.userId);
    res.json({ success: true, approvals, pendingCount: approvals.filter(a => a.status === 'PENDING').length });
  });

  router.post('/approvals/:id/decision', approvalLimiter, blockAgentHeader, async (req, res) => {
    try {
      const existing = permissions.listApprovals({ limit: 200 }).find(a => a.approvalId === req.params.id);
      if (!existing) return res.status(404).json({ success: false, error: 'Approval request not found.' });
      if (!req.caller.isOwner && existing.ownerId !== req.caller.userId) {
        logger.logSecurityAudit('core.cross_user_approval_blocked', { approvalId: existing.approvalId, actorId: req.caller.userId }, 'WARNING');
        return res.status(403).json({ success: false, error_code: 'FORBIDDEN_APPROVAL_ACCESS', error: 'Cannot decide another user\'s approval.' });
      }
      const { decision, confirmDestructive = false, taskId, action, targetResource } = req.body || {};
      const result = await orchestrator.resolveApproval(req.params.id, {
        decision,
        confirmDestructive: confirmDestructive === true,
        decidedBy: req.caller.userId,
        taskId,
        action,
        targetResource
      });
      if (!result.ok) return res.status(result.statusCode || 400).json({ success: false, error: result.error });
      res.json({ success: true, ...result });
    } catch (err) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // Part 5 — Global Permission Settings & Audit Trail (STRICTLY OWNER-ONLY)
  router.get('/permissions/settings', readLimiter, requireOwner, (req, res) => {
    res.json({ success: true, settings: permissions.getPermissionSettings() });
  });

  router.put('/permissions/settings', approvalLimiter, requireOwner, blockAgentHeader, (req, res) => {
    const result = permissions.updatePermissionSettings(req.body || {}, { actorId: req.caller.userId });
    if (!result.ok) return res.status(result.statusCode || 400).json({ success: false, error: result.error });
    res.json({ success: true, settings: result.settings, warning: result.warning || null });
  });

  router.get('/permissions/audit', readLimiter, requireOwner, (req, res) => {
    res.json({ success: true, audit: permissions.getAuditLog(req.query.limit || 60) });
  });

  // Structured redacted logs (STRICTLY OWNER-ONLY; blocks spoofed agent access & deletes)
  router.get('/logs', readLimiter, blockAgentHeader, requireOwner, (req, res) => {
    const logs = logger.getRecentLogs(req.query.limit || 80, {
      taskId: req.query.taskId || null,
      agentId: req.query.agentId || null,
      level: req.query.level || null,
      severity: req.query.severity || null
    });
    res.json({ success: true, logs, config: logger.getLogConfig() });
  });

  router.delete('/logs', approvalLimiter, requireOwner, (req, res) => {
    logger.logSecurityAudit('logs.delete_blocked', { actorId: req.caller.userId }, 'WARNING');
    return res.status(403).json({ success: false, error_code: 'LOGS_IMMUTABLE', error: 'Centralized logs cannot be deleted via API.' });
  });

  // Separate immutable Security Audit Log endpoints (NO hardcoded authorized: true!)
  router.get('/security-audit', readLimiter, blockAgentHeader, requireOwner, (req, res) => {
    const result = logger.getSecurityAuditLogs(req.query.limit || 80, {
      fromAgent: null,
      authorized: req.caller.isOwner
    });
    if (!result.ok) return res.status(result.statusCode || 403).json({ success: false, error_code: result.error_code, error: result.error });
    res.json({ success: true, records: result.records });
  });

  router.delete('/security-audit', approvalLimiter, (req, res) => {
    const blocked = logger.attemptModifyOrDeleteAudit({
      actorId: req.caller?.userId || 'unknown',
      fromAgent: req.headers['x-jasper-agent'] || null
    });
    return res.status(403).json({ success: false, error_code: blocked.error_code, error: blocked.error });
  });

  // Part 3 — Standardized Agent Communication Protocol telemetry (owner-only)
  router.get('/protocol/status', readLimiter, requireOwner, (req, res) => {
    res.json({ success: true, ...orchestrator.getCommunicationStatus() });
  });

  router.get('/protocol/events', readLimiter, requireOwner, (req, res) => {
    res.json({ success: true, events: orchestrator.getCommunicationEvents(req.query.limit || 40) });
  });

  // Part 4 — Hybrid Execution Engine (LOCAL + CLOUD + HYBRID) endpoints
  router.get('/runtime/status', readLimiter, requireOwner, (req, res) => {
    res.json({ success: true, ...orchestrator.getRuntimeStatus() });
  });

  router.put('/runtime/preferences', approvalLimiter, requireOwner, blockAgentHeader, (req, res) => {
    const prefs = executionRouter.setUserPreferences(req.body || {});
    logger.logSecurityAudit('runtime.preferences_updated', { actorId: req.caller.userId }, 'INFO');
    res.json({ success: true, preferences: prefs });
  });

  router.post('/runtime/route-preview', readLimiter, (req, res) => {
    const { message = '', manualAgent = null } = req.body || {};
    if (typeof message !== 'string' || !message.trim()) {
      return res.status(400).json({ success: false, error: 'message is required.' });
    }
    if (message.length > 16000) {
      return res.status(413).json({ success: false, error: 'message exceeds maximum allowed length.' });
    }
    res.json({ success: true, routes: orchestrator.previewRoute(message, manualAgent) });
  });

  // Authenticated local runtime bridge heartbeat (STRICTLY OWNER-ONLY + optional bridge secret)
  router.post('/local-bridge/heartbeat', authLimiter, requireOwner, (req, res) => {
    const bridgeSecret = (process.env.JASPER_LOCAL_BRIDGE_SECRET || '').trim();
    if (bridgeSecret) {
      const provided = String(req.headers['x-jasper-bridge-key'] || '');
      if (!safeTokenEquals(provided, bridgeSecret)) {
        logger.logSecurityAudit('bridge.invalid_secret', { actorId: req.caller.userId }, 'WARNING');
        return res.status(403).json({ success: false, error_code: 'BRIDGE_AUTH_FAILED', error: 'Invalid local bridge secret.' });
      }
    }
    const { hostId, platform, capabilities } = req.body || {};
    const status = executionRouter.recordLocalBridgeHeartbeat({ hostId, platform, capabilities });
    logger.logEvent('info', 'bridge.heartbeat', { agentId: 'core', environment: 'LOCAL', hostId: status.hostId });
    res.json({ success: true, localBridge: status });
  });

  return router;
}

module.exports = {
  createCoreRouter,
  createSlidingRateLimiter,
  getVerifiedCaller
};
