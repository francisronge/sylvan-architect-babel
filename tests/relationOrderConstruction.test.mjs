import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import { prepareReplay } from '../replay/prepareReplay.ts';
import { fixtureRecord } from './helpers/replayInvariantCorpus.mjs';
import {
  checkAttachAtMerge,
  checkLandingAttached,
  checkNoEarlyReveal,
  checkParentAfterChildren,
  checkRelationConstruction,
  checkRelationMoments,
  checkStableConstruction,
  checkStageCompletion
} from './helpers/replayInvariants.mjs';
import fs, { readFileSync } from 'node:fs';
import { orderRelationMoments } from '../replay/relationMomentOrder.ts';
import { piedPipedPhrase } from '../replay/treeTransitions.ts';
import { buildReplayPlayback } from '../replay/replaySnapshot.ts';
import { normalizeParseBundle } from '../server/babelParser/parseNormalization.js';
import { bindRelationPlanFrame } from '../replay/relations/geometryBinding.ts';
import { visiblePlanFrameItems } from '../replay/relations/relationFrame.ts';
import { planItemRelationRefs } from '../replay/relations/renderPlan.ts';
import { TIER2_FACET_RECIPES } from '../replay/relations/tier2FacetRecipes.ts';
import { buildPublicFacetFixture } from './helpers/tier2PublicFixtures.mjs';
import { compileRelationRenderPlan } from '../replay/relations/renderPlanCompiler.ts';

/* Authored relation order decides moment order, never whether construction
 * builds forward. Each case authors one stage's relations in an order that
 * once broke construction and expects the guarantees every order has. */

const reorder = (record, stage, order) => {
  const relations = record.derivationStages[stage].relations;
  record.derivationStages[stage].relations = order.map(index => relations[index]);
  return record;
};
const prepare = record => prepareReplay({ ...structuredClone(record), includePlayback: true });
const CHECKS = [checkLandingAttached, checkNoEarlyReveal, checkParentAfterChildren, checkRelationMoments,
  checkStableConstruction, checkAttachAtMerge, checkRelationConstruction, checkStageCompletion];
const violations = (replay, record) => CHECKS.flatMap(check => check(replay, record))
  .map(violation => `${violation.rule}@${violation.frame}: ${violation.detail}`);
const stageSteps = (replay, stage) => replay.playbackSteps.filter(step => step.replayFrameIndex === stage);
const relationMoment = (steps, relationIndex) => steps.findIndex(step => step.replayKind === 'relation'
  && step.replayRelationIdentity.relationIndex === relationIndex);
// Category names are open: renaming them changes no visibility.
const renameTense = (record, labels) => {
  const rename = node => ({ ...node, ...(labels.includes(node.label) ? { label: `Tns${node.label}` } : {}),
    ...(node.children ? { children: node.children.map(rename) } : {}) });
  const renamed = structuredClone(record);
  renamed.derivationStages.forEach(stage => { stage.workspaceForest = stage.workspaceForest.map(rename); });
  return renamed;
};
const leaf = (id, label, word, extra = {}) => ({ id, label, ...(word ? { word } : { silent: true }), ...extra, children: [] });
const node = (id, label, children, extra = {}) => ({ id, label, ...extra, children });
const stage = (workspaceForest, relations = []) => ({ statement: 'Authored state.', stageRecord: 'Authored state.', relations, workspaceForest });
const parentOf = (tree, id, parent = null) => tree?.id === id ? parent?.id
  : (tree?.children || []).reduce((found, child) => found ?? parentOf(child, id, tree), undefined);
const conflicts = replay => replay.playbackSteps.flatMap(step => step.movementDiagnostics ?? []).filter(message => message.includes('RELATION_TIMING_CONFLICT'));
const children = (step, id) => {
  const find = node => node?.id === id ? node : (node?.children || []).map(find).find(Boolean);
  return (find(step.replayCanvasData)?.children || []).map(child => child.id);
};
/** No one-child shells (decision 1, approved 23 Oct): the projection a landing creates arrives at that movement's
 * moment with all its daughters, never earlier as a unary projection, and a claim naming it plays after. */
const assertProjectionArrivesWithMovement = (record, stage, projectionId, movementIndex, claimIndex, labels) => {
  const replay = prepare(record);
  assert.deepEqual(violations(replay, record), []);
  assert.deepEqual(conflicts(replay), []);
  const steps = stageSteps(replay, stage), moment = relationMoment(steps, movementIndex);
  assert.ok(moment >= 0);
  assert.ok(!steps.some(step => step.replayKind === 'micro' && step.targetNodeId === projectionId), `${projectionId} has no construction step of its own`);
  steps.slice(0, moment).forEach(step => assert.ok(!step.replayVisibleNodeIds.includes(projectionId),
    `${projectionId} is not shown before the movement, at ${step.replayKind} ${step.operation}`));
  const daughters = children(steps[moment], projectionId);
  assert.ok(daughters.length === 2 && daughters.every(id => steps[moment].replayVisibleNodeIds.includes(id)),
    `${projectionId} arrives with both daughters: ${daughters}`);
  steps.slice(moment).forEach(step => assert.ok(step.replayVisibleNodeIds.includes(projectionId), `${projectionId} stays visible`));
  assert.ok(relationMoment(steps, claimIndex) > moment, `the claim naming ${projectionId} plays after the movement`);
  if (labels) {
    // Category names are open: renaming them changes no step and no visibility.
    const shape = steps => steps.map(step => [step.replayKind, step.operation, step.targetNodeId, step.replayVisibleNodeIds.includes(projectionId)]);
    assert.deepEqual(shape(stageSteps(prepare(renameTense(record, labels)), stage)), shape(steps));
  }
  return steps;
};

test('a projection a later specifier landing creates arrives with that landing whatever its label', () => {
  // "Mary persuaded John to leave.": with clause typing authored first, matrix TP arrives with the subject's
  // movement and the clause typing plays after it.
  assertProjectionArrivesWithMovement(reorder(fixtureRecord('showcase/movement.json#/cases/6'), 8, [1, 0]), 8, 'matrixTP', 1, 0, ['T', 'TP', "T'"]);
});

test('a claim on the clause a later raising lands in plays after the raising that creates that clause', () => {
  // "There seem to be cats.": clause typing names matrix TP before the
  // expletive raises into its specifier.
  const embedded = there => ({ id: 'embeddedTP', label: 'TP', children: [there, { id: 'embeddedTProjection', label: 'TP', children: [
    leaf('to', 'T', 'to'), { id: 'beVP', label: 'VP', children: [leaf('be', 'V', 'be'), leaf('cats', 'N', 'cats')] }
  ] }] });
  const record = { sentence: 'There seem to be cats.', derivationStages: [
    stage([embedded(leaf('thereLower', 'D', 'There', { lineageId: 'there' }))]),
    stage([{ id: 'rootCP', label: 'CP', children: [leaf('declarativeC', 'C'), { id: 'matrixTP', label: 'TP', children: [
      leaf('thereHigher', 'D', 'There', { lineageId: 'there' }),
      { id: 'matrixTProjection', label: 'TP', children: [{ id: 'seemVP', label: 'VP', children: [
        leaf('seem', 'V', 'seem'), embedded(leaf('thereLower', 'D', 'There', { lineageId: 'there', silent: true }))
      ] }] }
    ] }] }], [
      { relation: 'declarative clause typing', anchors: { clause: 'matrixTP', clauseTyper: 'declarativeC' } },
      { relation: 'A-raising and copy pronunciation', anchors: { higherOccurrence: 'thereHigher', lowerOccurrence: 'thereLower' } }
    ])
  ] };
  assertProjectionArrivesWithMovement(record, 1, 'matrixTP', 1, 0, ['TP']);
});

test('a movement whose landing creates the parent an earlier claim names brings that parent at its moment', () => {
  // A verb-second clause: the V2 claim, authored first, names CP; the subject's landing creates CP, so CP
  // arrives with the subject, and the V2 claim plays after it.
  const record = reorder(fixtureRecord('movement/source-occurrence-ownership.json#/0'), 3, [2, 1, 0]);
  const steps = assertProjectionArrivesWithMovement(record, 3, 'a1_cp', 1, 0);
  const movement = relationMoment(steps, 1);
  assert.ok(!steps[movement - 1].replayVisibleNodeIds.includes('a1_npsc'));
  assert.ok(steps[movement].replayVisibleNodeIds.includes('a1_npsc'));
  assert.deepEqual(children(steps[movement], 'a1_cp'), ['a1_npsc', 'a1_cbar']);
});

test('a phrase that keeps its id at its landing stays in place until its movement, which brings the landing parent', () => {
  // The relative complementizer claim, authored first, names the finite TP
  // that the subject (keeping its id) raises into; TP arrives with the subject's
  // movement, and the subject stays in its vP specifier until it moves.
  const record = reorder(fixtureRecord('replay-regressions/successive-cyclic-source.json#/cases/0'), 8, [3, 0, 1, 2]);
  const steps = assertProjectionArrivesWithMovement(record, 8, 'expectTP', 2, 0);
  const movement = relationMoment(steps, 2);
  steps.slice(0, movement).forEach(step => {
    assert.ok(step.replayVisibleNodeIds.includes('teacherDP'), `the subject stays visible at ${step.replayKind} ${step.operation}`);
    assert.equal(parentOf(step.replayCanvasData, 'teacherDP'), 'expectvP');
  });
  assert.equal(parentOf(steps[movement].replayCanvasData, 'teacherDP'), 'expectTP');
});

test('a receiving head selected for a later head movement stands alone until that movement', () => {
  // The subject's movement, authored first, needs T' as its landing context,
  // so construction builds T' over the newly selected T. A neutral claim in
  // the same stage makes Replay apply only the moments that have played.
  const vP = (subject, verb, object) => node('vP', 'vP', [subject, node('vBar', "v'", [leaf('v', 'v'), node('VP', 'VP', [verb, object])])]);
  const record = { sentence: 'Peter read it', derivationStages: [
    stage([vP(leaf('subjLow', 'D', 'Peter', { lineageId: 'subj' }), leaf('verbLow', 'V', 'read', { lineageId: 'verb' }), leaf('objOld', 'D', 'it'))]),
    stage([node('TP', 'TP', [leaf('subjHigh', 'D', 'Peter', { lineageId: 'subj' }), node('TBar', "T'", [
      node('Tcomplex', 'T', [leaf('verbHigh', 'V', 'read', { lineageId: 'verb' }), leaf('T', 'T')]),
      vP(leaf('subjLow', 'D', 'Peter', { lineageId: 'subj', silent: true }), leaf('verbLow', 'V', 'read', { lineageId: 'verb', silent: true }), leaf('objNew', 'D', 'it'))
    ])])], [
      { relation: 'subject movement', anchors: { landing: 'subjHigh', source: 'subjLow', licenser: 'T' } },
      { relation: 'finite head movement', anchors: { landing: 'verbHigh', source: 'verbLow', tense: 'T' } },
      { relation: 'Object change', anchors: { participant: 'objNew' }, priorAnchors: { participant: 'objOld' } }
    ])
  ] };
  const replay = prepare(record);
  assert.deepEqual(violations(replay, record), []);
  const steps = stageSteps(replay, 1), movement = relationMoment(steps, 1);
  steps.slice(0, movement).forEach(step => assert.equal(parentOf(step.replayCanvasData, 'T'), 'TBar',
    `T stands alone at ${step.replayKind} ${step.operation}`));
  assert.equal(parentOf(steps[movement].replayCanvasData, 'T'), 'Tcomplex');
  assert.equal(parentOf(steps[movement].replayCanvasData, 'verbHigh'), 'Tcomplex');
});

test('a withheld unary shell appears at the first moment of any claim that owns its new daughter', () => {
  // "The students have all left.": IP is saved with one daughter until the
  // subject raises. The stranded-quantifier claim, authored first, owns the
  // subject's relocation too but waits for the movement that introduces its
  // trace, so IP appears with the movement.
  const subject = node('dp', 'DP', [leaf('the', 'D', 'The'), leaf('students', 'N', 'students')], { lineageId: 'subject' });
  const clause = (specifier, restriction) => node('ip', 'IP', [...specifier, node('ibar', "I'", [leaf('have', 'I', 'have'),
    node('vp', 'VP', [node('qp', 'QP', [leaf('all', 'Q', 'all'), restriction]), leaf('left', 'V', 'left')])])]);
  const record = { sentence: 'The students have all left', derivationStages: [
    stage([clause([], subject)]),
    stage([clause([subject], leaf('trace', 'DP trace', '', { lineageId: 'subject' }))], [
      { relation: 'stranded-quantifier-dependency', anchors: { interpretedRestriction: 'dp', localRestriction: 'trace', quantifier: 'all' },
        priorAnchors: { localRestriction: 'dp', quantifier: 'all' } },
      { relation: 'A-movement-and-trace-binding', anchors: { landingProjection: 'ip', raisedDP: 'dp', sourceTrace: 'trace' },
        priorAnchors: { containingQP: 'qp', sourceDP: 'dp' } }
    ])
  ] };
  const replay = prepare(record);
  assert.deepEqual(violations(replay, record), []);
  const steps = stageSteps(replay, 1), movement = relationMoment(steps, 1);
  assert.ok(movement < relationMoment(steps, 0), 'the movement plays first');
  assert.ok(!replay.playbackSteps[replay.playbackSteps.indexOf(steps[movement]) - 1].replayVisibleNodeIds.includes('ip'));
  assert.ok(steps[movement].replayVisibleNodeIds.includes('ip'));
});

describe('Relation moment order', () => {
  const needs = entries => new Map(Object.entries(entries).map(([index, others]) => [Number(index), new Set(others)]));

  test('moments keep authored order unless a relation needs a later one, then play right after it', () => {
    assert.deepEqual(orderRelationMoments([0, 1, 2], needs({})), [0, 1, 2]);
    assert.deepEqual(orderRelationMoments([0, 1, 2], needs({ 1: [0], 2: [0, 1] })), [0, 1, 2], 'earlier needs change nothing');
    assert.deepEqual(orderRelationMoments([0, 1], needs({ 0: [1] })), [1, 0]);
    assert.deepEqual(orderRelationMoments([0, 1, 2, 3], needs({ 0: [2] })), [1, 2, 0, 3], 'other relations keep their order');
    assert.deepEqual(orderRelationMoments([0, 1, 2], needs({ 0: [2], 1: [2] })), [2, 0, 1], 'relations waiting together keep authored order');
    assert.deepEqual(orderRelationMoments([0, 1, 2, 3], needs({ 0: [1, 3] })), [1, 2, 3, 0], 'a relation needing several waits for the last');
    assert.deepEqual(orderRelationMoments([2, 0, 1], needs({ 0: [1] })), [1, 0, 2], 'the input order is irrelevant');
  });

  test('a chain of needs resolves in turn', () => {
    assert.deepEqual(orderRelationMoments([0, 1, 2], needs({ 0: [1], 1: [2] })), [2, 1, 0]);
    assert.deepEqual(orderRelationMoments([0, 1, 2, 3, 4], needs({ 0: [1, 2], 1: [2], 3: [4] })), [2, 1, 0, 4, 3]);
    // A relation needing an earlier relation follows it wherever that relation waits.
    assert.deepEqual(orderRelationMoments([0, 1, 2], needs({ 0: [2], 1: [0] })), [2, 0, 1]);
  });

  test('cycles keep authored order among their members and for relations needing them', () => {
    assert.deepEqual(orderRelationMoments([0, 1], needs({ 0: [1], 1: [0] })), [0, 1]);
    assert.deepEqual(orderRelationMoments([0, 1, 2], needs({ 1: [2], 2: [1] })), [0, 1, 2]);
    assert.deepEqual(orderRelationMoments([0, 1, 2], needs({ 0: [1], 1: [2], 2: [1] })), [0, 1, 2],
      'a cycle member\'s moment may lack what it introduces, so a relation needing it is not moved');
    assert.deepEqual(orderRelationMoments([0, 1, 2, 3], needs({ 0: [3], 1: [2], 2: [1] })), [1, 2, 3, 0], 'needs outside the cycle still apply');
    assert.deepEqual(orderRelationMoments([0, 1, 2], needs({ 0: [1, 2], 1: [0] })), [2, 0, 1],
      'a cycle member waiting outside the cycle holds back its later members');
    assert.deepEqual(orderRelationMoments([0, 1, 2], needs({ 0: [1], 1: [2], 2: [0] })), [0, 1, 2]);
  });

  const phrase = (id, lineageId, silent = false) => ({ id, label: 'DP', lineageId, word: lineageId.toLowerCase(), ...(silent ? { silent: true } : {}) });
  const host = id => ({ id: `host_${id}`, label: 'XP', children: [phrase(`${id}_hi`, id.toUpperCase()), phrase(id, id.toUpperCase(), true)] });
  /** Three phrases a, b and c each move to a new host in the second stage. */
  const movements = relations => ({ derivationStages: [
    { statement: 'Three phrases.', stageRecord: 'Three phrases are built.', relations: [],
      workspaceForest: [phrase('a', 'A'), phrase('b', 'B'), phrase('c', 'C')] },
    { statement: 'Three movements.', stageRecord: 'Each phrase moves.', relations,
      workspaceForest: [{ id: 'root', label: 'XP', children: ['a', 'b', 'c'].map(host) }] }
  ] });
  const move = id => ({ relation: 'Internal Merge', anchors: { lowerCopy: id, higherCopy: `${id}_hi` }, priorAnchors: { source: id } });
  const claim = (...ids) => ({ relation: 'Observation', anchors: Object.fromEntries(ids.map((id, index) => [`participant${index + 1}`, id])) });
  const play = record => buildReplayPlayback({ sentence: 'a b c', analyses: [record] }).steps;
  const relationMoments = (steps, stage = 1) => steps.filter(step => step.replayFrameIndex === stage && step.replayKind === 'relation');
  const order = steps => relationMoments(steps).map(step => step.replayRelationIdentity.relationIndex);
  const visible = (step, id) => step.replayVisibleNodeIds.includes(id);
  const timingConflicts = steps => steps.flatMap(step => step.movementDiagnostics ?? []).filter(message => message.startsWith('RELATION_TIMING_CONFLICT'));
  const momentOf = (steps, relationIndex) => relationMoments(steps).find(step => step.replayRelationIdentity.relationIndex === relationIndex);

  test('Replay: a claim naming a later movement\'s landing plays right after it; the others keep authored order', () => {
    const record = movements([claim('b_hi'), move('a'), move('b'), move('c')]), original = structuredClone(record);
    const steps = play(record);
    assert.deepEqual(order(steps), [1, 2, 0, 3]);
    const landing = momentOf(steps, 2), waiting = momentOf(steps, 0);
    assert.equal(steps.indexOf(waiting), steps.indexOf(landing) + 1, 'right after the movement');
    assert.ok(!visible(steps[steps.indexOf(landing) - 1], 'b_hi'), 'the landing is not revealed early');
    assert.ok(visible(waiting, 'b_hi'));
    assert.ok(!visible(waiting, 'c_hi'), 'a later movement keeps its own moment');
    assert.deepEqual(timingConflicts(steps), []);
    assert.deepEqual(record, original, 'the authored relation order is not rewritten');
  });

  test('Replay: a chain of needs resolves in turn', () => {
    // "What did Mia see?" with a claim on the wh landing authored first: the claim
    // needs wh-movement's landing, and wh-movement needs the C′ that the
    // auxiliary head movement builds.
    const bundle = JSON.parse(fs.readFileSync(new URL('../fixtures/normalized/what-did-mia-see.xbar.json', import.meta.url)));
    const analysis = structuredClone(bundle.analyses[0]);
    analysis.derivationStages[3].relations.unshift({ relation: 'Question operator', anchors: { operator: 'dp_what_high' } });
    const original = structuredClone(analysis);
    const steps = buildReplayPlayback({ ...bundle, analyses: [analysis] }).steps;
    const stage = relationMoments(steps, 3);
    assert.deepEqual(stage.map(step => step.replayRelationIdentity.relationIndex), [2, 1, 0]);
    const [head, phrase, claim] = stage;
    assert.ok(visible(head, 'cbar_question') && !visible(head, 'dp_what_high'));
    assert.ok(visible(phrase, 'dp_what_high') && visible(phrase, 'cp_question'));
    assert.ok(visible(claim, 'dp_what_high'));
    assert.ok(!visible(steps[steps.indexOf(head) - 1], 'cbar_question'), 'nothing is introduced early');
    assert.deepEqual(timingConflicts(steps), []);
    assert.deepEqual(analysis, original);
  });

  test('Replay: one relation with several anchors stays one moment after every movement it needs', () => {
    const steps = play(movements([claim('a_hi', 'c_hi'), move('a'), move('b'), move('c')]));
    assert.deepEqual(order(steps), [1, 2, 3, 0]);
    const waiting = momentOf(steps, 0);
    for (const id of ['a_hi', 'c_hi']) assert.ok(visible(waiting, id), id);
    assert.ok(!visible(momentOf(steps, 2), 'c_hi'), 'c\'s landing waits for its own movement');
    assert.deepEqual(timingConflicts(steps), []);
  });

  test('Replay: claims waiting for the same movement keep authored order', () => {
    const steps = play(movements([claim('c_hi'), claim('a'), claim('c_hi', 'b'), move('c')]));
    assert.deepEqual(order(steps), [1, 3, 0, 2]);
    assert.deepEqual(timingConflicts(steps), []);
  });

  test('Replay: a restated head movement authored before the movement carrying it plays after that movement', () => {
    // Icelandic stage 3: "continued V-to-I" restates stage 2's V-to-I under
    // renamed ids; the verb stays inside the I complex and tV is unchanged. Only
    // I-to-C introduces the complex, so the restatement and the theta-role claim
    // naming v3 play right after it, with no timing cycle.
    const record = JSON.parse(fs.readFileSync(new URL('../fixtures/replay-regressions/case-source-transfer.json', import.meta.url)));
    const original = structuredClone(record);
    const steps = buildReplayPlayback({ sentence: record.sentence, inputTokens: record.inputTokens, analyses: [record] }).steps;
    const stage = relationMoments(steps, 2);
    assert.deepEqual(stage.slice(0, 3).map(step => step.replayRelationIdentity.relationIndex), [2, 0, 1]);
    const [raising, theta, continued] = stage;
    const before = steps[steps.indexOf(raising) - 1];
    for (const id of ['cComplex', 'iComplex3', 'v3', 'iFeatures3', 'tI']) {
      assert.ok(!visible(before, id), `${id} is not introduced early`);
      assert.ok(visible(raising, id), `${id} appears with I-to-C`);
    }
    for (const step of [theta, continued]) assert.ok(visible(step, 'v3'));
    assert.ok(continued.replayRelationLinks.some(link => link.relation === continued.operation
      && link.sourceNodeId === 'tV' && link.targetNodeId === 'v3' && link.trajectoryKind === 'head'), 'the restatement keeps its path');
    assert.deepEqual(timingConflicts(steps), []);
    assert.deepEqual(record, original);
  });

  test('saved relative pied-piping: the relative Internal Merge moves the PP, and the operator-variable dependency follows it', () => {
    // "This is the man to whom I gave the book." Stage 8: the relative Internal
    // Merge moves pp1 from the vP edge to pp2. "to whom" moves together: pp2's
    // daughters p2 and wh2 and the CP it joins appear whole at that movement's
    // moment, with its arrow. The operator-variable dependency names wh2, which
    // was carried inside the PP, and wh0 in the base position; it is a binding,
    // not a second movement, so it draws no arrow from the base and plays after
    // the movement that introduces its operator.
    const record = JSON.parse(fs.readFileSync(new URL('../fixtures/replay-regressions/unrecognized-movement.json', import.meta.url))).cases[2];
    const original = structuredClone(record);
    const prepared = prepareReplay({ ...structuredClone(record), includePlayback: true }), steps = prepared.playbackSteps;
    assert.deepEqual(checkLandingAttached(prepared), []);
    const [merge, dependency] = relationMoments(steps, 7);
    assert.deepEqual([merge, dependency].map(step => step.replayRelationIdentity.relationIndex), [0, 1]);
    const before = steps[steps.indexOf(merge) - 1];
    for (const id of ['pp2', 'p2', 'wh2', 'cpRel']) {
      assert.ok(!visible(before, id), `${id} is not introduced early`);
      assert.ok(visible(merge, id), `${id} appears with the landing`);
    }
    for (const id of ['wh2', 'wh0', 'cpRel', 'pp0']) assert.ok(visible(dependency, id), `the dependency's ${id} is present at its moment`);
    const paths = prepared.relationRenderPlan.frames[7].items.filter(item => item.kind === 'trajectory' && item.relationRef.stageIndex === 7);
    assert.deepEqual(paths.map(item => [item.relationRef.relationIndex, item.sourceNodeId, item.targetNodeId]), [[0, 'pp1', 'pp2']]);
    assert.deepEqual(timingConflicts(steps.filter(step => step.replayFrameIndex === 7)), []);
    assert.deepEqual(record, original);
  });

  test('sideward movement into a new workspace pied-pipes nothing: its receiving verb keeps its own selection', () => {
    // "Which report did Nora file without reading?" Stage 2: the copy a_fdp
    // merges with a_file in the new root a_fvp, which joins no preceding
    // structure, so a_file is independently selected material, not a phrase
    // that moves with the landing.
    const record = JSON.parse(fs.readFileSync(new URL('../fixtures/replay-regressions/workspace-historical-continuity.json', import.meta.url))).cases[2];
    const steps = prepareReplay({ ...structuredClone(record), includePlayback: true }).playbackSteps;
    const [sideward] = relationMoments(steps, 1), at = steps.indexOf(sideward);
    const selection = steps.findIndex(step => step.replayFrameIndex === 1 && step.replayKind === 'micro' && step.targetNodeId === 'a_file');
    assert.ok(selection >= 0 && selection < at, 'a_file is projected by its own step before the sideward moment');
    assert.ok(visible(sideward, 'a_fvp') && visible(sideward, 'a_fdp'));
  });

  test('only material that stood with the moved phrase before it moved is pied-piped', () => {
    const leaf = (id, label, word) => ({ id, label, word });
    const node = (id, label, ...children) => ({ id, label, children });
    // Before: [CP C [TP ... [PP P "to" DP "whom"]]]; the PP moves to the edge of CP.
    const previous = [node('cp', 'CP', leaf('c', 'C', ''), node('tp', 'TP', node('pp1', 'PP', leaf('p1', 'P', 'to'), leaf('wh1', 'DP', 'whom'))))];
    const current = (sister) => [node('cp2', 'CP', node('pp2', 'PP', sister, leaf('wh2', 'DP', 'whom')),
      node('cbar', 'C′', leaf('c', 'C', ''), node('tp', 'TP', node('pp1', 'PP', leaf('p1', 'P', ''), leaf('wh1', 'DP', '')))))];
    // "to" stood with "whom" before it moved, so the movement brings it along.
    assert.deepEqual(piedPipedPhrase(current(leaf('p2', 'P', 'to')), previous, 'wh2', ['wh1']), { hostIds: ['pp2'], nodeIds: ['p2'] });
    // A new adverb at the landing did not stand with "whom": it keeps its own step.
    assert.deepEqual(piedPipedPhrase(current(leaf('adv', 'Adv', 'only')), previous, 'wh2', ['wh1']), { hostIds: [], nodeIds: [] });
    // Without the moved phrase's earlier position there is no evidence of pied-piping.
    assert.deepEqual(piedPipedPhrase(current(leaf('p2', 'P', 'to')), previous, 'wh2', []), { hostIds: [], nodeIds: [] });
  });

  const movement = TIER2_FACET_RECIPES.find(recipe => recipe.id === 'movement.path');
  for (const framework of ['xbar', 'minimalism']) for (const [name, options, kind] of [
    ['curve', {}, 'phrasal'], ['orthogonal', { movementRoute: 'orthogonal' }, 'roll-up'],
    ['cross-workspace', { crossWorkspace: true }, 'sideward']
  ]) {
    test(`${framework} ${name}: accepted movement outcomes retain their exact anchors and owning Replay moment`, () => {
      for (const outcome of movement.acceptedOutcomeConcepts) {
        const { sentence, derivationStages, relationStageIndex } = buildPublicFacetFixture(movement, options);
        const relation = derivationStages[relationStageIndex].relations[0];
        relation.values.outcome = outcome;
        const original = structuredClone(derivationStages);
        const bundle = normalizeParseBundle({ derivationStages }, framework, sentence, 'grok', true);
        const replay = prepareReplay({ sentence, inputTokens: bundle.inputTokens, derivationStages: bundle.analyses[0].derivationStages, includePlayback: true });
        const moment = replay.playbackSteps.find(step => step.replayRelationIdentity?.stageIndex === relationStageIndex && step.replayRelationIdentity.relationIndex === 0);
        assert(moment, outcome);
        const items = visiblePlanFrameItems(replay.relationRenderPlan, relationStageIndex, new Set([0]), 0);
        const trajectories = items.filter(item => item.kind === 'trajectory');
        assert.equal(trajectories.length, 1, outcome);
        const path = trajectories[0];
        assert.equal(path.trajectoryKind, kind);
        assert.equal(path.outcome, ['licensed', 'successful', 'allowed', 'accepted', 'valid'].includes(outcome) ? 'licensed' : 'blocked');
        assert.deepEqual(path.relationRef.anchors, relation.anchors);
        assert.deepEqual(path.relationRef.values, relation.values);
        assert(!visiblePlanFrameItems(replay.relationRenderPlan, relationStageIndex, new Set()).some(item => item.kind === 'trajectory'), 'future path cannot appear early');
        const visible = new Set(moment.replayVisibleNodeIds);
        const binding = bindRelationPlanFrame(replay.relationRenderPlan, relationStageIndex, id => visible.has(id) ? { x: [...id].reduce((n,c)=>n+c.charCodeAt(0),0), y: id.length * 31 } : null);
        assert.deepEqual(binding.failed, [], outcome);
        assert(binding.primitives.some(item => item.type === 'trajectory-path'), outcome);
        assert.deepEqual(derivationStages, original);
      }
    });
    test(`${framework} ${name}: pending, absent and competing outcomes cannot acquire an asserted path`, () => {
      for (const outcome of ['pending', 'absent', 'not established', ['licensed', 'blocked']]) {
        const { sentence, derivationStages, relationStageIndex } = buildPublicFacetFixture(movement, options);
        derivationStages[relationStageIndex].relations[0].values.outcome = outcome;
        const replay = prepareReplay({ sentence, derivationStages, includePlayback: true });
        const items = visiblePlanFrameItems(replay.relationRenderPlan, relationStageIndex, new Set([0]), 0);
        assert(!items.some(item => item.kind === 'trajectory'), JSON.stringify(outcome));
        assert(items.some(item => item.kind === 'fallback'), 'the authored claim remains inspectable');
      }
    });
    test(`${framework} ${name}: an unfamiliar outcome stays literal and acquires no success/failure style`, () => {
      const { sentence, derivationStages, relationStageIndex } = buildPublicFacetFixture(movement, options);
      derivationStages[relationStageIndex].relations[0].values.outcome = 'author-specific assessment';
      const replay = prepareReplay({ sentence, derivationStages, includePlayback: true });
      const items = visiblePlanFrameItems(replay.relationRenderPlan, relationStageIndex, new Set([0]), 0);
      assert(items.some(item => item.kind === 'fallback'));
      assert(items.filter(item => item.kind === 'trajectory').every(item => item.outcome === undefined));
      assert(items.some(item => planItemRelationRefs(item).some(ref => ref.values?.outcome === 'author-specific assessment')));
    });
  }

  // Normalization keeps authored node keys outside the contract, authored key
  // order and padded relation names. Replay reads the contract projection, so
  // none of them may change a claim. The plan once dispatched the raw record and
  // lost or replaced movement drawings that Replay still played as movements.
  const load = (file, select = record => record) =>
    select(JSON.parse(readFileSync(new URL(`../fixtures/${file}`, import.meta.url), 'utf8')));
  const scrambling = { record: load('movement/clause-context.json', document => document.cases[3]), stageIndex: 1, relationIndex: 0 };
  const prefield = { record: load('replay-regressions/relocated-plaque-anchor.json'), stageIndex: 3, relationIndex: 0 };

  const mapNodes = (forest, mapNode) => forest.map(function visit(node) {
    const children = Array.isArray(node.children) ? node.children.map(visit) : undefined;
    const { children: _children, ...fields } = node;
    return mapNode(fields, children);
  });
  const inAlternateStages = (stages, mapStage) => stages.map((stage, stageIndex) => stageIndex % 2 ? mapStage(stage) : stage);
  const withNodes = mapNode => stage => ({ ...stage, workspaceForest: mapNodes(stage.workspaceForest, mapNode) });
  const cases = [
    ['an ignored node key', scrambling, withNodes((fields, children) => ({ ...fields, note: 'checked', ...(children ? { children } : {}) }))],
    ['reordered node keys', prefield, withNodes((fields, children) =>
      Object.fromEntries([...Object.entries(fields).reverse(), ...(children ? [['children', children]] : [])]))],
    ['padded relation names', scrambling, stage => ({
      ...stage, relations: stage.relations.map(relation => ({ ...relation, relation: ` ${relation.relation} ` }))
    })]
  ];

  const prepare = (record, derivationStages = record.derivationStages) => prepareReplay({
    derivationStages, sentence: record.sentence, inputTokens: record.inputTokens, includePlayback: true });

  const assertMovementAgreement = (prepared, { stageIndex, relationIndex }) => {
    const claimItems = prepared.relationRenderPlan.frames[stageIndex].items.filter(item =>
      item.relationRef.stageIndex === stageIndex && item.relationRef.relationIndex === relationIndex);
    const trajectory = claimItems.find(item => item.kind === 'trajectory');
    assert.equal(trajectory?.tier2FacetId, 'movement.path');
    assert.ok(!claimItems.some(item => item.kind === 'coindex'));
    const link = prepared.committedDerivationVisualLinks.find(candidate =>
      candidate.authoredRelationKey === `${stageIndex}:${relationIndex}` && candidate.movementTransition);
    assert.ok(link, 'Replay plays the claim as a movement');
    assert.deepEqual([link.sourceNodeId, link.targetNodeId], [trajectory.sourceNodeId, trajectory.targetNodeId]);
  };

  for (const [name, claim, mapStage] of cases) {
    test(`${name} in alternate stages leaves the plan and Replay unchanged`, () => {
      const original = prepare(claim.record);
      assertMovementAgreement(original, claim);
      const stages = inAlternateStages(claim.record.derivationStages, mapStage);
      const prepared = prepare(claim.record, stages);
      assertMovementAgreement(prepared, claim);
      assert.deepEqual(prepared.relationRenderPlan, original.relationRenderPlan);
      assert.deepEqual(prepared.playbackSteps, original.playbackSteps);
      // Realized-form plates join the prepared plan from Replay's association
      // state (realizationDisplay.ts); the compiled relation claims are the rest.
      assert.deepEqual(compileRelationRenderPlan(stages), { ...original.relationRenderPlan,
        frames: original.relationRenderPlan.frames.map(frame => ({ ...frame, items: frame.items.filter(item => !item.realization) })) });
    });
  }
});
