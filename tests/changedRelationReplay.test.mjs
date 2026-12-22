import assert from 'node:assert/strict';
import test from 'node:test';
import { prepareReplay } from '../replay/prepareReplay.ts';
import { compileRelationRenderPlan } from '../replay/relations/renderPlanCompiler.ts';
import { visiblePlanFrameItems } from '../replay/relations/relationFrame.ts';
import { planItemRelationRefs, isPlanItemRevealed } from '../replay/relations/renderPlan.ts';
import { normalizeParseBundle } from '../server/babelParser/parseNormalization.js';
import { closeoutPayload, closeoutSentence } from './helpers/rendererCloseoutFixture.mjs';
import * as d3 from 'd3';
import { fixtureRecord } from './helpers/replayInvariantCorpus.mjs';
import { checkNoEarlyReveal, frameStructure } from './helpers/replayInvariants.mjs';
import { checkMarkPersistence, checkStepSemantics } from './helpers/replayStepInvariants.mjs';

const forest = [{ id: 'tp', label: 'TP', children: [
  { id: 'subject', label: 'DP', word: 'they', tokenIndex: 0 },
  { id: 'head', label: 'T', word: 'read', tokenIndex: 1 }
] }];
const anchors = { collector: 'head', goal: 'subject' };
const stage = (features, prior = false) => ({ statement: 'An authored state.', stageRecord: 'The feature collection is updated.',
  workspaceForest: structuredClone(forest), relations: [{ relation: 'Feature collection', anchors,
    ...(prior ? { priorAnchors: anchors } : {}), values: { features } }] });
const replay = stages => prepareReplay({ sentence: 'they read', inputTokens: ['they', 'read'], derivationStages: stages, includePlayback: true });
const plaques = (plan, frame, played = new Set([0])) => visiblePlanFrameItems(plan, frame, played).filter(item => item.kind === 'node-plaque');

test('a changed collection gets its own moment and does not rewrite earlier plaque content', () => {
  const stages = [stage(['plural']), stage(['plural', 'third person'])], original = structuredClone(stages);
  const prepared = replay(stages), plan = prepared.relationRenderPlan;
  assert.deepEqual(prepared.playbackSteps.filter(step => step.replayKind === 'relation').map(step => step.replayRelationIdentity), [
    { stageIndex: 0, relationIndex: 0 }, { stageIndex: 1, relationIndex: 0 }
  ]);
  assert.deepEqual(plaques(plan, 0).flatMap(item => item.rows.map(row => row.value)), ['plural']);
  assert(!plaques(plan, 1, new Set()).some(item => item.rows.some(row => row.value === 'third person')));
  assert(plaques(plan, 1).some(item => item.rows.some(row => row.value === 'third person')));
  assert.deepEqual(stages, original);
});

test('an explicit update replaces the earlier collection at its owning relation and seeking preserves both states', () => {
  const prepared = replay([stage(['plural']), stage(['plural', 'third person'], true)]), plan = prepared.relationRenderPlan;
  for (const frame of [0, 1, 0, 1]) {
    const active = plaques(plan, frame);
    assert.equal(active.length, 1);
    assert.deepEqual(active[0].rows.map(row => row.value), frame ? ['plural', 'third person'] : ['plural']);
  }
  assert.deepEqual(plaques(plan, 1, new Set()).flatMap(item => item.rows.map(row => row.value)), ['plural']);
});

test('an exact restatement reuses ink while preserving both authored relation moments', () => {
  const prepared = replay([stage(['plural']), stage(['plural'])]), plan = prepared.relationRenderPlan;
  assert.equal(plaques(plan, 1).length, 1);
  assert.deepEqual(planItemRelationRefs(plaques(plan, 1)[0]).map(ref => ref.stageIndex), [0, 1]);
  assert.equal(prepared.playbackSteps.filter(step => step.replayKind === 'relation').length, 2, 'the renderer must not erase authored records');
});

test('a changed same-anchor collection replaces its earlier value without requiring repeated prior anchors', () => {
  const plan = replay([stage(['singular']), stage(['plural'])]).relationRenderPlan;
  assert.equal(plaques(plan, 1).length, 1, 'the current collection retires the obsolete plaque');
  assert.deepEqual(plaques(plan, 1)[0].rows.map(row => row.value), ['plural']);
});

test('implicit collection updates retire plaque and connectors together at their exact moment, including after unchanged stages', () => {
  const unchanged = stage(['singular']);
  unchanged.relations = [];
  const changed = stage(['plural', 'third person']);
  changed.relations.unshift({ relation: 'Unfamiliar note', anchors: { subject: 'subject' }, values: { note: 'Keep this separate.' } });
  const authored = [stage(['singular']), unchanged, changed], original = structuredClone(authored);
  const plan = replay(authored).relationRenderPlan;
  const rows = (frame, played) => visiblePlanFrameItems(plan, frame, played)
    .filter(item => item.kind === 'node-plaque' || item.kind === 'directed-path' && item.pathStyle === 'case-agree')
    .flatMap(item => item.kind === 'node-plaque' ? item.rows.map(row => row.value) : [item.featureRow.value]);
  for (const frame of [0, 1, 2, 0, 2]) {
    assert.deepEqual(rows(frame, new Set([0])), ['singular', 'singular']);
    if (frame === 2) assert.deepEqual(rows(frame, new Set([0, 1])).sort(), ['plural', 'plural', 'third person', 'third person'].sort());
  }
  assert.deepEqual(authored, original);
});

test('independent feature fields on the same participants persist separately', () => {
  const number = stage(['plural']), person = stage(['third person']);
  number.relations[0].values = { number: 'plural' };
  person.relations[0].values = { person: 'third person' };
  const plan = replay([number, person]).relationRenderPlan;
  assert.deepEqual(plaques(plan, 1).flatMap(item => item.rows).sort((a, b) => a.label.localeCompare(b.label)), [
    { label: 'number', value: 'plural' }, { label: 'person', value: 'third person' }
  ]);
});

test('competing prior or current collections do not acquire an inferred winner', () => {
  const competing = stage(['singular']);
  competing.relations.push(stage(['plural']).relations[0]);
  for (const stages of [[competing, stage(['dual'])], [stage(['dual']), competing]]) {
    const plan = replay(stages).relationRenderPlan;
    assert.deepEqual(plaques(plan, 1, null).flatMap(item => item.rows.map(row => row.value)).sort(), ['dual', 'plural', 'singular']);
  }
});

test('the same spelling of an occurrence ID cannot bridge changed lineage, duplicate IDs or a missing stage', () => {
  for (const mutation of ['lineage', 'duplicate', 'missing']) {
    const first = stage(['singular']), middle = stage(['singular']), last = stage(['plural']);
    middle.relations = [];
    if (mutation === 'lineage') last.workspaceForest[0].children[0].lineageId = 'different-occurrence';
    else if (mutation === 'duplicate') middle.workspaceForest.push(structuredClone(middle.workspaceForest[0].children[0]));
    else middle.workspaceForest[0].children.shift();
    // Render-plan compilation is the boundary under test; a duplicate stage is
    // deliberately not admitted to ordinary Replay by prepareReplay.
    const plan = compileRelationRenderPlan([first, middle, last]);
    assert.deepEqual(plaques(plan, 2, null).flatMap(item => item.rows.map(row => row.value)).sort(), ['plural', 'singular'], mutation);
  }
});

test('an invalid explicit predecessor cannot be silently replaced by same-participant inference', () => {
  const changed = stage(['plural']);
  changed.relations[0].priorAnchors = { collector: 'head', goal: 'missing' };
  const plan = replay([stage(['singular']), changed]).relationRenderPlan;
  assert.equal(plaques(plan, 1).length, 2);
  assert(plan.diagnostics.some(item => item.kind === 'prior-anchor-unresolved'));
});

test('different accepted outcomes preserve their independent collection claims', () => {
  const first = stage(['singular']), next = stage(['plural']);
  first.relations[0].values.outcome = 'licensed';
  next.relations[0].values.outcome = 'blocked';
  const plan = replay([first, next]).relationRenderPlan;
  assert.equal(plaques(plan, 1).length, 2);
});

test('unchanged restatements and successive updates retain their separate histories', () => {
  const authored = [stage(['singular']), stage(['singular']), stage(['plural']), stage(['dual'])];
  const plan = replay(authored).relationRenderPlan;
  for (const frame of [0, 1, 2, 3, 1, 3]) {
    const active = plaques(plan, frame);
    assert.equal(active.length, 1);
    assert.deepEqual(active[0].rows.map(row => row.value), [['singular'], ['singular'], ['plural'], ['dual']][frame]);
  }
  assert.deepEqual(planItemRelationRefs(plaques(plan, 1)[0]).map(ref => ref.stageIndex), [0, 1]);
  assert.deepEqual(plaques(plan, 2, new Set()).flatMap(item => item.rows.map(row => row.value)), ['singular']);
  assert.deepEqual(plaques(plan, 3, new Set()).flatMap(item => item.rows.map(row => row.value)), ['plural']);
});

test('explicit participant transfers remain valid and mixed Case/feature claims do not imply a collection-only update', () => {
  const transferred = stage(['plural']);
  transferred.workspaceForest[0].children.push({ id: 'other', label: 'DP', word: 'others' });
  transferred.relations[0].anchors = { collector: 'head', goal: 'other' };
  transferred.relations[0].priorAnchors = anchors;
  const explicit = compileRelationRenderPlan([stage(['singular']), transferred]);
  assert.equal(plaques(explicit, 1, null).length, 1);
  assert.deepEqual(visiblePlanFrameItems(explicit, 1, null).filter(item => item.pathStyle === 'case-agree')
    .map(item => item.toNodeId), ['other']);
  const first = stage(['singular']), next = stage(['plural']);
  first.relations[0].values.case = 'nominative';
  next.relations[0].values.case = 'nominative';
  const mixed = compileRelationRenderPlan([first, next]);
  assert.equal(plaques(mixed, 1, null).length, 2);
});

test('a relation that owns an adjunction completes it at its own moment, and later relations leave syntax unchanged', () => {
  const word = (id, label, surface, tokenIndex) => ({ id, label, word: surface, tokenIndex });
  const branch = (id, label, children) => ({ id, label, children });
  const clause = () => branch('cp', 'CP', [word('c', 'C', 'that', 2), word('v', 'V', 'stand', 3)]);
  const stages = [
    { statement: 'Select the pieces.', stageRecord: 'Three separate workspaces.', relations: [],
      workspaceForest: [word('q', 'Q', 'two', 0), branch('np', 'NP', [branch('nbar', "N'", [word('n', 'N', 'houses', 1)])]), clause()] },
    { statement: 'Adjoin the relative inside NP, then quantify it.', stageRecord: 'The relative adjoins to the noun, then the numeral quantifies it.',
      relations: [
        { relation: 'relative attachment', anchors: { relativeClause: 'cp', attachmentSite: 'nbar2' } },
        { relation: 'material modification', anchors: { modifier: 'cp', modifiedNominal: 'nbar2' }, priorAnchors: { nominal: 'np' } },
        { relation: 'numeral quantification', anchors: { numeral: 'q', quantityPhrase: 'qp' } }
      ],
      workspaceForest: [branch('qp', 'QP', [word('q', 'Q', 'two', 0),
        branch('np', 'NP', [branch('nbar2', "N'", [branch('nbar', "N'", [word('n', 'N', 'houses', 1)]), clause()])])])] }
  ];
  const steps = prepareReplay({ sentence: 'two houses that stand', inputTokens: ['two', 'houses', 'that', 'stand'],
    derivationStages: stages, includePlayback: true }).playbackSteps;
  const parents = canvas => {
    const map = new Map();
    const visit = (node, parent) => { map.set(node.id, parent); node.children?.forEach(child => visit(child, node.id)); };
    (canvas.replayOrigin?.kind === 'workspace' ? canvas.children : [canvas]).forEach(root => visit(root, null));
    return map;
  };
  const at = operation => steps.findIndex(step => step.replayKind === 'relation' && step.operation === operation);
  const owner = parents(steps[at('material modification')].replayCanvasData);
  assert.equal(owner.get('nbar2'), 'np', 'the new N′ attaches inside NP at its owning relation');
  assert.equal(owner.get('nbar'), 'nbar2', 'the earlier N′ moves under the new N′ at the same moment');
  const later = at('numeral quantification');
  assert.deepEqual(parents(steps[later].replayCanvasData), parents(steps[later - 1].replayCanvasData),
    'a relation that owns no structure leaves every branch unchanged');
});

test('changed same-anchor claims retain distinct Replay moments and replacement values beside a malformed relation', () => {
  const raw = closeoutPayload(), original = structuredClone(raw);
  const bundle = normalizeParseBundle(raw, 'xbar', closeoutSentence, 'gpt', true);
  const analysis = bundle.analyses[0];
  assert.deepEqual(raw, original);
  assert.deepEqual(analysis.derivationStages.at(-1).workspaceForest.map(node => node.id), ['abandoned', 'clause']);
  assert.deepEqual(analysis.derivationStages[1].relations[1].relationContractFailure.raw.values, ['retained original value']);
  const replay = prepareReplay({ sentence: closeoutSentence, derivationStages: analysis.derivationStages, includePlayback: true });
  assert.deepEqual(replay.playbackSteps.filter(step => step.replayKind === 'relation').map(step => step.replayRelationIdentity),
    [{ stageIndex: 0, relationIndex: 0 }, { stageIndex: 1, relationIndex: 0 },
      { stageIndex: 1, relationIndex: 1 }, { stageIndex: 2, relationIndex: 0 }]);
  const plaques = replay.relationRenderPlan.frames.flatMap((frame, index) => frame.items.filter(item => item.kind === 'node-plaque'
    && item.relationRef.stageIndex === index));
  assert.deepEqual(plaques.map(item => item.rows.map(row => row.value)),
    [['number: singular'], ['number: plural'], ['number: plural', 'Case: nominative']]);
  assert.equal(new Set(plaques.map(item => item.claimIdentity ?? item.tier2ClaimIdentity)).size, 3);
  for (const [stageIndex, expected] of [['number: singular'], ['number: plural'], ['number: plural', 'Case: nominative']].entries()) {
    const visible = replay.relationRenderPlan.frames[stageIndex].items.filter(item => item.kind === 'node-plaque'
      && isPlanItemRevealed(item, stageIndex, new Set([0])));
    assert.deepEqual(visible.flatMap(item => item.rows.map(row => row.value)), expected);
  }
});

const prepared = id => {
  const record = fixtureRecord(id);
  return { record, replay: prepareReplay({ ...structuredClone(record), includePlayback: true }) };
};
const moment = (steps, stage, relation) => steps.findIndex(step => step.replayKind === 'relation'
  && step.replayRelationIdentity.stageIndex === stage && step.replayRelationIdentity.relationIndex === relation);
const owns = (item, stage, relation) => planItemRelationRefs(item).some(ref => ref.stageIndex === stage && ref.relationIndex === relation);
/** Whether an item is revealed at each step of its frame's stage, as the renderer selects it. */
const revealedAcross = (replay, item, stage) => {
  const played = new Set();
  return replay.playbackSteps.flatMap(step => {
    if (step.replayFrameIndex !== stage) return [];
    const active = step.replayKind === 'relation' ? step.replayRelationIdentity.relationIndex : null;
    if (active !== null) played.add(active);
    return [isPlanItemRevealed(item, stage, played, active)];
  });
};

test('a persistent mark stays until the movement that carries its anchor away', () => {
  // Stage 3 moves the V-to-I complex holding v2 on to C; v2 keeps its place until that moment.
  const { record, replay } = prepared('replay-regressions/case-source-transfer.json#');
  const steps = replay.playbackSteps, carried = moment(steps, 2, 2), first = steps.findIndex(step => step.replayFrameIndex === 2);
  const arrow = replay.relationRenderPlan.frames[2].items.find(item => item.kind === 'trajectory' && owns(item, 1, 1));
  assert(arrow, 'stage 2\'s V-to-I arrow is materialized for stage 3');
  assert.deepEqual([arrow.supersededAt?.stageIndex, arrow.supersededAt?.relationIndex], [2, 2]);
  assert.deepEqual(revealedAcross(replay, arrow, 2), steps.filter(step => step.replayFrameIndex === 2).map((_step, index) => first + index < carried));
  assert.deepEqual(checkMarkPersistence(replay, record).filter(found => found.subtype === 'ends-before-removal'), []);
});

test('a restated occurrence keeps its preceding label until the relation that names it', () => {
  // Stage 2 restates matrixI as V-adjoined; V-to-I head movement is the first relation naming it.
  const { record, replay } = prepared('movement/holdout-transitions.json#/1');
  const steps = replay.playbackSteps, adjoins = moment(steps, 1, 1);
  const labelAt = index => d3.hierarchy(steps[index].replayCanvasData).find(node => node.data.id === 'matrixI').data.label;
  steps.forEach((step, index) => {
    if (step.replayFrameIndex === 1) assert.equal(labelAt(index), index < adjoins ? 'I⁰ [finite]' : 'I⁰ [finite, V-adjoined]', `frame ${index + 1}`);
  });
  assert.deepEqual(checkStepSemantics(replay, record).filter(found => found.subtype === 'unowned-repaint'), []);
});

/** What one authored occurrence displays at a step: its own fields and the derived words shown under it. */
const shown = (step, id) => {
  const structure = frameStructure(step);
  const node = [...structure.nodes.values()].find(candidate => candidate.data.id === id || candidate.data.replayOrigin?.authoredId === id);
  const words = (node.children ?? []).filter(child => child.data.replayOrigin?.kind === 'word' && structure.displayed.has(child.data.id));
  return { label: node.data.label, word: node.data.word, words: words.map(child => child.data.label) };
};
const stageSteps = (steps, stage) => steps.flatMap((step, index) => step.replayFrameIndex === stage ? [index] : []);
const authoredStage = (workspaceForest, relations = []) => ({ statement: 'An authored state.', stageRecord: 'An authored account.', workspaceForest, relations });
const replayOf = record => ({ record, replay: prepareReplay({ ...structuredClone(record), includePlayback: true }) });

const dp = (nLabel, word = 'dog') => ({ id: 'dp', label: 'DP', lineageId: 'subject', children: [
  { id: 'd', label: 'D', word: 'the', tokenIndex: 0 }, { id: 'n', label: nLabel, word, tokenIndex: 1 }] });
const raising = (landing, later) => ({ sentence: 'the dog will bark', derivationStages: [
  authoredStage([{ id: 'tbar', label: "T'", children: [{ id: 't', label: 'T', word: 'will', tokenIndex: 2 },
    { id: 'vp', label: 'VP', children: [dp('N [unvalued]'), { id: 'v', label: 'V', word: 'bark', tokenIndex: 3 }] }] }]),
  authoredStage([{ id: 'tp', label: 'TP', children: [landing, { id: 'tbar', label: "T'", children: [{ id: 't', label: 'T', word: 'will', tokenIndex: 2 },
    { id: 'vp', label: 'VP', children: [{ id: 'lower', label: 'DP', lineageId: 'subject', silent: true }, { id: 'v', label: 'V', word: 'bark', tokenIndex: 3 }] }] }] }], [
    { relation: 'A-movement', anchors: { source: 'lower', landing: 'dp' }, priorAnchors: { source: 'dp' } }, later])] });

test('a movement shows its complete landing, including a restated descendant that a later relation names', () => {
  // The retained DP lands with its noun valued; the later Case relation only names it.
  const { record, replay } = replayOf(raising(dp('N [valued]'), { relation: 'Case context', anchors: { nominal: 'n', assigner: 't' } }));
  const steps = replay.playbackSteps, moves = moment(steps, 1, 0);
  assert.equal(shown(steps[moves - 1], 'n').label, 'N [unvalued]');
  assert.equal(frameStructure(steps[moves]).parent.get('dp'), 'tp');
  assert.deepEqual(shown(steps[moves], 'n'), { label: 'N [valued]', word: 'dog', words: ['dog'] });
  assert.deepEqual(checkStepSemantics(replay, record), []);
});

test('a movement keeps the landing word that a later realization owns until that realization', () => {
  const { record, replay } = replayOf(raising(dp('N [valued]', 'dogs'), { relation: 'VocabularyInsertion', anchors: { terminal: 'n' } }));
  const steps = replay.playbackSteps, moves = moment(steps, 1, 0), inserts = moment(steps, 1, 1);
  assert.deepEqual(shown(steps[moves], 'n'), { label: 'N [valued]', word: 'dog', words: ['dog'] });
  assert.deepEqual(shown(steps[inserts], 'n'), { label: 'N [valued]', word: 'dogs', words: ['dogs'] });
  assert.deepEqual(checkStepSemantics(replay, record), []);
});

test('a movement keeps a landing word that a relation pronouncing its ancestor realizes until that relation', () => {
  // No relation names n; the insertion pronounces the DP that holds it, so n's word is that insertion's.
  for (const label of ['N [unvalued]', 'N [valued]']) {
    const { record, replay } = replayOf(raising(dp(label, 'dogs'), { relation: 'VocabularyInsertion', anchors: { terminal: 'dp' } }));
    const steps = replay.playbackSteps, moves = moment(steps, 1, 0), inserts = moment(steps, 1, 1);
    assert.equal(frameStructure(steps[moves]).parent.get('dp'), 'tp');
    assert.deepEqual(shown(steps[moves], 'n'), { label, word: 'dog', words: ['dog'] }, label);
    assert.deepEqual(shown(steps[inserts], 'n'), { label, word: 'dogs', words: ['dogs'] }, label);
    assert.deepEqual([...checkStepSemantics(replay, record), ...checkNoEarlyReveal(replay)], []);
    // Control: the word changing with the movement is reported, though the movement owns the landing.
    const broken = { ...replay, playbackSteps: structuredClone(steps) };
    broken.playbackSteps[moves].replayCanvasData = structuredClone(steps[inserts].replayCanvasData);
    assert(checkStepSemantics(broken, record).some(found => found.subtype === 'unowned-repaint' && found.subject === 'n::__leaf'
      && found.frame === moves + 1), label);
  }
});

/** A retained head under a new T: stage 2 restates it, and its second relation names it. */
const underT = (before, after, relations) => {
  const vp = head => ({ id: 'vp', label: 'VP', children: [head, { id: 'obj', label: 'DP', word: 'home', tokenIndex: 2 }] });
  const subject = { id: 'subj', label: 'DP', word: 'they', tokenIndex: 0 };
  return { sentence: 'they walked home', derivationStages: [authoredStage([subject, vp(before)]),
    authoredStage([{ id: 'tp', label: 'TP', children: [subject, { id: 'tbar', label: "T'", children: [
      { id: 't', label: 'T [past]', silent: true }, vp(after)] }] }], relations ?? [
      { relation: 'Agree', anchors: { probe: 't', goal: 'subj' } }, { relation: 'Morphological realization', anchors: { exponent: 'v' } }])] };
};

test('a restated lexical word under a restated parent: each waits for the relation naming it', () => {
  // Restating walk as walked changes the word leaf's generated id; the occurrence is the same.
  const { record, replay } = replayOf(underT({ id: 'p', label: 'V [unvalued]', children: [{ id: 'w', label: 'walk', word: 'walk', tokenIndex: 1 }] },
    { id: 'p', label: 'V [valued]', children: [{ id: 'w', label: 'walked', word: 'walked', tokenIndex: 1 }] },
    [{ relation: 'Agree', anchors: { probe: 't', goal: 'p' } }, { relation: 'Morphological realization', anchors: { exponent: 'w' } }]));
  const steps = replay.playbackSteps, values = moment(steps, 1, 0), realizes = moment(steps, 1, 1);
  for (const index of stageSteps(steps, 1)) {
    assert.equal(shown(steps[index], 'p').label, index < values ? 'V [unvalued]' : 'V [valued]', `frame ${index + 1}`);
    assert.equal(shown(steps[index], 'w').label, index < realizes ? 'walk' : 'walked', `frame ${index + 1}`);
  }
  assert.deepEqual(checkStepSemantics(replay, record).filter(found => found.subtype === 'unowned-repaint'), []);
});

test('a waiting occurrence keeps its derived word, or its lack of one, until the relation naming it', () => {
  for (const [before, after] of [[{ id: 'v', label: 'V', word: 'walked', tokenIndex: 1 }, { id: 'v', label: 'V' }],
    [{ id: 'v', label: 'V' }, { id: 'v', label: 'V', word: 'walked', tokenIndex: 1 }]]) {
    const { record, replay } = replayOf(underT(before, after)), steps = replay.playbackSteps, realizes = moment(steps, 1, 1);
    const words = word => word ? [word] : [];
    for (const index of stageSteps(steps, 1))
      assert.deepEqual(shown(steps[index], 'v'), index < realizes ? { label: 'V', word: before.word, words: words(before.word) }
        : { label: 'V', word: after.word, words: words(after.word) }, `frame ${index + 1}`);
    // The selection of a word that waits for its owner is no step; the stage is counted without it.
    const counted = stageSteps(steps, 1).map(index => steps[index]);
    assert.deepEqual(counted.map(step => step.replayStageStepIndex), counted.map((_step, index) => index));
    assert(counted.every(step => step.replayProgressLabel.endsWith(`/${counted.length}`)));
    assert.deepEqual([...checkStepSemantics(replay, record), ...checkNoEarlyReveal(replay)], []);
    // Control: the word may come or go only at the relation naming its owner, not at the earlier Agree.
    const agrees = moment(steps, 1, 0), broken = { ...replay, playbackSteps: structuredClone(steps) }, word = 'v::__leaf';
    const visible = broken.playbackSteps[agrees].replayVisibleNodeIds;
    broken.playbackSteps[agrees].replayVisibleNodeIds = before.word ? visible.filter(id => id !== word) : [...visible, word];
    const findings = before.word ? checkStepSemantics(broken, record) : checkNoEarlyReveal(broken);
    assert(findings.some(found => found.frame === agrees + 1 && found.detail.startsWith(`${word} ${before.word ? 'disappears' : 'appears'}`)));
  }
});

test('a word with its own pronunciation owner comes or goes only at that owner, not at an earlier relation naming it', () => {
  // Agree names v first; the insertion establishes v's pronunciation.
  const relations = [{ relation: 'Agree', anchors: { probe: 't', goal: 'v' } }, { relation: 'VocabularyInsertion', anchors: { terminal: 'v' } }];
  for (const [before, after] of [[{ id: 'v', label: 'V', word: 'walked', tokenIndex: 1 }, { id: 'v', label: 'V' }],
    [{ id: 'v', label: 'V' }, { id: 'v', label: 'V', word: 'walked', tokenIndex: 1 }]]) {
    const { record, replay } = replayOf(underT(before, after, relations)), steps = replay.playbackSteps;
    const agrees = moment(steps, 1, 0), inserts = moment(steps, 1, 1), words = word => word ? [word] : [];
    assert.deepEqual(shown(steps[agrees], 'v').words, words(before.word));
    assert.deepEqual(shown(steps[inserts], 'v').words, words(after.word));
    assert.deepEqual([...checkStepSemantics(replay, record), ...checkNoEarlyReveal(replay)], []);
    // Control: the insertion's frame shown at the Agree moment instead.
    const broken = { ...replay, playbackSteps: structuredClone(steps) };
    Object.assign(broken.playbackSteps[agrees], { replayCanvasData: structuredClone(steps[inserts].replayCanvasData),
      replayVisibleNodeIds: [...steps[inserts].replayVisibleNodeIds] });
    const findings = before.word ? checkStepSemantics(broken, record) : checkNoEarlyReveal(broken);
    assert(findings.some(found => found.frame === agrees + 1 && found.detail.startsWith(`v::__leaf ${before.word ? 'disappears' : 'appears'}`)),
      JSON.stringify(findings));
  }
});

const thetaForest = [{ id: 'vp', label: 'VP', children: [{ id: 'agent', label: 'X', word: 'Mia' },
  { id: 'bar', label: "V'", children: [{ id: 'v', label: 'X', word: 'bought' }, { id: 'theme', label: 'X', word: 'books' }] }] }];
const theta = (arguments_, labels) => ({ relation: 'ThetaAssignment', anchors: { predicate: 'v', arguments: arguments_ }, values: { arguments: labels } });
const thetaStage = relations => authoredStage(structuredClone(thetaForest), relations);
const themeBadges = (plan, frame) => plan.frames[frame].items.find(item => item.kind === 'node-badges' && item.badgeStyle === 'theta-role' && owns(item, 0, 0));
const yieldsAt = item => item?.supersededAt && [item.supersededAt.stageIndex, item.supersededAt.relationIndex];

test('restating a theta claim does not compose its grid: the badges yield to the relation adding a role', () => {
  const theme = theta(['theme'], ['Theme']), both = theta(['agent', 'theme'], ['Agent', 'Theme']);
  assert.deepEqual(yieldsAt(themeBadges(compileRelationRenderPlan([thetaStage([theme]), thetaStage([theme, both])]), 1)), [1, 1]);
  const plan = compileRelationRenderPlan([thetaStage([theme]), thetaStage([theme]), thetaStage([both])]);
  assert(themeBadges(plan, 1) && !themeBadges(plan, 1).supersededAt, 'a restatement alone composes nothing');
  assert.deepEqual(yieldsAt(themeBadges(plan, 2)), [2, 0], 'the badges stay into the composing stage until its moment');
});

test('a theta grid composed in an earlier stage stays composed when a later stage restates its contributors', () => {
  const theme = theta(['theme'], ['Theme']), both = theta(['agent', 'theme'], ['Agent', 'Theme']);
  const record = { sentence: 'Mia bought books', derivationStages: [thetaStage([theme, both]),
    thetaStage([{ relation: 'Context', anchors: { head: 'v' } }, theme, both])] };
  const { replay } = replayOf(record), plan = replay.relationRenderPlan;
  const badges = frame => plan.frames[frame].items.filter(item => item.kind === 'node-badges' && item.badgeStyle === 'theta-role');
  // Stage 1 composes the grids at the Agent+Theme moment; neither claim's badges return in stage 2.
  assert.deepEqual(badges(0).map(item => planItemRelationRefs(item).map(ref => `${ref.stageIndex}:${ref.relationIndex}`)), [['0:0']]);
  assert.deepEqual(badges(1), []);
  assert.deepEqual(checkMarkPersistence(replay, record), []);
  // Control: the Theme badges painted again beside the grid composing them with Agent+Theme.
  const { supersededAt: _yield, ...returned } = badges(0)[0];
  const broken = { ...replay, relationRenderPlan: { ...plan, frames: plan.frames.map((frame, index) => index === 1
    ? { ...frame, items: [...frame.items, { ...returned, appearsAtStage: 0 }] } : frame) } };
  const first = replay.playbackSteps.findIndex(step => step.replayFrameIndex === 1);
  assert(checkMarkPersistence(broken, record).some(found => found.subtype === 'composed-still-paints'
    && found.subject === 'node-badges theta.grid 0:0' && found.frame === first + 1));
});
