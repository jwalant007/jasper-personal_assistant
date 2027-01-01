/**
 * J.A.S.P.E.R. OS — Sprint 03 Part 09: Spreadsheet & Data Processing Engine
 *
 * Capabilities:
 *   - Full RFC-4180 CSV parse & serialize
 *   - Native OOXML .xlsx writer (zero external dependencies, reuses documentEngine.buildZipBuffer)
 *   - Cell editing, sort, filter, totals, averages, missing-value detection
 *   - Clearly separates calculated metrics from original source rows
 *   - Honest reporting: complex styled external .xlsx reading requires a dedicated parser library
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { checkFilePath } = require('../securityPolicy');
const { buildZipBuffer } = require('../documents/documentEngine');
const rollbackManager = require('../rollbackManager');

function escapeXml(str) {
  return String(str ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function parseCsv(csvText) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  const text = String(csvText || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') inQuotes = false;
      else field += ch;
    } else {
      if (ch === '"') inQuotes = true;
      else if (ch === ',') { row.push(field); field = ''; }
      else if (ch === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
      else field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) { row.push(field); rows.push(row); }
  return rows.filter(r => r.some(c => c !== ''));
}

function toCsv(rows) {
  return (Array.isArray(rows) ? rows : []).map(r =>
    (Array.isArray(r) ? r : []).map(val => {
      const s = String(val ?? '');
      return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    }).join(',')
  ).join('\n');
}

function colLetter(index) {
  let n = index + 1;
  let res = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    res = String.fromCharCode(65 + rem) + res;
    n = Math.floor((n - 1) / 26);
  }
  return res;
}

function buildXlsxBuffer(rows, sheetName = 'Sheet1') {
  const safeSheet = escapeXml(String(sheetName || 'Sheet1').slice(0, 31));
  const sheetRows = (Array.isArray(rows) ? rows : []).map((r, rIdx) => {
    const cells = (Array.isArray(r) ? r : []).map((val, cIdx) => {
      const ref = `${colLetter(cIdx)}${rIdx + 1}`;
      const num = typeof val === 'number' ? val : (val !== '' && !isNaN(Number(val)) && String(val).trim() === String(Number(val)) ? Number(val) : null);
      if (num !== null && Number.isFinite(num)) {
        return `<c r="${ref}"><v>${num}</v></c>`;
      }
      return `<c r="${ref}" t="inlineStr"><is><t>${escapeXml(val)}</t></is></c>`;
    }).join('');
    return `<row r="${rIdx + 1}">${cells}</row>`;
  }).join('');

  const sheetXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${sheetRows}</sheetData></worksheet>`;
  const wbXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${safeSheet}" sheetId="1" r:id="rId1"/></sheets></workbook>`;
  const wbRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`;
  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`;
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
</Types>`;

  return buildZipBuffer([
    { name: '[Content_Types].xml', data: contentTypes },
    { name: '_rels/.rels', data: rels },
    { name: 'xl/workbook.xml', data: wbXml },
    { name: 'xl/_rels/workbook.xml.rels', data: wbRels },
    { name: 'xl/worksheets/sheet1.xml', data: sheetXml }
  ]);
}

function analyzeRows(rows, { sortByColumn = null, sortDirection = 'asc', filterColumn = null, filterValue = null } = {}) {
  if (!Array.isArray(rows) || rows.length === 0) {
    return { ok: false, error: 'Dataset is empty.' };
  }
  const headers = rows[0].map(String);
  let dataRows = rows.slice(1).map(r => [...r]);

  // Filter
  if (filterColumn !== null && filterValue !== null && String(filterValue).trim() !== '') {
    const fIdx = typeof filterColumn === 'number' ? filterColumn : headers.indexOf(String(filterColumn));
    if (fIdx >= 0) {
      const needle = String(filterValue).toLowerCase();
      dataRows = dataRows.filter(r => String(r[fIdx] ?? '').toLowerCase().includes(needle));
    }
  }

  // Sort
  if (sortByColumn !== null && sortByColumn !== '') {
    const sIdx = typeof sortByColumn === 'number' ? sortByColumn : headers.indexOf(String(sortByColumn));
    if (sIdx >= 0) {
      const dir = sortDirection === 'desc' ? -1 : 1;
      dataRows.sort((a, b) => {
        const na = Number(a[sIdx]);
        const nb = Number(b[sIdx]);
        if (!isNaN(na) && !isNaN(nb) && a[sIdx] !== '' && b[sIdx] !== '') return (na - nb) * dir;
        return String(a[sIdx] ?? '').localeCompare(String(b[sIdx] ?? '')) * dir;
      });
    }
  }

  // Numeric stats & missing value detection (clearly separated from sourceData!)
  const missingValues = [];
  const columnStats = {};
  headers.forEach((h, cIdx) => {
    const nums = [];
    let missingCount = 0;
    dataRows.forEach((r, rIdx) => {
      const v = r[cIdx];
      if (v === undefined || v === null || String(v).trim() === '') {
        missingCount += 1;
        missingValues.push({ row: rIdx + 2, column: h });
      } else {
        const n = Number(v);
        if (Number.isFinite(n)) nums.push(n);
      }
    });
    columnStats[h] = {
      missingCount,
      numericCount: nums.length,
      sum: nums.length ? +nums.reduce((a, b) => a + b, 0).toFixed(4) : null,
      average: nums.length ? +(nums.reduce((a, b) => a + b, 0) / nums.length).toFixed(4) : null,
      min: nums.length ? Math.min(...nums) : null,
      max: nums.length ? Math.max(...nums) : null
    };
  });

  return {
    ok: true,
    sourceData: { headers, rowCount: dataRows.length, rows: dataRows.slice(0, 100) },
    calculatedMetrics: { columnStats, missingValueCount: missingValues.length, missingValues: missingValues.slice(0, 50) }
  };
}

function readSpreadsheetFile(filePath) {
  const check = checkFilePath(filePath, { mustExist: true });
  if (!check.ok) return check;
  const ext = path.extname(check.resolved).toLowerCase();
  if (ext === '.csv') {
    const rows = parseCsv(fs.readFileSync(check.resolved, 'utf8'));
    return { ok: true, format: 'csv', path: check.resolved, rows, ...analyzeRows(rows) };
  }
  if (ext === '.xlsx') {
    return {
      ok: false,
      error_code: 'XLSX_READ_UNSUPPORTED',
      error: 'Reading existing binary .xlsx files requires an external parser library (e.g. exceljs/xlsx). Exporting new .xlsx and full CSV read/write are supported natively.'
    };
  }
  return { ok: false, error_code: 'UNSUPPORTED_FORMAT', error: `Unsupported spreadsheet format "${ext}".` };
}

function exportSpreadsheet({ filePath, rows, format = 'csv', sheetName = 'Sheet1', ownerId, taskId = null, overwrite = false, permissionVerified = false } = {}) {
  if (!permissionVerified) return { ok: false, error_code: 'PERMISSION_REQUIRED', error: 'Approval required to export spreadsheet.' };
  const check = checkFilePath(filePath);
  if (!check.ok) return check;
  if (fs.existsSync(check.resolved) && !overwrite) {
    return { ok: false, error_code: 'FILE_EXISTS', error: 'Target spreadsheet already exists. Refusing to overwrite.' };
  }
  const fmt = String(format || path.extname(check.resolved).replace('.', '') || 'csv').toLowerCase();
  const buf = fmt === 'xlsx' ? buildXlsxBuffer(rows, sheetName) : Buffer.from(toCsv(rows), 'utf8');
  fs.mkdirSync(path.dirname(check.resolved), { recursive: true });
  const bkp = rollbackManager.createBackup({
    ownerId,
    taskId,
    action: fs.existsSync(check.resolved) ? 'overwrite' : 'create',
    originalPath: check.resolved
  });
  if (!bkp.ok) return bkp;
  fs.writeFileSync(check.resolved, buf);
  return { ok: true, path: check.resolved, format: fmt, sizeBytes: buf.length, backupId: bkp.backup.backupId, rollbackAvailable: true };
}

module.exports = {
  parseCsv,
  toCsv,
  buildXlsxBuffer,
  analyzeRows,
  readSpreadsheetFile,
  exportSpreadsheet
};
