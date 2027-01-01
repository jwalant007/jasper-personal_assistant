/**
 * J.A.S.P.E.R. Sprint 01 — Unified Agent Registry
 * Registers all 5 primary agents with capabilities, schemas, permissions, and health checks.
 * Agents cannot independently bypass CORE permissions.
 */
'use strict';

const os = require('os');
const { ENVIRONMENTS, RISK_LEVELS } = require('./protocol');

const AGENTS_DEFINITION = [
  {
    id: 'core',
    name: 'JASPER CORE',
    role: 'Central Orchestration & Governance',
    capabilities: [
      'intent_recognition',
      'request_classification',
      'agent_selection',
      'permission_management',
      'hybrid_routing',
      'task_coordination',
      'response_synthesis'
    ],
    inputSchema: { type: 'object', required: ['message'], properties: { message: 'string', manualAgent: 'string|null', executionMode: 'sequential|parallel' } },
    outputSchema: { type: 'object', properties: { taskId: 'string', status: 'string', response: 'string', subtasks: 'array' } },
    requiredPermissions: ['core:orchestrate'],
    defaultEnvironment: ENVIRONMENTS.CLOUD,
    defaultRisk: RISK_LEVELS.LOW,
    status: 'online'
  },
  {
    id: 'automation',
    name: 'AUTOMATION',
    role: 'Desktop Operations, Files, Devices & Workflows',
    capabilities: [
      'desktop_automation',
      'file_organisation',
      'application_control',
      'browser_automation',
      'script_execution_gated',
      'workflow_automation',
      'device_management',
      'external_messaging_gated'
    ],
    inputSchema: { type: 'object', required: ['action', 'userRequest'], properties: { action: 'string', targetResource: 'string', payload: 'object' } },
    outputSchema: { type: 'object', properties: { summary: 'string', data: 'object' } },
    requiredPermissions: ['automation:dispatch'],
    defaultEnvironment: ENVIRONMENTS.LOCAL,
    defaultRisk: RISK_LEVELS.MEDIUM,
    status: 'online'
  },
  {
    id: 'intelligence',
    name: 'INTELLIGENCE',
    role: 'Conversational AI, Research, Coding & Creative',
    capabilities: [
      'general_conversation',
      'web_research',
      'reasoning',
      'document_analysis',
      'coding_assistance',
      'creative_ai_studio',
      'voice_interaction'
    ],
    inputSchema: { type: 'object', required: ['userRequest'], properties: { userRequest: 'string', model: 'string', timezone: 'string' } },
    outputSchema: { type: 'object', properties: { summary: 'string', source: 'string' } },
    requiredPermissions: ['intelligence:query'],
    defaultEnvironment: ENVIRONMENTS.CLOUD,
    defaultRisk: RISK_LEVELS.LOW,
    status: 'online'
  },
  {
    id: 'sentinel',
    name: 'SENTINEL',
    role: 'Defensive Cybersecurity, Monitoring & Audits',
    capabilities: [
      'defensive_cybersecurity',
      'system_monitoring',
      'network_monitoring',
      'suspicious_activity_detection',
      'security_reports',
      'threat_analysis',
      'daily_password_governance'
    ],
    inputSchema: { type: 'object', required: ['action'], properties: { action: 'string', targetResource: 'string' } },
    outputSchema: { type: 'object', properties: { posture: 'string', summary: 'string', metrics: 'object' } },
    requiredPermissions: ['sentinel:read'],
    defaultEnvironment: ENVIRONMENTS.LOCAL,
    defaultRisk: RISK_LEVELS.LOW,
    status: 'online'
  },
  {
    id: 'argos_atlas',
    name: 'ARGOS ATLAS',
    role: 'Geospatial, Satellite & Public-Source Intelligence',
    capabilities: [
      'geographical_intelligence',
      'satellite_imagery_overlays',
      'public_camera_discovery',
      'osint_public_research',
      'geospatial_analysis'
    ],
    inputSchema: { type: 'object', required: ['userRequest'], properties: { lat: 'number|null', lon: 'number|null', query: 'string' } },
    outputSchema: { type: 'object', properties: { summary: 'string', sources: 'array' } },
    requiredPermissions: ['atlas:read'],
    defaultEnvironment: ENVIRONMENTS.CLOUD,
    defaultRisk: RISK_LEVELS.LOW,
    status: 'online'
  }
];

function getAgents() {
  return AGENTS_DEFINITION.map(a => ({ ...a }));
}

function getAgentById(id) {
  const found = AGENTS_DEFINITION.find(a => a.id === id);
  return found ? { ...found } : null;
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
    let status = 'online';
    let detail = 'Operational';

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
      detail = 'Unified Sprint 01 orchestrator & approval gate active.';
    }

    return {
      id: agent.id,
      name: agent.name,
      role: agent.role,
      defaultEnvironment: agent.defaultEnvironment,
      defaultRisk: agent.defaultRisk,
      capabilities: agent.capabilities,
      status,
      detail,
      checkedAt: new Date().toISOString()
    };
  });
}

module.exports = {
  AGENTS_DEFINITION,
  getAgents,
  getAgentById,
  checkAgentsHealth
};
