import type { ParseBundle, ParseResult, SyntaxNode } from '../types.ts';
import { displayTreeForAnalysis } from '../replay/finalForest.ts';
import { recoverLegacyInputTokens } from './legacyInputTokens.ts';

export interface AnalysisDisplay {
  displayTree: SyntaxNode | null;
  inputTokens: string[] | undefined;
}

/**
 * Everything App derives from the selected analysis while it renders. These
 * values are computed outside every view boundary, so a throw here unmounts the
 * whole workspace.
 */
export const deriveAnalysisDisplay = (bundle: ParseBundle, analysis: ParseResult, sentence: string): AnalysisDisplay => ({
  displayTree: displayTreeForAnalysis(analysis),
  inputTokens: analysis.sentenceCheck?.inputTokens ?? analysis.annotation?.tokens ?? bundle.inputTokens ?? recoverLegacyInputTokens(analysis, sentence)
});

/**
 * A bundle is offered to App only when every analysis it can select yields its
 * display values, so a damaged saved record or response fails its open or
 * generation request instead of App's render. `subject` names the analyses in
 * the error.
 */
export const assertBundleDisplayable = (bundle: ParseBundle, sentence: string, subject = 'Saved analysis'): void => {
  bundle.analyses.forEach((analysis, index) => {
    try {
      deriveAnalysisDisplay(bundle, analysis, sentence);
    } catch (error) {
      throw new Error(`${subject} ${index + 1} cannot be displayed: ${error instanceof Error ? error.message : String(error)}`);
    }
  });
};

/** The model that wrote an analysis, and when it answered, as far as the record says. */
export function originOf(bundle: ParseBundle, index: number): { model?: string; answered?: string } {
  const record = bundle.generationRecord;
  return {
    model: [record?.modelSelection?.label, record?.returnedModel, bundle.modelUsed]
      .find(value => typeof value === 'string' && value.trim())?.trim(),
    answered: [record?.timing?.requestStartedAt, bundle.analyses[index]?.provenance?.timestamp]
      .find(value => value && Number.isFinite(Date.parse(value))),
  };
}
