import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { dispatchRelationClaims } from '../replay/relations/tier2RelationDispatch.ts';
import { compileRelationRenderPlan } from '../replay/relations/renderPlanCompiler.ts';
import { buildTier2FacetEvidence } from '../replay/relations/relationEvidence.ts';
import { recoverPredication } from '../replay/relations/predicationRecovery.ts';

const leaf = (id, label) => ({ id, label, word: id });
const forest = [{ id: 'domain', label: 'VP', children: [leaf('p', 'V'), leaf('other', 'T'), leaf('t', 'T'),
  leaf('a', 'DP'), leaf('b', 'DP'), leaf('c', 'DP'), leaf('d', 'DP'), leaf('pro', 'DP[PRO]'),
  { id: 'cl', label: 'CP', children: [leaf('ch', 'C')] }, { id: 'silent', label: 'TP', silent: true, children: [leaf('sv', 'V')] },
  { id: 'wrong', label: 'CP', children: [leaf('wc', 'C')] }, leaf('adv', 'AdvP')] }];
const dispatch = (relation, currentForest = forest) => dispatchRelationClaims({ relation, currentForest, stageIndex: 0, relationIndex: 0 });
const claims = (relation, currentForest) => dispatch(relation, currentForest).claims.filter(claim => claim.tier === 2);
const by = (relation, id, currentForest) => claims(relation, currentForest).filter(claim => claim.facet.recipe.id === id);

test('explicit form tuples preserve their exact pair and reject competing or unasserted licensing', () => {
  const relation = { relation: 'participial form licensing', anchors: { licensor: 't', licensedHead: 'p' }, values: { form: 'opaque form' } };
  assert.equal(by(relation, 'feature.dependency').length, 1);
  for (const extra of [{ probe: 'other' }, { goal: 'other' }])
    assert.equal(by({ ...relation, anchors: { ...relation.anchors, ...extra } }, 'feature.dependency').length, 0);
  for (const prefix of ['Denied', 'Rejected', 'Required', 'Requested', 'Expected', 'Pending'])
    assert.equal(by({ ...relation, relation: `${prefix} ${relation.relation}` }, 'feature.dependency').length, 0);
  assert.equal(by({ ...relation, relation: `${relation.relation} if licensed` }, 'feature.dependency').length, 0);
});

test('category-confirmed force properties preserve their literal and local assertion', () => {
  const relation = { relation: 'Declarative clause typing', anchors: { head: 'ch', clause: 'cl' }, values: { force: 'declarative' } };
  assert.equal(by(relation, 'plaque.structured').length, 1);
  for (const altered of [
    { ...relation, relation: 'Pending declarative clause typing' },
    { ...relation, relation: 'clause properties', values: { force: 'interrogative', status: 'pending' } },
    { ...relation, relation: 'clause typing if licensed' }
  ]) assert.equal(by(altered, 'plaque.structured').length, 0);
  for (const label of ['No clause properties', 'Possible clause properties', 'Required clause properties', 'clause properties if licensed'])
    assert.equal(by({ ...relation, relation: label }, 'plaque.structured').length, 0);
  assert.equal(by(relation, 'plaque.structured', [...forest, leaf('ch', 'C')]).length, 0);
});

test('named gapping domain needs actual authored silence for deletion', () => {
  const relation = { relation: 'gapping ellipsis', anchors: { silentDomain: 'silent', antecedentDomain: 'cl' } };
  assert.equal(by(relation, 'ellipsis.site').length, 1);
  const overt = structuredClone(forest); overt[0].children.find(node => node.id === 'silent').silent = false;
  assert.equal(by(relation, 'ellipsis.site', overt).length, 0);
  assert.equal(by({ ...relation, relation: 'possible gapping ellipsis' }, 'ellipsis.site').length, 0);
});

test('actual attachment hosts and additive associates use existing primitives without contextual alternatives', () => {
  const modification = { relation: 'temporal modification', anchors: { scope: 'p', modifier: 'adv' } };
  assert.equal(by(modification, 'pair-merge').length, 1);
  for (const prefix of ['Denied', 'Rejected', 'Required', 'Expected'])
    assert.equal(by({ ...modification, relation: `${prefix} temporal modification` }, 'pair-merge').length, 0);
  const focus = { relation: 'additive association', anchors: { additiveAdverb: 'adv', addedSubject: 'a', antecedentSubject: 'b' } };
  assert.equal(by(focus, 'focus.association').length, 1);
  assert.deepEqual(by(focus, 'focus.association')[0].facet.evidence.currentAnchors['association.associate'], ['a']);
  assert.equal(by({ ...focus, anchors: { ...focus.anchors, associate: 'c' } }, 'focus.association').length, 0);
});

test('complement theta scope retains the actual clausal sister and rejects competing assigning predicates', () => {
  const relation = { relation: 'Thematic interpretation', anchors: { predicate: 'p', propositionalArgument: 'cl' }, values: { complementRole: 'opaque propositional role' } };
  assert.equal(by(relation, 'theta-grid').length, 1);
  for (const extra of [{ assigner: 'other' }, { predicateHead: 'other' }])
    assert.equal(by({ ...relation, anchors: { ...relation.anchors, ...extra } }, 'theta-grid').length, 0);
});

test('named binding preserves its optional domain and authored index', () => {
  const binding = { relation: 'relative operator binding', anchors: { operator: 'a', resumptiveSubject: 'pro', domain: 'domain' }, values: { index: 'j' } };
  assert.equal(by(binding, 'binding.dependency').length, 1);
  assert(by(binding, 'binding.dependency')[0].consumedEvidence.some(ref => ref.field === 'values' && ref.key === 'index'));
  assert.equal(by({ ...binding, anchors: { ...binding.anchors, domain: 'wrong' } }, 'binding.dependency').length, 0);
});

test('noun-class Agree adds its own row to one existing dependency without a second connector', () => {
  const relation = { relation: 'object Agree', anchors: { probe: 't', goal: 'a' }, values: { number: 'plural', nounClass: 'opaque class', case: 'accusative' } };
  assert.equal(by(relation, 'feature.dependency').length, 1);
  assert(by(relation, 'feature.dependency')[0].consumedEvidence.some(ref => ref.key === 'nounClass'));
  assert(!by({ ...relation, relation: 'pending object Agree' }, 'feature.dependency').some(claim => claim.consumedEvidence.some(ref => ref.key === 'nounClass')));
  assert(!by(relation, 'feature.dependency', [...forest, leaf('a', 'DP')]).some(claim => claim.consumedEvidence.some(ref => ref.key === 'nounClass')));
});

test('subject Case property can use a single explicit agreement goal without inventing phi values', () => {
  const relation = { relation: 'Finite agreement and tense licensing', anchors: { goal: 'a', tense: 't', predicate: 'p' }, values: { subjectCase: 'nominative', tense: 'past' } };
  assert(by(relation, 'plaque.structured').some(claim => claim.consumedEvidence.some(ref => ref.key === 'subjectCase')));
  assert.equal(by(relation, 'feature.dependency').length, 0);
  assert(!by({ ...relation, anchors: { ...relation.anchors, recipient: 'b' } }, 'plaque.structured').some(claim => claim.consumedEvidence.some(ref => ref.key === 'subjectCase')));
  assert(!by({ ...relation, relation: 'object Agree', anchors: { probe: 'p', goal: 'a' } }, 'plaque.structured')
    .some(claim => claim.consumedEvidence.some(ref => ref.key === 'subjectCase')));
});

test('interpreted operator aliases require a unique lineage bijection without restricting canonical roles', () => {
  const objects = [{ id: 'root', label: 'CP', children: [
    { ...leaf('op', 'NP'), lineageId: 'one' }, { ...leaf('var', 'NP'), lineageId: 'one' },
    { ...leaf('op2', 'NP'), lineageId: 'two' }, { ...leaf('var2', 'NP'), lineageId: 'two' }, leaf('other', 'NP')
  ] }];
  const relation = { relation: 'relative interpretation', anchors: { operator: 'op', objectVariable: 'var' }, values: { variableIndex: 'j' } };
  const drawn = by(relation, 'operator-binding', objects);
  assert.equal(drawn.length, 1);
  assert(drawn[0].consumedEvidence.some(ref => ref.key === 'variableIndex'));
  for (const anchors of [
    { ...relation.anchors, variable: 'other' }, { ...relation.anchors, relativeOperator: 'other' },
    { operator: 'op', objectVariable: 'var2' }
  ]) assert.equal(by({ ...relation, anchors }, 'operator-binding', objects).length, 0);
  assert.equal(by(relation, 'operator-binding', [...objects, leaf('var', 'NP')]).length, 0);
  assert.equal(by({ ...relation, values: { status: 'pending' } }, 'operator-binding', objects).length, 0);
  const unlineaged = structuredClone(objects); unlineaged[0].children.forEach(node => delete node.lineageId);
  assert.equal(by(relation, 'operator-binding', unlineaged).length, 0);
  for (const label of ['relative interpretation', 'relative head interpretation', 'quantifier scope interpretation'])
    assert.equal(by({ relation: label, anchors: { operator: 'op', variable: 'var' }, values: { index: 'i' } }, 'operator-binding', unlineaged).length, 1);
  const scope = { relation: 'quantifier scope interpretation', anchors: { wideScopeOperator: 'op2', narrowScopeOperator: 'op', subjectVariablePosition: 'var', objectVariablePosition: 'var2' } };
  assert.equal(by(scope, 'operator-binding', objects).length, 2);
  const ambiguous = structuredClone(objects); ambiguous[0].children.filter(node => node.lineageId).forEach(node => node.lineageId = 'same');
  assert.equal(by(scope, 'operator-binding', ambiguous).length, 0);
});

test('selected mood licensing uses its exact functional recipient and current matching annotation', () => {
  const objects = [{ id: 'root', label: 'TP', children: [leaf('neg', 'Neg[selects jussive]'), leaf('finite', 'T[finite,jussive]'), leaf('exponent', 'V[jussive]'), leaf('other', 'T')] }];
  const relation = { relation: 'negative selection and mood licensing', anchors: { selector: 'neg', finiteHead: 'finite', verbalExponent: 'exponent' }, values: { selectedMood: 'jussive' } };
  const drawn = by(relation, 'feature.dependency', objects);
  assert.equal(drawn.length, 1);
  assert.deepEqual(drawn[0].facet.evidence.currentAnchors['feature.target'], ['finite']);
  for (const label of ['negative selection and pending mood licensing', 'negative selection and mood licensing if licensed'])
    assert.equal(by({ ...relation, relation: label }, 'feature.dependency', objects).length, 0);
  assert.equal(by({ ...relation, values: { ...relation.values, status: 'pending' } }, 'feature.dependency', objects).length, 0);
  assert.equal(by({ ...relation, anchors: { ...relation.anchors, goal: 'other' } }, 'feature.dependency', objects).length, 0);
  for (const label of ['T[finite]', 'T[required jussive]', 'TP[jussive]']) {
    const altered = structuredClone(objects); altered[0].children.find(node => node.id === 'finite').label = label;
    assert.equal(by(relation, 'feature.dependency', altered).length, 0);
  }
  assert.equal(by(relation, 'feature.dependency', [...objects, leaf('finite', 'T[jussive]')]).length, 0);
});

test('an explicitly named participle earns only its exact asserted selected form', () => {
  const relation = { relation: 'perfect-participle selection', anchors: { auxiliary: 't', participle: 'p' }, values: { form: 'perfect participle' } };
  assert.equal(by(relation, 'feature.dependency').length, 1);
  for (const values of [{ requiredForm: 'perfect participle' }, { form: 'other form' }, { form: 'perfect participle', status: 'pending' }])
    assert.equal(by({ ...relation, values }, 'feature.dependency').length, 0);
  for (const label of ['Required perfect-participle selection', 'perfect-participle selection if licensed'])
    assert.equal(by({ ...relation, relation: label }, 'feature.dependency').length, 0);
  assert.equal(by({ ...relation, anchors: { ...relation.anchors, goal: 'other' } }, 'feature.dependency').length, 0);
  assert.equal(by(relation, 'feature.dependency', [...forest, leaf('p', 'V')]).length, 0);
  const phrase = structuredClone(forest); phrase[0].children.find(node => node.id === 'p').label = 'VP';
  assert.equal(by(relation, 'feature.dependency', phrase).length, 0);
});

test('relative concord keeps its named bearers and only corroborated determiner context', () => {
  const objects = [{ id: 'nominal', label: 'DP', children: [leaf('det', 'D'), leaf('noun', 'N')] }, leaf('rel', 'C'), leaf('unrelated', 'D')];
  const relation = { relation: 'Relative concord', anchors: { nominalHead: 'noun', relativizer: 'rel', definiteDeterminer: 'det' }, values: { features: 'definite masculine singular' } };
  const drawn = by(relation, 'feature-sharing', objects);
  assert.equal(drawn.length, 1);
  assert.deepEqual(drawn[0].facet.evidence.currentAnchors['feature.bearers'], ['noun', 'rel']);
  for (const anchors of [{ ...relation.anchors, definiteDeterminer: 'unrelated' }, { ...relation.anchors, resumptive: 'det' }])
    assert.equal(by({ ...relation, anchors }, 'feature-sharing', objects).length, 0);
  assert.equal(by({ ...relation, values: { ...relation.values, status: 'pending' } }, 'feature-sharing', objects).length, 0);
  assert.equal(by(relation, 'feature-sharing', [...objects, leaf('rel', 'C')]).length, 0);
});

describe('Held-out claim scopes', () => {
  const leaf = (id, label, extra = {}) => ({ id, label, word: id, ...extra });
  const forest = [{ id: 'clause', label: 'TP', children: [leaf('t', 'T[past]'), leaf('otherT', 'T'),
    leaf('subject', 'DP'), { id: 'object', label: 'DP', children: [leaf('d', 'Det⁰'), leaf('n', 'N⁰')] },
    { id: 'vp', label: 'VP', children: [leaf('v', 'V'), leaf('agent', 'DP')] }, leaf('neg', 'Neg'),
    leaf('a', 'A'), leaf('appl', 'Appl[recipient]'), leaf('recipient', 'KP'), leaf('clitic', 'D'),
    { id: 'c', label: 'C[wh-probe]', silent: true }, { id: 'qarg', label: 'DP', children: [leaf('wh', 'Det⁰[wh]')] }
  ] }];
  const dispatch = (relation, workspaceForest = forest, priorForest, currentRealizations) => dispatchRelationClaims({ relation,
    currentForest: workspaceForest, priorForest, currentRealizations, stageIndex: 1, relationIndex: 0 });
  const by = (relation, id, workspaceForest, priorForest, currentRealizations) => dispatch(relation, workspaceForest, priorForest, currentRealizations)
    .claims.filter(claim => claim.tier === 2 && claim.facet.recipe.id === id);
  const used = (claim, key, indices = [0]) => claim.consumedEvidence.some(ref => ref.key === key && JSON.stringify(ref.itemIndices ?? [0]) === JSON.stringify(indices));

  test('nominal concord retains Case and definiteness on one native vine and leaves enclosing nominal contextual', () => {
    const relation = { relation: 'Nominal concord', anchors: { nominal: 'object', noun: 'n', demonstrative: 'd' },
      values: { case: 'opaque nominal Case', definiteness: 'definite', number: 'plural' } };
    const claims = by(relation, 'feature-sharing');
    assert.equal(claims.length, 1);
    assert.deepEqual(claims[0].facet.evidence.currentAnchors['feature.bearers'], ['n', 'd']);
    for (const key of ['case', 'definiteness', 'number']) assert(used(claims[0], key));
    assert.equal(by(relation, 'feature.dependency').length, 0);
    for (const prefix of ['Denied', 'Possible', 'Pending', 'Required'])
      assert.equal(by({ ...relation, relation: `${prefix} Nominal concord` }, 'feature-sharing').length, 0);
    assert.equal(by(relation, 'feature-sharing', [...forest, leaf('n', 'N')]).length, 0);
  });

  test('a finite agreement probe reaches its subject goal beside a named finite bearer', () => {
    const subject = { relation: 'Finite agreement', anchors: { probe: 't', subjectGoal: 'subject', finiteBearer: 'v' }, values: { number: 'singular', person: 'third' } };
    assert.equal(by(subject, 'feature.dependency').length, 1);
  });

  test('checked feature labels enrich one existing dependency while licensed nominal properties keep the exact goal', () => {
    const feature = { relation: 'relative-operator attraction', anchors: { probe: 'c', goal: 'qarg' }, values: { feature: 'relative' } };
    const claims = by(feature, 'feature.dependency'); assert.equal(claims.length, 1); assert(used(claims[0], 'feature'));
    assert.equal(by({ ...feature, relation: 'Pending relative-operator attraction' }, 'feature.dependency').length, 0);
    const licensed = { relation: 'subject agreement', anchors: { probe: 't', goal: 'subject' }, values: { nominalLicensing: 'abstract nominative' } };
    const properties = by(licensed, 'plaque.structured'); assert.equal(properties.length, 1);
    assert.deepEqual(properties[0].facet.evidence.currentAnchors['plaque.anchor'], ['subject']);
    const argument = { relation: 'no agreement; argument licensing', anchors: { internalArgument: 'object' }, values: { internalRole: 'theme', objectCase: 'opaque Case' } };
    assert(by(argument, 'plaque.structured').some(claim => used(claim, 'objectCase')));
    assert(!by({ ...argument, relation: 'Denied argument licensing' }, 'plaque.structured').some(claim => used(claim, 'objectCase')));
  });

  test('an exact Case-qualified governor and phrase preserve compound literal ownership', () => {
    const relation = { relation: 'Case licensing', anchors: { opaqueGovernor: 'v', opaquePhrase: 'object', matrixSubject: 'subject' },
      values: { objectCase: 'opaque, explicitly realized' } };
    const claims = by(relation, 'feature.dependency'); assert.equal(claims.length, 1); assert(used(claims[0], 'objectCase'));
    assert.deepEqual(claims[0].facet.evidence.currentAnchors, { 'feature.source': ['v'], 'feature.target': ['object'] });
    assert.equal(by({ ...relation, relation: 'Required Case licensing' }, 'feature.dependency').length, 0);
    assert.equal(by({ ...relation, values: { objectCase: 'another opaque literal' } }, 'feature.dependency').length, 0);
    assert.equal(by(relation, 'feature.dependency', [...forest, leaf('v', 'V')]).length, 0);
  });

  test('actual abstract heads retain their properties separately from the lexical whole-word statement', () => {
    const objects = [{ id: 'root', label: 'TP', children: [leaf('aspect', 'Asp[perfective]'), leaf('tense', 'T[past]'), leaf('verb', 'V[perfective]')] }];
    const relation = { relation: 'Aspect and tense feature checking', anchors: { aspectHead: 'aspect', tenseHead: 'tense', inflectedVerb: 'verb' },
      values: { aspect: 'perfective', tense: 'past', lexicalRealization: 'whole inflected word' } };
    const plaques = by(relation, 'plaque.structured', objects), pf = by(relation, 'pf.structured', objects);
    assert.equal(plaques.length, 2); assert.equal(pf.length, 1); assert(used(pf[0], 'lexicalRealization')); assert(!used(pf[0], 'tense'));
    assert.deepEqual(plaques.map(claim => claim.facet.evidence.currentAnchors['plaque.anchor']).sort(), [['aspect'], ['tense']]);
  });

  test('current mood licensing preserves its explicit functional recipient without borrowing the verbal exponent', () => {
    const objects = structuredClone(forest); objects[0].children.find(node => node.id === 't').label = 'T[opaque mood]';
    const relation = { relation: 'negative temporal and mood licensing', anchors: { licensor: 'neg', finiteHead: 't', verb: 'v' }, values: { mood: 'opaque mood' } };
    const claims = by(relation, 'feature.dependency', objects); assert.equal(claims.length, 1); assert(used(claims[0], 'mood'));
    assert.deepEqual(claims[0].facet.evidence.currentAnchors['feature.target'], ['t']);
    for (const altered of [
      { ...relation, relation: 'Pending mood licensing' }, { ...relation, anchors: { ...relation.anchors, goal: 'otherT' } },
      { ...relation, values: { selectedMood: 'another mood' } }
    ]) assert.equal(by(altered, 'feature.dependency', objects).length, 0);
    assert.equal(by(relation, 'feature.dependency').length, 0);
  });

  test('named passive participants use their exact predicate', () => {
    const passive = { relation: 'Passive agent interpretation', anchors: { predicate: 'v', agentNominal: 'agent' }, values: { thetaRole: 'Agent' } };
    assert.equal(by(passive, 'theta-grid').length, 1);
    assert.equal(by({ ...passive, values: { thetaRole: 'Agent assignment is pending' } }, 'theta-grid').length, 0);
    assert.equal(by({ ...passive, values: { thetaRole: 'Agent assignment denied' } }, 'theta-grid').length, 0);
  });

  test('argument licensing preserves an independently explicit Case source and qualified internal recipient', () => {
    const relation = { relation: 'matrix argument licensing', anchors: { licensingHead: 't', internalArgument: 'object', predicate: 'v', externalArgument: 'subject' },
      values: { internalRole: 'theme', externalRole: 'agent', objectCase: 'opaque object Case' } };
    const claims = by(relation, 'feature.dependency');
    assert.equal(claims.length, 1);
    assert.deepEqual(claims[0].facet.evidence.currentAnchors, { 'feature.source': ['t'], 'feature.target': ['object'] });
    assert(used(claims[0], 'objectCase'));
    assert(!used(claims[0], 'predicate'));
    assert.equal(by({ ...relation, relation: 'no agreement; matrix argument licensing' }, 'feature.dependency').length, 1);
    for (const altered of [
      { ...relation, anchors: { internalArgument: 'object', predicate: 'v' } },
      { ...relation, anchors: { ...relation.anchors, licensingHead: undefined, inflection: 't' }, values: { ...relation.values, agreement: 'plural' } },
      { ...relation, anchors: { ...relation.anchors, probe: 'otherT' } },
      { ...relation, anchors: { ...relation.anchors, goal: 'subject' } },
      { ...relation, values: { ...relation.values, status: 'pending' } },
      { ...relation, relation: 'Denied matrix argument licensing' },
      { ...relation, relation: 'matrix argument licensing if licensed' }
    ]) assert.equal(by(altered, 'feature.dependency').length, 0);
    assert.equal(by(relation, 'feature.dependency', [...forest, leaf('t', 'T')]).length, 0);
    const detached = structuredClone(forest); detached[0].children = detached[0].children.filter(node => node.id !== 't'); detached.push(leaf('t', 'T'));
    assert.equal(by(relation, 'feature.dependency', detached).length, 0);
  });

  test('a collective surface form excludes only its exact enclosing constituent context', () => {
    const objects = [{ id: 'root', label: 'PP', children: [
      { id: 'nominal', label: 'NP', children: [leaf('stem', 'N⁰')] }, leaf('suffix', 'P⁰')
    ] }];
    const group = { nodeIds: ['stem', 'suffix'], tokenIndices: [0] };
    const relation = { relation: 'locative Case and suffix realization', anchors: { nominalHost: 'stem', locativeHead: 'suffix', nominalProjection: 'nominal' },
      values: { case: 'locative', surfaceForm: 'literal combined form' } };
    const claims = by(relation, 'pf.structured', objects, undefined, [group]); assert.equal(claims.length, 1);
    assert.deepEqual(claims[0].facet.evidence.currentAnchors['rewrite.output'], ['stem', 'suffix']);
    assert(used(claims[0], 'surfaceForm')); assert(!used(claims[0], 'nominalProjection')); assert(!used(claims[0], 'case'));
    assert.equal(by({ ...relation, relation: 'no Case; suffix realization' }, 'pf.structured', objects, undefined, [group]).length, 1);
    assert.equal(by({ ...relation, relation: 'failed agreement; suffix realization', values: { ...relation.values, status: 'failed' } }, 'pf.structured', objects, undefined, [group]).length, 1);
    for (const altered of [
      { ...relation, anchors: { ...relation.anchors, nominalProjection: 'unrelated' } },
      { ...relation, relation: 'no suffix realization; suffix realization' },
      { ...relation, values: { ...relation.values, realizationStatus: 'pending' } }
    ]) assert.equal(by(altered, 'pf.structured', [...objects, leaf('unrelated', 'DP')], undefined, [group]).length, 0);
    const explicitOutput = by({ ...relation, anchors: { ...relation.anchors, output: 'nominal' } }, 'pf.structured', objects, undefined, [group]);
    assert.equal(explicitOutput.length, 1);
    assert(used(explicitOutput[0], 'output'), 'the native explicit output retains its original authority');
    assert.equal(by(relation, 'pf.structured', objects, undefined, [group, { nodeIds: ['stem'], tokenIndices: [0] }]).length, 0);
    const contradictory = { relation: 'no argument licensing; matrix argument licensing', anchors: { licensingHead: 't', internalArgument: 'object' }, values: { internalRole: 'theme', objectCase: 'opaque' } };
    assert.equal(by(contradictory, 'feature.dependency').length, 0);
  });

  test('one exact collective PF plate replaces only the same literal on its proper subset owner', () => {
    const objects = [{ id: 'complex', label: 'I', children: [leaf('v', 'V'), leaf('i', 'I')] }];
    const group = { nodeIds: ['v', 'i'], tokenIndices: [0] };
    const relation = { relation: 'past-predicate realization', anchors: { complex: 'complex', verb: 'v', tense: 'i' },
      priorAnchors: { verb: 'v', tense: 'i' }, values: { surfaceForm: 'whole realized word', tense: 'past' } };
    const stages = [{ statement: '', stageRecord: '', workspaceForest: objects, realizations: [group], relations: [relation] }];
    const claims = by(relation, 'pf.structured', objects, objects, [group]);
    assert.equal(claims.filter(claim => used(claim, 'surfaceForm')).length, 1);
    const whole = claims.find(claim => used(claim, 'surfaceForm'));
    assert.deepEqual(whole.facet.evidence.currentAnchors['rewrite.output'], ['v', 'i']);
    assert(claims.some(claim => used(claim, 'tense')), 'the independent abstract tense row keeps its original owner');
    const plates = compileRelationRenderPlan(stages).frames[0].items.filter(item => item.kind === 'node-plaque' && item.plaqueStyle === 'realization');
    assert.equal(plates.flatMap(plate => plate.rows).filter(row => row.label === 'surfaceForm').length, 1);
    assert(plates.flatMap(plate => plate.rows).some(row => row.label === 'tense'));
    const noGroup = by(relation, 'pf.structured', objects, objects, []);
    assert(noGroup.some(claim => used(claim, 'surfaceForm')), 'without exact group proof the original member-only property survives');
  });
});

describe('Held-out interpretation scopes', () => {
  const leaf = (id, label, extra = {}) => ({ id, label, ...extra });
  const relativeForest = [{ id: 'nominal', label: 'D', children: [
    { id: 'relative', label: 'C', children: [leaf('operator', 'D', { silent: true })] },
    { id: 'determiner', label: 'D', children: [leaf('noun', 'N')] }
  ] }, leaf('other', 'DP')];
  const relative = { relation: 'relative predication', anchors: {
    modifiedNominal: 'nominal', nominalHead: 'noun', relativeOperator: 'operator'
  }, values: { interpretation: 'authored restrictive property' } };
  const dispatch = (relation, currentForest) => dispatchRelationClaims({ relation, currentForest, stageIndex: 0, relationIndex: 0 });
  const by = (relation, forest, recipe) => dispatch(relation, forest).claims.filter(claim => claim.tier === 2 && claim.facet.recipe.id === recipe);
  const evidence = (relation, currentForest) => buildTier2FacetEvidence({ relation, currentForest });

  test('qualified predication rejects competing owners, repeated IDs, wrong categories, and provisional assertions', () => {
    for (const extra of [{ predicate: 'other' }, { predicand: 'other' }, { recipient: 'other' }])
      assert.equal(recoverPredication(evidence({ ...relative, anchors: { ...relative.anchors, ...extra } }, relativeForest)).length, 0);
    for (const prefix of ['No', 'Not', 'Pending', 'Possible', 'Required', 'Rejected'])
      assert.equal(by({ ...relative, relation: `${prefix} ${relative.relation}` }, relativeForest, 'predication.dependency').length, 0);
    assert.equal(by({ ...relative, relation: `${relative.relation} if licensed` }, relativeForest, 'predication.dependency').length, 0);
    assert.equal(by({ ...relative, values: { ...relative.values, status: 'pending' } }, relativeForest, 'predication.dependency').length, 0);
    const wrong = structuredClone(relativeForest); wrong[0].label = 'VP';
    assert.equal(by(relative, wrong, 'predication.dependency').length, 0);
  });

  test('relative predication uses the explicit nominal and operator while verifying nested head context', () => {
    const claims = by(relative, relativeForest, 'predication.dependency');
    assert.equal(claims.length, 1);
    assert.deepEqual(claims[0].facet.evidence.currentAnchors, { predicate: ['operator'], predicand: ['nominal'] });
    assert.equal(by({ ...relative, anchors: { ...relative.anchors, nominalHead: 'other' } }, relativeForest, 'predication.dependency').length, 0);
    assert.equal(by(relative, [...relativeForest, leaf('operator', 'D')], 'predication.dependency').length, 0);
    const detached = structuredClone(relativeForest); detached.push(detached[0].children[0].children.pop());
    assert.equal(by(relative, detached, 'predication.dependency').length, 0);
    const result = dispatch(relative, relativeForest);
    for (const key of ['nominalHead', 'interpretation'])
      assert(result.evidenceCoverage.fields.find(field => field.key === key).unrecoveredItemIndices.length);
  });

  test('external relative predication preserves its exact NP and operator and the proved sister attachment', () => {
    const forest = [{ id: 'modified', label: 'NP', children: [
      { id: 'relative-clause', label: 'CP: relative adjunct', children: [leaf('relative-operator', 'NP: null relative operator', { silent: true })] },
      { id: 'head', label: 'NP', children: [leaf('noun', 'N')] }
    ] }, leaf('other', 'NP')];
    const relation = { relation: 'relative predication', anchors: { nominalHead: 'head', operator: 'relative-operator', relativeClause: 'relative-clause' },
      values: { interpretation: 'authored restrictive property' } };
    const claims = dispatch(relation, forest).claims.filter(claim => claim.tier === 2);
    assert.deepEqual(claims.map(claim => claim.facet.recipe.id), ['predication.dependency', 'pair-merge']);
    assert.deepEqual(claims.map(claim => claim.facet.evidence.currentAnchors), [
      { predicate: ['relative-operator'], predicand: ['head'] }, { host: ['head'], 'pair.member': ['relative-clause'] }
    ]);
    for (const extra of [{ predicand: 'other' }, { predicate: 'other' }, { relativeOperator: 'other' }])
      assert.equal(recoverPredication(evidence({ ...relation, anchors: { ...relation.anchors, ...extra } }, forest)).length, 0);
    for (const anchors of [{ ...relation.anchors, nominalHead: 'noun' }, { ...relation.anchors, operator: 'other' }, { ...relation.anchors, relativeClause: 'other' }]) {
      const changed = { ...relation, anchors };
      assert.equal(by(changed, forest, 'predication.dependency').length, 0);
      assert.equal(by(changed, forest, 'pair-merge').length, 0);
    }
    assert.equal(by(relation, [...forest, leaf('relative-operator', 'NP')], 'predication.dependency').length, 0);
    const separated = structuredClone(forest); separated.push(separated[0].children.pop());
    assert.equal(by(relation, separated, 'predication.dependency').length, 0);
    assert.equal(by(relation, separated, 'pair-merge').length, 0);
    for (const label of ['No relative predication', 'Possible relative predication', 'relative predication if licensed'])
      assert.equal(by({ ...relation, relation: label }, forest, 'pair-merge').length, 0);
    assert.equal(by({ ...relation, values: { ...relation.values, status: 'pending' } }, forest, 'predication.dependency').length, 0);
  });
});

describe('Holdout scoped participants', () => {
  const leaf = (id, label, extra = {}) => ({ id, label, word: id, ...extra });
  const forest = [{ id: 'root', label: 'TP', children: [
    { id: 'nominal', label: 'D', children: [leaf('host', 'D'),
      { id: 'relative', label: 'C[relative]', children: [leaf('operator', 'D[relative operator]'), leaf('resumptive', 'D[pro]')] }] },
    leaf('verb', 'V[past; object clitic 3fsg]'), leaf('otherVerb', 'V'),
    leaf('context', 'Disc[hanging-topic linkage]'), leaf('topic', 'D'), leaf('pronoun', 'D[clitic]'),
    ...['high', 'edge', 'low'].map(id => leaf(id, 'NP:A′-trace', { lineageId: 'wh' })),
    leaf('unrelated', 'DP', { lineageId: 'other' })
  ] }];
  const dispatch = (relation, currentForest = forest) => dispatchRelationClaims({ relation, currentForest, stageIndex: 0, relationIndex: 0 });
  const plan = (relation, currentForest = forest) => compileRelationRenderPlan([
    { statement: '', stageRecord: '', workspaceForest: currentForest, relations: [relation] }
  ]).frames[0].items;
  const claim = (relation, recipe, currentForest = forest) => dispatch(relation, currentForest).claims.find(c => c.tier === 2 && c.facet.recipe.id === recipe);
  const snapshot = (relation, run) => {
    const before = structuredClone({ relation, forest });
    const result = run();
    assert.deepEqual({ relation, forest }, before);
    return result;
  };

  test('one positions array identifies an asserted chain without claiming its descriptions or another movement', () => {
    const relation = { relation: 'A′-chain', anchors: { positions: ['high', 'edge', 'low'] },
      values: { positions: ['interrogative operator', 'intermediate edge', 'theta-marked object position'] } };
    const recovered = snapshot(relation, () => claim(relation, 'identity.occurrences'));
    assert.deepEqual(recovered.consumedEvidence, [{ field: 'anchors', key: 'positions', itemIndices: [0, 1, 2] }]);
    const items = plan(relation);
    assert.deepEqual(items.find(i => i.familyId === 'identity.occurrences').nodeIds, ['high', 'edge', 'low']);
    assert(!items.some(i => i.familyId === 'trajectory.phrasal' || i.kind === 'movement-arrow'));
    assert(items.some(i => i.kind === 'fallback' && i.relationRef.values.positions));
    for (const invalid of [
      { ...relation, relation: 'possible A′-chain' }, { ...relation, relation: 'no A′-chain' },
      { ...relation, relation: 'positions in a diagram' }, { ...relation, values: { status: 'failed' } },
      ...[['high', 'high'], ['high', 'missing'], ['high', 'edge', 'unrelated']].map(positions => ({ ...relation, anchors: { positions } }))
    ]) assert(!claim(invalid, 'identity.occurrences'), JSON.stringify(invalid));
    const noLineage = structuredClone(forest); delete noLineage[0].children.find(n => n.id === 'edge').lineageId;
    assert(!claim(relation, 'identity.occurrences', noLineage));
  });

  test('a discourse licensor stays context while the two nominal referents receive coindices', () => {
    const relation = { relation: 'Discourse coreference', anchors: { clausalPronoun: 'pronoun', discourseLicensor: 'context', hangingTopic: 'topic' },
      values: { dependencyType: 'discourse anaphora, not a syntactic topic-resumption chain' } };
    const recovered = snapshot(relation, () => claim(relation, 'coreference.coindex'));
    assert.deepEqual(recovered.consumedEvidence.map(x => x.key).sort(), ['clausalPronoun', 'hangingTopic']);
    const items = plan(relation);
    assert.deepEqual(items.find(i => i.familyId === 'coreference.coindex').nodeIds, ['pronoun', 'topic']);
    assert(!items.some(i => ['identity.occurrences', 'binding.dependency'].includes(i.familyId)));
    for (const invalid of [
      { ...relation, relation: 'possible Discourse coreference' }, { ...relation, relation: 'no Discourse coreference' },
      { ...relation, values: { status: 'pending' } }, { ...relation, anchors: { ...relation.anchors, otherReferent: 'unrelated' } },
      { ...relation, anchors: { ...relation.anchors, discourseLicensor: 'missing' } },
      { ...relation, anchors: { ...relation.anchors, discourseLicensor: 'unrelated' } },
      { ...relation, anchors: { clausalPronoun: 'pronoun', context: 'context', hangingTopic: 'topic' } }
    ]) assert(!claim(invalid, 'coreference.coindex'), JSON.stringify(invalid));
  });

  test('resumptive binding uses the binder and qualified dependent, not the overt clitic exponent', () => {
    const relation = { relation: 'Resumptive operator binding', anchors: { binder: 'operator', cliticExponent: 'verb', resumptiveArgument: 'resumptive' },
      values: { dependency: 'base-generated operator binds a pronominal object; no object extraction' } };
    const recovered = snapshot(relation, () => claim(relation, 'binding.dependency'));
    assert.deepEqual(recovered.consumedEvidence.map(x => x.key), ['binder', 'resumptiveArgument']);
    const items = plan(relation), path = items.find(i => i.kind === 'operator-variable-binding');
    assert.equal(path.operatorNodeId, 'operator'); assert.equal(path.variableNodeId, 'resumptive');
    assert.equal(path.scopeDomainNodeId, undefined);
    assert(!items.some(i => i.kind === 'binding-domain'));
    for (const invalid of [
      { ...relation, relation: 'possible Resumptive operator binding' }, { ...relation, relation: 'no Resumptive operator binding' },
      { ...relation, relation: 'resumptive association' }, { ...relation, values: { status: 'pending' } },
      { ...relation, anchors: { ...relation.anchors, resumptivePronoun: 'pronoun' } },
      { ...relation, anchors: { ...relation.anchors, operator: 'topic' } },
      ...['missing', 'operator'].map(resumptiveArgument => ({ ...relation, anchors: { ...relation.anchors, resumptiveArgument } }))
    ]) assert(!claim(invalid, 'binding.dependency'), JSON.stringify(invalid));
  });

  test('relative adjunction draws only the authored sister attachment', () => {
    const relation = { relation: 'Restrictive relative adjunction', anchors: { nominalHost: 'host', relativeAdjunct: 'relative', operator: 'operator' },
      values: { mergeType: 'pair-Merge', interpretation: 'books x such that Samer bought x' } };
    const recovered = snapshot(relation, () => claim(relation, 'pair-merge'));
    assert.deepEqual(recovered.consumedEvidence.map(x => x.key), ['nominalHost', 'relativeAdjunct']);
    assert(plan(relation).some(i => i.familyId === 'pair-merge.fork'));
    for (const invalid of [
      { ...relation, relation: 'possible Restrictive relative adjunction' }, { ...relation, relation: 'no Restrictive relative adjunction' },
      { ...relation, values: { status: 'failed' } }, { ...relation, anchors: { ...relation.anchors, host: 'topic' } },
      { ...relation, anchors: { ...relation.anchors, modifier: 'pronoun' } },
      ...['missing', 'operator', 'nominal'].map(nominalHost => ({ ...relation, anchors: { ...relation.anchors, nominalHost } }))
    ]) assert(!claim(invalid, 'pair-merge'), JSON.stringify(invalid));
  });

  test('explicit thematic role in argument or clitic licensing retains its predicate and pronominal argument', () => {
    const relation = { relation: 'Object-clitic licensing', anchors: { inflectedVerb: 'verb', pronominalArgument: 'resumptive' },
      values: { thetaRole: 'theme', objectFeatures: 'third person feminine singular', implementation: 'The overt suffix licenses a silent doubled pronoun.' } };
    const recovered = snapshot(relation, () => claim(relation, 'theta-grid'));
    assert.deepEqual(recovered.consumedEvidence.map(x => [x.field, x.key]), [
      ['anchors', 'inflectedVerb'], ['anchors', 'pronominalArgument'], ['values', 'thetaRole']
    ]);
    const plaque = plan(relation).find(i => i.plaqueStyle === 'theta-grid');
    assert.deepEqual(plaque.anchorNodeIds, ['verb']);
    assert.deepEqual(plaque.thetaRoles.map(({ nodeId, label }) => ({ nodeId, label })), [{ nodeId: 'resumptive', label: 'theme' }]);
    assert(claim({ ...relation, relation: 'argument licensing' }, 'theta-grid'));
    for (const invalid of [
      { ...relation, relation: 'possible Object-clitic licensing' }, { ...relation, relation: 'no Object-clitic licensing' },
      { ...relation, relation: 'complement selection' }, { ...relation, values: { implementation: 'theme' } },
      { ...relation, values: { thetaRole: ['theme', 'agent'] } }, { ...relation, values: { thetaRole: 'theme', status: 'pending' } },
      { ...relation, anchors: { ...relation.anchors, predicate: 'otherVerb' } },
      { ...relation, anchors: { ...relation.anchors, argument: 'topic' } },
      { ...relation, anchors: { ...relation.anchors, pronominalArgument: 'missing' } }
    ]) assert(!claim(invalid, 'theta-grid'), JSON.stringify(invalid));
    assert(!claim(relation, 'theta-grid', [leaf('verb', 'V'), leaf('resumptive', 'D')]));
  });
});

const ellipsis = () => ({ currentForest: [
  { id: 'first', label: 'v', children: [{ id: 'overt', label: 'V', word: 'read' }] },
  { id: 'second', label: 'v', silent: true, children: [{ id: 'silent', label: 'V', word: 'read', silent: true }] },
  { id: 'modal', label: 'T', word: 'will' }
], relation: { relation: 'verbal ellipsis licensing and antecedence',
  anchors: { antecedent: 'first', licensor: 'modal', target: 'second' },
  values: { identityCondition: 'same predicate', realization: 'target domain unpronounced' } }, stageIndex: 0, relationIndex: 0 });
const facets = input => dispatchRelationClaims(input).facets.map(f => f.recipe.id);

test('a compound verbal ellipsis claim depicts the exact silent target and independent antecedence', () => {
  const input = ellipsis(), original = structuredClone(input), output = dispatchRelationClaims(input);
  assert(facets(input).includes('ellipsis.site'));
  assert(facets(input).includes('correspondence.alignment'));
  assert.deepEqual(output.facets.find(f => f.recipe.id === 'ellipsis.site').evidence.currentAnchors['ellipsis.site'], ['second']);
  assert(!facets(input).includes('movement.path'));
  assert.deepEqual(input, original);
});

test('ellipsis never infers silence or arbitrarily selects a competing antecedent or site', () => {
  for (const mutate of [
    i => { i.relation.relation = 'possible verbal ellipsis licensing and antecedence'; },
    i => { i.relation.values.status = 'denied'; },
    i => { i.relation.anchors.target = ['second', 'first']; },
    i => { i.relation.anchors.identitySource = 'modal'; },
    i => { i.currentForest.push(structuredClone(i.currentForest[1])); }
  ]) {
    const i = ellipsis(); mutate(i);
    assert(!facets(i).includes('correspondence.alignment'), mutate.toString());
  }
  const audible = ellipsis(); delete audible.currentForest[1].silent; delete audible.currentForest[1].children[0].silent;
  assert(!facets(audible).includes('ellipsis.site'));
  assert(facets(audible).includes('correspondence.alignment'), 'antecedence does not itself assert deletion');
});
