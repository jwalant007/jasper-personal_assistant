'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const express = require('../server/node_modules/express');

process.env.NODE_ENV = 'test';

const DATA_DIR = path.join(__dirname, '..', 'server', 'data');
const FILES = ['core_tasks.json', 'core_approvals.json', 'core_runtime_prefs.json'];
const backups = {};

test.before(() => {
  for (const f of FILES) {
    const full = path.join(DATA_DIR, f);
    backups[f] = fs.existsSync(full) ? fs.readFileSync(full, 'utf8') : null;
    if (fs.existsSync(full)) fs.unlinkSync(full);
  }
});

test.after(() => {
  for (const f of FILES) {
    const full = path.join(DATA_DIR, f);
    if (backups[f] === null) {
      if (fs.existsSync(full)) fs.unlinkSync(full);
    } else {
      fs.writeFileSync(full, backups[f], 'utf8');
    }
  }
});

const { createLocalRuntime } = require('../server/core/localRuntime');
const { createCloudRuntime, isSafeExternalHttpsUrl } = require('../server/core/cloudRuntime');
const executionRouter = require('../server/core/executionRouter');
const { createCoreOrchestrator } = require('../server/core/orchestrator');
const { createCoreRouter } = require('../server/core/coreRouter');

test('LocalRuntime restricts directories, blocks unapproved/non-allowlisted apps, and requires CORE auth', async () => {
  const local = createLocalRuntime({
    codeSandboxEngine: { getStatus: () => ({ enabled: false, mode: 'disabled', message: 'fail-closed' }) }
  });

  // Unauthorized direct call rejected
  const unauth = await local.executeLocalOperation({ action: 'automation:files_preview', fromCore: false });
  assert.equal(unauth.ok, false);
  assert.equal(unauth.error_code, 'AUTH_FAILURE');

  // Authorized workspace directory scan succeeds
  const okScan = await local.executeLocalOperation({ action: 'automation:files_preview', fromCore: true });
  assert.equal(okScan.ok, true);
  assert.ok(typeof okScan.fileCount === 'number');

  // Outside directory / sensitive .env strictly denied
  const outside = await local.executeLocalOperation({ action: 'automation:files_preview', payload: { directory: 'C:\\Windows\\System32' }, fromCore: true });
  assert.equal(outside.ok, false);
  assert.equal(outside.error_code, 'DIRECTORY_NOT_AUTHORIZED');
  assert.equal(local.isPathAuthorized(path.join(__dirname, '..', '.env')), false);

  // App control: requires permission AND allow-list (arbitrary commands blocked)
  const noPerm = await local.executeLocalOperation({ action: 'automation:app_control', payload: { appName: 'Open Notepad' }, permissionVerified: false, fromCore: true });
  assert.equal(noPerm.ok, false);
  assert.equal(noPerm.error_code, 'PERMISSION_REQUIRED');

  const okApp = await local.executeLocalOperation({ action: 'automation:app_control', payload: { appName: 'Open Notepad' }, permissionVerified: true, fromCore: true });
  assert.equal(okApp.ok, true);
  assert.equal(okApp.app, 'notepad');

  const badApp = await local.executeLocalOperation({ action: 'automation:app_control', payload: { appName: 'powershell -enc abc' }, permissionVerified: true, fromCore: true });
  assert.equal(badApp.ok, false);
  assert.equal(badApp.error_code, 'APP_NOT_ALLOWLISTED');
});

test('CloudRuntime enforces HTTPS, rate limiting, transient retry, and private-data approval gate', async () => {
  // HTTPS + SSRF checks
  assert.equal(isSafeExternalHttpsUrl('https://api.example.com/article'), true);
  assert.equal(isSafeExternalHttpsUrl('http://api.example.com/article'), false);
  assert.equal(isSafeExternalHttpsUrl('https://localhost:3000/secret'), false);
  assert.equal(isSafeExternalHttpsUrl('https://169.254.169.254/latest/meta-data'), false);
  assert.equal(isSafeExternalHttpsUrl('https://192.168.1.10/admin'), false);

  let attempts = 0;
  const cloud = createCloudRuntime({
    maxRequestsPerMinute: 2,
    agentEngine: {
      processQuery: async ({ query }) => {
        attempts += 1;
        if (query === 'FLAKY' && attempts === 1) {
          throw Object.assign(new Error('temporarily unavailable'), { status: 503 });
        }
        return { response: `CLOUD_OK: ${query}` };
      }
    }
  });

  // Private local data blocked without explicit approval
  const privBlocked = await cloud.runAiInference({
    query: 'Summarize private local contract',
    dataSensitivity: 'PRIVATE_LOCAL',
    externalTransmissionApproved: false
  });
  assert.equal(privBlocked.ok, false);
  assert.equal(privBlocked.error_code, 'PRIVACY_APPROVAL_REQUIRED');

  // Transient 503 retried once and succeeds
  const flaky = await cloud.runAiInference({ query: 'FLAKY' });
  assert.equal(flaky.ok, true);
  assert.equal(flaky.text, 'CLOUD_OK: FLAKY');
  assert.ok(cloud.getStatus().stats.retries >= 1);

  // Second allowed call consumes quota (max 2/min), third is RATE_LIMITED
  const ok2 = await cloud.runAiInference({ query: 'SECOND' });
  assert.equal(ok2.ok, true);
  const limited = await cloud.runAiInference({ query: 'THIRD' });
  assert.equal(limited.ok, false);
  assert.equal(limited.error_code, 'RATE_LIMITED');
});

test('Intelligent Router handles LOCAL, CLOUD, HYBRID examples and user preferLocal preference', () => {
  // Example 1: "Open Notepad" → LOCAL
  const rLocal = executionRouter.routeExecution({ agentId: 'automation', action: 'automation:app_control', userInput: 'Open Notepad' });
  assert.equal(rLocal.environment, 'LOCAL');
  assert.equal(rLocal.costTier, 'FREE_LOCAL');

  // Example 2: "Analyse this online article" → CLOUD
  const rCloud = executionRouter.routeExecution({ agentId: 'intelligence', action: 'intelligence:query', userInput: 'Analyse this online article' });
  assert.equal(rCloud.environment, 'CLOUD');
  assert.equal(rCloud.requiresExternalTransmissionApproval, false);

  // Example 3: "Summarise a private local document using an external AI model" → HYBRID + Ask permission
  const rHybrid = executionRouter.routeExecution({
    agentId: 'core',
    action: 'core:private_data_upload',
    userInput: 'Summarise a private local document using an external AI model'
  });
  assert.equal(rHybrid.environment, 'HYBRID');
  assert.equal(rHybrid.requiresExternalTransmissionApproval, true);
  assert.deepEqual(rHybrid.executionStages, ['LOCAL_READ', 'USER_PRIVACY_APPROVAL', 'CLOUD_INFERENCE']);

  // User preference preferLocal routes eligible AI query to LOCAL when Ollama is available
  executionRouter.setUserPreferences({ preferLocal: true, preferredProvider: 'ollama' });
  const rPref = executionRouter.routeExecution({
    agentId: 'intelligence',
    action: 'intelligence:query',
    userInput: 'What is photosynthesis?',
    ollamaAvailable: true
  });
  assert.equal(rPref.environment, 'LOCAL');
  executionRouter.setUserPreferences({ preferLocal: false, preferredProvider: 'auto' });
});

test('End-to-end Orchestrator + /api/core/runtime/* gates HYBRID private doc and executes after approval', async () => {
  let cloudCalls = 0;
  const orch = createCoreOrchestrator({
    agentEngine: {
      processQuery: async ({ query }) => {
        cloudCalls += 1;
        return { response: `Summary ready: ${query}` };
      }
    }
  });

  // 1. "Open Notepad" pauses for MEDIUM approval on LOCAL
  const notepad = await orch.submit({ message: 'Open Notepad' });
  assert.equal(notepad.task.status, 'WAITING_FOR_APPROVAL');
  assert.equal(notepad.task.executionEnvironment, 'LOCAL');
  await orch.resolveApproval(notepad.approval.approvalId, { decision: 'reject' });

  // 2. "Analyse this online article" runs directly on CLOUD
  const article = await orch.submit({ message: 'Analyse this online article' });
  assert.equal(article.task.status, 'COMPLETED');
  assert.equal(article.task.executionEnvironment, 'CLOUD');
  assert.equal(cloudCalls, 1);

  // 3. "Summarise a private local document using an external AI model" → HYBRID + HIGH approval BEFORE cloud call!
  const priv = await orch.submit({ message: 'Summarise a private local document using an external AI model' });
  assert.equal(priv.task.status, 'WAITING_FOR_APPROVAL');
  assert.equal(priv.task.executionEnvironment, 'HYBRID');
  assert.equal(priv.approval.riskLevel, 'HIGH');
  assert.equal(cloudCalls, 1, 'Cloud AI MUST NOT be called before explicit user privacy approval');

  // Approving with confirmDestructive: true allows the hybrid inference to proceed once
  const approved = await orch.resolveApproval(priv.approval.approvalId, { decision: 'approve', confirmDestructive: true });
  assert.equal(approved.task.status, 'COMPLETED');
  assert.equal(cloudCalls, 2);

  // 4. Verify HTTP /api/core/runtime/* endpoints
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.auth = { verified: true, userId: 'jwalant', role: 'owner' }; next(); });
  app.use('/api/core', createCoreRouter({ orchestrator: orch }));

  const srv = http.createServer(app);
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}/api/core`;

  try {
    const rtStatus = await (await fetch(`${base}/runtime/status`)).json();
    assert.equal(rtStatus.success, true);
    assert.equal(rtStatus.local.mode, 'LOCAL');
    assert.equal(rtStatus.cloud.mode, 'CLOUD');

    const preview = await (await fetch(`${base}/runtime/route-preview`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'Summarise a private local document using an external AI model' })
    })).json();
    assert.equal(preview.success, true);
    assert.equal(preview.routes[0].environment, 'HYBRID');
    assert.equal(preview.routes[0].requiresExternalTransmissionApproval, true);

    const prefs = await (await fetch(`${base}/runtime/preferences`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ preferLocal: true })
    })).json();
    assert.equal(prefs.success, true);
    assert.equal(prefs.preferences.preferLocal, true);
  } finally {
    srv.close();
  }
});
