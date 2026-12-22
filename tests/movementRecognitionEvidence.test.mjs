import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import { recoverMovementEvidence } from '../replay/relations/movementEvidence.ts';
import { dispatchRelationClaims } from '../replay/relations/tier2RelationDispatch.ts';
import { compileRelationRenderPlan } from '../replay/relations/renderPlanCompiler.ts';
import { buildReplayPlayback } from '../replay/replaySnapshot.ts';
import {
  getFrameRelations,
  buildAuthoredRelationLinksForFrames,
  createFrameRelationResolver
} from '../replay/frameRelations.ts';
import * as d3 from 'd3';
import { buildDerivationReplayPlan } from '../derivationReplayPlan.js';
import { adaptDerivationStagesForReplay } from '../replay/authoredFrames.ts';
import { applyVizIds, getNodeId } from '../replay/displayIdentity.ts';
import { prepareReplay } from '../replay/prepareReplay.ts';
import { buildStageCoordinateReservations } from '../replay/stageCoordinates.ts';
import { buildStageLayoutGroups, stageTreeLayoutSize } from '../replay/stageCamera.ts';
import { layoutSyntaxTree } from '../replay/treeLayout.ts';

const example = () => ({
  relation: { relation: 'Open dependency', anchors: { lowerCopy: 'lower', traceWitness: 'lower', higherCopy: 'upper' } },
  priorForest: [{ id: 'lower', label: 'X', lineageId: 'same', word: 'token' }],
  currentForest: [{ id: 'root', label: 'ZP', children: [
    { id: 'complex', label: 'Z', children: [
      { id: 'upper', label: 'X', lineageId: 'same', word: 'token' },
      { id: 'host', label: 'Z', silent: true }
    ] },
    { id: 'lower', label: 'X', lineageId: 'same', silent: true },
    { id: 'other', label: 'YP' }
  ] }], stageIndex: 1, relationIndex: 0
});
const stage = (workspaceForest, relations = []) => ({ statement: 'State', stageRecord: '', workspaceForest, relations });
const plan = input => compileRelationRenderPlan([
  stage(input.priorForest), stage(input.currentForest, [input.relation])
]).frames.at(-1).items;

test('movement context reads feature-bearing head and phrase categories without changing them', () => {
  const input = example();
  input.currentForest[0].children[0].children[1].label = 'Z[Q]';
  const original = structuredClone(input);
  assert.equal(recoverMovementEvidence(input.relation, input.currentForest, input.priorForest).movement?.trajectoryKind, 'head');
  input.currentForest[0].children[0].label = 'Z′[Q]';
  assert.equal(recoverMovementEvidence(input.relation, input.currentForest, input.priorForest).movement, undefined);
  input.currentForest[0].children[0] = original.currentForest[0].children[0];
  assert.deepEqual(input, original);
  const phrase = relocatedPhrase('InternalMerge');
  phrase.currentForest[0].children[0].label = 'DP[wh]';
  assert.equal(recoverMovementEvidence(phrase.relation, phrase.currentForest, phrase.priorForest).movement?.trajectoryKind, 'phrasal');
});

test('movement refusals cannot be bypassed by another drawing or transition path', () => {
  for (const [code, change] of [
    ['MOVEMENT_ENDPOINT_CONTAINMENT', input => {
      input.currentForest = [{ id: 'lower', label: 'XP', lineageId: 'same', children: [
        { id: 'upper', label: 'YP', lineageId: 'same' }
      ] }];
    }],
    ['MOVEMENT_PRIOR_SOURCE_CONFLICT', input => {
      input.relation.priorAnchors = { source: 'other-prior' };
      input.priorForest.push({ id: 'other-prior', label: 'NP', lineageId: 'other' });
    }],
    ['MOVEMENT_CONTEXT_UNRESOLVED', input => {
      input.currentForest[0].children[0].children[1].label = 'W';
    }],
    ['MOVEMENT_CONTEXT_UNRESOLVED', input => {
      input.currentForest[0].children[0].children[1].label = 'W';
      input.priorForest = [];
    }]
  ]) {
    const input = example();
    change(input);
    const original = structuredClone(input);
    assert.equal(recoverMovementEvidence(input.relation, input.currentForest, input.priorForest).failure, code);
    const result = dispatchRelationClaims(input);
    assert.ok(!result.facets.some(facet => ['movement.path', 'movement.carrier'].includes(facet.recipe.id)), code);
    assert.ok(!plan(input).some(item => item.kind === 'trajectory'), code);
    assert.deepEqual(input, original);
  }
});

test('a valid movement cannot consume unrelated prior witnesses or landings as continuity', () => {
  for (const role of ['traceWitness', 'higherCopy']) {
    const input = example();
    input.priorForest.push({ id: 'unrelated', label: 'DP', lineageId: 'unrelated' });
    input.relation.priorAnchors = { [role]: 'unrelated' };
    const result = dispatchRelationClaims(input);
    const movement = result.facets.find(facet => facet.recipe.id === 'movement.path');
    assert.ok(movement?.evaluation.earnedTransitions.includes('movement'));
    assert.ok(!movement.evaluation.consumedEvidence.some(ref => ref.field === 'priorAnchors'));
    const trajectory = plan(input).find(item => item.kind === 'trajectory');
    assert.ok(trajectory);
    assert.ok(!trajectory.backward);
    assert.deepEqual(trajectory.priorWitnessNodeIds, []);
    assert.ok(result.claims.some(claim => claim.tier === 3
      && claim.consumedEvidence.some(ref => ref.field === 'priorAnchors' && ref.key === role)));
  }
});

test('complete current movement evidence can draw without inventing a transition or prior continuity', () => {
  for (const prior of ['absent', 'unresolved', 'established']) {
    const input = example();
    if (prior === 'established') input.priorForest = structuredClone(input.currentForest);
    else input.priorForest = [];
    if (prior === 'unresolved') input.relation.priorAnchors = { source: 'missing' };
    const result = dispatchRelationClaims(input);
    const movement = result.facets.find(facet => facet.recipe.id === 'movement.path');
    assert.ok(movement, prior);
    assert.deepEqual(movement.evaluation.earnedTransitions, [], prior);
    const trajectory = plan(input).find(item => item.kind === 'trajectory');
    assert.ok(trajectory, prior);
    if (prior !== 'established') {
      assert.ok(!trajectory.backward, prior);
      assert.ok(!trajectory.priorWitnessNodeIds?.length, prior);
      assert.ok(!movement.evaluation.consumedEvidence.some(ref => ref.field === 'priorAnchors'), prior);
    }
  }
});

test('a valid movement transition preserves the authored pronunciation and independent claims', () => {
  for (const silent of [false, true]) {
    const input = example();
    Object.assign(input.currentForest[0].children[1], { silent, word: 'token' });
    input.relation.anchors.boundary = 'other';
    input.relation.anchors.domain = 'root';
    const result = dispatchRelationClaims(input);
    const movement = result.facets.find(facet => facet.recipe.id === 'movement.path');
    assert.ok(movement?.evaluation.earnedTransitions.includes('movement'));
    assert.ok(result.facets.some(facet => facet.recipe.id === 'locality.boundary'));
    assert.equal(input.currentForest[0].children[1].silent, silent);
  }
});

const relocatedPhrase = relation => ({
  relation: { relation, anchors: { participantA: 'higher', participantB: 'lower' } },
  priorForest: [{ id: 'domain', label: 'VP', children: [
    { id: 'higher', label: 'DP', lineageId: 'chain', word: 'book' }
  ] }],
  currentForest: [{ id: 'landing-parent', label: 'CP', children: [
    { id: 'higher', label: 'DP', lineageId: 'chain', word: 'book' },
    { id: 'domain', label: 'VP', children: [
      { id: 'lower', label: 'DP', lineageId: 'chain', silent: true }
    ] }
  ] }], stageIndex: 1, relationIndex: 0
});

test('exact authored structure binds unfamiliar movement roles through both tiers', () => {
  for (const [name, tier] of [['wh-movement', 1], ['InternalMerge', 2]]) for (const silent of [false, true]) {
    const input = relocatedPhrase(name);
    Object.assign(input.currentForest[0].children[1].children[0], { silent, word: 'book' });
    input.currentForest[0].children.push({ id: 'context', label: 'C' });
    input.relation.anchors.unexplainedContext = 'context';
    const original = structuredClone(input);
    const dispatch = dispatchRelationClaims(input);
    assert.ok(dispatch.claims.some(claim => claim.tier === tier), `${name}: ${JSON.stringify(dispatch.tier1Dispatch.signatureIssues)}`);
    assert.ok(dispatch.claims.some(claim => claim.tier === 3
      && claim.consumedEvidence.some(ref => ref.key === 'unexplainedContext')), 'unrelated context remains neutral');
    const trajectory = plan(input).find(item => item.kind === 'trajectory');
    assert.equal(trajectory?.sourceNodeId, 'lower');
    assert.equal(trajectory?.targetNodeId, 'higher');
    assert.equal(trajectory?.witnessNodeId, 'lower');
    const { steps } = buildReplayPlayback({ sentence: 'book', analyses: [{ derivationStages: [
      stage(input.priorForest), stage(input.currentForest, [input.relation])
    ] }] });
    const moment = steps.findIndex(step => step.replayRelationIdentity?.stageIndex === 1);
    assert.ok(moment > 0);
    assert.ok(!steps.slice(0, moment).some(step => step.replayVisibleNodeIds.includes('landing-parent')));
    assert.ok(steps[moment].replayVisibleNodeIds.includes('landing-parent'));
    assert.ok(steps[moment].replayRelationLinks.some(link => link.renderFamily === 'trajectory'
      && link.sourceNodeId === 'lower' && link.targetNodeId === 'higher'));
    assert.deepEqual(input, original);
  }
});

test('structural binding cannot invent movement meaning or choose among conflicting occurrences', () => {
  // An unregistered title does not stop structure: the stage difference proves
  // lower -> higher and the claim anchors both ends, so it owns the arrow.
  const openTitle = relocatedPhrase('CopySpellout');
  assert.equal(recoverMovementEvidence(openTitle.relation, openTitle.currentForest, openTitle.priorForest).movement, undefined);
  assert.ok(plan(openTitle).some(item => item.kind === 'trajectory' && item.sourceNodeId === 'lower' && item.targetNodeId === 'higher'));
  for (const change of [
    input => { input.priorForest = structuredClone(input.currentForest); },
    input => { input.currentForest[0].children[1].children[0].lineageId = 'different'; },
    input => { input.relation.anchors.participantB = ['lower', 'context']; },
    input => { input.relation.anchors.source = 'higher'; },
    input => {
      input.priorForest[0].children[0].id = 'lower';
      input.currentForest[0].children.push({ id: 'second-landing', label: 'DP', lineageId: 'chain', word: 'book' });
      input.relation.anchors.participantC = 'second-landing';
    }
  ]) {
    const input = relocatedPhrase('wh-movement');
    change(input);
    assert.equal(recoverMovementEvidence(input.relation, input.currentForest, input.priorForest).movement, undefined);
    assert.ok(!plan(input).some(item => item.kind === 'trajectory'));
  }
});

test('repeated scalar prior references preserve evidence while a repeated endpoint list stays ambiguous', () => {
  const input = relocatedPhrase('wh-movement');
  input.relation.priorAnchors = { source: 'higher', origin: 'higher' };
  assert.equal(dispatchRelationClaims(input).primaryClaim.tier, 1);
  input.relation.priorAnchors.source = ['higher', 'higher'];
  assert.equal(dispatchRelationClaims(input).primaryClaim.tier, 3);
});

test('explicit prior direction binds arbitrary current roles without a recognized relation name', () => {
  const input = relocatedPhrase('A previously unseen description');
  input.relation.priorAnchors = { movementSource: 'higher' };
  assert.equal(plan(input).find(item => item.kind === 'trajectory')?.sourceNodeId, 'lower');
  // Read from structure, an open prior field naming the preceding source still
  // marks it; only wording needs the direction word.
  const observed = structuredClone(input);
  observed.relation.priorAnchors = { observation: 'higher' };
  assert.equal(plan(observed).find(item => item.kind === 'trajectory')?.sourceNodeId, 'lower');
  for (const change of [
    x => { x.relation.priorAnchors.movementSource = ['higher', 'higher']; },
    x => { x.priorForest = structuredClone(x.currentForest); },
    x => { x.currentForest[0].children[1].id = 'different-slot'; },
    x => { x.currentForest[0].children.push({ id: 'rival', label: 'DP', lineageId: 'chain' }); x.relation.anchors.third = 'rival'; }
  ]) {
    const invalid = structuredClone(input);
    change(invalid);
    assert.ok(!plan(invalid).some(item => item.kind === 'trajectory'), JSON.stringify(invalid.relation));
  }
});

test('a successive step uses its explicit prior source and preserves the earlier lower copy as evidence', () => {
  const lower = { id: 'base', label: 'DP[wh]', lineageId: 'chain', silent: true };
  const edge = { id: 'edge', label: 'DP[wh]', lineageId: 'chain', word: 'book' };
  const priorForest = [{ id: 'domain', label: 'vP', children: [edge, lower] }];
  const currentForest = [{ id: 'root', label: 'CP', children: [
    { ...edge, id: 'upper' },
    { ...priorForest[0], children: [{ ...edge, silent: true }, lower] }
  ] }];
  const relation = { relation: 'Next dependency', anchors: { higherOccurrence: 'upper', baseCopy: 'base', observation: 'edge' },
    priorAnchors: { source: 'edge' } };
  const input = { relation, priorForest, currentForest, stageIndex: 1, relationIndex: 0 };
  const dispatch = dispatchRelationClaims(input);
  assert.equal(dispatch.evidence.movement.sourceNodeId, 'edge');
  assert.ok(dispatch.claims.some(claim => claim.tier === 3 && claim.consumedEvidence.some(ref => ref.key === 'baseCopy')));
  // Moving base to another lineage leaves wording a conflicting copy; the stage
  // difference still proves edge -> upper, and base becomes context.
  const conflict = structuredClone(input);
  conflict.currentForest[0].children[1].children[1].lineageId = 'other';
  assert.equal(recoverMovementEvidence(conflict.relation, conflict.currentForest, conflict.priorForest).movement, undefined);
  assert.deepEqual(plan(conflict).filter(item => item.kind === 'trajectory').map(item => [item.sourceNodeId, item.targetNodeId]), [['edge', 'upper']]);
});

test('the first supported relation owns movement and its pending parent; later inspection does not repeat it', () => {
  const input = relocatedPhrase('An open description');
  input.priorForest = [{ id: 'landing-parent', label: 'CP', children: input.priorForest }];
  input.relation.priorAnchors = { movementSource: 'higher' };
  const relations = [input.relation, { relation: 'Later inspection', anchors: { lowerCopy: 'lower', higherCopy: 'higher' } }];
  const stages = [stage(input.priorForest), stage(input.currentForest, relations)];
  const recovered = getFrameRelations({ workspaceForest: input.currentForest,
    change: { details: { derivationStageRelations: relations } } }, null, input.priorForest);
  assert.deepEqual(recovered.map(r => r.recoveredMovement?.transition), [true, false]);
  const { steps } = buildReplayPlayback({ sentence: 'book', analyses: [{ derivationStages: stages }] });
  const moment = steps.findIndex(s => s.replayRelationIdentity?.stageIndex === 1 && s.replayRelationIdentity.relationIndex === 0);
  assert.ok(moment > 0);
  assert.ok(!steps.slice(0, moment).some(s => s.replayVisibleNodeIds.includes('landing-parent')));
  assert.ok(steps[moment].replayVisibleNodeIds.includes('landing-parent'));
  assert.deepEqual(steps[moment + 1].replayVisibleNodeIds, steps[moment].replayVisibleNodeIds);
  assert.deepEqual(stages[0].workspaceForest, input.priorForest);
});

test('a landing site describes the parent, not the moved occurrence, across unfamiliar scalar roles', () => {
  for (const keepLowerId of [false, true]) {
    const input = relocatedPhrase('Unfamiliar claim');
    if (keepLowerId) input.priorForest[0].children[0].id = 'lower';
    input.relation = { relation: 'Unfamiliar claim', anchors: {
      observedObject: 'higher', landingSite: 'landing-parent', ...(keepLowerId ? {} : { trace: 'lower' })
    }, priorAnchors: { source: keepLowerId ? 'lower' : 'higher' } };
    const original = structuredClone(input);
    const movement = recoverMovementEvidence(input.relation, input.currentForest, input.priorForest).movement;
    assert.equal(movement?.sourceNodeId, 'lower');
    assert.equal(movement?.targetNodeId, 'higher');
    assert.deepEqual(movement?.context, [{ key: 'landingSite', nodeId: 'landing-parent', kind: 'site' }]);
    assert.ok(plan(input).some(item => item.kind === 'trajectory' && item.targetNodeId === 'higher'));
    assert.deepEqual(input, original);
    for (const change of [
      x => { x.relation.anchors.observedObject = ['higher', 'higher']; },
      x => { x.currentForest[0].children[0].lineageId = 'unrelated'; },
      x => { x.relation.anchors.landingSite = ['landing-parent', 'landing-parent']; },
      // With the lower occurrence keeping its id, no worded piece is drawn, so
      // structure reads lower -> higher whatever the outer wrapper is called.
      x => { x.currentForest = [{ id: 'outer', label: 'XP', children: x.currentForest }]; x.relation.anchors.landingSite = 'outer'; return keepLowerId; },
      x => { x.currentForest[0].children.push({ id: 'rival', label: 'DP', lineageId: 'chain' }); x.relation.anchors.anotherObject = 'rival'; }
    ]) {
      const conflicting = structuredClone(input);
      const structural = change(conflicting) === true;
      assert.equal(plan(conflicting).some(item => item.kind === 'trajectory'), structural, JSON.stringify(conflicting.relation));
    }
  }
});

test('movement into a parent-owned empty position occurs at its first relation, keeping unrelated structure', () => {
  const input = relocatedPhrase('Unfamiliar claim');
  const unrelated = { id: 'unrelated', label: 'AP', children: [{ id: 'adj', label: 'A', word: 'new' }] };
  input.priorForest = [{ id: 'landing-parent', label: 'CP', children: [
    { id: 'empty', label: 'DP', silent: true }, input.priorForest[0], unrelated
  ] }];
  input.currentForest[0].children.push(unrelated);
  input.relation = { relation: 'Unfamiliar claim', anchors: {
    observedObject: 'higher', landingSite: 'landing-parent', trace: 'lower'
  }, priorAnchors: { source: 'higher', targetPosition: 'empty' } };
  const stages = [stage(input.priorForest), stage(input.currentForest, [input.relation,
    { relation: 'Later inspection', anchors: { higherCopy: 'higher', lowerCopy: 'lower' } }])];
  const { steps } = buildReplayPlayback({ sentence: 'book new', analyses: [{ derivationStages: stages }] });
  const moment = steps.findIndex(s => s.replayRelationIdentity?.stageIndex === 1 && s.replayRelationIdentity.relationIndex === 0);
  assert.ok(moment > 0);
  assert.ok(steps[moment - 1].replayVisibleNodeIds.includes('empty'));
  assert.ok(!steps[moment - 1].replayVisibleNodeIds.includes('lower'));
  assert.ok(!steps[moment].replayVisibleNodeIds.includes('empty'));
  assert.ok(steps[moment].replayVisibleNodeIds.includes('lower'));
  for (const id of ['unrelated', 'adj', 'domain', 'landing-parent', 'higher']) {
    assert.ok(steps[moment - 1].replayVisibleNodeIds.includes(id), id);
    assert.ok(steps[moment].replayVisibleNodeIds.includes(id), id);
  }
  assert.deepEqual(steps[moment + 1].replayVisibleNodeIds, steps[moment].replayVisibleNodeIds);
});

const successiveHeadExtraction = () => {
  const earlier = { id: 'original', label: 'D⁰[trace]', lineageId: 'chain', silent: true };
  const moving = { id: 'previous', label: 'D⁰[clitic]', lineageId: 'chain', word: 'les' };
  const lowerComplex = child => ({ id: 'lower-complex', label: 'V⁰[complex]', children: [
    child, { id: 'lower-host', label: 'V⁰[participle]', word: 'vus' }
  ] });
  const host = { id: 'higher-host', label: 'V⁰[auxiliary]', word: 'a' };
  return {
    relation: { relation: 'clitic excorporation', anchors: {
      movedHead: 'higher', intermediateTrace: 'lower', originalTrace: 'original', landingComplex: 'higher-complex'
    }, priorAnchors: { source: 'previous', sourceComplex: 'lower-complex', host: 'higher-host' } },
    priorForest: [{ id: 'root', label: 'VP', children: [host, lowerComplex(moving), earlier] }],
    currentForest: [{ id: 'root', label: 'VP', children: [
      { id: 'higher-complex', label: 'V⁰[complex]', children: [{ ...moving, id: 'higher' }, host] },
      lowerComplex({ id: 'lower', label: 'D⁰[intermediate trace]', lineageId: 'chain', silent: true }), earlier
    ] }], stageIndex: 1, relationIndex: 0
  };
};

test('successive head movement distinguishes occurrences from their complexes and retains earlier copies', () => {
  for (const reverse of [false, true]) {
    const input = successiveHeadExtraction();
    if (reverse) for (const block of ['anchors', 'priorAnchors']) {
      input.relation[block] = Object.fromEntries(Object.entries(input.relation[block]).reverse());
    }
    const original = structuredClone(input);
    const movement = recoverMovementEvidence(input.relation, input.currentForest, input.priorForest).movement;
    assert.equal(movement?.priorSourceNodeId, 'previous');
    assert.equal(movement?.sourceNodeId, 'lower');
    assert.equal(movement?.targetNodeId, 'higher');
    assert.equal(movement?.witnessNodeId, 'lower');
    assert.equal(movement?.trajectoryKind, 'head');
    const dispatch = dispatchRelationClaims(input);
    assert.ok(dispatch.facets.some(facet => facet.recipe.id === 'movement.path'));
    assert.ok(dispatch.claims.some(claim => claim.tier === 3
      && claim.consumedEvidence.some(ref => ref.field === 'anchors' && ref.key === 'originalTrace')));
    const trajectory = plan(input).find(item => item.kind === 'trajectory');
    assert.equal(trajectory?.sourceNodeId, 'lower');
    assert.equal(trajectory?.targetNodeId, 'higher');
    assert.deepEqual(input, original);
  }
});

test('a source complex cannot conceal conflicting, repeated or misplaced movement evidence', () => {
  // A misnamed source complex is context to structure, which reads the
  // displacement previous -> higher from the stages and still draws it.
  for (const [name, change, structural = false] of [
    ['unrelated complex', input => { input.relation.priorAnchors.sourceComplex = 'higher-host'; }, true],
    ['enclosing ancestor', input => { input.relation.priorAnchors.sourceComplex = 'root'; }, true],
    ['repeated source list', input => { input.relation.priorAnchors.source = ['previous', 'previous']; }],
    ['wrong source identity', input => { input.priorForest[0].children[1].children[0].lineageId = 'other'; }],
    ['different lower slot', input => { input.currentForest[0].children[1].children.reverse(); }],
    ['competing landing', input => {
      input.currentForest[0].children.push({ id: 'rival', label: 'DP', lineageId: 'chain' });
      input.relation.anchors.higherOccurrence = 'rival';
    }]
  ]) {
    const input = successiveHeadExtraction();
    change(input);
    assert.equal(recoverMovementEvidence(input.relation, input.currentForest, input.priorForest).movement, undefined, name);
    assert.equal(plan(input).some(item => item.kind === 'trajectory'), structural, name);
  }
});

const node = (id,label,children=[],extra={}) => ({id,label,children,...extra});
const priorHead = node('verb','V⁰',[],{word:'read',tokenIndex:0,lineageId:'predicate'});
const relation = {relation:'An authored dependency',anchors:{movedHead:'verb',trace:'lower',landingHead:'receiver'},priorAnchors:{sourceHead:'verb'}};
const retainedHost = (persistent=true) => {
 const exponent = node('features','Feature',[],{silent:true});
 const prior=[node('receiver','T⁰',[exponent]),node('predicate','VP',[priorHead])];
 const current=[node('receiver','T⁰',[{...priorHead,id:persistent?'verb':'upper'},structuredClone(exponent)]),node('predicate','VP',[node('lower','V⁰',[],{silent:true,lineageId:'predicate'})])];
 return {prior,current,relation:{...relation,anchors:{...relation.anchors,movedHead:persistent?'verb':'upper'}}};
};
const recover = input => recoverMovementEvidence(input.relation,input.current,input.prior);

test('retained receiving heads support different terminal feature categories and either occurrence ID convention', () => {
 for(const persistent of [false,true]) for(const category of ['Feature','Agr','Infl']) {
  const input=retainedHost(persistent),original=structuredClone(input);
  input.prior[0].children[0].label=category;
  input.current[0].children[1].label=category;
  const d=recover(input);
  assert.equal(d.movement?.trajectoryKind,'head');
  assert.equal(d.movement?.sourceNodeId,'lower');
  assert.equal(d.movement?.targetNodeId,persistent?'verb':'upper');
  assert.equal(d.movement?.transition,true);
  assert(d.movement.context.some(c=>c.nodeId==='receiver'));
  original.prior[0].children[0].label=category;
  original.current[0].children[1].label=category;
  assert.deepEqual(input,original);
 }
});

test('retained host evidence cannot turn branching syntax or changed contents into head exponents', () => {
 const mutations=[
  input=>{input.current[0].children[1].word='new';},
  input=>{input.current[0].children[1].children=[node('det','D',[],{word:'the'}),node('noun','N',[],{word:'book'})];input.prior[0].children[0]=structuredClone(input.current[0].children[1]);input.current[0].children[1].label='D';input.prior[0].children[0].label='D';},
  input=>{input.prior.push(node('receiver','T⁰'));},
  input=>{input.current[0].children.push(node('extra','Feature'));},
  input=>{input.current[0].children[0].lineageId='unrelated';}
 ];
 for(const [index,mutate] of mutations.entries()){const input=retainedHost();mutate(input);assert.equal(recover(input).movement,undefined,`mutation ${index}`);}
 const source=node('source','D',[],{word:'Jan',lineageId:'subject'});
 const clause=node('clause','v',[source,node('predicate','V',[node('verb','V',[],{word:'leaves'})])]);
 const prior=[node('retained','T',[clause])],current=[node('retained','T',[{...source,id:'high',silent:true},clause])];
 assert.notEqual(recoverMovementEvidence({relation:'subject internal merge',anchors:{higherOccurrence:'high',lowerOccurrence:'source'},priorAnchors:{source:'source'}},current,prior).movement?.trajectoryKind,'head');
});

test('a proved head landing and lower occurrence appear atomically at their relation', () => {
 const input=retainedHost();
 const stage=(workspaceForest,relations)=>({statement:'State',stageRecord:'Authored state.',workspaceForest,relations});
 const playback=buildReplayPlayback({sentence:'read',framework:'xbar',analyses:[{derivationStages:[stage(input.prior,[]),stage(input.current,[input.relation])]}]});
 const i=playback.steps.findIndex(s=>s.replayRelationIdentity?.stageIndex===1);
 assert(i>0);
 assert(!playback.steps[i-1].replayVisibleNodeIds.includes('lower'));
 assert(playback.steps[i].replayVisibleNodeIds.includes('lower'));
 assert.equal(playback.steps[i].replayRelationLinks.filter(l=>l.authoredRelationKey==='1:0'&&l.renderFamily==='trajectory').length,1);
});

const containedSource = () => {
 const source=node('member','D⁰',[],{word:'it',tokenIndex:0,lineageId:'member-chain'});
 const container=node('object','DP',[node('bar','D′',[source])]);
 const prior=[node('predicate','VP',[container]),node('host','T⁰',[],{silent:true})];
 const current=[node('predicate','VP',[node('object','DP',[node('bar','D′',[node('lower','D⁰',[],{silent:true,lineageId:'member-chain'})])])]),node('complex','T⁰',[source,node('host','T⁰',[],{silent:true})])];
 return {prior,current,relation:{relation:'An authored dependency',anchors:{clitic:'member',trace:'lower',host:'complex'},priorAnchors:{sourceHead:'member',sourceObject:'object'}}};
};

test('an independently proved moving head distinguishes its retained source container from a second source', () => {
 const input=containedSource(),original=structuredClone(input),d=recover(input);
 assert.equal(d.movement?.trajectoryKind,'head');
 assert.equal(d.movement?.priorSourceNodeId,'member');
 assert(d.movement.priorContextKeys.includes('sourceObject'));
 assert.deepEqual(input,original);
 for(const mutate of [
  input=>{input.current[0].children[0].children[0].children.reverse();input.current[0].children[0].children[0].children.unshift(node('unrelated','D⁰'));},
  input=>{input.current[0].children[0].id='different-container';},
  input=>{input.current.push(node('object','DP'));},
  input=>{input.prior[0].children[0].lineageId='other-chain';input.current[0].children[0].lineageId='changed-chain';},
  input=>{input.prior[0].children[0].lineageId='member-chain';input.current[0].children[0].lineageId='member-chain';}
 ]){const bad=containedSource();mutate(bad);assert.equal(recover(bad).movement,undefined);}
});

test('an explicitly named current lower object remains context around a proved moving head', () => {
 const input=containedSource();
 input.relation.anchors.lowerObject='object';
 const original=structuredClone(input),movement=recover(input).movement;
 assert.equal(movement?.priorSourceNodeId,'member');
 assert.equal(movement?.sourceNodeId,'lower');
 assert.equal(movement?.targetNodeId,'member');
 assert.equal(movement?.trajectoryKind,'head');
 assert.deepEqual(input,original);
 const stage=(workspaceForest,relations)=>({statement:'State',stageRecord:'Authored state.',workspaceForest,relations});
 const playback=buildReplayPlayback({sentence:'it',framework:'xbar',analyses:[{derivationStages:[
  stage(input.prior,[]),stage(input.current,[input.relation,{relation:'Later licensing',
   anchors:{clitic:'member',trace:'lower'},values:{case:'accusative'}}])
 ]}]});
 const index=playback.steps.findIndex(step=>step.replayRelationIdentity?.stageIndex===1
  &&step.replayRelationIdentity.relationIndex===0);
 assert(index>0);
 assert(!playback.steps[index-1].replayVisibleNodeIds.includes('lower'));
 assert(playback.steps[index].replayVisibleNodeIds.includes('lower'));
 assert.equal(playback.steps[index].replayRelationLinks.filter(link=>link.authoredRelationKey==='1:0'
  &&link.renderFamily==='trajectory').length,1);
 assert(!playback.steps[index].movementDiagnostics?.some(value=>value.startsWith('RELATION_TIMING_CONFLICT')));
});

test('a retained object cannot hide an independently moving container or unrelated lower source', () => {
 for(const independent of [false,true]){
  const input=containedSource();input.relation.anchors.lowerObject='object';
  if(independent){
   input.prior[0].children[0].lineageId='object-chain';
   input.current[0].children[0].lineageId='object-chain';
   input.current.push(node('other-object','DP',[],{lineageId:'object-chain'}));
   input.relation.anchors.higherOccurrence='other-object';
  }else input.relation.anchors.lowerObject='unrelated';
  assert.equal(recover(input).movement,undefined);
 }
});

test('a preceding root clause remains source context when a new projection wraps it', () => {
 const source=node('subject','NP',[],{word:'she',lineageId:'subject-chain'});
 const predicate=node('predicate','I′',[node('tense','I',[],{silent:true})]);
 const prior=[node('clause','IP',[source,predicate])];
 const current=[node('completed','CP',[{...source,id:'topic'},node('cbar','C′',[
  node('c','C',[],{silent:true}),node('clause','IP',[
   node('subject','t_NP',[],{silent:true,lineageId:'subject-chain'}),predicate])])])];
 const relation={relation:'An authored dependency',anchors:{topic:'topic',subjectTrace:'subject'},
  priorAnchors:{sourceSubject:'subject',sourceClause:'clause'}};
 const original=structuredClone({prior,current,relation});
 const movement=recoverMovementEvidence(relation,current,prior).movement;
 assert.equal(movement?.sourceNodeId,'subject');
 assert.equal(movement?.targetNodeId,'topic');
 assert.equal(movement?.trajectoryKind,'phrasal');
 assert(movement?.priorContextKeys.includes('sourceClause'));
 assert.deepEqual({prior,current,relation},original);
 for(const mutate of [
  input=>{input.current[0].children[1].children[1].children.reverse();},
  input=>{input.prior.push(node('clause','IP'));},
  input=>{input.current[0].children[1].children[1].lineageId='different';}
 ]){const input=structuredClone(original);mutate(input);
  assert.equal(recoverMovementEvidence(input.relation,input.current,input.prior).movement,undefined);}
});

test('a nested bare head assembly lands as a head beside its exact terminal host', () => {
 const verb=node('verb','V',[],{word:'reads',lineageId:'verb-chain'});
 const host=node('v','v',[],{silent:true,lineageId:'v-chain'});
 const inner=node('inner','v',[verb,host],{lineageId:'inner-chain'});
 const clitic=node('clitic','D',[],{word:'it',lineageId:'clitic-chain'});
 const assembly=node('assembly','v',[clitic,inner],{lineageId:'assembly-chain'});
 const prior=[node('phrase','v',[assembly,node('complement','VP',[])])];
 const rename=n=>({...n,id:'high-'+n.id,children:n.children.map(rename)});
 const lower=n=>({...n,silent:true,children:n.children.map(lower)});
 const tense=node('tense','T',[],{silent:true});
 const current=[node('tp','TP',[node('complex','T',[rename(assembly),tense]),
  node('phrase','v',[lower(assembly),node('complement','VP',[])])])];
 const relation={relation:'An authored dependency',anchors:{source:'assembly',landingOccurrence:'high-assembly',host:'tense'},
  priorAnchors:{source:'assembly'}};
 const result=recoverMovementEvidence(relation,current,prior);
 assert.equal(result.movement?.trajectoryKind,'head');
 assert(result.movement.context.some(context=>context.nodeId==='tense'));
 assert.deepEqual(result.diagnostics,[]);
 const unanchoredHost=structuredClone(relation);delete unanchoredHost.anchors.host;
 assert.equal(recoverMovementEvidence(unanchoredHost,current,prior).movement?.trajectoryKind,'phrasal');
 const malformed=structuredClone(current);
 malformed[0].children[0].children[0].children[0].label='DP';
 assert.notEqual(recoverMovementEvidence(relation,malformed,prior).movement?.trajectoryKind,'head');
});

describe('Recovered movement links', () => {
  const node = (id, label, children = [], fields = {}) => ({ id, label, children, ...fields });
  const flatten = forest => forest.flatMap(item => [item, ...flatten(item.children ?? [])]);
  const stage = (workspaceForest, relations = []) => ({ statement: '', stageRecord: '', workspaceForest, relations });

  function example(kind = 'head') {
    const low = node('lower', kind === 'head' ? 'T' : 'DP', [], { word: 'item', lineageId: 'mover' });
    const domain = node('domain', 'TP', [node('subject', 'D', [], { word: 'subject' }),
      node('core', 'T′', [low, node('predicate', 'VP', [node('verb', 'V', [], { word: 'read' }),
        node('object', 'DP', [], { word: 'books' })])])]);
    const host = node('host', 'C', [], { silent: true });
    const high = { ...structuredClone(low), id: 'upper' };
    const before = [node('clause', 'CP', [host, domain])];
    const after = kind === 'head'
      ? [node('clause', 'CP', [node('receiving', 'C', [high, structuredClone(host)]), structuredClone(domain)])]
      : [node('landing', 'CP', [high, structuredClone(before[0])])];
    const relation = { relation: 'InternalMerge', anchors: { target: 'upper',
      ...(kind === 'head' ? { host: 'receiving' } : {}) }, priorAnchors: { source: 'lower' } };
    return [stage(before), stage(after, [relation])];
  }

  function resolve(stages, forest = stages.at(-1).workspaceForest) {
    const frames = adaptDerivationStagesForReplay(stages);
    const replayPlan = buildDerivationReplayPlan({ derivationStages: stages });
    const frameRelations = createFrameRelationResolver(frames, replayPlan);
    return { relation: frameRelations(1)[0], links: buildAuthoredRelationLinksForFrames({
      frames, replayPlan, activeFrameIndex: 1, forest, frameRelations
    }) };
  }

  for (const kind of ['head', 'phrasal']) test(`${kind}: a prior source and exact current witness survive the Replay link handoff`, () => {
    const stages = example(kind), original = structuredClone(stages), { relation, links } = resolve(stages);
    assert.equal(relation.recoveredMovement?.transition, true);
    assert.equal(relation.recoveredMovement?.trajectoryKind, kind);
    assert.equal(links.length, 1);
    const [link] = links;
    assert.equal(link.priorSourceNodeId, 'lower');
    assert.equal(link.sourceNodeId, 'lower');
    assert.equal(link.witnessNodeId, 'lower');
    assert.equal(link.targetNodeId, 'upper');
    assert.equal(link.movementTransition, true);
    assert.equal(link.renderFamily, 'trajectory');
    assert.equal(link.trajectoryKind, kind);
    assert.deepEqual(link.anchors, Object.entries(stages[1].relations[0].anchors).map(([role, nodeId]) => ({ role, nodeId })));
    assert.deepEqual(link.priorAnchors, stages[1].relations[0].priorAnchors);
    assert.deepEqual(stages, original, 'recovery must not add a current source anchor to the authored record');
  });

  test('a recovered endpoint must still be present exactly once in the displayed forest', () => {
    const stages = example(), source = flatten(stages[1].workspaceForest).find(item => item.id === 'lower');
    for (const forest of [
      [...structuredClone(stages[1].workspaceForest), structuredClone(source)],
      structuredClone(stages[1].workspaceForest).map(root => {
        flatten([root]).find(item => item.id === 'core').children.shift();
        return root;
      })
    ]) {
      const { relation, links } = resolve(stages, forest);
      assert.equal(relation.recoveredMovement?.transition, true, 'the original stages establish the movement');
      assert.deepEqual(links, [], 'a later displayed forest cannot borrow a missing or ambiguous occurrence');
    }
  });

  for (const [label, change] of [
    ['unrelated lineage', stages => { flatten(stages[1].workspaceForest).find(item => item.id === 'upper').lineageId = 'other'; }],
    ['duplicated lower ID', stages => { stages[1].workspaceForest.push(structuredClone(flatten(stages[1].workspaceForest).find(item => item.id === 'lower'))); }],
    ['duplicated prior source ID', stages => { stages[0].workspaceForest.push(structuredClone(flatten(stages[0].workspaceForest).find(item => item.id === 'lower'))); }],
    ['unresolved prior source', stages => { stages[1].relations[0].priorAnchors.source = 'missing'; }]
  ]) test(`${label} does not gain movement ownership during link construction`, () => {
    const stages = example(); change(stages);
    const { relation, links } = resolve(stages);
    assert(!relation.recoveredMovement?.transition);
    assert(!links.some(link => link.movementTransition));
  });

  for (const direction of ['ltr', 'rtl']) {
    test(`${direction}: the movement link introduces its parent atomically and keeps the unchanged domain rigid`, () => {
      const stages = example(), original = structuredClone(stages);
      const replay = prepareReplay({ derivationStages: stages, sentence: 'subject item read books', includePlayback: true });
      const steps = replay.playbackSteps, index = steps.findIndex(step => step.replayKind === 'relation');
      assert(index > 0);
      const before = steps[index - 1], after = steps[index];
      assert(!before.replayVisibleNodeIds.includes('upper'));
      assert(!before.replayVisibleNodeIds.includes('receiving'));
      for (const id of ['upper', 'upper::__leaf', 'receiving', 'host', 'lower', 'lower::__leaf'])
        assert(after.replayVisibleNodeIds.includes(id), `${id} is available at the movement`);
      assert.equal(after.replayRelationLinks.filter(link => link.authoredRelationKey === '1:0').length, 1);
      const groups = buildStageLayoutGroups(steps, replay.replayDerivationFrames);
      const sizeFor = stage => stageTreeLayoutSize(steps, stage, 1600, 948, groups);
      const draw = step => {
        const size = sizeFor(step.replayFrameIndex), root = d3.hierarchy(step.replayCanvasData);
        applyVizIds(root);
        const points = buildStageCoordinateReservations(steps, step.replayFrameIndex, size, sizeFor, direction).get(step.replayCanvasData);
        return new Map(layoutSyntaxTree(root, size, direction, points, new Set(step.replayVisibleNodeIds)).descendants()
          .filter(item => step.replayVisibleNodeIds.includes(getNodeId(item))).map(item => [getNodeId(item), item]));
      };
      const a = draw(before), b = draw(after);
      for (const member of a.get('domain').descendants()) {
        const next = b.get(getNodeId(member));
        assert(Math.hypot(next.x - member.x, next.y - member.y) < 1e-6, `${getNodeId(member)} moves despite no authored change`);
      }
      assert.equal(b.get('upper').parent.data.id, 'receiving');
      assert.equal(b.get('host').parent.data.id, 'receiving');
      assert.equal(a.get('lower::__leaf').data.word, 'item');
      assert.equal(b.get('lower::__leaf').data.word, 'item', 'movement does not invent silence');
      assert.deepEqual(stages, original);
    });
  }
});
