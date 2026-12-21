import assert from 'node:assert/strict';
import test from 'node:test';
import { createRedisHeldResponses } from '../server/heldResponses.js';
import { readAnthropicHeldResponse, startAnthropicHeldResponse } from '../server/babelParser/modelRuntime.js';
import { anthropicEvents } from './helpers/anthropicStream.mjs';

// Babel's server reads an Anthropic answer after it has replied to the browser
// and holds it in the shared store until a ticket check collects it.

const request = { apiKey: 'k', model: 'claude-opus-5-6', contents: 'c', systemInstruction: 's', maxOutputTokens: 100, effort: 'medium' };
const redis = (failures = 0) => {
  const values = new Map(), commands = [];
  return { values, commands, held: createRedisHeldResponses({ url: 'https://redis.example', token: 't', fetchImpl: async (_url, { body }) => {
    const command = JSON.parse(body);
    commands.push(command);
    if (failures > 0) { failures -= 1; throw new TypeError('fetch failed'); }
    if (command[0] === 'SET') values.set(command[1], command[2]);
    return Response.json({ result: command[0] === 'GET' ? values.get(command[1]) ?? null : 'OK' });
  } }) };
};
const streamed = events => {
  const bytes = new TextEncoder().encode(events.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(''));
  // Chunks that split events and characters, as a network delivers them.
  return new Response(new ReadableStream({ start(controller) {
    for (let i = 0; i < bytes.length; i += 7) controller.enqueue(bytes.slice(i, i + 7));
    controller.close();
  } }));
};
const run = async (t, response, { held, deadlineAt = Date.now() + 60_000, abortSignal } = {}) => {
  t.mock.method(globalThis, 'fetch', async (_url, options) => (typeof response === 'function' ? response(options) : response));
  let reading;
  const started = await startAnthropicHeldResponse({ ...request, held, deadlineAt, abortSignal, keepAlive: promise => { reading = promise; } });
  return { started, reading };
};

test('an answer survives the store packed, for a day, and a lost reply does not lose it', async t => {
  const { held, commands } = redis(1);
  const visitor = new AbortController();
  const { started, reading } = await run(t, streamed(anthropicEvents('Größe 語')), { held, abortSignal: visitor.signal });
  assert.equal(started.pending, true);
  visitor.abort(); // The visitor leaves once the parse has started; the model's answer is still kept.
  await reading;
  const { pending, generation } = await readAnthropicHeldResponse({ responseId: started.responseId, held });
  assert.equal(pending, false);
  assert.equal(generation.text, 'Größe 語');
  assert.equal(generation.status, 'END_TURN');
  assert.deepEqual([generation.usageMetadata.inputTokenCount, generation.usageMetadata.outputTokenCount], [11, 22]);
  const message = JSON.parse(generation.rawProviderResponse);
  assert.deepEqual(message.content, [{ type: 'thinking', thinking: '', signature: 'c2ln' }, { type: 'text', text: 'Größe 語' }]);
  assert.deepEqual(commands[0].slice(3), ['EX', '86400']);
  assert.equal(commands[0][1], `babel:answer:${started.responseId}`);
});

test('an answer not there yet is pending, and a store that cannot answer fails only the look', async () => {
  assert.deepEqual(await readAnthropicHeldResponse({ responseId: 'held_x', held: redis().held }), { pending: true });
  const error = await readAnthropicHeldResponse({ responseId: 'held_x', held: redis(1).held }).catch(caught => caught);
  assert.equal(error.name, 'Error');
  assert.equal(error.generationEnded, undefined, 'the parse goes on and the browser checks again');
});

test('a stream that breaks off or outlives its deadline ends the parse', async t => {
  const { held } = redis();
  const cut = await run(t, streamed(anthropicEvents('half').slice(0, -1)), { held });
  await cut.reading;
  await assert.rejects(readAnthropicHeldResponse({ responseId: cut.started.responseId, held }), { generationEnded: true, status: 502 });
  t.mock.restoreAll();
  const silent = options => new Response(new ReadableStream({ start(controller) {
    options.signal.addEventListener('abort', () => controller.error(options.signal.reason));
  } }));
  const late = await run(t, silent, { held, deadlineAt: Date.now() });
  await late.reading;
  await assert.rejects(readAnthropicHeldResponse({ responseId: late.started.responseId, held }), { generationEnded: true, code: 'PROVIDER_TIMEOUT' });
});

test('a request Anthropic refuses fails the start and holds nothing', async t => {
  const { held, commands } = redis();
  await assert.rejects(run(t, Response.json({ error: { message: 'no' } }, { status: 401 }), { held }), { status: 401 });
  assert.equal(commands.length, 0);
});
