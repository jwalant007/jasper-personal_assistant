/**
 * J.A.S.P.E.R. Sprint 01 — Part 4: Intelligent Hybrid Execution Router (LOCAL / CLOUD / HYBRID)
 *
 * Analyses 8 decision factors for every task:
 *   1. Task category
 *   2. Agent requirements
 *   3. Data sensitivity (PUBLIC / INTERNAL / PRIVATE_LOCAL / SECRET)
 *   4. Local hardware availability (host mode, bridge, CPU/RAM, Ollama)
 *   5. Cloud connectivity & provider availability
 *   6. Required dependencies
 *   7. Execution cost tier (FREE_LOCAL / LOW / MODERATE / EXTERNAL_API)
 *   8. User preferences (preferLocal, allowCloudForPrivateData, preferredProvider, maxCostTier)
 *
 * Routing modes:
 *   - LOCAL  : Desktop automation, local files, app control, system monitoring, local AI
 *   - CLOUD  : Online research, external APIs, public OSINT/satellite, cloud AI inference
 *   - HYBRID : Reads/checks locally then invokes cloud AI (e.g., private local doc + external AI)
 *              — strictly pauses for explicit user approval before ANY private data leaves local!
 */
'use strict';

const os = require('os');
const { ENVIRONMENTS } = require('./protocol');
const { readJson, writeJsonAtomic } = require('../os4/storage');

const PREFS_FILE = 'core_runtime_prefs.json';
const LOCAL_BRIDGE_TTL_MS = 2 * 60 * 1000; // 2 minutes

const DATA_SENSITIVITY = Object.freeze({
  PUBLIC: 'PUBLIC',
  INTERNAL: 'INTERNAL',
  PRIVATE_LOCAL: 'PRIVATE_LOCAL',
  SECRET: 'SECRET'
});

const COST_TIERS = Object.freeze({
  FREE_LOCAL: 'FREE_LOCAL',
  LOW: 'LOW',
  MODERATE: 'MODERATE',
  EXTERNAL_API: 'EXTERNAL_API'
});

const DEFAULT_PREFERENCES = Object.freeze({
  preferLocal: false,
  preferredProvider: 'auto', // 'auto' | 'gemini' | 'openai' | 'open_knowledge' | 'ollama'
  maxCostTier: COST_TIERS.EXTERNAL_API,
  requireApprovalForPrivateCloud: true
});

let localBridgeState = {
  connected: false,
  hostId: null,
  platform: null,
  capabilities: [],
  lastHeartbeatAt: null
};

function isCloudHost() {
  return Boolean(process.env.RENDER || process.env.NODE_ENV === 'production');
}

function getCurrentRuntimeMode() {
  return isCloudHost() ? ENVIRONMENTS.CLOUD : ENVIRONMENTS.LOCAL;
}

function recordLocalBridgeHeartbeat({ hostId = 'local-desktop', platform = 'win32', capabilities = [] } = {}) {
  localBridgeState = {
    connected: true,
    hostId: String(hostId || 'local-desktop').slice(0, 80),
    platform: String(platform || 'unknown').slice(0, 40),
    capabilities: Array.isArray(capabilities) ? capabilities.map(String).slice(0, 30) : [],
    lastHeartbeatAt: new Date().toISOString()
  };
  return getLocalBridgeStatus();
}

function getLocalBridgeStatus() {
  const lastMs = localBridgeState.lastHeartbeatAt ? new Date(localBridgeState.lastHeartbeatAt).getTime() : 0;
  const alive = Boolean(lastMs && Date.now() - lastMs <= LOCAL_BRIDGE_TTL_MS);
  return {
    ...localBridgeState,
    connected: alive,
    hostMode: getCurrentRuntimeMode()
  };
}

function getUserPreferences() {
  const saved = readJson(PREFS_FILE, {});
  return {
    ...DEFAULT_PREFERENCES,
    ...(saved && typeof saved === 'object' ? saved : {}),
    // Security invariant: never let prefs silently disable private-data approval gate via invalid value
    requireApprovalForPrivateCloud: saved?.requireApprovalForPrivateCloud !== false
  };
}

function setUserPreferences(patch = {}) {
  const current = getUserPreferences();
  const allowedProviders = new Set(['auto', 'gemini', 'openai', 'open_knowledge', 'ollama']);
  const allowedCosts = new Set(Object.values(COST_TIERS));
  const next = {
    preferLocal: typeof patch.preferLocal === 'boolean' ? patch.preferLocal : current.preferLocal,
    preferredProvider: allowedProviders.has(patch.preferredProvider) ? patch.preferredProvider : current.preferredProvider,
    maxCostTier: allowedCosts.has(patch.maxCostTier) ? patch.maxCostTier : current.maxCostTier,
    requireApprovalForPrivateCloud: typeof patch.requireApprovalForPrivateCloud === 'boolean'
      ? patch.requireApprovalForPrivateCloud
      : current.requireApprovalForPrivateCloud,
    updatedAt: new Date().toISOString()
  };
  writeJsonAtomic(PREFS_FILE, next);
  return next;
}

function isLocalOnlyAction(action) {
  return [
    'automation:files_list',
    'automation:files_preview',
    'automation:files_move',
    'automation:files_create',
    'automation:files_organize',
    'automation:files_delete',
    'automation:app_control',
    'automation:software_install',
    'automation:privileged_command',
    'automation:system_power',
    'automation:local_doc_metadata',
    'sentinel:system_monitor',
    'sentinel:security_settings_change'
  ].includes(action);
}

function inferTaskCategory({ agentId, action, text = '' }) {
  const lower = String(text || '').toLowerCase();
  if (action === 'core:private_data_upload' || (/\b(private|confidential|local)\b/.test(lower) && /\b(document|file|pdf|doc|note)\b/.test(lower) && /\b(summari[sz]e|analy[sz]e|explain|review|external ai|cloud|gemini|openai|gpt)\b/.test(lower))) {
    return 'private_doc_cloud_ai';
  }
  if (action === 'automation:app_control' || /\b(open notepad|open calculator|launch |open app)\b/.test(lower)) return 'desktop_app';
  if (action === 'automation:files_delete' || action === 'automation:files_move' || action === 'automation:files_organize' || action === 'automation:files_create' || action === 'automation:files_preview' || action === 'automation:files_list') {
    return 'local_files';
  }
  if (action === 'automation:script_run') return 'local_script';
  if (action === 'sentinel:security_audit' || action === 'sentinel:system_monitor') return 'system_monitor';
  if (agentId === 'argos_atlas') return 'geospatial';
  if (/\b(online article|https?:\/\/|website|web page|news|search web)\b/.test(lower)) return 'online_research';
  return 'cloud_ai';
}

function inferDataSensitivity({ action, taskCategory, text = '' }) {
  if (action === 'core:private_data_upload' || taskCategory === 'private_doc_cloud_ai') return DATA_SENSITIVITY.PRIVATE_LOCAL;
  const lower = String(text || '').toLowerCase();
  if (/\b(password|secret|api key|\.env|private key|credential)\b/.test(lower)) return DATA_SENSITIVITY.SECRET;
  if (/\b(private|confidential|local document|local file|my resume|bank statement)\b/.test(lower)) return DATA_SENSITIVITY.PRIVATE_LOCAL;
  if (taskCategory === 'local_files' || taskCategory === 'system_monitor') return DATA_SENSITIVITY.INTERNAL;
  return DATA_SENSITIVITY.PUBLIC;
}

function assessLocalHardware({ ollamaAvailable = false } = {}) {
  const freeRamMb = Math.round(os.freemem() / (1024 ** 2));
  const cpuCores = os.cpus().length;
  return {
    localHostAvailable: !isCloudHost(),
    bridgeConnected: getLocalBridgeStatus().connected,
    cpuCores,
    freeRamMb,
    ollamaAvailable: Boolean(ollamaAvailable)
  };
}

function assessCloudConnectivity() {
  const gemini = Boolean((process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '').trim().length > 10);
  const openai = Boolean((process.env.OPENAI_API_KEY || '').trim().length > 10);
  return {
    online: true,
    geminiConfigured: gemini,
    openaiConfigured: openai,
    anyLlmConfigured: gemini || openai
  };
}

/**
 * Intelligent Hybrid Execution Router.
 * Backward-compatible with Parts 1–3 while adding HYBRID mode, privacy gating, and 8-factor analysis.
 */
function routeExecution({
  agentId,
  action,
  userInput = '',
  requiresLocalData = false,
  dataSensitivity = null,
  requiredDependencies = [],
  userPreferences = null,
  ollamaAvailable = false
} = {}) {
  const hostMode = getCurrentRuntimeMode();
  const bridge = getLocalBridgeStatus();
  const prefs = userPreferences || getUserPreferences();
  const taskCategory = inferTaskCategory({ agentId, action, text: userInput });
  const sensitivity = dataSensitivity || inferDataSensitivity({ action, taskCategory, text: userInput });
  const hardware = assessLocalHardware({ ollamaAvailable });
  const cloud = assessCloudConnectivity();

  const factors = {
    taskCategory,
    agentId: agentId || 'intelligence',
    dataSensitivity: sensitivity,
    localHardware: hardware,
    cloudConnectivity: cloud,
    requiredDependencies: Array.isArray(requiredDependencies) ? requiredDependencies : [],
    userPreferences: {
      preferLocal: prefs.preferLocal,
      preferredProvider: prefs.preferredProvider,
      maxCostTier: prefs.maxCostTier
    }
  };

  // CASE 1: HYBRID — Private local document sent to an external cloud AI model
  if (taskCategory === 'private_doc_cloud_ai' || (requiresLocalData && sensitivity === DATA_SENSITIVITY.PRIVATE_LOCAL && /cloud|external|gemini|openai|gpt|online/i.test(userInput))) {
    const canReadLocal = hardware.localHostAvailable || hardware.bridgeConnected;
    return {
      environment: ENVIRONMENTS.HYBRID,
      executionStages: ['LOCAL_READ', 'USER_PRIVACY_APPROVAL', 'CLOUD_INFERENCE'],
      costTier: COST_TIERS.EXTERNAL_API,
      canExecuteHere: canReadLocal && cloud.online,
      viaLocalBridge: !hardware.localHostAvailable && hardware.bridgeConnected,
      requiresExternalTransmissionApproval: true,
      unavailableReason: !canReadLocal ? 'LOCAL_BRIDGE_REQUIRED' : null,
      reason: 'HYBRID: Reads private local document locally, then uses external cloud AI — explicit user permission is REQUIRED before transmitting private data.',
      factors
    };
  }

  // CASE 2: Strictly LOCAL — Desktop apps, local files, device control, system monitoring, sensitive data
  const isHostReadableStatus = ['automation:code_studio_status', 'automation:device_status'].includes(action);
  const needsLocal = !isHostReadableStatus && (requiresLocalData || isLocalOnlyAction(action) || agentId === 'automation' || (sensitivity === DATA_SENSITIVITY.SECRET));

  if (needsLocal) {
    if (hostMode === ENVIRONMENTS.LOCAL) {
      return {
        environment: ENVIRONMENTS.LOCAL,
        costTier: COST_TIERS.FREE_LOCAL,
        canExecuteHere: true,
        viaLocalBridge: false,
        requiresExternalTransmissionApproval: false,
        reason: `LOCAL: "${taskCategory}" requires local host access or keeps ${sensitivity} data on-device.`,
        factors
      };
    }
    if (bridge.connected) {
      return {
        environment: ENVIRONMENTS.LOCAL,
        costTier: COST_TIERS.FREE_LOCAL,
        canExecuteHere: false,
        viaLocalBridge: true,
        requiresExternalTransmissionApproval: false,
        reason: `LOCAL (via bridge): Local desktop bridge "${bridge.hostId}" is online for delegated execution.`,
        factors
      };
    }
    return {
      environment: ENVIRONMENTS.LOCAL,
      costTier: COST_TIERS.FREE_LOCAL,
      canExecuteHere: false,
      viaLocalBridge: false,
      requiresExternalTransmissionApproval: false,
      unavailableReason: 'LOCAL_BRIDGE_REQUIRED',
      reason: 'Cloud runtime cannot directly access your laptop. Run the local JASPER runtime or connect your authenticated local bridge.',
      factors
    };
  }

  // CASE 3: User prefers local AI and Ollama is genuinely available
  if (prefs.preferLocal && taskCategory === 'cloud_ai' && hardware.ollamaAvailable) {
    return {
      environment: ENVIRONMENTS.LOCAL,
      costTier: COST_TIERS.FREE_LOCAL,
      canExecuteHere: true,
      viaLocalBridge: false,
      requiresExternalTransmissionApproval: false,
      reason: 'LOCAL: Routed to local Ollama inference per user preferLocal preference.',
      factors
    };
  }

  // CASE 4: CLOUD — Online research, public OSINT/satellite, cloud AI inference
  const costTier = (taskCategory === 'online_research' || taskCategory === 'geospatial' || isHostReadableStatus)
    ? COST_TIERS.LOW
    : (cloud.anyLlmConfigured ? COST_TIERS.EXTERNAL_API : COST_TIERS.LOW);

  return {
    environment: ENVIRONMENTS.CLOUD,
    costTier,
    canExecuteHere: true,
    viaLocalBridge: false,
    requiresExternalTransmissionApproval: false,
    reason: `CLOUD: "${taskCategory}" is eligible for cloud runtime (${costTier}).`,
    factors
  };
}

module.exports = {
  DATA_SENSITIVITY,
  COST_TIERS,
  DEFAULT_PREFERENCES,
  getCurrentRuntimeMode,
  recordLocalBridgeHeartbeat,
  getLocalBridgeStatus,
  getUserPreferences,
  setUserPreferences,
  isLocalOnlyAction,
  inferTaskCategory,
  inferDataSensitivity,
  routeExecution
};
