import type { GenerationError } from '../../services/generationState';
import { MAX_SENTENCE_LENGTH } from '../../server/sentenceLength.js';

/**
 * Which failure screen a failed parse shows, and what it says. Public Babel's
 * failure screens (Francis, 5 Nov 2026: "let's tell the users what the problem
 * could have been, maybe if they got unlucky"; "They should be able to retry")
 * are one layout with a tree in a different state for each kind of failure:
 *
 * - broken: the model wrote an analysis Babel cannot use. Another try usually
 *   works, so it offers one.
 * - noAnswer: no answer came back (timeout, busy, dropped connection). It
 *   offers another try too.
 * - visitorLimit / siteLimit: today's parses are used up, for this visitor or
 *   for everyone, or the month's are. Trying again cannot work until the limit
 *   resets, so it offers the Library instead.
 * - sentence: Babel would not send the sentence. It offers editing it.
 *
 * It reads only Babel's own error code and failure class, which production
 * error bodies keep; it never shows provider text. No screen names a model
 * while a tree is growing (Francis, 22 Dec 2026: "i want magic"); the saved
 * book does.
 */
export type FailureKind = 'broken' | 'noAnswer' | 'visitorLimit' | 'siteLimit' | 'sentence';
export type FailureAction = 'retry' | 'edit' | 'treeBank';

export interface FailureCopy {
  kind: FailureKind;
  headline: string;
  explanation: string;
  actions: readonly FailureAction[];
}

const BROKEN_CODES = new Set(['BAD_MODEL_RESPONSE', 'INCOMPLETE_GENERATION', 'PARSE_FAILED', 'INSPECTION_LIMIT']);
const MODEL_OUTPUT_CLASSES = new Set([
  'transport_serialization', 'incomplete_generation', 'contract_misunderstanding', 'linguistic_failure', 'deterministic_engine_failure'
]);

// One plain line for every way the model's analysis can be unusable (words
// missing or out of order, output cut off or malformed, pieces that do not fit):
// a student needs to know that retrying helps, not which rule caught it
// (Francis, 5 Nov 2026).
const BROKEN_EXPLANATION = "The analysis didn’t hold together, so Babel can’t draw it. The same sentence usually works on another try.";

const sentenceExplanation = (error: GenerationError) => {
  const ruleId = error.failure?.ruleId;
  if (ruleId === 'REQUEST_SENTENCE_LENGTH') return `It’s longer than ${MAX_SENTENCE_LENGTH} characters. Shorten it and try again.`;
  if (ruleId === 'REQUEST_SENTENCE_REQUIRED') return 'Type a sentence first.';
  return 'Check the sentence and try again.';
};

export const describeFailure = (error: GenerationError): FailureCopy => {
  const code = error.code ?? '';
  if (code === 'NETWORK_CAPACITY_REACHED') {
    return { kind: 'siteLimit', headline: 'This network has reached its daily limit.',
      explanation: 'You can still use the Library. Try a new sentence tomorrow.', actions: ['treeBank'] };
  }
  if (code === 'RATE_LIMITED_DAILY') {
    return { kind: 'visitorLimit', headline: "That’s all your trees for today.",
      explanation: "They’re saved in the Library. You can grow more tomorrow.", actions: ['treeBank'] };
  }
  // Only Babel's own daily limit means tomorrow. A provider's 429 (PROVIDER_QUOTA)
  // is usually throttling that a short wait clears, so it reads as no answer.
  if (code === 'DAILY_CAPACITY_REACHED') {
    return { kind: 'siteLimit', headline: 'Babel has grown all its trees for today.',
      explanation: 'It makes a set number each day. Come back tomorrow; the Library is still open.', actions: ['treeBank'] };
  }
  if (code === 'MONTHLY_CAPACITY_REACHED') {
    return { kind: 'siteLimit', headline: 'Babel has grown all its trees this month.',
      explanation: 'It makes a set number each month. Come back on the first; the Library is still open.', actions: ['treeBank'] };
  }
  // Babel's own check of the request names a REQUEST_ rule; a provider refusing
  // Babel's request is not the visitor's sentence, so it reads as no answer.
  if (code === 'INVALID_REQUEST' && error.failure?.ruleId?.startsWith('REQUEST_')) {
    return { kind: 'sentence', headline: "Babel couldn’t send this sentence.", explanation: sentenceExplanation(error), actions: ['edit'] };
  }
  if (code !== 'INVALID_REQUEST' && (BROKEN_CODES.has(code) || (error.failure && MODEL_OUTPUT_CLASSES.has(error.failure.class)))) {
    return { kind: 'broken', headline: 'This tree came out broken.', explanation: BROKEN_EXPLANATION, actions: ['retry', 'edit'] };
  }
  if (code === 'PROVIDER_TIMEOUT' || code === 'PROVIDER_DEADLINE_EXCEEDED') {
    return { kind: 'noAnswer', headline: 'No answer came back.',
      explanation: 'Babel took too long this time. Try again; most sentences take about a minute.', actions: ['retry', 'edit'] };
  }
  return { kind: 'noAnswer', headline: 'No answer came back.',
    explanation: 'Babel may be busy, or the connection dropped. Wait a minute and try again.', actions: ['retry', 'edit'] };
};

export const FAILURE_ACTION_LABELS: Record<FailureAction, string> = {
  retry: 'Try again',
  edit: 'Edit sentence',
  treeBank: 'Open the Library'
};
