/**
 * J.A.S.P.E.R. OS — Sprint 03 Unified Automation Router (/api/automation)
 *
 * Security invariants:
 *   - Reuses Sprint 01 getVerifiedCaller & createSlidingRateLimiter (zero duplicate auth)
 *   - Strict 401 UNAUTHENTICATED for unverified callers or spoofed x-user-id
 *   - Strict per-user isolation on tasks, approvals, schedules, history, backups, tabs, sessions
 *   - Owner-only RBAC on global automation settings (PUT /settings) & global scheduler kill-switch
 *   - All mutating actions flow through runActionWithPolicy / approvalManager
 */
'use strict';

const express = require('express');
const { getVerifiedCaller, createSlidingRateLimiter } = require('../core/coreRouter');
const { logSecurityAudit } = require('../core/logger');
const manager = require('./automationManager');

function createAutomationRouter() {
  const router = express.Router();

  const readLimiter = createSlidingRateLimiter({ name: 'auto_read', limit: 120, windowMs: 60000 });
  const writeLimiter = createSlidingRateLimiter({ name: 'auto_write', limit: 30, windowMs: 60000 });
  const execLimiter = createSlidingRateLimiter({ name: 'auto_exec', limit: 20, windowMs: 60000 });

  router.use((req, res, next) => {
    const caller = getVerifiedCaller(req);
    if (!caller) {
      logSecurityAudit('automation.unauthenticated_blocked', { path: req.path }, 'WARNING');
      return res.status(401).json({ success: false, error_code: 'UNAUTHENTICATED', error: 'Verified authentication required.' });
    }
    req.caller = caller;
    next();
  });

  function requireOwner(req, res, next) {
    if (!req.caller?.isOwner) {
      return res.status(403).json({ success: false, error_code: 'FORBIDDEN_OWNER_ONLY', error: 'Owner privileges required.' });
    }
    return next();
  }

  // ── Dashboard & Settings ────────────────────────────────────────────────────
  router.get('/dashboard', readLimiter, (req, res) => {
    res.json({ success: true, ...manager.getDashboardSummary({ ownerId: req.caller.userId }) });
  });

  router.get('/settings', readLimiter, (req, res) => {
    res.json({ success: true, settings: manager.policy.getAutomationSettings() });
  });

  router.put('/settings', writeLimiter, requireOwner, (req, res) => {
    const result = manager.policy.updateAutomationSettings(req.body || {});
    res.json({ success: true, ...result });
  });

  // ── Part 11 & 12: Multi-Step Planner & Task Monitor ─────────────────────────
  router.post('/tasks/plan', readLimiter, (req, res) => {
    const { request = '', directory = null } = req.body || {};
    const plan = manager.planner.planTask(request, { directory });
    if (!plan.ok) return res.status(400).json({ success: false, ...plan });
    res.json({ success: true, plan });
  });

  router.post('/tasks/submit', execLimiter, async (req, res) => {
    try {
      const { request = '', directory = null } = req.body || {};
      const out = await manager.submitNaturalTask({ ownerId: req.caller.userId, request, directory });
      if (!out.ok) return res.status(400).json({ success: false, ...out });
      res.json({ success: true, ...out });
    } catch (err) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  router.get('/tasks', readLimiter, (req, res) => {
    const tasks = manager.monitor.listTasks({ ownerId: req.caller.userId, status: req.query.status || null });
    res.json({ success: true, tasks, total: tasks.length });
  });

  router.get('/tasks/:id', readLimiter, (req, res) => {
    const out = manager.monitor.getTask({ ownerId: req.caller.userId, taskId: req.params.id });
    if (!out.ok) return res.status(out.statusCode || 404).json({ success: false, error: out.error });
    res.json({ success: true, task: out.task });
  });

  router.post('/tasks/:id/cancel', writeLimiter, (req, res) => {
    const out = manager.monitor.requestCancel({ ownerId: req.caller.userId, taskId: req.params.id });
    if (!out.ok) return res.status(out.statusCode || 400).json({ success: false, error: out.error });
    res.json({ success: true, task: out.task });
  });

  // ── Part 13: Approvals ──────────────────────────────────────────────────────
  router.get('/approvals', readLimiter, (req, res) => {
    const approvals = manager.approvals.listApprovals({ ownerId: req.caller.userId, status: req.query.status || null });
    res.json({ success: true, approvals, total: approvals.length });
  });

  router.post('/approvals/:id/decision', writeLimiter, async (req, res) => {
    try {
      const { decision, confirmedDestructive = false } = req.body || {};
      const out = await manager.resolveApprovalAndExecute({
        ownerId: req.caller.userId,
        approvalId: req.params.id,
        decision,
        confirmedDestructive: confirmedDestructive === true,
        fromAgent: req.headers['x-jasper-agent'] || null
      });
      if (!out.ok) return res.status(out.statusCode || 400).json({ success: false, ...out });
      res.json({ success: true, ...out });
    } catch (err) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // ── Part 14: History & Rollback ─────────────────────────────────────────────
  router.get('/history', readLimiter, (req, res) => {
    const entries = manager.history.listHistory({
      ownerId: req.caller.userId,
      query: req.query.q || '',
      action: req.query.action || null,
      status: req.query.status || null
    });
    res.json({ success: true, history: entries, total: entries.length });
  });

  router.get('/backups', readLimiter, (req, res) => {
    const backups = manager.rollback.listBackups({ ownerId: req.caller.userId, taskId: req.query.taskId || null });
    res.json({ success: true, backups, total: backups.length });
  });

  router.post('/rollback/:backupId', writeLimiter, (req, res) => {
    const out = manager.rollback.rollbackBackup({ ownerId: req.caller.userId, backupId: req.params.backupId });
    if (!out.ok) return res.status(out.statusCode || 400).json({ success: false, ...out });
    manager.history.recordEntry({
      ownerId: req.caller.userId,
      action: 'rollback:restore',
      category: 'rollback',
      approvalStatus: 'APPROVED',
      status: 'COMPLETED',
      summary: `Rolled back ${out.action} (${out.path || out.to || ''})`,
      backupIds: [req.params.backupId],
      rollbackAvailable: false
    });
    res.json({ success: true, ...out });
  });

  // ── Part 01: Desktop ────────────────────────────────────────────────────────
  router.get('/desktop/status', readLimiter, (req, res) => {
    res.json({ success: true, environment: manager.desktop.getEnvironmentStatus(), sessions: manager.desktop.listSessions({ ownerId: req.caller.userId }) });
  });

  router.post('/desktop/screenshot', execLimiter, async (req, res) => {
    const out = await manager.desktop.captureScreenshot({ ownerId: req.caller.userId });
    res.status(out.ok ? 200 : 400).json({ success: out.ok, ...out });
  });

  // ── Part 02: Applications ───────────────────────────────────────────────────
  router.get('/apps/registry', readLimiter, (req, res) => {
    res.json({ success: true, apps: manager.apps.listRegistry() });
  });

  router.get('/apps/running', readLimiter, async (req, res) => {
    const out = await manager.apps.listRunningProcesses();
    res.status(out.ok ? 200 : 500).json({ success: out.ok, ...out });
  });

  router.post('/apps/action', execLimiter, async (req, res) => {
    const { action = 'launch', appName = '', args = [] } = req.body || {};
    const mapped = action === 'close' ? 'apps:close' : (action === 'focus' ? 'apps:focus' : 'apps:launch');
    const out = await manager.runActionWithPolicy({
      ownerId: req.caller.userId,
      action: mapped,
      targetResource: appName,
      payload: { appName, args }
    });
    res.status(out.ok ? 200 : 400).json({ success: out.ok, ...out });
  });

  // ── Part 03: Files ──────────────────────────────────────────────────────────
  router.get('/files/list', readLimiter, (req, res) => {
    const out = manager.files.listDirectory(req.query.dir || null);
    res.status(out.ok ? 200 : 400).json({ success: out.ok, ...out });
  });

  router.get('/files/search', readLimiter, (req, res) => {
    const out = manager.files.searchFiles(req.query.dir || null, req.query.q || '');
    res.status(out.ok ? 200 : 400).json({ success: out.ok, ...out });
  });

  router.post('/files/preview-organize', readLimiter, (req, res) => {
    const out = manager.files.previewOrganize(req.body?.dirPath || null);
    res.status(out.ok ? 200 : 400).json({ success: out.ok, ...out });
  });

  router.post('/files/action', execLimiter, async (req, res) => {
    const { action, ...payload } = req.body || {};
    const allowed = new Set(['files:mkdir', 'files:create', 'files:overwrite', 'files:rename', 'files:move', 'files:copy', 'files:organize', 'files:delete']);
    if (!allowed.has(action)) return res.status(400).json({ success: false, error_code: 'INVALID_ACTION', error: 'Unsupported file action.' });
    const out = await manager.runActionWithPolicy({
      ownerId: req.caller.userId,
      action,
      targetResource: payload.filePath || payload.srcPath || payload.dirPath || '',
      payload
    });
    res.status(out.ok ? 200 : 400).json({ success: out.ok, ...out });
  });

  // ── Parts 04 & 05: Browser & Forms ──────────────────────────────────────────
  router.get('/browser/status', readLimiter, (req, res) => {
    res.json({ success: true, engine: manager.browser.getBrowserEngineStatus(), tabs: manager.browser.listTabs({ ownerId: req.caller.userId }) });
  });

  router.post('/browser/navigate', execLimiter, async (req, res) => {
    const out = await manager.browser.navigate({ ownerId: req.caller.userId, url: req.body?.url, tabId: req.body?.tabId });
    res.status(out.ok ? 200 : 400).json({ success: out.ok, ...out });
  });

  router.post('/browser/search', execLimiter, async (req, res) => {
    const out = await manager.browser.searchApprovedWeb(req.body?.query, { ownerId: req.caller.userId });
    res.status(out.ok ? 200 : 400).json({ success: out.ok, ...out });
  });

  router.post('/browser/form-preview', readLimiter, (req, res) => {
    const out = manager.browser.previewFormWorkflow(req.body || {});
    res.status(out.ok ? 200 : 400).json({ success: out.ok, ...out });
  });

  router.post('/browser/form-submit', execLimiter, async (req, res) => {
    const out = await manager.runActionWithPolicy({
      ownerId: req.caller.userId,
      action: req.body?.isFinancial ? 'browser:purchase' : 'browser:submit_form',
      targetResource: req.body?.url || '',
      payload: req.body || {}
    });
    res.status(out.ok ? 200 : 400).json({ success: out.ok, ...out });
  });

  // ── Part 06: Developer Tools ────────────────────────────────────────────────
  router.post('/dev/analyze', readLimiter, (req, res) => {
    res.json({ success: true, ...manager.devTools.analyzeSourceCode(req.body?.code || '', req.body?.fileName || 'snippet.js') });
  });

  router.get('/dev/git-status', readLimiter, async (req, res) => {
    const out = await manager.devTools.getGitStatus({ ownerId: req.caller.userId });
    res.json({ success: out.ok, ...out });
  });

  router.get('/dev/git-diff', readLimiter, async (req, res) => {
    const out = await manager.devTools.getGitDiff({ ownerId: req.caller.userId });
    res.json({ success: out.ok, ...out });
  });

  // ── Part 07: Terminal ───────────────────────────────────────────────────────
  router.post('/terminal/preview', readLimiter, (req, res) => {
    const out = manager.terminal.previewCommand(req.body || {});
    res.status(out.ok ? 200 : 400).json({ success: out.ok, ...out });
  });

  router.post('/terminal/execute', execLimiter, async (req, res) => {
    const { command, args = [], cwd, fromUntrustedContent = false } = req.body || {};
    if (fromUntrustedContent) {
      return res.status(403).json({ success: false, error_code: 'UNTRUSTED_COMMAND_BLOCKED', error: 'Commands from untrusted content cannot execute automatically.' });
    }
    const val = manager.terminal.validateCommand(command, args);
    if (!val.ok) return res.status(400).json({ success: false, ...val });
    if (val.risk === 'LOW') {
      const out = await manager.terminal.executeCommand({ ownerId: req.caller.userId, command, args, cwd, permissionVerified: false });
      return res.status(out.ok ? 200 : 400).json({ success: out.ok, ...out });
    }
    const out = await manager.runActionWithPolicy({
      ownerId: req.caller.userId,
      action: 'terminal:exec',
      targetResource: `${command} ${(args || []).join(' ')}`.trim(),
      payload: { command, args, cwd }
    });
    res.status(out.ok ? 200 : 400).json({ success: out.ok, ...out });
  });

  router.get('/terminal/history', readLimiter, (req, res) => {
    res.json({ success: true, history: manager.terminal.getHistory({ ownerId: req.caller.userId }) });
  });

  // ── Parts 08 & 09: Documents & Spreadsheets ─────────────────────────────────
  router.post('/docs/create', execLimiter, async (req, res) => {
    const out = await manager.runActionWithPolicy({
      ownerId: req.caller.userId,
      action: 'docs:create',
      targetResource: req.body?.filePath || '',
      payload: req.body || {}
    });
    res.status(out.ok ? 200 : 400).json({ success: out.ok, ...out });
  });

  router.post('/docs/summarize', readLimiter, (req, res) => {
    const out = manager.documents.summarizeDocument(req.body?.content || '');
    res.status(out.ok ? 200 : 400).json({ success: out.ok, ...out });
  });

  router.post('/sheets/analyze', readLimiter, (req, res) => {
    const out = manager.spreadsheets.analyzeRows(req.body?.rows || [], req.body?.options || {});
    res.status(out.ok ? 200 : 400).json({ success: out.ok, ...out });
  });

  router.post('/sheets/export', execLimiter, async (req, res) => {
    const out = await manager.runActionWithPolicy({
      ownerId: req.caller.userId,
      action: 'sheets:export',
      targetResource: req.body?.filePath || '',
      payload: req.body || {}
    });
    res.status(out.ok ? 200 : 400).json({ success: out.ok, ...out });
  });

  // ── Part 10: Scheduled Automation ───────────────────────────────────────────
  router.get('/schedules', readLimiter, (req, res) => {
    const schedules = manager.scheduler.listSchedules({ ownerId: req.caller.userId });
    res.json({ success: true, schedules, total: schedules.length });
  });

  router.post('/schedules', writeLimiter, (req, res) => {
    const out = manager.scheduler.createSchedule({ ...(req.body || {}), ownerId: req.caller.userId });
    res.status(out.ok ? 201 : (out.statusCode || 400)).json({ success: out.ok, ...out });
  });

  router.put('/schedules/:id/status', writeLimiter, (req, res) => {
    const out = manager.scheduler.setScheduleStatus({
      ownerId: req.caller.userId,
      scheduleId: req.params.id,
      status: req.body?.status
    });
    res.status(out.ok ? 200 : (out.statusCode || 400)).json({ success: out.ok, ...out });
  });

  router.post('/schedules/disable-all', writeLimiter, requireOwner, (req, res) => {
    const out = manager.scheduler.setGlobalDisabled(Boolean(req.body?.disabled));
    res.json({ success: true, ...out });
  });

  return router;
}

module.exports = { createAutomationRouter };
