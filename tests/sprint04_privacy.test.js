'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

process.env.NODE_ENV = 'test';

const { DATA_DIR } = require('../server/os4/storage');
const privacy = require('../server/sentinel/privacyManager');
const secrets = require('../server/sentinel/secretManager');

const FILES = ['sentinel_privacy_settings.json', 'sentinel_events.json'];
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
    if (backups[f] === null) { if (fs.existsSync(full)) fs.unlinkSync(full); }
    else fs.writeFileSync(full, backups[f], 'utf8');
  }
});

test('Privacy: classification, redaction, locked autoRedactLogs & per-user export', () => {
  const c1 = privacy.classifyAndRedact('Email me at alice@example.com with key AIzaSyFakeKey1234567890123');
  assert.equal(c1.classification, 'RESTRICTED');
  assert.equal(c1.redactedText.includes('alice@example.com'), false);
  assert.equal(c1.redactedText.includes('AIzaSyFakeKey1234567890123'), false);

  const cfg = privacy.updatePrivacySettings('alice', { retentionDays: 30, autoRedactLogs: false });
  assert.equal(cfg.settings.retentionDays, 30);
  assert.equal(cfg.settings.autoRedactLogs, true);

  const exp = privacy.exportUserData('alice');
  assert.equal(exp.ok, true);
  assert.equal(exp.ownerId, 'alice');
  assert.ok(Array.isArray(exp.memories));
});

test('SecretManager: real AES-256-GCM scrypt encrypt/decrypt & wrong-key rejection', () => {
  const keyA = 'strong_master_key_alpha_123456';
  const keyB = 'wrong_master_key_bravo_987654';
  const enc = secrets.encryptSecret('top-secret-payload', keyA);
  assert.equal(enc.ok, true);
  assert.equal(enc.alg, 'aes-256-gcm');
  assert.equal(enc.payload.includes('top-secret-payload'), false);

  const dec = secrets.decryptSecret(enc.payload, keyA);
  assert.equal(dec.ok, true);
  assert.equal(dec.plaintext, 'top-secret-payload');

  const bad = secrets.decryptSecret(enc.payload, keyB);
  assert.equal(bad.ok, false);
  assert.equal(bad.error_code, 'DECRYPTION_FAILED');
});
