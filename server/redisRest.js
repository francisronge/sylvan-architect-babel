export class RedisUnavailableError extends Error {}

/**
 * Sends commands to Upstash Redis through its REST API and answers their
 * results. Any failure to get one is a RedisUnavailableError.
 */
export const createRedisRest = ({ url, token, fetchImpl = globalThis.fetch, timeoutMs = 3000 }) => async (command) => {
  let response;
  try {
    response = await fetchImpl(String(url).replace(/\/+$/, ''), {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(command),
      signal: AbortSignal.timeout(timeoutMs)
    });
  } catch (error) {
    throw new RedisUnavailableError(`The counter store did not answer: ${error?.name || 'error'}.`);
  }
  if (!response.ok) throw new RedisUnavailableError(`The counter store answered HTTP ${response.status}.`);
  try {
    return (await response.json())?.result;
  } catch {
    throw new RedisUnavailableError('The counter store answered without JSON.');
  }
};

/**
 * Where the environment's shared store is, or null. The Vercel marketplace's
 * Upstash integration and Upstash itself name the REST endpoint differently;
 * either pair works.
 */
export const readRedisAccess = (env) => {
  const url = String(env.UPSTASH_REDIS_REST_URL || env.KV_REST_API_URL || '').trim();
  const token = String(env.UPSTASH_REDIS_REST_TOKEN || env.KV_REST_API_TOKEN || '').trim();
  return url && token ? { url, token } : null;
};
