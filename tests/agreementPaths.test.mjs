import assert from 'node:assert/strict';
import fs, { readFileSync } from 'node:fs';
import test, { describe } from 'node:test';
import { compileRelationRenderPlan } from '../replay/relations/renderPlanCompiler.ts';
import { plaqueIdentity } from '../replay/relations/plaquePlacement.ts';
import { isPlanItemRevealed, planItemRelationRefs } from '../replay/relations/renderPlan.ts';
import { dispatchRelationClaims } from '../replay/relations/tier2RelationDispatch.ts';
import { buildTier2FacetEvidence } from '../replay/relations/relationEvidence.ts';
import { recoverFailedFeatureComparison } from '../replay/relations/qualifiedAgreement.ts';
import { visiblePlanFrameItems } from '../replay/relations/relationFrame.ts';
import { caseFeatureComposition, featurePlaqueAssignment } from '../replay/relations/featureComposition.ts';

// Structural Case is a reflex of Agree (Francis, 30 Oct 2026): an Agree that
// values its goal's Case shows it on its own probe→goal path, drawn as Case.
const forest = [{ id: 'tp', label: 'TP', children: [
  { id: 'goal', label: 'DP', lineageId: 'subject', word: 'children' },
  { id: 'tbar', label: "T'", children: [
    { id: 'probe', label: 'T', lineageId: 'tense' },
    { id: 'vp', label: 'vP', children: [{ id: 'v', label: 'v' }, { id: 'other', label: 'DP', word: 'books' }] }
  ] }
] }];
const stage = relations => ({ statement: 'Completed syntax.', stageRecord: 'The authored relations.',
  workspaceForest: structuredClone(forest), relations });
const items = relations => compileRelationRenderPlan([stage(relations)]).frames[0].items;
const casePaths = list => list.filter(item => item.kind === 'directed-path' && item.pathStyle === 'case-assignment');
const plaqueRows = (list, familyId) => list.filter(item => item.kind === 'node-plaque' && item.familyId === familyId)
  .flatMap(item => item.rows.map(row => `${row.label}: ${row.value}`));
const agree = (values, relation = 'Agree', anchors = { probe: 'probe', goal: 'goal' }) => ({ relation, anchors, values });

test('an exact Agree valuing its goal\'s Case draws that Case on its probe-goal path', () => {
  for (const relation of ['Agree', 'Feature Valuation']) for (const key of ['case', 'Case']) {
    const relations = [agree({ phi: '3pl', [key]: 'nominative' }, relation)];
    const before = structuredClone(relations), list = items(relations);
    const paths = casePaths(list);
    assert.equal(paths.length, 1, `${relation} ${key}`);
    assert.deepEqual([paths[0].fromNodeId, paths[0].toNodeId, paths[0].label], ['probe', 'goal', 'nominative']);
    assert.deepEqual(planItemRelationRefs(paths[0]).map(ref => [ref.stageIndex, ref.relationIndex]), [[0, 0]]);
    assert.equal(isPlanItemRevealed(paths[0], 0, new Set()), false);
    assert.equal(isPlanItemRevealed(paths[0], 0, new Set([0])), true);
    // The path replaces the plaque's Case row; the phi row stays on the probe.
    assert.deepEqual(plaqueRows(list, 'agree.plaque'), ['phi: 3pl']);
    assert.deepEqual(relations, before);
  }
  const caseOnly = items([agree({ case: 'nominative' })]);
  assert.equal(casePaths(caseOnly).length, 1);
  assert.equal(caseOnly.some(item => item.kind === 'node-plaque' || item.kind === 'node-badges'), false);
});

test('an exact Agree and the recovered agreement it restates draw the same Case path and rows', () => {
  const shape = list => ({
    paths: list.filter(item => item.kind === 'directed-path')
      .map(item => [item.pathStyle, item.fromNodeId, item.toNodeId, item.label ?? null, item.featureRow ?? null]).sort(),
    rows: list.filter(item => item.kind === 'node-plaque').map(item => [item.anchorNodeIds, item.rows])
  });
  const values = { number: 'plural', person: 'third', case: 'nominative' };
  const exact = items([agree(values)]), recovered = items([agree(values, 'An authored agreement')]);
  assert.equal(exact[0].tier2FacetId, undefined);
  assert(recovered.some(item => item.tier2FacetId));
  assert.equal(casePaths(recovered).length, 1);
  assert.deepEqual(shape(exact), shape(recovered));
});

test('an Agree without a Case value is unchanged', () => {
  const list = items([agree({ person: 'third', number: 'plural' })]);
  assert.equal(list.length, 1);
  assert.equal(list[0].kind, 'node-plaque');
  assert.equal(list[0].title, 'T probe');
  assert.deepEqual(plaqueRows(list, 'agree.plaque'), ['person: third', 'number: plural']);
  const bare = items([agree(undefined)]);
  assert.deepEqual(bare.map(item => [item.kind, item.badgeStyle]), [['node-badges', 'agreement-goal']]);
});

test('an Agree never draws a Case it does not establish for its one goal', () => {
  for (const relation of [
    agree({ phi: '3pl', case: 'unvalued' }),
    agree({ phi: '3pl', case: 'nominative', outcome: 'failed' }),
    agree({ phi: '3pl', probeCase: 'nominative' }),
    agree({ phi: '3pl', case: ['nominative', 'accusative'] }),
    agree({ phi: '3pl', case: 'nominative' }, 'Agree', { probe: 'probe', goal: ['goal', 'other'] }),
    agree({ phi: '3pl', case: 'nominative' }, 'Agree', { probe: 'probe', goal: 'missing' }),
    agree({ phi: '3pl', case: 'nominative' }, 'Agree', { probe: 'probe' })
  ]) {
    const list = items([relation]);
    assert.equal(casePaths(list).length, 0, JSON.stringify(relation));
    assert.equal(list.some(item => item.pathStyle === 'case-agree'), false, JSON.stringify(relation));
  }
});

test('a separately authored Case claim and an Agree carrying the same Case draw one path', () => {
  const companions = [
    { relation: 'CaseAssignment', anchors: { assigner: 'probe', bearer: 'goal' }, values: { feature: 'Case', value: 'nominative' } },
    { relation: 'An authored licensing', anchors: { licensor: 'probe', nominal: 'goal' }, values: { case: 'nominative' } },
    agree({ case: 'nominative', number: 'plural' }, 'An authored agreement')
  ];
  for (const companion of companions) for (const reverse of [false, true]) {
    const relations = [agree({ phi: '3pl', case: 'nominative' }), companion];
    if (reverse) relations.reverse();
    const list = items(relations), paths = casePaths(list);
    assert.equal(paths.length, 1, JSON.stringify({ companion: companion.relation, reverse }));
    assert.equal(paths[0].familyId === 'agree.plaque', false);
    assert.deepEqual([paths[0].fromNodeId, paths[0].toNodeId], ['probe', 'goal']);
    // The exact Agree keeps its Case row, as it did beside a Case claim before.
    assert(plaqueRows(list, 'agree.plaque').includes('case: nominative'));
    const identities = list.filter(item => item.kind === 'node-plaque' || item.pathStyle === 'case-assignment').map(plaqueIdentity);
    assert.equal(new Set(identities).size, identities.length);
  }
});

test('two exact Agree claims valuing one goal\'s Case in a stage draw one path', () => {
  const list = items([agree({ phi: '3pl', case: 'nominative' }), agree({ number: 'plural', case: 'nominative' })]);
  const paths = casePaths(list);
  assert.equal(paths.length, 1);
  assert.deepEqual(planItemRelationRefs(paths[0]).map(ref => ref.relationIndex), [0]);
  assert.deepEqual(plaqueRows(list, 'agree.plaque').sort(), ['case: nominative', 'number: plural', 'phi: 3pl']);
});

// Sol review of 927a9b5: Case-state notation (a label prefix, brackets, a u-prefixed
// feature name, an underscore, "?" or nothing) does not hide an unvalued Case.
const unvaluedCaseDrawsNothing = written => {
  const list = items([agree({ phi: '3pl', case: written })]);
  assert.equal(casePaths(list).length, 0, JSON.stringify(written));
  assert.equal(list.some(item => item.pathStyle === 'case-agree'), false, JSON.stringify(written));
  assert.deepEqual(plaqueRows(list, 'agree.plaque'), ['phi: 3pl', `case: ${written}`], JSON.stringify(written));
  // Recovered agreement reads Case state through the same check.
  assert.equal(casePaths(items([agree({ phi: '3pl', case: written }, 'An authored agreement')])).length, 0, JSON.stringify(written));
};

test('an Agree whose Case is written unvalued in feature notation draws no Case path and keeps its row', () => {
  for (const written of ['Case: unvalued', '[uCase: _]', '[uCase:]', 'uCase', '[uCase]', 'u-Case', '_', '?', 'Case: ?',
    'Case = _', '[Case: ?]', 'case: not yet valued', '   ',
    // Sol round 2: complete state expressions and dash or empty-set placeholders.
    'unvalued Case', 'Case value: unvalued', 'Case: -', '[Case: —]', 'Case: –', '[uCase: ∅]', '∅', 'Case (unvalued)',
    'uCase[ ]', 'Case: none', 'Case: pending', 'Case value is still unassigned', 'Case: undetermined', 'Case: not determined']) {
    unvaluedCaseDrawsNothing(written);
  }
});

// Sol round 3 and the lead's decision (30 Oct 2026): Babel does not parse prose. A Case
// value with any deny, withhold, pending or unvalued word, or a placeholder, anywhere
// in it draws no Case path, even beside a Case name. This includes prose such as
// "abstract object Case without overt accusative marking" (the Turkish fixture
// astra-turkish-relative-2, stage 2), whose object Case is in fact assigned.
test('a Case value with a state or denial word anywhere draws no Case path', () => {
  for (const written of ['Case: not nominative', 'nominative, unvalued', 'Case: nominative not assigned', 'nominative?',
    'abstract object Case without overt accusative marking', 'nominative, with no overt suffix', 'nominative (pending)']) {
    unvaluedCaseDrawsNothing(written);
  }
});

test('the negative Case values of saved analyses draw no Case path in either tier', () => {
  const { values } = JSON.parse(readFileSync(new URL('./data/negative-case-values.json', import.meta.url), 'utf8'));
  assert(values.length >= 20);
  for (const { value } of values) unvaluedCaseDrawsNothing(value);
});

test('an Agree whose Case is written valued in feature notation keeps that notation on its path', () => {
  for (const written of ['Case: nominative', '[uCase: NOM]', 'uCase = nom', 'NOM', 'valued Case: nominative', 'Case value: dative',
    'nominative-accusative', 'Case: nominative (assigned by T)']) {
    const paths = casePaths(items([agree({ phi: '3pl', case: written })]));
    assert.deepEqual(paths.map(path => [path.fromNodeId, path.toNodeId, path.label]), [['probe', 'goal', written]], written);
    assert.equal(casePaths(items([agree({ phi: '3pl', case: written }, 'An authored agreement')])).length, 1, written);
  }
});

// Codex review of 95d6fa5: a stage registers every Case path it derives before it
// composes agreement collections, so equivalent claims draw the same marks in any
// order and either tier.
test('a phi-only Agree beside an Agree valuing Case draws the same marks in either order and tier', () => {
  const shape = list => ({
    paths: list.filter(item => item.kind === 'directed-path')
      .map(item => JSON.stringify([item.pathStyle, item.fromNodeId, item.toNodeId, item.label ?? null, item.featureRow ?? null])).sort(),
    plaques: list.filter(item => item.kind === 'node-plaque' || item.kind === 'node-badges')
      .map(item => JSON.stringify([item.kind, item.anchorNodeIds ?? null, item.rows ?? null, Boolean(item.title)])).sort()
  });
  const phi = agree({ phi: '3pl' }), valued = agree({ case: 'nominative' });
  const shapes = [[phi, valued], [valued, phi], [phi, agree({ case: 'nominative' }, 'An authored agreement')]]
    .map(relations => shape(items(relations)));
  assert(shapes[0].paths.some(path => path.includes('"case-agree"')), JSON.stringify(shapes[0]));
  assert.deepEqual(shapes[1], shapes[0]);
  assert.deepEqual(shapes[2], shapes[0]);
});

const example = (label = 'AgrO⁰') => ({
  relation: { relation: 'object agreement', anchors: { agreementHead: 'host', controller: 'nominal' },
    values: { nounClass: 'opaque class', number: 'plural' } },
  forest: [{ id: 'root', label: 'XP', children: [
    { id: 'host', label, word: 'agreement' },
    { id: 'nominal', label: 'NP', children: [{ id: 'noun', label: 'N', word: 'books' }] }
  ] }]
});
const dispatch = ({relation, forest}) => dispatchRelationClaims({relation, currentForest: forest, stageIndex: 0, relationIndex: 0});
const dependencies = input => dispatch(input).claims.filter(claim => claim.tier === 2 && claim.facet.recipe.id === 'feature.dependency');
const plan = ({relation, forest}) => compileRelationRenderPlan([{statement: '', stageRecord: '', workspaceForest: forest, relations: [relation]}]).frames[0].items;

for (const label of ['AgrO⁰', 'AgrS°', 'AgrObj^0', 'AgrSubj0', 'AgrNumber', 'AgrO [class: 8]', 'AgrO: object agreement']) {
  test(`a qualified agreement head ${label} retains the exact controller and rows`, () => {
    const input = example(label), original = structuredClone(input);
    const claims = dependencies(input);
    assert.equal(claims.length, 1);
    assert.deepEqual(claims[0].facet.evidence.currentAnchors['feature.source'], ['host']);
    assert.deepEqual(claims[0].facet.evidence.currentAnchors['feature.target'], ['nominal']);
    assert.deepEqual(claims[0].consumedEvidence.filter(ref => ref.field === 'values').map(ref => ref.key).sort(), ['nounClass', 'number']);
    const paths = plan(input).filter(item => item.kind === 'directed-path');
    assert.equal(paths.length, 2);
    assert(paths.every(path => path.fromNodeId === 'host' && path.toNodeId === 'nominal'));
    assert.equal(new Set(paths.map(path => path.tier2ClaimIdentity)).size, 1);
    assert.deepEqual(paths.map(path => path.featureRow), [
      {label: 'nounClass', value: 'opaque class'}, {label: 'number', value: 'plural'}
    ]);
    assert.deepEqual(input, original);
  });
}

test('existing inflectional labels keep the same agreement claim', () => {
  for (const label of ['T⁰', 'I⁰', 'Infl', 'Agr', 'Agr_O']) assert.equal(dependencies(example(label)).length, 1, label);
});

for (const label of ['AgrOP', 'AgrSP', 'AgrO′', 'AgrS\'', 'AgrO+V', 'AgrO (projection)', 'Agriculture', 'N', 'V', 'NP', 'Unknown']) {
  test(`the head-family repair does not promote ${label}`, () => {
    assert.equal(dependencies(example(label)).length, 0);
  });
}

test('new agreement categories do not override ambiguity or unasserted claims', () => {
  const input = example();
  for (const mutate of [
    value => value.forest[0].children.push({id: 'host', label: 'AgrO'}),
    value => value.forest[0].children.push({id: 'nominal', label: 'NP'}),
    value => { value.relation.anchors.controller = 'missing'; },
    value => { value.relation.anchors.controller = ['nominal', 'noun']; },
    value => { value.relation.anchors.agreementHead = ['host', 'noun']; },
    value => { value.relation.anchors.goal = 'noun'; },
    value => { value.relation.anchors.mediator = 'noun'; },
    value => { value.relation.relation = 'possible object agreement'; },
    value => { value.relation.values = {}; }
  ]) {
    const changed = structuredClone(input); mutate(changed);
    assert.equal(dependencies(changed).length, 0, JSON.stringify(changed));
  }
});

test('the repair keeps occurrence IDs, relation wording and feature values open', () => {
  const input = example('AgrObject');
  input.forest[0].children[0].id = 'opaque-head'; input.forest[0].children[1].id = 'opaque-goal';
  input.relation.anchors = {controller: 'opaque-goal', agreementHead: 'opaque-head'};
  input.relation.relation = 'local nominal agreement';
  input.relation.values = {number: 'dual', nounClass: 'authored value'};
  assert.equal(dependencies(input).length, 1);
  const path = plan(input).find(item => item.kind === 'directed-path');
  assert.deepEqual([path.fromNodeId, path.toNodeId], ['opaque-head', 'opaque-goal']);
});

test('an incomplete exact Agree claim remains an exact-signature failure', () => {
  const input = example(); input.relation.relation = 'Agree';
  const result = dispatch(input);
  assert.equal(result.primaryClaim.tier, 3);
  assert.equal(result.primaryClaim.reason, 'registered-signature-incomplete');
  assert.equal(dependencies(input).length, 0);
});

describe('Contextual agreement hosts', () => {
  const forest = [{ id: 'clause', label: 'XP', children: [
    { id: 'nominal', label: 'NP', children: [{ id: 'noun', label: 'N', word: 'book' }] },
    { id: 'adjective', label: 'A', word: 'new' },
    { id: 'other', label: 'T', word: 'is' }
  ] }];
  const dispatch = relation => dispatchRelationClaims({ relation, currentForest: forest, stageIndex: 0, relationIndex: 0 });
  const dependencies = relation => dispatch(relation).claims.filter(claim => claim.tier === 2 && claim.facet.recipe.id === 'feature.dependency');
  const plan = relation => compileRelationRenderPlan([{ statement: '', stageRecord: '', workspaceForest: forest, relations: [relation] }]).frames[0].items;

  for (const [host, name, valueKey] of [['modifier', 'Attributive agreement', 'features'], ['predicate', 'Predicative agreement', 'sharedFeatures']]) {
    test(`explicit ${name} binds its exact controller and ${host}`, () => {
      const relation = { relation: name, anchors: { controller: 'noun', [host]: 'adjective' },
        values: { [valueKey]: ['Masculine', 'Singular', 'Indefinite', 'Accusative'], interpretation: 'Authored context' } };
      const original = structuredClone(relation);
      for (const anchors of [relation.anchors, Object.fromEntries(Object.entries(relation.anchors).reverse())]) {
        const input = { ...relation, anchors }, claims = dependencies(input);
        assert.equal(claims.length, 1);
        assert.deepEqual(dispatch(input).evidence.currentAnchors['feature.source'], ['adjective']);
        assert.deepEqual(dispatch(input).evidence.currentAnchors['feature.target'], ['noun']);
        const items = plan(input), paths = items.filter(item => item.kind === 'directed-path');
        assert.equal(paths.length, 4);
        assert(paths.every(item => item.fromNodeId === 'adjective' && item.toNodeId === 'noun'));
        assert.deepEqual(paths.map(item => item.featureRow.value), relation.values[valueKey]);
        assert(!items.some(item => item.pathStyle === 'case-assignment'), 'a Case-named feature is not a separate assignment');
        assert(dispatch(input).evidenceCoverage.fields.find(field => field.key === 'interpretation').unrecoveredItemIndices.length);
      }
      assert.deepEqual(relation, original);
    });

    test(`${name} never supplies missing values, chooses ambiguous endpoints, or repairs an exact claim`, () => {
      const relation = { relation: name, anchors: { controller: 'noun', [host]: 'adjective' }, values: { features: 'plural' } };
      for (const mutate of [
        r => { r.relation = 'A description'; },
        r => { r.relation = `possible ${name}`; },
        r => { r.values = {}; },
        r => { r.anchors.controller = 'missing'; },
        r => { r.anchors.controller = ['noun', 'nominal']; },
        r => { r.anchors[host] = ['adjective', 'other']; },
        r => { r.anchors[host] = 'noun'; },
        r => { r.anchors[host] = 'missing'; },
        r => { r.anchors[host === 'modifier' ? 'predicate' : 'modifier'] = 'other'; },
        r => { r.anchors.agreementMediator = 'other'; },
        r => { r.anchors.controllee = 'other'; },
        r => { r.anchors.probe = 'other'; },
        r => { r.relation = 'Agree'; }
      ]) {
        const changed = structuredClone(relation); mutate(changed);
        assert.equal(dependencies(changed).length, 0, JSON.stringify(changed));
      }
    });
  }

  test('an explicitly named target retains precedence over a descriptive predicate', () => {
    const relation = { relation: 'subject agreement', anchors: { controller: 'noun', target: 'other', predicate: 'adjective' }, values: { features: 'plural' } };
    assert.equal(dependencies(relation).length, 1);
    assert.deepEqual(dispatch(relation).evidence.currentAnchors['feature.source'], ['other']);
  });

  test('default agreement rows do not turn a contextual subject into their controller', () => {
    const relation = { relation: 'matrix finiteness and default agreement',
      anchors: { finiteHead: 'other', subject: 'nominal', lexicalVerb: 'adjective' },
      values: { agreement: 'default masculine singular', aspect: 'perfective' } };
    assert.equal(dependencies(relation).length, 0);
    assert(!plan(relation).some(item => item.kind === 'directed-path' && item.toNodeId === 'nominal'));
    assert(dispatch(relation).evidenceCoverage.fields.find(field => field.key === 'agreement').unrecoveredItemIndices.length,
      'default rows stay visible as authored evidence instead of claiming a controller');
    const explicit = { ...relation, anchors: { probe: 'other', goal: 'nominal' } };
    assert.equal(dependencies(explicit).length, 1, 'explicit authored probe and goal remain authoritative');
    const ordinary = { ...relation, values: { agreement: 'masculine singular', aspect: 'perfective' } };
    assert.equal(dependencies(ordinary).length, 1, 'ordinary finite-head/subject agreement remains supported');
  });
});

describe('Failed agreement comparison', () => {
  const fixture = JSON.parse(fs.readFileSync(new URL('../fixtures/replay-regressions/failed-agreement-holdout.json', import.meta.url)));
  const [nominal, finite] = fixture.cases;
  const recover = ({ relation, workspaceForest }) => recoverFailedFeatureComparison(buildTier2FacetEvidence({ relation, currentForest: workspaceForest }));
  const plan = ({ relation, workspaceForest }) => compileRelationRenderPlan([
    { statement: '', stageRecord: '', workspaceForest, relations: [relation] }
  ]).frames[0].items;
  const paths = record => plan(record).filter(item => item.kind === 'directed-path');
  const changed = (record, relation) => ({ ...record, relation: { ...record.relation, ...relation } });

  test('saved nominal conflict draws its failed comparison and preserves both authored feature values', () => {
    const before = structuredClone(nominal);
    const drawn = paths(nominal);
    assert.equal(drawn.length, 2);
    assert(drawn.every(item => item.fromNodeId === 'd0' && item.toNodeId === 'n0' && item.outcome === 'blocked'));
    assert.deepEqual(drawn.map(item => item.featureRow), [
      { label: 'demonstrativeNumber', value: 'plural' },
      { label: 'nominalNumber', value: 'singular' }
    ]);
    assert.deepEqual(nominal, before);
  });

  test('saved finite conflict draws probe and goal specifications as one failed dependency', () => {
    const before = structuredClone(finite);
    const drawn = paths(finite);
    assert.equal(drawn.length, 2);
    assert(drawn.every(item => item.fromNodeId === 'has' && item.toNodeId === 'dp0' && item.outcome === 'blocked'));
    assert.deepEqual(drawn.map(item => item.featureRow), [
      { label: 'probeSpecification', value: 'third-person singular' },
      { label: 'goalSpecification', value: 'third-person plural' }
    ]);
    const dispatch = dispatchRelationClaims({ relation: finite.relation, currentForest: finite.workspaceForest, stageIndex: 0, relationIndex: 0 });
    assert.equal(dispatch.claims.filter(claim => claim.tier === 2 && claim.facet.recipe.id === 'feature.dependency').length, 1);
    assert(!dispatch.claims.some(claim => claim.tier === 3));
    assert.deepEqual(finite, before);
  });

  test('comparison failure needs an asserted claim, not just differing values or a conditional status', () => {
    for (const relation of ['Finite agreement', 'Possible finite agreement conflict', 'No finite agreement conflict',
      'Finite agreement conflict if the probe is plural', 'Whether finite agreement conflict']) {
      assert.deepEqual(recover(changed(finite, { relation })), [], relation);
    }
    for (const status of ['successful', 'pending', 'not unlicensed', 'Agree can successfully license the supplied auxiliary form',
      'Agree cannot successfully license the supplied auxiliary form if the goal is plural',
      'Agree cannot fail', 'Agree cannot successfully license the supplied auxiliary form but agreement succeeds',
      'Agree does not always license the supplied auxiliary form', 'possible failure', ['failed', 'successful']]) {
      assert.deepEqual(recover(changed(finite, { values: { ...finite.relation.values, status } })), [], JSON.stringify(status));
    }
  });

  test('failed comparison never chooses between competing, missing or repeated participants and properties', () => {
    for (const relation of [
      { anchors: { ...finite.relation.anchors, probeHead: 'has' } },
      { anchors: { ...finite.relation.anchors, collector: 'd0' } },
      { anchors: { ...finite.relation.anchors, featureTarget: 'n0' } },
      { anchors: { ...finite.relation.anchors, probe: ['has', 'd0'] } },
      { anchors: { ...finite.relation.anchors, goal: 'has' } },
      { values: { ...finite.relation.values, probeFeatures: 'first-person plural' } },
      { values: { ...finite.relation.values, probeSpecification: '' } },
      { values: { ...finite.relation.values, probeSpecification: ['third-person singular', 'first-person plural'] } },
      { values: { probeSpecification: 'third-person singular', status: 'failed' } }
    ]) assert.deepEqual(recover(changed(finite, relation)), [], JSON.stringify(relation));
    assert.equal(paths(changed(finite, { anchors: { ...finite.relation.anchors, goal: 'missing' } }))
      .filter(item => item.outcome === 'blocked').length, 0);
  });

  test('participant specifications retain ownership under bounded negative comparison assertions', () => {
    for (const status of ['Agreement cannot match the nominal features', 'Concord cannot satisfy the number requirement']) {
      const record = changed(finite, { values: { ...finite.relation.values, status } });
      const [scope] = recover(record);
      assert(scope, status);
      assert.equal(scope.evidence.authoredValues.find(entry => entry.key === 'status').items[0], status);
      assert.deepEqual(scope.evidence.values.outcome, ['failed']);
      assert(paths(record).every(item => item.outcome === 'blocked'));
    }
  });

  test('independent sibling statuses cannot turn a local comparison failure into another outcome', () => {
    const relation = {
      ...finite.relation,
      relation: 'Finite agreement conflict; Case assignment',
      values: { ...finite.relation.values, status: 'successful', agreementStatus: 'failed' }
    };
    const scopes = recover(changed(finite, relation));
    assert.equal(scopes.length, 1);
    assert.deepEqual(scopes[0].origins.values.agreementStatus, [0]);
    assert.equal(scopes[0].origins.values.status, undefined);
  });
});

describe('Native Agree relations', () => {
  const forest = [{ id: 'root', label: 'TP', children: [
    { id: 'head', label: 'T', lineageId: 'tense' },
    { id: 'goal', label: 'DP', lineageId: 'subject', word: 'children' },
    { id: 'outer', label: 'P' }, { id: 'other', label: 'DP', lineageId: 'subject', word: 'children' }
  ] }];
  const stage = relations => ({ statement: 'Completed syntax.', stageRecord: 'The authored relations.', workspaceForest: structuredClone(forest), relations });
  const agree = { relation: 'Agree', anchors: { probe: 'head', goal: 'goal' }, values: { person: 'third', number: 'plural' } };
  const caseClaim = (association, exact) => {
    const assigner = association === 'bearer' ? 'outer' : 'head';
    const bearer = association === 'bearer' ? 'head' : 'goal';
    return exact
      ? { relation: 'CaseAssignment', anchors: { assigner, bearer }, values: { feature: 'Case', value: 'NOM' } }
      : { relation: 'An authored licensing', anchors: { licensor: assigner, nominal: bearer }, values: { case: 'NOM' } };
  };
  const compile = relations => compileRelationRenderPlan([stage(relations)]);
  const composition = items => caseFeatureComposition(items, items.findIndex(item => item.pathStyle === 'case-assignment'));
  const rowsOf = value => value.rows.map(({ label, value, ownerNodeId, sourceNodeId }) => ({ label, value, ownerNodeId, sourceNodeId }));
  const ownerCoordinates = item => planItemRelationRefs(item).map(ref => [ref.stageIndex, ref.relationIndex]);

  test('accepted native and open Agree share the same rows with native or recovered Case', () => {
    for (const association of ['bearer', 'pair']) for (const exactCase of [false, true]) for (const reverse of [false, true]) {
      const snapshots = [];
      for (const exactAgree of [false, true]) {
        const agreement = { ...agree, relation: exactAgree ? 'Agree' : 'An authored agreement' };
        const relations = [agreement, caseClaim(association, exactCase)];
        if (reverse) relations.reverse();
        const before = structuredClone(relations), plan = compile(relations), items = plan.frames[0].items;
        const shared = composition(items), agreementIndex = relations.indexOf(agreement), caseIndex = 1 - agreementIndex;
        assert.equal(shared.bundles.length, 1);
        assert.equal(shared.collections.length, 2);
        assert.equal(shared.rows.length, 3);
        assert.equal(featurePlaqueAssignment(items, shared.bundles[0].index), shared.assignmentIndex);
        for (const row of shared.rows) {
          const owner = row.label === 'Case' ? caseIndex : agreementIndex;
          assert(row.ownerIndices.every(index => ownerCoordinates(items[index]).every(([si, ri]) => si === 0 && ri === owner)));
          for (const step of [new Set(), new Set([0]), new Set([0, 1])]) {
            assert.equal(row.ownerIndices.some(index => isPlanItemRevealed(items[index], 0, step)), step.has(owner));
          }
        }
        snapshots.push({ rows: rowsOf(shared), paths: shared.collections.map(({ item }) => ({ from: item.fromNodeId, to: item.toNodeId, row: item.featureRow })) });
        assert.deepEqual(relations, before);
      }
      assert.deepEqual(snapshots[0], snapshots[1], JSON.stringify({ association, exactCase, reverse }));
    }
  });

  test('no Case, malformed Case and ambiguous Case keep ordinary native Agree separate', () => {
    const pair = caseClaim('pair', false), bearer = caseClaim('bearer', true);
    for (const companions of [
      [],
      [{ relation: 'CaseAssignment', anchors: { bearer: 'head' }, values: { case: 'NOM' } }],
      [pair, { ...pair, anchors: { licensor: 'outer', nominal: 'goal' } }],
      [bearer, { ...bearer, anchors: { assigner: 'other', bearer: 'head' } }],
      [{ ...pair, anchors: { licensor: 'head', nominal: 'other' } }]
    ]) {
      const plan = compile([agree, ...companions]), items = plan.frames[0].items;
      const plaque = items.find(item => item.familyId === 'agree.plaque' && item.kind === 'node-plaque');
      assert(plaque);
      assert.equal(plaque.title, 'T probe');
      assert.deepEqual(plaque.rows, [{ label: 'person', value: 'third' }, { label: 'number', value: 'plural' }]);
      assert.equal(items.some(item => item.pathStyle === 'case-agree'), false);
      assert.equal(featurePlaqueAssignment(items, items.indexOf(plaque)), undefined);
    }
  });

  test('competing same-bearer and same-pair associations do not choose a collection path', () => {
    const items = compile([agree, caseClaim('bearer', true), caseClaim('pair', false)]).frames[0].items;
    assert.equal(items.some(item => item.pathStyle === 'case-agree'), false);
    const plaque = items.find(item => item.familyId === 'agree.plaque' && item.kind === 'node-plaque');
    assert.deepEqual(plaque.rows, [{ label: 'person', value: 'third' }, { label: 'number', value: 'plural' }]);
    assert.deepEqual(plaque.relationRef.anchors, agree.anchors);
  });

  test('a malformed exact Agree cannot earn collectors from its Case companion', () => {
    for (const anchors of [{ probe: 'head' }, { probe: 'head', goal: ['goal', 'other'] }, { probe: 'head', goal: 'missing' }]) {
      const plan = compile([{ ...agree, anchors }, caseClaim('pair', false)]);
      assert.equal(plan.frames[0].items.some(item => item.pathStyle === 'case-agree'), false);
    }
  });

  test('only supported feature rows get collectors while extra authored values remain visible', () => {
    const relations = [{ ...agree, values: { person: 'third', number: 'plural', qualification: 'A model-authored qualification.' } }, caseClaim('pair', false)];
    const items = compile(relations).frames[0].items, shared = composition(items);
    assert.deepEqual(shared.collections.map(({ item }) => item.featureRow.label), ['person', 'number']);
    assert(shared.rows.some(row => row.label === 'qualification' && row.value === 'A model-authored qualification.'));
    assert.equal(shared.rows.find(row => row.label === 'qualification').sourceNodeId, undefined);
    assert.equal(shared.collections.length, 2);
  });

  test('different values and same-lineage goals remain separate owned collection rows', () => {
    const second = { ...agree, values: { number: 'singular' } };
    const distinctGoal = { ...agree, anchors: { probe: 'head', goal: 'other' } };
    const items = compile([agree, second, distinctGoal, caseClaim('bearer', true)]).frames[0].items;
    const shared = composition(items);
    assert.equal(shared.collections.length, 5);
    assert.equal(shared.rows.filter(row => row.label === 'number').length, 3);
    assert.deepEqual(new Set(shared.rows.filter(row => row.label === 'person').map(row => row.sourceNodeId)), new Set(['goal', 'other']));
    assert(shared.collections.every(({ item }) => planItemRelationRefs(item).length === 1));
  });

  test('repeated native agreement keeps one shared plaque and both relation moments after a label change', () => {
    const first = stage([agree, caseClaim('pair', false)]), second = stage([agree, caseClaim('pair', false)]);
    first.workspaceForest[0].children[0].label = 'T [EPP]';
    second.workspaceForest[0].children[0].label = 'T [EPP satisfied]';
    const plan = compileRelationRenderPlan([first, second]), items = plan.frames[1].items, shared = composition(items);
    assert.equal(shared.bundles.length, 1);
    assert.equal(shared.collections.length, 2);
    assert.deepEqual(ownerCoordinates(shared.bundles[0].item), [[0, 0], [1, 0]]);
    assert(shared.collections.every(({ item }) => JSON.stringify(ownerCoordinates(item)) === '[[0,0],[1,0]]'));
    assert.equal(visiblePlanFrameItems(plan, 0, new Set()).length, 0);
    assert.equal(visiblePlanFrameItems(plan, 0, new Set([0])).filter(item => item.pathStyle === 'case-agree').length, 2);
    assert.equal(visiblePlanFrameItems(plan, 0, new Set([0])).filter(item => item.pathStyle === 'case-assignment').length, 0);
  });

  test('native and open restatements share one collector per exact row without losing either moment', () => {
    for (const reverse of [false, true]) {
      const agreements = [agree, { ...agree, relation: 'An authored agreement' }];
      if (reverse) agreements.reverse();
      const plan = compile([...agreements, caseClaim('pair', false)]), items = plan.frames[0].items;
      const shared = composition(items);
      assert.equal(shared.collections.length, 2);
      assert.equal(shared.rows.length, 3);
      assert(shared.collections.every(({ item }) => JSON.stringify(ownerCoordinates(item)) === '[[0,0],[0,1]]'));
      for (const played of [new Set([0]), new Set([0, 1])]) {
        assert.equal(visiblePlanFrameItems(plan, 0, played).filter(item => item.pathStyle === 'case-agree').length, 2);
      }
      for (const row of shared.rows.filter(row => row.label !== 'Case')) {
        assert.deepEqual(new Set(row.ownerIndices.flatMap(index => ownerCoordinates(items[index]).map(ref => ref[1]))), new Set([0, 1]));
      }
    }
  });

  test('duplicate Case records do not block native collectors or split their ownership', () => {
    for (const exactCase of [false, true]) for (const association of ['pair', 'bearer']) {
      const licensing = caseClaim(association, exactCase);
      const plan = compile([agree, licensing, structuredClone(licensing)]), shared = composition(plan.frames[0].items);
      assert.equal(shared.collections.length, 2);
      assert.equal(shared.rows.length, 3);
      assert.deepEqual(ownerCoordinates(shared.assignment), [[0, 1], [0, 2]]);
      assert(shared.collections.every(({ item }) => JSON.stringify(ownerCoordinates(item)) === '[[0,0]]'));
    }
    for (const reverse of [false, true]) {
      const agreements = [agree, { ...agree, relation: 'An authored agreement' }];
      if (reverse) agreements.reverse();
      const licensing = caseClaim('pair', false);
      const plan = compileRelationRenderPlan(agreements.map(agreement => stage([agreement, licensing])));
      const shared = composition(plan.frames[1].items);
      assert.equal(shared.collections.length, 2);
      assert.equal(shared.rows.length, 3);
      assert(shared.collections.every(({ item }) => JSON.stringify(ownerCoordinates(item)) === '[[0,0],[1,0]]'));
      assert.deepEqual(ownerCoordinates(shared.assignment), [[0, 1], [1, 1]]);
    }
  });

  test('same endpoints with different Case claims remain ambiguous', () => {
    const licensing = caseClaim('pair', true);
    const items = compile([agree, licensing, { ...licensing, values: { feature: 'Case', value: 'ACC' } }]).frames[0].items;
    assert.equal(items.filter(item => item.pathStyle === 'case-assignment').length, 2);
    assert.equal(items.some(item => item.pathStyle === 'case-agree'), false);
  });

  test('collection sharing does not merge outcomes or changed occurrence lineages', () => {
    const changed = stage([{ ...agree, relation: 'An authored agreement' }, caseClaim('pair', false)]);
    changed.workspaceForest[0].children[1].lineageId = 'a-different-subject';
    const plan = compileRelationRenderPlan([stage([agree, caseClaim('pair', false)]), changed]);
    assert.equal(plan.frames[1].items.filter(item => item.pathStyle === 'case-agree').length, 4);
    const blocked = compile([agree, { ...agree, relation: 'An authored agreement', values: { ...agree.values, outcome: 'blocked' } }, caseClaim('pair', false)]);
    assert.equal(blocked.frames[0].items.filter(item => item.pathStyle === 'case-agree').length, 4);
    for (const key of ['outcome', 'status', 'judgment']) {
      const native = compile([agree, { ...agree, values: { ...agree.values, [key]: 'blocked' } }, caseClaim('pair', false)]);
      const collectors = native.frames[0].items.filter(item => item.pathStyle === 'case-agree');
      assert.equal(collectors.length, 4, key);
      assert(collectors.every(item => planItemRelationRefs(item).length === 1));
      assert(collectors.every(item => item.outcome === undefined), 'identity checks do not invent native outcome graphics');
    }
  });

  test('a later Case companion does not change an earlier standalone Agree frame', () => {
    const plan = compileRelationRenderPlan([stage([agree]), stage([agree, caseClaim('pair', false)])]);
    assert.equal(plan.frames[0].items.length, 1);
    assert.equal(plan.frames[0].items[0].title, 'T probe');
    const shared = composition(plan.frames[1].items);
    assert.equal(shared.bundles.length, 1);
    assert.equal(shared.collections.length, 2);
    assert.deepEqual(ownerCoordinates(shared.bundles[0].item), [[0, 0], [1, 0]]);
    assert.equal(visiblePlanFrameItems(plan, 1, new Set()).filter(item => item.pathStyle === 'case-agree').length, 0);
  });
});
