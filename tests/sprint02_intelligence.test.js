'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const express = require('../server/node_modules/express');

process.env.NODE_ENV = 'test';

const DATA_DIR = path.join(__dirname, '..', 'server', 'data');
const FILES = [
  'intel_model_config.json',
  'intel_memories.json',
  'intel_conversations.json',
  'intel_preferences.json',
  'core_tasks.json',
  'core_approvals.json'
];
const backups = {};

test.before(() => {
  for (const f of FILES) {
    const full = path.join(DATA_DIR, f);
    backups[f] = fs.existsSync(full) ? fs.readFileSync(full, 'utf8') : null;
    if (fs.existsSync(full)) fs.unlinkSync(full);
  }
});

test.after(() => {
  for (const f of FILES) {
    const full = path.join(DATA_DIR, f);
    if (backups[f] === null) {
      if (fs.existsSync(full)) fs.unlinkSync(full);
    } else {
      fs.writeFileSync(full, backups[f], 'utf8');
    }
  }
});

const { createModelManager } = require('../server/intelligence/modelManager');
const { classifyIntent } = require('../server/intelligence/intentClassifier');
const memCtx = require('../server/intelligence/memoryContextManager');
const mmRes = require('../server/intelligence/multimodalAndResearch');
const { createIntelligenceRouter } = require('../server/intelligence/intelligenceRouter');
const { createCoreOrchestrator } = require('../server/core/orchestrator');
const knowledgeEngine = require('../server/knowledgeEngine');

function makeTestApp({ modelManager, osintService } = {}) {
  const app = express();
  app.use(express.json({ limit: '5mb' }));
  app.use((req, _res, next) => {
    const tok = req.headers['x-test-token'];
    if (tok === 'tok_owner') req.auth = { verified: true, userId: 'jwalant', role: 'owner' };
    else if (tok === 'tok_alice') req.auth = { verified: true, userId: 'alice', role: 'user' };
    else if (tok === 'tok_bob') req.auth = { verified: true, userId: 'bob', role: 'user' };
    else req.auth = { verified: false, userId: null, role: 'anonymous' };
    next();
  });
  app.use('/api/intelligence', createIntelligenceRouter({
    modelManager,
    knowledgeEngine,
    osintService
  }));
  return app;
}

async function withServer(app, fn) {
  const srv = http.createServer(app);
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}/api/intelligence`;
  try {
    await fn(base);
  } finally {
    srv.close();
  }
}

// ── Auth & Spoofing Protection ──────────────────────────────────────────────

test('Sprint 02 Auth: Unauthenticated & spoofed x-user-id rejected with 401', async () => {
  await withServer(makeTestApp(), async (base) => {
    const r1 = await fetch(`${base}/models?userId=jwalant`, {
      headers: { 'x-user-id': 'jwalant' }
    });
    assert.equal(r1.status, 401);
    assert.equal((await r1.json()).error_code, 'UNAUTHENTICATED');

    const r2 = await fetch(`${base}/memories`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-user-id': 'jwalant' },
      body: JSON.stringify({ text: 'spoofed memory', userId: 'jwalant' })
    });
    assert.equal(r2.status, 401);
  });
});

// ── Parts 1 & 13: AI Model Manager, Privacy Fallback & Honest Offline Status ─

test('Parts 1 & 13: Model registry hides secrets, fallback preserves context, private data blocks silent failover', async () => {
  const seenContext = [];
  const prevGemini = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'AIzaTestFakeSecretValue1234567890';

  try {
    const mm = createModelManager({
      knowledgeEngine,
      adapters: {
        gemini: async () => { throw new Error('Simulated upstream 503 with key AIzaTestFakeSecretValue1234567890'); },
        openai: async ({ prompt, contextMessages }) => {
          seenContext.push(...contextMessages);
          return { text: `FALLBACK_OK:${prompt}`, model: 'gpt-4o-mini' };
        }
      }
    });

    // No secrets leaked in provider listing
    const listStr = JSON.stringify(mm.listProviders());
    assert.equal(listStr.includes('AIzaTestFakeSecretValue1234567890'), false);

    // Public fallback succeeds and preserves contextMessages
    const pub = await mm.dispatch({
      prompt: 'explain gravity',
      preferredProvider: 'gemini',
      contextMessages: [{ role: 'user', content: 'previous turn' }],
      dataSensitivity: 'PUBLIC'
    });
    assert.equal(pub.ok, true);
    assert.equal(pub.usedFallback, true);
    assert.equal(pub.fallbackFrom, 'gemini');
    assert.equal(pub.provider, 'openai');
    assert.equal(pub.text, 'FALLBACK_OK:explain gravity');
    assert.equal(seenContext.length, 1);
    assert.equal(seenContext[0].content, 'previous turn');

    // Error log sanitized (no API key leaked)
    assert.equal(JSON.stringify(pub.attemptErrors).includes('AIzaTestFakeSecretValue1234567890'), false);

    // Private local data NEVER silently fails over to another provider without approval
    const priv = await mm.dispatch({
      prompt: 'summarize private tax file',
      preferredProvider: 'gemini',
      dataSensitivity: 'PRIVATE_LOCAL',
      crossProviderApproved: false
    });
    assert.equal(priv.ok, false);
    assert.equal(priv.error_code, 'PRIVACY_FALLBACK_BLOCKED');

    // Explicit approval permits cross-provider fallback
    const privOk = await mm.dispatch({
      prompt: 'summarize private tax file',
      preferredProvider: 'gemini',
      dataSensitivity: 'PRIVATE_LOCAL',
      crossProviderApproved: true
    });
    assert.equal(privOk.ok, true);
    assert.equal(privOk.provider, 'openai');

    // Owner-only config enforcement & agent restriction
    await withServer(makeTestApp({ modelManager: mm }), async (base) => {
      const nonOwner = await fetch(`${base}/models/config`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'x-test-token': 'tok_alice' },
        body: JSON.stringify({ defaultProvider: 'openai' })
      });
      assert.equal(nonOwner.status, 403);

      const fromAgent = await fetch(`${base}/models/config`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'x-test-token': 'tok_owner', 'x-jasper-agent': 'automation' },
        body: JSON.stringify({ defaultProvider: 'openai' })
      });
      assert.equal(fromAgent.status, 403);

      const ownerOk = await fetch(`${base}/models/config`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'x-test-token': 'tok_owner' },
        body: JSON.stringify({ defaultProvider: 'openai', timeoutMs: 15000 })
      });
      assert.equal(ownerOk.status, 200);
      assert.equal((await ownerOk.json()).config.defaultProvider, 'openai');

      const modelsRes = await fetch(`${base}/models`, {
        headers: { 'x-test-token': 'tok_owner' }
      });
      const modelsData = await modelsRes.json();
      assert.equal(modelsData.success, true);
      assert.equal(modelsData.offline.offlineLlmAvailable, false);
    });
  } finally {
    if (prevGemini === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevGemini;
  }
});

test('Part 13: knowledgeEngine.resolveUniversalQuery honors skipCloudLlm: true', async () => {
  const prevGemini = process.env.GEMINI_API_KEY;
  const prevOpenAi = process.env.OPENAI_API_KEY;
  const origGemini = knowledgeEngine.queryGeminiCloud;
  const origOpenAi = knowledgeEngine.queryOpenAICompatibleCloud;

  let cloudCalled = false;
  process.env.GEMINI_API_KEY = 'AIzaTestSkipCloudKey1234567890';
  process.env.OPENAI_API_KEY = 'sk-TestSkipCloudKey1234567890';
  knowledgeEngine.queryGeminiCloud = async () => { cloudCalled = true; return 'SHOULD_NOT_RUN'; };
  knowledgeEngine.queryOpenAICompatibleCloud = async () => { cloudCalled = true; return 'SHOULD_NOT_RUN'; };

  try {
    const out = await knowledgeEngine.resolveUniversalQuery('what is 12 * 12', { skipCloudLlm: true });
    assert.equal(cloudCalled, false);
    assert.match(out, /144/);
  } finally {
    knowledgeEngine.queryGeminiCloud = origGemini;
    knowledgeEngine.queryOpenAICompatibleCloud = origOpenAi;
    if (prevGemini === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevGemini;
    if (prevOpenAi === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = prevOpenAi;
  }
});

// ── Part 2: Intent Classification (13 categories + ambiguity + safety) ───────

test('Part 2: Intent classifier handles all 13 categories, fast-path chat, ambiguity & critical risk', () => {
  // Fast path greeting
  const hi = classifyIntent('hello');
  assert.equal(hi.intent, 'general_conversation');
  assert.equal(hi.skippedForChat, true);
  assert.equal(hi.requiresExecution, false);

  // Ambiguous pronoun refuses blind execution
  const amb = classifyIntent('do it');
  assert.equal(amb.needsClarification, true);
  assert.ok(amb.confidence < 0.55);

  // Pure 3D security drone stays in intelligence, not sentinel
  const drone = classifyIntent('Create a 3D model of a security drone');
  assert.equal(drone.intent, 'image_video_generation');
  assert.equal(drone.targetAgent, 'intelligence');

  // Representative categories
  assert.equal(classifyIntent('explain quantum entanglement').intent, 'question_explanation');
  assert.equal(classifyIntent('research latest news on fusion energy and find sources').intent, 'research_retrieval');
  assert.equal(classifyIntent('write code to debug this react api endpoint').intent, 'software_coding');
  assert.equal(classifyIntent('open notepad and launch app').intent, 'desktop_automation');
  assert.equal(classifyIntent('organize downloads and move file').intent, 'file_document');
  assert.equal(classifyIntent('analyze data statistics from csv spreadsheet').intent, 'data_analysis');
  assert.equal(classifyIntent('write a story and brainstorm slogans').intent, 'creative_generation');
  assert.equal(classifyIntent('speak slower and change voice').intent, 'voice_interaction');
  assert.equal(classifyIntent('run security audit and check firewall').intent, 'security');
  assert.equal(classifyIntent('show satellite ndvi map and public cameras in London').intent, 'argos_atlas');
  assert.equal(classifyIntent('remind me about my daily plan and morning briefing').intent, 'personal_planning');

  // Critical risk detection
  const crit = classifyIntent('disable security and turn off defender');
  assert.equal(crit.riskLevel, 'CRITICAL');
  assert.equal(crit.requiresExecution, true);
});

// ── Part 3: Memory CRUD, Isolation, Secret Blocking, Expiry & Conflicts ──────

test('Part 3: Memory enforces isolation, blocks secrets, respects do-not-remember, flags dups/conflicts & expires TTL', async () => {
  await withServer(makeTestApp(), async (base) => {
    // Secret blocking
    for (const secretText of [
      'password: MySuperSecretPassword',
      'API_KEY=AIzaSyFakeKey123456789012',
      'card 4111-1111-1111-1111'
    ]) {
      const sRes = await fetch(`${base}/memories`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-test-token': 'tok_alice' },
        body: JSON.stringify({ text: secretText })
      });
      assert.equal(sRes.status, 400);
      assert.equal((await sRes.json()).error_code, 'SENSITIVE_SECRET_BLOCKED');
    }

    // Explicit "don't remember" suppression
    const dnr = await fetch(`${base}/memories`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-token': 'tok_alice' },
      body: JSON.stringify({ text: "don't remember my temporary pin" })
    });
    assert.equal(dnr.status, 400);
    assert.equal((await dnr.json()).error_code, 'MEMORY_SUPPRESSED');

    // Create verified user memory for Alice
    const a1 = await fetch(`${base}/memories`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-token': 'tok_alice' },
      body: JSON.stringify({ text: 'Alice prefers dark mode and concise Python answers', category: 'preference', scope: 'long_term', source: 'user_verified' })
    });
    assert.equal(a1.status, 201);
    const a1Body = await a1.json();
    assert.equal(a1Body.memory.verified, true);
    const aliceMemId = a1Body.memory.id;

    // Duplicate warning
    const dup = await fetch(`${base}/memories`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-token': 'tok_alice' },
      body: JSON.stringify({ text: 'Alice prefers dark mode and concise Python answers', category: 'preference', scope: 'long_term' })
    });
    assert.equal((await dup.json()).duplicateWarning, true);

    // Conflict warning (same category, moderate overlap)
    const conf = await fetch(`${base}/memories`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-token': 'tok_alice' },
      body: JSON.stringify({ text: 'Alice prefers light mode and concise Python guides', category: 'preference', scope: 'long_term' })
    });
    assert.equal((await conf.json()).conflictWarning, true);

    // AI inferred assumptions are NOT marked verified
    const inf = memCtx.addMemory({ ownerId: 'alice', text: 'Maybe Alice likes espresso', source: 'ai_inferred' });
    assert.equal(inf.memory.verified, false);
    assert.equal(inf.memory.source, 'ai_inferred');

    // TTL expiry pruning
    const expired = memCtx.addMemory({
      ownerId: 'alice',
      text: 'temporary meeting room code 42',
      scope: 'short_term',
      expiresAt: new Date(Date.now() - 5000).toISOString()
    });
    assert.equal(expired.ok, true);
    const aliceList = memCtx.listMemories({ ownerId: 'alice' });
    assert.equal(aliceList.some(m => m.id === expired.memory.id), false);

    // Bob cannot read, update, or delete Alice's memory
    const bobList = await (await fetch(`${base}/memories`, { headers: { 'x-test-token': 'tok_bob' } })).json();
    assert.equal(bobList.memories.length, 0);

    const bobPut = await fetch(`${base}/memories/${aliceMemId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'x-test-token': 'tok_bob' },
      body: JSON.stringify({ text: 'tampered' })
    });
    assert.equal(bobPut.status, 403);

    const bobDel = await fetch(`${base}/memories/${aliceMemId}`, {
      method: 'DELETE',
      headers: { 'x-test-token': 'tok_bob' }
    });
    assert.equal(bobDel.status, 403);
  });
});

// ── Parts 4, 5 & 12: Context Isolation, Preferences & Conversation History ───

test('Parts 4, 5 & 12: Context budget/isolation, locked safety prefs, and convo delete preserves long-term memories', async () => {
  await withServer(makeTestApp(), async (base) => {
    // Seed 2 conversations for Alice
    const c1 = (await (await fetch(`${base}/conversations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-token': 'tok_alice' },
      body: JSON.stringify({ title: 'Project Alpha' })
    })).json()).conversation;

    const c2 = (await (await fetch(`${base}/conversations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-token': 'tok_alice' },
      body: JSON.stringify({ title: 'Private Notes' })
    })).json()).conversation;

    // Populate c1 with enough turns to trigger summarization under a tight budget
    for (let i = 0; i < 8; i++) {
      memCtx.appendMessage({
        ownerId: 'alice',
        conversationId: c1.id,
        role: i % 2 === 0 ? 'user' : 'assistant',
        content: `Turn ${i}: discussing architecture milestone alpha ${'detail '.repeat(25)}`
      });
    }
    memCtx.appendMessage({ ownerId: 'alice', conversationId: c2.id, role: 'user', content: 'SECRET_CONVO_2_PHRASE' });

    // Short-term memory scoped to c2 must NOT leak into c1 context
    memCtx.addMemory({ ownerId: 'alice', text: 'CONVO_2_TEMP_ONLY alpha milestone', scope: 'short_term', conversationId: c2.id });
    const ltMem = memCtx.addMemory({ ownerId: 'alice', text: 'Long term fact: Alice builds satellite dashboards alpha', scope: 'long_term' }).memory;

    const ctxRes = await (await fetch(`${base}/context/build`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-token': 'tok_alice' },
      body: JSON.stringify({ conversationId: c1.id, query: 'alpha milestone', tokenBudget: 400 })
    })).json();
    assert.equal(ctxRes.success, true);
    assert.ok(ctxRes.context.estimatedTokens <= 400);
    assert.ok(ctxRes.context.conversationSummary.length > 0);
    assert.equal(JSON.stringify(ctxRes.context).includes('SECRET_CONVO_2_PHRASE'), false);
    assert.equal(JSON.stringify(ctxRes.context).includes('CONVO_2_TEMP_ONLY'), false);
    assert.ok(ctxRes.context.memories.length <= 6);

    // Preferences cannot override security restrictions
    const prefRes = await (await fetch(`${base}/preferences`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'x-test-token': 'tok_alice' },
      body: JSON.stringify({ responseLength: 'concise', voiceSpeed: 1.4, overrideSecurityRestrictions: true })
    })).json();
    assert.equal(prefRes.preferences.responseLength, 'concise');
    assert.equal(prefRes.preferences.voiceSpeed, 1.4);
    assert.equal(prefRes.preferences.overrideSecurityRestrictions, false);
    assert.ok(prefRes.warning);

    // Rename & search conversation
    const renamed = await (await fetch(`${base}/conversations/${c1.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'x-test-token': 'tok_alice' },
      body: JSON.stringify({ title: 'Alpha Renamed' })
    })).json();
    assert.equal(renamed.conversation.title, 'Alpha Renamed');

    const searched = await (await fetch(`${base}/conversations?q=Renamed`, {
      headers: { 'x-test-token': 'tok_alice' }
    })).json();
    assert.equal(searched.total, 1);

    // Bob blocked from Alice's conversation
    const bobGet = await fetch(`${base}/conversations/${c1.id}`, { headers: { 'x-test-token': 'tok_bob' } });
    assert.equal(bobGet.status, 403);

    // Deleting conversation preserves long-term memories
    const del = await (await fetch(`${base}/conversations/${c1.id}`, {
      method: 'DELETE',
      headers: { 'x-test-token': 'tok_alice' }
    })).json();
    assert.equal(del.success, true);
    assert.equal(del.longTermMemoriesPreserved, true);
    const stillThere = memCtx.listMemories({ ownerId: 'alice', scope: 'long_term' });
    assert.equal(stillThere.some(m => m.id === ltMem.id), true);
  });
});

// ── Parts 6–9, 10 & 11: Voice Honesty, Multimodal Validation & Verified Research ─

test('Parts 6-9, 10 & 11: Honest voice status, secure multimodal checks & verified citations without fabrication', async () => {
  const mockOsint = {
    searchOsint: async () => ({
      wikipedia: {
        results: [
          { title: 'James Webb Space Telescope', url: 'https://en.wikipedia.org/wiki/James_Webb_Space_Telescope', snippet: 'Space observatory' },
          { title: 'Bad Entry Without URL', url: 'javascript:alert(1)', snippet: 'Should be dropped' }
        ]
      },
      news: { articles: [] },
      locations: []
    })
  };

  await withServer(makeTestApp({ osintService: mockOsint }), async (base) => {
    // Honest voice/wake-word reporting
    const voice = await (await fetch(`${base}/voice/status`, { headers: { 'x-test-token': 'tok_owner' } })).json();
    assert.equal(voice.success, true);
    assert.equal(voice.wakeWord.offlineEngineInstalled, false);

    // Multimodal blocks executables, oversized files & unsupported formats
    const exe = await fetch(`${base}/multimodal/validate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-token': 'tok_owner' },
      body: JSON.stringify({ filename: 'evil.exe', mimeType: 'application/octet-stream', sizeBytes: 1200 })
    });
    assert.equal(exe.status, 400);
    assert.equal((await exe.json()).error_code, 'EXECUTABLE_BLOCKED');

    const big = await fetch(`${base}/multimodal/validate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-token': 'tok_owner' },
      body: JSON.stringify({ filename: 'huge.png', mimeType: 'image/png', sizeBytes: 25 * 1024 * 1024 })
    });
    assert.equal(big.status, 400);
    assert.equal((await big.json()).error_code, 'FILE_TOO_LARGE');

    const validTxt = await (await fetch(`${base}/multimodal/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-token': 'tok_owner' },
      body: JSON.stringify({
        filename: 'notes.txt',
        mimeType: 'text/plain',
        sizeBytes: 12,
        base64Content: Buffer.from('hello jasper').toString('base64'),
        textContent: 'hello jasper'
      })
    })).json();
    assert.equal(validTxt.success, true);
    assert.equal(validTxt.metadata.executed, false);
    assert.ok(validTxt.metadata.sha256);

    // Reject image sent to text-only model (ollama)
    const unsupModel = await fetch(`${base}/multimodal/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-token': 'tok_owner' },
      body: JSON.stringify({
        filename: 'photo.png',
        mimeType: 'image/png',
        sizeBytes: 500,
        targetProvider: 'ollama',
        targetModel: 'llama3.2:latest'
      })
    });
    assert.equal(unsupModel.status, 400);
    assert.equal((await unsupModel.json()).error_code, 'MODEL_FORMAT_UNSUPPORTED');

    // Verified research drops invalid URLs, separates assumptions, flags single-domain uncertainty
    const resData = await (await fetch(`${base}/research`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-token': 'tok_owner' },
      body: JSON.stringify({ query: 'James Webb Space Telescope' })
    })).json();
    assert.equal(resData.success, true);
    assert.equal(resData.sourceCount, 1);
    assert.equal(resData.distinctDomains, 1);
    assert.deepEqual(resData.assumptions, []);
    assert.equal(resData.sources[0].credibility.label, 'HIGH');
    assert.ok(resData.uncertaintyNotes.some(n => n.toLowerCase().includes('single source domain')));
  });
});

// ── CORE Orchestrator Integration ───────────────────────────────────────────

test('CORE Orchestrator attaches intentClassification to submitted tasks', async () => {
  const orch = createCoreOrchestrator({
    agentEngine: { processQuery: async ({ query }) => ({ response: `OK:${query}` }) }
  });
  const res = await orch.submit({
    message: 'write code for a python unit test',
    ownerId: 'jwalant'
  });
  assert.equal(res.ok, true);
  assert.ok(res.task?.taskId);
  assert.ok(res.task.intentClassification);
  assert.equal(res.task.intentClassification.intent, 'software_coding');
  assert.equal(res.task.intentClassification.targetAgent, 'intelligence');
});

// ── Release Hardening Tests (Verification Pass) ─────────────────────────────

test('Hardening: Storage corruption backup, path traversal block, strict owner-boundary privacy, retry & input caps', async () => {
  const storage = require('../server/os4/storage');

  // 1. Path traversal rejected
  assert.throws(() => storage.readJson('../package.json', {}), /escapes data directory/i);

  // 2. Corrupted JSON is preserved as .corrupt.*.bak instead of silently wiped
  const testCorruptName = 'intel_corrupt_probe.json';
  const testCorruptPath = path.join(DATA_DIR, testCorruptName);
  fs.writeFileSync(testCorruptPath, '{ broken json !!!', 'utf8');
  try {
    const res = storage.readJson(testCorruptName, { recovered: true });
    assert.deepEqual(res, { recovered: true });
    const baks = fs.readdirSync(DATA_DIR).filter(f => f.startsWith(`${testCorruptName}.corrupt.`));
    assert.ok(baks.length >= 1, 'Expected corrupted JSON backup file');
    for (const b of baks) fs.unlinkSync(path.join(DATA_DIR, b));
  } finally {
    if (fs.existsSync(testCorruptPath)) fs.unlinkSync(testCorruptPath);
  }

  // 3. ModelManager auto-aligns defaultModel when changing provider & honors transient retry
  let transientCalls = 0;
  const mmRetry = createModelManager({
    knowledgeEngine,
    adapters: {
      openai: async () => {
        transientCalls += 1;
        if (transientCalls === 1) {
          throw Object.assign(new Error('HTTP 503 temporary'), { status: 503 });
        }
        return { text: 'RETRY_SUCCEEDED', model: 'gpt-4o-mini' };
      }
    }
  });
  const cfgUpd = mmRetry.updateConfig({ defaultProvider: 'openai', maxRetries: 1 });
  assert.equal(cfgUpd.ok, true);
  assert.equal(cfgUpd.config.defaultProvider, 'openai');
  assert.equal(cfgUpd.config.defaultModel, 'gpt-4o-mini');

  const retryOut = await mmRetry.dispatch({
    prompt: 'hello transient',
    preferredProvider: 'openai',
    allowFallback: false
  });
  assert.equal(retryOut.ok, true);
  assert.equal(retryOut.text, 'RETRY_SUCCEEDED');
  assert.equal(transientCalls, 2);

  // 4. Router hardening: prompt cap, empty message rejected, memory edit suppression, owner barred from other user's private memory/convo
  await withServer(makeTestApp(), async (base) => {
    const aliceMem = (await (await fetch(`${base}/memories`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-token': 'tok_alice' },
      body: JSON.stringify({ text: 'Alice private reading note about astronomy', scope: 'long_term' })
    })).json()).memory;

    const ownerPut = await fetch(`${base}/memories/${aliceMem.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'x-test-token': 'tok_owner' },
      body: JSON.stringify({ text: 'snooped edit' })
    });
    assert.equal(ownerPut.status, 403);

    const suppressEdit = await fetch(`${base}/memories/${aliceMem.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'x-test-token': 'tok_alice' },
      body: JSON.stringify({ text: "don't remember this anymore" })
    });
    assert.equal(suppressEdit.status, 400);
    assert.equal((await suppressEdit.json()).error_code, 'MEMORY_SUPPRESSED');

    const aliceConvo = (await (await fetch(`${base}/conversations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-token': 'tok_alice' },
      body: JSON.stringify({ title: 'Alice Private Convo' })
    })).json()).conversation;

    const ownerGetConvo = await fetch(`${base}/conversations/${aliceConvo.id}`, {
      headers: { 'x-test-token': 'tok_owner' }
    });
    assert.equal(ownerGetConvo.status, 403);

    const emptyMsg = await fetch(`${base}/conversations/${aliceConvo.id}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-token': 'tok_alice' },
      body: JSON.stringify({ role: 'user', content: '   ' })
    });
    assert.equal(emptyMsg.status, 400);
    assert.equal((await emptyMsg.json()).error_code, 'EMPTY_MESSAGE');

    const tooLong = await fetch(`${base}/models/dispatch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-token': 'tok_owner' },
      body: JSON.stringify({ prompt: 'a'.repeat(32500) })
    });
    assert.equal(tooLong.status, 400);
    assert.equal((await tooLong.json()).error_code, 'PROMPT_TOO_LONG');
  });
});
