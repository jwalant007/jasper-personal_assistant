/**
 * J.A.S.P.E.R. OS — Sprint 03 Part 06: Software Development Assistant
 *
 * Capabilities:
 *   - Inspect authorized project directories & read source files (secrets redacted!)
 *   - Static bug/smell analysis & line-level diff preview
 *   - Safe recoverable file creation/edit with automatic SHA-256 backup
 *   - Read-only Git status & diff inspection (NEVER auto-commits or pushes!)
 *   - Allow-listed test/build execution via terminalRunner
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { WORKSPACE_ROOT } = require('../../os4/storage');
const { redactString } = require('../../core/logger');
const { checkFilePath } = require('../securityPolicy');
const fileManager = require('../files/fileManager');
const terminalRunner = require('../terminal/terminalRunner');

function inspectProject(targetDir = WORKSPACE_ROOT) {
  return fileManager.listDirectory(targetDir || WORKSPACE_ROOT);
}

function readSourceFile(filePath) {
  const res = fileManager.readTextFile(filePath, { maxBytes: 96 * 1024 });
  if (!res.ok) return res;
  return {
    ...res,
    content: redactString(res.content),
    secretsRedacted: true
  };
}

function analyzeSourceCode(code, fileName = 'snippet.js') {
  const text = String(code || '');
  const lines = text.split(/\r?\n/);
  const findings = [];

  lines.forEach((line, idx) => {
    const ln = idx + 1;
    if (/\beval\s*\(/.test(line)) findings.push({ line: ln, severity: 'HIGH', rule: 'no-eval', message: 'Avoid eval() — executes arbitrary code.' });
    if (/new\s+Function\s*\(/.test(line)) findings.push({ line: ln, severity: 'HIGH', rule: 'no-new-function', message: 'Dynamic Function constructor poses code-injection risk.' });
    if (/dangerouslySetInnerHTML/.test(line)) findings.push({ line: ln, severity: 'MEDIUM', rule: 'xss-sink', message: 'Verify HTML sanitization before dangerouslySetInnerHTML.' });
    if (/shell\s*:\s*true/.test(line)) findings.push({ line: ln, severity: 'HIGH', rule: 'shell-injection', message: 'Avoid shell: true — prefer execFile argument arrays.' });
    if (/(AIza[0-9A-Za-z_-]{16,}|sk-[0-9A-Za-z_-]{16,})/.test(line)) findings.push({ line: ln, severity: 'CRITICAL', rule: 'hardcoded-secret', message: 'Potential hardcoded API key detected (redacted).' });
    if (/\bTODO\b|\bFIXME\b/.test(line)) findings.push({ line: ln, severity: 'INFO', rule: 'todo-note', message: 'Unresolved TODO/FIXME comment.' });
    if (/console\.log\(/.test(line) && !/test/i.test(fileName)) findings.push({ line: ln, severity: 'LOW', rule: 'debug-log', message: 'Consider structured logger instead of console.log.' });
  });

  return {
    ok: true,
    fileName,
    lineCount: lines.length,
    charCount: text.length,
    findings,
    summary: findings.length === 0 ? 'No obvious static issues detected.' : `${findings.length} finding(s) detected.`
  };
}

function previewDiff(oldContent, newContent) {
  const a = String(oldContent || '').split(/\r?\n/);
  const b = String(newContent || '').split(/\r?\n/);
  const max = Math.max(a.length, b.length);
  const diff = [];
  let added = 0;
  let removed = 0;

  for (let i = 0; i < max && diff.length < 150; i++) {
    const la = a[i];
    const lb = b[i];
    if (la === lb) continue;
    if (la !== undefined) { diff.push(`- L${i + 1}: ${redactString(la)}`); removed += 1; }
    if (lb !== undefined) { diff.push(`+ L${i + 1}: ${redactString(lb)}`); added += 1; }
  }
  return { addedLines: added, removedLines: removed, changedLines: diff, truncated: diff.length >= 150 };
}

function previewEdit(filePath, newContent) {
  const check = checkFilePath(filePath);
  if (!check.ok) return check;
  const exists = fs.existsSync(check.resolved);
  const oldContent = exists ? fs.readFileSync(check.resolved, 'utf8') : '';
  return {
    ok: true,
    filePath: check.resolved,
    exists,
    previewOnly: true,
    diff: previewDiff(oldContent, newContent),
    requiresApproval: true
  };
}

function applyEdit(filePath, newContent, { ownerId, taskId = null, permissionVerified = false } = {}) {
  if (!permissionVerified) return { ok: false, error_code: 'PERMISSION_REQUIRED', error: 'Explicit approval required before modifying source files.' };
  return fileManager.writeFileSafe(filePath, newContent, {
    ownerId,
    taskId,
    overwrite: true,
    permissionVerified: true
  });
}

function getGitStatus({ ownerId } = {}) {
  return terminalRunner.executeCommand({ ownerId, command: 'git', args: ['status', '--short'], cwd: WORKSPACE_ROOT, permissionVerified: true });
}

function getGitDiff({ ownerId } = {}) {
  return terminalRunner.executeCommand({ ownerId, command: 'git', args: ['diff', '--stat'], cwd: WORKSPACE_ROOT, permissionVerified: true });
}

function runApprovedScript({ ownerId, script = 'build:client', permissionVerified = false } = {}) {
  if (!permissionVerified) return { ok: false, error_code: 'PERMISSION_REQUIRED', error: 'Approval required to run build/test script.' };
  if (script === 'test') {
    return terminalRunner.executeCommand({ ownerId, command: 'npm', args: ['test'], cwd: WORKSPACE_ROOT, permissionVerified: true });
  }
  return terminalRunner.executeCommand({ ownerId, command: 'npm', args: ['run', script], cwd: WORKSPACE_ROOT, permissionVerified: true });
}

module.exports = {
  inspectProject,
  readSourceFile,
  analyzeSourceCode,
  previewDiff,
  previewEdit,
  applyEdit,
  getGitStatus,
  getGitDiff,
  runApprovedScript
};
