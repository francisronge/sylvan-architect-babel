import assert from 'node:assert/strict';
import test from 'node:test';
import { prepareReplay } from '../replay/prepareReplay.ts';
import { adaptDerivationStagesForReplay } from '../replay/authoredFrames.ts';
import { getFrameRelations } from '../replay/frameRelations.ts';
import { currentWorkspaceMovements } from '../replay/currentWorkspaceMovements.ts';
import {
  checkAttachAtMerge,
  checkNoEarlyReveal,
  checkRelationConstruction,
  checkStableConstruction
} from './helpers/replayInvariants.mjs';
import fs from 'node:fs';
import { compileRelationRenderPlan } from '../replay/relations/renderPlanCompiler.ts';
import { resolveDisplayedTrajectoryAttachments } from '../replay/relations/renderPlan.ts';
import { recoverMovementEvidence } from '../replay/relations/movementEvidence.ts';

const leaf = (id, label, word, extra = {}) => ({ id, label, word, ...extra });
const node = (id, label, children, extra = {}) => ({ id, label, children, ...extra });
const clone = value => structuredClone(value);
const stage = (workspaceForest, relations = []) => ({
  statement: 'Current syntax', stageRecord: 'Current authored structure', workspaceForest, relations
});
const find = (root, id) => root.id === id || root.aliasIds?.includes(id)
  ? root : (root.children ?? []).map(child => find(child, id)).find(Boolean);

// The complete phrase keeps its ID at the landing; a new lower occurrence
// replaces its exact preceding slot. Its retained descendants move with it.
function phraseRecord(relation) {
  const phrase = node('phrase', 'DP', [
    leaf('determiner', 'D', 'which'), node('nominal', "N'", [leaf('noun', 'N', 'book')])
  ], { lineageId: 'phrase-chain' });
  const parasite = node('parasite', 'DP', [leaf('parasiteWord', 'D', 'pg', { silent: true })]);
  const clause = source => node('cbar', "C'", [leaf('c', 'C', 'did'),
    node('vp', 'VP', [leaf('v', 'V', 'read'), source])]);
  const lower = node('lower', 'DP', [leaf('trace', 'D', 't', { silent: true })],
    { lineageId: 'phrase-chain', silent: true });
  const anchors = relation === 'ParasiticGap'
    ? { filler: 'phrase', realGap: 'lower', traceWitness: 'trace', parasiticGap: 'parasite' }
    : { lowerCopy: 'lower', traceWitness: 'trace', pronouncedCopy: 'phrase' };
  return {
    sentence: 'which book did read', includePlayback: true,
    derivationStages: [stage([clause(clone(phrase)), clone(parasite)]),
      stage([node('cp', 'CP', [phrase, clause(lower)]), parasite], [{ relation, anchors }])]
  };
}

function headRecord(relation) {
  const verb = leaf('verb', 'V', 'laugh');
  const clause = (inflection, predicate) => node('tbar', "T'", [inflection, node('vp', 'VP', [predicate])]);
  return {
    sentence: 'laugh ed', includePlayback: true,
    derivationStages: [stage([clause(leaf('inflection', 'T', 'ed', { lineageId: 'tense' }), clone(verb))]),
      stage([clause(leaf('lowerHead', 'T', 't', { lineageId: 'tense', silent: true }),
        node('complex', 'V', [verb, leaf('lowered', 'T', 'ed', { lineageId: 'tense' })]))],
      [{ relation, anchors: { source: 'lowerHead', target: 'lowered' }, priorAnchors: { source: 'inflection' } }])]
  };
}

function relationSteps(record) {
  const frames = adaptDerivationStagesForReplay(record.derivationStages);
  return getFrameRelations(frames[1], undefined, frames[0].workspaceForest);
}

function movementMoment(prepared) {
  const index = prepared.playbackSteps.findIndex(step => step.replayRelationIdentity?.stageIndex === 1
    && step.replayRelationIdentity.relationIndex === 0);
  assert.ok(index > 0);
  const step = prepared.playbackSteps[index], before = prepared.playbackSteps[index - 1];
  const links = currentWorkspaceMovements(step, new Set(before.replayVisibleNodeIds), new Set(step.replayVisibleNodeIds));
  assert.equal(links.length, 1, 'the exact current transition owns its complete endpoints');
  return { step, before, link: links[0], index };
}

for (const [relation, drawingKind] of [
  ['AbarMove', 'phrasal'], ['RemnantMovement', 'remnant'],
  ['RollUpMovement', 'roll-up'], ['ParasiticGap', 'parasitic-gap']
]) test(`${relation} retains complete phrasal ownership and its specialized drawing`, () => {
  const record = phraseRecord(relation), original = clone(record);
  const [resolved] = relationSteps(record);
  assert.deepEqual({
    prior: resolved.recoveredMovement?.priorSourceNodeId,
    source: resolved.recoveredMovement?.sourceNodeId,
    target: resolved.recoveredMovement?.targetNodeId,
    witness: resolved.recoveredMovement?.witnessNodeId,
    kind: resolved.recoveredMovement?.trajectoryKind,
    transition: resolved.recoveredMovement?.transition,
    draw: resolved.recoveredMovement?.drawTrajectory
  }, { prior: 'phrase', source: 'lower', target: 'phrase', witness: 'trace',
    kind: 'phrasal', transition: true, draw: true });

  const prepared = prepareReplay(record), { step, before, link, index } = movementMoment(prepared);
  assert.equal(link.priorSourceNodeId, 'phrase');
  assert.equal(link.sourceNodeId, 'lower');
  assert.equal(link.targetNodeId, 'phrase');
  assert.equal(link.witnessNodeId, 'trace');
  assert.equal(link.movementTransition, true);
  assert.equal(link.renderFamily, 'trajectory');
  assert.equal(link.trajectoryKind, 'phrasal');
  assert.deepEqual(step.sourceNodeIds, ['lower']);
  assert.equal(step.targetNodeId, 'phrase');
  assert.deepEqual(find(before.replayCanvasData, 'vp').children.map(child => child.id), ['v', 'phrase']);
  assert.deepEqual(find(step.replayCanvasData, 'cp').children.map(child => child.id), ['phrase', 'cbar']);
  assert.deepEqual(find(step.replayCanvasData, 'phrase').children.map(child => child.id), ['determiner', 'nominal']);
  assert.deepEqual(find(step.replayCanvasData, 'vp').children.map(child => child.id), ['v', 'lower']);
  for (const prior of prepared.playbackSteps.slice(0, index)) {
    assert.ok(!prior.replayVisibleNodeIds.includes('cp'));
    assert.ok(!prior.replayVisibleNodeIds.includes('lower'));
  }
  for (const id of ['phrase', 'determiner', 'nominal', 'noun', 'lower', 'trace', 'cp']) {
    assert.ok(step.replayVisibleNodeIds.includes(id), id);
  }
  assert.equal(find(before.replayCanvasData, 'noun').word, 'book');
  assert.equal(find(step.replayCanvasData, 'trace').silent, true);
  const drawings = prepared.relationRenderPlan.frames[1].items.filter(item => item.kind === 'trajectory');
  assert.deepEqual(drawings.map(item => item.trajectoryKind), [drawingKind]);
  assert.equal(drawings[0].sourceNodeId, 'lower');
  assert.equal(drawings[0].targetNodeId, 'phrase');
  assert.deepEqual(record, original);
});

for (const [relation, drawingKind] of [['HeadMove', 'head'], ['Lowering', 'lowering']]) {
  test(`${relation} creates its receiving head and lower witness atomically`, () => {
    const record = headRecord(relation), original = clone(record);
    const prepared = prepareReplay(record), { step, before, link, index } = movementMoment(prepared);
    assert.equal(link.priorSourceNodeId, 'inflection');
    assert.equal(link.sourceNodeId, 'lowerHead');
    assert.equal(link.witnessNodeId, 'lowerHead');
    assert.equal(link.targetNodeId, 'lowered');
    assert.equal(link.movementTransition, true);
    assert.equal(link.trajectoryKind, 'head');
    assert.equal(find(before.replayCanvasData, 'inflection').word, 'ed');
    assert.deepEqual(find(before.replayCanvasData, 'vp').children.map(child => child.id), ['verb']);
    assert.deepEqual(find(step.replayCanvasData, 'complex').children.map(child => child.id), ['verb', 'lowered']);
    assert.ok(step.replayVisibleNodeIds.includes('lowerHead'));
    assert.ok(step.replayVisibleNodeIds.includes('lowered'));
    assert.ok(step.replayVisibleNodeIds.includes('complex'));
    assert.ok(!prepared.playbackSteps.slice(0, index).some(prior => prior.replayVisibleNodeIds.includes('complex')));
    assert.ok(!prepared.playbackSteps.some(prior => prior.replayKind === 'micro'
      && prior.targetNodeId === 'complex'), 'the movement owns the new host, not a separate Project');
    const drawings = prepared.relationRenderPlan.frames[1].items.filter(item => item.kind === 'trajectory');
    assert.deepEqual(drawings.map(item => item.trajectoryKind), [drawingKind]);
    assert.deepEqual(record, original);
  });
}

for (const relation of ['Lowering', 'HeadMove']) test(`${relation} cannot own a proved phrasal transition`, () => {
  const record = phraseRecord(relation), [step] = relationSteps(record);
  assert.equal(step.recoveredMovement?.trajectoryKind, 'phrasal');
  assert.equal(step.recoveredMovement?.transition, false);
  assert.equal(step.recoveredMovement?.drawTrajectory, false);
  assert.match(step.movementDiagnostics.join('\n'), /MOVEMENT_KIND_CONFLICT.*selects head.*recovered as phrasal/);
});

test('a phrasal specialized recipe cannot own a proved head transition', () => {
  const record = headRecord('RemnantMovement');
  record.derivationStages[1].relations[0].anchors.traceWitness = 'lowerHead';
  const [step] = relationSteps(record);
  assert.equal(step.recoveredMovement?.trajectoryKind, 'head');
  assert.equal(step.recoveredMovement?.transition, false);
  assert.equal(step.recoveredMovement?.drawTrajectory, false);
  assert.match(step.movementDiagnostics.join('\n'), /MOVEMENT_KIND_CONFLICT.*selects phrasal.*recovered as head/);
});

// No moment applies a movement whose kind its claim refuses, so the claim's
// neutral moment shows that change: before it the source keeps its form,
// and nothing the change introduces appears at a construction step.
const refusedRemnant = () => {
  const record = headRecord('RemnantMovement');
  record.derivationStages[1].relations[0].anchors.traceWitness = 'lowerHead';
  return record;
};
for (const [name, record, before, introduced] of [
  ['HeadMove', () => phraseRecord('HeadMove'), ['phrase', 'vp'], ['cp', 'lower', 'trace']],
  ['Lowering', () => phraseRecord('Lowering'), ['phrase', 'vp'], ['cp', 'lower', 'trace']],
  ['RemnantMovement', refusedRemnant, ['inflection'], ['complex', 'lowered', 'lowerHead']]
]) test(`${name} still introduces the movement its kind refuses at its own neutral moment`, () => {
  const input = record(), original = clone(input), prepared = prepareReplay(input);
  const steps = prepared.playbackSteps;
  const index = steps.findIndex(step => step.replayRelationIdentity?.stageIndex === 1);
  assert.ok(index > 0);
  for (const step of steps.slice(0, index))
    for (const id of introduced) assert.ok(!step.replayVisibleNodeIds.includes(id), `${id} waits for the moment`);
  for (const id of before) assert.ok(steps[index - 1].replayVisibleNodeIds.includes(id), `${id} keeps its preceding form`);
  for (const id of introduced) assert.ok(steps[index].replayVisibleNodeIds.includes(id), `${id} arrives at the moment`);
  assert.deepEqual([checkNoEarlyReveal(prepared), checkStableConstruction(prepared), checkAttachAtMerge(prepared),
    checkRelationConstruction(prepared, input)].flat(), []);
  assert.equal(relationSteps(input)[0].refusedMovementTransition, true);
  assert.deepEqual(input, original);
});

test('a refused movement kind that restates an applied movement owns no change of its own', () => {
  const record = phraseRecord('AbarMove');
  record.derivationStages[1].relations.push({ ...clone(record.derivationStages[1].relations[0]), relation: 'HeadMove' });
  const steps = relationSteps(record);
  assert.equal(steps[0].recoveredMovement.transition, true);
  assert.equal(steps[1].recoveredMovement.transition, false);
  assert.equal(steps[1].refusedMovementTransition, undefined);
  assert.equal(steps[1].anchoredCopyDisplacement, undefined);
});

test('malformed specialized endpoint lists cannot earn movement ownership or a drawing', () => {
  const record = phraseRecord('RemnantMovement');
  record.derivationStages[1].relations[0].anchors.traceWitness = ['trace', 'trace'];
  const [step] = relationSteps(record);
  assert.equal(step.recoveredMovement, undefined);
  const prepared = prepareReplay(record);
  assert.ok(!prepared.playbackSteps.some(moment => moment.replayRelationLinks
    ?.some(link => link.authoredRelationKey === '1:0' && link.movementTransition === true)));
  assert.ok(!prepared.relationRenderPlan.frames[1].items.some(item => item.kind === 'trajectory'));
});

for (const [name, mutate] of [
  ['ambiguous endpoint', record => { record.derivationStages[1].relations[0].anchors.lowerCopy = ['lower', 'lower']; }],
  ['unproved lineage', record => { find(record.derivationStages[0].workspaceForest[0], 'phrase').lineageId = 'different'; }],
  ['wrong prior slot', record => { find(record.derivationStages[1].workspaceForest[0], 'vp').children.reverse(); }],
  ['missing witness', record => { record.derivationStages[1].relations[0].anchors.traceWitness = 'missing'; }]
]) test(`specialized classification refuses ${name}`, () => {
  const record = phraseRecord('RollUpMovement');
  mutate(record);
  assert.equal(relationSteps(record)[0].recoveredMovement, undefined);
});

test('gap-only ParasiticGap gains no movement proof', () => {
  const record = phraseRecord('ParasiticGap');
  record.derivationStages[1].relations[0].anchors = { parasiticGap: 'parasite' };
  assert.equal(relationSteps(record)[0].recoveredMovement, undefined);
});

test('restated specialized movement cannot acquire a second structural transition', () => {
  const record = phraseRecord('RemnantMovement');
  record.derivationStages[1].relations.push(clone(record.derivationStages[1].relations[0]));
  const steps = relationSteps(record);
  assert.equal(steps[0].recoveredMovement.transition, true);
  assert.equal(steps[1].recoveredMovement.transition, false);
  assert.equal(steps[1].recoveredMovement.drawTrajectory, true);
});

function successiveRecord(earlierShellClaim = false) {
  const record = phraseRecord('RollUpMovement');
  const initial = clone(record.derivationStages[0].workspaceForest[0]);
  find(initial, 'v').lineageId = 'verb-chain';
  const intermediate = clone(initial);
  Object.assign(find(intermediate, 'v'), { word: 't', silent: true });
  intermediate.children[0] = node('headComplex', 'C', [
    leaf('raisedVerb', 'V', 'read', { lineageId: 'verb-chain' }), intermediate.children[0]
  ]);
  const completed = clone(intermediate);
  const phrase = clone(find(completed, 'phrase'));
  const lower = clone(find(record.derivationStages[1].workspaceForest[0], 'lower'));
  find(completed, 'vp').children[1] = lower;
  record.derivationStages = [
    stage([node('top', 'DemP', [initial])], earlierShellClaim
      ? [{ relation: 'Authored shell context', anchors: { context: 'top' } }] : []),
    stage([node('top', 'DemP', [intermediate])],
      [{ relation: 'HeadMove', anchors: { source: 'v', target: 'raisedVerb' } }]),
    stage([node('top', 'DemP', [phrase, completed])], record.derivationStages[1].relations)
  ];
  return record;
}

test('specialized movement defers only the unused shell across earlier completed stages', () => {
  const record = successiveRecord(), original = clone(record);
  const prepared = prepareReplay(record), steps = prepared.playbackSteps;
  const outerIndex = steps.findIndex(step => step.replayRelationIdentity?.stageIndex === 2);
  const inner = steps.find(step => step.replayRelationIdentity?.stageIndex === 1);
  assert.ok(outerIndex > 0 && inner);
  assert.deepEqual(steps.filter(step => step.replayKind === 'relation').map(step => step.operation),
    ['HeadMove', 'RollUpMovement']);
  for (const step of steps.slice(0, outerIndex)) assert.ok(!step.replayVisibleNodeIds.includes('top'));
  assert.ok(!steps.some(step => step.replayKind === 'micro' && step.targetNodeId === 'top'));
  const earlierStages = steps.filter(step => step.replayKind === 'macro' && step.replayFrameIndex < 2);
  assert.equal(earlierStages.length, 2);
  for (const step of earlierStages) for (const id of ['cbar', 'c', 'vp', 'v', 'phrase', 'determiner', 'nominal', 'noun']) {
    assert.ok(step.replayVisibleNodeIds.includes(id), `${step.replayFrameIndex}: ${id}`);
  }
  assert.ok(inner.replayVisibleNodeIds.includes('headComplex'));
  assert.ok(inner.replayVisibleNodeIds.includes('raisedVerb'));
  assert.ok(inner.replayRelationLinks.some(link => link.authoredRelationKey === '1:0'
    && link.priorSourceNodeId === 'v' && link.targetNodeId === 'raisedVerb' && link.movementTransition === true));
  const outer = steps[outerIndex];
  assert.ok(outer.replayVisibleNodeIds.includes('top'));
  assert.deepEqual(find(outer.replayCanvasData, 'top').children.map(child => child.id), ['phrase', 'cbar']);
  assert.ok(outer.replayRelationLinks.some(link => link.authoredRelationKey === '2:0'
    && link.priorSourceNodeId === 'phrase' && link.sourceNodeId === 'lower' && link.movementTransition === true));
  assert.deepEqual(record, original);
});

test('an earlier authored shell claim prevents later specialized movement from withholding it', () => {
  const record = successiveRecord(true), prepared = prepareReplay(record);
  for (const step of prepared.playbackSteps.filter(step => step.replayKind === 'macro')) {
    assert.ok(step.replayVisibleNodeIds.includes('top'));
  }
  const claim = prepared.playbackSteps.find(step => step.replayRelationIdentity?.stageIndex === 0);
  assert.ok(claim.replayVisibleNodeIds.includes('top'));
});

const saved = JSON.parse(fs.readFileSync(new URL('../fixtures/movement/holdout-transitions.json', import.meta.url)))
  .find(c => c.id === 'successive-trace');
const stages = () => structuredClone([saved.precedingStage, ...saved.derivationStages]);
const index = forest => {
  const nodes = new Map();
  const visit = n => { nodes.set(n.id, n); (n.children ?? []).forEach(visit); };
  forest.forEach(visit); return nodes;
};
const arrows = (plan, stage) => plan.frames[stage].items.filter(i => i.kind === 'trajectory');
const endpoints = items => items.map(i => [i.sourceNodeId, i.targetNodeId]);

for (const rename of [false, true]) test(`successive movement retains the intermediate landing${rename ? ' with renamed IDs' : ''}`, () => {
  const input = stages();
  const id = value => rename ? `renamed-${value}` : value;
  if (rename) for (const stage of input) {
    for (const node of index(stage.workspaceForest).values()) {
      node.id = id(node.id);
      if (node.lineageId) node.lineageId = id(node.lineageId);
    }
    for (const relation of stage.relations) for (const field of ['anchors', 'priorAnchors']) {
      for (const [key, value] of Object.entries(relation[field] ?? {}))
        relation[field][key] = Array.isArray(value) ? value.map(id) : id(value);
    }
  }
  const original = structuredClone(input), plan = compileRelationRenderPlan(input);
  assert.deepEqual(endpoints(arrows(plan, 1)), [[id('tObject'), id('wh')]]);
  const [earlier, later] = arrows(plan, 2);
  assert.deepEqual(endpoints([earlier, later]), [[id('tObject'), id('tEdge')], [id('tEdge'), id('wh')]]);
  const at = played => resolveDisplayedTrajectoryAttachments(earlier,
    nodeId => index(input[2].workspaceForest).get(nodeId), { stageIndex: 2, playedRelationIndices: played });
  assert.equal(at(new Set()).targetNodeId, id('wh'), 'before the second hop, the first arrow still reaches the phrase');
  assert.equal(at(new Set([0])).targetNodeId, id('tEdge'), 'the endpoint transfers at the second movement moment');
  assert.equal(at(null).targetNodeId, id('tEdge'), 'the completed stage preserves the intermediate landing');
  assert.equal(at(new Set()).targetNodeId, id('wh'), 'rewind restores the preceding endpoint');
  assert.equal(earlier.relationRef.anchors.movedPhrase, id('wh'), 'authored evidence remains unchanged');
  assert.deepEqual(input, original);
});

test('an earlier landing does not transfer without one unambiguous later movement', () => {
  for (const mutate of [
    s => { s[2].relations.splice(0, 3); },
    s => { s[2].relations[0].priorAnchors.sourcePhrase = 'unresolved'; }
  ]) {
    const input = stages(); mutate(input);
    const earlier = arrows(compileRelationRenderPlan(input), 2).find(i => i.relationRef.stageIndex === 1);
    assert.equal(earlier.targetNodeId, 'wh');
    assert.equal(earlier.occurrenceTransfers, undefined);
  }
});

test('without a worded movement, a chain inventory listing the hop and the older trace is the later movement', () => {
  // Structure proves the hop from tEdge to wh. The inventory's list names it
  // beside the older, unchanged trace tObject, which wording read as identity alone.
  const input = stages();
  input[2].relations.shift();
  const [earlier, later] = arrows(compileRelationRenderPlan(input), 2);
  assert.deepEqual(endpoints([earlier, later]), [['tObject', 'tEdge'], ['tEdge', 'wh']]);
  assert.equal(later.relationRef.relation, 'A′-chain');
  assert.deepEqual(earlier.occurrenceTransfers, [{ fromNodeId: 'wh', toNodeId: 'tEdge', stageIndex: 2, relationIndex: 0 }]);
});

test('without a worded movement, a claim naming the hop\'s landing, its new trace and the older trace in separate fields is the later movement', () => {
  // Wording coindexes the two traces and leaves the landing's field neutral;
  // structure reads the claim as naming the hop at both ends, as it reads a
  // topicalization naming topic, new trace and θ-position copy.
  const input = stages();
  input[2].relations.splice(0, 2);
  const [earlier, later] = arrows(compileRelationRenderPlan(input), 2);
  assert.deepEqual(endpoints([earlier, later]), [['tObject', 'tEdge'], ['tEdge', 'wh']]);
  assert.equal(later.relationRef.relation, 'proper government of wh-traces');
  assert.deepEqual(earlier.occurrenceTransfers, [{ fromNodeId: 'wh', toNodeId: 'tEdge', stageIndex: 2, relationIndex: 0 }]);
});

test('a restated later movement is one transfer, owned by its first claim', () => {
  const input = stages();
  input[2].relations.push(structuredClone(input[2].relations[0]));
  const earlier = arrows(compileRelationRenderPlan(input), 2).find(i => i.relationRef.stageIndex === 1);
  assert.equal(earlier.targetNodeId, 'tEdge');
  assert.deepEqual(earlier.occurrenceTransfers, [{ fromNodeId: 'wh', toNodeId: 'tEdge', stageIndex: 2, relationIndex: 0 }]);
});

test('a third hop keeps both preceding landings and does not move identity marks onto a trace', () => {
  const input = stages(), last = structuredClone(input.at(-1));
  const phrase = last.workspaceForest[0].children.shift();
  last.workspaceForest[0].children.unshift({ id: 'tHigher', label: 'NP: A′-trace', lineageId: 'portraitChain', silent: true });
  last.workspaceForest = [{ id: 'outer', label: 'CP', children: [phrase, ...last.workspaceForest] }];
  last.relations = [{ relation: 'Further displacement', anchors: { source: 'tHigher', landing: 'wh' }, priorAnchors: { source: 'wh' } }];
  input.push(last);
  const plan = compileRelationRenderPlan(input);
  assert.deepEqual(endpoints(arrows(plan, 3)), [['tObject', 'tEdge'], ['tEdge', 'tHigher'], ['tHigher', 'wh']]);
  const coindices = plan.frames[3].items.filter(i => i.kind === 'coindex' && i.nodeIds.includes('wh'));
  assert(coindices.length > 0, 'identity marks keep referring to the moving phrase');
  const nodes = index(last.workspaceForest);
  assert.deepEqual(endpoints(arrows(plan, 3).slice(0, 2).map(i => resolveDisplayedTrajectoryAttachments(i,
    id => nodes.get(id), { stageIndex: 3, playedRelationIndices: new Set() }))), [['tObject', 'tEdge'], ['tEdge', 'wh']]);
});

test('a later description of the first hop still shares its arrow after another movement', () => {
  const input = stages(), description = structuredClone(input[1]);
  description.relations = [{ relation: 'A-chain', anchors: { foot: 'tObject', head: 'wh' } }];
  input.splice(2, 0, description);
  const plan = compileRelationRenderPlan(input);
  assert.deepEqual(endpoints(arrows(plan, 2)), [['tObject', 'wh']]);
  assert.deepEqual(endpoints(arrows(plan, 3)), [['tObject', 'tEdge'], ['tEdge', 'wh']]);
  assert(arrows(plan, 3)[0].coalescedRefs.some(ref => ref.stageIndex === 2), 'both claims retain ownership of their shared arrow');
});

const successiveUnfamiliarRoles = () => {
  const mover = { id: 'mover', label: 'NP', lineageId: 'chain', children: [{ id: 'name', label: 'N', word: 'Mia' }] };
  const oldCopy = { id: 'old-copy', label: 'NP', lineageId: 'chain', silent: true };
  const lowerDomain = { id: 'predicate', label: 'VP', children: [oldCopy, { id: 'verb', label: 'V', word: 'left' }] };
  const before = [{ id: 'clause', label: 'IP', children: [mover, lowerDomain] }];
  const after = [{ id: 'root', label: 'CP', children: [structuredClone(mover),
    { id: 'clause', label: 'IP', children: [{ id: 'new-copy', label: 'NP', lineageId: 'chain', silent: true }, structuredClone(lowerDomain)] }
  ] }];
  const relation = { relation: 'Further dependency',
    anchors: { previousPosition: 'new-copy', earlierPosition: 'old-copy', currentPosition: 'mover', enclosingPosition: 'root' },
    priorAnchors: { sourceOccurrence: 'mover' } };
  return { before, after, relation };
};

test('an unchanged older copy cannot compete with the witnessed landing under unfamiliar role names', () => {
  for (const renamed of [false, true]) {
    const input = successiveUnfamiliarRoles();
    if (renamed) {
      for (const forest of [input.before, input.after]) for (const node of index(forest).values()) {
        node.id = `other-${node.id}`;
        if (node.lineageId) node.lineageId = `other-${node.lineageId}`;
      }
      for (const field of ['anchors', 'priorAnchors']) for (const key of Object.keys(input.relation[field]))
        input.relation[field][key] = `other-${input.relation[field][key]}`;
    }
    const original = structuredClone(input);
    const result = recoverMovementEvidence(input.relation, input.after, input.before);
    const prefix = renamed ? 'other-' : '';
    assert.deepEqual([result.movement?.priorSourceNodeId, result.movement?.sourceNodeId, result.movement?.targetNodeId,
      result.movement?.witnessNodeId, result.movement?.trajectoryKind, result.movement?.transition],
    ['mover', 'new-copy', 'mover', 'new-copy'].map(id => prefix + id).concat(['phrasal', true]));
    assert(!Object.hasOwn(result.movement.roles, 'earlier position'), 'the earlier copy is not consumed as this movement');
    const items = compileRelationRenderPlan([
      { statement: '', stageRecord: '', workspaceForest: input.before, relations: [] },
      { statement: '', stageRecord: '', workspaceForest: input.after, relations: [input.relation] }
    ]).frames[1].items;
    assert.deepEqual(items.filter(item => item.kind === 'trajectory').map(item => [item.sourceNodeId, item.targetNodeId]),
      [[`${prefix}new-copy`, `${prefix}mover`]]);
    assert.deepEqual(input, original);
  }
});

test('changed or relocated older copies remain competing landing evidence', () => {
  for (const mutate of [
    input => { index(input.after).get('old-copy').word = 'another occurrence'; },
    input => {
      const predicate = index(input.after).get('predicate');
      const oldCopy = predicate.children.shift();
      input.after.push({ id: 'different-root', label: 'CP', children: [oldCopy, { id: 'different-bar', label: 'C′', children: [{ id: 'different-head', label: 'C' }] }] });
    },
    input => { input.relation.anchors.anotherCandidate = 'alternative'; input.after.push({ id: 'alternative', label: 'NP', lineageId: 'chain' }); },
    input => { input.relation.priorAnchors = {}; },
    input => { input.relation.priorAnchors.sourceOccurrence = ['mover', 'mover']; }
  ]) {
    const input = successiveUnfamiliarRoles(); mutate(input);
    assert.equal(recoverMovementEvidence(input.relation, input.after, input.before).movement, undefined);
  }
});

test('generic plural participants do not turn concord into malformed movement', () => {
  const forest = [{ id: 'noun', label: 'N' }, { id: 'determiner', label: 'D' }, { id: 'adjective', label: 'A' }];
  const relation = { relation: 'Nominal concord', anchors: { controller: 'noun', targets: ['determiner', 'adjective'] }, values: { features: 'singular' } };
  assert.deepEqual(recoverMovementEvidence(relation, forest), { diagnostics: [] });
  const declared = { ...relation, relation: 'AbarMove', anchors: { source: 'noun', targets: ['determiner', 'adjective'] } };
  assert.equal(recoverMovementEvidence(declared, forest).failure, 'MOVEMENT_ENDPOINTS_UNRESOLVED');
});

test('an older chain foot is not the witness of a uniquely proved successive move', () => {
  for (const renamed of [false, true]) {
    const input = successiveUnfamiliarRoles();
    input.relation.anchors = { intermediateTrace: 'new-copy', objectTrace: 'old-copy', matrixOperator: 'mover', landingClause: 'root' };
    if (renamed) {
      for (const forest of [input.before, input.after]) for (const node of index(forest).values()) {
        node.id = `renamed-${node.id}`;
        if (node.lineageId) node.lineageId = `renamed-${node.lineageId}`;
      }
      for (const field of ['anchors', 'priorAnchors']) for (const key of Object.keys(input.relation[field]))
        input.relation[field][key] = `renamed-${input.relation[field][key]}`;
    }
    const original = structuredClone(input), prefix = renamed ? 'renamed-' : '';
    const result = recoverMovementEvidence(input.relation, input.after, input.before);
    assert.deepEqual([result.movement?.priorSourceNodeId, result.movement?.sourceNodeId,
      result.movement?.targetNodeId, result.movement?.witnessNodeId],
    ['mover', 'new-copy', 'mover', 'new-copy'].map(id => prefix + id));
    assert(!Object.hasOwn(result.movement.roles, 'object trace'), 'the older foot remains separate authored evidence');
    assert.deepEqual(input, original);
  }
});

test('a cited older foot requires unchanged syntax, identity, and position', () => {
  for (const mutate of [
    input => { index(input.after).get('old-copy').word = 'changed'; },
    input => { input.after.push(index(input.after).get('predicate').children.shift()); },
    input => { input.after.push(structuredClone(index(input.after).get('old-copy'))); },
    input => { index(input.after).get('old-copy').lineageId = 'different-chain'; },
    input => { input.relation.anchors.objectTrace = ['old-copy', 'old-copy']; },
    input => { delete input.relation.anchors.intermediateTrace; },
    input => { input.relation.priorAnchors.sourceOccurrence = ['mover', 'mover']; }
  ]) {
    const input = successiveUnfamiliarRoles();
    input.relation.anchors = { intermediateTrace: 'new-copy', objectTrace: 'old-copy', matrixOperator: 'mover', landingClause: 'root' };
    mutate(input);
    assert.equal(recoverMovementEvidence(input.relation, input.after, input.before).movement, undefined);
  }
});

test('the earlier arrow transfers at the new hop even when that claim also cites the chain foot', () => {
  const input = stages();
  input[2].relations[0].anchors = {
    intermediateTrace: 'tEdge', objectTrace: 'tObject', matrixOperator: 'wh', landingClause: 'mCP'
  };
  const original = structuredClone(input), plan = compileRelationRenderPlan(input);
  const [earlier, later] = arrows(plan, 2), nodes = index(input[2].workspaceForest);
  assert.deepEqual(endpoints([earlier, later]), [['tObject', 'tEdge'], ['tEdge', 'wh']]);
  const at = played => resolveDisplayedTrajectoryAttachments(earlier,
    id => nodes.get(id), { stageIndex: 2, playedRelationIndices: played });
  assert.equal(at(new Set()).targetNodeId, 'wh');
  assert.equal(at(new Set([0])).targetNodeId, 'tEdge');
  assert.equal(at(null).targetNodeId, 'tEdge');
  assert.equal(at(new Set()).targetNodeId, 'wh', 'rewind restores the earlier landing');
  assert.deepEqual(input, original);
});

test('a cited older foot of the same lineage does not compete with the step\'s new lower trace', () => {
  const input = successiveUnfamiliarRoles(), original = structuredClone(input);
  input.relation.anchors = { landing: 'mover', sourceTrace: 'new-copy', lowerTrace: 'old-copy' };
  input.relation.priorAnchors = { source: 'mover' };
  const result = recoverMovementEvidence(input.relation, input.after, input.before);
  assert.deepEqual([result.movement?.priorSourceNodeId, result.movement?.sourceNodeId, result.movement?.targetNodeId,
    result.movement?.witnessNodeId], ['mover', 'new-copy', 'mover', 'new-copy']);
  assert.deepEqual(input.before, original.before);
  index(input.after).get('old-copy').lineageId = 'other-chain';
  assert.equal(recoverMovementEvidence(input.relation, input.after, input.before).failure, 'MOVEMENT_ENDPOINTS_UNRESOLVED',
    'a trace of another lineage still competes');
});

// GPT-6.1 Sol's second analysis of sol-120-20261026 n4-04 (stage 3) names the
// clauses beside the hop and both traces under open names.
test('an unchanged older copy does not compete beside the clauses a hop leaves and lands in', () => {
  const input = successiveUnfamiliarRoles();
  input.relation = { relation: 'A-movement',
    anchors: { movedNominal: 'mover', newTrace: 'new-copy', earlierTrace: 'old-copy', landingClause: 'root', sourceClause: 'clause' },
    priorAnchors: { movedNominal: 'mover', sourceClause: 'clause' } };
  const original = structuredClone(input);
  const result = recoverMovementEvidence(input.relation, input.after, input.before);
  assert.deepEqual([result.movement?.priorSourceNodeId, result.movement?.sourceNodeId, result.movement?.targetNodeId,
    result.movement?.witnessNodeId], ['mover', 'new-copy', 'mover', 'new-copy']);
  const items = compileRelationRenderPlan([
    { statement: '', stageRecord: '', workspaceForest: input.before, relations: [] },
    { statement: '', stageRecord: '', workspaceForest: input.after, relations: [input.relation] }
  ]).frames[1].items;
  assert.deepEqual(items.filter(item => item.kind === 'trajectory').map(item => [item.claimTier, item.sourceNodeId, item.targetNodeId]),
    [[1, 'new-copy', 'mover']]);
  assert.deepEqual(input, original);
  // A changed older copy is not chain context and still competes.
  index(input.after).get('old-copy').word = 'another occurrence';
  assert.equal(recoverMovementEvidence(input.relation, input.after, input.before).movement, undefined);
});

// Replay's own movement links (layout, camera, chain letters) must end where
// the painted arrow ends: at the lower witness a later hop leaves, from that
// hop's moment on. carDP keeps its id from Spec-TP to Spec-CP; the French
// relative passes three edges.
for (const file of ['replay-regressions/later-occupant-intermediate-landing.json', 'performance/french-relative.json'])
  test(`each Replay link of an earlier hop ends at the painted landing in ${file}`, async () => {
    const { prepareReplay } = await import('../replay/prepareReplay.ts');
    const { visiblePlanFrameItems } = await import('../replay/relations/relationFrame.ts');
    const record = JSON.parse(fs.readFileSync(new URL(`../fixtures/${file}`, import.meta.url)));
    const prepared = prepareReplay({ ...record, includePlayback: true });
    const steps = prepared.playbackSteps;
    let transferred = 0;
    steps.forEach((step, stepIndex) => {
      const stage = step.replayFrameIndex, played = new Set(steps.slice(0, stepIndex + 1)
        .filter(prior => prior.replayKind === 'relation' && prior.replayRelationIdentity?.stageIndex === stage)
        .map(prior => prior.replayRelationIdentity.relationIndex));
      const active = step.replayKind === 'relation' ? step.replayRelationIdentity?.relationIndex ?? null : null;
      for (const item of visiblePlanFrameItems(prepared.relationRenderPlan, stage, played, active)) {
        if (item.kind !== 'trajectory' || !item.occurrenceTransfers?.length) continue;
        const painted = resolveDisplayedTrajectoryAttachments(item, () => undefined, { stageIndex: stage, playedRelationIndices: played });
        const key = `${item.relationRef.stageIndex}:${item.relationRef.relationIndex}`;
        const links = (step.replayRelationLinks ?? []).filter(link => link.renderFamily === 'trajectory'
          && link.authoredRelationKey === key && link.sourceNodeId === painted.sourceNodeId);
        assert.deepEqual(links.map(link => link.targetNodeId), [painted.targetNodeId],
          `frame ${stepIndex + 1}: hop ${key} ends where its arrow is painted`);
        if (item.occurrenceTransfers.some(transfer => transfer.toNodeId === painted.targetNodeId)) transferred += 1;
      }
    });
    assert.ok(transferred > 0, 'some frame shows a transferred landing');
  });
