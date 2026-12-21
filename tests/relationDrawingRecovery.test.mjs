import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import { dispatchRelationClaims } from '../replay/relations/tier2RelationDispatch.ts';
import { compileRelationRenderPlan } from '../replay/relations/renderPlanCompiler.ts';
import { visiblePlanFrameItems } from '../replay/relations/relationFrame.ts';
import { bindRelationPlanFrame } from '../replay/relations/geometryBinding.ts';
import { readFileSync } from 'node:fs';
import { prepareReplay } from '../replay/prepareReplay.ts';
import { formatAuthoredWitnessSurface, formatTraceSurfaceForDisplayValue } from '../replay/replaySurfaceNotation.ts';

const leaf = (id, label = 'N', extra = {}) => ({ id, label, word: id, ...extra });
const node = (id, label, children) => ({ id, label, children });
const inspect = (anchors, values, forest, name = 'An open authored claim') => {
  const relation = { relation: name, anchors, ...(values ? { values } : {}) };
  const dispatch = dispatchRelationClaims({ relation, currentForest: forest, stageIndex: 0, relationIndex: 0 });
  const plan = compileRelationRenderPlan([{ statement: 'Completed syntax', stageRecord: 'Authored explanation', relations: [relation], workspaceForest: forest }]);
  return { dispatch, plan, items: plan.frames[0].items, has: id => dispatch.facets.some(f => f.recipe.id === id) };
};
const nominal = [node('dp', 'DP', [leaf('dem', 'D'), node('np', 'NP', [node('ap', 'AP', [leaf('adj', 'A')]), leaf('noun', 'N')])])];

test('nominal members with one shared feature bundle use the Orchard vine', () => {
  for (const name of ['Nominal concord', 'Unlisted name', '名前']) {
    const result = inspect({ adjective: 'adj', demonstrative: 'dem', noun: 'noun' }, { number: 'plural', explanation: 'Weak inflection' }, nominal, name);
    assert(result.has('feature-sharing'));
    const vine = result.items.find(item => item.linkStyle === 'feature-sharing');
    assert.deepEqual(new Set(vine.pairs.flatMap(p => [p.fromNodeId, p.toNodeId])), new Set(['adj', 'dem', 'noun']));
    assert.equal(vine.label, 'number: plural');
    assert.equal(result.items.some(item => item.kind === 'directed-path'), false);
    assert.deepEqual(result.dispatch.primaryRelation.values, { explanation: 'Weak inflection' });
    assert.equal(visiblePlanFrameItems(result.plan, 0, new Set()).some(item => item.linkStyle === 'feature-sharing'), false);
    const bound = bindRelationPlanFrame(result.plan, 0, id => ({ x: ['adj', 'dem', 'noun'].indexOf(id) * 100, y: 60 }));
    assert.equal(bound.primitives.filter(p => p.shapeStyle === 'feature-sharing-vine').length, 3);
  }
  for (const zero of ['⁰', '^0', '0']) {
    const marked = structuredClone(nominal);
    marked[0].children[0].label = `D${zero} [plural]`;
    marked[0].children[1].children[1].label = `N${zero} [plural]`;
    assert(inspect({ demonstrative: 'dem', noun: 'noun' }, { number: 'plural' }, marked).has('feature-sharing'));
  }
});

test('nominal feature recovery does not infer agreement across clauses, missing nodes, or directed claims', () => {
  const anchors = { adjective: 'adj', demonstrative: 'dem', noun: 'noun' };
  for (const [a, v, f] of [
    [anchors, {}, nominal],
    [{ ...anchors, noun: 'absent' }, { number: 'plural' }, nominal],
    [{ ...anchors, controller: 'dem' }, { number: 'plural' }, nominal],
    [anchors, { number: 'plural', outcome: 'failed' }, nominal],
    [anchors, { number: 'plural' }, [node('clause', 'CP', [nominal[0].children[0], nominal[0].children[1]])]],
    [anchors, { number: 'plural' }, [node('dp', 'DP', [leaf('dem', 'D'), node('cp', 'CP', [leaf('adj', 'A'), leaf('noun', 'N')])])]],
    [{ adjective: 'adj', noun: 'adj' }, { number: 'plural' }, nominal]
  ]) assert.equal(inspect(a, v, f).has('feature-sharing'), false);
  const ambiguous = inspect({ bearers: ['adj', 'dem'], participants: ['noun', 'dem'] }, { features: 'plural' }, nominal);
  assert.equal(ambiguous.has('feature-sharing'), false);
});

test('a quantifier and noun share a literal bundle only within one nominal domain', () => {
  const forest = [node('n', 'NP', [node('qp', 'QP', [leaf('q', 'Q')]), leaf('noun', 'N')])];
  const r = inspect({ quantifier: 'q', noun: 'noun' }, { features: ['singular', 'an unfamiliar Case'] }, forest);
  assert(r.has('feature-sharing'));
  assert.equal(r.items.some(item => item.kind === 'directed-path'), false);
  for (const zero of ['⁰', '^0', '0']) {
    const marked = structuredClone(forest);
    marked[0].children[0].children[0].label = `Q${zero} [singular]`;
    marked[0].children[1].label = `N${zero} [singular]`;
    assert(inspect({ quantifier: 'q', noun: 'noun' }, { features: 'singular' }, marked).has('feature-sharing'));
  }
  for (const f of [[leaf('q', 'Q'), leaf('noun', 'N')], [node('n', 'NP', [leaf('q', 'C'), leaf('noun', 'N')])],
    [node('n', 'NP', [node('cp', 'CP', [leaf('q', 'Q')]), leaf('noun', 'N')])]]) {
    assert(!inspect({ quantifier: 'q', noun: 'noun' }, { features: ['singular', 'allative'] }, f).has('feature-sharing'));
  }
});

test('separate explicit idiom components earn underlines without interpreting ordinary predicates as idioms', () => {
  const forest = [node('vp', 'VP', [leaf('v', 'V'), node('object', 'NP', [leaf('n')])])];
  const result = inspect({ idiomVerb: 'v', idiomNominal: 'object', subject: 'n' }, { interpretation: 'A literal authored interpretation' }, forest);
  assert(result.has('idiom.chunks'));
  assert.deepEqual(result.items.find(i => i.badgeStyle === 'idiom-chunk').badges.map(b => b.nodeId), ['v', 'object']);
  assert.equal(result.items.some(i => i.domainStyle === 'idiom'), false);
  for (const anchors of [{ verb: 'v', nominal: 'object' }, { idiomVerb: 'v' }, { idiomVerb: 'v', idiomNominal: 'missing' },
    { idiomVerb: 'v', idiomNominal: 'v' }, { idiomChunks: ['v', 'object'], idiomaticChunks: ['v', 'n'] }]) {
    assert.equal(inspect(anchors, { explanation: 'The verb and nominal form an idiom.' }, forest).has('idiom.chunks'), false);
  }
});

test('binding without an authored domain draws a connection and does not manufacture a circle', () => {
  const forest = [node('clause', 'TP', [leaf('binder', 'D'), leaf('anaphor', 'D'), leaf('controller', 'D')])];
  const result = inspect({ binder: 'binder', anaphor: 'anaphor', controller: 'controller' }, { reference: 'A name' }, forest);
  assert(result.has('binding.dependency'));
  const link = result.items.find(i => i.kind === 'operator-variable-binding');
  assert.equal(link.operatorNodeId, 'binder'); assert.equal(link.variableNodeId, 'anaphor');
  assert.equal(link.scopeDomainNodeId, undefined);
  assert.equal(result.items.some(i => i.kind === 'binding-domain'), false);
  for (const [anchors, values] of [
    [{ localSubject: 'binder', anaphor: 'anaphor' }, {}],
    [{ binder: 'binder', anaphor: 'anaphor', domain: 'missing' }, {}],
    [{ binder: 'binder', anaphor: 'binder' }, {}],
    [{ binder: 'binder', anaphor: 'anaphor' }, { outcome: 'failed' }]
  ]) assert.equal(inspect(anchors, values, forest).has('binding.dependency'), false);
  assert.equal(inspect({ binder: 'binder', bound: 'anaphor' }, {}, forest, 'Binding').has('binding.dependency'), false,
    'Tier 2 must not rescue a registered Binding claim missing its required domain');
});

test('polarity licensing reuses association curves without asserting strong-NPI status', () => {
  const forest = [node('root', 'TP', [leaf('licensor', 'D'), leaf('item', 'Adv')])];
  const namedNpi = inspect({ licensor: 'licensor', licensee: 'item' }, { basis: 'downward-entailing scope' }, forest, 'NPI licensing');
  assert(namedNpi.has('polarity.licensing'));
  assert.equal(namedNpi.has('strong-npi'), false);
  assert.deepEqual(namedNpi.items.find(item => item.linkStyle === 'strong-npi').pairs,
    [{ fromNodeId: 'licensor', toNodeId: 'item' }]);
  assert.equal(inspect({ licensor: 'licensor', licensee: 'item' }, {}, forest, 'Generic licensing').has('polarity.licensing'), false);
  for (const [source, target] of [['licensor', 'polarityItem'], ['licensingDP', 'negativePolarityItem'], ['licenser', 'minimizer']]) {
    const result = inspect({ [source]: 'licensor', [target]: 'item' }, { interpretation: 'Authored meaning' }, forest);
    assert(result.has('polarity.licensing'));
    assert.equal(result.has('strong-npi'), false);
    const link = result.items.find(i => i.linkStyle === 'strong-npi');
    assert.deepEqual(link.pairs, [{ fromNodeId: 'licensor', toNodeId: 'item' }]);
    assert.equal(link.label, undefined);
    const bound = bindRelationPlanFrame(result.plan, 0,
      id => ({ x: id === 'licensor' ? 20 : 220, y: id === 'licensor' ? 50 : 250 }));
    const curve = bound.primitives.find(p => p.shapeStyle === 'strong-npi');
    assert.equal(curve.d, 'M 20.0 90.0 Q 120.0 334.0 220.0 290.0',
      'each endpoint stays below its own label when the anchors have different heights');
  }
  for (const [anchors, values] of [
    [{ licensor: 'licensor', goal: 'item' }, {}],
    [{ licensor: 'licensor', polarityItem: 'missing' }, {}],
    [{ licensor: 'licensor', polarityItem: 'item' }, { outcome: 'unlicensed' }]
  ]) assert.equal(inspect(anchors, values, forest).has('polarity.licensing'), false);
  const strong = inspect({ licensor: 'licensor', npi: 'item' }, { feature: 'strong NPI' }, forest);
  assert(strong.has('strong-npi'));
  assert.equal(strong.has('polarity.licensing'), false);
  assert.equal(strong.items.filter(i => i.linkStyle === 'strong-npi').length, 1);
});

test('an authored whole-clause grammaticality judgment earns a verdict glyph', () => {
  const forest = [node('clause', 'CP', [leaf('word', 'N')])];
  for (const [name, role, field] of [
    ['grammaticality judgment', 'clause', 'judgment'],
    ['completed grammaticality assessment', 'candidate', 'judgment'],
    ['convergence judgment', 'completedRoot', 'status'],
    ['completed derivation judgment', 'analysisRoot', 'judgment'],
    ['grammaticality', 'root', 'status'],
    ['GB convergence', 'clause', 'judgment']
  ]) {
    const result = inspect({ [role]: 'clause' }, { [field]: 'grammatical' }, forest, name);
    assert(result.has('judgment.verdict'));
    const verdict = result.items.find(item => item.kind === 'analysis-verdict');
    assert.equal(verdict.analysisNodeId, 'clause');
    assert.equal(verdict.judgment, 'grammatical');
  }
  assert.equal(inspect({ clause: 'clause' }, { judgment: 'grammatical' }, forest).has('judgment.verdict'), true,
    'an explicit clause and judgment do not require a prescribed relation name');
  assert.equal(inspect({ clause: 'clause' }, { status: 'grammatical' }, forest).has('judgment.verdict'), false);
  assert.equal(inspect({ clause: 'clause' }, { judgment: 'illicit under the adopted locality theory' }, forest, 'grammaticality judgment').has('judgment.verdict'), true);
  assert.equal(inspect({ clause: 'missing' }, { judgment: 'grammatical' }, forest, 'grammaticality judgment').has('judgment.verdict'), false);
  assert.equal(inspect({ root: 'word', clause: 'clause' }, { judgment: 'grammatical' }, forest, 'grammaticality judgment').has('judgment.verdict'), false);
});

test('an explicit agreement controller and target retain their direction beside a finite head', () => {
  const forest = [node('clause', 'IP', [leaf('subject', 'DP'), node('infl', 'I', [leaf('verb', 'V')])])];
  const anchors = { controller: 'subject', target: 'verb', finiteHead: 'infl' };
  const result = inspect(anchors, { features: 'third-person singular' }, forest, 'subject agreement');
  assert(result.has('feature.dependency'));
  const connector = result.items.find(item => item.kind === 'directed-path');
  assert.equal(connector.fromNodeId, 'verb');
  assert.equal(connector.toNodeId, 'subject');
  assert.equal(inspect(anchors, { features: 'third-person singular' }, forest).has('feature.dependency'), false);
  assert.equal(inspect({ ...anchors, target: 'subject' }, { features: 'third-person singular' }, forest, 'subject agreement').has('feature.dependency'), false);
});

// Francis approved on 27 Oct 2026 (relayed by the coordinating agent) that a concord
// claim draws like an agreement claim; the relation name still decides nothing else.
test('a concord controller and target draw like an agreement controller and target', () => {
  const forest = [node('np', 'NP', [leaf('possessor', 'D'), leaf('noun', 'N')])];
  const anchors = { controller: 'noun', target: 'possessor' };
  for (const name of ['concord', 'genitive concord', 'noun_class_concord']) {
    const result = inspect(anchors, { gender: 'feminine', number: 'singular' }, forest, name);
    assert(result.has('feature.dependency'), name);
    const connector = result.items.find(item => item.kind === 'directed-path');
    assert.deepEqual([connector.fromNodeId, connector.toNodeId], ['possessor', 'noun'], name);
  }
  assert.equal(inspect(anchors, { gender: 'feminine' }, forest).has('feature.dependency'), false);
  assert.equal(inspect(anchors, { gender: 'feminine' }, forest, 'concordance').has('feature.dependency'), false);
});

test('a failed agreement claim draws its dependency as blocked; a failed concord claim stays neutral', () => {
  // Main reads a failed agreement claim as blocked. The concord reading this branch
  // adds draws only claims stated positively, so a failed concord claim draws nothing.
  const forest = [node('np', 'NP', [leaf('possessor', 'D'), leaf('noun', 'N')])];
  const connectors = name => inspect({ controller: 'noun', target: 'possessor' }, { number: 'plural' }, forest, name).items
    .filter(item => item.kind === 'directed-path');
  assert(connectors('failed agreement').length > 0);
  assert(connectors('failed agreement').every(item => item.outcome === 'blocked'));
  assert.deepEqual(connectors('failed concord'), []);
});

test('qualified parasitic arguments need both actual gap occurrences', () => {
  const forest = [node('root', 'CP', [leaf('filler', 'DP'), leaf('ordinary', 'DP', { silent: true }), leaf('parasitic', 'DP', { silent: true })])];
  const anchors = { whLicenser: 'filler', matrixObject: 'ordinary', parasiticObject: 'parasitic' };
  const result = inspect(anchors, {}, forest);
  assert(result.has('parasitic-gap.copy'));
  const fork = result.items.find(i => i.kind === 'parasitic-gap-copy');
  assert.equal(fork.contentNodeId, 'filler');
  assert.equal(fork.ordinaryGapNodeId, 'ordinary');
  assert.deepEqual(fork.parasiticGapNodeIds, ['parasitic']);
  const overt = structuredClone(forest); delete overt[0].children[2].silent;
  assert.equal(inspect(anchors, {}, overt).has('parasitic-gap.copy'), false);
  assert.equal(inspect({ ...anchors, matrixObject: 'missing' }, {}, forest).has('parasitic-gap.copy'), false);
  const copies = forest[0].children.map(n => ({ ...n, lineageId: 'argument', word: undefined,
    children: [leaf(n.id + '-head', 'N')] }));
  assert(inspect(anchors, {}, [node('root', 'CP', copies)]).has('parasitic-gap.copy'));
  copies[2].lineageId = 'unrelated';
  assert.equal(inspect(anchors, {}, [node('root', 'CP', copies)]).has('parasitic-gap.copy'), false);
});

test('named chains preserve distinct groups, literal ownership and relation timing', () => {
  const forest = [node('root', 'TP', [
    ...['s1', 's2'].map(id => leaf(id, 'D', { lineageId: 'subject' })),
    ...['c1', 'c2', 'c3'].map(id => leaf(id, 'V', { lineageId: 'complex' }))
  ])];
  const result = inspect({ subjectOccurrences: ['s1', 's2'], auxiliaryChain: ['c1', 'c2', 'c3'] }, { pronunciation: 'A separate claim' }, forest);
  const groups = result.items.filter(i => i.kind === 'coindex');
  assert.deepEqual(groups.map(i => i.nodeIds), [['s1', 's2'], ['c1', 'c2', 'c3']]);
  assert.notEqual(groups[0].index, groups[1].index);
  assert.deepEqual(result.dispatch.primaryRelation.values, { pronunciation: 'A separate claim' });
  assert.equal(visiblePlanFrameItems(result.plan, 0, new Set()).some(i => i.kind === 'coindex'), false);
  for (const ids of [['s1', 'c1'], ['s1', 's1'], ['s1', 'missing']]) {
    assert.equal(inspect({ subjectOccurrences: ids }, {}, forest).has('identity.occurrences'), false);
  }
  const oneInvalid = inspect({ subjectOccurrences: ['s1', 'c1'], auxiliaryChain: ['c1', 'c2'] }, {}, forest);
  assert.deepEqual(oneInvalid.items.filter(i => i.kind === 'coindex').map(i => i.nodeIds), [['c1', 'c2']]);
  const noLineage = structuredClone(forest); noLineage[0].children.forEach(n => delete n.lineageId);
  assert.equal(inspect({ subjectOccurrences: ['s1', 's2'] }, {}, noLineage).has('identity.occurrences'), false);
});

test('separately named chain occurrences earn identity without another movement arrow', () => {
  const forest = [node('root', 'TP', [leaf('high', 'DP', { lineageId: 'one' }),
    leaf('low', 'DP', { lineageId: 'one', silent: true }), leaf('other', 'DP', { lineageId: 'two' })])];
  for (const anchors of [{ pronouncedOccurrence: 'high', unpronouncedOccurrence: 'low' },
    { chainFoot: 'low', chainHead: 'high' }, { higherOccurrence: 'high', thematicOccurrence: 'low' }]) {
    const r = inspect(anchors, { pronunciation: 'Only the higher copy is pronounced.' }, forest);
    assert(r.has('identity.occurrences'));
    assert(!r.has('movement.path'));
    assert(r.items.some(item => item.kind === 'fallback' && item.relationRef.values.pronunciation));
    assert.deepEqual(r.items.find(item => item.kind === 'coindex').nodeIds.slice().sort(), ['high', 'low']);
    for (const lower of ['high', 'other', 'missing']) assert(!inspect({ ...anchors, ...Object.fromEntries(Object.entries(anchors).filter(([, id]) => id === 'low').map(([key]) => [key, lower])) }, {}, forest).has('identity.occurrences'));
  }
  const noLineage = structuredClone(forest); delete noLineage[0].children[1].lineageId;
  assert(!inspect({ pronounced: 'high', unpronounced: 'low' }, {}, noLineage).has('identity.occurrences'));
});

test('a growing recovered chain keeps the registered identity index', () => {
  const forest = [node('root', 'CP', ['a', 'b', 'c'].map(id => leaf(id, 'D', { lineageId: 'same' })))];
  const make = relation => ({ statement: 'State', stageRecord: 'Record', workspaceForest: forest, relations: [relation] });
  const plan = compileRelationRenderPlan([
    make({ relation: 'Identity', anchors: { occurrences: ['a', 'b'] } }),
    make({ relation: 'Open restatement', anchors: { subjectOccurrences: ['c', 'a', 'b'] } })
  ]);
  const indices = plan.frames.flatMap(frame => frame.items.filter(i => i.kind === 'coindex').map(i => i.index));
  assert(indices.length >= 2);
  assert.equal(new Set(indices).size, 1);
});

test('a concord claim draws only when each feature row is one feature value', () => {
  // On 50c09be number: 'default sg' drew positive concord.
  const forest = [node('np', 'NP', [leaf('possessor', 'D'), leaf('noun', 'N')])];
  const anchors = { controller: 'noun', target: 'possessor' };
  for (const values of [{ number: 'default sg' }, { number: 'none' }, { number: '-' }, { number: 'n/a' },
    { number: 'plural', gender: 'masculine or neuter' }]) {
    assert.equal(inspect(anchors, values, forest, 'concord').has('feature.dependency'), false, JSON.stringify(values));
  }
  assert(inspect(anchors, { number: 'plural', gender: 'masc' }, forest, 'concord').has('feature.dependency'));
});

describe('Relation component parity', () => {
  const leaf = (id, extra = {}) => ({ id, label: 'DP', word: id, ...extra });
  const forest = [{ id: 'root', label: 'TP', children: [leaf('a'), { id: 'body', label: 'TP', children: [leaf('b'), leaf('c')] }] }];
  const stage = (relations, workspaceForest = forest) => ({ statement: '', stageRecord: '', relations, workspaceForest });
  const compile = relations => compileRelationRenderPlan([stage(relations)]);
  const point = id => ({ x: ['root', 'a', 'body', 'b', 'c'].indexOf(id) * 180, y: id === 'root' ? 0 : id === 'body' ? 100 : 200 });
  const paint = plan => bindRelationPlanFrame(plan, 0, point).primitives;

  test('complete recovered control has the same domain, connector and two indices as Tier 1', () => {
    const anchors = { controller: 'a', controllee: 'b', domain: 'body' };
    const native = compile([{ relation: 'Control', anchors }]);
    const recovered = compile([{ relation: 'obligatory subject control', anchors }]);
    assert.deepEqual(paint(recovered), paint(native));
    const coindex = recovered.frames[0].items.find(i => i.familyId === 'control.dependency' && i.kind === 'coindex');
    assert.deepEqual(coindex.nodeIds, ['a', 'b']);
    assert.equal(coindex.index, 'i');
    assert.equal(coindex.claimTier, 2);
  });

  test('control retains explicit indices and does not invent an unprovided domain', () => {
    const items = compile([{ relation: 'obligatory subject control', anchors: { controller: 'a', controlledSubject: 'b' }, values: { index: 'k' } }]).frames[0].items;
    assert.equal(items.find(i => i.kind === 'coindex').index, 'k');
    assert(!items.some(i => i.domainStyle === 'control-domain'));
    assert.equal(items.filter(i => i.kind === 'directed-path').length, 1);
  });

  test('mixed native and recovered control uses one stable dependency-index allocation', () => {
    const relations = ['Control', 'obligatory subject control'].map((relation, i) => ({ relation,
      anchors: { controller: 'a', controllee: i ? 'c' : 'b', domain: 'body' } }));
    const plan = compileRelationRenderPlan([stage(relations), stage([{ ...relations[1], values: { index: 'j' } }])]);
    const indices = plan.frames[0].items.filter(i => i.kind === 'coindex' && i.familyId === 'control.dependency');
    assert.deepEqual(indices.map(i => i.index), ['i', 'j']);
    assert.equal(plan.frames[1].items.filter(i => i.kind === 'coindex' && i.familyId === 'control.dependency').at(-1).index, 'j');
  });

  test('recovered phase arcs share Tier-1 primary and secondary geometry', () => {
    const native = compile(['body', 'root'].map(phase => ({ relation: 'Phase', anchors: { phase } })));
    const recovered = compile(['body', 'root'].map(phase => ({ relation: 'phase membership', anchors: { phase } })));
    assert(recovered.frames[0].items.every(i => i.claimTier === 2));
    assert.deepEqual(paint(recovered), paint(native));
    assert.deepEqual(recovered.frames[0].items.filter(i => i.domainStyle === 'phase').map(i => i.phasePrimary), [true, false]);
    const mixed = compile([{ relation: 'Phase', anchors: { phase: 'body' } }, { relation: 'phase membership', anchors: { phase: 'root' } }]);
    assert.deepEqual(paint(mixed), paint(native));
    const withEdge = name => compile([{ relation: name, anchors: { phase: 'body', edge: 'b' } }]);
    const recoveredWithEdge = withEdge('phase membership');
    assert.equal(recoveredWithEdge.frames[0].items.filter(i => i.domainStyle === 'transfer-edge').length, 1,
      'the independently recovered edge outline remains visible');
  });

  test('intervention preserves the same attempted path and blocker as Tier 1', () => {
    const anchors = { probe: 'a', intervener: 'b', target: 'c' }, values = { outcome: 'blocked' };
    const native = compile([{ relation: 'Intervention', anchors, values }]);
    const recovered = compile([{ relation: 'interrogative intervention', anchors, values }]);
    assert.deepEqual(paint(recovered), paint(native));
    assert.equal(recovered.frames[0].items.filter(i => i.badgeStyle === 'intervener').length, 1);
    const independent = compile([{ relation: 'interrogative intervention', anchors: { probe: 'a', intendedGoal: 'c', intervener: 'b', judgedAnchor: 'root' }, values }]);
    assert(independent.frames[0].items.some(i => i.badgeStyle === 'local-judgment'), 'a separately anchored judgment survives');
  });

  test('the shared modifier fork does not change native PairMerge branches', () => {
    const native = compile([{ relation: 'PairMerge', anchors: { pairMember: 'b', host: 'c' } }]);
    const recovered = compile([{ relation: 'relative-clause restriction', anchors: { modifier: 'b', nominalHead: 'c' } }]);
    assert.deepEqual(paint(recovered), paint(native));
  });

  test('different recovered QR dependencies do not reuse the same index', () => {
    const low = n => leaf('low'+n, { lineageId: 'q'+n });
    const high = n => leaf('high'+n, { lineageId: 'q'+n, silent: true });
    const prior = [{ id: 'body', label: 'TP', children: [low(1), low(2)] }];
    const current = [{ id: 'outer', label: 'TP', children: [high(1), high(2), ...prior] }];
    const draw = native => compileRelationRenderPlan([stage([], prior), stage([1, 2].map(n => native
      ? { relation: 'QuantifierRaising', anchors: { pronouncedQP: 'low'+n, lfQP: 'high'+n, scopeDomain: 'body' } }
      : { relation: 'covert object Internal Merge', anchors: { lowerOccurrence: 'low'+n, higherOccurrence: 'high'+n, scopeHost: 'body' }, values: { motivation: 'inverse quantifier scope' } }), current)]);
    const items = p => p.frames[1].items.filter(i => i.kind === 'quantifier-raising');
    assert.deepEqual(items(draw(false)).map(i => i.index), ['i', 'j']);
    assert.deepEqual(items(draw(false)).map(i => [i.pronouncedNodeId, i.lfNodeId, i.scopeDomainNodeId, i.index]),
      items(draw(true)).map(i => [i.pronouncedNodeId, i.lfNodeId, i.scopeDomainNodeId, i.index]));
  });
});

describe('Diverse recovery', () => {
  const examples = JSON.parse(readFileSync(new URL('../fixtures/replay-regressions/diverse-recovery.json', import.meta.url))).examples;
  const walk = node => [node, ...(node.children ?? []).flatMap(walk)];
  const expand = example => {
    const bank = new Map();
    const node = n => {
      if (n.refId) return structuredClone(bank.get(n.refId));
      const out = { ...n, children: (n.children ?? []).map(node) };
      bank.set(n.id, out);
      return out;
    };
    return example.analysis.derivationStages.map(s => ({ ...structuredClone(s), workspaceForest: s.workspaceForest.map(node) }));
  };
  const saved = id => expand(examples.find(e => e.id === id));
  const inspect = (stage, relation) => {
    const dispatch = dispatchRelationClaims({ relation, currentForest: stage.workspaceForest,
      currentRealizations: stage.realizations, stageIndex: 0, relationIndex: 0 });
    const items = compileRelationRenderPlan([{ ...stage, relations: [relation] }]).frames[0].items;
    return { dispatch, items, families: dispatch.claims.filter(c => c.tier === 2).map(c => c.facet.recipe.id) };
  };
  const pfCases = examples.flatMap(example => expand(example).flatMap(stage => stage.relations
    .filter(r => Object.keys(r.values ?? {}).some(k => ['output', 'form', 'inputWord', 'inputSpelling'].includes(k))
      && /realization|contraction/u.test(r.relation))
    .map(relation => ({ id: example.id, stage, relation }))));

  test('saved joint spellings belong to every authored contributor, including an anchored containing domain', () => {
    assert.equal(pfCases.length, 13);
    for (const { id, stage, relation } of pfCases) {
      const original = structuredClone(stage);
      const plates = inspect(stage, relation).items.filter(i => i.kind === 'node-plaque' && i.plaqueStyle === 'realization');
      assert.equal(plates.length, 1, `${id}: ${relation.relation}`);
      assert.deepEqual(new Set(plates[0].anchorNodeIds), new Set(Object.values(relation.anchors).flat()));
      assert(!inspect(stage, relation).items.some(i => ['trajectory', 'rewrite-arrow'].includes(i.kind)));
      assert.deepEqual(stage, original);
      const plan = compileRelationRenderPlan([{ ...stage, relations: [relation] }, { ...stage, relations: [] }]);
      assert(visiblePlanFrameItems(plan, 1, new Set()).some(i => i.kind === 'node-plaque'
        && i.plaqueStyle === 'realization'), 'Tier 2 persists beyond its moment');
    }
  });

  test('joint spelling recovery refuses incomplete, ambiguous and denied groups', () => {
    for (const source of pfCases) {
      const key = Object.keys(source.relation.values).find(k => ['output', 'form', 'inputWord', 'inputSpelling'].includes(k));
      for (const mutate of [
        (s, r) => { delete s.realizations; },
        (s, r) => { s.realizations.push(...structuredClone(s.realizations)); },
        (s, r) => { r.anchors[Object.keys(r.anchors).at(-1)] = 'missing'; },
        (s, r) => { r.values[key] = ''; },
        (s, r) => { r.values.surfaceForm = 'competing spelling'; },
        (s, r) => { r.relation = `Possible ${r.relation}`; },
        (s, r) => { r.values.status = 'denied'; }
      ]) {
        const s = structuredClone(source.stage), r = structuredClone(source.relation); mutate(s, r);
        const collective = inspect(s, r).items.filter(i => i.kind === 'node-plaque'
          && i.plaqueStyle === 'realization' && i.anchorNodeIds.length > 1);
        assert.equal(collective.length, 0, `${source.id}: ${mutate}`);
      }
    }
  });

  test('explicit agreement probes control collection; a separate expression target remains context', () => {
    const stage = saved('sol-hindi-ergative-perfect')[2];
    for (const [index, probe] of [[0, 'perfect'], [1, 'pastAuxiliary']]) {
      const relation = stage.relations[index], result = inspect(stage, relation);
      assert(result.families.includes('feature.dependency'));
      const paths = result.items.filter(i => i.kind === 'directed-path');
      assert(paths.length);
      assert(paths.every(p => p.fromNodeId === probe && p.toNodeId === 'objectD'));
      if (index === 0) assert.deepEqual(result.dispatch.evidenceCoverage.fields.find(f => f.key === 'target').unrecoveredItemIndices, [0]);
      for (const mutate of [
        r => { r.anchors.controller = 'missing'; },
        r => { r.anchors.probe = ['perfect', 'pastAuxiliary']; },
        r => { r.values = {}; }
      ]) {
        const changed = structuredClone(relation); mutate(changed);
        assert(!inspect(stage, changed).families.includes('feature.dependency'), String(mutate));
      }
      const noController = structuredClone(relation); delete noController.anchors.controller;
      assert(!inspect(stage, noController).items.some(i => i.kind === 'directed-path' && i.toNodeId === 'objectD'));
    }
  });

  test('causee Case requires a separate giver and literal, not the role name alone', () => {
    const stage = saved('sol-french-causative')[2], relation = stage.relations[3];
    const paths = inspect(stage, relation).items.filter(i => i.kind === 'directed-path');
    assert.deepEqual(paths.map(p => [p.fromNodeId, p.toNodeId]), [['cP', 'cChildrenNP']]);
    for (const key of ['caseLicensor', 'causee']) {
      const changed = structuredClone(relation); delete changed.anchors[key];
      assert(!inspect(stage, changed).families.includes('feature.dependency'));
    }
    assert(!inspect(stage, { ...relation, values: {} }).families.includes('feature.dependency'));
  });

  test('focus association uses explicit operators and restrictions without interpreting lexical words', () => {
    for (const [id, index, relationIndex, target] of [
      ['astra-hungarian-focus-particle', 2, 2, 'nameDP'],
      ['sol-hungarian-focus-particle', 3, 1, 'subjectFocus']
    ]) {
      const stage = saved(id)[index], relation = stage.relations[relationIndex];
      const links = inspect(stage, relation).items.filter(i => i.kind === 'undirected-link');
      assert.equal(links.length, 1);
      assert(links[0].pairs.some(pair => pair.toNodeId === target || pair.fromNodeId === target));
      for (const mutate of [
        r => { r.relation = 'Unspecified scope'; },
        r => { r.relation = `Possible ${r.relation}`; },
        r => { r.anchors.operator = ['only0', 'missing']; },
        r => { r.anchors.focusAssociate = 'missing'; },
        r => { r.values.status = 'denied'; }
      ]) {
        const changed = structuredClone(relation); mutate(changed);
        assert(!inspect(stage, changed).families.includes('focus.association'), `${id}: ${mutate}`);
      }
    }
  });

  test('nested phrasal landings attach atomically without an extra authored stage, the outer after the inner', () => {
    const example = examples.find(e => e.id === 'astra-hungarian-focus-particle');
    for (const rename of [false, true]) {
      const original = structuredClone(example);
      const stages = expand(example);
      const id = name => rename ? `renamed:${name}` : name;
      if (rename) {
        for (const stage of stages) {
          stage.workspaceForest.flatMap(walk).forEach(n => { n.id = id(n.id); });
          for (const r of stage.relations) for (const field of ['anchors', 'priorAnchors']) {
            for (const k of Object.keys(r[field] ?? {})) r[field][k] = Array.isArray(r[field][k]) ? r[field][k].map(id) : id(r[field][k]);
          }
        }
      }
      const { playbackSteps: steps } = prepareReplay({ ...example, derivationStages: stages, includePlayback: true });
      // The topicalization's new parent attaches to the focus phrase the focus movement creates, so it plays after it.
      const moves = steps.filter(s => ['object topicalization', 'subject focus movement'].includes(s.operation));
      assert.deepEqual(moves.map(s => s.operation), ['subject focus movement', 'object topicalization']);
      assert(!steps.some(s => s.movementDiagnostics?.some(d => d.includes('TIMING_CONFLICT'))));
      const connected = (step, rootId) => {
        const visible = new Set(step.replayVisibleNodeIds), root = walk(step.replayCanvasData).find(n => n.id === id(rootId));
        const below = n => visible.has(n.id) ? [n.id, ...(n.children ?? []).flatMap(below)] : [];
        return root ? below(root) : [];
      };
      for (const name of ['subjectFocus', 'focusBar', 'ip']) assert(connected(moves[0], 'focusPhrase').includes(id(name)), name);
      assert(!moves[0].replayVisibleNodeIds.includes(id('topPhrase')), 'the topic phrase waits for its own movement');
      assert(!moves[0].replayVisibleNodeIds.includes(id('objectTopic')));
      for (const name of ['objectTopic', 'topBar', 'focusPhrase', 'subjectFocus', 'focusBar', 'ip']) assert(connected(moves[1], 'topPhrase').includes(id(name)), name);
      assert.deepEqual(example, original);
    }
  });

  test('trace typography preserves authored category and index notation exactly', () => {
    for (const notation of ['t', 't_V', 't_DP', 't_T', 'tᵥ', 't_i', 't₁', 'DP trace', '∅', 'silent word', '']) {
      assert.equal(formatTraceSurfaceForDisplayValue(notation, '9'), notation);
      assert.equal(formatAuthoredWitnessSurface(notation, '9', '2'), notation);
    }
  });
});
