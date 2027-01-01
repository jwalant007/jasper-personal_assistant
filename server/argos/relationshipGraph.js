/**
 * J.A.S.P.E.R. OS — Sprint 05 Part 05: Relationship Graph & Link Analysis
 *
 * Evidence-attributed nodes & edges; never implies guilt or wrongdoing.
 * Explicitly separates DOCUMENTED relationships from HYPOTHESIS links.
 */
'use strict';

const crypto = require('crypto');
const { readJson, writeJsonAtomic } = require('../os4/storage');

const GRAPHS_FILE = 'argos_graphs.json';

function loadGraphs() {
  const obj = readJson(GRAPHS_FILE, {});
  return obj && typeof obj === 'object' && !Array.isArray(obj) ? obj : {};
}

function saveGraphs(map) {
  writeJsonAtomic(GRAPHS_FILE, map);
}

function getGraph({ caseId, ownerId } = {}) {
  const map = loadGraphs();
  const g = map[caseId];
  if (!g) return { caseId, ownerId: String(ownerId || '').toLowerCase(), nodes: [], edges: [] };
  if (g.ownerId !== String(ownerId || '').toLowerCase()) return null;
  return g;
}

function addNode({ caseId, ownerId, label, type = 'organization', sourceUrl = null, annotation = '' } = {}) {
  const owner = String(ownerId || '').toLowerCase();
  const map = loadGraphs();
  if (!map[caseId]) map[caseId] = { caseId, ownerId: owner, nodes: [], edges: [] };
  if (map[caseId].ownerId !== owner) return { ok: false, statusCode: 403, error: 'Cannot modify another user\'s graph.' };

  const norm = String(label || '').trim().toLowerCase();
  const dup = map[caseId].nodes.find(n => n.label.toLowerCase() === norm && n.type === type);
  if (dup) return { ok: true, duplicate: true, node: dup };

  const node = {
    nodeId: `nd_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
    label: String(label || '').trim().slice(0, 120),
    type: String(type || 'organization').slice(0, 40),
    sourceUrl: sourceUrl || null,
    annotation: String(annotation || '').slice(0, 300),
    createdAt: new Date().toISOString()
  };
  map[caseId].nodes.push(node);
  saveGraphs(map);
  return { ok: true, duplicate: false, node };
}

function addEdge({ caseId, ownerId, fromNodeId, toNodeId, relationship, basis = 'DOCUMENTED', sourceUrl = null, confidence = 0.7, annotation = '' } = {}) {
  const owner = String(ownerId || '').toLowerCase();
  const map = loadGraphs();
  const g = map[caseId];
  if (!g) return { ok: false, statusCode: 404, error: 'Graph not found.' };
  if (g.ownerId !== owner) return { ok: false, statusCode: 403, error: 'Cannot modify another user\'s graph.' };

  const safeBasis = basis === 'HYPOTHESIS' ? 'HYPOTHESIS' : 'DOCUMENTED';
  if (safeBasis === 'DOCUMENTED' && !sourceUrl) {
    return { ok: false, statusCode: 400, error: 'DOCUMENTED relationships require a supporting sourceUrl citation.' };
  }

  const edge = {
    edgeId: `ed_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
    fromNodeId,
    toNodeId,
    relationship: String(relationship || 'associated_with').slice(0, 80),
    basis: safeBasis,
    sourceUrl: sourceUrl || null,
    confidence: Math.max(0.1, Math.min(1, Number(confidence) || 0.7)),
    annotation: String(annotation || '').slice(0, 300),
    neutralityNote: 'Graph relationships represent documented or hypothesized associations only — never guilt or wrongdoing.',
    timestamp: new Date().toISOString()
  };
  g.edges.push(edge);
  saveGraphs(map);
  return { ok: true, edge };
}

function filterGraph(graph, { entityType = null, relationship = null, basis = null } = {}) {
  if (!graph) return null;
  const nodes = entityType ? graph.nodes.filter(n => n.type === entityType) : graph.nodes;
  const nodeIds = new Set(nodes.map(n => n.nodeId));
  let edges = graph.edges.filter(e => !entityType || (nodeIds.has(e.fromNodeId) && nodeIds.has(e.toNodeId)));
  if (relationship) edges = edges.filter(e => e.relationship === relationship);
  if (basis) edges = edges.filter(e => e.basis === basis);
  return { ...graph, nodes, edges };
}

module.exports = {
  getGraph,
  addNode,
  addEdge,
  filterGraph
};
