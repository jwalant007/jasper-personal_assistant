'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const knowledgeEngine = require('../server/knowledgeEngine');

test('extractTopicKeywords strips question and component filler words', () => {
  const kws = knowledgeEngine.extractTopicKeywords('what are the components of a jio dongol?');
  assert.deepEqual(kws, ['jio', 'dongol']);
});

test('Tier 6 fallback never asks users to paste API keys directly into chat', async () => {
  const origGemini = knowledgeEngine.geminiApiKey;
  const origEnvG = process.env.GEMINI_API_KEY;
  const origEnvO = process.env.OPENAI_API_KEY;
  const origWiki = knowledgeEngine.queryWikipedia;
  const origDdg = knowledgeEngine.searchDuckDuckGo;

  try {
    knowledgeEngine.geminiApiKey = '';
    delete process.env.GEMINI_API_KEY;
    delete process.env.OPENAI_API_KEY;
    knowledgeEngine.queryWikipedia = async () => null;
    knowledgeEngine.searchDuckDuckGo = async () => null;

    const reply = await knowledgeEngine.resolveUniversalQuery('xzqwyz unknown query 999', { userName: 'Jwalant' });
    assert.ok(!/pasting a free api key.*in chat/i.test(reply), 'Must never tell users to paste API keys into chat');
    assert.ok(/GEMINI_API_KEY|OPENAI_API_KEY/.test(reply));
    assert.ok(/Settings/.test(reply));
  } finally {
    knowledgeEngine.geminiApiKey = origGemini;
    if (origEnvG !== undefined) process.env.GEMINI_API_KEY = origEnvG;
    if (origEnvO !== undefined) process.env.OPENAI_API_KEY = origEnvO;
    knowledgeEngine.queryWikipedia = origWiki;
    knowledgeEngine.searchDuckDuckGo = origDdg;
  }
});

test('OpenAI-compatible fallback answers queries when Gemini is not configured', async () => {
  const srv = http.createServer((req, res) => {
    let body = '';
    req.on('data', c => body += c);
    req.on('end', () => {
      assert.equal(req.headers.authorization, 'Bearer sk-test-openai-key-12345');
      const parsed = JSON.parse(body);
      assert.equal(parsed.model, 'gpt-test-model');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        choices: [{ message: { content: 'A Jio dongle contains an LTE modem SoC, SIM slot, RF antenna, and PMIC.' } }]
      }));
    });
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));

  const origGemini = knowledgeEngine.geminiApiKey;
  const origEnvG = process.env.GEMINI_API_KEY;
  try {
    knowledgeEngine.geminiApiKey = '';
    delete process.env.GEMINI_API_KEY;
    const reply = await knowledgeEngine.resolveUniversalQuery('what are the components of a jio dongle', {
      openaiApiKey: 'sk-test-openai-key-12345',
      openaiBaseUrl: `http://127.0.0.1:${srv.address().port}/v1`,
      openaiModel: 'gpt-test-model'
    });
    assert.ok(reply.includes('LTE modem SoC'));
  } finally {
    knowledgeEngine.geminiApiKey = origGemini;
    if (origEnvG !== undefined) process.env.GEMINI_API_KEY = origEnvG;
    srv.close();
  }
});

test('Wikipedia keyword retry resolves closest reference for typo queries', async () => {
  for (const q of ['what are the components of a jio dongol', 'components inside jio dongol']) {
    const res = await knowledgeEngine.queryWikipedia(q);
    if (res) {
      assert.ok(/Jio/i.test(res), `Should resolve Jio reference for "${q}"`);
      assert.ok(!/Donegal|Amar Dongol/i.test(res), `Must not match unrelated article for "${q}"`);
    }
  }
});
