/**
 * J.A.S.P.E.R. OS — Sprint 03 Part 01: Desktop Automation Framework
 *
 * Modular platform abstraction (win32 primary, linux/darwin adapters ready).
 * Honestly detects runtime capabilities & reports unavailable features instead of faking them.
 */
'use strict';

const os = require('os');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { DATA_DIR, ensureDir } = require('../../os4/storage');

const SCREENSHOT_DIR = path.join(DATA_DIR, 'automation_screenshots');

const sessions = new Map();

function detectPlatformAdapter() {
  const platform = os.platform();
  if (platform === 'win32') return 'windows';
  if (platform === 'darwin') return 'macos';
  if (platform === 'linux') return 'linux';
  return 'unknown';
}

function isCloudHeadless() {
  return Boolean(process.env.RENDER || (os.platform() === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY));
}

function getEnvironmentStatus() {
  const platform = os.platform();
  const adapter = detectPlatformAdapter();
  const headless = isCloudHeadless();
  const totalMem = os.totalmem();
  const freeMem = os.freemem();

  return {
    adapter,
    platform,
    arch: os.arch(),
    release: os.release(),
    hostname: os.hostname(),
    nodeVersion: process.version,
    cpuCores: os.cpus().length,
    ramTotalGb: +(totalMem / (1024 ** 3)).toFixed(2),
    ramFreeMb: Math.round(freeMem / (1024 ** 2)),
    ramUsedPct: Math.round(((totalMem - freeMem) / totalMem) * 100),
    uptimeSec: Math.round(os.uptime()),
    isCloudHeadless: headless,
    capabilities: {
      appManagement: !headless && ['win32', 'linux', 'darwin'].includes(platform),
      windowFocus: !headless && platform === 'win32',
      screenshot: !headless && platform === 'win32',
      fileManagement: true,
      terminalAllowlist: true,
      browserFetch: true,
      browserHeadlessGui: false, // Playwright/Puppeteer GUI driver reported honestly below
      documents: true,
      spreadsheets: true,
      scheduler: true
    },
    activeSessions: sessions.size,
    checkedAt: new Date().toISOString()
  };
}

function createSession({ ownerId, label = 'desktop-session' } = {}) {
  const owner = String(ownerId || '').trim().toLowerCase();
  const sessionId = `ds_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const env = getEnvironmentStatus();
  const session = {
    sessionId,
    ownerId: owner,
    label: String(label).slice(0, 80),
    adapter: env.adapter,
    state: 'ACTIVE',
    createdAt: new Date().toISOString(),
    lastActionAt: null,
    actionCount: 0
  };
  sessions.set(sessionId, session);
  return session;
}

function listSessions({ ownerId } = {}) {
  const owner = String(ownerId || '').trim().toLowerCase();
  return [...sessions.values()].filter(s => s.ownerId === owner);
}

function closeSession({ ownerId, sessionId } = {}) {
  const s = sessions.get(sessionId);
  if (!s) return { ok: false, statusCode: 404, error: 'Session not found.' };
  if (s.ownerId !== String(ownerId || '').trim().toLowerCase()) {
    return { ok: false, statusCode: 403, error: 'Cannot close another user\'s session.' };
  }
  s.state = 'CLOSED';
  sessions.delete(sessionId);
  return { ok: true, session: s };
}

function captureScreenshot({ ownerId } = {}) {
  const env = getEnvironmentStatus();
  if (!env.capabilities.screenshot) {
    return {
      ok: false,
      error_code: 'SCREENSHOT_UNAVAILABLE',
      error: env.isCloudHeadless
        ? 'Desktop screenshots are unavailable in a headless cloud environment.'
        : `Screenshot capture adapter is not currently available on platform "${env.platform}".`,
      capabilities: env.capabilities
    };
  }
  ensureDir(SCREENSHOT_DIR);
  const fileName = `shot_${Date.now()}_${crypto.randomBytes(3).toString('hex')}.png`;
  const target = path.join(SCREENSHOT_DIR, fileName);

  // Safe static PowerShell screenshot script using .NET System.Drawing (no user input interpolated)
  const psScript = [
    'Add-Type -AssemblyName System.Windows.Forms,System.Drawing;',
    '$b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds;',
    '$bmp = New-Object System.Drawing.Bitmap $b.Width,$b.Height;',
    '$g = [System.Drawing.Graphics]::FromImage($bmp);',
    '$g.CopyFromScreen($b.Location,[System.Drawing.Point]::Empty,$b.Size);',
    `$bmp.Save('${target.replace(/'/g, "''")}',[System.Drawing.Imaging.ImageFormat]::Png);`,
    '$g.Dispose();$bmp.Dispose();'
  ].join(' ');

  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psScript], { timeout: 10000, windowsHide: true }, (err) => {
      if (err || !fs.existsSync(target)) {
        return resolve({
          ok: false,
          error_code: 'SCREENSHOT_FAILED',
          error: err ? err.message : 'Display capture produced no output file (session may be locked or non-interactive).'
        });
      }
      const stat = fs.statSync(target);
      return resolve({
        ok: true,
        ownerId: String(ownerId || '').toLowerCase(),
        fileName,
        sizeBytes: stat.size,
        capturedAt: new Date().toISOString()
      });
    });
  });
}

module.exports = {
  detectPlatformAdapter,
  isCloudHeadless,
  getEnvironmentStatus,
  createSession,
  listSessions,
  closeSession,
  captureScreenshot
};
