'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.NTFY_SERVER_URL = 'https://ntfy.example.test';
process.env.NTFY_PASSWORD_TOPIC = 'private-test-topic-xyz';
process.env.NTFY_AUTH_TOKEN = 'tk_test_secret_token_999';
process.env.JASPER_OWNER_USER_ID = 'jwalant';
process.env.DAILY_PASSWORD_ENABLED = 'true';
process.env.DAILY_PASSWORD_RESET_TIME = '06:00';
process.env.DAILY_PASSWORD_TIMEZONE = 'Asia/Kolkata';

const DATA_DIR = path.join(__dirname, '..', 'server', 'data');
const STATE_PATH = path.join(DATA_DIR, 'daily_password_state.json');

let backupState = null;
test.before(() => {
  backupState = fs.existsSync(STATE_PATH) ? fs.readFileSync(STATE_PATH, 'utf8') : null;
  if (fs.existsSync(STATE_PATH)) fs.unlinkSync(STATE_PATH);
});

test.after(() => {
  if (backupState === null) {
    if (fs.existsSync(STATE_PATH)) fs.unlinkSync(STATE_PATH);
  } else {
    fs.writeFileSync(STATE_PATH, backupState, 'utf8');
  }
});

const dp = require('../server/dailyPasswordService');

test('CSPRNG password meets length (16-24), character classes, and salted scrypt hashing', () => {
  const pw = dp.generateSecurePassword(20);
  assert.equal(pw.length, 20);
  assert.ok(/[A-Z]/.test(pw), 'Must include uppercase');
  assert.ok(/[a-z]/.test(pw), 'Must include lowercase');
  assert.ok(/[0-9]/.test(pw), 'Must include digit');
  assert.ok(/[^A-Za-z0-9]/.test(pw), 'Must include special char');

  assert.equal(dp.generateSecurePassword(8).length, 16, 'Clamps minimum to 16');
  assert.equal(dp.generateSecurePassword(40).length, 24, 'Clamps maximum to 24');

  const h1 = dp.hashPassword(pw);
  const h2 = dp.hashPassword(pw);
  assert.equal(h1.alg, 'scrypt');
  assert.notEqual(h1.salt, h2.salt, 'Each hash uses a unique random salt');
  assert.equal(dp.verifyPasswordHash(pw, h1), true);
  assert.equal(dp.verifyPasswordHash(pw + 'x', h1), false);
});

test('Automatic rotation delivers via ntfy, hashes at rest, expires old password, and prevents reuse', async () => {
  if (fs.existsSync(STATE_PATH)) fs.unlinkSync(STATE_PATH);
  const delivered = [];
  const mockSender = async (payload) => {
    delivered.push(payload);
    return { ok: true, statusCode: 200 };
  };

  // First rotation
  const r1 = await dp.rotatePassword({ reason: 'scheduled', sender: mockSender, retryDelayMs: 0 });
  assert.equal(r1.success, true);
  assert.equal(delivered.length, 1);
  const pw1 = delivered[0].password;
  assert.ok(pw1.length >= 16 && pw1.length <= 24);

  // Verify no plaintext password, topic, or auth token stored on disk or leaked in status
  const rawFile = fs.readFileSync(STATE_PATH, 'utf8');
  assert.ok(!rawFile.includes(pw1), 'Plaintext password must NEVER be stored on disk');
  assert.ok(!rawFile.includes('tk_test_secret_token_999'));
  const status1 = dp.getStatus();
  assert.ok(!JSON.stringify(status1).includes(pw1));
  assert.ok(!JSON.stringify(status1).includes('private-test-topic-xyz'));
  assert.ok(!JSON.stringify(status1).includes('tk_test_secret_token_999'));
  assert.equal(status1.deliveryStatus, 'delivered');

  // New password validates
  const v1 = dp.verifyLoginPassword(pw1);
  assert.equal(v1.active, true);
  assert.equal(v1.valid, true);
  assert.equal(v1.expired, false);

  // Duplicate scheduled rotation same day is prevented
  const dup = await dp.rotatePassword({ reason: 'scheduled', sender: mockSender, retryDelayMs: 0 });
  assert.equal(dup.skipped, true);
  assert.equal(dup.reason, 'already_rotated_today');
  assert.equal(delivered.length, 1);

  // Forced second rotation invalidates pw1 and activates pw2
  const r2 = await dp.rotatePassword({ reason: 'manual', force: true, sender: mockSender, retryDelayMs: 0 });
  assert.equal(r2.success, true);
  const pw2 = delivered[1].password;
  assert.notEqual(pw1, pw2);

  // pw1 is now explicitly EXPIRED; pw2 is VALID
  const vOld = dp.verifyLoginPassword(pw1);
  assert.equal(vOld.valid, false);
  assert.equal(vOld.expired, true);

  const vNew = dp.verifyLoginPassword(pw2);
  assert.equal(vNew.valid, true);
  assert.equal(vNew.expired, false);
});

test('Notification failure preserves previous password and retries successfully', async () => {
  const beforeStatus = dp.getStatus();
  const prevRotationCount = beforeStatus.rotationCount;
  let attempts = 0;

  // Fail all 3 retry attempts
  const failSender = async () => {
    attempts++;
    return { ok: false, error: 'Simulated ntfy 503 outage with Bearer tk_test_secret_token_999' };
  };

  const failRes = await dp.rotatePassword({ reason: 'manual', force: true, sender: failSender, maxRetries: 3, retryDelayMs: 0 });
  assert.equal(failRes.success, false);
  assert.equal(failRes.preservedPreviousPassword, true);
  assert.equal(attempts, 3);
  assert.equal(failRes.status.deliveryStatus, 'failed');
  assert.equal(failRes.status.rotationCount, prevRotationCount, 'Previous password hash must stay active');
  assert.ok(!failRes.status.lastDeliveryError.includes('tk_test_secret_token_999'), 'Tokens must be sanitized');

  // Succeed on subsequent retry
  let newPw = null;
  const recoverRes = await dp.checkAndRotateIfDue({
    sender: async (p) => { newPw = p.password; return { ok: true, statusCode: 200 }; },
    retryDelayMs: 0
  });
  // Backoff not elapsed yet -> won't hammer immediately
  assert.equal(recoverRes.rotated, false);

  // Manually clear nextRetryAt to simulate backoff elapsed (restart recovery)
  const raw = JSON.parse(fs.readFileSync(STATE_PATH, 'utf8'));
  raw.nextRetryAt = new Date(Date.now() - 1000).toISOString();
  fs.writeFileSync(STATE_PATH, JSON.stringify(raw, null, 2));

  const retryOk = await dp.checkAndRotateIfDue({
    sender: async (p) => { newPw = p.password; return { ok: true, statusCode: 200 }; },
    retryDelayMs: 0
  });
  assert.equal(retryOk.rotated, true);
  assert.equal(dp.verifyLoginPassword(newPw).valid, true);
});

test('Server restart catches overdue scheduled rotation automatically', async () => {
  const raw = JSON.parse(fs.readFileSync(STATE_PATH, 'utf8'));
  raw.nextRotationAt = new Date(Date.now() - 3600 * 1000).toISOString();
  raw.lastRotationDateKey = '2020-01-01';
  fs.writeFileSync(STATE_PATH, JSON.stringify(raw, null, 2));

  let deliveredPw = null;
  const check = await dp.checkAndRotateIfDue({
    sender: async (p) => { deliveredPw = p.password; return { ok: true, statusCode: 200 }; },
    retryDelayMs: 0
  });
  assert.equal(check.rotated, true);
  assert.ok(deliveredPw);
  assert.equal(dp.verifyLoginPassword(deliveredPw).valid, true);
});

test('sendNtfyNotification strictly enforces HTTPS', async () => {
  const orig = process.env.NTFY_SERVER_URL;
  try {
    process.env.NTFY_SERVER_URL = 'http://ntfy.insecure.test';
    const res = await dp.sendNtfyNotification({
      password: 'TestPassword!1234',
      rotatedAt: new Date().toISOString(),
      nextRotationAt: new Date().toISOString()
    });
    assert.equal(res.ok, false);
    assert.ok(/HTTPS/i.test(res.error));
  } finally {
    process.env.NTFY_SERVER_URL = orig;
  }
});

test('Express login integration accepts current daily password, rejects expired, and enforces owner RBAC', async () => {
  const origToken = process.env.JASPER_AUTH_TOKEN;
  const origRecovery = process.env.JASPER_RECOVERY_SECRET;
  process.env.JASPER_AUTH_TOKEN = 'test-server-auth-token-abc';
  process.env.JASPER_RECOVERY_SECRET = 'emergency-recovery-code-xyz';

  const { app } = require('../server/server');
  const http = require('node:http');
  const srv = http.createServer(app);
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;

  try {
    // Rotate via service mock to know old & new passwords
    let pwOld = null;
    let pwNew = null;
    await dp.rotatePassword({ reason: 'manual', force: true, sender: async p => { pwOld = p.password; return { ok: true }; }, retryDelayMs: 0 });
    await dp.rotatePassword({ reason: 'manual', force: true, sender: async p => { pwNew = p.password; return { ok: true }; }, retryDelayMs: 0 });

    // 1. Login with EXPIRED password -> 401 expired:true
    const badLogin = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: 'jwalant', pin: pwOld })
    });
    assert.equal(badLogin.status, 401);
    const badBody = await badLogin.json();
    assert.equal(badBody.expired, true);

    // 2. Login with CURRENT daily password -> 200 success
    const okLogin = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: 'jwalant', pin: pwNew })
    });
    assert.equal(okLogin.status, 200);
    const okBody = await okLogin.json();
    assert.equal(okBody.success, true);

    // 3. Emergency recovery secret works
    const recLogin = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: 'jwalant', pin: 'emergency-recovery-code-xyz' })
    });
    assert.equal(recLogin.status, 200);

    // 4. Non-owner blocked from daily-password status -> 403
    const nonOwner = await fetch(`${base}/api/security/daily-password/status`, {
      headers: { 'x-jasper-token': 'test-server-auth-token-abc', 'x-user-id': 'guest_user' }
    });
    assert.equal(nonOwner.status, 403);

    // 5. Owner can read sanitized status -> 200, zero secrets leaked
    const ownerStatus = await fetch(`${base}/api/security/daily-password/status`, {
      headers: { 'x-jasper-token': 'test-server-auth-token-abc', 'x-user-id': 'jwalant' }
    });
    assert.equal(ownerStatus.status, 200);
    const statusText = await ownerStatus.text();
    assert.ok(!statusText.includes(pwNew));
    assert.ok(!statusText.includes('private-test-topic-xyz'));
    assert.ok(!statusText.includes('tk_test_secret_token_999'));
  } finally {
    srv.close();
    if (origToken !== undefined) process.env.JASPER_AUTH_TOKEN = origToken; else delete process.env.JASPER_AUTH_TOKEN;
    if (origRecovery !== undefined) process.env.JASPER_RECOVERY_SECRET = origRecovery; else delete process.env.JASPER_RECOVERY_SECRET;
  }
});
