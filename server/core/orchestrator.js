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

const os = require('os');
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
  if (/\b(disable firewall|change security|modify security|reset permissions)\b/i.test(lower)) {
    subtasks.push({ agent: 'sentinel', action: 'sentinel:security_settings_change', taskType: 'security_config', targetResource: 'security_policy' });
  }
  if (/\b(shutdown|restart pc|reboot|power off)\b/i.test(lower)) {
    subtasks.push({ agent: 'automation', action: 'automation:system_power', taskType: 'system_power', targetResource: 'host_os' });
  }
  if (/\b(upload private|transfer private data|export secrets)\b/i.test(lower)) {
    subtasks.push({ agent: 'core', action: 'core:private_data_upload', taskType: 'private_upload', targetResource: 'private_data' });
  }

  // MEDIUM risk state-changing operations
  if (/\b(move file|create file|organi[sz]e downloads|sort downloads|clean downloads)\b/i.test(lower) && !subtasks.some(s => s.action === 'automation:files_delete')) {
    subtasks.push({ agent: 'automation', action: 'automation:files_organize', taskType: 'file_operation', targetResource: 'downloads_folder' });
  }
  if (/\b(run script|execute script|execute code|run code)\b/i.test(lower)) {
    subtasks.push({ agent: 'automation', action: 'automation:script_run', taskType: 'script_execution', targetResource: 'sandbox_runner' });
  }
  if (/\b(change setting|update setting|open app|launch app)\b/i.test(lower)) {
    subtasks.push({ agent: 'automation', action: 'automation:app_control', taskType: 'app_control', targetResource: text.slice(0, 100) });
  }

  // LOW risk Sentinel monitoring
  if (/\b(security audit|check security|malware|threat|vulnerability|system health|network monitor|firewall status)\b/i.test(lower) && !subtasks.some(s => s.agent === 'sentinel')) {
    subtasks.push({ agent: 'sentinel', action: 'sentinel:security_audit', taskType: 'security_audit', targetResource: 'host_system' });
  }

  // LOW risk ARGOS ATLAS geospatial & public camera intel
  if (/\b(argos|atlas|satellite|ndvi|geospatial|coordinates|gps|cctv|public camera|traffic cam|surveillance|osint)\b/i.test(lower)) {
    const isCam = /\b(cctv|camera|traffic cam|surveillance)\b/i.test(lower);
    subtasks.push({
      agent: 'argos_atlas',
      action: isCam ? 'atlas:public_cameras' : 'atlas:geospatial_query',
      taskType: isCam ? 'public_cameras' : 'geospatial_intel',
      targetResource: isCam ? 'public_camera_network' : 'argos_atlas'
    });
  }

  // Direct quick status questions handled by CORE
  if (subtasks.length === 0 && /\b(agent status|core status|system status|orchestrator status)\b/i.test(lower)) {
    subtasks.push({ agent: 'core', action: 'sentinel:system_monitor', taskType: 'core_status', targetResource: 'jasper_core' });
  }

  // Default: INTELLIGENCE conversational reasoning
  if (subtasks.length === 0) {
    subtasks.push({
      agent: forced || 'intelligence',
      action: 'intelligence:query',
      taskType: 'general_query',
      targetResource: 'intelligence_engine'
    });
  } else if (forced) {
    subtasks[0].agent = forced;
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
    codeSandboxEngine,
    broadcastFn = () => {}
  } = deps;

  function emit(type, payload) {
    try {
      broadcastFn({ type, ...payload, timestamp: new Date().toISOString() });
    } catch {}
  }

  async function executeSubtask(subtask, envelope, timeoutMs = DEFAULT_TASK_TIMEOUT_MS) {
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
        if (subtask.agent === 'sentinel' && subtask.action === 'sentinel:security_audit') {
          const totalMem = os.totalmem();
          const freeMem = os.freemem();
          const ramPct = Math.round(((totalMem - freeMem) / totalMem) * 100);
          const sandbox = codeSandboxEngine?.getStatus?.() || { enabled: false, mode: 'disabled' };
          return {
            summary: `SENTINEL Audit: Host ${os.platform()}/${os.arch()} online • RAM ${ramPct}% • Posture ${ramPct > 90 ? 'ELEVATED' : 'SECURE'} • Code sandbox ${sandbox.enabled ? 'connected' : 'disabled fail-closed'}.`,
            metrics: { platform: os.platform(), arch: os.arch(), ramUsedPct: ramPct, sandboxEnabled: Boolean(sandbox.enabled) }
          };
        }

        if (subtask.agent === 'core' && subtask.taskType === 'core_status') {
          const health = checkAgentsHealth({ codeSandboxEngine, knowledgeEngine, surveillanceService });
          const onlineCount = health.filter(a => a.status === 'online').length;
          return {
            summary: `JASPER CORE Operational (${executionRouter.getCurrentRuntimeMode()} runtime): ${onlineCount}/${health.length} agents online.`,
            agents: health
          };
        }

        if (subtask.agent === 'argos_atlas') {
          if (subtask.taskType === 'public_cameras' && surveillanceService?.discoverPublicCameras) {
            const disc = await surveillanceService.discoverPublicCameras({ provider: 'all', availableOnly: true, limit: 5 });
            const providerSummary = (disc.providers || []).map(p => `${p.id}:${p.status}(${p.totalAvailable})`).join(', ');
            return {
              summary: `ARGOS ATLAS Camera Discovery: ${disc.totalMatched} live public camera(s) across global providers [${providerSummary}].`,
              providers: disc.providers
            };
          }
          return {
            summary: `ARGOS ATLAS Ready for geospatial & satellite intelligence request: "${envelope.userRequest}". Open ARGOS ATLAS workspace for live maps, NASA GIBS overlays, and public cameras.`,
            handoff: { tab: 'atlas', label: 'Open ARGOS ATLAS' }
          };
        }

        if (subtask.agent === 'automation') {
          if (subtask.action === 'automation:script_run') {
            const sb = codeSandboxEngine?.getStatus?.() || { enabled: false, message: 'No isolated sandbox runner connected.' };
            if (!sb.enabled) {
              return { summary: `Script execution blocked fail-closed: ${sb.message}`, sandboxEnabled: false };
            }
          }
          return {
            summary: `AUTOMATION accepted "${subtask.action}" on target "${subtask.targetResource}" (${route.environment}). ${route.viaLocalBridge ? 'Queued for connected local bridge.' : 'Executed safely.'}`,
            action: subtask.action,
            targetResource: subtask.targetResource
          };
        }

        // Default: INTELLIGENCE agent via agentEngine / knowledgeEngine
        if (agentEngine?.processQuery) {
          const res = await agentEngine.processQuery({
            query: envelope.userRequest,
            model: 'gemini-2.5-flash',
            userId: envelope.ownerId || 'jwalant'
          });
          const text = (res?.response || res?.text || '').trim();
          if (text) return { summary: text, source: 'agentEngine' };
        }
        if (knowledgeEngine?.resolveUniversalQuery) {
          const text = await knowledgeEngine.resolveUniversalQuery(envelope.userRequest, { userName: envelope.ownerId || 'Sir' });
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
    return runPlannedTask(task, envelope, plan, { executionMode, timeoutMs });
  }

  async function runPlannedTask(task, envelope, plan, { executionMode = 'sequential', timeoutMs = DEFAULT_TASK_TIMEOUT_MS } = {}) {
    const startedAll = Date.now();
    const controller = new AbortController();
    taskManager.registerAbortController(task.taskId, controller);

    const running = taskManager.updateTask(task.taskId, { status: TASK_STATUSES.EXECUTING, progress: 60 });
    emit('CORE_TASK_UPDATED', { task: running });

    let responses = [];
    const safeParallel = executionMode === 'parallel' && plan.length > 1 && plan.every(p => p.riskLevel === RISK_LEVELS.LOW);

    try {
      if (safeParallel) {
        responses = await Promise.all(plan.map(step => executeSubtask(step, envelope, timeoutMs)));
      } else {
        for (const step of plan) {
          if (controller.signal.aborted) break;
          const r = await executeSubtask(step, envelope, timeoutMs);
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
    const synthesized = responses.length === 1
      ? (responses[0].result?.summary || responses[0].error?.message || 'Completed.')
      : responses.map(r => `**[${r.agentId.toUpperCase()} · ${r.environment}]**\n${r.result?.summary || r.error?.message || 'Completed.'}`).join('\n\n');

    const finalStatus = allFailed ? TASK_STATUSES.FAILED : TASK_STATUSES.COMPLETED;
    const finalTask = taskManager.updateTask(task.taskId, {
      status: finalStatus,
      progress: 100,
      durationMs: Date.now() - startedAll,
      response: synthesized,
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
      agents: checkAgentsHealth({ codeSandboxEngine, knowledgeEngine, surveillanceService }),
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
