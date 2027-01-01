'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const express = require('../server/node_modules/express');

process.env.NODE_ENV = 'test';

const { DATA_DIR, WORKSPACE_ROOT } = require('../server/os4/storage');
const manager = require('../server/automation/automationManager');
const { createAutomationRouter } = require('../server/automation/automationRouter');

const SANDBOX_DIR = path.join(WORKSPACE_ROOT, '__sprint03_tmp_test__');
const DATA_FILES = [
  'automation_settings.json',
  'automation_tasks.json',
  'automation_history.json',
  'automation_backups_index.json',
  'automation_pending_payloads.json',
  'core_approvals.json'
];
const backups = {};

test.before(() => {
  for (const f of DATA_FILES) {
    const full = path.join(DATA_DIR, f);
    backups[f] = fs.existsSync(full) ? fs.readFileSync(full, 'utf8') : null;
    if (fs.existsSync(full)) fs.unlinkSync(full);
  }
  fs.mkdirSync(SANDBOX_DIR, { recursive: true });
});

test.after(() => {
  if (fs.existsSync(SANDBOX_DIR)) {
    try { fs.rmSync(SANDBOX_DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch {}
  }
  for (const f of DATA_FILES) {
    const full = path.join(DATA_DIR, f);
    if (backups[f] === null) {
      if (fs.existsSync(full)) fs.unlinkSync(full);
    } else {
      fs.writeFileSync(full, backups[f], 'utf8');
    }
  }
});

test('Part 01 & 02: Desktop runtime detection, app registry, allowlist & protected-process block', async () => {
  const env = manager.desktop.getEnvironmentStatus();
  assert.ok(['windows', 'linux', 'macos'].includes(env.adapter));
  assert.equal(env.capabilities.fileManagement, true);
  assert.equal(env.capabilities.browserHeadlessGui, false);

  const reg = manager.apps.listRegistry();
  assert.ok(reg.some(a => a.id === 'chrome'));
  assert.ok(reg.some(a => a.id === 'notepad'));

  const blockedApp = await manager.apps.launchApp('evil_malware.exe', { permissionVerified: true });
  assert.equal(blockedApp.ok, false);
  assert.equal(blockedApp.error_code, 'APP_NOT_ALLOWLISTED');

  const noPerm = await manager.apps.launchApp('notepad', { permissionVerified: false });
  assert.equal(noPerm.ok, false);
  assert.equal(noPerm.error_code, 'PERMISSION_REQUIRED');

  const protClose = await manager.apps.closeApp('explorer', { permissionVerified: true });
  assert.equal(protClose.ok, false);
  assert.equal(protClose.error_code, 'PROTECTED_PROCESS');
});

test('Part 03 & 14: Real file CRUD, no silent overwrite, organize preview/execute, SHA-256 backup & rollback', () => {
  const f1 = path.join(SANDBOX_DIR, 'notes.txt');
  const f2 = path.join(SANDBOX_DIR, 'photo.png');

  const c1 = manager.files.writeFileSafe(f1, 'hello jasper v1', { ownerId: 'alice', permissionVerified: true });
  assert.equal(c1.ok, true);
  assert.equal(c1.rollbackAvailable, true);

  // Refuse silent overwrite
  const noOv = manager.files.writeFileSafe(f1, 'clobber', { ownerId: 'alice', overwrite: false, permissionVerified: true });
  assert.equal(noOv.ok, false);
  assert.equal(noOv.error_code, 'FILE_EXISTS');

  // Explicit overwrite creates SHA-256 backup; rollback restores v1
  const ov = manager.files.writeFileSafe(f1, 'hello jasper v2', { ownerId: 'alice', overwrite: true, permissionVerified: true });
  assert.equal(ov.ok, true);
  assert.equal(fs.readFileSync(f1, 'utf8'), 'hello jasper v2');
  const rb = manager.rollback.rollbackBackup({ ownerId: 'alice', backupId: ov.backupId });
  assert.equal(rb.ok, true);
  assert.equal(fs.readFileSync(f1, 'utf8'), 'hello jasper v1');

  // Delete + rollback restores deleted file
  const del = manager.files.deleteFileSafe(f1, { ownerId: 'alice', permissionVerified: true });
  assert.equal(del.ok, true);
  assert.equal(fs.existsSync(f1), false);
  assert.equal(manager.rollback.rollbackBackup({ ownerId: 'alice', backupId: del.backupId }).ok, true);
  assert.equal(fs.existsSync(f1), true);

  // Organize preview & execute
  fs.writeFileSync(f2, 'pngdata', 'utf8');
  const prev = manager.files.previewOrganize(SANDBOX_DIR);
  assert.equal(prev.ok, true);
  assert.equal(prev.totalMoves, 2);
  const exec = manager.files.executeOrganize(SANDBOX_DIR, { ownerId: 'alice', permissionVerified: true });
  assert.equal(exec.ok, true);
  assert.equal(exec.movedCount, 2);
  assert.equal(fs.existsSync(path.join(SANDBOX_DIR, 'Documents', 'notes.txt')), true);
  assert.equal(fs.existsSync(path.join(SANDBOX_DIR, 'Images', 'photo.png')), true);
});

test('Part 06, 08 & 09: Real PDF/DOCX/CSV/XLSX generation, spreadsheet analysis & dev static analysis', () => {
  const pdfPath = path.join(SANDBOX_DIR, 'summary.pdf');
  const docxPath = path.join(SANDBOX_DIR, 'summary.docx');
  const xlsxPath = path.join(SANDBOX_DIR, 'data.xlsx');

  const pdf = manager.documents.createDocument({
    filePath: pdfPath, format: 'pdf', title: 'Test Report', content: 'Line 1\nLine 2', ownerId: 'alice', permissionVerified: true
  });
  assert.equal(pdf.ok, true);
  assert.match(fs.readFileSync(pdfPath, 'utf8'), /^%PDF-1\.4/);

  const docx = manager.documents.createDocument({
    filePath: docxPath, format: 'docx', title: 'Test Docx', content: 'Body text', ownerId: 'alice', permissionVerified: true
  });
  assert.equal(docx.ok, true);
  assert.equal(fs.readFileSync(docxPath).slice(0, 2).toString(), 'PK'); // valid ZIP signature

  // Spreadsheet stats, sort, filter, missing value detection & XLSX export
  const rows = [
    ['Item', 'Qty', 'Price'],
    ['Server', '2', '500'],
    ['Disk', '4', ''],
    ['Cable', '10', '20']
  ];
  const analysis = manager.spreadsheets.analyzeRows(rows, { sortByColumn: 'Qty', sortDirection: 'desc' });
  assert.equal(analysis.ok, true);
  assert.equal(analysis.sourceData.rows[0][0], 'Cable');
  assert.equal(analysis.calculatedMetrics.columnStats.Qty.sum, 16);
  assert.equal(analysis.calculatedMetrics.missingValueCount, 1);

  const xlsx = manager.spreadsheets.exportSpreadsheet({
    filePath: xlsxPath, rows, format: 'xlsx', ownerId: 'alice', permissionVerified: true
  });
  assert.equal(xlsx.ok, true);
  assert.equal(fs.readFileSync(xlsxPath).slice(0, 2).toString(), 'PK');

  // Honest XLSX read limitation
  const readXlsx = manager.spreadsheets.readSpreadsheetFile(xlsxPath);
  assert.equal(readXlsx.ok, false);
  assert.equal(readXlsx.error_code, 'XLSX_READ_UNSUPPORTED');

  // Dev tools static analysis flags eval & shell:true
  const scan = manager.devTools.analyzeSourceCode('eval(user);\nspawn("x",{shell:true});', 'app.js');
  assert.ok(scan.findings.some(f => f.rule === 'no-eval'));
  assert.ok(scan.findings.some(f => f.rule === 'shell-injection'));
});

test('Part 11 & 12: Multi-step task planner, conflict detection, partial failure & cancellation via API', async () => {
  const plan = manager.planner.planTask('Find my college project files, organize them and delete old files and create a summary pdf');
  assert.equal(plan.ok, true);
  assert.ok(plan.steps.length >= 4);
  assert.equal(plan.highestRisk, 'HIGH');
  assert.ok(plan.conflicts.length >= 1);

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.auth = req.headers['x-test-token'] === 'alice'
      ? { verified: true, userId: 'alice', role: 'user' }
      : { verified: false, userId: null, role: 'anonymous' };
    next();
  });
  app.use('/api/automation', createAutomationRouter());
  const srv = http.createServer(app);
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}/api/automation`;
  try {
    const sub = await (await fetch(`${base}/tasks/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-token': 'alice' },
      body: JSON.stringify({ request: 'Open Chrome and search for Python tutorials' })
    })).json();
    assert.equal(sub.success, true);
    assert.equal(sub.task.status, 'Awaiting Approval');
    assert.equal(sub.requiredApprovals.length, 1);

    const cancel = await (await fetch(`${base}/tasks/${sub.task.taskId}/cancel`, {
      method: 'POST',
      headers: { 'x-test-token': 'alice' }
    })).json();
    assert.equal(cancel.success, true);
    assert.equal(cancel.task.status, 'Cancelled');
  } finally {
    srv.close();
  }
});
