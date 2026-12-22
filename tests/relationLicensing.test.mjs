import assert from 'node:assert/strict';
import fs from 'node:fs';
import test, { describe } from 'node:test';
import { dispatchStageRelations, dispatchRelationClaims } from '../replay/relations/tier2RelationDispatch.ts';
import { compileRelationRenderPlan } from '../replay/relations/renderPlanCompiler.ts';
import { planItemRelationRefs } from '../replay/relations/renderPlan.ts';
import { bindRelationPlanFrame } from '../replay/relations/geometryBinding.ts';
import { buildTier2FacetEvidence } from '../replay/relations/relationEvidence.ts';
import { recoverDeclarativeLicensing } from '../replay/relations/declarativeLicensing.ts';
import { evaluateTier2FacetRecipe } from '../replay/relations/tier2FacetEvaluation.ts';
import { TIER2_FACET_RECIPE_BY_ID } from '../replay/relations/tier2FacetRecipes.ts';

const stage = (workspaceForest, relations) => ({ statement: '', stageRecord: '', workspaceForest, relations });
const prior = () => [{ id: 'root', label: 'TP', children: [
  { id: 'tense', label: 'T', silent: true },
  { id: 'vp', label: 'VP', children: [
    { id: 'verb', label: 'V', word: 'want' },
    { id: 'low', label: 'NP', word: 'Mia', lineageId: 'person' },
    { id: 'cp', label: 'CP', children: [{ id: 'pro', label: 'NP[PRO]', word: 'PRO', silent: true, lineageId: 'controlled' }] }
  ] }
] }];
const current = () => {
  const forest = prior();
  forest[0].children.unshift({ id: 'high', label: 'NP', word: 'Mia', lineageId: 'person' });
  forest[0].children[2].children[1].silent = true;
  return forest;
};
const control = { relation: 'Obligatory subject control', anchors: { controller: 'low', controlledPRO: 'pro' } };
const chain = { relation: 'Obligatory subject control', anchors: { controllerOccurrences: ['high', 'low'], controlledPRO: 'pro' },
  values: { dependencyType: 'control rather than movement', reference: 'coreferential' } };
const stages = () => [stage(prior(), [structuredClone(control)]), stage(current(), [structuredClone(chain)])];
const controlFacet = ds => dispatchStageRelations(ds).at(-1).at(-1).facets.find(f => f.recipe.id === 'control.dependency');
const find = (forest, id) => forest.flatMap(n => [n, ...flatten(n.children ?? [])]).find(n => n.id === id);
const flatten = forest => forest.flatMap(n => [n, ...flatten(n.children ?? [])]);

test('an authored controller chain retains its earlier exact controller independent of array order', () => {
  for (const order of [['high', 'low'], ['low', 'high']]) {
    const ds = stages(); ds[1].relations[0].anchors.controllerOccurrences = order;
    const before = structuredClone(ds);
    const dispatch = dispatchStageRelations(ds)[1][0];
    const recovered = dispatch.facets.find(f => f.recipe.id === 'control.dependency');
    assert(recovered);
    assert.deepEqual(recovered.evidence.currentAnchors.controller, ['low']);
    assert.deepEqual(recovered.evidence.currentAnchors.controllee, ['pro']);
    assert(dispatch.facets.some(f => f.recipe.id === 'identity.occurrences'));
    const coverage = dispatch.evidenceCoverage.fields.find(f => f.key === 'controllerOccurrences');
    assert.deepEqual(coverage.recognizedBy.find(o => o.claim === 'control.dependency').itemIndices, [order.indexOf('low')]);
    assert.deepEqual(coverage.recognizedBy.find(o => o.claim === 'identity.occurrences').itemIndices, [0, 1]);
    const plan = compileRelationRenderPlan(ds);
    const paths = plan.frames[1].items.filter(i => i.pathStyle === 'control');
    assert.equal(paths.length, 1);
    assert.equal(paths[0].fromNodeId, 'low'); assert.equal(paths[0].toNodeId, 'pro');
    assert.deepEqual(planItemRelationRefs(paths[0]).map(r => [r.stageIndex, r.relationIndex]), [[0, 0], [1, 0]]);
    assert.deepEqual(ds, before);
  }
});

test('the saved Mia analysis gives stage 4 relation 13 the existing control connector', () => {
  const records = JSON.parse(fs.readFileSync(new URL('../fixtures/movement/restated-chains.json', import.meta.url)));
  const saved = records.find(r => r.name === 'raising-control-xbar-sol');
  const before = structuredClone(saved);
  const dispatch = dispatchStageRelations(saved.derivationStages)[3][12];
  const facet = dispatch.facets.find(f => f.recipe.id === 'control.dependency');
  assert(facet);
  assert.deepEqual(facet.evidence.currentAnchors.controller, ['miaLow']);
  assert.deepEqual(facet.evidence.currentAnchors.controllee, ['proLeave']);
  assert(dispatch.facets.some(f => f.recipe.id === 'identity.occurrences'));
  const paths = compileRelationRenderPlan(saved.derivationStages).frames[3].items.filter(i => i.pathStyle === 'control');
  assert.equal(paths.length, 1);
  assert.deepEqual(planItemRelationRefs(paths[0]).map(r => [r.stageIndex, r.relationIndex]), [[1, 4], [2, 4], [3, 12]]);
  assert.deepEqual(saved, before);
});

test('a chain restatement keeps the existing measured control path and coindices', () => {
  const plan = compileRelationRenderPlan(stages());
  const positions = { low: { x: 120, y: 200 }, pro: { x: 380, y: 310 }, high: { x: 0, y: 90 } };
  const paths = plan.frames.map(frame => ({ ...frame, items: frame.items.filter(i => i.pathStyle === 'control') }));
  const onlyPaths = { ...plan, frames: paths };
  const before = bindRelationPlanFrame(onlyPaths, 0, id => positions[id] ?? null);
  const after = bindRelationPlanFrame(onlyPaths, 1, id => positions[id] ?? null);
  assert.deepEqual(before.failed, []); assert.deepEqual(after.failed, []);
  assert.equal(after.primitives.length, 1);
  assert.deepEqual(after.primitives, before.primitives);
  assert.equal(after.primitives[0].shapeStyle, 'control');
  assert.equal(after.primitives[0].arrowhead, true);
  const indices = plan.frames.map(frame => frame.items.find(i => i.familyId === 'control.dependency' && i.kind === 'coindex'));
  assert.equal(indices[1].index, indices[0].index);
  assert.deepEqual(indices[1].nodeIds, ['low', 'pro']);
});

test('chains without a unique earlier control owner do not invent a connector', () => {
  const absent = stages(); absent[0].relations = [];
  assert.equal(controlFacet(absent), undefined);
  const competing = stages(); competing[0].workspaceForest = current();
  competing[0].relations.push({ ...control, anchors: { controller: 'high', controlledPRO: 'pro' } });
  assert.equal(controlFacet(competing), undefined);
  const later = stages(); later[0].relations = []; later[1].relations.push(control);
  assert(!dispatchStageRelations(later)[1][0].facets.some(f => f.recipe.id === 'control.dependency'));
});

test('unrelated, duplicate, missing or conflicting controller lists remain neutral', () => {
  const mutations = [
    ds => { find(ds[1].workspaceForest, 'high').lineageId = 'another-person'; },
    ds => { find(ds[1].workspaceForest, 'high').lineageId = ' person '; },
    ds => { delete find(ds[1].workspaceForest, 'high').lineageId; },
    ds => { ds[1].relations[0].anchors.controllerOccurrences = ['low', 'low']; },
    ds => { ds[1].relations[0].anchors.controllerOccurrences = ['low', 'missing']; },
    ds => { ds[1].relations[0].anchors.controllerChain = ['low', 'high']; },
    ds => { ds[1].relations[0].priorAnchors = { controller: 'other' }; },
    ds => { ds[1].relations[0].anchors.controlledPRO = ['pro', 'pro']; },
    ds => { ds[1].workspaceForest.push(structuredClone(find(ds[1].workspaceForest, 'low'))); }
  ];
  for (const mutate of mutations) { const ds = stages(); mutate(ds); assert.equal(controlFacet(ds), undefined); }
});

test('a controller occurrence cannot disappear, change lineage or change position and resume by name', () => {
  for (const mutate of [
    forest => { find(forest, 'vp').children = find(forest, 'vp').children.filter(n => n.id !== 'low'); },
    forest => { find(forest, 'low').lineageId = 'replacement'; },
    forest => { const children = find(forest, 'vp').children; [children[0], children[1]] = [children[1], children[0]]; },
    forest => { const vp = find(forest, 'vp'); const low = find(forest, 'low'); vp.children = vp.children.filter(n => n !== low); forest.push(low); }
  ]) {
    const ds = stages(), between = current(); mutate(between); ds.splice(1, 0, stage(between, []));
    assert.equal(controlFacet(ds), undefined);
  }
});

test('controllee gaps and replacements also invalidate earlier control ownership', () => {
  for (const mutate of [
    forest => { find(forest, 'cp').children = []; },
    forest => { find(forest, 'pro').lineageId = 'replacement'; }
  ]) {
    const ds = stages(), between = current(); mutate(between); ds.splice(1, 0, stage(between, []));
    assert.equal(controlFacet(ds), undefined);
  }
  const deniedOwner = stages(); deniedOwner[0].relations[0].relation = 'No subject control';
  assert.equal(controlFacet(deniedOwner), undefined);
  const shiftedControllee = stages();
  for (const entry of shiftedControllee) find(entry.workspaceForest, 'cp').children.push({ id: 'complement', label: 'VP' });
  find(shiftedControllee[1].workspaceForest, 'cp').children.reverse();
  assert.equal(controlFacet(shiftedControllee), undefined);
});

test('a proven movement transfers control ownership only to its exact lower witness', () => {
  const ds = stages(), forest = ds[1].workspaceForest;
  const high = find(forest, 'high'), low = find(forest, 'low');
  high.id = 'low'; low.id = 'trace'; low.label = 'NP[trace]';
  ds[1].relations = [
    { relation: 'A-movement', anchors: { source: 'trace', target: 'low' }, priorAnchors: { source: 'low' } },
    { ...chain, anchors: { controllerOccurrences: ['low', 'trace'], controlledPRO: 'pro' } }
  ];
  const facet = controlFacet(ds);
  assert(facet); assert.deepEqual(facet.evidence.currentAnchors.controller, ['trace']);
  const shiftedWitness = structuredClone(ds);
  const children = find(shiftedWitness[1].workspaceForest, 'vp').children;
  [children[0], children[1]] = [children[1], children[0]];
  assert.equal(controlFacet(shiftedWitness), undefined);
  ds[1].relations.shift();
  assert.equal(controlFacet(ds), undefined);
});

test('denied, uncertain and contradictory control claims cannot borrow a positive earlier connector', () => {
  for (const relation of ['No obligatory subject control', 'Possible subject control', 'Subject control not established', 'Failed control', 'Control denied', 'Ambiguous control']) {
    const ds = stages(); ds[1].relations[0].relation = relation;
    assert.equal(controlFacet(ds), undefined, relation);
  }
  for (const values of [{ outcome: 'blocked' }, { status: 'pending' }, { outcome: ['licensed', 'blocked'] },
    { dependencyType: 'movement rather than control' }]) {
    const ds = stages(); ds[1].relations[0].values = values;
    assert.equal(controlFacet(ds), undefined, JSON.stringify(values));
  }
});

test('explicit controllers keep their endpoints and malformed exact Control is not repaired', () => {
  const explicit = stages(); explicit[1].relations[0].anchors.controller = 'high';
  assert.deepEqual(controlFacet(explicit).evidence?.currentAnchors.controller
    ?? dispatchStageRelations(explicit)[1][0].evidence.currentAnchors.controller, ['high']);
  const malformed = stages(); malformed[1].relations[0].relation = 'Control';
  const dispatch = dispatchStageRelations(malformed)[1][0];
  assert.equal(dispatch.primaryClaim.tier, 3);
  assert(!dispatch.facets.some(f => f.recipe.id === 'control.dependency'));
});

const forest = [
  { id: 'cl', label: 'Cl⁰', word: 'le' },
  { id: 'dp', label: 'DP[dative]', children: [{ id: 'pro', label: 'pro', silent: true }] },
  { id: 'v', label: 'V', word: 'gave' }
];
const relation = { relation: 'dative clitic licensing',
  anchors: { clitic: 'cl', recipient: 'dp', predicate: 'v' },
  values: { features: 'third-person singular dative',
    status: 'The clitic licenses the silent recipient argument.' } };
const recover = (record = relation, workspace = forest) => recoverDeclarativeLicensing(
  buildTier2FacetEvidence({ relation: record, currentForest: workspace }));

test('explicit licensing preserves typed features and leaves the complete status neutral', () => {
  const before = structuredClone({ relation, forest });
  const scopes = recover();
  assert.equal(scopes.length, 1);
  const scope = scopes[0];
  assert.deepEqual(scope.evidence.currentAnchors, { 'feature.source': ['cl'], 'feature.target': ['dp'] });
  assert.deepEqual(scope.evidence.values, { 'feature.rows': ['third-person singular dative'] });
  assert.deepEqual(scope.origins, { anchors: { clitic: [0], recipient: [0] }, values: { features: [0] } });
  assert(!scope.evidence.authoredValues.some(entry => entry.key === 'status'));
  assert.deepEqual(evaluateTier2FacetRecipe(TIER2_FACET_RECIPE_BY_ID.get(scope.kind), scope.evidence).failures, []);
  assert.deepEqual({ relation, forest }, before);
});

test('licensing requires no particular relation name, language, node ID or endpoint role vocabulary', () => {
  const record = { relation: 'An authored dependency', anchors: { marker: 'x', dependent: 'y' },
    values: { features: 'plural', status: 'The marker licenses the dependent.' } };
  const scopes = recover(record, [{ id: 'x', label: 'X' }, { id: 'y', label: 'Y', word: 'word' }]);
  assert.equal(scopes.length, 1);
  assert.deepEqual(scopes[0].evidence.currentAnchors, { 'feature.source': ['x'], 'feature.target': ['y'] });
  assert.deepEqual(scopes[0].evidence.values, { 'feature.rows': ['plural'] });
  const caseRecord = { ...record, values: { case: 'dative', status: record.values.status } };
  assert.deepEqual(recover(caseRecord, [{ id: 'x', label: 'X' }, { id: 'y', label: 'Y' }])[0].evidence.values,
    { 'case.literal': ['dative'] });
});

test('negative, conditional, quoted, competing and contradictory licensing statements do not earn a scope', () => {
  for (const status of [
    'The clitic does not license the silent recipient argument.',
    'If the clitic licenses the silent recipient argument.',
    'The clitic may license the silent recipient argument.',
    'The clitic licenses the silent recipient argument unless agreement fails.',
    'The clitic licenses the silent recipient argument but the license fails.',
    'The clitic licenses the silent recipient argument and does not license it.',
    'The clitic licenses the silent recipient argument and this may be wrong.',
    'It is claimed that the clitic licenses the silent recipient argument.',
    '“The clitic licenses the silent recipient argument.”',
    'The clitic and predicate license the silent recipient argument.',
    'The unrelated head licenses the silent recipient argument.',
    'The clitic licenses the silent recipient argument. Actually, it does not.'
  ]) assert.deepEqual(recover({ ...relation, values: { ...relation.values, status } }), [], status);
  assert.deepEqual(recover({ ...relation, values: { status: relation.values.status } }), []);
  assert.deepEqual(recover({ ...relation, values: { ...relation.values, outcome: 'failed' } }), []);
  assert.deepEqual(recover({ ...relation, relation: 'Possible licensing' }), []);
  assert.deepEqual(recover({ ...relation, anchors: { ...relation.anchors, licensor: 'v' } }), []);
  assert.deepEqual(recover({ ...relation, anchors: { ...relation.anchors, goal: 'v' } }), []);
});

test('one additive property clause can share the exact source while all status text stays neutral', () => {
  for (const property of [
    'does not receive an additional theta role',
    'has a singular feature',
    'bears an independent property',
    'the clitic receives a morphological exponent',
    'the clitic does not have an independent feature'
  ]) {
    const status = `The clitic licenses the silent recipient argument and ${property}.`;
    const scopes = recover({ ...relation, values: { ...relation.values, status } });
    assert.equal(scopes.length, 1, status);
    assert.deepEqual(scopes[0].origins.values, { features: [0] });
    assert.equal(scopes[0].evidence.values['case.literal'], undefined);
  }
  for (const property of [
    'does not license it', 'the recipient licenses the clitic', 'the recipient has a feature',
    'it has a feature', 'they receive a feature', 'has its feature',
    'does not have a feature unless the recipient agrees', 'has a feature but the license fails',
    'has a feature and receives a role', 'has no licensing ability',
    'receives a blocked license', 'actually has a feature', 'does not receive a role if the dependency fails'
  ]) {
    const status = `The clitic licenses the silent recipient argument and ${property}.`;
    assert.deepEqual(recover({ ...relation, values: { ...relation.values, status } }), [], status);
  }
});

test('silent participant qualifications require authored silence throughout the exact uniquely resolved target', () => {
  for (const recipient of [
    { id: 'dp', label: 'DP' },
    { id: 'dp', label: 'DP', word: 'Ana' },
    { id: 'dp', label: 'DP', children: [{ id: 'one', label: 'D', silent: true }, { id: 'two', label: 'N', word: 'Ana' }] }
  ]) assert.deepEqual(recover(relation, [forest[0], recipient, forest[2]]), []);
  assert.equal(recover(relation, [forest[0], { id: 'dp', label: 'DP', silent: true }, forest[2]]).length, 1);
  assert.deepEqual(recover(relation, [...forest, { id: 'dp', label: 'DP', silent: true }]), []);
  assert.deepEqual(recover({ ...relation, anchors: { ...relation.anchors, 'silent recipient argument': 'v' } }), []);
  assert.deepEqual(recover({ ...relation, anchors: { ...relation.anchors, recipient: 'missing' } }), []);
});

describe('Phase edge evidence', () => {
  const lower = { id: 'low', label: 'DP', lineageId: 'argument', word: 'which' };
  const core = { id: 'core', label: 'v', children: [
    { id: 'phaseHead', label: 'v[transitive]', silent: true },
    { id: 'predicate', label: 'VP', children: [{ id: 'verb', label: 'V', word: 'read' }, lower] }
  ] };
  const priorForest = [core];
  const forest = [{ id: 'edgeProjection', label: 'v', children: [
    { ...lower, id: 'high' }, structuredClone(core)
  ] }];
  const relation = {
    relation: 'Internal Merge',
    anchors: { higherOccurrence: 'high', lowerOccurrence: 'low', phaseHead: 'phaseHead' },
    priorAnchors: { source: 'low' }, values: { landingSite: 'outer edge of transitive v' }
  };
  const dispatch = (record = relation, currentForest = forest) => dispatchRelationClaims({
    relation: record, currentForest, priorForest, stageIndex: 1, relationIndex: 0
  });
  const recipes = (record = relation, currentForest = forest) => dispatch(record, currentForest).claims
    .filter(claim => claim.tier === 2).map(claim => claim.facet.recipe.id);
  const plans = (record = relation, currentForest = forest) => compileRelationRenderPlan([
    { statement: '', stageRecord: '', relations: [], workspaceForest: priorForest },
    { statement: '', stageRecord: '', relations: [record], workspaceForest: currentForest }
  ]).frames[1].items;

  test('an explicit phase-edge landing retains its movement and exact outline ownership', () => {
    const original = structuredClone({ relation, forest });
    assert.deepEqual(recipes(), ['movement.path', 'phase.edge']);
    const claim = dispatch().claims.find(claim => claim.facet?.recipe.id === 'phase.edge');
    assert.deepEqual(claim.consumedEvidence.map(ref => [ref.field, ref.key, ref.itemIndices]), [
      ['anchors', 'higherOccurrence', [0]]
    ]);
    const residual = dispatch().claims.find(claim => claim.tier === 3);
    assert(residual.consumedEvidence.some(ref => ref.field === 'anchors' && ref.key === 'phaseHead'));
    assert(residual.consumedEvidence.some(ref => ref.field === 'values' && ref.key === 'landingSite'));
    const marks = plans().filter(item => item.kind === 'domain-mark');
    assert.equal(marks.length, 1);
    assert.equal(marks[0].rootNodeId, 'high');
    assert.deepEqual(marks[0].memberNodeIds, ['high']);
    assert.equal(marks[0].domainStyle, 'transfer-edge');
    assert.deepEqual({ relation, forest }, original);
    const contextual = { ...relation, anchors: { ...relation.anchors, accessibleSubject: 'low' } };
    assert.deepEqual(plans(contextual).filter(item => item.domainStyle === 'transfer-edge').map(item => item.rootNodeId), ['high']);
  });

  test('phase-edge meaning can be explicit in the operation or in its typed trigger', () => {
    for (const record of [
      { ...relation, relation: 'internalMergeToPhaseEdge', values: {} },
      { ...relation, relation: 'phase-edge-movement', values: {} },
      { ...relation, relation: 'Phase-edge Internal Merge', values: {} },
      { ...relation, relation: 'wh movement through the phase edge', values: {} },
      { ...relation, relation: 'Successive-cyclic Internal Merge', values: { trigger: 'v edge feature' } },
      { ...relation, anchors: { edgeOccurrence: 'high', source: 'low', phaseHead: 'phaseHead' }, values: { trigger: 'v-edge feature' } },
      { ...relation, values: { landingPosition: 'embedded little-v edge' } }
    ]) assert(recipes(record).includes('phase.edge'), JSON.stringify(record));
    const cForest = structuredClone(forest);
    cForest[0].label = 'CP'; cForest[0].children[1].label = 'C′';
    cForest[0].children[1].children[0].label = 'C';
    assert(recipes({ ...relation, values: { landingSite: 'embedded declarative C edge' } }, cForest).includes('phase.edge'));
  });

  test('new edge recovery does not infer phasehood, Transfer, or a whole-domain overlay', () => {
    for (const record of [
      { ...relation, anchors: { higherOccurrence: 'high', lowerOccurrence: 'low' } },
      { ...relation, values: {} },
      { ...relation, values: { locality: 'Reach the phase edge before transfer of the complement.' } },
      { ...relation, values: { landingSite: 'matrix T edge' } },
      { ...relation, values: { trigger: 'edge feature supporting later focus movement' } },
      { ...relation, relation: 'An inquiry about Internal Merge' }
    ]) assert(!recipes(record).includes('phase.edge'), JSON.stringify(record));
    assert(!recipes().some(recipe => ['phase.domain', 'transfer.domain', 'transfer.access'].includes(recipe)));
  });

  test('denied or provisional edge assertions cannot be painted as an established position', () => {
    for (const label of ['possible Internal Merge', 'failed Internal Merge', 'no Internal Merge',
      'Internal Merge to phase edge is pending', 'Internal Merge; phase edge not established'])
      assert(!recipes({ ...relation, relation: label }).includes('phase.edge'), label);
    for (const status of ['failed', 'blocked', 'pending', 'not established', 'could be reached'])
      assert(!recipes({ ...relation, values: { ...relation.values, status } }).includes('phase.edge'), status);
    assert(recipes({ ...relation, relation: 'Internal Merge; failed agreement' }).includes('phase.edge'));
  });

  test('an exact unique phase head and landing are required', () => {
    for (const anchors of [
      { ...relation.anchors, phaseHead: 'missing' },
      { ...relation.anchors, phaseHead: ['phaseHead', 'verb'] },
      { ...relation.anchors, higherOccurrence: ['high', 'low'] },
      { ...relation.anchors, higherOccurrence: 'missing' },
      { ...relation.anchors, 'phase head': 'verb' }
    ]) {
      assert(!recipes({ ...relation, anchors }).includes('phase.edge'), JSON.stringify(anchors));
    }
    const duplicate = structuredClone(forest); duplicate.push({ id: 'phaseHead', label: 'v' });
    assert(!recipes(relation, duplicate).includes('phase.edge'));
    for (const label of ['v′', 'vP', 'v+V']) {
      const changed = structuredClone(forest); changed[0].children[1].children[0].label = label;
      assert(!recipes(relation, changed).includes('phase.edge'), label);
    }
  });

  test('the landing must be attached along the named head projection, not elsewhere', () => {
    const wrongHead = { ...relation, anchors: { ...relation.anchors, phaseHead: 'verb' } };
    assert(!recipes(wrongHead).includes('phase.edge'));
    const interrupted = structuredClone(forest); interrupted[0].children[1].label = 'TP';
    assert(!recipes(relation, interrupted).includes('phase.edge'));
    const detached = [forest[0].children[0], forest[0].children[1]];
    assert(!recipes(relation, detached).includes('phase.edge'));
  });

  test('unrelated authored material remains neutral and exact malformed Tier 1 claims are not repaired', () => {
    const record = { ...relation, values: { ...relation.values, dependency: 'wh', future: 'Transfer later' } };
    const residual = dispatch(record).claims.find(claim => claim.tier === 3);
    assert(residual.consumedEvidence.some(ref => ref.field === 'values' && ref.key === 'future'));
    assert(residual.consumedEvidence.some(ref => ref.field === 'values' && ref.key === 'dependency'));
    assert(!recipes({ ...relation, relation: 'Phase' }).includes('phase.edge'));
    assert(recipes({ relation: 'edge accessibility', anchors: { phaseEdge: 'high' } }).includes('phase.edge'),
      'previously explicit phase-edge records still use their ordinary recipe');
  });

  test('an explicit Transfer composition continues to own its edge outline', () => {
    const record = { relation: 'Transferred domain and outside access',
      anchors: { phaseEdge: 'high', transferDomain: 'predicate', accessSource: 'outside', accessTarget: 'low' },
      values: { outcome: 'blocked' }
    };
    const current = [...forest, { id: 'outside', label: 'D', word: 'probe' }];
    const result = dispatch(record, current);
    assert(result.facets.some(facet => facet.recipe.id === 'transfer.domain'));
    assert(result.facets.some(facet => facet.recipe.id === 'transfer.access'));
    assert(!result.facets.some(facet => facet.recipe.id === 'phase.edge'));
    assert(result.diagnostics.some(diagnostic => diagnostic.collision === 'transfer-owns-edge'));
    assert.equal(plans(record, current).filter(item => item.kind === 'domain-mark'
      && item.domainStyle === 'transfer-edge' && item.rootNodeId === 'high').length, 1);
  });

  test('accessible participants alone do not assert a current phase edge', () => {
    for (const role of ['accessibleSubject', 'accessibleWhOccurrence', 'accessibleDPs']) {
      const record = { relation: 'subject-edge requirement',
        anchors: { [role]: 'low', requiringHead: 'phaseHead' },
        values: { requirement: 'place the subject at the edge of T' } };
      assert(!recipes(record).includes('phase.edge'), role);
      assert(!plans(record).some(item => item.kind === 'domain-mark'), role);
      const result = dispatch(record);
      assert.deepEqual(result.evidenceCoverage.fields.find(field => field.key === role).unrecoveredItemIndices, [0]);
      assert.deepEqual(result.primaryRelation, record);
    }
  });

  test('accessibility is located by the complete Transfer configuration, not an independent edge recipe', () => {
    const current = structuredClone(forest);
    current[0].children[1].children[0].label = 'v';
    const record = { relation: 'Unregistered transfer description', anchors: {
      phaseHead: 'phaseHead', transferredDomain: 'predicate', accessibleSubject: 'high'
    } };
    assert.deepEqual(recipes(record, current), ['transfer.domain']);
    const mixedForest = structuredClone(current);
    mixedForest[0].children.unshift({ id: 'anotherEdge', label: 'DP' });
    const mixed = { ...record, anchors: { ...record.anchors, phaseEdge: 'anotherEdge' } };
    assert.deepEqual(recipes(mixed, mixedForest), ['transfer.domain']);
    assert.deepEqual(plans(mixed, mixedForest).filter(item => item.domainStyle === 'transfer-edge')
      .map(item => item.rootNodeId).sort(), ['anotherEdge', 'high']);
    assert.equal(plans(record, current).filter(item => item.kind === 'domain-mark'
      && item.domainStyle === 'transfer-edge' && item.rootNodeId === 'high').length, 1);
    for (const anchors of [
      { ...record.anchors, transferredDomain: 'missing' },
      { ...record.anchors, accessibleSubject: 'low' },
      { ...record.anchors, phaseHead: 'verb' },
      { phaseHead: 'phaseHead', accessibleSubject: 'high' }
    ]) {
      assert(!recipes({ ...record, anchors }, current).includes('transfer.domain'));
      assert(!recipes({ ...record, anchors }, current).includes('phase.edge'));
      assert(!plans({ ...record, anchors }, current).some(item => item.domainStyle === 'transfer-edge'));
    }
  });

  test('an independent explicit edge survives beside unproven accessibility and malformed primary claims', () => {
    const record = { relation: 'Novel observation', anchors: { phaseEdge: 'high', accessibleSubject: 'low' } };
    assert.deepEqual(plans(record).filter(item => item.domainStyle === 'transfer-edge').map(item => item.rootNodeId), ['high']);
    const result = dispatch(record);
    assert.deepEqual(result.evidenceCoverage.fields.find(field => field.key === 'phaseEdge').unrecoveredItemIndices, []);
    assert.deepEqual(result.evidenceCoverage.fields.find(field => field.key === 'accessibleSubject').unrecoveredItemIndices, [0]);
    assert(recipes({ relation: 'Novel observation', anchors: { phaseHead: 'phaseHead', edge: 'high' } }).includes('phase.edge'));
    assert(!recipes({ relation: 'Phase', anchors: { accessibleSubject: 'high' } }).includes('phase.edge'));
    const sibling = { relation: 'Agree', anchors: { probe: 'verb', phaseEdge: 'high', accessibleSubject: 'low' }, values: { features: 'plural' } };
    assert.equal(dispatch(sibling).primaryClaim.tier, 3);
    assert(recipes(sibling).includes('phase.edge'));
    assert.deepEqual(plans(sibling).filter(item => item.domainStyle === 'transfer-edge').map(item => item.rootNodeId), ['high']);
  });

  test('Transfer owns an edge also recovered through a differently named movement landing', () => {
    const current = structuredClone(forest);
    current[0].children[1].children[0].label = 'v';
    current[0].children[1].children[1].children[1].id = 'newLow';
    const record = { ...relation, anchors: { ...relation.anchors, lowerOccurrence: 'newLow',
      accessibleSubject: 'high', transferredDomain: 'predicate' } };
    assert.deepEqual(recipes(record, current), ['movement.path', 'transfer.domain']);
    assert.deepEqual(plans(record, current).filter(item => item.domainStyle === 'transfer-edge').map(item => item.rootNodeId), ['high']);
  });
});
