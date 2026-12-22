import assert from 'node:assert/strict';
import fs from 'node:fs';
import test, { describe } from 'node:test';
import { dispatchRelationClaims } from '../replay/relations/tier2RelationDispatch.ts';
import { compileRelationRenderPlan } from '../replay/relations/renderPlanCompiler.ts';

const { cases } = JSON.parse(fs.readFileSync(new URL('../fixtures/replay-regressions/qualified-assignment-context.json', import.meta.url)));
const walk = forest => forest.flatMap(node => [node, ...walk(node.children ?? [])]);
const inspect = input => {
  const relation = input.stage.relations[input.relationIndex];
  const result = dispatchRelationClaims({ relation, currentForest: input.stage.workspaceForest, stageIndex: 0, relationIndex: 0 });
  return { result, families: result.facets.map(f => f.recipe.id), items: compileRelationRenderPlan([
    { ...input.stage, relations: [relation] }
  ]).frames[0].items };
};

for (const [index, source] of cases.entries()) {
  const family = source.expectedFamily;
  test(`${source.id}: recover ${family} from exact participants without changing the record`, () => {
    const original = structuredClone(source);
    const out = inspect(source);
    assert(out.families.includes(family));
    assert.deepEqual(source, original);
    if (index === 1) {
      const context = out.result.evidenceCoverage.fields.find(f => f.field === 'anchors' && f.key === 'verb');
      assert(!context.recognizedBy.some(c => c.claim === 'theta-grid'));
    }
    const changed = structuredClone(source);
    const remap = new Map(walk(changed.stage.workspaceForest).map(n => [n.id, `n-${n.id}`]));
    for (const n of walk(changed.stage.workspaceForest)) { n.id = remap.get(n.id); if (n.word) n.word = 'unrelated'; }
    const r = changed.stage.relations[changed.relationIndex];
    for (const [key, value] of Object.entries(r.anchors)) r.anchors[key] = Array.isArray(value) ? value.map(id => remap.get(id)) : remap.get(value);
    assert(inspect(changed).families.includes(family), 'no sentence or node-ID special case');
  });

  test(`${source.id}: incomplete or denied evidence cannot acquire ${family}`, () => {
    for (const mutate of [
      r => { r.relation = `Possible ${r.relation}`; },
      r => { r.values = { ...r.values, status: 'denied' }; },
      r => { const key = Object.keys(r.anchors).find(key => key !== 'adjunctionResult'); r.anchors[key] = 'missing'; }
    ]) {
      const changed = structuredClone(source); mutate(changed.stage.relations[changed.relationIndex]);
      assert(!inspect(changed).families.includes(family), String(mutate));
    }
  });
}

test('a complement needs its actual assigner as a sister and an explicit role literal', () => {
  for (const mutate of [
    (s, r) => { delete r.values.thetaRole; },
    (s, r) => { r.anchors.complement = 'subjectDP'; },
    (s, r) => { r.values.thetaRole = ['Theme', 'Agent']; },
    (s, r) => { r.anchors.verb = ['vBase', 'iTense']; }
  ]) {
    const changed = structuredClone(cases[0]); mutate(changed.stage, changed.stage.relations[changed.relationIndex]);
    assert(!inspect(changed).families.includes('theta-grid'), String(mutate));
  }
});

test('a different or competing lexical head cannot be dismissed as predicate context', () => {
  for (const mutate of [
    (s, r) => { r.anchors.verb = 'yesterdayAdv'; },
    (s, r) => { r.anchors.lexicalPredicate = 'vBase'; },
    (s, r) => { walk(s.workspaceForest).find(n => n.id === 'vPrime').children.push({ id: 'competingV', label: 'V', children: [] }); }
  ]) {
    const changed = structuredClone(cases[1]); mutate(changed.stage, changed.stage.relations[changed.relationIndex]);
    assert(!inspect(changed).families.includes('theta-grid'), String(mutate));
  }
});

test('a modified domain or clause must identify the actual adjacent attachment host', () => {
  for (const source of cases.filter(c => c.expectedFamily === 'pair-merge')) {
    const changed = structuredClone(source), r = changed.stage.relations[changed.relationIndex];
    const key = Object.keys(r.anchors).find(k => k.startsWith('modified'));
    r.anchors[key] = walk(changed.stage.workspaceForest).find(n => n.word)?.id;
    assert(!inspect(changed).families.includes('pair-merge'));
  }
});

const leaf = (id, label, extra = {}) => ({ id, label, word: id, ...extra });
const forest = [{ id: 'clause', label: 'TP', children: [
  { id: 'np', label: 'NP', children: [{ id: 'ap', label: 'AP', children: [leaf('adjective', 'A')] }, leaf('noun', 'N')] },
  leaf('subject', 'DP'), leaf('object', 'DP'), leaf('verb', 'V'), leaf('auxiliary', 'T'),
  leaf('negative', 'Neg'), leaf('tense', 'T[jussive]', { word: undefined, silent: true })
] }];
const plan = (relation, workspaceForest = forest) => compileRelationRenderPlan([
  { statement: 'Authored state', stageRecord: '', workspaceForest, relations: [relation] }
]).frames[0].items;
const has = (relation, predicate) => plan(relation).some(predicate);

test('qualified theta assignments retain source, recipient and exact role without treating recipient as a role literal', () => {
  for (const prefix of ['object', 'embedded subject', 'matrix subject', 'external']) {
    const relation = { relation: `${prefix} theta-role assignment`, anchors: { assigner: 'verb', recipient: 'object' }, values: { role: 'Theme' } };
    assert(has(relation, item => item.plaqueStyle === 'theta-grid' && item.thetaRoles.some(role => role.nodeId === 'object' && role.label === 'Theme')));
    for (const invalid of [
      { ...relation, relation: `possible ${relation.relation}` },
      { ...relation, anchors: { ...relation.anchors, predicate: 'auxiliary' } },
      { ...relation, anchors: { ...relation.anchors, recipient: 'missing' } }
    ]) assert(!has(invalid, item => item.plaqueStyle === 'theta-grid'));
  }
});

test('an explicit Case assigner can license its complement, but a contextual head cannot', () => {
  const relation = { relation: 'postpositional case assignment', anchors: { assigner: 'verb', complement: 'np' }, values: { case: 'genitive' } };
  assert(has(relation, item => item.pathStyle === 'case-assignment' && item.fromNodeId === 'verb' && item.toNodeId === 'np'));
  assert(!has({ ...relation, anchors: { head: 'verb', complement: 'np' } }, item => item.pathStyle === 'case-assignment'));
  assert(!has({ ...relation, anchors: { assigner: ['verb', 'auxiliary'], complement: 'np' } }, item => item.pathStyle === 'case-assignment'));
});

test('nominal Case concord uses the shared vine and does not imply Case assignment', () => {
  const relation = { relation: 'adjectival case concord', anchors: { adjective: 'adjective', nominalHead: 'noun' }, values: { case: 'genitive' } };
  assert(has(relation, item => item.linkStyle === 'feature-sharing' && item.label.includes('genitive')));
  assert(!has(relation, item => item.kind === 'directed-path'));
  for (const invalid of [
    { ...relation, relation: 'possible adjectival case concord' },
    { ...relation, anchors: { ...relation.anchors, nominalHead: 'verb' } },
    { ...relation, anchors: { ...relation.anchors, controller: 'subject' } }
  ]) assert(!has(invalid, item => item.linkStyle === 'feature-sharing'));
});

test('reflexive binding uses the existing connection without a made-up domain', () => {
  const relation = { relation: 'reflexive binding', anchors: { antecedent: 'subject', reflexive: 'object' } };
  assert(has(relation, item => item.familyId === 'binding.dependency' && item.kind === 'operator-variable-binding'));
  assert(!has(relation, item => item.domainStyle === 'binding'));
  assert(!has({ ...relation, values: { outcome: 'pending' } }, item => item.familyId === 'binding.dependency' && item.kind === 'operator-variable-binding'));
  assert(!has({ relation: 'topic association', anchors: { topic: 'subject', subject: 'object' } }, item => item.familyId === 'binding.dependency' && item.kind === 'operator-variable-binding'));
});

test('explicit reference can receive a display index without claiming copy identity or binding', () => {
  for (const relation of [
    { relation: 'relative antecedence', anchors: { antecedent: 'noun', relativePronoun: 'object' } },
    { relation: 'relative-operator and head-noun coindexation', anchors: { headNoun: 'noun', operator: 'object' } }
  ]) {
    const items = plan(relation), index = items.find(item => item.familyId === 'coreference.coindex');
    assert(index?.index);
    assert.deepEqual(new Set(index.nodeIds), new Set(['noun', 'object']));
    assert(!items.some(item => item.familyId === 'identity.occurrences' || item.familyId === 'binding.dependency' && item.kind === 'operator-variable-binding'));
    assert(!has({ ...relation, relation: `possible ${relation.relation}` }, item => item.familyId === 'coreference.coindex'));
  }
  const relation = { relation: 'relative-operator and head-noun coindexation', anchors: { headNoun: 'noun', operator: 'object' } };
  for (const label of ['NP, null relative operator', 'DP: relative operator', 'NP[relative]']) {
    const annotatedForest = structuredClone(forest);
    annotatedForest[0].children.find(node => node.id === 'object').label = label;
    assert(plan(relation, annotatedForest).some(item => item.familyId === 'coreference.coindex'));
  }
  for (const label of ['NP, V', 'NP or VP', 'VP, null relative operator']) {
    const ambiguousForest = structuredClone(forest);
    ambiguousForest[0].children.find(node => node.id === 'object').label = label;
    assert(!plan(relation, ambiguousForest).some(item => item.familyId === 'coreference.coindex'));
  }
});

test('form licensing needs an exact source label and independently authored target specification', () => {
  const relation = { relation: 'negative jussive licensing', anchors: { licensedTense: 'tense', negativeHead: 'negative' }, values: { licensedForm: 'jussive' } };
  assert(has(relation, item => item.pathStyle === 'case-agree' && item.fromNodeId === 'negative' && item.toNodeId === 'tense'));
  for (const invalid of [
    { ...relation, relation: 'possible negative jussive licensing' },
    { ...relation, anchors: { ...relation.anchors, licensedTense: 'auxiliary' } },
    { ...relation, anchors: { licensedTense: 'tense', otherHead: 'negative' } },
    { ...relation, values: { licensedForm: 'indicative' } }
  ]) assert(!has(invalid, item => item.pathStyle === 'case-agree'));
});

describe('Qualified native relation evidence', () => {
  const nominal = [{ id: 'dp', label: 'DP', children: [
    { id: 'd', label: 'D', word: 'a' }, { id: 'np', label: 'NP', children: [
      { id: 'ap', label: 'AP', children: [{ id: 'a', label: 'A', word: 'new' }] },
      { id: 'nb', label: 'N′', children: [{ id: 'n', label: 'N', word: 'book' }] }
    ] }
  ] }];
  const inspect = (relation, workspaceForest = nominal, realizations) => {
    const stage = { statement: '', stageRecord: '', workspaceForest, relations: [relation], ...(realizations ? { realizations } : {}) };
    const original = structuredClone(stage);
    const dispatch = dispatchRelationClaims({ relation, currentForest: workspaceForest, currentRealizations: realizations, stageIndex: 0, relationIndex: 0 });
    const items = compileRelationRenderPlan([stage]).frames[0].items;
    assert.deepEqual(stage, original);
    return { dispatch, items };
  };
  const recovered = (relation, family, forest) => inspect(relation, forest).items.filter(item => item.familyId === family);

  test('morphological and orthographic sequences belong to an exact contributor group with different token boundaries', () => {
    const forest = [{ id: 'word', label: 'V', children: [
      { id: 'root', label: 'V', word: 'read' }, { id: 'suffix', label: 'V', word: 'caus' }
    ] }];
    const relation = { relation: 'causative morphological realization', anchors: { root: 'root', suffix: 'suffix', wordDomain: 'word' },
      values: { morphologicalSequence: ['read', 'caus'], orthographicSequence: ['one', 'two', 'three'] } };
    const group = [{ nodeIds: ['root', 'suffix'], tokenIndices: [0, 1, 2] }];
    const plates = (r = relation, g = group, f = forest) => inspect(r, f, g).items.filter(item => item.plaqueStyle === 'realization');
    const plate = plates()[0];
    assert.deepEqual(new Set(plate.anchorNodeIds), new Set(['root', 'suffix']));
    assert.deepEqual(plate.rows.map(row => row.value), ['read', 'caus', 'one', 'two', 'three']);
    assert(!inspect(relation, forest, group).items.some(item => item.kind === 'rewrite'));
    for (const r of [
      { ...relation, relation: 'possible morphological realization' },
      { ...relation, values: { ...relation.values, orthographicSequence: ['one', 'two'] } },
      { ...relation, anchors: { ...relation.anchors, root: 'missing' } },
      { ...relation, anchors: { ...relation.anchors, wordDomain: 'suffix' } }
    ]) assert.equal(plates(r).length, 0, JSON.stringify(r));
    for (const g of [[], [{ nodeIds: ['root'], tokenIndices: [0, 1, 2] }],
      [{ nodeIds: ['root', 'root'], tokenIndices: [0, 1, 2] }]]) assert.equal(plates(relation, g).length, 0);
  });

  test('surface and unpronounced copies recover only their proved identity without another movement', () => {
    const forest = [{ id: 'high', label: 'D', lineageId: 'chain', word: 'it' },
      { id: 'low', label: 'D', lineageId: 'chain', word: 'it', silent: true }];
    const relation = { relation: 'copy pronunciation', anchors: { surfaceCopy: 'high', unpronouncedCopy: 'low' },
      values: { selection: 'the higher occurrence is retained' } };
    const { items, dispatch } = inspect(relation, forest);
    const identity = items.find(item => item.familyId === 'identity.occurrences');
    assert.deepEqual(new Set(identity.nodeIds), new Set(['high', 'low']));
    assert(!items.some(item => item.kind === 'directed-path'));
    assert.deepEqual(dispatch.evidenceCoverage.fields.find(field => field.key === 'selection').unrecoveredItemIndices, [0]);
    for (const f of [forest.map(node => ({ ...node, lineageId: undefined })),
      [forest[0], { ...forest[1], lineageId: 'other' }], [...forest, { ...forest[0] }]])
      assert.equal(recovered(relation, 'identity.occurrences', f).length, 0);
  });

  test('nominal concord can retain corroborating modification context without making it another feature bearer', () => {
    const relation = { relation: 'Nominal concord and adjectival modification',
      anchors: { adjective: 'a', determiner: 'd', modifiedProjection: 'np', modifierPhrase: 'ap', noun: 'n' },
      values: { features: ['masculine', 'singular', 'accusative'], modification: 'new modifies book' } };
    const { items, dispatch } = inspect(relation);
    const vine = items.find(item => item.linkStyle === 'feature-sharing');
    assert.deepEqual(new Set(vine.pairs.flatMap(pair => [pair.fromNodeId, pair.toNodeId])), new Set(['a', 'd', 'n']));
    assert(vine.label.includes('accusative'));
    for (const key of ['modifiedProjection', 'modifierPhrase', 'modification'])
      assert.deepEqual(dispatch.evidenceCoverage.fields.find(field => field.key === key).unrecoveredItemIndices, [0]);
    assert(!items.some(item => item.kind === 'directed-path'));
    for (const anchors of [
      { ...relation.anchors, modifiedProjection: 'nb' }, { ...relation.anchors, modifierPhrase: 'nb' },
      { ...relation.anchors, modifiedProjection: 'missing' }, { ...relation.anchors, controller: 'n' }
    ]) assert.equal(recovered({ ...relation, anchors }, 'feature-sharing.vines').length, 0);
  });

  test('modifier recovery uses the named sister projection and never substitutes a deep lexical head', () => {
    const relation = { relation: 'attributive modification',
      anchors: { modifiedProjection: 'nb', modifier: 'ap', nominalHead: 'n' }, values: { interpretation: 'a new book' } };
    const { items, dispatch } = inspect(relation);
    assert.deepEqual(items.find(item => item.linkStyle === 'pair-merge').pairs, [{ fromNodeId: 'ap', toNodeId: 'nb' }]);
    assert.deepEqual(dispatch.evidenceCoverage.fields.find(field => field.key === 'nominalHead').unrecoveredItemIndices, [0]);
    for (const invalid of [
      { ...relation, relation: 'possible attributive modification' },
      { ...relation, relation: 'PairMerge' },
      { ...relation, anchors: { ...relation.anchors, modifiedProjection: 'n' } },
      { ...relation, anchors: { ...relation.anchors, modifiedProjection: 'np' } },
      { ...relation, anchors: { ...relation.anchors, nominalHead: 'd' } },
      { ...relation, anchors: { ...relation.anchors, host: 'dp' } }
    ]) assert.equal(recovered(invalid, 'pair-merge.fork').length, 0, JSON.stringify(invalid));
    const relativeForest = [{ id: 'nr', label: 'N′', children: [
      { id: 'cp', label: 'CP' }, { id: 'head', label: 'N', word: 'book' }
    ] }];
    const relative = { relation: 'relative restriction of an external nominal head',
      anchors: { nominalHead: 'head', relativeModifier: 'cp' } };
    assert.equal(recovered(relative, 'pair-merge.fork', relativeForest).length, 1);
  });

  test('an asserted predicated property binds the exact subject and preserves the mediator as context', () => {
    const forest = [{ id: 'predp', label: 'PredP', children: [
      { id: 'subject', label: 'DP' }, { id: 'complement', label: 'PredP', children: [
        { id: 'pred', label: 'Pred' }, { id: 'property', label: 'DegP' }
      ] }
    ] }];
    const relation = { relation: 'subjectPredication', anchors: { predicationHead: 'pred', property: 'property', subject: 'subject' },
      values: { subjectRole: 'bearer of the height property' } };
    const { items, dispatch } = inspect(relation, forest);
    assert.deepEqual(items.find(item => item.familyId === 'predication.paths').pairs,
      [{ fromNodeId: 'subject', toNodeId: 'property' }]);
    assert(!items.some(item => item.familyId === 'theta.grid'));
    assert.deepEqual(dispatch.evidenceCoverage.fields.find(field => field.key === 'predicationHead').unrecoveredItemIndices, [0]);
    for (const invalid of [
      { ...relation, relation: 'property selection' }, { ...relation, relation: 'possible subject predication' },
      { ...relation, relation: 'Predication' }, { ...relation, values: { status: 'pending' } },
      { ...relation, anchors: { ...relation.anchors, predicate: 'pred' } },
      { ...relation, anchors: { ...relation.anchors, property: 'missing' } }
    ]) assert.equal(recovered(invalid, 'predication.paths', forest).length, 0, JSON.stringify(invalid));
  });

  test('an explicitly realized head owns PF rows while the containing head and lexical predicate remain context', () => {
    const forest = [{ id: 'complex', label: 'C', children: [
      { id: 'finite', label: 'T', word: 'does' }, { id: 'c', label: 'C', silent: true }
    ] }, { id: 'v', label: 'V', word: 'seem' }];
    const relation = { relation: 'do-support realization',
      anchors: { containingHead: 'complex', matrixLexicalVerb: 'v', realizedHead: 'finite' },
      values: { features: ['present', 'third-person singular'], matrixVerbForm: 'bare', surfaceForm: 'does' } };
    const { items, dispatch } = inspect(relation, forest);
    const plate = items.find(item => item.plaqueStyle === 'realization');
    assert.deepEqual(plate.anchorNodeIds, ['finite']);
    assert.deepEqual(plate.rows.map(row => row.value), ['present', 'third-person singular', 'does']);
    assert(!items.some(item => item.kind === 'rewrite' || item.kind === 'directed-path'));
    for (const key of ['containingHead', 'matrixLexicalVerb', 'matrixVerbForm'])
      assert.deepEqual(dispatch.evidenceCoverage.fields.find(field => field.key === key).unrecoveredItemIndices, [0]);
    for (const invalid of [
      { ...relation, relation: 'required realization' }, { ...relation, relation: 'A description' },
      { ...relation, relation: 'VocabularyInsertion' }, { ...relation, anchors: { ...relation.anchors, realizedHead: 'missing' } },
      { ...relation, anchors: { ...relation.anchors, realizedTerminal: 'v' } },
      { ...relation, anchors: { ...relation.anchors, realizedHead: ['finite', 'v'] } }
    ]) assert.equal(recovered(invalid, 'pf.realization', forest).length, 0, JSON.stringify(invalid));
  });
});

describe('Typed assignment recovery', () => {
  const forest = [{ id: 'voiceP', label: 'VoiceP', children: [
    { id: 'voice', label: 'Voice', word: 'di-' },
    { id: 'vp', label: 'VP', children: [
      { id: 'verb', label: 'V', word: 'give' }, { id: 'theme', label: 'DP', word: 'a book' },
      { id: 'pp', label: 'PP', children: [{ id: 'p', label: 'P', word: 'to' }, { id: 'goal', label: 'DP', word: 'Mia' }] }
    ] },
    { id: 'agent', label: 'DP', word: 'Nora' },
    { id: 'predicate', label: 'AP', children: [{ id: 'a', label: 'A', word: 'new' }] }
  ] }];
  const dispatch = (relation, currentForest = forest) => dispatchRelationClaims({ relation, currentForest, stageIndex: 0, relationIndex: 0 });
  const plan = relation => compileRelationRenderPlan([{ statement: '', stageRecord: '', workspaceForest: forest, relations: [relation] }]).frames[0].items;
  const grid = relation => plan(relation).find(item => item.plaqueStyle === 'theta-grid');
  const predication = relation => plan(relation).find(item => item.linkStyle === 'predication');
  const thetaRoles = relation => grid(relation)?.thetaRoles.map(({ nodeId, label }) => ({ nodeId, label }));

  test('one typed assignment keeps its role when a separate Case property is present', () => {
    const relation = { relation: 'object-role and Case assignment', anchors: { assigner: 'verb', recipient: 'theme' }, values: { case: 'accusative', role: 'theme' } };
    const original = structuredClone(relation);
    assert.deepEqual(thetaRoles(relation), [{ nodeId: 'theme', label: 'theme' }]);
    assert(plan(relation).some(item => item.pathStyle === 'case-assignment'));
    const claims = dispatch(relation).claims.filter(claim => claim.tier === 2);
    assert.equal(claims.filter(claim => claim.facet.recipe.id === 'theta-grid').length, 1);
    const theta = claims.find(claim => claim.facet.recipe.id === 'theta-grid');
    assert.deepEqual(theta.consumedEvidence.map(({ field, key }) => [field, key]).sort(), [
      ['anchors', 'assigner'], ['anchors', 'recipient'], ['values', 'role']
    ]);
    assert.deepEqual(relation, original);
  });

  test('a thematic source also assigns Case only when the compound claim explicitly asserts it', () => {
    for (const [label, role, target, caseValue, assignsCase] of [
      ['matrix theme-role and Case assignment', 'theme', 'theme', 'accusative', true],
      ['matrix goal-role assignment', 'goal', 'goal', 'dative', false]
    ]) {
      const relation = { relation: label, anchors: { verb: 'verb', [role]: target }, values: { role, case: caseValue } };
      assert.deepEqual(thetaRoles(relation), [{ nodeId: target, label: role }]);
      assert.equal(plan(relation).some(item => item.pathStyle === 'case-assignment'), assignsCase);
      const theta = dispatch(relation).claims.find(claim => claim.tier === 2 && claim.facet.recipe.id === 'theta-grid');
      assert(!theta.consumedEvidence.some(ref => ref.field === 'values' && ref.key === 'case'));
      assert(dispatch(relation).evidenceCoverage.fields.find(field => field.field === 'values' && field.key === 'case')?.recognizedBy.length);
    }
  });

  test('a typed thematic claim supports generic directions and an exact qualified predicate head', () => {
    for (const relation of [
      { relation: 'thematic-role assignment', anchors: { assigner: 'p', recipient: 'goal' }, values: { role: 'ground' } },
      { relation: 'agent-role assignment', anchors: { passiveHead: 'voice', agent: 'agent' }, values: { role: 'Agent' } },
      { relation: 'originator-role assignment', anchors: { verb: 'verb', originator: 'agent' }, values: { role: 'originator' } }
    ]) {
      const target = relation.anchors.recipient ?? relation.anchors.agent ?? relation.anchors.originator;
      assert.deepEqual(thetaRoles(relation), [{ nodeId: target, label: relation.values.role }], JSON.stringify(relation));
      assert.deepEqual(grid(relation).anchorNodeIds, [relation.anchors.assigner ?? relation.anchors.passiveHead ?? relation.anchors.verb]);
    }
  });

  test('typed thematic recovery rejects context, denied claims, competing endpoints and missing evidence', () => {
    const assignment = { relation: 'agent-role assignment', anchors: { passiveHead: 'voice', agent: 'agent' }, values: { role: 'Agent' } };
    for (const relation of [
      { relation: 'a contextual observation', anchors: { verb: 'verb', agent: 'agent' } },
      { ...assignment, relation: 'passive licensing' },
      { ...assignment, relation: 'failed agent-role assignment' },
      { ...assignment, relation: 'possible agent-role assignment' },
      { ...assignment, relation: 'agent-role assignment but no agent-role assignment' },
      { ...assignment, anchors: { contextualHead: 'voice', agent: 'agent' } },
      { ...assignment, anchors: { passiveHead: 'voice', predicate: 'verb', agent: 'agent' } },
      { ...assignment, anchors: { passiveHead: 'voice', agent: 'agent', theme: 'theme' } },
      { ...assignment, anchors: { passiveHead: 'voice', agent: 'missing' } },
      { ...assignment, values: { role: ['Agent', 'Theme'] } },
      { ...assignment, values: { role: 'Agent', outcome: 'failed' } }
    ]) assert(!grid(relation), JSON.stringify(relation));
    const crossWorkspace = [{ id: 'voice', label: 'Voice' }, { id: 'agent', label: 'DP' }];
    assert(!dispatch(assignment, crossWorkspace).facets.some(facet => facet.recipe.id === 'theta-grid'));
  });

  test('explicit predication binds the predicate to its named bearer without inventing a theta role', () => {
    for (const [label, field] of [['circumstantial predication', 'bearer'], ['predicative subject role', 'recipient']]) {
      const relation = { relation: label, anchors: { predicate: 'predicate', [field]: 'agent' } };
      const original = structuredClone(relation);
      const drawing = predication(relation);
      assert(drawing, label);
      assert.deepEqual(drawing.pairs, [{ fromNodeId: 'agent', toNodeId: 'predicate' }]);
      assert(!grid(relation));
      const claim = dispatch(relation).claims.find(claim => claim.tier === 2 && claim.facet.recipe.id === 'predication.dependency');
      assert.deepEqual(claim.consumedEvidence.map(({ field, key }) => [field, key]).sort(), [
        ['anchors', field], ['anchors', 'predicate']
      ].sort());
      assert.deepEqual(relation, original);
    }
  });

  test('a bearer alone, denied predication and competing bearers stay neutral', () => {
    const base = { relation: 'circumstantial predication', anchors: { predicate: 'predicate', bearer: 'agent' } };
    for (const relation of [
      { ...base, relation: 'a contextual observation' },
      { ...base, relation: 'no circumstantial predication' },
      { ...base, relation: 'possible predication' },
      { ...base, relation: 'circumstantial predication but no predication' },
      { ...base, values: { outcome: 'failed' } },
      { ...base, anchors: { ...base.anchors, recipient: 'theme' } },
      { ...base, anchors: { predicate: 'predicate', bearer: 'missing' } },
      { ...base, anchors: { predicate: 'predicate', bearer: 'predicate' } }
    ]) assert(!predication(relation), JSON.stringify(relation));
  });
});
