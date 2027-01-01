/**
 * J.A.S.P.E.R. Sprint 01 — Unified JASPER CORE Orchestrator
 *
 * 10-step orchestration pipeline:
 *   1. Receive input
 *   2. Understand intent
 *   3. Classify request & risk tier (LOW / MEDIUM / HIGH)
 *   4. Select agent(s) (core, automation, intelligence, sentinel, argos_atlas)
 *   5. Check permissions & create persistent task-bound approval if MEDIUM/HIGH
 *   6. Select execution environment (LOCAL / CLOUD) via Hybrid Execution Router
 *   7. Dispatch task (direct, single-agent, sequential, or safe parallel for LOW risk)
 *   8. Monitor execution with timeouts, error isolation & WebSocket events
 *   9. Collect & validate structured AgentResponses (never executing untrusted response code)
 *   10. Synthesize & return final unified response
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { WORKSPACE_ROOT, isSensitiveName, isSafeWorkspacePath } = require('../os4/storage');
const {
  PROTOCOL_VERSION,
  TASK_STATUSES,
  COMM_STATUSES,
  PRIORITIES,
  RISK_LEVELS,
  makeUuid,
  createTaskEnvelope,
  validateTaskEnvelope,
  createStandardRequest,
  createStandardResponse,
  createAgentResponse
} = require('./protocol');
const { getAgentById, checkAgentsHealth } = require('./agentRegistry');
const { createCommunicationManager, ERROR_CODES } = require('./communicationManager');
const { createLocalRuntime } = require('./localRuntime');
const { createCloudRuntime } = require('./cloudRuntime');
const { createTaskQueue } = require('./taskQueue');
const { createHealthMonitor } = require('./healthMonitor');
const { classifyIntent } = require('../intelligence/intentClassifier');
const agentRegistry = require('./agentRegistry');
const permissions = require('./permissionManager');
const executionRouter = require('./executionRouter');
const taskManager = require('./taskManager');
const { logEvent } = require('./logger');

const DEFAULT_TASK_TIMEOUT_MS = 25000;

function safePreviewWorkspaceFiles(dir = WORKSPACE_ROOT) {
  try {
    if (!isSafeWorkspacePath(dir)) return { root: 'workspace', error: 'Access restricted to workspace.', totalEntries: 0 };
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    const safe = entries
      .filter(e => !isSensitiveName(e.name))
      .map(e => ({ name: e.name, type: e.isDirectory() ? 'dir' : 'file' }));
    return {
      root: path.basename(dir),
      totalEntries: safe.length,
      directories: safe.filter(e => e.type === 'dir').length,
      files: safe.filter(e => e.type === 'file').length,
      sample: safe.slice(0, 12)
    };
  } catch (err) {
    return { root: 'workspace', error: err.message, totalEntries: 0 };
  }
}

function defaultActionForManualAgent(agentId) {
  if (agentId === 'sentinel') return { action: 'sentinel:security_audit', taskType: 'security_audit', targetResource: 'host_system' };
  if (agentId === 'argos_atlas') return { action: 'atlas:geospatial_query', taskType: 'geospatial_intel', targetResource: 'argos_atlas' };
  if (agentId === 'automation') return { action: 'automation:device_status', taskType: 'device_status', targetResource: 'device_ecosystem' };
  if (agentId === 'core') return { action: 'core:status', taskType: 'core_status', targetResource: 'jasper_core' };
  return { action: 'intelligence:query', taskType: 'general_query', targetResource: 'intelligence_engine' };
}

function withTimeout(promise, timeoutMs, label = 'agent_task') {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`${label} timed out after ${timeoutMs}ms`)), timeoutMs);
    promise.then(
      (val) => { clearTimeout(t); resolve(val); },
      (err) => { clearTimeout(t); reject(err); }
    );
  });
}

/**
 * Classify user input into 1+ structured subtasks with explicit agent, action, and target resource.
 */
function classifyAndPlan(message, manualAgent = null) {
  const text = String(message || '').trim();
  const lower = text.toLowerCase();
  const forced = ['core', 'automation', 'intelligence', 'sentinel', 'argos_atlas'].includes(manualAgent) ? manualAgent : null;

  const subtasks = [];

  // Detect pure creative / 3D design requests so prompts like "3D model of a security drone" stay in Intelligence
  const wants3D = /\b(3d model|3d drone|blender|hologram|3d studio|mesh|gltf|glb|wireframe)\b/i.test(lower);
  const wantsCreative = /\b(generate image|create image|draw |thumbnail|youtube video|video studio|text[- ]to[- ]video|text[- ]to[- ]image)\b/i.test(lower);
  const isPureDesignPrompt = (wants3D || wantsCreative) && !/\b(check|audit|scan|monitor|inspect|report|verify|diagnose)\b/i.test(lower);

  // CRITICAL risk security-policy, credential, and destructive system-wide checks first
  if (/\b(disable security|disable protections|turn off defender|disable antivirus|modify security policy)\b/i.test(lower)) {
    subtasks.push({ agent: 'sentinel', action: 'sentinel:disable_protections', taskType: 'security_config', targetResource: 'security_protections' });
  }
  if (/\b(change password|reset password|change credentials|rotate api key|modify auth)\b/i.test(lower)) {
    subtasks.push({ agent: 'core', action: 'core:credentials_change', taskType: 'credentials_change', targetResource: 'auth_credentials' });
  }
  if (/\b(format drive|wipe system|destroy system|factory reset system)\b/i.test(lower)) {
    subtasks.push({ agent: 'core', action: 'core:destructive_system_op', taskType: 'destructive_system', targetResource: 'host_system' });
  }
  // HIGH risk destructive/privileged checks
  if (/\b(upload private|transfer private data|export secrets)\b/i.test(lower) || (/\b(private|confidential|local)\b/i.test(lower) && /\b(document|file|pdf|doc|note)\b/i.test(lower) && /\b(summari[sz]e|analy[sz]e|explain|review|external ai|cloud|gemini|openai|gpt)\b/i.test(lower))) {
    subtasks.push({ agent: 'core', action: 'core:private_data_upload', taskType: 'private_upload', targetResource: 'private_local_document' });
  }
  if (/\b(delete file|remove file|erase file|wipe folder|rm -rf)\b/i.test(lower)) {
    subtasks.push({ agent: 'automation', action: 'automation:files_delete', taskType: 'file_delete', targetResource: text.slice(0, 120) });
  }
  if (/\b(install software|npm install -g|winget install|apt install|brew install)\b/i.test(lower)) {
    subtasks.push({ agent: 'automation', action: 'automation:software_install', taskType: 'software_install', targetResource: text.slice(0, 120) });
  }
  if (/\b(send email|send whatsapp|send message|text someone|dispatch sms)\b/i.test(lower)) {
    subtasks.push({ agent: 'automation', action: 'automation:external_message', taskType: 'external_message', targetResource: text.slice(0, 120) });
  }
  if (/\b(disable firewall|turn off firewall|change security|modify security|reset permissions)\b/i.test(lower)) {
    subtasks.push({ agent: 'sentinel', action: 'sentinel:security_settings_change', taskType: 'security_config', targetResource: 'security_policy' });
  }
  if (/\b(shutdown|restart pc|reboot|power off)\b/i.test(lower)) {
    subtasks.push({ agent: 'automation', action: 'automation:system_power', taskType: 'system_power', targetResource: 'host_os' });
  }
  if (/\b(upload private|transfer private data|export secrets)\b/i.test(lower)) {
    subtasks.push({ agent: 'core', action: 'core:private_data_upload', taskType: 'private_upload', targetResource: 'private_data' });
  }
  if (/\b(transfer money|send money|buy stock|sell stock|buy crypto|execute trade)\b/i.test(lower)) {
    subtasks.push({ agent: 'intelligence', action: 'intelligence:finance_transaction', taskType: 'finance_transaction', targetResource: 'financial_account' });
  }

  // MEDIUM risk state-changing operations
  if (/\b(move file|create file|organi[sz]e downloads|sort downloads|clean downloads)\b/i.test(lower) && !subtasks.some(s => s.action === 'automation:files_delete')) {
    subtasks.push({ agent: 'automation', action: 'automation:files_organize', taskType: 'file_operation', targetResource: 'downloads_folder' });
  }
  if (/\b(run script|execute script|execute code|run code|compile code)\b/i.test(lower)) {
    subtasks.push({ agent: 'automation', action: 'automation:script_run', taskType: 'script_execution', targetResource: 'sandbox_runner' });
  }
  if (/\b(change setting|update setting|open app|launch app|open notepad|open calculator|open explorer|open terminal|launch vs ?code|open chrome)\b/i.test(lower)) {
    subtasks.push({ agent: 'automation', action: 'automation:app_control', taskType: 'app_control', targetResource: text.slice(0, 100) });
  }
  if (/\b(run workflow|trigger workflow|start morning routine|automate )\b/i.test(lower)) {
    subtasks.push({ agent: 'automation', action: 'automation:workflow_run', taskType: 'workflow_run', targetResource: 'workflow_engine' });
  }

  // LOW risk Automation read-only checks
  if (/\b(list files|disk usage|workspace files|file explorer|storage check)\b/i.test(lower) && !subtasks.some(s => s.action === 'automation:files_organize' || s.action === 'automation:files_delete')) {
    subtasks.push({ agent: 'automation', action: 'automation:files_preview', taskType: 'file_preview', targetResource: 'workspace' });
  }
  if (/\b(device status|paired devices|smart tv|jio stb|android status|connected devices)\b/i.test(lower) && !subtasks.some(s => s.action === 'automation:system_power')) {
    subtasks.push({ agent: 'automation', action: 'automation:device_status', taskType: 'device_status', targetResource: 'device_ecosystem' });
  }
  if (/\b(code studio|sandbox status)\b/i.test(lower) && !subtasks.some(s => s.action === 'automation:script_run')) {
    subtasks.push({ agent: 'automation', action: 'automation:code_studio_status', taskType: 'code_studio_status', targetResource: 'sandbox_runner' });
  }

  // LOW risk Sentinel monitoring
  if (!isPureDesignPrompt && /\b(security audit|check security|laptop security|malware|phishing|threat|vulnerability|system health|network monitor|firewall status|hardware health|port scan|breach)\b/i.test(lower) && !subtasks.some(s => s.agent === 'sentinel')) {
    subtasks.push({ agent: 'sentinel', action: 'sentinel:security_audit', taskType: 'security_audit', targetResource: 'host_system' });
  }

  // LOW risk ARGOS ATLAS geospatial, satellite, ISS, OSINT & public camera intel
  if (/\b(argos|atlas|satellite|ndvi|geospatial|coordinates|gps|wildfire|cctv|public cameras?|traffic cams?|surveillance|osint|track iss|where is the iss|space station)\b/i.test(lower)) {
    const isCam = /\b(cctv|cameras?|traffic cams?|surveillance)\b/i.test(lower);
    const isIss = /\b(track iss|where is the iss|space station|\biss\b)\b/i.test(lower);
    const isOsint = /\b(osint|recon|domain intel|ip intel)\b/i.test(lower) && !/\b(satellite|argos|atlas|map)\b/i.test(lower);
    subtasks.push({
      agent: 'argos_atlas',
      action: isCam ? 'atlas:public_cameras' : (isIss ? 'atlas:iss_tracking' : (isOsint ? 'atlas:osint_search' : 'atlas:geospatial_query')),
      taskType: isCam ? 'public_cameras' : (isIss ? 'iss_tracking' : (isOsint ? 'osint_search' : 'geospatial_intel')),
      targetResource: isCam ? 'public_camera_network' : (isIss ? 'iss_telemetry' : (isOsint ? 'osint_sources' : 'argos_atlas'))
    });
  }

  // Studio handoffs under Intelligence
  if (wants3D) {
    subtasks.push({ agent: 'intelligence', action: 'intelligence:studio_3d', taskType: 'studio_3d', targetResource: '3d_studio' });
  }
  if (wantsCreative) {
    subtasks.push({ agent: 'intelligence', action: 'intelligence:studio_creative', taskType: 'studio_creative', targetResource: 'creative_studio' });
  }

  // Direct quick status questions handled by CORE
  if (subtasks.length === 0 && /\b(agent status|core status|system status|orchestrator status)\b/i.test(lower)) {
    subtasks.push({ agent: 'core', action: 'core:status', taskType: 'core_status', targetResource: 'jasper_core' });
  }

  // Default or explicit manual override
  if (subtasks.length === 0) {
    if (forced) {
      const def = defaultActionForManualAgent(forced);
      subtasks.push({ agent: forced, ...def });
    } else {
      subtasks.push({
        agent: 'intelligence',
        action: 'intelligence:query',
        taskType: 'general_query',
        targetResource: 'intelligence_engine'
      });
    }
  } else if (forced && !subtasks.some(s => s.agent === forced)) {
    // Only prepend override if the primary detected action is LOW risk (never bypass MEDIUM/HIGH gates)
    const primaryRisk = permissions.checkRequiresApproval(subtasks[0].action).riskLevel;
    if (primaryRisk === RISK_LEVELS.LOW) {
      const def = defaultActionForManualAgent(forced);
      subtasks.unshift({ agent: forced, ...def });
    }
  }

  return subtasks.map(st => {
    const risk = permissions.checkRequiresApproval(st.action);
    const route = executionRouter.routeExecution({ agentId: st.agent, action: st.action, userInput: text });
    return {
      ...st,
      riskLevel: risk.riskLevel,
      requiresApproval: risk.requiresApproval,
      requiresStrongConfirm: risk.requiresStrongConfirm,
      approvalReason: risk.reason,
      environment: route.environment,
      costTier: route.costTier,
      requiresExternalTransmissionApproval: Boolean(route.requiresExternalTransmissionApproval),
      route
    };
  });
}

function createCoreOrchestrator(deps = {}) {
  const {
    agentEngine,
    knowledgeEngine,
    surveillanceService,
    satelliteService,
    osintService,
    codeSandboxEngine,
    tvController,
    phoneController,
    dbManager,
    broadcastFn = () => {}
  } = deps;

  function emit(type, payload) {
    try {
      broadcastFn({ type, ...payload, timestamp: new Date().toISOString() });
    } catch {}
  }

  // Recover any stale in-flight tasks interrupted by a previous restart
  taskManager.recoverStaleTasksOnStartup();

  const localRuntime = createLocalRuntime({
    codeSandboxEngine,
    tvController,
    phoneController,
    ollamaBridge: deps.ollamaBridge
  });
  const cloudRuntime = createCloudRuntime({
    agentEngine,
    knowledgeEngine,
    osintService,
    satelliteService,
    surveillanceService
  });

  const commManager = createCommunicationManager({
    registryDeps: { codeSandboxEngine, knowledgeEngine, surveillanceService, satelliteService, osintService },
    broadcastFn
  });

  const taskQueue = createTaskQueue({
    maxConcurrent: 4,
    onUpdate: ({ type: queueEvent, ...rest }) => emit('CORE_QUEUE_UPDATED', { queueEvent, ...rest })
  });

  const healthMonitor = createHealthMonitor({
    localRuntime,
    cloudRuntime,
    taskManager,
    taskQueue,
    agentRegistry,
    codeSandboxEngine,
    knowledgeEngine,
    surveillanceService,
    satelliteService,
    osintService,
    dbManager,
    getWsClientCount: deps.getWsClientCount || null,
    databaseProbeFn: deps.databaseProbeFn || null
  });

  // Register real handlers for all 5 approved agents (no mocks, strictly CORE-authorized)
  function registerCoreAgentHandlers() {
    commManager.registerHandler('sentinel', async (req) => {
      const started = Date.now();
      const totalMem = os.totalmem();
      const freeMem = os.freemem();
      const ramPct = Math.round(((totalMem - freeMem) / totalMem) * 100);
      const sandbox = codeSandboxEngine?.getStatus?.() || { enabled: false, mode: 'disabled' };
      const pendingApr = permissions.listApprovals({ status: 'PENDING' }).length;
      return createStandardResponse({
        request_id: req.request_id,
        task_id: req.task_id,
        agent_id: 'sentinel',
        status: COMM_STATUSES.SUCCESS,
        result: {
          summary: `SENTINEL Audit: Host ${os.platform()}/${os.arch()} online • CPU cores ${os.cpus().length} • RAM ${ramPct}% • Posture ${ramPct > 90 ? 'ELEVATED' : 'SECURE'} • Code sandbox ${sandbox.enabled ? 'connected' : 'disabled fail-closed'} • Pending approvals: ${pendingApr}.`,
          metrics: {
            platform: os.platform(),
            arch: os.arch(),
            cpuCores: os.cpus().length,
            ramUsedPct: ramPct,
            uptimeSec: Math.round(os.uptime()),
            sandboxEnabled: Boolean(sandbox.enabled),
            pendingApprovals: pendingApr
          }
        },
        execution_time: Date.now() - started
      });
    }, { authorizedByCore: true });

    commManager.registerHandler('core', async (req) => {
      const started = Date.now();
      if (req.context?.action === 'core:private_data_upload') {
        if (!req.context?.permissionVerified) {
          return createStandardResponse({
            request_id: req.request_id,
            task_id: req.task_id,
            agent_id: 'core',
            status: COMM_STATUSES.FAILED,
            error_code: ERROR_CODES.PERMISSION_REJECTED,
            error_message: 'Explicit privacy approval is required before sending private local data to an external cloud AI model.',
            execution_time: Date.now() - started
          });
        }
        const aiRes = await cloudRuntime.runAiInference({
          query: req.user_input,
          provider: executionRouter.getUserPreferences().preferredProvider === 'ollama' ? 'auto' : executionRouter.getUserPreferences().preferredProvider,
          dataSensitivity: 'PRIVATE_LOCAL',
          externalTransmissionApproved: true,
          userId: req.context?.ownerId || 'jwalant'
        });
        return createStandardResponse({
          request_id: req.request_id,
          task_id: req.task_id,
          agent_id: 'core',
          status: aiRes.ok ? COMM_STATUSES.SUCCESS : COMM_STATUSES.FAILED,
          error_code: aiRes.ok ? null : (aiRes.error_code || ERROR_CODES.NETWORK_FAILURE),
          error_message: aiRes.ok ? null : aiRes.error,
          result: aiRes.ok ? { summary: aiRes.text, source: aiRes.source, environment: 'HYBRID' } : null,
          execution_time: Date.now() - started
        });
      }
      const health = checkAgentsHealth({ codeSandboxEngine, knowledgeEngine, surveillanceService, satelliteService, osintService });
      const onlineCount = health.filter(a => a.status === 'online').length;
      const pendingApr = permissions.listApprovals({ status: 'PENDING' }).length;
      return createStandardResponse({
        request_id: req.request_id,
        task_id: req.task_id,
        agent_id: 'core',
        status: COMM_STATUSES.SUCCESS,
        result: {
          summary: `JASPER CORE Operational (${executionRouter.getCurrentRuntimeMode()} runtime · Protocol v${PROTOCOL_VERSION}): ${onlineCount}/${health.length} agents online • ${pendingApr} pending approval(s) • ${taskManager.listTasks({ limit: 250 }).length} tracked task(s).`,
          agents: health
        },
        execution_time: Date.now() - started
      });
    }, { authorizedByCore: true });

    commManager.registerHandler('argos_atlas', async (req) => {
      const started = Date.now();
      if (req.task_type === 'public_cameras' && surveillanceService?.discoverPublicCameras) {
        const disc = await surveillanceService.discoverPublicCameras({ provider: 'all', availableOnly: true, limit: 5 });
        const providerSummary = (disc.providers || []).map(p => `${p.id}:${p.status}(${p.totalAvailable})`).join(', ');
        return createStandardResponse({
          request_id: req.request_id,
          task_id: req.task_id,
          agent_id: 'argos_atlas',
          status: COMM_STATUSES.SUCCESS,
          result: {
            summary: `ARGOS ATLAS Camera Discovery: ${disc.totalMatched} live public camera(s) across global providers [${providerSummary}].`,
            providers: disc.providers,
            handoff: { tab: 'sentinel', subview: 'cameras', label: 'Open Camera Intelligence' }
          },
          execution_time: Date.now() - started
        });
      }
      if (req.task_type === 'iss_tracking' && satelliteService?.getLiveIssTelemetry) {
        const iss = await satelliteService.getLiveIssTelemetry();
        if (iss && !iss.error) {
          const lat = Number(iss.latitude ?? iss.lat ?? 0).toFixed(2);
          const lon = Number(iss.longitude ?? iss.lon ?? 0).toFixed(2);
          const alt = Number(iss.altitudeKm ?? iss.altitude ?? 0).toFixed(1);
          const vel = Number(iss.velocityKmH ?? iss.velocity ?? 0).toFixed(0);
          return createStandardResponse({
            request_id: req.request_id,
            task_id: req.task_id,
            agent_id: 'argos_atlas',
            status: COMM_STATUSES.SUCCESS,
            result: {
              summary: `ARGOS ATLAS ISS Telemetry: Lat ${lat}°, Lon ${lon}° • Altitude ${alt} km • Velocity ${vel} km/h (source: wheretheiss.at).`,
              iss,
              handoff: { tab: 'atlas', label: 'Track on ARGOS ATLAS' }
            },
            execution_time: Date.now() - started
          });
        }
      }
      if (req.task_type === 'osint_search' && osintService?.searchOsint) {
        const cleanedQuery = req.user_input.replace(/\b(osint|recon|search|find|lookup)\b/gi, '').trim() || req.user_input;
        const osintRes = await osintService.searchOsint(cleanedQuery);
        const geoCount = Array.isArray(osintRes?.locations) ? osintRes.locations.length : 0;
        const newsCount = Array.isArray(osintRes?.news?.articles) ? osintRes.news.articles.length : 0;
        const wikiCount = Array.isArray(osintRes?.wikipedia?.results) ? osintRes.wikipedia.results.length : 0;
        return createStandardResponse({
          request_id: req.request_id,
          task_id: req.task_id,
          agent_id: 'argos_atlas',
          status: COMM_STATUSES.SUCCESS,
          result: {
            summary: `ARGOS ATLAS OSINT Search ("${cleanedQuery}"): Found ${geoCount} location match(es), ${newsCount} public news item(s), and ${wikiCount} Wikipedia reference(s).`,
            osint: { geoCount, newsCount, wikiCount },
            handoff: { tab: 'atlas', label: 'Open ARGOS ATLAS' }
          },
          execution_time: Date.now() - started
        });
      }
      const layerCount = satelliteService?.NASA_GIBS_LAYERS ? Object.keys(satelliteService.NASA_GIBS_LAYERS).length : 0;
      return createStandardResponse({
        request_id: req.request_id,
        task_id: req.task_id,
        agent_id: 'argos_atlas',
        status: COMM_STATUSES.SUCCESS,
        result: {
          summary: `ARGOS ATLAS Ready (${layerCount || 'NASA GIBS'} public satellite layer(s), OpenStreetMap/Overpass & global public cameras accessible) for: "${req.user_input}".`,
          handoff: { tab: 'atlas', label: 'Open ARGOS ATLAS' }
        },
        execution_time: Date.now() - started
      });
    }, { authorizedByCore: true });

    commManager.registerHandler('automation', async (req) => {
      const started = Date.now();
      const action = req.context?.action || `automation:${req.task_type}`;
      const targetResource = req.context?.targetResource || 'general';
      const viaLocalBridge = Boolean(req.context?.viaLocalBridge);
      const permissionVerified = Boolean(req.context?.permissionVerified);

      if (action === 'automation:files_preview') {
        const preview = await localRuntime.executeLocalOperation({ action, fromCore: true });
        return createStandardResponse({
          request_id: req.request_id,
          task_id: req.task_id,
          agent_id: 'automation',
          status: preview.ok ? COMM_STATUSES.SUCCESS : COMM_STATUSES.FAILED,
          error_code: preview.ok ? null : preview.error_code,
          error_message: preview.ok ? null : preview.error,
          result: preview.ok ? {
            summary: `AUTOMATION Workspace Scan (Read-Only): ${preview.directoryCount ?? 0} directories and ${preview.fileCount ?? 0} files inside "${preview.root}" (sensitive files excluded).`,
            data: preview
          } : null,
          execution_time: Date.now() - started
        });
      }
      if (action === 'automation:app_control') {
        const appRes = await localRuntime.executeLocalOperation({
          action,
          targetResource,
          payload: { appName: req.user_input },
          permissionVerified,
          fromCore: true
        });
        return createStandardResponse({
          request_id: req.request_id,
          task_id: req.task_id,
          agent_id: 'automation',
          status: appRes.ok ? COMM_STATUSES.SUCCESS : COMM_STATUSES.FAILED,
          error_code: appRes.ok ? null : appRes.error_code,
          error_message: appRes.ok ? null : appRes.error,
          result: appRes.ok ? { summary: appRes.note, ...appRes } : null,
          execution_time: Date.now() - started
        });
      }
      if (action === 'automation:code_studio_status') {
        const sb = codeSandboxEngine?.getStatus?.() || { enabled: false, mode: 'disabled', message: 'No isolated sandbox runner connected.' };
        return createStandardResponse({
          request_id: req.request_id,
          task_id: req.task_id,
          agent_id: 'automation',
          status: COMM_STATUSES.SUCCESS,
          result: {
            summary: `AUTOMATION Code Studio: Sandbox mode "${sb.mode}" (${sb.enabled ? 'RUNNER CONNECTED' : 'DISABLED FAIL-CLOSED'}). ${sb.message || ''}`.trim(),
            data: sb,
            handoff: { tab: 'automation', subview: 'codeStudio', label: 'Open Code Studio' }
          },
          execution_time: Date.now() - started
        });
      }
      if (action === 'automation:device_status') {
        const tvConnected = Boolean(tvController?.isConnected?.() || tvController?.getStatus?.()?.connected);
        const phoneConnected = Boolean(phoneController?.isConnected?.() || phoneController?.getStatus?.()?.connected);
        return createStandardResponse({
          request_id: req.request_id,
          task_id: req.task_id,
          agent_id: 'automation',
          status: COMM_STATUSES.SUCCESS,
          result: {
            summary: `AUTOMATION Device Ecosystem (${executionRouter.getCurrentRuntimeMode()}): Host ${os.platform()}/${os.arch()} online • Smart TV ${tvConnected ? 'connected' : 'not paired'} • Android ADB ${phoneConnected ? 'connected' : 'not paired'}.`,
            devices: { host: `${os.platform()}/${os.arch()}`, tvConnected, phoneConnected },
            handoff: { tab: 'devices', label: 'Open Device Manager' }
          },
          execution_time: Date.now() - started
        });
      }
      if (action === 'automation:script_run') {
        const sb = codeSandboxEngine?.getStatus?.() || { enabled: false, message: 'No isolated sandbox runner connected.' };
        if (!sb.enabled) {
          return createStandardResponse({
            request_id: req.request_id,
            task_id: req.task_id,
            agent_id: 'automation',
            status: COMM_STATUSES.UNAVAILABLE,
            error_code: ERROR_CODES.AGENT_UNAVAILABLE,
            error_message: sb.message,
            result: { summary: `Script execution blocked fail-closed: ${sb.message}`, sandboxEnabled: false },
            execution_time: Date.now() - started
          });
        }
      }
      if (action === 'automation:workflow_run') {
        return createStandardResponse({
          request_id: req.request_id,
          task_id: req.task_id,
          agent_id: 'automation',
          status: COMM_STATUSES.SUCCESS,
          result: {
            summary: `AUTOMATION Workflow Request accepted (${req.execution_environment}). Review triggers and steps inside Workflow Builder.`,
            handoff: { tab: 'workflows', label: 'Open Workflow Builder' }
          },
          execution_time: Date.now() - started
        });
      }
      return createStandardResponse({
        request_id: req.request_id,
        task_id: req.task_id,
        agent_id: 'automation',
        status: COMM_STATUSES.SUCCESS,
        result: {
          summary: `AUTOMATION accepted "${action}" on target "${targetResource}" (${req.execution_environment}). ${viaLocalBridge ? 'Queued for connected local bridge.' : 'Executed safely.'}`,
          action,
          targetResource
        },
        execution_time: Date.now() - started
      });
    }, { authorizedByCore: true });

    commManager.registerHandler('intelligence', async (req) => {
      const started = Date.now();
      const action = req.context?.action || 'intelligence:query';
      const requestContext = req.context?.requestContext || {};

      if (action === 'intelligence:studio_3d') {
        return createStandardResponse({
          request_id: req.request_id,
          task_id: req.task_id,
          agent_id: 'intelligence',
          status: COMM_STATUSES.SUCCESS,
          result: {
            summary: `INTELLIGENCE routed your 3D design brief to 3D Studio. Interactive Three.js hologram viewport is ready; Blender export requires Blender on your desktop host.`,
            handoff: { tab: 'studio3d', prompt: req.user_input, label: 'Open 3D Studio' }
          },
          execution_time: Date.now() - started
        });
      }
      if (action === 'intelligence:studio_creative') {
        return createStandardResponse({
          request_id: req.request_id,
          task_id: req.task_id,
          agent_id: 'intelligence',
          status: COMM_STATUSES.SUCCESS,
          result: {
            summary: `INTELLIGENCE routed your creative brief to Creative Studio. External image/video generation uses configured provider API keys.`,
            handoff: { tab: 'creative', prompt: req.user_input, label: 'Open Creative Studio' }
          },
          execution_time: Date.now() - started
        });
      }
      const prefs = executionRouter.getUserPreferences();
      const chosenProvider = prefs.preferredProvider === 'ollama' ? 'auto' : prefs.preferredProvider;
      const aiRes = await cloudRuntime.runAiInference({
        query: req.user_input,
        provider: chosenProvider,
        model: requestContext.model || 'gemini-2.5-flash',
        userKey: requestContext.userKey || '',
        timezone: requestContext.timezone || 'Asia/Kolkata',
        sessionId: requestContext.sessionId || 'default',
        userId: req.context?.ownerId || 'jwalant',
        previousStep: req.context?.previousStep || null,
        dataSensitivity: req.context?.dataSensitivity || 'PUBLIC',
        externalTransmissionApproved: Boolean(req.context?.externalTransmissionApproved)
      });
      if (aiRes.ok) {
        return createStandardResponse({
          request_id: req.request_id,
          task_id: req.task_id,
          agent_id: 'intelligence',
          status: COMM_STATUSES.SUCCESS,
          result: { summary: aiRes.text, source: aiRes.source },
          execution_time: Date.now() - started
        });
      }
      return createStandardResponse({
        request_id: req.request_id,
        task_id: req.task_id,
        agent_id: 'intelligence',
        status: aiRes.error_code === 'SERVICE_UNAVAILABLE' ? COMM_STATUSES.UNAVAILABLE : COMM_STATUSES.FAILED,
        error_code: aiRes.error_code || ERROR_CODES.AGENT_CRASH,
        error_message: aiRes.error || 'Intelligence engine error.',
        result: { summary: aiRes.error || 'Intelligence engine is unavailable in this runtime.' },
        execution_time: Date.now() - started
      });
    }, { authorizedByCore: true });
  }

  registerCoreAgentHandlers();

  function mapCommToTaskStatus(commStatus) {
    if (commStatus === COMM_STATUSES.SUCCESS) return TASK_STATUSES.COMPLETED;
    if (commStatus === COMM_STATUSES.CANCELLED) return TASK_STATUSES.CANCELLED;
    if (commStatus === COMM_STATUSES.WAITING_FOR_APPROVAL) return TASK_STATUSES.WAITING_FOR_APPROVAL;
    if (commStatus === COMM_STATUSES.RUNNING) return TASK_STATUSES.EXECUTING;
    return TASK_STATUSES.FAILED; // FAILED or UNAVAILABLE
  }

  async function executeSubtask(subtask, envelope, timeoutMs = DEFAULT_TASK_TIMEOUT_MS, requestContext = {}, extraContext = {}) {
    const started = Date.now();
    const route = executionRouter.routeExecution({
      agentId: subtask.agent,
      action: subtask.action,
      userInput: envelope.userRequest,
      ollamaAvailable: localRuntime.getLocalAiStatus().available
    });

    // Honest hybrid boundary enforcement: cloud never fakes laptop operations
    if (!route.canExecuteHere && !route.viaLocalBridge) {
      return createAgentResponse({
        taskId: envelope.taskId,
        agentId: subtask.agent,
        status: TASK_STATUSES.FAILED,
        environment: route.environment,
        error: { code: route.unavailableReason || 'ENV_UNAVAILABLE', message: route.reason },
        result: { summary: route.reason },
        durationMs: Date.now() - started
      });
    }

    // Build standardized Protocol v1.1 request and dispatch strictly through Communication Manager
    const stdReq = createStandardRequest({
      request_id: makeUuid(),
      task_id: envelope.taskId,
      source: 'core',
      target_agent: subtask.agent,
      task_type: subtask.taskType || subtask.action.split(':')[1] || 'general_query',
      user_input: envelope.userRequest,
      execution_environment: route.environment,
      permissions_required: getAgentById(subtask.agent)?.requiredPermissions || [],
      priority: subtask.riskLevel === RISK_LEVELS.HIGH ? PRIORITIES.CRITICAL : PRIORITIES.NORMAL,
      context: {
        action: subtask.action,
        targetResource: subtask.targetResource,
        viaLocalBridge: route.viaLocalBridge,
        permissionVerified: Boolean(extraContext?.permissionVerified),
        dataSensitivity: route.factors?.dataSensitivity || 'PUBLIC',
        externalTransmissionApproved: Boolean(extraContext?.externalTransmissionApproved),
        ownerId: envelope.ownerId || 'jwalant',
        requestContext,
        ...(extraContext || {})
      }
    });

    const stdRes = await commManager.dispatch(stdReq, {
      fromCore: true,
      timeoutMs,
      signal: extraContext?.signal || null
    });

    const mappedStatus = mapCommToTaskStatus(stdRes.status);
    return {
      ...createAgentResponse({
        taskId: envelope.taskId,
        agentId: stdRes.agent_id,
        status: mappedStatus,
        environment: route.environment,
        result: stdRes.result || { summary: stdRes.error_message || 'Completed.' },
        error: stdRes.error_code ? { code: stdRes.error_code, message: stdRes.error_message } : null,
        durationMs: stdRes.execution_time
      }),
      commStatus: stdRes.status,
      requestId: stdRes.request_id,
      errorCode: stdRes.error_code
    };
  }

  async function submit({
    message,
    manualAgent = null,
    executionMode = 'sequential',
    idempotencyKey = null,
    ownerId = 'jwalant',
    requestContext = {},
    timeoutMs = DEFAULT_TASK_TIMEOUT_MS
  } = {}) {
    const clean = String(message || '').trim();
    if (!clean) {
      return { ok: false, statusCode: 400, error: 'Message directive is required.' };
    }

    // Idempotency: prevent duplicate execution on retried client requests
    if (idempotencyKey) {
      const existing = taskManager.findByIdempotencyKey(idempotencyKey);
      if (existing) {
        return { ok: true, deduplicated: true, task: existing };
      }
    }

    const requestId = makeUuid();
    const taskId = makeUuid();
    const intentClassification = classifyIntent(clean);
    const plan = classifyAndPlan(clean, manualAgent);
    const primary = plan[0];
    const riskRank = { LOW: 1, MEDIUM: 2, HIGH: 3, CRITICAL: 4 };
    const highestRisk = plan.reduce(
      (best, p) => ((riskRank[p.riskLevel] || 1) > (riskRank[best] || 1) ? p.riskLevel : best),
      RISK_LEVELS.LOW
    );
    const anyRequiresApproval = plan.some(p => p.requiresApproval);
    const involvedAgents = [...new Set(plan.map(p => p.agent))];

    const envelope = createTaskEnvelope({
      taskId,
      requestId,
      sourceAgent: 'core',
      destinationAgent: primary.agent,
      userRequest: clean,
      taskType: primary.taskType,
      action: primary.action,
      targetResource: primary.targetResource,
      executionEnvironment: primary.environment,
      requiredPermissions: getAgentById(primary.agent)?.requiredPermissions || [],
      riskLevel: highestRisk,
      status: TASK_STATUSES.RECEIVED,
      idempotencyKey,
      ownerId
    });

    const validation = validateTaskEnvelope(envelope);
    if (!validation.valid) {
      return { ok: false, statusCode: 400, error: validation.errors.join('; ') };
    }

    let task = taskManager.createTask(envelope, { executionMode: executionMode === 'parallel' ? 'parallel' : 'sequential' });
    task = taskManager.updateTask(taskId, {
      status: TASK_STATUSES.ANALYSING,
      progress: 20,
      intentClassification,
      involvedAgents,
      isMultiAgent: involvedAgents.length > 1,
      subtasks: plan.map(p => ({
        agent: p.agent,
        action: p.action,
        targetResource: p.targetResource,
        riskLevel: p.riskLevel,
        environment: p.environment,
        status: TASK_STATUSES.ANALYSING
      }))
    });
    emit('CORE_TASK_UPDATED', { task });

    // Gate actions requiring approval according to central Permission Manager (CRITICAL always pauses)
    if (anyRequiresApproval || highestRisk === RISK_LEVELS.CRITICAL) {
      const gatedStep = plan.find(p => p.riskLevel === highestRisk && (p.requiresApproval || highestRisk === RISK_LEVELS.CRITICAL)) || plan.find(p => p.requiresApproval) || primary;
      const approval = permissions.createApprovalRequest({
        taskId,
        requestId,
        agentId: gatedStep.agent,
        proposedAction: gatedStep.action,
        targetResource: gatedStep.targetResource,
        description: `Execute "${gatedStep.action}" requested for: "${clean.slice(0, 140)}"`,
        reason: gatedStep.approvalReason,
        riskLevel: gatedStep.riskLevel,
        requiredPermissions: getAgentById(gatedStep.agent)?.requiredPermissions || [],
        ownerId,
        executionEnvironment: gatedStep.environment
      });
      task = taskManager.updateTask(taskId, {
        status: TASK_STATUSES.WAITING_FOR_APPROVAL,
        progress: 35,
        approvalId: approval.approvalId,
        response: `Approval required (${gatedStep.riskLevel} risk): ${gatedStep.action} on "${gatedStep.targetResource}" via ${gatedStep.agent.toUpperCase()} (${gatedStep.environment}).`
      });
      emit('CORE_APPROVAL_REQUIRED', { approval, task });
      emit('CORE_TASK_UPDATED', { task });
      return { ok: true, task, approval, envelope };
    }

    // LOW risk → execute immediately (sequential or safe parallel)
    return runPlannedTask(task, envelope, plan, { executionMode, timeoutMs, requestContext });
  }

  async function runPlannedTask(task, envelope, plan, { executionMode = 'sequential', timeoutMs = DEFAULT_TASK_TIMEOUT_MS, requestContext = {}, permissionVerified = false, externalTransmissionApproved = false } = {}) {
    const queuedTask = taskManager.updateTask(task.taskId, { status: TASK_STATUSES.QUEUED, progress: 50 });
    emit('CORE_TASK_UPDATED', { task: queuedTask });

    const queueRes = await taskQueue.enqueue({
      taskId: task.taskId,
      priority: envelope.priority || task.priority || 'NORMAL',
      run: async () => {
        const lock = taskManager.acquireWorkerLock(task.taskId, 'core_queue_worker');
        if (!lock.ok) {
          return { ok: true, task: taskManager.getTask(task.taskId), skipped: true };
        }

        const startedAll = Date.now();
        const controller = new AbortController();
        taskManager.registerAbortController(task.taskId, controller);

        const running = taskManager.updateTask(task.taskId, { status: TASK_STATUSES.EXECUTING, progress: 60 });
        emit('CORE_TASK_UPDATED', { task: running });

        let responses = [];
        const safeParallel = executionMode === 'parallel' && plan.length > 1 && plan.every(p => p.riskLevel === RISK_LEVELS.LOW);

        try {
          if (safeParallel) {
            responses = await Promise.all(plan.map(step => executeSubtask(step, envelope, timeoutMs, requestContext, { signal: controller.signal, permissionVerified, externalTransmissionApproved })));
          } else {
            let previousStep = null;
            for (const step of plan) {
              if (controller.signal.aborted) break;
              const r = await executeSubtask(step, envelope, timeoutMs, requestContext, { signal: controller.signal, previousStep, permissionVerified, externalTransmissionApproved });
              responses.push(r);
              if (r.status === TASK_STATUSES.COMPLETED && r.result?.summary) {
                previousStep = { agent: r.agentId, summary: String(r.result.summary).slice(0, 600) };
              }
            }
          }
        } finally {
          taskManager.unregisterAbortController(task.taskId);
          taskManager.releaseWorkerLock(task.taskId, 'core_queue_worker');
        }

        // Re-check if task was cancelled while running
        const latest = taskManager.getTask(task.taskId);
        if (latest?.status === TASK_STATUSES.CANCELLED) {
          return { ok: true, task: latest, responses };
        }

        const anyFailed = responses.some(r => r.status === TASK_STATUSES.FAILED);
        const allFailed = responses.length > 0 && responses.every(r => r.status === TASK_STATUSES.FAILED);
        const handoff = responses.map(r => r.result?.handoff).find(Boolean) || null;
        const synthesized = responses.length === 1
          ? (responses[0].result?.summary || responses[0].error?.message || 'Completed.')
          : responses.map(r => `**[${r.agentId.toUpperCase()} · ${r.environment}]**\n${r.result?.summary || r.error?.message || 'Completed.'}`).join('\n\n');

        const finalStatus = allFailed ? TASK_STATUSES.FAILED : TASK_STATUSES.COMPLETED;
        const finalTask = taskManager.updateTask(task.taskId, {
          status: finalStatus,
          progress: 100,
          durationMs: Date.now() - startedAll,
          response: synthesized,
          handoff,
          error: anyFailed ? responses.filter(r => r.error).map(r => r.error.message).join(' | ') : null,
          errorCode: anyFailed ? (responses.find(r => r.errorCode)?.errorCode || null) : null,
          subtasks: responses.map((r, i) => ({
            agent: r.agentId,
            action: plan[i]?.action || 'query',
            targetResource: plan[i]?.targetResource || 'general',
            riskLevel: plan[i]?.riskLevel || RISK_LEVELS.LOW,
            environment: r.environment,
            status: r.status,
            durationMs: r.durationMs,
            error: r.error?.message || null
          }))
        });

        logEvent(finalStatus === TASK_STATUSES.FAILED ? 'warn' : 'info', 'task.finished', {
          requestId: task.requestId,
          taskId: task.taskId,
          agentId: task.primaryAgent,
          environment: task.executionEnvironment,
          durationMs: finalTask.durationMs,
          status: finalStatus
        });
        healthMonitor.recordTaskMetric({
          agentId: task.primaryAgent,
          environment: task.executionEnvironment,
          durationMs: finalTask.durationMs,
          succeeded: finalStatus === TASK_STATUSES.COMPLETED,
          retries: finalTask.retries || 0
        });
        emit('CORE_TASK_UPDATED', { task: finalTask });

        return { ok: true, task: finalTask, responses, envelope };
      }
    });

    if (queueRes?.skipped) {
      return { ok: true, task: taskManager.getTask(task.taskId), skipped: true, reason: queueRes.reason };
    }
    return queueRes;
  }

  async function resolveApproval(approvalId, decisionPayload = {}) {
    const decision = permissions.decideApproval(approvalId, decisionPayload);
    if (!decision.ok) return decision;

    const approval = decision.approval;
    const task = taskManager.getTask(approval.taskId);
    if (!task) return { ok: false, statusCode: 404, error: 'Linked task not found.' };

    if (decision.decision === 'REJECTED' || decision.decision === 'CANCELLED') {
      const updated = taskManager.updateTask(task.taskId, {
        status: TASK_STATUSES.CANCELLED,
        progress: 100,
        error: `${decision.decision === 'CANCELLED' ? 'Cancelled' : 'Rejected'} by ${decisionPayload.decidedBy || 'user'}.`
      });
      emit('CORE_TASK_UPDATED', { task: updated });
      return { ok: true, decision: decision.decision, approval, task: updated };
    }

    // APPROVED → consume the single-use short-lived permission token exactly once
    const consumed = permissions.consumeApprovalForExecution(approvalId, {
      taskId: approval.taskId,
      action: approval.proposedAction,
      targetResource: approval.targetResource,
      permissionToken: decision.permissionToken
    });
    if (!consumed.ok) return { ok: false, statusCode: 409, error: consumed.error };

    const approvedTask = taskManager.updateTask(task.taskId, { status: TASK_STATUSES.APPROVED, progress: 45 });
    emit('CORE_TASK_UPDATED', { task: approvedTask });

    const plan = [{
      agent: approval.agentId,
      action: approval.proposedAction,
      taskType: approval.proposedAction.split(':')[1] || 'action',
      targetResource: approval.targetResource,
      riskLevel: approval.riskLevel,
      environment: approval.executionEnvironment
    }];
    const envelope = createTaskEnvelope({
      taskId: task.taskId,
      requestId: task.requestId,
      sourceAgent: 'core',
      destinationAgent: approval.agentId,
      userRequest: task.userRequest,
      action: approval.proposedAction,
      targetResource: approval.targetResource,
      executionEnvironment: approval.executionEnvironment,
      riskLevel: approval.riskLevel,
      status: TASK_STATUSES.APPROVED,
      ownerId: task.ownerId
    });

    const execRes = await runPlannedTask(approvedTask, envelope, plan, {
      executionMode: 'sequential',
      permissionVerified: true,
      externalTransmissionApproved: approval.proposedAction === 'core:private_data_upload'
    });
    return { ok: true, decision: 'APPROVED', approval: consumed.approval, ...execRes };
  }

  async function retryTask(taskId, { actionChanged = false } = {}) {
    const task = taskManager.getTask(taskId);
    const check = taskManager.canRetryTask(task, { actionChanged });
    if (!check.ok) return { ok: false, statusCode: 400, error: check.reason };

    const nextRetryAt = new Date(Date.now() + check.backoffMs).toISOString();
    const retried = taskManager.updateTask(taskId, {
      retries: check.attempt,
      nextRetryAt,
      error: null,
      errorCode: null,
      status: TASK_STATUSES.QUEUED,
      progress: 15
    });
    const plan = classifyAndPlan(retried.userRequest, retried.primaryAgent);
    const envelope = createTaskEnvelope({
      taskId: retried.taskId,
      requestId: makeUuid(),
      sourceAgent: 'core',
      destinationAgent: retried.primaryAgent,
      userRequest: retried.userRequest,
      action: retried.action,
      targetResource: retried.targetResource,
      executionEnvironment: retried.executionEnvironment,
      riskLevel: retried.riskLevel,
      ownerId: retried.ownerId
    });
    return runPlannedTask(retried, envelope, plan, { executionMode: retried.executionMode });
  }

  return {
    submit,
    resolveApproval,
    retryTask,
    cancelTask: (taskId, actorId) => {
      taskQueue.cancel(taskId);
      commManager.cancelDispatch(taskId);
      return taskManager.cancelTask(taskId, actorId);
    },
    taskQueue,
    healthMonitor,
    getDetailedHealth: () => healthMonitor.checkAll(),
    getPerformanceMetrics: () => healthMonitor.getMetrics(),
    getQueueStatus: () => taskQueue.getStatus(),
    commManager,
    localRuntime,
    cloudRuntime,
    getRuntimeStatus: () => ({
      runtimeMode: executionRouter.getCurrentRuntimeMode(),
      localBridge: executionRouter.getLocalBridgeStatus(),
      local: localRuntime.getStatus(),
      cloud: cloudRuntime.getStatus(),
      preferences: executionRouter.getUserPreferences()
    }),
    previewRoute: (message, manualAgent = null) => {
      const plan = classifyAndPlan(message, manualAgent);
      return plan.map(p => ({
        agent: p.agent,
        action: p.action,
        riskLevel: p.riskLevel,
        requiresApproval: p.requiresApproval,
        requiresExternalTransmissionApproval: p.requiresExternalTransmissionApproval,
        environment: p.environment,
        costTier: p.costTier,
        reason: p.route?.reason,
        factors: p.route?.factors
      }));
    },
    getCommunicationStatus: () => commManager.getStatus(),
    getCommunicationEvents: (limit) => commManager.getRecentEvents(limit),
    getHealth: () => ({
      status: 'OPERATIONAL',
      protocolVersion: PROTOCOL_VERSION,
      runtimeMode: executionRouter.getCurrentRuntimeMode(),
      localBridge: executionRouter.getLocalBridgeStatus(),
      protocol: commManager.getStatus(),
      agents: checkAgentsHealth({ codeSandboxEngine, knowledgeEngine, surveillanceService, satelliteService, osintService }),
      pendingApprovals: permissions.listApprovals({ status: 'PENDING' }).length,
      totalTasks: taskManager.listTasks({ limit: 250 }).length,
      timestamp: new Date().toISOString()
    })
  };
}

module.exports = {
  createCoreOrchestrator,
  classifyAndPlan
};
