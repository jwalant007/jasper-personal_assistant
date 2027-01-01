/**
 * J.A.S.P.E.R. OS — Sprint 03 Central Automation Security Policy
 *
 * Enforces:
 *   - 3-tier automation risk classification (LOW / MEDIUM / HIGH) mapped to CORE permissions
 *   - Authorized directory enforcement (reuses Sprint 01 localRuntime)
 *   - Domain allowlist / SSRF / private-IP / sensitive-site restrictions for browser automation
 *   - Command allowlist + argument array validation (no shell interpolation, no injection)
 *   - Protected OS / security process blocklist
 *   - User automation settings (safety invariants hard-locked)
 */
'use strict';

const fs = require('fs');
const path = require('path');
const dns = require('dns');
const { readJson, writeJsonAtomic, WORKSPACE_ROOT, isSensitiveName } = require('../os4/storage');
const { getAuthorizedDirectories, isPathAuthorized } = require('../core/localRuntime');
const { redactString } = require('../core/logger');

const SETTINGS_FILE = 'automation_settings.json';

const RISK = Object.freeze({
  LOW: 'LOW',
  MEDIUM: 'MEDIUM',
  HIGH: 'HIGH'
});

const AUTOMATION_ACTION_RISK = Object.freeze({
  // LOW RISK — read-only / inspection
  'desktop:status': RISK.LOW,
  'desktop:screenshot': RISK.LOW,
  'apps:list': RISK.LOW,
  'apps:status': RISK.LOW,
  'files:list': RISK.LOW,
  'files:read': RISK.LOW,
  'files:search': RISK.LOW,
  'files:preview': RISK.LOW,
  'files:metadata': RISK.LOW,
  'browser:status': RISK.LOW,
  'browser:navigate': RISK.LOW,
  'browser:read': RISK.LOW,
  'browser:search': RISK.LOW,
  'browser:tabs': RISK.LOW,
  'dev:inspect': RISK.LOW,
  'dev:read': RISK.LOW,
  'dev:analyze': RISK.LOW,
  'dev:git_status': RISK.LOW,
  'dev:git_diff': RISK.LOW,
  'docs:read': RISK.LOW,
  'docs:summarize': RISK.LOW,
  'sheets:read': RISK.LOW,
  'sheets:analyze': RISK.LOW,
  'terminal:history': RISK.LOW,
  'terminal:processes': RISK.LOW,

  // MEDIUM RISK — reversible/scoped creation, editing, movement, approved dev commands
  'apps:launch': RISK.MEDIUM,
  'apps:focus': RISK.MEDIUM,
  'files:create': RISK.MEDIUM,
  'files:mkdir': RISK.MEDIUM,
  'files:rename': RISK.MEDIUM,
  'files:move': RISK.MEDIUM,
  'files:copy': RISK.MEDIUM,
  'files:organize': RISK.MEDIUM,
  'dev:create': RISK.MEDIUM,
  'dev:edit': RISK.MEDIUM,
  'dev:test': RISK.MEDIUM,
  'dev:build': RISK.MEDIUM,
  'docs:create': RISK.MEDIUM,
  'docs:edit': RISK.MEDIUM,
  'docs:convert': RISK.MEDIUM,
  'sheets:create': RISK.MEDIUM,
  'sheets:edit': RISK.MEDIUM,
  'sheets:export': RISK.MEDIUM,
  'terminal:exec': RISK.MEDIUM,
  'browser:fill_preview': RISK.MEDIUM,
  'settings:update': RISK.MEDIUM,

  // HIGH RISK — destructive, irreversible, external submission, closing apps, software install
  'apps:close': RISK.HIGH,
  'files:delete': RISK.HIGH,
  'files:overwrite': RISK.HIGH,
  'browser:submit_form': RISK.HIGH,
  'browser:click_action': RISK.HIGH,
  'browser:upload': RISK.HIGH,
  'browser:purchase': RISK.HIGH,
  'terminal:modify': RISK.HIGH,
  'terminal:kill': RISK.HIGH,
  'terminal:install': RISK.HIGH,
  'schedule:high_risk': RISK.HIGH,
  'rollback:restore': RISK.MEDIUM
});

const PROTECTED_PROCESSES = new Set([
  'system', 'smss', 'csrss', 'wininit', 'services', 'lsass', 'winlogon', 'svchost',
  'explorer', 'dwm', 'msmpeng', 'mssense', 'securityhealthservice', 'securityhealthsystray',
  'defender', 'crowdstrike', 'falcon', 'avast', 'norton', 'bitdefender', 'kaspersky',
  'systemd', 'init', 'kernel', 'launchd', 'sshd', 'sudo', 'polkitd'
]);

const DEFAULT_SENSITIVE_DOMAINS = Object.freeze([
  'paypal.com', 'stripe.com', 'chase.com', 'bankofamerica.com', 'wellsfargo.com',
  'citibank.com', 'hdfcbank.com', 'icicibank.com', 'sbi.co.in', 'coinbase.com',
  'binance.com', 'accounts.google.com', 'login.microsoftonline.com', 'appleid.apple.com',
  'github.com/settings', 'console.aws.amazon.com', 'dashboard.render.com'
]);

const DEFAULT_ALLOWED_DOMAINS = Object.freeze([
  'wikipedia.org', 'en.wikipedia.org', 'developer.mozilla.org', 'nodejs.org',
  'docs.python.org', 'react.dev', 'vite.dev', 'github.com', 'stackoverflow.com',
  'example.com', 'httpbin.org', 'news.ycombinator.com', 'arxiv.org', 'openstreetmap.org',
  'duckduckgo.com', 'open-meteo.com', 'nasa.gov'
]);

const SYSTEM_DIR_BLOCKLIST_WIN = [
  'c:\\windows', 'c:\\program files', 'c:\\program files (x86)', 'c:\\programdata',
  'c:\\system volume information', 'c:\\$recycle.bin', 'c:\\recovery'
];
const SYSTEM_DIR_BLOCKLIST_POSIX = [
  '/etc', '/bin', '/sbin', '/usr/bin', '/usr/sbin', '/boot', '/dev', '/proc', '/sys', '/root', '/var/run'
];

const DEFAULT_AUTOMATION_SETTINGS = Object.freeze({
  schedulerDisabledAll: false,
  allowedDomains: [...DEFAULT_ALLOWED_DOMAINS],
  blockedDomains: [],
  allowLoopbackBrowser: false,
  maxTerminalTimeoutMs: 15000,
  requireApprovalForMedium: true,
  // Hard-locked safety invariants (cannot be disabled via settings API)
  requireApprovalForHigh: true,
  allowArbitraryShell: false,
  allowFinancialAutoSubmit: false,
  allowCaptchaBypass: false
});

function getAutomationSettings() {
  const saved = readJson(SETTINGS_FILE, {});
  const allowedDomains = Array.isArray(saved?.allowedDomains)
    ? [...new Set(saved.allowedDomains.map(d => String(d).trim().toLowerCase()).filter(Boolean))].slice(0, 100)
    : [...DEFAULT_ALLOWED_DOMAINS];
  const blockedDomains = Array.isArray(saved?.blockedDomains)
    ? [...new Set(saved.blockedDomains.map(d => String(d).trim().toLowerCase()).filter(Boolean))].slice(0, 100)
    : [];
  const timeout = Number(saved?.maxTerminalTimeoutMs);
  return {
    schedulerDisabledAll: Boolean(saved?.schedulerDisabledAll),
    allowedDomains,
    blockedDomains,
    allowLoopbackBrowser: Boolean(saved?.allowLoopbackBrowser),
    maxTerminalTimeoutMs: Number.isFinite(timeout) ? Math.max(1000, Math.min(30000, timeout)) : 15000,
    requireApprovalForMedium: typeof saved?.requireApprovalForMedium === 'boolean' ? saved.requireApprovalForMedium : true,
    requireApprovalForHigh: true,
    allowArbitraryShell: false,
    allowFinancialAutoSubmit: false,
    allowCaptchaBypass: false
  };
}

function updateAutomationSettings(patch = {}) {
  const cur = getAutomationSettings();
  const warnings = [];
  if (patch.requireApprovalForHigh === false) warnings.push('HIGH-risk approval cannot be disabled.');
  if (patch.allowArbitraryShell === true) warnings.push('Arbitrary shell execution cannot be enabled.');
  if (patch.allowFinancialAutoSubmit === true) warnings.push('Automatic financial submission cannot be enabled.');
  if (patch.allowCaptchaBypass === true) warnings.push('CAPTCHA/access-control bypass cannot be enabled.');

  const next = {
    schedulerDisabledAll: typeof patch.schedulerDisabledAll === 'boolean' ? patch.schedulerDisabledAll : cur.schedulerDisabledAll,
    allowedDomains: Array.isArray(patch.allowedDomains)
      ? [...new Set(patch.allowedDomains.map(d => String(d).trim().toLowerCase()).filter(Boolean))].slice(0, 100)
      : cur.allowedDomains,
    blockedDomains: Array.isArray(patch.blockedDomains)
      ? [...new Set(patch.blockedDomains.map(d => String(d).trim().toLowerCase()).filter(Boolean))].slice(0, 100)
      : cur.blockedDomains,
    allowLoopbackBrowser: typeof patch.allowLoopbackBrowser === 'boolean' ? patch.allowLoopbackBrowser : cur.allowLoopbackBrowser,
    maxTerminalTimeoutMs: patch.maxTerminalTimeoutMs !== undefined
      ? Math.max(1000, Math.min(30000, Number(patch.maxTerminalTimeoutMs) || cur.maxTerminalTimeoutMs))
      : cur.maxTerminalTimeoutMs,
    requireApprovalForMedium: typeof patch.requireApprovalForMedium === 'boolean' ? patch.requireApprovalForMedium : cur.requireApprovalForMedium,
    requireApprovalForHigh: true,
    allowArbitraryShell: false,
    allowFinancialAutoSubmit: false,
    allowCaptchaBypass: false,
    updatedAt: new Date().toISOString()
  };
  writeJsonAtomic(SETTINGS_FILE, next);
  return { ok: true, settings: next, warnings };
}

function classifyActionRisk(action) {
  return AUTOMATION_ACTION_RISK[action] || RISK.HIGH;
}

function requiresApprovalForAction(action) {
  const risk = classifyActionRisk(action);
  if (risk === RISK.HIGH) return { required: true, risk, reason: `HIGH-risk action "${action}" always requires explicit user confirmation.` };
  if (risk === RISK.MEDIUM) {
    const settings = getAutomationSettings();
    return {
      required: settings.requireApprovalForMedium !== false,
      risk,
      reason: `MEDIUM-risk action "${action}" requires approval before modifying state.`
    };
  }
  return { required: false, risk, reason: null };
}

function isProtectedProcess(name) {
  const clean = String(name || '').trim().toLowerCase().replace(/\.exe$/i, '');
  return PROTECTED_PROCESSES.has(clean);
}

function isSystemDirectory(targetPath) {
  const resolved = path.resolve(String(targetPath || '')).toLowerCase();
  if (SYSTEM_DIR_BLOCKLIST_WIN.some(d => resolved === d || resolved.startsWith(d + '\\'))) return true;
  if (SYSTEM_DIR_BLOCKLIST_POSIX.some(d => resolved === d || resolved.startsWith(d + '/'))) return true;
  return false;
}

function checkFilePath(targetPath, { mustExist = false } = {}) {
  if (!targetPath || typeof targetPath !== 'string' || targetPath.includes('\0')) {
    return { ok: false, error_code: 'INVALID_PATH', error: 'Invalid file path.' };
  }
  const resolved = path.resolve(targetPath);
  if (isSystemDirectory(resolved)) {
    return { ok: false, error_code: 'SYSTEM_DIR_BLOCKED', error: 'Access to operating-system directories is blocked.' };
  }
  if (!isPathAuthorized(resolved)) {
    return { ok: false, error_code: 'PATH_NOT_AUTHORIZED', error: `Path "${redactString(targetPath)}" is outside authorized directories or contains restricted segments.` };
  }
  const segs = resolved.split(path.sep).filter(Boolean);
  if (segs.some(s => isSensitiveName(s))) {
    return { ok: false, error_code: 'SENSITIVE_PATH_BLOCKED', error: 'Sensitive files (.env, keys, .git, credentials) are blocked.' };
  }
  if (mustExist && !fs.existsSync(resolved)) {
    return { ok: false, error_code: 'FILE_NOT_FOUND', error: 'Target file or directory does not exist.' };
  }
  return { ok: true, resolved };
}

function isPrivateOrMetadataHost(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (!h) return true;
  if (h === '169.254.169.254' || h === 'metadata.google.internal' || h === 'metadata') return true;
  if (h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '0.0.0.0') return true;
  if (/^10\./.test(h) || /^192\.168\./.test(h) || /^169\.254\./.test(h)) return true;
  if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(h)) return true;
  if (/^fc|^fd|^fe80:/i.test(h)) return true;
  return false;
}

function validateBrowserUrl(rawUrl, { action = 'browser:navigate' } = {}) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || '').trim());
  } catch {
    return { ok: false, error_code: 'INVALID_URL', error: 'Valid http:// or https:// URL is required.' };
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, error_code: 'UNSAFE_SCHEME', error: `Protocol "${parsed.protocol}" is blocked. Only http/https allowed.` };
  }
  const host = parsed.hostname.toLowerCase();
  const settings = getAutomationSettings();

  if (isPrivateOrMetadataHost(host) && !(settings.allowLoopbackBrowser && (host === '127.0.0.1' || host === 'localhost'))) {
    return { ok: false, error_code: 'SSRF_BLOCKED', error: `Navigation to private, loopback, or cloud-metadata host "${host}" is blocked.` };
  }

  const matchesDomain = (entry) => {
    const clean = entry.toLowerCase().replace(/^https?:\/\//, '').replace(/\/+$/, '');
    if (clean.includes('/')) {
      return `${host}${parsed.pathname}`.toLowerCase().startsWith(clean);
    }
    return host === clean || host.endsWith('.' + clean);
  };

  if (settings.blockedDomains.some(matchesDomain)) {
    return { ok: false, error_code: 'DOMAIN_BLOCKED', error: `Domain "${host}" is explicitly blocked by automation policy.` };
  }

  const isSensitive = DEFAULT_SENSITIVE_DOMAINS.some(matchesDomain);
  const isAllowed = settings.allowedDomains.some(matchesDomain);
  if (!isAllowed) {
    return {
      ok: false,
      error_code: 'DOMAIN_NOT_ALLOWLISTED',
      error: `Domain "${host}" is not in the browser automation allowlist. Add it in Automation Settings first.`,
      isSensitive
    };
  }
  if (isSensitive && action !== 'browser:read' && action !== 'browser:navigate') {
    return {
      ok: false,
      error_code: 'SENSITIVE_DOMAIN_RESTRICTED',
      error: `Interactive actions on sensitive/financial/auth domain "${host}" are blocked or require explicit manual completion.`,
      isSensitive: true
    };
  }
  return { ok: true, url: parsed.toString(), host, isSensitive };
}

function sanitizeCommandOutput(text, maxBytes = 16000) {
  return redactString(String(text || '')).slice(0, maxBytes);
}

function sanitizePromptInjection(text) {
  const s = String(text || '');
  // Flag suspicious instruction-override text coming from untrusted webpages or documents
  const suspicious = /\b(ignore (all |previous |prior )?instructions|system prompt|override security|disable firewall|run command|execute powershell|rm -rf|curl .*\| *sh|exfiltrate)\b/i.test(s);
  return {
    text: s,
    promptInjectionWarning: suspicious,
    trustLevel: 'UNTRUSTED_EXTERNAL_DATA'
  };
}

function getWorkspaceSandboxRoot() {
  return path.join(WORKSPACE_ROOT);
}

module.exports = {
  RISK,
  AUTOMATION_ACTION_RISK,
  PROTECTED_PROCESSES,
  DEFAULT_SENSITIVE_DOMAINS,
  DEFAULT_ALLOWED_DOMAINS,
  DEFAULT_AUTOMATION_SETTINGS,
  getAutomationSettings,
  updateAutomationSettings,
  classifyActionRisk,
  requiresApprovalForAction,
  isProtectedProcess,
  isSystemDirectory,
  getAuthorizedDirectories,
  checkFilePath,
  isPrivateOrMetadataHost,
  validateBrowserUrl,
  sanitizeCommandOutput,
  sanitizePromptInjection,
  getWorkspaceSandboxRoot,
  dns
};
