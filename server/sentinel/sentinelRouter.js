/**
 * J.A.S.P.E.R. OS — Sprint 04 Unified SENTINEL Router (/api/sentinel)
 *
 * Reuses Sprint 01 getVerifiedCaller & createSlidingRateLimiter (zero duplicate auth).
 * Strictly enforces 401 on unverified callers & per-user isolation across all endpoints.
 */
'use strict';

const express = require('express');
const { getVerifiedCaller, createSlidingRateLimiter } = require('../core/coreRouter');
const sentinel = require('./sentinelManager');

function createSentinelRouter() {
  const router = express.Router();
  const readLimiter = createSlidingRateLimiter({ name: 'sen_read', limit: 120, windowMs: 60000 });
  const writeLimiter = createSlidingRateLimiter({ name: 'sen_write', limit: 30, windowMs: 60000 });

  router.use((req, res, next) => {
    const caller = getVerifiedCaller(req);
    if (!caller) {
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

  // Overview, Monitor & Alerts
  router.get('/overview', readLimiter, (req, res) => {
    res.json({ success: true, ...sentinel.getSecurityOverview({ ownerId: req.caller.userId, isOwner: req.caller.isOwner }) });
  });
  router.get('/events', readLimiter, (req, res) => {
    const events = sentinel.monitor.listEvents({
      ownerId: req.caller.userId,
      isOwner: req.caller.isOwner,
      category: req.query.category || null,
      severity: req.query.severity || null
    });
    res.json({ success: true, events, total: events.length });
  });
  router.get('/alerts', readLimiter, (req, res) => {
    const alerts = sentinel.monitor.listAlerts({ ownerId: req.caller.userId, isOwner: req.caller.isOwner });
    res.json({ success: true, alerts, total: alerts.length });
  });

  // Threats & AI Security
  router.post('/threats/scan', readLimiter, (req, res) => {
    res.json({ success: true, ...sentinel.threats.analyzeInput(req.body?.input || '', { ownerId: req.caller.userId, ip: req.ip }) });
  });
  router.post('/ai/scan', readLimiter, (req, res) => {
    res.json({ success: true, ...sentinel.aiSecurity.scanPrompt(req.body?.text || '', { ownerId: req.caller.userId, source: req.body?.source || 'user_input' }) });
  });

  // Sessions
  router.get('/sessions', readLimiter, (req, res) => {
    const list = sentinel.sessions.listSessions({ ownerId: req.caller.userId, isOwner: req.caller.isOwner });
    res.json({ success: true, sessions: list, total: list.length });
  });
  router.post('/sessions', writeLimiter, (req, res) => {
    const s = sentinel.sessions.createSession({ ownerId: req.caller.userId, role: req.caller.role, ip: req.ip, userAgent: req.headers['user-agent'] || '' });
    res.status(201).json({ success: true, ...s });
  });
  router.post('/sessions/:id/revoke', writeLimiter, (req, res) => {
    const out = sentinel.sessions.revokeSession({ ownerId: req.caller.userId, sessionId: req.params.id, isOwner: req.caller.isOwner });
    res.status(out.ok ? 200 : (out.statusCode || 400)).json({ success: out.ok, ...out });
  });

  // RBAC, API Posture & Secrets Audit
  router.get('/rbac/roles', readLimiter, (req, res) => {
    res.json({ success: true, roles: sentinel.rbac.getRoleMatrix() });
  });
  router.get('/api/posture', readLimiter, (req, res) => {
    res.json({ success: true, posture: sentinel.apiSecurity.getApiSecurityPosture() });
  });
  router.get('/secrets/audit', readLimiter, requireOwner, (req, res) => {
    res.json({ success: true, ...sentinel.secrets.getSecretConfigAudit() });
  });

  // File Safety
  router.post('/files/inspect', writeLimiter, (req, res) => {
    const { filename, mimeType = '', base64Content = null, textContent = '' } = req.body || {};
    const buf = base64Content ? Buffer.from(String(base64Content), 'base64') : Buffer.from(String(textContent || ''), 'utf8');
    res.json({ success: true, ...sentinel.fileSafety.inspectFileBuffer({ filename, mimeType, buffer: buf, ownerId: req.caller.userId }) });
  });

  // Privacy
  router.get('/privacy/settings', readLimiter, (req, res) => {
    res.json({ success: true, settings: sentinel.privacy.getPrivacySettings(req.caller.userId) });
  });
  router.put('/privacy/settings', writeLimiter, (req, res) => {
    res.json({ success: true, ...sentinel.privacy.updatePrivacySettings(req.caller.userId, req.body || {}) });
  });
  router.post('/privacy/classify', readLimiter, (req, res) => {
    res.json({ success: true, ...sentinel.privacy.classifyAndRedact(req.body?.text || '') });
  });
  router.get('/privacy/export', readLimiter, (req, res) => {
    res.json({ success: true, ...sentinel.privacy.exportUserData(req.caller.userId) });
  });

  // Devices
  router.get('/devices', readLimiter, (req, res) => {
    res.json({
      success: true,
      environment: sentinel.devices.getLocalEnvironment(),
      devices: sentinel.devices.listDevices({ ownerId: req.caller.userId, isOwner: req.caller.isOwner })
    });
  });
  router.post('/devices', writeLimiter, (req, res) => {
    const out = sentinel.devices.registerDevice({ ...(req.body || {}), ownerId: req.caller.userId });
    res.status(201).json({ success: true, ...out });
  });
  router.delete('/devices/:id', writeLimiter, (req, res) => {
    const out = sentinel.devices.removeDevice({ ownerId: req.caller.userId, deviceId: req.params.id, isOwner: req.caller.isOwner });
    res.status(out.ok ? 200 : (out.statusCode || 400)).json({ success: out.ok, ...out });
  });

  // Automation Supervision
  router.post('/automation/check', readLimiter, (req, res) => {
    const out = sentinel.automationGuard.superviseAutomationAction({
      ownerId: req.caller.userId,
      role: req.caller.role,
      action: req.body?.action || '',
      targetResource: req.body?.targetResource || '',
      inputText: req.body?.inputText || '',
      fromAgent: req.headers['x-jasper-agent'] || null,
      hasUserApproval: Boolean(req.body?.hasUserApproval)
    });
    res.json({ success: true, ...out });
  });

  // Incidents
  router.get('/incidents', readLimiter, (req, res) => {
    const list = sentinel.incidents.listIncidents({ ownerId: req.caller.userId, isOwner: req.caller.isOwner, status: req.query.status || null });
    res.json({ success: true, incidents: list, total: list.length });
  });
  router.post('/incidents', writeLimiter, (req, res) => {
    const out = sentinel.incidents.createIncident({ ...(req.body || {}), ownerId: req.caller.userId });
    res.status(201).json({ success: true, ...out });
  });
  router.put('/incidents/:id', writeLimiter, (req, res) => {
    const out = sentinel.incidents.updateIncident({
      ownerId: req.caller.userId,
      isOwner: req.caller.isOwner,
      incidentId: req.params.id,
      status: req.body?.status || null,
      note: req.body?.note || null
    });
    res.status(out.ok ? 200 : (out.statusCode || 400)).json({ success: out.ok, ...out });
  });

  // Backups
  router.get('/backups', readLimiter, (req, res) => {
    res.json({ success: true, ...sentinel.backups.getBackupStatus({ ownerId: req.caller.userId }) });
  });
  router.post('/backups/:id/verify', readLimiter, (req, res) => {
    const out = sentinel.backups.verifyBackupIntegrity({ ownerId: req.caller.userId, backupId: req.params.id });
    res.status(out.ok ? 200 : (out.statusCode || 400)).json({ success: out.ok, ...out });
  });
  router.post('/backups/:id/preview-restore', readLimiter, (req, res) => {
    const out = sentinel.backups.previewRestore({ ownerId: req.caller.userId, backupId: req.params.id });
    res.status(out.ok ? 200 : (out.statusCode || 400)).json({ success: out.ok, ...out });
  });

  return router;
}

module.exports = { createSentinelRouter };
