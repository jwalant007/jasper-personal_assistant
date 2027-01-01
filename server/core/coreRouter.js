/**
 * J.A.S.P.E.R. Sprint 01 — Unified CORE Express Router (/api/core)
 * Mounted strictly behind authGuard + multi-user context in server/server.js.
 */
'use strict';

const express = require('express');
const { getAgents } = require('./agentRegistry');
const permissions = require('./permissionManager');
const executionRouter = require('./executionRouter');
const taskManager = require('./taskManager');
const logger = require('./logger');
const { createCoreOrchestrator } = require('./orchestrator');

function createCoreRouter(deps = {}) {
  const router = express.Router();
  const orchestrator = deps.orchestrator || createCoreOrchestrator(deps);

  // Health & agent availability
  router.get('/health', (req, res) => {
    res.json({ success: true, ...orchestrator.getHealth() });
  });

  // Part 7 — Detailed 10-component real health probe & metrics
  router.get('/health/detailed', (req, res) => {
    res.json({ success: true, ...orchestrator.getDetailedHealth() });
  });

  router.get('/metrics', (req, res) => {
    res.json({ success: true, metrics: orchestrator.getPerformanceMetrics(), logConfig: logger.getLogConfig() });
  });

  // Agent registry definitions + live status
  router.get('/agents', (req, res) => {
    const health = orchestrator.getHealth().agents;
    const defs = getAgents().map(a => {
      const live = health.find(h => h.id === a.id) || {};
      return { ...a, status: live.status || a.status, detail: live.detail || '' };
    });
    res.json({ success: true, runtimeMode: executionRouter.getCurrentRuntimeMode(), agents: defs });
  });

  // Unified CORE execution entrypoint
  router.post('/execute', async (req, res) => {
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
      const result = await orchestrator.submit({
        message,
        manualAgent,
        executionMode,
        idempotencyKey,
        ownerId: req.userId || 'jwalant',
        requestContext: {
          sessionId,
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

  // Persistent task management & searchable history
  router.get('/tasks', (req, res) => {
    const tasks = taskManager.listTasks({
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
    res.json({ success: true, tasks, total: tasks.length, stats: taskManager.getTaskStats() });
  });

  router.get('/tasks/stats', (req, res) => {
    res.json({ success: true, stats: taskManager.getTaskStats(), queue: orchestrator.getQueueStatus() });
  });

  router.get('/queue/status', (req, res) => {
    res.json({ success: true, ...orchestrator.getQueueStatus() });
  });

  router.get('/tasks/:id', (req, res) => {
    const task = taskManager.getTask(req.params.id);
    if (!task) return res.status(404).json({ success: false, error: 'Task not found.' });
    res.json({ success: true, task });
  });

  router.post('/tasks/:id/cancel', (req, res) => {
    const result = orchestrator.cancelTask(req.params.id, req.userId || 'jwalant');
    if (!result.ok) return res.status(result.statusCode || 400).json({ success: false, error: result.error });
    res.json({ success: true, task: result.task });
  });

  router.post('/tasks/:id/retry', async (req, res) => {
    try {
      const result = await orchestrator.retryTask(req.params.id);
      if (!result.ok) return res.status(result.statusCode || 400).json({ success: false, error: result.error });
      res.json({ success: true, ...result });
    } catch (err) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // Persistent task-bound approvals
  router.get('/approvals', (req, res) => {
    const approvals = permissions.listApprovals({
      status: req.query.status || null,
      limit: req.query.limit || 50
    });
    res.json({ success: true, approvals, pendingCount: approvals.filter(a => a.status === 'PENDING').length });
  });

  router.post('/approvals/:id/decision', async (req, res) => {
    try {
      const { decision, confirmDestructive = false, taskId, action, targetResource } = req.body || {};
      const result = await orchestrator.resolveApproval(req.params.id, {
        decision,
        confirmDestructive: confirmDestructive === true,
        decidedBy: req.userId || 'jwalant',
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

  // Part 5 — Central Permission Settings & Audit Trail
  router.get('/permissions/settings', (req, res) => {
    res.json({ success: true, settings: permissions.getPermissionSettings() });
  });

  router.put('/permissions/settings', (req, res) => {
    const result = permissions.updatePermissionSettings(req.body || {}, { actorId: req.userId || 'jwalant' });
    if (!result.ok) return res.status(result.statusCode || 400).json({ success: false, error: result.error });
    res.json({ success: true, settings: result.settings, warning: result.warning || null });
  });

  router.get('/permissions/audit', (req, res) => {
    res.json({ success: true, audit: permissions.getAuditLog(req.query.limit || 60) });
  });

  // Structured redacted logs (permission-guarded; blocks spoofed agent access)
  router.get('/logs', (req, res) => {
    if (req.query.fromAgent || req.headers['x-jasper-agent']) {
      return res.status(403).json({ success: false, error_code: 'LOGS_ACCESS_DENIED', error: 'Agents are not permitted to read centralized logs directly.' });
    }
    const logs = logger.getRecentLogs(req.query.limit || 80, {
      taskId: req.query.taskId || null,
      agentId: req.query.agentId || null,
      level: req.query.level || null,
      severity: req.query.severity || null
    });
    res.json({ success: true, logs, config: logger.getLogConfig() });
  });

  // Separate immutable Security Audit Log endpoints
  router.get('/security-audit', (req, res) => {
    const result = logger.getSecurityAuditLogs(req.query.limit || 80, {
      fromAgent: req.query.fromAgent || req.headers['x-jasper-agent'] || null,
      authorized: true
    });
    if (!result.ok) return res.status(result.statusCode || 403).json({ success: false, error_code: result.error_code, error: result.error });
    res.json({ success: true, records: result.records });
  });

  router.delete('/security-audit', (req, res) => {
    const blocked = logger.attemptModifyOrDeleteAudit({
      actorId: req.userId || 'unknown',
      fromAgent: req.headers['x-jasper-agent'] || null
    });
    return res.status(403).json({ success: false, error_code: blocked.error_code, error: blocked.error });
  });

  // Part 3 — Standardized Agent Communication Protocol telemetry
  router.get('/protocol/status', (req, res) => {
    res.json({ success: true, ...orchestrator.getCommunicationStatus() });
  });

  router.get('/protocol/events', (req, res) => {
    res.json({ success: true, events: orchestrator.getCommunicationEvents(req.query.limit || 40) });
  });

  // Part 4 — Hybrid Execution Engine (LOCAL + CLOUD + HYBRID) endpoints
  router.get('/runtime/status', (req, res) => {
    res.json({ success: true, ...orchestrator.getRuntimeStatus() });
  });

  router.put('/runtime/preferences', (req, res) => {
    const prefs = executionRouter.setUserPreferences(req.body || {});
    res.json({ success: true, preferences: prefs });
  });

  router.post('/runtime/route-preview', (req, res) => {
    const { message = '', manualAgent = null } = req.body || {};
    if (!String(message).trim()) {
      return res.status(400).json({ success: false, error: 'message is required.' });
    }
    res.json({ success: true, routes: orchestrator.previewRoute(message, manualAgent) });
  });

  // Authenticated local runtime bridge heartbeat
  router.post('/local-bridge/heartbeat', (req, res) => {
    const { hostId, platform, capabilities } = req.body || {};
    const status = executionRouter.recordLocalBridgeHeartbeat({ hostId, platform, capabilities });
    logger.logEvent('info', 'bridge.heartbeat', { agentId: 'core', environment: 'LOCAL', hostId: status.hostId });
    res.json({ success: true, localBridge: status });
  });

  return router;
}

module.exports = { createCoreRouter };
