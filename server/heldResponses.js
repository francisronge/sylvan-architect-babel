import { gunzipSync, gzipSync } from 'node:zlib';

import { PARSE_TICKET_LIFETIME_MS } from './babelParser/parseTicket.js';
import { createRedisRest, readRedisAccess } from './redisRest.js';

/**
 * Finished answers waiting for their browser to collect them, kept as long as
 * a ticket can ask. A key is a random name that only the signed ticket carries.
 * The hosted function's instances share no memory, so there an answer waits in
 * the shared store; one Express process keeps it in its own.
 */
const HELD_SECONDS = Math.ceil(PARSE_TICKET_LIFETIME_MS / 1000);
const keyOf = (id) => `babel:answer:${id}`;

export const createMemoryHeldResponses = ({ maxAnswers = 200 } = {}) => {
  const answers = new Map();
  return {
    async put(id, answer) {
      if (answers.size >= maxAnswers) answers.delete(answers.keys().next().value);
      answers.set(id, answer);
    },
    async get(id) { return answers.get(id) ?? null; }
  };
};

export const createRedisHeldResponses = (options) => {
  const send = createRedisRest({ timeoutMs: 10_000, ...options });
  return {
    async put(id, answer) {
      const command = ['SET', keyOf(id), gzipSync(JSON.stringify(answer)).toString('base64'), 'EX', String(HELD_SECONDS)];
      // The answer is paid for, so one lost reply does not lose it.
      await send(command).catch(() => send(command));
    },
    async get(id) {
      const packed = await send(['GET', keyOf(id)]);
      return packed ? JSON.parse(gunzipSync(Buffer.from(packed, 'base64')).toString('utf8')) : null;
    }
  };
};

export const readHeldResponses = (env) => {
  const access = readRedisAccess(env);
  return access ? createRedisHeldResponses(access) : createMemoryHeldResponses();
};
