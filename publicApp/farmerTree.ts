import type { ParseBundle } from '../types.ts';
import { assertBundleDisplayable } from '../services/analysisDisplay.ts';
import { PLACEHOLDER_SENTENCE } from '../components/workspace/placeholderSentence.ts';

/**
 * The finished tree of the sentence the empty box shows. Analyze plays it at
 * once and starts no parse, so a newcomer sees Babel work straight away, even
 * when the day's parses are gone. Claude Opus 5.6 wrote it (22 Dec 2026).
 */
export const loadFarmerTree = async (): Promise<ParseBundle> => {
  const response = await fetch('/farmer-tree.json');
  if (!response.ok) throw new Error(`The farmer's tree did not load (${response.status}).`);
  const bundle = await response.json() as ParseBundle;
  assertBundleDisplayable(bundle, PLACEHOLDER_SENTENCE, 'Example');
  return bundle;
};
