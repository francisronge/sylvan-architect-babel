/** The events of one streamed Anthropic message whose text arrives in two pieces. */
export const anthropicEvents = (text, { model = 'claude-opus-5-6', stopReason = 'end_turn' } = {}) => [
  { type: 'message_start', message: { id: 'msg_test', type: 'message', role: 'assistant', model, content: [], stop_reason: null, usage: { input_tokens: 11, output_tokens: 1 } } },
  { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } },
  { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'c2ln' } },
  { type: 'content_block_stop', index: 0 },
  { type: 'ping' },
  { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } },
  ...[text.slice(0, text.length >> 1), text.slice(text.length >> 1)].map(piece => ({ type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: piece } })),
  { type: 'content_block_stop', index: 1 },
  { type: 'message_delta', delta: { stop_reason: stopReason, stop_sequence: null }, usage: { output_tokens: 22 } },
  { type: 'message_stop' }
];

export const anthropicError = [{ type: 'error', error: { type: 'overloaded_error', message: 'Scripted overload' } }];
