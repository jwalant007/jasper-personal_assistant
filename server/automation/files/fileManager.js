/**
 * J.A.S.P.E.R. OS — Sprint 03 Part 03: Safe File & Folder Management
 *
 * Security & recovery invariants:
 *   - Strictly restricted to authorized directories (reuses localRuntime + securityPolicy)
 *   - Blocks directory traversal, symlinks escaping root, system dirs, and sensitive files
 *   - Never silently overwrites existing files (requires explicit overwrite flag + HIGH approval)
 *   - Automatic SHA-256 backups via rollbackManager before modify/overwrite/move/rename/delete
 *   - Bulk organization always supports preview before executing approved plan
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { isSensitiveName } = require('../../os4/storage');
const { checkFilePath, getAuthorizedDirectories } = require('../securityPolicy');
const rollbackManager = require('../rollbackManager');

const ORGANIZE_CATEGORIES = Object.freeze({
  Images: ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg', '.bmp', '.ico'],
  Documents: ['.pdf', '.doc', '.docx', '.txt', '.md', '.rtf', '.odt'],
  Spreadsheets: ['.csv', '.xlsx', '.xls', '.ods'],
  Audio: ['.mp3', '.wav', '.ogg', '.m4a', '.flac'],
  Video: ['.mp4', '.webm', '.mkv', '.mov', '.avi'],
  Archives: ['.zip', '.tar', '.gz', '.7z', '.rar'],
  Code: ['.js', '.ts', '.jsx', '.tsx', '.py', '.json', '.html', '.css', '.sql', '.yaml', '.yml']
});

function detectFileCategory(fileName) {
  const ext = path.extname(String(fileName || '')).toLowerCase();
  for (const [category, exts] of Object.entries(ORGANIZE_CATEGORIES)) {
    if (exts.includes(ext)) return category;
  }
  return 'Other';
}

function listDirectory(dirPath) {
  const check = checkFilePath(dirPath || getAuthorizedDirectories()[0], { mustExist: true });
  if (!check.ok) return check;
  try {
    const stat = fs.statSync(check.resolved);
    if (!stat.isDirectory()) return { ok: false, error_code: 'NOT_A_DIRECTORY', error: 'Target is not a directory.' };
    const entries = fs.readdirSync(check.resolved, { withFileTypes: true })
      .filter(e => !isSensitiveName(e.name))
      .map(e => {
        const full = path.join(check.resolved, e.name);
        let sizeBytes = 0;
        let modifiedAt = null;
        try {
          const st = fs.statSync(full);
          sizeBytes = st.size;
          modifiedAt = st.mtime.toISOString();
        } catch {}
        return {
          name: e.name,
          path: full,
          type: e.isDirectory() ? 'dir' : 'file',
          category: e.isFile() ? detectFileCategory(e.name) : null,
          ext: e.isFile() ? path.extname(e.name).toLowerCase() : null,
          sizeBytes,
          modifiedAt
        };
      });
    return { ok: true, directory: check.resolved, entries, total: entries.length };
  } catch (err) {
    return { ok: false, error_code: 'FS_ERROR', error: err.message };
  }
}

function getMetadata(targetPath) {
  const check = checkFilePath(targetPath, { mustExist: true });
  if (!check.ok) return check;
  try {
    const stat = fs.statSync(check.resolved);
    return {
      ok: true,
      metadata: {
        name: path.basename(check.resolved),
        path: check.resolved,
        type: stat.isDirectory() ? 'dir' : 'file',
        ext: stat.isFile() ? path.extname(check.resolved).toLowerCase() : null,
        category: stat.isFile() ? detectFileCategory(check.resolved) : null,
        sizeBytes: stat.size,
        createdAt: stat.birthtime.toISOString(),
        modifiedAt: stat.mtime.toISOString()
      }
    };
  } catch (err) {
    return { ok: false, error_code: 'FS_ERROR', error: err.message };
  }
}

function readTextFile(targetPath, { maxBytes = 64 * 1024 } = {}) {
  const check = checkFilePath(targetPath, { mustExist: true });
  if (!check.ok) return check;
  try {
    const stat = fs.statSync(check.resolved);
    if (!stat.isFile()) return { ok: false, error_code: 'NOT_A_FILE', error: 'Target is not a regular file.' };
    if (stat.size > maxBytes) {
      const fd = fs.openSync(check.resolved, 'r');
      const buf = Buffer.alloc(maxBytes);
      fs.readSync(fd, buf, 0, maxBytes, 0);
      fs.closeSync(fd);
      return { ok: true, path: check.resolved, content: buf.toString('utf8'), truncated: true, totalBytes: stat.size };
    }
    return { ok: true, path: check.resolved, content: fs.readFileSync(check.resolved, 'utf8'), truncated: false, totalBytes: stat.size };
  } catch (err) {
    return { ok: false, error_code: 'FS_ERROR', error: err.message };
  }
}

function searchFiles(rootDir, query, { maxResults = 50, maxDepth = 4 } = {}) {
  const check = checkFilePath(rootDir || getAuthorizedDirectories()[0], { mustExist: true });
  if (!check.ok) return check;
  const q = String(query || '').trim().toLowerCase();
  if (!q) return { ok: false, error_code: 'EMPTY_QUERY', error: 'Search query is required.' };
  const results = [];

  function walk(dir, depth) {
    if (depth > maxDepth || results.length >= maxResults) return;
    let items;
    try { items = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of items) {
      if (results.length >= maxResults) break;
      if (isSensitiveName(e.name)) continue;
      const full = path.join(dir, e.name);
      if (e.name.toLowerCase().includes(q)) {
        results.push({ name: e.name, path: full, type: e.isDirectory() ? 'dir' : 'file', category: e.isFile() ? detectFileCategory(e.name) : null });
      }
      if (e.isDirectory()) walk(full, depth + 1);
    }
  }
  walk(check.resolved, 0);
  return { ok: true, root: check.resolved, query: q, results, total: results.length };
}

function makeDirectory(dirPath, { permissionVerified = false } = {}) {
  if (!permissionVerified) return { ok: false, error_code: 'PERMISSION_REQUIRED', error: 'Approval required to create folder.' };
  const check = checkFilePath(dirPath);
  if (!check.ok) return check;
  try {
    if (fs.existsSync(check.resolved)) {
      return { ok: true, created: false, path: check.resolved, note: 'Directory already exists.' };
    }
    fs.mkdirSync(check.resolved, { recursive: true });
    return { ok: true, created: true, path: check.resolved };
  } catch (err) {
    return { ok: false, error_code: 'FS_ERROR', error: err.message };
  }
}

function writeFileSafe(targetPath, content, { ownerId, taskId = null, overwrite = false, permissionVerified = false } = {}) {
  if (!permissionVerified) return { ok: false, error_code: 'PERMISSION_REQUIRED', error: 'Approval required to write file.' };
  const check = checkFilePath(targetPath);
  if (!check.ok) return check;
  const exists = fs.existsSync(check.resolved);
  if (exists && !overwrite) {
    return { ok: false, error_code: 'FILE_EXISTS', error: 'File already exists. Refusing to silently overwrite without explicit overwrite approval.' };
  }
  try {
    fs.mkdirSync(path.dirname(check.resolved), { recursive: true });
    const bkp = rollbackManager.createBackup({
      ownerId,
      taskId,
      action: exists ? 'overwrite' : 'create',
      originalPath: check.resolved
    });
    if (!bkp.ok) return bkp;
    fs.writeFileSync(check.resolved, String(content ?? ''), 'utf8');
    return { ok: true, path: check.resolved, overwritten: exists, backupId: bkp.backup.backupId, rollbackAvailable: true };
  } catch (err) {
    return { ok: false, error_code: 'FS_ERROR', error: err.message };
  }
}

function moveOrRename(srcPath, destPath, { ownerId, taskId = null, overwrite = false, permissionVerified = false, action = 'move' } = {}) {
  if (!permissionVerified) return { ok: false, error_code: 'PERMISSION_REQUIRED', error: `Approval required to ${action} file.` };
  const sCheck = checkFilePath(srcPath, { mustExist: true });
  if (!sCheck.ok) return sCheck;
  const dCheck = checkFilePath(destPath);
  if (!dCheck.ok) return dCheck;
  if (fs.existsSync(dCheck.resolved) && !overwrite) {
    return { ok: false, error_code: 'FILE_EXISTS', error: 'Destination already exists. Refusing to silently overwrite.' };
  }
  try {
    fs.mkdirSync(path.dirname(dCheck.resolved), { recursive: true });
    const bkp = rollbackManager.createBackup({
      ownerId,
      taskId,
      action,
      originalPath: sCheck.resolved,
      newPath: dCheck.resolved
    });
    if (!bkp.ok) return bkp;
    fs.renameSync(sCheck.resolved, dCheck.resolved);
    return { ok: true, from: sCheck.resolved, to: dCheck.resolved, backupId: bkp.backup.backupId, rollbackAvailable: true };
  } catch (err) {
    return { ok: false, error_code: 'FS_ERROR', error: err.message };
  }
}

function copyFileSafe(srcPath, destPath, { ownerId, taskId = null, overwrite = false, permissionVerified = false } = {}) {
  if (!permissionVerified) return { ok: false, error_code: 'PERMISSION_REQUIRED', error: 'Approval required to copy file.' };
  const sCheck = checkFilePath(srcPath, { mustExist: true });
  if (!sCheck.ok) return sCheck;
  const dCheck = checkFilePath(destPath);
  if (!dCheck.ok) return dCheck;
  if (fs.existsSync(dCheck.resolved) && !overwrite) {
    return { ok: false, error_code: 'FILE_EXISTS', error: 'Destination already exists. Refusing to silently overwrite.' };
  }
  try {
    fs.mkdirSync(path.dirname(dCheck.resolved), { recursive: true });
    const bkp = rollbackManager.createBackup({
      ownerId,
      taskId,
      action: fs.existsSync(dCheck.resolved) ? 'overwrite' : 'create',
      originalPath: dCheck.resolved
    });
    if (!bkp.ok) return bkp;
    fs.copyFileSync(sCheck.resolved, dCheck.resolved);
    return { ok: true, from: sCheck.resolved, to: dCheck.resolved, backupId: bkp.backup.backupId, rollbackAvailable: true };
  } catch (err) {
    return { ok: false, error_code: 'FS_ERROR', error: err.message };
  }
}

function deleteFileSafe(targetPath, { ownerId, taskId = null, permissionVerified = false } = {}) {
  if (!permissionVerified) return { ok: false, error_code: 'PERMISSION_REQUIRED', error: 'HIGH-risk approval required to delete file.' };
  const check = checkFilePath(targetPath, { mustExist: true });
  if (!check.ok) return check;
  try {
    const stat = fs.statSync(check.resolved);
    if (!stat.isFile()) {
      return { ok: false, error_code: 'NOT_A_FILE', error: 'Refusing recursive directory deletion via automated file API.' };
    }
    const bkp = rollbackManager.createBackup({
      ownerId,
      taskId,
      action: 'delete',
      originalPath: check.resolved
    });
    if (!bkp.ok) return bkp;
    fs.unlinkSync(check.resolved);
    return { ok: true, deleted: check.resolved, backupId: bkp.backup.backupId, rollbackAvailable: true };
  } catch (err) {
    return { ok: false, error_code: 'FS_ERROR', error: err.message };
  }
}

function previewOrganize(dirPath) {
  const listed = listDirectory(dirPath);
  if (!listed.ok) return listed;
  const plan = [];
  for (const entry of listed.entries) {
    if (entry.type !== 'file') continue;
    const category = entry.category || 'Other';
    const dest = path.join(listed.directory, category, entry.name);
    if (path.resolve(entry.path) !== path.resolve(dest)) {
      plan.push({
        file: entry.name,
        category,
        from: entry.path,
        to: dest,
        conflict: fs.existsSync(dest)
      });
    }
  }
  return {
    ok: true,
    directory: listed.directory,
    proposedMoves: plan,
    totalMoves: plan.length,
    conflicts: plan.filter(p => p.conflict).length,
    previewOnly: true
  };
}

function executeOrganize(dirPath, { ownerId, taskId = null, permissionVerified = false } = {}) {
  if (!permissionVerified) return { ok: false, error_code: 'PERMISSION_REQUIRED', error: 'Approval required to organize folder.' };
  const preview = previewOrganize(dirPath);
  if (!preview.ok) return preview;
  const moved = [];
  const skipped = [];
  const backupIds = [];
  for (const step of preview.proposedMoves) {
    if (step.conflict) {
      skipped.push({ ...step, reason: 'Destination file already exists (no silent overwrite).' });
      continue;
    }
    const res = moveOrRename(step.from, step.to, { ownerId, taskId, overwrite: false, permissionVerified: true, action: 'move' });
    if (res.ok) {
      moved.push(res);
      backupIds.push(res.backupId);
    } else {
      skipped.push({ ...step, reason: res.error });
    }
  }
  return {
    ok: true,
    directory: preview.directory,
    movedCount: moved.length,
    skippedCount: skipped.length,
    moved,
    skipped,
    backupIds,
    rollbackAvailable: backupIds.length > 0
  };
}

module.exports = {
  ORGANIZE_CATEGORIES,
  detectFileCategory,
  listDirectory,
  getMetadata,
  readTextFile,
  searchFiles,
  makeDirectory,
  writeFileSafe,
  moveOrRename,
  copyFileSafe,
  deleteFileSafe,
  previewOrganize,
  executeOrganize
};
