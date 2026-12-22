import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import * as d3 from 'd3';
import { normalizeParseBundle } from '../server/babelParser/parseNormalization.js';
import { inspectDerivationWorkspaces } from '../server/babelParser/derivationCompiler.js';
import { applyVizIds, getNodeId } from '../replay/displayIdentity.ts';
import { indexHierarchyNodesByIdAndAliases } from '../replay/replayCanvas.ts';
import { dispatchRelationClaims } from '../replay/relations/tier2RelationDispatch.ts';
import { compileRelationRenderPlan } from '../replay/relations/renderPlanCompiler.ts';
import { planItemDependencyNodeIds } from '../replay/relations/renderPlan.ts';
import { compileLargeAnchorSets } from '../replay/relations/largeAnchorSets.ts';
import { fallbackDrawing } from '../replay/relations/fallbackTopology.ts';
import { collectAuthoredSilentSubtreeIds } from '../replay/relations/authoredSilence.ts';
import { prepareReplay } from '../replay/prepareReplay.ts';
import { checkStepSemantics } from './helpers/replayStepInvariants.mjs';
import { authoredRoleMatcher, findResolvedReplayAnchorsByRoles } from '../replay/relationAnchors.ts';
import { registeredTrajectoryDisplayKind } from '../replay/relations/movementIdentities.ts';
import {
  TRAJECTORY_SOURCE_ROLES,
  TRAJECTORY_TARGET_ROLES,
  PRODUCTION_RENDER_FAMILIES,
  PRODUCTION_SCALAR_VALUE_KEYS
} from '../replay/relations/renderFamilies.ts';
import { bindRelationRoles } from '../replay/relationDispatch/roleBinding.js';
import { productionRelationRegistry } from '../replay/relationDispatch/productionRegistry.js';
import { readFileSync } from 'node:fs';

const leaf = (id, word) => ({ id, label: 'D', word, children: [] });
const state = (workspaceForest, relations = []) => ({ statement: 'An authored state.', stageRecord: 'Identity control.', relations, workspaceForest });
const normalize = stages => normalizeParseBundle({ derivationStages: stages }, 'minimalism', 'Mia herself', 'fixture', true).analyses[0];

test('normalization, references and inspection keep distinct whitespace-bearing IDs', () => {
  const forest = [{ id: ' root ', label: 'TP', children: [leaf('a', 'Mia'), leaf(' a ', 'herself')] }];
  const relation = { relation: 'Binding', anchors: { binder: 'a', dependent: ' a ', domain: ' root ' } };
  const stages = [state(forest, [relation]), state([{ refId: ' root ' }], [relation])];
  const result = normalize(stages);
  assert.deepEqual(result.derivationStages[1].workspaceForest[0].children.map(node => [node.id, node.word]), [['a', 'Mia'], [' a ', 'herself']]);
  assert.deepEqual(inspectDerivationWorkspaces(stages, { sentence: 'Mia herself' }).map(stage => stage.diagnostics), [[], []]);
  const mismatched = structuredClone(stages);
  mismatched[1].workspaceForest[0].refId = 'root';
  assert.throws(() => normalize(mismatched), error => error.failure?.offendingValue === 'root' && /no earlier stage defines/.test(error.message));
  const duplicate = structuredClone(stages);
  duplicate[0].workspaceForest[0].children[1].id = 'a';
  assert.throws(() => normalize(duplicate), /duplicate active node id/);
});

test('relation recognition and plan dependencies require exact anchored IDs', () => {
  const forest = [{ id: ' root ', label: 'TP', children: [leaf(' a ', 'Mia'), leaf('b', 'herself')] }];
  for (const relationName of ['Binding', 'An authored dependency']) {
    const relation = { relation: relationName, anchors: { binder: ' a ', dependent: 'b', domain: ' root ' } };
    const stages = [state(forest, [relation])];
    const dispatch = dispatchRelationClaims({ relation, currentForest: forest, stageIndex: 0, relationIndex: 0 });
    assert(dispatch.claims.some(claim => claim.tier < 3));
    const plan = compileRelationRenderPlan(stages);
    assert(plan.frames[0].items.some(item => item.kind === 'binding-domain'));
    assert(plan.frames[0].items.some(item => planItemDependencyNodeIds(item).includes(' a ')));
    relation.anchors.binder = 'a';
    const mismatched = dispatchRelationClaims({ relation, currentForest: forest, stageIndex: 0, relationIndex: 0 });
    if (relationName !== 'Binding') assert(!mismatched.claims.some(claim => claim.tier < 3));
    assert(!compileRelationRenderPlan(stages).frames[0].items.some(item => item.kind === 'binding-domain'));
    assert(inspectDerivationWorkspaces(stages, { sentence: 'Mia herself' })[0].diagnostics.some(issue => issue.offendingValue === 'a'));
  }
});

test('neutral and large-array participation preserve exact references without repairing mismatches', () => {
  const ids = ['a', ' a ', 'b', ' b ', 'c'];
  const relation = { relation: 'Unclassified relation', anchors: { participants: [...ids, 'c '] } };
  const forest = ids.map(id => leaf(id, 'x'));
  const { sets } = compileLargeAnchorSets([state(forest, [relation])]);
  assert.deepEqual(sets[0].roles[0].anchors.map(anchor => [anchor.nodeId, anchor.resolved]), [...ids.map(id => [id, true]), ['c ', false]]);
  const neutral = fallbackDrawing({ relation: 'Unclassified relation', anchors: { source: ' a ', target: 'a' } });
  assert.deepEqual(neutral.marks.map(mark => mark.witness), [' a ', 'a']);
});

test('D3 identity allocation and geometry lookup retain distinct exact names and ambiguous aliases', () => {
  const root = d3.hierarchy({ id: 'root', children: [{ id: 'a' }, { id: ' a ' }, { id: 'n1' }, { id: '', aliasIds: [' n2 '] }, { id: 'other', aliasIds: [' a '] }] });
  applyVizIds(root);
  assert.deepEqual(root.children.slice(0, 3).map(getNodeId), ['a', ' a ', 'n1']);
  assert.equal(getNodeId(root.children[3]), 'n2');
  const index = indexHierarchyNodesByIdAndAliases(root.descendants());
  assert.equal(index.get('a'), root.children[0]);
  assert.equal(index.get(' n2 '), root.children[3]);
  assert(!index.has(' a '), 'a genuinely shared alias remains ambiguous');
});

const phrase = silent => ({ id: 'site', label: 'VP', ...(silent ? { silent: true } : {}), children: [
  { id: 'verb', label: 'V', word: 'read' },
  { id: 'object', label: 'DP', silent: false, children: [
    { id: 'determiner', label: 'D', word: 'the' }, { id: 'noun', label: 'N', word: 'book' }
  ] }
] });
const stage = (site, relations) => ({ statement: 'A completed state', stageRecord: 'An authored record', relations,
  workspaceForest: [{ id: 'root', label: 'TP', children: [{ id: 'subject', label: 'D', word: 'Leo' }, site] }] });

test('ellipsis ghosting inherits authored phrase silence in both tiers and later stages', () => {
  for (const relation of [
    { relation: 'Ellipsis', anchors: { domain: 'site' } },
    { relation: 'An open claim', anchors: { ellipsisDomain: 'site' } }
  ]) {
    const initial = stage(phrase(true), [relation]);
    const later = stage(phrase(true), []);
    later.workspaceForest[0].children[1].children[1].children.push({ id: 'modifier', label: 'A', word: 'old' });
    const plan = compileRelationRenderPlan([initial, later]);
    assert.deepEqual(plan.frames[0].items.find(item => item.kind === 'ellipsis-site').ghostNodeIds,
      ['site', 'verb', 'object', 'determiner', 'noun']);
    assert.deepEqual(plan.frames[1].items.find(item => item.kind === 'ellipsis-site').ghostNodeIds,
      ['site', 'verb', 'object', 'determiner', 'noun', 'modifier']);
    assert.equal(initial.workspaceForest[0].children[1].children[0].silent, undefined);
  }
});

test('ghost collection does not silence overt siblings or an overt ellipsis target', () => {
  const root = stage(phrase(true), []).workspaceForest[0];
  assert.deepEqual(collectAuthoredSilentSubtreeIds(root), ['site', 'verb', 'object', 'determiner', 'noun']);
  assert.deepEqual(collectAuthoredSilentSubtreeIds(phrase(false)), []);
  const plan = compileRelationRenderPlan([stage(phrase(false), [{ relation: 'Open claim', anchors: { ellipsisDomain: 'site' } }])]);
  assert.equal(plan.frames[0].items.some(item => item.kind === 'ellipsis-site'), false);
});

describe('Lineage introduced at movement', () => {
  // Claude Opus 5.5 (opus-stress batch, s29-fr-wh-in-situ) raised an in-situ wh-phrase
  // covertly to Spec-CP and gave the in-situ phrase its lineage only at that stage, as
  // the contract allows when the first copy is made. Restoring the source to its
  // preceding form, which has no lineage, failed the movement's lineage check, so the
  // landing stayed in the stage's construction forest: CP gained it as an attachment
  // and Replay played an empty Project CP step before the movement's moment.
  const leaf = (id, label, word, extra = {}) => ({ id, label, children: [], ...(word === null ? { silent: true } : { word }), ...extra });
  const node = (id, label, children, extra = {}) => ({ id, label, children, ...extra });
  const whPhrase = (id, extra = {}) => node(id, 'NP', [leaf(`${id}-n`, 'N', 'qui', extra.silent ? { silent: true } : {})], extra.lineage ? { lineageId: 'qui' } : {});
  const clause = object => node('cbar', "C'", [leaf('c', 'C', null), node('ip', 'IP', [leaf('tu', 'N', 'tu'),
    node('vp', 'VP', [leaf('v', 'V', 'vois'), object])])]);
  const stages = [
    { statement: 'Build the question with qui in situ.', stageRecord: 'In situ.', relations: [{ relation: 'clause typing', anchors: { typer: 'c', clause: 'cp' } }],
      workspaceForest: [node('cp', 'CP', [clause(whPhrase('np'))])] },
    { statement: 'At LF, qui raises covertly to Spec-CP.', stageRecord: 'Covert movement.',
      relations: [{ relation: 'LF wh-movement', anchors: { landing: 'np-lf', source: 'np' } }],
      workspaceForest: [node('cp', 'CP', [{ ...whPhrase('np-lf', { lineage: true }), silent: true }, clause(whPhrase('np', { lineage: true }))])] }
  ];
  const record = { sentence: 'tu vois qui', derivationStages: stages };

  test('a lineage the movement stage declares on its in-situ source does not leave the landing to construction', () => {
    const replay = prepareReplay({ ...structuredClone(record), includePlayback: true }), steps = replay.playbackSteps;
    const stageSteps = steps.filter(step => step.replayFrameIndex === 1);
    assert.deepEqual(stageSteps.map(step => step.replayKind), ['relation', 'macro'], 'the stage plays its movement moment and its record only');
    assert(replay.relationRenderPlan.frames[1].items.some(item => item.kind === 'trajectory' && item.sourceNodeId === 'np' && item.targetNodeId === 'np-lf'));
    assert.deepEqual(checkStepSemantics(replay, record), []);
  });
});

const spellings = (words) => [words.join(' '), words.join('-'), words.join('_'),
  words.map((word, index) => index ? word[0].toUpperCase() + word.slice(1) : word).join(''),
  words.map(word => word[0].toUpperCase() + word.slice(1)).join(' ')];

test('renderer role lists match an authored role however its words are cased or separated', () => {
  const source = authoredRoleMatcher(TRAJECTORY_SOURCE_ROLES), target = authoredRoleMatcher(TRAJECTORY_TARGET_ROLES);
  for (const role of spellings(['lower', 'copy'])) assert.ok(source(role), role);
  for (const role of spellings(['lower', 'occurrence'])) assert.ok(source(role), role);
  for (const role of spellings(['landing', 'site'])) assert.ok(target(role), role);
  for (const role of ['lowercopy', 'copy lower', 'lower copy site', '']) assert.equal(source(role), false, role);
  const anchors = [{ role: 'Lower Copy', nodeId: 'low' }, { role: 'higher-copy', nodeId: 'high' }, { role: 'host', nodeId: 'h' }];
  assert.deepEqual(findResolvedReplayAnchorsByRoles(anchors, TRAJECTORY_SOURCE_ROLES).map(anchor => anchor.nodeId), ['low']);
  assert.deepEqual(findResolvedReplayAnchorsByRoles(anchors, TRAJECTORY_TARGET_ROLES).map(anchor => anchor.nodeId), ['high']);
});

test('a registered trajectory recognizes its endpoint roles in any of their spellings', () => {
  for (const [lower, higher] of [['lowerCopy', 'higherCopy'], ['lower copy', 'higher copy'], ['Lower-Copy', 'Higher_Copy']])
    assert.equal(registeredTrajectoryDisplayKind('HeadMove', { [lower]: 'low', [higher]: 'high' }), 'head', `${lower} / ${higher}`);
  assert.equal(registeredTrajectoryDisplayKind('HeadMove', { lowerOccurrence: 'low', higherCopy: 'high' }), 'head');
  assert.equal(registeredTrajectoryDisplayKind('HeadMove', { lower: 'low', higher: 'high' }), '', 'other words are not endpoint roles');
});

describe('Drawing literal cardinality', () => {
  const forest = [{ id: 'domain', label: 'TP', children: ['a', 'b', 'c'].map(id => ({ id, label: 'D', word: id })) }];
  const stage = relations => ({ statement: 'A state.', stageRecord: 'The authored state.', workspaceForest: forest, relations });

  test('every native single-literal slot diagnoses lists without selecting or changing their entries', () => {
    let checks = 0;
    for (const entry of productionRelationRegistry.entries) {
      const family = PRODUCTION_RENDER_FAMILIES[entry.id]?.family;
      for (const key of PRODUCTION_SCALAR_VALUE_KEYS[family] || []) {
        for (const literals of [['blocked', 'blocked'], ['blocked', 'failed']]) {
          const relation = { relation: entry.identities[0].name, anchors: {}, values: { [key]: literals } };
          const before = structuredClone(relation);
          const result = bindRelationRoles(relation, entry, forest);
          const issue = result.issues.find(issue => issue.kind === 'drawing-value-cardinality' && issue.role === key);
          assert.ok(issue, `${entry.id}.${key}`);
          assert.deepEqual(issue.offendingValue, literals);
          assert.equal(issue.observedItems, 2);
          assert.deepEqual(relation, before);
          assert.deepEqual(result.relation.values, relation.values);
          checks++;
        }
        const single = { relation: entry.identities[0].name, anchors: {}, values: { [key]: ['blocked'] } };
        assert.equal(bindRelationRoles(single, entry, forest).issues.some(issue => issue.kind === 'drawing-value-cardinality'), false);
      }
    }
    assert.ok(checks > 50);
  });

  test('a Case list stays intact in fallback instead of painting its first value as the whole claim', () => {
    const relation = { relation: 'CaseAssignment', anchors: { assigner: 'a', bearer: 'b' }, values: { case: ['nominative', 'accusative'] } };
    const plan = compileRelationRenderPlan([stage([relation])]);
    assert.equal(plan.frames[0].items.some(item => item.pathStyle === 'case-assignment'), false);
    const fallback = plan.frames[0].items.find(item => item.kind === 'fallback');
    assert.ok(fallback);
    assert.deepEqual(fallback.relationRef.values, relation.values);
    const claim = dispatchRelationClaims({ relation, currentForest: forest, stageIndex: 0, relationIndex: 0 });
    assert.ok(claim.tier1Dispatch.signatureIssues.some(issue => issue.kind === 'drawing-value-cardinality'));
  });

  test('Agree keeps its complete plaque when the Case companion curve cannot carry all its values', () => {
    const assignment = { relation: 'CaseAssignment', anchors: { assigner: 'a', bearer: 'b' }, values: { case: 'nominative' } };
    for (const values of [
      { feature: ['person', 'number'], value: ['third', 'singular'] },
      { feature: 'person', value: 'third', locality: 'The model authored this qualification.' },
      { feature: [], value: 'third' }
    ]) {
      const agree = { relation: 'Agree', anchors: { probe: 'b', goal: 'c' }, values };
      for (const relations of [[assignment, agree], [agree, assignment]]) {
        const plan = compileRelationRenderPlan([stage(relations)]);
        assert.ok(plan.frames[0].items.some(item => item.pathStyle === 'case-assignment'));
        assert.equal(plan.frames[0].items.some(item => item.pathStyle === 'case-agree'), false);
        const plaque = plan.frames[0].items.find(item => item.kind === 'node-plaque' && item.relationRef.relation === 'Agree');
        assert.ok(plaque);
        assert.deepEqual(plaque.relationRef.values, values);
        assert.equal(plaque.relationRef.relationIndex, relations.indexOf(agree));
        for (const literal of Object.values(values).flat()) assert.ok(JSON.stringify(plaque.rows).includes(literal));
      }
    }
    const plan = compileRelationRenderPlan([stage([assignment,
      { relation: 'Agree', anchors: { probe: 'b', goal: 'c' }, values: { feature: ['person'], value: 'third' } }
    ])]);
    assert.ok(plan.frames[0].items.some(item => item.pathStyle === 'case-agree' && item.featureRow.value === 'third'));

    const mixed = compileRelationRenderPlan([stage([assignment, {
      relation: 'Agree', anchors: { probe: 'b', goal: 'c', domain: 'domain' },
      values: { feature: 'phi', value: '3sg', label: 'domain text' }
    }])]);
    assert.ok(mixed.frames[0].items.some(item => item.tier2FacetId === 'domain.annotation'));
    assert.ok(mixed.frames[0].items.some(item => item.kind === 'node-plaque' && item.relationRef.relation === 'Agree'),
      'both sides of composition must consult the same original, even after another facet consumes a value');
  });

  test('a full-row drawing keeps literal lists without selecting one as its title', () => {
    const relation = { relation: 'PhrasalSpellOut', anchors: { phrase: 'domain' }, values: { exponent: ['one', 'two'] } };
    const plan = compileRelationRenderPlan([stage([relation])]);
    const plaque = plan.frames[0].items.find(item => item.plaqueStyle === 'spellout-label');
    assert.ok(plaque);
    assert.equal(plaque.title, '');
    assert.deepEqual(plaque.rows.map(row => row.value), ['one', 'two']);
  });

  test('Tier 2 binding indices require one value, while the original list survives', () => {
    const relation = { relation: 'An open dependency', anchors: { binder: 'a', dependent: 'b', domain: 'domain' }, values: { index: ['x', 'y'] } };
    const dispatch = value => dispatchRelationClaims({ relation: { ...relation, values: { index: value } }, currentForest: forest, stageIndex: 0, relationIndex: 0 });
    assert.ok(dispatch('x').facets.some(facet => facet.recipe.id === 'binding.dependency'));
    assert.equal(dispatch(['x', 'y']).facets.some(facet => facet.recipe.id === 'binding.dependency'), false);
    const plan = compileRelationRenderPlan([stage([relation])]);
    assert.ok(plan.frames[0].items.some(item => item.kind === 'fallback' && JSON.stringify(item.relationRef.values).includes('y')));
  });

  test('Tier 2 covert movement does not choose one authored index from a list', () => {
    const currentForest = [{ id: 'root', label: 'XP', children: [
      { id: 'lower', label: 'DP', lineageId: 'same', silent: true },
      { id: 'higher', label: 'DP', lineageId: 'same', word: 'some' }
    ] }];
    const dispatch = index => dispatchRelationClaims({ relation: {
      relation: 'Open movement', anchors: { 'covert source': 'lower', 'covert landing': 'higher' }, values: { index }
    }, currentForest, stageIndex: 0, relationIndex: 0 });
    assert.ok(dispatch('k').facets.some(facet => facet.recipe.id === 'scope.movement'));
    assert.equal(dispatch(['k', 'l']).facets.some(facet => facet.recipe.id === 'scope.movement'), false);
  });
});

const german = JSON.parse(readFileSync(new URL('../fixtures/replay-regressions/german-paired-case.json', import.meta.url)));
const spanish = JSON.parse(readFileSync(new URL('../fixtures/replay-regressions/single-participant-properties.json', import.meta.url)));
const nominal = [{ id: 'dp', label: 'DP', children: [{ id: 'd', label: 'D' }, { id: 'np', label: 'NP', children: [
  { id: 'ap', label: 'AP', children: [{ id: 'a', label: 'A' }] }, { id: 'n', label: 'N' }
] }] }];
const concord = { relation: 'Attributive concord', anchors: { adjective: 'a', determiner: 'd', noun: 'n' },
  values: { case: 'accusative', number: 'singular', gender: 'masculine' } };
const finite = [{ id: 't', label: 'T' }, { id: 'v', label: 'V' }];
const specification = { relation: 'finite feature specification', anchors: { inflection: 't' },
  values: { agreement: 'third-person singular', mood: 'indicative', tense: 'past' } };
const plan = (relation, workspaceForest) => compileRelationRenderPlan([
  { statement: '', stageRecord: '', workspaceForest, relations: [relation] }
]).frames[0].items;
const caseSharing = (r = concord, forest = nominal) => plan(r, forest).filter(item => item.linkStyle === 'feature-sharing' && item.label.includes('accusative'));
const propertyRows = (r = specification, forest = finite) => plan(r, forest).filter(item => item.kind === 'node-plaque').flatMap(item => item.rows ?? []);

test('saved attributive concord includes literal Case on the existing nominal collection', () => {
  const stage = german.examples.find(example => example.model === 'gpt-6.1-sol').stage;
  const relation = stage.relations[4], original = structuredClone(stage), items = plan(relation, stage.workspaceForest);
  const sharing = items.filter(item => item.linkStyle === 'feature-sharing');
  assert.equal(sharing.length, 1);
  for (const literal of ['accusative', 'masculine', 'singular']) assert(sharing[0].label.includes(literal));
  assert.equal(items.some(item => item.pathStyle === 'case-assignment'), false);
  assert.deepEqual(stage, original);
});

test('asserted concord reuses exact nominal membership and never invents Case direction', () => {
  for (const label of ['concord', 'nominal concord', 'attributive concord', 'adjectival concord', 'determiner concord']) {
    const r = { ...concord, relation: label };
    assert.equal(caseSharing(r).length, 1, label);
    assert.equal(plan(r, nominal).some(item => item.kind === 'directed-path'), false);
  }
  for (const r of [
    ...['nominal properties', 'notes about concord', 'possible concord', 'denied concord', 'failed concord',
      'concord if licensed', 'concord; Case assignment denied'].map(relation => ({ ...concord, relation })),
    ...['denied', 'failed', 'pending', 'unknown'].map(status => ({ ...concord, values: { ...concord.values, status } })),
    { ...concord, anchors: { ...concord.anchors, controller: 'n' } },
    { ...concord, anchors: { ...concord.anchors, adjective: 'missing' } }
  ]) assert.equal(caseSharing(r).length, 0, JSON.stringify(r));
  assert.equal(caseSharing(concord, [...nominal, { id: 'n', label: 'N' }]).length, 0);
  assert.equal(caseSharing(concord, [{ id: 'a', label: 'A' }, { id: 'd', label: 'D' }, { id: 'n', label: 'N' }]).length, 0);
});

test('both saved finite specifications retain the mood row at their one exact inflection owner', () => {
  for (const stage of spanish.stages) {
    const relation = stage.relations[2], original = structuredClone(stage);
    const rows = propertyRows(relation, stage.workspaceForest);
    assert.equal(rows.filter(row => row.value === 'indicative').length, 1);
    assert(plan(relation, stage.workspaceForest).filter(item => item.rows?.some(row => row.value === 'indicative'))
      .every(item => JSON.stringify(item.anchorNodeIds) === JSON.stringify([relation.anchors.inflection])));
    assert.equal(plan(relation, stage.workspaceForest).some(item => item.kind === 'directed-path'), false);
    assert.deepEqual(stage, original);
  }
});

test('single-participant grammatical properties stay literal and cannot license assignment', () => {
  for (const property of ['mood', 'aspect', 'voice', 'polarity', 'definiteness', 'finiteness']) {
    const relation = { relation: 'property specification', anchors: { owner: 't' }, values: { [property]: 'opaque authored value' } };
    const items = plan(relation, finite);
    assert.equal(items.filter(item => item.kind === 'node-plaque').flatMap(item => item.rows ?? []).filter(row => row.value === 'opaque authored value').length, 1, property);
    assert.equal(items.some(item => item.kind === 'directed-path'), false);
    assert.equal(propertyRows({ ...relation, anchors: { owner: 't', otherOwner: 'v' } },
      [{ id: 't', label: 'T' }, { id: 'v', label: 'T' }]).some(row => row.value === 'opaque authored value'), false);
  }
  for (const r of [
    { ...specification, anchors: { inflection: ['t', 'v'] } },
    { ...specification, anchors: { inflection: 'missing' } },
    { ...specification, anchors: { inflection: 't', verb: 'v' } },
    ...['Denied specification', 'Possible specification', 'specification if licensed'].map(relation => ({ ...specification, relation })),
    ...['denied', 'failed', 'pending', 'unknown'].map(status => ({ ...specification, values: { ...specification.values, status } }))
  ]) assert.equal(propertyRows(r).some(row => row.value === 'indicative'), false, JSON.stringify(r));
  assert.equal(propertyRows(specification, [...finite, { id: 't', label: 'T' }]).some(row => row.value === 'indicative'), false);
  assert.equal(plan({ ...specification, relation: 'CaseAssignment' }, finite).some(item => item.pathStyle === 'case-assignment'), false);
});

test('a literal mood row does not establish neighboring lexical form or inflection claims', () => {
  for (const relation of ['A description', 'Auxiliary support', 'property specification', 'finite feature specification']) {
    const record = { relation, anchors: { owner: 't' }, values: { mood: 'indicative', form: 'does', inflection: 'past' } };
    const rows = propertyRows(record);
    assert.equal(rows.filter(row => row.label === 'mood' && row.value === 'indicative').length, 1, relation);
    assert(!rows.some(row => row.label === 'form' || row.label === 'inflection'), relation);
    assert(!plan(record, finite).some(item => item.kind === 'directed-path'), relation);
  }
});
