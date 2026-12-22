import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import { normalizeParseBundle } from '../server/babelParser/parseNormalization.js';
import { prepareReplay } from '../replay/prepareReplay.ts';
import { bindRelationPlanFrame } from '../replay/relations/geometryBinding.ts';
import { visiblePlanFrameItems } from '../replay/relations/relationFrame.ts';
import { dispatchRelationClaims } from '../replay/relations/tier2RelationDispatch.ts';
import fs from 'node:fs';
import { compileRelationRenderPlan } from '../replay/relations/renderPlanCompiler.ts';

const sentence = 'Mia bought and Leo read books';
const leaf = (id, label, word, tokenIndex) => ({ id, label, word, tokenIndex, children: [] });
const node = (id, label, children) => ({ id, label, children });
const forest = () => [node('coord', 'CoordP', [
  node('left-clause', 'TP', [leaf('mia', 'D', 'Mia', 0), node('left-predicate', 'VP', [leaf('bought', 'V', 'bought', 1)])]),
  node('coord-bar', 'Coord′', [leaf('and', 'Coord', 'and', 2), node('right-clause', 'TP', [
    leaf('leo', 'D', 'Leo', 3), node('right-predicate', 'VP', [leaf('read', 'V', 'read', 4),
      node('shared-object', 'DP', [leaf('books', 'N', 'books', 5)])])
  ])])
])];
const stage = (relation, workspaceForest = forest()) => ({ statement: 'The object is shared.',
  stageRecord: 'Both predicates share the final object.', relations: [relation], workspaceForest });
const allNodes = tree => [tree, ...(tree.children ?? []).flatMap(allNodes)];
const normalizedReplay = (relation, framework) => {
  const authored = { derivationStages: [stage(relation)] }, before = structuredClone(authored);
  const bundle = normalizeParseBundle(authored, framework, sentence, 'grok', true);
  assert.deepEqual(authored, before, 'normalization cannot rewrite the sharing analysis');
  const analysis = bundle.analyses[0];
  assert.deepEqual(analysis.derivationStages[0].relations, [relation]);
  const nodes = analysis.derivationStages[0].workspaceForest.flatMap(allNodes);
  assert.equal(nodes.length, new Set(nodes.map(n => n.id)).size);
  assert.equal(nodes.filter(n => n.id === 'shared-object').length, 1);
  const replay = prepareReplay({ sentence, inputTokens: bundle.inputTokens,
    derivationStages: analysis.derivationStages, includePlayback: true });
  return { replay, nodes };
};
const bound = ({ replay, nodes }) => {
  const positions = new Map(nodes.map((node, index) => [node.id, { x: index * 100, y: index * 40 }]));
  const result = bindRelationPlanFrame(replay.relationRenderPlan, 0, id => positions.get(id) ?? null);
  assert.deepEqual(result.failed, []);
  return result.primitives;
};

for (const framework of ['xbar', 'minimalism']) {
  test(`${framework}: public single-occurrence multidominance reaches the existing shared-branch primitive`, () => {
    const anchors = { parents: ['left-predicate', 'right-predicate'], shared: 'shared-object' };
    const curated = normalizedReplay({ relation: 'Multidominance', anchors }, framework);
    for (const name of ['An independently named relation', '共有関係']) {
      const recovered = normalizedReplay({ relation: name, anchors }, framework);
      const item = recovered.replay.relationRenderPlan.frames[0].items.find(i => i.kind === 'shared-node');
      assert(item && item.tier2FacetId === 'multidominance');
      assert.deepEqual(item.parentNodeIds, anchors.parents);
      assert.equal(item.sharedNodeId, anchors.shared);
      assert(!visiblePlanFrameItems(recovered.replay.relationRenderPlan, 0, new Set()).some(i => i.kind === 'shared-node'));
      assert(visiblePlanFrameItems(recovered.replay.relationRenderPlan, 0, new Set([0])).some(i => i.kind === 'shared-node'));
      assert.deepEqual(bound(recovered), bound(curated));
      assert.equal(bound(recovered).filter(p => p.type === 'shared-branch').length, 2);
    }
  });

  test(`${framework}: explicit argument sharing crosses domains without duplicating the shared occurrence`, () => {
    const curated = normalizedReplay({ relation: 'ArgumentSharing',
      anchors: { domains: ['left-predicate', 'right-predicate'], shared: 'shared-object' }, values: { role: 'OBJ' } }, framework);
    const recovered = normalizedReplay({ relation: 'An independently named relation',
      anchors: { predicateDomains: ['left-predicate', 'right-predicate'], sharedArgument: 'shared-object' }, values: { role: 'OBJ' } }, framework);
    const domains = recovered.replay.relationRenderPlan.frames[0].items.filter(i => i.domainStyle === 'argument-domain');
    assert.equal(domains.length, 2);
    assert(domains.every(i => i.tier2FacetId === 'argument-sharing' && i.sharedNodeId === 'shared-object'));
    assert.deepEqual(bound(recovered), bound(curated));
  });
}

test('identity, generic arguments and unresolved or self-referential groups do not establish sharing', () => {
  const workspaceForest = forest();
  const nodes = workspaceForest.flatMap(allNodes);
  nodes.find(n => n.id === 'mia').lineageId = 'same-object';
  nodes.find(n => n.id === 'shared-object').lineageId = 'same-object';
  const controls = [
    { parents: ['left-predicate', 'right-predicate'], occurrences: ['mia', 'shared-object'] },
    { predicateDomains: ['left-predicate', 'right-predicate'], argument: 'shared-object' },
    { parents: ['left-predicate', 'missing'], shared: 'shared-object' },
    { parents: ['left-predicate', 'shared-object'], shared: 'shared-object' },
    { predicateDomains: ['left-predicate', 'left-predicate'], sharedArgument: 'shared-object' },
    { predicateDomains: ['left-predicate', 'shared-object'], sharedArgument: 'shared-object' }
  ];
  for (const anchors of controls) {
    const relation = { relation: 'An open identity claim', anchors, values: { explanation: 'The object is shared.' } };
    const result = dispatchRelationClaims({ relation, currentForest: workspaceForest, stageIndex: 0, relationIndex: 0 });
    assert(!result.facets.some(f => ['multidominance', 'argument-sharing'].includes(f.recipe.id)));
    assert.deepEqual(relation.anchors, anchors);
  }
});

describe('Shared relation participants', () => {
  const saved = JSON.parse(fs.readFileSync(new URL('../fixtures/movement/saved-qualification.json', import.meta.url)));
  const forest = [{ id: 'root', label: 'XP', children: ['a', 'b', 'extra'].map(id => ({ id, label: 'D', word: id })) }];
  const stage = (relations, workspaceForest = forest) => ({ statement: 'State', stageRecord: 'The authored state.', relations, workspaceForest });
  const inspect = (relation, currentForest = forest, priorForest = []) => {
    const input = structuredClone(relation);
    const stages = [...(priorForest.length ? [stage([], priorForest)] : []), stage([relation], currentForest)];
    const dispatch = dispatchRelationClaims({ relation, currentForest, priorForest, stageIndex: stages.length - 1, relationIndex: 0 });
    const plan = compileRelationRenderPlan(stages);
    assert.deepEqual(relation, input);
    return { dispatch, items: plan.frames.at(-1).items };
  };
  const witnesses = item => item.drawing.marks.map(mark => mark.witness);

  for (const [name, stageIndex, relationIndex, expected] of [
    ['astra-xbar', 3, 1, ['complexC', 'tenseI']],
    ['fable-xbar', 4, 2, ['dp3', 'dp1', 'v1']]
  ]) {
    test(`${name}: recovered notation does not detach government participants`, () => {
      const record = saved.find(record => record.name === name);
      const current = record.derivationStages[stageIndex];
      const relation = current.relations[relationIndex];
      const result = inspect(relation, current.workspaceForest, record.derivationStages[stageIndex - 1].workspaceForest);
      const fallback = result.items.find(item => item.kind === 'fallback');
      assert.deepEqual(witnesses(fallback), expected);
      assert.deepEqual(result.dispatch.claims.find(claim => claim.tier === 3).contextAnchors, relation.anchors);
      assert.ok(result.items.some(item => item.kind !== 'fallback'));
      assert.ok(result.dispatch.evidenceCoverage.fields.some(field => field.field === 'anchors'
        && field.unrecoveredItemIndices.length), 'context is not counted as semantic recovery');
    });
  }

  for (const [name, anchors, values] of [
    ['Open binding claim', { binder: 'a', variable: 'b', unknownRole: 'extra' }],
    ['Open feature claim', { featureSource: 'a', valuedNode: 'b', unknownRole: 'extra' }, { feature: 'phi' }],
    ['Agree', { probe: 'a', goal: 'b', unknownRole: 'extra' }]
  ]) {
    test(`${name}: the residual keeps current context without changing the recovered claim`, () => {
      const relation = { relation: name, anchors, ...(values ? { values } : {}) };
      const full = inspect(relation);
      const { unknownRole, ...knownAnchors } = anchors;
      const known = inspect({ ...relation, anchors: knownAnchors });
      const fallback = full.items.find(item => item.kind === 'fallback');
      assert.deepEqual(witnesses(fallback), ['a', 'b', 'extra']);
      assert.deepEqual(full.dispatch.claims.filter(c => c.tier !== 3), known.dispatch.claims.filter(c => c.tier !== 3));
      assert.equal(full.dispatch.evidenceCoverage.fields.find(f => f.key === 'unknownRole').recognizedBy.length, 0);
      assert.equal(full.dispatch.primaryRelation.anchors.unknownRole ?? full.dispatch.residualRelation?.anchors.unknownRole, unknownRole);
    });
  }

  test('context preserves repeated entries and roles without changing leftover evidence', () => {
    const anchors = { binder: 'a', variable: 'b', additional: ['extra', 'extra'], anotherRole: 'a' };
    const result = inspect({ relation: 'Open binding', anchors });
    const residual = result.dispatch.claims.find(claim => claim.tier === 3);
    assert.deepEqual(residual.contextAnchors, anchors);
    assert.deepEqual(result.dispatch.primaryRelation.anchors, { additional: ['extra', 'extra'], anotherRole: 'a' });
    assert.deepEqual(residual.consumedEvidence, [{ field: 'anchors', key: 'additional' }, { field: 'anchors', key: 'anotherRole' }]);
  });

  test('a value-only remainder does not grow a duplicate participant connector', () => {
    const result = inspect({ relation: 'Open binding', anchors: { binder: 'a', variable: 'b' }, values: { qualification: 'Uninterpreted prose.' } });
    const residual = result.dispatch.claims.find(claim => claim.tier === 3);
    assert.ok(residual);
    assert.equal(residual.contextAnchors, undefined);
    assert.deepEqual(witnesses(result.items.find(item => item.kind === 'fallback')), []);
  });

  test('current context never borrows a recognized earlier-stage witness', () => {
    const relation = { relation: 'Agree', anchors: { probe: 'a', goal: 'b', unexplained: 'extra' }, priorAnchors: { probe: 'a' } };
    const result = inspect(relation, forest, forest);
    const fallback = result.items.find(item => item.kind === 'fallback');
    assert.deepEqual(witnesses(fallback), ['a', 'b', 'extra']);
    assert.equal(fallback.backward, false);
    assert.deepEqual(fallback.priorWitnessNodeIds, []);
    assert.equal(fallback.relationRef.priorAnchors, undefined);
  });

  test('shared context does not relax an incomplete exact Tier-1 claim', () => {
    const result = inspect({ relation: 'BlockedExtraction', anchors: { target: 'b', adjunctDomain: 'root', analysis: 'root' },
      values: { outcome: 'blocked', judgment: '*', label: 'extraction' } });
    assert.equal(result.dispatch.primaryClaim.tier, 3);
    assert.equal(result.dispatch.primaryClaim.reason, 'registered-signature-incomplete');
    assert.ok(!result.dispatch.claims.some(claim => claim.tier === 1));
    assert.ok(result.dispatch.claims.some(claim => claim.tier === 2));
  });

  test('restored context retains relation-only persistence and the authored badge number', () => {
    const relation = { relation: 'Open binding', anchors: { binder: 'a', variable: 'b', unknownRole: 'extra' } };
    const plan = compileRelationRenderPlan([stage([{ relation: 'Other claim', anchors: { witness: 'root' } }, relation]), stage([])]);
    const fallback = plan.frames[0].items.find(item => item.kind === 'fallback' && item.relationRef.relationIndex === 1);
    assert.deepEqual(witnesses(fallback), ['a', 'b', 'extra']);
    assert.ok(fallback.drawing.marks.every(mark => mark.instance === 2));
    assert.equal(fallback.persistence, 'relation-only');
    assert.ok(!plan.frames[1].items.some(item => item.kind === 'fallback'));
  });

  test('fallback identity distinguishes different shared participants with identical leftover fields', () => {
    const relation = { relation: 'Open binding', anchors: { binder: 'a', variable: 'b', unknownRole: 'extra' } };
    const first = inspect(relation).dispatch.primaryClaim;
    const second = inspect({ ...relation, anchors: { ...relation.anchors, binder: 'root' } }).dispatch.primaryClaim;
    assert.notEqual(first.canonicalClaimIdentity, second.canonicalClaimIdentity);
    assert.deepEqual(first.consumedEvidence, second.consumedEvidence);
  });
});
