import React, { useMemo, useState } from 'react';
import { buildReplayPanelContent, buildReplayStageRuns, relationLineLabel, replayGrowthLevel } from '../replay/replayPanel.ts';
import { buildReplayWorkspace } from '../replay/replayWorkspace.ts';
import {
  buildReplayDisplayDetailBlocks,
  formatReplayBlockLine,
  formatReplayBlockTitle
} from '../replay/replayPanelFormatting.ts';
import { type PlaybackStep } from '../replay/types.ts';
import type { DerivationStage } from '../types';
import ReplayGrowthMark from './ReplayGrowthMark';
import ReplayWorkspace from './ReplayWorkspace';

export interface ReplayPanelProps {
  panelRef: React.Ref<HTMLDivElement>;
  bottom: number;
  right: number;
  currentReplayKind: string;
  activeRelationMoment: { stageIndex: number; relationIndex: number } | null;
  playedRelationIndicesAttribute: string;
  activeStep: PlaybackStep | null;
  playbackSteps: PlaybackStep[];
  derivationStages?: DerivationStage[];
  sentence: string;
  /** The sentence's word list, which terminals' token positions index. */
  inputTokens: readonly string[];
  activeStepIndex: number;
  canStepBackward: boolean;
  canStepForward: boolean;
  isAutoPlaying: boolean;
  isScrubbing: boolean;
  handlePrevStep: () => void;
  handleNextStep: () => void;
  handleTogglePlayback: () => void;
  onFit: () => void;
  onPause: () => void;
  onScrubbingChange: (scrubbing: boolean) => void;
  onStepChange: (index: number) => void;
  /** The star that keeps this analysis in the Library; absent where nothing is saved automatically. */
  keep?: ReplayKeep;
  /** What the reader's own copy adds to the panel. */
  desk?: ReplayDesk;
}

export interface ReplayDesk {
  /** The editing tools, beside the playback buttons where they share the row. */
  controls?: React.ReactNode;
  /** In place of the step's details. */
  details?: React.ReactNode;
  /** In place of the whole panel, for a choice that needs the room. */
  sheet?: React.ReactNode;
  /** The Stage record's text, to be written where it is read. */
  record?: React.ReactNode;
}

export interface ReplayKeep {
  kept: boolean;
  onToggle: () => void;
}

// A kept analysis's star is the bark of the saved trees in the Library grove.
const KEPT = '#c9a46a';

const REPLAY_ICON_BUTTON = 'shrink-0 w-11 h-11 rounded-xl flex items-center justify-center text-white/75 enabled:hover:text-white enabled:hover:bg-white/[0.06] disabled:opacity-30 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300/70';

// The relation lines' column rule: the workspace notation's bark, faint.
const RULE = 'rgba(201,164,106,0.3)';

type DetailBlocksByStep = ReturnType<typeof buildReplayDisplayDetailBlocks>;
type StepDetails = ReturnType<typeof buildStepDetails>;

/** Everything the panel's lower part shows for one step. */
const buildStepDetails = (
  activeStep: PlaybackStep | null, activeStepIndex: number, detailBlocksByStep: DetailBlocksByStep,
  playbackSteps: PlaybackStep[], derivationStages: DerivationStage[] | undefined, sentence: string, inputTokens: readonly string[]
) => {
  const activePanelContent = buildReplayPanelContent(activeStep, derivationStages);
  const activeReplaySupportLines = activePanelContent.supportLines;
  const activeDisplayDetailBlocks = (
    detailBlocksByStep.get(activeStepIndex) || []
  ).filter((block) => !(
    activeReplaySupportLines.length > 0
    && String(block.title || '').trim().toLowerCase() === 'relations'
  ));
  const activeNoteDisplay = (() => {
    const note = String(activeStep?.note ?? '');
    if (!note.trim()) return '';
    if (note === activePanelContent.heading
      || activeReplaySupportLines.some(line => line.value === note)
      || activeDisplayDetailBlocks.some(block => block.lines.some(line =>
        formatReplayBlockLine(block.title, line, playbackSteps) === note))) return '';
    const normalizeSurfaceText = (value?: string): string =>
      String(value || '')
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    if (
      note.toLowerCase().startsWith('committed surface order:')
      && sentence
      && normalizeSurfaceText(note.replace(/^Committed surface order:\s*/i, '')) === normalizeSurfaceText(sentence)
    ) {
      return '';
    }
    return note;
  })();
  // A construction step's one unlabelled line (D + N → DP) restates what its
  // workspace bracketing shows, where the new object's brackets are marked.
  const constructionLine = activeStep?.replayKind === 'micro' && activeReplaySupportLines.length === 1 && !activeReplaySupportLines[0].label;
  const workspace = buildReplayWorkspace(activeStep, inputTokens, derivationStages?.at(-1));
  // A stage's own step shows its statement as every smaller step does, as the
  // stage's line above its Stage Record, not as a labelled detail.
  const macroStatement = activeStep?.replayKind === 'macro'
    ? activeReplaySupportLines.find(line => line.label === 'Statement')?.value ?? '' : '';
  const listedSupportLines = macroStatement ? activeReplaySupportLines.filter(line => line.label !== 'Statement') : activeReplaySupportLines;
  return { activeStep, activePanelContent, activeDisplayDetailBlocks, activeNoteDisplay, constructionLine, workspace, macroStatement, listedSupportLines };
};

/** The panel's lower part for one step. */
// A Stage Record is the panel's longest prose: at 13px most records show whole
// on a computer without taking room from the tree.
const ReplayStepDetails: React.FC<{ details: StepDetails; playbackSteps: PlaybackStep[]; record?: ReplayDesk['record'] }> = ({ details, playbackSteps, record }) => {
  const { activeStep, activePanelContent, activeDisplayDetailBlocks, activeNoteDisplay, constructionLine, workspace, macroStatement, listedSupportLines } = details;
  return (
    <>
          {/* A stage's own step leads with its statement; its position on the rail names it, so it needs no title line. */}
          {activeStep?.replayKind !== 'macro' && (
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <div data-babel-replay-summary="true" className="serif text-[16px] sm:text-[18px] leading-tight text-white font-semibold">
                {activePanelContent.heading}
              </div>
            </div>
          )}
          {/* A relation's participants as a glossed list: role names right-aligned
              in a column, each value after one unbroken bark rule, all in the
              serif. Cells stretch to their row and rows pad instead of leaving
              a gap, so the rule never breaks; one line height for both columns
              keeps their first lines level without baseline alignment. */}
          {!constructionLine && listedSupportLines.length > 0 && (
            <div data-babel-replay-relation-lines="true" className="grid grid-cols-[fit-content(40%)_minmax(0,1fr)] gap-x-3 sm:gap-x-4 leading-5">
              {listedSupportLines.map((line) => (
                <div key={line.key} className="grid grid-cols-subgrid col-span-2"
                  aria-label={line.literal !== undefined ? `${line.label}: ${line.value}; value: ${line.literal}` : undefined}>
                  <span className="serif italic text-[13px] sm:text-[14px] text-emerald-300/90 text-right py-px">{relationLineLabel(line.label)}</span>
                  <span className="serif text-[14px] sm:text-[15px] text-emerald-50 whitespace-pre-wrap border-l pl-3 sm:pl-4 py-px" style={{ borderColor: RULE }}>
                    {line.value}
                    {line.literal !== undefined && line.literal !== line.value && (
                      <> · {line.literal === '' ? '""' : line.literal}</>
                    )}
                  </span>
                </div>
              ))}
            </div>
          )}
          {macroStatement && (
            <div data-babel-replay-stage-context="true" className="sm:-mb-0.5">
              {/* The stage's headline, at the size of a step's title. A phone keeps it smaller so it leaves the record its lines. */}
              <p className="serif italic text-[14px] sm:text-[18px] leading-snug sm:leading-tight text-emerald-300/90">{macroStatement}</p>
            </div>
          )}
          {activeDisplayDetailBlocks.length > 0 && (
            <div className="grid grid-cols-[repeat(auto-fit,minmax(min(220px,100%),1fr))] gap-3">
              {activeDisplayDetailBlocks.map((block, blockIndex) => (
                <div key={`${block.title}-${blockIndex}`}>
                  {!(activeStep?.replayKind === 'macro' && block.title === 'Stage Record') && (
                    <div className="text-[11px] sm:text-[12px] text-emerald-300/90 mb-1">
                      {formatReplayBlockTitle(block.title)}
                    </div>
                  )}
                  <div className="space-y-1">
                    {block.lines.map((line, lineIndex) => (
                      <div key={`${block.title}-${lineIndex}`} className={`${activeStep?.replayKind === 'macro' ? 'text-[13px] leading-[1.5]' : 'text-[14px] sm:text-[15px] leading-relaxed'} text-white/85 whitespace-pre-line`}>
                        {/* Run-in label: the record says what it is without a title line. */}
                      {activeStep?.replayKind === 'macro' && block.title === 'Stage Record' && lineIndex === 0 && (
                        <span className="font-semibold text-emerald-300 mr-1.5">Stage record</span>
                      )}
                      {record && activeStep?.replayKind === 'macro' && block.title === 'Stage Record'
                        ? lineIndex === 0 && record : formatReplayBlockLine(block.title, line, playbackSteps)}
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
          {activePanelContent.stageStatement && (
            <div data-babel-replay-stage-context="true" className="pt-1.5 sm:pt-2.5 border-t border-white/[0.06] space-y-1.5 sm:space-y-2.5">
              <p className="serif italic text-[14px] sm:text-[15px] leading-snug text-emerald-300/90">{activePanelContent.stageStatement}</p>
              {workspace && <ReplayWorkspace workspace={workspace} />}
            </div>
          )}
          {activeNoteDisplay && (
            <div className="text-[11px] sm:text-[12px] text-white/88">
              {activeNoteDisplay}
            </div>
          )}
    </>
  );
};

// Playback state and viewport measurement stay with the tree; this component
// keeps the same panel root so its ref measures the visible controls directly.
const ReplayPanel: React.FC<ReplayPanelProps> = ({
  panelRef, bottom, right, currentReplayKind, activeRelationMoment,
  playedRelationIndicesAttribute, activeStep, playbackSteps, derivationStages,
  sentence, inputTokens, activeStepIndex, canStepBackward, canStepForward,
  isAutoPlaying, isScrubbing, handlePrevStep, handleNextStep, handleTogglePlayback,
  onFit, onPause, onScrubbingChange, onStepChange, keep, desk
}) => {
  // The star pops only when pressed, not when a starred analysis opens.
  const [starPressed, setStarPressed] = useState(false);
  const replayDisplayDetailBlocksByStepIndex = useMemo(
    () => buildReplayDisplayDetailBlocks(playbackSteps),
    [playbackSteps]
  );
  const activeDetails = buildStepDetails(activeStep, activeStepIndex, replayDisplayDetailBlocksByStepIndex, playbackSteps, derivationStages, sentence, inputTokens);

  const stageRuns = useMemo(() => buildReplayStageRuns(playbackSteps), [playbackSteps]);
  const activeRun = Math.max(0, stageRuns.findIndex(run => activeStepIndex >= run.start && activeStepIndex < run.start + run.count));
  // The rail is painted in the range input's own mapping, step i at
  // i / (N - 1) of its width, so pressing the knob selects the step it shows.
  // A stage's segment reaches halfway to the neighbouring stages' steps.
  const lastStep = Math.max(playbackSteps.length - 1, 1);
  const knobPercent = (activeStepIndex / lastStep) * 100;
  const railMotion = isScrubbing ? 'transition-none' : 'transition-[left,right,background-color] motion-reduce:transition-none';
  const segmentEdge = (step: number) => Math.min(Math.max(((step - 0.5) / lastStep) * 100, 0), 100);
  const progress = String(activeStep?.replayProgressLabel || '').trim();
  const playLabel = isAutoPlaying ? 'Pause' : (activeStepIndex >= playbackSteps.length - 1 ? 'Replay' : 'Play');

  return (
    <div
      ref={panelRef}
      data-babel-replay-panel="true"
      data-babel-replay-kind={currentReplayKind || undefined}
      data-babel-active-relation-stage-index={activeRelationMoment?.stageIndex}
      data-babel-active-relation-index={activeRelationMoment?.relationIndex}
      data-babel-played-relation-indices={playedRelationIndicesAttribute}
      className="babel-replay-panel absolute z-40 flex flex-col overflow-hidden rounded-2xl border border-[#17362d] bg-[#020806]/[0.96] p-3 sm:p-4 shadow-2xl"
      style={{ bottom, right }}
    >
      {/* Read aloud when a reader steps or stops, not through every frame while it plays. */}
      <p role="status" className="sr-only">
        {!isAutoPlaying && !isScrubbing && [`Frame ${activeStepIndex + 1} of ${playbackSteps.length}`, activeDetails.activePanelContent.heading].filter(Boolean).join('. ')}
      </p>
      {desk?.sheet ?? <>
      <div className="babel-replay-controls flex items-center gap-1">
        <button type="button" onClick={handlePrevStep} disabled={!canStepBackward} title="Previous step" className={REPLAY_ICON_BUTTON}>
          <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M7 6 V18" /><path d="M17 6 L10 12 L17 18" />
          </svg>
          <span className="sr-only">Prev</span>
        </button>
        <button type="button" onClick={handleTogglePlayback} title={playLabel}
          className="shrink-0 w-11 h-11 sm:w-12 sm:h-12 rounded-full flex items-center justify-center bg-emerald-200 text-[#052e1f] hover:bg-emerald-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 focus-visible:ring-offset-2 focus-visible:ring-offset-[#020806]">
          {isAutoPlaying ? (
            <svg viewBox="0 0 24 24" className="w-5 h-5" fill="currentColor" aria-hidden="true">
              <rect x="6.5" y="5" width="4" height="14" rx="1.4" /><rect x="13.5" y="5" width="4" height="14" rx="1.4" />
            </svg>
          ) : (
            <svg viewBox="0 0 24 24" className="w-5 h-5 translate-x-[1px]" fill="currentColor" aria-hidden="true">
              <path d="M8 5.5 C8 4.7 8.9 4.2 9.6 4.7 L18.4 11.2 C19 11.6 19 12.4 18.4 12.8 L9.6 19.3 C8.9 19.8 8 19.3 8 18.5 Z" />
            </svg>
          )}
          <span className="sr-only">{playLabel}</span>
        </button>
        <button type="button" onClick={handleNextStep} disabled={!canStepForward} title="Next step" className={REPLAY_ICON_BUTTON}>
          <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M17 6 V18" /><path d="M7 6 L14 12 L7 18" />
          </svg>
          <span className="sr-only">Next</span>
        </button>
        {/* One line beside the controls; on a phone the stage and step take a second. */}
        <div data-babel-replay-count="true"
          className="babel-replay-count flex-1 min-w-0 text-[11px] font-black uppercase text-emerald-500 tabular-nums select-none">
          <div>
            <ReplayGrowthMark level={replayGrowthLevel(activeStepIndex, playbackSteps.length)} complete={activeStepIndex >= playbackSteps.length - 1} />
            <p>
              <span>Frame {activeStepIndex + 1}/{playbackSteps.length}</span>
              {progress && <><i aria-hidden="true"> · </i><span>{progress}</span></>}
            </p>
          </div>
        </div>
        {desk?.controls}
        {keep && (
          <button type="button" aria-pressed={keep.kept} className={REPLAY_ICON_BUTTON}
            title={keep.kept ? 'Starred: kept in the Library' : 'Star to keep in the Library'}
            onClick={() => { setStarPressed(true); keep.onToggle(); }}>
            <svg viewBox="0 0 24 24" className={`w-5 h-5 ${starPressed && keep.kept ? 'replay-star-pop' : ''}`} strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true"
              fill={keep.kept ? KEPT : 'none'} stroke={keep.kept ? KEPT : 'currentColor'}>
              <path d="M12 3.6 L14.5 8.9 L20.2 9.6 L16 13.5 L17.1 19.2 L12 16.4 L6.9 19.2 L8 13.5 L3.8 9.6 L9.5 8.9 Z" />
            </svg>
            <span className="sr-only">Star</span>
          </button>
        )}
        <button type="button" title="Fit tree" aria-label="Fit tree" className={REPLAY_ICON_BUTTON} onClick={onFit}>
          <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
            <path d="M4 9 V5 H8 M16 5 H20 V9 M20 15 V19 H16 M8 19 H4 V15" />
            <path d="M12 9 L9 14 M12 9 L15 14" className="text-emerald-200" stroke="currentColor" />
          </svg>
        </button>
      </div>
      {/* The stage rail: one segment per stage, as long as its steps. The
          range input over it keeps dragging, tapping and arrow keys. */}
      <div data-babel-replay-timeline="true" className="relative h-11 shrink-0 sm:mb-1">
        <div className="absolute inset-0" aria-hidden="true">
          {stageRuns.map((run, index) => {
            const left = segmentEdge(run.start);
            const right = index === stageRuns.length - 1 ? 100 : segmentEdge(run.start + run.count);
            // Animate the knob's position in each segment's coordinates. Let
            // layout limit the width after interpolation, so a jump across
            // stages never starts filling a later one ahead of the knob.
            const fillRight = (right - knobPercent) / (right - left) * 100;
            // 3px gaps between stages; none at the rail's ends.
            const inset = (edge: boolean) => (edge ? 0 : 1.5);
            return (
              <div key={run.start} data-babel-replay-stage-segment={index === activeRun ? 'active' : index < activeRun ? 'played' : 'ahead'}
                className={`absolute top-1/2 -translate-y-1/2 h-2 rounded-full overflow-hidden ${index === activeRun ? 'bg-emerald-200/[0.16]' : 'bg-white/[0.08]'}`}
                style={{
                  left: `calc(${left}% + ${inset(index === 0)}px)`,
                  width: `calc(${right - left}% - ${inset(index === 0) + inset(index === stageRuns.length - 1)}px)`
                }}>
                <div className={`absolute inset-y-0 left-0 max-w-full rounded-full ${index === activeRun ? 'bg-emerald-200' : 'bg-emerald-600'} ${railMotion}`}
                  style={{ right: `${fillRight}%` }} />
              </div>
            );
          })}
        </div>
        <div aria-hidden="true"
          className={`absolute top-1/2 w-3.5 h-3.5 rounded-full bg-emerald-200 shadow-[0_0_0_4px_rgba(167,243,208,0.15)] pointer-events-none ${railMotion}`}
          style={{ left: `${knobPercent}%`, transform: 'translate(-50%, -50%)' }} />
        <input
          type="range"
          aria-label="Replay frame"
          min={0}
          max={Math.max(playbackSteps.length - 1, 0)}
          value={activeStepIndex}
          aria-valuetext={`Replay ${activeStepIndex + 1}/${playbackSteps.length}`}
          onPointerDown={() => {
            onPause();
            onScrubbingChange(true);
          }}
          onPointerUp={() => onScrubbingChange(false)}
          onPointerCancel={() => onScrubbingChange(false)}
          onMouseUp={() => onScrubbingChange(false)}
          onTouchEnd={() => onScrubbingChange(false)}
          onChange={(event) => {
            onPause();
            onStepChange(Number(event.target.value));
          }}
          className="derivation-slider absolute inset-0 w-full h-full z-10"
        />
      </div>
      <div
        data-babel-replay-details="true"
        tabIndex={0}
        className="sm:mt-1 min-h-0 flex-1 overflow-y-auto rounded focus:outline-none focus-visible:ring-1 focus-visible:ring-emerald-300/60 pr-1 space-y-1.5 sm:space-y-2.5"
      >
        {desk?.details ?? <ReplayStepDetails details={activeDetails} playbackSteps={playbackSteps} record={desk?.record} />}
      </div>
      </>}
    </div>
  );
};

export default ReplayPanel;
