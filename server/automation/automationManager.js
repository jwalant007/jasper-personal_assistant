/**
 * J.A.S.P.E.R. OS — Sprint 03: Automation Manager & Verified Step Executor
 *
 * Orchestrates the full Sprint 03 flow under JASPER CORE:
 *   Request -> Intent -> Task Planner -> Risk/Approval -> Automation Module ->
 *   Monitoring -> Result Verification -> Audit History & Rollback
 */
'use strict';

const desktop = require('./desktop/desktopController');
const apps = require('./applications/appManager');
const files = require('./files/fileManager');
const browser = require('./browser/browserAutomation');
const terminal = require('./terminal/terminalRunner');
const devTools = require('./documents/devTools');
const documents = require('./documents/documentEngine');
const spreadsheets = require('./spreadsheets/spreadsheetEngine');
const scheduler = require('./automationScheduler');
const planner = require('./taskPlanner');
const monitor = require('./taskMonitor');
const approvals = require('./approvalManager');
const history = require('./automationHistory');
const rollback = require('./rollbackManager');
const policy = require('./securityPolicy');

async function executeSingleAction({ ownerId, taskId = null, action, payload = {}, permissionVerified = false }) {
  switch (action) {
    // Desktop
    case 'desktop:status': return { ok: true, ...desktop.getEnvironmentStatus() };
    case 'desktop:screenshot': return desktop.captureScreenshot({ ownerId });

    // Applications
    case 'apps:list': return apps.listRunningProcesses();
    case 'apps:status': return apps.isAppRunning(payload.appName);
    case 'apps:launch': return apps.launchApp(payload.appName, { permissionVerified, args: payload.args });
    case 'apps:focus': return apps.focusWindow(payload.appName, { permissionVerified });
    case 'apps:close': return apps.closeApp(payload.appName, { permissionVerified });

    // Files
    case 'files:list': return files.listDirectory(payload.dirPath);
    case 'files:read': return files.readTextFile(payload.filePath);
    case 'files:search': return files.searchFiles(payload.rootDir, payload.query);
    case 'files:metadata': return files.getMetadata(payload.filePath);
    case 'files:preview': return files.previewOrganize(payload.dirPath);
    case 'files:mkdir': return files.makeDirectory(payload.dirPath, { permissionVerified });
    case 'files:create': return files.writeFileSafe(payload.filePath, payload.content, { ownerId, taskId, overwrite: false, permissionVerified });
    case 'files:overwrite': return files.writeFileSafe(payload.filePath, payload.content, { ownerId, taskId, overwrite: true, permissionVerified });
    case 'files:rename': return files.moveOrRename(payload.srcPath, payload.destPath, { ownerId, taskId, overwrite: false, permissionVerified, action: 'rename' });
    case 'files:move': return files.moveOrRename(payload.srcPath, payload.destPath, { ownerId, taskId, overwrite: false, permissionVerified, action: 'move' });
    case 'files:copy': return files.copyFileSafe(payload.srcPath, payload.destPath, { ownerId, taskId, overwrite: false, permissionVerified });
    case 'files:organize': return files.executeOrganize(payload.dirPath, { ownerId, taskId, permissionVerified });
    case 'files:delete': return files.deleteFileSafe(payload.filePath, { ownerId, taskId, permissionVerified });

    // Browser & Forms
    case 'browser:status': return { ok: true, ...browser.getBrowserEngineStatus() };
    case 'browser:navigate': return browser.navigate({ ownerId, url: payload.url, tabId: payload.tabId });
    case 'browser:read': return browser.navigate({ ownerId, url: payload.url, tabId: payload.tabId });
    case 'browser:search': return browser.searchApprovedWeb(payload.query, { ownerId });
    case 'browser:fill_preview': return browser.previewFormWorkflow(payload);
    case 'browser:submit_form': return browser.submitFormGuard({ url: payload.url, permissionVerified, isFinancial: Boolean(payload.isFinancial) });

    // Dev Tools
    case 'dev:inspect': return devTools.inspectProject(payload.dirPath);
    case 'dev:read': return devTools.readSourceFile(payload.filePath);
    case 'dev:analyze': return devTools.analyzeSourceCode(payload.code, payload.fileName);
    case 'dev:git_status': return devTools.getGitStatus({ ownerId });
    case 'dev:git_diff': return devTools.getGitDiff({ ownerId });
    case 'dev:edit': return devTools.applyEdit(payload.filePath, payload.content, { ownerId, taskId, permissionVerified });
    case 'dev:test': return devTools.runApprovedScript({ ownerId, script: 'test', permissionVerified });
    case 'dev:build': return devTools.runApprovedScript({ ownerId, script: 'build:client', permissionVerified });

    // Terminal
    case 'terminal:exec': return terminal.executeCommand({ ownerId, command: payload.command, args: payload.args, cwd: payload.cwd, permissionVerified, fromUntrustedContent: Boolean(payload.fromUntrustedContent) });
    case 'terminal:history': return { ok: true, history: terminal.getHistory({ ownerId }) };
    case 'terminal:processes': return { ok: true, running: terminal.listRunning({ ownerId }) };
    case 'terminal:kill': return terminal.stopProcess({ ownerId, execId: payload.execId, permissionVerified });

    // Documents & Spreadsheets
    case 'docs:create': return documents.createDocument({ ...payload, ownerId, taskId, permissionVerified });
    case 'docs:convert': return documents.convertDocument({ ...payload, ownerId, taskId, permissionVerified });
    case 'docs:summarize': return documents.summarizeDocument(payload.content);
    case 'sheets:read': return spreadsheets.readSpreadsheetFile(payload.filePath);
    case 'sheets:analyze': return spreadsheets.analyzeRows(payload.rows, payload.options || {});
    case 'sheets:create':
    case 'sheets:export': return spreadsheets.exportSpreadsheet({ ...payload, ownerId, taskId, permissionVerified });

    default:
      return { ok: false, error_code: 'UNKNOWN_ACTION', error: `Unsupported automation action "${action}".` };
  }
}

async function runActionWithPolicy({ ownerId, taskId = null, action, payload = {}, targetResource = '' }) {
  const gate = policy.requiresApprovalForAction(action);
  if (gate.required) {
    const approval = approvals.createAutomationApproval({
      ownerId,
      taskId: taskId || `act_${Date.now()}`,
      action,
      targetResource: targetResource || payload.filePath || payload.dirPath || payload.appName || payload.url || action,
      description: `Execute ${action} on ${targetResource || payload.filePath || payload.appName || payload.url || 'target'}`,
      reason: gate.reason,
      payload
    });
    history.recordEntry({
      ownerId,
      taskId: approval.taskId,
      action,
      category: action.split(':')[0] || 'automation',
      approvalStatus: 'AWAITING_APPROVAL',
      status: 'AWAITING_APPROVAL',
      summary: `Paused ${action} awaiting ${gate.risk}-risk approval.`,
      rollbackAvailable: false
    });
    return {
      ok: true,
      awaitingApproval: true,
      riskLevel: gate.risk,
      approval
    };
  }

  const res = await executeSingleAction({ ownerId, taskId, action, payload, permissionVerified: false });
  const backupIds = res.backupId ? [res.backupId] : (Array.isArray(res.backupIds) ? res.backupIds : []);
  history.recordEntry({
    ownerId,
    taskId,
    action,
    category: action.split(':')[0] || 'automation',
    approvalStatus: 'NOT_REQUIRED',
    status: res.ok ? 'COMPLETED' : 'FAILED',
    summary: res.ok ? `Completed ${action}.` : `Failed ${action}.`,
    error: res.ok ? null : (res.error || res.error_code),
    modifiedFiles: res.path ? [res.path] : (res.deleted ? [res.deleted] : []),
    backupIds,
    rollbackAvailable: Boolean(res.rollbackAvailable && backupIds.length > 0)
  });
  return res;
}

async function submitNaturalTask({ ownerId, request, directory = null }) {
  const plan = planner.planTask(request, { directory });
  if (!plan.ok) return plan;

  const task = monitor.createTask({
    ownerId,
    name: request.slice(0, 120),
    request,
    plan,
    status: monitor.STATUS.RUNNING
  });

  const steps = task.steps.map(s => ({ ...s }));
  const requiredApprovals = [];
  const errors = [];
  let succeeded = 0;
  let failed = 0;
  let pausedForApproval = false;

  for (let i = 0; i < steps.length; i++) {
    if (monitor.isCancelled(task.taskId)) {
      steps[i].status = 'Cancelled';
      monitor.clearCancel(task.taskId);
      break;
    }
    const st = steps[i];
    if (st.requiresApproval) {
      const approval = approvals.createAutomationApproval({
        ownerId,
        taskId: task.taskId,
        action: st.action,
        targetResource: st.targetResource || st.name,
        description: st.name,
        reason: st.approvalReason,
        payload: st.payload
      });
      st.status = 'Awaiting Approval';
      st.approvalId = approval.approvalId;
      requiredApprovals.push(approval.approvalId);
      pausedForApproval = true;
      break;
    }

    st.status = 'Running';
    monitor.updateTask(task.taskId, { steps, currentOperation: st.name });
    const res = await executeSingleAction({
      ownerId,
      taskId: task.taskId,
      action: st.action,
      payload: st.payload,
      permissionVerified: false
    });
    st.result = res;
    if (res.ok) {
      st.status = 'Completed';
      succeeded += 1;
    } else {
      st.status = 'Failed';
      st.error = res.error || res.error_code;
      errors.push(`${st.name}: ${st.error}`);
      failed += 1;
    }
  }

  let finalStatus = monitor.STATUS.COMPLETED;
  if (monitor.isCancelled(task.taskId)) finalStatus = monitor.STATUS.CANCELLED;
  else if (pausedForApproval) finalStatus = monitor.STATUS.AWAITING_APPROVAL;
  else if (failed > 0 && succeeded > 0) finalStatus = monitor.STATUS.PARTIALLY_COMPLETED;
  else if (failed > 0 && succeeded === 0) finalStatus = monitor.STATUS.FAILED;

  const updated = monitor.updateTask(task.taskId, {
    steps,
    status: finalStatus,
    requiredApprovals,
    errors,
    currentOperation: pausedForApproval ? 'Waiting for user approval' : finalStatus
  });

  history.recordEntry({
    ownerId,
    taskId: task.taskId,
    action: 'task:submit',
    category: 'planner',
    approvalStatus: pausedForApproval ? 'AWAITING_APPROVAL' : 'NOT_REQUIRED',
    status: finalStatus,
    summary: `Plan "${request.slice(0, 80)}" → ${finalStatus} (${succeeded} ok, ${failed} failed)`,
    error: errors.length ? errors[0] : null,
    rollbackAvailable: false
  });

  return { ok: true, task: updated, plan, requiredApprovals };
}

async function resolveApprovalAndExecute({ ownerId, approvalId, decision, confirmedDestructive = false, fromAgent = null }) {
  const res = approvals.decideAndConsume({
    approvalId,
    ownerId,
    decision,
    confirmedDestructive,
    fromAgent
  });
  if (!res.ok) return res;

  if (res.decision !== 'APPROVED') {
    history.recordEntry({
      ownerId,
      taskId: res.approval.taskId,
      action: res.approval.proposedAction,
      category: 'approval',
      approvalStatus: res.decision,
      status: res.decision,
      summary: `User ${res.decision.toLowerCase()} "${res.approval.proposedAction}".`,
      rollbackAvailable: false
    });
    if (res.approval.taskId?.startsWith('task_')) {
      monitor.updateTask(res.approval.taskId, { status: monitor.STATUS.CANCELLED, currentOperation: `Approval ${res.decision.toLowerCase()}` });
    }
    return { ok: true, decision: res.decision, approval: res.approval };
  }

  const bound = res.boundPayload;
  const execResult = await executeSingleAction({
    ownerId,
    taskId: bound?.taskId || res.approval.taskId,
    action: bound?.action || res.approval.proposedAction,
    payload: bound?.payload || {},
    permissionVerified: true
  });

  const backupIds = execResult.backupId ? [execResult.backupId] : (Array.isArray(execResult.backupIds) ? execResult.backupIds : []);
  history.recordEntry({
    ownerId,
    taskId: res.approval.taskId,
    action: res.approval.proposedAction,
    category: (res.approval.proposedAction || 'automation').split(':')[0],
    approvalStatus: 'APPROVED',
    status: execResult.ok ? 'COMPLETED' : 'FAILED',
    summary: execResult.ok ? `Executed approved ${res.approval.proposedAction}.` : `Approved ${res.approval.proposedAction} failed.`,
    error: execResult.ok ? null : (execResult.error || execResult.error_code),
    modifiedFiles: execResult.path ? [execResult.path] : (execResult.deleted ? [execResult.deleted] : []),
    backupIds,
    rollbackAvailable: Boolean(execResult.rollbackAvailable && backupIds.length > 0)
  });

  return { ok: execResult.ok, decision: 'APPROVED', approval: res.approval, execution: execResult };
}

function getDashboardSummary({ ownerId }) {
  const env = desktop.getEnvironmentStatus();
  const tasks = monitor.listTasks({ ownerId, limit: 20 });
  const pendingApprovals = approvals.listApprovals({ ownerId, status: 'PENDING' });
  const schedules = scheduler.listSchedules({ ownerId });
  const recentHistory = history.listHistory({ ownerId, limit: 10 });
  return {
    ok: true,
    environment: env,
    browserEngine: browser.getBrowserEngineStatus(),
    settings: policy.getAutomationSettings(),
    counts: {
      tasksTotal: tasks.length,
      tasksRunning: tasks.filter(t => t.status === monitor.STATUS.RUNNING).length,
      pendingApprovals: pendingApprovals.length,
      activeSchedules: schedules.filter(s => s.status === 'ACTIVE').length,
      recentHistory: recentHistory.length
    },
    recentTasks: tasks.slice(0, 6),
    recentHistory: recentHistory.slice(0, 6)
  };
}

module.exports = {
  desktop,
  apps,
  files,
  browser,
  terminal,
  devTools,
  documents,
  spreadsheets,
  scheduler,
  planner,
  monitor,
  approvals,
  history,
  rollback,
  policy,
  executeSingleAction,
  runActionWithPolicy,
  submitNaturalTask,
  resolveApprovalAndExecute,
  getDashboardSummary
};
