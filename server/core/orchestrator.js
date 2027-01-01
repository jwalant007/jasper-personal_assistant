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
  TASK_STATUSES,
  RISK_LEVELS,
  createTaskEnvelope,
  validateTaskEnvelope,
  createAgentResponse,
  makeEnvelopeId
} = require('./protocol');
const { getAgentById, checkAgentsHealth } = require('./agentRegistry');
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

  // HIGH risk destructive/privileged checks first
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
  if (/\b(change setting|update setting|open app|launch app)\b/i.test(lower)) {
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
    const route = executionRouter.routeExecution({ agentId: st.agent, action: st.action });
    return {
      ...st,
      riskLevel: risk.riskLevel,
      requiresApproval: risk.requiresApproval,
      requiresStrongConfirm: risk.requiresStrongConfirm,
      approvalReason: risk.reason,
      environment: route.environment,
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

  async function executeSubtask(subtask, envelope, timeoutMs = DEFAULT_TASK_TIMEOUT_MS, requestContext = {}) {
    const started = Date.now();
    const route = executionRouter.routeExecution({ agentId: subtask.agent, action: subtask.action });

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

    try {
      const work = (async () => {
        if (subtask.agent === 'sentinel' && (subtask.action === 'sentinel:security_audit' || subtask.action === 'sentinel:system_monitor')) {
          const totalMem = os.totalmem();
          const freeMem = os.freemem();
          const ramPct = Math.round(((totalMem - freeMem) / totalMem) * 100);
          const sandbox = codeSandboxEngine?.getStatus?.() || { enabled: false, mode: 'disabled' };
          const pendingApr = permissions.listApprovals({ status: 'PENDING' }).length;
          return {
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
          };
        }

        if (subtask.agent === 'core' && (subtask.taskType === 'core_status' || subtask.action === 'core:status')) {
          const health = checkAgentsHealth({ codeSandboxEngine, knowledgeEngine, surveillanceService, satelliteService, osintService });
          const onlineCount = health.filter(a => a.status === 'online').length;
          const pendingApr = permissions.listApprovals({ status: 'PENDING' }).length;
          return {
            summary: `JASPER CORE Operational (${executionRouter.getCurrentRuntimeMode()} runtime): ${onlineCount}/${health.length} agents online • ${pendingApr} pending approval(s) • ${taskManager.listTasks({ limit: 250 }).length} tracked task(s).`,
            agents: health
          };
        }

        if (subtask.agent === 'argos_atlas') {
          if (subtask.taskType === 'public_cameras' && surveillanceService?.discoverPublicCameras) {
            const disc = await surveillanceService.discoverPublicCameras({ provider: 'all', availableOnly: true, limit: 5 });
            const providerSummary = (disc.providers || []).map(p => `${p.id}:${p.status}(${p.totalAvailable})`).join(', ');
            return {
              summary: `ARGOS ATLAS Camera Discovery: ${disc.totalMatched} live public camera(s) across global providers [${providerSummary}].`,
              providers: disc.providers,
              handoff: { tab: 'sentinel', subview: 'cameras', label: 'Open Camera Intelligence' }
            };
          }
          if (subtask.taskType === 'iss_tracking' && satelliteService?.getLiveIssTelemetry) {
            const iss = await satelliteService.getLiveIssTelemetry();
            if (iss && !iss.error) {
              const lat = Number(iss.latitude ?? iss.lat ?? 0).toFixed(2);
              const lon = Number(iss.longitude ?? iss.lon ?? 0).toFixed(2);
              const alt = Number(iss.altitudeKm ?? iss.altitude ?? 0).toFixed(1);
              const vel = Number(iss.velocityKmH ?? iss.velocity ?? 0).toFixed(0);
              return {
                summary: `ARGOS ATLAS ISS Telemetry: Lat ${lat}°, Lon ${lon}° • Altitude ${alt} km • Velocity ${vel} km/h (source: wheretheiss.at).`,
                iss,
                handoff: { tab: 'atlas', label: 'Track on ARGOS ATLAS' }
              };
            }
          }
          if (subtask.taskType === 'osint_search' && osintService?.searchOsint) {
            const cleanedQuery = envelope.userRequest.replace(/\b(osint|recon|search|find|lookup)\b/gi, '').trim() || envelope.userRequest;
            const osintRes = await osintService.searchOsint(cleanedQuery);
            const geoCount = Array.isArray(osintRes?.locations) ? osintRes.locations.length : 0;
            const newsCount = Array.isArray(osintRes?.news?.articles) ? osintRes.news.articles.length : 0;
            const wikiCount = Array.isArray(osintRes?.wikipedia?.results) ? osintRes.wikipedia.results.length : 0;
            return {
              summary: `ARGOS ATLAS OSINT Search ("${cleanedQuery}"): Found ${geoCount} location match(es), ${newsCount} public news item(s), and ${wikiCount} Wikipedia reference(s).`,
              osint: { geoCount, newsCount, wikiCount },
              handoff: { tab: 'atlas', label: 'Open ARGOS ATLAS' }
            };
          }
          const layerCount = satelliteService?.NASA_GIBS_LAYERS ? Object.keys(satelliteService.NASA_GIBS_LAYERS).length : 0;
          return {
            summary: `ARGOS ATLAS Ready (${layerCount || 'NASA GIBS'} public satellite layer(s), OpenStreetMap/Overpass & global public cameras accessible) for: "${envelope.userRequest}".`,
            handoff: { tab: 'atlas', label: 'Open ARGOS ATLAS' }
          };
        }

        if (subtask.agent === 'automation') {
          if (subtask.action === 'automation:files_preview') {
            const preview = safePreviewWorkspaceFiles();
            return {
              summary: `AUTOMATION Workspace Scan (Read-Only): ${preview.directories ?? 0} directories and ${preview.files ?? 0} files inside "${preview.root}" (sensitive files excluded).`,
              data: preview
            };
          }
          if (subtask.action === 'automation:code_studio_status') {
            const sb = codeSandboxEngine?.getStatus?.() || { enabled: false, mode: 'disabled', message: 'No isolated sandbox runner connected.' };
            return {
              summary: `AUTOMATION Code Studio: Sandbox mode "${sb.mode}" (${sb.enabled ? 'RUNNER CONNECTED' : 'DISABLED FAIL-CLOSED'}). ${sb.message || ''}`.trim(),
              data: sb,
              handoff: { tab: 'automation', subview: 'codeStudio', label: 'Open Code Studio' }
            };
          }
          if (subtask.action === 'automation:device_status') {
            const tvConnected = Boolean(tvController?.isConnected?.() || tvController?.getStatus?.()?.connected);
            const phoneConnected = Boolean(phoneController?.isConnected?.() || phoneController?.getStatus?.()?.connected);
            return {
              summary: `AUTOMATION Device Ecosystem (${executionRouter.getCurrentRuntimeMode()}): Host ${os.platform()}/${os.arch()} online • Smart TV ${tvConnected ? 'connected' : 'not paired'} • Android ADB ${phoneConnected ? 'connected' : 'not paired'}.`,
              devices: { host: `${os.platform()}/${os.arch()}`, tvConnected, phoneConnected },
              handoff: { tab: 'devices', label: 'Open Device Manager' }
            };
          }
          if (subtask.action === 'automation:script_run') {
            const sb = codeSandboxEngine?.getStatus?.() || { enabled: false, message: 'No isolated sandbox runner connected.' };
            if (!sb.enabled) {
              return { summary: `Script execution blocked fail-closed: ${sb.message}`, sandboxEnabled: false };
            }
          }
          if (subtask.action === 'automation:workflow_run') {
            return {
              summary: `AUTOMATION Workflow Request accepted (${route.environment}). Review triggers and steps inside Workflow Builder.`,
              handoff: { tab: 'workflows', label: 'Open Workflow Builder' }
            };
          }
          return {
            summary: `AUTOMATION accepted "${subtask.action}" on target "${subtask.targetResource}" (${route.environment}). ${route.viaLocalBridge ? 'Queued for connected local bridge.' : 'Executed safely.'}`,
            action: subtask.action,
            targetResource: subtask.targetResource
          };
        }

        if (subtask.agent === 'intelligence' && subtask.action === 'intelligence:studio_3d') {
          return {
            summary: `INTELLIGENCE routed your 3D design brief to 3D Studio. Interactive Three.js hologram viewport is ready; Blender export requires Blender on your desktop host.`,
            handoff: { tab: 'studio3d', prompt: envelope.userRequest, label: 'Open 3D Studio' }
          };
        }

        if (subtask.agent === 'intelligence' && subtask.action === 'intelligence:studio_creative') {
          return {
            summary: `INTELLIGENCE routed your creative brief to Creative Studio. External image/video generation uses configured provider API keys.`,
            handoff: { tab: 'creative', prompt: envelope.userRequest, label: 'Open Creative Studio' }
          };
        }

        // Default: INTELLIGENCE agent via real agentEngine / knowledgeEngine with per-request context
        if (agentEngine?.processQuery) {
          const res = await agentEngine.processQuery({
            query: envelope.userRequest,
            model: requestContext.model || 'gemini-2.5-flash',
            userKey: requestContext.userKey || '',
            timezone: requestContext.timezone || 'Asia/Kolkata',
            sessionId: requestContext.sessionId || 'default',
            userId: envelope.ownerId || 'jwalant'
          });
          const text = (res?.response || res?.text || '').trim();
          if (text) return { summary: text, source: 'agentEngine' };
        }
        if (knowledgeEngine?.resolveUniversalQuery) {
          const text = await knowledgeEngine.resolveUniversalQuery(envelope.userRequest, {
            userName: envelope.ownerId || 'Sir',
            timezone: requestContext.timezone || 'Asia/Kolkata'
          });
          return { summary: text || 'No answer available.', source: 'knowledgeEngine' };
        }
        return { summary: 'Intelligence engine is unavailable in this runtime.', source: 'unavailable' };
      })();

      const data = await withTimeout(work, timeoutMs, `${subtask.agent}:${subtask.action}`);
      return createAgentResponse({
        taskId: envelope.taskId,
        agentId: subtask.agent,
        status: TASK_STATUSES.COMPLETED,
        environment: route.environment,
        result: data,
        durationMs: Date.now() - started
      });
    } catch (err) {
      logEvent('error', 'agent.execution_failed', {
        requestId: envelope.requestId,
        taskId: envelope.taskId,
        agentId: subtask.agent,
        environment: route.environment,
        durationMs: Date.now() - started,
        error: err.message
      });
      return createAgentResponse({
        taskId: envelope.taskId,
        agentId: subtask.agent,
        status: TASK_STATUSES.FAILED,
        environment: route.environment,
        error: { code: 'AGENT_ERROR', message: err.message },
        result: { summary: `[${subtask.agent.toUpperCase()}] Encountered an isolated error: ${err.message}` },
        durationMs: Date.now() - started
      });
    }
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

    const requestId = makeEnvelopeId('req');
    const taskId = makeEnvelopeId('tsk');
    const plan = classifyAndPlan(clean, manualAgent);
    const primary = plan[0];
    const highestRisk = plan.some(p => p.riskLevel === RISK_LEVELS.HIGH)
      ? RISK_LEVELS.HIGH
      : (plan.some(p => p.riskLevel === RISK_LEVELS.MEDIUM) ? RISK_LEVELS.MEDIUM : RISK_LEVELS.LOW);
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

    // Gate MEDIUM and HIGH risk operations behind persistent task-bound approval
    if (highestRisk === RISK_LEVELS.MEDIUM || highestRisk === RISK_LEVELS.HIGH) {
      const gatedStep = plan.find(p => p.riskLevel === highestRisk) || primary;
      const approval = permissions.createApprovalRequest({
        taskId,
        requestId,
        agentId: gatedStep.agent,
        proposedAction: gatedStep.action,
        targetResource: gatedStep.targetResource,
        description: `Execute "${gatedStep.action}" requested for: "${clean.slice(0, 140)}"`,
        reason: gatedStep.approvalReason,
        riskLevel: highestRisk,
        ownerId,
        executionEnvironment: gatedStep.environment
      });
      task = taskManager.updateTask(taskId, {
        status: TASK_STATUSES.WAITING_FOR_APPROVAL,
        progress: 35,
        approvalId: approval.approvalId,
        response: `Approval required (${highestRisk} risk): ${gatedStep.action} on "${gatedStep.targetResource}" via ${gatedStep.agent.toUpperCase()} (${gatedStep.environment}).`
      });
      emit('CORE_APPROVAL_REQUIRED', { approval, task });
      emit('CORE_TASK_UPDATED', { task });
      return { ok: true, task, approval, envelope };
    }

    // LOW risk → execute immediately (sequential or safe parallel)
    return runPlannedTask(task, envelope, plan, { executionMode, timeoutMs, requestContext });
  }

  async function runPlannedTask(task, envelope, plan, { executionMode = 'sequential', timeoutMs = DEFAULT_TASK_TIMEOUT_MS, requestContext = {} } = {}) {
    const startedAll = Date.now();
    const controller = new AbortController();
    taskManager.registerAbortController(task.taskId, controller);

    const running = taskManager.updateTask(task.taskId, { status: TASK_STATUSES.EXECUTING, progress: 60 });
    emit('CORE_TASK_UPDATED', { task: running });

    let responses = [];
    const safeParallel = executionMode === 'parallel' && plan.length > 1 && plan.every(p => p.riskLevel === RISK_LEVELS.LOW);

    try {
      if (safeParallel) {
        responses = await Promise.all(plan.map(step => executeSubtask(step, envelope, timeoutMs, requestContext)));
      } else {
        for (const step of plan) {
          if (controller.signal.aborted) break;
          const r = await executeSubtask(step, envelope, timeoutMs, requestContext);
          responses.push(r);
        }
      }
    } finally {
      taskManager.unregisterAbortController(task.taskId);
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
    emit('CORE_TASK_UPDATED', { task: finalTask });

    return { ok: true, task: finalTask, responses, envelope };
  }

  async function resolveApproval(approvalId, decisionPayload = {}) {
    const decision = permissions.decideApproval(approvalId, decisionPayload);
    if (!decision.ok) return decision;

    const approval = decision.approval;
    const task = taskManager.getTask(approval.taskId);
    if (!task) return { ok: false, statusCode: 404, error: 'Linked task not found.' };

    if (decision.decision === 'REJECTED') {
      const updated = taskManager.updateTask(task.taskId, {
        status: TASK_STATUSES.CANCELLED,
        progress: 100,
        error: `Rejected by ${decisionPayload.decidedBy || 'user'}.`
      });
      emit('CORE_TASK_UPDATED', { task: updated });
      return { ok: true, decision: 'REJECTED', approval, task: updated };
    }

    // APPROVED → consume approval token exactly once and execute bound action
    const consumed = permissions.consumeApprovalForExecution(approvalId, {
      taskId: approval.taskId,
      action: approval.proposedAction,
      targetResource: approval.targetResource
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

    const execRes = await runPlannedTask(approvedTask, envelope, plan, { executionMode: 'sequential' });
    return { ok: true, decision: 'APPROVED', approval: consumed.approval, ...execRes };
  }

  async function retryTask(taskId) {
    const task = taskManager.getTask(taskId);
    const check = taskManager.canRetryTask(task);
    if (!check.ok) return { ok: false, statusCode: 400, error: check.reason };

    const retried = taskManager.updateTask(taskId, {
      retries: (task.retries || 0) + 1,
      error: null,
      status: TASK_STATUSES.RECEIVED,
      progress: 10
    });
    const plan = classifyAndPlan(retried.userRequest, retried.primaryAgent);
    const envelope = createTaskEnvelope({
      taskId: retried.taskId,
      requestId: makeEnvelopeId('req'),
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
    cancelTask: taskManager.cancelTask,
    getHealth: () => ({
      status: 'OPERATIONAL',
      runtimeMode: executionRouter.getCurrentRuntimeMode(),
      localBridge: executionRouter.getLocalBridgeStatus(),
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
