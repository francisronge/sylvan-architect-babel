import assert from 'node:assert/strict';
import fs from 'node:fs';
import test, { describe } from 'node:test';
import { prepareReplay } from '../replay/prepareReplay.ts';
import { recoverMovementEvidence } from '../replay/relations/movementEvidence.ts';
import { isPriorMovementContextFailure } from '../replay/relations/movementDiagnosticOwnership.ts';
import { dispatchStageRelations, dispatchRelationClaims } from '../replay/relations/tier2RelationDispatch.ts';
import { findRelationRegistryEntry } from '../replay/relationDispatch/relationRegistry.js';
import { productionRelationRegistry } from '../replay/relationDispatch/productionRegistry.js';
import { recoverMovementGroups } from '../replay/relations/movementGroups.ts';
import { readCategoryLabel } from '../replay/categoryLabel.ts';
import { compileRelationRenderPlan } from '../replay/relations/renderPlanCompiler.ts';

const saved = JSON.parse(fs.readFileSync(new URL('../fixtures/movement/holdout-transitions.json', import.meta.url)));
const node = (id, label, children = [], extra = {}) => ({ id, label, children, ...extra });
const stage = (workspaceForest, relations = []) => ({ workspaceForest, relations, statement: 'State', stageRecord: 'Authored state.' });
const headContext = (binding = false) => {
  const verb = node('v', 'V', [], { lineageId: 'verb', word: 'read' });
  const object = node('objectTrace', 'DP trace', [], { lineageId: 'nominal', silent: true });
  const subject = node('binder', 'DP', [], { lineageId: 'nominal', word: 'Books' });
  const clause = (head, lowerVerb) => node('ip', 'IP', [subject,
    node('ibar', 'I′', [head, node('vp', 'VP', [lowerVerb, object])])]);
  const before = clause(node('i', 'I', [], { silent: true }), verb);
  const raisedVerb = binding ? { ...verb, id: 'raisedV' } : verb;
  const after = clause(node('i', 'I', [raisedVerb, node('features', 'I', [], { silent: true })]),
    node('verbTrace', 'V trace', [], { lineageId: 'verb', silent: true }));
  const movement = { relation: 'V-to-I head movement', anchors: { movedHead: raisedVerb.id, trace: 'verbTrace', landingHead: 'i' }, priorAnchors: { source: 'v' } };
  const context = binding
    ? { relation: 'Authored dependency', anchors: { binder: 'binder', boundTrace: 'objectTrace', localVerbalHead: 'verbTrace', raisedVerbalHead: raisedVerb.id } }
    : { relation: 'Authored dependency', anchors: { occurrences: ['v', 'verbTrace'], lexicalGovernor: 'v', lowerHead: 'verbTrace', objectTrace: 'objectTrace' }, priorAnchors: { governor: 'v', objectTrace: 'objectTrace' } };
  return { sentence: 'Books read', derivationStages: [stage([structuredClone(before)]), stage([structuredClone(after)], [movement, context])] };
};
const observe = (input, relationIndex = 1, previousRelations) => {
  const [prior, current] = input.derivationStages;
  const dispatches = dispatchStageRelations(input.derivationStages)[1];
  const earlier = previousRelations ?? current.relations.slice(0, relationIndex)
    .map(relation => recoverMovementEvidence(relation, current.workspaceForest, prior.workspaceForest).movement).filter(Boolean);
  return { dispatch: dispatches[relationIndex], earlier, quiet: isPriorMovementContextFailure(
    current.relations[relationIndex], dispatches[relationIndex], earlier) };
};

for (const binding of [false, true]) test(`earlier head movement explains a later ${binding ? 'binding' : 'identity'} claim's context`, () => {
  const input = headContext(binding), original = structuredClone(input);
  const { dispatch, quiet } = observe(input);
  assert(dispatch.evidence.movementFailure, 'the speculative resolver refusal remains inspectable');
  assert.equal(quiet, true);
  const replay = prepareReplay({ ...input, includePlayback: true });
  const moment = replay.playbackSteps.find(step => step.replayRelationIdentity?.stageIndex === 1
    && step.replayRelationIdentity.relationIndex === 1);
  assert(moment, 'the authored relation retains its own moment');
  assert(!moment.movementDiagnostics?.some(text => text.startsWith('MOVEMENT_')));
  assert(moment.replayVisibleNodeIds.includes(binding ? 'raisedV' : 'v'));
  assert(moment.replayVisibleNodeIds.includes('verbTrace'));
  assert.equal(replay.relationRenderPlan.frames[1].items.filter(item => item.kind === 'trajectory').length, 1);
  assert.deepEqual(input, original);
});

for (const id of ['successive-trace', 'raising-completion']) test(`${id}: chain context does not inherit a failed fresh-movement warning`, () => {
  const input = structuredClone(saved.find(record => record.id === id));
  const { dispatch, quiet } = observe(input, 2);
  assert.equal(dispatch.evidence.movementFailure, 'MOVEMENT_TARGET_IS_LOWER_WITNESS');
  assert.equal(quiet, true);
  const replay = prepareReplay({ ...input, includePlayback: true });
  const moment = replay.playbackSteps.find(step => step.replayRelationIdentity?.stageIndex === 1
    && step.replayRelationIdentity.relationIndex === 2);
  assert(!moment.movementDiagnostics?.some(text => text.includes('MOVEMENT_TARGET_IS_LOWER_WITNESS')));
  assert(!moment.recoveredMovement?.transition);
});

for (const [name, mutate] of [
  ['declared movement', input => { input.derivationStages[1].relations[1].relation = 'HeadMove'; }],
  ['explicit preceding movement source', input => { input.derivationStages[1].relations[1].priorAnchors.source = 'v'; }],
  ['two directed occurrence fields', input => { input.derivationStages[1].relations[1].anchors.higherHead = 'v'; }],
  ['repeated source list', input => { input.derivationStages[1].relations[1].anchors.lowerHead = ['verbTrace', 'verbTrace']; }],
  ['missing current anchor', input => { input.derivationStages[1].relations[1].anchors.objectTrace = 'absent'; }],
  ['changed unrelated witness', input => { input.derivationStages[1].workspaceForest[0].children[1].children[1].children[1].label = 'DP changed'; }],
  ['context before its event', input => { input.derivationStages[1].relations.reverse(); }]
]) test(`${name} keeps the resolver failure`, () => {
  const input = headContext(); mutate(input);
  const index = name === 'context before its event' ? 0 : 1;
  const { quiet } = observe(input, index);
  assert.equal(quiet, false);
});

test('an earlier different event or absence of a static recovered claim proves no context', () => {
  const input = headContext(), { dispatch, earlier } = observe(input);
  const relation = input.derivationStages[1].relations[1];
  assert.equal(isPriorMovementContextFailure(relation, dispatch, []), false);
  assert.equal(isPriorMovementContextFailure(relation, dispatch,
    earlier.map(movement => ({ ...movement, targetNodeId: 'another' }))), false);
  assert.equal(isPriorMovementContextFailure(relation, { ...dispatch, facets: [] }, earlier), false);
});

test('declared and independently sourced lower-witness claims still fail', () => {
  for (const explicitSource of [false, true]) {
    const input = structuredClone(saved.find(record => record.id === 'successive-trace'));
    const relation = input.derivationStages[1].relations[2];
    if (explicitSource) relation.priorAnchors = { source: 'wh' };
    else relation.relation = 'AbarMove';
    assert.equal(observe(input, 2).quiet, false);
  }
});

const retainedContext = () => {
  const input = headContext();
  const forest = input.derivationStages[1].workspaceForest;
  const relation = { relation: 'Authored dependency', anchors: {
    occurrences: ['objectTrace', 'binder'], basePosition: 'objectTrace',
    chainHead: 'binder', thetaAssigner: 'v'
  } };
  input.derivationStages = [stage(structuredClone(forest)), stage(structuredClone(forest), [relation])];
  return input;
};

test('an unchanged established identity group does not require another movement owner', () => {
  const input = retainedContext(), original = structuredClone(input);
  const { dispatch, quiet, earlier } = observe(input, 0);
  assert.equal(dispatch.evidence.movementFailure, 'MOVEMENT_ENDPOINTS_UNRESOLVED');
  assert.equal(earlier.length, 0);
  assert.equal(quiet, true);
  const replay = prepareReplay({ ...input, includePlayback: true });
  const moment = replay.playbackSteps.find(step => step.replayRelationIdentity?.stageIndex === 1
    && step.replayRelationIdentity.relationIndex === 0);
  assert(moment);
  assert(!moment.movementDiagnostics?.some(text => text.startsWith('MOVEMENT_')));
  assert(!moment.recoveredMovement);
  assert.deepEqual(input, original);
});

for (const [name, mutate] of [
  ['declared movement', input => { input.derivationStages[1].relations[0].relation = 'HeadMove'; }],
  ['explicit prior source', input => { input.derivationStages[1].relations[0].priorAnchors = { source: 'objectTrace' }; }],
  ['directed endpoints', input => { input.derivationStages[1].relations[0].anchors.higherOccurrence = 'binder'; }],
  ['changed occurrence', input => { input.derivationStages[1].workspaceForest[0].children[0].label = 'DP changed'; }],
  ['relocated occurrence', input => { input.derivationStages[1].workspaceForest[0].children.reverse(); }],
  ['repeated source', input => { input.derivationStages[1].relations[0].anchors.basePosition = ['objectTrace', 'objectTrace']; }],
  ['unrelated source', input => { input.derivationStages[1].relations[0].anchors.basePosition = 'verbTrace'; }],
  ['missing anchor', input => { input.derivationStages[1].relations[0].anchors.context = 'absent'; }]
]) test(`retained context with ${name} keeps its movement failure attribution`, () => {
  const input = retainedContext(); mutate(input);
  assert.equal(observe(input, 0).quiet, false);
});

test('restricting a noun by a finished relative clause asks for no movement of its operator', () => {
  const chain = extra => ({ lineageId: 'which', ...extra });
  const clause = node('clause', 'C', [node('which', 'D', [], chain({ word: 'which' })),
    node('tense', 'T', [node('verb', 'V', [], { word: 'fell' }), node('gap', 'D', [], chain({ word: 'which', silent: true }))])]);
  const restriction = { relation: 'Restrictive modification',
    anchors: { modifier: 'clause', head: 'noun', operator: 'which', variable: 'gap' } };
  const restrict = relative => ({ derivationStages: [stage([structuredClone(clause)]),
    stage([node('modified', 'N', [node('noun', 'N', [], { word: 'tree' }), relative])], [restriction])] });
  assert.equal(observe(restrict(clause), 0).quiet, true);
  // Once the operator itself moves, the claim is no longer about a finished chain.
  const moved = structuredClone(clause);
  moved.children.reverse();
  assert.equal(observe(restrict(moved), 0).quiet, false);
});

const chainRestatement = () => {
  const input = headContext();
  input.derivationStages[1].relations[1] = {
    relation: 'A-chain', anchors: { occurrences: ['v', 'verbTrace'] }
  };
  return input;
};

for (const label of ['A-chain', 'A′-chain', 'wh-chain', 'head-chain']) {
  test(`${label} describes an earlier owned chain without demanding another move`, () => {
    const input = chainRestatement();
    input.derivationStages[1].relations[1].relation = label;
    assert.equal(observe(input).quiet, true);
    const replay = prepareReplay({ ...input, includePlayback: true });
    const moment = replay.playbackSteps.find(step => step.replayRelationIdentity?.stageIndex === 1
      && step.replayRelationIdentity.relationIndex === 1);
    assert(moment);
    assert(!moment.movementDiagnostics?.length);
    assert(!moment.recoveredMovement, 'a chain description acquires no new movement');
    assert.equal(replay.relationRenderPlan.frames[1].items.filter(item => item.kind === 'trajectory').length, 1);
  });
}

test('an exact chain name can restate unchanged prior occurrences', () => {
  const input = chainRestatement();
  const current = input.derivationStages[1];
  input.derivationStages = [stage(structuredClone(current.workspaceForest)),
    stage(structuredClone(current.workspaceForest), [current.relations[1]])];
  assert.equal(observe(input, 0).quiet, true);
});

for (const [name, mutate] of [
  ['before its movement', input => input.derivationStages[1].relations.reverse()],
  ['explicit move operation', input => { input.derivationStages[1].relations[1].relation = 'Move'; }],
  ['explicit prior source', input => { input.derivationStages[1].relations[1].priorAnchors = { source: 'v' }; }],
  ['missing member', input => { input.derivationStages[1].relations[1].anchors.occurrences.push('absent'); }],
  ['unproved new member', input => {
    input.derivationStages[1].workspaceForest.push(node('another', 'V', [], { lineageId: 'verb', silent: true }));
    input.derivationStages[1].relations[1].anchors.occurrences.push('another');
  }],
  ['directed pair', input => {
    Object.assign(input.derivationStages[1].relations[1].anchors, { source: 'verbTrace', landing: 'v' });
  }]
]) test(`chain restatement ${name} keeps its diagnostic`, () => {
  const input = chainRestatement(); mutate(input);
  assert.equal(observe(input, name === 'before its movement' ? 0 : 1).quiet, false);
});

const neutralPosition = () => {
  const input = headContext(true);
  input.derivationStages[1].relations[1] = {
    relation: 'Auxiliary selection', anchors: {
      auxiliary: 'raisedV', basePosition: 'verbTrace', participle: 'objectTrace'
    }, values: { construction: 'perfect' }
  };
  return input;
};

test('a neutral selection can reference the base of an earlier owned movement', () => {
  const input = neutralPosition();
  assert.equal(observe(input).quiet, true);
  assert.equal(observe(input, 1, []).quiet, false, 'new base needs its earlier owner');
});

test('a neutral positional reference can retain an unchanged established pair', () => {
  const input = neutralPosition(), current = input.derivationStages[1];
  input.derivationStages = [stage(structuredClone(current.workspaceForest)),
    stage(structuredClone(current.workspaceForest), [current.relations[1]])];
  assert.equal(observe(input, 0).quiet, true);
});

for (const [name, mutate] of [
  ['operation identity', input => { input.derivationStages[1].relations[1].relation = 'HeadMove'; }],
  ['explicit prior source', input => { input.derivationStages[1].relations[1].priorAnchors = { source: 'v' }; }],
  ['explicit landing', input => { input.derivationStages[1].relations[1].anchors.landing = 'raisedV'; }],
  ['isolated base position', input => { delete input.derivationStages[1].relations[1].anchors.auxiliary; }],
  ['unknown participant', input => { input.derivationStages[1].relations[1].anchors.participle = 'absent'; }],
  ['an explicit source role', input => {
    const anchors = input.derivationStages[1].relations[1].anchors;
    anchors.source = anchors.basePosition; delete anchors.basePosition;
  }]
]) test(`neutral positional context with ${name} keeps its diagnostic`, () => {
  const input = neutralPosition(); mutate(input);
  assert.equal(observe(input).quiet, false);
});

test('positional-context proof does not depend on readable occurrence IDs', () => {
  const input = neutralPosition();
  const ids = new Set();
  const visit = node => { ids.add(node.id); node.children?.forEach(visit); };
  input.derivationStages.forEach(stage => stage.workspaceForest.forEach(visit));
  const mapping = new Map([...ids].map((id, index) => [id, `q${index + 101}`]));
  const rewrite = node => { node.id = mapping.get(node.id); node.children?.forEach(rewrite); };
  input.derivationStages.forEach(stage => {
    stage.workspaceForest.forEach(rewrite);
    stage.relations.forEach(relation => {
      for (const fields of [relation.anchors, relation.priorAnchors]) {
        for (const key of Object.keys(fields ?? {})) {
          fields[key] = Array.isArray(fields[key]) ? fields[key].map(id => mapping.get(id)) : mapping.get(fields[key]);
        }
      }
    });
  });
  assert.equal(observe(input).quiet, true);
});

test('malformed exact Tier-1 claims cannot use the positional-context exception', () => {
  const input = neutralPosition();
  const relation = input.derivationStages[1].relations[1];
  relation.relation = 'Control';
  assert(findRelationRegistryEntry(productionRelationRegistry, relation.relation));
  const { dispatch, earlier } = observe(input);
  assert.equal(isPriorMovementContextFailure(relation, {
    ...dispatch, evidence: { ...dispatch.evidence, movement: undefined, movementFailure: 'MOVEMENT_ENDPOINTS_UNRESOLVED' }
  }, earlier), false);
});

// An established head chain and a stage whose own claim shifts the object: a
// later claim of the stage may cite both without stating a movement of its own.
const describedShift = describing => {
  const subject = node('subject', 'DP', [], { word: 'Mia' });
  const raised = node('raisedV', 'V', [], { lineageId: 'verb', word: 'read' });
  const object = node('object', 'DP', [], { lineageId: 'object', word: 'it' });
  const adverb = node('adverb', 'AdvP', [], { word: 'not' });
  const head = node('i', 'I', [raised]);
  const vp = lowerObject => node('vp', 'VP', [node('verbTrace', 'V trace', [], { lineageId: 'verb', silent: true }), lowerObject]);
  const before = node('ip', 'IP', [subject, node('ibar', 'I′', [head, node('negP', 'NegP', [adverb, vp(object)])])]);
  const after = node('ip', 'IP', [subject, node('ibar', 'I′', [head, node('shiftP', 'NegP', [object,
    node('negP', 'NegP', [adverb, vp(node('objectTrace', 'DP trace', [], { lineageId: 'object', silent: true }))])])])]);
  const shift = { relation: 'Object shift', anchors: { mover: 'object', trace: 'objectTrace', crossed: 'adverb' } };
  return { sentence: 'Mia read it not', derivationStages: [stage([before]), stage([after], [shift, describing])] };
};
const momentOf = (replay, stageIndex, relationIndex) => replay.playbackSteps.find(step =>
  step.replayRelationIdentity?.stageIndex === stageIndex && step.replayRelationIdentity.relationIndex === relationIndex);
const describingClaims = [
  ['cites the owned landing beside an unchanged head chain', { relation: 'Licensing generalization',
    anchors: { shiftedObject: 'object', vacatedVerbPosition: 'verbTrace', raisedVerb: 'raisedV' } }],
  ['cites the owned lower occurrence beside an unchanged lower head', { relation: 'Government',
    anchors: { verbalHead: 'raisedV', lowerVerbalOccurrence: 'verbTrace', governedTrace: 'objectTrace' } }],
  ['names a lineage-less head in a landing-like field', { relation: 'Requirement',
    anchors: { trigger: 'object', targetHead: 'i' } }]
];
for (const [name, describing] of describingClaims) test(`a claim that ${name} states no failed movement`, () => {
  const input = describedShift(describing), original = structuredClone(input);
  const { dispatch, quiet } = observe(input);
  assert.equal(dispatch.evidence.movementFailure, 'MOVEMENT_ENDPOINTS_UNRESOLVED', 'the speculative refusal stays inspectable');
  assert.equal(quiet, true);
  const replay = prepareReplay({ ...input, includePlayback: true });
  assert(!momentOf(replay, 1, 1).movementDiagnostics?.some(text => text.startsWith('MOVEMENT_')));
  assert.equal(replay.relationRenderPlan.frames[1].items.filter(item => item.kind === 'trajectory').length, 1,
    'the owning claim alone draws the shift');
  assert.deepEqual(input, original);
});

test('a prior field naming a lineage-less occurrence does not make a licensing claim a movement', () => {
  const input = describedShift({ relation: 'Argument licensing',
    anchors: { predicate: 'raisedV', theme: 'objectTrace', source: 'adverb' },
    priorAnchors: { predicate: 'raisedV', theme: 'object', source: 'adverb' } });
  const { dispatch, quiet } = observe(input);
  assert.equal(dispatch.evidence.movementFailure, 'MOVEMENT_ENDPOINTS_UNRESOLVED');
  assert.equal(quiet, true);
  assert(!momentOf(prepareReplay({ ...input, includePlayback: true }), 1, 1).movementDiagnostics
    ?.some(text => text.startsWith('MOVEMENT_')));
});

for (const [name, mutate] of [
  ['before its owning movement', input => input.derivationStages[1].relations.reverse()],
  ['without an owning movement', input => input.derivationStages[1].relations.shift()],
  ['naming the displaced occurrence in a movement-like field', input => {
    input.derivationStages[1].relations[1].anchors = { verbalHead: 'raisedV', lowerVerbalOccurrence: 'objectTrace' };
  }],
  ['naming an explicit prior source of the moved lineage', input => {
    input.derivationStages[1].relations[1].priorAnchors = { source: 'object' };
  }],
  ['displacing an occurrence no claim owns', input => {
    const shiftP = input.derivationStages[1].workspaceForest[0].children[1].children[1];
    shiftP.children.unshift(node('subjectCopy', 'DP', [], { lineageId: 'verb', silent: true }));
    input.derivationStages[1].relations[1].anchors.copy = 'subjectCopy';
  }]
]) test(`a describing claim ${name} keeps its movement diagnostic`, () => {
  const input = describedShift(structuredClone(describingClaims[0][1])); mutate(input);
  const relationIndex = input.derivationStages[1].relations.findIndex(relation => relation.relation === 'Licensing generalization');
  const { dispatch, quiet } = observe(input, relationIndex);
  assert(dispatch.evidence.movementFailure, 'the claim is refused as a movement');
  assert.equal(quiet, false);
});

test('a malformed movement claim drawn by no other claim keeps its diagnostic', () => {
  const input = describedShift({ relation: 'Object shift',
    anchors: { mover: 'object', trace: 'objectTrace', landing: 'object', source: 'verbTrace' } });
  input.derivationStages[1].relations.shift();
  const replay = prepareReplay({ ...input, includePlayback: true });
  assert(momentOf(replay, 1, 0).movementDiagnostics?.some(text => text.startsWith('MOVEMENT_')));
});

describe('Movement recovery cost', () => {
  // Model-authored claims are untrusted input: Replay preparation must reject an
  // oversized claim without first spending time or memory exponential in it.
  const leaf = (id, label, word, extra = {}) => ({ id, label, ...(word ? { word } : {}), children: [], ...extra });
  const node = (id, label, children, extra = {}) => ({ id, label, children, ...extra });

  test('a movement group with too many landing combinations is refused before they are built', () => {
    const entry = (key, items) => ({ key, items, concepts: [], conceptItemIndices: {} });
    const forest = [node('R', 'IP', [leaf('s0', 'V', 'a'), leaf('s1', 'V', 'b')])];
    // Six landing-role lists of twelve items: 12^6 (about three million) combinations.
    const landings = ['landing', 'target', 'destination', 'landing site', 'targets', 'landings']
      .map((key, f) => entry(key, Array.from({ length: 12 }, (_, i) => `t${f}_${i}`)));
    const evidence = { currentForest: forest, priorForest: forest, values: {},
      authoredCurrentAnchors: [entry('source', ['s0', 's1']), ...landings], authoredPriorAnchors: [entry('prior source', ['s0', 's1'])] };
    // Count the array elements flatMap builds while the claim is read.
    const flatMap = Array.prototype.flatMap;
    let built = 0;
    Array.prototype.flatMap = function (...args) { const result = flatMap.apply(this, args); built += result.length; return result; };
    let groups;
    try { groups = recoverMovementGroups(evidence); } finally { Array.prototype.flatMap = flatMap; }
    assert.deepEqual(groups, []);
    assert.ok(built < 10_000, `built ${built} combination elements`);
  });

  test('comparing two copies of a deep head complex serializes each node once', () => {
    // The verbal complex of tests/movementEndpoints.test.mjs, its stem wrapped in sixteen unary heads.
    const wrap = (prefix, inner) => Array.from({ length: 16 }, (_, i) => i)
      .reduce((n, i) => node(`${prefix}w${i}`, 'V', [n], { lineageId: `w${i}` }), inner);
    const complex = (id, stem, light, extra = {}) => node(id, 'v', [wrap(id, leaf(stem, 'V', 'juo', { lineageId: 'drink' })),
      leaf(light, 'v', undefined, { silent: true, lineageId: 'light' })], { lineageId: 'vc', ...extra });
    const before = [node('TP', 'T', [leaf('T', 'T', 'n'), node('vP', 'v', [complex('vComplex', 'V_at_v', 'v')])])];
    const after = [node('TP', 'T', [node('TComplex', 'T', [complex('v_at_T', 'V_at_T', 'v_copy'), leaf('T', 'T', 'n')]),
      node('vP', 'v', [complex('vComplex', 'V_at_v', 'v', { silent: true })])])];
    const claim = { relation: 'head movement', anchors: { source: 'vComplex', landing: 'v_at_T', host: 'T',
      lowerStem: 'V_at_v', higherStem: 'V_at_T', lowerLightVerb: 'v', higherLightVerb: 'v_copy' } };
    const stringify = JSON.stringify;
    let written = 0;
    JSON.stringify = (...args) => { const text = stringify(...args); written += text?.length ?? 0; return text; };
    let movement;
    try { movement = recoverMovementEvidence(claim, after, before).movement; } finally { JSON.stringify = stringify; }
    assert.deepEqual([movement?.sourceNodeId, movement?.targetNodeId, movement?.trajectoryKind], ['vComplex', 'v_at_T', 'head']);
    // Linear serialization of this forest writes well under 100k characters;
    // re-serializing nested JSON text doubles its escapes at every level.
    assert.ok(written < 100_000, `serialized ${written} characters`);
  });
});

const leaf = (id, label, extra = {}) => ({ id, label, children: [], ...extra });
const branch = (id, label, children, extra = {}) => ({ id, label, children, ...extra });
const stages = input => [input.priorForest, input.currentForest].map((workspaceForest, i) => ({
  statement: 'Authored state', stageRecord: '', workspaceForest, relations: i ? [input.relation] : []
}));
const recover = input => recoverMovementEvidence(input.relation, input.currentForest, input.priorForest);
const dispatch = input => dispatchRelationClaims({ ...input, stageIndex: 1, relationIndex: 0 });

const zeroLevelHead = () => {
  const source = leaf('v_base', 'V°', { word: 'read', lineageId: 'verb' });
  const host = leaf('i_core', 'I°', { silent: true });
  const priorForest = [branch('ip', 'IP', [branch('ibar', 'I′', [host, branch('vp', 'VP', [source])])])];
  const currentForest = [branch('ip', 'IP', [branch('ibar', 'I′', [
    branch('i_complex', 'I°', [leaf('v_raised', 'V°', { word: 'read', lineageId: 'verb' }), structuredClone(host)]),
    branch('vp', 'VP', [leaf('v_trace', 'V°', { word: 'read', lineageId: 'verb', silent: true })])
  ])])];
  return { priorForest, currentForest, relation: { relation: 'V-to-I head movement',
    anchors: { inflectionalHost: 'i_core', lowerCopy: 'v_trace', raisedOccurrence: 'v_raised', resultingComplexHead: 'i_complex' },
    priorAnchors: { sourceOccurrence: 'v_base', targetHead: 'i_core' } } };
};

test('degree-sign zero-level notation keeps the existing category and projection distinctions', () => {
  for (const label of ['V°', 'I°', 'T°[past]', 'C°: interrogative']) assert.equal(readCategoryLabel(label)?.kind, 'head', label);
  assert.equal(readCategoryLabel('VP°')?.kind, 'phrase', 'a degree suffix cannot turn a phrase into a head');
  for (const label of ['45°', 'I °', 'V° prose', 'V°+TP']) assert.equal(readCategoryLabel(label), undefined, label);
});

test('degree-sign verb and inflection recover their exact authored head-movement endpoints', () => {
  const input = zeroLevelHead(), before = structuredClone(input);
  const movement = recover(input).movement;
  assert.equal(movement?.trajectoryKind, 'head');
  assert.equal(movement?.priorSourceNodeId, 'v_base');
  assert.equal(movement?.sourceNodeId, 'v_trace');
  assert.equal(movement?.targetNodeId, 'v_raised');
  assert(dispatch(input).facets.some(facet => facet.recipe.id === 'movement.path'));
  const path = compileRelationRenderPlan(stages(input)).frames[1].items.find(item => item.kind === 'trajectory');
  assert.equal(path?.trajectoryKind, 'head');
  assert.equal(path?.sourceNodeId, 'v_trace');
  assert.equal(path?.targetNodeId, 'v_raised');
  assert.deepEqual(input, before);
});

const bareScope = () => {
  const object = branch('objectLow', 'D', [leaf('dLow', 'D', { word: 'a' }), leaf('nLow', 'N', { word: 'book' })], { lineageId: 'object' });
  const clause = branch('clause', 'T', [
    branch('subject', 'D', [leaf('subjectWord', 'N', { word: 'Nora' })]),
    branch('tenseCore', 'T', [leaf('tense', 'T', { silent: true }), branch('verbPhrase', 'V', [leaf('verb', 'V', { word: 'read' }), object])])
  ]);
  const higher = branch('objectHigh', 'D', [leaf('dHigh', 'D', { word: 'a' }), leaf('nHigh', 'N', { word: 'book' })], { lineageId: 'object', silent: true });
  return { priorForest: [structuredClone(clause)], currentForest: [branch('scopeClause', 'T', [higher, clause])],
    relation: { relation: 'covert object Internal Merge', anchors: { higherOccurrence: 'objectHigh', lowerOccurrence: 'objectLow', scopeHost: 'clause' },
      priorAnchors: { source: 'objectLow' }, values: { motivation: 'inverse quantifier scope', pronunciation: 'lower occurrence only' } } };
};

test('an unchanged bare-labelled clause containing the lower occurrence is a phrasal landing context', () => {
  const input = bareScope(), before = structuredClone(input);
  assert.equal(recover(input).movement?.trajectoryKind, 'phrasal');
  const result = dispatch(input);
  assert(result.facets.some(facet => facet.recipe.id === 'scope.movement'));
  assert(!result.facets.some(facet => facet.recipe.id === 'movement.path'));
  assert.deepEqual(result.evidenceCoverage.fields.find(field => field.key === 'scopeHost').unrecoveredItemIndices, []);
  const items = compileRelationRenderPlan(stages(input)).frames[1].items;
  assert(items.some(item => item.kind === 'quantifier-raising' && item.scopeDomainNodeId === 'clause'));
  assert.deepEqual(input, before, 'recognition never adds or reorders syntax');
});

test('the same bare phrase without an explicit covert claim remains ordinary phrasal movement', () => {
  const input = bareScope();
  input.relation.relation = 'object Internal Merge';
  assert.equal(recover(input).movement?.trajectoryKind, 'phrasal');
  const result = dispatch(input);
  assert(result.facets.some(facet => facet.recipe.id === 'movement.path'));
  assert(!result.facets.some(facet => facet.recipe.id === 'scope.movement'));
});

test('a duplicate lower occurrence cannot become a scope or movement path', () => {
  const input = bareScope();
  input.currentForest.push(structuredClone(input.priorForest[0]));
  assert.equal(recover(input).movement, undefined);
  assert(!dispatch(input).facets.some(facet => ['scope.movement', 'movement.path'].includes(facet.recipe.id)));
});

test('an independent recursively built head host still accepts head adjunction', () => {
  const source = leaf('negLow', 'Neg', { word: 'not', lineageId: 'neg' });
  const host = branch('host', 'T', [leaf('tense', 'T'), branch('auxiliary', 'Aux', [leaf('aux', 'Aux'), leaf('inflection', 'Agr')])]);
  const input = { priorForest: [branch('negProjection', 'NegP', [source]), structuredClone(host)],
    currentForest: [branch('tp', 'TP', [branch('newHead', 'T', [leaf('negHigh', 'Neg', { word: 'not', lineageId: 'neg' }), host]),
      branch('negProjection', 'NegP', [{ ...source, silent: true }])])],
    relation: { relation: 'An authored dependency', anchors: { higherOccurrence: 'negHigh', lowerOccurrence: 'negLow', landingHead: 'host' }, priorAnchors: { source: 'negLow' } } };
  assert.equal(recover(input).movement?.trajectoryKind, 'head');
  assert(dispatch(input).facets.some(facet => facet.recipe.id === 'movement.path'));
});

describe('Qualified movement context', () => {
  const records = JSON.parse(fs.readFileSync(new URL('../fixtures/movement/qualified-contexts.json', import.meta.url)));
  const flatten = forest => forest.flatMap(node => [node, ...flatten(node.children ?? [])]);
  const find = (forest, id) => flatten(forest).find(node => node.id === id);
  const recover = r => recoverMovementEvidence(r.relation, r.currentForest, r.priorForest);
  const stage = (workspaceForest, relations = []) => ({ statement: '', stageRecord: '', workspaceForest, relations });
  const prepare = r => prepareReplay({ sentence: '', includePlayback: true,
    derivationStages: [stage(r.priorForest), stage(r.currentForest, [r.relation])] });

  test('bundled categories retain head notation without treating phrases or prose as heads', () => {
    for (const label of ['T/Aux[past,finite]', 'I/Infl⁰', 'V⁰/T⁰', 'T+Aux']) {
      assert.equal(readCategoryLabel(label)?.kind, 'head', label);
      assert.equal(readCategoryLabel(label)?.compound, true, label);
    }
    for (const label of ['T/TP', 'NP/N', 'T/V′', 'T/', '/T', 'T//Aux', 'T/finite auxiliary'])
      assert.equal(readCategoryLabel(label), undefined, label);
  });

  for (const record of records) {
    test(`${record.name}: exact source, landing and path appear atomically with authored labels intact`, () => {
      const r = structuredClone(record), original = structuredClone(r), movement = recover(r).movement;
      assert.deepEqual([movement?.sourceNodeId, movement?.targetNodeId, movement?.trajectoryKind],
        [r.sourceNodeId, r.targetNodeId, r.trajectoryKind]);
      const prepared = prepare(r), steps = prepared.playbackSteps;
      const moment = steps.findIndex(s => s.replayRelationIdentity?.stageIndex === 1);
      assert(moment > 0);
      const landing = flatten([find(r.currentForest, r.targetNodeId)]).map(node => node.id);
      const precedingIds = new Set(flatten(r.priorForest).map(node => node.id));
      for (const id of landing) {
        assert(steps[moment].replayVisibleNodeIds.includes(id), `landing member ${id}`);
        if (!precedingIds.has(id)) assert(steps.slice(0, moment).every(s => !s.replayVisibleNodeIds.includes(id)), `early ${id}`);
      }
      assert(steps[moment].replayVisibleNodeIds.includes(r.sourceNodeId));
      assert(steps[moment].replayRelationLinks.some(link => link.renderFamily === 'trajectory'
        && link.sourceNodeId === r.sourceNodeId && link.targetNodeId === r.targetNodeId));
      assert.equal(prepared.relationRenderPlan.frames[1].items.filter(item => item.kind === 'trajectory').length, 1);
      assert.deepEqual(r, original);
    });

    for (const [name, mutate] of [
      ['wrong landing lineage', r => { find(r.currentForest, r.targetNodeId).lineageId = 'different'; }],
      ['missing prior source', r => { r.priorForest = []; }],
      ['duplicate landing ID', r => { r.currentForest.push(structuredClone(find(r.currentForest, r.targetNodeId))); }],
      ['competing explicit landing', r => {
        r.currentForest.push({ ...structuredClone(find(r.currentForest, r.targetNodeId)), id: 'competing' });
        r.relation.anchors.higherOccurrence = 'competing';
      }]
    ]) test(`${record.name} refuses ${name}`, () => {
      const r = structuredClone(record); mutate(r);
      assert.equal(recover(r).movement, undefined);
      assert(!prepare(r).relationRenderPlan.frames[1].items.some(item => item.kind === 'trajectory'));
    });
  }

  test('unchanged descriptive head contents do not license a changed host or phrasal contents', () => {
    const record = records.find(r => r.name === 'preserved-head-contents');
    for (const mutate of [
      r => { find(r.currentForest, 'rI').children.reverse(); },
      r => { find(r.currentForest, 'rNom').word = '-different'; },
      r => { find(r.priorForest, 'rNom').label = find(r.currentForest, 'rNom').label = 'IP'; },
      r => { find(r.priorForest, 'rI').label = 'IP'; }
    ]) {
      const r = structuredClone(record); mutate(r);
      assert.notEqual(recover(r).movement?.trajectoryKind, 'head');
    }
  });

  test('generic head is context only when the exact retained head projects beside the phrasal landing', () => {
    const record = records.find(r => r.name === 'contextual-head');
    assert.equal(recover(record).movement?.targetNodeId, 'aDPHigh');
    for (const mutate of [
      r => { r.relation.anchors.head = 'aDP'; },
      r => { find(r.currentForest, 'aT').label = 'TP'; },
      r => { find(r.currentForest, 'aT').word = 'different'; },
      r => { r.currentForest.push(structuredClone(find(r.currentForest, 'aT'))); }
    ]) {
      const r = structuredClone(record); mutate(r);
      assert.equal(recover(r).movement, undefined);
    }
  });

  test('a generic head inside a complex spelled by its members still projects beside the phrasal landing', () => {
    for (const label of ['T', 'Asp+T', 'T+Asp']) {
      const r = structuredClone(records.find(r => r.name === 'contextual-head'));
      const core = find(r.currentForest, 'aTCore');
      core.children[0] = { id: 'aTComplex', label, children: [{ id: 'aAsp', label: 'Asp', silent: true }, core.children[0]] };
      assert.equal(recover(r).movement?.targetNodeId, 'aDPHigh', label);
    }
  });

  test('a containing landing clause proves its topic shell without replacing the moved nominal endpoint', () => {
    const r = records.find(r => r.name === 'containing-landing-clause'), movement = recover(r).movement;
    assert(movement.context.some(c => c.key === 'landingClause' && c.nodeId === 'cp-sentence' && c.kind === 'site'));
    const dispatch = dispatchRelationClaims({ ...r, stageIndex: 1, relationIndex: 0 });
    assert.deepEqual(dispatch.evidenceCoverage.fields.find(f => f.field === 'anchors' && f.key === 'landingClause').unrecoveredItemIndices, []);
    const outer = structuredClone(r);
    outer.currentForest = [{ id: 'outer', label: 'CP', children: outer.currentForest }];
    outer.relation.anchors.landingClause = 'outer';
    assert.equal(recover(outer).movement, undefined, 'an arbitrary containing ancestor cannot redirect the target');
    const explicit = structuredClone(r);
    explicit.relation.anchors.higherOccurrence = explicit.relation.anchors.landingClause;
    assert.equal(recover(explicit).movement, undefined, 'a contradictory occurrence role is not downgraded to context');
  });
});
