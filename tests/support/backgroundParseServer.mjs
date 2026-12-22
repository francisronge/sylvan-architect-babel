import assert from 'node:assert/strict';
import { Server } from 'node:http';

let replies = [];
let server;
const heldCalls = [];
const openStreams = new Map();
const listen = Server.prototype.listen;
// "1000=50,5000=1000": each wait of exactly the first length ends after the
// second. Babel's polling interval has a one-second floor and its remote
// cancellation a five-second bound; a test that only needs them to pass names
// a shorter wait here instead of sitting through them.
const shortened = new Map((process.env.BABEL_TEST_SHORTENED_WAITS ?? '').split(',').filter(Boolean)
  .map(pair => pair.split('=').map(Number)));
const wait = globalThis.setTimeout;
globalThis.setTimeout = (run, ms, ...args) => wait(run, shortened.get(ms) ?? ms, ...args);
// Keep the real public HTTP middleware and handler; expose only the ephemeral
// test port and shutdown receipt. Every outgoing request is intercepted below.
Server.prototype.listen = function (...args) {
  server = this;
  this.once('listening', () => process.send({ type: 'ready', port: this.address().port }));
  this.once('error', error => { console.error(error); process.exitCode = 1; process.disconnect(); });
  return listen.apply(this, args);
};
// The Generation Archive's bucket, when a test names one: each upload is
// reported to the test, and a second upload to the same key is refused, as
// R2 refuses one sent with If-None-Match: *.
const archiveEndpoint = process.env.BABEL_ARCHIVE_R2_ENDPOINT;
const archivedKeys = new Set();
globalThis.fetch = async (url, options) => {
  if (archiveEndpoint && String(url).startsWith(archiveEndpoint)) {
    const key = new URL(url).pathname;
    const exists = archivedKeys.has(key);
    archivedKeys.add(key);
    process.send({ type: 'archive-put', key, method: options.method, headers: options.headers,
      body: Buffer.from(options.body).toString('base64'), refused: exists });
    return new Response('', { status: exists ? 412 : 200 });
  }
  const reply = replies.shift();
  if (!reply) process.send({ type: 'unexpected-provider-call', url: String(url), method: options.method });
  assert.ok(reply, 'No provider call is permitted beyond the scripted response sequence');
  assert.equal(String(url), reply.url);
  assert.equal(options.method, reply.method);
  const request = options.body ? JSON.parse(options.body) : undefined;
  process.send({ type: 'provider-call', url: String(url), method: options.method, request });
  if (reply.waitForAbort) {
    await new Promise((_, reject) => {
      const abort = () => {
        process.send({ type: 'provider-aborted', url: String(url) });
        reject(options.signal.reason);
      };
      if (options.signal.aborted) abort();
      else options.signal.addEventListener('abort', abort, { once: true });
    });
  }
  // A held call ignores cancellation, like a provider still generating after
  // Babel stopped waiting, until the test settles it.
  if (reply.holdUntilSettled) {
    options.signal?.addEventListener('abort', () => process.send({ type: 'provider-abort-ignored', url: String(url) }), { once: true });
    await new Promise(resolve => heldCalls.push(resolve));
  }
  if (reply.waitInBody) {
    return new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{'));
        const abort = () => {
          process.send({ type: 'provider-aborted', url: String(url) });
          controller.error(options.signal.reason);
        };
        if (options.signal.aborted) abort();
        else options.signal.addEventListener('abort', abort, { once: true });
      }
    }));
  }
  // An Anthropic answer stays open until the test writes its events and ends it.
  if (reply.stream) {
    return new Response(new ReadableStream({
      start(controller) {
        openStreams.set(reply.stream, controller);
        options.signal?.addEventListener('abort', () => controller.error(options.signal.reason), { once: true });
      }
    }));
  }
  return new Response(JSON.stringify(reply.body), { status: reply.status ?? 200 });
};
process.on('message', message => {
  if (message.type === 'replies') {
    assert.equal(replies.length, 0, 'The previous public request must consume its whole script');
    replies = message.replies;
    process.send({ type: 'configured' });
  } else if (message.type === 'answer') {
    const stream = openStreams.get(message.stream);
    for (const event of message.events) stream.enqueue(new TextEncoder().encode(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`));
    stream.close();
    process.send({ type: 'answered' });
  } else if (message.type === 'settle') {
    heldCalls.splice(0).forEach(resolve => resolve());
    process.send({ type: 'settled' });
  } else if (message.type === 'stop') {
    server.close(() => process.disconnect());
    server.closeAllConnections();
  }
});
if (process.env.BABEL_TEST_SERVERLESS_ENTRY === '1') {
  // Tests run one instance, so it may count in its own memory.
  process.env.BABEL_PARSE_COUNTER ??= 'memory';
  const { default: express } = await import('express');
  const { default: handler } = await import('../../api/parse.js');
  const app = express();
  app.use(express.json());
  // The platform delivers every method to the function.
  app.all('/api/parse', handler);
  app.listen(0, '127.0.0.1');
} else {
  await import('../../server/index.js');
}
