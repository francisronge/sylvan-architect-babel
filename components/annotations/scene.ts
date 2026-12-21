import { displayTreeForAnalysis } from '../../replay/finalForest.ts';
import { prepareReplay } from '../../replay/prepareReplay.ts';
import type { Editable } from '../../services/annotations.ts';

export function scene(reading: Editable, start:number, previous?:Scene): Scene {
  const {annotation:a, derivationStages, sentenceCheck} = reading;
  const old=previous?.reading;
  if (previous && old?.derivationStages===derivationStages && old.annotation.placements===a.placements
    && old.annotation.sentence===a.sentence && old.annotation.tokens===a.tokens)
    return {...previous,reading,start:Math.min(start,previous.replay.playbackSteps.length-1)};
  const data=displayTreeForAnalysis(reading);
  if (!data) throw new Error('This copy needs a finished tree.');
  const sentence=sentenceCheck?.treeReading??a.sentence;
  const inputTokens=sentenceCheck?.inputTokens??a.tokens;
  const replay=prepareReplay({sentence,inputTokens,derivationStages,includePlayback:true,placements:a.placements});
  if (!replay.playbackSteps.length) throw new Error('This edit leaves no Replay steps.');
  return {reading,replay,sentence,inputTokens,data,start:Math.min(start,replay.playbackSteps.length-1)};
}
export type Scene={
  reading:Editable;
  replay:ReturnType<typeof prepareReplay>;
  sentence:string;
  inputTokens?:string[];
  data:NonNullable<ReturnType<typeof displayTreeForAnalysis>>;
  start:number;
};
export function stageEnd(view:Scene,stage:number) {
  const steps=view.replay.playbackSteps;
  for(let i=steps.length-1;i>=0;i--) if(steps[i].replayFrameIndex===stage) return i;
  throw new Error('There is no visible step for this stage.');
}
export type Picked = {kind:'node'; id:string; word:boolean; stage:number} |
  {kind:'relation';stage:number; index:number};
export const message = (error:unknown) => error instanceof Error ? error.message : 'Could not apply this edit.';
