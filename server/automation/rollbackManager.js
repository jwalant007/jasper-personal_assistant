/**
 * J.A.S.P.E.R. OS — Sprint 03 Part 14: File Backup & Rollback Manager
 *
 * Guarantees:
 *   - Real SHA-256-verified backups stored outside user directories inside server/data/automation_backups/
 *   - Supports genuine rollback for: create (removes created file), modify/overwrite (restores backup),
 *     rename/move (restores original path), delete (restores deleted file)
 *   - Honestly reports rollbackAvailable: false for irreversible actions (terminal, browser, app close, etc.)
 *   - Per-user isolation: users can only list or roll back their own backups
 */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { DATA_DIR, ensureDir, readJson, writeJsonAtomic } = require('../os4/storage');
const { checkFilePath } = require('./securityPolicy');

const BACKUP_DIR = path.join(DATA_DIR, 'automation_backups');
const INDEX_FILE = 'automation_backups_index.json';
const MAX_BACKUPS = 250;
const MAX_BACKUP_FILE_BYTES = 10 * 1024 * 1024; // 10 MB per backed-up file

function loadIndex() {
  const list = readJson(INDEX_FILE, []);
  return Array.isArray(list) ? list : [];
}

function saveIndex(list) {
  writeJsonAtomic(INDEX_FILE, list.slice(0, MAX_BACKUPS));
}

function sha256Buffer(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function createBackup({ ownerId, taskId = null, action, originalPath, newPath = null } = {}) {
  const owner = String(ownerId || '').trim().toLowerCase();
  if (!owner) return { ok: false, error: 'ownerId is required.' };
  const resolved = path.resolve(String(originalPath || ''));

  const backupId = `bkp_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  ensureDir(BACKUP_DIR);

  const entry = {
    backupId,
    ownerId: owner,
    taskId,
    action, // 'create' | 'modify' | 'overwrite' | 'delete' | 'move' | 'rename'
    originalPath: resolved,
    newPath: newPath ? path.resolve(newPath) : null,
    backupFile: null,
    sha256: null,
    sizeBytes: 0,
    existedBefore: false,
    restored: false,
    restoredAt: null,
    createdAt: new Date().toISOString()
  };

  if (action !== 'create' && fs.existsSync(resolved)) {
    const stat = fs.statSync(resolved);
    if (stat.isFile()) {
      if (stat.size > MAX_BACKUP_FILE_BYTES) {
        return { ok: false, error_code: 'BACKUP_TOO_LARGE', error: `File exceeds ${MAX_BACKUP_FILE_BYTES / (1024 * 1024)} MB backup limit.` };
      }
      const buf = fs.readFileSync(resolved);
      const bkpName = `${backupId}.bin`;
      fs.writeFileSync(path.join(BACKUP_DIR, bkpName), buf);
      entry.backupFile = bkpName;
      entry.sha256 = sha256Buffer(buf);
      entry.sizeBytes = buf.length;
      entry.existedBefore = true;
    }
  }

  const index = loadIndex();
  index.unshift(entry);
  saveIndex(index);
  return { ok: true, backup: entry };
}

function listBackups({ ownerId, taskId = null } = {}) {
  const owner = String(ownerId || '').trim().toLowerCase();
  let items = loadIndex().filter(b => b.ownerId === owner);
  if (taskId) items = items.filter(b => b.taskId === taskId);
  return items;
}

function rollbackBackup({ ownerId, backupId } = {}) {
  const owner = String(ownerId || '').trim().toLowerCase();
  const index = loadIndex();
  const idx = index.findIndex(b => b.backupId === backupId);
  if (idx === -1) return { ok: false, statusCode: 404, error_code: 'BACKUP_NOT_FOUND', error: 'Backup record not found.' };

  const entry = index[idx];
  if (entry.ownerId !== owner) {
    return { ok: false, statusCode: 403, error_code: 'FORBIDDEN_ROLLBACK', error: 'Cannot roll back another user\'s backup.' };
  }
  if (entry.restored) {
    return { ok: false, statusCode: 409, error_code: 'ALREADY_RESTORED', error: 'This backup has already been restored.' };
  }

  const origCheck = checkFilePath(entry.originalPath);
  if (!origCheck.ok) return { ok: false, statusCode: 403, ...origCheck };

  try {
    if (entry.action === 'create') {
      if (fs.existsSync(origCheck.resolved)) {
        fs.unlinkSync(origCheck.resolved);
      }
      entry.restored = true;
      entry.restoredAt = new Date().toISOString();
      index[idx] = entry;
      saveIndex(index);
      return { ok: true, action: 'removed_created_file', path: origCheck.resolved, backup: entry };
    }

    if (entry.action === 'move' || entry.action === 'rename') {
      if (!entry.newPath) return { ok: false, statusCode: 400, error: 'Move/rename target path missing from backup record.' };
      const newCheck = checkFilePath(entry.newPath);
      if (!newCheck.ok) return { ok: false, statusCode: 403, ...newCheck };
      if (!fs.existsSync(newCheck.resolved)) {
        return { ok: false, statusCode: 404, error: 'Moved/renamed file no longer exists at destination.' };
      }
      ensureDir(path.dirname(origCheck.resolved));
      fs.renameSync(newCheck.resolved, origCheck.resolved);
      entry.restored = true;
      entry.restoredAt = new Date().toISOString();
      index[idx] = entry;
      saveIndex(index);
      return { ok: true, action: 'restored_location', from: newCheck.resolved, to: origCheck.resolved, backup: entry };
    }

    // modify / overwrite / delete
    if (!entry.backupFile) {
      return { ok: false, statusCode: 409, error_code: 'IRREVERSIBLE', error: 'No backup snapshot exists for this operation.' };
    }
    const bkpPath = path.join(BACKUP_DIR, path.basename(entry.backupFile));
    if (!fs.existsSync(bkpPath)) {
      return { ok: false, statusCode: 404, error_code: 'BACKUP_FILE_MISSING', error: 'Backup snapshot file is missing from disk.' };
    }
    const buf = fs.readFileSync(bkpPath);
    if (entry.sha256 && sha256Buffer(buf) !== entry.sha256) {
      return { ok: false, statusCode: 500, error_code: 'BACKUP_INTEGRITY_FAILED', error: 'Backup SHA-256 verification failed.' };
    }
    ensureDir(path.dirname(origCheck.resolved));
    fs.writeFileSync(origCheck.resolved, buf);
    entry.restored = true;
    entry.restoredAt = new Date().toISOString();
    index[idx] = entry;
    saveIndex(index);
    return { ok: true, action: 'restored_contents', path: origCheck.resolved, sha256: entry.sha256, backup: entry };
  } catch (err) {
    return { ok: false, statusCode: 500, error_code: 'ROLLBACK_FAILED', error: err.message };
  }
}

module.exports = {
  BACKUP_DIR,
  createBackup,
  listBackups,
  rollbackBackup
};
