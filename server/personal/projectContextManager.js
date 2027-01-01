/**
 * J.A.S.P.E.R. OS — Sprint 07 Part 02: Project Context Engine
 * Tracks ongoing projects per user with strict cross-project and cross-user isolation.
 */
'use strict';

const { readJson, writeJsonAtomic } = require('../os4/storage');
const { makeUuid } = require('../core/protocol');

const PROJECTS_FILE = 'personal_projects.json';
const VALID_STATUSES = new Set(['active', 'paused', 'completed', 'archived']);

function loadProjects() {
  const raw = readJson(PROJECTS_FILE, []);
  return Array.isArray(raw) ? raw : [];
}

function saveProjects(list) {
  writeJsonAtomic(PROJECTS_FILE, list.slice(0, 500));
}

function cleanArray(val, max = 30) {
  if (!Array.isArray(val)) return [];
  return val.map(v => String(v || '').trim().slice(0, 240)).filter(Boolean).slice(0, max);
}

function createProject({
  ownerId,
  name,
  description = '',
  goals = [],
  phase = 'planning',
  architecture = '',
  completedMilestones = [],
  pendingTasks = [],
  decisions = [],
  constraints = [],
  knownBugs = [],
  keywords = []
} = {}) {
  if (!ownerId) return { ok: false, statusCode: 401, error_code: 'OWNER_REQUIRED', error: 'Verified owner required.' };
  const cleanName = String(name || '').trim().slice(0, 120);
  if (cleanName.length < 2) {
    return { ok: false, statusCode: 400, error_code: 'INVALID_NAME', error: 'Project name must be at least 2 characters.' };
  }
  const list = loadProjects();
  const existing = list.find(p => p.ownerId === ownerId && p.name.toLowerCase() === cleanName.toLowerCase() && p.status !== 'archived');
  if (existing) {
    return { ok: false, statusCode: 409, error_code: 'DUPLICATE_PROJECT', error: `Active project "${cleanName}" already exists.`, project: existing };
  }
  const now = new Date().toISOString();
  const autoKeywords = Array.from(new Set([
    ...cleanArray(keywords, 20).map(k => k.toLowerCase()),
    ...cleanName.toLowerCase().split(/\s+/).filter(w => w.length >= 3)
  ]));
  const project = {
    id: `proj_${makeUuid().slice(0, 12)}`,
    ownerId,
    name: cleanName,
    description: String(description || '').trim().slice(0, 1200),
    goals: cleanArray(goals, 20),
    phase: String(phase || 'planning').trim().slice(0, 80),
    architecture: String(architecture || '').trim().slice(0, 2000),
    completedMilestones: cleanArray(completedMilestones, 50),
    pendingTasks: cleanArray(pendingTasks, 50),
    decisions: cleanArray(decisions, 40),
    constraints: cleanArray(constraints, 30),
    knownBugs: cleanArray(knownBugs, 40),
    keywords: autoKeywords,
    status: 'active',
    createdAt: now,
    updatedAt: now
  };
  list.unshift(project);
  saveProjects(list);
  return { ok: true, project };
}

function listProjects({ ownerId, includeArchived = false } = {}) {
  if (!ownerId) return [];
  return loadProjects().filter(p => p.ownerId === ownerId && (includeArchived || p.status !== 'archived'));
}

function getProject({ ownerId, projectId } = {}) {
  if (!ownerId || !projectId) return { ok: false, statusCode: 400, error_code: 'INVALID_REQUEST', error: 'Owner and projectId required.' };
  const project = loadProjects().find(p => p.id === projectId);
  if (!project) return { ok: false, statusCode: 404, error_code: 'NOT_FOUND', error: 'Project not found.' };
  if (project.ownerId !== ownerId) return { ok: false, statusCode: 403, error_code: 'FORBIDDEN', error: 'Project belongs to another user.' };
  return { ok: true, project };
}

function updateProject({ ownerId, projectId, patch = {} } = {}) {
  const list = loadProjects();
  const idx = list.findIndex(p => p.id === projectId);
  if (idx === -1) return { ok: false, statusCode: 404, error_code: 'NOT_FOUND', error: 'Project not found.' };
  if (list[idx].ownerId !== ownerId) return { ok: false, statusCode: 403, error_code: 'FORBIDDEN', error: 'Project belongs to another user.' };

  const cur = list[idx];
  const updated = {
    ...cur,
    ...(patch.name !== undefined ? { name: String(patch.name).trim().slice(0, 120) || cur.name } : {}),
    ...(patch.description !== undefined ? { description: String(patch.description).trim().slice(0, 1200) } : {}),
    ...(patch.phase !== undefined ? { phase: String(patch.phase).trim().slice(0, 80) } : {}),
    ...(patch.architecture !== undefined ? { architecture: String(patch.architecture).trim().slice(0, 2000) } : {}),
    ...(patch.goals !== undefined ? { goals: cleanArray(patch.goals, 20) } : {}),
    ...(patch.completedMilestones !== undefined ? { completedMilestones: cleanArray(patch.completedMilestones, 50) } : {}),
    ...(patch.pendingTasks !== undefined ? { pendingTasks: cleanArray(patch.pendingTasks, 50) } : {}),
    ...(patch.decisions !== undefined ? { decisions: cleanArray(patch.decisions, 40) } : {}),
    ...(patch.constraints !== undefined ? { constraints: cleanArray(patch.constraints, 30) } : {}),
    ...(patch.knownBugs !== undefined ? { knownBugs: cleanArray(patch.knownBugs, 40) } : {}),
    ...(patch.keywords !== undefined ? { keywords: cleanArray(patch.keywords, 20).map(k => k.toLowerCase()) } : {}),
    ...(patch.status !== undefined && VALID_STATUSES.has(patch.status) ? { status: patch.status } : {}),
    updatedAt: new Date().toISOString()
  };
  list[idx] = updated;
  saveProjects(list);
  return { ok: true, project: updated };
}

function archiveProject({ ownerId, projectId } = {}) {
  return updateProject({ ownerId, projectId, patch: { status: 'archived' } });
}

function matchProjectFromText({ ownerId, text = '' } = {}) {
  const lower = String(text || '').toLowerCase();
  if (!lower.trim()) return { ok: true, matched: null, ambiguous: false, candidates: [] };
  const projects = listProjects({ ownerId, includeArchived: false });
  const scored = projects.map(p => {
    let score = 0;
    if (lower.includes(p.name.toLowerCase())) score += 10;
    for (const kw of (p.keywords || [])) {
      if (kw.length >= 3 && lower.includes(kw)) score += 3;
    }
    return { project: p, score };
  }).filter(x => x.score > 0).sort((a, b) => b.score - a.score);

  if (!scored.length) return { ok: true, matched: null, ambiguous: false, candidates: [] };
  if (scored.length >= 2 && scored[0].score === scored[1].score) {
    return {
      ok: true,
      matched: null,
      ambiguous: true,
      candidates: scored.slice(0, 3).map(s => ({ id: s.project.id, name: s.project.name, score: s.score }))
    };
  }
  return {
    ok: true,
    matched: scored[0].project,
    ambiguous: false,
    candidates: scored.slice(0, 3).map(s => ({ id: s.project.id, name: s.project.name, score: s.score }))
  };
}

module.exports = {
  createProject,
  listProjects,
  getProject,
  updateProject,
  archiveProject,
  matchProjectFromText
};
