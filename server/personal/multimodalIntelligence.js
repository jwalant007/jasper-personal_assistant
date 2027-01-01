/**
 * J.A.S.P.E.R. OS — Sprint 07 Part 07: Unified Multimodal Intelligence Engine
 * Reuses Sprint 02 multimodalAndResearch.validateUpload + SENTINEL fileSafety + aiSecurity.
 * Reports OCR, audio transcription, and provider capability fallbacks honestly.
 */
'use strict';

const path = require('path');
const { validateUpload } = require('../intelligence/multimodalAndResearch');
const { inspectFileBuffer } = require('../sentinel/fileSafety');
const { wrapUntrustedContent } = require('../sentinel/aiSecurity');

const EXTRA_DOCS = Object.freeze({
  '.docx': { modality: 'document', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', maxBytes: 15 * 1024 * 1024 },
  '.xlsx': { modality: 'document', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', maxBytes: 15 * 1024 * 1024 },
  '.pptx': { modality: 'document', mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', maxBytes: 25 * 1024 * 1024 }
});

const PROVIDER_CAPABILITIES = Object.freeze({
  gemini: ['text', 'document', 'pdf', 'image', 'audio', 'video'],
  openai: ['text', 'document', 'image'],
  anthropic: ['text', 'document', 'image'],
  ollama: ['text', 'document']
});

function selectProviderForModality({ modality, preferredProvider = 'gemini' }) {
  const prefCaps = PROVIDER_CAPABILITIES[preferredProvider] || [];
  if (prefCaps.includes(modality)) {
    return { provider: preferredProvider, fallbackUsed: false, supported: true };
  }
  for (const [prov, caps] of Object.entries(PROVIDER_CAPABILITIES)) {
    if (caps.includes(modality)) {
      return { provider: prov, fallbackUsed: true, supported: true, reason: `${preferredProvider} does not support ${modality}; fallback suggested: ${prov}.` };
    }
  }
  return { provider: null, fallbackUsed: false, supported: false, reason: `No configured provider supports modality "${modality}".` };
}

function analyzeUpload({
  ownerId,
  filename,
  mimeType = '',
  sizeBytes = 0,
  base64Content = null,
  textContent = null,
  preferredProvider = 'gemini',
  allowCloudProcessing = false
} = {}) {
  const ext = path.extname(String(filename || '')).toLowerCase();
  const baseVal = EXTRA_DOCS[ext]
    ? (Number(sizeBytes) > 0 && Number(sizeBytes) <= EXTRA_DOCS[ext].maxBytes
      ? { ok: true, metadata: { filename: path.basename(filename), modality: EXTRA_DOCS[ext].modality, mimeType: EXTRA_DOCS[ext].mime, ext, sizeBytes: Number(sizeBytes) } }
      : { ok: false, error_code: Number(sizeBytes) > EXTRA_DOCS[ext].maxBytes ? 'FILE_TOO_LARGE' : 'EMPTY_FILE', error: 'Invalid document size.' })
    : validateUpload({ filename, mimeType, sizeBytes, base64Content });

  if (!baseVal.ok) return baseVal;

  const buf = base64Content ? Buffer.from(base64Content, 'base64') : (textContent ? Buffer.from(textContent, 'utf8') : Buffer.alloc(0));
  const safety = inspectFileBuffer({ filename: baseVal.metadata.filename, claimedMime: baseVal.metadata.mimeType, buffer: buf });
  if (!safety.safe) {
    return {
      ok: false,
      statusCode: 403,
      error_code: 'FILE_SAFETY_BLOCKED',
      error: 'Upload rejected by SENTINEL file safety inspection.',
      findings: safety.findings || []
    };
  }

  const mod = baseVal.metadata.modality;
  const routing = selectProviderForModality({ modality: mod, preferredProvider });
  const requiresCloud = mod === 'image' || mod === 'audio' || mod === 'video';
  if (requiresCloud && !allowCloudProcessing) {
    return {
      ok: true,
      metadata: baseVal.metadata,
      safety: { safe: true },
      routing,
      requiresCloudConsent: true,
      message: `Processing ${mod} requires explicit consent before sending to cloud provider "${routing.provider}".`,
      capabilities: {
        ocrAvailable: false,
        audioTranscriptionAvailable: false,
        note: 'No local OCR/Whisper binary is bundled. Cloud multimodal inference requires explicit consent + provider API key.'
      }
    };
  }

  const safeWrappedText = textContent ? wrapUntrustedContent(textContent.slice(0, 12000), baseVal.metadata.filename) : null;
  return {
    ok: true,
    metadata: baseVal.metadata,
    safety: { safe: true },
    routing,
    requiresCloudConsent: false,
    extractedPreview: safeWrappedText,
    capabilities: {
      ocrAvailable: false,
      audioTranscriptionAvailable: false,
      note: 'Validated & sanitized via SENTINEL. Binary OCR/transcription requires external engine or configured cloud provider.'
    }
  };
}

function getSupportedFormats() {
  return {
    documents: ['.pdf', '.docx', '.xlsx', '.pptx', '.txt', '.md', '.csv', '.json'],
    images: ['.png', '.jpg', '.jpeg', '.webp', '.gif'],
    audio: ['.mp3', '.wav', '.ogg', '.webm', '.m4a'],
    video: ['.mp4', '.webm'],
    providerCapabilities: PROVIDER_CAPABILITIES,
    localOcrEngineInstalled: false,
    localWhisperEngineInstalled: false
  };
}

module.exports = {
  selectProviderForModality,
  analyzeUpload,
  getSupportedFormats
};
