import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { prepareReplay } from '../replay/prepareReplay.ts';
import { recoverMovementEvidence } from '../replay/relations/movementEvidence.ts';
import { compileRelationRenderPlan } from '../replay/relations/renderPlanCompiler.ts';
import { visiblePlanFrameItems } from '../replay/relations/relationFrame.ts';
import { dispatchRelationClaims } from '../replay/relations/tier2RelationDispatch.ts';
import * as invariants from './helpers/replayInvariants.mjs';
import { checkMarkPersistence, checkStepSemantics } from './helpers/replayStepInvariants.mjs';
import { checkContractWarnings } from './helpers/replayContractWarnings.mjs';

const nodes = forest => forest.flatMap(node => [node, ...nodes(node.children ?? [])]);
const fixtures = ['astra', 'sol'].map(model => ({ model,
  ...JSON.parse(fs.readFileSync(new URL(`../fixtures/replay-regressions/${model}-spanish-qr.json`, import.meta.url))) }));

for (const fixture of fixtures) for (const [analysisIndex, analysis] of fixture.analyses.entries()) {
  test(`saved ${fixture.model} Spanish ${analysisIndex + 1}: every QR has one covert drawing at its atomic landing`, () => {
    const original = structuredClone(analysis);
    const replay = prepareReplay({ sentence: fixture.sentence, derivationStages: analysis.derivationStages, includePlayback: true });
    const stageIndex = analysis.derivationStages.length - 1;
    const stage = analysis.derivationStages[stageIndex];
    const prior = analysis.derivationStages[stageIndex - 1].workspaceForest;
    const moments = stage.relations.filter(relation => /[Qq]uantifier [Rr]aising/u.test(relation.relation));
    assert.equal(moments.length, fixture.model === 'astra' ? 2 : 1);
    assert(!visiblePlanFrameItems(replay.relationRenderPlan, stageIndex, new Set()).some(item => item.kind === 'quantifier-raising'));
    for (const [relationIndex, relation] of moments.entries()) {
      const result = recoverMovementEvidence(relation, stage.workspaceForest, prior);
      assert.equal(result.movement?.trajectoryKind, 'phrasal');
      assert.equal(result.movement.transition, true);
      const { sourceNodeId, targetNodeId } = result.movement;
      const momentIndex = replay.playbackSteps.findIndex(step => step.replayRelationIdentity?.stageIndex === stageIndex
        && step.replayRelationIdentity.relationIndex === relationIndex);
      assert(momentIndex >= 0);
      const target = nodes(stage.workspaceForest).find(node => node.id === targetNodeId);
      const targetIds = nodes([target]).map(node => node.id);
      assert(replay.playbackSteps.slice(0, momentIndex).every(step =>
        targetIds.every(id => !step.replayVisibleNodeIds.includes(id))), 'no part of the future copy is constructed before its movement');
      const moment = replay.playbackSteps[momentIndex];
      assert(targetIds.every(id => moment.replayVisibleNodeIds.includes(id)), 'the complete authored landing appears together');
      assert(moment.replayVisibleNodeIds.includes(sourceNodeId));
      const items = visiblePlanFrameItems(replay.relationRenderPlan, stageIndex,
        new Set(Array.from({ length: relationIndex + 1 }, (_, index) => index)), relationIndex)
        .filter(item => item.relationRef.stageIndex === stageIndex && item.relationRef.relationIndex === relationIndex);
      const qr = items.filter(item => item.kind === 'quantifier-raising');
      assert.equal(qr.length, 1);
      assert.equal(qr[0].pronouncedNodeId, sourceNodeId);
      assert.equal(qr[0].lfNodeId, targetNodeId);
      assert.equal(qr[0].scopeDomainNodeId, relation.anchors.adjunctionDomain);
      assert(!items.some(item => item.kind === 'trajectory'), 'QR cannot also acquire an ordinary movement arrow');
    }
    assert.deepEqual(analysis, original, 'recognition and Replay preserve the original authored analyses');
  });
}

const input = () => {
  const lower = { id: 'lower', label: 'DP', lineageId: 'quantifier', children: [
    { id: 'd', label: 'D', word: 'every' }, { id: 'n', label: 'N', word: 'book' }
  ] };
  const body = { id: 'body', label: 'VP', children: [{ id: 'v', label: 'V', word: 'read' }, lower] };
  const upper = { ...structuredClone(lower), id: 'upper', silent: true,
    children: lower.children.map(node => ({ ...node, id: `${node.id}Upper` })) };
  return { priorForest: [body], currentForest: [{ id: 'outer', label: 'VP', children: [upper, structuredClone(body)] }],
    relation: { relation: 'LF Quantifier Raising', anchors: { lower: 'lower', upper: 'upper' } } };
};
const dispatch = value => dispatchRelationClaims({ ...value, stageIndex: 1, relationIndex: 0 });
const items = value => compileRelationRenderPlan([
  { statement: '', stageRecord: '', workspaceForest: value.priorForest, relations: [] },
  { statement: '', stageRecord: '', workspaceForest: value.currentForest, relations: [value.relation] }
]).frames[1].items;

test('asserted covert operations recover structurally proved endpoints with open participant names', () => {
  for (const relation of ['LF Quantifier Raising', 'covert object Internal Merge', 'Quantifier Raising and variable binding']) {
    for (const anchors of [{ lower: 'lower', upper: 'upper' }, { argument: 'lower', raisedArgument: 'upper' }]) {
      const value = input();
      value.relation = { relation, anchors };
      const movement = recoverMovementEvidence(value.relation, value.currentForest, value.priorForest).movement;
      assert.deepEqual([movement?.priorSourceNodeId, movement?.sourceNodeId, movement?.targetNodeId], ['lower', 'lower', 'upper']);
      assert.equal(dispatch(value).facets.filter(facet => facet.recipe.id === 'scope.movement').length, 1);
      assert.equal(items(value).filter(item => item.kind === 'quantifier-raising').length, 1);
    }
  }
});

test('lower and upper plus shared identity do not invent QR for unrelated claims; structure reads the displacement', () => {
  // Wording finds no movement. The stage difference shows a new copy of the
  // kept lower occurrence, which the claim anchors at both ends, so structure
  // draws the ordinary arrow; the QR picture still needs authored covert meaning.
  for (const relation of ['Interpretation', 'Quantifier scope', 'agreement', 'A claim about Quantifier Raising']) {
    const value = input(); value.relation.relation = relation;
    assert.equal(recoverMovementEvidence(value.relation, value.currentForest, value.priorForest).movement, undefined, relation);
    assert(!items(value).some(item => item.kind === 'quantifier-raising'), relation);
    assert.deepEqual(items(value).filter(item => item.kind === 'trajectory').map(item => [item.sourceNodeId, item.targetNodeId]),
      [['lower', 'upper']], relation);
  }
});

test('denied, provisional and contradictory QR cannot earn covert or ordinary movement', () => {
  for (const relation of ['No LF Quantifier Raising', 'Possible LF Quantifier Raising', 'pending Quantifier Raising and variable binding',
    'Quantifier Raising; no quantifier raising', 'Quantifier Raising; covert movement is pending',
    'required Quantifier Raising', 'Quantifier Raising; possible LF movement']) {
    const value = input(); value.relation.relation = relation;
    const result = recoverMovementEvidence(value.relation, value.currentForest, value.priorForest);
    assert.equal(result.movement, undefined, relation);
    assert.equal(result.failure, 'MOVEMENT_NOT_ESTABLISHED', relation);
    assert(!items(value).some(item => ['quantifier-raising', 'trajectory'].includes(item.kind)), relation);
  }
  for (const status of ['pending', 'failed', 'possible', 'not established', 'blocked', 'denied']) {
    const value = input(); value.relation.values = { status };
    assert.equal(recoverMovementEvidence(value.relation, value.currentForest, value.priorForest).failure, 'MOVEMENT_NOT_ESTABLISHED');
    assert(!items(value).some(item => ['quantifier-raising', 'trajectory'].includes(item.kind)), status);
  }
  const successful = input(); successful.relation.values = { status: 'successful' };
  assert.equal(items(successful).filter(item => item.kind === 'quantifier-raising').length, 1);
});

test('registered QR names preserve denied outcomes as neutral authored claims', () => {
  for (const relation of ['QuantifierRaising', 'Quantifier Raising', 'QR']) {
    for (const status of ['failed', 'denied', 'pending']) {
      const value = input();
      value.relation = { relation, anchors: { pronouncedQP: 'lower', lfQP: 'upper', scopeDomain: 'body' }, values: { status } };
      const original = structuredClone(value.relation);
      const result = dispatch(value);
      assert.equal(result.primaryClaim.tier, 3);
      assert.equal(result.tier1Dispatch.outcome, 'signature-incomplete');
      assert(result.tier1Dispatch.signatureIssues.some(issue => issue.kind === 'covert-movement-not-established'));
      const drawing = items(value);
      assert(!drawing.some(item => ['quantifier-raising', 'trajectory'].includes(item.kind)), `${relation}: ${status}`);
      assert(drawing.some(item => item.kind === 'fallback' && item.relationRef.values.status === status));
      assert.deepEqual(value.relation, original);
    }
    const successful = input();
    successful.relation = { relation, anchors: { pronouncedQP: 'lower', lfQP: 'upper', scopeDomain: 'body' }, values: { status: 'successful' } };
    assert.equal(items(successful).filter(item => item.kind === 'quantifier-raising').length, 1);
  }
});

test('the covert description cannot replace exact occurrence and prior-position evidence', () => {
  for (const alter of [
    value => { delete value.currentForest[0].children[0].lineageId; },
    value => { value.currentForest[0].children[0].lineageId = 'different'; },
    value => { value.priorForest = []; },
    value => { value.currentForest[0].children[1].children.reverse(); },
    value => { value.currentForest.push(structuredClone(value.currentForest[0].children[0])); },
    value => { value.relation.anchors.upper = ['upper', 'v']; },
    value => { value.relation.priorAnchors = { source: 'v' }; }
  ]) {
    const value = input(); alter(value);
    assert.equal(recoverMovementEvidence(value.relation, value.currentForest, value.priorForest).movement, undefined);
    assert(!items(value).some(item => ['quantifier-raising', 'trajectory'].includes(item.kind)));
  }
});

const low = { id: 'low', label: 'DP', word: 'every book', lineageId: 'quantifier' };
const high = { ...low, id: 'high', silent: true };
const body = { id: 'body', label: 'TP', children: [{ id: 'verb', label: 'V', word: 'read' }, low] };
const tree = [{ id: 'root', label: 'TP', children: [high, body] }, { id: 'other', label: 'TP' }];
const draw = relation => compileRelationRenderPlan([
  { statement: '', stageRecord: '', workspaceForest: [body], relations: [] },
  { statement: '', stageRecord: '', workspaceForest: tree, relations: [relation] }
]).frames[1].items.filter(item => item.kind === 'quantifier-raising');

test('recovered QR boxes the named scope body, matching Orchard with its landing outside that body', () => {
  const native = draw({ relation: 'QuantifierRaising', anchors: { pronouncedQP: 'low', lfQP: 'high', scopeDomain: 'body' } });
  const shape = ({ kind, pronouncedNodeId, lfNodeId, scopeDomainNodeId, index }) =>
    ({ kind, pronouncedNodeId, lfNodeId, scopeDomainNodeId, index });
  assert.equal(native.length, 1);
  for (const role of ['scopeDomain', 'scopeHost', 'adjunctionDomain']) {
    const recovered = draw({ relation: 'covert object Internal Merge',
      anchors: { higherOccurrence: 'high', lowerOccurrence: 'low', [role]: 'body' },
      values: { motivation: 'inverse quantifier scope' } });
    assert.equal(recovered.length, 1);
    assert.deepEqual(shape(recovered[0]), shape(native[0]));
    assert.equal(recovered[0].claimTier, 2);
  }
});

test('a QR scope box is optional, but a supplied domain must contain the lower occurrence', () => {
  const relation = { relation: 'covert object Internal Merge',
    anchors: { higherOccurrence: 'high', lowerOccurrence: 'low' }, values: { motivation: 'inverse quantifier scope' } };
  assert.equal(draw(relation)[0].scopeDomainNodeId, undefined);
  for (const role of ['scopeDomain', 'adjunctionDomain'])
    for (const scopeDomain of ['high', 'other', 'missing']) {
      const items = draw({ ...relation, anchors: { ...relation.anchors, [role]: scopeDomain } });
      assert(!items.some(item => item.scopeDomainNodeId === scopeDomain));
    }
  assert.equal(draw({ ...relation, anchors: { ...relation.anchors, scopeDomain: 'root' } })[0].scopeDomainNodeId, 'root');
});

test('a contained operator corroborates one QR trajectory without adding an ordinary duplicate', () => {
  const source = { id: 'low', label: 'DP', lineageId: 'quantifier', children: [{ id: 'operatorLow', label: 'D', lineageId: 'operator', word: 'a' }] };
  const prior = [{ id: 'body', label: 'TP', children: [source] }];
  const current = [{ id: 'root', label: 'TP', children: [
    { id: 'high', label: 'DP', lineageId: 'quantifier', children: [{ id: 'operatorHigh', label: 'D', lineageId: 'operator', word: 'a' }] },
    { id: 'body', label: 'TP', children: [structuredClone(source)] }
  ] }];
  const items = compileRelationRenderPlan([
    { statement: '', stageRecord: '', workspaceForest: prior, relations: [] },
    { statement: '', stageRecord: '', workspaceForest: current, relations: [{ relation: 'covert object Internal Merge',
      anchors: { higherOccurrence: 'high', lowerOccurrence: 'low', operator: 'operatorHigh', scopeDomain: 'body' }, priorAnchors: { source: 'low' } }] }
  ]).frames[1].items;
  assert.equal(items.filter(item => item.kind === 'quantifier-raising').length, 1);
  assert.equal(items.filter(item => item.kind === 'trajectory').length, 0);
});

// Claude Opus 5.5 (n4-10-en-quantifier-scope-long, 26 Oct 2026) authors LF
// Quantifier Raising in an overt-shaped tree: the raised QP keeps its ID and
// stays pronounced at the adjunction site, a fresh silent trace sharing its
// lineage takes the old slot, and a realization group restores surface order.
// Under the registered name the claim must draw the covert QR path at Tier 1
// in both the authored open role spelling and the registered one, and its
// moment must introduce the trace, landing and new IP segment together while
// the QP stays in its preceding position until then.
const leaf = (id, label, word) => ({ id, label, word });

const qp = () => ({ id: 'qp', label: 'DP', lineageId: 'every-film', children: [leaf('d', 'D', 'every'), leaf('n', 'N', 'film')] });
const clause = object => ({ id: 'ip', label: 'IP', children: [leaf('subj', 'DP', 'Mia'),
  { id: 'vp', label: 'VP', children: [leaf('v', 'V', 'saw'), object] }] });
const stage = (workspaceForest, relations, realizations) => ({
  statement: 'stage', stageRecord: 'stage', relations, workspaceForest, ...(realizations ? { realizations } : {})
});
const record = anchors => ({
  sentence: 'Mia saw every film.',
  inputTokens: ['Mia', 'saw', 'every film'],
  derivationStages: [
    stage([{ id: 'cp', label: 'CP', children: [leaf('c', 'C', null), clause(qp())] }], [
      { relation: 'theta-role assignment', anchors: { assigner: 'v', recipient: 'qp' }, values: { role: 'Theme' } }
    ]),
    stage([{ id: 'cp', label: 'CP', children: [leaf('c', 'C', null), { id: 'ipSeg', label: 'IP', children: [
      qp(), clause({ id: 't', label: 't', silent: true, lineageId: 'every-film' })] }] }], [
      { relation: 'Quantifier Raising', anchors, priorAnchors: { source: 'qp' } },
      { relation: 'PF realization at S-structure position', anchors: { realized: 'qp', sStructureSite: 't' }, values: { text: 'every film' } }
    ], [{ nodeIds: ['qp'], tokenIndices: [2] }])
  ]
});
const spellings = {
  open: { moved: 'qp', trace: 't', adjunctionSite: 'ip' },
  registered: { pronouncedQP: 't', lfQP: 'qp', scopeDomain: 'ip' }
};
const SPECIAL = new Set(['checkInputUnchanged', 'checkOneLetterPerLabel']);
const findings = (replay, authored) => [
  ...Object.entries(invariants).filter(([name, check]) => typeof check === 'function' && /^check/.test(name) && !SPECIAL.has(name))
    .flatMap(([, check]) => check(replay, authored)),
  ...checkStepSemantics(replay, authored), ...checkMarkPersistence(replay, authored), ...checkContractWarnings(replay, authored)
];

for (const [spelling, anchors] of Object.entries(spellings)) {
  test(`registered QR with a kept landing ID and a fresh trace draws the covert path at Tier 1 (${spelling} roles)`, () => {
    const authored = record(anchors), original = structuredClone(authored);
    const [prior, current] = authored.derivationStages;
    const dispatch = dispatchRelationClaims({ relation: current.relations[0], currentForest: current.workspaceForest,
      priorForest: prior.workspaceForest, currentRealizations: current.realizations, stageIndex: 1, relationIndex: 0 });
    assert.equal(dispatch.primaryClaim.tier, 1, JSON.stringify(dispatch.tier1Dispatch.signatureIssues));
    assert.equal(dispatch.primaryClaim.registryEntryId, 'qr.covert');
    const replay = prepareReplay({ ...structuredClone(authored), includePlayback: true });
    const items = replay.relationRenderPlan.frames[1].items.filter(item => item.relationRef.relationIndex === 0);
    const qr = items.filter(item => item.kind === 'quantifier-raising');
    assert.equal(qr.length, 1);
    assert.deepEqual([qr[0].pronouncedNodeId, qr[0].lfNodeId, qr[0].claimTier], ['t', 'qp', 1]);
    assert(!items.some(item => item.kind === 'trajectory'), 'QR is not also drawn as an ordinary movement arrow');
    const steps = replay.playbackSteps;
    const moment = steps.findIndex(step => step.replayRelationIdentity?.stageIndex === 1 && step.replayRelationIdentity.relationIndex === 0);
    assert(moment > 0);
    for (const step of steps.slice(0, moment)) {
      assert(!['t', 'ipSeg'].some(id => step.replayVisibleNodeIds.includes(id)), 'the trace and new segment wait for the QR moment');
    }
    assert(steps[moment - 1].replayVisibleNodeIds.includes('qp'), 'the QP stays in its preceding position until its moment');
    assert(['t', 'ipSeg', 'qp', 'd', 'n'].every(id => steps[moment].replayVisibleNodeIds.includes(id)), 'the QR moment introduces trace and landing together');
    assert.deepEqual(findings(replay, authored).map(item => `${item.rule}:${item.subtype ?? ''} ${item.detail}`), []);
    assert.deepEqual(authored, original, 'recognition and Replay preserve the authored analysis');
  });
}

// The covert shape keeps the pronounced QP in place and adds a silent LF copy.
const covertRecord = anchors => {
  const authored = record(anchors), current = authored.derivationStages[1];
  const lf = { ...qp(), id: 'qpLF', silent: true, children: qp().children.map(child => ({ ...child, id: `${child.id}LF` })) };
  current.workspaceForest = [{ id: 'cp', label: 'CP', children: [leaf('c', 'C', null),
    { id: 'ipSeg', label: 'IP', children: [lf, clause(qp())] }] }];
  current.relations = [{ relation: 'Quantifier Raising', anchors }];
  delete current.realizations;
  return authored;
};

test('registered QR in the covert shape still draws its path at Tier 1 and plays cleanly in both role spellings', () => {
  for (const anchors of [{ lower: 'qp', upper: 'qpLF', adjunctionSite: 'ip' }, { pronouncedQP: 'qp', lfQP: 'qpLF', scopeDomain: 'ip' }]) {
    const authored = covertRecord(anchors), [prior, current] = authored.derivationStages;
    const dispatch = dispatchRelationClaims({ relation: current.relations[0], currentForest: current.workspaceForest,
      priorForest: prior.workspaceForest, stageIndex: 1, relationIndex: 0 });
    assert.equal(dispatch.primaryClaim.tier, 1, JSON.stringify(anchors));
    const replay = prepareReplay({ ...structuredClone(authored), includePlayback: true });
    const qr = replay.relationRenderPlan.frames[1].items.filter(item => item.kind === 'quantifier-raising');
    assert.deepEqual(qr.map(item => [item.pronouncedNodeId, item.lfNodeId, item.claimTier]), [['qp', 'qpLF', 1]]);
    const steps = replay.playbackSteps;
    const moment = steps.findIndex(step => step.replayRelationIdentity?.stageIndex === 1 && step.replayRelationIdentity.relationIndex === 0);
    assert(steps.slice(0, moment).every(step => !['qpLF', 'ipSeg'].some(id => step.replayVisibleNodeIds.includes(id))));
    assert(['qpLF', 'ipSeg', 'qp'].every(id => steps[moment].replayVisibleNodeIds.includes(id)));
    assert.deepEqual(findings(replay, authored).map(item => `${item.rule}:${item.subtype ?? ''} ${item.detail}`), [], JSON.stringify(anchors));
  }
});

test('open QR participants without a proved or established movement stay a neutral exact claim', () => {
  for (const [why, alter] of Object.entries({
    failed: current => { current.relations[0].values = { status: 'failed' }; },
    pending: current => { current.relations[0].values = { status: 'pending' }; },
    'trace without lineage': current => { delete nodes(current.workspaceForest).find(node => node.id === 't').lineageId; },
    'trace of another lineage': current => { nodes(current.workspaceForest).find(node => node.id === 't').lineageId = 'other'; }
  })) {
    const authored = record(spellings.open), [prior, current] = authored.derivationStages;
    alter(current);
    const dispatch = dispatchRelationClaims({ relation: current.relations[0], currentForest: current.workspaceForest,
      priorForest: prior.workspaceForest, stageIndex: 1, relationIndex: 0 });
    assert.equal(dispatch.primaryClaim.tier, 3, why);
    const items = prepareReplay({ ...authored, includePlayback: true }).relationRenderPlan.frames[1].items
      .filter(item => item.relationRef.relationIndex === 0);
    assert(!items.some(item => ['quantifier-raising', 'trajectory'].includes(item.kind)), why);
  }
});
