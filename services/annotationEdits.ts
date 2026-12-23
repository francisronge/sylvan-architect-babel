import type { DerivationStage, DerivationStageRelation, SyntaxNode } from '../types.ts';
import { collectPronouncedLeaves } from '../server/babelParser/nodePronunciation.js';
import { resolveSavedInputTokens } from '../server/babelParser/surfaceTokens.js';
import { prepareReplay } from '../replay/prepareReplay.ts';
import type { PlaybackStep } from '../replay/types.ts';
import { shownDerivation } from '../replay/foldPhrases.ts';
import { withStages, type Annotation, type Editable, type RelationAddress } from './annotations.ts';

export function nodesOf(stage: Pick<DerivationStage,'workspaceForest'>): SyntaxNode[] {
  const nodes: SyntaxNode[] = [];
  function visit(node: SyntaxNode) {
    nodes.push(node);
    node.children?.forEach(visit);
  }
  stage.workspaceForest.forEach(visit);
  return nodes;
}
export function nodeAt(reading: Editable, stage: number, id: string) {
  return nodesOf(reading.derivationStages[stage]).find(n => n.id === id);
}

function editStage(reading: Editable, stage: number, change: Partial<DerivationStage>) {
  const next = [...reading.derivationStages];
  next[stage] = {...next[stage], ...change};
  return withStages(reading, next);
}

function nonempty(text: string, field: string) {
  if (typeof text !== 'string' || !text.trim()) throw new Error('Enter a ' + field + '.');
  return text.trim();
}
export function editRecord(reading: Editable, stage: number, text: string) {
  return editStage(reading, stage, {stageRecord: nonempty(text, 'Stage Record')});
}

// A copied phrase can have a lineage only on its root. Pair words by their
// path within that phrase, never by looking for homonyms across the sentence.
function wordOccurrences(stages: DerivationStage[], id: string, word: string, steps: PlaybackStep[]) {
  const graph = new Map<string, Set<string>>();
  function connect(a: string, b: string) {
    if (!graph.has(a)) graph.set(a, new Set());
    if (!graph.has(b)) graph.set(b, new Set());
    graph.get(a)!.add(b);
    graph.get(b)!.add(a);
  }
  const lineage = new Map<string, SyntaxNode>();
  function pair(a?: SyntaxNode, b?: SyntaxNode) {
    if (!a || !b || a === b) return;
    if (a.id && b.id && a.word && a.word === b.word) connect(a.id, b.id);
    if (a.children?.length === b.children?.length) a.children?.forEach((child, i) => pair(child, b.children?.[i]));
  }
  const links = steps[steps.length - 1]?.replayRelationLinks ?? [];
  for (const stage of stages) {
    const nodes = nodesOf(stage);
    const byId = new Map(nodes.map(node => [node.id, node]));
    for (const node of nodes) {
      if (node.lineageId) {
        pair(node, lineage.get(node.lineageId));
        lineage.set(node.lineageId, node);
      }
      if (node.id && node.word === word) {
        for (const alias of node.aliasIds ?? []) connect(node.id, alias);
        // Expanded copyOf descendants use the original occurrence after '/'.
        for (let at = node.id.indexOf('/'); at >= 0; at = node.id.indexOf('/', at + 1)) {
          const source = byId.get(node.id.slice(at + 1));
          if (source?.word === word && source.id) connect(node.id, source.id);
        }
      }
    }
    for (const link of links) {
      if (link.renderFamily === 'trajectory' && link.sourceNodeId && link.targetNodeId)
        pair(byId.get(link.sourceNodeId), byId.get(link.targetNodeId));
    }
  }
  const group = new Set([id]);
  for (const key of group) for (const next of graph.get(key) ?? []) group.add(next);
  return group;
}

// Keep punctuation, spacing, repeated words and token addresses of unrelated
// constituents. A replacement with spaces can still be one lexical item.
function reflectWords(reading: Editable, stages: DerivationStage[]): Editable {
  const result = withStages(reading, stages);
  const final = reading.derivationStages[stages.length - 1];
  const before = final.workspaceForest.flatMap(collectPronouncedLeaves) as SyntaxNode[];
  const after = stages[stages.length - 1].workspaceForest.flatMap(collectPronouncedLeaves) as SyntaxNode[];
  if (before.every((leaf,i) => leaf.word === after[i]?.word)) return result;
  const {annotation} = reading;
  const original = annotation.sentence;
  const tokens = [...resolveSavedInputTokens(original, annotation.tokens)];
  // Match in normalized text, but splice into the exact original spelling.
  // Normalizing or folding can change the number of UTF-16 code units.
  const fold = (s:string) => s.normalize('NFC').toLowerCase();
  const sentence = fold(original);
  const originalIndex = new Map<number, number>();
  let offset = 0;
  if (sentence.length !== original.length || original.normalize('NFC') !== original) {
    for (const {segment,index} of new Intl.Segmenter('und',{granularity:'grapheme'}).segment(original)) {
      originalIndex.set(offset,index);
      offset += fold(segment).length;
    }
    originalIndex.set(offset,original.length);
  }
  const exact = (index:number) => {
    if (!originalIndex.size) return index;
    const value = originalIndex.get(index);
    if (value === undefined) throw new Error('Replace a whole character at a time.');
    return value;
  };
  offset = 0;
  const ranges = tokens.map(token => {
    const key = fold(token);
    const start = sentence.indexOf(key, offset);
    if (start >= 0) offset = start + key.length;
    return {start, end:offset};
  });
  const grouped = new Map(final.realizations?.flatMap(group => group.nodeIds.map(id=>[id, group] as const)));
  const spans: {start:number; end:number; value:string}[] = [];
  let cursor = 0;
  for (const [i, leaf] of before.entries()) {
    const word = leaf.word!;
    const changed = after[i].word !== word;
    const group = leaf.id && grouped.get(leaf.id);
    if (group && group.tokenIndices.length) {
      const covered = group.tokenIndices.map(index=>ranges[index]).filter(Boolean);
      if (group.nodeIds.length > 1 || !covered.length ||
        sentence.slice(covered[0].start,covered.at(-1)!.end)!==fold(word)) {
        // A spelling such as “don't” may belong jointly to two terminals.
        // Never patch an arbitrary substring or the next homonym instead.
        if (changed) throw new Error('This word has a shared spelling. You can edit its label or add a note.');
        cursor = Math.max(cursor,...covered.map(span=>span.end));
        continue;
      }
    }
    const key = fold(word);
    const start = sentence.indexOf(key, cursor);
    if (start >= 0) cursor = start + key.length;
    if (!changed) continue;
    if (start < 0) throw new Error('This word has no matching place in the saved sentence.');
    spans.push({start, end:cursor, value:after[i].word!});
  }
  let text = original;
  for (const {start,end,value} of spans.reverse()) {
    text = text.slice(0,exact(start)) + value + text.slice(exact(end));
    const first = ranges.findIndex(r=>r.start >= 0 && r.start <= start && r.end > start);
    const last = ranges.findIndex(r=>r.start >= 0 && r.start < end && r.end >= end);
    if (first < 0 || last < first) throw new Error('This word has no matching place in the saved sentence.');
    const merged = original.slice(exact(ranges[first].start),exact(start)) + value +
      original.slice(exact(end),exact(ranges[last].end));
    tokens.splice(first,last-first+1,merged);
    if (first !== last) {
      const shift = (j:number) => j < first ? j : j <= last ? first : j-(last-first);
      stages = stages.map(stage => {
        const updated = structuredClone(stage);
        for (const node of nodesOf(updated)) {
          if (node.tokenIndex !== undefined) node.tokenIndex = shift(node.tokenIndex);
          if (node.surfaceSpan) node.surfaceSpan = [shift(node.surfaceSpan[0]),shift(node.surfaceSpan[1])];
        }
        updated.realizations?.forEach(group => {group.tokenIndices = [...new Set(group.tokenIndices.map(shift))];});
        return updated;
      });
    }
  }
  return {...withStages(reading, stages), annotation:{...annotation, sentence:text, tokens}};
}

export function renameNode(reading: Editable, stage: number, id: string, field:'label'|'word', text: string,
  steps: PlaybackStep[] = []): Editable {
  const source = nodeAt(reading, stage, id);
  const old = source?.[field];
  if (!old) throw new Error('Select a visible label or word.');
  const value = nonempty(text,field);
  if (value === old) return reading;
  const stages = [...reading.derivationStages];
  const ids = field === 'word' ? wordOccurrences(stages,id,old,steps) : new Set([id]);
  function update(i:number) {
    const copy = structuredClone(stages[i]);
    let found = false;
    for (const node of nodesOf(copy)) {
      if (node.id && ids.has(node.id) && node[field] === old) {
        node[field] = value;
        found = true;
      }
    }
    if (found) stages[i] = copy;
    return found;
  }
  // A label belongs to one uninterrupted state of an occurrence. If the
  // label changes and later changes back those are two distinct states.
  if (field === 'label') {
    for (let i=stage; i>=0 && update(i); i--) { /* same state */ }
    for (let i=stage+1; i<stages.length && update(i); i++) { /* same state */ }
  } else stages.forEach((_,i)=>update(i));
  return field === 'word' ? reflectWords(reading,stages) : withStages(reading,stages);
}

// Users place notes on events, while the stored positions count steps within
// a stage. A new claim can also change the order of the compiler's own steps.
// Match the same occurrence or claim first, falling back to the preceding
// surviving event when the one being annotated has itself been removed.
function stageSteps(reading: Editable, stage: number) {
  const sentence = reading.sentenceCheck?.treeReading ?? reading.annotation.sentence;
  const inputTokens = reading.sentenceCheck?.inputTokens ?? reading.annotation.tokens;
  const {playbackSteps} = prepareReplay({
    ...shownDerivation(reading, sentence, inputTokens), includePlayback: true, sentence, inputTokens });
  return playbackSteps.filter(step => step.replayFrameIndex === stage);
}

function keepTiming(before: Editable, after: Editable, stage: number, previous?: PlaybackStep[], added = false) {
  const {notes, placements} = after.annotation;
  const timedNotes = notes.some(n => n.stage === stage);
  const timedClaims = !added && placements.some(p => p.stage === stage);
  if (!timedNotes && !timedClaims) return after;
  const prior = previous ? previous.filter(s => s.replayFrameIndex === stage) : stageSteps(before, stage);
  let current = stageSteps(after, stage);
  const oldClaims = before.derivationStages[stage].relations;
  const newClaims = after.derivationStages[stage].relations;
  const lookup = (step: PlaybackStep, candidates: PlaybackStep[]) => {
    const claim = step.replayRelationIdentity;
    if (claim) {
      const was = oldClaims[claim.relationIndex];
      let index = newClaims.indexOf(was);
      if (index < 0 && newClaims.length === oldClaims.length) index = claim.relationIndex;
      if (index < 0) index = newClaims.findIndex(next => JSON.stringify(next) === JSON.stringify(was));
      return candidates.findIndex(s => s.replayRelationIdentity?.relationIndex === index);
    }
    return candidates.findIndex(s => !s.replayRelationIdentity && s.operation === step.operation
      && (step.operation === 'StageRecord' || step.targetNodeId === s.targetNodeId));
  };
  function follow(steps: PlaybackStep[], at: number, candidates: PlaybackStep[]) {
    for (let i = Math.min(at, steps.length-1); i >= 0; i--) {
      const found = lookup(steps[i], candidates);
      if (found >= 0) return found;
    }
    return 0;
  }
  if (timedClaims) {
    const regular = (reading: Editable, steps: PlaybackStep[]) => {
      const extra = new Set(reading.annotation.placements.filter(p => p.stage === stage).map(p => p.relation));
      return steps.filter(step => !extra.has(step.replayRelationIdentity?.relationIndex ?? -1));
    };
    const old = regular(before, prior), next = regular(after, current);
    const moved = placements.map(p => p.stage !== stage ? p : {...p, after: follow(old, p.after-1, next)+1});
    if (moved.some((p,i) => p.after !== placements[i].after)) {
      after = {...after, annotation: {...after.annotation, placements: moved}};
      if (timedNotes) current = stageSteps(after, stage);
    }
  }
  if (!timedNotes) return after;
  const shifted = notes.map(n => n.stage !== stage ? n : {...n, step: follow(prior, n.step, current)});
  return {...after, annotation: {...after.annotation, notes:shifted}};
}

// Folding a phrase or hiding a relation removes steps, in any stage.
function keepAllTiming(before: Editable, after: Editable, steps?: PlaybackStep[]) {
  const {notes, placements} = after.annotation;
  for (const stage of new Set([...notes, ...placements].map(item => item.stage)))
    after = keepTiming(before, after, stage, steps);
  return after;
}
function withAppearance(reading: Editable, change: Pick<Annotation, 'folded'|'hiddenRelations'>, steps?: PlaybackStep[]) {
  const {folded, hiddenRelations, ...rest} = {...reading.annotation, ...change};
  return keepAllTiming(reading, {...reading, annotation: {...rest,
    ...(folded?.length ? {folded} : {}), ...(hiddenRelations?.length ? {hiddenRelations} : {})}}, steps);
}

// A phrase that moves is one phrase. Its occurrences fold together.
function phraseOccurrences(stages: DerivationStage[], id: string, steps: PlaybackStep[]) {
  const phrases = stages.flatMap(nodesOf).filter(n => n.id && n.children?.length);
  const links = movements(steps);
  const found = new Set([id]);
  for (const current of found) {
    const lineage = new Set(phrases.filter(n => n.id === current).flatMap(n => n.lineageId ?? []));
    for (const n of phrases)
      if (n.lineageId && lineage.has(n.lineageId) || n.id.endsWith('/' + current) || current.endsWith('/' + n.id)) found.add(n.id);
    for (const [from, to] of links) {
      if (from === current) found.add(to);
      if (to === current) found.add(from);
    }
  }
  return phrases.map(n => n.id).filter((n, i, all) => found.has(n) && all.indexOf(n) === i);
}
const movements = (steps: PlaybackStep[]) => steps.flatMap(step => step.replayRelationLinks ?? []).flatMap(link =>
  link.renderFamily === 'trajectory' && link.sourceNodeId && link.targetNodeId ? [[link.sourceNodeId, link.targetNodeId]] : []);

/** Something moved out of this phrase or into it, so its branches must show. */
export function mustStayOpen(reading: Editable, id: string, steps: PlaybackStep[], phrase = phraseOccurrences(reading.derivationStages, id, steps)) {
  const inside = new Set(reading.derivationStages.flatMap(nodesOf).filter(n => phrase.includes(n.id))
    .flatMap(n => n.children!.flatMap(child => nodesOf({workspaceForest:[child]}))).map(n => n.id));
  return movements(steps).some(([from, to]) => inside.has(from) !== inside.has(to));
}

export function foldPhrase(reading: Editable, id: string, steps: PlaybackStep[]): Editable {
  const folded = reading.annotation.folded ?? [];
  const phrase = phraseOccurrences(reading.derivationStages, id, steps);
  if (folded.includes(id)) return withAppearance(reading, {folded: folded.filter(n => !phrase.includes(n))}, steps);
  if (mustStayOpen(reading, id, steps, phrase)) throw new Error('Can’t draw a triangle over a movement.');
  return withAppearance(reading, {folded: [...folded, ...phrase]}, steps);
}

const sameClaim = (a: DerivationStageRelation, b: DerivationStageRelation) =>
  a.relation === b.relation && JSON.stringify(a.anchors) === JSON.stringify(b.anchors);
/** A stage can restate an earlier claim. The two share one mark. */
export function hideRelations(reading: Editable, chosen: RelationAddress[], hide: boolean, steps?: PlaybackStep[]): Editable {
  const claims = chosen.map(({stage, relation}) => reading.derivationStages[stage].relations[relation]);
  const {hiddenRelations = []} = reading.annotation;
  const next = reading.derivationStages.flatMap((stage, i) => stage.relations.flatMap((claim, j) =>
    (claims.some(other => sameClaim(claim, other)) ? hide : hiddenRelations.some(r => r.stage === i && r.relation === j))
      ? [{stage: i, relation: j}] : []));
  return withAppearance(reading, {hiddenRelations: next}, steps);
}

export function replaceRelation(reading: Editable, stage: number, index: number, claim?: DerivationStageRelation) {
  const relations = [...reading.derivationStages[stage].relations];
  if (!relations[index]) throw new Error('This relation is no longer on the tree.');
  relations.splice(index,1,...(claim ? [claim] : []));
  const result = editStage(reading,stage,{relations});
  if (claim) return result;
  const placements = reading.annotation.placements
    .filter(p=>p.stage!==stage || p.relation!==index)
    .map(p=>p.stage===stage && p.relation>index ? {...p,relation:p.relation-1} : p);
  const {hiddenRelations, ...annotation} = reading.annotation;
  const hidden = hiddenRelations?.filter(r=>r.stage!==stage || r.relation!==index)
    .map(r=>r.stage===stage && r.relation>index ? {...r,relation:r.relation-1} : r);
  return keepTiming(reading, {...result, annotation:{...annotation, placements, ...(hidden?.length ? {hiddenRelations:hidden} : {})}}, stage);
}

export function addRelation(reading: Editable, steps: PlaybackStep[], frame: number, claim: DerivationStageRelation) {
  const stage = steps[frame].replayFrameIndex!;
  const placements = reading.annotation.placements;
  const added = new Set(placements.filter(p=>p.stage===stage).map(p=>p.relation));
  const after = steps.slice(0,frame+1).filter(s=>s.replayFrameIndex===stage
    && !added.has(s.replayRelationIdentity?.relationIndex ?? -1)).length;
  const relations = [...reading.derivationStages[stage].relations,claim];
  const position = { stage, after, relation:relations.length-1 };
  const result = editStage(reading,stage,{relations});
  return keepTiming(reading, {...result, annotation:{...reading.annotation,placements:[...placements,position]}}, stage, steps, true);
}

const record = (value:unknown):value is Record<string,unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
function validateRoles(block: unknown, ids?: Set<string>) {
  if (!record(block)) throw new Error('Each relation needs named participants or values.');
  if (ids && !Object.keys(block).length) throw new Error('Choose a participant for the relation.');
  for (const [field,raw] of Object.entries(block)) {
    if (Array.isArray(raw) && !raw.length) throw new Error('A participant or feature list cannot be empty.');
    if (!field.trim()) throw new Error('Give every feature and participant a name.');
    for (const value of Array.isArray(raw) ? raw : [raw]) {
      if (typeof value !== 'string' || !value.trim()) throw new Error('Check “'+field+'”. Use a string or a list of strings.');
      if (ids && !ids.has(value)) throw new Error('“'+value+'” is not a node ID here.');
    }
  }
}
function fixedFields(old:object, current:object, allowed:string[]) {
  const keys = new Set([...Object.keys(old),...Object.keys(current)]);
  for (const key of keys) {
    if (!allowed.includes(key) && JSON.stringify(old[key])!==JSON.stringify(current[key]))
      throw new Error('The “'+key+'” field cannot be edited here.');
  }
}

// JSON uses exactly the same stages as the visual editor. The fixed topology
// also bounds recursion on arbitrary pasted input before Replay sees it.
export function editSource(reading: Editable, index:number, stage:DerivationStage): Editable {
  const original = reading.derivationStages[index];
  if (!record(stage) || !Array.isArray(stage.workspaceForest) || !Array.isArray(stage.relations))
    throw new Error('This stage needs a workspaceForest and a list of relations.');
  fixedFields(original,stage,['workspaceForest','statement','stageRecord','relations']);
  nonempty(stage.statement,'statement');
  nonempty(stage.stageRecord,'Stage Record');
  function branch(old:SyntaxNode[], current:SyntaxNode[]) {
    if (!Array.isArray(current) || old.length!==current.length) throw new Error('Keep the existing branches.');
    current.forEach((n,i)=>{
      const source = old[i];
      if (!record(n) || n.id !== source.id) throw new Error('Keep the original node IDs and branch order.');
      fixedFields(source,n,['label','word','children']);
      nonempty(n.label,'label');
      if (source.word !== undefined) nonempty(n.word!,'word');
      else if (n.word !== undefined) throw new Error('Only existing words can be replaced.');
      branch(source.children??[], n.children??[]);
    });
  }
  branch(original.workspaceForest,stage.workspaceForest);
  const ids = new Set(nodesOf(stage).flatMap(n=>[n.id!,...(n.aliasIds??[])]));
  const prior = new Set(index ? nodesOf(reading.derivationStages[index-1]).map(n=>n.id!) : []);
  for (const relation of stage.relations) {
    if (!record(relation)) throw new Error('A relation must be an object.');
    if (original.relations.some(r=>JSON.stringify(r)===JSON.stringify(relation))) continue;
    fixedFields({},relation,['relation','anchors','priorAnchors','values']);
    nonempty(relation.relation,'relation name');
    validateRoles(relation.anchors,ids);
    if (relation.priorAnchors!==undefined) validateRoles(relation.priorAnchors,prior);
    if (relation.values!==undefined) validateRoles(relation.values);
  }
  const stages = [...reading.derivationStages];
  stages[index] = stage;
  const result = reflectWords(reading,stages);
  const placements = reading.annotation.placements;
  if (stage.relations.length !== original.relations.length &&
    [...placements, ...reading.annotation.hiddenRelations ?? []].some(p=>p.stage===index))
    throw new Error('Add or remove relations on the tree to keep their Replay timing.');
  return JSON.stringify(stage.relations)===JSON.stringify(original.relations) ? result : keepTiming(reading, result, index);
}
