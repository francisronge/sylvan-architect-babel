import type { DerivationStage, ParseResult, SentenceCheck } from '../types.ts';

// An annotation belongs to one reading. Syntax and relations still live in its
// derivation stages. Only user choices that can't be inferred from them go here.
export interface Placement {
  stage: number;
  relation: number;
  /** Number of ordinary Replay steps in this stage before the added mark. */
  after: number;
}
export interface RelationAddress { stage: number; relation: number }
export interface Point { x: number; y: number }
export interface TreeNote extends Point {
  id: string;
  text: string;
  /** Automatic notes use this as a maximum. A drag sets an exact width. */
  width: number;
  fitText?: boolean;
  size?: number;
  tip?: Point & { node?: string };
  stage: number;
  step: number;
  single?: boolean;
  hidden?: boolean;
}
export interface Annotation {
  sentence: string;
  tokens?: string[];
  name?: string;
  notes: TreeNote[];
  hideNotes?: boolean;
  placements: Placement[];
  /** Phrases drawn as triangles, by node. Each occurrence has its own. */
  folded?: string[];
  /** Relations left off the tree. They stay in the analysis. */
  hiddenRelations?: RelationAddress[];
}
export interface Version {
  at: string;
  description: string;
  name?: string;
  annotation: Annotation;
  // Reverse deltas keep a note edit from copying a whole derivation.
  stages: [number, DerivationStage][];
  sentenceCheck?: SentenceCheck;
}
export interface Edition extends Annotation {
  past: Version[];
  future: Version[];
}
export type Editable = ParseResult & { annotation: Edition; derivationStages: DerivationStage[] };

export function editableCopy(analysis: ParseResult, sentence: string, tokens?: string[]): Editable {
  const { derivationStages, annotation } = analysis;
  if (!derivationStages?.length) throw new Error('This book has no Replay stages to edit.');
  const content = annotation ? page(annotation) : {
    sentence, ...(tokens ? { tokens } : {}), notes: [], placements: []
  };
  return { ...analysis, derivationStages, annotation: { ...content, past: [], future: [] } };
}

function page({past: _past, future: _future, ...fields}: Edition): Annotation {
  return fields;
}

export function withStages(reading: Editable, stages: DerivationStage[]): Editable {
  const finalForest = stages[stages.length - 1].workspaceForest;
  const { tree: _previous, ...rest } = reading;
  return { ...rest, derivationStages: stages, finalForest, ...(finalForest.length === 1 ? { tree: finalForest[0] } : {}) };
}

export const historyLimit = 24;
function delta(from: Editable, to: Editable, description: string, name?: string): Version {
  const stages: Version['stages'] = [];
  from.derivationStages.forEach((stage, index) => {
    const next = to.derivationStages[index];
    if (stage !== next && JSON.stringify(stage) !== JSON.stringify(next)) stages.push([index, stage]);
  });
  return { at: new Date().toISOString(), description, ...(name ? { name } : {}),
    stages, annotation: page(from.annotation), ...(from.sentenceCheck ? {sentenceCheck: from.sentenceCheck} : {}) };
}
function prepend(change: Version, rest: Version[]) {
  const list = [change, ...rest];
  if (list.length > historyLimit) {
    // Prefer a named checkpoint when choosing which older version to retire.
    let index = list.length - 1;
    while (index > 0 && list[index].name) index--;
    if (index && index < list.length - 1) {
      const older = list[index + 1];
      // The next reverse delta must now span the retired edit as well.
      list[index + 1] = { ...older, stages: [...new Map([...list[index].stages, ...older.stages])] };
    }
    list.splice(index || list.length - 1, 1);
  }
  return list;
}
export function recordEdit(from: Editable, to: Editable, description: string, name?: string): Editable {
  const previous = delta(from, to, description, name);
  if (!name && !previous.stages.length && JSON.stringify(previous.annotation) === JSON.stringify(page(to.annotation))) return from;
  return { ...to, annotation: { ...to.annotation, past: prepend(previous, from.annotation.past), future: [] } };
}
function rewind(reading: Editable, version: Version): Editable {
  const stages = [...reading.derivationStages];
  for (const [index, stage] of version.stages) stages[index] = stage;
  const { sentenceCheck: _check, ...rest } = reading;
  const next = { ...rest, ...(version.sentenceCheck ? {sentenceCheck:version.sentenceCheck} : {}),
    annotation: { ...version.annotation, past: [], future: [] } };
  return version.stages.length ? withStages(next, stages) : next;
}
export function stepHistory(reading: Editable, direction: 'past'|'future'): Editable {
  const [change, ...remaining] = reading.annotation[direction];
  if (!change) return reading;
  const next = rewind(reading, change);
  const inverse = direction === 'past' ? 'future' : 'past';
  return { ...next, annotation: { ...next.annotation, [direction]: remaining,
    [inverse]: [delta(reading, next, change.description, change.name), ...reading.annotation[inverse]] } };
}
export function previousVersion(reading: Editable, index: number): Editable {
  return reading.annotation.past.slice(0, index + 1).reduce(rewind, reading);
}

// Data also arrives through imports and untrusted shared links. Construct
// public marks field by field so hidden notes and history never travel.
function valid(test: unknown): asserts test {
  if (!test) throw new Error('Invalid annotation in this book.');
}
function index(n: number) {
  valid(Number.isSafeInteger(n) && n >= 0);
  return n;
}
function point(p: Point) {
  valid(Number.isFinite(p.x) && Number.isFinite(p.y) && Math.abs(p.x) < 1e7 && Math.abs(p.y) < 1e7);
  return { x: p.x, y: p.y };
}
function mark(note: TreeNote): TreeNote {
  valid(typeof note.id === 'string' && note.id && typeof note.text === 'string' && note.text.length <= 2000);
  valid(note.hidden === undefined || typeof note.hidden === 'boolean');
  valid(note.single === undefined || typeof note.single === 'boolean');
  valid(note.fitText === undefined || typeof note.fitText === 'boolean');
  valid(Number.isFinite(note.width) && note.width > 0 && note.width < 1e6);
  valid(note.size === undefined || Number.isFinite(note.size) && note.size >= 8 && note.size <= 500);
  valid(note.tip?.node === undefined || typeof note.tip.node === 'string');
  return { id: note.id, text: note.text, ...point(note), width: note.width, stage: index(note.stage), step: index(note.step),
    ...(note.fitText ? {fitText:true} : {}),
    ...(note.size ? {size:note.size} : {}),
    ...(note.single ? {single:true} : {}),
    ...(note.tip ? {tip: {...point(note.tip), ...(note.tip.node ? { node:note.tip.node } : {})}} : {}) };
}
function placement(p: Placement) {
  valid(p.after > 0);
  return {stage:index(p.stage), relation:index(p.relation), after:index(p.after)};
}
function appearance({folded, hiddenRelations}: Annotation) {
  valid(folded === undefined || Array.isArray(folded) && folded.every(id => typeof id === 'string' && id));
  valid(hiddenRelations === undefined || Array.isArray(hiddenRelations));
  return { ...(folded?.length ? {folded:[...folded]} : {}),
    ...(hiddenRelations?.length ? {hiddenRelations:hiddenRelations.map(r => ({stage:index(r.stage),relation:index(r.relation)}))} : {}) };
}
export function sharedAnnotation(value: Edition, sentence: string, tokens?: string[]): Edition {
  valid(Array.isArray(value.notes) && Array.isArray(value.placements));
  return { sentence, ...(tokens ? {tokens} : {}), ...appearance(value), placements: value.placements.map(placement),
    notes: value.hideNotes ? [] : value.notes.filter(note => !note.hidden).map(mark), past: [], future: [] };
}
export function validateEdition(edition: Edition, stages: DerivationStage[]) {
  const check = (v: Annotation, state: DerivationStage[]) => {
    valid(typeof v.sentence === 'string' && v.sentence.trim());
    valid(v.tokens === undefined || (Array.isArray(v.tokens) && v.tokens.every(token => typeof token === 'string')));
    valid(v.name === undefined || typeof v.name === 'string');
    valid(v.hideNotes === undefined || typeof v.hideNotes === 'boolean');
    valid(Array.isArray(v.notes) && Array.isArray(v.placements));
    valid(new Set(v.notes.map(n => mark(n).id)).size === v.notes.length);
    valid(v.notes.every(n => n.stage < state.length));
    valid(appearance(v).hiddenRelations?.every(r => state[r.stage]?.relations[r.relation]) ?? true);
    // Added relations occupy the end of each stage, in insertion order.
    const remaining = new Map<number, number>();
    for (let i=v.placements.length-1; i>=0; i--) {
      const {stage,relation} = placement(v.placements[i]);
      valid(state[stage]?.relations[relation]);
      valid(relation + 1 === (remaining.get(stage) ?? state[stage].relations.length));
      remaining.set(stage,relation);
    }
  };
  valid(stages?.length);
  check(edition, stages);
  valid(Array.isArray(edition.past) && Array.isArray(edition.future) && edition.past.length + edition.future.length <= historyLimit);
  // Undo and redo start at the same reading and apply successive deltas.
  for (const versions of [edition.past, edition.future]) {
    const state = [...stages];
    for (const v of versions) {
      valid(typeof v.description === 'string' && Number.isFinite(Date.parse(v.at)) && (!v.name || typeof v.name === 'string'));
      valid(Array.isArray(v.stages));
      for (const [i,s] of v.stages) {
        valid(stages[index(i)] && Array.isArray(s.workspaceForest) && Array.isArray(s.relations)
          && typeof s.stageRecord === 'string' && typeof s.statement === 'string');
        state[i] = s;
      }
      check(v.annotation, state);
    }
  }
}
