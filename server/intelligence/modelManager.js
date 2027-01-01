/**
 * J.A.S.P.E.R. OS — Sprint 02 Parts 1 & 13
 * Centralized AI Model Manager, Provider Adapters & Intelligent Fallback Engine
 *
 * Supported providers:
 *   - gemini         (Google Gemini REST API)
 *   - openai         (OpenAI-compatible /v1/chat/completions)
 *   - claude         (Anthropic Messages API)
 *   - ollama         (Local/offline Ollama server)
 *   - open_knowledge (Zero-key open-reference fallback via existing knowledgeEngine)
 *
 * Security invariants:
 *   - Provider API keys stay strictly server-side (never returned or logged).
 *   - Private/sensitive payloads NEVER silently fail over to another external provider
 *     without explicit crossProviderApproved: true.
 *   - Honest availability reporting — never fakes online providers or offline capability.
 */
'use strict';

const https = require('https');
const http = require('http');
const { readJson, writeJsonAtomic } = require('../os4/storage');
const { logEvent, logSecurityAudit, redactString } = require('../core/logger');

const CONFIG_FILE = 'intel_model_config.json';

const PROVIDER_CATALOG = Object.freeze({
  gemini: Object.freeze({
    id: 'gemini',
    name: 'Google Gemini',
    kind: 'cloud',
    supportsOffline: false,
    models: Object.freeze([
      { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash', contextWindow: 1000000, multimodal: ['text', 'image', 'pdf', 'audio', 'video'], costTier: 'LOW' },
      { id: 'gemini-2.0-flash', label: 'Gemini 2.0 Flash', contextWindow: 1000000, multimodal: ['text', 'image', 'pdf', 'audio'], costTier: 'LOW' }
    ])
  }),
  openai: Object.freeze({
    id: 'openai',
    name: 'OpenAI-Compatible',
    kind: 'cloud',
    supportsOffline: false,
    models: Object.freeze([
      { id: 'gpt-4o-mini', label: 'GPT-4o mini', contextWindow: 128000, multimodal: ['text', 'image'], costTier: 'LOW' },
      { id: 'gpt-4o', label: 'GPT-4o', contextWindow: 128000, multimodal: ['text', 'image'], costTier: 'MODERATE' }
    ])
  }),
  claude: Object.freeze({
    id: 'claude',
    name: 'Anthropic Claude',
    kind: 'cloud',
    supportsOffline: false,
    models: Object.freeze([
      { id: 'claude-3-5-sonnet-latest', label: 'Claude 3.5 Sonnet', contextWindow: 200000, multimodal: ['text', 'image', 'pdf'], costTier: 'MODERATE' },
      { id: 'claude-3-5-haiku-latest', label: 'Claude 3.5 Haiku', contextWindow: 200000, multimodal: ['text', 'image'], costTier: 'LOW' }
    ])
  }),
  ollama: Object.freeze({
    id: 'ollama',
    name: 'Ollama (Local AI)',
    kind: 'local',
    supportsOffline: true,
    models: Object.freeze([
      { id: 'llama3.2:latest', label: 'Llama 3.2 (Local)', contextWindow: 32000, multimodal: ['text'], costTier: 'FREE_LOCAL' },
      { id: 'qwen2.5:7b', label: 'Qwen 2.5 7B (Local)', contextWindow: 32000, multimodal: ['text'], costTier: 'FREE_LOCAL' }
    ])
  }),
  open_knowledge: Object.freeze({
    id: 'open_knowledge',
    name: 'Open Knowledge Fallback',
    kind: 'cloud',
    supportsOffline: false,
    models: Object.freeze([
      { id: 'open-reference-v1', label: 'Wikipedia / Reference / Math', contextWindow: 8000, multimodal: ['text'], costTier: 'FREE_LOCAL' }
    ])
  })
});

const DEFAULT_CONFIG = Object.freeze({
  defaultProvider: 'gemini',
  defaultModel: 'gemini-2.5-flash',
  fallbackChain: ['gemini', 'openai', 'claude', 'ollama', 'open_knowledge'],
  timeoutMs: 20000,
  maxRetries: 1,
  allowCrossProviderFallbackForPublic: true
});

function estimateTokens(text) {
  const s = String(text || '');
  return Math.max(0, Math.ceil(s.length / 4));
}

function getProviderKeyPresence() {
  const geminiKey = (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '').trim();
  const openaiKey = (process.env.OPENAI_API_KEY || '').trim();
  const claudeKey = (process.env.ANTHROPIC_API_KEY || '').trim();
  const ollamaUrl = (process.env.OLLAMA_URL || process.env.OLLAMA_HOST || '').trim();
  const isCloud = Boolean(process.env.RENDER || process.env.NODE_ENV === 'production');
  return {
    gemini: geminiKey.length >= 16,
    openai: openaiKey.length >= 16,
    claude: claudeKey.length >= 16,
    ollama: Boolean(!isCloud && ollamaUrl),
    open_knowledge: true,
    isCloud
  };
}

function createModelManager(deps = {}) {
  const { knowledgeEngine, adapters: customAdapters = {} } = deps;

  const metrics = {};
  for (const id of Object.keys(PROVIDER_CATALOG)) {
    metrics[id] = { calls: 0, succeeded: 0, failed: 0, fallbacks: 0, estimatedTokens: 0, totalLatencyMs: 0, lastLatencyMs: null, lastError: null, lastUsedAt: null };
  }
  const rateBuckets = new Map();

  function getConfig() {
    const saved = readJson(CONFIG_FILE, {});
    const validIds = new Set(Object.keys(PROVIDER_CATALOG));
    const chain = Array.isArray(saved?.fallbackChain)
      ? saved.fallbackChain.filter(p => validIds.has(p))
      : [...DEFAULT_CONFIG.fallbackChain];
    return {
      defaultProvider: validIds.has(saved?.defaultProvider) ? saved.defaultProvider : DEFAULT_CONFIG.defaultProvider,
      defaultModel: typeof saved?.defaultModel === 'string' && saved.defaultModel.trim() ? saved.defaultModel.trim() : DEFAULT_CONFIG.defaultModel,
      fallbackChain: chain.length > 0 ? chain : [...DEFAULT_CONFIG.fallbackChain],
      timeoutMs: Math.max(500, Math.min(60000, Number(saved?.timeoutMs) || DEFAULT_CONFIG.timeoutMs)),
      maxRetries: Math.max(0, Math.min(2, Number(saved?.maxRetries ?? DEFAULT_CONFIG.maxRetries))),
      allowCrossProviderFallbackForPublic: saved?.allowCrossProviderFallbackForPublic !== false
    };
  }

  function updateConfig(patch = {}, { actorId = 'jwalant', fromAgent = null } = {}) {
    if (fromAgent) {
      logSecurityAudit('model_manager.unauthorized_config_change', { agentId: fromAgent, actorId }, 'WARNING');
      return { ok: false, statusCode: 403, error: 'Agents cannot modify AI model configuration.' };
    }
    const cur = getConfig();
    const validIds = new Set(Object.keys(PROVIDER_CATALOG));
    const nextProvider = validIds.has(patch.defaultProvider) ? patch.defaultProvider : cur.defaultProvider;
    const provModels = PROVIDER_CATALOG[nextProvider]?.models || [];
    const requestedModel = typeof patch.defaultModel === 'string' && patch.defaultModel.trim() ? patch.defaultModel.trim().slice(0, 80) : null;
    const alignedModel = (requestedModel && provModels.some(m => m.id === requestedModel))
      ? requestedModel
      : (provModels.some(m => m.id === cur.defaultModel) && nextProvider === cur.defaultProvider
        ? cur.defaultModel
        : (provModels[0]?.id || cur.defaultModel));
    const next = {
      defaultProvider: nextProvider,
      defaultModel: alignedModel,
      fallbackChain: Array.isArray(patch.fallbackChain)
        ? [...new Set(patch.fallbackChain.filter(p => validIds.has(p)))]
        : cur.fallbackChain,
      timeoutMs: patch.timeoutMs !== undefined ? Math.max(500, Math.min(60000, Number(patch.timeoutMs) || cur.timeoutMs)) : cur.timeoutMs,
      maxRetries: patch.maxRetries !== undefined ? Math.max(0, Math.min(2, Number(patch.maxRetries) || 0)) : cur.maxRetries,
      allowCrossProviderFallbackForPublic: typeof patch.allowCrossProviderFallbackForPublic === 'boolean'
        ? patch.allowCrossProviderFallbackForPublic
        : cur.allowCrossProviderFallbackForPublic,
      updatedAt: new Date().toISOString()
    };
    if (next.fallbackChain.length === 0) next.fallbackChain = [...DEFAULT_CONFIG.fallbackChain];
    writeJsonAtomic(CONFIG_FILE, next);
    return { ok: true, config: next };
  }

  function checkProviderRateLimit(providerId, maxPerMin = 60) {
    const now = Date.now();
    const hist = (rateBuckets.get(providerId) || []).filter(ts => now - ts < 60000);
    if (hist.length >= maxPerMin) {
      rateBuckets.set(providerId, hist);
      return false;
    }
    hist.push(now);
    rateBuckets.set(providerId, hist);
    return true;
  }

  function listProviders() {
    const present = getProviderKeyPresence();
    return Object.values(PROVIDER_CATALOG).map(p => {
      const configured = Boolean(present[p.id] || customAdapters[p.id]);
      const m = metrics[p.id];
      const status = configured
        ? (m.lastError && m.failed > m.succeeded ? 'DEGRADED' : 'HEALTHY')
        : (p.id === 'ollama' ? 'UNAVAILABLE' : 'REQUIRES_KEY');
      return {
        id: p.id,
        name: p.name,
        kind: p.kind,
        supportsOffline: p.supportsOffline,
        configured,
        status,
        models: p.models.map(mod => ({ ...mod, provider: p.id })),
        metrics: {
          calls: m.calls,
          succeeded: m.succeeded,
          failed: m.failed,
          fallbacks: m.fallbacks,
          estimatedTokens: m.estimatedTokens,
          avgLatencyMs: m.succeeded > 0 ? Math.round(m.totalLatencyMs / m.succeeded) : null,
          lastLatencyMs: m.lastLatencyMs,
          lastError: m.lastError,
          lastUsedAt: m.lastUsedAt
        }
      };
    });
  }

  function findModelCapabilities(providerId, modelId) {
    const prov = PROVIDER_CATALOG[providerId];
    if (!prov) return null;
    return prov.models.find(m => m.id === modelId) || prov.models[0] || null;
  }

  function httpJsonPost(urlStr, headers, bodyObj, timeoutMs) {
    return new Promise((resolve, reject) => {
      const u = new URL(urlStr);
      const mod = u.protocol === 'https:' ? https : http;
      const body = JSON.stringify(bodyObj);
      const req = mod.request({
        hostname: u.hostname,
        port: u.port || (u.protocol === 'https:' ? 443 : 80),
        path: u.pathname + u.search,
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), ...headers },
        timeout: timeoutMs
      }, (res) => {
        let raw = '';
        res.on('data', chunk => { raw += chunk; });
        res.on('end', () => {
          let parsed = null;
          try { parsed = JSON.parse(raw); } catch {}
          if (res.statusCode >= 200 && res.statusCode < 300) return resolve(parsed);
          return reject(Object.assign(new Error(`HTTP ${res.statusCode}: ${redactString(raw.slice(0, 160))}`), { status: res.statusCode }));
        });
      });
      req.on('timeout', () => req.destroy(Object.assign(new Error(`Timed out after ${timeoutMs}ms`), { code: 'ETIMEDOUT' })));
      req.on('error', reject);
      req.write(body);
      req.end();
    });
  }

  async function callBuiltInAdapter(providerId, req) {
    if (customAdapters[providerId]) {
      return customAdapters[providerId](req);
    }
    const { prompt, model, timeoutMs, contextMessages = [] } = req;

    if (providerId === 'gemini') {
      const key = (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '').trim();
      if (!key) throw Object.assign(new Error('Gemini API key not configured.'), { code: 'REQUIRES_KEY' });
      if (knowledgeEngine?.queryGeminiCloud) {
        const text = await knowledgeEngine.queryGeminiCloud(prompt, key, { model: model || 'gemini-2.5-flash' });
        return { text: String(text || '').trim(), model: model || 'gemini-2.5-flash' };
      }
      throw new Error('Gemini adapter unavailable.');
    }

    if (providerId === 'openai') {
      const key = (process.env.OPENAI_API_KEY || '').trim();
      if (!key) throw Object.assign(new Error('OpenAI API key not configured.'), { code: 'REQUIRES_KEY' });
      const base = (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, '');
      const messages = [...contextMessages.slice(-8), { role: 'user', content: prompt }];
      const data = await httpJsonPost(`${base}/chat/completions`, { Authorization: `Bearer ${key}` }, {
        model: model || process.env.OPENAI_MODEL || 'gpt-4o-mini',
        messages,
        max_tokens: 900
      }, timeoutMs);
      const text = data?.choices?.[0]?.message?.content?.trim() || '';
      if (!text) throw new Error('Empty response from OpenAI-compatible provider.');
      return { text, model: model || 'gpt-4o-mini' };
    }

    if (providerId === 'claude') {
      const key = (process.env.ANTHROPIC_API_KEY || '').trim();
      if (!key) throw Object.assign(new Error('Anthropic Claude API key not configured.'), { code: 'REQUIRES_KEY' });
      const messages = [...contextMessages.slice(-8).map(m => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: String(m.content || '') })), { role: 'user', content: prompt }];
      const data = await httpJsonPost('https://api.anthropic.com/v1/messages', {
        'x-api-key': key,
        'anthropic-version': '2023-06-01'
      }, {
        model: model || 'claude-3-5-sonnet-latest',
        max_tokens: 900,
        messages
      }, timeoutMs);
      const text = Array.isArray(data?.content) ? data.content.map(b => b.text || '').join('\n').trim() : '';
      if (!text) throw new Error('Empty response from Claude API.');
      return { text, model: model || 'claude-3-5-sonnet-latest' };
    }

    if (providerId === 'ollama') {
      const host = (process.env.OLLAMA_URL || process.env.OLLAMA_HOST || '').trim().replace(/\/+$/, '');
      if (!host) throw Object.assign(new Error('Local Ollama endpoint not configured.'), { code: 'UNAVAILABLE' });
      const data = await httpJsonPost(`${host}/api/generate`, {}, {
        model: model || 'llama3.2:latest',
        prompt,
        stream: false
      }, timeoutMs);
      const text = String(data?.response || '').trim();
      if (!text) throw new Error('Empty response from local Ollama.');
      return { text, model: model || 'llama3.2:latest', offline: true };
    }

    if (providerId === 'open_knowledge') {
      if (!knowledgeEngine?.resolveUniversalQuery) {
        throw new Error('Open knowledge fallback unavailable.');
      }
      const text = await knowledgeEngine.resolveUniversalQuery(prompt, { skipCloudLlm: true });
      return { text: String(text || '').trim(), model: 'open-reference-v1' };
    }

    throw new Error(`Unknown provider: ${providerId}`);
  }

  /**
   * Centralized dispatch with capability check, rate limiting, privacy guard, timeouts & fallback.
   */
  async function dispatch({
    prompt,
    preferredProvider = null,
    preferredModel = null,
    requiredModality = 'text',
    contextMessages = [],
    dataSensitivity = 'PUBLIC',
    crossProviderApproved = false,
    allowFallback = true,
    timeoutMs = null
  } = {}) {
    const cleanPrompt = String(prompt || '').trim();
    if (!cleanPrompt) {
      return { ok: false, error_code: 'EMPTY_PROMPT', error: 'Prompt is required.' };
    }

    const cfg = getConfig();
    const isPrivate = dataSensitivity === 'PRIVATE_LOCAL' || dataSensitivity === 'SECRET';
    const primaryProvider = preferredProvider && PROVIDER_CATALOG[preferredProvider] ? preferredProvider : cfg.defaultProvider;

    let candidates = [primaryProvider];
    if (allowFallback) {
      if (isPrivate && !crossProviderApproved) {
        // STRICT PRIVACY INVARIANT: never silently send private data to another external provider
        candidates = [primaryProvider];
      } else if (cfg.allowCrossProviderFallbackForPublic || crossProviderApproved) {
        candidates = [...new Set([primaryProvider, ...cfg.fallbackChain])];
      }
    }

    const attemptErrors = [];
    const effTimeout = Math.max(200, Math.min(60000, Number(timeoutMs) || cfg.timeoutMs));

    for (let i = 0; i < candidates.length; i++) {
      const pid = candidates[i];
      const prov = PROVIDER_CATALOG[pid];
      if (!prov) continue;

      // Capability check for multimodal modality
      const modelId = (pid === primaryProvider && preferredModel) ? preferredModel : prov.models[0]?.id;
      const cap = findModelCapabilities(pid, modelId);
      if (requiredModality && requiredModality !== 'text' && cap && !cap.multimodal.includes(requiredModality)) {
        attemptErrors.push({ provider: pid, code: 'MODEL_FORMAT_UNSUPPORTED', message: `${prov.name} (${modelId}) does not support "${requiredModality}" input.` });
        continue;
      }

      if (!checkProviderRateLimit(pid)) {
        attemptErrors.push({ provider: pid, code: 'RATE_LIMITED', message: `Rate limit exceeded for ${pid}.` });
        continue;
      }

      const m = metrics[pid];
      const maxAttempts = 1 + Math.max(0, Math.min(2, Number(cfg.maxRetries ?? 0)));
      let succeeded = false;
      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        m.calls += 1;
        if (i > 0 && attempt === 0) m.fallbacks += 1;
        const started = Date.now();

        try {
          const res = await new Promise((resolve, reject) => {
            const t = setTimeout(() => reject(Object.assign(new Error(`${pid} timed out after ${effTimeout}ms`), { code: 'ETIMEDOUT' })), effTimeout);
            Promise.resolve().then(() => callBuiltInAdapter(pid, { prompt: cleanPrompt, model: modelId, timeoutMs: effTimeout, contextMessages }))
              .then(v => { clearTimeout(t); resolve(v); }, e => { clearTimeout(t); reject(e); });
          });

          const text = String(res?.text || '').trim();
          if (!text) throw new Error('Provider returned an empty response.');

          const latencyMs = Date.now() - started;
          const estTok = estimateTokens(cleanPrompt) + estimateTokens(text);
          m.succeeded += 1;
          m.estimatedTokens += estTok;
          m.totalLatencyMs += latencyMs;
          m.lastLatencyMs = latencyMs;
          m.lastError = null;
          m.lastUsedAt = new Date().toISOString();

          succeeded = true;
          return {
            ok: true,
            provider: pid,
            model: res.model || modelId,
            kind: prov.kind,
            offline: Boolean(res.offline || prov.supportsOffline),
            usedFallback: i > 0,
            fallbackFrom: i > 0 ? primaryProvider : null,
            text,
            latencyMs,
            estimatedTokens: estTok,
            attemptErrors
          };
        } catch (err) {
          const cleanErr = redactString(err.message);
          m.failed += 1;
          m.lastError = cleanErr;
          m.lastUsedAt = new Date().toISOString();
          attemptErrors.push({ provider: pid, code: err.code || 'PROVIDER_ERROR', message: cleanErr });
          logEvent('warn', 'model_manager.provider_failed', { provider: pid, error: cleanErr, attempt: attempt + 1 });
          const isTransient = err.code === 'ETIMEDOUT' || err.status === 429 || (err.status >= 500 && err.status <= 599);
          if (!isTransient || attempt >= maxAttempts - 1) break;
        }
      }
      if (succeeded) break;
    }

    return {
      ok: false,
      error_code: isPrivate && !crossProviderApproved ? 'PRIVACY_FALLBACK_BLOCKED' : 'ALL_PROVIDERS_FAILED',
      error: isPrivate && !crossProviderApproved
        ? 'Primary provider failed and cross-provider fallback is blocked for private data without explicit approval.'
        : 'All authorized AI providers failed or are unavailable.',
      attemptErrors
    };
  }

  return {
    PROVIDER_CATALOG,
    getConfig,
    updateConfig,
    listProviders,
    findModelCapabilities,
    dispatch,
    getOfflineCapabilityStatus: () => {
      const present = getProviderKeyPresence();
      return {
        offlineLlmAvailable: present.ollama || Boolean(customAdapters.ollama),
        provider: 'ollama',
        note: present.ollama
          ? 'Local Ollama endpoint configured.'
          : 'No local Ollama runtime connected — cloud-dependent AI queries cannot execute offline.'
      };
    }
  };
}

module.exports = {
  PROVIDER_CATALOG,
  estimateTokens,
  getProviderKeyPresence,
  createModelManager
};
