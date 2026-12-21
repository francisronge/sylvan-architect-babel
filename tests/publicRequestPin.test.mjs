import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import test from 'node:test';
import { PUBLIC_GENERATION } from '../publicApp/publicGeneration.ts';
import {
  PUBLIC_PARSE_REQUEST,
  parseFromBodyWithProviders,
  readPublicRequestOnly,
  formatApiError
} from '../server/parseApi.js';
import { normalizeParseBundle } from '../server/babelParser/parseNormalization.js';

const endpoint = 'https://api.openai.com/v1/responses';
// What a visitor's script might send to spend more: another framework, a
// costlier model, the highest effort and the retired route fields.
const costlier = {
  sentence: 'Mia laughed.', framework: 'xbar', modelId: 'anthropic:claude-opus-5',
  settings: { effort: 'max' }, modelRoute: 'gpt', reasoningEffort: 'max'
};

const recording = () => {
  const sent = [];
  const record = kind => async (sentence, framework, modelId, { settings }) => {
    sent.push({ kind, sentence, framework, modelId, settings });
    return kind === 'start' ? { status: 'pending', ticket: 'T' } : { analyses: [] };
  };
  return { sent, providers: { research: record('parse'), start: record('start'), check: async ticket => { sent.push({ kind: 'check', ticket }); return { analyses: [] }; } } };
};

test('the browser and the server name the same public request', () => {
  assert.deepEqual({ ...PUBLIC_PARSE_REQUEST, settings: { ...PUBLIC_PARSE_REQUEST.settings } },
    { ...PUBLIC_GENERATION, settings: { ...PUBLIC_GENERATION.settings } });
});

test('a server that sends only the public request keeps nothing of the browser\'s choice but the sentence', async () => {
  const { sent, providers } = recording();
  const pinned = { publicRequestOnly: true };
  await parseFromBodyWithProviders({ ...costlier, start: true }, providers, pinned);
  await parseFromBodyWithProviders(costlier, providers, pinned);
  await parseFromBodyWithProviders({ ticket: 'T' }, providers, pinned);
  const publicRequest = { framework: 'minimalism', modelId: 'openai:gpt-6.1-sol', settings: { 'reasoning.effort': 'high' } };
  assert.deepEqual(sent, [
    { kind: 'start', sentence: 'Mia laughed.', ...publicRequest },
    { kind: 'parse', sentence: 'Mia laughed.', ...publicRequest },
    { kind: 'check', ticket: 'T' }
  ]);
  // The sentence is still checked, and a body that is no object is still refused.
  await assert.rejects(parseFromBodyWithProviders({ ...costlier, sentence: ' ' }, providers, pinned), { code: 'INVALID_REQUEST' });
  await assert.rejects(parseFromBodyWithProviders([], providers, pinned), { code: 'INVALID_REQUEST' });
  assert.equal(sent.length, 3);
});

test('without the pin the internal app\'s choice still reaches the provider', async () => {
  const { sent, providers } = recording();
  await parseFromBodyWithProviders({ sentence: 'Mia laughed.', framework: 'xbar', modelId: 'openai:gpt-6-astra', settings: { 'reasoning.effort': 'max' } }, providers);
  assert.deepEqual(sent, [{ kind: 'parse', sentence: 'Mia laughed.', framework: 'xbar', modelId: 'openai:gpt-6-astra', settings: { 'reasoning.effort': 'max' } }]);
});

test('deployed servers pin by default, local ones do not, and the setting overrides both', () => {
  assert.equal(readPublicRequestOnly({}, { deployed: true }), true);
  assert.equal(readPublicRequestOnly({}, { deployed: false }), false);
  assert.equal(readPublicRequestOnly({ BABEL_PUBLIC_REQUEST_ONLY: '0' }, { deployed: true }), false);
  assert.equal(readPublicRequestOnly({ BABEL_PUBLIC_REQUEST_ONLY: 'on' }, { deployed: false }), true);
  assert.equal(readPublicRequestOnly({ BABEL_PUBLIC_REQUEST_ONLY: 'maybe' }, { deployed: true }), true, 'an unreadable value keeps the default');
});

// Public Babel fails a parse whose every analysis has the sentence's words in
// another order, and drops such analyses beside passing ones; the internal app
// keeps them (Francis, 5 Nov 2026: "Let's do public Babel failing and offering a retry").

const leaf = (id, word) => ({ id, label: word, word, children: [] });
const WORDS = { mary: 'Mary', persuaded: 'persuaded', john: 'John', to: 'to', leave: 'leave' };
const tree = (...ids) => ({ derivationStages: [{
  statement: 'The clause is complete.', stageRecord: 'Every word is in place.', relations: [],
  workspaceForest: [{ id: 's', label: 'S', children: ids.map(id => leaf(id, WORDS[id])) }]
}] });
const sentence = 'Mary persuaded John to leave.';
const inOrder = tree('mary', 'persuaded', 'john', 'to', 'leave');
const reordered = tree('mary', 'john', 'persuaded', 'to', 'leave');
const request = { sentence, framework: 'minimalism', modelId: 'openai:gpt-6.1-sol', settings: { 'reasoning.effort': 'high' } };
const evidence = { generationRecord: { sentRequestSha256: 'a'.repeat(64) }, rawModelOutput: { mediaType: 'text/plain', encoding: 'base64', data: 'e30=' } };

// A finished bundle as a route returns it: the response normalized with the spelling check, plus its evidence.
const finishedBundle = payload => ({
  ...normalizeParseBundle(payload, 'minimalism', sentence, 'gpt', true, { spellout: true }),
  ...evidence
});
const providersReturning = (bundle) => ({
  research: async () => bundle,
  start: async () => bundle,
  check: async () => ({ ...bundle, sentence })
});
const asCheck = { ticket: 'T' };

test('public Babel returns only the analyses that spell the sentence, as a bundle the model could have sent', async () => {
  const bundle = finishedBundle({ analyses: [inOrder, reordered] });
  assert.equal(bundle.analyses.length, 2);
  assert.ok(bundle.analyses[1].sentenceCheck, 'the response holds one reordered analysis');
  for (const body of [request, asCheck]) {
    const result = await parseFromBodyWithProviders(body, providersReturning(bundle), { publicRequestOnly: true });
    assert.equal(result.analyses.length, 1, Object.keys(body)[0]);
    assert.equal(result.analyses[0].sentenceCheck, undefined);
    assert.deepEqual(result.analyses[0], bundle.analyses[0]);
    assert.deepEqual(result.inputTokens, ['Mary', 'persuaded', 'John', 'to', 'leave']);
    assert.equal(bundle.ambiguityDetected, true);
    assert.equal(result.ambiguityDetected, false, 'one analysis is no ambiguity');
    assert.equal(result.sentence, sentence);
    assert.deepEqual(result.generationRecord, evidence.generationRecord, 'the record still describes the whole response');
    assert.deepEqual(result.rawModelOutput, evidence.rawModelOutput);
  }
  // Two passing analyses beside a reordered one stay ambiguous.
  const three = finishedBundle({ analyses: [inOrder, reordered, inOrder] });
  const kept = await parseFromBodyWithProviders(request, providersReturning(three), { publicRequestOnly: true });
  assert.equal(kept.analyses.length, 2);
  assert.equal(kept.ambiguityDetected, true);
});

test('public Babel fails a parse whose every analysis has the sentence\'s words in another order', async () => {
  const bundle = finishedBundle(reordered);
  for (const body of [request, asCheck]) {
    const error = await parseFromBodyWithProviders(body, providersReturning(bundle), { publicRequestOnly: true })
      .then(() => assert.fail('must fail'), caught => caught);
    assert.equal(error.code, 'BAD_MODEL_RESPONSE', Object.keys(body)[0]);
    assert.equal(error.status, 502);
    assert.equal(error.failure.ruleId, 'SPELLOUT_WORD_ORDER');
    assert.equal(error.failure.class, 'contract_misunderstanding');
    assert.deepEqual(error.failure.offendingValue, ['Mary John persuaded to leave.']);
    const formatted = formatApiError(error).body.error;
    assert.equal(formatted.message, 'The model\'s tree puts some of the sentence\'s words in the wrong order.');
    assert.deepEqual(formatted.rawOutput, evidence.rawModelOutput, 'the raw output stays on the failure');
    assert.deepEqual(formatted.generationRecord, evidence.generationRecord);
    assert.equal('inputTokens' in formatted, false, 'an output that failed the spelling check has no word list');
  }
});

test('without the public request a reordered analysis is still returned as an invalid analysis', async () => {
  for (const payload of [reordered, { analyses: [inOrder, reordered] }]) {
    const bundle = finishedBundle(payload);
    for (const body of [request, asCheck]) {
      const result = await parseFromBodyWithProviders(body, providersReturning(bundle));
      assert.deepEqual(result, { ...bundle, sentence });
    }
  }
});

// Both public entry points run with intercepted provider calls and an isolated
// allowance store. Readiness and each new reply script are acknowledged by IPC.
async function publicServer(t, entry, limits) {
  const child = fork(new URL('./support/backgroundParseServer.mjs', import.meta.url), [], {
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    env: {
      ...process.env, NODE_ENV: 'production', PORT: '0', OPENAI_API_KEY: 'test-only-provider-key',
      ANTHROPIC_API_KEY: 'test-only', BABEL_SAVE_PROVIDER_RAW: '0', BABEL_REQUIRE_ORIGIN: '0',
      BABEL_ALLOW_NO_ORIGIN: '1', BABEL_PARSE_API_TOKEN: '', BABEL_ALLOWED_ORIGINS: '',
      BABEL_PUBLIC_REQUEST_ONLY: '', BABEL_PARSE_RATE_LIMIT_PER_MINUTE: '200',
      BABEL_TEST_SERVERLESS_ENTRY: entry === 'api/parse.js' ? '1' : '0',
      BABEL_TRUST_PROXY: '1', BABEL_PARSE_DAILY_LIMIT_PER_IP: '', ...limits
    }
  });
  const exited = once(child, 'exit');
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await exited;
  });
  const calls = [];
  let log = '';
  child.stdout.on('data', data => { log += data; });
  child.stderr.on('data', data => { log += data; });
  child.on('message', message => { if (message.type === 'provider-call') calls.push(message); });
  const message = type => new Promise((resolve, reject) => {
    const onMessage = result => {
      if (result.type !== type) return;
      child.off('message', onMessage);
      child.off('exit', onExit);
      resolve(result);
    };
    const onExit = () => reject(new Error(`Server exited before ${type}: ${log}`));
    child.on('message', onMessage);
    child.once('exit', onExit);
  });
  const { port } = await message('ready');
  const script = async replies => {
    const configured = message('configured');
    child.send({ type: 'replies', replies });
    await configured;
  };
  const post = async (visitor, body, headers = {}) => {
    const response = await fetch(`http://127.0.0.1:${port}/api/parse`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': visitor, ...headers }, body: JSON.stringify(body)
    });
    return { status: response.status, body: response.status === 204 ? null : await response.json(), headers: response.headers };
  };
  const start = async (visitor, n) => {
    await script([{ url: endpoint, method: 'POST', body: { id: `resp_${n}`, status: 'queued' } }]);
    return post(visitor, { sentence: 'Mia laughed.', start: true });
  };
  return { script, post, start, calls, output: () => log };
}

for (const entry of ['server/index.js', 'api/parse.js']) {
  test(`${entry} gives classmates separate allowances and keeps failed tickets with the original browser`, async t => {
    const { script, post, calls } = await publicServer(t, entry, {
      BABEL_PARSE_DAILY_LIMIT_PER_NETWORK: '8', BABEL_PARSE_DAILY_LIMIT_TOTAL: '9'
    });
    const address = '203.0.113.1';
    const body = { sentence: 'Mia laughed.', start: true };
    const seat = async (ip = address) => {
      const offered = await post(ip, body, { 'X-Babel-Allowance': 'browser' });
      assert.equal(offered.status, 204, 'no parse until the browser has its cookie');
      assert.equal(offered.headers.get('x-babel-allowance'), 'issued');
      const cookie = offered.headers.get('set-cookie');
      for (const part of ['Secure', 'HttpOnly', 'SameSite=Strict', 'Path=/api/parse', 'Max-Age=']) assert.ok(cookie.includes(part));
      return { cookie: cookie.split(';')[0], 'X-Babel-Allowance': 'browser' };
    };
    const a = await seat(), b = await seat();
    assert.notEqual(a.cookie, b.cookie);
    assert.equal(calls.length, 0);
    const start = async (headers, ip = address) => {
      const id = 'resp_' + calls.length;
      await script([{ url: endpoint, method: 'POST', body: { id, status: 'queued' } }]);
      const response = await post(ip, body, headers);
      assert.equal(response.status, 200);
      return response.body.ticket;
    };
    const ticket = await start(a);
    for (let i = 1; i < 5; i++) await start(a);
    assert.equal((await post(address, body, a)).body.error.code, 'RATE_LIMITED_DAILY');
    assert.equal((await post('203.0.113.9', body, a)).body.error.code, 'RATE_LIMITED_DAILY', 'switching Wi-Fi keeps the allowance');
    const second = await start(b);
    assert.ok(second);
    const failed = { id: 'resp_0', status: 'failed', model: 'gpt-6.1-sol', output: [], error: { message: 'Failure' } };
    for (const headers of [b, a]) {
      await script([{ url: endpoint + '/resp_0', method: 'GET', body: failed }]);
      assert.ok((await post(address, { ticket }, headers)).status >= 400);
    }
    await start(a);
    assert.equal((await post(address, body, a)).body.error.code, 'RATE_LIMITED_DAILY');
    await start(b);
    assert.equal((await post(address, body, await seat())).body.error.code, 'NETWORK_CAPACITY_REACHED');
    await start(b, '203.0.113.2');
    assert.equal((await post('203.0.113.3', body, b)).body.error.code, 'DAILY_CAPACITY_REACHED');
    assert.equal(calls.filter(call => call.method === 'POST').length, 9);
    assert.ok(!JSON.stringify(calls).includes(a.cookie.split('=')[1]));
  });

  test(`${entry} polling one student's ticket cannot throttle another student on the same network`, async t => {
    const { start, post, script } = await publicServer(t, entry, { BABEL_PARSE_RATE_LIMIT_PER_MINUTE: '2' });
    const ip = '198.51.100.1';
    const a = (await start(ip, 1)).body.ticket, b = (await start(ip, 2)).body.ticket;
    for (const [ticket, id] of [[a, 'resp_1'], [b, 'resp_2']]) {
      await script([{ url: endpoint + '/' + id, method: 'GET', body: { id, status: 'in_progress' } }]);
      assert.equal((await post(ip, { ticket })).body.status, 'pending');
    }
  });

  test(`${entry} pins the public model and refunds a reordered analysis on ticket check`, { timeout: 30000 }, async t => {
    const { script, post, calls, output } = await publicServer(t, entry, {
      BABEL_TRUST_PROXY: '0', BABEL_PARSE_DAILY_LIMIT_PER_IP: '1'
    });
    const visitor = '203.0.113.1';
    const rawOutput = JSON.stringify(reordered);

    await script([{ url: endpoint, method: 'POST', body: { id: 'resp_a', status: 'queued' } }]);
    const started = await post(visitor, { ...costlier, sentence, start: true });
    assert.equal(started.status, 200, output());
    assert.equal(calls.length, 1, 'one call, to OpenAI');
    assert.equal(calls[0].url, endpoint);
    assert.equal(calls[0].request.model, 'gpt-6.1-sol');
    assert.equal(calls[0].request.reasoning.effort, 'high');
    const ticket = JSON.parse(Buffer.from(started.body.ticket.split('.')[0], 'base64url').toString('utf8'));
    assert.equal(ticket.framework, 'minimalism');
    assert.equal(ticket.modelId, 'openai:gpt-6.1-sol');
    assert.deepEqual(ticket.settings, { 'reasoning.effort': 'high' });

    await script([{ url: `${endpoint}/resp_a`, method: 'GET', body: { id: 'resp_a', status: 'completed', model: 'gpt-6.1-sol',
      output: [{ type: 'message', content: [{ type: 'output_text', text: rawOutput }] }],
      usage: { input_tokens: 11, output_tokens: 22, total_tokens: 33 } } }]);
    const failed = await post(visitor, { ticket: started.body.ticket });
    assert.equal(failed.status, 502, output());
    assert.equal(failed.body.analyses, undefined);
    assert.equal(failed.body.error.code, 'BAD_MODEL_RESPONSE');
    assert.equal(failed.body.error.failure.ruleId, 'SPELLOUT_WORD_ORDER');
    assert.equal(failed.body.error.message, 'The model\'s tree puts some of the sentence\'s words in the wrong order.');
    // Shaped like other model output failures: the raw output and the generation record stay.
    assert.equal(Buffer.from(failed.body.error.rawOutput.data, 'base64').toString('utf8'), rawOutput);
    assert.equal(failed.body.error.generationRecord.timing.completionObservedBy, 'parse-ticket-check');
    assert.equal(failed.body.error.details, undefined, 'production bodies carry no internal details');
    assert.doesNotMatch(JSON.stringify(failed.body), /test-only-provider-key/);

    // The failure gave the student's parse back: the next start is admitted, and only then is the day's one parse used.
    await script([{ url: endpoint, method: 'POST', body: { id: 'resp_b', status: 'queued' } }]);
    assert.equal((await post(visitor, { sentence, start: true })).status, 200, output());
    const refused = await post(visitor, { sentence, start: true });
    assert.equal(refused.status, 429);
    assert.equal(refused.body.error.code, 'RATE_LIMITED_DAILY');
  });

  test(`${entry} gives each visitor five parses within the site total and still answers checks`, { timeout: 30000 }, async t => {
    const { script, post, calls, start, output } = await publicServer(t, entry, { BABEL_PARSE_DAILY_LIMIT_TOTAL: '7' });
    // Requests Babel refuses use none of the visitor's parses.
    for (const sentence of ['a'.repeat(601), ' ', 'b'.repeat(601), 'c'.repeat(601), 'd'.repeat(601), 'e'.repeat(601)]) {
      const refused = await post('203.0.113.1', { sentence, start: true });
      assert.equal(refused.status, 400);
      assert.equal(refused.body.error.code, 'INVALID_REQUEST');
    }

    let ticket;
    for (let n = 1; n <= 5; n++) {
      const started = await start('203.0.113.1', n);
      assert.equal(started.status, 200, output());
      ticket = started.body.ticket;
    }
    const sixth = await post('203.0.113.1', { sentence: 'Mia laughed.', start: true });
    assert.equal(sixth.status, 429);
    assert.equal(sixth.body.error.code, 'RATE_LIMITED_DAILY');
    assert.equal(calls.length, 5, 'a refused parse calls no provider');

    // Checks start nothing, so a visitor who has used today's parses still finishes them.
    await script([{ url: `${endpoint}/resp_5`, method: 'GET', body: { id: 'resp_5', status: 'in_progress' } }]);
    const check = await post('203.0.113.1', { ticket });
    assert.deepEqual(check.body, { status: 'pending', ticket });

    // The site's total is shared by every visitor.
    assert.equal((await start('203.0.113.2', 6)).status, 200);
    assert.equal((await start('203.0.113.3', 7)).status, 200);
    const full = await post('203.0.113.4', { sentence: 'Mia laughed.', start: true });
    assert.equal(full.status, 429);
    assert.equal(full.body.error.code, 'DAILY_CAPACITY_REACHED');
    assert.equal(calls.filter(call => call.method === 'POST').length, 7);
  });

  test(`${entry} refunds a failed parse once per ticket while the site total counts all but refused starts`, { timeout: 30000 }, async t => {
    const { script, post, calls, start, output } = await publicServer(t, entry, { BABEL_PARSE_DAILY_LIMIT_TOTAL: '8' });
    const refusedCreation = { status: 400, body: { error: { type: 'invalid_request_error', message: 'Scripted refusal' } } };
    const startRefused = async visitor => {
      const refused = await post(visitor, { sentence: 'Mia laughed.', start: true });
      assert.equal(refused.status, 429, output());
      assert.equal(refused.body.error.code, 'RATE_LIMITED_DAILY');
    };
    const visitor = '203.0.113.1';

    // A start whose creation the provider refuses, and a long request that fails, give their parses back.
    await script([{ url: endpoint, method: 'POST', ...refusedCreation }]);
    const failedStart = await post(visitor, { sentence: 'Mia laughed.', start: true });
    assert.ok(failedStart.status >= 400 && failedStart.status !== 429, JSON.stringify(failedStart.body));
    await script([{ url: endpoint, method: 'POST', ...refusedCreation }]);
    const failedRequest = await post(visitor, { sentence: 'Mia laughed.' });
    assert.ok(failedRequest.status >= 400 && failedRequest.status !== 429, JSON.stringify(failedRequest.body));
    const tickets = [];
    for (let n = 1; n <= 5; n++) {
      const started = await start(visitor, n);
      assert.equal(started.status, 200, `start ${n} after two failures: ${JSON.stringify(started.body)} ${output()}`);
      tickets.push(started.body.ticket);
    }
    await startRefused(visitor);

    // A started parse that fails at its check gives its parse back once, however often it is checked.
    const failedResponse = { id: 'resp_5', status: 'failed', model: 'gpt-6.1-sol', output: [], error: { message: 'Scripted failure' } };
    for (let check = 0; check < 2; check++) {
      await script([{ url: `${endpoint}/resp_5`, method: 'GET', body: failedResponse }]);
      const failed = await post(visitor, { ticket: tickets[4] });
      assert.ok(failed.status >= 400 && failed.status !== 503, JSON.stringify(failed.body));
    }
    assert.equal((await start(visitor, 6)).status, 200, 'the failed check gave one parse back');
    await startRefused(visitor);

    // A check Babel could not make, and a forged ticket, give nothing back.
    await script([{ url: `${endpoint}/resp_4`, method: 'GET', status: 500, body: { error: { message: 'Scripted outage' } } }]);
    const unavailable = await post(visitor, { ticket: tickets[3] });
    assert.equal(unavailable.status, 503);
    assert.equal(unavailable.body.error.code, 'CHECK_UNAVAILABLE');
    assert.equal((await post(visitor, { ticket: 'nonsense' })).body.error.code, 'INVALID_TICKET');
    await startRefused(visitor);

    // The site total counted seven of the eight parses: the two paid failures,
    // but not the start the provider refused.
    assert.equal((await start('203.0.113.2', 7)).status, 200);
    const full = await post('203.0.113.3', { sentence: 'Mia laughed.', start: true });
    assert.equal(full.status, 429);
    assert.equal(full.body.error.code, 'DAILY_CAPACITY_REACHED');
    assert.equal(calls.filter(call => call.method === 'POST').length, 9);
  });
}
