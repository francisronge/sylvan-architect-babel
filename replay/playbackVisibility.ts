/** Normalize the compiled step sequence while preserving visible material and relation ownership. */
import { type ResolvedRelationLink } from '../relationLinks.ts';
import { type SyntaxNode } from '../types.ts';
import { isReplayDisplayChild } from './displayIdentity.ts';
import { isResolvedMovementLink } from './movementLinks.ts';
import { buildReplayProgressLabel, getReplayPlanStage } from './playbackFormatting.ts';
import {
  collectExactNodesByIdInForest,
  collectReplayCanvasNodes,
  collectReplayContinuitySubtreeSignatures,
  collectSubtreeNodeIds,
  findExactNodeByIdInForest,
  findNodeByIdInForest,
  getReplayVisibleNodeIdSet,
  resolvedRelationLinkKey
} from './syntaxForest.ts';
import { type DerivationReplayPlan, type PlaybackStep } from './types.ts';

const deferPendingMovementProjections = (steps: PlaybackStep[], projections: Array<{
  nodeId: string;
  firstStageIndex: number;
  stageIndex: number;
  relationIndexes: number[];
}>): PlaybackStep[] => {
  if (projections.length === 0)
    return steps;
  // The shell appears at whichever owning moment plays first.
  const reveals = projections.map(projection => ({
    ...projection,
    moment: steps.findIndex(step => step.replayRelationIdentity?.stageIndex === projection.stageIndex
      && projection.relationIndexes.includes(step.replayRelationIdentity.relationIndex))
  })).filter(projection => projection.moment >= 0);
  return steps.flatMap((step, index) => {
    const withheld = new Set(reveals.filter(projection => index < projection.moment
      && Number(step.replayFrameIndex) >= projection.firstStageIndex).map(projection => projection.nodeId));
    if (withheld.size === 0)
      return [step];
    if (step.replayKind === 'micro' && step.operation === 'Project' && withheld.has(step.targetNodeId))
      return [];
    return [{
      ...step,
      replayVisibleNodeIds: step.replayVisibleNodeIds?.filter(id => !withheld.has(id))
    }];
  });
};

export const recountReplayProgress = (steps: PlaybackStep[], replayPlan?: DerivationReplayPlan | null): PlaybackStep[] => {
  const counts = new Map<number, number>();
  const positions = new Map<number, number>();
  steps.forEach(step => {
    const index = step.replayFrameIndex;
    if (index !== undefined)
      counts.set(index, (counts.get(index) || 0) + 1);
  });
  return steps.map(step => {
    const index = step.replayFrameIndex;
    const stage = index === undefined ? undefined : getReplayPlanStage(replayPlan, index);
    if (!stage || index === undefined || !replayPlan)
      return step;
    const position = (positions.get(index) || 0) + 1;
    positions.set(index, position);
    return {
      ...step,
      replayStageStepIndex: position - 1,
      replayProgressLabel: buildReplayProgressLabel(stage, replayPlan.stages?.length ?? 0, position, counts.get(index) ?? 0)
    };
  });
};

const buildVisibleReplayStateSignature = (step?: PlaybackStep | null): string => {
  if (!step?.replayCanvasData || !Array.isArray(step.replayVisibleNodeIds))
    return '';
  const visibleIds = new Set(step.replayVisibleNodeIds
    .map((nodeId) => String(nodeId || ''))
    .filter(Boolean));
  const serializeNode = (node?: SyntaxNode | null): any => {
    if (!node || typeof node !== 'object')
      return null;
    const nodeId = String(node.id || '');
    const children = (Array.isArray(node.children) ? node.children : [])
      .map(serializeNode)
      .filter(Boolean);
    if (nodeId && !visibleIds.has(nodeId)) {
      return children.length > 0 ? { id: '__hidden_parent__', children } : null;
    }
    return {
      id: nodeId,
      label: String(node.label || '').trim(),
      word: String(node.word || '').trim(),
      children
    };
  };
  const relationLinks = (Array.isArray(step.replayRelationLinks) ? step.replayRelationLinks : [])
    .map((link) => ({
      relationIndex: String(link?.relationIndex || '').trim(),
      relation: String(link?.relation || link?.operation || '').trim(),
      sourceNodeId: String(link?.sourceNodeId || ''),
      targetNodeId: String(link?.targetNodeId || ''),
      witnessNodeId: String(link?.witnessNodeId || ''),
      stepIndex: Number.isInteger(link?.stepIndex) ? Number(link.stepIndex) : null
    }))
    .sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right)));
  return JSON.stringify({
    tree: serializeNode(step.replayCanvasData),
    relationLinks
  });
};

/** Skip a step that shows exactly what the step before it shows, such as the
 * selection of an unlabelled silent head. */
const skipUnchangedReplaySteps = (steps: PlaybackStep[]): PlaybackStep[] => {
  const kept: PlaybackStep[] = [];
  steps.forEach((step) => {
    const previous = kept[kept.length - 1];
    const unchanged = previous
      && !previous.preserveReplayStep
      && !step.preserveReplayStep
      && previous.operation !== 'StageRecord'
      && step.operation !== 'StageRecord'
      && buildVisibleReplayStateSignature(previous) === buildVisibleReplayStateSignature(step);
    if (!unchanged)
      kept.push(step);
  });
  return kept;
};

const carryReplayRelationLinksForward = (steps: PlaybackStep[]): PlaybackStep[] => {
  if (steps.length < 2)
    return steps;
  const activeRelationLinks: ResolvedRelationLink[] = [];
  const activeRelationKeys = new Set<string>();
  // One authored hop is one carried link. When a later movement takes the
  // hop's landing on, the hop ends at the lower witness that movement leaves
  // (resolveDerivationMovementTransitions); that link replaces the carried one.
  const hopKey = (link: ResolvedRelationLink) => {
    const claim = String((link as { authoredRelationKey?: string }).authoredRelationKey || '');
    return claim && isResolvedMovementLink(link) && link.sourceNodeId
      ? `${claim}|${link.sourceNodeId}|${link.priorSourceNodeId ?? ''}` : '';
  };
  const normalizedSteps = steps.map((step) => {
    const canvas = step.replayCanvasData;
    const currentRelationLinks = Array.isArray(step.replayRelationLinks) ? step.replayRelationLinks : [];
    currentRelationLinks.forEach((link) => {
      const key = resolvedRelationLinkKey(link);
      if (!key || activeRelationKeys.has(key))
        return;
      activeRelationKeys.add(key);
      const hop = hopKey(link);
      const superseded = (earlier: ResolvedRelationLink) => Boolean(hop) && hopKey(earlier) === hop && earlier.targetNodeId !== link.targetNodeId;
      const carried = activeRelationLinks.findIndex(superseded);
      if (carried < 0) {
        activeRelationLinks.push(link);
        return;
      }
      for (let index = activeRelationLinks.length - 1; index > carried; index--)
        if (superseded(activeRelationLinks[index])) {
          activeRelationKeys.delete(resolvedRelationLinkKey(activeRelationLinks[index]));
          activeRelationLinks.splice(index, 1);
        }
      activeRelationKeys.delete(resolvedRelationLinkKey(activeRelationLinks[carried]));
      activeRelationLinks[carried] = link;
    });
    if (!canvas)
      return step;
    // Carried links keep their authored endpoint ids. An endpoint absent from
    // this canvas is simply not drawn here; no lineage mate or id-spelling
    // heuristic stands in for it.
    const linksForStep = activeRelationLinks.filter((link) => {
      const sourceNodeId = String(link?.sourceNodeId || '');
      const targetNodeId = String(link?.targetNodeId || '');
      if (isResolvedMovementLink(link) && (sourceNodeId || targetNodeId)) {
        return Boolean(sourceNodeId
          && targetNodeId
          && findNodeByIdInForest([canvas], sourceNodeId)
          && findNodeByIdInForest([canvas], targetNodeId));
      }
      const anchorNodeIds = (Array.isArray(link?.anchors) ? link.anchors : [])
        .map((anchor) => String(anchor?.nodeId || ''))
        .filter(Boolean);
      return anchorNodeIds.length > 0 && anchorNodeIds.every((nodeId) => (Boolean(findNodeByIdInForest([canvas], nodeId))));
    });
    if (linksForStep.length === 0)
      return step;
    const mergedRelationLinks: ResolvedRelationLink[] = [];
    const mergedRelationKeys = new Set<string>();
    linksForStep.forEach((link) => {
      const key = resolvedRelationLinkKey(link);
      if (!key || mergedRelationKeys.has(key))
        return;
      mergedRelationKeys.add(key);
      mergedRelationLinks.push(link);
    });
    const visibleNodeIds = getReplayVisibleNodeIdSet(step);
    const suppressedNodeIds = new Set(step.replaySuppressAutoRevealNodeIds || []);
    mergedRelationLinks.forEach((link) => {
      const automaticallyVisibleAnchorNodeIds = (Array.isArray(link?.anchors)
        ? link.anchors
          .map((anchor) => String(anchor?.nodeId || ''))
        : []);
      [
        String(link?.sourceNodeId || ''),
        String(link?.targetNodeId || ''),
        String(link?.witnessNodeId || ''),
        ...automaticallyVisibleAnchorNodeIds
      ].forEach((nodeId) => {
        const node = findExactNodeByIdInForest([canvas], nodeId);
        if (!nodeId || !node || (node as any).replayLayoutOnly || suppressedNodeIds.has(nodeId) || visibleNodeIds.has(nodeId))
          return;
        visibleNodeIds.add(nodeId);
        // As in the snapshot, an occurrence revealed here shows its derived word.
        (node.children || [])
          .filter(child => isReplayDisplayChild(child, nodeId) && !(child as any).replayLayoutOnly)
          .forEach(child => visibleNodeIds.add(String(child.id || '')));
      });
    });
    return {
      ...step,
      replayVisibleNodeIds: Array.from(visibleNodeIds),
      replayRelationLinks: mergedRelationLinks
    };
  });
  return normalizedSteps;
};

const stabilizeStructuralReplayVisibility = (steps: PlaybackStep[]): PlaybackStep[] => {
  if (steps.length === 0)
    return steps;
  const persistentProjectedNodeIds = new Set<string>();
  const persistentVisibleNodeIds = new Set<string>();
  const persistentVisibleSubtreeSignatures = new Set<string>();
  return steps.map((step) => {
    const canvas = step.replayCanvasData;
    const rawVisibleIds = Array.isArray(step.replayVisibleNodeIds)
      ? step.replayVisibleNodeIds.map((id) => String(id || '')).filter(Boolean)
      : [];
    const suppressedAutoRevealNodeIds = new Set((Array.isArray(step.replaySuppressAutoRevealNodeIds) ? step.replaySuppressAutoRevealNodeIds : [])
      .map((id) => String(id || ''))
      .filter(Boolean));
    if (!canvas) {
      if (step.operation === 'Project' && String(step.targetNodeId || '')) {
        persistentProjectedNodeIds.add(String(step.targetNodeId || ''));
      }
      return step;
    }
    const exactNodesById = collectExactNodesByIdInForest([canvas]);
    const continuitySignatures = collectReplayContinuitySubtreeSignatures([canvas]);
    const nextVisibleIds = new Set(rawVisibleIds.filter((visibleNodeId) => !suppressedAutoRevealNodeIds.has(visibleNodeId)));
    persistentVisibleNodeIds.forEach((visibleNodeId) => {
      if (suppressedAutoRevealNodeIds.has(visibleNodeId))
        return;
      const exactNode = exactNodesById.get(visibleNodeId)?.[0];
      if (!exactNode || (exactNode as any).replayLayoutOnly === true)
        return;
      nextVisibleIds.add(visibleNodeId);
    });
    const preserveProjectedNode = (nodeId: string) => {
      const node = exactNodesById.get(nodeId)?.[0];
      if (!node || (node as any).replayLayoutOnly === true)
        return;
      if (suppressedAutoRevealNodeIds.has(nodeId))
        return;
      nextVisibleIds.add(nodeId);
    };
    persistentProjectedNodeIds.forEach(preserveProjectedNode);
    if (persistentVisibleSubtreeSignatures.size > 0) {
      const signatureBuckets = new Map<string, SyntaxNode[]>();
      collectReplayCanvasNodes(canvas).forEach((node) => {
        const signature = continuitySignatures.get(node);
        if (!signature || !persistentVisibleSubtreeSignatures.has(signature))
          return;
        const entries = signatureBuckets.get(signature) || [];
        entries.push(node);
        signatureBuckets.set(signature, entries);
      });
      signatureBuckets.forEach((nodes) => {
        if (nodes.length !== 1)
          return;
        collectSubtreeNodeIds(nodes[0]).forEach((visibleNodeId) => {
          if (suppressedAutoRevealNodeIds.has(visibleNodeId))
            return;
          nextVisibleIds.add(visibleNodeId);
        });
      });
    }
    if (step.operation === 'Project' && String(step.targetNodeId || '')) {
      const targetNodeId = String(step.targetNodeId || '');
      preserveProjectedNode(targetNodeId);
      persistentProjectedNodeIds.add(targetNodeId);
    }
    nextVisibleIds.forEach((visibleNodeId) => persistentVisibleNodeIds.add(visibleNodeId));
    collectReplayCanvasNodes(canvas).forEach((node) => {
      const nodeId = String(node?.id || '');
      if (!nodeId || !nextVisibleIds.has(nodeId))
        return;
      const completeSubtreeIsVisible = collectSubtreeNodeIds(node).every((subtreeNodeId) => {
        const subtreeNode = exactNodesById.get(subtreeNodeId)?.[0];
        return (subtreeNode as any)?.replayLayoutOnly === true
          || nextVisibleIds.has(subtreeNodeId);
      });
      if (!completeSubtreeIsVisible)
        return;
      const signature = continuitySignatures.get(node);
      if (signature)
        persistentVisibleSubtreeSignatures.add(signature);
    });
    return {
      ...step,
      replayVisibleNodeIds: Array.from(nextVisibleIds)
    };
  });
};

/** What was shown stays shown before unchanged steps are skipped, and relations are carried over the steps kept. */
export const normalizePlaybackSequence = (
  steps: PlaybackStep[],
  pendingProjections: Array<{ nodeId: string; firstStageIndex: number; stageIndex: number; relationIndexes: number[] }>,
  replayPlan?: DerivationReplayPlan | null
): PlaybackStep[] => {
  const persistent = stabilizeStructuralReplayVisibility(steps);
  const carried = carryReplayRelationLinksForward(skipUnchangedReplaySteps(persistent));
  const projected = deferPendingMovementProjections(carried, pendingProjections);
  // A withheld node remains layout context, not a visible construction
  // claim. Apply the final visibility refinement before counting its steps.
  const constructed = projected.filter(step => step.replayKind !== 'micro'
    || !['LexicalSelect', 'Project', 'ExternalMerge'].includes(String(step.operation))
    || getReplayVisibleNodeIdSet(step).has(step.targetNodeId));
  return recountReplayProgress(constructed, replayPlan);
};
