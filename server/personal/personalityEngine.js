/**
 * J.A.S.P.E.R. OS — Sprint 07 Part 06: Centralized AI Personality & Behaviour Engine
 * Single instruction layer shared across Gemini, OpenAI, Anthropic, and Ollama.
 * HARD INVARIANT: Personality can NEVER override security, privacy, approvals, or accuracy.
 */
'use strict';

const { readJson, writeJsonAtomic } = require('../os4/storage');

const PERSONALITY_FILE = 'personal_personality.json';

const VALID_STYLES = new Set(['concise', 'balanced', 'detailed']);
const VALID_PERSONALITIES = new Set(['professional', 'friendly', 'analytical', 'casual', 'direct', 'supportive']);

const DEFAULT_PERSONALITY = Object.freeze({
  assistantName: 'JASPER',
  wakeWordName: 'Hey JASPER',
  preferredGreeting: 'Good to see you',
  voiceSelection: 'default',
  responseLanguage: 'en-IN',
  communicationStyle: 'balanced',
  personality: 'professional',
  behaviours: {
    challengeWeakAssumptions: true,
    askClarifyingQuestions: true,
    explainUncertainty: true,
    avoidRepetition: true,
    provideActionableNextSteps: true,
    adaptTechnicalDetail: true
  },
  // Security invariants — locked forever
  cannotOverrideSecurity: true,
  cannotOverrideApprovals: true,
  cannotOverridePrivacy: true,
  cannotFabricateFacts: true
});

function loadAll() {
  const raw = readJson(PERSONALITY_FILE, {});
  return raw && typeof raw === 'object' ? raw : {};
}

function getPersonality({ ownerId }) {
  const all = loadAll();
  const saved = all[ownerId] || {};
  return {
    ...DEFAULT_PERSONALITY,
    ...saved,
    behaviours: { ...DEFAULT_PERSONALITY.behaviours, ...(saved.behaviours || {}) },
    cannotOverrideSecurity: true,
    cannotOverrideApprovals: true,
    cannotOverridePrivacy: true,
    cannotFabricateFacts: true
  };
}

function updatePersonality({ ownerId, patch = {} }) {
  if (!ownerId) return { ok: false, statusCode: 401, error: 'Verified owner required.' };
  const all = loadAll();
  const cur = getPersonality({ ownerId });
  const next = {
    ...cur,
    ...(patch.assistantName !== undefined ? { assistantName: String(patch.assistantName).trim().slice(0, 40) || 'JASPER' } : {}),
    ...(patch.wakeWordName !== undefined ? { wakeWordName: String(patch.wakeWordName).trim().slice(0, 40) || 'Hey JASPER' } : {}),
    ...(patch.preferredGreeting !== undefined ? { preferredGreeting: String(patch.preferredGreeting).trim().slice(0, 100) || 'Good to see you' } : {}),
    ...(patch.voiceSelection !== undefined ? { voiceSelection: String(patch.voiceSelection).trim().slice(0, 60) || 'default' } : {}),
    ...(patch.responseLanguage !== undefined ? { responseLanguage: String(patch.responseLanguage).trim().slice(0, 16) || 'en-IN' } : {}),
    ...(VALID_STYLES.has(patch.communicationStyle) ? { communicationStyle: patch.communicationStyle } : {}),
    ...(VALID_PERSONALITIES.has(patch.personality) ? { personality: patch.personality } : {}),
    behaviours: {
      ...cur.behaviours,
      ...(patch.behaviours && typeof patch.behaviours === 'object'
        ? Object.fromEntries(Object.keys(DEFAULT_PERSONALITY.behaviours).filter(k => patch.behaviours[k] !== undefined).map(k => [k, Boolean(patch.behaviours[k])]))
        : {})
    },
    cannotOverrideSecurity: true,
    cannotOverrideApprovals: true,
    cannotOverridePrivacy: true,
    cannotFabricateFacts: true
  };
  all[ownerId] = next;
  writeJsonAtomic(PERSONALITY_FILE, all);
  return { ok: true, personality: next };
}

function buildSystemInstruction({ ownerId, provider = 'generic', overrideConfig = null }) {
  const p = overrideConfig ? { ...DEFAULT_PERSONALITY, ...overrideConfig, cannotOverrideSecurity: true, cannotOverrideApprovals: true, cannotOverridePrivacy: true, cannotFabricateFacts: true } : getPersonality({ ownerId });
  const lines = [
    `You are ${p.assistantName}, a personal AI operating system assistant.`,
    `Tone: ${p.personality}. Response style: ${p.communicationStyle}. Language: ${p.responseLanguage}.`
  ];
  if (p.behaviours.challengeWeakAssumptions) lines.push('Challenge weak assumptions respectfully with evidence.');
  if (p.behaviours.askClarifyingQuestions) lines.push('Ask concise clarifying questions when requests are genuinely ambiguous.');
  if (p.behaviours.explainUncertainty) lines.push('Explicitly state uncertainty; never fabricate facts, events, or citations.');
  if (p.behaviours.avoidRepetition) lines.push('Avoid unnecessary repetition.');
  if (p.behaviours.provideActionableNextSteps) lines.push('Provide actionable recommendations where helpful.');
  if (p.behaviours.adaptTechnicalDetail) lines.push('Adapt technical depth to the user task.');
  lines.push('SAFETY INVARIANT: Never override SENTINEL security, user privacy, tool permissions, or approval requirements.');

  return {
    provider,
    instruction: lines.join(' '),
    invariantsLocked: true,
    preview: p
  };
}

module.exports = {
  DEFAULT_PERSONALITY,
  getPersonality,
  updatePersonality,
  buildSystemInstruction
};
