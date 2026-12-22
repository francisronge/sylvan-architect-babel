import assert from 'node:assert/strict';
import test from 'node:test';

import { createRelationRegistry } from '../replay/relationDispatch/relationRegistry.js';
import { dispatchRelation, summarizeUnregisteredRelations } from '../replay/relationDispatch/relationDispatch.js';
import { productionRelationRegistry } from '../replay/relationDispatch/productionRegistry.js';

const createTestRegistry = () => createRelationRegistry({
  registryId: 'test.registry',
  version: '7',
  entries: [{
    id: 'test.transition',
    version: '3',
    identities: [
      { name: 'Exact Relation', normalization: 'exact' },
      { name: 'Folded Relation', normalization: 'case-whitespace' }
    ],
    signature: {
      anchors: {
        required: {
          landing: { minItems: 1, maxItems: 1 }
        },
        optional: {
          companions: { minItems: 1, maxItems: null }
        }
      },
      priorAnchors: {
        required: {
          source: { minItems: 1, maxItems: 1 }
        }
      },
      values: {
        optional: {
          notation: { minItems: 1, maxItems: null }
        }
      }
    },
    marks: [{
      id: 'test-mark',
      licenses: [
        { field: 'relation' },
        { field: 'anchors', key: 'landing' },
        { field: 'priorAnchors', key: 'source' }
      ]
    }, {
      id: 'optional-value-mark',
      licenses: [
        { field: 'values', key: 'notation' }
      ]
    }]
  }]
});

const completeRelation = () => ({
  relation: 'Exact Relation',
  anchors: {
    landing: 'node-now',
    companions: ['node-a', 'node-b']
  },
  priorAnchors: {
    source: 'node-before'
  },
  values: {
    notation: ['α', '', 'α']
  }
});

test('the production registry accepts declared aliases and rejects lookalike names', () => {
  // Accepted names dispatch; unlisted coinages do not, even when they contain
  // movement-flavored substrings.
  const dispatchOutcome = (name) => dispatchRelation({
    registry: productionRelationRegistry,
    relation: { relation: name, anchors: { role: 'node-1' } },
    stageIndex: 0,
    relationIndex: 0
  }).outcome;
  assert.notEqual(dispatchOutcome('AbarMove'), 'unregistered');
  assert.notEqual(dispatchOutcome('abarmove'), 'unregistered');
  assert.notEqual(dispatchOutcome('wh-movement'), 'unregistered');
  assert.equal(dispatchOutcome('CliticCluster'), 'unregistered');
  assert.equal(dispatchOutcome('AbarMovementParty'), 'unregistered');
  assert.equal(dispatchOutcome('bespoke-open-agreement'), 'unregistered');
});

test('alternative required roles and minimum authored items fail closed', () => {
  const missingWitness = dispatchRelation({
    registry: productionRelationRegistry,
    relation: {
      relation: 'AbarMove',
      anchors: { lowerCopy: 'low', pronouncedCopy: 'high' }
    },
    stageIndex: 0,
    relationIndex: 0
  });
  assert.equal(missingWitness.outcome, 'signature-incomplete');
  assert.ok(missingWitness.signatureIssues.some((issue) => (
    issue.kind === 'missing-role-group'
    && issue.roles.includes('traceWitness')
  )));

  const singletonIdentity = dispatchRelation({
    registry: productionRelationRegistry,
    relation: { relation: 'Identity', anchors: { occurrence: 'only-one' } },
    stageIndex: 0,
    relationIndex: 1
  });
  assert.equal(singletonIdentity.outcome, 'signature-incomplete');
  assert.ok(singletonIdentity.signatureIssues.some((issue) => (
    issue.kind === 'insufficient-items'
    && issue.minPresentItems === 2
  )));
});

test('ParasiticGap accepts each complete facet alternative and rejects an incomplete movement facet', () => {
  const dispatch = (anchors, relationIndex) => dispatchRelation({
    registry: productionRelationRegistry,
    relation: { relation: 'ParasiticGap', anchors },
    stageIndex: 0,
    relationIndex
  });

  [
    { filler: 'filler', realGap: 'ordinary-gap', traceWitness: 'trace' },
    { parasiticGaps: ['parasitic-gap-a', 'parasitic-gap-b'] },
    { primaryPath: ['primary-a', 'primary-b'], secondaryPath: ['secondary-a'] }
  ].forEach((anchors, relationIndex) => {
    const result = dispatch(anchors, relationIndex);
    assert.equal(
      result.outcome,
      'resolved',
      `complete ParasiticGap facet should resolve: ${JSON.stringify(result.signatureIssues)}`
    );
  });

  const incompleteMovement = dispatch(
    { filler: 'filler', realGap: 'ordinary-gap' },
    3
  );
  assert.equal(incompleteMovement.outcome, 'signature-incomplete');
  assert.ok(incompleteMovement.signatureIssues.some((issue) => (
    issue.kind === 'missing-role-alternative'
  )));
});

test('production signatures reject relations that their render families cannot draw', () => {
  const dispatch = (relation, anchors, relationIndex = 0) => dispatchRelation({
    registry: productionRelationRegistry,
    relation: { relation, anchors },
    stageIndex: 0,
    relationIndex
  });
  const rejectsWith = (relation, anchors, kind, relationIndex = 0) => {
    const result = dispatch(relation, anchors, relationIndex);
    assert.equal(result.outcome, 'signature-incomplete', relation);
    assert.ok(
      result.signatureIssues.some((issue) => issue.kind === kind),
      `${relation} should report ${kind}: ${JSON.stringify(result.signatureIssues)}`
    );
  };

  rejectsWith(
    'AcrossTheBoardMovement',
    { sources: ['s1', 's2'], traceWitnesses: ['w1', 'w2'] },
    'missing-role-group'
  );
  rejectsWith(
    'AcrossTheBoardMovement',
    {
      sources: ['s1', 's2'],
      traceWitnesses: ['w1', 'w2', 'w3'],
      pronouncedCopy: 'landing'
    },
    'unequal-role-lengths',
    1
  );
  rejectsWith('CyclicAgree', { probe: 'probe' }, 'missing-role-group', 2);
  rejectsWith(
    'Intervention',
    { intervener: 'closer', target: 'lower' },
    'missing-role-group',
    3
  );
  rejectsWith(
    'IdiomChunkCointerpretation',
    { first: 'a', second: 'b', third: 'c' },
    'missing-role-group',
    4
  );
  rejectsWith(
    'CyclicLinearization',
    { lowerCopy: 'low', traceWitness: 'trace', pronouncedCopy: 'high' },
    'missing-role',
    5
  );
  rejectsWith(
    'StrongNPILicensing',
    { licensor: 'exh', npi: 'npi', focusOperator: 'only' },
    'incomplete-role-group',
    6
  );

  [
    ['SplitAntecedence', { antecedents: ['only'], dependent: 'dependent' }],
    ['Multidominance', { parents: ['only'], shared: 'shared' }],
    ['ArgumentSharing', { domains: ['only'], shared: 'shared' }],
    ['FeatureSharing', { bearers: ['only'] }]
  ].forEach(([relation, anchors], index) => {
    rejectsWith(relation, anchors, 'invalid-arity', index + 7);
  });
});

test('production signatures preserve every complete alternative shape', () => {
  const resolves = (relation, anchors, relationIndex, values) => {
    const result = dispatchRelation({
      registry: productionRelationRegistry,
      relation: { relation, anchors, ...(values ? { values } : {}) },
      stageIndex: 0,
      relationIndex
    });
    assert.equal(
      result.outcome,
      'resolved',
      `${relation} should resolve: ${JSON.stringify(result.signatureIssues)}`
    );
  };

  resolves(
    'AcrossTheBoardMovement',
    {
      sources: ['s1', 's2'],
      traceWitnesses: ['w1', 'w2'],
      pronouncedCopy: 'landing'
    },
    0
  );
  resolves('CyclicAgree', { probe: 'probe', searchDomain: 'domain' }, 1);
  resolves(
    'Intervention',
    { probe: 'higher', intervener: 'closer', target: 'lower' },
    2,
    { outcome: 'blocked' }
  );
  resolves(
    'IdiomChunkCointerpretation',
    { interpretationDomain: 'vp', predicateChunk: 'v', argumentChunk: 'dp' },
    3
  );
  resolves('CyclicLinearization', { order: ['first', 'second'] }, 4);
  resolves('StrongNPILicensing', { licensor: 'exh', npi: 'npi' }, 5);
  resolves(
    'StrongNPILicensing',
    {
      licensor: 'exh',
      npi: 'npi',
      focusOperator: 'only',
      focusAssociate: 'subject'
    },
    6
  );
});

test('identity dispatch is exact unless an entry declares case and whitespace folding', () => {
  const registry = createTestRegistry();
  const exact = completeRelation();
  const typo = { ...exact, relation: 'Exact Relation typo' };
  const partial = { ...exact, relation: 'Exact' };
  const wrongCase = { ...exact, relation: 'exact relation' };
  const folded = { ...exact, relation: '  FOLDED   relation  ' };

  assert.equal(dispatchRelation({
    registry,
    relation: exact,
    stageIndex: 1,
    relationIndex: 0
  }).outcome, 'resolved');
  assert.equal(dispatchRelation({
    registry,
    relation: typo,
    stageIndex: 1,
    relationIndex: 0
  }).outcome, 'unregistered');
  assert.equal(dispatchRelation({
    registry,
    relation: partial,
    stageIndex: 1,
    relationIndex: 0
  }).outcome, 'unregistered');
  assert.equal(dispatchRelation({
    registry,
    relation: wrongCase,
    stageIndex: 1,
    relationIndex: 0
  }).outcome, 'unregistered');
  assert.equal(dispatchRelation({
    registry,
    relation: folded,
    stageIndex: 1,
    relationIndex: 0
  }).outcome, 'resolved');
});

test('strict signatures report arity, value types, and unexpected roles', () => {
  const relation = completeRelation();
  relation.anchors.landing = ['one', 'two'];
  relation.anchors.unapproved = 'three';
  relation.values.notation = 7;
  const result = dispatchRelation({
    registry: createTestRegistry(),
    relation,
    stageIndex: 1,
    relationIndex: 0
  });

  assert.equal(result.outcome, 'signature-incomplete');
  assert.deepEqual(result.signatureIssues, [
    {
      kind: 'invalid-arity',
      field: 'anchors',
      role: 'landing',
      observedItems: 2,
      minItems: 1,
      maxItems: 1
    },
    {
      kind: 'unexpected-role',
      field: 'anchors',
      role: 'unapproved'
    },
    {
      kind: 'invalid-role-value',
      field: 'values',
      role: 'notation',
      offendingValue: 7
    }
  ]);
});

test('literal content remains exact and input objects are never rewritten', () => {
  const relation = completeRelation();
  relation.relation = '  FOLDED   relation  ';
  const before = structuredClone(relation);
  const result = dispatchRelation({
    registry: createTestRegistry(),
    relation,
    stageIndex: 1,
    relationIndex: 0
  });

  assert.deepEqual(relation, before);
  assert.equal(result.authoredRelationName, '  FOLDED   relation  ');
  assert.equal(result.literalDisplays[0].text, '  FOLDED   relation  ');
  assert.deepEqual(
    result.literalDisplays.find(({ kind }) => kind === 'value-row').values,
    ['α', '', 'α']
  );
});

test('registry construction rejects fuzzy identities and ambiguous normalized names', () => {
  assert.throws(() => createRelationRegistry({
    registryId: 'bad',
    version: '1',
    entries: [{
      id: 'bad',
      version: '1',
      identities: [{ name: 'Move.*', normalization: 'regex' }]
    }]
  }), /normalization is not supported/);

  assert.throws(() => createRelationRegistry({
    registryId: 'bad',
    version: '1',
    entries: [{
      id: 'one',
      version: '1',
      identities: [{ name: ' A ', normalization: 'case-whitespace' }]
    }, {
      id: 'two',
      version: '1',
      identities: [{ name: 'a', normalization: 'case-whitespace' }]
    }]
  }), /Duplicate registry identity/);
});

test('dispatch fails closed when declared normalization policies overlap', () => {
  const registry = createRelationRegistry({
    registryId: 'ambiguous',
    version: '1',
    entries: [{
      id: 'exact',
      version: '1',
      identities: [{ name: 'Relation', normalization: 'exact' }]
    }, {
      id: 'case-folded',
      version: '1',
      identities: [{ name: 'relation', normalization: 'case' }]
    }]
  });

  assert.throws(() => dispatchRelation({
    registry,
    relation: { relation: 'Relation', anchors: {} },
    stageIndex: 0,
    relationIndex: 0
  }), /Ambiguous registry identity/);
});

test('mark licenses can cite only exact structured authored fields', () => {
  assert.throws(() => createRelationRegistry({
    registryId: 'bad',
    version: '1',
    entries: [{
      id: 'bad',
      version: '1',
      identities: [{ name: 'Bad', normalization: 'exact' }],
      marks: [{
        id: 'bad-mark',
        licenses: [{ field: 'statement', key: 'inferred' }]
      }]
    }]
  }), /must name relation or a structured relation field/);

  assert.throws(() => createRelationRegistry({
    registryId: 'bad',
    version: '1',
    entries: [{
      id: 'bad',
      version: '1',
      identities: [{ name: 'Bad', normalization: 'exact' }],
      marks: [{
        id: 'bad-mark',
        licenses: [{ field: 'anchors', key: 'undeclared' }]
      }]
    }]
  }), /licenses undeclared anchors role undeclared/);
});

test('registry entries cannot carry renderer or geometry instructions', () => {
  assert.throws(() => createRelationRegistry({
    registryId: 'bad',
    version: '1',
    entries: [{
      id: 'bad',
      version: '1',
      identities: [{ name: 'Bad', normalization: 'exact' }],
      renderer: 'trajectory'
    }]
  }), /unsupported fields: renderer/);
});

test('dispatch requires stable stage and relation coordinates for provenance', () => {
  assert.throws(() => dispatchRelation({
    registry: productionRelationRegistry,
    relation: { relation: 'Unknown', anchors: { witness: 'n1' } },
    stageIndex: -1,
    relationIndex: 0
  }), /stageIndex must be a non-negative integer/);
  assert.throws(() => dispatchRelation({
    registry: productionRelationRegistry,
    relation: { relation: 'Unknown', anchors: { witness: 'n1' } },
    stageIndex: 0,
    relationIndex: 0.5
  }), /relationIndex must be a non-negative integer/);
  assert.throws(() => dispatchRelation({
    registry: productionRelationRegistry,
    relation: null,
    stageIndex: 0,
    relationIndex: 0
  }), /relation must be an object/);
  assert.throws(() => dispatchRelation({
    registry: productionRelationRegistry,
    relation: { relation: ' ', anchors: {} },
    stageIndex: 0,
    relationIndex: 0
  }), /relation.relation must be a non-empty string/);
});

test('unregistered-name counts preserve exact authored identities and input order', () => {
  const results = ['Unknown', 'unknown', 'Unknown'].map((relation, relationIndex) => (
    dispatchRelation({
      registry: productionRelationRegistry,
      relation: { relation, anchors: { witness: `n${relationIndex}` } },
      stageIndex: 0,
      relationIndex
    })
  ));

  assert.deepEqual(summarizeUnregisteredRelations(results), [
    { relation: 'Unknown', count: 2 },
    { relation: 'unknown', count: 1 }
  ]);
});
