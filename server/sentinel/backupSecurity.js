/**
 * J.A.S.P.E.R. OS — Sprint 04 Part 13: Backup & Recovery Security
 *
 * Wraps Sprint 03 rollbackManager with SHA-256 integrity verification,
 * restore previews, per-user isolation, and honest Render ephemeral storage notice.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const rollback = require('../automation/rollbackManager');

function verifyBackupIntegrity({ ownerId, backupId } = {}) {
  const list = rollback.listBackups({ ownerId });
  const entry = list.find(b => b.backupId === backupId);
  if (!entry) return { ok: false, statusCode: 404, error: 'Backup not found or access denied.' };
  if (!entry.backupFile) {
    return { ok: true, backupId, integrity: 'NO_SNAPSHOT', note: 'Operation created a new file; rollback removes it cleanly.' };
  }
  const full = path.join(rollback.BACKUP_DIR, path.basename(entry.backupFile));
  if (!fs.existsSync(full)) {
    return { ok: false, statusCode: 404, integrity: 'MISSING', error: 'Backup file missing on disk.' };
  }
  const hash = crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex');
  const match = hash === entry.sha256;
  return {
    ok: match,
    backupId,
    integrity: match ? 'VERIFIED' : 'CORRUPTED',
    expectedSha256: entry.sha256,
    actualSha256: hash,
    sizeBytes: entry.sizeBytes
  };
}

function previewRestore({ ownerId, backupId } = {}) {
  const list = rollback.listBackups({ ownerId });
  const entry = list.find(b => b.backupId === backupId);
  if (!entry) return { ok: false, statusCode: 404, error: 'Backup not found or access denied.' };
  return {
    ok: true,
    previewOnly: true,
    backupId: entry.backupId,
    action: entry.action,
    targetPath: entry.originalPath,
    willOverwriteExisting: fs.existsSync(entry.originalPath),
    requiresApproval: true,
    ephemeralStorageWarning: Boolean(process.env.RENDER) || 'Render free-plan disk is ephemeral — backups reset on redeploy unless persistent storage is attached.'
  };
}

function getBackupStatus({ ownerId } = {}) {
  const backups = rollback.listBackups({ ownerId });
  return {
    total: backups.length,
    restored: backups.filter(b => b.restored).length,
    available: backups.filter(b => !b.restored).length,
    backups: backups.slice(0, 30),
    ephemeralStorageNotice: 'Render free-plan deployments use ephemeral disk storage; attach a Persistent Disk or PostgreSQL for durable backups.'
  };
}

module.exports = {
  verifyBackupIntegrity,
  previewRestore,
  getBackupStatus,
  rollbackBackup: rollback.rollbackBackup
};
