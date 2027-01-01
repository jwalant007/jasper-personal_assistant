/**
 * J.A.S.P.E.R. OS — Sprint 05 Unified ARGOS ATLAS Router (/api/argos)
 *
 * Strictly behind authGuard & Sprint 01 getVerifiedCaller (zero duplicate auth).
 */
'use strict';

const express = require('express');
const { getVerifiedCaller, createSlidingRateLimiter } = require('../core/coreRouter');
const argos = require('./argosManager');

function createArgosRouter() {
  const router = express.Router();
  const readLimiter = createSlidingRateLimiter({ name: 'argos_read', limit: 120, windowMs: 60000 });
  const writeLimiter = createSlidingRateLimiter({ name: 'argos_write', limit: 30, windowMs: 60000 });

  router.use((req, res, next) => {
    const caller = getVerifiedCaller(req);
    if (!caller) return res.status(401).json({ success: false, error_code: 'UNAUTHENTICATED', error: 'Verified authentication required.' });
    req.caller = caller;
    next();
  });

  router.get('/overview', readLimiter, (req, res) => {
    res.json({ success: true, ...argos.getOverview({ ownerId: req.caller.userId }) });
  });

  // Sources & Public Search
  router.get('/sources', readLimiter, (req, res) => {
    res.json({ success: true, sources: argos.sources.listSources() });
  });
  router.post('/sources', writeLimiter, (req, res) => {
    const out = argos.sources.registerSource(req.body || {});
    res.status(out.ok ? 201 : 400).json({ success: out.ok, ...out });
  });
  router.post('/search', writeLimiter, async (req, res) => {
    const out = await argos.sources.searchPublicSources(req.body?.query || '');
    res.status(out.ok ? 200 : 400).json({ success: out.ok, ...out });
  });

  // Entities & Timeline
  router.post('/entities/extract', readLimiter, (req, res) => {
    const list = argos.entities.extractEntities(req.body?.text || '', { sourceUrl: req.body?.sourceUrl || null, sourceTitle: req.body?.sourceTitle || '' });
    const duplicates = argos.entities.detectPotentialDuplicates(list);
    res.json({ success: true, entities: list, potentialDuplicates: duplicates });
  });
  router.post('/timeline/sort', readLimiter, (req, res) => {
    const events = argos.timeline.sortAndFilterTimeline(req.body?.events || [], req.body?.options || {});
    res.json({ success: true, events });
  });

  // GeoJSON
  router.get('/geo/layers', readLimiter, (req, res) => {
    res.json({ success: true, layers: argos.geo.getDefaultLayers() });
  });
  router.post('/geo/export', readLimiter, (req, res) => {
    res.json({ success: true, geojson: argos.geo.toGeoJson(req.body?.markers || []) });
  });
  router.post('/geo/import', readLimiter, (req, res) => {
    const out = argos.geo.fromGeoJson(req.body?.geojson);
    res.status(out.ok ? 200 : 400).json({ success: out.ok, ...out });
  });

  // Document analysis
  router.post('/documents/analyze', writeLimiter, (req, res) => {
    const out = argos.documents.analyzeArtifact({ ...(req.body || {}), ownerId: req.caller.userId });
    res.status(out.ok ? 200 : 400).json({ success: out.ok, ...out });
  });

  // Investigation cases & evidence
  router.get('/cases', readLimiter, (req, res) => {
    const list = argos.cases.listCases({ ownerId: req.caller.userId, status: req.query.status || null });
    res.json({ success: true, cases: list, total: list.length });
  });
  router.post('/cases', writeLimiter, (req, res) => {
    const out = argos.cases.createCase({ ...(req.body || {}), ownerId: req.caller.userId });
    res.status(out.ok ? 201 : (out.statusCode || 400)).json({ success: out.ok, ...out });
  });
  router.get('/cases/:id', readLimiter, (req, res) => {
    const out = argos.cases.getCase({ ownerId: req.caller.userId, caseId: req.params.id });
    res.status(out.ok ? 200 : (out.statusCode || 400)).json({ success: out.ok, ...out });
  });
  router.put('/cases/:id/status', writeLimiter, (req, res) => {
    const out = argos.cases.updateCaseStatus({ ownerId: req.caller.userId, caseId: req.params.id, status: req.body?.status });
    res.status(out.ok ? 200 : (out.statusCode || 400)).json({ success: out.ok, ...out });
  });
  router.post('/cases/:id/evidence', writeLimiter, (req, res) => {
    const out = argos.cases.addEvidence({ ...(req.body || {}), ownerId: req.caller.userId, caseId: req.params.id });
    res.status(out.ok ? 201 : (out.statusCode || 400)).json({ success: out.ok, ...out });
  });
  router.delete('/cases/:id', writeLimiter, (req, res) => {
    const out = argos.cases.deleteCase({ ownerId: req.caller.userId, caseId: req.params.id });
    res.status(out.ok ? 200 : (out.statusCode || 400)).json({ success: out.ok, ...out });
  });

  // Relationship graph
  router.get('/cases/:id/graph', readLimiter, (req, res) => {
    const c = argos.cases.getCase({ ownerId: req.caller.userId, caseId: req.params.id });
    if (!c.ok) return res.status(c.statusCode || 400).json({ success: false, error: c.error });
    const g = argos.graph.getGraph({ caseId: req.params.id, ownerId: req.caller.userId });
    res.json({ success: true, graph: argos.graph.filterGraph(g, req.query || {}) });
  });
  router.post('/cases/:id/graph/nodes', writeLimiter, (req, res) => {
    const c = argos.cases.getCase({ ownerId: req.caller.userId, caseId: req.params.id });
    if (!c.ok) return res.status(c.statusCode || 400).json({ success: false, error: c.error });
    const out = argos.graph.addNode({ ...(req.body || {}), caseId: req.params.id, ownerId: req.caller.userId });
    res.status(out.ok ? 201 : (out.statusCode || 400)).json({ success: out.ok, ...out });
  });
  router.post('/cases/:id/graph/edges', writeLimiter, (req, res) => {
    const c = argos.cases.getCase({ ownerId: req.caller.userId, caseId: req.params.id });
    if (!c.ok) return res.status(c.statusCode || 400).json({ success: false, error: c.error });
    const out = argos.graph.addEdge({ ...(req.body || {}), caseId: req.params.id, ownerId: req.caller.userId });
    res.status(out.ok ? 201 : (out.statusCode || 400)).json({ success: out.ok, ...out });
  });

  // Planner & 14-Section Report
  router.post('/plan', readLimiter, (req, res) => {
    const out = argos.planner.buildResearchPlan(req.body?.objective || '');
    res.status(out.ok ? 200 : 400).json({ success: out.ok, ...out });
  });
  router.post('/cases/:id/report', readLimiter, (req, res) => {
    const c = argos.cases.getCase({ ownerId: req.caller.userId, caseId: req.params.id });
    if (!c.ok) return res.status(c.statusCode || 400).json({ success: false, error: c.error });
    const g = argos.graph.getGraph({ caseId: req.params.id, ownerId: req.caller.userId });
    res.json({ success: true, ...argos.reports.generateCaseReport(c.investigation, { graph: g }) });
  });

  // Watchlists
  router.get('/watchlists', readLimiter, (req, res) => {
    res.json({ success: true, watchlists: argos.watchlists.listWatches({ ownerId: req.caller.userId }) });
  });
  router.post('/watchlists', writeLimiter, (req, res) => {
    const out = argos.watchlists.createWatch({ ...(req.body || {}), ownerId: req.caller.userId });
    res.status(out.ok ? 201 : (out.statusCode || 400)).json({ success: out.ok, ...out });
  });
  router.put('/watchlists/:id/status', writeLimiter, (req, res) => {
    const out = argos.watchlists.setWatchStatus({ ownerId: req.caller.userId, watchId: req.params.id, status: req.body?.status });
    res.status(out.ok ? 200 : (out.statusCode || 400)).json({ success: out.ok, ...out });
  });
  router.delete('/watchlists/:id', writeLimiter, (req, res) => {
    const out = argos.watchlists.deleteWatch({ ownerId: req.caller.userId, watchId: req.params.id });
    res.status(out.ok ? 200 : (out.statusCode || 400)).json({ success: out.ok, ...out });
  });

  return router;
}

module.exports = { createArgosRouter };
