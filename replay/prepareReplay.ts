import { constructionStages, placeAnnotationMoments, quietStages, withoutQuietMoments } from './annotationMoments.ts';
import type { Placement } from '../services/annotations.ts';
import { buildDerivationReplayPlan } from '../derivationReplayPlan.js';
import type { DerivationStage } from '../types.ts';
import { compileDispatchedRelationRenderPlan, dispatchRelationStagesForPlan } from './relations/renderPlanCompiler.ts';
import { relationMomentOrders } from './relations/anchorRailBands.ts';
import { adaptDerivationStagesForReplay } from './authoredFrames.ts';
import { applyPreFrontingSentenceInitialCasing } from './replayCasing.ts';
import { buildAuthoredRelationLinksForFrames, buildMovementChainIndexCatalogueForFrames, createFrameRelationResolver } from './frameRelations.ts';
import { relationStagesFromFrames } from './relationStages.ts';
import { withRealizationDisplays } from './realizationDisplay.ts';
import { buildPlaybackStepsFromDerivationFrames } from './replayCompiler.ts';
import { buildResolvedLinkTraceIndexMap } from './movementIndices.ts';
import { decoratePlaybackStepsWithTraceIndices } from './movementPresentation.ts';
import { type DerivationReplayPlan, type PlaybackStep } from './types.ts';

export interface ReplayPreparationInput {
  derivationStages?: DerivationStage[];
  sentence: string;
  inputTokens?: string[];
  includePlayback: boolean;
  placements?: Placement[];
  /** Relations drawn nowhere, as `stage:relation`. The structure they build still plays. */
  quiet?: string[];
}

/** Shared by the app worker and standalone, synchronous review renderers. */
export const prepareReplay = ({ derivationStages, sentence, inputTokens, includePlayback, placements, quiet }: ReplayPreparationInput) => {
  if (!String(sentence || '').trim() && derivationStages?.some(stage => stage.realizations?.length)) {
    throw new Error('Replay with realization groups requires the original input sentence.');
  }
  const annotated = !!(placements?.length && derivationStages?.length);
  const syntax = annotated ? constructionStages(derivationStages!, placements!) : derivationStages;
  const replayDerivationFrames = adaptDerivationStagesForReplay(syntax);
  const hasStages = Array.isArray(derivationStages) && derivationStages.length > 0;
  const derivationReplayPlan = hasStages
    ? buildDerivationReplayPlan({ derivationStages: syntax }) as DerivationReplayPlan : null;
  // The plan's drawings and Replay's relation moments share one dispatch of every claim.
  const relationClaims = dispatchRelationStagesForPlan(relationStagesFromFrames(replayDerivationFrames, derivationReplayPlan));
  const finalIndex = replayDerivationFrames.length - 1;
  const finalFrame = replayDerivationFrames[finalIndex];
  const frameRelations = createFrameRelationResolver(replayDerivationFrames, derivationReplayPlan, relationClaims);
  const committedDerivationVisualLinks = finalFrame
    ? buildAuthoredRelationLinksForFrames({
      frames: replayDerivationFrames,
      replayPlan: derivationReplayPlan,
      activeFrameIndex: finalIndex,
      forest: finalFrame.workspaceForest || [],
      currentFrameRelationLimit: Number.POSITIVE_INFINITY,
      frameRelations
    })
    : [];
  const movementChainIndexCatalogue = buildMovementChainIndexCatalogueForFrames(
    replayDerivationFrames, derivationReplayPlan, frameRelations);
  // Replay's steps carry the order in which each stage plays its relation
  // moments, which the plan's rail bands follow (anchorRailBands.ts). They are
  // scheduled whether or not playback is requested, so the plan never depends
  // on that flag.
  const construction = finalFrame ? buildPlaybackStepsFromDerivationFrames({
    frames: replayDerivationFrames,
    sentence,
    replayPlan: derivationReplayPlan,
    inputTokens,
    frameRelations
  }) : [];
  const placed = annotated
    ? placeAnnotationMoments(construction, derivationStages!, placements!, derivationReplayPlan) : construction;
  const muted = quiet?.length && derivationStages?.length ? new Set(quiet) : undefined;
  const scheduledSteps = muted ? withoutQuietMoments(placed, muted, derivationReplayPlan) : placed;
  let playbackSteps: PlaybackStep[] = [];
  if (includePlayback && finalFrame) {
    const traceIndexByNodeId = buildResolvedLinkTraceIndexMap(
      finalFrame.workspaceForest || [], movementChainIndexCatalogue.links, Number.MAX_SAFE_INTEGER,
      movementChainIndexCatalogue
    );
    playbackSteps = applyPreFrontingSentenceInitialCasing(
      decoratePlaybackStepsWithTraceIndices(scheduledSteps, traceIndexByNodeId), sentence, inputTokens
    );
  }
  const frames = annotated ? adaptDerivationStagesForReplay(derivationStages) : replayDerivationFrames;
  const plan = annotated ? buildDerivationReplayPlan({derivationStages}) as DerivationReplayPlan : derivationReplayPlan;
  const drawn = muted && quietStages(derivationStages!, muted);
  const claims = drawn ? dispatchRelationStagesForPlan(relationStagesFromFrames(adaptDerivationStagesForReplay(drawn),
    buildDerivationReplayPlan({ derivationStages: drawn }) as DerivationReplayPlan))
    : annotated ? dispatchRelationStagesForPlan(relationStagesFromFrames(frames, plan)) : relationClaims;
  const relationPlan = hasStages ? compileDispatchedRelationRenderPlan(claims,
    { relationMomentOrders: relationMomentOrders(scheduledSteps, replayDerivationFrames.length) }) : null;
  if (relationPlan && muted) relationPlan.quiet = true;
  // Realized forms join the plan once Replay has decided when each association is active.
  const relationRenderPlan = relationPlan && withRealizationDisplays(relationPlan, replayDerivationFrames,
    { sentence, inputTokens, ...(includePlayback ? { steps: playbackSteps } : {}) });
  return { replayDerivationFrames: frames, derivationReplayPlan: plan, relationRenderPlan, committedDerivationVisualLinks,
    movementChainIndexCatalogue, playbackSteps };
};

export type PreparedReplay = ReturnType<typeof prepareReplay>;
