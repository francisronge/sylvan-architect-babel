import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import { dispatchStageRelations, dispatchRelationClaims } from '../replay/relations/tier2RelationDispatch.ts';
import { compileRelationRenderPlan } from '../replay/relations/renderPlanCompiler.ts';
import { planItemRelationRefs } from '../replay/relations/renderPlan.ts';
import { prepareReplay } from '../replay/prepareReplay.ts';
import { buildTier2FacetEvidence } from '../replay/relations/relationEvidence.ts';
import { recoverResultAssignments } from '../replay/relations/resultAssignments.ts';
import { evaluateTier2FacetRecipe } from '../replay/relations/tier2FacetEvaluation.ts';
import { TIER2_FACET_RECIPE_BY_ID } from '../replay/relations/tier2FacetRecipes.ts';
import { recoverQualifiedCaseAssignments } from '../replay/relations/qualifiedCaseAssignments.ts';

const n = (id, children = [], fields = {}) => ({ id, label: id, children, ...fields });
const before = [n('VP', [n('v', [], { label: 'V', word: 'read', lineageId: 'verb' }), n('object', [], { label: 'DP', word: 'books' })])];
const after = [n('IP', [n('complex', [n('raised', [], { label: 'V', word: 'read', lineageId: 'verb' }), n('tense', [], { label: 'I' })], { label: 'I' }),
  n('VP', [n('trace', [], { label: 'V', word: 'read', lineageId: 'verb', silent: true }), before[0].children[1]])])];
const stage = (workspaceForest, relations) => ({ workspaceForest, relations, statement: 'Authored state', stageRecord: 'The authored analysis.' });
const assignment = (role = 'Theme') => ({ relation: 'An open assignment', anchors: { predicate: 'v', argument: 'object' }, values: { thetaRole: role } });
const movement = { relation: 'An open movement', anchors: { source: 'trace', raisedHead: 'raised', trace: 'trace' }, priorAnchors: { source: 'v' } };
const restatement = { relation: 'An open restatement', anchors: { chain: ['raised', 'trace'], argument: 'object' }, values: { thetaRole: 'Theme' } };
const continued = stages => dispatchStageRelations(stages).at(-1).at(-1).facets
  .filter(f => f.evidence && ['theta-grid', 'feature.dependency'].includes(f.recipe.id));

test('an explicit earlier assignment follows the proven lower occurrence, independent of list order and pronunciation', () => {
  for (const chain of [['raised', 'trace'], ['trace', 'raised']]) for (const pronounced of [false, true]) {
    const forest = structuredClone(after);
    forest[0].children[1].children[0].silent = !pronounced;
    const stages = [stage(before, [assignment()]), stage(forest, [movement, { ...restatement, anchors: { ...restatement.anchors, chain } }])];
    const original = structuredClone(stages);
    const facets = continued(stages);
    assert.equal(facets.length, 1);
    assert.deepEqual(facets[0].evidence.currentAnchors, { predicate: ['trace'], 'theta.arguments': ['object'] });
    assert.deepEqual(facets[0].evaluation.consumedEvidence.find(ref => ref.key === 'chain').itemIndices, [chain.indexOf('trace')]);
    const d = dispatchStageRelations(stages)[1][1];
    assert.deepEqual(d.evidenceCoverage.fields.find(f => f.key === 'chain').unrecoveredItemIndices, []);
    assert.deepEqual(d.facets.find(f => f.recipe.id === 'identity.occurrences').evidence.currentAnchors.occurrences, chain);
    const grid = compileRelationRenderPlan(stages).frames[1].items.find(item => item.plaqueStyle === 'theta-grid' && planItemRelationRefs(item).some(ref => ref.stageIndex === 1));
    assert.deepEqual(grid.anchorNodeIds, ['trace']);
    assert.deepEqual(grid.thetaRoles.map(({ nodeId, label }) => ({ nodeId, label })), [{ nodeId: 'object', label: 'Theme' }]);
    assert.deepEqual(stages, original);
  }
});

test('history does not supply unproved identity, changed values, future evidence or a malformed exact claim', () => {
  const wrongLineage = structuredClone(after);
  wrongLineage[0].children[1].children[0].lineageId = 'different';
  for (const stages of [
    [stage(before, []), stage(after, [movement, restatement])],
    [stage(before, [assignment()]), stage(after, [restatement])],
    [stage(before, [assignment('Agent')]), stage(after, [movement, restatement])],
    [stage(before, [assignment()]), stage(wrongLineage, [movement, restatement])],
    [stage(before, [assignment()]), stage(after, [restatement, movement])],
    [stage(before, [assignment()]), stage(after, [movement, { ...restatement, relation: 'ThetaAssignment' }])]
  ]) assert.equal(continued(stages).length, 0, JSON.stringify(stages));
});

test('several explicit restatements stay simultaneous and retain original value ownership', () => {
  const forest = [n('root', [n('a'), n('b'), n('c'), n('d')])];
  const assignments = [
    { relation: 'First', anchors: { predicate: 'a', argument: 'b' }, values: { thetaRole: 'Agent' } },
    { relation: 'Second', anchors: { predicate: 'c', argument: 'd' }, values: { thetaRole: 'Theme' } }
  ];
  const summary = { relation: 'Together', anchors: { sources: ['c', 'a'], participants: ['b', 'd'] }, values: { participants: ['Agent', 'Theme'] } };
  const stages = [stage(forest, assignments), stage(forest, [summary])];
  const facets = continued(stages);
  assert.equal(facets.length, 2);
  assert.equal(new Set(facets.map(facet => facet.facetIdentity)).size, 2);
  assert.deepEqual(facets.map(f => f.evidence.currentAnchors), [
    { predicate: ['a'], 'theta.arguments': ['b'] }, { predicate: ['c'], 'theta.arguments': ['d'] }
  ]);
  const plan = compileRelationRenderPlan(stages);
  const grids = plan.frames[1].items.filter(item => item.plaqueStyle === 'theta-grid' && planItemRelationRefs(item).some(ref => ref.stageIndex === 1));
  assert.equal(grids.length, 2);
  assert(grids.every(item => planItemRelationRefs(item).some(ref => ref.stageIndex === 1 && ref.relationIndex === 0)));
  const moments = prepareReplay({ derivationStages: stages, sentence: '', includePlayback: true }).playbackSteps
    .filter(step => step.replayFrameIndex === 1 && step.replayKind === 'relation');
  assert.equal(moments.length, 1);
  const noHistory = [stage(forest, []), stage(forest, [summary])];
  assert.equal(continued(noHistory).length, 0, 'equal-length arrays do not prove assignments');
  const ambiguous = [stage(forest, [...assignments, { relation: 'Competing source', anchors: { predicate: 'c', argument: 'b' }, values: { thetaRole: 'Agent' } }]), stage(forest, [summary])];
  assert.equal(continued(ambiguous).length, 1, 'only the independently unambiguous Theme claim survives');
});

test('an unchanged assignment reuses its earlier exact drawing across tiers, with both relation owners', () => {
  const first = { relation: 'ThetaAssignment', anchors: { predicate: 'v', Theme: 'object' } };
  const later = { relation: 'Restatement', anchors: { verbalChain: 'v', thetaPosition: 'object' }, values: { thetaPosition: 'Theme' } };
  const stages = [stage(before, [first]), stage(before, [later])];
  assert.equal(dispatchStageRelations(stages)[0][0].primaryClaim.tier, 1);
  assert.equal(continued(stages).length, 1);
  const plan = compileRelationRenderPlan(stages);
  const grids = plan.frames[1].items.filter(item => item.plaqueStyle === 'theta-grid');
  assert.equal(grids.length, 1);
  assert.deepEqual(planItemRelationRefs(grids[0]).map(ref => [ref.stageIndex, ref.relationIndex]), [[0, 0], [1, 0]]);
  const badges = plan.frames[1].items.filter(item => item.badgeStyle === 'theta-role');
  assert.equal(badges.length, 1);
  assert.deepEqual(planItemRelationRefs(badges[0]).map(ref => ref.stageIndex), [0, 1]);
  const changed = [stage(before, [first]), stage(before, [{ ...later, values: { thetaPosition: 'Agent' } }])];
  assert.equal(continued(changed).length, 0, 'a changed literal is a new claim, not the old assignment');
});

test('failed or unknown assignments do not establish history or silently become positive role grids', () => {
  for (const outcome of ['failed', 'blocked', 'unknown']) {
    const failed = { ...assignment(), values: { ...assignment().values, outcome } };
    assert.equal(continued([stage(before, [failed]), stage(after, [movement, restatement])]).length, 0);
    const denied = { ...restatement, values: { ...restatement.values, outcome } };
    assert.equal(continued([stage(before, [assignment()]), stage(after, [movement, denied])]).length, 0);
  }
});

test('Case continuity keeps independently proven roles through production stage dispatch and render plans', () => {
  const initial = { relation: 'Initial licensing', anchors: { assigner: 'v', recipient: 'object' },
    values: { Case: 'unfamiliar Case' } };
  const repeated = { relation: 'Head-chain licensing', anchors: { raisedHead: 'raised', previousPosition: 'trace', bearer: 'object' },
    values: { Case: 'unfamiliar Case' } };
  const stages = [stage(before, [initial]), stage(after, [movement, repeated])];
  const original = structuredClone(stages);
  const facet = dispatchStageRelations(stages)[1][1].facets.find(f => f.recipe.id === 'feature.dependency');
  assert(facet, 'the established assignment follows its lower occurrence');
  assert.deepEqual(facet.evidence.currentAnchors, { 'feature.source': ['trace'], 'feature.target': ['object'] });
  assert.deepEqual(facet.evaluation.consumedEvidence.filter(ref => ref.field === 'anchors').map(ref => ref.key).sort(),
    ['bearer', 'previousPosition']);
  const plan = compileRelationRenderPlan(stages);
  const path = plan.frames[1].items.find(item => item.pathStyle === 'case-assignment'
    && planItemRelationRefs(item).some(ref => ref.stageIndex === 1 && ref.relationIndex === 1));
  assert(path);
  assert.deepEqual([path.fromNodeId, path.toNodeId, path.label], ['trace', 'object', 'unfamiliar Case']);
  assert.deepEqual(stages, original);

  for (const invalid of [
    [stage(before, []), stage(after, [movement, repeated])],
    [stage(before, [initial]), stage(after, [repeated, movement])],
    [stage(before, [initial]), stage(after, [movement, { ...repeated, values: { Case: 'still unvalued' } }])],
    [stage(before, [{ ...initial, values: { Case: 'still unvalued' } }]),
      stage(after, [movement, { ...repeated, values: { Case: 'still unvalued' } }])]
  ]) {
    assert(!dispatchStageRelations(invalid)[1].find((_, i) => invalid[1].relations[i] !== movement)
      .facets.some(f => f.recipe.id === 'feature.dependency'));
    assert(!compileRelationRenderPlan(invalid).frames[1].items.some(item => item.pathStyle === 'case-assignment'
      && planItemRelationRefs(item).some(ref => ref.stageIndex === 1)));
  }
});

describe('Head movement', () => {
  const node = (id, label, children = [], extra = {}) => ({ id, label, children, ...extra });
  const source = node('host', 'V⁰[participle]', [], { word: 'seen' });
  const target = node('argument', 'DP', [], { word: 'them' });
  const before = [node('projection', 'V′', [source, target])];
  const complex = node('complex', 'V⁰[complex]', [node('adjunct', 'D⁰', [], { word: 'clitic' }), source]);
  const after = [node('projection', 'V′', [complex, target])];
  const stage = (workspaceForest, relations) => ({ statement: '', stageRecord: '', workspaceForest, relations });
  const assignments = [
    { relation: 'An authored role assignment', anchors: { predicate: 'host', argument: 'argument' }, values: { thetaRole: 'Theme' } },
    { relation: 'An authored Case assignment', anchors: { assigner: 'host', recipient: 'argument' }, values: { case: 'accusative' } }
  ];
  const continued = (sourceId = 'host') => ({ relation: 'An authored continuation',
    anchors: { retainedParticipant: sourceId, argumentPosition: 'argument' }, values: { thetaRole: 'Theme', case: 'accusative' } });
  const continuationFacets = stages => dispatchStageRelations(stages).at(-1).at(-1).facets
    .filter(facet => facet.evidence && ['theta-grid', 'feature.dependency'].includes(facet.recipe.id));

  test('the exact assigning head retains Case and theta assignments inside its new head complex', () => {
    const stages = [stage(before, assignments), stage(after, [continued()])];
    const original = structuredClone(stages);
    const facets = continuationFacets(stages);
    assert.deepEqual(facets.map(facet => facet.recipe.id).sort(), ['feature.dependency', 'theta-grid']);
    for (const facet of facets) assert.deepEqual(facet.evidence.currentAnchors,
      facet.recipe.id === 'theta-grid' ? { predicate: ['host'], 'theta.arguments': ['argument'] }
        : { 'feature.source': ['host'], 'feature.target': ['argument'] });
    assert.deepEqual(stages, original);
    const items = compileRelationRenderPlan(stages).frames[1].items;
    assert(items.some(item => item.plaqueStyle === 'theta-grid' && item.anchorNodeIds.includes('host')));
    assert(items.some(item => item.pathStyle === 'case-assignment' && item.fromNodeId === 'host' && item.toNodeId === 'argument'));
  });

  test('nested head adjunction preserves the original assigning host without selecting the added heads', () => {
    const nested = [node('projection', 'V′', [
      node('outerComplex', 'V⁰', [node('outerAdjunct', 'T⁰'), complex]), target
    ])];
    const facets = continuationFacets([stage(before, assignments), stage(nested, [continued()])]);
    assert.equal(facets.length, 2);
    assert(facets.every(facet => (facet.evidence.currentAnchors.predicate ?? facet.evidence.currentAnchors['feature.source'])[0] === 'host'));
  });

  test('an explicitly named complex can continue its retained host assignment at the old slot', () => {
    const tense = node('tense', 'I⁰[finite]', [], { silent: true });
    const subject = node('subject', 'NP', [], { word: 'books' });
    const oldForest = [node('ip', 'IP', [subject, node('ibar', 'I′', [tense])])];
    const newForest = [node('ip', 'IP', [subject, node('ibar', 'I′', [
      node('finiteComplex', 'I⁰[finite]', [node('verb', 'V⁰', [], { word: 'were' }), tense])
    ])])];
    const stages = [stage(oldForest, [{ relation: 'A Case assignment', anchors: { licenser: 'tense', recipient: 'subject' }, values: { case: 'nominative' } }]),
      stage(newForest, [{ relation: 'An authored chain', anchors: { caseLicenser: 'finiteComplex', chainHead: 'subject' }, values: { case: 'nominative' } }])];
    const facets = continuationFacets(stages);
    assert.equal(facets.length, 1);
    assert.deepEqual(facets[0].evidence.currentAnchors, { 'feature.source': ['finiteComplex'], 'feature.target': ['subject'] });
  });

  test('head continuation rejects competing heads, phrase wrappers, duplicated hosts and changed target slots', () => {
    const competingHead = structuredClone(after);
    competingHead[0].children[0].children[0].label = 'V⁰';
    const phraseWrapper = structuredClone(after);
    phraseWrapper[0].children[0].label = 'VP';
    const unaryWrapper = structuredClone(after);
    unaryWrapper[0].children[0].children.shift();
    const duplicatedHost = structuredClone(after);
    duplicatedHost.push(structuredClone(source));
    const unrelatedCopy = structuredClone(after);
    unrelatedCopy[0].children[0].children[1].id = 'differentHost';
    unrelatedCopy[0].children[0].children[1].lineageId = 'shared';
    const movedTarget = [node('outer', 'XP', [node('projection', 'V′', [complex]), node('otherSlot', 'XP', [target])])];
    const movedSourceSlot = [node('outer', 'XP', [node('otherSlot', 'V′', [complex]), node('projection', 'V′', [target])])];
    for (const forest of [competingHead, phraseWrapper, unaryWrapper, duplicatedHost, unrelatedCopy, movedTarget, movedSourceSlot]) {
      assert.equal(continuationFacets([stage(before, assignments), stage(forest, [continued()])]).length, 0, JSON.stringify(forest));
    }
    const competingAnchors = { ...continued(), anchors: { retainedParticipant: ['host', 'complex'], argumentPosition: 'argument' } };
    assert.equal(continuationFacets([stage(before, assignments), stage(after, [competingAnchors])]).length, 0);
  });

  test('continuation cannot select a related copy in place of the exact retained host', () => {
    const prior = structuredClone(before);
    prior[0].children[0].lineageId = 'shared';
    const later = structuredClone(after);
    later[0].children[0].children[1] = node('copy', 'V⁰', [], { word: 'seen', lineageId: 'shared' });
    assert.equal(continuationFacets([stage(prior, assignments), stage(later, [continued('complex')])]).length, 0);
    later[0].children[0].children[1].id = 'host';
    later[0].children[0].children[1].lineageId = 'different';
    assert.equal(continuationFacets([stage(prior, assignments), stage(later, [continued('complex')])]).length, 0);
  });
});

const forest = [{ id: 'clause', label: 'TP', children: [
  { id: 'finite', label: 'T[present, finite]', word: 'works' },
  { id: 'phrase', label: 'DP', word: 'she' }
] }];
const relation = {
  relation: 'T-subject Agree', anchors: { probe: 'finite', goal: 'phrase' },
  values: { result: ['third-person singular agreement on T', 'nominative Case on the subject DP'] }
};
const recover = (record = relation, workspace = forest) => recoverResultAssignments(record,
  buildTier2FacetEvidence({ relation: record, currentForest: workspace }));

test('result lists recover the existing Case and feature recipes with exact original item ownership', () => {
  const before = structuredClone({ relation, forest });
  const scopes = recover();
  assert.equal(scopes.length, 2);
  assert.deepEqual(scopes.map(scope => scope.origins), [
    { anchors: { probe: [0], goal: [0] }, values: { result: [0] } },
    { anchors: { probe: [0], goal: [0] }, values: { result: [1] } }
  ]);
  assert.deepEqual(scopes[0].evidence.values['feature.rows'], [relation.values.result[0]]);
  assert.deepEqual(scopes[1].evidence.values['case.literal'], [relation.values.result[1]]);
  for (const scope of scopes) {
    assert.equal(scope.kind, 'feature.dependency');
    assert.deepEqual(scope.evidence.currentAnchors, { 'feature.source': ['finite'], 'feature.target': ['phrase'] });
    assert.deepEqual(evaluateTier2FacetRecipe(TIER2_FACET_RECIPE_BY_ID.get(scope.kind), scope.evidence).failures, []);
  }
  assert.deepEqual({ relation, forest }, before);
});

test('ownership follows unique authored roles and categories across label and statement ordering changes', () => {
  const record = {
    relation: 'Inflection-object agreement', anchors: { probe: 'head', goal: 'object' },
    values: { result: ['accusative Case on the goal', 'feminine plural agreement on I'] }
  };
  const workspace = [{ id: 'head', label: 'I⁰[past]' }, { id: 'object', label: 'NP' }];
  const scopes = recover(record, workspace);
  assert.equal(scopes.length, 2);
  assert.deepEqual(scopes.map(scope => scope.origins.values.result), [[1], [0]]);
  for (const scope of scopes) assert.deepEqual(evaluateTier2FacetRecipe(
    TIER2_FACET_RECIPE_BY_ID.get(scope.kind), scope.evidence).failures, []);
  const categoryTarget = { ...record, values: { result: ['feminine plural agreement on probe', 'accusative Case on the object NP'] } };
  assert.equal(recover(categoryTarget, workspace).length, 2);
  assert.equal(recover({ ...categoryTarget, relation: 'Inflection-subject agreement' }, workspace).length, 0);
});

test('result lists reject prose, conditions, negation, contradictory outcomes and conflicting feature values', () => {
  for (const result of [
    ['if third-person singular agreement on T', relation.values.result[1]],
    ['no third-person singular agreement on T', relation.values.result[1]],
    ['third-person singular agreement on T unless the clause is embedded', relation.values.result[1]],
    [relation.values.result[0], 'possibly nominative Case on the subject DP'],
    [relation.values.result[0], 'nominative Case on the subject DP but agreement fails'],
    [relation.values.result[0], relation.values.result[1], 'The proposed agreement is not established.'],
    [relation.values.result[0], 'third-person plural agreement on T'],
    ['third-person singular plural agreement on T'],
    [relation.values.result[1], 'accusative Case on the subject DP'],
    ['first-person singular agreement on T', 'third-person singular agreement on T'],
    ['The head receives third-person singular agreement on T']
  ]) assert.deepEqual(recover({ ...relation, values: { result } }), [], JSON.stringify(result));
  for (const status of ['failed', 'blocked', 'pending', 'unknown', 'The agreement was not established'])
    assert.deepEqual(recover({ ...relation, values: { ...relation.values, status } }), [], status);
  for (const name of ['possible T-subject Agree', 'failed T-subject agreement', 'not T-subject agreement', 'hypothetical agreement'])
    assert.deepEqual(recover({ ...relation, relation: name }), [], name);
  assert.deepEqual(recover({ ...relation, relation: 'Unrelated commentary' }), []);
  assert.deepEqual(recover({ ...relation, values: { ...relation.values, number: 'plural' } }), []);
  assert.deepEqual(recover({ ...relation, values: { result: relation.values.result[0] } }), []);
});

test('a result owner cannot be guessed from competing, missing or incorrectly categorized participants', () => {
  for (const anchors of [
    { probe: 'missing', goal: 'phrase' },
    { probe: ['finite', 'phrase'], goal: 'phrase' },
    { probe: 'finite', goal: 'finite' },
    { probe: 'finite', goal: 'phrase', collector: 'other' },
    { probe: 'finite', goal: 'phrase', target: 'other' }
  ]) assert.deepEqual(recover({ ...relation, anchors }), [], JSON.stringify(anchors));
  assert.deepEqual(recover(relation, [...forest, { id: 'finite', label: 'T' }]), []);
  assert.deepEqual(recover({ ...relation, anchors: { ...relation.anchors, context: 'other' } },
    [...forest, { id: 'other', label: 'T' }]), []);
  assert.deepEqual(recover({ ...relation, anchors: { ...relation.anchors, subject: 'other' } },
    [...forest, { id: 'other', label: 'DP' }]), [], 'a named subject cannot be overridden by the relation-label qualifier');
  assert.deepEqual(recover(relation, [{ id: 'finite', label: 'V' }, { id: 'phrase', label: 'DP' }]), []);
  assert.deepEqual(recover(relation, [{ id: 'finite', label: 'T′' }, { id: 'phrase', label: 'DP' }]), []);
  assert.deepEqual(recover(relation, [{ id: 'finite', label: 'T' }, { id: 'phrase', label: 'PP' }]), []);
  assert.deepEqual(recover({ ...relation, values: { result: ['third-person singular agreement on DP', 'nominative Case on T'] } }), []);
});

describe('Open case qualifier assignments', () => {
  const forest = [{ id: 'ip', label: 'IP', children: [
    { id: 'subject', label: 'DP', word: 'Priya' },
    { id: 'ibar', label: 'I′', children: [
      { id: 'inflection', label: 'I', word: '-ed' },
      { id: 'vp', label: 'VP', children: [
        { id: 'verb', label: 'V', word: 'order' },
        { id: 'object', label: 'DP', word: 'soup' }
      ] }
    ] }
  ] }];
  const relation = { relation: 'Case licensing', anchors: {
    nominativeLicensor: 'inflection', nominativeRecipient: 'subject',
    objectiveLicensor: 'verb', objectiveRecipient: 'object'
  } };
  const evidence = r => buildTier2FacetEvidence({ relation: r, currentForest: forest });
  const plan = (r, workspaceForest = forest) => compileRelationRenderPlan([{
    statement: 'Completed clause', stageRecord: 'Case is licensed.', workspaceForest, relations: [r]
  }]).frames[0].items;
  const paths = (r, f) => plan(r, f).filter(item => item.pathStyle === 'case-assignment')
    .map(item => [item.fromNodeId, item.toNodeId, item.label]);

  test('open Case qualifiers pair exact sources and recipients without translating the literal', () => {
    const original = structuredClone(relation);
    assert.deepEqual(paths(relation), [
      ['inflection', 'subject', 'nominative'], ['verb', 'object', 'objective']
    ]);
    assert(!plan(relation).some(item => item.kind === 'fallback'));
    assert.deepEqual(relation, original);
    const reversed = { ...relation, anchors: Object.fromEntries(Object.entries(relation.anchors).reverse()) };
    assert.deepEqual(paths(reversed).sort(), paths(relation).sort());
    const scopes = recoverQualifiedCaseAssignments(evidence(relation));
    assert.deepEqual(scopes.map(scope => scope.origins.anchors), [
      { nominativeLicensor: [0], nominativeRecipient: [0] },
      { objectiveLicensor: [0], objectiveRecipient: [0] }
    ]);
  });

  test('the Case domain comes from a complete positive claim, not one familiar literal alias', () => {
    for (const name of ['Case licensing', 'structural Case assignment', 'abstract Case valuation', 'structural Case marking']) {
      for (const literal of ['objective', 'partitive', 'unfamiliar']) {
        const r = { relation: name, anchors: { [`${literal}Licensor`]: 'verb', [`${literal}Recipient`]: 'object' } };
        assert.deepEqual(paths(r), [['verb', 'object', literal]], JSON.stringify(r));
      }
    }
    for (const name of ['An unfamiliar relation', 'Case', 'possibly Case licensing', 'Whether Case licensing occurs', 'Case licensing is possible']) {
      const r = { relation: name, anchors: { objectiveLicensor: 'verb', objectiveRecipient: 'object' } };
      assert.deepEqual(paths(r), [], name);
    }
    // The exact registered relation keeps its required signature, including an
    // explicit Case value. Recovery cannot repair a malformed Tier 1 claim.
    assert.deepEqual(paths({ ...relation, relation: 'CaseAssignment' }), []);
  });

  test('unmatched, ambiguous and unresolved pairs cannot borrow a neighboring assignment', () => {
    const invalid = [
      { objectiveLicensor: 'verb', partitiveRecipient: 'object' },
      { objectiveLicensor: 'verb', objectiveRecipient: ['subject', 'object'] },
      { objectiveLicensor: 'verb', objectiveRecipient: 'missing' },
      { objectiveLicensor: 'verb', objectiveRecipient: 'verb' },
      { objectiveLicensor: 'verb', objectiveAssigner: 'inflection', objectiveRecipient: 'object' },
      { objectiveLicensor: 'verb', objectiveRecipient: 'object', objectiveDP: 'subject' },
      { failedObjectiveLicensor: 'verb', failedObjectiveRecipient: 'object' }
    ];
    for (const anchors of invalid) {
      const r = { ...relation, anchors: { nominativeLicensor: 'inflection', nominativeRecipient: 'subject', ...anchors } };
      assert.deepEqual(paths(r), [['inflection', 'subject', 'nominative']], JSON.stringify(anchors));
      assert(plan(r).some(item => item.kind === 'fallback'));
    }
    const duplicate = structuredClone(forest);
    duplicate.push({ id: 'object', label: 'DP', word: 'another' });
    assert.deepEqual(paths(relation, duplicate), [['inflection', 'subject', 'nominative']]);
  });

  test('Case polarity stays local and independent sibling claims survive', () => {
    for (const name of ['No Case licensing', 'Case licensing is pending', 'Possible Case licensing']) {
      assert.deepEqual(paths({ ...relation, relation: name }), [], name);
    }
    for (const result of ['failed', 'pending', 'unresolved'])
      assert.deepEqual(paths({ ...relation, values: { result } }), [], result);
    for (const name of ['No objective Case licensing', 'objective Case licensing is pending']) {
      const r = { relation: name, anchors: { objectiveCaseLicensor: 'verb', objectiveCaseRecipient: 'object' } };
      assert.deepEqual(paths(r), [], name);
    }
    for (const name of ['Failed Case assignment', 'failed objective Case assignment']) {
      const blocked = plan({ relation: name, anchors: { objectiveCaseLicensor: 'verb', objectiveCaseRecipient: 'object' } })
        .filter(item => item.pathStyle === 'case-assignment');
      assert.equal(blocked.length, 1);
      assert.equal(blocked[0].outcome, 'blocked');
    }
    assert.deepEqual(paths({ ...relation, relation: 'Case licensing; objective Case licensing is pending' }),
      [['inflection', 'subject', 'nominative']]);
    assert.deepEqual(paths({ ...relation, relation: 'Case licensing; nominative Case licensing is pending' }),
      [['verb', 'object', 'objective']]);
    assert.deepEqual(paths({ ...relation, relation: 'failed agreement; Case licensing' }), paths(relation));
    const sibling = { ...relation, relation: 'Case licensing and thematic role assignment',
      anchors: { ...relation.anchors, predicate: 'verb', argument: 'object' },
      values: { thetaRole: 'Theme', comment: 'Keep this context.' } };
    assert.deepEqual(paths(sibling), paths(relation));
    const rendered = plan(sibling);
    assert(rendered.some(item => item.plaqueStyle === 'theta-grid' && item.thetaRoles.some(role => role.nodeId === 'object' && role.label === 'Theme')));
    assert(rendered.some(item => item.kind === 'fallback' && item.relationRef.values?.comment === 'Keep this context.'));
  });

  test('separately supplied Case values keep precedence over derived field qualifiers', () => {
    for (const value of ['accusative', ['objective', 'nominative'], []]) {
      const r = { ...relation, values: { case: value } };
      assert.deepEqual(recoverQualifiedCaseAssignments(evidence(r)), []);
    }
  });
});

describe('Relation corroborated case', () => {
  const forest = [
    { id: 'licenser', label: 'v[transitive]' },
    { id: 'verb', label: 'V[perfective,feminine,singular]', word: 'sent' },
    { id: 'nominal', label: 'K', children: [
      { id: 'noun', label: 'N', word: 'Mira' }, { id: 'marker', label: 'K[erg]', word: 'ne' }
    ] },
    { id: 'other', label: 'DP', word: 'someone' }
  ];
  const relation = { relation: 'perfective ergative licensing',
    anchors: { licenser: 'licenser', perfectiveVerb: 'verb', caseHead: 'marker', subject: 'nominal' } };
  const dispatch = (record = relation, workspaceForest = forest) => dispatchRelationClaims({
    relation: record, currentForest: workspaceForest, stageIndex: 0, relationIndex: 0
  });
  const items = (record = relation, workspaceForest = forest) => compileRelationRenderPlan([
    { statement: 'Completed state', stageRecord: '', workspaceForest, relations: [record] }
  ]).frames[0].items;
  const path = (record = relation, workspaceForest = forest) => items(record, workspaceForest)
    .filter(item => item.pathStyle === 'case-assignment');
  const withHead = head => [forest[0], forest[1], { ...forest[2], children: [forest[2].children[0], head] }, forest[3]];

  test('a corroborated Case label draws its exact licenser and recipient without changing the record', () => {
    const before = structuredClone({ relation, forest });
    const paths = path();
    assert.equal(paths.length, 1);
    assert.equal(paths[0].fromNodeId, 'licenser');
    assert.equal(paths[0].toNodeId, 'nominal');
    assert.equal(paths[0].label, 'ergative');
    assert.deepEqual(paths[0].relationRef.anchors, relation.anchors);
    assert.deepEqual({ relation, forest }, before);
    const fields = dispatch().evidenceCoverage.fields;
    for (const key of ['licenser', 'subject']) assert.deepEqual(fields.find(field => field.key === key).unrecoveredItemIndices, []);
    for (const key of ['perfectiveVerb', 'caseHead']) assert.deepEqual(fields.find(field => field.key === key).unrecoveredItemIndices, [0]);
    assert(items().some(item => item.kind === 'fallback'), 'qualifying context retains its authored record');
  });

  test('conventional Case abbreviations corroborate a full literal without tying recovery to a language', () => {
    for (const [literal, abbreviation] of [['nominative', 'NOM'], ['accusative', 'acc'], ['dative', 'DAT'],
      ['genitive', 'gen'], ['ergative', 'ERG'], ['absolutive', 'ABS'], ['instrumental', 'INS'], ['locative', 'LOC']]) {
      for (const label of [`K[${abbreviation}]`, `K⁰[Case: ${abbreviation}]`, `K[${literal}]`]) {
        const record = { ...relation, relation: `${literal} licensing` };
        assert.equal(path(record, withHead({ ...forest[2].children[1], label }))[0]?.label, literal, label);
      }
    }
    const renamed = { ...relation, relation: 'imperfective ergative marking',
      anchors: { licensor: 'licenser', imperfectiveHead: 'verb', caseHead: 'marker', recipient: 'nominal' } };
    const changed = structuredClone(forest); changed[1].label = 'V[imperfective]';
    assert.equal(path(renamed, changed).length, 1);
    assert.equal(path({ ...renamed, anchors: Object.fromEntries(Object.entries(renamed.anchors).reverse()) }, changed).length, 1);
  });

  test('a Case-head corroboration requires the exact single annotated head inside the named recipient', () => {
    for (const label of ['K[dat]', 'K', 'D[erg]', 'P[erg]', 'KP[erg]', "K′[erg]", 'K[erg or dat]',
      'K[not erg]', 'K[erg, dat]', 'K[erg][number: singular]', 'K[required: erg]', 'K[unfamiliar]'])
      assert.equal(path(relation, withHead({ ...forest[2].children[1], label })).length, 0, label);
    assert.equal(path(relation, withHead({ ...forest[2].children[1], children: [{ id: 'child', label: 'K[erg]' }] })).length, 0);
    assert.equal(path(relation, [forest[0], forest[1], { ...forest[2], children: [forest[2].children[0]] }, forest[2].children[1]]).length, 0);
    assert.equal(path(relation, [...forest, { ...forest[2].children[1] }]).length, 0, 'duplicate head identity');
    assert.equal(path(relation, [...forest, { ...forest[0] }]).length, 0, 'duplicate licenser identity');
    assert.equal(path(relation, [...forest, { ...forest[2], children: [] }]).length, 0, 'duplicate recipient identity');
  });

  test('competing, missing or conflated Case roles cannot select an assignment', () => {
    for (const anchors of [
      { ...relation.anchors, licenser: ['licenser', 'other'] },
      { ...relation.anchors, assigner: 'other' },
      { ...relation.anchors, subject: ['nominal', 'other'] },
      { ...relation.anchors, object: 'other' },
      { ...relation.anchors, caseHead: ['marker', 'other'] },
      { ...relation.anchors, case_head: 'other' },
      { ...relation.anchors, licenser: 'missing' },
      { ...relation.anchors, subject: 'missing' },
      { ...relation.anchors, caseHead: 'missing' },
      { ...relation.anchors, licenser: 'nominal' },
      { ...relation.anchors, subject: 'marker' },
      Object.fromEntries(Object.entries(relation.anchors).filter(([key]) => key !== 'licenser'))
    ]) assert.equal(path({ ...relation, anchors }).length, 0, JSON.stringify(anchors));
  });

  test('modifiers must have exact role and annotation evidence, while prose is not an assignment label', () => {
    for (const name of ['local ergative licensing', 'unfamiliar ergative licensing', 'perfective caused ergative licensing',
      'perfective ergative licensing if available', 'reports ergative licensing', 'ergative licensing is possible',
      'the predicate licenses ergative', '"ergative licensing"', 'ergative licensing and something'])
      assert.equal(path({ ...relation, relation: name }).length, 0, name);
    for (const changed of [
      forest.map(n => n.id === 'verb' ? { ...n, label: 'V[imperfective]' } : n),
      forest.map(n => n.id === 'verb' ? { ...n, label: 'VP[perfective]' } : n),
      [...forest, { ...forest[1] }]
    ]) assert.equal(path(relation, changed).length, 0);
    for (const anchors of [
      { ...relation.anchors, perfectiveVerb: 'missing' },
      { ...relation.anchors, perfectiveVerb: ['verb', 'other'] },
      { ...relation.anchors, perfectiveHead: 'other' },
      { ...relation.anchors, perfectiveVerb: undefined }
    ]) {
      const record = { ...relation, anchors: Object.fromEntries(Object.entries(anchors).filter(([, value]) => value !== undefined)) };
      assert.equal(path(record).length, 0);
    }
  });

  test('denial and unestablished outcomes cannot become successful Case assignments', () => {
    for (const qualifier of ['no', 'without', 'not', 'non', 'pending', 'possible', 'potential', 'hypothetical',
      'unestablished', 'unresolved', 'failed', 'blocked', 'unlicensed', 'required', 'expected', 'prior', 'if']) {
      const record = { relation: `${qualifier} ergative licensing`,
        anchors: { licenser: 'licenser', [`${qualifier}Verb`]: 'verb', caseHead: 'marker', subject: 'nominal' } };
      const changed = forest.map(n => n.id === 'verb' ? { ...n, label: `V[${qualifier}]` } : n);
      assert.equal(path(record, changed).length, 0, qualifier);
    }
    for (const status of ['pending', 'failed', 'hypothetical', ['licensed', 'failed']])
      assert.equal(path({ ...relation, values: { status } }).length, 0, JSON.stringify(status));
  });

  test('explicit authored Case evidence remains authoritative and is never duplicated or overwritten', () => {
    for (const literal of ['ergative', 'dative']) {
      const record = { ...relation, values: { case: literal } };
      const paths = path(record);
      assert.equal(paths.length, 1);
      assert.equal(paths[0].label, literal);
      assert.equal(dispatch(record).claims.filter(claim => claim.facet?.recipe.id === 'feature.dependency').length, 1);
    }
    const exactMalformed = { ...relation, relation: 'Case Assignment' };
    assert(!dispatch(exactMalformed).claims.some(claim => claim.tier === 2), 'a malformed registered claim is not repaired');
  });
});
