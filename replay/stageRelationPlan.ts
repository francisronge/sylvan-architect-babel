/** Resolve the exact node visibility and attachment owned by each relation moment. */
import { type ResolvedRelationLink } from '../relationLinks.ts';
import { type SyntaxNode } from '../types.ts';
import type { ReplayCompilation } from './compilationContext.ts';
import { buildAuthoredRelationLinksForFrames, isRenderableReplayRelation } from './frameRelations.ts';
import { isHeadLikeResolvedRelation, isResolvedMovementLink, normalizeTrajectoryKind } from './movementLinks.ts';
import {
  findResolvedReplayAnchorByRoles,
  findResolvedReplayAnchorsByRoles,
  getRelationAllAnchorNodeIds,
  getRelationSourceNodeIds,
  getRelationTargetNodeId,
  getResolvedReplayRelationAnchors,
  relationAnchorsExistInForest,
  resolveRelationAnchorNodeId
} from './relationAnchors.ts';
import {
  isRegisteredTrajectoryRelation,
  registeredTrajectoryDisplayKind
} from './relations/movementIdentities.ts';
import type { IndexedRelationStep, ReplayStageContext } from './stageContext.ts';
import { readStructuralHeads } from './structuralHeads.ts';
import {
  collectSyntaxSubtreeNodeIds,
  findNodeByIdInForest,
  findParentNodeIdInForest,
  resolvedRelationLinkKey
} from './syntaxForest.ts';
import {
  landingAttachmentPath,
  movementLandingWrapper,
  piedPipedPhrase,
  relationOwnedPhrasalSourceRoles,
  relationOwnedPhrasalTargetRoles,
  relationOwnsPhrasalTreeTransition
} from './treeTransitions.ts';

export interface RelationPlacement {
  relation: IndexedRelationStep;
  relationIndex: number;
  relationLabel: string;
  sourceNodeIds: string[];
  authoredTargetNodeIds: string[];
  relationAnchorNodeIds: string[];
  renderableTrajectory: boolean;
  ownsPhrasalTreeTransition: boolean;
}

/** A placement whose moment places a landing: a renderable trajectory, or a
 * phrasal tree transition it owns. Only these own landing hosts, pied-piped
 * phrases and the timing that follows from them. */
export const ownsTrajectoryPlacement = (placement: RelationPlacement): boolean =>
  placement.renderableTrajectory || placement.ownsPhrasalTreeTransition;

export const planStageRelations = (compilation: ReplayCompilation, stage: ReplayStageContext) => {
  const { frames, replayPlan, resolveFrameRelations, identity } = compilation;
  const {
    index,
    workspaceRoots,
    frameRelationSteps,
    previousFrameWorkspaceRoots,
    structuralWorkspaceRoots,
    frameHasNonMovementTreeTransition,
    fallbackTransitionOwnership
  } = stage;
  const resolveRelationPlacement = (relation: IndexedRelationStep, relationIndex: number) => {
    const relationLabel = String(relation?.relation || '').trim() || 'Visual Relation';
    const resolvedAnchors = getResolvedReplayRelationAnchors(relation);
    const sourceRoles = relationOwnedPhrasalSourceRoles(relation);
    const targetRoles = relationOwnedPhrasalTargetRoles(relation);
    const registeredSourceAnchors = findResolvedReplayAnchorsByRoles(resolvedAnchors, sourceRoles);
    const registeredTargetAnchor = findResolvedReplayAnchorByRoles(resolvedAnchors, targetRoles);
    const explicitSourceNodeIds = getRelationSourceNodeIds(relation);
    const rawAuthoredTargetNodeId = getRelationTargetNodeId(relation)
      || String(registeredTargetAnchor?.nodeId || '');
    const rawSourceNodeIds = explicitSourceNodeIds.length > 0
      ? explicitSourceNodeIds
      : registeredSourceAnchors
        .map((anchor) => String(anchor.nodeId || ''))
        .filter(Boolean);
    // Trajectory placement semantics apply only when the plan authored
    // explicit source/target endpoints; every other renderable relation
    // keeps its own Replay moment anchored to its resolved anchors.
    const isTrajectoryRelation = isRenderableReplayRelation(relation)
      && (relation.recoveredMovement
        ? relation.recoveredMovement.transition
        : isRegisteredTrajectoryRelation(relationLabel, resolvedAnchors))
      && Boolean(rawAuthoredTargetNodeId)
      && rawSourceNodeIds.length > 0;
    const ownsPhrasalTreeTransition = Boolean(relation.recoveredMovement?.transition)
      || (relationOwnsPhrasalTreeTransition(relation)
        && Boolean(rawAuthoredTargetNodeId)
        && rawSourceNodeIds.length > 0);
    const placesTrajectory = isTrajectoryRelation || ownsPhrasalTreeTransition;
    const sourceNodeIds = rawSourceNodeIds
      .map((nodeId) => resolveRelationAnchorNodeId(workspaceRoots, nodeId))
      .filter(Boolean);
    const authoredTargetNodeIds = [...new Set((relation.recoveredMovements
      ? relation.recoveredMovements.filter(movement => movement.transition).map(movement => movement.targetNodeId)
      : [rawAuthoredTargetNodeId]).map(nodeId => resolveRelationAnchorNodeId(workspaceRoots, nodeId)).filter(Boolean))];
    const authoredTargetNodeId = authoredTargetNodeIds[0] || '';
    const sourceNodeId = placesTrajectory
      ? (sourceNodeIds.find((nodeId) => relationAnchorsExistInForest(workspaceRoots, authoredTargetNodeId, nodeId)) || sourceNodeIds[0] || '')
      : '';
    if (placesTrajectory) {
      if (!relationAnchorsExistInForest(workspaceRoots, authoredTargetNodeId, sourceNodeId))
        return null;
    }
    const relationAnchorNodeIds = placesTrajectory
      ? Array.from(new Set([...authoredTargetNodeIds, ...sourceNodeIds].filter(Boolean)))
      : getRelationAllAnchorNodeIds(relation)
        .map((nodeId) => resolveRelationAnchorNodeId(workspaceRoots, nodeId))
        .filter(Boolean);
    // A relation whose authored anchors all failed to resolve keeps its
    // moment: the diagnostics on the step say what is missing. Only a
    // relation that authored no anchors at all has nothing to place.
    const authoredUnresolved = Array.isArray(relation.unresolvedAnchors) && relation.unresolvedAnchors.length > 0;
    if (relationAnchorNodeIds.length === 0 && !authoredUnresolved && !relation.relationContractFailure)
      return null;
    return {
      relation,
      relationIndex,
      relationLabel,
      sourceNodeIds,
      authoredTargetNodeIds,
      relationAnchorNodeIds,
      renderableTrajectory: isTrajectoryRelation,
      ownsPhrasalTreeTransition
    };
  };
  const relationPlacements = frameRelationSteps
    .map((relation, relationIndex) => resolveRelationPlacement(relation, relationIndex))
    .filter((placement): placement is RelationPlacement => Boolean(placement))
    .sort((left, right) => left.relationIndex - right.relationIndex);
  // A claim authored before a movement may name the lower copy that only the
  // movement introduces: "T agrees with the subject in its base position" beside
  // "the subject raises". Until the movement plays, the moving phrase still
  // stands in that position, so the claim holds of it there and keeps its
  // authored place. A claim that also names the landing needs the movement.
  // Each entry maps the copy's nodes to the standing phrase's, part by part.
  const standingSourcesByIndex = new Map<number, Map<string, string>>();
  const pairParts = (copy: SyntaxNode, standing: SyntaxNode): [string, string][] | null => {
    const parts = copy.children || [], standingParts = standing.children || [];
    if (parts.length !== standingParts.length)
      return null;
    const inner = parts.map((part, slot) => pairParts(part, standingParts[slot]));
    return inner.some(pairs => !pairs) ? null : [[copy.id, standing.id], ...inner.flatMap(pairs => pairs!)];
  };
  relationPlacements.filter(ownsTrajectoryPlacement).forEach(({ relation, relationIndex }) => {
    (relation.recoveredMovements ?? [relation.recoveredMovement]).forEach(movement => {
      if (!movement?.transition || movement.sourceNodeId === movement.priorSourceNodeId)
        return;
      const copy = findNodeByIdInForest(workspaceRoots, movement.sourceNodeId);
      const standing = findNodeByIdInForest(previousFrameWorkspaceRoots, movement.priorSourceNodeId);
      const pairs = copy && standing && pairParts(copy, standing);
      if (!pairs)
        return;
      const copyIds = new Set(pairs.map(([copyId]) => copyId));
      const landing = new Set(collectSyntaxSubtreeNodeIds(findNodeByIdInForest(workspaceRoots, movement.targetNodeId)));
      relationPlacements.filter(claim => claim.relationIndex < relationIndex && !ownsTrajectoryPlacement(claim)
        && claim.relationAnchorNodeIds.some(id => copyIds.has(id))
        && !claim.relationAnchorNodeIds.some(id => landing.has(id))).forEach(claim =>
        standingSourcesByIndex.set(claim.relationIndex, new Map([...standingSourcesByIndex.get(claim.relationIndex) ?? [], ...pairs])));
    });
  });
  const ancestorIds = (nodeId: string): string[] => {
    const parentId = findParentNodeIdInForest(workspaceRoots, nodeId);
    return parentId ? [parentId, ...ancestorIds(parentId)] : [];
  };
  // Where a claim's anchors stand when it plays. A phrase that keeps its ID when
  // it moves still stands in its lower position for a claim authored before.
  const standingAnchorIds = (claim: RelationPlacement): string[] => {
    const lower = new Map(relationPlacements.filter(placement => placement.relationIndex > claim.relationIndex && ownsTrajectoryPlacement(placement))
      .flatMap(({ relation }) => relation.recoveredMovements ?? [relation.recoveredMovement]).flatMap(movement => {
        if (!movement?.transition || movement.targetNodeId !== movement.priorSourceNodeId)
          return [];
        const landing = findNodeByIdInForest(workspaceRoots, movement.targetNodeId), copy = findNodeByIdInForest(workspaceRoots, movement.sourceNodeId);
        return landing && copy && pairParts(landing, copy) || [];
      }));
    return claim.relationAnchorNodeIds.map(id => lower.get(id) ?? id);
  };
  // Every node above an anchor of a claim about parts of one tree, ending with
  // the one that joins them all. A join inside a tree the earlier stage already
  // built, such as a relative clause adjoined to a noun deep in the clause,
  // extends no root: it keeps its own place in construction and joins nothing here.
  const joiningPath = (claim: RelationPlacement): string[] => {
    const anchorIds = ownsTrajectoryPlacement(claim) ? [] : standingAnchorIds(claim);
    if (anchorIds.length < 2)
      return [];
    const paths = anchorIds.map(id => [id, ...ancestorIds(id)]);
    const joinId = paths[0].find(id => paths.every(path => path.includes(id)));
    if (!joinId || ancestorIds(joinId).some(id => findNodeByIdInForest(previousFrameWorkspaceRoots, id)))
      return [];
    return [...new Set(paths.flatMap(path => path.slice(1, path.indexOf(joinId))).filter(id => id !== joinId)), joinId];
  };
  const landingHostPaths = new Map<string, string[]>();
  const landingHostPath = (placement: RelationPlacement, authoredTargetNodeId: string): string[] => {
    const key = `${placement.relationIndex}\u0000${authoredTargetNodeId}`;
    if (!landingHostPaths.has(key))
      landingHostPaths.set(key, buildLandingHostPath(placement, authoredTargetNodeId));
    return landingHostPaths.get(key)!;
  };
  function buildLandingHostPath(placement: RelationPlacement, authoredTargetNodeId: string): string[] {
    if (!ownsTrajectoryPlacement(placement))
      return [];
    const trajectoryDisplayKind = (placement.relation.recoveredMovements?.find(movement => movement.targetNodeId === authoredTargetNodeId) ?? placement.relation.recoveredMovement)?.trajectoryKind || registeredTrajectoryDisplayKind(placement.relationLabel, placement.relation.resolvedAnchors);
    const ownsLandingConstruction = Boolean(placement.relation.recoveredMovement?.transition) || trajectoryDisplayKind === 'phrasal'
      || placement.ownsPhrasalTreeTransition;
    if (!ownsLandingConstruction)
      return [];
    const landingHostNodeId = findParentNodeIdInForest(workspaceRoots, authoredTargetNodeId);
    if (!landingHostNodeId)
      return [];
    const landingWrapper = movementLandingWrapper(workspaceRoots, previousFrameWorkspaceRoots, authoredTargetNodeId);
    if (landingWrapper)
      return [landingWrapper.wrapperId];
    const priorSourceIds = placement.relation.recoveredMovement
      ? (placement.relation.recoveredMovements ?? [placement.relation.recoveredMovement]).filter(movement => movement.targetNodeId === authoredTargetNodeId).map(movement => movement.priorSourceNodeId)
      : placement.sourceNodeIds;
    const earlierRelationNeedsContext = (contextId: string): boolean => relationPlacements
      .filter(candidate => candidate.relationIndex < placement.relationIndex)
      .some(candidate => {
        const landingContext = ownsTrajectoryPlacement(candidate)
          ? candidate.authoredTargetNodeIds.flatMap(id => findNodeByIdInForest(workspaceRoots, findParentNodeIdInForest(workspaceRoots, id))?.children || [])
            .filter(child => !candidate.authoredTargetNodeIds.includes(child.id)).map(child => child.id) : [];
        const prerequisites = [...candidate.relationAnchorNodeIds, ...landingContext];
        return prerequisites.some(id => collectSyntaxSubtreeNodeIds(findNodeByIdInForest(workspaceRoots, id)).includes(contextId));
      });
    // A claim about parts of one tree, such as Agree between a head and its
    // goal, needs every merge up to the one that joins its anchors. When it is
    // authored before this movement those merges are ordinary construction; a
    // claim naming the landing, a part of it or its complex needs the movement.
    const earlierClaimNeedsMerge = (contextId: string): boolean => {
      const complexIds = [authoredTargetNodeId, ...ancestorIds(authoredTargetNodeId)];
      const landedIds = new Set([...collectSyntaxSubtreeNodeIds(findNodeByIdInForest(workspaceRoots, authoredTargetNodeId)),
        ...complexIds.slice(0, Math.max(0, complexIds.indexOf(contextId)))]);
      return relationPlacements.some(candidate => candidate.relationIndex < placement.relationIndex
        && !standingAnchorIds(candidate).some(id => landedIds.has(id)) && joiningPath(candidate).includes(contextId));
    };
    // Include only the new ancestor path needed to join the landing to
    // the source workspace. An old, separately selected head in the
    // landing complex does not yet attach it to that workspace.
    // Higher projections retain their own micro-steps.
    // A segment over a head landing's complex whose other daughter a later
    // movement of the stage lands, and which that movement's own path
    // introduces, is that movement's new parent ([[V T] Cl] built as V-to-T,
    // then Cl adjoining): this landing's path stops below it.
    const laterMovementIntroduces = (parentNodeId: string, branchNodeId: string): boolean =>
      (findNodeByIdInForest(workspaceRoots, parentNodeId)?.children || []).some(child => child.id !== branchNodeId
        && relationPlacements.some(candidate => candidate.relationIndex > placement.relationIndex
          && candidate.authoredTargetNodeIds.includes(child.id) && landingHostPath(candidate, child.id).includes(parentNodeId)));
    return landingAttachmentPath(workspaceRoots, previousFrameWorkspaceRoots, authoredTargetNodeId, priorSourceIds, (parentNodeId, branchNodeId, hostIds) => {
      if (trajectoryDisplayKind === 'head' && hostIds.length > 0 && laterMovementIntroduces(parentNodeId, branchNodeId))
        return true;
      const structuralParent = findNodeByIdInForest(structuralWorkspaceRoots, parentNodeId);
      // Keep the attachment atomic by default. An earlier authored claim
      // can require this independently buildable receiving context first;
      // a pied-piped phrase is not such context, since it moves with the landing.
      // A parent that construction would show with only one of its daughters
      // is not independently buildable: it arrives with the movement that fills it.
      return (trajectoryDisplayKind === 'head' && hostIds.length > 0 || trajectoryDisplayKind === 'phrasal') && Boolean(structuralParent)
        && !(structuralParent!.children || []).some(child => child.id === branchNodeId)
        && (structuralParent!.children || []).length > 1
        && !(trajectoryDisplayKind === 'phrasal' && piedPipedPhrase(workspaceRoots, previousFrameWorkspaceRoots, authoredTargetNodeId, priorSourceIds).hostIds.includes(parentNodeId))
        && (earlierRelationNeedsContext(parentNodeId) || earlierClaimNeedsMerge(parentNodeId));
    });
  }
  const getMovementCreatedLandingHostPaths = (placement: RelationPlacement) => placement.authoredTargetNodeIds.map(id => landingHostPath(placement, id)).filter(path => path.length);
  const getMovementCreatedLandingHostNodeIds = (placement: RelationPlacement): string[] => [...new Set(getMovementCreatedLandingHostPaths(placement).flat())];
  // The phrase each phrasal landing pied-pipes (`piedPipedPhrase`) appears
  // with it at the movement moment.
  const getMovementPiedPipedNodeIds = (placement: RelationPlacement): string[] => !ownsTrajectoryPlacement(placement)
    ? [] : [...new Set(placement.authoredTargetNodeIds.flatMap((targetNodeId) => {
      const movement = placement.relation.recoveredMovements?.find(item => item.targetNodeId === targetNodeId) ?? placement.relation.recoveredMovement;
      const trajectoryKind = movement?.trajectoryKind || registeredTrajectoryDisplayKind(placement.relationLabel, placement.relation.resolvedAnchors);
      const sources = movement ? [movement.priorSourceNodeId, movement.sourceNodeId] : placement.sourceNodeIds;
      return trajectoryKind === 'phrasal' ? piedPipedPhrase(workspaceRoots, previousFrameWorkspaceRoots, targetNodeId, sources).nodeIds : [];
    }))];
  const singleRelationLinksByIndex = new Map<number, ResolvedRelationLink[]>();
  frameRelationSteps.forEach((relation, relationIndex) => {
    const { authoredRelationIndex } = relation;
    const throughRelationLinks = buildAuthoredRelationLinksForFrames({
      frames,
      replayPlan,
      activeFrameIndex: index,
      forest: workspaceRoots,
      currentFrameRelationLimit: authoredRelationIndex,
      frameRelations: resolveFrameRelations
    });
    const beforeRelationLinks = buildAuthoredRelationLinksForFrames({
      frames,
      replayPlan,
      activeFrameIndex: index,
      forest: workspaceRoots,
      currentFrameRelationLimit: authoredRelationIndex - 1,
      frameRelations: resolveFrameRelations
    });
    const beforeLinkKeys = new Set(beforeRelationLinks.map((link) => resolvedRelationLinkKey(link)));
    singleRelationLinksByIndex.set(relationIndex, throughRelationLinks.filter((link) => Number(link?.stepIndex) === index
      && !beforeLinkKeys.has(resolvedRelationLinkKey(link))));
  });
  const relationVisibleNodeIdsByIndex = new Map<number, string[]>();
  // A head landing inside a complex head reveals that whole head with it.
  const heads = readStructuralHeads(workspaceRoots);
  relationPlacements.forEach((placement) => {
    if (!ownsTrajectoryPlacement(placement)) {
      relationVisibleNodeIdsByIndex.set(placement.relationIndex, []);
      return;
    }
    const placementRelationLinks = singleRelationLinksByIndex.get(placement.relationIndex) || [];
    const targets = placement.authoredTargetNodeIds.map(authoredTargetNodeId => {
      const targetParentNodeId = findParentNodeIdInForest(workspaceRoots, authoredTargetNodeId);
      const targetParent = findNodeByIdInForest(workspaceRoots, targetParentNodeId);
      const trajectoryKind = (placement.relation.recoveredMovements?.find(movement => movement.targetNodeId === authoredTargetNodeId) ?? placement.relation.recoveredMovement)?.trajectoryKind || registeredTrajectoryDisplayKind(placement.relationLabel, placement.relation.resolvedAnchors);
      const landingWrapper = trajectoryKind === 'phrasal'
        ? movementLandingWrapper(workspaceRoots, previousFrameWorkspaceRoots, authoredTargetNodeId)
        : null;
      const targetSubtreeNodeIds = collectSyntaxSubtreeNodeIds(findNodeByIdInForest(workspaceRoots, authoredTargetNodeId));
      return { authoredTargetNodeId, targetParentNodeId, targetParent, trajectoryKind, landingWrapper, targetSubtreeNodeIds };
    });
    const sourceSubtreeNodeIds = placement.sourceNodeIds.flatMap((nodeId) => collectSyntaxSubtreeNodeIds(findNodeByIdInForest(workspaceRoots, nodeId)));
    const targetSyntheticLeafNodeIds = targets.filter(({ authoredTargetNodeId }) => placementRelationLinks.some(link => link.targetNodeId === authoredTargetNodeId && (normalizeTrajectoryKind(link.trajectoryKind) === 'head' || isHeadLikeResolvedRelation(link))))
      .map(({ authoredTargetNodeId }) => identity.allocate(`${authoredTargetNodeId}::__leaf`, { kind: 'word', ownerId: authoredTargetNodeId }));
    // Restored preceding containers have their old IDs in the structural
    // forest. Their current replacements belong to this movement moment.
    const sourceContainerNodeIds: string[] = [];
    placement.sourceNodeIds.forEach(sourceId => {
      let parentId = findParentNodeIdInForest(workspaceRoots, sourceId);
      while (parentId) {
        if (!findNodeByIdInForest(structuralWorkspaceRoots, parentId)) {
          sourceContainerNodeIds.push(parentId);
        }
        parentId = findParentNodeIdInForest(workspaceRoots, parentId);
      }
    });
    relationVisibleNodeIdsByIndex.set(placement.relationIndex, Array.from(new Set([
      ...targets.flatMap(({ targetParentNodeId, landingWrapper, trajectoryKind, targetParent, targetSubtreeNodeIds }) => [
        targetParentNodeId, landingWrapper?.wrapperId, ...targetSubtreeNodeIds,
        ...(trajectoryKind === 'head' && targetParent && heads.isHead(targetParent) ? collectSyntaxSubtreeNodeIds(targetParent) : [])
      ]),
      ...getMovementCreatedLandingHostNodeIds(placement),
      ...getMovementPiedPipedNodeIds(placement),
      ...targetSyntheticLeafNodeIds,
      ...sourceSubtreeNodeIds,
      ...sourceContainerNodeIds,
      ...placement.sourceNodeIds
    ].filter((id): id is string => Boolean(id)))));
  });
  // The new parents each neutral claim's moment introduces with its output.
  const transitionHostNodeIds = new Map([...fallbackTransitionOwnership]
    .flatMap(([relationIndex, ownership]) => (ownership.hostNodeIds ?? []).map(id => [id, relationIndex] as const)));
  const relationLayoutNodeIds = Array.from(new Set(Array.from(relationVisibleNodeIdsByIndex.values()).flat().filter(Boolean)));
  const frameHasTreeTransition = Array.from(singleRelationLinksByIndex.values()).some((links) => links.some(isResolvedMovementLink))
    || relationPlacements.some((placement) => placement.ownsPhrasalTreeTransition)
    || frameHasNonMovementTreeTransition;
  return {
    relationPlacements,
    singleRelationLinksByIndex,
    getMovementCreatedLandingHostNodeIds,
    relationVisibleNodeIdsByIndex,
    relationLayoutNodeIds,
    frameHasTreeTransition,
    getMovementCreatedLandingHostPaths,
    getMovementPiedPipedNodeIds,
    transitionHostNodeIds,
    joiningPath,
    standingSourcesByIndex
  };
};

export type StageRelationPlan = ReturnType<typeof planStageRelations>;
