/**
 * J.A.S.P.E.R. OS — Sprint 02 Unified Intelligence Express Router (/api/intelligence)
 *
 * Security invariants:
 *   - Reuses Sprint 01 verified req.auth (getVerifiedCaller) & sliding-window rate limiters.
 *   - Rejects unauthenticated callers with 401 UNAUTHENTICATED (never trusts x-user-id).
 *   - Strictly isolates memories, preferences, and conversations per user.
 *   - Owner-only RBAC on global model manager configuration (PUT /models/config).
 *   - Zero API keys or tokens returned in any response.
 */
'use strict';

const express = require('express');
const { getVerifiedCaller, createSlidingRateLimiter } = require('../core/coreRouter');
const { logSecurityAudit } = require('../core/logger');
const { createModelManager } = require('./modelManager');
const { classifyIntent } = require('./intentClassifier');
const memCtx = require('./memoryContextManager');
const mmRes = require('./multimodalAndResearch');

function createIntelligenceRouter(deps = {}) {
  const router = express.Router();
  const modelManager = deps.modelManager || createModelManager({
    knowledgeEngine: deps.knowledgeEngine,
    adapters: deps.adapters || {}
  });
  const osintService = deps.osintService;
  const taskManager = deps.taskManager;
  const intelligenceReportService = deps.intelligenceReportService || require('../intelligenceReportService');

  const readLimiter = createSlidingRateLimiter({ name: 'intel_read', limit: 120, windowMs: 60000 });
  const writeLimiter = createSlidingRateLimiter({ name: 'intel_write', limit: 30, windowMs: 60000 });
  const dispatchLimiter = createSlidingRateLimiter({ name: 'intel_dispatch', limit: 20, windowMs: 60000 });

  // Verified authentication gate
  router.use((req, res, next) => {
    const caller = getVerifiedCaller(req);
    if (!caller) {
      logSecurityAudit('intelligence.unauthenticated_blocked', { path: req.path }, 'WARNING');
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

  // ── Parts 1 & 13: Models, Provider Health, Fallback & Offline Status ──────
  router.get('/models', readLimiter, (req, res) => {
    res.json({
      success: true,
      config: modelManager.getConfig(),
      providers: modelManager.listProviders(),
      offline: modelManager.getOfflineCapabilityStatus()
    });
  });

  router.get('/models/health', readLimiter, (req, res) => {
    res.json({
      success: true,
      providers: modelManager.listProviders().map(p => ({ id: p.id, name: p.name, kind: p.kind, status: p.status, configured: p.configured, supportsOffline: p.supportsOffline, metrics: p.metrics })),
      offline: modelManager.getOfflineCapabilityStatus()
    });
  });

  router.put('/models/config', writeLimiter, requireOwner, (req, res) => {
    const result = modelManager.updateConfig(req.body || {}, {
      actorId: req.caller.userId,
      fromAgent: req.headers['x-jasper-agent'] || null
    });
    if (!result.ok) return res.status(result.statusCode || 400).json({ success: false, error: result.error });
    res.json({ success: true, config: result.config });
  });

  router.post('/models/dispatch', dispatchLimiter, async (req, res) => {
    try {
      const { prompt, preferredProvider = null, preferredModel = null, requiredModality = 'text', conversationId = null, dataSensitivity = 'PUBLIC', crossProviderApproved = false, allowFallback = true } = req.body || {};
    if (typeof prompt === 'string' && prompt.length > 32000) {
      return res.status(400).json({ success: false, error_code: 'PROMPT_TOO_LONG', error: 'Prompt exceeds 32,000 character limit.' });
    }
      const ctx = conversationId
        ? memCtx.buildContext({ ownerId: req.caller.userId, conversationId, query: prompt || '' })
        : { messages: [] };
      const out = await modelManager.dispatch({
        prompt,
        preferredProvider,
        preferredModel,
        requiredModality,
        contextMessages: ctx.messages,
        dataSensitivity,
        crossProviderApproved: crossProviderApproved === true,
        allowFallback: allowFallback !== false
      });
      if (!out.ok) return res.status(out.error_code === 'PRIVACY_FALLBACK_BLOCKED' ? 403 : 502).json({ success: false, ...out });
      res.json({ success: true, ...out });
    } catch (err) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // ── Part 2: Intent Classification ───────────────────────────────────────────
  router.post('/intent/classify', readLimiter, (req, res) => {
    const { message = '' } = req.body || {};
    res.json({ success: true, classification: classifyIntent(message) });
  });

  // ── Part 3: Short-Term & Long-Term Persistent Memory (per-user isolated) ────
  router.get('/memories', readLimiter, (req, res) => {
    const memories = memCtx.listMemories({
      ownerId: req.caller.userId,
      scope: req.query.scope || null,
      category: req.query.category || null,
      query: req.query.q || ''
    });
    res.json({ success: true, memories, total: memories.length });
  });

  router.post('/memories', writeLimiter, (req, res) => {
    const result = memCtx.addMemory({ ...(req.body || {}), ownerId: req.caller.userId });
    if (!result.ok) return res.status(result.statusCode || 400).json({ success: false, error_code: result.error_code, error: result.error });
    res.status(201).json({ success: true, ...result });
  });

  router.post('/memories/retrieve', readLimiter, (req, res) => {
    const { query = '', scope = null } = req.body || {};
    const memories = memCtx.listMemories({ ownerId: req.caller.userId, query, scope }).slice(0, 8);
    res.json({ success: true, memories });
  });

  router.put('/memories/:id', writeLimiter, (req, res) => {
    // Strict personal privacy isolation: even elevated roles cannot mutate another user's private memories
    const result = memCtx.updateMemory({ ownerId: req.caller.userId, id: req.params.id, patch: req.body || {}, isOwnerRole: false });
    if (!result.ok) return res.status(result.statusCode || 400).json({ success: false, error_code: result.error_code, error: result.error });
    res.json({ success: true, memory: result.memory });
  });

  router.delete('/memories/:id', writeLimiter, (req, res) => {
    const result = memCtx.deleteMemory({ ownerId: req.caller.userId, id: req.params.id, isOwnerRole: false });
    if (!result.ok) return res.status(result.statusCode || 400).json({ success: false, error: result.error });
    res.json({ success: true, deletedId: result.deletedId });
  });

  // ── Part 4: Token-Budgeted Isolated Context Manager ─────────────────────────
  router.post('/context/build', readLimiter, (req, res) => {
    const { conversationId = null, query = '', documents = [], tokenBudget = 2000 } = req.body || {};
    const activeTasks = taskManager?.listTasks
      ? taskManager.listTasks({ limit: 10 }).filter(t => t.ownerId === req.caller.userId && ['QUEUED', 'EXECUTING', 'WAITING_FOR_APPROVAL'].includes(t.status))
      : [];
    const context = memCtx.buildContext({ ownerId: req.caller.userId, conversationId, query, activeTasks, documents, tokenBudget });
    res.json({ success: true, context });
  });

  // ── Part 5: Personalization & Preferences ───────────────────────────────────
  router.get('/preferences', readLimiter, (req, res) => {
    res.json({ success: true, preferences: memCtx.getPreferences(req.caller.userId) });
  });

  router.put('/preferences', writeLimiter, (req, res) => {
    const result = memCtx.updatePreferences(req.caller.userId, req.body || {});
    res.json({ success: true, ...result });
  });

  // ── Parts 6–9: Honest Voice & Wake-Word Capability Status ───────────────────
  router.get('/voice/status', readLimiter, (req, res) => {
    const prefs = memCtx.getPreferences(req.caller.userId);
    res.json({
      success: true,
      stt: {
        provider: 'browser_web_speech',
        serverSideAvailable: Boolean(process.env.OPENAI_API_KEY),
        note: 'Real-time transcription runs via browser SpeechRecognition when supported by the user device.'
      },
      tts: {
        provider: 'browser_speech_synthesis',
        voiceName: prefs.voiceName,
        voiceSpeed: prefs.voiceSpeed,
        note: 'Natural playback uses browser SpeechSynthesis with Play/Pause/Resume/Stop controls.'
      },
      wakeWord: {
        configuredWord: prefs.wakeWord,
        enabled: prefs.wakeWordEnabled,
        sensitivity: prefs.wakeWordSensitivity,
        offlineEngineInstalled: false,
        note: 'Modular wake-word interface active. Dedicated offline acoustic wake-word detection (e.g., Porcupine/Vosk) is not bundled; browser keyword monitoring requires explicit microphone activation.'
      }
    });
  });

  // ── Part 10: Secure Multimodal Upload Validation & Analysis ─────────────────
  router.post('/multimodal/validate', writeLimiter, (req, res) => {
    const result = mmRes.validateUpload(req.body || {});
    if (!result.ok) return res.status(400).json({ success: false, ...result });
    res.json({ success: true, ...result });
  });

  router.post('/multimodal/analyze', dispatchLimiter, (req, res) => {
    const result = mmRes.analyzeUpload({ ...(req.body || {}), modelManager });
    if (!result.ok) return res.status(400).json({ success: false, ...result });
    res.json({ success: true, ...result });
  });

  // ── Part 11: Multi-Source Verified Research & Citations ─────────────────────
  router.post('/research', dispatchLimiter, async (req, res) => {
    try {
      const { query = '' } = req.body || {};
      const result = await mmRes.runVerifiedResearch({ query, osintService });
      if (!result.ok) return res.status(result.error_code === 'RESEARCH_UNAVAILABLE' ? 503 : 400).json({ success: false, ...result });
      res.json({ success: true, ...result });
    } catch (err) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // ── Part 12: Persistent Conversation History ────────────────────────────────
  router.get('/conversations', readLimiter, (req, res) => {
    const conversations = memCtx.listConversations({ ownerId: req.caller.userId, search: req.query.q || '' });
    res.json({ success: true, conversations, total: conversations.length });
  });

  router.post('/conversations', writeLimiter, (req, res) => {
    const result = memCtx.createConversation({ ownerId: req.caller.userId, title: req.body?.title || 'New Conversation' });
    res.status(201).json({ success: true, ...result });
  });

  router.get('/conversations/:id', readLimiter, (req, res) => {
    const result = memCtx.getConversation({ ownerId: req.caller.userId, id: req.params.id, isOwnerRole: false });
    if (!result.ok) return res.status(result.statusCode || 400).json({ success: false, error: result.error });
    res.json({ success: true, ...result });
  });

  router.put('/conversations/:id', writeLimiter, (req, res) => {
    const result = memCtx.renameConversation({ ownerId: req.caller.userId, id: req.params.id, title: req.body?.title, isOwnerRole: false });
    if (!result.ok) return res.status(result.statusCode || 400).json({ success: false, error: result.error });
    res.json({ success: true, ...result });
  });

  router.delete('/conversations/:id', writeLimiter, (req, res) => {
    const result = memCtx.deleteConversation({ ownerId: req.caller.userId, id: req.params.id, isOwnerRole: false });
    if (!result.ok) return res.status(result.statusCode || 400).json({ success: false, error: result.error });
    res.json({ success: true, ...result });
  });

  router.post('/conversations/:id/messages', writeLimiter, (req, res) => {
    const content = typeof req.body?.content === 'string' ? req.body.content.trim() : '';
    if (!content) {
      return res.status(400).json({ success: false, error_code: 'EMPTY_MESSAGE', error: 'Message content is required.' });
    }
    const result = memCtx.appendMessage({
      ownerId: req.caller.userId,
      conversationId: req.params.id,
      role: req.body?.role,
      content,
      isOwnerRole: false
    });
    if (!result.ok) return res.status(result.statusCode || 400).json({ success: false, error: result.error });
    res.status(201).json({ success: true, ...result });
  });

  // ── Legacy ARGOS Intelligence Reports (strictly authenticated & owner-isolated) ──
  router.post('/report', writeLimiter, async (req, res) => {
    try {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const title = body.title !== undefined ? String(body.title).trim().slice(0, 200) : '';
      const locationName = body.locationName !== undefined ? String(body.locationName).trim().slice(0, 240) : null;
      const analystNotes = body.analystNotes !== undefined
        ? String(body.analystNotes).slice(0, 4000)
        : (body.notes !== undefined ? String(body.notes).slice(0, 4000) : '');
      const investigationType = body.investigationType || 'geographic';
      const rawCoords = body.coordinates || (body.lat !== undefined && body.lon !== undefined ? { lat: body.lat, lon: body.lon } : null);

      let coordinates = null;
      if (rawCoords !== null && rawCoords !== undefined) {
        if (typeof rawCoords !== 'object') {
          return res.status(400).json({ success: false, error_code: 'INVALID_COORDINATES', error: 'Invalid coordinates object.' });
        }
        const lat = Number(rawCoords.lat);
        const lon = Number(rawCoords.lon);
        if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
          return res.status(400).json({ success: false, error_code: 'INVALID_COORDINATES', error: 'Coordinates must be valid lat (-90..90) and lon (-180..180).' });
        }
        coordinates = { lat, lon };
      }

      let findings = body.findings && typeof body.findings === 'object' && !Array.isArray(body.findings) ? body.findings : {};
      if (coordinates && osintService?.getLocationIntelligence) {
        try {
          const locationIntel = await osintService.getLocationIntelligence(coordinates.lat, coordinates.lon);
          findings = {
            geocoding: locationIntel.geocoding,
            environmental: locationIntel.environmental,
            elevation: locationIntel.elevation,
            infrastructure: locationIntel.infrastructure,
            timezone: locationIntel.timezone,
            countryIntelligence: locationIntel.countryIntelligence,
            historicalContext: locationIntel.historicalContext
          };
        } catch (e) {
          console.warn('[Intelligence] Report data collection partial failure:', e.message);
        }
      }

      // Derive ownership EXCLUSIVELY from verified req.caller.userId (never body/header/query)
      const report = intelligenceReportService.generateReport({
        title: title || `Intelligence Report — ${new Date().toISOString()}`,
        investigationType,
        coordinates,
        locationName,
        findings,
        analystNotes,
        requestedBy: req.caller.userId,
        ownerId: req.caller.userId
      });

      res.json({ success: true, report, summary: intelligenceReportService.formatReportSummary(report) });
    } catch (e) {
      res.status(500).json({ success: false, error: 'Report generation failed', details: e.message });
    }
  });

  router.get('/reports', readLimiter, (req, res) => {
    const result = intelligenceReportService.listReports({ ownerId: req.caller.userId });
    if (!result.success) return res.status(result.statusCode || 500).json(result);
    res.json(result);
  });

  router.get('/reports/:id', readLimiter, (req, res) => {
    const result = intelligenceReportService.getReport(req.params.id, { ownerId: req.caller.userId });
    if (!result.success) {
      if (result.statusCode === 403) {
        logSecurityAudit('intelligence.report_access_denied', { reportId: req.params.id, actor: req.caller.userId }, 'WARNING');
      }
      return res.status(result.statusCode || 400).json(result);
    }
    res.json(result);
  });

  router.delete('/reports/:id', writeLimiter, (req, res) => {
    const result = intelligenceReportService.deleteReport(req.params.id, { ownerId: req.caller.userId });
    if (!result.success) {
      if (result.statusCode === 403) {
        logSecurityAudit('intelligence.report_delete_denied', { reportId: req.params.id, actor: req.caller.userId }, 'WARNING');
      }
      return res.status(result.statusCode || 400).json(result);
    }
    res.json(result);
  });

  return router;
}

module.exports = { createIntelligenceRouter };
