import assert from 'node:assert/strict';
import test from 'node:test';
import { parseVisitor } from '../server/parseVisitor.js';
import {
  createMemoryCounterStore,
  createParseAllowance,
  createRedisRestCounterStore,
  readCounterStore,
  readParseAllowanceLimits,
  visitorKey
} from '../server/parseAllowance.js';
import { RedisUnavailableError } from '../server/redisRest.js';

const DAY = 86_400_000;

test('a visitor gets their daily parses, the site its daily total, and a new day starts both again', async () => {
  let clock = Date.UTC(2026, 10, 5, 12);
  const now = () => clock;
  const allowance = createParseAllowance({ store: createMemoryCounterStore({ now }), perVisitorPerDay: 5, totalPerDay: 7, now });
  for (let parse = 0; parse < 5; parse++) assert.equal((await allowance.admitParse('203.0.113.1')).ok, true);
  const sixth = await allowance.admitParse('203.0.113.1');
  assert.equal(sixth.status, 429);
  assert.equal(sixth.body.error.code, 'RATE_LIMITED_DAILY');
  assert.match(sixth.body.error.message, /today's 5 parses/);
  // The refused sixth used nothing: the site still has two parses left.
  assert.equal((await allowance.admitParse('203.0.113.2')).ok, true);
  assert.equal((await allowance.admitParse('203.0.113.3')).ok, true);
  const full = await allowance.admitParse('203.0.113.4');
  assert.equal(full.body.error.code, 'DAILY_CAPACITY_REACHED');
  clock += DAY;
  for (let parse = 0; parse < 5; parse++) assert.equal((await allowance.admitParse('203.0.113.4')).ok, true, `parse ${parse + 1} tomorrow`);
});

test('the site stops at its monthly total whatever the day has left, and a new month starts again', async () => {
  let clock = Date.UTC(2026, 11, 1, 12);
  const now = () => clock;
  const allowance = createParseAllowance({ store: createMemoryCounterStore({ now }), perVisitorPerDay: 5, totalPerDay: 2, totalPerMonth: 3, now });
  const visit = visitor => allowance.admitParse(`203.0.113.${visitor}`);
  assert.equal((await visit(1)).ok, true);
  assert.equal((await visit(2)).ok, true);
  assert.equal((await visit(3)).body.error.code, 'DAILY_CAPACITY_REACHED');
  // Days later: a day's count has expired, the month's must not have.
  clock = Date.UTC(2026, 11, 30, 12);
  assert.equal((await visit(1)).ok, true, 'the refused parse spent nothing of the month');
  const full = await visit(2);
  assert.equal(full.status, 429);
  assert.equal(full.body.error.code, 'MONTHLY_CAPACITY_REACHED');
  // A failed parse was paid for, so it stays in the month.
  await allowance.refundParse('203.0.113.1');
  assert.equal((await visit(1)).body.error.code, 'MONTHLY_CAPACITY_REACHED');
  clock = Date.UTC(2027, 0, 1);
  assert.equal((await visit(2)).ok, true);
});

test('a refused parse gives back what it took, so the site total is never used up by refusals', async () => {
  const store = createMemoryCounterStore();
  const allowance = createParseAllowance({ store, perVisitorPerDay: 1, totalPerDay: 1 });
  assert.equal((await allowance.admitParse('198.51.100.1')).ok, true);
  for (let attempt = 0; attempt < 10; attempt++) await allowance.admitParse('198.51.100.2');
  // The second visitor was refused by the total each time and holds nothing.
  const lenient = createParseAllowance({ store, perVisitorPerDay: 1, totalPerDay: 2 });
  assert.equal((await lenient.admitParse('198.51.100.2')).ok, true);
});

test('the per-minute limit counts every request and resets each minute', async () => {
  let clock = Date.UTC(2026, 10, 5, 12);
  const now = () => clock;
  const allowance = createParseAllowance({ store: createMemoryCounterStore({ now }), perVisitorPerDay: 5, perVisitorPerMinute: 3, now });
  for (let request = 0; request < 3; request++) assert.equal((await allowance.admitRequest('203.0.113.9')).ok, true);
  assert.equal((await allowance.admitRequest('203.0.113.9')).body.error.code, 'RATE_LIMITED');
  assert.equal((await allowance.admitRequest('203.0.113.10')).ok, true, 'another visitor has their own minute');
  clock += 60_000;
  assert.equal((await allowance.admitRequest('203.0.113.9')).ok, true);
});

test('a store that cannot count refuses parses but lets requests through', async () => {
  const down = async () => { throw new RedisUnavailableError('down'); };
  const broken = { shared: true, add: down, takeWithin: down };
  const allowance = createParseAllowance({ store: broken, perVisitorPerDay: 5, totalPerDay: 100, perVisitorPerMinute: 30 });
  const refused = await allowance.admitParse('203.0.113.1');
  assert.equal(refused.status, 503);
  assert.equal(refused.body.error.code, 'LIMITS_UNAVAILABLE');
  assert.equal((await allowance.admitRequest('203.0.113.1')).ok, true, 'a check spends nothing, so it is not refused');
});

test('an IPv6 visitor is their /64 network, and the store never sees an address', () => {
  assert.equal(visitorKey('2001:db8:1:2:aaaa::1'), visitorKey('2001:0db8:0001:0002:ffff:eeee:dddd:cccc'));
  assert.equal(visitorKey('2001:db8::1'), visitorKey('2001:db8:0:0:9::9'));
  assert.notEqual(visitorKey('2001:db8:1:2::1'), visitorKey('2001:db8:1:3::1'));
  assert.equal(visitorKey('::ffff:203.0.113.5'), visitorKey('203.0.113.5'));
  assert.notEqual(visitorKey('203.0.113.5'), visitorKey('203.0.113.6'));
  assert.match(visitorKey('203.0.113.5'), /^[a-f0-9]{32}$/);
  assert.doesNotMatch(visitorKey('203.0.113.5'), /203/);
});

test('the memory store keeps a bounded number of keys', async () => {
  const store = createMemoryCounterStore({ maxKeys: 100 });
  for (let key = 0; key < 5000; key++) await store.add(`k${key}`, 1, 60);
  assert.equal(store.size, 100);
  assert.equal(await store.add('k4999', 1, 60), 2, 'recent keys are kept');
  assert.equal(await store.add('k0', 1, 60), 1, 'the oldest were evicted');
});

test('the Redis store counts in one atomic script and reports a store that cannot answer', async () => {
  const sent = [];
  const store = createRedisRestCounterStore({
    url: 'https://redis.example/', token: 'secret',
    fetchImpl: async (url, options) => {
      sent.push({ url, auth: options.headers.Authorization, body: JSON.parse(options.body) });
      return new Response(JSON.stringify({ result: 4 }), { status: 200 });
    }
  });
  assert.equal(await store.add('babel:minute:1:x', 1, 120), 4);
  const [{ url, auth, body: [command, script, ...rest] }] = sent;
  assert.deepEqual({ url, auth, command }, { url: 'https://redis.example', auth: 'Bearer secret', command: 'EVAL' });
  assert.match(script, /INCRBY[\s\S]*TTL[\s\S]*EXPIRE/);
  assert.deepEqual(rest, ['1', 'babel:minute:1:x', '1', '120']);
  for (const fetchImpl of [
    async () => { throw new TypeError('fetch failed'); },
    async () => new Response('nope', { status: 500 }),
    async () => new Response('not json', { status: 200 }),
    async () => new Response(JSON.stringify({ error: 'WRONGPASS' }), { status: 200 })
  ]) {
    await assert.rejects(createRedisRestCounterStore({ url: 'https://redis.example', token: 't', fetchImpl }).add('k', 1, 60), RedisUnavailableError);
  }
});

test('the shared store is read from either pair of names, and deployed servers default to public limits', () => {
  assert.equal(readCounterStore({}), null);
  assert.equal(readCounterStore({ UPSTASH_REDIS_REST_URL: 'https://r', UPSTASH_REDIS_REST_TOKEN: 't' }).shared, true);
  assert.equal(readCounterStore({ KV_REST_API_URL: 'https://r', KV_REST_API_TOKEN: 't' }).shared, true);
  assert.equal(readCounterStore({ KV_REST_API_URL: 'https://r' }), null, 'a URL without its token is no store');
  assert.deepEqual(readParseAllowanceLimits({}, { deployed: true }), { perVisitorPerDay: 5, perNetworkPerDay: 100, totalPerDay: 100, totalPerMonth: 1400, perVisitorPerMinute: 30 });
  assert.deepEqual(readParseAllowanceLimits({}, { deployed: false }), { perVisitorPerDay: 1200, perNetworkPerDay: Infinity, totalPerDay: Infinity, totalPerMonth: Infinity, perVisitorPerMinute: 30 });
  assert.deepEqual(readParseAllowanceLimits({ BABEL_PARSE_DAILY_LIMIT_PER_IP: '3', BABEL_PARSE_DAILY_LIMIT_PER_NETWORK: '25', BABEL_PARSE_DAILY_LIMIT_TOTAL: '50', BABEL_PARSE_MONTHLY_LIMIT_TOTAL: '600' }, { deployed: true }),
    { perVisitorPerDay: 3, perNetworkPerDay: 25, totalPerDay: 50, totalPerMonth: 600, perVisitorPerMinute: 30 });
  // 0 closes the site; a blank setting changes nothing.
  assert.equal(readParseAllowanceLimits({ BABEL_PARSE_DAILY_LIMIT_TOTAL: '0' }, { deployed: true }).totalPerDay, 0);
  assert.equal(readParseAllowanceLimits({ BABEL_PARSE_DAILY_LIMIT_TOTAL: ' ' }, { deployed: true }).totalPerDay, 100);
});

test('one class can start examples behind one campus address until the site cap', async t => {
  const prior = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = 'test-key';
  t.after(() => { if (prior === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = prior; });
  let time = Date.UTC(2026, 10, 5, 23, 55);
  const now = () => time, campus = '203.0.113.8';
  const allowance = createParseAllowance({ store: createMemoryCounterStore({ now }), now, ...readParseAllowanceLimits({ BABEL_PARSE_DAILY_LIMIT_TOTAL: '100' }, { deployed: true }) });
  const visit = cookie => parseVisitor({ body: { start: true }, headers: { 'x-babel-allowance': 'browser', cookie } }, campus, true, time);
  const newCookie = () => visit().cookie.split(';')[0];
  const cookies = Array.from({ length: 30 }, newCookie);
  const students = cookies.map(cookie => visit(cookie).browser);
  assert.equal(new Set(students).size, 30);
  assert.ok(visit(cookies[0] + 'a').cookie, 'the server refuses a changed cookie');
  const examples = await Promise.all(students.flatMap(browser => [allowance.admitParse(campus, browser), allowance.admitParse(campus, browser)]));
  assert.ok(examples.every(result => result.ok));
  assert.ok((await allowance.admitParse(campus, visit(newCookie()).browser)).ok, 'a shared campus address is not capped below the site total');
  assert.ok((await allowance.admitParse('203.0.113.9', students[0])).ok);
  time += 5 * 60_000;
  assert.ok(visit(cookies[0]).cookie, 'yesterday’s cookie expires at midnight UTC');
  assert.ok((await allowance.admitParse(campus, visit(newCookie()).browser)).ok);
});

test('a failed admission spends nothing, so a visitor keeps every parse after the store recovers', async () => {
  const memory = createMemoryCounterStore();
  let failures = 5;
  const flaky = { ...memory, add: memory.add, takeWithin: async (...args) => {
    if (failures > 0) { failures--; throw new RedisUnavailableError('down'); }
    return memory.takeWithin(...args);
  } };
  const allowance = createParseAllowance({ store: flaky, perVisitorPerDay: 5, totalPerDay: 100 });
  for (let attempt = 0; attempt < 5; attempt++) assert.equal((await allowance.admitParse('203.0.113.1')).body.error.code, 'LIMITS_UNAVAILABLE');
  for (let parse = 0; parse < 5; parse++) assert.equal((await allowance.admitParse('203.0.113.1')).ok, true, `parse ${parse + 1} after recovery`);
});

test('parses admitted at the same moment never pass the limits', async () => {
  const allowance = createParseAllowance({ store: createMemoryCounterStore(), perVisitorPerDay: 5, totalPerDay: 8 });
  const results = await Promise.all(Array.from({ length: 20 }, (_, n) => allowance.admitParse(`203.0.113.${n % 2}`)));
  assert.equal(results.filter(result => result.ok).length, 8);
});

test('the Redis store admits a parse in one script that checks every limit before counting', async () => {
  const sent = [];
  const store = createRedisRestCounterStore({ url: 'https://redis.example', token: 'secret', fetchImpl: async (url, options) => {
    sent.push({ url, body: JSON.parse(options.body) });
    return new Response(JSON.stringify({ result: 2 }), { status: 200 });
  } });
  assert.equal(await store.takeWithin(['v', 'all'], [5, 100], [172800, 2851200]), 2);
  const [{ url, body: [command, script, keyCount, ...rest] }] = sent;
  assert.equal(url, 'https://redis.example');
  assert.equal(command, 'EVAL');
  assert.match(script, /GET[\s\S]*return i[\s\S]*INCR[\s\S]*EXPIRE/, 'checks every key before changing any');
  assert.deepEqual([keyCount, ...rest], ['2', 'v', 'all', '5', '100', '172800', '2851200']);
});

test('a failed parse gives the visitor their parse back but still counts toward the site total', async () => {
  const allowance = createParseAllowance({ store: createMemoryCounterStore(), perVisitorPerDay: 2, totalPerDay: 4 });
  assert.equal((await allowance.admitParse('203.0.113.1')).ok, true);
  assert.equal((await allowance.admitParse('203.0.113.1')).ok, true);
  assert.equal((await allowance.admitParse('203.0.113.1')).body.error.code, 'RATE_LIMITED_DAILY');
  assert.equal(await allowance.refundParse('203.0.113.1'), 'refunded');
  assert.equal((await allowance.admitParse('203.0.113.1')).ok, true, 'the refunded parse is the visitor\'s again');
  assert.equal((await allowance.admitParse('203.0.113.2')).ok, true);
  // Three parses for the first visitor and one for the second: the refund left the site total alone.
  assert.equal((await allowance.admitParse('203.0.113.3')).body.error.code, 'DAILY_CAPACITY_REACHED');
});

test('a start the provider refused gives back every count, so an outage never spends the day', async () => {
  const allowance = createParseAllowance({ store: createMemoryCounterStore(), perVisitorPerDay: 1, totalPerDay: 1, totalPerMonth: 1, perNetworkPerDay: 1 });
  for (let attempt = 0; attempt < 5; attempt++) {
    assert.equal((await allowance.admitParse('203.0.113.1', 'a'.repeat(32))).ok, true);
    assert.equal(await allowance.refundParse('203.0.113.1', { browser: 'a'.repeat(32), unpaid: true }), 'refunded');
  }
});

test('a refund never takes a visitor below 0, and a once-key refunds only once', async () => {
  const store = createMemoryCounterStore();
  const allowance = createParseAllowance({ store, perVisitorPerDay: 1 });
  assert.equal(await allowance.refundParse('203.0.113.1'), 'none', 'a visitor with no parses has nothing to give back');
  assert.equal((await allowance.admitParse('203.0.113.1')).ok, true);
  assert.equal((await allowance.admitParse('203.0.113.1')).ok, false, 'the early refund left nothing extra');
  assert.equal(await allowance.refundParse('203.0.113.1', { onceKey: 'ticket-a' }), 'refunded');
  assert.equal(await allowance.refundParse('203.0.113.1', { onceKey: 'ticket-a' }), 'already');
  assert.equal((await allowance.admitParse('203.0.113.1')).ok, true);
  assert.equal(await allowance.refundParse('203.0.113.1', { onceKey: 'ticket-a' }), 'already', 'a replayed ticket gives nothing back');
  assert.equal((await allowance.admitParse('203.0.113.1')).ok, false);
});

test('the memory store gives back synchronously, so concurrent refunds of one ticket give back once', async () => {
  const store = createMemoryCounterStore();
  const allowance = createParseAllowance({ store, perVisitorPerDay: 5 });
  for (let parse = 0; parse < 3; parse++) await allowance.admitParse('203.0.113.1');
  const answers = await Promise.all(Array.from({ length: 10 }, () => allowance.refundParse('203.0.113.1', { onceKey: 't' })));
  assert.deepEqual(answers.filter(answer => answer === 'refunded'), ['refunded']);
  const unkeyed = await Promise.all(Array.from({ length: 10 }, () => allowance.refundParse('203.0.113.1')));
  assert.equal(unkeyed.filter(answer => answer === 'refunded').length, 2, 'never below 0');
  // A synchronous store answers within one turn: no other request can run between its check and its change.
  let settled = false;
  const pending = store.giveBack('k', 'once', 60).then(() => { settled = true; });
  await null;
  assert.equal(settled, true);
  await pending;
});

test('the Redis store gives back in one script that sets the once-marker and takes one from the count together', async () => {
  const sent = [];
  const store = createRedisRestCounterStore({ url: 'https://redis.example', token: 'secret', fetchImpl: async (url, options) => {
    sent.push(JSON.parse(options.body));
    return new Response(JSON.stringify({ result: 1 }), { status: 200 });
  } });
  const allowance = createParseAllowance({ store, perVisitorPerDay: 5, now: () => Date.UTC(2026, 10, 5, 12) });
  assert.equal(await allowance.refundParse('203.0.113.1', { onceKey: 'signed.ticket' }), 'refunded');
  assert.equal(await allowance.refundParse('203.0.113.1'), 'refunded');
  assert.equal(sent.length, 2, 'one request per refund');
  const [[command, script, keyCount, key, marker, ttl], [, , plainCount, plainKey, ...plainRest]] = sent;
  assert.equal(command, 'EVAL');
  assert.match(script, /SET[\s\S]*NX[\s\S]*return -1[\s\S]*GET[\s\S]*<= 0[\s\S]*DECR/, 'the marker is set before the count is read and changed');
  assert.doesNotMatch(script, /INCR|EXPIRE/, 'never touches another key or resets the count\'s expiry');
  assert.equal(keyCount, '2');
  assert.equal(key, `babel:parses:${Math.floor(Date.UTC(2026, 10, 5, 12) / DAY)}:${visitorKey('203.0.113.1')}`);
  assert.match(marker, /^babel:refunded:[a-f0-9]{64}$/);
  assert.doesNotMatch(marker, /ticket/, 'the store holds a hash of the ticket, not the ticket');
  assert.ok(Number(ttl) > 20 * 60, 'the marker outlives a ticket');
  assert.deepEqual([plainCount, plainKey], ['1', key], 'a refund without a once-key names only the count');
  assert.equal(plainRest.length, 1);
  assert.equal(sent.some(body => body.includes(`babel:parses:${Math.floor(Date.UTC(2026, 10, 5, 12) / DAY)}:all`)), false, 'the site total is never named');

  for (const [result, expected] of [[0, 'none'], [-1, 'already']]) {
    const answering = createRedisRestCounterStore({ url: 'https://r', token: 't',
      fetchImpl: async () => new Response(JSON.stringify({ result }), { status: 200 }) });
    assert.equal(await createParseAllowance({ store: answering, perVisitorPerDay: 5 }).refundParse('203.0.113.1', { onceKey: 'x' }), expected);
  }
  for (const fetchImpl of [
    async () => { throw new TypeError('fetch failed'); },
    async () => new Response('nope', { status: 500 }),
    async () => new Response('not json', { status: 200 }),
    async () => new Response(JSON.stringify({ error: 'NOSCRIPT' }), { status: 200 })
  ]) {
    const failing = createRedisRestCounterStore({ url: 'https://r', token: 't', fetchImpl });
    await assert.rejects(failing.giveBack('k', 'm', 60), RedisUnavailableError);
    assert.equal(await createParseAllowance({ store: failing, perVisitorPerDay: 5 }).refundParse('203.0.113.1'), 'unavailable',
      'a failed refund is reported, never thrown');
  }
  const throwing = { shared: true, giveBack: async () => { throw new Error('bug'); } };
  assert.equal(await createParseAllowance({ store: throwing, perVisitorPerDay: 5 }).refundParse('203.0.113.1'), 'unavailable');
});

test('a refunded ticket stays refunded however many other keys fill the memory store', async () => {
  // Codex's case on #414: once the counts filled, the marker was evicted and the ticket refunded again.
  const store = createMemoryCounterStore({ maxKeys: 20 });
  const allowance = createParseAllowance({ store, perVisitorPerDay: 5, totalPerDay: 100, perVisitorPerMinute: 1000 });
  assert.equal((await allowance.admitParse('203.0.113.1')).ok, true);
  assert.equal(await allowance.refundParse('203.0.113.1', { onceKey: 'failed.ticket' }), 'refunded');
  for (let visitor = 0; visitor < 200; visitor++) await allowance.admitRequest(`198.51.100.${visitor % 250}.${visitor}`);
  assert.equal((await allowance.admitParse('203.0.113.1')).ok, true);
  assert.equal(await allowance.refundParse('203.0.113.1', { onceKey: 'failed.ticket' }), 'already');
});

test('a memory store whose markers are all live refuses a refund rather than risking a second one', async () => {
  let clock = Date.UTC(2026, 10, 5, 12);
  const store = createMemoryCounterStore({ maxMarkers: 2, now: () => clock });
  const allowance = createParseAllowance({ store, perVisitorPerDay: 5, totalPerDay: 100, now: () => clock });
  for (let parse = 0; parse < 3; parse++) await allowance.admitParse('203.0.113.1');
  assert.equal(await allowance.refundParse('203.0.113.1', { onceKey: 'a' }), 'refunded');
  assert.equal(await allowance.refundParse('203.0.113.1', { onceKey: 'b' }), 'refunded');
  assert.equal(await allowance.refundParse('203.0.113.1', { onceKey: 'c' }), 'unavailable');
  assert.equal(await allowance.refundParse('203.0.113.1', { onceKey: 'a' }), 'already');
  // Expired markers make room again.
  clock += 2 * 86_400_000;
  for (let parse = 0; parse < 1; parse++) await allowance.admitParse('203.0.113.1');
  assert.equal(await allowance.refundParse('203.0.113.1', { onceKey: 'c' }), 'refunded');
});
