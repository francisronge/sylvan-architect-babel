import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { readParseTicket } from './babelParser/parseTicket.js';
import { visitorKey } from './parseAllowance.js';

const COOKIE = '__Secure-babel-allowance';
const DAY_MS = 86_400_000;
// Friends in one room may all submit their first sentence together.
const ISSUES_PER_NETWORK_PER_MINUTE = 60;

// A temporary first-party cookie separates browsers on the same campus Wi-Fi.
// Like a ticket it is signed server-side. The day is part of the signature so
// the server retires it at midnight UTC even if the browser keeps a stale copy.
const sign = (key, day, id) => createHmac('sha256', key)
  .update(`babel-browser-allowance-v1:${day}:${id}`).digest('base64url');

function browserCounter(key, day, cookies) {
  const part = cookies?.split(';').map(value => value.trim()).find(value => value.startsWith(COOKIE + '='));
  const match = part?.slice(COOKIE.length + 1).match(/^([a-f0-9]{32})\.([A-Za-z0-9_-]{43})$/);
  if (!match || !timingSafeEqual(Buffer.from(match[2]), Buffer.from(sign(key, day, match[1])))) return;
  return visitorKey('browser-' + match[1]);
}

// A valid ticket gets its own polling budget and always refunds its original
// counter. Unknown or invalid tickets continue to share the network throttle.
export function parseVisitor(req, address, publicOnly, now = Date.now()) {
  const key = String(process.env.OPENAI_API_KEY || '').trim();
  if (req.body?.ticket !== undefined) {
    const ticket = readParseTicket(key, req.body.ticket);
    if (ticket) return { rateKey: 'check-' + ticket.runId, browser: ticket.browser, startedAt: ticket.startedAt };
    return { rateKey: address };
  }
  if (!key || !publicOnly) return { rateKey: address };
  const day = Math.floor(now / DAY_MS);
  const browser = browserCounter(key, day, req.headers.cookie);
  if (browser) return { rateKey: 'browser-' + browser, browser };
  if (req.headers['x-babel-allowance'] !== 'browser' || req.body?.start !== true) return { rateKey: address };

  const id = randomBytes(16).toString('hex');
  const seconds = Math.ceil(((day + 1) * DAY_MS - now) / 1000);
  return {
    rateKey: 'issue-' + visitorKey(address),
    minuteLimit: ISSUES_PER_NETWORK_PER_MINUTE,
    cookie: `${COOKIE}=${id}.${sign(key, day, id)}; Max-Age=${seconds}; Path=/api/parse; Secure; HttpOnly; SameSite=Strict`
  };
}

// A first visit may need one extra round trip. No parse has started yet.
// The browser asks only once, so blocking cookies falls back to the IP limit.
export function issueAllowance(res, cookie) {
  res.setHeader('Set-Cookie', cookie);
  res.setHeader('X-Babel-Allowance', 'issued');
  return res.status(204).end();
}
