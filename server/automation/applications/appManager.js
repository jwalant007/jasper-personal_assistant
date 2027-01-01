/**
 * J.A.S.P.E.R. OS — Sprint 03 Part 02: Application Launching & Management
 *
 * Extends Sprint 01 localRuntime.ALLOWED_SAFE_APPS with:
 *   - Executable existence detection
 *   - Safe allow-listed launching via execFile (no shell interpolation)
 *   - Permitted running process listing (tasklist / ps)
 *   - Window focus via existing server/focus_window.ps1 helper
 *   - Protected-process-guarded close (always requires HIGH-risk approval)
 */
'use strict';

const os = require('os');
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { ALLOWED_SAFE_APPS } = require('../..//core/localRuntime');
const { isProtectedProcess } = require('../securityPolicy');
const { isCloudHeadless } = require('../desktop/desktopController');

const APP_REGISTRY = Object.freeze({
  ...ALLOWED_SAFE_APPS,
  chrome: {
    ...ALLOWED_SAFE_APPS.chrome,
    candidates: {
      win32: [
        'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
        'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe'
      ],
      linux: ['/usr/bin/google-chrome', '/usr/bin/chromium-browser', '/usr/bin/chromium'],
      darwin: ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']
    },
    processNames: ['chrome', 'google-chrome', 'chromium']
  },
  code: {
    ...ALLOWED_SAFE_APPS.code,
    candidates: {
      win32: [
        path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Microsoft VS Code', 'Code.exe'),
        'C:\\Program Files\\Microsoft VS Code\\Code.exe'
      ],
      linux: ['/usr/bin/code'],
      darwin: ['/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code']
    },
    processNames: ['code']
  },
  notepad: {
    ...ALLOWED_SAFE_APPS.notepad,
    candidates: { win32: ['C:\\Windows\\System32\\notepad.exe'] },
    processNames: ['notepad']
  },
  calculator: {
    ...ALLOWED_SAFE_APPS.calculator,
    candidates: { win32: ['C:\\Windows\\System32\\calc.exe'], linux: ['/usr/bin/gnome-calculator'] },
    processNames: ['calc', 'calculator', 'calculatorapp', 'gnome-calculator']
  },
  explorer: {
    ...ALLOWED_SAFE_APPS.explorer,
    candidates: { win32: ['C:\\Windows\\explorer.exe'] },
    processNames: ['explorer']
  },
  terminal: {
    ...ALLOWED_SAFE_APPS.terminal,
    candidates: { win32: ['C:\\Windows\\System32\\cmd.exe'] },
    processNames: ['windowsterminal', 'wt', 'cmd', 'powershell']
  }
});

function normalizeAppKey(raw) {
  return String(raw || '').trim().toLowerCase()
    .replace(/^(open|launch|start|close|focus|switch to)\s+/i, '')
    .replace(/\.exe$/i, '')
    .trim();
}

function resolveExecutable(appKey) {
  const spec = APP_REGISTRY[appKey];
  if (!spec) return null;
  const plat = os.platform();
  const candidates = spec.candidates?.[plat] || [];
  for (const c of candidates) {
    if (c && fs.existsSync(c)) return c;
  }
  return null;
}

function listRegistry() {
  const plat = os.platform();
  return Object.entries(APP_REGISTRY).map(([id, spec]) => {
    const exePath = resolveExecutable(id);
    const supportedOnPlatform = spec.platforms.includes(plat);
    return {
      id,
      label: spec.label,
      supportedOnPlatform,
      installed: Boolean(exePath),
      executablePath: exePath,
      protectedFromClose: (spec.processNames || []).some(isProtectedProcess)
    };
  });
}

function listRunningProcesses({ timeoutMs = 6000 } = {}) {
  return new Promise((resolve) => {
    const plat = os.platform();
    if (plat === 'win32') {
      execFile('tasklist.exe', ['/FO', 'CSV', '/NH'], { timeout: timeoutMs, windowsHide: true, maxBuffer: 1024 * 1024 }, (err, stdout) => {
        if (err) return resolve({ ok: false, error_code: 'PROCESS_LIST_FAILED', error: err.message, processes: [] });
        const rows = String(stdout || '').split(/\r?\n/).filter(Boolean).slice(0, 120).map(line => {
          const cols = line.split('","').map(c => c.replace(/^"|"$/g, ''));
          return { name: cols[0] || '', pid: Number(cols[1]) || null, memory: cols[4] || '', protected: isProtectedProcess(cols[0]) };
        }).filter(p => p.name);
        return resolve({ ok: true, platform: plat, processes: rows, total: rows.length });
      });
    } else {
      execFile('ps', ['-eo', 'pid,comm', '--no-headers'], { timeout: timeoutMs, maxBuffer: 512 * 1024 }, (err, stdout) => {
        if (err) return resolve({ ok: false, error_code: 'PROCESS_LIST_FAILED', error: err.message, processes: [] });
        const rows = String(stdout || '').split(/\r?\n/).filter(Boolean).slice(0, 120).map(line => {
          const m = line.trim().match(/^(\d+)\s+(.+)$/);
          if (!m) return null;
          return { pid: Number(m[1]), name: m[2].trim(), protected: isProtectedProcess(m[2].trim()) };
        }).filter(Boolean);
        return resolve({ ok: true, platform: plat, processes: rows, total: rows.length });
      });
    }
  });
}

async function isAppRunning(appName) {
  const key = normalizeAppKey(appName);
  const spec = APP_REGISTRY[key];
  if (!spec) return { ok: false, error_code: 'APP_NOT_ALLOWLISTED', error: `Application "${appName}" is not in the allowlist.` };
  const list = await listRunningProcesses();
  if (!list.ok) return list;
  const targets = new Set((spec.processNames || [key]).map(s => s.toLowerCase()));
  const matches = list.processes.filter(p => targets.has(p.name.toLowerCase().replace(/\.exe$/i, '')));
  return { ok: true, app: key, label: spec.label, running: matches.length > 0, instances: matches };
}

function launchApp(appName, { permissionVerified = false, args = [] } = {}) {
  const key = normalizeAppKey(appName);
  const spec = APP_REGISTRY[key];
  if (!spec) {
    return Promise.resolve({
      ok: false,
      error_code: 'APP_NOT_ALLOWLISTED',
      error: `Application "${appName}" is not in the allowlist. Arbitrary executables cannot be launched.`
    });
  }
  if (!permissionVerified) {
    return Promise.resolve({
      ok: false,
      error_code: 'PERMISSION_REQUIRED',
      error: `Explicit approval is required before launching "${spec.label}".`
    });
  }
  if (isCloudHeadless()) {
    return Promise.resolve({
      ok: false,
      error_code: 'HEADLESS_ENVIRONMENT',
      error: `Cannot launch GUI application "${spec.label}" inside a headless cloud runtime.`
    });
  }
  const exePath = resolveExecutable(key);
  if (!exePath) {
    return Promise.resolve({
      ok: false,
      error_code: 'APP_NOT_INSTALLED',
      error: `"${spec.label}" is not installed at a verified system path on ${os.platform()}.`
    });
  }
  const safeArgs = Array.isArray(args) ? args.filter(a => typeof a === 'string' && a.length < 300 && !/[;&|`$<>]/.test(a)).slice(0, 4) : [];

  return new Promise((resolve) => {
    try {
      const child = execFile(exePath, safeArgs, { detached: true, stdio: 'ignore', windowsHide: false }, () => {});
      child.unref();
      resolve({
        ok: true,
        app: key,
        label: spec.label,
        executablePath: exePath,
        pid: child.pid || null,
        launchedAt: new Date().toISOString()
      });
    } catch (err) {
      resolve({ ok: false, error_code: 'LAUNCH_FAILED', error: err.message });
    }
  });
}

function focusWindow(appName, { permissionVerified = false } = {}) {
  const key = normalizeAppKey(appName);
  const spec = APP_REGISTRY[key];
  if (!spec) {
    return Promise.resolve({ ok: false, error_code: 'APP_NOT_ALLOWLISTED', error: `Application "${appName}" is not allowlisted.` });
  }
  if (!permissionVerified) {
    return Promise.resolve({ ok: false, error_code: 'PERMISSION_REQUIRED', error: 'Approval required to focus window.' });
  }
  if (isCloudHeadless() || os.platform() !== 'win32') {
    return Promise.resolve({ ok: false, error_code: 'FOCUS_UNAVAILABLE', error: 'Window focusing is only supported on local Windows desktop.' });
  }
  const helper = path.resolve(__dirname, '..', '..', 'focus_window.ps1');
  if (!fs.existsSync(helper)) {
    return Promise.resolve({ ok: false, error_code: 'HELPER_MISSING', error: 'focus_window.ps1 helper is missing.' });
  }
  const target = spec.processNames?.[0] || key;
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-File', helper, '-ProcessName', target], { timeout: 6000, windowsHide: true }, (err) => {
      if (err) return resolve({ ok: false, error_code: 'FOCUS_FAILED', error: err.message });
      resolve({ ok: true, app: key, label: spec.label, focused: true });
    });
  });
}

function closeApp(appName, { permissionVerified = false } = {}) {
  const key = normalizeAppKey(appName);
  const spec = APP_REGISTRY[key];
  if (!spec) {
    return Promise.resolve({ ok: false, error_code: 'APP_NOT_ALLOWLISTED', error: `Application "${appName}" is not in the allowlist.` });
  }
  if ((spec.processNames || [key]).some(isProtectedProcess) || isProtectedProcess(key)) {
    return Promise.resolve({
      ok: false,
      error_code: 'PROTECTED_PROCESS',
      error: `Refusing to close protected OS or security process "${spec.label}".`
    });
  }
  if (!permissionVerified) {
    return Promise.resolve({
      ok: false,
      error_code: 'PERMISSION_REQUIRED',
      error: `Explicit confirmation is required before closing "${spec.label}" (unsaved work may be lost).`
    });
  }
  if (isCloudHeadless()) {
    return Promise.resolve({ ok: false, error_code: 'HEADLESS_ENVIRONMENT', error: 'Cannot close desktop apps in headless runtime.' });
  }
  const procName = (spec.processNames?.[0] || key);
  return new Promise((resolve) => {
    if (os.platform() === 'win32') {
      execFile('taskkill.exe', ['/IM', `${procName}.exe`], { timeout: 6000, windowsHide: true }, (err, stdout, stderr) => {
        if (err) return resolve({ ok: false, error_code: 'CLOSE_FAILED', error: stderr || err.message });
        resolve({ ok: true, app: key, label: spec.label, closed: true, message: String(stdout || '').trim() });
      });
    } else {
      execFile('pkill', ['-TERM', '-x', procName], { timeout: 6000 }, (err) => {
        if (err) return resolve({ ok: false, error_code: 'CLOSE_FAILED', error: err.message });
        resolve({ ok: true, app: key, label: spec.label, closed: true });
      });
    }
  });
}

module.exports = {
  APP_REGISTRY,
  normalizeAppKey,
  resolveExecutable,
  listRegistry,
  listRunningProcesses,
  isAppRunning,
  launchApp,
  focusWindow,
  closeApp
};
