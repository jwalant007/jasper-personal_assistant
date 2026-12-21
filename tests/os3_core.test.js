const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const express = require('../server/node_modules/express');
const { createJasperCoreRouter, decomposeDirective, classifyActionLevel } = require('../server/jasperCoreRouter');

function createTestApp() {
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    req.userId = 'test_owner';
    next();
  });

  const router = createJasperCoreRouter({
    agentEngine: {
      processQuery: async ({ query }) => ({ response: `MOCK_INTEL: ${query}` })
    },
    dbManager: { getMemories: () => [{ id: 1 }] },
    vectorMemory: { getAll: () => [{ id: 1 }, { id: 2 }] },
    codeSandboxEngine: {
      getStatus: () => ({
        enabled: false,
        mode: 'disabled_in_production',
        message: 'Arbitrary code execution is disabled in production cloud environments.'
      })
    },
    permissionLayer: {
      _cfg: { tool_overrides: {}, global_settings: { maxAutoExecuteLevel: 1 } },
      getConfig() { return this._cfg; },
      updateGlobalSettings(s) { this._cfg.global_settings = { ...this._cfg.global_settings, ...s }; }
    },
    tvController: { getConfig: () => ({ tvIp: '192.168.1.50', activeTarget: 'tv' }) },
    phoneController: { isConnected: () => false },
    satelliteService: { getStatus: () => ({ status: 'online' }) },
    osintService: {}
  });

  app.use('/api/os3', router);
  return app;
}

function request(app, method, urlPath, body = null) {
  return new Promise((resolve, reject) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      const req = http.request({
        hostname: '127.0.0.1',
        port,
        path: urlPath,
        method,
        headers: { 'Content-Type': 'application/json' }
      }, (res) => {
        let data = '';
        res.on('data', chunk => { data += chunk; });
        res.on('end', () => {
          server.close(() => {
            let json = null;
            try { json = JSON.parse(data); } catch {}
            resolve({ status: res.statusCode, body: json || data });
          });
        });
      });
      req.on('error', err => server.close(() => reject(err)));
      if (body !== null) req.write(JSON.stringify(body));
      req.end();
    });
  });
}

test('JASPER CORE: Multi-agent decomposition routes security + downloads to sentinel & automation', () => {
  const plan = decomposeDirective('Check my laptop security and organise my downloads');
  assert.strictEqual(plan.isMultiAgent, true);
  assert.ok(plan.involvedAgents.includes('sentinel'), 'Expected sentinel agent');
  assert.ok(plan.involvedAgents.includes('automation'), 'Expected automation agent');
  assert.strictEqual(plan.subtasks.every(s => s.level === 1), true);
});

test('JASPER CORE: 3D model prompt routes to intelligence with 3D Studio handoff', () => {
  const plan = decomposeDirective('Create a futuristic 3D model of a security drone');
  assert.strictEqual(plan.primaryAgent, 'intelligence');
  assert.ok(plan.handoff && plan.handoff.tab === 'studio3d');
});

test('JASPER CORE: Action level classifier marks critical actions L4 and sensitive actions L3', () => {
  assert.strictEqual(classifyActionLevel('telemetry:read').level, 1);
  assert.strictEqual(classifyActionLevel('device:command').level, 2);
  assert.strictEqual(classifyActionLevel('code:execute').level, 3);
  assert.strictEqual(classifyActionLevel('comms:send_message').level, 3);
  assert.strictEqual(classifyActionLevel('files:delete').level, 4);
  assert.strictEqual(classifyActionLevel('finance:transaction').level, 4);
  assert.strictEqual(classifyActionLevel('security:modify_config').level, 4);
});

test('API /api/os3/status: Returns real OS telemetry, 3 agents & disabled sandbox', async () => {
  const app = createTestApp();
  const res = await request(app, 'GET', '/api/os3/status');
  assert.strictEqual(res.status, 200);
  assert.strictEqual(res.body.success, true);
  assert.strictEqual(res.body.osVersion, '3.0.0');
  assert.ok(res.body.agents.automation && res.body.agents.intelligence && res.body.agents.sentinel);
  assert.strictEqual(res.body.sandbox.enabled, false);
  assert.ok(res.body.system.cpuCores >= 1);
  assert.strictEqual(res.body.counts.memories, 2);
});

test('API /api/os3/orchestrate: Auto-executes L1 multi-agent query and combines outputs', async () => {
  const app = createTestApp();
  const res = await request(app, 'POST', '/api/os3/orchestrate', {
    message: 'Check my laptop security and organise my downloads'
  });
  assert.strictEqual(res.status, 200);
  assert.strictEqual(res.body.status, 'completed');
  assert.strictEqual(res.body.is_multi_agent, true);
  assert.ok(res.body.final_response.includes('SENTINEL'));
  assert.ok(res.body.final_response.includes('AUTOMATION'));
});

test('API /api/os3/orchestrate & /confirm: Enforces L4 critical gate and rejects invalid tokens', async () => {
  const app = createTestApp();
  const gate = await request(app, 'POST', '/api/os3/orchestrate', {
    message: 'disable firewall immediately'
  });
  assert.strictEqual(gate.status, 200);
  assert.strictEqual(gate.body.status, 'awaiting_critical_approval');
  assert.strictEqual(gate.body.highest_level, 4);
  assert.ok(gate.body.confirmation_token);

  // Rejects bad token
  const bad = await request(app, 'POST', '/api/os3/confirm', { token: 'fake-token', decision: 'approve' });
  assert.strictEqual(bad.status, 404);

  // Rejects L4 approval without critical_verified flag
  const unverified = await request(app, 'POST', '/api/os3/confirm', {
    token: gate.body.confirmation_token,
    decision: 'approve',
    critical_verified: false
  });
  assert.strictEqual(unverified.status, 403);

  // Allows deny cleanly
  const denied = await request(app, 'POST', '/api/os3/confirm', {
    token: gate.body.confirmation_token,
    decision: 'deny'
  });
  assert.strictEqual(denied.status, 200);
  assert.strictEqual(denied.body.status, 'denied');
});

test('API /api/os3/cameras: Enforces explicit authorization and rejects unsafe URL schemes', async () => {
  const app = createTestApp();

  const unauth = await request(app, 'POST', '/api/os3/cameras', {
    name: 'Unauthorized Cam',
    type: 'public_traffic',
    feedUrl: 'https://example.com/cam.jpg',
    authorized: false
  });
  assert.strictEqual(unauth.status, 403);

  const unsafe = await request(app, 'POST', '/api/os3/cameras', {
    name: 'Bad Scheme Cam',
    type: 'public_traffic',
    feedUrl: 'javascript:alert(1)',
    authorized: true
  });
  assert.strictEqual(unsafe.status, 400);

  const ok = await request(app, 'POST', '/api/os3/cameras', {
    name: 'City Traffic Test Feed',
    type: 'public_traffic',
    category: 'traffic',
    location: 'Test Junction',
    feedUrl: 'https://example.org/traffic/feed.jpg',
    authorized: true
  });
  assert.strictEqual(ok.status, 200);
  assert.ok(ok.body.camera && ok.body.camera.id);

  // Cleanup test camera entry
  const del = await request(app, 'DELETE', `/api/os3/cameras/${encodeURIComponent(ok.body.camera.id)}`);
  assert.strictEqual(del.status, 200);
});

test('API /api/os3/permissions: Caps max auto-execute strictly at Level 2', async () => {
  const app = createTestApp();
  const res = await request(app, 'POST', '/api/os3/permissions', { autonomyLevel: 4 });
  assert.strictEqual(res.status, 200);
  assert.strictEqual(res.body.settings.autonomyLevel, 2);

  // Reset back to safest default L1
  await request(app, 'POST', '/api/os3/permissions', { autonomyLevel: 1 });
});

test('API /api/os3/integrations: Reports honest matrix without exposing secrets', async () => {
  const app = createTestApp();
  const res = await request(app, 'GET', '/api/os3/integrations');
  assert.strictEqual(res.status, 200);
  assert.ok(Array.isArray(res.body.integrations) && res.body.integrations.length >= 10);
  const raw = JSON.stringify(res.body);
  assert.ok(!raw.includes('AIzaSy'), 'Must never leak Gemini API keys');
});
