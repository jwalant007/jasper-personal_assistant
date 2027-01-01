/**
 * J.A.S.P.E.R. OS — Sprint 07 Personal Intelligence, Context Awareness & Daily Assistant Tests
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('../server/node_modules/express');
const fs = require('node:fs');
const path = require('node:path');

const { createPersonalRouter } = require('../server/personal/personalRouter');
const p = require('../server/personal/personalOrchestrator');

const DATA_DIR = path.join(__dirname, '..', 'server', 'data');
const TEMP_FILES = [
  'personal_projects.json',
  'personal_voice_config.json',
  'personal_context_settings.json',
  'personal_calendar.json',
  'personal_reminders.json',
  'personal_briefing_prefs.json',
  'personal_briefing_sent.json',
  'personal_personality.json',
  'intel_memories.json'
];

function backupFiles() {
  const map = new Map();
  for (const f of TEMP_FILES) {
    const fp = path.join(DATA_DIR, f);
    map.set(fp, fs.existsSync(fp) ? fs.readFileSync(fp) : null);
  }
  return map;
}

function restoreFiles(map) {
  for (const [fp, buf] of map.entries()) {
    if (buf === null) {
      if (fs.existsSync(fp)) fs.unlinkSync(fp);
    } else {
      fs.writeFileSync(fp, buf);
    }
  }
}

function startTestApp() {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const hdr = req.headers.authorization;
    if (hdr === 'Bearer user_a') req.auth = { verified: true, userId: 's7_alice', role: 'user' };
    else if (hdr === 'Bearer user_b') req.auth = { verified: true, userId: 's7_bob', role: 'user' };
    next();
  });
  app.use('/api/personal', createPersonalRouter());
  return new Promise(resolve => {
    const srv = app.listen(0, '127.0.0.1', () => resolve(srv));
  });
}

function reqJson(port, method, urlPath, { token = null, body = null, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const req = http.request({
      host: '127.0.0.1',
      port,
      method,
      path: urlPath,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(data ? { 'Content-Length': Buffer.byteLength(data) } : {}),
        ...headers
      }
    }, res => {
      let raw = '';
      res.on('data', c => raw += c);
      res.on('end', () => resolve({ status: res.statusCode, json: raw ? JSON.parse(raw) : {} }));
    });
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

test('Sprint 07 API: Auth 401, Memory isolation & sensitive guard, Projects & matching', async () => {
  const backup = backupFiles();
  const srv = await startTestApp();
  const port = srv.address().port;
  try {
    // 1. Unauthenticated & spoofed x-user-id rejected with 401
    const unauth = await reqJson(port, 'GET', '/api/personal/overview', { headers: { 'x-user-id': 's7_alice' } });
    assert.equal(unauth.status, 401);

    // 2. Memory: save, sensitive block, extraction filter, cross-user isolation, delete temp
    const saved = await reqJson(port, 'POST', '/api/personal/memories', {
      token: 'user_a',
      body: { category: 'personal_preference', content: 'I prefer concise technical explanations.' }
    });
    assert.equal(saved.status, 201);
    const memId = saved.json.memory.id;

    const sens = await reqJson(port, 'POST', '/api/personal/memories', {
      token: 'user_a',
      body: { category: 'personal_context', content: 'My Aadhaar number is sensitive.' }
    });
    assert.equal(sens.status, 403);
    assert.equal(sens.json.error_code, 'SENSITIVE_CONSENT_REQUIRED');

    assert.equal(p.memoryCenter.extractMemoryCandidates("Don't remember this temporary note.").length, 0);
    assert.ok(p.memoryCenter.extractMemoryCandidates('I prefer concise bullet points.').length === 1);

    // Cross-user isolation
    const bobList = await reqJson(port, 'GET', '/api/personal/memories', { token: 'user_b' });
    assert.equal(bobList.json.memories.length, 0);
    const bobDel = await reqJson(port, 'DELETE', `/api/personal/memories/${memId}`, { token: 'user_b' });
    assert.ok(bobDel.status === 403 || bobDel.status === 404);

    // Temporary context cleanup
    await reqJson(port, 'POST', '/api/personal/memories', {
      token: 'user_a',
      body: { category: 'temporary_context', content: 'Working on Sprint 07 right now.' }
    });
    const cleared = await reqJson(port, 'DELETE', '/api/personal/memories/temporary', { token: 'user_a' });
    assert.equal(cleared.status, 200);
    assert.ok(cleared.json.deleted >= 1);

    // 3. Projects: create, duplicate 409, auto-match, cross-user isolation, archive
    const proj = await reqJson(port, 'POST', '/api/personal/projects', {
      token: 'user_a',
      body: { name: 'JASPER OS', phase: 'Sprint 07', keywords: ['jasper', 'orchestrator'] }
    });
    assert.equal(proj.status, 201);
    const dup = await reqJson(port, 'POST', '/api/personal/projects', {
      token: 'user_a',
      body: { name: 'JASPER OS' }
    });
    assert.equal(dup.status, 409);

    const match = p.projects.matchProjectFromText({ ownerId: 's7_alice', text: 'Continue the JASPER OS development' });
    assert.equal(match.matched?.name, 'JASPER OS');

    const bobProj = await reqJson(port, 'GET', '/api/personal/projects', { token: 'user_b' });
    assert.equal(bobProj.json.projects.length, 0);

    const arch = await reqJson(port, 'POST', `/api/personal/projects/${proj.json.project.id}/archive`, { token: 'user_a' });
    assert.equal(arch.status, 200);
    assert.equal(arch.json.project.status, 'archived');
  } finally {
    if (typeof srv.closeAllConnections === 'function') srv.closeAllConnections();
    srv.close();
    restoreFiles(backup);
  }
});

test('Sprint 07: Voice 8-state machine, Context permissions, Briefing dedup, Personality lock & Multimodal', async () => {
  const backup = backupFiles();
  try {
    const owner = 's7_test_owner';

    // Voice 8-state lifecycle & privacy
    const v0 = p.voice.getVoiceStatus({ ownerId: owner });
    assert.equal(v0.session.state, 'DISABLED');
    assert.equal(v0.privacy.rawAudioStored, false);
    assert.equal(v0.privacy.hiddenRecording, false);
    assert.equal(v0.hardwareVerification.hardwareTested, false);

    // Invalid jump DISABLED -> LISTENING blocked
    assert.equal(p.voice.transitionVoiceState({ ownerId: owner, toState: 'LISTENING' }).ok, false);
    p.voice.updateVoiceConfig({ ownerId: owner, patch: { enabled: true } });
    assert.equal(p.voice.transitionVoiceState({ ownerId: owner, toState: 'WAKE_DETECTED' }).ok, true);
    assert.equal(p.voice.transitionVoiceState({ ownerId: owner, toState: 'LISTENING' }).ok, true);
    assert.equal(p.voice.transitionVoiceState({ ownerId: owner, toState: 'PROCESSING' }).ok, true);
    assert.equal(p.voice.transitionVoiceState({ ownerId: owner, toState: 'RESPONDING' }).ok, true);
    assert.equal(p.voice.transitionVoiceState({ ownerId: owner, toState: 'INTERRUPTED' }).ok, true);
    assert.equal(p.voice.transitionVoiceState({ ownerId: owner, toState: 'IDLE' }).ok, true);

    // Context Awareness
    assert.equal(p.context.getContextPermissions({ ownerId: owner }).covertMonitoringAllowed, false);
    const denied = p.context.updateActiveContext({ ownerId: owner, payload: { source: 'desktop_bridge', activeApplication: 'Code' } });
    assert.equal(denied.ok, false);
    assert.equal(denied.error_code, 'SOURCE_NOT_AUTHORIZED');
    p.context.updateContextPermissions({ ownerId: owner, patch: { excludedApps: ['keepass'] } });
    const excl = p.context.updateActiveContext({ ownerId: owner, payload: { source: 'jasper_navigation', activeApplication: 'KeePass' } });
    assert.equal(excl.error_code, 'APP_EXCLUDED');
    const okCtx = p.context.updateActiveContext({ ownerId: owner, payload: { source: 'jasper_navigation', activeModule: 'ARGOS ATLAS' } });
    assert.equal(okCtx.ok, true);
    assert.equal(p.context.clearActiveContext({ ownerId: owner }).cleared, true);

    // Daily Briefing: honest unavailable, no fake events, dedup guard
    const br0 = p.briefing.buildBriefing({ ownerId: owner, kind: 'morning' });
    assert.equal(br0.sections.weather.status, 'UNAVAILABLE');
    assert.equal(br0.sections.news.status, 'UNAVAILABLE');
    assert.equal(br0.sections.calendar.today.length, 0);
    const rem = p.briefing.addReminder({ ownerId: owner, title: 'Review Sprint 07' });
    assert.equal(rem.ok, true);
    assert.equal(p.briefing.listReminders({ ownerId: owner }).length, 1);
    assert.equal(p.briefing.checkDuplicateDelivery({ ownerId: owner, kind: 'morning', dateKey: '2027-01-02' }).duplicate, false);
    assert.equal(p.briefing.checkDuplicateDelivery({ ownerId: owner, kind: 'morning', dateKey: '2027-01-02' }).duplicate, true);

    // Personality invariants locked
    const per = p.personality.updatePersonality({
      ownerId: owner,
      patch: { personality: 'analytical', communicationStyle: 'concise', cannotOverrideSecurity: false, cannotOverrideApprovals: false }
    });
    assert.equal(per.personality.cannotOverrideSecurity, true);
    assert.equal(per.personality.cannotOverrideApprovals, true);
    const inst = p.personality.buildSystemInstruction({ ownerId: owner, provider: 'ollama' });
    assert.ok(inst.instruction.includes('SAFETY INVARIANT'));
    assert.ok(inst.instruction.includes('analytical'));

    // Multimodal: executable blocked, cloud consent gate, provider fallback
    const exe = p.multimodal.analyzeUpload({ ownerId: owner, filename: 'malware.exe', sizeBytes: 100 });
    assert.equal(exe.ok, false);
    const img = p.multimodal.analyzeUpload({ ownerId: owner, filename: 'shot.png', mimeType: 'image/png', sizeBytes: 200, preferredProvider: 'ollama' });
    assert.equal(img.ok, true);
    assert.equal(img.requiresCloudConsent, true);
    assert.equal(img.routing.fallbackUsed, true);
    assert.equal(img.routing.provider, 'gemini');
    assert.equal(p.multimodal.getSupportedFormats().localOcrEngineInstalled, false);

    // Unified Orchestrator context builder
    const ctxBundle = p.buildPromptContext({ ownerId: owner, userText: 'I prefer direct answers', provider: 'gemini' });
    assert.equal(ctxBundle.invariantsLocked, true);
    assert.ok(ctxBundle.memoryCandidates.length === 1);
  } finally {
    restoreFiles(backup);
  }
});
