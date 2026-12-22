import assert from 'node:assert/strict';
import test from 'node:test';
import { buildGenerationRecord, describeInputTokenization } from '../server/babelParser/generationRecord.js';
import { SPELLOUT_CONTRACT_VERSION } from '../server/babelParser/spellout.js';
import {
  buildAnthropicRequestBody,
  buildGrokRequestBody,
  buildKimiRequestBody,
  buildOpenAIRequestBody
} from '../server/babelParser/modelRuntime.js';
import { buildParseContentsPrompt } from '../server/babelParser/prompts.js';
import { createTreeBankBundleSnapshot } from '../services/treeBankSnapshot.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { channel } from 'node:diagnostics_channel';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createTransportDiagnostics } from '../contractQualification/transportDiagnostics.js';
import { createQualificationTelemetry } from '../contractQualification/telemetry.js';
import { requestCodexQualification, CODEX_RESPONSES_URL } from '../contractQualification/codexOAuth.js';

const HASH_RE = /^[0-9a-f]{64}$/;
const SYSTEM_TEXT = 'System contract text that must never be embedded.';

const recordFor = ({
  provider,
  sentRequest,
  framework = 'xbar',
  promptRoute = provider
}) => buildGenerationRecord({
  provider,
  framework,
  promptRoute,
  sentRequest,
  requestStartedAt: Date.UTC(2026, 6, 10, 12, 0, 0),
  durationMs: 321,
  buildTemplate: buildParseContentsPrompt
});

const requestBodies = () => ({
  gpt: buildOpenAIRequestBody({
    model: 'gpt-test',
    contents: 'Analyse sentence one.',
    systemInstruction: SYSTEM_TEXT,
    maxOutputTokens: 8192,
    reasoningEffort: 'high',
    background: true
  }),
  claude: buildAnthropicRequestBody({
    model: 'claude-test',
    contents: 'Analyse sentence one.',
    systemInstruction: SYSTEM_TEXT,
    maxOutputTokens: 8192,
    effort: 'max',
    thinking: { type: 'adaptive', display: 'omitted' }
  }),
  kimi: buildKimiRequestBody({
    model: 'kimi-test',
    contents: 'Analyse sentence one.',
    systemInstruction: SYSTEM_TEXT,
    maxOutputTokens: 8192,
    reasoningEffort: 'high'
  }),
  grok: buildGrokRequestBody({
    model: 'grok-test',
    contents: 'Analyse sentence one.',
    systemInstruction: SYSTEM_TEXT,
    maxOutputTokens: 8192,
    reasoningEffort: 'high'
  })
});

test('generation records hash exact prompt material without embedding it', () => {
  const bodies = requestBodies();
  const first = recordFor({ provider: 'gpt', sentRequest: bodies.gpt });
  const secondBody = buildOpenAIRequestBody({
    model: 'gpt-test',
    contents: 'Analyze a different sentence.',
    systemInstruction: SYSTEM_TEXT,
    maxOutputTokens: 8192,
    reasoningEffort: 'high',
    background: true
  });
  const second = recordFor({ provider: 'gpt', sentRequest: secondBody });
  const minimalist = recordFor({
    provider: 'gpt',
    sentRequest: bodies.gpt,
    framework: 'minimalism'
  });
  const claude = recordFor({ provider: 'claude', sentRequest: bodies.claude });

  for (const field of ['systemInstructionSha256', 'promptSha256', 'promptTemplateSha256']) {
    assert.match(first.promptContract[field], HASH_RE);
  }
  assert.equal(first.promptContract.promptTemplateSha256, second.promptContract.promptTemplateSha256);
  assert.notEqual(first.promptContract.promptSha256, second.promptContract.promptSha256);
  assert.notEqual(first.promptContract.promptTemplateSha256, minimalist.promptContract.promptTemplateSha256);
  assert.notEqual(first.promptContract.promptTemplateSha256, claude.promptContract.promptTemplateSha256);
  assert.equal(first.timing.requestStartedAt, '2026-07-10T12:00:00.000Z');
  assert.equal(first.timing.durationMs, 321);
  assert.equal(first.schemaVersion, 2);
  assert.equal(JSON.stringify(first).includes(SYSTEM_TEXT), false);
  assert.equal(JSON.stringify(first).includes('Analyse sentence one.'), false);
});

test('sent generation config preserves provider asymmetry without key-bearing fields', () => {
  const bodies = requestBodies();
  const records = Object.fromEntries(
    Object.entries(bodies).map(([provider, sentRequest]) => [
      provider,
      recordFor({ provider, sentRequest })
    ])
  );

  for (const record of Object.values(records)) {
    assert.equal(Object.hasOwn(record.sentGenerationConfig, 'temperature'), false);
  }
  assert.equal(records.gpt.sentGenerationConfig.background, true);
  assert.equal(records.claude.sentGenerationConfig.effort, 'max');
  assert.equal(records.kimi.sentGenerationConfig.maxCompletionTokens, 8192);
  assert.equal(records.grok.sentGenerationConfig.store, false);

  const forbiddenKeys = new Set(['apiKey', 'Authorization', 'x-api-key', 'headers']);
  const visit = (value) => {
    if (!value || typeof value !== 'object') return;
    for (const [key, child] of Object.entries(value)) {
      assert.equal(forbiddenKeys.has(key), false, `forbidden generationRecord key: ${key}`);
      visit(child);
    }
  };
  Object.values(records).forEach(visit);
  const serializedRecords = JSON.stringify(records);
  assert.equal(serializedRecords.includes(SYSTEM_TEXT), false);
  assert.equal(serializedRecords.includes('Analyse sentence one.'), false);
});

test('pure request builders retain the current provider wire shapes', () => {
  const bodies = requestBodies();
  assert.equal(bodies.gpt.reasoning.effort, 'high');
  assert.equal(bodies.gpt.max_output_tokens, 8192);
  assert.equal(Object.hasOwn(bodies.gpt, 'temperature'), false);
  assert.equal(bodies.claude.system, SYSTEM_TEXT);
  assert.equal(bodies.claude.output_config.effort, 'max');
  assert.equal(Object.hasOwn(bodies.claude, 'temperature'), false);
  assert.equal(bodies.kimi.max_completion_tokens, 8192);
  assert.equal(bodies.grok.max_output_tokens, 8192);
});

test('Tree Bank snapshots preserve generationRecord as bundle metadata', () => {
  const generationRecord = recordFor({
    provider: 'gpt',
    sentRequest: requestBodies().gpt
  });
  const snapshot = createTreeBankBundleSnapshot({
    analyses: [{
      tree: { id: 'root', label: 'TP', children: [] },
      provenance: { treeSource: 'derivationStages' }
    }],
    ambiguityDetected: false,
    generationRecord,
    transientBundleField: 'not persisted'
  });

  assert.deepEqual(snapshot.generationRecord, generationRecord);
  assert.equal('transientBundleField' in snapshot, false);
});

test('generation records name the spell-out version and the runtime Unicode data that derived the input tokens', () => {
  const record = buildGenerationRecord({ provider: 'gpt', framework: 'xbar', promptRoute: 'gpt', sentRequest: { model: 'm', input: [] },
    requestStartedAt: Date.parse('2026-10-17T00:00:00Z'), durationMs: 1 });
  assert.deepEqual(record.inputTokenization, { version: SPELLOUT_CONTRACT_VERSION,
    unicode: process.versions.unicode, icu: process.versions.icu, cldr: process.versions.cldr });
  assert.deepEqual(describeInputTokenization({ unicode: '15.1', icu: '74.2' }),
    { version: SPELLOUT_CONTRACT_VERSION, unicode: '15.1', icu: '74.2', cldr: null });
});

test('generation records name the version of the generation routes that sent them', () => {
  const record = buildGenerationRecord({ provider: 'gpt', framework: 'xbar', promptRoute: 'gpt', sentRequest: { model: 'm', input: [] },
    requestStartedAt: Date.parse('2026-11-03T00:00:00Z'), durationMs: 1 });
  assert.equal(record.routeConfigVersion, 'model-routes-v3');
});

const directory = t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'babel-diagnostics-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};
const read = dir => fs.readFileSync(path.join(dir, 'transport-diagnostics.ndjson'), 'utf8').trim().split('\n').map(JSON.parse);

test('live journal correlates request failure, excludes secrets and detaches observers', async t => {
  const dir = directory(t), trace = createQualificationTelemetry();
  const before = process.listenerCount('uncaughtExceptionMonitor');
  const diagnostic = createTransportDiagnostics({ directory: dir, endpoint: CODEX_RESPONSES_URL,
    client: { node: process.version, retries: 0 }, snapshot: () => trace.snapshot() });
  const secret = 'never-record-this-credential';
  const request = { origin: 'https://chatgpt.com', path: '/backend-api/codex/responses', headers: secret };
  channel('undici:request:create').publish({ request });
  channel('undici:request:bodySent').publish({ request });
  const error = new TypeError(secret, { cause: Object.assign(new Error('other side closed'), { code: 'UND_ERR_SOCKET' }) });
  channel('undici:request:error').publish({ request, error });
  let delivered = false;
  const result = await requestCodexQualification({ body: {}, credentials: { token: secret, accountId: secret },
    fetchImpl: async () => new Response(new ReadableStream({ pull(c) {
      if (delivered) c.error(error);
      else { delivered = true; c.enqueue(Buffer.from('data: {"type":"response.created","response":{"id":"resp_diagnostic"}}\n\n')); }
    } })), onEvent: e => trace.event(e), onBytes: b => trace.bytes(b), onLifecycle: e => diagnostic.lifecycle(e) });
  const live = read(dir);
  assert(live.some(e => e.type === 'provider-response' && e.responseId === 'resp_diagnostic'));
  assert(live.some(e => e.type === 'request-error' && e.reason === 'peer_closed'));
  assert(live.some(e => e.type === 'transport-result' && e.failure.reason === 'peer_closed'));
  assert.equal(result.failure.reason, 'peer_closed');
  assert(!JSON.stringify(live).includes(secret));
  diagnostic.close();
  assert.equal(process.listenerCount('uncaughtExceptionMonitor'), before);
  const count = read(dir).length;
  channel('undici:request:error').publish({ request, error });
  assert.equal(read(dir).length, count);
});

test('clean premature EOF is classified separately from a socket error', async () => {
  const events = [];
  const result = await requestCodexQualification({ body: {}, credentials: { token: 'test', accountId: 'test' },
    fetchImpl: async () => new Response('data: {"type":"response.in_progress"}\n\n'),
    onLifecycle: e => events.push(e) });
  assert.equal(result.failure.reason, 'eof_without_terminal');
  assert(events.some(e => e.type === 'stream-eof'));
  assert.equal(result.status, 'interrupted');
});

test('journal distinguishes timeout, cancellation and malformed provider events', async t => {
  for (const kind of ['timeout', 'cancelled', 'malformed']) await t.test(kind, async t => {
    const dir = directory(t), trace = createQualificationTelemetry();
    const diagnostic = createTransportDiagnostics({ directory: dir, endpoint: CODEX_RESPONSES_URL,
      client: {}, snapshot: () => trace.snapshot() });
    try {
      const controller = new AbortController();
      if (kind === 'cancelled') controller.abort();
      const result = await requestCodexQualification({ body: {}, credentials: { token: 'test', accountId: 'test' },
        signal: controller.signal,
        fetchImpl: async () => {
          if (kind === 'cancelled') throw controller.signal.reason;
          if (kind === 'timeout') throw Object.assign(new Error('body timeout'), { code: 'UND_ERR_BODY_TIMEOUT' });
          return new Response('data: {broken-json}\n\n');
        }, onLifecycle: e => diagnostic.lifecycle(e) });
      const saved = read(dir).findLast(e => e.type === 'transport-result');
      assert.equal(saved.status, result.status);
      if (kind === 'cancelled') assert.equal(saved.failure.cancelled, true);
      else assert.equal(saved.failure.reason, kind === 'timeout' ? 'body_timeout' : 'invalid_event_json');
    } finally { diagnostic.close(); }
  });
});

test('a forcibly killed runner leaves a readable journal before any completion callback', async t => {
  const dir = directory(t);
  const moduleUrl = new URL('../contractQualification/transportDiagnostics.js', import.meta.url).href;
  const child = spawn(process.execPath, ['--input-type=module', '-e', `
    import { createTransportDiagnostics } from ${JSON.stringify(moduleUrl)};
    const d = createTransportDiagnostics({ directory: ${JSON.stringify(dir)}, endpoint: ${JSON.stringify(CODEX_RESPONSES_URL)},
      client: { node: process.version }, snapshot: () => ({ receivedBytes: 27, chunkCount: 1, eventCount: 1,
        lastByteAtMs: 10, events: [{ type: 'response.created' }] }) });
    d.lifecycle({ type: 'provider-response', responseId: 'resp_before_kill' });
    process.stdout.write('ready');
    setInterval(() => {}, 1000);
  `], { stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(() => { if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL'); });
  const exited = once(child, 'exit');
  await once(child.stdout, 'data');
  assert(read(dir).some(e => e.responseId === 'resp_before_kill'));
  child.kill('SIGKILL');
  const [code, signal] = await exited;
  assert.equal(code, null);
  assert.equal(signal, 'SIGKILL');
  assert.equal(read(dir).at(-1).type, 'provider-response');
});
