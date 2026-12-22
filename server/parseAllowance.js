import { createHash } from 'node:crypto';

import { PARSE_TICKET_LIFETIME_MS } from './babelParser/parseTicket.js';
import { RedisUnavailableError, createRedisRest, readRedisAccess } from './redisRest.js';

/**
 * Parse allowances: how many parses one visitor, and the whole site, may start
 * each UTC day, how many the site may start each UTC month, and how many
 * requests of any kind one visitor may make each minute. Public Babel allows 5
 * parses per visitor (Francis, 5 Nov 2026) and 100 in total a day, within $200
 * a month (Francis, 22 Dec 2026). Opus 5.6 at medium effort cost $0.132 a parse
 * over 150 sentences (21 Dec 2026), so 100 every day would cost near $400: the
 * monthly 1,400, near $185, is what keeps the $200. It counts parses, not
 * money, and a 600-character sentence can cost $0.70, so the provider's own
 * monthly spend limit stays the hard stop.
 *
 * The counts live in a counter store. One Express process can count in its
 * own memory. The hosted function runs as many short-lived instances that share
 * no memory, so it needs a shared store (Upstash Redis over its REST API); see
 * `readCounterStore`. A store that cannot answer refuses the parse: spend
 * stays bounded when counting fails.
 *
 * A parse that fails gives the visitor's parse back but not the site's: the
 * provider was paid either way, so the site total still bounds spend (Francis,
 * 5 Nov 2026: "a failed parse shouldn't count against a visitors 5"). A start
 * the provider refused cost nothing, so it gives every count back. Otherwise
 * an outage would spend the whole site's day on refusals.
 */

const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;
// Day keys outlive their day so a count near midnight is never cut short.
const DAY_KEY_SECONDS = 2 * 86_400;
// Likewise a month key, for the longest month.
const MONTH_KEY_SECONDS = 33 * 86_400;
const MINUTE_KEY_SECONDS = 120;
// A ticket's refund marker outlives every check that could still refund it.
const REFUND_MARKER_SECONDS = 2 * Math.ceil(PARSE_TICKET_LIFETIME_MS / 1000);

export const PUBLIC_PARSES_PER_VISITOR_PER_DAY = 5;
export const PUBLIC_PARSES_PER_DAY = 100;
export const PUBLIC_PARSES_PER_MONTH = 1400;

/**
 * Counts in this process's memory. Keys expire on their own; at most `maxKeys`
 * are kept, and a new key beyond that evicts the oldest, so memory and the
 * work per request stay bounded.
 */
export const createMemoryCounterStore = ({ maxKeys = 50_000, maxMarkers = 50_000, now = Date.now } = {}) => {
  const counts = new Map();
  // Once-only refund markers live apart from the counts, so the per-minute and
  // daily keys that fill the counts can never push a live marker out and let a
  // ticket refund twice. A marker leaves only when it expires; with every slot
  // holding a live marker, a refund is refused rather than risked.
  const markers = new Map();
  const markOnce = (key, ttlSeconds, at) => {
    const expiresAt = markers.get(key);
    if (expiresAt !== undefined && expiresAt > at) return -1;
    markers.delete(key);
    if (markers.size >= maxMarkers) {
      for (const [marker, until] of markers) if (until <= at) markers.delete(marker);
      if (markers.size >= maxMarkers) return -2;
    }
    markers.set(key, at + ttlSeconds * 1000);
    return 1;
  };
  const current = (key, at) => { const entry = counts.get(key); return entry && entry.expiresAt > at ? entry : null; };
  // Synchronous, so a check and its change can never interleave with another request's.
  const add = (key, amount, ttlSeconds, at) => {
    const entry = current(key, at);
    counts.delete(key);
    if (counts.size >= maxKeys) counts.delete(counts.keys().next().value);
    const count = (entry?.count ?? 0) + amount;
    counts.set(key, { count, expiresAt: entry?.expiresAt ?? at + ttlSeconds * 1000 });
    return count;
  };
  return {
    shared: false,
    async add(key, amount, ttlSeconds) {
      return add(key, amount, ttlSeconds, now());
    },
    async takeWithin(keys, limits, ttls) {
      const at = now();
      const full = keys.findIndex((key, index) => limits[index] >= 0 && (current(key, at)?.count ?? 0) >= limits[index]);
      if (full >= 0) return full + 1;
      keys.forEach((key, index) => add(key, 1, ttls[index], at));
      return 0;
    },
    // 1 when one was given back, 0 when the count was already 0, -1 when the
    // once-key had already given one back, -2 when no marker could be kept.
    // Synchronous, like `takeWithin`.
    async giveBack(key, onceKey, onceTtlSeconds) {
      const at = now();
      if (onceKey) {
        const marked = markOnce(onceKey, onceTtlSeconds, at);
        if (marked !== 1) return marked;
      }
      const entry = current(key, at);
      if (!entry || entry.count <= 0) return 0;
      entry.count -= 1;
      return 1;
    },
    get size() { return counts.size; },
    get markerCount() { return markers.size; }
  };
};

// Adds to one key and gives a new key its expiry.
const ADD = `local count = redis.call('INCRBY', KEYS[1], ARGV[1])
if redis.call('TTL', KEYS[1]) < 0 then redis.call('EXPIRE', KEYS[1], ARGV[2]) end
return count`;

// Takes one from every key only when none is at its limit (a limit below 0 is
// not checked): 0 when taken, otherwise the 1-based place of the full key.
// ARGV holds every key's limit, then every key's expiry.
const TAKE_WITHIN = `for i, key in ipairs(KEYS) do
  local limit = tonumber(ARGV[i])
  if limit >= 0 and tonumber(redis.call('GET', key) or '0') >= limit then return i end
end
for i, key in ipairs(KEYS) do
  redis.call('INCR', key)
  if redis.call('TTL', key) < 0 then redis.call('EXPIRE', key, ARGV[#KEYS + i]) end
end
return 0`;

// Takes one from KEYS[1] without going below 0, keeping its expiry. With a
// second key, does so only the first time that key is set: 1 when given back,
// 0 when the count was already 0, -1 when the second key was already set.
const GIVE_BACK = `if #KEYS > 1 and not redis.call('SET', KEYS[2], '1', 'NX', 'EX', ARGV[1]) then return -1 end
if tonumber(redis.call('GET', KEYS[1]) or '0') <= 0 then return 0 end
redis.call('DECR', KEYS[1])
return 1`;

/**
 * Counts in Upstash Redis. Each change is one atomic operation, so concurrent
 * instances never lose a count and a failure leaves every count as it was.
 */
export const createRedisRestCounterStore = (options) => {
  const send = createRedisRest(options);
  const integer = value => {
    if (!Number.isSafeInteger(value)) throw new RedisUnavailableError('The counter store answered without a count.');
    return value;
  };
  return {
    shared: true,
    async add(key, amount, ttlSeconds) {
      return integer(await send(['EVAL', ADD, '1', key, String(amount), String(ttlSeconds)]));
    },
    async takeWithin(keys, limits, ttls) {
      return integer(await send(['EVAL', TAKE_WITHIN, String(keys.length), ...keys, ...limits.map(String), ...ttls.map(String)]));
    },
    async giveBack(key, onceKey, onceTtlSeconds) {
      const keys = onceKey ? [key, onceKey] : [key];
      return integer(await send(['EVAL', GIVE_BACK, String(keys.length), ...keys, String(onceTtlSeconds ?? 0)]));
    }
  };
};

/** The shared counter store named in the environment, or null. */
export const readCounterStore = (env, options = {}) => {
  const access = readRedisAccess(env);
  return access && createRedisRestCounterStore({ ...access, ...options });
};

/**
 * One visitor's key. An IPv6 visitor is one /64 network, which a single
 * connection usually owns, so cycling addresses inside it earns nothing. The
 * address is hashed so the store never holds it.
 */
export const visitorKey = (address) => {
  const raw = String(address || 'unknown').trim().toLowerCase().replace(/^::ffff:(?=\d+\.)/, '');
  let visitor = raw;
  if (raw.includes(':')) {
    const [head, tail = ''] = raw.split('::');
    const left = head ? head.split(':') : [];
    const right = raw.includes('::') && tail ? tail.split(':') : [];
    const groups = raw.includes('::') ? [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right] : left;
    visitor = `${groups.slice(0, 4).map(group => group.replace(/^0+(?=.)/, '')).join(':')}::/64`;
  }
  return createHash('sha256').update(`babel-visitor-v1:${visitor}`).digest('hex').slice(0, 32);
};

const refusal = (status, code, message) => ({ ok: false, status, body: { error: { code, message } } });

/**
 * Limits a request against the allowances. `perVisitorPerDay`, `totalPerDay`
 * and `totalPerMonth` count parses (starts and long requests);
 * `perVisitorPerMinute` counts every request, ticket checks included. A limit
 * of Infinity is not counted.
 */
export const createParseAllowance = ({
  store, perVisitorPerDay, totalPerDay = Infinity, perVisitorPerMinute = Infinity,
  perNetworkPerDay = Infinity, totalPerMonth = Infinity, now = Date.now
}) => {
  const day = (at = now()) => Math.floor(at / DAY_MS);
  const monthKey = (at = now()) => `babel:parses:month:${new Date(at).toISOString().slice(0, 7)}`;
  const counted = limit => Number.isFinite(limit);
  const unavailable = () => refusal(503, 'LIMITS_UNAVAILABLE', 'Babel cannot start a parse right now. Please try again in a few minutes.');

  return {
    /** Every request: the per-minute limit. A store failure lets the request through; a check spends nothing. */
    async admitRequest(address, limit = perVisitorPerMinute) {
      if (!counted(limit)) return { ok: true };
      try {
        const count = await store.add(`babel:minute:${Math.floor(now() / MINUTE_MS)}:${visitorKey(address)}`, 1, MINUTE_KEY_SECONDS);
        if (count > limit) return refusal(429, 'RATE_LIMITED', 'Too many parse requests. Please retry shortly.');
      } catch (error) {
        if (!(error instanceof RedisUnavailableError)) throw error;
      }
      return { ok: true };
    },

    /**
     * Charge browser, site and network together. The network counts starts,
     * including clients without a cookie, even when a failed parse refunds
     * the student. Refused requests spend nothing.
     */
    async admitParse(address, browser) {
      const today = day();
      const network = visitorKey(address);
      // In the order a full one is reported: a used-up month outlasts a used-up day.
      const counts = [
        { key: `babel:parses:${today}:${browser ?? network}`, limit: perVisitorPerDay, ttl: DAY_KEY_SECONDS,
          refused: ['RATE_LIMITED_DAILY', `You have used today's ${perVisitorPerDay} parses. Your Tree Bank keeps them; please come back tomorrow.`] },
        counted(totalPerMonth) && { key: monthKey(), limit: totalPerMonth, ttl: MONTH_KEY_SECONDS,
          refused: ['MONTHLY_CAPACITY_REACHED', 'Babel has made all the parses it can this month. Please come back next month.'] },
        { key: `babel:parses:${today}:all`, limit: totalPerDay, ttl: DAY_KEY_SECONDS,
          refused: ['DAILY_CAPACITY_REACHED', 'Babel has made all the parses it can today. Please come back tomorrow.'] },
        counted(perNetworkPerDay) && { key: `babel:network:${today}:${network}`, limit: perNetworkPerDay, ttl: DAY_KEY_SECONDS,
          refused: ['NETWORK_CAPACITY_REACHED', 'This network has used its daily allowance. Please come back tomorrow.'] }
      ].filter(Boolean);
      let full;
      try {
        full = await store.takeWithin(counts.map(({ key }) => key), counts.map(({ limit }) => (counted(limit) ? limit : -1)), counts.map(({ ttl }) => ttl));
      } catch (error) {
        if (!(error instanceof RedisUnavailableError)) throw error;
        return unavailable();
      }
      if (full === 0) return { ok: true };
      return counts[full - 1] ? refusal(429, ...counts[full - 1].refused) : unavailable();
    },

    /**
     * A failed parse: gives back one of the visitor's parses for today, never
     * below 0, and leaves the site totals alone. `onceKey` (a ticket) gives
     * back at most once, however often its failure is checked. Never throws,
     * so a failure response is always sent as it was: 'refunded', 'none'
     * (nothing to give back), 'already' (the once-key gave one back) or
     * 'unavailable' (the store failed; the caller logs it).
     *
     * Use the signed ticket's day and browser when present, even if a phone
     * switches networks or checks after midnight.
     */
    async refundParse(address, { onceKey, browser, startedAt, unpaid = false } = {}) {
      const key = `babel:parses:${day(startedAt)}:${browser ?? visitorKey(address)}`;
      const marker = onceKey ? `babel:refunded:${createHash('sha256').update(String(onceKey)).digest('hex')}` : undefined;
      let given;
      try {
        given = await store.giveBack(key, marker, REFUND_MARKER_SECONDS);
        if (unpaid) {
          await store.giveBack(`babel:parses:${day(startedAt)}:all`);
          if (counted(totalPerMonth)) await store.giveBack(monthKey(startedAt));
          if (counted(perNetworkPerDay)) await store.giveBack(`babel:network:${day(startedAt)}:${visitorKey(address)}`);
        }
      } catch {
        return 'unavailable';
      }
      return given === 1 ? 'refunded' : given === -1 ? 'already' : given === 0 ? 'none' : 'unavailable';
    }
  };
};

// A limit of 0 closes Babel to new parses; an unset or unreadable one is ignored.
const toLimit = (value, fallback) => (/^\d+$/.test(String(value ?? '').trim()) ? Number(value) : fallback);

/**
 * The allowances a server applies. A deployed server defaults to public
 * Babel's; a local runtime, which serves Francis's internal app, keeps the
 * earlier loose per-visitor count and no site-wide one.
 */
export const readParseAllowanceLimits = (env, { deployed }) => {
  const totalPerDay = toLimit(env.BABEL_PARSE_DAILY_LIMIT_TOTAL, deployed ? PUBLIC_PARSES_PER_DAY : Infinity);
  return {
    perVisitorPerDay: toLimit(env.BABEL_PARSE_DAILY_LIMIT_PER_IP, deployed ? PUBLIC_PARSES_PER_VISITOR_PER_DAY : 1200),
    // A classroom may put many browsers behind one university address, so by
    // default a network may use the whole site's day: the per-browser cap is the
    // abuse control, and the site-wide count still bounds spend.
    perNetworkPerDay: toLimit(env.BABEL_PARSE_DAILY_LIMIT_PER_NETWORK, totalPerDay),
    totalPerDay,
    totalPerMonth: toLimit(env.BABEL_PARSE_MONTHLY_LIMIT_TOTAL, deployed ? PUBLIC_PARSES_PER_MONTH : Infinity),
    perVisitorPerMinute: toLimit(env.BABEL_PARSE_RATE_LIMIT_PER_MINUTE, 30)
  };
};
