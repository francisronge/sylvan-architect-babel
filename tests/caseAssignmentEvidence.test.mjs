import assert from 'node:assert/strict';
import fs, { readFileSync } from 'node:fs';
import test, { describe } from 'node:test';
import { compileRelationRenderPlan } from '../replay/relations/renderPlanCompiler.ts';
import { dispatchRelationClaims } from '../replay/relations/tier2RelationDispatch.ts';

const lower = { id: 'low', label: 'DP', word: 'Alex', lineageId: 'subject' };
const tense = { id: 'tense', label: 'T' };
const predicate = { id: 'verb', label: 'V', word: 'leave' };
const prior = [{ id: 'tp', label: 'TP', children: [tense,
  { id: 'vp', label: 'VP', children: [lower, predicate] }
] }];
const current = [{ id: 'upper', label: 'TP', children: [{ ...lower, id: 'high' },
  { ...prior[0], children: [tense, { ...prior[0].children[1], children: [{ ...lower, silent: true }, predicate] }] }
] }];
const movement = { relation: 'subject raising', anchors: { source: 'low', landing: 'high', target: 'tense' },
  priorAnchors: { source: 'low' }, values: { dependency: 'A-movement', Case: 'still unvalued' } };
const stages = relation => [
  { statement: '', stageRecord: '', workspaceForest: prior, relations: [] },
  { statement: '', stageRecord: '', workspaceForest: current, relations: [relation] }
];
const items = relation => compileRelationRenderPlan(stages(relation)).frames[1].items;
const dispatch = relation => dispatchRelationClaims({ relation, currentForest: current, priorForest: prior,
  stageIndex: 1, relationIndex: 0 });
const assignments = relation => items(relation).filter(item => item.pathStyle === 'case-assignment');

// These names describe states of valuation, not the open vocabulary of Case categories.
const unestablished = ['unvalued', 'still unvalued', 'currently unassigned', 'not yet valued',
  'Case is still unvalued', 'Case value is not assigned', 'pending', 'unresolved', 'not yet established'];

test('an unvalued Case state stays neutral while the exact subject movement survives', () => {
  const original = structuredClone(movement);
  for (const Case of [...unestablished, 'nominative', 'unfamiliar Case']) {
    const relation = { ...movement, values: { ...movement.values, Case } };
    assert(items(relation).some(item => item.kind === 'trajectory'), Case);
    assert.deepEqual(assignments(relation), [], Case);
    assert(!items(relation).some(item => item.kind === 'node-plaque'), 'the attracting head does not acquire the nominal Case state');
    assert(dispatch(relation).claims.some(claim => claim.tier === 3
      && claim.consumedEvidence.some(ref => ref.field === 'values' && ref.key === 'Case')));
  }
  assert.deepEqual(movement, original);
});

test('explicit Case participants cannot turn pending valuation into an assignment', () => {
  for (const Case of unestablished) {
    const relation = { relation: 'Case licensing', anchors: { assigner: 'tense', recipient: 'high' }, values: { Case } };
    assert.deepEqual(assignments(relation), [], Case);
    assert(dispatch(relation).evidenceCoverage.fields.some(field => field.field === 'values' && field.key === 'Case'),
      'authored state is retained');
  }
});

test('an independent Case claim can accompany movement, with literal unfamiliar Case names', () => {
  for (const Case of ['nominative', 'unfamiliar Case', 'pendingative', 'negative polarity Case']) {
    const relation = { ...movement,
      anchors: { lowerOccurrence: 'low', higherOccurrence: 'high', caseAssigner: 'tense', caseRecipient: 'high' },
      values: { Case } };
    assert(items(relation).some(item => item.kind === 'trajectory'));
    assert.deepEqual(assignments(relation).map(item => [item.fromNodeId, item.toNodeId, item.label]),
      [['tense', 'high', Case]]);
  }
});

test('generic typed Case directions remain valid without a competing movement claim', () => {
  for (const anchors of [{ source: 'tense', target: 'high' }, { assigner: 'tense', recipient: 'high' }]) {
    const relation = { relation: 'Open claim', anchors, values: { Case: 'unfamiliar Case' } };
    assert.deepEqual(assignments(relation).map(item => [item.fromNodeId, item.toNodeId, item.label]),
      [['tense', 'high', 'unfamiliar Case']]);
  }
});

test('a blocked established Case keeps its outcome; malformed exact Tier 1 is not repaired', () => {
  const relation = { relation: 'Case licensing', anchors: { assigner: 'tense', recipient: 'high' },
    values: { Case: 'nominative', outcome: 'blocked' } };
  assert.equal(assignments(relation)[0]?.outcome, 'blocked');
  const malformed = { relation: 'CaseAssignment', anchors: { source: 'low', landing: 'high' }, values: { Case: 'nominative' } };
  assert(!dispatch(malformed).claims.some(claim => claim.tier === 2));
});

test('saved passive-question raising retains the original unvalued Case claim without assigning it to T', () => {
  const fixture = JSON.parse(fs.readFileSync(new URL('../fixtures/movement/clause-context.json', import.meta.url)))
    .cases.find(entry => entry.name === 'english-passive-question-4');
  const before = structuredClone(fixture.derivationStages);
  const plan = compileRelationRenderPlan(fixture.derivationStages);
  const relationItems = plan.frames[1].items.filter(item => item.relationRef?.relationIndex === fixture.relationIndex);
  assert(relationItems.some(item => item.kind === 'trajectory'));
  assert(!relationItems.some(item => item.pathStyle === 'case-assignment' || item.kind === 'node-plaque'));
  assert(relationItems.some(item => item.kind === 'fallback' && item.relationRef.values.Case === 'still unvalued'));
  assert.deepEqual(fixture.derivationStages, before);
});

// V governs its NP sister; the subject DP stands outside VP.
const forest = [{ id: 'clause', label: 'IP', children: [
  { id: 'subject', label: 'DP', word: 'Mia' },
  { id: 'ibar', label: 'I′', children: [
    { id: 'inflection', label: 'I⁰', silent: true },
    { id: 'vp', label: 'VP', children: [
      { id: 'verb', label: 'V', word: 'read' },
      { id: 'object', label: 'NP', word: 'books' }
    ] }
  ] }
] }];
const paths = (relation, currentForest = forest) => compileRelationRenderPlan([
  { statement: '', stageRecord: '', workspaceForest: currentForest, relations: [relation] }
]).frames[0].items.filter(item => item.pathStyle === 'case-assignment');

test('an asserted Case assignment gives its governor the one unnamed nominal it governs', () => {
  const relation = { relation: 'government and Case licensing', anchors: { governor: 'verb', governee: 'object' }, values: { case: 'accusative' } };
  const original = structuredClone(relation);
  assert.deepEqual(paths(relation).map(path => [path.fromNodeId, path.toNodeId, path.label]), [['verb', 'object', 'accusative']]);
  assert.deepEqual(relation, original);
});

test('structure does not supply a recipient the claim or its configuration leaves open', () => {
  const base = { relation: 'government and Case licensing', anchors: { governor: 'verb', governee: 'object' }, values: { case: 'accusative' } };
  for (const relation of [
    { ...base, relation: 'government' },
    { ...base, relation: 'government and Case' },
    { ...base, values: {} },
    { ...base, anchors: { governor: 'verb', governee: 'subject' } },
    { ...base, anchors: { governor: 'verb', governee: 'vp' } },
    { ...base, anchors: { governor: 'verb', governee: 'inflection' } },
    { ...base, anchors: { governor: 'verb', governee: 'object', other: 'subject' } },
    { ...base, anchors: { governor: 'verb', governee: ['object', 'subject'] } }
  ]) assert.deepEqual(paths(relation), [], JSON.stringify(relation));
});

describe('Case from a governing position', () => {
  const saved = JSON.parse(readFileSync(new URL('../fixtures/replay-regressions/astra-spanish-qr.json', import.meta.url)));
  const forest = [{ id: 'clause', label: 'IP', children: [
    { id: 'raised', label: 'V', lineageId: 'verb' },
    { id: 'vp', label: 'VP', children: [
      { id: 'lower', label: 'V trace', lineageId: 'verb' }, { id: 'object', label: 'DP' }
    ] }, { id: 'other', label: 'N' }
  ] }];
  const base = { relation: 'Accusative Case under verbal government',
    anchors: { governingPosition: 'lower', object: 'object', verbalHead: 'raised' }, values: { case: 'accusative' } };
  const items = (relation = base, currentForest = forest) => compileRelationRenderPlan([
    { statement: '', stageRecord: '', workspaceForest: currentForest, relations: [relation] }
  ]).frames[0].items;
  const paths = (r = base, f = forest) => items(r, f).filter(item => item.pathStyle === 'case-assignment');
  const find = (f, id) => f.flatMap(function visit(n) { return [n, ...(n.children ?? []).flatMap(visit)]; }).find(n => n.id === id);

  test('both saved Spanish analyses assign Case at the declared governing occurrence', () => {
    for (const analysis of saved.analyses) {
      const stage = analysis.derivationStages[1], original = structuredClone(stage);
      const relation = stage.relations[3], result = paths(relation, stage.workspaceForest);
      assert.equal(result.length, 1);
      assert.deepEqual([result[0].fromNodeId, result[0].toNodeId, result[0].label], [relation.anchors.governingPosition, relation.anchors.object, 'accusative']);
      assert.equal(result[0].relationRef.relation, relation.relation);
      assert.deepEqual(stage, original);
    }
  });

  test('the existing government primitive uses independently typed Case and exact local endpoints', () => {
    for (const literal of ['accusative', 'opaque Case value']) {
      for (const label of [`${literal} Case under verbal government`, 'Case under verbal government', `${literal} Case under local government`]) {
        const r = { ...base, relation: label, values: { case: literal } };
        assert.deepEqual(paths(r).map(p => [p.fromNodeId, p.toNodeId, p.label]), [['lower', 'object', literal]], label);
      }
    }
    const nominal = structuredClone(forest); find(nominal, 'raised').label = 'N';
    assert.equal(paths({ ...base, relation: 'Case under nominal government', anchors: { governingPosition: 'lower', object: 'object', nominalHead: 'raised' } }, nominal).length, 1);
    const direct = structuredClone(forest); find(direct, 'lower').label = 'V';
    assert.equal(paths({ ...base, anchors: { governingPosition: 'lower', object: 'object' } }, direct).length, 1);
  });

  test('government recovery never moves Case to a raised head or guesses an unproved local assignment', () => {
    for (const r of [
      { ...base, anchors: { verbalHead: 'raised', object: 'object' } },
      { ...base, anchors: { ...base.anchors, governingPosition: 'raised' } },
      { ...base, anchors: { ...base.anchors, governingPosition: 'missing' } },
      { ...base, anchors: { ...base.anchors, object: 'missing' } },
      { ...base, anchors: { ...base.anchors, object: 'vp' } },
      { ...base, anchors: { ...base.anchors, verbalHead: 'other' } },
      { ...base, anchors: { ...base.anchors, finiteHead: 'other' } },
      { ...base, anchors: { ...base.anchors, nominal: 'other' } },
      { ...base, anchors: { ...base.anchors, governingPosition: ['lower', 'raised'] } },
      { ...base, anchors: { governingPosition: 'lower', object: 'object' } }
    ]) assert.deepEqual(paths(r), [], JSON.stringify(r));
    for (const [id, property, value] of [['raised', 'lineageId', 'unrelated'], ['lower', 'lineageId', undefined],
      ['raised', 'label', 'VP'], ['lower', 'label', 'DP'], ['raised', 'label', 'N']]) {
      const changed = structuredClone(forest); find(changed, id)[property] = value;
      assert.deepEqual(paths(base, changed), [], `${id}.${property}=${value}`);
    }
    const detached = structuredClone(forest); detached[0].children.push(find(detached, 'vp').children.pop());
    assert.deepEqual(paths(base, detached), [], 'another position in same clause');
    assert.deepEqual(paths(base, [...forest, { id: 'lower', label: 'V', lineageId: 'verb' }]), [], 'duplicate exact source');
    assert.deepEqual(paths(base, [...forest, { id: 'object', label: 'DP' }]), [], 'duplicate exact target');
  });

  test('property prose, mismatching Case, missing literals and nonasserted outcomes remain neutral', () => {
    for (const label of ['government', 'verbal government', 'accusative properties under verbal government',
      'nominative Case under verbal government', 'Case assignment might use verbal government',
      'No Case under verbal government', 'Denied Case under verbal government', 'Possible Case under verbal government',
      'Case under verbal government if licensed', 'Case under verbal government; Case licensing is blocked', 'Case Assignment'])
      assert.deepEqual(paths({ ...base, relation: label }), [], label);
    for (const values of [{}, { case: '' }, { case: ['accusative', 'dative'] }, { case: 'accusative', abstractCase: 'dative' },
      ...['denied', 'failed', 'pending', 'unlicensed', 'unknown'].map(status => ({ case: 'accusative', status }))])
      assert.deepEqual(paths({ ...base, values }), [], JSON.stringify(values));
  });
});

describe('Finite tense context ownership', () => {
  const authored = (annotatedVerb = false) => {
    const tense = annotatedVerb ? 'present' : 'past';
    return {
      relation: {
        relation: 'finiteTenseLicensing',
        anchors: annotatedVerb ? { finiteHead: 'finite', verb: 'lexical' } : { inflection: 'finite', lexicalVerb: 'lexical' },
        values: annotatedVerb
          ? { morphologicalTreatment: 'whole-word lexical inflection without overt V-to-I movement', tense }
          : { realization: 'Lexically inflected persuaded; abstract I has no independent pronunciation.', tense }
      },
      forest: [{ id: 'clause', label: 'IP', children: [
        { id: 'subject', label: 'DP', word: 'Mira' },
        { id: 'ibar', label: 'I′', children: [
          { id: 'finite', label: `I [finite, ${tense}]`, silent: true, children: [] },
          { id: 'vp', label: 'VP', children: [{ id: 'vbar', label: 'V′', children: [
            { id: 'lexical', label: annotatedVerb ? `V [raising, ${tense}]` : 'V', word: annotatedVerb ? 'seem' : 'persuaded', children: [] },
            { id: 'object', label: 'DP', word: 'Joel' }
          ] }] }
        ] }
      ] }]
    };
  };
  const node = (data, id) => {
    const visit = current => current.id === id ? current : current.children?.map(visit).find(Boolean);
    return data.forest.map(visit).find(Boolean);
  };
  const dispatch = ({ relation, forest }) => dispatchRelationClaims({ relation, currentForest: forest, stageIndex: 0, relationIndex: 0 });
  const items = ({ relation, forest }) => compileRelationRenderPlan([{
    statement: 'The finite head licenses the lexical form.', stageRecord: '', workspaceForest: forest, relations: [relation]
  }]).frames[0].items;
  const plate = data => items(data).find(item => item.tier2FacetId === 'pf.structured');
  const contextOwned = data => dispatch(data).claims.some(claim => claim.tier === 2
    && claim.facet.recipe.id === 'pf.structured'
    && claim.facet.evidence?.authoredCurrentAnchors.some(entry => entry.concepts.includes('pf.context')));

  test('explicit inflected-form licensing owns finite context while preserving the existing PF plate', () => {
    const data = authored();
    const original = structuredClone(data);
    const withoutContext = structuredClone(data);
    delete withoutContext.relation.anchors.inflection;
    const actual = plate(data), previous = plate(withoutContext);
    assert.equal(contextOwned(data), true);
    assert.equal(items(data).some(item => item.kind === 'fallback'), false);
    assert.deepEqual(actual.anchorNodeIds, ['lexical']);
    assert.deepEqual(actual.rows, previous.rows);
    assert.equal(actual.replacementGroup, previous.replacementGroup);
    assert.deepEqual(actual.tier2OutputIdentities, previous.tier2OutputIdentities);
    assert.deepEqual(actual.tier2WitnessNodeIds, ['lexical']);
    assert.equal(items(data).some(item => ['trajectory', 'directed-path', 'undirected-link'].includes(item.kind)), false);
    assert.deepEqual(data, original, 'ownership must not rewrite the authored record');
  });

  test('matching authored head and verb tense recover whole-word treatment as a literal PF row', () => {
    const data = authored(true);
    assert.equal(contextOwned(data), true);
    assert.equal(items(data).some(item => item.kind === 'fallback'), false);
    assert.deepEqual(plate(data).anchorNodeIds, ['lexical']);
    assert.deepEqual(plate(data).rows, [
      { label: 'morphologicalTreatment', value: data.relation.values.morphologicalTreatment },
      { label: 'tense', value: 'present' }
    ]);
    assert.deepEqual(plate(data).realizationRowKinds, ['literal', 'literal']);
    assert.equal(items(data).some(item => ['trajectory', 'directed-path', 'undirected-link'].includes(item.kind)), false);
  });

  test('unproved, contradictory, ambiguous and nonlocal participants retain their residual ownership', () => {
    const negatives = [
      ['missing finite head', data => { data.relation.anchors.inflection = 'missing'; }],
      ['duplicate finite head', data => { data.forest.push(structuredClone(node(data, 'finite'))); }],
      ['duplicate lexical host', data => { data.forest.push(structuredClone(node(data, 'lexical'))); }],
      ['nonfinite head', data => { node(data, 'finite').label = 'I [-finite, past]'; }],
      ['mismatched source tense', data => { node(data, 'finite').label = 'I [finite, present]'; }],
      ['conflicting source tense', data => { node(data, 'finite').label = 'I [finite, past, present]'; }],
      ['mismatched annotated host', data => { node(data, 'lexical').label = 'V [present]'; }],
      ['phrase instead of head', data => { node(data, 'finite').label = 'IP [finite, past]'; }],
      ['compound instead of abstract head', data => { node(data, 'finite').label = 'I+V [finite, past]'; }],
      ['pronounced finite head', data => { node(data, 'finite').silent = false; node(data, 'finite').word = 'did'; }],
      ['wrong host category', data => { node(data, 'lexical').label = 'N'; }],
      ['unpronounced host', data => { node(data, 'lexical').silent = true; }],
      ['different inflected form', data => { data.relation.values.realization = 'Lexically inflected left; no separate affix.'; }],
      ['provisional form', data => { data.relation.values.realization = 'Possibly lexically inflected persuaded.'; }],
      ['missing form proof', data => { delete data.relation.values.realization; }],
      ['blank tense', data => { data.relation.values.tense = ''; }],
      ['multiple tense values', data => { data.relation.values.tense = ['past', 'present']; }],
      ['multiple head anchors', data => { data.relation.anchors.inflection = ['finite', 'subject']; }],
      ['competing head field', data => { data.relation.anchors.finiteHead = 'finite'; }],
      ['competing lexical host', data => { data.relation.anchors.inflectedVerb = 'object'; }],
      ['failed claim', data => { data.relation.relation = 'failed finite tense licensing'; }],
      ['provisional claim', data => { data.relation.relation = 'possible finite tense licensing'; }],
      ['negative outcome', data => { data.relation.values.status = 'unlicensed'; }],
      ['unfamiliar claim', data => { data.relation.relation = 'unrelated association'; }],
      ['disconnected host', data => { const verb = structuredClone(node(data, 'lexical')); node(data, 'vbar').children.shift(); data.forest.push(verb); }],
      ['embedded-clause host', data => { const verb = node(data, 'lexical'); node(data, 'vp').children = [{ id: 'embedded', label: 'CP', children: [verb] }]; }]
    ];
    for (const [label, change] of negatives) {
      const data = authored(); change(data);
      assert.equal(contextOwned(data), false, label);
    }
    for (const change of [
      data => { node(data, 'lexical').label = 'V [raising, past]'; },
      data => { data.relation.values.morphologicalTreatment = 'whole-word lexical inflection not established'; },
      data => { data.relation.values.morphologicalTreatment = ['whole-word lexical inflection', 'affix lowering']; }
    ]) {
      const data = authored(true); change(data);
      assert.equal(contextOwned(data), false, JSON.stringify(data.relation));
    }
  });

  test('verified finite context does not consume or print independent unknown siblings', () => {
    const data = authored();
    data.relation.anchors.foreignWitness = 'object';
    data.relation.values.foreignOperation = 'an independently authored operation';
    const result = dispatch(data);
    assert.equal(contextOwned(data), true);
    const residual = result.claims.find(claim => claim.tier === 3);
    assert.ok(residual);
    assert.deepEqual(result.primaryRelation.anchors, { foreignWitness: 'object' });
    assert.deepEqual(result.primaryRelation.values, { foreignOperation: 'an independently authored operation' });
    assert.equal(plate(data).rows.some(row => row.label === 'foreignOperation'), false);
    assert.equal(items(data).some(item => item.kind === 'fallback'), true);
  });

  /** One finite clause in three phrase-structure notations. The tense head's
   * mother is read as its projection and its sister as verbal because it holds
   * the verb, so no notation depends on spelling I′ or VP. */
  const notations = {
    // I′ over VP.
    xbar: () => authored(),
    // TP over TP, with T's sister a vP.
    phrasal: () => ({ ...authored(), forest: [{ id: 'clause', label: 'TP', children: [
      { id: 'subject', label: 'DP', word: 'Mira' },
      { id: 'ibar', label: 'TP', children: [
        { id: 'finite', label: 'T [finite, past]', silent: true, children: [] },
        { id: 'vp', label: 'vP', children: [
          { id: 'little-v', label: 'v', silent: true, children: [] },
          { id: 'vbar', label: 'VP', children: [
            { id: 'lexical', label: 'V', word: 'persuaded', children: [] },
            { id: 'object', label: 'DP', word: 'Joel' }
          ] }
        ] }
      ] }
    ] }] }),
    // Bare labels: T over v.
    bare: () => ({ ...authored(), forest: [{ id: 'clause', label: 'T', children: [
      { id: 'subject', label: 'D', word: 'Mira' },
      { id: 'ibar', label: 'T', children: [
        { id: 'finite', label: 'T [finite, past]', silent: true, children: [] },
        { id: 'vp', label: 'v', children: [
          { id: 'little-v', label: 'v', silent: true, children: [] },
          { id: 'vbar', label: 'V', children: [
            { id: 'lexical', label: 'V', word: 'persuaded', children: [] },
            { id: 'object', label: 'D', word: 'Joel' }
          ] }
        ] }
      ] }
    ] }] })
  };

  test('finite context is recovered from structure in X-bar, phrasal and bare notation', () => {
    for (const [name, build] of Object.entries(notations)) {
      const data = build();
      assert.equal(contextOwned(data), true, name);
      assert.equal(items(data).some(item => item.kind === 'fallback'), false, name);
      assert.deepEqual(plate(data).anchorNodeIds, ['lexical'], name);
    }
  });

  test('in every notation, a sister without the verb, a clause boundary or another tense keeps the residual', () => {
    const negatives = [
      ['sister without the verb', data => {
        const vp = node(data, 'vp');
        node(data, 'ibar').children[1] = { id: 'other', label: node(data, 'subject').label, word: 'it' };
        node(data, 'clause').children[0] = vp;
      }],
      ['clause boundary', data => {
        const vp = node(data, 'vp'), index = vp.children.findIndex(child => child.id === 'vbar');
        vp.children[index] = { id: 'embedded', label: node(data, 'clause').label === 'T' ? 'C' : 'CP', children: [
          { id: 'complementizer', label: 'C', word: 'that' }, vp.children[index]
        ] };
      }],
      ['other tense', data => { node(data, 'finite').label = node(data, 'finite').label.replace('past', 'present'); }]
    ];
    for (const [name, build] of Object.entries(notations)) {
      for (const [label, change] of negatives) {
        const data = build(); change(data);
        assert.equal(contextOwned(data), false, `${name}: ${label}`);
      }
    }
  });

  /** T's sister and every node down to the verb, in phrasal or bare notation. */
  const clauseOver = (bare, sister) => {
    const data = notations[bare ? 'bare' : 'phrasal']();
    node(data, 'ibar').children[1] = sister;
    return data;
  };
  const head = (id, label, word) => word ? { id, label, word, children: [] } : { id, label, silent: true, children: [] };
  const lexicalVP = phrase => ({ id: 'vbar', label: phrase('V'), children: [
    head('lexical', 'V', 'persuaded'), { id: 'agent', label: phrase('P'), word: 'by Mira' }
  ] });

  test('a nominal or embedded-predicate detour to the verb keeps the residual', () => {
    for (const bare of [false, true]) {
      const phrase = category => bare ? category : `${category}P`;
      const cases = [
        ['DP sister containing V', { id: 'dp', label: phrase('D'), children: [head('det', 'D'), lexicalVP(phrase)] }],
        ['vP over DP over PartP over V', { id: 'vp', label: phrase('v'), children: [head('little-v', 'v'), {
          id: 'dp', label: phrase('D'), children: [head('det', 'D'), {
            id: 'part', label: phrase('Part'), children: [head('participle', 'Part'), lexicalVP(phrase)] }] }] }],
        ['reduced relative', { id: 'vp', label: phrase('v'), children: [head('little-v', 'v'), {
          id: 'matrix-vp', label: phrase('V'), children: [head('saw', 'V', 'saw'), {
            id: 'dp', label: phrase('D'), children: [{ id: 'joel', label: phrase('D'), word: 'Joel' }, {
              id: 'part', label: phrase('Part'), children: [head('participle', 'Part'), lexicalVP(phrase)] }] }] }] }],
        ['embedded predicate', { id: 'vp', label: phrase('v'), children: [head('little-v', 'v'), {
          id: 'matrix-vp', label: phrase('V'), children: [head('saw', 'V', 'saw'), {
            id: 'part', label: phrase('Part'), children: [head('participle', 'Part'), lexicalVP(phrase)] }] }] }]
      ];
      for (const [label, sister] of cases)
        assert.equal(contextOwned(clauseOver(bare, sister)), false, `${bare ? 'bare' : 'phrasal'}: ${label}`);
      // The same verb under a functional spine still earns the picture.
      const spine = { id: 'asp', label: phrase('Asp'), children: [head('aspect', 'Asp'), {
        id: 'voice', label: phrase('Voice'), children: [head('voice-head', 'Voice'), {
          id: 'vp', label: phrase('v'), children: [head('little-v', 'v'), lexicalVP(phrase)] }] }] };
      assert.equal(contextOwned(clauseOver(bare, spine)), true, `${bare ? 'bare' : 'phrasal'}: functional spine`);
      // A silent upper V of a verb shell is not another verb.
      const shell = { id: 'vp', label: phrase('v'), children: [head('little-v', 'v'), {
        id: 'shell', label: phrase('V'), children: [head('upper-v', 'V'), lexicalVP(phrase)] }] };
      assert.equal(contextOwned(clauseOver(bare, shell)), true, `${bare ? 'bare' : 'phrasal'}: silent verb shell`);
    }
  });

  test('an Infl projection is a clause boundary like I and T', () => {
    for (const [label, boundary] of [['InflP', 'InflP'], ['Infl′', 'Infl′'], ['bare Infl', 'Infl'], ['IP', 'IP'], ['TP', 'TP']]) {
      const data = notations.phrasal(), vp = node(data, 'vp');
      vp.children[1] = { id: 'embedded', label: boundary, children: [head('embedded-infl', 'Infl'), vp.children[1]] };
      assert.equal(contextOwned(data), false, label);
    }
  });

  test('a pronounced nonverbal head between T and the verb keeps the residual', () => {
    for (const bare of [false, true]) {
      const phrase = category => bare ? category : `${category}P`;
      const gerund = { id: 'ger', label: phrase('Ger'), children: [head('gerund', 'Ger'), lexicalVP(phrase)] };
      const cases = [
        ['PP over a gerund', { id: 'pp', label: phrase('P'), children: [head('after', 'P', 'after'), gerund] }],
        ['KP over a gerund', { id: 'kp', label: phrase('K'), children: [head('case', 'K', 'o'), gerund] }]
      ];
      for (const [label, sister] of cases)
        assert.equal(contextOwned(clauseOver(bare, sister)), false, `${bare ? 'bare' : 'phrasal'}: ${label}`);
    }
  });

  test('a complex head daughter with a pronounced verb keeps the residual; a silent one does not', () => {
    for (const bare of [false, true]) {
      const phrase = category => bare ? category : `${category}P`;
      const shell = upper => ({ id: 'vp', label: phrase('v'), children: [head('little-v', 'v'), {
        id: 'shell', label: phrase('V'), children: [
          { id: 'complex', label: 'V', children: [upper, head('affix', 'Aff')] }, lexicalVP(phrase)] }] });
      assert.equal(contextOwned(clauseOver(bare, shell(head('saw', 'V', 'saw')))), false, `${bare ? 'bare' : 'phrasal'}: pronounced complex head`);
      assert.equal(contextOwned(clauseOver(bare, shell(head('upper-v', 'V')))), true, `${bare ? 'bare' : 'phrasal'}: silent complex shell`);
    }
  });

  test('a silent nonverbal head over the verb keeps the residual; a silent verbal-domain head does not', () => {
    const wrong = [];
    for (const bare of [false, true]) {
      const phrase = category => bare ? category : `${category}P`;
      const over = (category, below, label = category) => ({ id: `${category}-phrase`, label: phrase(category), children: [
        head(`${category}-head`, label), below] });
      const littleV = () => over('v', lexicalVP(phrase));
      const detours = [
        ['silent K over a verb phrase', over('K', lexicalVP(phrase))],
        ['silent K over vP', over('K', littleV())],
        ['silent K over a silent gerund', over('K', over('Ger', lexicalVP(phrase)))],
        ['silent P over vP', over('P', littleV())],
        ['silent n over a verb phrase', over('n', lexicalVP(phrase))],
        ['silent A over a verb phrase', over('A', lexicalVP(phrase))],
        ['silent A between v and V', over('v', over('A', lexicalVP(phrase)))]
      ];
      for (const [label, sister] of detours)
        if (contextOwned(clauseOver(bare, sister))) wrong.push(`${bare ? 'bare' : 'phrasal'}: ${label} drew the picture`);
      const spines = [
        ['v', littleV()],
        ['v*', over('v', lexicalVP(phrase), 'v* [uφ]')],
        ['Voice', over('Voice', littleV(), 'Voice [uφ]')],
        ['Asp', over('Asp', littleV())],
        ['Appl', over('v', over('Appl', lexicalVP(phrase)))],
        ['Cause', over('Cause', littleV())],
        ['Perf', over('Perf', littleV())],
        ['Prog', over('Prog', littleV())],
        ['Pass', over('Pass', littleV())],
        ['AgrO', over('AgrO', littleV())]
      ];
      for (const [label, sister] of spines)
        if (!contextOwned(clauseOver(bare, sister))) wrong.push(`${bare ? 'bare' : 'phrasal'}: silent ${label} lost the picture`);
    }
    assert.deepEqual(wrong, []);
  });
});
