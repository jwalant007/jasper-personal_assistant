/**
 * J.A.S.P.E.R. OS — Sprint 04 Part 06: Malware & File Safety Inspector
 *
 * Performs honest, isolated static inspection (magic bytes, extension/MIME mismatch,
 * executable/script detection, SHA-256 hash, archive check, EICAR test signature).
 * Explicitly NOT a full antivirus engine. Never executes uploaded files.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { DATA_DIR, ensureDir } = require('../os4/storage');
const { checkFilePath } = require('../automation/securityPolicy');
const monitor = require('./securityMonitor');

const QUARANTINE_DIR = path.join(DATA_DIR, 'sentinel_quarantine');
const DANGEROUS_EXTS = new Set(['.exe', '.bat', '.cmd', '.ps1', '.vbs', '.scr', '.msi', '.dll', '.com', '.jar', '.sh', '.hta']);
const ARCHIVE_EXTS = new Set(['.zip', '.rar', '.7z', '.tar', '.gz']);
const EICAR_SIGNATURE = 'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*';

function detectMagicType(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 4) return 'unknown';
  if (buf[0] === 0x4d && buf[1] === 0x5a) return 'pe_executable';
  if (buf[0] === 0x7f && buf[1] === 0x45 && buf[2] === 0x4c && buf[3] === 0x46) return 'elf_executable';
  if (buf[0] === 0x25 && buf[1] === 0x50 && buf[2] === 0x44 && buf[3] === 0x46) return 'pdf';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
  if (buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04) return 'zip_ooxml';
  return 'text_or_other';
}

function inspectFileBuffer({ filename, mimeType = '', buffer, ownerId = 'system' } = {}) {
  const safeName = path.basename(String(filename || 'unnamed')).slice(0, 120);
  const ext = path.extname(safeName).toLowerCase();
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(String(buffer || ''), 'utf8');
  const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
  const magic = detectMagicType(buf);
  const findings = [];

  if (DANGEROUS_EXTS.has(ext)) {
    findings.push({ severity: 'HIGH', code: 'EXECUTABLE_EXTENSION', message: `Dangerous executable/script extension "${ext}".` });
  }
  if (magic === 'pe_executable' || magic === 'elf_executable') {
    findings.push({ severity: 'CRITICAL', code: 'EXECUTABLE_MAGIC', message: `Binary executable signature (${magic}) detected.` });
    if (!DANGEROUS_EXTS.has(ext)) {
      findings.push({ severity: 'CRITICAL', code: 'DISGUISED_EXECUTABLE', message: `Executable binary disguised with extension "${ext || '(none)'}".` });
    }
  }
  if (mimeType && mimeType.startsWith('image/') && (magic === 'pe_executable' || magic === 'elf_executable' || magic === 'pdf')) {
    findings.push({ severity: 'HIGH', code: 'MIME_MISMATCH', message: `Declared MIME "${mimeType}" mismatches detected content "${magic}".` });
  }
  if (ARCHIVE_EXTS.has(ext) && buf.length > 20 * 1024 * 1024) {
    findings.push({ severity: 'MEDIUM', code: 'LARGE_ARCHIVE', message: 'Large archive upload — inspect contents cautiously before extraction.' });
  }
  if (buf.toString('utf8', 0, Math.min(buf.length, 4096)).includes(EICAR_SIGNATURE)) {
    findings.push({ severity: 'CRITICAL', code: 'EICAR_TEST_SIGNATURE', message: 'Standard EICAR antivirus test signature detected.' });
  }

  const maxSev = findings.some(f => f.severity === 'CRITICAL') ? 'CRITICAL'
    : findings.some(f => f.severity === 'HIGH') ? 'HIGH'
    : findings.some(f => f.severity === 'MEDIUM') ? 'MEDIUM'
    : 'SAFE';

  if (maxSev === 'CRITICAL' || maxSev === 'HIGH') {
    monitor.recordSecurityEvent({
      ownerId,
      category: 'file_safety',
      eventType: 'file.suspicious_detected',
      severity: maxSev,
      message: `Suspicious file "${safeName}" (${findings.map(f => f.code).join(', ')}).`,
      metadata: { sha256, ext, magic, sizeBytes: buf.length }
    });
  }

  return {
    ok: true,
    filename: safeName,
    ext,
    declaredMime: mimeType || null,
    detectedType: magic,
    sizeBytes: buf.length,
    sha256,
    riskLevel: maxSev,
    safe: findings.length === 0,
    executed: false,
    findings,
    disclaimer: 'Static heuristic inspection only — not a replacement for full real-time antivirus software.'
  };
}

function quarantineFile({ filePath, ownerId, permissionVerified = false } = {}) {
  if (!permissionVerified) {
    return { ok: false, error_code: 'PERMISSION_REQUIRED', error: 'Explicit approval is required before quarantining a file.' };
  }
  const check = checkFilePath(filePath, { mustExist: true });
  if (!check.ok) return check;
  ensureDir(QUARANTINE_DIR);
  const name = `${Date.now()}_${crypto.randomBytes(3).toString('hex')}_${path.basename(check.resolved)}.quar`;
  const dest = path.join(QUARANTINE_DIR, name);
  fs.renameSync(check.resolved, dest);
  monitor.recordSecurityEvent({
    ownerId,
    category: 'file_safety',
    eventType: 'file.quarantined',
    severity: 'HIGH',
    message: `File quarantined: ${path.basename(check.resolved)}`,
    metadata: { quarantineName: name }
  });
  return { ok: true, quarantinedAs: name, originalPath: check.resolved };
}

module.exports = {
  QUARANTINE_DIR,
  EICAR_SIGNATURE,
  detectMagicType,
  inspectFileBuffer,
  quarantineFile
};
