import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import { dispatchRelationClaims, dispatchStageRelations } from '../replay/relations/tier2RelationDispatch.ts';
import { compileRelationRenderPlan } from '../replay/relations/renderPlanCompiler.ts';
import { relationAssertionFailure, isUnestablishedOutcomeLiteral } from '../replay/relations/outcomeResolver.ts';
import { createRelationRegistry, findRelationRegistryEntry } from '../replay/relationDispatch/relationRegistry.js';
import { dispatchRelation } from '../replay/relationDispatch/relationDispatch.js';
import { productionRelationRegistry } from '../replay/relationDispatch/productionRegistry.js';
import { TIER1_RELATION_ALIAS_RECORDS } from '../replay/relationDispatch/tier1Aliases.js';

const forest = [{ id: 'tp', label: 'TP', children: [
  { id: 's', label: 'DP', word: 'they' }, { id: 't', label: 'T' }
] }];
const dispatch = relation => dispatchRelationClaims({ relation, currentForest: forest, stageIndex: 0, relationIndex: 0 });
const plan = relation => compileRelationRenderPlan([{
  statement: 'An authored claim.', stageRecord: '', workspaceForest: forest, relations: [relation]
}]).frames[0].items;
const has = (relation, recipe) => dispatch(relation).facets.some(facet => facet.recipe.id === recipe);

test('an absent or pending agreement label cannot turn participant features into collection', () => {
  for (const name of ['no agreement', 'absence of agreement', 'lack of agreement',
    'pending subject agreement', 'agreement not established', 'finite agreement absent']) {
    for (const fields of [
      { anchors: { auxiliary: 't', subject: 's' }, values: { subjectFeatures: 'plural' } },
      { anchors: { collector: 't', goal: 's' }, values: { features: 'plural' } }
    ]) {
      const relation = { relation: name, ...fields };
      const original = structuredClone(relation);
      assert(!has(relation, 'feature.dependency'), JSON.stringify(relation));
      assert(plan(relation).some(item => item.kind === 'fallback'), name);
      assert.deepEqual(relation, original);
    }
  }
});

test('label-only agreement failure cannot be painted as positive collection', () => {
  for (const name of ['failed agreement', 'agreement failure', 'blocked agreement', 'finite agreement failed',
    'unsuccessful subject agreement', 'agreement violation']) {
    for (const fields of [
      { anchors: { auxiliary: 't', subject: 's' }, values: { subjectFeatures: 'plural' } },
      { anchors: { collector: 't', goal: 's' }, values: { features: 'plural' } }
    ]) {
      const relation = { relation: name, ...fields };
      assert(!plan(relation).some(item => item.pathStyle === 'case-agree' && item.outcome !== 'blocked'), JSON.stringify(relation));
      assert(plan(relation).some(item => item.pathStyle === 'case-agree' && item.outcome === 'blocked'), JSON.stringify(relation));
    }
  }
});

test('label-only failed binding and failed Case assignment do not create positive geometry', () => {
  for (const name of ['failed binding', 'binding failure', 'blocked local binding'])
    for (const domain of [undefined, 'tp']) {
      const relation = { relation: name, anchors: { binder: 't', anaphor: 's', ...(domain ? { domain } : {}) } };
      assert.equal(has(relation, 'binding.dependency'), Boolean(domain), JSON.stringify(relation));
    }
  for (const name of ['failed Case assignment', 'Case assignment failure', 'blocked structural Case licensing']) {
    const relation = { relation: name, anchors: { assigner: 't', recipient: 's' }, values: { case: 'nominative' } };
    assert(!plan(relation).some(item => item.pathStyle === 'case-assignment' && item.outcome !== 'blocked'), JSON.stringify(relation));
  }
});

test('failed agreement preserves independently asserted Case and participant properties', () => {
  const relation = { relation: 'failed agreement; Case assignment',
    anchors: { caseAssigner: 't', caseRecipient: 's', subject: 's' },
    values: { case: 'nominative', subjectFeatures: 'plural' } };
  const items = plan(relation);
  assert(items.some(item => item.pathStyle === 'case-assignment' && item.outcome !== 'blocked'));
  assert(items.some(item => item.kind === 'node-plaque' && item.rows?.some(row => row.value === 'plural')));
  assert(items.some(item => item.pathStyle === 'case-agree' && item.outcome === 'blocked'));
});

test('explicit failed participant comparisons still receive their existing negative drawing', () => {
  const relation = { relation: 'failed agreement', anchors: { finiteHead: 't', subject: 's' },
    values: { finiteHeadFeatures: 'singular', subjectFeatures: 'plural' } };
  const items = plan(relation);
  assert(items.some(item => item.pathStyle === 'case-agree' && item.outcome === 'blocked'));
  assert(!items.some(item => item.pathStyle === 'case-agree' && item.outcome !== 'blocked'));
});

test('failed binding with an explicit negative outcome retains its supported negative domain', () => {
  const relation = { relation: 'failed binding', anchors: { binder: 't', anaphor: 's', domain: 'tp' },
    values: { status: 'failed' } };
  const result = dispatch(relation);
  const binding = result.facets.find(facet => facet.recipe.id === 'binding.dependency');
  assert(binding);
  assert.equal(binding.evaluation.outcomeConcept, 'failed');
});

test('pending and unestablished outcomes cannot disappear during evidence normalization', () => {
  for (const key of ['status', 'outcome', 'result']) {
    for (const status of ['pending', 'not established', 'not yet established', 'unresolved', 'absent']) {
      const relation = { relation: 'Authored feature collection', anchors: { collector: 't', goal: 's' },
        values: { features: 'plural', [key]: status } };
      const result = dispatch(relation);
      assert.deepEqual(result.evidence.values.outcome, [status], JSON.stringify(relation));
      assert(!has(relation, 'feature.dependency'), JSON.stringify(relation));
      assert(plan(relation).some(item => item.kind === 'fallback'), JSON.stringify(relation));
    }
  }
});

test('explicitly absent binding does not create a path or a binding domain', () => {
  for (const name of ['no binding', 'absence of binding', 'local binding not established', 'possible A-binding']) {
    for (const domain of [undefined, 'tp']) {
      const relation = { relation: name,
        anchors: { binder: 't', anaphor: 's', ...(domain ? { domain } : {}) } };
      assert(!has(relation, 'binding.dependency'), JSON.stringify(relation));
    }
  }
});

test('absence of agreement leaves independent Case, binding and participant properties intact', () => {
  const relation = { relation: 'no agreement',
    anchors: { caseAssigner: 't', caseRecipient: 's', binder: 't', anaphor: 's', subject: 's' },
    values: { case: 'nominative', subjectFeatures: 'plural' } };
  const items = plan(relation);
  assert(items.some(item => item.pathStyle === 'case-assignment' && item.fromNodeId === 't' && item.toNodeId === 's'));
  assert(items.some(item => item.kind === 'operator-variable-binding'));
  assert(items.some(item => item.kind === 'node-plaque' && item.rows?.some(row => row.value === 'plural')));
  assert(!items.some(item => item.pathStyle === 'case-agree'));
});

test('an independent Case value survives denied agreement without acquiring a feature connector', () => {
  const relation = { relation: 'no agreement; Case assignment',
    anchors: { caseAssigner: 't', caseRecipient: 's', subject: 's' },
    values: { case: 'nominative', subjectFeatures: 'plural' } };
  const items = plan(relation);
  assert(items.some(item => item.pathStyle === 'case-assignment'));
  assert(items.some(item => item.kind === 'node-plaque' && item.rows?.some(row => row.value === 'plural')));
  assert(!items.some(item => item.pathStyle === 'case-agree'));
});

test('denied binding leaves a separately authored agreement dependency intact', () => {
  const relation = { relation: 'no binding',
    anchors: { binder: 't', anaphor: 's', collector: 't', goal: 's' }, values: { features: 'plural' } };
  assert(has(relation, 'feature.dependency'));
  assert(!has(relation, 'binding.dependency'));
});

test('remembered Case cannot bypass a later explicit denial of that assignment', () => {
  const stages = [
    { statement: 'Assignment', stageRecord: '', workspaceForest: forest, relations: [
      { relation: 'Case assignment', anchors: { assigner: 't', recipient: 's' }, values: { case: 'nominative' } }
    ] },
    { statement: 'A later claim', stageRecord: '', workspaceForest: forest, relations: [
      { relation: 'no Case assignment', anchors: { assigner: 't', recipient: 's' }, values: { case: 'nominative' } }
    ] }
  ];
  const result = dispatchStageRelations(stages);
  assert(result[0][0].claims.some(claim => claim.tier < 3));
  assert(!result[1][0].facets.some(facet => facet.recipe.id === 'feature.dependency'));
});

test('failed and blocked authored outcomes retain the existing negative feature drawing', () => {
  for (const name of ['Authored comparison', 'no agreement', 'failed agreement', 'blocked agreement', 'agreement failure'])
    for (const status of ['failed', 'blocked', 'unlicensed', 'rejected']) {
      const relation = { relation: name, anchors: { collector: 't', goal: 's' },
        values: { features: 'plural', status } };
      const paths = plan(relation).filter(item => item.pathStyle === 'case-agree');
      assert.equal(paths.length, 1, JSON.stringify(relation));
      assert.equal(paths[0].outcome, 'blocked', JSON.stringify(relation));
    }
});

test('negative polarity and negative feature literals are content, not assertion denial', () => {
  for (const name of ['negative polarity agreement', 'agreement', 'A novel relation']) {
    for (const features of ['negative polarity', 'polarity: negative', 'no gender distinction', 'not specified']) {
      const relation = { relation: name, anchors: { collector: 't', goal: 's' }, values: { features } };
      assert(has(relation, 'feature.dependency'), JSON.stringify(relation));
    }
  }
  assert.equal(relationAssertionFailure('no change in agreement', 'agreement'), undefined);
  assert.equal(relationAssertionFailure('failed prediction about agreement', 'agreement'), undefined);
  assert.equal(relationAssertionFailure('agreement about a failure', 'agreement'), undefined);
  assert.equal(relationAssertionFailure('not failed agreement', 'agreement'), undefined);
  assert.equal(relationAssertionFailure('absence of agreement', 'binding'), undefined);
  assert.equal(relationAssertionFailure('no binding; Case assignment', 'case'), undefined);
  assert.equal(isUnestablishedOutcomeLiteral('blocked'), false);
  assert.equal(isUnestablishedOutcomeLiteral('negative'), false);
});

describe('Relation recognition boundaries', () => {
  const forest = [{ id: 'tp', label: 'TP', children: [
    { id: 't', label: 'T', word: 'has' }, { id: 's', label: 'DP', word: 'she' },
    { id: 'v', label: 'V', word: 'seen' }, { id: 'm', label: 'v' }
  ] }];
  const dispatch = relation => dispatchRelationClaims({ relation, currentForest: forest, stageIndex: 0, relationIndex: 0 });
  const plan = relation => compileRelationRenderPlan([{ statement: '', stageRecord: '', workspaceForest: forest, relations: [relation] }]).frames[0].items;
  const has = (relation, id) => dispatch(relation).facets.some(facet => facet.recipe.id === id);

  test('a local agreement verdict cannot promote a contextual root into a clause judgment', () => {
    const relation = { relation: 'subject agreement', anchors: { root: 'tp', probe: 't', goal: 's' },
      values: { verdict: 'failed', features: 'plural' } };
    assert(has(relation, 'feature.dependency'));
    assert(!has(relation, 'judgment.verdict'));
    assert(plan(relation).some(item => item.pathStyle === 'case-agree' && item.outcome === 'blocked'));
    assert(has({ relation: 'An unfamiliar assessment', anchors: { root: 'tp' }, values: { verdict: 'grammatical' } }, 'judgment.verdict'));
    assert(has({ ...relation, relation: 'grammaticality judgment' }, 'judgment.verdict'));
  });

  test('a generic verb plus an agent does not assert a thematic inventory', () => {
    for (const relation of ['binding', 'Case licensing', 'adjunction', 'not an argument assignment']) {
      assert(!has({ relation, anchors: { verb: 'v', agent: 's' } }, 'theta-grid'), relation);
    }
    assert(has({ relation: 'Argument structure', anchors: { verb: 'v', agent: 's' } }, 'theta-grid'));
    assert(has({ relation: 'An unfamiliar claim', anchors: { predicate: 'v', agent: 's' } }, 'theta-grid'));
  });

  test('qualified Case role recovery does not bypass denial of that same Case claim', () => {
    const anchors = { nominativeAssigner: 't', nominativeRecipient: 's' };
    for (const relation of ['no Case assignment', 'pending Case assignment'])
      assert(!has({ relation, anchors }, 'feature.dependency'), relation);
    assert(has({ relation: 'no agreement', anchors }, 'feature.dependency'));
    assert(plan({ relation: 'failed Case assignment', anchors }).some(item =>
      item.pathStyle === 'case-assignment' && item.outcome === 'blocked'));
  });

  test('an agreeing verb and unique controller identify a dependency without absorbing its context', () => {
    const relation = { relation: 'An independently named claim',
      anchors: { agreeingVerb: 'v', agreementController: 's', clause: 'tp' }, values: { agreement: 'feminine singular' } };
    const path = plan(relation).find(item => item.pathStyle === 'case-agree');
    assert.equal(path?.fromNodeId, 'v'); assert.equal(path?.toNodeId, 's');
    for (const extra of [{ agreeingHead: 't' }, { controller: 't' }, { agreementMediator: 'm' }])
      assert(!has({ ...relation, anchors: { ...relation.anchors, ...extra } }, 'feature.dependency'));
    const compound = { ...relation, relation: 'derivational convergence',
      values: { ...relation.values, judgment: 'grammatical' } };
    assert(has(compound, 'feature.dependency'));
    assert(has(compound, 'judgment.verdict'));
    assert(!plan(compound).some(item => item.pathStyle === 'case-agree' && item.outcome === 'blocked'));
  });

  test('mediated participial concord can show its host property without inventing a direct connection', () => {
    const relation = { relation: 'movement licensed participial concord',
      anchors: { agreementMediator: 'm', controller: 's', participle: 'v' }, values: { agreement: 'masculine plural' } };
    assert(plan(relation).some(item => item.kind === 'node-plaque' && item.anchorNodeIds[0] === 'v'));
    assert(!plan(relation).some(item => item.kind === 'directed-path'));
    assert(!has({ ...relation, anchors: { ...relation.anchors, participialHead: 't' } }, 'plaque.structured'));
  });

  test('an explicit Case licensing claim binds its corroborated inflection head and unique recipient', () => {
    const relation = { relation: 'nominative Case licensing', anchors: { inflection: 't', subject: 's' } };
    const items = plan(relation);
    assert(items.some(item => item.pathStyle === 'case-assignment' && item.fromNodeId === 't' && item.toNodeId === 's'));
    assert(!items.some(item => item.kind === 'node-plaque'));
    assert(!plan({ ...relation, anchors: { ...relation.anchors, transitiveHead: 'v' } })
      .some(item => item.pathStyle === 'case-assignment'));
  });

  test('agreement evidence cannot manufacture a Case assigner in the same record', () => {
    const relation = { relation: 'nominative Case and subject agreement',
      anchors: { inflection: 't', subject: 's' }, values: { case: 'nominative', agreement: 'third-person plural' } };
    const items = plan(relation);
    assert(items.some(item => item.pathStyle === 'case-agree' && item.fromNodeId === 't' && item.toNodeId === 's'));
    assert(items.some(item => item.kind === 'node-plaque' && item.anchorNodeIds.includes('s')
      && item.rows.some(row => row.value === 'nominative')));
    assert(!items.some(item => item.pathStyle === 'case-assignment'));
    const explicit = plan({ ...relation, anchors: { caseAssigner: 't', subject: 's' } });
    assert(explicit.some(item => item.pathStyle === 'case-assignment'));
  });

  test('richer result claims replace only their weaker generic endpoint claim', () => {
    const relation = { relation: 'T-subject Agree', anchors: { probe: 't', goal: 's' },
      values: { result: ['third-person singular agreement on T', 'nominative Case on the subject DP'] } };
    const d = dispatch(relation);
    assert.equal(d.facets.filter(facet => facet.recipe.id === 'feature.dependency').length, 2);
    const paths = plan(relation).filter(item => item.kind === 'directed-path');
    assert.equal(paths.filter(item => item.pathStyle === 'case-agree').length, 1);
    assert.equal(paths.filter(item => item.pathStyle === 'case-assignment').length, 1);
    assert(d.evidenceCoverage.fields.every(field => !field.unrecoveredItemIndices.length));
  });

  test('distinct authored fields and repeated list entries retain their evidence even when literals match', () => {
    const distinct = { relation: 'agreement', anchors: { auxiliary: 't', subject: 's', controller: 's' },
      values: { subjectFeatures: 'plural', controllerFeatures: 'plural' } };
    assert(dispatch(distinct).evidenceCoverage.fields.filter(field => field.field === 'values')
      .every(field => !field.unrecoveredItemIndices.length));
    const repeated = { relation: 'feature specification', anchors: { holder: ['s', 's'] }, values: { holder: ['plural', 'plural'] } };
    assert.equal(plan(repeated).find(item => item.kind === 'node-plaque')?.rows.length, 2);
    assert.deepEqual(dispatch(repeated).evidenceCoverage.fields.find(field => field.field === 'values').recognizedBy[0].itemIndices, [0, 1]);
  });

  test('an explicitly covert operation earns the QR path and its named sister scope domain', () => {
    const priorForest = [{ id: 'clause', label: 'TP', children: [
      { id: 'head', label: 'T' }, { id: 'vp', label: 'VP', children: [
        { id: 'verb', label: 'V', word: 'read' }, { id: 'lower', label: 'DP', word: 'a book', lineageId: 'object' }
      ] }
    ] }];
    const currentForest = [{ id: 'outer', label: 'TP', children: [
      { id: 'higher', label: 'DP', word: 'a book', lineageId: 'object', silent: true }, ...structuredClone(priorForest)
    ] }];
    const relation = { relation: 'covert object Internal Merge',
      anchors: { higherOccurrence: 'higher', lowerOccurrence: 'lower', scopeHost: 'clause' }, priorAnchors: { priorSource: 'lower' } };
    const d = dispatchRelationClaims({ relation, currentForest, priorForest, stageIndex: 1, relationIndex: 0 });
    assert(d.facets.some(facet => facet.recipe.id === 'scope.movement'));
    assert(!d.facets.some(facet => facet.recipe.id === 'movement.path'));
    assert.deepEqual(d.evidenceCoverage.fields.find(field => field.key === 'scopeHost').unrecoveredItemIndices, []);
    const stages = [{ statement: '', stageRecord: '', workspaceForest: priorForest, relations: [] },
      { statement: '', stageRecord: '', workspaceForest: currentForest, relations: [relation] }];
    const items = compileRelationRenderPlan(stages).frames[1].items;
    assert(items.some(item => item.kind === 'quantifier-raising'));
    assert.equal(items.find(item => item.kind === 'quantifier-raising').scopeDomainNodeId, 'clause');
    const ordinary = dispatchRelationClaims({ relation: { ...relation, relation: 'object Internal Merge' }, currentForest, priorForest, stageIndex: 1, relationIndex: 0 });
    assert(ordinary.facets.some(facet => facet.recipe.id === 'movement.path'));
    assert(!ordinary.facets.some(facet => facet.recipe.id === 'scope.movement'));
  });
});

const registry = entries => createRelationRegistry({ registryId: 'lookup-test', version: '1', entries });
const entry = (id, name, normalization) => ({ id, version: '1', identities: [{ name, normalization }] });

test('indexed identities retain the declared normalization and cross-mode ambiguity', () => {
  const r = registry([
    entry('exact', 'Exact', 'exact'), entry('case', 'Fold', 'case'),
    entry('spaces', 'Two Words', 'whitespace'), entry('both', 'Fold Spaces', 'case-whitespace')
  ]);
  const bytes = JSON.stringify(r);
  for (const [name, expected] of [['Exact', 'exact'], ['exact', undefined], ['FOLD', 'case'],
    ['  Two\tWords ', 'spaces'], ['two words', undefined], [' FOLD\n SPACES ', 'both'], ['unknown', undefined]]) {
    assert.equal(findRelationRegistryEntry(r, name)?.id, expected, name);
  }
  assert.equal(JSON.stringify(r), bytes, 'lookup state must not alter the serializable registry');
  assert(Object.isFrozen(r));
  const overlap = registry([entry('one', 'Fold', 'exact'), entry('two', 'fold', 'case')]);
  assert.throws(() => findRelationRegistryEntry(overlap, 'Fold'), /Ambiguous registry identity/);
});

test('lookups of caller-owned registry copies observe subsequent edits', () => {
  const original = registry([entry('first', 'First', 'exact')]);
  const copy = structuredClone(original);
  assert.equal(findRelationRegistryEntry(copy, 'First').id, 'first');
  copy.matchers[0].normalizedName = 'Second';
  copy.entries[0].version = '2';
  assert.equal(findRelationRegistryEntry(copy, 'First'), null);
  assert.equal(findRelationRegistryEntry(copy, 'Second').version, '2');
  assert.equal(findRelationRegistryEntry(original, 'First').version, '1');
});

const forbiddenBroadAliases = new Set([
  'agreement',
  'binding',
  'case',
  'control',
  'copy',
  'deletion',
  'domain',
  'ellipsis',
  'focus',
  'licensing',
  'movement',
  'phase',
  'relation',
  'scope'
]);

test('every conservative Tier-1 alias resolves to its documented canonical entry', () => {
  const aliases = [];

  TIER1_RELATION_ALIAS_RECORDS.forEach((record) => {
    const canonical = findRelationRegistryEntry(productionRelationRegistry, record.canonical);
    assert.ok(canonical, `${record.canonical} is not a production identity`);
    assert.ok(record.rationale.trim(), `${record.canonical} has no rationale`);
    assert.ok(record.evidence.trim(), `${record.canonical} has no evidence`);
    assert.ok(record.aliases.length > 0, `${record.canonical} declares no aliases`);

    record.aliases.forEach((alias) => {
      assert.equal(
        findRelationRegistryEntry(productionRelationRegistry, alias)?.id,
        canonical.id,
        `${alias} does not select ${record.canonical}`
      );
      assert.equal(forbiddenBroadAliases.has(alias.toLowerCase()), false, `${alias} is too broad`);
      aliases.push(alias.toLowerCase().trim().replace(/\s+/gu, ' '));
    });
  });

  assert.ok(aliases.length > 0, 'the alias catalog must not be empty');
  assert.equal(new Set(aliases).size, aliases.length, 'the alias catalog repeats a normalized name');
});

test('Tier-1 aliases keep exclusive dispatch and fail malformed explicit claims closed', () => {
  const malformed = dispatchRelation({
    registry: productionRelationRegistry,
    relation: { relation: 'Head Movement', anchors: {} },
    stageIndex: 0,
    relationIndex: 0
  });
  assert.equal(malformed.outcome, 'signature-incomplete');
  assert.equal(findRelationRegistryEntry(productionRelationRegistry, 'Head Movement Theory'), null);
});

test('construction compositions remain outside the Tier-1 alias catalog', () => {
  [
    'Sluicing',
    'Pseudogapping',
    'RemnantEscape',
    'Remnant Escape',
    'Gapping',
    'AntecedentContainedDeletion',
    'Antecedent-Contained Deletion',
    'ACD'
  ].forEach((name) => {
    assert.equal(findRelationRegistryEntry(productionRelationRegistry, name), null, name);
  });
});

test('Phrasal Movement exactly selects the generic curated phrasal trajectory', () => {
  assert.equal(
    findRelationRegistryEntry(productionRelationRegistry, 'Phrasal Movement')?.id,
    'trajectory.phrasal'
  );
  assert.equal(findRelationRegistryEntry(productionRelationRegistry, 'Movement'), null);
});
