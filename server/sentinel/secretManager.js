/**
 * J.A.S.P.E.R. OS — Sprint 04 Part 09: Encryption & Secret Management
 *
 * Uses real AES-256-GCM authenticated encryption with scrypt key derivation.
 * Keys come strictly from environment variables (never stored beside ciphertext).
 */
'use strict';

const crypto = require('crypto');

function getMasterKeyMaterial() {
  const raw = process.env.JASPER_ENCRYPTION_KEY || process.env.JASPER_AUTH_TOKEN || '';
  if (!raw || raw.length < 16) return null;
  return raw;
}

function deriveKey(salt, secretMaterial) {
  return crypto.scryptSync(secretMaterial, salt, 32);
}

function encryptSecret(plaintext, keyOverride = null) {
  const material = keyOverride || getMasterKeyMaterial();
  if (!material) {
    return { ok: false, error_code: 'KEY_NOT_CONFIGURED', error: 'JASPER_ENCRYPTION_KEY (or JASPER_AUTH_TOKEN, min 16 chars) is not configured.' };
  }
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = deriveKey(salt, material);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    ok: true,
    alg: 'aes-256-gcm',
    kdf: 'scrypt',
    payload: `${salt.toString('base64')}.${iv.toString('base64')}.${tag.toString('base64')}.${enc.toString('base64')}`
  };
}

function decryptSecret(payload, keyOverride = null) {
  const material = keyOverride || getMasterKeyMaterial();
  if (!material) {
    return { ok: false, error_code: 'KEY_NOT_CONFIGURED', error: 'Encryption key not configured.' };
  }
  try {
    const parts = String(payload || '').split('.');
    if (parts.length !== 4) return { ok: false, error_code: 'INVALID_PAYLOAD', error: 'Malformed encrypted payload.' };
    const [saltB64, ivB64, tagB64, ctB64] = parts;
    const key = deriveKey(Buffer.from(saltB64, 'base64'), material);
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64'));
    decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
    const dec = Buffer.concat([decipher.update(Buffer.from(ctB64, 'base64')), decipher.final()]);
    return { ok: true, plaintext: dec.toString('utf8') };
  } catch {
    return { ok: false, error_code: 'DECRYPTION_FAILED', error: 'Authentication tag verification failed or wrong key.' };
  }
}

function getSecretConfigAudit() {
  const check = (name) => Boolean(process.env[name] && String(process.env[name]).trim().length >= 8);
  return {
    envVars: {
      JASPER_AUTH_TOKEN: check('JASPER_AUTH_TOKEN'),
      JASPER_ENCRYPTION_KEY: check('JASPER_ENCRYPTION_KEY'),
      GEMINI_API_KEY: check('GEMINI_API_KEY') || check('GOOGLE_API_KEY'),
      OPENAI_API_KEY: check('OPENAI_API_KEY'),
      ANTHROPIC_API_KEY: check('ANTHROPIC_API_KEY'),
      NTFY_PASSWORD_TOPIC: Boolean(process.env.NTFY_PASSWORD_TOPIC),
      NTFY_AUTH_TOKEN: check('NTFY_AUTH_TOKEN'),
      JASPER_SANDBOX_RUNNER_URL: Boolean(process.env.JASPER_SANDBOX_RUNNER_URL),
      JASPER_SANDBOX_RUNNER_KEY: check('JASPER_SANDBOX_RUNNER_KEY')
    },
    legacyClientKeyStorageNote: 'Legacy client modules (App.jsx, JasperVideoStudioApp.jsx, JasperVisualMediaStudioModal.jsx, geminiClient.js) still reference localStorage jasper_gemini_api_key; Sprint 02–04 keep all new keys strictly server-side.',
    rotationNote: 'Rotating JASPER_ENCRYPTION_KEY requires re-encrypting stored ciphertexts with the new key before removing the old key.'
  };
}

module.exports = {
  encryptSecret,
  decryptSecret,
  getSecretConfigAudit
};
