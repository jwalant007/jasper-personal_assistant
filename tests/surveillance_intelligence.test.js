'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const express = require('../server/node_modules/express');

process.env.JASPER_CAMERA_ENCRYPTION_KEY = 'test-only-encryption-key-for-surveillance-suite';

const surveillance = require('../server/surveillanceService');
const { createSurveillanceRouter } = require('../server/surveillanceRouter');

const DATA_DIR = path.join(__dirname, '..', 'server', 'data');
const FILES_TO_BACKUP = [
  'surveillance_cameras.json',
  'surveillance_audit.json',
  'surveillance_alerts.json',
  'surveillance_rules.json',
  'surveillance_snapshots.json'
];

const backups = {};
test.before(() => {
  for (const f of FILES_TO_BACKUP) {
    const full = path.join(DATA_DIR, f);
    if (fs.existsSync(full)) {
      backups[f] = fs.readFileSync(full, 'utf8');
    } else {
      backups[f] = null;
    }
  }
});

test.after(() => {
  for (const f of FILES_TO_BACKUP) {
    const full = path.join(DATA_DIR, f);
    if (backups[f] === null) {
      if (fs.existsSync(full)) fs.unlinkSync(full);
    } else {
      fs.writeFileSync(full, backups[f], 'utf8');
    }
  }
});

test('AES-256-GCM encrypt/decrypt roundtrip and URL credential masking', () => {
  const secret = JSON.stringify({ username: 'admin', password: 'SuperSecretPassword!42' });
  const enc = surveillance.encryptSecret(secret);
  assert.equal(enc.alg, 'aes-256-gcm');
  assert.ok(!enc.data.includes('SuperSecretPassword'));
  assert.equal(surveillance.decryptSecret(enc), secret);

  const masked = surveillance.maskUrlCredentials('rtsp://alice:s3cr3t@192.168.1.55:554/stream1');
  assert.ok(!masked.includes('s3cr3t'));
  assert.ok(masked.includes('***'));

  const stripped = surveillance.stripUrlCredentials('rtsp://alice:s3cr3t@192.168.1.55:554/stream1');
  assert.equal(stripped.username, 'alice');
  assert.equal(stripped.password, 's3cr3t');
  assert.ok(!stripped.cleanUrl.includes('s3cr3t'));
});

test('URL validation blocks unsafe schemes and cloud metadata SSRF', () => {
  assert.equal(surveillance.validateCameraUrl('javascript:alert(1)').ok, false);
  assert.equal(surveillance.validateCameraUrl('file:///etc/passwd').ok, false);
  assert.equal(surveillance.validateCameraUrl('http://169.254.169.254/latest/meta-data/').ok, false);
  assert.equal(surveillance.validateCameraUrl('http://169.254.169.254/latest/meta-data/', { allowPrivateLan: true }).ok, false);
  assert.equal(surveillance.validateCameraUrl('http://192.168.1.10/snap.jpg', { allowPrivateLan: false }).ok, false);
  assert.equal(surveillance.validateCameraUrl('http://192.168.1.10/snap.jpg', { allowPrivateLan: true }).ok, true);
  assert.equal(surveillance.validateCameraUrl('rtsp://camera.example.com:554/live').ok, true);
});

test('RTSP OPTIONS probe detects 200 OK, 401 Auth Required, and Offline', async () => {
  // 200 OK mock RTSP server
  const okSrv = net.createServer((sock) => {
    sock.once('data', () => {
      sock.write('RTSP/1.0 200 OK\r\nCSeq: 1\r\nPublic: OPTIONS, DESCRIBE, SETUP, PLAY\r\n\r\n');
    });
  });
  await new Promise(r => okSrv.listen(0, '127.0.0.1', r));
  const okPort = okSrv.address().port;

  // 401 Auth Required mock RTSP server
  const authSrv = net.createServer((sock) => {
    sock.once('data', () => {
      sock.write('RTSP/1.0 401 Unauthorized\r\nCSeq: 1\r\nWWW-Authenticate: Basic realm="cam"\r\n\r\n');
    });
  });
  await new Promise(r => authSrv.listen(0, '127.0.0.1', r));
  const authPort = authSrv.address().port;

  try {
    const resOk = await surveillance.probeRtsp(`rtsp://127.0.0.1:${okPort}/stream`);
    assert.equal(resOk.ok, true);
    assert.equal(resOk.status, 'requires_relay');
    assert.equal(resOk.rtspStatus, 200);

    const resAuth = await surveillance.probeRtsp(`rtsp://127.0.0.1:${authPort}/stream`);
    assert.equal(resAuth.ok, true);
    assert.equal(resAuth.status, 'auth_required');
    assert.equal(resAuth.rtspStatus, 401);

    const resOff = await surveillance.probeRtsp('rtsp://127.0.0.1:1/stream', 800);
    assert.equal(resOff.ok, false);
    assert.equal(resOff.status, 'offline');
  } finally {
    okSrv.close();
    authSrv.close();
  }
});

test('ONVIF GetSystemDateAndTime SOAP probe detects compatibility and auth', async () => {
  const onvifSrv = http.createServer((req, res) => {
    if (req.url === '/auth') {
      res.writeHead(401, { 'Content-Type': 'text/plain' });
      res.end('Unauthorized');
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/soap+xml' });
    res.end('<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope"><s:Body><tds:GetSystemDateAndTimeResponse xmlns:tds="http://www.onvif.org/ver10/device/wsdl"/></s:Body></s:Envelope>');
  });
  await new Promise(r => onvifSrv.listen(0, '127.0.0.1', r));
  const port = onvifSrv.address().port;

  try {
    const okRes = await surveillance.probeOnvif(`http://127.0.0.1:${port}/onvif/device_service`);
    assert.equal(okRes.ok, true);
    assert.equal(okRes.status, 'online');
    assert.equal(okRes.onvifCompatible, true);

    const authRes = await surveillance.probeOnvif(`http://127.0.0.1:${port}/auth`);
    assert.equal(authRes.ok, true);
    assert.equal(authRes.status, 'auth_required');
  } finally {
    onvifSrv.close();
  }
});

test('Surveillance router enforces RBAC, encryption, privacy policy, and alerts', async () => {
  const fakeDb = {
    getActiveUserId: () => 'jwalant',
    getUser: (id) => (id === 'viewer1' ? { userId: 'viewer1', role: 'viewer' } : { userId: 'jwalant', role: 'owner' })
  };

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.userId = req.headers['x-user-id'] || 'jwalant';
    next();
  });
  app.use('/api/surveillance', createSurveillanceRouter({ dbManager: fakeDb }));

  const srv = http.createServer(app);
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}/api/surveillance`;

  try {
    // 1. Viewer blocked from adding private camera & viewing audit log
    const denyAdd = await fetch(`${base}/cameras`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-user-id': 'viewer1' },
      body: JSON.stringify({ name: 'Test', feedUrl: 'https://example.com/a.jpg', authorized: true })
    });
    assert.equal(denyAdd.status, 403);

    const denyAudit = await fetch(`${base}/audit`, { headers: { 'x-user-id': 'viewer1' } });
    assert.equal(denyAudit.status, 403);

    // 2. Owner blocked if authorization checkbox is false
    const noAuth = await fetch(`${base}/cameras`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-user-id': 'jwalant' },
      body: JSON.stringify({ name: 'Unauthorized Cam', feedUrl: 'https://example.com/a.jpg', authorized: false })
    });
    assert.equal(noAuth.status, 403);

    // 3. Facial recognition strictly blocked
    const noFr = await fetch(`${base}/cameras`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-user-id': 'jwalant' },
      body: JSON.stringify({ name: 'FR Cam', feedUrl: 'https://example.com/a.jpg', authorized: true, facialRecognition: true })
    });
    assert.equal(noFr.status, 403);

    // 4. Owner adds authorized RTSP camera with credentials — never echoed back
    const addedRes = await fetch(`${base}/cameras`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-user-id': 'jwalant' },
      body: JSON.stringify({
        name: 'Lab RTSP Cam',
        type: 'authorized_rtsp',
        category: 'security',
        location: 'Test Bench',
        feedUrl: 'rtsp://admin:TopSecret99@127.0.0.1:1/live',
        isLocalLan: true,
        authorized: true
      })
    });
    assert.equal(addedRes.status, 201);
    const addedBody = await addedRes.json();
    assert.equal(addedBody.camera.hasCredentials, true);
    assert.equal(addedBody.camera.facialRecognitionEnabled, false);
    assert.ok(!JSON.stringify(addedBody).includes('TopSecret99'));

    // 5. Probing unreachable camera marks offline & fires alert
    const probeRes = await fetch(`${base}/cameras/${addedBody.camera.id}/probe`, {
      method: 'POST',
      headers: { 'x-user-id': 'jwalant' }
    });
    const probeBody = await probeRes.json();
    assert.equal(probeBody.probe.status, 'offline');
    assert.ok(probeBody.alerts.length >= 1);

    // 6. Snapshot log & scene-change detection
    await fetch(`${base}/snapshot-log`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-user-id': 'jwalant' },
      body: JSON.stringify({ cameraId: addedBody.camera.id, cameraName: 'Lab RTSP Cam', byteSize: 10000, sha256: 'hash_a' })
    });
    const snap2 = await (await fetch(`${base}/snapshot-log`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-user-id': 'jwalant' },
      body: JSON.stringify({ cameraId: addedBody.camera.id, cameraName: 'Lab RTSP Cam', byteSize: 15000, sha256: 'hash_b' })
    })).json();
    assert.equal(snap2.snapshot.changed, true);
    assert.equal(snap2.snapshot.sizeDeltaPct, 50);

    // 7. AI summary does not leak secret & reports offline failure
    const aiRes = await (await fetch(`${base}/ai-summary`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-user-id': 'jwalant' },
      body: JSON.stringify({ question: 'Check status' })
    })).json();
    assert.equal(aiRes.success, true);
    assert.ok(aiRes.summary.includes('Lab RTSP Cam'));
    assert.ok(!aiRes.summary.includes('TopSecret99'));

    // 8. Owner can read audit log and zero secrets appear
    const auditBody = await (await fetch(`${base}/audit`, { headers: { 'x-user-id': 'jwalant' } })).json();
    assert.equal(auditBody.success, true);
    assert.ok(auditBody.audit.length >= 3);
    assert.ok(!JSON.stringify(auditBody).includes('TopSecret99'));

    // 9. Public discovery returns honest Windy status (api_key_required if unset)
    const windyOnly = await (await fetch(`${base}/discover?provider=windy`, { headers: { 'x-user-id': 'jwalant' } })).json();
    assert.equal(windyOnly.success, true);
    assert.equal(windyOnly.providers[0].id, 'windy');
    if (!process.env.WINDY_API_KEY) {
      assert.equal(windyOnly.providers[0].status, 'api_key_required');
    }

    // 10. Cleanup camera
    const delRes = await fetch(`${base}/cameras/${addedBody.camera.id}`, {
      method: 'DELETE',
      headers: { 'x-user-id': 'jwalant' }
    });
    assert.equal(delRes.status, 200);
  } finally {
    srv.close();
  }
});

test('Public camera discovery returns real global feeds interleaved across providers', async () => {
  const res = await surveillance.discoverPublicCameras({ provider: 'all', availableOnly: true, limit: 15 });
  assert.ok(Array.isArray(res.providers));
  for (const id of ['tfl', 'digitraffic', 'hongkong', 'austin', 'singapore']) {
    assert.ok(res.providers.some(p => p.id === id), `Expected provider ${id}`);
  }
  const onlineProviders = res.providers.filter(p => p.status === 'online');
  if (onlineProviders.length > 0) {
    assert.ok(res.cameras.length > 0);
    assert.ok(res.cameras[0].feedUrl.startsWith('https://'));
    assert.ok(Number.isFinite(res.cameras[0].lat));
    assert.ok(Number.isFinite(res.cameras[0].lon));
    if (onlineProviders.length >= 2) {
      const distinctInTop5 = new Set(res.cameras.slice(0, 5).map(c => c.provider));
      assert.ok(distinctInTop5.size >= 2, 'Top results should interleave multiple countries/providers');
    }
  }
});
