/**
 * J.A.S.P.E.R. OS 4.0 — Safe Atomic Storage & Workspace Boundary Helpers
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const SERVER_DIR = path.resolve(__dirname, '..');
const DATA_DIR = path.join(SERVER_DIR, 'data');
const WORKSPACE_ROOT = path.resolve(SERVER_DIR, '..');

function ensureDir(dirPath) {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
}

function resolveDataFile(filename) {
  if (!filename || typeof filename !== 'string' || filename.includes('\0')) {
    throw new Error('Invalid storage filename.');
  }
  const full = path.resolve(DATA_DIR, filename);
  if (full !== DATA_DIR && !full.startsWith(DATA_DIR + path.sep)) {
    throw new Error('Storage filename escapes data directory.');
  }
  return full;
}

function readJson(filename, fallback) {
  // Always throw on invalid/escaping paths instead of silently swallowing traversal attempts
  const full = resolveDataFile(filename);
  try {
    if (!fs.existsSync(full)) return fallback;
    return JSON.parse(fs.readFileSync(full, 'utf8'));
  } catch (err) {
    // Preserve corrupted JSON as a backup instead of silently wiping it on next write
    if (fs.existsSync(full) && err instanceof SyntaxError) {
      try {
        const corruptBackup = `${full}.corrupt.${Date.now()}.bak`;
        fs.copyFileSync(full, corruptBackup);
        console.warn(`[Storage] Corrupted JSON detected in ${path.basename(full)}; backed up to ${path.basename(corruptBackup)}`);
      } catch {}
    }
    return fallback;
  }
}

function writeJsonAtomic(filename, data) {
  ensureDir(DATA_DIR);
  const full = resolveDataFile(filename);
  const tmp = `${full}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      fs.renameSync(tmp, full);
      return full;
    } catch (err) {
      if ((err.code === 'EPERM' || err.code === 'EBUSY' || err.code === 'EACCES') && attempt < 4) {
        const waitUntil = Date.now() + 15 * (attempt + 1);
        while (Date.now() < waitUntil) { /* brief sync backoff for Windows rename locks */ }
        continue;
      }
      try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch {}
      throw err;
    }
  }
  return full;
}

const SENSITIVE_PATTERNS = [
  /^\.env/i,
  /\.env(\..+)?$/i,
  /\.pem$/i,
  /\.key$/i,
  /id_rsa/i,
  /\.wwebjs_auth/i,
  /\.wwebjs_cache/i,
  /^node_modules$/i,
  /^\.git$/i,
  /^\.venv$/i,
  /^dist$/i,
  /^build$/i,
  /^backups$/i
];

function isSensitiveName(name) {
  return SENSITIVE_PATTERNS.some(rx => rx.test(name));
}

function isSafeWorkspacePath(targetPath) {
  if (!targetPath || typeof targetPath !== 'string' || targetPath.includes('\0')) return false;
  const resolved = path.resolve(targetPath);
  if (resolved !== WORKSPACE_ROOT && !resolved.startsWith(WORKSPACE_ROOT + path.sep)) return false;
  const rel = path.relative(WORKSPACE_ROOT, resolved);
  if (rel.split(path.sep).some(part => isSensitiveName(part))) return false;
  try {
    if (fs.existsSync(resolved)) {
      const real = fs.realpathSync(resolved);
      if (real !== WORKSPACE_ROOT && !real.startsWith(WORKSPACE_ROOT + path.sep)) return false;
    }
  } catch {
    return false;
  }
  return true;
}

function makeId(prefix = 'id') {
  return `${prefix}_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
}

module.exports = {
  SERVER_DIR,
  DATA_DIR,
  WORKSPACE_ROOT,
  ensureDir,
  readJson,
  writeJsonAtomic,
  isSensitiveName,
  isSafeWorkspacePath,
  makeId
};
