import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import test from 'node:test';
import { Agent, getGlobalDispatcher, setGlobalDispatcher } from 'undici';
import { restateAsSpellout } from './helpers/spelloutPayload.mjs';

const fixture = JSON.parse(readFileSync(new URL('../fixtures/raw/what-did-mia-see.xbar.json', import.meta.url)));
// Live routes receive spell-out outputs: the saved analysis without token addresses.
const rawOutput = JSON.stringify(restateAsSpellout(fixture.payload, fixture.sentence));
const endpoints = new Set([
  'https://api.openai.com/v1/responses', 'https://api.anthropic.com/v1/messages',
  'https://api.moonshot.ai/v1/chat/completions', 'https://api.x.ai/v1/responses'
]);

test('native provider transport obeys Babel deadlines instead of unrelated headers/body timers', { timeout: 25000 }, async t => {
  const environment = { NODE_ENV: 'production', BABEL_SAVE_PROVIDER_RAW: '0', BABEL_PROVIDER_MODEL_TIMEOUT_MS: '1200',
    OPENAI_API_KEY: 'offline', ANTHROPIC_API_KEY: 'offline', MOONSHOT_API_KEY: 'offline', XAI_API_KEY: 'offline' };
  for (const [key, value] of Object.entries(environment)) {
    const previous = process.env[key]; process.env[key] = value;
    t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous; });
  }
  const { parseFromBody } = await import('../server/parseApi.js');
  const { GENERATION_MODEL_IDS, getResearchModel } = await import('../server/babelParser/researchModelCatalog.js');
  const originalDispatcher = getGlobalDispatcher();
  const shortDispatcher = new Agent({ headersTimeout: 30, bodyTimeout: 30 });
  setGlobalDispatcher(shortDispatcher);
  t.after(async () => { setGlobalDispatcher(originalDispatcher); await shortDispatcher.close(); });
  // Each request carries its own case, so stalled providers can wait together.
  const running = new AsyncLocalStorage(), payloads = new Map();
  const server = http.createServer(async (req, res) => {
    for await (const chunk of req) { /* Consume the actual outgoing request body. */ }
    const { phase, stalls, payload } = payloads.get(req.url);
    const timer = setTimeout(() => res.end(phase === 'body' ? payload.slice(1) : payload), stalls ? 2000 : 100);
    if (phase === 'body') { res.writeHead(200); res.write(payload.slice(0, 1)); }
    res.on('close', () => clearTimeout(timer));
  });
  t.after(async () => { const closed = once(server, 'close'); server.close(); server.closeAllConnections(); await closed; });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const nativeFetch = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', (endpoint, options) => {
    assert.ok(endpoints.has(String(endpoint)), 'unexpected external request blocked');
    const request = running.getStore();
    request.calls++;
    const { model } = JSON.parse(options.body);
    const payload = JSON.stringify(String(endpoint).includes('anthropic')
      ? { model, stop_reason: 'end_turn', content: [{ type: 'text', text: rawOutput }] }
      : String(endpoint).includes('moonshot')
        ? { model, choices: [{ finish_reason: 'stop', message: { content: rawOutput } }] }
        : { model, status: 'completed', output_text: rawOutput });
    const url = `/${payloads.size}`;
    payloads.set(url, { ...request, payload });
    return nativeFetch(`http://127.0.0.1:${server.address().port}${url}`, options);
  });
  const parse = (modelId, phase, stalls, judge) => {
    const request = { phase, stalls, calls: 0 };
    return running.run(request, async () => {
      await judge(parseFromBody({ sentence: fixture.sentence, framework: fixture.framework, modelId }));
      assert.equal(request.calls, 1, 'no replacement generation');
    });
  };

  // Exercise every model's response. Models sharing a provider use the same
  // deadline and transport, so stall each provider once per phase.
  for (const modelId of GENERATION_MODEL_IDS) for (const phase of ['headers', 'body']) {
    await parse(modelId, phase, false, async pending => {
      const bundle = await pending;
      assert.equal(Buffer.from(bundle.rawModelOutput.data, 'base64').toString(), rawOutput);
    });
  }
  const providers = new Map(GENERATION_MODEL_IDS.map(modelId => [getResearchModel(modelId).provider, modelId]));
  assert.ok(providers.size > 0);
  await Promise.all([...providers.values()].flatMap(modelId => ['headers', 'body'].map(phase =>
    parse(modelId, phase, true, pending => assert.rejects(pending, error => {
      assert.equal(error.code, 'PROVIDER_TIMEOUT');
      assert.equal(error.details.providerAttempts.length, 1);
      return true;
    })))));
});
