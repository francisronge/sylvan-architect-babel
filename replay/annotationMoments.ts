import type { Placement } from '../services/annotations.ts';
import type { DerivationStage } from '../types.ts';
import { recountReplayProgress } from './playbackVisibility.ts';
import type { DerivationReplayPlan, PlaybackStep } from './types.ts';

// An arrow the reader draws is a claim about the existing syntax. It must
// never cause the compiler to move, silence or rebuild one of its endpoints.
// Added claims follow the original ones in each stage, so removing that suffix
// for construction preserves every original claim's identity.
export function constructionStages(stages: DerivationStage[], placements: Placement[]) {
  return stages.map((stage, i) => {
    const added = new Set(placements.filter(p => p.stage === i).map(p => p.relation));
    if (!added.size) return stage;
    const count = stage.relations.length - added.size;
    if ([...added].some(index => index < count || index >= stage.relations.length))
      throw new Error('An added relation no longer matches its stage.');
    return { ...stage, relations: stage.relations.slice(0, count) };
  });
}

export function placeAnnotationMoments(steps: PlaybackStep[], stages: DerivationStage[], placements: Placement[],
  plan: DerivationReplayPlan | null) {
  const following = new Map<number, PlaybackStep[]>();
  for (const {stage, relation, after} of placements) {
    const claim = stages[stage]?.relations[relation];
    if (!claim) throw new Error('An added relation is missing.');
    const ids = Object.values(claim.anchors).flat();
    const available = steps.flatMap((step, index) => step.replayFrameIndex === stage ? [index] : []);
    const earliest = Math.min(Math.max(0, after - 1), available.length - 1);
    const shows = (i: number) => {
      const shown = new Set(steps[i].replayVisibleNodeIds);
      return ids.every(id => shown.has(id));
    };
    let index = available.slice(earliest).find(shows);
    if (index === undefined) throw new Error('Choose parts that are visible together at this step.');
    // The Stage Record shows its stage complete, with every relation lit. One
    // added there plays just before it, as the stage's own relations do.
    if (steps[index].operation === 'StageRecord' && index > available[0] && shows(index - 1)) index -= 1;
    const base = steps[index];
    const moment: PlaybackStep = {
      operation: claim.relation, sourceKind: 'derivation-effect', replayKind: 'relation',
      replayRelationIdentity: { stageIndex: stage, relationIndex: relation },
      sourceFrameIndex: stage, replayFrameIndex: stage, visualFrameIndex: base.visualFrameIndex,
      targetNodeId: ids[0] ?? base.targetNodeId, targetLabel: claim.relation, sourceLabels: [],
      sourceNodeIds: ids.slice(1), stepId: 'annotation-' + stage + '-' + relation,
      replayCanvasData: base.replayCanvasData, replayVisibleNodeIds: base.replayVisibleNodeIds,
      replayUsesFutureLayoutScaffold: base.replayUsesFutureLayoutScaffold,
      replayPendingAttachmentNodeIds: base.replayPendingAttachmentNodeIds,
      replayRelationLinks: base.replayRelationLinks, replayRealizations: base.replayRealizations
    };
    following.set(index, [...(following.get(index) ?? []), moment]);
  }
  return recountReplayProgress(steps.flatMap((step, i) => [step, ...(following.get(i) ?? [])]), plan);
}

/** The same stages with these relations left out of every drawing. Each keeps
 * its place in its stage, so the others keep their identity. */
export const quietStages = (stages: DerivationStage[], quiet: ReadonlySet<string>) => stages.map((stage, i) =>
  stage.relations.some((_, j) => quiet.has(i + ':' + j))
    ? { ...stage, relations: stage.relations.map((claim, j) => quiet.has(i + ':' + j) ? { relation: claim.relation, anchors: {} } : claim) }
    : stage);

/** A hidden relation keeps its step only where the step changes the tree, as a
 * movement's does. Otherwise nothing would happen on screen. */
export function withoutQuietMoments(steps: PlaybackStep[], quiet: ReadonlySet<string>, plan: DerivationReplayPlan | null) {
  const picture = (step?: PlaybackStep) => step && JSON.stringify([step.replayCanvasData, step.replayVisibleNodeIds]);
  let shown: PlaybackStep | undefined;
  const kept = steps.filter(step => {
    const claim = step.replayRelationIdentity;
    if (claim && quiet.has(claim.stageIndex + ':' + claim.relationIndex) && picture(step) === picture(shown)) return false;
    shown = step;
    return true;
  });
  return recountReplayProgress(kept, plan);
}
