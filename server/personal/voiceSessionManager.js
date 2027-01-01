/**
 * J.A.S.P.E.R. OS — Sprint 07 Part 03: Voice Activation & Continuous Interaction State Machine
 * Manages exact 8-state lifecycle, wake-word config, interruption, timeout, and privacy controls.
 * Does NOT stream raw audio to cloud providers or enable hidden recording.
 */
'use strict';

const { readJson, writeJsonAtomic } = require('../os4/storage');

const VOICE_CONFIG_FILE = 'personal_voice_config.json';

const VOICE_STATES = Object.freeze([
  'DISABLED', 'IDLE', 'WAKE_DETECTED', 'LISTENING', 'PROCESSING', 'RESPONDING', 'INTERRUPTED', 'ERROR'
]);

const VALID_TRANSITIONS = Object.freeze({
  DISABLED: new Set(['IDLE', 'ERROR']),
  IDLE: new Set(['DISABLED', 'WAKE_DETECTED', 'LISTENING', 'ERROR']),
  WAKE_DETECTED: new Set(['LISTENING', 'IDLE', 'DISABLED', 'ERROR']),
  LISTENING: new Set(['PROCESSING', 'IDLE', 'INTERRUPTED', 'DISABLED', 'ERROR']),
  PROCESSING: new Set(['RESPONDING', 'IDLE', 'INTERRUPTED', 'ERROR', 'DISABLED']),
  RESPONDING: new Set(['LISTENING', 'INTERRUPTED', 'IDLE', 'DISABLED', 'ERROR']),
  INTERRUPTED: new Set(['LISTENING', 'IDLE', 'DISABLED', 'ERROR']),
  ERROR: new Set(['IDLE', 'DISABLED'])
});

const DEFAULT_CONFIG = Object.freeze({
  enabled: false,
  wakeWord: 'Hey JASPER',
  sensitivity: 0.65,
  inactivityTimeoutSec: 20,
  voiceSpeed: 1.0,
  voiceVolume: 0.9,
  language: 'en-IN',
  microphoneId: 'default',
  speakerId: 'default',
  localProcessingPreferred: true,
  storeRawAudio: false // privacy default: never store raw audio
});

const sessions = new Map();

function loadConfigs() {
  const raw = readJson(VOICE_CONFIG_FILE, {});
  return raw && typeof raw === 'object' ? raw : {};
}

function getVoiceConfig({ ownerId }) {
  const all = loadConfigs();
  return { ...DEFAULT_CONFIG, ...(all[ownerId] || {}), storeRawAudio: false };
}

function updateVoiceConfig({ ownerId, patch = {} }) {
  if (!ownerId) return { ok: false, statusCode: 401, error: 'Verified owner required.' };
  const all = loadConfigs();
  const cur = getVoiceConfig({ ownerId });
  const next = {
    ...cur,
    ...(patch.enabled !== undefined ? { enabled: Boolean(patch.enabled) } : {}),
    ...(patch.wakeWord !== undefined ? { wakeWord: String(patch.wakeWord).trim().slice(0, 40) || 'Hey JASPER' } : {}),
    ...(patch.sensitivity !== undefined ? { sensitivity: Math.min(1, Math.max(0.1, Number(patch.sensitivity) || 0.65)) } : {}),
    ...(patch.inactivityTimeoutSec !== undefined ? { inactivityTimeoutSec: Math.min(120, Math.max(5, Number(patch.inactivityTimeoutSec) || 20)) } : {}),
    ...(patch.voiceSpeed !== undefined ? { voiceSpeed: Math.min(2, Math.max(0.5, Number(patch.voiceSpeed) || 1.0)) } : {}),
    ...(patch.voiceVolume !== undefined ? { voiceVolume: Math.min(1, Math.max(0, Number(patch.voiceVolume) || 0.9)) } : {}),
    ...(patch.language !== undefined ? { language: String(patch.language).trim().slice(0, 16) || 'en-IN' } : {}),
    ...(patch.microphoneId !== undefined ? { microphoneId: String(patch.microphoneId).trim().slice(0, 80) || 'default' } : {}),
    ...(patch.speakerId !== undefined ? { speakerId: String(patch.speakerId).trim().slice(0, 80) || 'default' } : {}),
    ...(patch.localProcessingPreferred !== undefined ? { localProcessingPreferred: Boolean(patch.localProcessingPreferred) } : {}),
    storeRawAudio: false
  };
  all[ownerId] = next;
  writeJsonAtomic(VOICE_CONFIG_FILE, all);
  const s = getSession(ownerId);
  if (!next.enabled && s.state !== 'DISABLED') {
    s.state = 'DISABLED';
    s.isCapturingAudio = false;
    s.updatedAt = new Date().toISOString();
    sessions.set(ownerId, s);
  } else if (next.enabled && s.state === 'DISABLED') {
    s.state = 'IDLE';
    s.isCapturingAudio = false;
    s.updatedAt = new Date().toISOString();
    sessions.set(ownerId, s);
  }
  return { ok: true, config: next, session: s };
}

function getSession(ownerId) {
  if (!sessions.has(ownerId)) {
    const cfg = getVoiceConfig({ ownerId });
    sessions.set(ownerId, {
      ownerId,
      state: cfg.enabled ? 'IDLE' : 'DISABLED',
      isCapturingAudio: false,
      lastError: null,
      lastActivityAt: Date.now(),
      updatedAt: new Date().toISOString()
    });
  }
  const s = sessions.get(ownerId);
  const cfg = getVoiceConfig({ ownerId });
  if (s.state === 'LISTENING' && Date.now() - s.lastActivityAt > cfg.inactivityTimeoutSec * 1000) {
    s.state = cfg.enabled ? 'IDLE' : 'DISABLED';
    s.isCapturingAudio = false;
    s.updatedAt = new Date().toISOString();
  }
  return { ...s };
}

function transitionVoiceState({ ownerId, toState, reason = null }) {
  if (!VOICE_STATES.includes(toState)) {
    return { ok: false, statusCode: 400, error_code: 'INVALID_VOICE_STATE', error: `Unsupported state "${toState}".` };
  }
  const cur = getSession(ownerId);
  const allowed = VALID_TRANSITIONS[cur.state];
  if (!allowed || !allowed.has(toState)) {
    return {
      ok: false,
      statusCode: 409,
      error_code: 'INVALID_TRANSITION',
      error: `Cannot transition voice state from ${cur.state} to ${toState}.`,
      session: cur
    };
  }
  const next = {
    ...cur,
    state: toState,
    isCapturingAudio: toState === 'LISTENING' || toState === 'WAKE_DETECTED',
    lastError: toState === 'ERROR' ? String(reason || 'Microphone or permission error').slice(0, 200) : null,
    lastActivityAt: Date.now(),
    updatedAt: new Date().toISOString()
  };
  sessions.set(ownerId, next);
  return { ok: true, session: { ...next } };
}

function getVoiceStatus({ ownerId }) {
  return {
    config: getVoiceConfig({ ownerId }),
    session: getSession(ownerId),
    states: VOICE_STATES,
    privacy: {
      continuousCloudStreaming: false,
      hiddenRecording: false,
      rawAudioStored: false,
      localWakeWordPreferred: true
    },
    hardwareVerification: {
      status: 'IMPLEMENTED — NOT FULLY VERIFIED',
      hardwareTested: false,
      note: 'Physical microphone/speaker wake-word detection requires live desktop or Android testing. Browsers suspend background mic capture.'
    }
  };
}

module.exports = {
  VOICE_STATES,
  getVoiceConfig,
  updateVoiceConfig,
  getSession,
  transitionVoiceState,
  getVoiceStatus
};
