import { delayWithAbort, fetchProvider, mutableProviderError, readResponseText, withTimeout } from './providerTransport.js';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { OPENAI_BACKGROUND_POLL_INTERVAL_MS } from './routeConfig.js';
import { drainSseEvents, sseEventData } from './sseEvents.js';

/** A file-name piece; `dots` keeps periods, as in model names and response ids. */
const fileNamePart = (value, fallback, { dots = true } = {}) =>
  String(value || fallback).replace(dots ? /[^a-z0-9._-]+/gi : /[^a-z0-9_-]+/gi, '-').toLowerCase();

/**
 * Writes a timestamped debug file outside production and returns its path, or
 * null. Debug payloads hold user sentences and raw model output, so only the
 * owner may read them. A failed write never fails the parse.
 */
const writePrivateDebugFile = (nameParts, extension, contents) => {
  if (process.env.NODE_ENV === 'production') return null;
  try {
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const dir = path.resolve(process.cwd(), '.artifacts', 'debug-model-payloads');
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const file = path.join(dir, `${[timestamp, ...nameParts].join('-')}.${extension}`);
    fs.writeFileSync(file, contents, { encoding: 'utf8', mode: 0o600 });
    return file;
  } catch {
    return null;
  }
};

export const writeDebugModelPayload = ({ stage = 'unknown', model = 'unknown', sentence = '', rawText = '' }) =>
  writePrivateDebugFile([fileNamePart(stage, 'unknown', { dots: false }), fileNamePart(model, 'unknown')], 'txt', [
    `sentence: ${sentence}`,
    `model: ${model}`,
    `stage: ${stage}`,
    '',
    String(rawText || '')
  ].join('\n'));

/** A provider's non-2xx answer, keeping its status and body for classification and failure records. */
const providerHttpError = (message, response, payload, fields = {}) =>
  Object.assign(new Error(message), { status: response.status, ...fields, responseBody: payload.text });

const providerErrorMessage = (payload, fallback) => String(payload.json?.error?.message || payload.text || fallback);

const OPENAI_RESPONSE_PENDING_STATUSES = new Set(['queued', 'in_progress']);

const fetchOpenAIResponseJson = async ({ apiKey, responseId, abortSignal }) => {
  const response = await fetchProvider(`https://api.openai.com/v1/responses/${encodeURIComponent(responseId)}`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${apiKey}`
    },
    signal: abortSignal
  });
  const payload = await readResponseText(response, abortSignal);
  if (!response.ok) {
    throw providerHttpError(providerErrorMessage(payload, `OpenAI response polling failed (${response.status})`),
      response, payload, { code: payload.json?.error?.code });
  }
  return payload;
};

const cancelOpenAIBackgroundResponse = async ({ apiKey, responseId }) => {
  const normalizedResponseId = String(responseId || '').trim();
  if (!normalizedResponseId) return false;
  try {
    return await withTimeout(async (abortSignal) => {
      const response = await fetchProvider(
        `https://api.openai.com/v1/responses/${encodeURIComponent(normalizedResponseId)}/cancel`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json'
          },
          signal: abortSignal
        }
      );
      await response.body?.cancel();
      return response.ok;
    }, 5000, 'OpenAI background cancellation');
  } catch {
    return false;
  }
};

const writeOpenAIDebugResponseState = ({ model, responseId, stage, payload }) => writePrivateDebugFile(
  ['openai', fileNamePart(stage, 'state', { dots: false }), fileNamePart(model, 'unknown'), fileNamePart(responseId, 'no-id')],
  'json', `${JSON.stringify(payload, null, 2)}\n`);

const waitForOpenAIResponseCompletion = async ({
  apiKey,
  initialPayload,
  pollIntervalMs,
  model,
  abortSignal
}) => {
  let payload = initialPayload;
  let json = payload.json;
  const responseId = String(json?.id || '').trim();
  if (!responseId) return payload;
  writeOpenAIDebugResponseState({ model, responseId, stage: 'created', payload: json });

  while (OPENAI_RESPONSE_PENDING_STATUSES.has(String(json?.status || '').toLowerCase())) {
    await delayWithAbort(pollIntervalMs, abortSignal);
    payload = await fetchOpenAIResponseJson({ apiKey, responseId, abortSignal });
    json = payload.json;
    writeOpenAIDebugResponseState({ model, responseId, stage: 'polled', payload: json });
  }
  return payload;
};

const extractOpenAIOutputText = (payloadJson) => String(payloadJson?.output_text || '')
  || (Array.isArray(payloadJson?.output)
    ? payloadJson.output
      .flatMap((item) => Array.isArray(item?.content) ? item.content : [])
      .filter((part) => part?.type === 'output_text')
      .map((part) => String(part.text || ''))
      .join('')
    : '');

export const buildOpenAIRequestBody = ({
  model,
  contents,
  systemInstruction,
  maxOutputTokens,
  reasoningEffort,
  background
}) => ({
  model,
  instructions: systemInstruction,
  input: contents,
  reasoning: { effort: reasoningEffort },
  ...(background ? { background: true, store: true } : {}),
  max_output_tokens: maxOutputTokens
});

export const generateOpenAIStructuredContent = async ({
  apiKey,
  model,
  contents,
  systemInstruction,
  maxOutputTokens,
  reasoningEffort,
  background,
  pollIntervalMs = OPENAI_BACKGROUND_POLL_INTERVAL_MS,
  abortSignal
}) => {
  const response = await fetchProvider('https://api.openai.com/v1/responses', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(buildOpenAIRequestBody({
      model,
      contents,
      systemInstruction,
      maxOutputTokens,
      reasoningEffort,
      background
    })),
    signal: abortSignal
  });

  const payload = await readResponseText(response, abortSignal);
  if (!response.ok) {
    throw providerHttpError(providerErrorMessage(payload, `OpenAI request failed (${response.status})`),
      response, payload, { code: payload.json?.error?.code });
  }

  const backgroundResponseId = background ? String(payload.json?.id || '').trim() : '';
  if (background) {
    try {
      const completedPayload = await waitForOpenAIResponseCompletion({
        apiKey,
        initialPayload: payload,
        pollIntervalMs,
        model,
        abortSignal
      });
      payload.text = completedPayload.text;
      payload.json = completedPayload.json;
    } catch (error) {
      // Best-effort and unawaited so cancellation never delays or replaces the original failure.
      void cancelOpenAIBackgroundResponse({ apiKey, responseId: backgroundResponseId });
      // Polling failure belongs to this response, never to a replacement creation.
      const providerError = mutableProviderError(error);
      if (backgroundResponseId) providerError.providerResponseId = backgroundResponseId;
      throw providerError;
    }
  }

  return openAITerminalGeneration(payload);
};

/** A finished response's generation; a failed or cancelled response is a completed stop failure. */
const openAITerminalGeneration = (payload) => {
  if (payload.json?.status === 'failed' || payload.json?.status === 'cancelled') {
    const errorMessage = String(payload.json?.error?.message || `OpenAI response ${payload.json.status}.`);
    const error = new Error(errorMessage);
    error.status = 502;
    error.code = payload.json?.error?.code;
    error.responseBody = payload.text;
    error.completedStopState = true;
    error.finishReason = String(payload.json.status).toUpperCase();
    throw error;
  }
  return responsesGeneration(payload);
};

const openAIBackgroundState = (payload) => (
  OPENAI_RESPONSE_PENDING_STATUSES.has(String(payload.json?.status || '').toLowerCase())
    ? { pending: true }
    : { pending: false, generation: openAITerminalGeneration(payload) }
);

/**
 * Creates the same background response generateOpenAIStructuredContent
 * creates, and returns without waiting for it: its id, and its generation if
 * it is already finished. A parse ticket carries the id between requests.
 */
export const startOpenAIBackgroundResponse = async ({
  apiKey, model, contents, systemInstruction, maxOutputTokens, reasoningEffort, abortSignal
}) => {
  const response = await fetchProvider('https://api.openai.com/v1/responses', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(buildOpenAIRequestBody({
      model, contents, systemInstruction, maxOutputTokens, reasoningEffort, background: true
    })),
    signal: abortSignal
  });
  const payload = await readResponseText(response, abortSignal);
  if (!response.ok) {
    throw providerHttpError(providerErrorMessage(payload, `OpenAI request failed (${response.status})`),
      response, payload, { code: payload.json?.error?.code });
  }
  const responseId = String(payload.json?.id || '').trim();
  if (!responseId) {
    throw Object.assign(new Error('OpenAI returned a background response without an id.'), {
      status: 502, responseBody: payload.text
    });
  }
  writeOpenAIDebugResponseState({ model, responseId, stage: 'created', payload: payload.json });
  return { responseId, ...openAIBackgroundState(payload) };
};

/** One look at a background response: still pending, or its finished generation. */
export const readOpenAIBackgroundResponse = async ({ apiKey, responseId, model, abortSignal }) => {
  const payload = await fetchOpenAIResponseJson({ apiKey, responseId, abortSignal });
  writeOpenAIDebugResponseState({ model, responseId, stage: 'polled', payload: payload.json });
  return openAIBackgroundState(payload);
};

export { cancelOpenAIBackgroundResponse };

const responsesGeneration = (payload) => {
  const outputText = extractOpenAIOutputText(payload.json);
  const responseStatus = String(payload.json?.status || 'unknown').toLowerCase();
  const incompleteReason = String(payload.json?.incomplete_details?.reason || '').trim();
  const finishReason = responseStatus === 'incomplete'
    ? `INCOMPLETE_${incompleteReason || 'UNKNOWN'}`
    : responseStatus;

  return {
    text: outputText,
    rawProviderResponse: payload.text,
    returnedModel: payload.json?.model,
    status: responseStatus,
    candidates: [{ finishReason: finishReason.toUpperCase() }],
    usageMetadata: {
      inputTokenCount: payload.json?.usage?.input_tokens,
      outputTokenCount: payload.json?.usage?.output_tokens,
      totalTokenCount: payload.json?.usage?.total_tokens,
      reasoningTokenCount: payload.json?.usage?.output_tokens_details?.reasoning_tokens
    }
  };
};

export const buildAnthropicRequestBody = ({
  model,
  contents,
  systemInstruction,
  maxOutputTokens,
  effort,
  thinking,
  stream
}) => ({
  model,
  system: systemInstruction,
  messages: [{ role: 'user', content: contents }],
  ...(thinking ? { thinking } : {}),
  output_config: { effort },
  max_tokens: maxOutputTokens,
  ...(stream ? { stream: true } : {})
});

const requestAnthropic = async ({ apiKey, abortSignal, ...request }) => {
  const response = await fetchProvider('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(buildAnthropicRequestBody(request)),
    signal: abortSignal
  });
  if (response.ok) return response;
  const payload = await readResponseText(response, abortSignal);
  throw providerHttpError(providerErrorMessage(payload, `Anthropic request failed (${response.status})`), response, payload);
};

const anthropicGeneration = (payload) => {
  const outputText = Array.isArray(payload.json?.content)
    ? payload.json.content
      .filter((part) => part?.type === 'text')
      .map((part) => String(part.text || ''))
      .join('')
    : '';

  return {
    text: outputText,
    rawProviderResponse: payload.text,
    returnedModel: payload.json?.model,
    status: String(payload.json?.stop_reason || 'UNKNOWN').toUpperCase(),
    candidates: [{ finishReason: String(payload.json?.stop_reason || 'UNKNOWN').toUpperCase() }],
    usageMetadata: {
      inputTokenCount: payload.json?.usage?.input_tokens,
      outputTokenCount: payload.json?.usage?.output_tokens,
      reasoningTokenCount: payload.json?.usage?.output_tokens_details?.thinking_tokens,
      totalTokenCount: (
        Number(payload.json?.usage?.input_tokens || 0) +
        Number(payload.json?.usage?.output_tokens || 0)
      ) || undefined
    }
  };
};

export const generateAnthropicStructuredContent = async (options) =>
  anthropicGeneration(await readResponseText(await requestAnthropic(options), options.abortSignal));

/** Reads a streamed message into the body one unstreamed response would have carried. */
const readAnthropicStream = async (response) => {
  let message = null;
  let stopped = false;
  const accept = (block) => {
    const data = sseEventData(block);
    if (!data) return;
    const event = JSON.parse(data);
    if (event.type === 'message_start') message = { ...event.message, content: [] };
    else if (event.type === 'content_block_start') message.content[event.index] = { ...event.content_block };
    else if (event.type === 'content_block_delta') {
      const { type: _type, ...pieces } = event.delta;
      const content = message.content[event.index];
      for (const [field, piece] of Object.entries(pieces)) {
        if (typeof piece === 'string') content[field] = (content[field] ?? '') + piece;
      }
    } else if (event.type === 'message_delta') {
      Object.assign(message, event.delta, { usage: { ...message.usage, ...event.usage } });
    } else if (event.type === 'message_stop') stopped = true;
    else if (event.type === 'error') {
      throw Object.assign(new Error(`Anthropic stopped writing: ${event.error?.type || 'error'}.`), { status: 502 });
    }
  };
  const decoder = new TextDecoder();
  let buffer = '';
  for await (const chunk of response.body) buffer = drainSseEvents(buffer + decoder.decode(chunk, { stream: true }), accept);
  if (!stopped) throw Object.assign(new Error('Anthropic closed the connection before the answer was finished.'), { status: 502 });
  return anthropicGeneration({ text: JSON.stringify(message), json: message });
};

/**
 * Anthropic writes only while its connection is open, unlike OpenAI's
 * background responses. This returns once Anthropic has accepted the request,
 * then keeps reading: `keepAlive` holds the host's instance until the finished
 * answer, or how it failed, is in `held` for a check to collect.
 */
export const startAnthropicHeldResponse = async ({ abortSignal, deadlineAt, held, keepAlive, ...request }) => {
  const responseId = `held_${randomUUID()}`;
  const writing = new AbortController();
  const giveUp = () => writing.abort(abortSignal.reason);
  abortSignal?.throwIfAborted();
  abortSignal?.addEventListener('abort', giveUp, { once: true });
  let response;
  try {
    response = await requestAnthropic({ ...request, stream: true, abortSignal: writing.signal });
  } finally {
    // From here the parse no longer depends on the visitor staying connected.
    abortSignal?.removeEventListener('abort', giveUp);
  }
  const finish = async () => {
    const timeout = Object.assign(new Error('The background generation timed out.'), { code: 'PROVIDER_TIMEOUT' });
    const timer = setTimeout(() => writing.abort(timeout), Math.max(0, deadlineAt - Date.now()));
    let outcome;
    try {
      outcome = { generation: await readAnthropicStream(response) };
    } catch (error) {
      const { message, code, status } = writing.signal.aborted ? timeout : error;
      outcome = { failure: { message, ...(typeof code === 'string' ? { code } : {}), status: status ?? 502 } };
    } finally {
      clearTimeout(timer);
    }
    await held.put(responseId, outcome);
  };
  const finished = finish().then(() => true, error => {
    console.error('[api/parse] could not keep a finished answer:', error?.message || 'error');
    return false;
  });
  keepAlive(finished);
  return { pending: true, responseId, finished };
};

/** One look at a held answer. An answer not there yet is still being written. */
export const readAnthropicHeldResponse = async ({ responseId, held }) => {
  const outcome = await held.get(responseId);
  if (!outcome) return { pending: true };
  if (outcome.failure) throw Object.assign(new Error(outcome.failure.message), outcome.failure, { generationEnded: true });
  return { pending: false, generation: outcome.generation };
};

export const buildKimiRequestBody = ({ model, contents, systemInstruction, maxOutputTokens, reasoningEffort }) => ({
  model,
  messages: [
    { role: 'system', content: systemInstruction },
    { role: 'user', content: contents }
  ],
  reasoning_effort: reasoningEffort,
  max_completion_tokens: maxOutputTokens
});

export const buildGrokRequestBody = ({ model, contents, systemInstruction, maxOutputTokens, reasoningEffort }) => ({
  model,
  input: [
    { role: 'system', content: systemInstruction },
    { role: 'user', content: contents }
  ],
  reasoning: { effort: reasoningEffort },
  max_output_tokens: maxOutputTokens,
  store: false
});

const requestProviderJson = async (url, apiKey, body, abortSignal, provider) => {
  const response = await fetchProvider(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: abortSignal
  });
  const payload = await readResponseText(response, abortSignal);
  if (!response.ok) throw providerHttpError(`${provider} request failed (${response.status}).`, response, payload);
  return payload;
};

export const generateKimiStructuredContent = async (options) => {
  const payload = await requestProviderJson(
    'https://api.moonshot.ai/v1/chat/completions', options.apiKey,
    buildKimiRequestBody(options), options.abortSignal, 'Kimi'
  );
  const choice = payload.json?.choices?.[0];
  return {
    text: typeof choice?.message?.content === 'string' ? choice.message.content : '',
    rawProviderResponse: payload.text,
    returnedModel: payload.json?.model,
    status: String(choice?.finish_reason || 'UNKNOWN').toUpperCase(),
    candidates: [{ finishReason: String(choice?.finish_reason || 'UNKNOWN').toUpperCase() }],
    usageMetadata: {
      inputTokenCount: payload.json?.usage?.prompt_tokens,
      outputTokenCount: payload.json?.usage?.completion_tokens,
      totalTokenCount: payload.json?.usage?.total_tokens,
      reasoningTokenCount: payload.json?.usage?.completion_tokens_details?.reasoning_tokens
    }
  };
};

export const generateGrokStructuredContent = async (options) => {
  const payload = await requestProviderJson(
    'https://api.x.ai/v1/responses', options.apiKey,
    buildGrokRequestBody(options), options.abortSignal, 'xAI'
  );
  return responsesGeneration(payload);
};
