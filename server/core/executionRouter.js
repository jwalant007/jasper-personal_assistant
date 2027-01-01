/**
 * J.A.S.P.E.R. Sprint 01 — Hybrid Execution Router (LOCAL vs CLOUD)
 *
 * Rules:
 *   1. Sensitive local files & desktop operations MUST run LOCAL.
 *   2. Cloud servers NEVER pretend to directly access the user's laptop.
 *   3. Cloud inference, external APIs, and public research run CLOUD.
 *   4. Authenticated local-bridge heartbeat tracks whether a laptop runtime is attached.
 */
'use strict';

const { ENVIRONMENTS } = require('./protocol');

const LOCAL_BRIDGE_TTL_MS = 2 * 60 * 1000; // 2 minutes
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
    'sentinel:system_monitor',
    'sentinel:security_settings_change'
  ].includes(action);
}

/**
 * Determine execution environment and whether the current host can execute it directly.
 */
function routeExecution({ agentId, action, requiresLocalData = false } = {}) {
  const hostMode = getCurrentRuntimeMode();
  const bridge = getLocalBridgeStatus();

  const isHostReadableStatus = ['automation:code_studio_status', 'automation:device_status'].includes(action);
  const needsLocal = !isHostReadableStatus && (requiresLocalData || isLocalOnlyAction(action) || agentId === 'automation');
  if (needsLocal) {
    if (hostMode === ENVIRONMENTS.LOCAL) {
      return {
        environment: ENVIRONMENTS.LOCAL,
        canExecuteHere: true,
        viaLocalBridge: false,
        reason: 'Executing locally on host workstation.'
      };
    }
    if (bridge.connected) {
      return {
        environment: ENVIRONMENTS.LOCAL,
        canExecuteHere: false,
        viaLocalBridge: true,
        reason: `Local desktop bridge "${bridge.hostId}" is online for delegated execution.`
      };
    }
    return {
      environment: ENVIRONMENTS.LOCAL,
      canExecuteHere: false,
      viaLocalBridge: false,
      unavailableReason: 'LOCAL_BRIDGE_REQUIRED',
      reason: 'Cloud runtime cannot directly access your laptop. Run the local JASPER runtime or connect your authenticated local bridge.'
    };
  }

  return {
    environment: ENVIRONMENTS.CLOUD,
    canExecuteHere: true,
    viaLocalBridge: false,
    reason: 'Public/cloud-eligible task routed to CLOUD runtime.'
  };
}

module.exports = {
  getCurrentRuntimeMode,
  recordLocalBridgeHeartbeat,
  getLocalBridgeStatus,
  isLocalOnlyAction,
  routeExecution
};
