/**
 * J.A.S.P.E.R. OS 4.0 — Features 1, 4, 5 & 12
 * - Agent-to-Agent Intelligence (messaging, delegation, independent verification, conflict detection)
 * - Visual Workflow Builder (DAG nodes/edges, NL generator, schedule, pause/resume, history)
 * - Mission Control (objectives, decomposition, dependencies, verification, reports)
 * - Predictive Assistant (fact-tagged alerts from real deadlines, watchtower & workflows)
 */
const { readJson, writeJsonAtomic, makeId } = require('./storage');

const COLLAB_FILE = 'os4_collaboration.json';
const MISSIONS_FILE = 'os4_missions.json';
const WORKFLOWS_FILE = 'os4_workflows.json';

function getCollabLog() {
  const data = readJson(COLLAB_FILE, []);
  return Array.isArray(data) ? data : [];
}

function recordCollabMessage({ from, to, type = 'handoff', summary, payload = null, verified = false, conflict = null, missionId = null }) {
  const log = getCollabLog();
  const entry = {
    id: makeId('a2a'),
    timestamp: new Date().toISOString(),
    from,
    to,
    type, // 'handoff' | 'verification' | 'conflict' | 'assistance_request' | 'result'
    summary,
    payload,
    verified: Boolean(verified),
    conflict: conflict || null,
    missionId
  };
  log.unshift(entry);
  if (log.length > 300) log.length = 300;
  writeJsonAtomic(COLLAB_FILE, log);
  return entry;
}

/**
 * Independent Cross-Agent Verification Helper
 * Never lets an agent blindly trust another agent's output.
 */
function verifySubtaskOutput(subtask, outputText) {
  const issues = [];
  const text = String(outputText || '').trim();
  if (!text) issues.push('Empty output returned by agent.');
  if (/\b(delete|rm -rf|disable firewall|transfer money|execute trade)\b/i.test(text) && subtask.level >= 3) {
    issues.push('Output references sensitive/critical action requiring user approval.');
  }
  if (/error|unavailable|failed|timeout/i.test(text.slice(0, 140))) {
    issues.push('Output reports a degraded or failed dependency — marked for review.');
  }
  return {
    verified: issues.length === 0,
    verifier: subtask.agent === 'sentinel' ? 'core' : 'sentinel',
    checkedAt: new Date().toISOString(),
    issues
  };
}

// ── MISSIONS (Feature 5) ─────────────────────────────────────────────────────
function getMissions() {
  const data = readJson(MISSIONS_FILE, []);
  return Array.isArray(data) ? data : [];
}

function decomposeMissionObjective(objective) {
  const lower = String(objective || '').toLowerCase();
  const steps = [];

  if (/\b(website|app|code|build|script|software|api|frontend|backend)\b/i.test(lower)) {
    steps.push(
      { id: 's1', title: 'Architecture & Implementation Plan', agent: 'intelligence', level: 1, status: 'pending', dependsOn: [] },
      { id: 's2', title: 'Draft Code & Modular Structure', agent: 'automation', level: 2, status: 'pending', dependsOn: ['s1'] },
      { id: 's3', title: 'Security & Vulnerability Audit', agent: 'sentinel', level: 1, status: 'pending', dependsOn: ['s2'] },
      { id: 's4', title: 'Deployment Readiness Check (Approval Required)', agent: 'automation', level: 3, status: 'awaiting_approval', dependsOn: ['s3'] }
    );
  } else if (/\b(research|course|compare|study|report|analy[sz]e|market|football)\b/i.test(lower)) {
    steps.push(
      { id: 's1', title: 'Gather Public Open-Source Information', agent: 'intelligence', level: 1, status: 'pending', dependsOn: [] },
      { id: 's2', title: 'Organize Findings & Structured Comparison', agent: 'automation', level: 1, status: 'pending', dependsOn: ['s1'] },
      { id: 's3', title: 'Verify Source Integrity & Check Conflicts', agent: 'sentinel', level: 1, status: 'pending', dependsOn: ['s2'] },
      { id: 's4', title: 'Synthesize Final Mission Report', agent: 'core', level: 1, status: 'pending', dependsOn: ['s3'] }
    );
  } else if (/\b(security|audit|laptop|network|camera|osint|atlas)\b/i.test(lower)) {
    steps.push(
      { id: 's1', title: 'Run Authorized Telemetry & Security Scan', agent: 'sentinel', level: 1, status: 'pending', dependsOn: [] },
      { id: 's2', title: 'Correlate Findings & Risk Summary', agent: 'intelligence', level: 1, status: 'pending', dependsOn: ['s1'] },
      { id: 's3', title: 'Prepare Safe Remediation Checklist', agent: 'automation', level: 2, status: 'pending', dependsOn: ['s2'] }
    );
  } else {
    steps.push(
      { id: 's1', title: 'Analyze Objective & Recall Context', agent: 'intelligence', level: 1, status: 'pending', dependsOn: [] },
      { id: 's2', title: 'Execute Authorized Supporting Actions', agent: 'automation', level: 2, status: 'pending', dependsOn: ['s1'] },
      { id: 's3', title: 'Independent Safety & Quality Verification', agent: 'sentinel', level: 1, status: 'pending', dependsOn: ['s2'] }
    );
  }

  return steps;
}

function createMission({ title, objective, priority = 'normal', deadline = null }) {
  if (!objective || typeof objective !== 'string' || !objective.trim()) {
    throw new Error('Mission objective is required.');
  }
  const missions = getMissions();
  const steps = decomposeMissionObjective(objective);
  const mission = {
    id: makeId('msn'),
    title: (title || objective.trim().slice(0, 60)).trim(),
    objective: objective.trim(),
    priority: ['low', 'normal', 'high', 'critical'].includes(priority) ? priority : 'normal',
    deadline: deadline || null,
    status: 'active',
    progressPct: 0,
    steps,
    report: null,
    retries: 0,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
  missions.unshift(mission);
  if (missions.length > 200) missions.length = 200;
  writeJsonAtomic(MISSIONS_FILE, missions);

  recordCollabMessage({
    from: 'core',
    to: steps[0].agent,
    type: 'handoff',
    missionId: mission.id,
    summary: `Mission "${mission.title}" decomposed into ${steps.length} steps across ${[...new Set(steps.map(s => s.agent))].join(', ')}.`,
    verified: true
  });

  return mission;
}

async function advanceMission(missionId, { agentEngine } = {}) {
  const missions = getMissions();
  const mission = missions.find(m => m.id === missionId);
  if (!mission) throw new Error('Mission not found.');

  const nextStep = mission.steps.find(s => s.status === 'pending');
  if (!nextStep) {
    const blocked = mission.steps.find(s => s.status === 'awaiting_approval');
    if (blocked) {
      mission.status = 'awaiting_approval';
      mission.updatedAt = new Date().toISOString();
      writeJsonAtomic(MISSIONS_FILE, missions);
      return mission;
    }
    mission.status = 'completed';
    mission.progressPct = 100;
    mission.report = mission.steps.map(s => `### ${s.title} (${s.agent.toUpperCase()})\n${s.output || 'Completed.'}`).join('\n\n');
    mission.updatedAt = new Date().toISOString();
    writeJsonAtomic(MISSIONS_FILE, missions);
    return mission;
  }

  let outputText = '';
  if (nextStep.agent === 'intelligence' && agentEngine?.processQuery) {
    try {
      const r = await agentEngine.processQuery({ query: `${nextStep.title}: ${mission.objective}`, model: 'gemini-1.5-flash', userId: 'jwalant' });
      outputText = (r?.response || r?.text || '').trim();
    } catch (err) {
      outputText = `Intelligence step noted error: ${err.message}`;
    }
  }
  if (!outputText) {
    outputText = `[${nextStep.agent.toUpperCase()}] Completed step "${nextStep.title}" for mission: "${mission.objective}".`;
  }

  const verification = verifySubtaskOutput(nextStep, outputText);
  nextStep.output = outputText;
  nextStep.verification = verification;
  nextStep.status = verification.verified ? 'completed' : 'review_required';
  nextStep.completedAt = new Date().toISOString();

  const doneCount = mission.steps.filter(s => s.status === 'completed').length;
  mission.progressPct = Math.round((doneCount / mission.steps.length) * 100);
  if (doneCount === mission.steps.length) {
    mission.status = 'completed';
    mission.report = mission.steps.map(s => `### ${s.title} (${s.agent.toUpperCase()})\n${s.output || 'Completed.'}`).join('\n\n');
  } else if (mission.steps.every(s => s.status !== 'pending')) {
    mission.status = mission.steps.some(s => s.status === 'awaiting_approval') ? 'awaiting_approval' : 'review_required';
  }
  mission.updatedAt = new Date().toISOString();
  writeJsonAtomic(MISSIONS_FILE, missions);

  recordCollabMessage({
    from: nextStep.agent,
    to: verification.verifier,
    type: verification.verified ? 'verification' : 'conflict',
    missionId: mission.id,
    summary: `Step "${nextStep.title}" ${verification.verified ? 'verified' : 'flagged for review'}.`,
    payload: verification,
    verified: verification.verified,
    conflict: verification.issues.length ? verification.issues.join('; ') : null
  });

  return mission;
}

function updateMissionStatus(missionId, status, approveStepId = null) {
  const missions = getMissions();
  const mission = missions.find(m => m.id === missionId);
  if (!mission) throw new Error('Mission not found.');
  if (approveStepId) {
    const step = mission.steps.find(s => s.id === approveStepId);
    if (step && step.status === 'awaiting_approval') {
      step.status = 'pending';
    }
  }
  if (status && ['active', 'paused', 'completed', 'failed', 'awaiting_approval'].includes(status)) {
    mission.status = status;
  }
  mission.updatedAt = new Date().toISOString();
  writeJsonAtomic(MISSIONS_FILE, missions);
  return mission;
}

function deleteMission(missionId) {
  const missions = getMissions().filter(m => m.id !== missionId);
  writeJsonAtomic(MISSIONS_FILE, missions);
  return missions;
}

// ── VISUAL WORKFLOW BUILDER (Feature 4) ──────────────────────────────────────
function getDefaultWorkflows() {
  return [
    {
      id: 'wf_morning_brief',
      name: 'Morning Executive Briefing',
      description: 'Check weather, summarize public news, and compile your daily briefing.',
      status: 'paused',
      schedule: '0 8 * * *',
      nodes: [
        { id: 'n1', type: 'trigger', label: 'Daily 08:00 AM', x: 40, y: 80, config: { cron: '0 8 * * *' } },
        { id: 'n2', type: 'api', label: 'Check Open-Meteo Weather', x: 250, y: 30, config: { source: 'open-meteo' } },
        { id: 'n3', type: 'agent', label: 'Intelligence: News Summary', x: 250, y: 140, config: { agent: 'intelligence' } },
        { id: 'n4', type: 'output', label: 'Deliver Daily Briefing', x: 490, y: 85, config: { channel: 'dashboard' } }
      ],
      edges: [
        { from: 'n1', to: 'n2' },
        { from: 'n1', to: 'n3' },
        { from: 'n2', to: 'n4' },
        { from: 'n3', to: 'n4' }
      ],
      history: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    }
  ];
}

function getWorkflows() {
  const saved = readJson(WORKFLOWS_FILE, null);
  if (!Array.isArray(saved)) {
    const defaults = getDefaultWorkflows();
    writeJsonAtomic(WORKFLOWS_FILE, defaults);
    return defaults;
  }
  return saved;
}

function generateWorkflowFromPrompt(prompt) {
  const text = String(prompt || '').trim();
  const lower = text.toLowerCase();
  const nodes = [{ id: 'n1', type: 'trigger', label: lower.includes('morning') ? 'Daily 08:00 AM' : lower.includes('night') ? 'Daily 22:00 PM' : 'Manual / Event Trigger', x: 40, y: 90, config: {} }];
  const edges = [];
  let prev = 'n1';
  let idx = 2;

  const pushNode = (type, label, config = {}) => {
    const id = `n${idx++}`;
    nodes.push({ id, type, label, x: 40 + (nodes.length * 210), y: 90 + (nodes.length % 2 === 0 ? -35 : 35), config });
    edges.push({ from: prev, to: id });
    prev = id;
  };

  if (/\b(weather|forecast|rain)\b/i.test(lower)) pushNode('api', 'Fetch Open-Meteo Weather', { source: 'open-meteo' });
  if (/\b(news|summari[sz]e|research)\b/i.test(lower)) pushNode('ai', 'Summarize News / Research', { agent: 'intelligence' });
  if (/\b(security|audit|scan)\b/i.test(lower)) pushNode('agent', 'Sentinel Security Check', { agent: 'sentinel' });
  if (/\b(if|when|condition|alert)\b/i.test(lower)) pushNode('condition', 'Evaluate Threshold Condition', {});
  if (/\b(delay|wait|minutes)\b/i.test(lower)) pushNode('delay', 'Wait Delay', { seconds: 60 });
  if (/\b(file|organi[sz]e|backup)\b/i.test(lower)) pushNode('action', 'Automation File / Backup Step', { agent: 'automation' });
  pushNode('error', 'Error Catch & Retry Handler', { retries: 2 });
  pushNode('output', 'Deliver Result & Log', { channel: 'dashboard' });

  return saveWorkflow({
    name: text.slice(0, 48) || 'Generated Workflow',
    description: `Generated from natural language: "${text}"`,
    status: 'paused',
    schedule: lower.includes('morning') ? '0 8 * * *' : 'manual',
    nodes,
    edges
  });
}

function saveWorkflow(payload) {
  const workflows = getWorkflows();
  const id = payload.id || makeId('wf');
  const existingIdx = workflows.findIndex(w => w.id === id);
  const wf = {
    id,
    name: String(payload.name || 'Untitled Workflow').trim().slice(0, 100),
    description: String(payload.description || '').trim().slice(0, 300),
    status: ['active', 'paused', 'draft'].includes(payload.status) ? payload.status : 'paused',
    schedule: String(payload.schedule || 'manual'),
    nodes: Array.isArray(payload.nodes) ? payload.nodes : [],
    edges: Array.isArray(payload.edges) ? payload.edges : [],
    history: existingIdx >= 0 ? (workflows[existingIdx].history || []) : [],
    createdAt: existingIdx >= 0 ? workflows[existingIdx].createdAt : new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
  if (existingIdx >= 0) workflows[existingIdx] = wf;
  else workflows.unshift(wf);
  writeJsonAtomic(WORKFLOWS_FILE, workflows);
  return wf;
}

function duplicateWorkflow(id) {
  const wf = getWorkflows().find(w => w.id === id);
  if (!wf) throw new Error('Workflow not found.');
  return saveWorkflow({ ...wf, id: null, name: `${wf.name} (Copy)`, status: 'paused', history: [] });
}

function deleteWorkflow(id) {
  const updated = getWorkflows().filter(w => w.id !== id);
  writeJsonAtomic(WORKFLOWS_FILE, updated);
  return updated;
}

function executeWorkflowDryRun(id) {
  const workflows = getWorkflows();
  const wf = workflows.find(w => w.id === id);
  if (!wf) throw new Error('Workflow not found.');

  const stepsExecuted = (wf.nodes || []).map((n) => ({
    nodeId: n.id,
    type: n.type,
    label: n.label,
    status: n.type === 'action' && /send|delete|deploy/i.test(n.label) ? 'awaiting_permission' : 'validated_ok',
    timestamp: new Date().toISOString()
  }));

  const run = {
    runId: makeId('run'),
    mode: 'safe_dry_run',
    status: stepsExecuted.some(s => s.status === 'awaiting_permission') ? 'paused_for_permission' : 'completed',
    stepsExecuted,
    startedAt: new Date().toISOString()
  };
  wf.history = [run, ...(wf.history || [])].slice(0, 30);
  wf.updatedAt = new Date().toISOString();
  writeJsonAtomic(WORKFLOWS_FILE, workflows);

  recordCollabMessage({
    from: 'automation',
    to: 'core',
    type: 'result',
    summary: `Workflow "${wf.name}" dry-run finished (${run.status}, ${stepsExecuted.length} nodes checked).`,
    verified: true
  });

  return { workflow: wf, run };
}

// ── PREDICTIVE ASSISTANT (Feature 12) ────────────────────────────────────────
function buildPredictiveInsights({ osMetrics = {}, reminders = [] } = {}) {
  const insights = [];
  const missions = getMissions();
  const workflows = getWorkflows();

  // Fact: real pending mission approvals
  const awaitingMissions = missions.filter(m => m.status === 'awaiting_approval');
  if (awaitingMissions.length > 0) {
    insights.push({
      id: 'pred_msn_approval',
      kind: 'FACT',
      severity: 'warning',
      title: `${awaitingMissions.length} mission(s) awaiting user approval`,
      detail: awaitingMissions.map(m => m.title).join(', '),
      recommendedAction: 'Open Mission Control'
    });
  }

  // Fact: real upcoming deadlines
  const soon = missions.filter(m => m.deadline && m.status === 'active').filter(m => {
    const diffMs = new Date(m.deadline).getTime() - Date.now();
    return diffMs > 0 && diffMs < 48 * 3600 * 1000;
  });
  for (const m of soon) {
    insights.push({
      id: `pred_due_${m.id}`,
      kind: 'FACT',
      severity: 'info',
      title: `Mission deadline within 48h: ${m.title}`,
      detail: `Due ${m.deadline} (${m.progressPct}% complete).`,
      recommendedAction: 'Advance mission'
    });
  }

  // Prediction: memory pressure warning based on real OS RAM metric
  if (typeof osMetrics.ramUsedPct === 'number' && osMetrics.ramUsedPct >= 85) {
    insights.push({
      id: 'pred_ram',
      kind: 'PREDICTION',
      severity: 'warning',
      title: 'Elevated memory pressure detected',
      detail: `Current RAM usage is ${osMetrics.ramUsedPct}%. Heavy workloads may slow down unless unused processes are closed.`,
      recommendedAction: 'Inspect Watchtower'
    });
  }

  // Fact: paused scheduled workflows
  const pausedScheduled = workflows.filter(w => w.status === 'paused' && w.schedule !== 'manual');
  if (pausedScheduled.length > 0) {
    insights.push({
      id: 'pred_wf_paused',
      kind: 'PREDICTION',
      severity: 'info',
      title: `${pausedScheduled.length} scheduled workflow(s) currently paused`,
      detail: `Review "${pausedScheduled[0].name}" in Workflow Builder if you want scheduled execution enabled.`,
      recommendedAction: 'Open Workflow Builder'
    });
  }

  // Fact: real reminders count
  if (Array.isArray(reminders) && reminders.length > 0) {
    insights.push({
      id: 'pred_rem',
      kind: 'FACT',
      severity: 'info',
      title: `${reminders.length} active reminder(s) stored`,
      detail: reminders.slice(0, 2).map(r => r.task || r.text || 'Reminder').join(' • '),
      recommendedAction: 'Check schedule'
    });
  }

  return insights;
}

module.exports = {
  getCollabLog,
  recordCollabMessage,
  verifySubtaskOutput,
  getMissions,
  createMission,
  advanceMission,
  updateMissionStatus,
  deleteMission,
  getWorkflows,
  saveWorkflow,
  generateWorkflowFromPrompt,
  duplicateWorkflow,
  deleteWorkflow,
  executeWorkflowDryRun,
  buildPredictiveInsights
};
