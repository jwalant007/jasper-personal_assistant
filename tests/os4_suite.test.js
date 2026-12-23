const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const express = require('../server/node_modules/express');
const { createOs4Router } = require('../server/os4/os4Router');

const DATA_DIR = path.join(__dirname, '..', 'server', 'data');
const CLEANUP_FILES = [
  'os4_collaboration.json',
  'os4_missions.json',
  'os4_workflows.json',
  'os4_memory_v2.json',
  'os4_knowledge_vault.json',
  'os4_continuity.json',
  'os4_watchtower.json',
  'os4_lab.json',
  'os4_plugins.json',
  'os4_backups.json'
];

function createApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/os4', createOs4Router({
    agentEngine: {
      processQuery: async ({ query }) => ({ response: `OS4_TEST_RESPONSE: ${query}` })
    },
    ollamaBridge: { checkOllamaAlive: async () => false, getInstalledModels: async () => [] },
    codeSandboxEngine: { getStatus: () => ({ enabled: false, mode: 'disabled_in_production' }) },
    tvController: { getConfig: () => ({ tvIp: '192.168.1.10', activeTarget: 'tv' }) },
    phoneController: { isConnected: () => false }
  }));
  return app;
}

function req(app, method, urlPath, body = null) {
  return new Promise((resolve, reject) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      const r = http.request({
        hostname: '127.0.0.1',
        port,
        path: urlPath,
        method,
        headers: { 'Content-Type': 'application/json' }
      }, (res) => {
        let data = '';
        res.on('data', c => { data += c; });
        res.on('end', () => {
          server.close(() => {
            let json = null;
            try { json = JSON.parse(data); } catch {}
            resolve({ status: res.statusCode, body: json || data });
          });
        });
      });
      r.on('error', e => server.close(() => reject(e)));
      if (body !== null) r.write(JSON.stringify(body));
      r.end();
    });
  });
}

test('OS4 Feature 1 & 5: Mission Control decomposes, advances & independently verifies steps', async () => {
  const app = createApp();
  const created = await req(app, 'POST', '/api/os4/missions', {
    objective: 'Build a website, secure it and deploy it',
    priority: 'high'
  });
  assert.strictEqual(created.status, 200);
  assert.strictEqual(created.body.mission.steps.length, 4);
  const id = created.body.mission.id;

  const adv = await req(app, 'POST', `/api/os4/missions/${id}/advance`, {});
  assert.strictEqual(adv.status, 200);
  assert.strictEqual(adv.body.mission.steps[0].status, 'completed');
  assert.strictEqual(adv.body.mission.steps[0].verification.verified, true);

  const collab = await req(app, 'GET', '/api/os4/collaboration');
  assert.ok(collab.body.messages.length >= 2);
});

test('OS4 Feature 2: Memory 2.0 enforces consent, detects duplicates & supports search', async () => {
  const app = createApp();
  const blocked = await req(app, 'POST', '/api/os4/memory', {
    text: 'My home address is private',
    category: 'personal_approved',
    userApproved: false
  });
  assert.strictEqual(blocked.status, 400);

  const first = await req(app, 'POST', '/api/os4/memory', {
    text: 'User prefers dark obsidian theme across all workspaces',
    scope: 'long_term',
    category: 'preference',
    importance: 8
  });
  assert.strictEqual(first.status, 200);
  assert.strictEqual(first.body.duplicateWarning, false);

  const dup = await req(app, 'POST', '/api/os4/memory', {
    text: 'User prefers dark obsidian theme across all workspaces',
    scope: 'long_term',
    category: 'preference'
  });
  assert.strictEqual(dup.body.duplicateWarning, true);

  const found = await req(app, 'GET', '/api/os4/memory?q=obsidian');
  assert.ok(found.body.memories.length >= 1);
});

test('OS4 Feature 3: Digital Twin builds connected node graph', async () => {
  const app = createApp();
  const res = await req(app, 'GET', '/api/os4/digital-twin');
  assert.strictEqual(res.status, 200);
  assert.ok(res.body.twin.nodes.length >= 4);
  assert.ok(res.body.twin.edges.length >= 3);
});

test('OS4 Feature 4: Visual Workflow Builder generates NL DAG & executes safe dry-run', async () => {
  const app = createApp();
  const gen = await req(app, 'POST', '/api/os4/workflows/generate', {
    prompt: 'Every morning check weather and summarize news'
  });
  assert.strictEqual(gen.status, 200);
  assert.ok(gen.body.workflow.nodes.length >= 4);

  const run = await req(app, 'POST', `/api/os4/workflows/${gen.body.workflow.id}/run`, {});
  assert.strictEqual(run.status, 200);
  assert.strictEqual(run.body.run.mode, 'safe_dry_run');
});

test('OS4 Feature 6, 7 & 9: Local AI, Continuity consent pairing & Watchtower telemetry', async () => {
  const app = createApp();
  const local = await req(app, 'GET', '/api/os4/local-ai');
  assert.strictEqual(local.status, 200);
  assert.ok(local.body.hardware.cpuCores >= 1);

  const unauthPair = await req(app, 'POST', '/api/os4/continuity/pair', { name: 'Phone', authorized: false });
  assert.strictEqual(unauthPair.status, 400);

  const paired = await req(app, 'POST', '/api/os4/continuity/pair', { name: 'My Pixel', platform: 'android', authorized: true });
  assert.strictEqual(paired.status, 200);
  assert.strictEqual(paired.body.device.pairingCode.length, 6);

  const wt = await req(app, 'GET', '/api/os4/watchtower');
  assert.strictEqual(wt.status, 200);
  assert.ok(typeof wt.body.current.ramUsedPct === 'number');
});

test('OS4 Feature 8: Knowledge Vault indexes safe docs & excludes .env secrets', async () => {
  const app = createApp();
  const res = await req(app, 'POST', '/api/os4/vault/reindex', {});
  assert.strictEqual(res.status, 200);
  assert.ok(res.body.totalIndexed > 10);
  assert.ok(!res.body.docs.some(d => d.name.startsWith('.env')), 'Must never index .env files');
});

test('OS4 Feature 11, 12 & 14: Lab benchmark, Predictive insights & Plugin Marketplace', async () => {
  const app = createApp();
  const exp = await req(app, 'POST', '/api/os4/lab/run', { prompt: 'hello lab', modelLabel: 'test-model' });
  assert.strictEqual(exp.status, 200);
  assert.strictEqual(exp.body.experiment.ok, true);

  const pred = await req(app, 'GET', '/api/os4/predictive');
  assert.strictEqual(pred.status, 200);
  assert.ok(Array.isArray(pred.body.insights));

  const plugins = await req(app, 'GET', '/api/os4/plugins');
  assert.ok(plugins.body.plugins.length >= 10);
  const toggle = await req(app, 'POST', '/api/os4/plugins/plg_spotify', { installed: true, enabled: true });
  assert.strictEqual(toggle.status, 200);
  assert.strictEqual(toggle.body.plugin.installed, true);
});

test('OS4 Feature 13: Encrypted Backup uses real AES-256-GCM & rejects wrong passphrase', async () => {
  const app = createApp();
  const shortPass = await req(app, 'POST', '/api/os4/backups', { passphrase: 'short' });
  assert.strictEqual(shortPass.status, 400);

  const bak = await req(app, 'POST', '/api/os4/backups', { passphrase: 'StrongTestPassword123!', label: 'Test Bak' });
  assert.strictEqual(bak.status, 200);
  assert.strictEqual(bak.body.backup.cipher, 'AES-256-GCM + scrypt');

  const okVerify = await req(app, 'POST', `/api/os4/backups/${bak.body.backup.id}/verify`, { passphrase: 'StrongTestPassword123!' });
  assert.strictEqual(okVerify.body.result.hashValid, true);
  assert.strictEqual(okVerify.body.result.decryptValid, true);

  const badVerify = await req(app, 'POST', `/api/os4/backups/${bak.body.backup.id}/verify`, { passphrase: 'WrongPassword999!' });
  assert.strictEqual(badVerify.body.result.hashValid, true);
  assert.strictEqual(badVerify.body.result.decryptValid, false);
});

test.after(() => {
  for (const f of CLEANUP_FILES) {
    try { fs.rmSync(path.join(DATA_DIR, f), { force: true }); } catch {}
  }
  try { fs.rmSync(path.join(DATA_DIR, 'encrypted_backups'), { recursive: true, force: true }); } catch {}
});
