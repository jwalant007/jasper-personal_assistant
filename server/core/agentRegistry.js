/**
 * J.A.S.P.E.R. Sprint 01 — Unified Agent Registry (Protocol v1.1)
 * Registers all 5 primary agents with versions, capabilities, supported task types,
 * runtime availability, schemas, permissions, and health checks.
 *
 * Security invariants:
 *   - Agent definitions are immutable (frozen) — agents cannot modify their own permissions.
 *   - Dynamic registration requires explicit CORE authorization (no rogue agents).
 */
'use strict';

const os = require('os');
const { ENVIRONMENTS, RISK_LEVELS } = require('./protocol');

const AGENTS_DEFINITION = Object.freeze([
  Object.freeze({
    id: 'core',
    name: 'JASPER CORE',
    version: '1.1.0',
    role: 'Central Orchestration & Governance',
    capabilities: Object.freeze([
      'intent_recognition',
      'request_classification',
      'agent_selection',
      'permission_management',
      'hybrid_routing',
      'task_coordination',
      'response_synthesis'
    ]),
    supportedTaskTypes: Object.freeze(['core_status', 'private_upload']),
    runtimeAvailability: 'HYBRID',
    inputSchema: Object.freeze({ type: 'object', required: ['message'], properties: { message: 'string', manualAgent: 'string|null', executionMode: 'sequential|parallel' } }),
    outputSchema: Object.freeze({ type: 'object', properties: { taskId: 'string', status: 'string', response: 'string', subtasks: 'array' } }),
    requiredPermissions: Object.freeze(['core:orchestrate']),
    defaultEnvironment: ENVIRONMENTS.CLOUD,
    defaultRisk: RISK_LEVELS.LOW,
    status: 'online'
  }),
  Object.freeze({
    id: 'automation',
    name: 'AUTOMATION',
    version: '1.1.0',
    role: 'Desktop Operations, Files, Devices & Workflows',
    capabilities: Object.freeze([
      'desktop_automation',
      'file_organisation',
      'application_control',
      'browser_automation',
      'script_execution_gated',
      'workflow_automation',
      'device_management',
      'external_messaging_gated'
    ]),
    supportedTaskTypes: Object.freeze([
      'file_preview',
      'file_operation',
      'file_delete',
      'software_install',
      'external_message',
      'script_execution',
      'code_studio_status',
      'app_control',
      'workflow_run',
      'device_status',
      'system_power'
    ]),
    runtimeAvailability: 'HYBRID',
    inputSchema: Object.freeze({ type: 'object', required: ['action', 'userRequest'], properties: { action: 'string', targetResource: 'string', payload: 'object' } }),
    outputSchema: Object.freeze({ type: 'object', properties: { summary: 'string', data: 'object' } }),
    requiredPermissions: Object.freeze(['automation:dispatch']),
    defaultEnvironment: ENVIRONMENTS.LOCAL,
    defaultRisk: RISK_LEVELS.MEDIUM,
    status: 'online'
  }),
  Object.freeze({
    id: 'intelligence',
    name: 'INTELLIGENCE',
    version: '1.1.0',
    role: 'Conversational AI, Research, Coding & Creative',
    capabilities: Object.freeze([
      'general_conversation',
      'web_research',
      'reasoning',
      'document_analysis',
      'coding_assistance',
      'creative_ai_studio',
      'voice_interaction'
    ]),
    supportedTaskTypes: Object.freeze([
      'general_query',
      'studio_3d',
      'studio_creative',
      'briefing',
      'finance_transaction'
    ]),
    runtimeAvailability: 'CLOUD',
    inputSchema: Object.freeze({ type: 'object', required: ['userRequest'], properties: { userRequest: 'string', model: 'string', timezone: 'string' } }),
    outputSchema: Object.freeze({ type: 'object', properties: { summary: 'string', source: 'string' } }),
    requiredPermissions: Object.freeze(['intelligence:query']),
    defaultEnvironment: ENVIRONMENTS.CLOUD,
    defaultRisk: RISK_LEVELS.LOW,
    status: 'online'
  }),
  Object.freeze({
    id: 'sentinel',
    name: 'SENTINEL',
    version: '1.1.0',
    role: 'Defensive Cybersecurity, Monitoring & Audits',
    capabilities: Object.freeze([
      'defensive_cybersecurity',
      'system_monitoring',
      'network_monitoring',
      'suspicious_activity_detection',
      'security_reports',
      'threat_analysis',
      'daily_password_governance'
    ]),
    supportedTaskTypes: Object.freeze(['security_audit', 'system_monitor', 'security_config', 'security_report']),
    runtimeAvailability: 'HYBRID',
    inputSchema: Object.freeze({ type: 'object', required: ['action'], properties: { action: 'string', targetResource: 'string' } }),
    outputSchema: Object.freeze({ type: 'object', properties: { posture: 'string', summary: 'string', metrics: 'object' } }),
    requiredPermissions: Object.freeze(['sentinel:read']),
    defaultEnvironment: ENVIRONMENTS.LOCAL,
    defaultRisk: RISK_LEVELS.LOW,
    status: 'online'
  }),
  Object.freeze({
    id: 'argos_atlas',
    name: 'ARGOS ATLAS',
    version: '1.1.0',
    role: 'Geospatial, Satellite & Public-Source Intelligence',
    capabilities: Object.freeze([
      'geographical_intelligence',
      'satellite_imagery_overlays',
      'public_camera_discovery',
      'osint_public_research',
      'geospatial_analysis'
    ]),
    supportedTaskTypes: Object.freeze(['geospatial_intel', 'public_cameras', 'iss_tracking', 'osint_search', 'satellite_view']),
    runtimeAvailability: 'CLOUD',
    inputSchema: Object.freeze({ type: 'object', required: ['userRequest'], properties: { lat: 'number|null', lon: 'number|null', query: 'string' } }),
    outputSchema: Object.freeze({ type: 'object', properties: { summary: 'string', sources: 'array' } }),
    requiredPermissions: Object.freeze(['atlas:read']),
    defaultEnvironment: ENVIRONMENTS.CLOUD,
    defaultRisk: RISK_LEVELS.LOW,
    status: 'online'
  })
]);

const coreOverrides = new Map(); // CORE-only status overrides (e.g., maintenance/offline)

function cloneAgent(a) {
  return {
    ...a,
    capabilities: [...a.capabilities],
    supportedTaskTypes: [...a.supportedTaskTypes],
    requiredPermissions: [...a.requiredPermissions],
    status: coreOverrides.get(a.id)?.status || a.status
  };
}

function getAgents() {
  return AGENTS_DEFINITION.map(cloneAgent);
}

function getAgentById(id) {
  const found = AGENTS_DEFINITION.find(a => a.id === id);
  return found ? cloneAgent(found) : null;
}

function setAgentAvailabilityOverride(agentId, status, { authorizedByCore = false } = {}) {
  if (!authorizedByCore) {
    return { ok: false, error: 'Unauthorized: only JASPER CORE can modify agent availability.' };
  }
  if (!AGENTS_DEFINITION.some(a => a.id === agentId)) {
    return { ok: false, error: `Unknown agent: ${agentId}` };
  }
  if (!['online', 'degraded', 'offline', 'unavailable'].includes(status)) {
    return { ok: false, error: `Invalid status: ${status}` };
  }
  coreOverrides.set(agentId, { status, updatedAt: new Date().toISOString() });
  return { ok: true, agentId, status };
}

function clearAgentAvailabilityOverride(agentId, { authorizedByCore = false } = {}) {
  if (!authorizedByCore) return { ok: false, error: 'Unauthorized.' };
  coreOverrides.delete(agentId);
  return { ok: true };
}

function attemptUnauthorizedRegistration() {
  return { ok: false, error_code: 'UNAUTHORIZED_REGISTRATION', error: 'Dynamic external agent registration is blocked. Only CORE-approved agents are allowed.' };
}

function isAgentAvailable(agentId, deps = {}) {
  const agent = getAgentById(agentId);
  if (!agent) return { available: false, reason: `Agent "${agentId}" is not registered.` };
  if (agent.status === 'offline' || agent.status === 'unavailable') {
    return { available: false, reason: `Agent "${agentId}" is currently ${agent.status}.` };
  }
  const healthList = checkAgentsHealth(deps);
  const live = healthList.find(h => h.id === agentId);
  if (live && (live.status === 'offline' || live.status === 'unavailable')) {
    return { available: false, reason: live.detail || `Agent "${agentId}" is unavailable.` };
  }
  return { available: true, agent, health: live || null };
}

function checkAgentsHealth(deps = {}) {
  const { codeSandboxEngine, knowledgeEngine, surveillanceService, satelliteService, osintService } = deps;
  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const ramPct = Math.round(((totalMem - freeMem) / totalMem) * 100);
  const aiDiag = knowledgeEngine?.getDiagnostics?.() || {};
  const sandbox = codeSandboxEngine?.getStatus?.() || { enabled: false };
  const isCloud = Boolean(process.env.RENDER || process.env.NODE_ENV === 'production');

  return AGENTS_DEFINITION.map(agent => {
    const override = coreOverrides.get(agent.id);
    let status = override?.status || 'online';
    let detail = override ? `CORE override: ${override.status}.` : 'Operational';

    if (!override) {
      if (agent.id === 'intelligence') {
        if (aiDiag.geminiConfigured || aiDiag.openaiConfigured) {
          detail = `Cloud AI ready (${[aiDiag.geminiConfigured ? 'Gemini' : null, aiDiag.openaiConfigured ? 'OpenAI' : null].filter(Boolean).join(' + ')}).`;
        } else {
          detail = 'Running open-knowledge fallback (Wikipedia/DuckDuckGo/Math).';
        }
      } else if (agent.id === 'automation') {
        detail = isCloud
          ? `Cloud mode (sandbox ${sandbox.enabled ? 'connected' : 'disabled fail-closed'}; desktop actions require local bridge).`
          : `Local host mode (sandbox ${sandbox.enabled ? 'connected' : 'disabled fail-closed'}).`;
      } else if (agent.id === 'sentinel') {
        status = ramPct > 92 ? 'degraded' : 'online';
        detail = `Host RAM ${ramPct}% • Defensive monitoring active.`;
      } else if (agent.id === 'argos_atlas') {
        const parts = [];
        if (satelliteService) parts.push('NASA GIBS/ISS');
        if (osintService) parts.push('OSINT');
        if (surveillanceService) parts.push('5-country public cameras');
        detail = parts.length > 0 ? `${parts.join(', ')} ready.` : 'Satellite & OSINT module active.';
      } else if (agent.id === 'core') {
        detail = 'Unified Sprint 01 orchestrator, protocol v1.1 & approval gate active.';
      }
    }

    return {
      id: agent.id,
      name: agent.name,
      version: agent.version,
      role: agent.role,
      runtimeAvailability: agent.runtimeAvailability,
      supportedTaskTypes: [...agent.supportedTaskTypes],
      requiredPermissions: [...agent.requiredPermissions],
      defaultEnvironment: agent.defaultEnvironment,
      defaultRisk: agent.defaultRisk,
      capabilities: [...agent.capabilities],
      status,
      healthStatus: status,
      detail,
      checkedAt: new Date().toISOString()
    };
  });
}

module.exports = {
  AGENTS_DEFINITION,
  getAgents,
  getAgentById,
  setAgentAvailabilityOverride,
  clearAgentAvailabilityOverride,
  attemptUnauthorizedRegistration,
  isAgentAvailable,
  checkAgentsHealth
};
