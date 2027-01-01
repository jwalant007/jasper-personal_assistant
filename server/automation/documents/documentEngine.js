/**
 * J.A.S.P.E.R. OS — Sprint 03 Part 08: Document Creation, Editing & Conversion
 *
 * Supported formats: TXT, Markdown, HTML, JSON, CSV, PDF (real PDF 1.4), DOCX (real OOXML ZIP).
 * Zero external dependencies required — uses pure Node.js built-ins.
 * Preserves originals, prevents accidental overwrites, creates SHA-256 backups via rollbackManager.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { checkFilePath } = require('../securityPolicy');
const rollbackManager = require('../rollbackManager');

const SUPPORTED_FORMATS = Object.freeze(['txt', 'md', 'html', 'json', 'csv', 'pdf', 'docx']);

// Minimal pure-JS CRC32 & ZIP builder (STORED method) for valid DOCX/XLSX OOXML archives
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[i] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function buildZipBuffer(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;

  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const content = Buffer.isBuffer(data) ? data : Buffer.from(String(data), 'utf8');
    const crc = crc32(content);

    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0, 6);
    lh.writeUInt16LE(0, 8); // STORED
    lh.writeUInt16LE(0, 10);
    lh.writeUInt16LE(0, 12);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(content.length, 18);
    lh.writeUInt32LE(content.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    lh.writeUInt16LE(0, 28);
    locals.push(lh, nameBuf, content);

    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0, 8);
    ch.writeUInt16LE(0, 10);
    ch.writeUInt16LE(0, 12);
    ch.writeUInt16LE(0, 14);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(content.length, 20);
    ch.writeUInt32LE(content.length, 24);
    ch.writeUInt16LE(nameBuf.length, 28);
    ch.writeUInt16LE(0, 30);
    ch.writeUInt16LE(0, 32);
    ch.writeUInt16LE(0, 34);
    ch.writeUInt16LE(0, 36);
    ch.writeUInt32LE(0, 38);
    ch.writeUInt32LE(offset, 42);
    centrals.push(ch, nameBuf);

    offset += lh.length + nameBuf.length + content.length;
  }

  const centralBuf = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...locals, centralBuf, eocd]);
}

function escapeXml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escapeHtml(str) {
  return escapeXml(str).replace(/'/g, '&#39;');
}

function buildPdfBuffer(title, text) {
  const safePdfText = (s) => String(s || '').replace(/[^\x20-\x7E]/g, ' ').replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
  const lines = [String(title || 'JASPER Document'), '', ...String(text || '').split(/\r?\n/)].slice(0, 48);
  const textOps = lines.map((line, i) => `1 0 0 1 50 ${760 - i * 15} Tm (${safePdfText(line.slice(0, 95))}) Tj`).join('\n');
  const stream = `BT\n/F1 11 Tf\n${textOps}\nET`;

  const objs = [
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
    '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
    '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj',
    `4 0 obj << /Length ${Buffer.byteLength(stream, 'utf8')} >> stream\n${stream}\nendstream endobj`,
    '5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj'
  ];

  let out = '%PDF-1.4\n';
  const offsets = [0];
  for (const o of objs) {
    offsets.push(Buffer.byteLength(out, 'utf8'));
    out += o + '\n';
  }
  const xrefOffset = Buffer.byteLength(out, 'utf8');
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objs.length; i++) {
    out += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  out += `trailer << /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(out, 'utf8');
}

function buildDocxBuffer(title, text) {
  const paragraphs = [title, '', ...String(text || '').split(/\r?\n/)].map(line =>
    `<w:p><w:r><w:t xml:space="preserve">${escapeXml(line)}</w:t></w:r></w:p>`
  ).join('');
  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${paragraphs}<w:sectPr/></w:body></w:document>`;
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`;
  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;
  return buildZipBuffer([
    { name: '[Content_Types].xml', data: contentTypes },
    { name: '_rels/.rels', data: rels },
    { name: 'word/document.xml', data: documentXml }
  ]);
}

function formatDocumentBuffer({ format, title = 'JASPER Document', content = '' }) {
  const fmt = String(format || 'txt').toLowerCase().replace(/^\./, '');
  if (!SUPPORTED_FORMATS.includes(fmt)) {
    return { ok: false, error_code: 'UNSUPPORTED_FORMAT', error: `Unsupported document format "${fmt}". Supported: ${SUPPORTED_FORMATS.join(', ')}.` };
  }
  if (fmt === 'txt' || fmt === 'md' || fmt === 'csv') {
    return { ok: true, format: fmt, buffer: Buffer.from(String(content), 'utf8') };
  }
  if (fmt === 'json') {
    const data = typeof content === 'string' ? (() => { try { return JSON.parse(content); } catch { return { title, body: content }; } })() : content;
    return { ok: true, format: fmt, buffer: Buffer.from(JSON.stringify(data, null, 2), 'utf8') };
  }
  if (fmt === 'html') {
    const body = String(content).split(/\r?\n/).map(l => `<p>${escapeHtml(l)}</p>`).join('\n');
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title></head><body><h1>${escapeHtml(title)}</h1>${body}</body></html>`;
    return { ok: true, format: fmt, buffer: Buffer.from(html, 'utf8') };
  }
  if (fmt === 'pdf') return { ok: true, format: 'pdf', buffer: buildPdfBuffer(title, content) };
  if (fmt === 'docx') return { ok: true, format: 'docx', buffer: buildDocxBuffer(title, content) };
  return { ok: false, error_code: 'UNSUPPORTED_FORMAT', error: `Conversion to "${fmt}" is unsupported.` };
}

function createDocument({ filePath, format, title = 'JASPER Document', content = '', ownerId, taskId = null, overwrite = false, permissionVerified = false } = {}) {
  if (!permissionVerified) return { ok: false, error_code: 'PERMISSION_REQUIRED', error: 'Approval required to create document.' };
  const check = checkFilePath(filePath);
  if (!check.ok) return check;
  if (fs.existsSync(check.resolved) && !overwrite) {
    return { ok: false, error_code: 'FILE_EXISTS', error: 'Document already exists. Refusing to overwrite without approval.' };
  }
  const built = formatDocumentBuffer({ format: format || path.extname(check.resolved), title, content });
  if (!built.ok) return built;

  fs.mkdirSync(path.dirname(check.resolved), { recursive: true });
  const bkp = rollbackManager.createBackup({
    ownerId,
    taskId,
    action: fs.existsSync(check.resolved) ? 'overwrite' : 'create',
    originalPath: check.resolved
  });
  if (!bkp.ok) return bkp;
  fs.writeFileSync(check.resolved, built.buffer);
  return { ok: true, path: check.resolved, format: built.format, sizeBytes: built.buffer.length, backupId: bkp.backup.backupId, rollbackAvailable: true };
}

function summarizeDocument(content) {
  const text = String(content || '').trim();
  if (!text) return { ok: false, error: 'Document content is empty.' };
  const lines = text.split(/\r?\n/).filter(l => l.trim());
  const words = text.split(/\s+/).filter(Boolean);
  return {
    ok: true,
    lineCount: lines.length,
    wordCount: words.length,
    charCount: text.length,
    preview: lines.slice(0, 5).join(' ').slice(0, 400)
  };
}

function convertDocument({ sourcePath, targetPath, targetFormat, ownerId, taskId = null, permissionVerified = false } = {}) {
  if (!permissionVerified) return { ok: false, error_code: 'PERMISSION_REQUIRED', error: 'Approval required to convert document.' };
  const srcCheck = checkFilePath(sourcePath, { mustExist: true });
  if (!srcCheck.ok) return srcCheck;
  const ext = path.extname(srcCheck.resolved).toLowerCase();
  if (!['.txt', '.md', '.html', '.json', '.csv'].includes(ext)) {
    return {
      ok: false,
      error_code: 'CONVERSION_UNSUPPORTED',
      error: `Source format "${ext}" cannot be parsed natively without external binary converters. Supported source formats: .txt, .md, .html, .json, .csv.`
    };
  }
  const raw = fs.readFileSync(srcCheck.resolved, 'utf8');
  return createDocument({
    filePath: targetPath,
    format: targetFormat || path.extname(targetPath),
    title: path.basename(srcCheck.resolved, ext),
    content: raw,
    ownerId,
    taskId,
    overwrite: false,
    permissionVerified: true
  });
}

module.exports = {
  SUPPORTED_FORMATS,
  buildZipBuffer,
  buildPdfBuffer,
  buildDocxBuffer,
  formatDocumentBuffer,
  createDocument,
  summarizeDocument,
  convertDocument
};
