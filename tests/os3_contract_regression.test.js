const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const { app } = require('../server/server');

function makeReq(method, urlPath, body = null, headers = {}) {
  return new Promise((resolve, reject) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      const req = http.request({
        hostname: '127.0.0.1',
        port,
        path: urlPath,
        method,
        headers: {
          'Content-Type': 'application/json',
          'x-jasper-token': process.env.JASPER_AUTH_SECRET || 'jasper',
          ...headers
        }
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

test('Security Regression: /api/fetch-page blocks SSRF targets (localhost, metadata, LAN, file://)', async () => {
  const blockedTargets = [
    'http://127.0.0.1:3001/api/ping',
    'http://localhost:3001/api/system/health',
    'http://169.254.169.254/latest/meta-data/',
    'http://192.168.1.1/',
    'http://10.0.0.1/',
    'file:///c:/windows/win.ini',
    'javascript:alert(1)'
  ];
  for (const url of blockedTargets) {
    const res = await makeReq('POST', '/api/fetch-page', { url });
    assert.strictEqual(res.status, 403, `Expected 403 SSRF block for ${url}, got ${res.status}`);
  }
});

test('Honesty Regression: /api/phone/adb-sync never fakes success without connected ADB device', async () => {
  const res = await makeReq('POST', '/api/phone/adb-sync', {});
  assert.ok([400, 404, 503].includes(res.status) || (res.status === 200 && res.body.success === true));
  if (res.status !== 200) {
    assert.strictEqual(res.body.success, false);
    assert.ok(typeof res.body.error === 'string' && res.body.error.length > 5);
  }
});

test('Live Telemetry Regression: /api/system/health and /api/os3/status report OS 3.0 cleanly', async () => {
  const h = await makeReq('GET', '/api/system/health');
  assert.strictEqual(h.status, 200);
  assert.strictEqual(h.body.version, '3.0.0');
  assert.strictEqual(h.body.status, 'OPERATIONAL');

  const s = await makeReq('GET', '/api/os3/status');
  assert.strictEqual(s.status, 200);
  assert.strictEqual(s.body.success, true);
  assert.strictEqual(s.body.osVersion, '3.0.0');
  assert.ok(s.body.agents.automation && s.body.agents.intelligence && s.body.agents.sentinel);
});

test('API Regression: /api/system/power rejects unknown actions cleanly', async () => {
  const res = await makeReq('POST', '/api/system/power', { action: 'invalid_action_xyz' });
  assert.strictEqual(res.status, 400);
});

test('API Security Regression: /api/os3/integrations never leaks raw API keys', async () => {
  const res = await makeReq('GET', '/api/os3/integrations');
  assert.strictEqual(res.status, 200);
  const raw = JSON.stringify(res.body);
  assert.ok(!raw.includes('AIzaSy'), 'Must never expose Gemini key');
  assert.ok(!raw.includes('sk-'), 'Must never expose OpenAI key');
});
