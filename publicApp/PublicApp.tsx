import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useGeneration } from '../hooks/useGeneration';
import { useLibraryProgress, useTreeBank } from '../hooks/useTreeBank';
import { useFullscreen } from '../hooks/useFullscreen';
import { submittedGenerationRequest, type GenerationRequest } from '../services/generationState';
import { parseSentenceInBackground, type ParseServiceError } from '../services/parseService';
import { claimParse, rememberParse, type HeldParse } from '../services/pendingParses';
import { deriveAnalysisDisplay } from '../services/analysisDisplay';
import { reopenedReplayStep } from '../services/treeBankRecords';
import type { ParseBundle, ParseResult } from '../types';
import CopyReplay from '../components/annotations/CopyReplay';
import TreeVisualizer, { preloadTreeVisualizer } from '../components/LazyTreeVisualizer';
import ViewErrorBoundary from '../components/ViewErrorBoundary';
import ForestBackdrop from '../components/ForestBackdrop';
import { TreeBankView, TreeBankDeleteDialog, type TreeBankViewProps } from '../components/TreeBankView';
import BabelTitle from '../components/workspace/BabelTitle';
import TreeBankBranch from '../components/workspace/TreeBankBranch';
import SentenceBar from '../components/workspace/SentenceBar';
import PrivacyPeek from '../components/workspace/PrivacyPeek';
import ParseBough from './ParseBough';
import { EmptyWorkspace } from '../components/workspace/WorkspaceStates';
import WaitingTree from '../components/workspace/WaitingTree';
import FailureScreen from '../components/workspace/FailureScreen';
import { PUBLIC_GENERATION } from './publicGeneration';
import { loadFarmerTree } from './farmerTree';
import { PLACEHOLDER_SENTENCE } from '../components/workspace/placeholderSentence';

/**
 * Public Babel: today's first screen without the framework switch, model and
 * effort controls, constituent glyphing or the input panel's label, and
 * Replay as the only view of an analysis. The internal app (App.tsx) keeps
 * those controls. Both share the engine, renderer and Library records.
 *
 * Nothing but the logo and the Library sits above the tree (Francis,
 * 3-4 Nov 2026): the logo returns to the sentence box, and F toggles
 * fullscreen, with a brief hint on devices that have a keyboard.
 *
 * Every finished parse is saved as it arrives. Organisation belongs in the
 * Library, and a failed save can be retried without running the parse again.
 */
type Screen = 'input' | 'tree' | 'treeBank';

// PRIVACY.md is the whole privacy notice. The public app gives a new visitor
// one quiet way to reach it, while the Library keeps the durable link.
const PRIVACY_URL = 'https://github.com/francisronge/sylvan-architect-babel/blob/main/PRIVACY.md';

// A device with a precise pointer that can hover is the best available sign
// of a keyboard; phones and tablets get no hint, and their browsers are
// already all tree.
const KEYBOARD_HINT_MS = 4000;
const offersKeyboardHint = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function'
  && window.matchMedia('(hover: hover) and (pointer: fine)').matches;
const typingInto = (target: EventTarget | null) => target instanceof HTMLElement
  && (target.tagName === 'TEXTAREA' || target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.isContentEditable);

const PublicApp: React.FC<{startInLibrary?:boolean}> = ({startInLibrary}) => {
  const sentenceInputRef = useRef<HTMLTextAreaElement>(null);
  const [input, setInput] = useState('');
  const { loading, error, generate, clearFailure, dismissFailure } = useGeneration();
  const [analysisBundle, setAnalysisBundle] = useState<ParseBundle | null>(null);
  const [parsedSentence, setParsedSentence] = useState('');
  const [activeParseIndex, setActiveParseIndex] = useState(0);
  const [choosingParse, setChoosingParse] = useState(false);
  const [initialReplayStep, setInitialReplayStep] = useState<number | null>(null);
  const [waitingForReturn, setWaitingForReturn] = useState(false);
  const [screen, setScreen] = useState<Screen>(startInLibrary?'treeBank':'input');
  const { isFullscreen, fullscreenError, toggleFullscreen } = useFullscreen();
  const treeBank = useTreeBank(screen);
  const libraryProgress = useLibraryProgress(screen === 'treeBank', loading, Boolean(error));
  // The running parse's sentence and start, which the waiting tree grows from.
  const [waiting, setWaiting] = useState<{ sentence: string; startedAt: number } | null>(null);
  const [privacyPeek, setPrivacyPeek] = useState(!startInLibrary);
  const [unsaved, setUnsaved] = useState<{ bundle: ParseBundle; sentence: string; settled: () => void }[]>([]);
  const hasUnsaved = unsaved.length > 0;
  useEffect(() => {
    if (!hasUnsaved) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [hasUnsaved]);
  useEffect(() => {
    if (!privacyPeek) return;
    const timer = window.setTimeout(() => setPrivacyPeek(false), 7000);
    return () => window.clearTimeout(timer);
  }, [privacyPeek]);

  const activeParse = analysisBundle?.analyses[activeParseIndex] ?? null;
  // Each analysis keeps the Replay step it was left on, so leaving for the
  // Library or another parse and coming back resumes there.
  const replayPositions = useRef(new WeakMap<ParseResult, number>());
  const rememberReplayPosition = useCallback((step: number) => {
    if (activeParse) replayPositions.current.set(activeParse, step);
  }, [activeParse]);
  const resumeStep = (analysis: ParseResult | null | undefined) =>
    analysis ? replayPositions.current.get(analysis) ?? null : null;
  const activeDisplay = useMemo(() => analysisBundle && activeParse
    ? deriveAnalysisDisplay(analysisBundle, activeParse, parsedSentence) : null, [analysisBundle, activeParse, parsedSentence]);
  // A running parse covers whichever screen started it; the tree shows only
  // once there is one to show.
  const showsTree = screen === 'tree' && Boolean(activeParse && activeDisplay?.displayTree);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- each selection makes a new key, which resets the boundary.
  const viewResetKey = useMemo(() => ({}), [screen, activeParse]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== 'f' || event.metaKey || event.ctrlKey || event.altKey || event.repeat) return;
      if (typingInto(event.target) || document.querySelector('dialog[open]')) return;
      event.preventDefault();
      void toggleFullscreen();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [toggleFullscreen]);

  // Prepare and save a background result immediately. Only its first start
  // waits for the reader, so later tab switches never reset a paused Replay.
  useEffect(() => {
    if (!waitingForReturn) return;
    const startWhenVisible = () => {
      if (document.visibilityState === 'visible') setWaitingForReturn(false);
    };
    document.addEventListener('visibilitychange', startWhenVisible);
    startWhenVisible();
    return () => document.removeEventListener('visibilitychange', startWhenVisible);
  }, [waitingForReturn]);

  // The hint shows the first time a tree appears, then fades.
  const [hintState, setHintState] = useState<'pending' | 'showing' | 'done'>('pending');
  useEffect(() => {
    if (hintState === 'pending' && showsTree && !loading && !waitingForReturn) setHintState(offersKeyboardHint() ? 'showing' : 'done');
  }, [hintState, showsTree, loading, waitingForReturn]);
  useEffect(() => {
    if (hintState !== 'showing') return;
    const timer = window.setTimeout(() => setHintState('done'), KEYBOARD_HINT_MS);
    return () => window.clearTimeout(timer);
  }, [hintState]);

  // The tree view is a separate chunk; fetch it once the first screen is up.
  useEffect(() => { preloadTreeVisualizer().catch(() => {}); }, []);

  const selectAnalysis = (bundle: ParseBundle, sentence: string, parseIndex: number, replayStep: number | null) => {
    if (replayStep !== null) replayPositions.current.set(bundle.analyses[parseIndex], replayStep);
    setChoosingParse(false);
    setAnalysisBundle(bundle);
    setParsedSentence(sentence);
    setActiveParseIndex(parseIndex);
    setInitialReplayStep(replayStep);
  };

  const saveBundle = async (bundle: ParseBundle, sentence: string, settled: () => void) => {
    const saved = await treeBank.save({ sentence, framework: 'minimalism', activeParseIndex: 0, bundle });
    // A later analysis can finish before storage recovers. Keep each failed
    // result in this tab until that particular save succeeds, and its parse
    // remembered until then, so that even closing the tab loses nothing.
    if (saved) settled();
    setUnsaved(current => {
      if (saved) return current.length ? current.filter(item => item.bundle !== bundle) : current;
      return current.some(item => item.bundle === bundle) ? current : [...current, { bundle, sentence, settled }];
    });
  };

  // The model writes in the background and the browser checks back, so the
  // running parse is remembered: a reload, a closed tab or a sleeping phone
  // picks it up again instead of losing it.
  const running = useRef(false);
  const runParse = async (request: GenerationRequest, resumed?: HeldParse) => {
    running.current = true;
    let held = Promise.resolve<HeldParse | null>(resumed ?? null), arrived = false, uncollected = false;
    const settled = () => { void held.then(parse => parse?.forget()); };
    setWaiting({ sentence: request.sentence, startedAt: resumed?.pending.startedAt ?? Date.now() });
    try {
      await generate(request, bundle => {
        arrived = true;
        setWaitingForReturn(document.visibilityState === 'hidden');
        selectAnalysis(bundle, request.sentence, 0, null);
        // The reader may have opened a book and started writing while
        // this request was in flight. Never unmount it on arrival.
        setScreen(current => current === 'treeBank' ? current : 'tree');
        void saveBundle(bundle, request.sentence, settled);
      }, (sentence, framework = request.framework, modelId, settings) => parseSentenceInBackground(sentence, framework, modelId, settings, {
        resume: resumed?.pending, onTicket: pending => { held = rememberParse(pending); }
      }).catch((error: ParseServiceError) => {
        // The server may still hold this tree, so leave it for the next visit.
        uncollected = Boolean(error.uncollected);
        throw error;
      }));
    } finally {
      running.current = false;
      if (uncollected) void held.then(parse => parse?.release());
      else if (!arrived) settled();
    }
  };

  const handleParse = async (sentence: string) => {
    if (loading) return;
    const request = submittedGenerationRequest(sentence || PLACEHOLDER_SENTENCE, PUBLIC_GENERATION);
    if (!request) return;
    // The box's own sentence has a finished tree. It is not the reader's work,
    // so it is never saved. Should it not load, Babel parses the sentence.
    const farmer = request.sentence === PLACEHOLDER_SENTENCE ? await loadFarmerTree().catch(() => null) : null;
    if (running.current) return;
    if (!farmer) { await runParse(request); return; }
    setInput(request.sentence);
    clearFailure();
    selectAnalysis(farmer, request.sentence, 0, null);
    setScreen('tree');
  };

  const resumed = useRef(false);
  useEffect(() => {
    if (resumed.current) return;
    resumed.current = true;
    void claimParse().then(held => {
      if (!held) return;
      // The reader may already have asked for another tree. Leave this one
      // for the next visit.
      if (running.current) { held.release(); return; }
      setInput(held.pending.sentence);
      void runParse({ ...PUBLIC_GENERATION, sentence: held.pending.sentence }, held);
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps -- a remembered parse resumes once, on the first render.
  }, []);

  const openTreeBankEntry: TreeBankViewProps['onOpen'] = async (summary, lookup) => {
    if (loading) return;
    await treeBank.open(summary.id, ({ entry, bundle, view, replayStep }) => {
      setInput(entry.sentence);
      clearFailure();
      selectAnalysis(bundle, entry.sentence, entry.activeParseIndex, reopenedReplayStep(view, replayStep));
      setScreen('tree');
    }, lookup);
  };

  // The logo returns to the sentence box, leaving any failure screen behind.
  const goHome = () => {
    setChoosingParse(false);
    dismissFailure();
    setScreen('input');
    window.requestAnimationFrame(() => sentenceInputRef.current?.focus());
  };

  // A failed parse shows its failure screen in place of the waiting screen.
  const failedSentence = error?.request?.sentence ?? waiting?.sentence ?? input;
  const showsFailure = Boolean(error) && !loading && screen !== 'treeBank';
  const parseCount = showsTree && !loading && !showsFailure ? analysisBundle?.analyses.length ?? 0 : 0;
  const chooseParse = (index: number) => {
    setChoosingParse(false);
    if (index === activeParseIndex) return;
    // Compare finished trees on first visit. Replay bounds the request to its last frame.
    setInitialReplayStep(resumeStep(analysisBundle?.analyses[index]) ?? Number.MAX_SAFE_INTEGER);
    setActiveParseIndex(index);
  };
  const retryFailed = () => { void runParse({ ...PUBLIC_GENERATION, sentence: failedSentence }); };
  const editFailed = () => {
    setInput(failedSentence);
    dismissFailure();
    goHome();
  };
  const toggleTreeBank = () => {
    setChoosingParse(false);
    setInitialReplayStep(resumeStep(activeParse));
    setScreen(current => current === 'treeBank' ? (activeParse ? 'tree' : 'input') : 'treeBank');
  };

  const openTreeBankAfterFailure = () => {
    dismissFailure();
    setScreen('treeBank');
  };

  return (
    <div className={`app-shell flex flex-col overflow-hidden selection:bg-emerald-500 selection:text-white ${isFullscreen ? 'is-fullscreen' : ''}`}>
      <ForestBackdrop paused={loading || screen === 'treeBank'} />
      <header data-library={screen==='treeBank'||undefined} className="bg-black/60 backdrop-blur-xl border-b border-white/10 z-40 px-4 py-3 md:px-8 md:py-4 shrink-0 shadow-2xl">
        <div className="w-full flex items-center">
          <div className="flex items-center gap-2 md:gap-3 min-w-0">
            <button type="button" onClick={() => treeBank.leave(goHome)} title="Parse a new sentence" aria-label="Babel, parse a new sentence" className="text-left rounded-xl">
              <BabelTitle away={screen === 'treeBank'} />
            </button>
            <TreeBankBranch
              open={screen === 'treeBank'}
              progress={libraryProgress}
              count={treeBank.entries.length}
              onToggle={() => treeBank.leave(toggleTreeBank)}
            />
          </div>
        </div>
      </header>

      {fullscreenError && (
        <p role="alert" className="shrink-0 border-b border-rose-500/30 bg-[#261114] px-4 py-3 text-rose-200 text-sm">{fullscreenError}</p>
      )}
      {screen !== 'treeBank' && (treeBank.error || hasUnsaved) && (
        <div role="alert" className="flex items-center gap-4 shrink-0 border-b border-rose-500/30 bg-[#261114] px-4 py-2 text-rose-200 text-sm">
          <span>{hasUnsaved
            ? (unsaved.length === 1 ? 'One analysis is unsaved. Keep this tab open.' : `${unsaved.length} analyses are unsaved. Keep this tab open.`)
            : treeBank.error}</span>
          {hasUnsaved && <button type="button" disabled={treeBank.saving}
            className="shrink-0 py-2 underline underline-offset-4 disabled:opacity-60"
            onClick={() => unsaved.forEach(({bundle, sentence, settled}) => void saveBundle(bundle, sentence, settled))}>
            {unsaved.length === 1 ? 'Retry save' : 'Retry saves'}
          </button>}
        </div>
      )}

      <main {...treeBank.workspace} data-babel-workspace="true" data-bough={parseCount > 1 ? (choosingParse ? 'open' : 'closed') : undefined}
        className="flex-1 relative flex flex-col overflow-hidden">
        {screen === 'treeBank' ? (
          <ViewErrorBoundary resetKey={viewResetKey} message="Your saved analyses are unchanged.">
            <TreeBankView
              exitGuard={treeBank.exitGuard} lookup={treeBank.lookup}
              entries={treeBank.entries} galleries={treeBank.galleries} removed={treeBank.removed}
              loading={treeBank.loading} error={treeBank.pendingDelete?null:treeBank.error}
              opening={treeBank.opening} generating={loading} onOpen={openTreeBankEntry} onDelete={treeBank.setPendingDelete}
              emptyHint=""
              footer={(
                <p className="text-center">
                  <a href={PRIVACY_URL} target="_blank" rel="noreferrer">
                    Privacy
                  </a>
                </p>
              )}
            />
          </ViewErrorBoundary>
        ) : (
          <>
            {parseCount > 1 && (
              <ParseBough count={parseCount} active={activeParseIndex} open={choosingParse}
                onOpenChange={open => open ? treeBank.leave(() => setChoosingParse(true)) : setChoosingParse(false)} names={analysisBundle?.analyses.map(parse => parse.annotation?.name)} onChoose={index => treeBank.leave(() => chooseParse(index))} />
            )}

            <div className={parseCount > 1 ? "absolute inset-0" : "absolute inset-0 z-0"} inert={choosingParse}>
              <ViewErrorBoundary resetKey={viewResetKey}>
                {loading && waiting && <WaitingTree sentence={waiting.sentence} startedAt={waiting.startedAt} />}
                {showsFailure && error && (
                  <FailureScreen error={error} sentence={failedSentence}
                    onRetry={retryFailed} onEdit={editFailed} onOpenTreeBank={openTreeBankAfterFailure} />
                )}
                {!loading && showsTree && activeParse && activeDisplay?.displayTree ? (
                  activeParse.annotation && treeBank.copy?.saved.bundle === analysisBundle ?
                  <CopyReplay key={treeBank.copy.saved.entry.id + '-' + activeParseIndex}
                    visit={treeBank.copy} index={activeParseIndex} exitGuard={treeBank.exitGuard}
                    step={initialReplayStep} onStep={rememberReplayPosition} paused={choosingParse}
                    onChange={visit => {
                      treeBank.updateCopy(visit);
                      setAnalysisBundle(visit.saved.bundle);
                      setParsedSentence(visit.saved.entry.sentence);
                    }}/> :
                  <TreeVisualizer
                    annotation={activeParse.annotation}
                    initialReplayStep={initialReplayStep ?? undefined}
                    pausePlayback={choosingParse}
                    autoPlay={initialReplayStep === null && !waitingForReturn}
                    onReplayStepChange={rememberReplayPosition}
                    data={activeDisplay.displayTree}
                    animated
                    derivationStages={activeParse.derivationStages}
                    sentence={activeParse.sentenceCheck?.treeReading ?? activeParse.annotation?.sentence ?? parsedSentence}
                    inputTokens={activeDisplay.inputTokens}
                    sentenceCheck={activeParse.sentenceCheck}
                  />
                ) : !loading && !showsFailure && <EmptyWorkspace />}
              </ViewErrorBoundary>
            </div>

            {showsTree && !loading && !choosingParse && !treeBank.copy?.bookmark.editing && hintState === 'showing' && (
              <div role="status" className="keyboard-hint absolute bottom-6 right-8 z-40 pointer-events-none text-[11px] font-semibold tracking-wide text-emerald-100/70">
                Press <kbd className="mx-1 px-1.5 py-0.5 rounded border border-white/25 border-b-2 text-emerald-50/90 font-sans">F</kbd> for fullscreen
              </div>
            )}

            {!loading && !showsTree && !showsFailure && (
              <SentenceBar
                inputRef={sentenceInputRef}
                value={input}
                onChange={setInput}
                onSubmit={sentence => void handleParse(sentence)}
                loading={loading}
                error={null}
                onDismiss={() => { sentenceInputRef.current?.focus(); dismissFailure(); }}
              />
            )}
            {!loading && !showsTree && !showsFailure && privacyPeek && <PrivacyPeek href={PRIVACY_URL} />}
          </>
        )}

        {treeBank.pendingDelete && (
          <TreeBankDeleteDialog entry={treeBank.pendingDelete} error={treeBank.deleteError} onConfirm={treeBank.deletePending} onCancel={() => treeBank.setPendingDelete(null)} />
        )}
      </main>

    </div>
  );
};

export default PublicApp;
