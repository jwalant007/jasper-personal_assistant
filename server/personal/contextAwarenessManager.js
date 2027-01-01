/**
 * J.A.S.P.E.R. OS — Sprint 07 Part 04: Context Awareness Engine
 * Tracks ONLY explicitly authorized context sources. Zero covert monitoring,
 * zero hidden screenshots, zero keylogging.
 */
'use strict';

const { readJson, writeJsonAtomic } = require('../os4/storage');

const CONTEXT_SETTINGS_FILE = 'personal_context_settings.json';

const DEFAULT_SOURCES = Object.freeze({
  jasper_navigation: true,
  active_project: true,
  active_conversation: true,
  active_task: true,
  selected_resource: true,
  desktop_bridge: false,
  browser_integration: false
});

const activeContexts = new Map();

function loadSettings() {
  const raw = readJson(CONTEXT_SETTINGS_FILE, {});
  return raw && typeof raw === 'object' ? raw : {};
}

function getContextPermissions({ ownerId }) {
  const all = loadSettings();
  const saved = all[ownerId] || {};
  return {
    enabled: saved.enabled !== false,
    sources: { ...DEFAULT_SOURCES, ...(saved.sources || {}) },
    excludedApps: Array.isArray(saved.excludedApps) ? saved.excludedApps : [],
    ttlMinutes: Math.min(240, Math.max(5, Number(saved.ttlMinutes) || 60)),
    covertMonitoringAllowed: false // hard invariant
  };
}

function updateContextPermissions({ ownerId, patch = {} }) {
  if (!ownerId) return { ok: false, statusCode: 401, error: 'Verified owner required.' };
  const all = loadSettings();
  const cur = getContextPermissions({ ownerId });
  const nextSources = { ...cur.sources };
  if (patch.sources && typeof patch.sources === 'object') {
    for (const k of Object.keys(DEFAULT_SOURCES)) {
      if (patch.sources[k] !== undefined) nextSources[k] = Boolean(patch.sources[k]);
    }
  }
  const next = {
    enabled: patch.enabled !== undefined ? Boolean(patch.enabled) : cur.enabled,
    sources: nextSources,
    excludedApps: Array.isArray(patch.excludedApps)
      ? patch.excludedApps.map(a => String(a).trim().toLowerCase().slice(0, 80)).filter(Boolean).slice(0, 50)
      : cur.excludedApps,
    ttlMinutes: patch.ttlMinutes !== undefined ? Math.min(240, Math.max(5, Number(patch.ttlMinutes) || 60)) : cur.ttlMinutes,
    covertMonitoringAllowed: false
  };
  all[ownerId] = next;
  writeJsonAtomic(CONTEXT_SETTINGS_FILE, all);
  return { ok: true, permissions: next };
}

function updateActiveContext({ ownerId, payload = {} }) {
  if (!ownerId) return { ok: false, statusCode: 401, error: 'Verified owner required.' };
  const perms = getContextPermissions({ ownerId });
  if (!perms.enabled) {
    return { ok: false, statusCode: 403, error_code: 'CONTEXT_DISABLED', error: 'Context awareness is disabled by user.' };
  }
  const source = String(payload.source || 'jasper_navigation');
  if (!perms.sources[source]) {
    return { ok: false, statusCode: 403, error_code: 'SOURCE_NOT_AUTHORIZED', error: `Context source "${source}" is not authorized.` };
  }
  const app = String(payload.activeApplication || 'JASPER OS').trim().slice(0, 80);
  if (perms.excludedApps.includes(app.toLowerCase())) {
    return { ok: false, statusCode: 403, error_code: 'APP_EXCLUDED', error: `Application "${app}" is excluded from context tracking.` };
  }
  const ctx = {
    ownerId,
    activeApplication: app,
    activeModule: String(payload.activeModule || '').trim().slice(0, 80) || null,
    activeProjectId: payload.activeProjectId ? String(payload.activeProjectId).trim().slice(0, 60) : null,
    activeConversationId: payload.activeConversationId ? String(payload.activeConversationId).trim().slice(0, 80) : null,
    currentTask: payload.currentTask ? String(payload.currentTask).trim().slice(0, 200) : null,
    selectedResource: payload.selectedResource ? String(payload.selectedResource).trim().slice(0, 200) : null,
    recentActivity: Array.isArray(payload.recentActivity) ? payload.recentActivity.slice(0, 5).map(r => String(r).slice(0, 120)) : [],
    source,
    permissionScope: 'explicit_user_authorized',
    timestamp: new Date().toISOString(),
    expiresAt: new Date(Date.now() + perms.ttlMinutes * 60000).toISOString()
  };
  activeContexts.set(ownerId, ctx);
  return { ok: true, context: ctx };
}

function getActiveContext({ ownerId }) {
  const ctx = activeContexts.get(ownerId);
  if (!ctx) return null;
  if (new Date(ctx.expiresAt).getTime() <= Date.now()) {
    activeContexts.delete(ownerId);
    return null;
  }
  return { ...ctx };
}

function clearActiveContext({ ownerId }) {
  activeContexts.delete(ownerId);
  return { ok: true, cleared: true };
}

module.exports = {
  getContextPermissions,
  updateContextPermissions,
  updateActiveContext,
  getActiveContext,
  clearActiveContext
};
