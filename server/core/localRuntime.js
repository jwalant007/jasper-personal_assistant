/**
 * J.A.S.P.E.R. Sprint 01 — Part 4: Dedicated Local Execution Runtime
 *
 * Responsibilities:
 *   - Local system monitoring (CPU, RAM, uptime, platform, arch)
 *   - Local file management strictly restricted to authorized directories
 *   - Safe allow-listed application control validation (no raw shell interpolation)
 *   - Local script execution guard (fail-closed without verified sandbox runner)
 *   - Local AI inference availability probe (Ollama localhost, honest status)
 *   - Local paired device integration status (TV / Android ADB)
 *
 * Security invariants:
 *   - Never executes arbitrary shell commands without validation and approval.
 *   - Rejects unauthorized directories, path traversal, symlinks escaping root, and sensitive files.
 *   - Requires explicit permissionVerified flag for MEDIUM/HIGH state-changing actions.
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { WORKSPACE_ROOT, isSensitiveName } = require('../os4/storage');
const { logEvent } = require('./logger');

const ALLOWED_SAFE_APPS = Object.freeze({
  notepad: { label: 'Notepad', platforms: ['win32'], command: 'notepad.exe' },
  calculator: { label: 'Calculator', platforms: ['win32', 'linux', 'darwin'], command: 'calc.exe' },
  explorer: { label: 'File Explorer', platforms: ['win32'], command: 'explorer.exe' },
  code: { label: 'VS Code', platforms: ['win32', 'linux', 'darwin'], command: 'code' },
  chrome: { label: 'Google Chrome', platforms: ['win32', 'linux', 'darwin'], command: 'chrome' },
  terminal: { label: 'Terminal', platforms: ['win32', 'linux', 'darwin'], command: 'wt.exe' }
});

function getAuthorizedDirectories() {
  const dirs = [WORKSPACE_ROOT];
  const extra = process.env.JASPER_LOCAL_ALLOWED_DIRS || '';
  if (extra.trim()) {
    for (const part of extra.split(path.delimiter)) {
      const cleaned = part.trim();
      if (cleaned && path.isAbsolute(cleaned)) {
        dirs.push(path.resolve(cleaned));
      }
    }
  }
  return [...new Set(dirs)];
}

function isPathAuthorized(targetPath) {
  if (!targetPath || typeof targetPath !== 'string' || targetPath.includes('\0')) return false;
  const resolved = path.resolve(targetPath);
  const allowed = getAuthorizedDirectories();
  const insideAllowed = allowed.some(root => resolved === root || resolved.startsWith(root + path.sep));
  if (!insideAllowed) return false;

  // Reject any sensitive file/folder segment (.env, keys, auth stores, .git, etc.)
  const segments = resolved.split(path.sep).filter(Boolean);
  if (segments.some(seg => isSensitiveName(seg))) return false;

  // Realpath check prevents symlink escapes
  try {
    if (fs.existsSync(resolved)) {
      const real = fs.realpathSync(resolved);
      if (!allowed.some(root => real === root || real.startsWith(root + path.sep))) return false;
    }
  } catch {
    return false;
  }
  return true;
}

function createLocalRuntime(deps = {}) {
  const { codeSandboxEngine, tvController, phoneController, ollamaBridge } = deps;

  function getSystemTelemetry() {
    const totalMem = os.totalmem();
    const freeMem = os.freemem();
    const usedPct = Math.round(((totalMem - freeMem) / totalMem) * 100);
    return {
      platform: os.platform(),
      arch: os.arch(),
      hostname: os.hostname(),
      cpuCores: os.cpus().length,
      ramTotalGb: +(totalMem / (1024 ** 3)).toFixed(2),
      ramFreeMb: Math.round(freeMem / (1024 ** 2)),
      ramUsedPct: usedPct,
      uptimeSec: Math.round(os.uptime())
    };
  }

  function listAuthorizedFiles(targetDir = WORKSPACE_ROOT) {
    const resolved = path.resolve(targetDir || WORKSPACE_ROOT);
    if (!isPathAuthorized(resolved)) {
      return {
        ok: false,
        error_code: 'DIRECTORY_NOT_AUTHORIZED',
        error: `Access denied: "${targetDir}" is outside authorized directories or contains restricted segments.`
      };
    }
    try {
      const entries = fs.readdirSync(resolved, { withFileTypes: true });
      const items = entries
        .filter(e => !isSensitiveName(e.name))
        .map(e => ({ name: e.name, type: e.isDirectory() ? 'dir' : 'file' }));
      return {
        ok: true,
        root: path.basename(resolved),
        directoryCount: items.filter(i => i.type === 'dir').length,
        fileCount: items.filter(i => i.type === 'file').length,
        sample: items.slice(0, 20)
      };
    } catch (err) {
      return { ok: false, error_code: 'LOCAL_FS_ERROR', error: err.message };
    }
  }

  function readLocalDocumentMetadata(filePath) {
    if (!isPathAuthorized(filePath)) {
      return { ok: false, error_code: 'DIRECTORY_NOT_AUTHORIZED', error: 'File path is outside authorized directories or sensitive.' };
    }
    const resolved = path.resolve(filePath);
    if (!fs.existsSync(resolved)) {
      return { ok: false, error_code: 'FILE_NOT_FOUND', error: 'Requested file does not exist.' };
    }
    const stat = fs.statSync(resolved);
    if (!stat.isFile()) {
      return { ok: false, error_code: 'NOT_A_FILE', error: 'Target path is not a regular file.' };
    }
    return {
      ok: true,
      name: path.basename(resolved),
      sizeBytes: stat.size,
      modifiedAt: stat.mtime.toISOString(),
      sensitivity: 'PRIVATE_LOCAL'
    };
  }

  function validateAppLaunch(rawAppName, { permissionVerified = false } = {}) {
    const key = String(rawAppName || '').trim().toLowerCase()
      .replace(/^(open|launch|start|run)\s+/i, '')
      .replace(/\.exe$/i, '')
      .trim();
    const spec = ALLOWED_SAFE_APPS[key];
    if (!spec) {
      return {
        ok: false,
        error_code: 'APP_NOT_ALLOWLISTED',
        error: `Application "${rawAppName}" is not in the safe local allow-list. Arbitrary command execution is blocked.`
      };
    }
    if (!permissionVerified) {
      return {
        ok: false,
        error_code: 'PERMISSION_REQUIRED',
        error: `Explicit approval is required before launching "${spec.label}" on the local machine.`
      };
    }
    const supportedHere = spec.platforms.includes(os.platform());
    return {
      ok: true,
      app: key,
      label: spec.label,
      command: spec.command,
      supportedOnHost: supportedHere,
      note: supportedHere
        ? `Validated safe launch request for ${spec.label} (no raw shell execution performed by CORE).`
        : `${spec.label} is not supported on platform ${os.platform()}.`
    };
  }

  function getDeviceStatus() {
    const tvConnected = Boolean(tvController?.isConnected?.() || tvController?.getStatus?.()?.connected);
    const phoneConnected = Boolean(phoneController?.isConnected?.() || phoneController?.getStatus?.()?.connected);
    return {
      host: `${os.platform()}/${os.arch()}`,
      tvConnected,
      phoneConnected
    };
  }

  function getLocalAiStatus() {
    const configuredUrl = process.env.OLLAMA_URL || process.env.OLLAMA_HOST || '';
    const isCloud = Boolean(process.env.RENDER || process.env.NODE_ENV === 'production');
    const available = Boolean(!isCloud && (ollamaBridge?.isAvailable?.() || configuredUrl));
    return {
      available,
      provider: 'ollama',
      reason: isCloud
        ? 'Local AI (Ollama) is not reachable directly from Render Cloud runtime.'
        : (available ? 'Local Ollama runtime configured.' : 'Ollama not configured on local workstation.')
    };
  }

  function getSandboxStatus() {
    return codeSandboxEngine?.getStatus?.() || {
      enabled: false,
      mode: 'disabled',
      message: 'Code execution sandbox disabled fail-closed.'
    };
  }

  async function executeLocalOperation({ action, targetResource = '', payload = {}, permissionVerified = false, fromCore = false } = {}) {
    if (!fromCore) {
      logEvent('warn', 'local_runtime.unauthorized_call', { action });
      return { ok: false, error_code: 'AUTH_FAILURE', error: 'Local execution runtime only accepts CORE-authenticated requests.' };
    }

    if (action === 'automation:files_preview' || action === 'automation:files_list') {
      return listAuthorizedFiles(payload.directory || WORKSPACE_ROOT);
    }
    if (action === 'automation:device_status') {
      return { ok: true, devices: getDeviceStatus(), telemetry: getSystemTelemetry() };
    }
    if (action === 'automation:code_studio_status') {
      return { ok: true, sandbox: getSandboxStatus() };
    }
    if (action === 'sentinel:system_monitor' || action === 'sentinel:security_audit') {
      return { ok: true, telemetry: getSystemTelemetry(), sandbox: getSandboxStatus() };
    }
    if (action === 'automation:app_control') {
      return validateAppLaunch(payload.appName || targetResource, { permissionVerified });
    }
    if (action === 'automation:script_run') {
      if (!permissionVerified) {
        return { ok: false, error_code: 'PERMISSION_REQUIRED', error: 'Explicit approval required before script execution.' };
      }
      const sb = getSandboxStatus();
      if (!sb.enabled) {
        return { ok: false, error_code: 'SANDBOX_DISABLED', error: sb.message || 'Sandbox runner not connected (fail-closed).' };
      }
      return { ok: true, sandbox: sb, message: 'Sandbox runner validated and ready.' };
    }
    if (action === 'automation:local_doc_metadata') {
      return readLocalDocumentMetadata(payload.filePath || targetResource);
    }

    // All other mutating local operations strictly require explicit approval
    if (!permissionVerified) {
      return {
        ok: false,
        error_code: 'PERMISSION_REQUIRED',
        error: `Action "${action}" modifies local state and requires explicit user approval.`
      };
    }

    return {
      ok: true,
      action,
      targetResource,
      message: `Validated approved local action "${action}" for "${targetResource}".`
    };
  }

  return {
    ALLOWED_SAFE_APPS,
    getAuthorizedDirectories,
    isPathAuthorized,
    getSystemTelemetry,
    listAuthorizedFiles,
    readLocalDocumentMetadata,
    validateAppLaunch,
    getDeviceStatus,
    getLocalAiStatus,
    getSandboxStatus,
    executeLocalOperation,
    getStatus: () => ({
      mode: 'LOCAL',
      authorizedDirectories: getAuthorizedDirectories(),
      telemetry: getSystemTelemetry(),
      localAi: getLocalAiStatus(),
      sandbox: getSandboxStatus(),
      devices: getDeviceStatus()
    })
  };
}

module.exports = {
  ALLOWED_SAFE_APPS,
  getAuthorizedDirectories,
  isPathAuthorized,
  createLocalRuntime
};
