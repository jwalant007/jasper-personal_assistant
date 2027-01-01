/**
 * J.A.S.P.E.R. OS — Sprint 05 Part 08: Document & Media Analysis
 *
 * Reuses SENTINEL fileSafety & aiSecurity. Never executes files.
 * No facial recognition or biometric tracking implemented.
 */
'use strict';

const crypto = require('crypto');
const fileSafety = require('../sentinel/fileSafety');
const aiSecurity = require('../sentinel/aiSecurity');

const MAX_DOC_BYTES = 10 * 1024 * 1024;

function analyzeArtifact({ filename, mimeType = '', base64Content = null, textContent = null, ownerId = 'system' } = {}) {
  const buf = base64Content ? Buffer.from(String(base64Content), 'base64') : Buffer.from(String(textContent || ''), 'utf8');
  if (buf.length === 0) return { ok: false, error_code: 'EMPTY_FILE', error: 'Document content is empty.' };
  if (buf.length > MAX_DOC_BYTES) return { ok: false, error_code: 'FILE_TOO_LARGE', error: 'Artifact exceeds 10 MB limit.' };

  const safety = fileSafety.inspectFileBuffer({ filename, mimeType, buffer: buf, ownerId });
  if (safety.riskLevel === 'CRITICAL') {
    return {
      ok: false,
      error_code: 'UNSAFE_FILE_BLOCKED',
      error: `Blocked unsafe file "${safety.filename}" (${safety.findings.map(f => f.code).join(', ')}).`,
      safety
    };
  }

  const isText = ['text/plain', 'text/markdown', 'application/json', 'text/csv'].includes(String(mimeType).toLowerCase()) ||
    /\.(txt|md|json|csv)$/i.test(safety.filename);
  const extractedText = isText ? buf.toString('utf8').slice(0, 8000) : null;
  const wrapped = extractedText ? aiSecurity.wrapUntrustedContent(extractedText, safety.filename) : null;

  return {
    ok: true,
    filename: safety.filename,
    detectedType: safety.detectedType,
    sizeBytes: buf.length,
    sha256: crypto.createHash('sha256').update(buf).digest('hex'),
    safety,
    textExtracted: Boolean(extractedText),
    extractedText: wrapped ? wrapped.delimitedContent : null,
    promptInjectionDetected: Boolean(wrapped?.injectionDetected),
    ocrAvailable: false,
    ocrNote: 'OCR for scanned PDFs/images requires an external OCR engine (e.g., Tesseract); not bundled.',
    metadataDisclaimer: 'Metadata observations do not prove document authenticity. Facial recognition/biometric tracking is disabled.',
    analyzedAt: new Date().toISOString()
  };
}

module.exports = { analyzeArtifact };
