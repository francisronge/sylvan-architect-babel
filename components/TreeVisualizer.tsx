import * as d3 from 'd3';
import React, { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useReplayStepDevBridge } from '../hooks/useDevPreview.ts';
import { CAMERA_ZOOM, CATEGORY_FALLBACK_GLYPH_WIDTH, CATEGORY_FONT } from '../replay/rendererMetrics.ts';
import { initialReplayStepIndex, replayStartState } from '../replay/initialReplayStep.ts';
import { buildResolvedLinkChainIndices } from '../replay/movementIndices.ts';
import { isPhrasalReplayMovement } from '../replay/movementLinks.ts';
import { STEP_DELAY_MS } from '../replay/playbackFormatting.ts';
import { prepareReplay, type PreparedReplay } from '../replay/prepareReplay.ts';
import { prepareTreeLabelRuns } from '../replay/prepareTreeLabelRuns.ts';
import { treeLabelRunsForStep } from '../replay/treeLabelRuns.ts';
import type { PlaqueTextMeasure } from '../replay/relations/plaqueTextLayout.ts';
import {
  DERIVATION_WORKSPACE_ROOT_LABEL,
  buildRenderableCommittedCanvasData,
  buildRenderableDerivationCanvasData
} from '../replay/replayCanvas.ts';
import {
  buildStageCameraFit,
  buildStageLayoutGroups,
  isTreeFirstComposition,
  selectReplayPlaqueLayout,
  stageTreeLayoutSize
} from '../replay/stageCamera.ts';
import { buildMovementProtectedNodeIds } from '../replay/triangulation.ts';
import type { PlaybackStep } from '../replay/types.ts';
import { caseSurfaceInitial, resolveSavedInputTokens } from '../server/babelParser/surfaceTokens.js';
import { type DerivationStage, type SentenceCheck, type SyntaxNode } from '../types';
import { selectReplayCanvas } from './replayStepCanvas.ts';
import { withPlaqueTextMeasure } from './renderer/plaqueText.ts';
import { applyRelationEmphasis } from './renderer/relationInteraction.ts';
import { updateSyntaxReveal } from './renderer/syntaxReveal.ts';
import { canopyPlacesInReplayFrame, selectCanopyReplayFrame } from './renderer/frameTreeLayout.ts';
import { drawTreeFrame } from './renderer/treeFrame.ts';
import { paintTreeNotes } from './annotations/noteInk';
import type { Annotation } from '../services/annotations.ts';
import ReplayPanel, { type ReplayKeep } from './ReplayPanel';
import LoadingMark from './LoadingMark';
import ReplayGrowthMark from './ReplayGrowthMark';
import { replayGrowthLevel } from '../replay/replayPanel.ts';
import { createTreeInkTextMeasure } from './treeInkTextMeasure';
import { createTreeLabelMeasure } from './treeLabelMeasure.ts';
import { createViewportSettler } from './treeViewport.ts';
import { createMeasuredRuns, watchTreeVisualizerFonts } from './treeVisualizerFonts';
import { useReplayPlaqueLayout } from './useReplayPlaqueLayout';
import { useTreeDirection } from './useTreeDirection';
import { useViewErrorHandler } from './ViewErrorBoundary';
import { guardViewCallback } from './viewErrorHandling.ts';

import type { AutoCameraState, TreeCameraState } from './renderer/cameraState.ts';

const NO_PLAYBACK_STEPS: PlaybackStep[] = [];

export type { TreeCameraState } from './renderer/cameraState.ts';

export interface TreeVisualizerProps {
  preparedReplay?: PreparedReplay;
  annotation?: Annotation;
  editingCopy?: boolean;
  /** A selection in the editor can be inspected with the same camera as a pinch. */
  inspectRef?: React.RefObject<((point: {x:number;y:number}, scale:number, event:Event) => void) | null>;
  manualCameraState?: React.RefObject<TreeCameraState | null>;
  data: SyntaxNode;
  animated?: boolean;
  /** Reviewers can choose the first frame before starting playback. */
  autoPlay?: boolean;
  /** Pause in place while a workspace control covers the tree. Closing it leaves Replay paused. */
  pausePlayback?: boolean;
  /** Open a demonstration at one authored relation; ordinary Replay starts at frame one. */
  initialReplayMoment?: { stageIndex: number; relationIndex: number };
  /** Restore a saved position against the current compiled Replay length. */
  initialReplayStep?: number;
  /** Offscreen prints share the SVG with Replay and have no hover or lighting layer. */
  printTarget?: 'paper' | 'export';
  onReplayStepChange?: (step: number) => void;
  derivationStages?: DerivationStage[];
  abstractionMode?: boolean;
  sentence?: string;
  inputTokens?: string[];
  /** The tree does not spell the sentence: marked from the first step, detailed at the end. */
  sentenceCheck?: SentenceCheck;
  /** Public Babel's star, shown in the Replay controls. */
  keep?: ReplayKeep;
  editControls?: React.ReactNode;
}

type RelationMoment = {
  stageIndex: number;
  relationIndex: number;
};

const TreeVisualizer: React.FC<TreeVisualizerProps> = ({
  data,
  animated = false,
  autoPlay = true,
  pausePlayback = false,
  initialReplayMoment,
  initialReplayStep,
  printTarget,
  onReplayStepChange,
  derivationStages,
  abstractionMode = false,
  sentence = '',
  inputTokens,
  sentenceCheck,
  preparedReplay,
  annotation,
  editingCopy = false,
  inspectRef,
  manualCameraState,
  keep, editControls
}) => {
  const reportViewError = useViewErrorHandler();
  const treeDirection = useTreeDirection(sentence);
  const svgRef = useRef<SVGSVGElement>(null);
  // An active D3 gesture must dispatch to the current frame's handler after a redraw.
  const zoomBehavior = useMemo(() => d3.zoom<SVGSVGElement, unknown>().scaleExtent([...CAMERA_ZOOM.userZoomExtent]), []);
  useLayoutEffect(() => {
    if (!editingCopy) return;
    // Two quick taps select and dismiss a label. D3 otherwise consumes the
    // second tap as a zoom before the editor can receive the click.
    const distance = zoomBehavior.tapDistance();
    zoomBehavior.tapDistance(0);
    return () => { zoomBehavior.tapDistance(distance); };
  }, [editingCopy, zoomBehavior]);
  const containerRef = useRef<HTMLDivElement>(null);
  const replayHeaderRef = useRef<HTMLDivElement>(null);
  const replayPanelRef = useRef<HTMLDivElement>(null);
  const [uiBounds, setUiBounds] = useState({ top: 0, right: 16, bottom: 16, headerBottom: 0, panelTop: Infinity, panelRight: Infinity });
  const ownManualCameraRef = useRef<TreeCameraState | null>(null);
  const manualCameraRef = manualCameraState ?? ownManualCameraRef;
  const autoCameraRef = useRef<AutoCameraState | null>(null);
  const cameraAnimationRef = useRef<{ stepIndex: number; endsAt: number } | null>(null);
  const relationPointerPositionRef = useRef<{ x: number; y: number } | null>(null);
  const relationHoverResolutionFrameRef = useRef<number | null>(null);
  const applyRelationEmphasisRef = useRef<(() => void) | null>(null);
  const terminalMorphRef = useRef<Map<string, { preText: string; postText: string; step: number; hideBefore: boolean }>>(new Map());
  const [dimensions, setDimensions] = useState({ width: 0, height: 0 });
  // A resize after the first painted frame settles before it is committed; the
  // painted tree keeps its frame until then. See createViewportSettler.
  const framePaintedRef = useRef(false);
  const viewportSettlerRef = useRef<ReturnType<typeof createViewportSettler> | null>(null);
  const measureUiBoundsRef = useRef<(() => void) | null>(null);
  const [fontLayoutPass, setFontLayoutPass] = useState(0);
  const fontText = useMemo(() => [...new Set(JSON.stringify([data, derivationStages, sentence]))].sort().join(''),
    [data, derivationStages, sentence]);
  const [settledFontText, setSettledFontText] = useState<string | null>(null);
  const trajectoryLabelMaskId = `trajectory-labels-${useId().replace(/:/g, '')}`;
  // Each font pass records the runs its measures are called with; a later face
  // load re-measures them to decide whether layout must be measured again.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- each font pass starts fresh measures.
  const measuredRuns = useMemo(() => createMeasuredRuns(), [fontLayoutPass]);
  const latestMeasuredRuns = useRef(measuredRuns);
  latestMeasuredRuns.current = measuredRuns;
  const measureCategoryText = useMemo(() => measuredRuns.track(() => {
    const context = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');
    if (context) context.font = CATEGORY_FONT;
    const cache = new Map<string, { args: [string]; result: number }>();
    const measure = (text: string) => {
      let cached = cache.get(text);
      if (!cached) cache.set(text, cached = { args: [text], result: context?.measureText(text).width ?? [...text].length * CATEGORY_FALLBACK_GLYPH_WIDTH });
      return cached.result;
    };
    return Object.assign(measure, { runs: () => cache.values() });
  }), [measuredRuns]);
  const measureTreeInk = useMemo(() => measuredRuns.track(() => createTreeInkTextMeasure(
    typeof document === 'undefined' ? undefined : document)), [measuredRuns]);
  const measureTreeLabel = useMemo(() => measuredRuns.track(() => createTreeLabelMeasure(
    typeof document === 'undefined' ? undefined : document)), [measuredRuns]);
  // Measured in untransformed SVG units, so a resize keeps the same measure.
  const measurePlaqueText = useMemo<PlaqueTextMeasure>(() => measuredRuns.track(() => {
    const cache = new Map<string, { args: Parameters<PlaqueTextMeasure>; result: ReturnType<PlaqueTextMeasure> }>();
    const measure = (text: string, style: Parameters<PlaqueTextMeasure>[1]) => {
      const key = JSON.stringify([text, style]);
      let cached = cache.get(key);
      if (!cached) cache.set(key, cached = { args: [text, style],
        result: withPlaqueTextMeasure(d3.select(svgRef.current!), measure => measure(text, style)) });
      return cached.result;
    };
    return Object.assign(measure, { runs: () => cache.values() });
  }), [measuredRuns]);
  const [fitRevision, setFitRevision] = useState(0);
  const [isAutoPlaying, setIsAutoPlaying] = useState(false);
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [hoveredRelationMoment, setHoveredRelationMoment] = useState<RelationMoment | null>(null);
  useEffect(() => watchTreeVisualizerFonts(document.fonts, () => {
    setSettledFontText(fontText);
    setFontLayoutPass(pass => pass + 1);
  }, fontText, () => latestMeasuredRuns.current.changed()), [fontText]);
  // The Canopy lays out the last Replay frame, so both views prepare Replay's playback.
  const { replayDerivationFrames, derivationReplayPlan, relationRenderPlan, committedDerivationVisualLinks,
    movementChainIndexCatalogue, playbackSteps: layoutPlaybackSteps } = useMemo(
      () => preparedReplay ?? prepareReplay({ derivationStages, sentence, inputTokens, includePlayback: true }),
      [preparedReplay, derivationStages, sentence, inputTokens]
    );
  // Only Replay plays its steps; the Canopy paints the completed tree.
  const playbackSteps = animated ? layoutPlaybackSteps : NO_PLAYBACK_STEPS;
  const treeLabelRuns = useMemo(() => settledFontText === fontText ? prepareTreeLabelRuns({
    replayDerivationFrames, derivationReplayPlan, relationRenderPlan, committedDerivationVisualLinks,
    movementChainIndexCatalogue, playbackSteps: layoutPlaybackSteps
  }, measureCategoryText) : undefined,
    [layoutPlaybackSteps, replayDerivationFrames, derivationReplayPlan, relationRenderPlan, committedDerivationVisualLinks,
      movementChainIndexCatalogue, measureCategoryText, settledFontText, fontText]);
  const initialStepIndex = initialReplayStepIndex(playbackSteps, initialReplayMoment, initialReplayStep);
  const [activeStepIndex, setActiveStepIndex] = useState(initialStepIndex);
  // The sentence check marks the analysis from the first step and shows its
  // reading lines and amber words where the tree is finished.
  const showsSentenceCheck = Boolean(sentenceCheck) && (!animated || activeStepIndex === playbackSteps.length - 1);
  const outOfOrderNodeIds = useMemo(() => new Set(sentenceCheck?.words.filter(word => word.outOfOrder)
    .flatMap(word => word.nodeIds) ?? []), [sentenceCheck]);
  const outOfOrderCount = sentenceCheck?.words.filter(word => word.outOfOrder).length ?? 0;
  // The input sentence as written, cut where an out-of-order word stands.
  const sentenceSpans = useMemo(() => {
    if (!sentenceCheck) return [];
    const chars = [...sentenceCheck.sentence.normalize('NFC')], spans: [string, boolean][] = [];
    let at = 0;
    for (const word of [...sentenceCheck.words].sort((a, b) => a.span[0] - b.span[0])) {
      if (word.span[0] > at) spans.push([chars.slice(at, word.span[0]).join(''), false]);
      spans.push([chars.slice(word.span[0], word.span[1]).join(''), word.outOfOrder]);
      at = word.span[1];
    }
    if (at < chars.length) spans.push([chars.slice(at).join(''), false]);
    return spans;
  }, [sentenceCheck]);
  // The tree's own reading as Babel checked it, its words found in tree order.
  const treeReadingSpans = useMemo(() => {
    if (!sentenceCheck) return [];
    const reading = sentenceCheck.treeReading, spans: [string, boolean][] = [];
    let at = 0;
    for (const word of sentenceCheck.words) {
      const start = reading.indexOf(word.text, at);
      if (start < 0) continue;
      if (start > at) spans.push([reading.slice(at, start), false]);
      spans.push([word.text, word.outOfOrder]);
      at = start + word.text.length;
    }
    if (at < reading.length) spans.push([reading.slice(at), false]);
    return spans;
  }, [sentenceCheck]);
  const openingSelectionRef = useRef<{ steps: typeof playbackSteps; startedAt: number } | null>(null);
  const collectionRevealRef = useRef<{ steps: typeof playbackSteps; stepIndex: number; startedAt: number } | null>(null);
  const hasDerivationFrames = replayDerivationFrames.length > 0;
  const derivationStagesSignature = useMemo(() => {
    const stages = Array.isArray(derivationStages) ? derivationStages : [];
    return stages.map((stage, index) => JSON.stringify({
      index,
      statement: stage.statement,
      stageRecord: stage.stageRecord,
      relations: stage.relations || [],
      workspaceForest: stage.workspaceForest || [],
      ...(stage.realizations ? { realizations: stage.realizations } : {})
    })).join('|');
  }, [derivationStages]);
  const derivationFramesSignature = useMemo(() => {
    const frames = replayDerivationFrames || [];
    return frames.map((frame, index) => JSON.stringify({
      index,
      frameId: frame.frameId,
      stepId: frame.stepId,
      recipe: frame.recipe,
      change: frame.change || null,
      workspaceForest: frame.workspaceForest || [],
      ...(frame.after?.realizations ? { realizations: frame.after.realizations } : {})
    })).join('|');
  }, [replayDerivationFrames]);
  const usesDerivationFrames = animated && replayDerivationFrames.length > 0;
  const canopyFollowsReplay = !animated && hasDerivationFrames && Boolean(layoutPlaybackSteps.at(-1)?.replayCanvasData);
  const layoutsReplay = usesDerivationFrames || canopyFollowsReplay;
  const committedDerivationFrameIndex = hasDerivationFrames
    ? replayDerivationFrames.length - 1
    : -1;
  const committedDerivationFrame = hasDerivationFrames && committedDerivationFrameIndex >= 0
    ? replayDerivationFrames[committedDerivationFrameIndex] || null
    : null;
  const movementProtectedNodeIds = useMemo(
    () => buildMovementProtectedNodeIds(committedDerivationVisualLinks),
    [committedDerivationVisualLinks]
  );
  const committedDerivationCanvasData = useMemo(() => {
    if (!layoutsReplay) return null;
    if (!committedDerivationFrame) {
      return {
        id: '__derivation_workspace_root__',
        label: DERIVATION_WORKSPACE_ROOT_LABEL,
        replayOrigin: { kind: 'workspace' },
        children: []
      } as SyntaxNode;
    }
    return buildRenderableDerivationCanvasData(
      committedDerivationFrame.workspaceForest || []
    );
  }, [committedDerivationFrame, layoutsReplay]);
  const committedCanonicalDerivationCanvasData = useMemo(() => {
    if (!usesDerivationFrames) return null;
    return buildRenderableCommittedCanvasData(
      data
    );
    // A new preparation rebuilds this canvas. Without the links an equal canvas would keep
    // its earlier identity, which is not proven neutral.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- rebuild for each preparation.
  }, [data, committedDerivationVisualLinks, usesDerivationFrames]);
  const replayInputTokens = useMemo(() => resolveSavedInputTokens(sentence, inputTokens), [sentence, inputTokens]);
  const firstSentenceReplayToken = String(replayInputTokens[0] || '').trim();
  const firstSentenceReplayDisplayToken = useMemo(
    () => firstSentenceReplayToken
      ? caseSurfaceInitial(firstSentenceReplayToken, 'upper')
      : '',
    [firstSentenceReplayToken]
  );
  const currentStepIndex = animated && playbackSteps.length > 0
    ? Math.min(activeStepIndex, playbackSteps.length - 1)
    : -1;
  const pendingPhraseFrontingSourceNodeIds = useMemo(() => {
    const sourceNodeIds = new Set<string>();
    playbackSteps.slice(Math.max(0, currentStepIndex + 1)).forEach((step) => {
      (Array.isArray(step.replayRelationLinks) ? step.replayRelationLinks : []).forEach((link) => {
        if (!isPhrasalReplayMovement(link)) return;
        const sourceNodeId = String(link?.sourceNodeId || '');
        if (sourceNodeId) sourceNodeIds.add(sourceNodeId);
      });
    });
    return sourceNodeIds;
  }, [currentStepIndex, playbackSteps]);
  const activeDerivationReplayStep = usesDerivationFrames && currentStepIndex >= 0
    ? playbackSteps[currentStepIndex]
    : null;
  const activeDerivationFrameIndex = usesDerivationFrames
    ? (
      Number.isInteger(activeDerivationReplayStep?.replayFrameIndex)
        ? Number(activeDerivationReplayStep?.replayFrameIndex)
        : committedDerivationFrameIndex
    )
    : -1;
  const activeDerivationFrame = usesDerivationFrames && activeDerivationFrameIndex >= 0
    ? replayDerivationFrames[activeDerivationFrameIndex] || null
    : null;
  const currentReplayStep = currentStepIndex >= 0 ? playbackSteps[currentStepIndex] : null;
  const currentReplayUsesFutureLayoutScaffold = Boolean(
    currentReplayStep?.replayUsesFutureLayoutScaffold
  );
  const currentReplayKind = String(currentReplayStep?.replayKind || '').trim();
  const currentReplayRelationIdentity = currentReplayKind === 'relation'
    ? currentReplayStep?.replayRelationIdentity
    : null;
  const activeRelationMoment = (() => {
    if (!currentReplayRelationIdentity) return null;
    const stageIndex = Number(currentReplayRelationIdentity.stageIndex);
    const relationIndex = Number(currentReplayRelationIdentity.relationIndex);
    return Number.isInteger(stageIndex) && Number.isInteger(relationIndex)
      ? { stageIndex, relationIndex }
      : null;
  })();
  const playedRelationIndices = animated
    ? playbackSteps.reduce((played, step, stepIndex) => {
      if (stepIndex > currentStepIndex || step.replayKind !== 'relation') return played;
      const identity = step.replayRelationIdentity;
      const stageIndex = Number(identity?.stageIndex);
      const relationIndex = Number(identity?.relationIndex);
      if (
        Number.isInteger(stageIndex)
        && Number.isInteger(relationIndex)
        && stageIndex === activeDerivationFrameIndex
      ) {
        played.add(relationIndex);
      }
      return played;
    }, new Set<number>())
    : null;
  const playedRelationIndicesAttribute = playedRelationIndices
    ? Array.from(playedRelationIndices).join(',')
    : '';
  const activeDerivationRelationLinks = useMemo(() => {
    if (!usesDerivationFrames) return [];
    const stepRelationLinks = Array.isArray(activeDerivationReplayStep?.replayRelationLinks)
      ? activeDerivationReplayStep.replayRelationLinks
      : [];
    return stepRelationLinks;
  }, [activeDerivationReplayStep, usesDerivationFrames]);
  const activeDerivationArrowLinks = useMemo(() => {
    if (!usesDerivationFrames) return [];
    const frameIndex = Number(activeDerivationFrameIndex);
    if (!Number.isInteger(frameIndex) || frameIndex < 0) return activeDerivationRelationLinks;
    return activeDerivationRelationLinks.filter((link) => {
      const stepIndex = Number(link?.stepIndex);
      return Number.isInteger(stepIndex) ? stepIndex <= frameIndex : true;
    });
  }, [activeDerivationFrameIndex, activeDerivationRelationLinks, usesDerivationFrames]);
  const traceDisplayFrame = usesDerivationFrames ? activeDerivationFrame : committedDerivationFrame;
  const traceDisplayFrameIndex = usesDerivationFrames ? activeDerivationFrameIndex : committedDerivationFrameIndex;
  const traceDisplayRelationLinks = usesDerivationFrames
    ? activeDerivationRelationLinks
    : committedDerivationVisualLinks;
  const traceDisplayChainIndices = useMemo(() => (
    traceDisplayFrame
      ? buildResolvedLinkChainIndices(
        traceDisplayFrame.workspaceForest || [],
        traceDisplayRelationLinks,
        traceDisplayFrameIndex,
        movementChainIndexCatalogue
      )
      : { terminals: new Map<string, string>(), phrases: new Map<string, string>() }
  ), [traceDisplayFrame, traceDisplayFrameIndex, traceDisplayRelationLinks, movementChainIndexCatalogue]);
  const traceDisplayIndexByNodeId = traceDisplayChainIndices.terminals;
  const phraseChainIndexByNodeId = traceDisplayChainIndices.phrases;
  useReplayStepDevBridge(playbackSteps, setActiveStepIndex, setIsAutoPlaying);

  const canvasData = useMemo(() => selectReplayCanvas({
    usesDerivationFrames, animated, stepCanvas: activeDerivationReplayStep?.replayCanvasData,
    activeForest: activeDerivationFrame?.workspaceForest,
    committedCanonicalCanvas: committedCanonicalDerivationCanvasData,
    committedDerivationCanvas: committedDerivationCanvasData, data
    // eslint-disable-next-line react-hooks/exhaustive-deps -- as above, a new preparation rebuilds the Canopy canvas.
  }), [
    activeDerivationFrame,
    activeDerivationReplayStep,
    animated,
    committedCanonicalDerivationCanvasData,
    committedDerivationCanvasData,
    committedDerivationVisualLinks,
    data,
    usesDerivationFrames
  ]);
  const replayVisibleNodeIdSet = useMemo(() => {
    if (!usesDerivationFrames) return null;
    const nodeIds = activeDerivationReplayStep?.replayVisibleNodeIds;
    if (!Array.isArray(nodeIds) || nodeIds.length === 0) return null;
    return new Set(nodeIds.map((id) => String(id || '')).filter(Boolean));
  }, [activeDerivationReplayStep, usesDerivationFrames]);
  const acceptedCompositionIsTreeFirst = isTreeFirstComposition(relationRenderPlan?.frames[activeDerivationFrameIndex]?.items ?? []);
  const stageLayoutGroups = useMemo(() => buildStageLayoutGroups(layoutPlaybackSteps, replayDerivationFrames),
    [layoutPlaybackSteps, replayDerivationFrames]);
  const layoutContent = useMemo(() => committedDerivationCanvasData && settledFontText === fontText ? {
    steps: layoutPlaybackSteps, stageIndex: 0, completedCanvas: committedDerivationCanvasData,
    plan: relationRenderPlan, direction: treeDirection, abstractionMode, protectedNodeIds: movementProtectedNodeIds,
    layoutGroups: stageLayoutGroups, measurePlaqueText, measureCategoryText, measureTreeInk, treeLabelRuns, measureTreeLabel
  } : null, [committedDerivationCanvasData, layoutPlaybackSteps, relationRenderPlan, abstractionMode, movementProtectedNodeIds,
    stageLayoutGroups, measurePlaqueText, measureCategoryText, measureTreeInk, treeDirection,
    settledFontText, fontText, treeLabelRuns, measureTreeLabel]);
  const viewport = useMemo(() => ({ ...dimensions, bounds: uiBounds }), [dimensions, uiBounds]);
  // The frame is drawn for the displayed viewport, which stays the earlier one
  // while a resize prepares a new layout.
  const { viewport: layoutViewport, schedule: replayPlaqueSchedule, coordinates: replayCoordinates, ready: plaqueLayoutReady,
    error: plaqueLayoutError, retry: retryPlaqueLayout } = useReplayPlaqueLayout(layoutContent, viewport,
    usesDerivationFrames ? activeDerivationFrameIndex : committedDerivationFrameIndex);
  const frameViewport = layoutViewport;
  // The Canopy paints at the last Replay frame's places, and waits for them as Replay does.
  const canopyPlaces = useMemo(() => {
    if (!canopyFollowsReplay || !layoutViewport || !canvasData) return null;
    const frame = selectCanopyReplayFrame(layoutPlaybackSteps, replayCoordinates, layoutViewport, stageLayoutGroups);
    return frame && canopyPlacesInReplayFrame(canvasData, frame, treeDirection, { measureCategoryText, measureTreeInk });
  }, [canopyFollowsReplay, layoutViewport, canvasData, layoutPlaybackSteps, replayCoordinates, stageLayoutGroups, treeDirection,
    measureCategoryText, measureTreeInk]);
  const stageLayoutSize = useMemo(() => (
    animated && usesDerivationFrames && frameViewport
      ? stageTreeLayoutSize(playbackSteps, activeDerivationFrameIndex, frameViewport.width, frameViewport.height, stageLayoutGroups)
      : null
  ), [animated, usesDerivationFrames, playbackSteps, activeDerivationFrameIndex, frameViewport, stageLayoutGroups]);
  // An empty stage paints no syntax, so it needs no coordinates. A Canopy the
  // last frame cannot place is the same layout fault, never another layout.
  const missingReplayCoordinates = Boolean(layoutContent && plaqueLayoutReady && canvasData && (usesDerivationFrames
    ? !replayCoordinates?.get(activeDerivationFrameIndex)?.has(canvasData) : canopyFollowsReplay && !canopyPlaces));
  const layoutReady = settledFontText === fontText && dimensions.width > 0 && plaqueLayoutReady && !missingReplayCoordinates;
  const stagePlaqueLayout = useMemo(() => selectReplayPlaqueLayout(replayPlaqueSchedule, activeDerivationFrameIndex),
    [replayPlaqueSchedule, activeDerivationFrameIndex]);
  const activePlaqueLayout = useMemo(() => selectReplayPlaqueLayout(replayPlaqueSchedule, activeDerivationFrameIndex,
    currentStepIndex >= 0 ? currentStepIndex : undefined), [replayPlaqueSchedule, activeDerivationFrameIndex, currentStepIndex]);
  const completedReplayStep = currentStepIndex === playbackSteps.length - 1
    && playbackSteps[currentStepIndex]?.replayKind === 'macro' ? currentStepIndex : undefined;
  const stageCameraFit = useMemo(() => {
    if (!layoutReady || !animated || !usesDerivationFrames || !activeDerivationFrame || !frameViewport?.width) return null;
    return buildStageCameraFit({
      steps: playbackSteps, stageIndex: activeDerivationFrameIndex,
      stepIndex: completedReplayStep,
      completedCanvas: buildRenderableDerivationCanvasData(activeDerivationFrame.workspaceForest || []),
      plan: relationRenderPlan, width: frameViewport.width, height: frameViewport.height, direction: treeDirection, abstractionMode, protectedNodeIds: movementProtectedNodeIds,
      plaqueSchedule: replayPlaqueSchedule, coordinates: replayCoordinates, layoutGroups: stageLayoutGroups,
      measurePlaqueText, measureCategoryText, measureTreeInk, treeLabelRuns, measureTreeLabel
    });
  }, [layoutReady, animated, usesDerivationFrames, activeDerivationFrame, activeDerivationFrameIndex, completedReplayStep,
    playbackSteps, relationRenderPlan, frameViewport, abstractionMode, movementProtectedNodeIds,
    replayPlaqueSchedule, replayCoordinates, stageLayoutGroups, measurePlaqueText, measureCategoryText, measureTreeInk, treeLabelRuns,
    measureTreeLabel, treeDirection]);
  const stageCameraBounds = stageCameraFit?.bounds ?? null;
  const stagePlaqueContainmentBounds = stageCameraFit?.containment ?? null;
  const finishedPicture = stageCameraFit?.picture ?? null;
  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const controls = Array.from<HTMLElement>(container.closest('[data-babel-workspace]')?.querySelectorAll<HTMLElement>('[data-babel-tree-controls]') || []);
    const measure = guardViewCallback(() => {
      const canvas = container.getBoundingClientRect();
      // Obstacles of a resizing canvas commit together with its settled size.
      // Either observer may report first, so compare the canvas itself too.
      const settler = viewportSettlerRef.current, settled = settler?.committed;
      if (framePaintedRef.current && (settler?.pending || !settled
        || Math.abs(container.clientWidth - settled.width) >= 1 || Math.abs(container.clientHeight - settled.height) >= 1)) return;
      const next = { top: 0, right: 16, bottom: 16, headerBottom: 0, panelTop: Infinity, panelRight: Infinity };
      controls.forEach((element) => {
        if (element.getAttribute('aria-hidden') === 'true' || !element.getClientRects().length) return;
        const rect = element.getBoundingClientRect();
        if (element.dataset.babelTreeControls === 'right') next.right = Math.max(next.right, canvas.right - rect.left + 12);
        if (element.dataset.babelTreeControls === 'bottom') next.bottom = Math.max(next.bottom, canvas.bottom - rect.top + 12);
        if (element.dataset.babelTreeControls === 'top') next.top = Math.max(next.top, rect.bottom - canvas.top + 12);
      });
      next.headerBottom = replayHeaderRef.current ? replayHeaderRef.current.getBoundingClientRect().bottom - canvas.top : 0;
      const panel = replayPanelRef.current?.getBoundingClientRect();
      if (panel) Object.assign(next, { panelTop: panel.top - canvas.top, panelRight: panel.right - canvas.left });
      setUiBounds(previous => Object.keys(next).every(key => Math.abs(next[key as keyof typeof next] - previous[key as keyof typeof next]) < 0.5 || next[key as keyof typeof next] === previous[key as keyof typeof next]) ? previous : next);
    }, reportViewError);
    const observer = new ResizeObserver(measure);
    [container, replayHeaderRef.current, replayPanelRef.current, ...controls].forEach(element => { if (element) observer.observe(element); });
    controls.forEach(element => element.addEventListener('transitionend', measure));
    measureUiBoundsRef.current = measure;
    measure();
    return () => {
      observer.disconnect();
      controls.forEach(element => element.removeEventListener('transitionend', measure));
    };
  });
  useEffect(() => {
    if (!containerRef.current) return;
    const observeTarget = containerRef.current;
    const settler = createViewportSettler({
      painted: () => framePaintedRef.current,
      schedule: (callback, delay) => window.setTimeout(guardViewCallback(callback, reportViewError), delay),
      cancel: id => window.clearTimeout(id),
      apply: (size) => {
        // A new object refits even when a burst returned to the committed size.
        setDimensions({ ...size });
        measureUiBoundsRef.current?.();
      }
    });
    viewportSettlerRef.current = settler;
    const resizeObserver = new ResizeObserver(guardViewCallback((entries: ResizeObserverEntry[]) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        if (width > 0 && height > 0) settler.observe({ width, height });
      }
      // Capture readiness must not accept the pre-resize frame. The draw that
      // paints the settled viewport removes this marker.
      if (settler.pending) svgRef.current?.setAttribute('data-babel-viewport-pending', 'true');
    }, reportViewError));
    resizeObserver.observe(observeTarget);
    return () => {
      resizeObserver.unobserve(observeTarget);
      settler.dispose();
      viewportSettlerRef.current = null;
    };
  }, [reportViewError]);

  useEffect(() => {
    const start = replayStartState({ animated, autoPlay, stepCount: playbackSteps.length, initialStepIndex });
    setActiveStepIndex(start.stepIndex);
    setIsAutoPlaying(start.isPlaying);
  }, [animated, autoPlay, initialStepIndex, playbackSteps, data, derivationFramesSignature]);

  useEffect(() => {
    setHoveredRelationMoment(null);
  }, [activeStepIndex]);

  useEffect(() => {
    if (animated && playbackSteps.length > 0) onReplayStepChange?.(activeStepIndex);
  }, [animated, playbackSteps, activeStepIndex, onReplayStepChange]);

  useEffect(() => () => {
    if (relationHoverResolutionFrameRef.current !== null) {
      window.cancelAnimationFrame(relationHoverResolutionFrameRef.current);
    }
  }, []);

  useEffect(() => {
    if (!animated || !isAutoPlaying || playbackSteps.length === 0) {
      return;
    }

    if (pausePlayback || activeStepIndex >= playbackSteps.length - 1) {
      setIsAutoPlaying(false);
      return;
    }

    if (!layoutReady || isScrubbing) return;
    const timer = window.setTimeout(() => {
      setActiveStepIndex((index) => Math.min(index + 1, playbackSteps.length - 1));
    }, STEP_DELAY_MS);

    return () => window.clearTimeout(timer);
  }, [layoutReady, activeStepIndex, animated, isAutoPlaying, isScrubbing, pausePlayback, playbackSteps]);

  useEffect(() => {
    if (!isScrubbing) return;

    const clearScrubState = () => setIsScrubbing(false);
    // WebKit can blur the range itself as a drag starts. Only losing the
    // window or ending the gesture should release the knob.
    window.addEventListener('blur', clearScrubState);
    window.addEventListener('pointerup', clearScrubState);
    window.addEventListener('pointercancel', clearScrubState);
    window.addEventListener('mouseup', clearScrubState);
    window.addEventListener('touchend', clearScrubState);
    window.addEventListener('touchcancel', clearScrubState);

    return () => {
      window.removeEventListener('blur', clearScrubState);
      window.removeEventListener('pointerup', clearScrubState);
      window.removeEventListener('pointercancel', clearScrubState);
      window.removeEventListener('mouseup', clearScrubState);
      window.removeEventListener('touchend', clearScrubState);
      window.removeEventListener('touchcancel', clearScrubState);
    };
  }, [isScrubbing]);

  // Reveal rewrites terminal text on the painted SVG before the passive redraw,
  // removing indices the previous frame's deferred drawing added. A viewport
  // change does not alter reveal state, so it must not run this on the old frame.
  useLayoutEffect(() => {
    if (!svgRef.current) return;
    if (!layoutReady) {
      d3.select(svgRef.current).attr('data-babel-rendered-step', null);
      return;
    }
    if (!canvasData) return;
    updateSyntaxReveal({
      animated,
      activeStepIndex,
      usesDerivationFrames,
      svgRef,
      traceDisplayIndexByNodeId,
      traceDisplayFrame,
      traceDisplayRelationLinks,
      traceDisplayFrameIndex,
      canvasData,
      replayVisibleNodeIdSet,
      currentReplayStep,
      firstSentenceReplayToken,
      activeDerivationArrowLinks,
      pendingPhraseFrontingSourceNodeIds,
      firstSentenceReplayDisplayToken,
      terminalMorphRef
    });
    // The current step and pending fronting sources follow the listed step and step count, or
    // change with a new preparation. Adding them is likely neutral but unproven.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- deliberately keyed; see above.
  }, [
    activeDerivationArrowLinks,
    layoutReady,
    activeDerivationFrame,
    activeDerivationFrameIndex,
    activeDerivationRelationLinks,
    activeStepIndex,
    animated,
    canvasData,
    data,
    fontLayoutPass,
    abstractionMode,
    firstSentenceReplayDisplayToken,
    firstSentenceReplayToken,
    replayVisibleNodeIdSet,
    traceDisplayFrame,
    traceDisplayFrameIndex,
    traceDisplayRelationLinks,
    traceDisplayIndexByNodeId,
    usesDerivationFrames,
    playbackSteps.length
  ]);

  useEffect(() => {
    if (!layoutReady || !svgRef.current || !frameViewport?.width) return;
    if (!canvasData) {
      // An empty authored stage paints an empty canvas.
      d3.select(svgRef.current).selectAll('*').remove();
      svgRef.current.setAttribute('data-babel-rendered-step', String(activeStepIndex));
      framePaintedRef.current = true;
      if (frameViewport.width === dimensions.width && frameViewport.height === dimensions.height
        && !viewportSettlerRef.current?.pending) svgRef.current.removeAttribute('data-babel-viewport-pending');
      return;
    }

    const disposeFrame = drawTreeFrame({
      layout: {
        dimensions: frameViewport,
        canvasData,
        abstractionMode,
        movementProtectedNodeIds,
        stageLayoutSize,
        replayCoordinates,
        canopyPlaces,
        treeDirection,
        activePlaqueLayout,
        uiBounds: frameViewport.bounds,
        stageCameraBounds,
        finishedPicture,
        stagePlaqueContainmentBounds
      }, replay: {
        activeStepIndex,
        animated,
        usesDerivationFrames,
        activeDerivationFrameIndex,
        replayVisibleNodeIdSet,
        activeDerivationFrame,
        currentReplayUsesFutureLayoutScaffold,
        playbackSteps,
        traceDisplayIndexByNodeId,
        phraseChainIndexByNodeId,
        traceDisplayFrame,
        traceDisplayRelationLinks,
        traceDisplayFrameIndex,
        activeDerivationArrowLinks,
        firstSentenceReplayToken,
        firstSentenceReplayDisplayToken,
        terminalMorphRef,
        measureCategoryText,
        measureTreeInk,
        currentReplayStep,
        pendingPhraseFrontingSourceNodeIds,
        hasDerivationFrames,
        completedReplayStep,
        outOfOrderNodeIds: showsSentenceCheck ? outOfOrderNodeIds : undefined
      }, relations: {
        relationRenderPlan,
        playedRelationIndices,
        activeRelationMoment,
        acceptedCompositionIsTreeFirst,
        // The Library prints a single frame while the reader is walking.
        // Its labels already have SVG measurements from this font pass.
        measurePlaqueText: printTarget === 'paper' ? measurePlaqueText : undefined,
        stepLabelRuns: animated ? () => treeLabelRunsForStep({
          replayDerivationFrames, derivationReplayPlan, relationRenderPlan, committedDerivationVisualLinks,
          movementChainIndexCatalogue, playbackSteps: layoutPlaybackSteps
        }, activeStepIndex, measureCategoryText, { includeRelationIndices: true }) : undefined
      }, camera: { zoomBehavior, cameraAnimationRef, manualCameraRef, data, derivationStagesSignature, autoCameraRef, fitRevision }, lifecycle: {
        svgRef,
        printTarget,
        containerRef,
        reportViewError,
        openingSelectionRef,
        trajectoryLabelMaskId,
        applyRelationEmphasisRef,
        collectionRevealRef
      }
    });
    framePaintedRef.current = true;
    // A frame held for an earlier viewport keeps the marker until its replacement is drawn.
    if (frameViewport.width === dimensions.width && frameViewport.height === dimensions.height
      && !viewportSettlerRef.current?.pending) svgRef.current.removeAttribute('data-babel-viewport-pending');
    return disposeFrame;
    // Redraw only for the listed inputs. The others are refs, stable handlers, values derived from
    // listed inputs, or objects rebuilt every render, which would redraw on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- deliberately keyed; see above.
  }, [
    layoutReady,
    printTarget,
    showsSentenceCheck,
    outOfOrderNodeIds,
    replayCoordinates,
    canopyPlaces,
    zoomBehavior,
    activeDerivationFrame,
    activeDerivationFrameIndex,
    activeDerivationArrowLinks,
    activeDerivationRelationLinks,
    activeStepIndex,
    canvasData,
    currentReplayUsesFutureLayoutScaffold,
    stageCameraBounds,
    finishedPicture,
    stagePlaqueContainmentBounds,
    stagePlaqueLayout,
    activePlaqueLayout,
    stageLayoutSize,
    treeDirection,
    acceptedCompositionIsTreeFirst,
    frameViewport,
    fontLayoutPass,
    treeLabelRuns,
    measureTreeLabel,
    fitRevision,
    animated,
    abstractionMode,
    derivationFramesSignature,
    activeRelationMoment?.stageIndex,
    activeRelationMoment?.relationIndex,
    movementProtectedNodeIds,
    replayVisibleNodeIdSet,
    traceDisplayFrame,
    traceDisplayFrameIndex,
    traceDisplayRelationLinks,
    traceDisplayIndexByNodeId,
    usesDerivationFrames,
    relationRenderPlan
  ]);

  React.useImperativeHandle(inspectRef, () => (point, scale, event) => {
    const svg = svgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const top = (replayHeaderRef.current?.getBoundingClientRect().bottom ?? rect.top) - rect.top;
    const bottom = (replayPanelRef.current?.getBoundingClientRect().top ?? rect.bottom) - rect.top;
    const [min, max] = zoomBehavior.scaleExtent();
    const transform = d3.zoomIdentity.translate(rect.width/2, (top+bottom)/2)
      .scale(Math.max(min, Math.min(max, scale))).translate(-point.x, -point.y);
    // d3-zoom takes an optional fourth argument for the initiating event.
    // Pass it through so a later frame treats this as the reader's own zoom.
    const move: (...args: [...Parameters<typeof zoomBehavior.transform>, Event?]) => void = zoomBehavior.transform;
    move(d3.select(svg), transform, undefined, event);
  }, [zoomBehavior]);

  // The D3 frame owns its contents. Put notes in its camera group after
  // every redraw so Replay, paper and exported images use the same ink.
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg || !annotation || !layoutReady) return;
    return paintTreeNotes(svg, annotation, currentReplayStep);
  }, [annotation, currentReplayStep, layoutReady]);

  // Hover emphasis is applied directly to the mounted relation elements.
  // Keeping it out of the D3 render effect preserves the user's exact zoom
  // and pan transform while the pointer moves between relations.
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const applyInteractiveEmphasis = () => applyRelationEmphasis(svg, activeRelationMoment, hoveredRelationMoment);
    applyRelationEmphasisRef.current = applyInteractiveEmphasis;
    applyInteractiveEmphasis();
    const deferredEmphasisFrame = window.requestAnimationFrame(guardViewCallback(applyInteractiveEmphasis, reportViewError));
    return () => window.cancelAnimationFrame(deferredEmphasisFrame);
    // Keyed by the moments' fields because the objects are rebuilt every render; reportViewError
    // is the boundary's stable handler.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- deliberately keyed; see above.
  }, [
    activeRelationMoment?.stageIndex,
    activeRelationMoment?.relationIndex,
    hoveredRelationMoment?.stageIndex,
    hoveredRelationMoment?.relationIndex
  ]);

  const canStepBackward = animated && playbackSteps.length > 0 && activeStepIndex > 0;
  const canStepForward = animated && playbackSteps.length > 0 && activeStepIndex < playbackSteps.length - 1;
  const activeDerivationStepLabel = String(currentReplayStep?.stepId || '');
  const activeReplayProgressLabel = String(currentReplayStep?.replayProgressLabel || '').trim();
  const replayCountOnly = Boolean(animated && !sentenceCheck && !abstractionMode && playbackSteps.length > 0);
  const activeStageDisplayLabel = activeReplayProgressLabel
    || (activeDerivationStepLabel ? `Derivation Step ${activeDerivationStepLabel}` : '');

  const handlePrevStep = () => {
    setIsScrubbing(false);
    setIsAutoPlaying(false);
    setActiveStepIndex((index) => Math.max(0, index - 1));
  };

  const handleNextStep = () => {
    setIsScrubbing(false);
    setIsAutoPlaying(false);
    setActiveStepIndex((index) => Math.min(playbackSteps.length - 1, index + 1));
  };

  const handleTogglePlayback = () => {
    if (!animated || playbackSteps.length === 0) return;
    setIsScrubbing(false);
    if (activeStepIndex >= playbackSteps.length - 1) {
      setActiveStepIndex(0);
      setIsAutoPlaying(true);
      return;
    }
    setIsAutoPlaying((playing) => !playing);
  };

  const focusRelationAtPointerTarget = guardViewCallback((
    target: EventTarget | null,
    clientX: number,
    clientY: number
  ) => {
    const svg = svgRef.current;
    relationPointerPositionRef.current = { x: clientX, y: clientY };
    const element = target instanceof Element ? target : null;
    const relationHost = element?.closest<SVGGElement>(
      '.vr-item[data-vr-stage-index][data-vr-relation-index]'
    );
    if (!svg || !relationHost || !svg.contains(relationHost)) {
      if (relationHoverResolutionFrameRef.current !== null) {
        window.cancelAnimationFrame(relationHoverResolutionFrameRef.current);
      }
      relationHoverResolutionFrameRef.current = window.requestAnimationFrame(guardViewCallback(() => {
        relationHoverResolutionFrameRef.current = null;
        const pointer = relationPointerPositionRef.current;
        const postRedrawTarget = pointer
          ? document.elementFromPoint(pointer.x, pointer.y)
          : null;
        const postRedrawRelationHost = postRedrawTarget?.closest<SVGGElement>(
          '.vr-item[data-vr-stage-index][data-vr-relation-index]'
        );
        if (!postRedrawRelationHost || !svg?.contains(postRedrawRelationHost)) {
          setHoveredRelationMoment((current) => current === null ? current : null);
          return;
        }
        const postRedrawStageIndex = Number(postRedrawRelationHost.dataset.vrStageIndex);
        const postRedrawRelationIndex = Number(postRedrawRelationHost.dataset.vrRelationIndex);
        if (!Number.isInteger(postRedrawStageIndex) || !Number.isInteger(postRedrawRelationIndex)) return;
        setHoveredRelationMoment((current) => (
          current?.stageIndex === postRedrawStageIndex
            && current.relationIndex === postRedrawRelationIndex
            ? current
            : { stageIndex: postRedrawStageIndex, relationIndex: postRedrawRelationIndex }
        ));
      }, reportViewError));
      return;
    }
    if (relationHoverResolutionFrameRef.current !== null) {
      window.cancelAnimationFrame(relationHoverResolutionFrameRef.current);
      relationHoverResolutionFrameRef.current = null;
    }
    const stageIndex = Number(relationHost.dataset.vrStageIndex);
    const relationIndex = Number(relationHost.dataset.vrRelationIndex);
    if (!Number.isInteger(stageIndex) || !Number.isInteger(relationIndex)) return;
    setHoveredRelationMoment((current) => (
      current?.stageIndex === stageIndex && current.relationIndex === relationIndex
        ? current
        : { stageIndex, relationIndex }
    ));
  }, reportViewError);

  return (
    <div
      ref={containerRef}
      tabIndex={animated ? 0 : undefined}
      onKeyDown={(event) => {
        if (!animated || event.altKey || event.ctrlKey || event.metaKey) return;
        if (event.target instanceof HTMLElement && event.target.closest('input, button, select, textarea, [contenteditable="true"]')) return;
        if (event.key === 'ArrowLeft' && canStepBackward) {
          event.preventDefault();
          handlePrevStep();
        } else if (event.key === 'ArrowRight' && canStepForward) {
          event.preventDefault();
          handleNextStep();
        }
      }}
      onPointerMove={(event) => {
        if (event.pointerType === 'touch' || event.buttons !== 0) return;
        focusRelationAtPointerTarget(event.target, event.clientX, event.clientY);
      }}
      onPointerLeave={(event) => {
        focusRelationAtPointerTarget(null, event.clientX, event.clientY);
      }}
      onMouseMove={(event) => {
        if (event.buttons !== 0) return;
        focusRelationAtPointerTarget(event.target, event.clientX, event.clientY);
      }}
      onMouseLeave={(event) => {
        focusRelationAtPointerTarget(null, event.clientX, event.clientY);
      }}
      className="w-full h-full overflow-hidden border-2 border-white/5 rounded-[3rem] tree-canvas-bg shadow-2xl relative focus:outline-none"
    >
      <div
        ref={replayHeaderRef}
        data-babel-replay-header="true"
        className="babel-replay-header absolute pointer-events-none z-10 opacity-75 select-none"
        // The camera fits the tree below the header's bottom edge. Showing only
        // the step count, it keeps the 36.5px of the two lines it replaced, so
        // the fitted area is unchanged.
        style={{ top: Math.max(24, uiBounds.top), right: uiBounds.right, minHeight: replayCountOnly ? 36.5 : undefined }}
      >
        {/* While Replay plays a valid analysis, the step count is the header's only line. */}
        {!replayCountOnly && <div className={`text-[10px] font-black uppercase tracking-[0.6em] flex items-center gap-3 ${sentenceCheck ? 'text-amber-400' : 'text-emerald-500'}`}>
          <div className={`w-2 h-2 rounded-full ${abstractionMode || sentenceCheck ? 'bg-amber-500 shadow-[0_0_15px_#f59e0b]' : 'bg-emerald-500 shadow-[0_0_15px_#10b981]'}`}></div>
          {sentenceCheck ? `INVALID ANALYSIS \u00b7 ${outOfOrderCount} ${outOfOrderCount === 1 ? 'WORD' : 'WORDS'} OUT OF ORDER`
            : abstractionMode ? 'CONSTITUENT GLYPHING ACTIVE' : 'ARBORETUM CANOPY'}
        </div>}
        {animated && playbackSteps.length > 0 && (
          <div className={`${replayCountOnly ? 'text-[10px] md:text-[11px] flex items-center gap-3' : 'text-[9px] mt-2'} font-black text-emerald-500 uppercase tracking-[0.35em]`}>
            {replayCountOnly && <ReplayGrowthMark level={replayGrowthLevel(activeStepIndex, playbackSteps.length)} complete={activeStepIndex >= playbackSteps.length - 1} />}
            Replay Frame {activeStepIndex + 1}/{playbackSteps.length}
            {activeStageDisplayLabel ? ` \u00b7 ${activeStageDisplayLabel}` : ''}
          </div>
        )}
        {sentenceCheck && showsSentenceCheck && (
          <dl data-babel-sentence-check="true" className="mt-3 grid grid-cols-[auto,1fr] items-baseline gap-x-4 gap-y-0.5">
            <dt className="text-[8px] font-black uppercase tracking-[0.3em] text-emerald-100/80">Sentence</dt>
            <dd className="serif italic text-[15px] text-emerald-50/80">
              {sentenceSpans.map(([text, outOfOrderSpan], index) => (
                <span key={index} className={outOfOrderSpan ? 'text-amber-400' : undefined}>{text}</span>
              ))}
            </dd>
            <dt className="text-[8px] font-black uppercase tracking-[0.3em] text-emerald-100/80">Model&apos;s tree</dt>
            <dd className="serif italic text-[15px] text-emerald-50/80">
              {treeReadingSpans.map(([text, outOfOrderSpan], index) => (
                <span key={index} className={outOfOrderSpan ? 'text-amber-400' : undefined}>{text}</span>
              ))}
            </dd>
          </dl>
        )}
      </div>
      {animated && playbackSteps.length > 0 && (
        <ReplayPanel
          panelRef={replayPanelRef}
          bottom={uiBounds.bottom}
          right={uiBounds.right}
          currentReplayKind={currentReplayKind}
          activeRelationMoment={activeRelationMoment}
          playedRelationIndicesAttribute={playedRelationIndicesAttribute}
          activeStep={currentReplayStep}
          playbackSteps={playbackSteps}
          derivationStages={derivationStages}
          sentence={sentence}
          inputTokens={replayInputTokens}
          activeStepIndex={activeStepIndex}
          canStepBackward={canStepBackward}
          canStepForward={canStepForward}
          isAutoPlaying={isAutoPlaying}
          isScrubbing={isScrubbing}
          handlePrevStep={handlePrevStep}
          handleNextStep={handleNextStep}
          handleTogglePlayback={handleTogglePlayback}
          onFit={() => { manualCameraRef.current = null; setFitRevision(value => value + 1); }}
          onPause={() => setIsAutoPlaying(false)}
          onScrubbingChange={setIsScrubbing}
          onStepChange={setActiveStepIndex}
          keep={keep} editControls={editControls}
        />
      )}
      {!layoutReady && <div className="absolute inset-0 z-20 flex items-center justify-center bg-[#03130e]/90">
        {plaqueLayoutError || missingReplayCoordinates ? <div role="alert" className="text-center text-emerald-100">
          <p>Could not lay out this tree.</p>
          <button type="button" onClick={retryPlaqueLayout} className="mt-3 underline">Retry</button>
        </div> : printTarget !== 'paper' && <div role="status" aria-label="Loading">
          <div className="babel-preparation-mark"><LoadingMark compact /></div>
        </div>}
      </div>}
      <svg
        ref={svgRef}
        data-babel-tree="true"
        onDoubleClickCapture={editingCopy ? event => event.stopPropagation() : undefined}
        data-babel-hovered-relation-stage-index={hoveredRelationMoment?.stageIndex}
        data-babel-hovered-relation-index={hoveredRelationMoment?.relationIndex}
        className="cursor-grab active:cursor-grabbing w-full h-full block"
      />
      <style>{`
        .derivation-slider {
          -webkit-appearance: none;
          appearance: none;
          background: transparent;
          cursor: pointer;
        }
        .derivation-slider:focus {
          outline: none;
        }
        .derivation-slider:focus-visible {
          outline: 2px solid #6ee7b7;
          outline-offset: 2px;
          border-radius: 6px;
        }
        .derivation-slider::-webkit-slider-runnable-track {
          height: 100%;
          background: transparent;
        }
        .derivation-slider::-webkit-slider-thumb {
          -webkit-appearance: none;
          appearance: none;
          width: 1px;
          height: 1px;
          opacity: 0;
        }
        .derivation-slider::-moz-range-track {
          height: 100%;
          background: transparent;
          border: 0;
        }
        .derivation-slider::-moz-range-thumb {
          width: 1px;
          height: 1px;
          opacity: 0;
          border: 0;
        }
      `}</style>
    </div>
  );
};

export default TreeVisualizer;
