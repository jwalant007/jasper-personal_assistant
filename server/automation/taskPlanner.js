/**
 * J.A.S.P.E.R. OS — Sprint 03 Part 11: Multi-Step Automation Task Planner
 *
 * Reuses Sprint 02 intentClassifier (no duplicate NLP engines).
 * Decomposes natural-language commands into structured dependency-aware plans,
 * detects missing info & conflicting steps, assigns honest risk/approval requirements.
 */
'use strict';

const crypto = require('crypto');
const { classifyIntent } = require('../intelligence/intentClassifier');
const { classifyActionRisk, requiresApprovalForAction, RISK } = require('./securityPolicy');
const { APP_REGISTRY } = require('./applications/appManager');

function makeStep({ stepIndex, name, action, agent = 'automation', targetResource = '', payload = {}, dependsOn = [] }) {
  const approval = requiresApprovalForAction(action);
  return {
    stepId: `step_${stepIndex + 1}`,
    order: stepIndex + 1,
    name,
    action,
    agent,
    targetResource,
    payload,
    dependsOn,
    riskLevel: approval.risk,
    requiresApproval: approval.required,
    approvalReason: approval.reason,
    status: 'Pending',
    result: null,
    error: null
  };
}

function planTask(rawRequest, { directory = null } = {}) {
  const text = String(rawRequest || '').trim();
  const planId = `plan_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  if (!text) {
    return {
      ok: false,
      error_code: 'EMPTY_REQUEST',
      error: 'Please enter an automation request.'
    };
  }

  const intent = classifyIntent(text);
  const lower = text.toLowerCase();
  const steps = [];
  const missingInfo = [];
  const conflicts = [];

  // 1. App Launch + optional Browser search (e.g. "Open Chrome and search for Python tutorials")
  const appMatch = Object.keys(APP_REGISTRY).find(k => new RegExp(`\\b(open|launch|start|close|focus)\\s+${k}\\b`, 'i').test(lower));
  if (appMatch) {
    const isClose = new RegExp(`\\bclose\\s+${appMatch}\\b`, 'i').test(lower);
    const isFocus = new RegExp(`\\bfocus\\s+${appMatch}\\b`, 'i').test(lower);
    const action = isClose ? 'apps:close' : (isFocus ? 'apps:focus' : 'apps:launch');
    steps.push(makeStep({
      stepIndex: steps.length,
      name: `${isClose ? 'Close' : (isFocus ? 'Focus' : 'Launch')} ${APP_REGISTRY[appMatch].label}`,
      action,
      targetResource: appMatch,
      payload: { appName: appMatch }
    }));
  }

  const searchMatch = text.match(/\bsearch(?: for)?\s+["']?([^"'.!?]{2,120})["']?/i);
  if (searchMatch) {
    steps.push(makeStep({
      stepIndex: steps.length,
      name: `Search web for "${searchMatch[1].trim()}"`,
      action: 'browser:search',
      targetResource: 'duckduckgo.com',
      payload: { query: searchMatch[1].trim() },
      dependsOn: steps.length > 0 ? [steps[steps.length - 1].stepId] : []
    }));
  }

  // 2. Folder organize / find / summary (e.g. "Find my college project files, organize them and create a project summary")
  if (/\b(find|search|scan|list)\b.*\b(files?|folder|downloads|documents|project)\b/i.test(lower)) {
    const kwMatch = text.match(/\b(?:find|search)\s+(?:my\s+)?([a-z0-9 _-]{2,40}?)\s+files?\b/i);
    if (kwMatch) {
      steps.push(makeStep({
        stepIndex: steps.length,
        name: `Search authorized workspace for "${kwMatch[1].trim()}"`,
        action: 'files:search',
        targetResource: directory || 'workspace',
        payload: { rootDir: directory, query: kwMatch[1].trim() }
      }));
    } else {
      steps.push(makeStep({
        stepIndex: steps.length,
        name: 'Scan authorized directory',
        action: 'files:list',
        targetResource: directory || 'workspace',
        payload: { dirPath: directory }
      }));
    }
  }

  if (/\borgani[sz]e\b/i.test(lower)) {
    if (!directory) {
      missingInfo.push('Target authorized directory was not specified — defaulting to workspace preview only.');
    }
    const prev = steps.length > 0 ? [steps[steps.length - 1].stepId] : [];
    steps.push(makeStep({
      stepIndex: steps.length,
      name: 'Preview folder organization plan',
      action: 'files:preview',
      targetResource: directory || 'workspace',
      payload: { dirPath: directory },
      dependsOn: prev
    }));
    steps.push(makeStep({
      stepIndex: steps.length,
      name: 'Execute approved folder organization',
      action: 'files:organize',
      targetResource: directory || 'workspace',
      payload: { dirPath: directory },
      dependsOn: [steps[steps.length - 1].stepId]
    }));
  }

  if (/\b(delete|remove)\b.*\bfiles?\b/i.test(lower)) {
    if (steps.some(s => s.action === 'files:organize')) {
      conflicts.push('Plan requests both organizing and deleting files — verify target files carefully before approval.');
    }
    steps.push(makeStep({
      stepIndex: steps.length,
      name: 'Delete target file (requires explicit HIGH-risk confirmation)',
      action: 'files:delete',
      targetResource: directory || 'unspecified',
      payload: { filePath: directory }
    }));
    if (!directory) missingInfo.push('Exact file path to delete is required.');
  }

  if (/\b(summary|report|create .*document|create .*pdf|create .*md)\b/i.test(lower)) {
    const wantsPdf = /\bpdf\b/i.test(lower);
    const wantsDocx = /\bdocx\b/i.test(lower);
    const format = wantsPdf ? 'pdf' : (wantsDocx ? 'docx' : 'md');
    steps.push(makeStep({
      stepIndex: steps.length,
      name: `Generate ${format.toUpperCase()} summary document`,
      action: 'docs:create',
      targetResource: `summary.${format}`,
      payload: { format, title: text.slice(0, 80) },
      dependsOn: steps.length > 0 ? [steps[steps.length - 1].stepId] : []
    }));
  }

  // 3. Git / Dev / Spreadsheet / Screenshot / Desktop status
  if (/\b(git status|repo status|check git)\b/i.test(lower)) {
    steps.push(makeStep({
      stepIndex: steps.length,
      name: 'Inspect Git status (read-only)',
      action: 'dev:git_status',
      targetResource: 'workspace'
    }));
  }
  if (/\b(git diff|check diff)\b/i.test(lower)) {
    steps.push(makeStep({
      stepIndex: steps.length,
      name: 'Inspect Git diff summary (read-only)',
      action: 'dev:git_diff',
      targetResource: 'workspace'
    }));
  }
  if (/\b(screenshot|capture screen)\b/i.test(lower)) {
    steps.push(makeStep({
      stepIndex: steps.length,
      name: 'Capture desktop screenshot (if permitted)',
      action: 'desktop:screenshot',
      targetResource: 'primary_display'
    }));
  }
  if (/\b(running apps|running processes|list apps)\b/i.test(lower)) {
    steps.push(makeStep({
      stepIndex: steps.length,
      name: 'List permitted running applications',
      action: 'apps:list',
      targetResource: 'host_processes'
    }));
  }
  if (/\b(system status|desktop status|environment status)\b/i.test(lower)) {
    steps.push(makeStep({
      stepIndex: steps.length,
      name: 'Inspect desktop automation environment',
      action: 'desktop:status',
      targetResource: 'local_host'
    }));
  }

  // Fallback safe informational step
  if (steps.length === 0) {
    steps.push(makeStep({
      stepIndex: 0,
      name: 'Inspect desktop environment & report capabilities',
      action: 'desktop:status',
      targetResource: 'local_host'
    }));
    missingInfo.push('Could not map this phrasing to a specific automation action yet. Choose an explicit tool tab or rephrase (e.g. "Open Chrome and search for Python tutorials").');
  }

  const rank = { LOW: 1, MEDIUM: 2, HIGH: 3 };
  const highestRisk = steps.reduce((best, s) => (rank[s.riskLevel] > rank[best] ? s.riskLevel : best), RISK.LOW);

  return {
    ok: true,
    planId,
    request: text,
    intent,
    steps,
    stepCount: steps.length,
    highestRisk,
    requiresApproval: steps.some(s => s.requiresApproval),
    missingInfo,
    conflicts,
    estimatedDurationSec: Math.max(1, steps.length * 3),
    agentsInvolved: ['intelligence', 'sentinel', 'automation'],
    createdAt: new Date().toISOString()
  };
}

module.exports = {
  planTask,
  classifyActionRisk
};
