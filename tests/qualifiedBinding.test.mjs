import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import { dispatchRelationClaims } from '../replay/relations/tier2RelationDispatch.ts';
import { compileRelationRenderPlan } from '../replay/relations/renderPlanCompiler.ts';
import { readFileSync } from 'node:fs';

const leaf = (id, word, silent = false) => ({ id, label: 'V', word, children: [], ...(silent ? { silent: true } : {}) });
const forest = [
  { id: 'antecedent', label: 'VP', children: [leaf('firstV', 'read')] },
  { id: 'site', label: 'VP', silent: true, children: [leaf('secondV', 'read', true)] },
  { id: 'licensor', label: 'I', children: [], word: 'did' }
];
const relation = (changes = {}) => ({ relation: 'VP-ellipsis licensing',
  anchors: { antecedentVP: 'antecedent', elidedVP: 'site', licensor: 'licensor' }, ...changes });
const dispatch = (r, currentForest = forest) => dispatchRelationClaims({ relation: r, currentForest, stageIndex: 0, relationIndex: 0 });
const alignments = result => result.facets.filter(facet => facet.recipe.id === 'correspondence.alignment');
const items = r => compileRelationRenderPlan([{ statement: 'Ellipsis', stageRecord: 'Authored state',
  workspaceForest: forest, relations: [r] }]).frames[0].items;

test('qualified antecedent and elided domain share the existing correspondence curve and exact ownership', () => {
  const r = relation(), original = structuredClone(r), result = dispatch(r);
  assert.equal(alignments(result).length, 1);
  assert.deepEqual(alignments(result)[0].evaluation.consumedEvidence, [
    { field: 'anchors', key: 'antecedentVP', itemIndices: [0] },
    { field: 'anchors', key: 'elidedVP', itemIndices: [0] }
  ]);
  const marks = items(r), curve = marks.filter(item => item.tier2FacetId === 'correspondence.alignment');
  assert.equal(curve.length, 1);
  assert.deepEqual(curve[0].pairs, [{ fromNodeId: 'antecedent', toNodeId: 'site' }]);
  assert(marks.some(item => item.tier2FacetId === 'ellipsis.site'));
  assert.deepEqual(marks.find(item => item.kind === 'fallback').relationRef.anchors, { licensor: 'licensor' });
  assert(!marks.some(item => item.kind === 'directed-path' || item.tier2FacetId === 'deletion.site'));
  assert.deepEqual(r, original);
});

test('an overt identity source and explicit deleted domain retain source direction and contextual fields', () => {
  const r = relation({ relation: 'Right-node-raising PF deletion', anchors: {
    deletedDomain: 'site', licensingCoordination: 'licensor', overtIdentitySource: 'antecedent'
  }, priorAnchors: { domainBeforeDeletion: 'site' }, values: { direction: 'backward deletion' } });
  const marks = items(r), curve = marks.find(item => item.tier2FacetId === 'correspondence.alignment');
  assert.deepEqual(curve.pairs, [{ fromNodeId: 'antecedent', toNodeId: 'site' }]);
  assert.deepEqual(marks.find(item => item.kind === 'fallback').relationRef.values, { direction: 'backward deletion' });
  assert.deepEqual(marks.find(item => item.kind === 'fallback').relationRef.priorAnchors, { domainBeforeDeletion: 'site' });
});

test('the correspondence does not invent silence or borrow an arbitrary relation title', () => {
  const overt = structuredClone(forest);
  delete overt[1].silent; delete overt[1].children[0].silent;
  const result = dispatch(relation(), overt);
  assert.equal(alignments(result).length, 1);
  assert(!result.facets.some(facet => facet.recipe.id === 'ellipsis.site'));
  for (const label of ['An authored relation', 'antecedent government', 'discussion of VP ellipsis',
    'possible VP ellipsis licensing', 'No VP ellipsis licensing', 'VP ellipsis licensing is pending',
    'whether VP ellipsis licensing', 'failed VP ellipsis licensing; VP ellipsis licensing'])
    assert.equal(alignments(dispatch(relation({ relation: label }))).length, 0, label);
  assert.equal(alignments(dispatch(relation({ relation: 'failed agreement; VP ellipsis licensing' }))).length, 1);
  for (const outcome of ['failed', 'pending', 'unknown', 'blocked'])
    assert.equal(alignments(dispatch(relation({ values: { outcome } }))).length, 0, outcome);
});

test('missing, repeated, competing, or list endpoints cannot manufacture an alignment', () => {
  for (const anchors of [
    { antecedentVP: 'antecedent', elidedVP: 'missing' },
    { antecedentVP: 'site', elidedVP: 'site' },
    { antecedentVP: ['antecedent', 'licensor'], elidedVP: ['site', 'secondV'] },
    { antecedentVP: 'antecedent', elidedVP: 'site', antecedentNP: 'licensor' },
    { antecedentVP: 'antecedent', elidedVP: 'site', deletedDomain: 'secondV' },
    { possibleAntecedentVP: 'antecedent', elidedVP: 'site' },
    { antecedentVP: 'antecedent', possibleElidedVP: 'site' },
    { participant: 'antecedent', elidedVP: 'site' }
  ]) assert.equal(alignments(dispatch(relation({ anchors }))).length, 0, JSON.stringify(anchors));
  assert.equal(alignments(dispatch(relation(), [...forest, leaf('antecedent', 'read')])).length, 0);
});

test('already recovered exact endpoints are drawn once', () => {
  const result = dispatch(relation({ anchors: { antecedentDomain: 'antecedent', ellipsisDomain: 'site' } }));
  assert.equal(alignments(result).length, 1);
});

test('malformed exact Tier 1 gapping is not repaired through qualified ellipsis anchors', () => {
  const result = dispatch(relation({ relation: 'Gapping' }));
  assert.equal(result.primaryClaim.tier, 3);
  assert.equal(alignments(result).length, 0);
});

describe('Qualified quantifier binding', () => {
  const saved = JSON.parse(readFileSync(new URL('../fixtures/replay-regressions/qualified-quantifier-binding.json', import.meta.url)));
  const forest = [{ id: 'ip', label: 'IP', children: [{ id: 'subject', label: 'DP', lineageId: 'subject' },
    { id: 'scope', label: 'VP', children: [{ id: 'quantifier', label: 'DP', lineageId: 'object' },
      { id: 'vp', label: 'VP', children: [{ id: 'verb', label: 'V' }, { id: 'variable', label: 'DP', lineageId: 'object' }] }] }
  ] }];
  const base = { relation: 'quantifier scope', anchors: { boundObjectVariable: 'variable', universalDomain: 'scope',
    narrowScopeUniversal: 'quantifier', wideScopeIndefinite: 'subject', existentialDomain: 'ip' }, values: { scopeOrder: 'existential > universal' } };
  const dispatch = (relation = base, currentForest = forest) => dispatchRelationClaims({ relation, currentForest, stageIndex: 0, relationIndex: 0 });
  const binding = (r = base, f = forest) => dispatch(r, f).facets.filter(facet => facet.recipe.id === 'operator-binding');
  const find = (f, id) => f.flatMap(function visit(n) { return [n, ...(n.children ?? []).flatMap(visit)]; }).find(n => n.id === id);

  test('saved scope alternatives recover only the variable-backed universal and its matching domain', () => {
    for (const stage of saved.stages) {
      const relation = stage.relations[1], original = structuredClone(stage);
      const result = binding(relation, stage.workspaceForest);
      assert.equal(result.length, 1);
      assert.deepEqual(result[0].evidence.currentAnchors, { operator: ['lobj'], variable: ['lto'], 'scope.domain': [relation.anchors.universal_domain] });
      const unresolved = dispatch(relation, stage.workspaceForest).evidenceCoverage.fields.filter(f => f.unrecoveredItemIndices.length).map(f => f.key);
      assert(unresolved.includes('existential_domain'));
      assert(unresolved.includes(Object.keys(relation.anchors).find(k => k.endsWith('_indefinite'))));
      const items = compileRelationRenderPlan([{ ...stage, relations: [relation] }]).frames[0].items;
      const paths = items.filter(item => item.kind === 'operator-variable-binding');
      assert.equal(paths.length, 1);
      assert.equal(paths[0].scopeDomainNodeId, relation.anchors.universal_domain);
      assert.deepEqual(stage, original);
    }
  });

  test('typed quantifier roles use exact matching domain qualifiers rather than list order', () => {
    for (const role of ['universal', 'existential', 'indefinite', 'quantifier']) {
      for (const rank of ['wide', 'narrow']) {
        const relation = { relation: 'quantifier scope interpretation', anchors: {
          [`${rank} scope ${role}`]: 'quantifier', boundObjectVariable: 'variable', [`${role} domain`]: 'scope'
        } };
        assert.equal(binding(relation).length, 1, `${rank} ${role}`);
        assert.deepEqual(binding(relation)[0].evidence.currentAnchors['scope.domain'], ['scope']);
      }
    }
    const reordered = { ...base, anchors: Object.fromEntries(Object.entries(base.anchors).reverse()) };
    assert.deepEqual(binding(reordered)[0].evidence.currentAnchors, binding()[0].evidence.currentAnchors);
  });

  test('scope ordering and quantifier labels do not invent missing variable identity or binding', () => {
    for (const r of [
      { ...base, relation: 'quantifier scope possibilities' },
      { ...base, anchors: { universalDomain: 'scope', narrowScopeUniversal: 'quantifier', wideScopeIndefinite: 'subject' } },
      { ...base, anchors: { ...base.anchors, boundObjectVariable: 'missing' } },
      { ...base, anchors: { ...base.anchors, boundObjectVariable: 'quantifier' } },
      { ...base, anchors: { ...base.anchors, narrowScopeUniversal: ['quantifier', 'subject'] } },
      { ...base, anchors: { ...base.anchors, variable: 'subject' } },
      { ...base, anchors: { ...base.anchors, universalDomain: 'vp' } },
      { ...base, anchors: { ...base.anchors, universalDomain: 'missing' } },
      { ...base, anchors: { ...base.anchors, scopeDomain: 'ip' } }
    ]) assert.equal(binding(r).length, 0, JSON.stringify(r));
    const unlineaged = structuredClone(forest); delete find(unlineaged, 'quantifier').lineageId;
    assert.equal(binding(base, unlineaged).length, 0);
    const competing = structuredClone(forest); find(competing, 'subject').lineageId = 'object';
    assert.equal(binding(base, competing).length, 0, 'two operators match the same variable');
    const wrapped = structuredClone(forest); find(wrapped, 'scope').children[0] = { id: 'wrapper', label: 'DP', children: [find(wrapped, 'quantifier'), { id: 'sibling', label: 'D' }] };
    assert.equal(binding(base, wrapped).length, 0, 'same lineage without c-command');
    assert.equal(binding(base, [...forest, { id: 'variable', label: 'DP', lineageId: 'object' }]).length, 0, 'duplicate exact variable');
  });

  test('negative and provisional quantified interpretation remains neutral', () => {
    for (const label of ['No quantifier scope', 'Denied quantifier scope', 'Failed quantifier scope', 'Pending quantifier scope',
      'Possible quantifier scope', 'quantifier scope if licensed']) assert.equal(binding({ ...base, relation: label }).length, 0, label);
    for (const status of ['denied', 'failed', 'pending', 'unknown', 'unlicensed'])
      assert.equal(binding({ ...base, values: { ...base.values, status } }).length, 0, status);
  });
});

describe('Relation qualified correspondence', () => {
  const forest = [{ id: 'r8', label: 'XP', children: [
    { id: 'n2', label: 'YP', children: [{ id: 'n3', label: 'Y', word: 'a' }] },
    { id: 'q7', label: 'ZP', children: [{ id: 'q9', label: 'Z', word: 'a', silent: true }] },
    { id: 'w4', label: 'K', word: 'b' }
  ] }];
  const dispatch = r => dispatchRelationClaims({ relation: r, currentForest: forest, stageIndex: 0, relationIndex: 0 });
  const has = (r, id) => dispatch(r).facets.some(f => f.recipe.id === id);

  test('particle association draws only its authored endpoints without inventing prosody', () => {
    for (const particle of ['particle', 'focusParticle', 'association_particle', 'additive', 'additiveParticle']) {
      for (const associate of ['associate', 'focusAssociate', 'associated-constituent']) {
        const r = { relation: 'An independently named claim', anchors: { [associate]: 'n2', [particle]: 'w4', focusedConstituent: 'r8' },
          values: { interpretation: 'Authored semantic context.' } };
        const original = structuredClone(r);
        const d = dispatch(r);
        assert(d.facets.some(f => f.recipe.id === 'focus.association'));
        assert(!d.facets.some(f => ['focus.prominence', 'focus.projection', 'strong-npi'].includes(f.recipe.id)));
        const items = compileRelationRenderPlan([{ statement: 'State', stageRecord: 'Context', workspaceForest: forest, relations: [r] }]).frames[0].items;
        const link = items.find(item => item.familyId === 'focus.association');
        assert.deepEqual(link.pairs, [{ fromNodeId: 'w4', toNodeId: 'n2' }]);
        assert.deepEqual(link.relationRef.anchors, r.anchors);
        assert(items.some(item => item.kind === 'fallback' && item.relationRef.values.interpretation === r.values.interpretation));
        assert.deepEqual(r, original);
      }
    }
    for (const anchors of [
      { particle: 'w4', associate: 'w4' }, { particle: 'w4', associate: 'missing' },
      { particle: ['w4', 'q7'], associate: 'n2' }, { particle: 'w4', associate: ['n2', 'q7'] },
      { particle: 'w4', associate: 'n2', focusAssociate: 'q7' },
      { left: 'w4', right: 'n2' }, { particle: 'w4', focusedConstituent: 'n2' }
    ]) assert(!has({ relation: 'Focus association', anchors, values: { description: 'The particle associates with the focus.' } }, 'focus.association'), JSON.stringify(anchors));
  });

  test('operator and variable occurrence qualifiers keep their explicit binding roles', () => {
    for (const operator of ['operatorOccurrence', 'quantifierOccurrence', 'quantifierPosition']) {
      for (const variable of ['variableOccurrence', 'boundVariablePosition']) {
        const r = { relation: 'Unfamiliar', anchors: { [variable]: 'q7', [operator]: 'n2' }, values: { explanation: 'Preserve this text.' } };
        assert(has(r, 'operator-binding'));
        assert(!has({ ...r, anchors: { [variable]: 'n2', [operator]: 'n2' } }, 'operator-binding'));
        assert(!has({ ...r, anchors: { [variable]: 'q7', [operator]: ['n2', 'w4'] } }, 'operator-binding'));
        assert(!has({ ...r, anchors: { participant: 'q7', [operator]: 'n2' } }, 'operator-binding'));
      }
    }
    assert(!has({ relation: 'Quantifier-variable binding', anchors: { left: 'n2', right: 'q7' } }, 'operator-binding'));
  });

  test('an antecedent and an explicitly deleted domain earn correspondence without prescribing deletion', () => {
    for (const antecedent of ['antecedentDomain', 'antecedent']) for (const target of ['ellipsisDomain', 'deletedDomain']) {
      const r = { relation: 'Unfamiliar', anchors: { [target]: 'q7', [antecedent]: 'n2' } };
      assert(has(r, 'correspondence.alignment'));
      assert(has(r, 'ellipsis.site'));
      assert(!has({ ...r, anchors: { [target]: ['q7', 'w4'], [antecedent]: ['n2', 'w4'] } }, 'correspondence.alignment'));
      assert(!has({ ...r, anchors: { domain: 'q7', [antecedent]: 'n2' } }, 'correspondence.alignment'));
    }
  });

  test('pronounced and interpreted occurrence lists pair by root lineage, never array position', () => {
    const currentForest = [{ id: 'r', label: 'CP', children: [
      { id: 'h7', label: 'DP', lineageId: 'first' }, { id: 'h2', label: 'DP', lineageId: 'second' },
      { id: 'k9', label: 'DP', lineageId: 'first' }, { id: 'k1', label: 'DP', lineageId: 'second' }
    ] }];
    const r = { relation: 'An unfamiliar name', anchors: { interpretedArguments: ['k1', 'k9'], pronouncedArguments: ['h7', 'h2'], pronunciationBranch: 'r' },
      values: { architecture: 'Authored interpretation context.' } };
    const input = { relation: r, currentForest, stageIndex: 0, relationIndex: 0 };
    const d = dispatchRelationClaims(input);
    assert.equal(d.facets.filter(f => f.recipe.id === 'correspondence.alignment').length, 2);
    for (const key of ['interpretedArguments', 'pronouncedArguments']) {
      assert.deepEqual(d.evidenceCoverage.fields.find(field => field.key === key).unrecoveredItemIndices, []);
    }
    const items = compileRelationRenderPlan([{ statement: 'State', stageRecord: 'Context', workspaceForest: currentForest, relations: [r] }]).frames[0].items;
    assert.deepEqual(items.filter(item => item.kind === 'undirected-link').flatMap(item => item.pairs), [
      { fromNodeId: 'h7', toNodeId: 'k9' }, { fromNodeId: 'h2', toNodeId: 'k1' }
    ]);
    assert(!d.facets.some(f => f.recipe.id === 'movement.path'));
    for (const mutate of [
      x => { delete x.currentForest[0].children[2].lineageId; },
      x => { x.currentForest[0].children[3].lineageId = 'first'; },
      x => { x.relation.anchors.interpretedArguments = ['k1']; },
      x => { x.relation.anchors.interpretedArguments = ['k1', 'missing']; },
      x => { x.relation.anchors.lfArguments = ['k9', 'k1']; }
    ]) {
      const copy = structuredClone(input); mutate(copy);
      assert(!dispatchRelationClaims(copy).facets.some(f => f.recipe.id === 'correspondence.alignment'));
    }
  });

  test('a named intervening participant and negative judgment earn the blocked path', () => {
    for (const role of ['interveningOperator', 'interveningHead', 'interveningPhrase']) {
      const r = { relation: 'Unfamiliar', anchors: { [role]: 'w4', landing: 'n2', source: 'q7' },
        values: { judgment: 'nonconvergent', explanation: 'The authored context.' } };
      assert(has(r, 'intervention'));
      const items = compileRelationRenderPlan([{ statement: 'State', stageRecord: 'Context', workspaceForest: forest, relations: [r] }]).frames[0].items;
      const path = items.find(item => item.pathStyle === 'intervention');
      assert.equal(path.outcome, 'blocked');
      assert.equal(path.fromNodeId, 'n2'); assert.equal(path.toNodeId, 'q7');
      assert(items.some(item => item.kind === 'fallback' && item.relationRef.values.explanation === 'The authored context.'));
      for (const values of [undefined, { judgment: 'grammatical' }, { explanation: 'This is blocked.' }]) assert(!has({ ...r, values }, 'intervention'));
      assert(!has({ ...r, anchors: { landing: 'n2', source: 'q7' } }, 'intervention'));
      assert(!has({ ...r, anchors: { [role]: ['w4', 'r8'], landing: 'n2', source: 'q7' } }, 'intervention'));
    }
  });
});

describe('Relative modifier evidence', () => {
  const forest = [{ id: 'nominal', label: 'N', children: [
    { id: 'relative', label: 'C', children: [
      { id: 'operator', label: 'D[relative]', silent: true },
      { id: 'clause', label: 'C', children: [
        { id: 'c', label: 'C', silent: true }, { id: 'v', label: 'V', children: [
          { id: 'verb', label: 'V', word: 'read' }, { id: 'variable', label: 'D', silent: true }
        ] }
      ] }
    ] },
    { id: 'noun', label: 'N', word: 'books' }
  ] }];
  const relation = { relation: 'relative-clause restriction',
    anchors: { modifier: 'relative', nominalHead: 'noun', operator: 'operator', argumentVariable: 'variable' },
    values: { attachment: 'externally headed prenominal relative', interpretation: 'books someone read' }
  };
  const dispatch = (record = relation, currentForest = forest) => dispatchRelationClaims({ relation: record, currentForest, stageIndex: 0, relationIndex: 0 });
  const recipes = (record = relation, currentForest = forest) => dispatch(record, currentForest).claims
    .filter(claim => claim.tier === 2).map(claim => claim.facet.recipe.id);
  const plan = (record = relation, currentForest = forest) => compileRelationRenderPlan([
    { statement: '', stageRecord: '', relations: [record], workspaceForest: currentForest }
  ]).frames[0].items;

  test('relative restriction paints the exact modifier fork alongside independent operator binding', () => {
    const before = structuredClone({ relation, forest });
    assert(recipes().includes('pair-merge'));
    assert(recipes().includes('operator-binding'));
    const claim = dispatch().claims.find(claim => claim.facet?.recipe.id === 'pair-merge');
    assert.deepEqual(claim.consumedEvidence.map(ref => [ref.field, ref.key, ref.itemIndices]), [
      ['anchors', 'nominalHead', [0]], ['anchors', 'modifier', [0]]
    ]);
    const fork = plan().find(item => item.kind === 'undirected-link' && item.linkStyle === 'pair-merge');
    assert.deepEqual(fork?.pairs, [{ fromNodeId: 'relative', toNodeId: 'noun' }]);
    assert.deepEqual({ relation, forest }, before);
  });

  test('restrictive relative-head interpretation does not require a prescribed attachment value', () => {
    const record = { relation: 'restrictive relative-head interpretation', anchors: { modifier: 'relative', nominalHead: 'noun' } };
    assert(recipes(record).includes('pair-merge'));
    const reverse = structuredClone(forest); reverse[0].children.reverse();
    assert(recipes(record, reverse).includes('pair-merge'), 'the authored branch order is preserved in either orientation');
  });

  test('relative modifier recovery does not replace a deep head with a parent or draw uncertain attachments', () => {
    const deepHead = structuredClone(forest);
    deepHead[0].children[1] = { id: 'nounProjection', label: 'NP', children: [deepHead[0].children[1]] };
    assert(!recipes(relation, deepHead).includes('pair-merge'));
    for (const record of [
      { ...relation, relation: 'possible relative-clause restriction' },
      { ...relation, relation: 'relative-clause restriction denied' },
      { ...relation, relation: 'an inquiry about relative-clause restriction' },
      { ...relation, relation: 'operator interpretation' },
      { ...relation, values: { ...relation.values, status: 'failed' } },
      { ...relation, anchors: { ...relation.anchors, host: 'clause' } },
      { ...relation, anchors: { ...relation.anchors, nominalHead: 'missing' } },
      { ...relation, anchors: { ...relation.anchors, nominalHead: ['noun', 'verb'] } }
    ]) assert(!recipes(record).includes('pair-merge'), JSON.stringify(record));
    assert(recipes({ ...relation, relation: 'relative-clause restriction; failed agreement' }).includes('pair-merge'));
  });

  test('the scope does not repair malformed exact Tier 1 claims or consume explanatory residue', () => {
    assert(!recipes({ ...relation, relation: 'PairMerge' }).includes('pair-merge'));
    const residual = dispatch().claims.find(claim => claim.tier === 3);
    assert(residual.consumedEvidence.some(ref => ref.key === 'attachment'));
    assert(residual.consumedEvidence.some(ref => ref.key === 'interpretation'));
  });
});

describe('Relative restriction binding', () => {
  const saved = JSON.parse(readFileSync(new URL('../fixtures/replay-regressions/relative-restriction-binding.json', import.meta.url)));
  const relation = saved.stage.relations[saved.relationIndex];
  const forest = [{ id: 'np', label: 'NP', children: [{ id: 'cp', label: 'CP', children: [
    { id: 'op', label: 'D', lineageId: 'argument' },
    { id: 'ip', label: 'IP', children: [{ id: 'subject', label: 'DP' },
      { id: 'vp', label: 'VP', children: [{ id: 'verb', label: 'V' }, { id: 'variable', label: 'DP', lineageId: 'argument' }] }] }
  ] }, { id: 'noun', label: 'N' }] }];
  const base = { relation: 'Externally headed relative restriction',
    anchors: { externalHead: 'noun', objectVariable: 'variable', operator: 'op', relativeClause: 'cp' },
    values: { interpretation: 'authored interpretation' } };
  const dispatch = (r = base, f = forest) => dispatchRelationClaims({ relation: r, currentForest: f, stageIndex: 0, relationIndex: 0 });
  const binding = (r = base, f = forest) => dispatch(r, f).facets.filter(facet => facet.recipe.id === 'operator-binding');
  const find = (f, id) => f.flatMap(function visit(n) { return [n, ...(n.children ?? []).flatMap(visit)]; }).find(n => n.id === id);

  test('saved Turkish restriction earns the existing variable-binding path from exact operator evidence', () => {
    const before = structuredClone(saved.stage);
    const result = binding(relation, saved.stage.workspaceForest);
    assert.equal(result.length, 1);
    assert.deepEqual(result[0].evidence.currentAnchors, { operator: ['objectOperatorEdge'], variable: ['objectOperatorBase'] });
    const items = compileRelationRenderPlan([saved.stage]).frames[0].items;
    assert(items.some(item => item.kind === 'operator-variable-binding'));
    assert.deepEqual(saved.stage, before);
  });

  test('relative semantic clauses and qualified variables share the same structurally proved binding rule', () => {
    for (const label of ['relative interpretation', 'relative abstraction', 'relative restriction', 'restrictive relative interpretation',
      'nonrestrictive relative restriction', 'internally headed relative restriction', 'externally headed relative restriction', 'relative head interpretation']) {
      for (const key of ['objectVariable', 'subjectVariable', 'embeddedVariable', 'boundVariable', 'variablePosition']) {
        const anchors = { ...base.anchors }; delete anchors.objectVariable; anchors[key] = 'variable';
        assert.equal(binding({ ...base, relation: label, anchors }).length, 1, `${label}: ${key}`);
      }
    }
    assert.equal(binding({ ...base, anchors: { relativeOperator: 'op', objectVariable: 'variable' } }).length, 1);
  });

  test('relative interpretation prose and names alone establish no binding', () => {
    for (const r of [
      { ...base, relation: 'relative clause properties' },
      { ...base, relation: 'a discussion of relative restriction' },
      { ...base, anchors: { externalHead: 'noun', operator: 'op', relativeClause: 'cp' } },
      { ...base, anchors: { nominalHead: 'noun', objectPosition: 'variable', operator: 'op' } },
      { ...base, anchors: { ...base.anchors, variable: 'subject' } },
      { ...base, anchors: { ...base.anchors, relativeOperator: 'subject' } },
      { ...base, anchors: { ...base.anchors, operator: ['op', 'subject'] } },
      { ...base, anchors: { ...base.anchors, operator: 'missing' } },
      { ...base, anchors: { ...base.anchors, objectVariable: 'op' } }
    ]) assert.equal(binding(r).length, 0, JSON.stringify(r));
  });

  test('qualified relative variables require unique lineage and c-command in the current forest', () => {
    for (const lineageId of ['', 'unrelated', undefined]) {
      const changed = structuredClone(forest); find(changed, 'variable').lineageId = lineageId;
      assert.equal(binding(base, changed).length, 0);
    }
    const detached = structuredClone(forest); detached.push(find(detached, 'cp').children.shift());
    assert.equal(binding(base, detached).length, 0, 'same lineage in another workspace');
    const nested = structuredClone(forest); find(nested, 'cp').children[0] = { id: 'wrapper', label: 'DP', children: [find(nested, 'op'), { id: 'other', label: 'D' }] };
    assert.equal(binding(base, nested).length, 0, 'operator does not c-command outside its branching wrapper');
    assert.equal(binding(base, [...forest, { id: 'op', label: 'D', lineageId: 'argument' }]).length, 0, 'duplicate exact ID');
    const ambiguous = { ...base, anchors: { operator: 'op', relativeOperator: 'subject', objectVariable: 'variable' } };
    assert.equal(binding(ambiguous).length, 0);
  });

  test('denied, failed and provisional relative claims remain neutral', () => {
    for (const prefix of ['No', 'Not', 'Denied', 'Failed', 'Blocked', 'Unlicensed', 'Possible', 'Pending', 'Required', 'Expected'])
      assert.equal(binding({ ...base, relation: `${prefix} ${base.relation}` }).length, 0, prefix);
    for (const suffix of ['if licensed', 'is pending', 'was denied'])
      assert.equal(binding({ ...base, relation: `${base.relation} ${suffix}` }).length, 0, suffix);
    for (const status of ['denied', 'failed', 'pending', 'unknown', 'unlicensed'])
      assert.equal(binding({ ...base, values: { ...base.values, status } }).length, 0, status);
  });
});
