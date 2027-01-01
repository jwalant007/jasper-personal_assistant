/**
 * J.A.S.P.E.R. OS — Sprint 07 Unified Personal Intelligence Router (/api/personal)
 * Strictly behind authGuard + Sprint 01 getVerifiedCaller + sliding rate limiters.
 */
'use strict';

const express = require('express');
const { getVerifiedCaller, createSlidingRateLimiter } = require('../core/coreRouter');
const p = require('./personalOrchestrator');

function createPersonalRouter() {
  const router = express.Router();
  const readLimiter = createSlidingRateLimiter({ name: 'personal_read', limit: 120, windowMs: 60000 });
  const writeLimiter = createSlidingRateLimiter({ name: 'personal_write', limit: 40, windowMs: 60000 });

  router.use((req, res, next) => {
    const caller = getVerifiedCaller(req);
    if (!caller) return res.status(401).json({ success: false, error_code: 'UNAUTHENTICATED', error: 'Verified authentication required.' });
    req.caller = caller;
    next();
  });

  // Overview & unified orchestrator context
  router.get('/overview', readLimiter, (req, res) => {
    res.json({ success: true, ...p.getDashboardOverview({ ownerId: req.caller.userId }) });
  });
  router.post('/orchestrate/context', readLimiter, (req, res) => {
    res.json({ success: true, ...p.buildPromptContext({ ownerId: req.caller.userId, userText: req.body?.text || '', provider: req.body?.provider || 'gemini' }) });
  });

  // Memory Center
  router.get('/memories', readLimiter, (req, res) => {
    const items = p.memoryCenter.listMemories({
      ownerId: req.caller.userId,
      category: req.query.category || null,
      projectId: req.query.projectId || null,
      query: req.query.q || '',
      limit: Number(req.query.limit) || 50
    });
    res.json({ success: true, memories: items, total: items.length });
  });
  router.post('/memories', writeLimiter, (req, res) => {
    const out = p.memoryCenter.saveStructuredMemory({ ...(req.body || {}), ownerId: req.caller.userId });
    res.status(out.ok ? 201 : (out.statusCode || 400)).json({ success: out.ok, ...out });
  });
  router.put('/memories/:id', writeLimiter, (req, res) => {
    const out = p.memoryCenter.updateMemory({ ownerId: req.caller.userId, memoryId: req.params.id, content: req.body?.content });
    res.status(out.ok ? 200 : (out.statusCode || 400)).json({ success: out.ok, ...out });
  });
  router.delete('/memories/temporary', writeLimiter, (req, res) => {
    res.json({ success: true, ...p.memoryCenter.clearTemporaryContext({ ownerId: req.caller.userId }) });
  });
  router.delete('/memories/:id', writeLimiter, (req, res) => {
    const out = p.memoryCenter.deleteMemory({ ownerId: req.caller.userId, memoryId: req.params.id });
    res.status(out.ok ? 200 : (out.statusCode || 400)).json({ success: out.ok, ...out });
  });

  // Projects
  router.get('/projects', readLimiter, (req, res) => {
    res.json({ success: true, projects: p.projects.listProjects({ ownerId: req.caller.userId, includeArchived: req.query.archived === 'true' }) });
  });
  router.post('/projects', writeLimiter, (req, res) => {
    const out = p.projects.createProject({ ...(req.body || {}), ownerId: req.caller.userId });
    res.status(out.ok ? 201 : (out.statusCode || 400)).json({ success: out.ok, ...out });
  });
  router.put('/projects/:id', writeLimiter, (req, res) => {
    const out = p.projects.updateProject({ ownerId: req.caller.userId, projectId: req.params.id, patch: req.body || {} });
    res.status(out.ok ? 200 : (out.statusCode || 400)).json({ success: out.ok, ...out });
  });
  router.post('/projects/:id/archive', writeLimiter, (req, res) => {
    const out = p.projects.archiveProject({ ownerId: req.caller.userId, projectId: req.params.id });
    res.status(out.ok ? 200 : (out.statusCode || 400)).json({ success: out.ok, ...out });
  });

  // Voice
  router.get('/voice', readLimiter, (req, res) => {
    res.json({ success: true, ...p.voice.getVoiceStatus({ ownerId: req.caller.userId }) });
  });
  router.put('/voice/config', writeLimiter, (req, res) => {
    const out = p.voice.updateVoiceConfig({ ownerId: req.caller.userId, patch: req.body || {} });
    res.status(out.ok ? 200 : 400).json({ success: out.ok, ...out });
  });
  router.post('/voice/state', writeLimiter, (req, res) => {
    const out = p.voice.transitionVoiceState({ ownerId: req.caller.userId, toState: req.body?.state, reason: req.body?.reason });
    res.status(out.ok ? 200 : (out.statusCode || 400)).json({ success: out.ok, ...out });
  });

  // Context Awareness
  router.get('/context', readLimiter, (req, res) => {
    res.json({
      success: true,
      permissions: p.context.getContextPermissions({ ownerId: req.caller.userId }),
      activeContext: p.context.getActiveContext({ ownerId: req.caller.userId })
    });
  });
  router.put('/context/permissions', writeLimiter, (req, res) => {
    res.json({ success: true, ...p.context.updateContextPermissions({ ownerId: req.caller.userId, patch: req.body || {} }) });
  });
  router.post('/context', writeLimiter, (req, res) => {
    const out = p.context.updateActiveContext({ ownerId: req.caller.userId, payload: req.body || {} });
    res.status(out.ok ? 200 : (out.statusCode || 400)).json({ success: out.ok, ...out });
  });
  router.delete('/context', writeLimiter, (req, res) => {
    res.json({ success: true, ...p.context.clearActiveContext({ ownerId: req.caller.userId }) });
  });

  // Daily Briefing, Calendar & Reminders
  router.get('/briefing', readLimiter, (req, res) => {
    res.json({ success: true, briefing: p.briefing.buildBriefing({ ownerId: req.caller.userId, kind: req.query.kind || 'morning' }) });
  });
  router.put('/briefing/prefs', writeLimiter, (req, res) => {
    res.json({ success: true, ...p.briefing.updateBriefingPrefs({ ownerId: req.caller.userId, patch: req.body || {} }) });
  });
  router.get('/calendar', readLimiter, (req, res) => {
    res.json({ success: true, events: p.briefing.listCalendarEvents({ ownerId: req.caller.userId }) });
  });
  router.post('/calendar', writeLimiter, (req, res) => {
    const out = p.briefing.addCalendarEvent({ ...(req.body || {}), ownerId: req.caller.userId });
    res.status(out.ok ? 201 : 400).json({ success: out.ok, ...out });
  });
  router.get('/reminders', readLimiter, (req, res) => {
    res.json({ success: true, reminders: p.briefing.listReminders({ ownerId: req.caller.userId }) });
  });
  router.post('/reminders', writeLimiter, (req, res) => {
    const out = p.briefing.addReminder({ ...(req.body || {}), ownerId: req.caller.userId });
    res.status(out.ok ? 201 : 400).json({ success: out.ok, ...out });
  });
  router.post('/reminders/:id/complete', writeLimiter, (req, res) => {
    const out = p.briefing.completeReminder({ ownerId: req.caller.userId, reminderId: req.params.id });
    res.status(out.ok ? 200 : (out.statusCode || 400)).json({ success: out.ok, ...out });
  });

  // Personality
  router.get('/personality', readLimiter, (req, res) => {
    res.json({ success: true, personality: p.personality.getPersonality({ ownerId: req.caller.userId }) });
  });
  router.put('/personality', writeLimiter, (req, res) => {
    res.json({ success: true, ...p.personality.updatePersonality({ ownerId: req.caller.userId, patch: req.body || {} }) });
  });
  router.post('/personality/preview', readLimiter, (req, res) => {
    res.json({ success: true, ...p.personality.buildSystemInstruction({ ownerId: req.caller.userId, provider: req.body?.provider || 'gemini', overrideConfig: req.body || null }) });
  });

  // Multimodal
  router.get('/multimodal/formats', readLimiter, (req, res) => {
    res.json({ success: true, ...p.multimodal.getSupportedFormats() });
  });
  router.post('/multimodal/analyze', writeLimiter, (req, res) => {
    const out = p.multimodal.analyzeUpload({ ...(req.body || {}), ownerId: req.caller.userId });
    res.status(out.ok ? 200 : (out.statusCode || 400)).json({ success: out.ok, ...out });
  });

  return router;
}

module.exports = { createPersonalRouter };
