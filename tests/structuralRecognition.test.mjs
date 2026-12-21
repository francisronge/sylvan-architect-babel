import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import { compileRelationRenderPlan } from '../replay/relations/renderPlanCompiler.ts';
import {
  SAFE_STRUCTURAL_RULES,
  recognizeStructurally,
  structuralRecognitionRules
} from '../replay/relations/structuralRecognition.ts';
import { structuralSignature } from '../replay/relations/structuralSignature.ts';
import { dispatchStageRelations, dispatchRelationClaims } from '../replay/relations/tier2RelationDispatch.ts';
import { withStructuralRecognition } from './helpers/structuralRecognitionSwitch.mjs';
import { buildTier2FacetEvidence } from '../replay/relations/relationEvidence.ts';
import { TIER2_VALUE_SYNONYMS } from '../replay/relations/tier2Synonyms.ts';

process.env.BABEL_STRUCTURAL_RECOGNITION = '1';

const leaf = (id, label, extra = {}) => ({ id, label, word: id, children: [], ...extra });
const node = (id, label, children, extra = {}) => ({ id, label, children, ...extra });
const stage = (workspaceForest, relations = []) => ({ statement: 'state', stageRecord: 'record', relations, workspaceForest });
const reading = (relation, current, prior) => recognizeStructurally(structuralSignature({ relation, currentForest: current, priorForest: prior }), relation);
const rules = (result) => result.claims.map(claim => claim.rule);

// Explicit X-bar adjunction: VP over VP and AdvP, built in this stage.
const host = () => node('vp1', 'VP', [leaf('run', 'V')]);
const adverb = () => node('adv', 'AdvP', [leaf('fast', 'Adv')]);
const adjoined = [node('vp2', 'VP', [host(), adverb()])];
const beforeAdjunction = [host(), adverb()];

test('the safe rules apply unless switched off, and the switch is read in one place', () => {
  // The fork is measured safe but stays off: structure cannot tell an adjunct from a scope domain.
  const defaults = ['identity.shared-lineage', 'plaque.single-host'];
  assert.ok(defaults.every(rule => SAFE_STRUCTURAL_RULES.includes(rule)));
  assert.deepEqual(withStructuralRecognition(undefined, () => [...structuralRecognitionRules()]), defaults);
  assert.equal(withStructuralRecognition('0', () => structuralRecognitionRules().size), 0);
  assert.deepEqual(withStructuralRecognition('1', () => [...structuralRecognitionRules()]), defaults);
  assert.deepEqual(withStructuralRecognition('fork.two-segment,unknown', () => [...structuralRecognitionRules()]), ['fork.two-segment']);
});

test('a two-segment adjunction reads as a fork whatever the relation and roles are called', () => {
  for (const [name, anchors] of [
    ['UnregisteredModification', { modifier: 'adv', modifiedPredicate: 'vp1' }],
    ['时间修饰', { 修饰语: 'adv', 被修饰对象: 'vp1' }],
    ['x', { p: 'vp1', q: 'adv' }]
  ]) {
    const result = reading({ relation: name, anchors }, adjoined, beforeAdjunction);
    assert.deepEqual(rules(result), ['fork.two-segment'], name);
    assert.deepEqual(result.claims[0].picture, { family: 'fork', nodes: ['adv', 'vp1'] });
  }
});

test('unmarked sister projections and head-complement pairs stay neutral', () => {
  // Bare Phrase Structure labels do not distinguish a specifier from an adjunct.
  const bare = [node('v2', 'V', [node('v1', 'V', [leaf('see', 'V'), leaf('it', 'D')]), leaf('now', 'Adv')])];
  const unmarked = reading({ relation: 'r', anchors: { a: 'v1', b: 'now' } }, bare);
  assert.deepEqual(rules(unmarked), []);
  assert.equal(unmarked.abstentions[0].configuration, 'unmarked-sister-projection');
  const complement = reading({ relation: 'r', anchors: { a: 'see', b: 'it' } }, bare);
  assert.deepEqual(rules(complement), []);
  assert.equal(complement.abstentions[0].configuration, 'head-complement');
});

test('a same-category specifier beside a projection of its mother is not an adjunction', () => {
  // DP over a possessor DP and D′: the DP daughter repeats the mother's level, but D′ projects the mother.
  const possessive = [node('dp', 'DP', [node('poss', 'DP', [leaf('kim', 'D')]), node('dbar', "D'", [leaf('s', 'D'), leaf('book', 'NP')])])];
  const result = reading({ relation: 'r', anchors: { a: 'poss', b: 'dbar' } }, possessive, possessive);
  assert.deepEqual(rules(result), []);
  assert.equal(result.abstentions[0].configuration, 'same-category-sisters');
});

test('without a previous stage, occurrences of a multi-occurrence lineage may be created here', () => {
  const tree = [node('cp', 'CP', [leaf('wh', 'DP', { lineageId: 'w' }), node('tp', 'TP', [leaf('t', 'DP', { lineageId: 'w', silent: true })])])];
  const identity = reading({ relation: 'r', anchors: { upper: 'wh', lower: 't' } }, tree);
  assert.deepEqual(rules(identity), []);
  assert(identity.abstentions.some(entry => entry.configuration === 'lineage-at-occurrence-creation'));
  // An adjoined phrase whose lineage has another occurrence may be a landing.
  const scrambled = [node('tp2', 'TP', [leaf('obj', 'DP', { lineageId: 'o' }), node('tp1', 'TP', [leaf('v', 'V'), leaf('low', 'DP', { lineageId: 'o', silent: true })])])];
  const landing = reading({ relation: 'r', anchors: { a: 'tp1', b: 'obj' } }, scrambled);
  assert.deepEqual(rules(landing), []);
  assert.equal(landing.abstentions[0].configuration, 'lineage-at-occurrence-creation');
  assert.deepEqual(rules(reading({ relation: 'r', anchors: { a: 'tp1', b: 'obj' } }, scrambled, scrambled)), ['fork.two-segment']);
});

test('values on one host form a plaque; values without a structural owner stay unattributed', () => {
  const tree = [node('tp', 'TP', [leaf('subj', 'DP'), node('tbar', "T'", [leaf('t', 'T[past]'), leaf('vp', 'VP')])])];
  const single = reading({ relation: 'r', anchors: { head: 't' }, values: { tense: 'past', note: 'prose' } }, tree);
  assert.deepEqual(single.claims.map(claim => [claim.rule, claim.picture.nodes, claim.values.map(value => value.key)]),
    [['plaque.single-host', ['t'], ['tense', 'note']]]);
  const pair = reading({ relation: 'r', anchors: { probe: 't', goal: 'subj' }, values: { features: 'phi' } }, tree);
  assert.deepEqual(rules(pair), []);
  assert(pair.abstentions.some(entry => entry.configuration === 'unattributed-values'));
  // The contract pairs a values entry with the anchor entry of the same name.
  const paired = reading({ relation: 'r', anchors: { goal: 'subj', probe: 't' }, values: { goal: 'nominative' } }, tree);
  assert.deepEqual(paired.claims.map(claim => [claim.rule, claim.picture.nodes]), [['plaque.paired-entry', ['subj']]]);
});

test('occurrences of one lineage read as identity only when this stage does not create one', () => {
  const prior = [node('cp', 'CP', [leaf('wh', 'DP', { lineageId: 'w' }), node('tp', 'TP', [leaf('t', 'DP', { lineageId: 'w', silent: true })])])];
  const relation = { relation: 'r', anchors: { upper: 'wh', lower: 't' } };
  assert.deepEqual(rules(reading(relation, prior, prior)), ['identity.shared-lineage']);
  const created = reading(relation, prior, [node('tp', 'TP', [leaf('t', 'DP', { lineageId: 'w' })])]);
  assert.deepEqual(rules(created), []);
  // The silenced lower copy is a chain member, not an ellipsis site.
  assert.deepEqual(created.abstentions.map(entry => entry.configuration), ['silenced-chain-member', 'lineage-at-occurrence-creation']);
});

test('the fork draws only when named; by default the adjunction stays neutral', () => {
  const stages = [stage(beforeAdjunction), stage(adjoined, [{ relation: 'UnregisteredModification', anchors: { 修饰语: 'adv', 被修饰对象: 'vp1' } }])];
  const off = withStructuralRecognition('0', () => compileRelationRenderPlan(stages));
  const own = (plan) => plan.frames[1].items.filter(item => item.relationRef.stageIndex === 1);
  assert.deepEqual(own(off).map(item => item.kind), ['fallback']);
  assert.deepEqual(own(withStructuralRecognition(undefined, () => compileRelationRenderPlan(stages))), own(off));
  const on = withStructuralRecognition('fork.two-segment', () => compileRelationRenderPlan(stages));
  const fork = own(on).find(item => item.claimTier === 2);
  assert.equal(fork.tier2FacetId, 'pair-merge');
  assert.deepEqual(fork.tier2OutputPieces, ['Branch overlay']);
  assert.deepEqual(fork.pairs, [{ fromNodeId: 'adv', toNodeId: 'vp1' }]);
  // An explicit empty rule set overrides the environment.
  const explicit = withStructuralRecognition('fork.two-segment', () => dispatchStageRelations(stages, { structuralRules: new Set() }));
  assert.deepEqual(explicit[1][0].facets, []);
});

test('structure never adds to a registered relation or to an envelope that already earned a claim', () => {
  const stages = [stage(beforeAdjunction), stage(adjoined, [{ relation: 'PairMerge', anchors: { a: 'adv', b: 'vp1' } }])];
  const off = withStructuralRecognition('0', () => JSON.stringify(compileRelationRenderPlan(stages)));
  assert.equal(withStructuralRecognition('all', () => JSON.stringify(compileRelationRenderPlan(stages))), off);
});

test('structure never draws a repeated anchor list or a claim its author denies, requires, supposes or conditions', () => {
  const hostOnly = [node('vp', 'VP', [leaf('verb', 'V')])];
  const plaques = relation => compileRelationRenderPlan([stage(hostOnly, [relation])]).frames[0].items
    .filter(item => item.kind === 'node-plaque');
  const record = { relation: 'An open note', anchors: { host: 'verb' }, values: { note: 'opaque' } };
  assert.equal(plaques(record).length, 1);
  assert.equal(reading({ ...record, anchors: { host: ['verb', 'verb'] } }, hostOnly).abstentions[0].configuration,
    'unresolved-or-repeated-anchor');
  for (const relation of ['No open note', 'Failed open note', 'Possible open note', 'Required open note',
    'open note was never established', 'open note if licensed'])
    assert.equal(plaques({ ...record, relation }).length, 0, relation);
  assert.equal(plaques({ ...record, values: { ...record.values, status: 'pending' } }).length, 0);
  assert.equal(plaques({ ...record, anchors: { host: ['verb', 'verb'] } }).length, 0);
});

test('a structure-only plaque yields to another relation that anchors its host and draws', () => {
  const forest = [node('tp', 'TP', [leaf('t', 'T'), leaf('subj', 'DP')])];
  const plan = relations => compileRelationRenderPlan([stage(forest, relations)]).frames[0].items;
  const note = { relation: 'An open note', anchors: { host: 'subj' }, values: { note: 'opaque' } };
  const caseClaim = { relation: 'CaseAssignment', anchors: { assigner: 't', bearer: 'subj' }, values: { feature: 'Case', value: 'NOM' } };
  assert.ok(plan([note]).some(item => item.kind === 'node-plaque' && item.relationRef.relationIndex === 0));
  const shared = plan([note, caseClaim]);
  assert.ok(!shared.some(item => item.kind === 'node-plaque' && item.relationRef.relationIndex === 0), 'the note yields');
  assert.ok(shared.some(item => item.kind === 'fallback' && item.relationRef.relationIndex === 0));
  assert.deepEqual(shared.filter(item => item.relationRef.relationIndex === 1),
    withStructuralRecognition('0', () => plan([note, caseClaim])).filter(item => item.relationRef.relationIndex === 1), 'the drawing claim is unchanged');
});

test('a later stage withdraws a structure-only plaque only by drawing a plaque on its node', () => {
  const forest = [node('vp', 'VP', [leaf('v', 'V'), leaf('obj', 'DP')])];
  const frames = stages => compileRelationRenderPlan(stages.map(relations => stage(forest, relations))).frames;
  const kinds = items => items.map(item => `${item.relationRef.stageIndex}:${item.relationRef.relationIndex}:${item.kind}`);
  const note = host => ({ relation: 'An open note', anchors: { host }, values: { note: 'opaque' } });
  const theta = { relation: 'theta assignment', anchors: { assigner: 'v', argument: 'obj' }, values: { role: 'theme' } };
  const caseClaim = { relation: 'CaseAssignment', anchors: { assigner: 'v', bearer: 'obj' }, values: { feature: 'Case', value: 'ACC' } };
  // A later line ending on the node leaves the plaque, which persists beside it.
  assert.deepEqual(kinds(frames([[note('obj')], [caseClaim]])[1].items), ['1:0:directed-path', '0:0:node-plaque']);
  // A later drawing whose plaque is on another node leaves it too.
  assert.ok(frames([[note('obj')], [theta]])[0].items.some(item => item.kind === 'node-plaque'));
  // A later plaque on the same node withdraws it, and the later drawing is unchanged.
  assert.deepEqual(kinds(frames([[note('v')], [theta]])[0].items), ['0:0:fallback']);
  assert.deepEqual(frames([[note('v')], [theta]])[1].items, withStructuralRecognition('0', () => frames([[note('v')], [theta]]))[1].items);
  // Earlier and same-stage drawings on the node still take precedence.
  assert.deepEqual(kinds(frames([[caseClaim], [note('obj')]])[1].items), ['0:0:directed-path', '1:0:fallback']);
  assert.deepEqual(kinds(frames([[note('v'), { ...note('v'), relation: 'Another open note' }]])[0].items), ['0:0:fallback', '0:1:fallback']);
});

test('identity needs separate occurrences, and a fork needs each daughter in its own entry', () => {
  // One occurrence of the lineage inside another is a part of it, not a second occurrence.
  const nested = [node('cp', 'CP', [node('outer', 'DP', [leaf('inner', 'DP', { lineageId: 'w' })], { lineageId: 'w' }), leaf('c', 'C')])];
  assert.deepEqual(rules(reading({ relation: 'r', anchors: { upper: 'outer', lower: 'inner' } }, nested, nested)), []);
  // The same three nodes read as a fork only when the host is its entry's sole item.
  assert.deepEqual(rules(reading({ relation: 'r', anchors: { a: 'vp1', b: 'adv', c: 'vp2' } }, adjoined, beforeAdjunction)), ['fork.two-segment']);
  assert.deepEqual(rules(reading({ relation: 'r', anchors: { a: ['vp1', 'vp2'], b: 'adv' } }, adjoined, beforeAdjunction)), []);
});

describe('Participant form properties', () => {
  const leaf = (id, label, word) => ({ id, label, word, children: [] });
  const forest = [leaf('particle', 'I[future]', 'θα'), leaf('verb', 'V[perfective, nonpast]', 'διαβάσει')];
  const relation = { relation: 'future-and-dependent-verb-licensing', anchors: { particle: 'particle', verb: 'verb' },
    values: { verbForm: 'dependent perfective nonpast', interpretation: 'future with perfective aspect' } };
  const inspect = (record = relation, workspaceForest = forest) => {
    const stage = { statement: 'Current state', stageRecord: '', workspaceForest, relations: [record] };
    const before = structuredClone(stage);
    const plan = compileRelationRenderPlan([stage]);
    const dispatch = dispatchRelationClaims({ relation: record, currentForest: workspaceForest, stageIndex: 0, relationIndex: 0 });
    assert.deepEqual(stage, before);
    return { items: plan.frames[0].items, dispatch };
  };
  const rowPlaques = (record, nodes, label) => inspect(record, nodes).items.filter(item =>
    item.kind === 'node-plaque' && item.rows.some(row => row.label === label));

  test('an exact participant-qualified form is a property, without an inferred licensing path or rewrite', () => {
    const { items, dispatch } = inspect();
    const plaques = items.filter(item => item.kind === 'node-plaque');
    assert.equal(plaques.length, 1);
    assert.deepEqual(plaques[0].anchorNodeIds, ['verb']);
    assert.deepEqual(plaques[0].rows, [{ label: 'verbForm', value: 'dependent perfective nonpast' }]);
    assert(!items.some(item => item.kind === 'directed-path' || item.plaqueStyle === 'realization'));
    for (const key of ['particle', 'interpretation']) {
      assert.deepEqual(dispatch.evidenceCoverage.fields.find(field => field.key === key)?.unrecoveredItemIndices, [0]);
    }
  });

  test('form properties retain exact participant and item ownership', () => {
    const record = { relation: 'Current properties', anchors: { verb: ['verb', 'other'] },
      values: { verbForm: ['perfective nonpast', 'past participle'] } };
    const plaques = rowPlaques(record, [...forest, leaf('other', 'V', 'written')], 'verbForm');
    assert.deepEqual(plaques.map(item => [item.anchorNodeIds, item.rows]), [
      [['verb'], [{ label: 'verbForm', value: 'perfective nonpast' }]],
      [['other'], [{ label: 'verbForm', value: 'past participle' }]]
    ]);
  });

  test('unqualified or competing form owners and unequal property lists stay neutral', () => {
    for (const record of [
      { ...relation, values: { form: 'past participle' } },
      { ...relation, anchors: { verb: 'verb', lexicalVerb: 'other' } },
      { ...relation, anchors: { verb: ['verb', 'other'] } },
      { ...relation, values: { verbForm: ['past participle', 'bare'] } },
      { ...relation, anchors: { verb: 'missing' } }
    ]) assert.equal(rowPlaques(record, [...forest, leaf('other', 'V', 'written')], 'verbForm').length, 0);
    assert.equal(rowPlaques(relation, [...forest, { ...forest[1] }], 'verbForm').length, 0);
  });

  test('a form requirement or denied form does not become a current property', () => {
    for (const name of ['required verb form', 'verb form requirement', 'possible verb form',
      'no verb form licensing', 'failed verb form realization', 'verb form not established',
      'denied verb form licensing', 'rejected verb form licensing', 'absence of verb form licensing',
      'whether there is verb form licensing', 'verb form licensing was never established']) {
      assert.equal(rowPlaques({ ...relation, relation: name }, forest, 'verbForm').length, 0, name);
    }
    for (const qualifier of ['requiredVerb', 'requestedVerb', 'expectedVerb', 'selectedVerb', 'previousVerb']) {
      const record = { relation: 'A form description', anchors: { [qualifier]: 'verb' },
        values: { [`${qualifier}Form`]: 'past participle' } };
      // Wording reads a qualified form as no current property. Structure gives
      // the single anchor its values as a generic plaque, the qualified label included.
      assert.equal(withStructuralRecognition('0', () => rowPlaques(record, forest, `${qualifier}Form`).length), 0, qualifier);
      assert.deepEqual(rowPlaques(record, forest, `${qualifier}Form`).map(plaque => [plaque.plaqueStyle, plaque.rows]),
        [['feature', [{ label: `${qualifier}Form`, value: 'past participle' }]]], qualifier);
    }
    assert.equal(rowPlaques({ ...relation, values: { ...relation.values, status: 'unestablished' } }, forest, 'verbForm').length, 0);
    for (const name of ['failed Case licensing; current verb form', 'current verb form without agreement']) {
      assert.equal(rowPlaques({ ...relation, relation: name }, forest, 'verbForm').length, 1, name);
    }
  });

  const realization = { relation: 'lexical realization across input-token boundaries',
    anchors: { lexicalVerb: 'verb' }, values: { form: '読んだ', inflection: 'past' } };
  const lexicalForest = [leaf('verb', 'V[past]', '読んだ')];

  test('an explicit lexical input association can name its sole lexical host with an open role', () => {
    const record = { relation: 'Lexical input association', anchors: { determiner: 'd' },
      values: { lexicalForm: 'कौन-सी', inputParts: ['कौन', 'सी'] } };
    const nodes = [leaf('d', 'D', 'कौन-सी')];
    const { items } = inspect(record, nodes);
    const plates = items.filter(item => item.plaqueStyle === 'realization');
    assert.equal(plates.length, 1);
    assert.deepEqual(plates[0].anchorNodeIds, ['d']);
    assert(plates[0].rows.some(row => row.label === 'lexicalForm' && row.value === 'कौन-सी'));
    const hasPlate = (r, f = nodes) => inspect(r, f).items.some(item => item.plaqueStyle === 'realization');
    for (const name of ['A lexical observation', 'Possible lexical input association', 'No lexical input association', 'VocabularyInsertion'])
      assert.equal(hasPlate({ ...record, relation: name }), false, name);
    for (const anchors of [{ determiner: ['d'] }, { determiner: 'd', context: 'd' }, { determiner: 'missing' }])
      assert.equal(hasPlate({ ...record, anchors }), false);
    for (const f of [[{ id: 'd', label: 'D' }], [...nodes, ...nodes],
      [{ ...nodes[0], children: [leaf('nested', 'N', 'noun')] }]]) assert.equal(hasPlate(record, f), false);
  });

  test('a lexical realization plate retains the separately authored inflection row', () => {
    const { items, dispatch } = inspect(realization, lexicalForest);
    const plaques = items.filter(item => item.kind === 'node-plaque' && item.plaqueStyle === 'realization');
    assert.equal(plaques.length, 1);
    assert.deepEqual(plaques[0].anchorNodeIds, ['verb']);
    assert.deepEqual(plaques[0].rows, [{ label: 'form', value: '読んだ' }, { label: 'inflection', value: 'past' }]);
    assert.deepEqual(plaques[0].realizationRowKinds, ['literal', 'literal']);
    assert.deepEqual(dispatch.evidenceCoverage.fields.find(field => field.key === 'inflection')?.unrecoveredItemIndices, []);
    assert(!items.some(item => item.kind === 'directed-path'));
  });

  test('inflection rows require an asserted realization and a uniquely identified lexical host', () => {
    // An open title asserts no realization, so no realization plate; structure
    // still gives the sole anchor its values as a generic plaque.
    const described = { ...realization, relation: 'A description' }, nodes = [...lexicalForest, leaf('other', 'V', 'borrowed')];
    assert.equal(withStructuralRecognition('0', () => rowPlaques(described, nodes, 'inflection').length), 0);
    assert.deepEqual(rowPlaques(described, nodes, 'inflection').map(plaque => plaque.plaqueStyle), ['feature']);
    for (const record of [
      { ...realization, relation: 'Required lexical realization' },
      { ...realization, relation: 'Possible lexical realization' },
      { ...realization, relation: 'Failed lexical realization' },
      { ...realization, anchors: { lexicalVerb: 'verb', verb: 'other' } },
      { ...realization, anchors: { contributors: ['verb', 'other'] } },
      { ...realization, anchors: { lexicalVerb: 'missing' } },
      { ...realization, values: { requiredInflection: 'past' } }
    ]) assert.equal(rowPlaques(record, [...lexicalForest, leaf('other', 'V', 'borrowed')], 'inflection').length, 0, JSON.stringify(record));
  });

  const auxiliarySupport = { relation: 'Auxiliary support',
    anchors: { finiteHead: 'auxiliary', lexicalPredicate: 'predicate' },
    values: { form: 'does', strategy: 'lexical do-support', tense: 'present' } };
  const auxiliaryForest = [leaf('auxiliary', 'T', 'does'), leaf('predicate', 'V', 'think')];

  test('whole-word auxiliary support retains its exact form and tense in one PF property plate', () => {
    const { items, dispatch } = inspect(auxiliarySupport, auxiliaryForest);
    const plaques = items.filter(item => item.kind === 'node-plaque');
    assert.equal(plaques.length, 1);
    assert.equal(plaques[0].plaqueStyle, 'realization');
    assert.deepEqual(plaques[0].anchorNodeIds, ['auxiliary']);
    assert.deepEqual(plaques[0].rows, [{ label: 'form', value: 'does' }, { label: 'tense', value: 'present' }]);
    assert(!items.some(item => item.kind === 'directed-path' || item.kind === 'rewrite'));
    for (const key of ['lexicalPredicate', 'strategy'])
      assert.deepEqual(dispatch.evidenceCoverage.fields.find(field => field.key === key)?.unrecoveredItemIndices, [0]);
  });

  test('auxiliary form recovery requires affirmative support and one matching explicit lexical host', () => {
    const hasForm = (record, nodes = auxiliaryForest) => rowPlaques(record, nodes, 'form').length > 0;
    for (const name of ['Possible auxiliary support', 'Required auxiliary support', 'Failed auxiliary support',
      'No auxiliary support', 'Denied auxiliary support', 'Auxiliary support was never established',
      'Whether there is auxiliary support', 'Auxiliary support; no auxiliary support', 'A description'])
      assert.equal(hasForm({ ...auxiliarySupport, relation: name }), false, name);
    for (const values of [{ form: 'do' }, { form: '' }, { form: ['does', 'do'] },
      { requiredForm: 'does' }, { form: 'does', status: 'pending' }])
      assert.equal(hasForm({ ...auxiliarySupport, values }), false);
    // A single open anchor asserts no auxiliary support. Structure gives a sole
    // anchor that earned nothing else its values as a generic plaque, never the
    // PF property plate; a head that already earned its tense row gets nothing more.
    const predicateOnly = { ...auxiliarySupport, anchors: { lexicalPredicate: 'predicate' } };
    assert.equal(withStructuralRecognition('0', () => hasForm(predicateOnly)), false);
    assert.deepEqual(rowPlaques(predicateOnly, auxiliaryForest, 'form').map(plaque => [plaque.plaqueStyle, plaque.anchorNodeIds]),
      [['feature', ['predicate']]]);
    for (const anchors of [{ head: 'auxiliary' },
      { ...auxiliarySupport.anchors, auxiliary: 'other' },
      { ...auxiliarySupport.anchors, finiteHead: ['auxiliary', 'other'] },
      { ...auxiliarySupport.anchors, finiteHead: 'missing' }])
      assert.equal(hasForm({ ...auxiliarySupport, anchors }, [...auxiliaryForest, leaf('other', 'T', 'does')]), false);
    for (const nodes of [
      [...auxiliaryForest, { ...auxiliaryForest[0] }],
      [leaf('auxiliary', 'T', 'do'), auxiliaryForest[1]],
      [{ id: 'auxiliary', label: 'T', word: 'does', children: [leaf('nested', 'T', 'does')] }, auxiliaryForest[1]]
    ]) assert.equal(hasForm(auxiliarySupport, nodes), false);
    assert.equal(hasForm({ ...auxiliarySupport, relation: 'Lexical do-support' }), true);
    assert.equal(hasForm({ ...auxiliarySupport, relation: 'failed Case licensing; auxiliary support' }), true);
  });
});

describe('Relation interpretation continuity', () => {
  const leaf = id => ({ id, label: 'X', word: id });
  const forest = [{ id: 'root', label: 'XP', children: ['a', 'b', 'c'].map(leaf) }];
  const stage = (relations, workspaceForest = forest) => ({ statement: 'Authored state', stageRecord: '', relations, workspaceForest });
  const plan = relation => compileRelationRenderPlan([stage([relation])]);
  const dispatch = (relation, currentForest = forest, priorForest) => dispatchRelationClaims({
    relation, currentForest, priorForest, stageIndex: priorForest ? 1 : 0, relationIndex: 0
  });
  const graphic = relation => plan(relation).frames[0].items[0];

  test('single-participant feature records reuse the existing plaque without interpreting the title', () => {
    for (const role of ['head', 'bearer', 'arbitraryParticipant']) for (const field of ['features', 'rows']) {
      const relation = { relation: 'An open record', anchors: { [role]: 'a' }, values: { [field]: ['+Q', '+wh'], locality: 'A qualification' } };
      const original = structuredClone(relation);
      const items = plan(relation).frames[0].items;
      const plaques = items.filter(item => item.kind === 'node-plaque');
      assert.equal(plaques.length, 1);
      assert.equal(plaques[0].plaqueStyle, 'feature');
      assert.deepEqual(plaques[0].anchorNodeIds, ['a']);
      assert.deepEqual(plaques[0].rows.map(row => [row.label, row.value]), [[field, '+Q'], [field, '+wh']]);
      assert.ok(items.some(item => item.kind === 'fallback'), 'the qualification remains available');
      assert.ok(!items.some(item => item.kind === 'feature-connector' || item.kind === 'trajectory'));
      assert.deepEqual(relation, original);
    }
  });

  test('feature records do not guess recipients, rescue exact claims or duplicate a dependency', () => {
    for (const relation of [
      { relation: 'Open record', anchors: { first: 'a', second: 'b' }, values: { features: ['+Q'] } },
      { relation: 'Open record', anchors: { head: ['a', 'a'] }, values: { features: ['+Q'] } },
      { relation: 'Open record', anchors: { head: 'missing' }, values: { features: ['+Q'] } },
      { relation: 'Open record', anchors: {}, priorAnchors: { head: 'a' }, values: { features: ['+Q'] } },
      { relation: 'Agree', anchors: { probe: 'a' }, values: { features: ['+Q'] } }
    ]) assert.ok(!plan(relation).frames[0].items.some(item => item.kind === 'node-plaque'), JSON.stringify(relation));
    // Wording reads no feature record in competing feature fields or a note.
    // Structure gives the sole anchor its authored rows as a generic plaque.
    for (const [values, rows] of [
      [{ features: ['+Q'], featureValues: ['-Q'] }, [['features', '+Q'], ['featureValues', '-Q']]],
      [{ note: 'All features checked' }, [['note', 'All features checked']]]
    ]) {
      const relation = { relation: 'Open record', anchors: { head: 'a' }, values };
      assert.ok(!withStructuralRecognition('0', () => plan(relation)).frames[0].items.some(item => item.kind === 'node-plaque'));
      assert.deepEqual(plan(relation).frames[0].items.filter(item => item.kind === 'node-plaque')
        .map(item => [item.anchorNodeIds, item.rows.map(row => [row.label, row.value])]), [[['a'], rows]]);
    }
    const items = plan({ relation: 'Open dependency', anchors: { source: 'a', target: 'b' }, values: { features: ['+Q'] } }).frames[0].items;
    assert.equal(items.filter(item => item.kind === 'node-plaque').length, 1, 'one value plaque belongs to the recovered dependency');
    assert.equal(items.filter(item => item.pathStyle === 'case-agree').length, 1, 'one collection connector');
    assert(items.every(item => item.tier2FacetId === 'feature.dependency'), 'no independent record claim duplicates the dependency');
  });

  for (const [name, anchors, key, concept, value, output] of [
    ['CyclicAgree', { probe: 'a', goal: 'b' }, 'cycle', 'cycle', '7', 'label'],
    ['FProjection', { accentBearer: 'a', projections: ['root'] }, 'accent', 'accent.label', 'H*', 'label'],
    ['Accord', { source: 'a', goal: 'b' }, 'index', 'index', '7', 'secondaryLabel']
  ]) test(`${name} carries every shared literal spelling into its drawing`, () => {
    const original = { relation: name, anchors, values: { [key]: value } };
    const expected = graphic(original)[output];
    assert.ok(expected);
    for (const alias of TIER2_VALUE_SYNONYMS.find(group => group.concept === concept).aliases) {
      const relation = { ...original, values: { [alias.toUpperCase()]: value } };
      const copy = structuredClone(relation);
      assert.equal(dispatch(relation).primaryClaim.tier, 1, alias);
      assert.equal(graphic(relation)[output], expected, alias);
      assert.deepEqual(graphic(relation).relationRef.values, relation.values);
      assert.deepEqual(relation, copy);
    }
  });

  test('native plaques consume bound values while retaining authored rows', () => {
    for (const [relation, anchors, values, changed] of [
      ['Impoverishment', { terminal: 'a' }, { featureHierarchy: ['2', 'pl', 'f'], delinkAfter: '2' },
        { 'feature hierarchy': ['2', 'pl', 'f'], 'delink position': '2' }],
      ['CooperStorage', { scope: 'root' }, { category: 'TP', qstore: ['q'] }, { CATEGORY: 'TP', QSTORE: ['q'] }]
    ]) {
      const before = graphic({ relation, anchors, values });
      const after = graphic({ relation, anchors, values: changed });
      assert.equal(after.kind, 'node-plaque');
      assert.deepEqual(after.nativeContent, before.nativeContent);
      assert.deepEqual(after.relationRef.values, changed);
      assert.deepEqual([...new Set(after.rows.map(row => row.label))], Object.keys(changed));
    }
  });

  test('bound scalar values never select an item or resolve conflicting aliases by order', () => {
    for (const values of [{ round: ['1', '2'] }, { cycle: '1', round: '2' }, { round: '2', cycle: '1' }]) {
      const relation = { relation: 'CyclicAgree', anchors: { probe: 'a', goal: 'b' }, values };
      assert.equal(dispatch(relation).primaryClaim.tier, 3);
      assert.equal(graphic(relation).kind, 'fallback');
      assert.deepEqual(graphic(relation).relationRef.values, values);
    }
    assert.equal(graphic({ relation: 'CyclicAgree', anchors: { probe: 'a', goal: 'b' } }).label, undefined);
  });

  test('explicit equivalent optional roles bind one slot without merging conflicting references', () => {
    for (const [relation, anchors] of [
      ['QuantifierRaising', { pronouncedQP: 'a', lfQP: 'b' }],
      ['OperatorVariableBinding', { operator: 'a', variable: 'b' }]
    ]) {
      const authored = { relation, anchors: { ...anchors, semanticDomain: 'root' } };
      assert.equal(dispatch(authored).primaryClaim.tier, 1);
      assert.equal(graphic(authored).scopeDomainNodeId, 'root');
      const conflict = { relation, anchors: { ...anchors, scopeDomain: 'root', domain: 'c' } };
      assert.equal(dispatch(conflict).primaryClaim.tier, 3);
      assert.ok(dispatch(conflict).tier1Dispatch.signatureIssues.some(issue => issue.kind === 'conflicting-role-bindings'));
    }
  });

  test('equivalent movement endpoint wording cannot turn a head into a phrase', () => {
    for (const role of ['target', 'landing', 'pronouncedCopy', 'higherCopy']) {
      const item = graphic({ relation: 'Lowering', anchors: { source: 'a', [role]: 'b' } });
      assert.equal(item.kind, 'trajectory', role);
      assert.equal(item.trajectoryKind, 'lowering', role);
    }
  });

  test('distinct enclosure claims survive; two readings of the same participant stay neutral', () => {
    const names = relation => dispatch(relation).facets.map(facet => facet.recipe.id);
    const independent = { relation: 'Authored claims', anchors: { constituent: 'a', 'movement.carrier': 'b' } };
    assert.ok(names(independent).includes('constituent.occurrence'));
    assert.ok(names(independent).includes('constituent.region'));
    assert.deepEqual(names({ ...independent, anchors: { constituent: 'a', 'movement.carrier': 'a' } }), []);
  });

  test('local rebracketing checks the named sequence, including its identity and surface order', () => {
    const relation = { relation: 'Authored rebracketing', anchors: { sequence: ['a', 'b', 'c'] } };
    const prior = [{ id: 'root', label: 'XP', children: [
      { id: 'ab', label: 'XP', children: [leaf('a'), leaf('b')] }, leaf('c')
    ] }];
    const current = [{ id: 'root', label: 'XP', children: [leaf('a'),
      { id: 'bc', label: 'XP', children: [leaf('b'), leaf('c')] }
    ] }];
    const earned = (now, before = prior) => dispatch(relation, now, before).facets.some(f => f.recipe.id === 'pf.local-dislocation');
    assert.ok(earned(current));
    assert.ok(earned([...current, leaf('unrelated')]));
    assert.ok(earned(current, [...prior, leaf('unrelated')]));
    const reordered = [{ ...current[0], children: [leaf('b'),
      { id: 'ac', label: 'XP', children: [leaf('a'), leaf('c')] }
    ] }];
    assert.equal(earned(reordered), false);
    assert.equal(earned([{ ...current[0], children: [leaf('a'), leaf('b')] }]), false);
    const sameWord = roots => roots.map(root => ({ ...root, ...(root.word ? { word: 'same' } : {}),
      ...(root.children ? { children: sameWord(root.children) } : {}) }));
    assert.equal(earned(sameWord(reordered), sameWord(prior)), false);

    const unchanged = [{ id: 'root', label: 'XP', children: [leaf('a'), leaf('b')] }];
    const unaryWrapper = [{ id: 'root', label: 'XP', children: [
      { id: 'group', label: 'XP', children: [leaf('a'), leaf('b')] }
    ] }];
    assert.ok(!dispatch({ ...relation, anchors: { sequence: ['a', 'b'] } }, unchanged, unaryWrapper)
      .facets.some(f => f.recipe.id === 'pf.local-dislocation'), 'a unary wrapper alone supplies no grouping change');
  });

  test('central role specificity keeps weak ellipsis and generic PF context neutral', () => {
    const silentForest = [{ id: 'a', label: 'XP', silent: true }];
    for (const role of ['site', 'silentSite', 'unpronouncedDomain']) {
      assert.ok(!dispatch({ relation: 'Authored claim', anchors: { [role]: 'a' } }, silentForest)
        .facets.some(f => f.recipe.id === 'ellipsis.site'));
    }
    for (const [role, expected] of [['supportedTense', true], ['tenseHost', true], ['realizationHost', true],
      ['output', false], ['supportedHead', false]]) {
      const evidence = buildTier2FacetEvidence({ relation: { relation: 'Authored claim', anchors: { [role]: 'a' }, values: { notation: 'past' } }, currentForest: forest });
      assert.equal(Boolean(evidence.values['pf.rows']?.length), expected, role);
    }
  });

  test('the renderer leaves linguistic judgments to the author', () => {
    const relation = { relation: 'Binding', anchors: { binder: 'b', bound: 'a', domain: 'root' } };
    const questionable = [{ id: 'root', label: 'XP', children: [{ id: 'a', label: 'DP', children: [leaf('b')] }] }];
    assert.ok(compileRelationRenderPlan([stage([relation], questionable)]).frames[0].items.some(item => item.kind === 'binding-domain'));
  });
});
