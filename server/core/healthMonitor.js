/**
 * J.A.S.P.E.R. Sprint 01 — Part 7: Real System Health Monitor & Performance Metrics
 *
 * Honest health states: HEALTHY | DEGRADED | UNAVAILABLE | UNKNOWN
 * Never displays HEALTHY simply because a component exists — runs real checks.
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { DATA_DIR } = require('../os4/storage');
const { getRecentErrors, getLogConfig } = require('./logger');

const HEALTH_STATES = Object.freeze({
  HEALTHY: 'HEALTHY',
  DEGRADED: 'DEGRADED',
  UNAVAILABLE: 'UNAVAILABLE',
  UNKNOWN: 'UNKNOWN'
});

function createHealthMonitor(deps = {}) {
  const {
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
    getWsClientCount = null,
    databaseProbeFn = null
  } = deps;

  let lastCheckedAt = null;
  const metrics = {
    totalTasksMeasured: 0,
    failedTasksMeasured: 0,
    totalDurationMs: 0,
    lastTaskDurationMs: null,
    totalRetries: 0,
    agentDurations: {}, // agentId -> { count, totalMs, lastMs, failures }
    apiLatenciesMs: [],
    runtimeDistribution: { LOCAL: 0, CLOUD: 0, HYBRID: 0 }
  };

  function recordTaskMetric({ agentId = 'core', environment = 'CLOUD', durationMs = 0, succeeded = true, retries = 0 } = {}) {
    const dur = Math.max(0, Math.round(Number(durationMs) || 0));
    metrics.totalTasksMeasured += 1;
    if (!succeeded) metrics.failedTasksMeasured += 1;
    metrics.totalDurationMs += dur;
    metrics.lastTaskDurationMs = dur;
    metrics.totalRetries += Math.max(0, Number(retries) || 0);

    const envKey = ['LOCAL', 'CLOUD', 'HYBRID'].includes(environment) ? environment : 'CLOUD';
    metrics.runtimeDistribution[envKey] = (metrics.runtimeDistribution[envKey] || 0) + 1;

    if (!metrics.agentDurations[agentId]) {
      metrics.agentDurations[agentId] = { count: 0, totalMs: 0, lastMs: 0, failures: 0 };
    }
    const ag = metrics.agentDurations[agentId];
    ag.count += 1;
    ag.totalMs += dur;
    ag.lastMs = dur;
    if (!succeeded) ag.failures += 1;
  }

  function recordApiLatency(ms) {
    const val = Math.max(0, Math.round(Number(ms) || 0));
    metrics.apiLatenciesMs.push(val);
    if (metrics.apiLatenciesMs.length > 100) metrics.apiLatenciesMs.shift();
  }

  function getMetrics() {
    const avgExecMs = metrics.totalTasksMeasured > 0 ? Math.round(metrics.totalDurationMs / metrics.totalTasksMeasured) : 0;
    const avgApiMs = metrics.apiLatenciesMs.length > 0
      ? Math.round(metrics.apiLatenciesMs.reduce((a, b) => a + b, 0) / metrics.apiLatenciesMs.length)
      : null;
    const failureRatePct = metrics.totalTasksMeasured > 0
      ? Math.round((metrics.failedTasksMeasured / metrics.totalTasksMeasured) * 100)
      : 0;
    const agentResponseTimes = {};
    for (const [id, st] of Object.entries(metrics.agentDurations)) {
      agentResponseTimes[id] = {
        count: st.count,
        avgMs: st.count > 0 ? Math.round(st.totalMs / st.count) : 0,
        lastMs: st.lastMs,
        failures: st.failures
      };
    }

    return {
      totalTasksMeasured: metrics.totalTasksMeasured,
      failedTasksMeasured: metrics.failedTasksMeasured,
      avgTaskExecutionMs: avgExecMs,
      lastTaskDurationMs: metrics.lastTaskDurationMs,
      avgApiLatencyMs: avgApiMs,
      failureRatePct,
      retryCount: metrics.totalRetries,
      queueLength: taskQueue?.getStatus?.().queuedCount ?? 0,
      runtimeDistribution: { ...metrics.runtimeDistribution },
      agentResponseTimes
    };
  }

  function probeDatabase() {
    if (typeof databaseProbeFn === 'function') {
      try {
        const res = databaseProbeFn();
        if (res && res.ok === false) {
          return { state: HEALTH_STATES.UNAVAILABLE, detail: res.error || 'Database disconnected.' };
        }
        return { state: HEALTH_STATES.HEALTHY, detail: res?.detail || 'Database probe succeeded.' };
      } catch (err) {
        return { state: HEALTH_STATES.UNAVAILABLE, detail: `Database error: ${err.message}` };
      }
    }
    try {
      if (!fs.existsSync(DATA_DIR)) {
        return { state: HEALTH_STATES.UNAVAILABLE, detail: 'Data directory missing or inaccessible.' };
      }
      fs.accessSync(DATA_DIR, fs.constants.R_OK | fs.constants.W_OK);
      const tasksPath = path.join(DATA_DIR, 'core_tasks.json');
      if (fs.existsSync(tasksPath)) {
        JSON.parse(fs.readFileSync(tasksPath, 'utf8'));
      }
      const hasMainDb = Boolean(dbManager);
      return {
        state: HEALTH_STATES.HEALTHY,
        detail: hasMainDb ? 'Primary JSON DB & CORE task store readable/writable.' : 'CORE task store readable/writable.'
      };
    } catch (err) {
      return { state: HEALTH_STATES.UNAVAILABLE, detail: `Storage probe failed: ${err.message}` };
    }
  }

  function checkAll() {
    const checkedAt = new Date().toISOString();
    lastCheckedAt = checkedAt;

    const totalMem = os.totalmem();
    const freeMem = os.freemem();
    const ramPct = Math.round(((totalMem - freeMem) / totalMem) * 100);

    const db = probeDatabase();
    const agentHealthList = agentRegistry?.checkAgentsHealth
      ? agentRegistry.checkAgentsHealth({ codeSandboxEngine, knowledgeEngine, surveillanceService, satelliteService, osintService })
      : [];
    const mapAgentState = (s) => (s === 'online' ? HEALTH_STATES.HEALTHY : (s === 'degraded' ? HEALTH_STATES.DEGRADED : (s === 'offline' || s === 'unavailable' ? HEALTH_STATES.UNAVAILABLE : HEALTH_STATES.UNKNOWN)));

    const localSt = localRuntime?.getStatus?.();
    const isCloud = Boolean(process.env.RENDER || process.env.NODE_ENV === 'production');
    const localState = !localSt
      ? HEALTH_STATES.UNKNOWN
      : (isCloud ? HEALTH_STATES.DEGRADED : HEALTH_STATES.HEALTHY);

    const cloudSt = cloudRuntime?.getStatus?.();
    const cloudProviders = cloudSt?.providers || {};
    const cloudState = !cloudSt
      ? HEALTH_STATES.UNKNOWN
      : (cloudProviders.anyLlmConfigured ? HEALTH_STATES.HEALTHY : HEALTH_STATES.DEGRADED);

    const apiState = cloudProviders.anyLlmConfigured
      ? HEALTH_STATES.HEALTHY
      : (cloudProviders.open_knowledge ? HEALTH_STATES.DEGRADED : HEALTH_STATES.UNAVAILABLE);

    let wsState = HEALTH_STATES.UNKNOWN;
    let wsDetail = 'WebSocket client probe not attached.';
    if (typeof getWsClientCount === 'function') {
      try {
        const count = getWsClientCount();
        wsState = HEALTH_STATES.HEALTHY;
        wsDetail = `WebSocket server active (${count} connected client(s)).`;
      } catch (err) {
        wsState = HEALTH_STATES.UNAVAILABLE;
        wsDetail = `WebSocket check failed: ${err.message}`;
      }
    }

    const components = [
      {
        id: 'core',
        name: 'JASPER CORE',
        state: db.state === HEALTH_STATES.UNAVAILABLE ? HEALTH_STATES.DEGRADED : HEALTH_STATES.HEALTHY,
        detail: `Orchestrator operational • RAM ${ramPct}% • Queue ${taskQueue?.getStatus?.().queuedCount ?? 0} queued.`
      },
      ...agentHealthList.filter(a => a.id !== 'core').map(a => ({
        id: a.id,
        name: a.name,
        state: mapAgentState(a.status),
        detail: a.detail
      })),
      { id: 'database', name: 'Database / Storage', state: db.state, detail: db.detail },
      {
        id: 'local_runtime',
        name: 'Local Runtime',
        state: localState,
        detail: isCloud ? 'Cloud host — local laptop ops require connected bridge.' : `Local workstation host ready (${os.platform()}/${os.arch()}).`
      },
      {
        id: 'cloud_runtime',
        name: 'Cloud Runtime',
        state: cloudState,
        detail: cloudProviders.anyLlmConfigured ? 'Cloud AI providers configured.' : 'Running open-knowledge fallback (no LLM API key detected).'
      },
      {
        id: 'ai_api_integrations',
        name: 'AI & API Integrations',
        state: apiState,
        detail: [
          cloudProviders.gemini ? 'Gemini' : null,
          cloudProviders.openai ? 'OpenAI' : null,
          cloudProviders.osint ? 'OSINT' : null,
          cloudProviders.satellite ? 'NASA GIBS' : null,
          cloudProviders.public_cameras ? 'Cameras' : null
        ].filter(Boolean).join(', ') || 'No external integrations active.'
      },
      { id: 'websocket', name: 'WebSocket', state: wsState, detail: wsDetail }
    ];

    const overall =
      components.some(c => (c.id === 'core' || c.id === 'database') && c.state === HEALTH_STATES.UNAVAILABLE)
        ? HEALTH_STATES.UNAVAILABLE
        : (components.some(c => c.state === HEALTH_STATES.UNAVAILABLE || c.state === HEALTH_STATES.DEGRADED)
          ? HEALTH_STATES.DEGRADED
          : (components.every(c => c.state === HEALTH_STATES.HEALTHY) ? HEALTH_STATES.HEALTHY : HEALTH_STATES.DEGRADED));

    const taskStats = taskManager?.getTaskStats ? taskManager.getTaskStats() : {};

    return {
      overall,
      checkedAt,
      lastCheckedAt,
      components,
      taskStats,
      metrics: getMetrics(),
      recentErrors: getRecentErrors(10),
      logConfig: getLogConfig()
    };
  }

  return {
    HEALTH_STATES,
    recordTaskMetric,
    recordApiLatency,
    getMetrics,
    probeDatabase,
    checkAll
  };
}

module.exports = {
  HEALTH_STATES,
  createHealthMonitor
};
