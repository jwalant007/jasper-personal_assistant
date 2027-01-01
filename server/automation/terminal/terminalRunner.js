/**
 * J.A.S.P.E.R. OS — Sprint 03 Part 07: Controlled Terminal Execution Engine
 *
 * Security invariants:
 *   - Uses execFile with strict argument arrays (shell: false) — ZERO shell interpolation
 *   - Strict command allowlist + per-command argument validation
 *   - Rejects shell metacharacters, privilege escalation, and destructive commands
 *   - Restricted working directory inside authorized workspace root
 *   - Timeout enforcement, secret-redacted stdout/stderr, command history per user
 *   - Never executes commands sourced from untrusted webpages automatically
 */
'use strict';

const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { WORKSPACE_ROOT } = require('../../os4/storage');
const { checkFilePath, sanitizeCommandOutput, getAutomationSettings } = require('../securityPolicy');

const COMMAND_ALLOWLIST = Object.freeze({
  git: {
    label: 'Git (read-only status/diff/log)',
    allowedSubcommands: ['status', 'diff', 'log', 'branch', 'rev-parse'],
    risk: 'LOW',
    executable: 'git'
  },
  node: {
    label: 'Node.js version/check',
    allowedFlags: ['-v', '--version', '--check'],
    risk: 'MEDIUM',
    executable: process.execPath
  },
  npm: {
    label: 'npm safe scripts (test/build/audit)',
    allowedSubcommands: ['test', 'run', 'audit', '-v', '--version'],
    allowedRunScripts: ['build', 'build:client', 'test'],
    risk: 'MEDIUM',
    executable: os.platform() === 'win32' ? 'npm.cmd' : 'npm'
  },
  hostname: { label: 'System hostname', allowedArgs: [], risk: 'LOW', executable: 'hostname' },
  whoami: { label: 'Current OS user', allowedArgs: [], risk: 'LOW', executable: 'whoami' }
});

const SHELL_META_RX = /[;&|`$<>!(){}\r\n]/;
const BLOCKED_ARGS_RX = /\b(sudo|su|runas|chmod\s+777|rm\s+-rf|del\s+\/[fsq]|format\s+[a-z]:|mkfs|shutdown|reboot|reg\s+delete|push\s+--force|--no-verify|commit)\b/i;

const runningProcs = new Map();
const commandHistory = [];
const MAX_HISTORY = 200;

function validateCommand(rawCommand, rawArgs = []) {
  const cmdKey = String(rawCommand || '').trim().toLowerCase();
  const spec = COMMAND_ALLOWLIST[cmdKey];
  if (!spec) {
    return {
      ok: false,
      error_code: 'COMMAND_NOT_ALLOWLISTED',
      error: `Command "${cmdKey}" is not allowed. Permitted: ${Object.keys(COMMAND_ALLOWLIST).join(', ')}.`
    };
  }
  const args = Array.isArray(rawArgs) ? rawArgs.map(String) : [];
  if (args.length > 12) return { ok: false, error_code: 'TOO_MANY_ARGS', error: 'Maximum 12 arguments allowed.' };

  for (const arg of args) {
    if (arg.length > 240 || SHELL_META_RX.test(arg) || BLOCKED_ARGS_RX.test(arg) || arg.includes('\0')) {
      return {
        ok: false,
        error_code: 'UNSAFE_ARGUMENT',
        error: `Rejected unsafe argument pattern in "${arg.slice(0, 60)}".`
      };
    }
  }

  // Per-command semantic restrictions
  if (cmdKey === 'git') {
    const sub = args[0] || 'status';
    if (!spec.allowedSubcommands.includes(sub)) {
      return { ok: false, error_code: 'SUBCOMMAND_BLOCKED', error: `Git subcommand "${sub}" is blocked. Only read-only (${spec.allowedSubcommands.join(', ')}) are permitted.` };
    }
  }
  if (cmdKey === 'node') {
    const flag = args[0] || '-v';
    if (!spec.allowedFlags.includes(flag)) {
      return { ok: false, error_code: 'FLAG_BLOCKED', error: `Node flag "${flag}" is blocked. Permitted: ${spec.allowedFlags.join(', ')}.` };
    }
  }
  if (cmdKey === 'npm') {
    const sub = args[0] || '--version';
    if (!spec.allowedSubcommands.includes(sub)) {
      return { ok: false, error_code: 'SUBCOMMAND_BLOCKED', error: `npm subcommand "${sub}" is blocked.` };
    }
    if (sub === 'run' && !spec.allowedRunScripts.includes(args[1])) {
      return { ok: false, error_code: 'SCRIPT_BLOCKED', error: `npm run script "${args[1] || ''}" is not allowlisted.` };
    }
  }
  if (spec.allowedArgs && args.length > 0) {
    return { ok: false, error_code: 'ARGS_NOT_ALLOWED', error: `${cmdKey} accepts no arguments.` };
  }

  return { ok: true, cmdKey, spec, args, executable: spec.executable, risk: spec.risk };
}

function previewCommand({ command, args = [], cwd = WORKSPACE_ROOT } = {}) {
  const val = validateCommand(command, args);
  if (!val.ok) return val;
  const cwdCheck = checkFilePath(cwd || WORKSPACE_ROOT, { mustExist: true });
  if (!cwdCheck.ok) return cwdCheck;
  return {
    ok: true,
    preview: `${val.cmdKey} ${val.args.join(' ')}`.trim(),
    executable: val.executable,
    args: val.args,
    cwd: cwdCheck.resolved,
    risk: val.risk,
    shellUsed: false,
    requiresApproval: val.risk !== 'LOW'
  };
}

function executeCommand({ ownerId, command, args = [], cwd = WORKSPACE_ROOT, timeoutMs = null, permissionVerified = false, fromUntrustedContent = false } = {}) {
  if (fromUntrustedContent) {
    return Promise.resolve({
      ok: false,
      error_code: 'UNTRUSTED_COMMAND_BLOCKED',
      error: 'Commands originating from webpages or untrusted content can never execute automatically.'
    });
  }
  const val = validateCommand(command, args);
  if (!val.ok) return Promise.resolve(val);
  if (val.risk !== 'LOW' && !permissionVerified) {
    return Promise.resolve({
      ok: false,
      error_code: 'PERMISSION_REQUIRED',
      error: `Explicit approval is required to execute "${val.cmdKey} ${val.args.join(' ')}".`
    });
  }
  const cwdCheck = checkFilePath(cwd || WORKSPACE_ROOT, { mustExist: true });
  if (!cwdCheck.ok) return Promise.resolve(cwdCheck);

  const settings = getAutomationSettings();
  const effTimeout = Math.max(1000, Math.min(settings.maxTerminalTimeoutMs, Number(timeoutMs) || settings.maxTerminalTimeoutMs));
  const execId = `cmd_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const startedAt = Date.now();

  return new Promise((resolve) => {
    const child = execFile(val.executable, val.args, {
      cwd: cwdCheck.resolved,
      timeout: effTimeout,
      shell: false,
      windowsHide: true,
      maxBuffer: 512 * 1024
    }, (err, stdout, stderr) => {
      runningProcs.delete(execId);
      const durationMs = Date.now() - startedAt;
      const exitCode = err ? (typeof err.code === 'number' ? err.code : 1) : 0;
      const timedOut = Boolean(err?.killed);
      const entry = {
        execId,
        ownerId: String(ownerId || '').toLowerCase(),
        command: val.cmdKey,
        args: val.args,
        cwd: cwdCheck.resolved,
        exitCode,
        timedOut,
        durationMs,
        stdout: sanitizeCommandOutput(stdout),
        stderr: sanitizeCommandOutput(stderr || (err && !stdout ? err.message : '')),
        timestamp: new Date().toISOString()
      };
      commandHistory.unshift(entry);
      if (commandHistory.length > MAX_HISTORY) commandHistory.pop();
      resolve({ ok: exitCode === 0 && !timedOut, ...entry });
    });

    runningProcs.set(execId, {
      execId,
      ownerId: String(ownerId || '').toLowerCase(),
      command: val.cmdKey,
      pid: child.pid,
      child,
      startedAt: new Date().toISOString()
    });
  });
}

function listRunning({ ownerId } = {}) {
  const owner = String(ownerId || '').toLowerCase();
  return [...runningProcs.values()]
    .filter(p => p.ownerId === owner)
    .map(p => ({ execId: p.execId, command: p.command, pid: p.pid, startedAt: p.startedAt }));
}

function stopProcess({ ownerId, execId, permissionVerified = false } = {}) {
  if (!permissionVerified) return { ok: false, error_code: 'PERMISSION_REQUIRED', error: 'Approval required to stop process.' };
  const p = runningProcs.get(execId);
  if (!p) return { ok: false, statusCode: 404, error: 'Running process not found.' };
  if (p.ownerId !== String(ownerId || '').toLowerCase()) return { ok: false, statusCode: 403, error: 'Cannot stop another user\'s process.' };
  try {
    p.child.kill('SIGTERM');
    runningProcs.delete(execId);
    return { ok: true, stoppedExecId: execId };
  } catch (err) {
    return { ok: false, error_code: 'STOP_FAILED', error: err.message };
  }
}

function getHistory({ ownerId, limit = 50 } = {}) {
  const owner = String(ownerId || '').toLowerCase();
  return commandHistory.filter(h => h.ownerId === owner).slice(0, Math.min(100, Math.max(1, Number(limit) || 50)));
}

module.exports = {
  COMMAND_ALLOWLIST,
  validateCommand,
  previewCommand,
  executeCommand,
  listRunning,
  stopProcess,
  getHistory
};
