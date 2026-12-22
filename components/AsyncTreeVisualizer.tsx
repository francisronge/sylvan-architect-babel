import React, { useEffect, useMemo, useRef, useState } from 'react';
import TreeVisualizer, { type TreeCameraState, type TreeVisualizerProps } from './TreeVisualizer';
import LoadingMark from './LoadingMark';
import { startReplayPreparation } from '../replay/replayWorkerClient.ts';
import { shownDerivation } from '../replay/foldPhrases.ts';
import { buildDerivationCanvasData } from '../replay/workspaceRoot.ts';
import type { PreparedReplay, ReplayPreparationInput } from '../replay/prepareReplay.ts';
import ViewErrorBoundary, { ViewFailure } from './ViewErrorBoundary';

type AsyncTreeVisualizerProps = Omit<TreeVisualizerProps, 'preparedReplay' | 'manualCameraState'>;

// Both views use the same renderer and compiler. Keep them behind one
// retryable import so a failed shared download cannot strand either view.
export { default as AnnotatedReplay } from './annotations/AnnotatedReplay';

const PreparedTreeVisualizer: React.FC<AsyncTreeVisualizerProps> = (props) => {
  const manualCameraState = useRef<TreeCameraState | null>(null);
  const { folded, hiddenRelations, placements } = props.annotation ?? {};
  // A reader's copy can fold phrases and hide relations. Its notes and title
  // change neither, and never prepare the Replay again.
  const shown = useMemo(() => shownDerivation(props, props.sentence ?? '', props.inputTokens),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the three fields it reads.
    [props.derivationStages, props.sentence, props.inputTokens, folded, hiddenRelations, placements]);
  const input = useMemo<ReplayPreparationInput>(() => ({
    ...shown,
    sentence: props.sentence ?? '',
    inputTokens: props.inputTokens,
    // The Canopy lays out the last Replay frame, so it needs the playback too.
    includePlayback: true
  // Each view still mounts its own tree from its own preparation.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- switching views prepares again.
  }), [shown, props.sentence, props.inputTokens, props.animated]);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{
    input: ReplayPreparationInput; attempt: number; result?: PreparedReplay; error?: Error;
  } | null>(null);
  useEffect(() => startReplayPreparation(input,
    result => setState({ input, attempt, result }),
    error => setState({ input, attempt, error })
  ), [input, attempt]);
  // An old analysis must disappear immediately, before effect cleanup runs.
  const current = state?.input === input && state.attempt === attempt ? state : null;
  if (current?.result) return <TreeVisualizer {...props} {...(folded?.length ? {
    derivationStages: shown.derivationStages, data: buildDerivationCanvasData(shown.derivationStages.at(-1)!.workspaceForest)! } : {})} preparedReplay={current.result} manualCameraState={manualCameraState} />;
  if (current?.error) return <ViewFailure error={current.error} title="Could not prepare this view."
    onRetry={() => setAttempt(value => value + 1)} />;
  return <div className="w-full h-full flex flex-col items-center justify-center gap-4 text-emerald-200">
    <div role="status" aria-label="Loading">
      <div className="babel-preparation-mark"><LoadingMark compact /></div>
    </div>
  </div>;
};

const AsyncTreeVisualizer: React.FC<AsyncTreeVisualizerProps> = (props) => {
  // eslint-disable-next-line react-hooks/exhaustive-deps -- each new input makes a new key, which resets the boundary.
  const resetKey = useMemo(() => ({}), [props.data, props.derivationStages, props.sentence, props.inputTokens, props.animated]);
  return <ViewErrorBoundary resetKey={resetKey}><PreparedTreeVisualizer {...props} /></ViewErrorBoundary>;
};

export default AsyncTreeVisualizer;
