import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import { normalizeParseBundle } from '../server/babelParser/parseNormalization.js';
import { buildTier2FacetEvidence } from '../replay/relations/relationEvidence.ts';
import { dispatchRelationClaims } from '../replay/relations/tier2RelationDispatch.ts';
import { compileRelationRenderPlan } from '../replay/relations/renderPlanCompiler.ts';
import { recoverPFRewrite } from '../replay/relations/pfRewrite.ts';
import { buildFacetFixture, buildPublicFacetFixture } from './helpers/tier2PublicFixtures.mjs';
import { TIER2_FACET_RECIPES } from '../replay/relations/tier2FacetRecipes.ts';

const leaf = (id, word) => ({ id, label: 'V', word, children: [] });
const forest = [{ id: 'root', label: 'XP', children: [leaf('input', 'go'), leaf('output', 'went'), leaf('subject', 'they')] }];
const relation = changes => ({ relation: 'An explicit realization mapping',
  anchors: { input: 'input', output: 'output' }, values: { input: 'go', output: 'went' }, ...changes });
const dispatch = (r, currentForest = forest, priorForest) => dispatchRelationClaims({
  relation: r, stageIndex: priorForest ? 1 : 0, relationIndex: 0, currentForest, priorForest });
const stage = (r, workspaceForest = forest) => ({ statement: 'The authored state.', stageRecord: 'The exact authored relation.',
  relations: [r], workspaceForest: structuredClone(workspaceForest) });
const compile = r => {
  const bundle = normalizeParseBundle({ derivationStages: [stage(r)] }, 'xbar', 'go went they', 'grok', true);
  return compileRelationRenderPlan(bundle.analyses[0].derivationStages).frames[0].items;
};
const rewrites = items => items.filter(item => item.tier2FacetId === 'pf.rewrite');

test('a recovered pair owns the exact original scalar fields and no synthesized mapping literal', () => {
  const r = relation();
  const before = structuredClone(r);
  const result = dispatch(r);
  assert.equal(result.facets.length, 1);
  const facet = result.facets[0];
  assert.equal(facet.recipe.id, 'pf.rewrite');
  assert.deepEqual(facet.evidence.authoredValues.map(entry => [entry.key, entry.items]), [
    ['input', ['go']], ['output', ['went']]
  ]);
  assert.deepEqual(facet.evaluation.consumedEvidence, [
    { field: 'anchors', key: 'input', itemIndices: [0] },
    { field: 'anchors', key: 'output', itemIndices: [0] },
    { field: 'values', key: 'input', itemIndices: [0] },
    { field: 'values', key: 'output', itemIndices: [0] }
  ]);
  const items = compile(r);
  assert.equal(items.length, 1);
  assert.deepEqual(items[0].rows, [{ label: 'go', value: 'went' }]);
  assert.deepEqual(items[0].anchorNodeIds, ['output']);
  assert.deepEqual(r, before);
});

test('same-name alias fields preserve literal forms independent of displayed terminal words', () => {
  const r = relation({ anchors: { underlyingForm: 'input', surfaceForm: 'output' },
    values: { underlyingForm: '√GO + T[past]', surfaceForm: '∅' } });
  const items = compile(r);
  assert.equal(rewrites(items).length, 1);
  assert.deepEqual(rewrites(items)[0].rows, [{ label: '√GO + T[past]', value: '∅' }]);
  assert.deepEqual(dispatch(r).facets[0].evaluation.consumedEvidence.map(ref => ref.key),
    ['underlyingForm', 'surfaceForm', 'underlyingForm', 'surfaceForm']);
});

test('a prior input is retained under its original prior-anchor field', () => {
  const r = relation({ anchors: { output: 'output' }, priorAnchors: { input: 'input' } });
  const current = [leaf('output', 'went')], prior = [leaf('input', 'go')];
  const facets = dispatch(r, current, prior).facets;
  assert.equal(facets.length, 1);
  assert(facets[0].evaluation.consumedEvidence.some(ref => ref.field === 'priorAnchors'
    && ref.key === 'input' && JSON.stringify(ref.itemIndices) === '[0]'));
  const items = compileRelationRenderPlan([stage({ relation: 'context', anchors: {} }, prior), stage(r, current)]).frames[1].items;
  assert.equal(rewrites(items).length, 1);
  assert.deepEqual(rewrites(items)[0].rows, [{ label: 'go', value: 'went' }]);
});

test('the exact corroborating row has one owner while an independent property and repeated text survive', () => {
  const r = relation({ anchors: { input: 'input', output: 'output', subject: 'subject' },
    values: { input: 'go', output: 'went', mapping: 'go -> went', subjectFeatures: 'plural', note: 'went' } });
  const items = compile(r);
  assert.equal(rewrites(items).length, 1);
  assert.deepEqual(items.filter(item => item.tier2FacetId === 'plaque.structured').map(item => [item.anchorNodeIds, item.rows]),
    [[['subject'], [{ label: 'subjectFeatures', value: 'plural' }]]]);
  assert.deepEqual(items.find(item => item.kind === 'fallback').relationRef.values, { note: 'went' });
  const owners = dispatch(r).facets.flatMap(facet => facet.evaluation.consumedEvidence
    .filter(ref => ref.field === 'values' && ref.key === 'mapping').map(() => facet.recipe.id));
  assert.deepEqual(owners, ['pf.rewrite']);
});

test('a generic PF plaque keeps only its independent rows when it shares the rewrite output host', () => {
  const r = relation({ anchors: { underlyingForm: 'input', surfaceForm: 'output' },
    values: { underlyingForm: 'go', surfaceForm: 'went', 'PF rows': ['audible', 'went'] } });
  const items = compile(r);
  assert.equal(rewrites(items).length, 1);
  const properties = items.filter(item => item.tier2FacetId === 'pf.structured');
  assert.equal(properties.length, 1);
  assert.deepEqual(properties[0].rows, [{ label: 'PF rows', value: 'audible' }, { label: 'PF rows', value: 'went' }]);
  assert.deepEqual(properties[0].anchorNodeIds, ['output']);
  const result = dispatch(r);
  assert.deepEqual(result.facets.filter(facet => facet.recipe.id === 'pf.structured')
    .flatMap(facet => facet.evaluation.consumedEvidence.filter(ref => ref.field === 'values')),
  [{ field: 'values', key: 'PF rows', itemIndices: [0, 1] }]);
});

test('contextual, denied, provisional and conflicting label clauses do not assert a PF mapping', () => {
  const names = ['Input and output context', 'A realization description', 'Possible realization mapping',
    'No realization mapping; an explicit realization mapping',
    'Not a realization mapping; an explicit realization mapping',
    'Not established realization mapping; an explicit realization mapping',
    'failed PF rewrite, but an explicit realization mapping',
    'An explicit realization mapping; realization mapping is pending'];
  for (const name of names) {
    const r = relation({ relation: name });
    const evidence = buildTier2FacetEvidence({ relation: r, currentForest: forest });
    assert.equal(recoverPFRewrite(evidence).length, 0, name);
    const items = compile(r);
    assert.equal(rewrites(items).length, 0, name);
    for (const [key, value] of Object.entries(r.values)) assert(items.some(item => item.relationRef.values?.[key] === value), name);
  }
  const independent = compile(relation({ relation: 'failed agreement; an explicit realization mapping' }));
  assert.equal(rewrites(independent).length, 1, 'an unrelated denied claim does not negate the mapping');
});

test('negative and unresolved statuses cannot produce a rewrite from either scalar or arrow rows', () => {
  for (const status of ['failed', 'blocked', 'pending', 'not established']) {
    for (const mapping of [undefined, 'go -> went']) {
      const r = relation({ values: { input: 'go', output: 'went', status, ...(mapping ? { mapping } : {}) } });
      const items = compile(r);
      assert.equal(rewrites(items).length, 0, JSON.stringify(r));
      assert(items.some(item => item.kind === 'fallback' && item.relationRef.values?.status === status));
    }
  }
});

test('a positive status qualifies one original mapping without becoming another drawn row', () => {
  for (const mapping of [undefined, 'go -> went']) {
    const r = relation({ values: { input: 'go', output: 'went', status: 'successful', ...(mapping ? { mapping } : {}) } });
    const items = compile(r);
    assert.equal(items.length, 1);
    assert.equal(rewrites(items).length, 1);
    assert.deepEqual(rewrites(items)[0].rows, [{ label: 'go', value: 'went' }]);
    assert.deepEqual(rewrites(items)[0].realizationRowKinds, ['rewrite']);
    assert(dispatch(r).facets[0].evaluation.consumedEvidence.some(ref => ref.field === 'values' && ref.key === 'status'));
  }
});

test('missing, mismatched or competing columns cannot be paired by position or spelling', () => {
  const variants = [
    { values: { source: 'go', output: 'went' } },
    { values: { input: ['go', 'go'], output: 'went' } },
    { values: { input: 'go', output: '' } },
    { anchors: { input: ['input', 'subject'], output: 'output' } },
    { anchors: { input: 'input', underlyingForm: 'subject', output: 'output' } },
    { anchors: { input: 'input', output: 'missing' } },
    { anchors: { input: 'input' } }
  ];
  for (const changes of variants) {
    const r = relation(changes);
    assert.equal(dispatch(r).facets.some(facet => facet.recipe.id === 'pf.rewrite'), false, JSON.stringify(changes));
  }
  assert.equal(dispatch(relation(), [...forest, leaf('input', 'go')]).facets.some(facet => facet.recipe.id === 'pf.rewrite'), false);
});

test('contradictory mapping rows remain neutral while independently matching rows retain their positions', () => {
  const r = relation({ values: { input: 'go', output: 'went', mapping: ['go -> went', 'walk -> walked', 'go -> went'] } });
  const result = dispatch(r);
  const rewrite = result.facets.find(facet => facet.recipe.id === 'pf.rewrite');
  assert.deepEqual(rewrite.evaluation.consumedEvidence.find(ref => ref.field === 'values' && ref.key === 'mapping').itemIndices, [0, 2]);
  assert.equal(rewrite.evidence.authoredValues.length, 1, 'the repeated row does not consume original scalar columns');
  const items = compile(r);
  assert.deepEqual(rewrites(items)[0].rows, [{ label: 'go', value: 'went' }, { label: 'go', value: 'went' }]);
  assert.deepEqual(items.find(item => item.kind === 'fallback').relationRef.values, { mapping: ['walk -> walked'] });
  const conflict = compile(relation({ values: { input: 'go', output: 'went', mapping: 'walk -> walked' } }));
  assert.equal(rewrites(conflict).length, 0);
  assert.deepEqual(conflict.find(item => item.kind === 'fallback').relationRef.values, { mapping: 'walk -> walked' });
});

test('an invalid mapping cannot masquerade as a same-name property or repair a malformed exact recipe', () => {
  const r = relation({ anchors: { input: 'input', output: 'output', mapping: 'subject' },
    values: { mapping: 'go -> went -> gone' } });
  const items = compile(r);
  assert.equal(items.some(item => item.kind === 'node-plaque'), false);
  assert.deepEqual(items.find(item => item.kind === 'fallback').relationRef.values, r.values);
  const native = relation({ relation: 'VocabularyInsertion' });
  assert.equal(dispatch(native).facets.some(facet => facet.recipe.id === 'pf.rewrite'), false);
});

const recipe = id => TIER2_FACET_RECIPES.find(recipe => recipe.id === id);
const siblings = ['movement.path', 'movement.carrier', 'binding.dependency', 'locality.boundary',
  'feature-sharing', 'agreement.cycle', 'feature.dependency', 'transfer.access', 'landing-candidates',
  'judgment.blocked', 'judgment.licensed', 'intervention', 'blocked-extraction', 'polarity.licensing'];
const negativeSiblings = ['locality.boundary', 'transfer.access', 'judgment.blocked', 'intervention', 'blocked-extraction'];
const fields = ['anchors', 'priorAnchors', 'values'];
const prefix = (fixture, prefix) => {
  const copy = structuredClone(fixture), visited = new WeakSet();
  const visit = node => {
    if (visited.has(node)) return;
    visited.add(node);
    node.id = prefix + node.id;
    if (node.lineageId) node.lineageId = prefix + node.lineageId;
    (node.children ?? []).forEach(visit);
  };
  copy.currentForest.forEach(visit);
  copy.priorForest.forEach(visit);
  for (const field of ['anchors', 'priorAnchors']) if (copy.relation[field]) {
    copy.relation[field] = Object.fromEntries(Object.entries(copy.relation[field]).map(([key, ids]) =>
      [key, Array.isArray(ids) ? ids.map(id => prefix + id) : prefix + ids]));
  }
  return copy;
};
const combine = (left, right) => ({
  relation: { relation: 'Two independent authored claims', ...Object.fromEntries(fields.map(field =>
    [field, { ...left.relation[field], ...right.relation[field] }]).filter(([, value]) => Object.keys(value).length > 0)) },
  currentForest: [...left.currentForest, ...right.currentForest],
  priorForest: [...left.priorForest, ...right.priorForest], activeLens: true, stageIndex: 1, relationIndex: 0
});

test('all fourteen outcome-bearing families compose with an independently authored PF rewrite', () => {
  for (const id of siblings) {
    const left = prefix(buildFacetFixture(recipe(id)), 'left:');
    const right = prefix(buildFacetFixture(recipe('pf.rewrite')), 'right:');
    for (const field of fields) assert.deepEqual(Object.keys(left.relation[field] ?? {})
      .filter(key => Object.hasOwn(right.relation[field] ?? {}, key)), [], `${id}: fixture fields must not collide`);
    const fixture = combine(left, right);
    const original = structuredClone(fixture);
    const result = dispatchRelationClaims(fixture);
    assert(result.facets.some(facet => facet.recipe.id === id), id);
    const rewrite = result.facets.find(facet => facet.recipe.id === 'pf.rewrite');
    assert(rewrite, `${id}: independent rewrite was suppressed`);
    assert(!rewrite.evaluation.consumedEvidence.some(ref => ref.field === 'values' && ref.key === 'outcome'), id);
    assert.deepEqual(fixture, original);
  }
});

for (const id of negativeSiblings) test(`public ${id} retains its blocked claim beside a complete native PF rewrite`, () => {
  const leftPublic = buildPublicFacetFixture(recipe(id)), rightPublic = buildPublicFacetFixture(recipe('pf.rewrite'));
  const left = prefix(leftPublic.fixture, 'left:'), right = prefix(rightPublic.fixture, 'right:');
  const fixture = combine(left, right);
  const stage = (workspaceForest, relations = []) => ({ statement: 'The authored claims hold.',
    stageRecord: 'Each claim names its own participants and literal content.', workspaceForest, relations });
  const prior = [...(left.priorForest.length ? left.priorForest : left.currentForest),
    ...(right.priorForest.length ? right.priorForest : right.currentForest)];
  const authored = { derivationStages: [stage(prior), stage(fixture.currentForest, [fixture.relation])] };
  const bundle = normalizeParseBundle(authored, 'xbar', `${leftPublic.sentence} ${rightPublic.sentence}`, 'grok', true);
  const items = compileRelationRenderPlan(bundle.analyses[0].derivationStages).frames[1].items;
  assert(items.some(item => item.tier2FacetId === id));
  const rewrite = items.filter(item => item.tier2FacetId === 'pf.rewrite');
  assert.equal(rewrite.length, 1);
  assert.deepEqual(rewrite[0].rows, [{ label: 'input 1', value: 'output 1' }]);
  assert.deepEqual(rewrite[0].realizationRowKinds, ['rewrite']);
  assert.deepEqual(rewrite[0].anchorNodeIds, right.relation.anchors['rewrite.output'] instanceof Array
    ? right.relation.anchors['rewrite.output'] : [right.relation.anchors['rewrite.output']]);
});

test('unassigned status remains literal while an explicitly denied mapping never borrows sibling success', () => {
  const currentForest = [{ id: 'r', label: 'XP', children: ['input', 'output', 'context'].map(id => ({ id, label: 'V', word: id, children: [] })) }];
  const input = { stageIndex: 0, relationIndex: 0, currentForest,
    relation: { relation: 'Two independent descriptions', anchors: { input: 'input', output: 'output', context: 'context' },
      values: { mapping: 'go -> went', status: 'pending' } } };
  const result = dispatchRelationClaims(input);
  assert(result.facets.some(facet => facet.recipe.id === 'pf.rewrite'));
  assert.equal(result.primaryRelation.values.status, 'pending');
  const denied = dispatchRelationClaims({ ...input, relation: { ...input.relation,
    relation: 'No PF rewrite; an independent successful claim', values: { ...input.relation.values, status: 'successful' } } });
  assert(!denied.facets.some(facet => facet.recipe.id === 'pf.rewrite'));
});

test('sole typed input/output roles bind a pending status even under an unfamiliar relation name', () => {
  const currentForest = [{ id: 'r', label: 'XP', children: ['input', 'output'].map(id => ({ id, label: 'V', word: id, children: [] })) }];
  for (const fields of [{ input: 'input', output: 'output' }, { underlyingForm: 'input', surfaceForm: 'output' }]) {
    const result = dispatchRelationClaims({ stageIndex: 0, relationIndex: 0, currentForest,
      relation: { relation: 'An unfamiliar description', anchors: fields, values: { mapping: 'go -> went', status: 'pending' } } });
    assert(!result.facets.some(facet => facet.recipe.id === 'pf.rewrite'));
    assert.equal(result.primaryRelation.values.status, 'pending');
  }
});

describe('Allomorphs', () => {
  const leaf = (id, word, extra = {}) => ({ id, label: 'V', word, children: [], ...extra });
  const stage = (workspaceForest, relations = []) => ({ statement: 'Authored state', stageRecord: '', workspaceForest, relations });
  const prior = [leaf('stem', '書く')], current = [leaf('stem', '書い')];
  const relation = changes => ({ relation: 'past-conditioned stem allomorphy',
    anchors: { stem: 'stem' }, priorAnchors: { lexicalForm: 'stem' },
    values: { lexicalCitationForm: '書く', surfaceStem: '書い', process: 'i-onbin before past た' }, ...changes });
  const inspect = (r = relation(), now = current, before = prior) => {
    const result = dispatchRelationClaims({ relation: r, currentForest: now, priorForest: before ?? undefined, stageIndex: 1, relationIndex: 0 });
    const items = compileRelationRenderPlan([stage(before ?? []), stage(now, [r])]).frames[1].items;
    return { result, items, rewrites: items.filter(item => item.tier2FacetId === 'pf.rewrite') };
  };

  test('exact authored citation and surface stem words recover the existing rewrite plate', () => {
    const r = relation(), original = structuredClone(r), { result, items, rewrites } = inspect(r);
    assert.equal(rewrites.length, 1);
    assert.deepEqual(rewrites[0].rows, [{ label: '書く', value: '書い' }]);
    assert.deepEqual(rewrites[0].realizationRowKinds, ['rewrite']);
    assert.deepEqual(rewrites[0].anchorNodeIds, ['stem']);
    const refs = result.facets.find(facet => facet.recipe.id === 'pf.rewrite').evaluation.consumedEvidence;
    assert.deepEqual(refs, [
      { field: 'priorAnchors', key: 'lexicalForm', itemIndices: [0] },
      { field: 'anchors', key: 'stem', itemIndices: [0] },
      { field: 'values', key: 'lexicalCitationForm', itemIndices: [0] },
      { field: 'values', key: 'surfaceStem', itemIndices: [0] }
    ]);
    assert.deepEqual(items.find(item => item.kind === 'fallback').relationRef.values, { process: 'i-onbin before past た' });
    assert(!items.some(item => item.tier2FacetId === 'pf.structured'));
    assert.deepEqual(r, original);
  });

  test('stem rewrite remains separate from an entire inflectional complex and its past allomorph', () => {
    const before = [{ id: 'complex', label: 'I⁰', children: [leaf('stem', '読む'), { id: 'past', label: 'I⁰[past]', children: [] }] }];
    const now = [{ id: 'complex', label: 'I⁰', children: [leaf('stem', '読ん'), { id: 'past', label: 'I⁰[past]', word: 'だ', children: [] }] }];
    const r = relation({ relation: 'past-tense morphological realization',
      anchors: { inflectionalDomain: 'complex', pastExponent: 'past', stem: 'stem' },
      priorAnchors: { abstractPast: 'past', inflectionalDomain: 'complex', lexicalVerb: 'stem' },
      values: { lexicalVerb: '読む', stemAllomorph: '読ん', pastAllomorph: 'だ', surfaceWord: '読んだ' } });
    const { items, rewrites } = inspect(r, now, before);
    assert.deepEqual(rewrites.map(item => item.rows), [[{ label: '読む', value: '読ん' }]]);
    assert.deepEqual(items.find(item => item.tier2FacetId === 'pf.structured').rows, [{ label: 'surfaceWord', value: '読んだ' }]);
    assert.equal(items.find(item => item.kind === 'fallback').relationRef.values.pastAllomorph, 'だ');
    assert(!items.some(item => item.tier2FacetId === 'pf.fission' || item.tier2FacetId === 'pf.correspondence'));
  });

  test('a containing PF host cannot duplicate the rewrite column, while independent whole-word rows survive', () => {
    const before = [{ id: 'complex', label: 'I⁰', children: [...prior, { id: 'past', label: 'I⁰[past]', word: 'た', children: [] }] }];
    const now = [{ id: 'complex', label: 'I⁰', children: [...current, { id: 'past', label: 'I⁰[past]', word: 'た', children: [] }] }];
    const r = relation({ anchors: { morphologicalDomain: 'complex', stem: 'stem' },
      values: { ...relation().values, surfaceWord: '書いた', 'PF rows': ['書い', 'independent authored row'] } });
    const { result, items, rewrites } = inspect(r, now, before);
    assert.equal(rewrites.length, 1);
    const plaque = items.find(item => item.tier2FacetId === 'pf.structured');
    assert.deepEqual(plaque.anchorNodeIds, ['complex']);
    assert.deepEqual(plaque.rows, [
      { label: 'surfaceWord', value: '書いた' }, { label: 'PF rows', value: '書い' }, { label: 'PF rows', value: 'independent authored row' }
    ]);
    assert.equal(result.facets.filter(facet => facet.evaluation.consumedEvidence.some(ref => ref.field === 'values' && ref.key === 'surfaceStem')).length, 1);
    const unrelated = { ...r, anchors: { surfaceForm: 'other', stem: 'stem' } };
    const other = { id: 'other', label: 'I⁰', children: [leaf('otherStem', 'other')] };
    const separate = inspect(unrelated, [...now, other], [...before, other]);
    assert(separate.items.some(item => item.tier2FacetId === 'pf.structured' && item.rows.some(row => row.label === 'surfaceStem')),
      'a different physical host is not swallowed by coincident literal spelling');
  });

  test('prior and current witnesses must resolve uniquely and actually change as declared', () => {
    for (const [now, before] of [
      [current, null], [current, []], [current, [leaf('stem', 'wrong')]],
      [[leaf('stem', 'wrong')], prior], [prior, prior],
      [[...current, leaf('stem', '書い')], prior], [current, [...prior, leaf('stem', '書く')]],
      [[{ ...current[0], children: [leaf('part', '書い')] }], prior],
      [[{ ...current[0], lineageId: 'new' }], [{ ...prior[0], lineageId: 'old' }]]
    ]) assert.equal(inspect(relation(), now, before).rewrites.length, 0);
    const changedId = relation({ anchors: { stem: 'raised' } });
    assert.equal(inspect(changedId, [leaf('raised', '書い')]).rewrites.length, 0);
    assert.equal(inspect(changedId, [leaf('raised', '書い', { lineageId: 'v' })], [leaf('stem', '書く', { lineageId: 'v' })]).rewrites.length, 1);
  });

  test('competing carriers, literal alternatives, absent columns and conflicting mappings stay literal', () => {
    for (const changes of [
      { anchors: { stem: ['stem', 'other'] } },
      { anchors: { stem: 'stem', lexicalVerb: 'other' } },
      { priorAnchors: { lexicalForm: 'stem', lexicalVerb: 'other' } },
      { priorAnchors: {} },
      { values: { lexicalCitationForm: ['書く', '書き'], surfaceStem: '書い' } },
      { values: { lexicalCitationForm: '書く', surfaceStem: '書い', stemAllomorph: '書き' } },
      { values: { lexicalCitationForm: '書く' } },
      { values: { lexicalCitationForm: '書く', surfaceStem: '書い', mapping: '書く -> 書き' } }
    ]) assert.equal(inspect(relation(changes)).rewrites.length, 0, JSON.stringify(changes));
  });

  test('token segmentation, joint realization and unasserted allomorphs are not a stem rewrite', () => {
    for (const name of ['orthographic input association', 'joint morphological realization',
      'Possible stem allomorphy', 'No stem allomorphy', 'whether stem allomorphy',
      'past-conditioned stem allomorphy is pending', 'stem allomorphy; failed stem allomorphy'])
      assert.equal(inspect(relation({ relation: name })).rewrites.length, 0, name);
    for (const outcome of ['pending', 'failed', 'hypothetical'])
      assert.equal(inspect(relation({ values: { ...relation().values, outcome } })).rewrites.length, 0, outcome);
    assert.equal(inspect(relation({ relation: 'failed agreement; past-conditioned stem allomorphy' })).rewrites.length, 1);
  });

  test('allomorph evidence cannot salvage malformed exact VocabularyInsertion', () => {
    const { result, rewrites } = inspect(relation({ relation: 'VocabularyInsertion' }));
    assert.equal(result.primaryClaim.tier, 3);
    assert.equal(rewrites.length, 0);
  });
});
