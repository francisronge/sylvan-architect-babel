import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import { runQualificationAttempt, validateQualificationPlan } from '../contractQualification/index.js';
import { buildQualificationAnalysisEvidence } from '../contractQualification/review.js';
import { compileRelationRenderPlan } from '../replay/relations/renderPlanCompiler.ts';
import { planItemRelationRefs } from '../replay/relations/renderPlan.ts';
import { estimateApiTokenCost } from '../contractQualification/apiCost.js';

const sha256 = (value) => createHash('sha256').update(value).digest('hex');

const fixture = JSON.parse(
  fs.readFileSync(new URL('../fixtures/raw/mia-laughed.xbar.json', import.meta.url), 'utf8')
);

const frozenItemSet = JSON.parse(
  fs.readFileSync(
    new URL('../contractQualification/program-1.item-set.json', import.meta.url),
    'utf8'
  )
);

const plan = (overrides = {}) => ({
  schemaVersion: 1,
  label: 'plumbing-only',
  purpose: 'Test the qualification runner without selecting qualification items.',
  itemSetStatus: 'unselected',
  contractManifest: 'docs/implementation/contract-qualification/example.json',
  attempts: [
    {
      id: 'attempt-1',
      request: { sentence: fixture.sentence, framework: fixture.framework },
      model: {
        catalogId: 'openai:gpt-5.6-sol',
        nativeSettings: { 'reasoning.effort': 'high' }
      },
      source: {
        kind: 'committed-fixture-payload',
        path: 'fixtures/raw/mia-laughed.xbar.json'
      }
    }
  ],
  ...overrides
});

test('the frozen Program 1 item set preserves the approved qualification design', () => {
  assert.equal(frozenItemSet.schemaVersion, 1);
  assert.equal(frozenItemSet.status, 'frozen');
  assert.equal(frozenItemSet.admission.runsFor, 'every-candidate');
  assert.equal(frozenItemSet.admission.items.length, 2);

  const admissionRequests = frozenItemSet.admission.items.map(({ sentence, framework }) => ({
    sentence,
    framework
  }));
  assert.deepEqual(admissionRequests, [
    { sentence: 'Which book did John buy?', framework: 'minimalism' },
    { sentence: 'Which book did John buy?', framework: 'xbar' }
  ]);

  const qualificationItems = frozenItemSet.qualification.items;
  assert.equal(qualificationItems.length, 14);
  assert.equal(
    qualificationItems.filter(({ framework }) => framework === 'minimalism').length,
    7
  );
  assert.equal(
    qualificationItems.filter(({ framework }) => framework === 'xbar').length,
    7
  );
  assert.equal(
    qualificationItems.filter(({ cohort }) => cohort === 'shared-core').length,
    5
  );
  assert.equal(
    qualificationItems.filter(({ cohort }) => cohort === 'finalist-only').length,
    9
  );
  assert.equal(new Set(qualificationItems.map(({ id }) => id)).size, 14);
  assert.ok(frozenItemSet.interpretation.itemsDoNotPrescribeRelations);
  assert.ok(frozenItemSet.interpretation.rendererCoverageUsesActualDispatch);
});

test('qualification plans distinguish plumbing smoke data from a selected item set', () => {
  const validated = validateQualificationPlan(plan());
  assert.equal(validated.itemSetStatus, 'unselected');
  assert.equal(validated.attempts[0].model.providerModel, 'gpt-5.6-sol');
  assert.equal(validated.attempts[0].model.qualificationStatus, 'unqualified');

  assert.throws(
    () => validateQualificationPlan(plan({ itemSetStatus: 'approved' })),
    /itemSetStatus/
  );
  assert.throws(
    () => validateQualificationPlan({ ...plan(), hiddenDefault: true }),
    /fields must be exactly/
  );
});

test('qualification plans preserve the exact submitted sentence', () => {
  const input = plan();
  input.attempts[0].request.sentence = '  Mia laughed.\n';
  const validated = validateQualificationPlan(input);
  assert.equal(validated.attempts[0].request.sentence, '  Mia laughed.\n');
});

test('a valid saved response preserves raw bytes and prepares every analysis for review', () => {
  const [attempt] = validateQualificationPlan(plan()).attempts;
  const rawText = `  ${JSON.stringify(fixture.payload)}\n`;
  const result = runQualificationAttempt({
    attempt,
    rawOutputBytes: Buffer.from(rawText, 'utf8')
  });

  assert.equal(result.receipt.rawOutput.byteLength, Buffer.byteLength(rawText));
  assert.equal(result.receipt.rawOutput.sha256, sha256(rawText));
  assert.deepEqual(result.inspection.input, {
    sentence: fixture.sentence,
    tokens: ['Mia', 'laughed']
  });
  assert.deepEqual(result.receipt.outcome, {
    reviewDisposition: 'unreviewed',
    status: 'valid-pending-review'
  });
  assert.equal(result.bundle.analyses.length, 1);
  assert.equal(result.analysisBundles.length, 1);
  assert.equal(result.replayProjections.length, 1);
  assert.equal(result.analysisEvidence.length, 1);
  assert.ok(result.replayProjections[0].stepCount > 0);
  assert.equal(
    result.analysisEvidence[0].replay.frameCount,
    result.replayProjections[0].stepCount
  );
  assert.equal(
    Object.values(result.analysisEvidence[0].renderer.tierCounts)
      .reduce((sum, count) => sum + count, 0),
    result.analysisEvidence[0].renderer.relations
      .reduce((sum, relation) => sum + relation.claims.length, 0)
  );
  assert.match(result.receipt.artifacts.analyses[0].evidenceSha256, /^[0-9a-f]{64}$/u);
  assert.equal(result.bundle.modelUsed, 'gpt-5.6-sol');
  assert.equal(result.bundle.analyses[0].provenance.timestamp, undefined);
});

test('unbalanced JSON and other typed failures remain visible in qualification receipts', () => {
  const [attempt] = validateQualificationPlan(plan()).attempts;
  const valid = JSON.stringify(fixture.payload);
  const unbalanced = runQualificationAttempt({
    attempt,
    rawOutputBytes: Buffer.from(valid.slice(0, -1), 'utf8')
  });
  assert.equal(unbalanced.receipt.outcome.status, 'failed');
  assert.equal(unbalanced.receipt.outcome.phase, 'json-ingress');
  assert.equal(unbalanced.receipt.outcome.failure.ruleId, 'TRANSPORT_JSON_DELIMITERS_BALANCED');
  assert.equal(unbalanced.receipt.ingress.jsonDiagnostic.kind, 'json-delimiter-damage');
  assert.deepEqual(unbalanced.receipt.ingress.integrityFlags, []);
  assert.deepEqual(unbalanced.receipt.ingress.repairDiagnostics, []);
  assert.deepEqual(unbalanced.analysisEvidence, []);

  const malformed = runQualificationAttempt({
    attempt,
    rawOutputBytes: Buffer.from('{not-json', 'utf8')
  });
  assert.equal(malformed.receipt.outcome.status, 'failed');
  assert.equal(malformed.receipt.outcome.phase, 'json-ingress');
  assert.equal(malformed.receipt.outcome.failure.class, 'transport_serialization');
  assert.deepEqual(malformed.analysisEvidence, []);

  const wrongEnvelope = runQualificationAttempt({
    attempt,
    rawOutputBytes: Buffer.from('{"other":true}', 'utf8')
  });
  assert.equal(wrongEnvelope.receipt.outcome.status, 'failed');
  assert.equal(wrongEnvelope.receipt.outcome.phase, 'normalization');
  assert.equal(wrongEnvelope.receipt.outcome.failure.class, 'contract_misunderstanding');
  assert.deepEqual(wrongEnvelope.analysisEvidence, []);
});

test('non-UTF-8 output fails before JSON parsing without changing the bytes', () => {
  const [attempt] = validateQualificationPlan(plan()).attempts;
  const bytes = Buffer.from([0xff, 0xfe, 0xfd]);
  const result = runQualificationAttempt({ attempt, rawOutputBytes: bytes });
  assert.equal(result.receipt.rawOutput.sha256, sha256(bytes));
  assert.equal(result.receipt.outcome.phase, 'transport');
  assert.equal(result.receipt.outcome.failure.class, 'transport_serialization');
});

const stage = (workspaceForest, relations, realizations) => ({
  statement: 'Completed authored state.',
  stageRecord: 'The syntax and its realization are supplied by the author.',
  workspaceForest, relations,
  ...(realizations === undefined ? {} : { realizations })
});
const bundle = stages => ({
  sentence: 'wholeword', inputTokens: ['wholeword'], framework: 'xbar',
  requestedModelRoute: 'saved-test-model', requestedReasoningEffort: 'high',
  analyses: [{ derivationStages: stages, provenance: { source: 'saved-response', responseSha256: 'unchanged' } }]
});
const relationClaims = (evidence, stageIndex, relationIndex) => evidence.renderer.relations
  .find(entry => entry.stageIndex === stageIndex && entry.relationIndex === relationIndex).claims;
const pfClaim = claims => claims.find(claim => claim.facet?.id === 'pf.structured');
const pfItems = (stages, stageIndex, relationIndex) => compileRelationRenderPlan(stages).frames[stageIndex].items
  .filter(item => item.tier2FacetId === 'pf.structured' && planItemRelationRefs(item)
    .some(ref => ref.stageIndex === stageIndex && ref.relationIndex === relationIndex));
const introducedClaims = (evidence, stageIndex, relationIndex) => {
  const moments = evidence.replay.frames.filter(frame => frame.replayRelationIdentity?.stageIndex === stageIndex
    && frame.replayRelationIdentity.relationIndex === relationIndex);
  assert.equal(moments.length, 1);
  return moments[0].introducedClaims;
};

test('qualification reports exact realization groups in claims, tier counts, and their Replay moment', () => {
  const ids = ['agreement', 'aspect', 'objectAgreement', 'stem'];
  const forest = [{ id: 'host', label: 'I⁰', children: ids.map((id, index) => ({ id, label: 'X⁰', word: `part${index}` })) }];
  const relation = { relation: 'An authored word association',
    anchors: { contributors: ids, context: 'host' },
    values: { morphologicalOrder: 'The authored order.', surfaceWord: 'wholeword' } };
  for (const realizations of [
    [{ nodeIds: ids, tokenIndices: [0] }],
    [],
    [{ nodeIds: ids.slice(0, 3), tokenIndices: [0] }]
  ]) {
    const input = bundle([stage(forest, [relation], realizations)]), original = structuredClone(input);
    const evidence = buildQualificationAnalysisEvidence(input);
    assert.equal(evidence.renderer.relations[0].relation, relation.relation);
    const claims = relationClaims(evidence, 0, 0), claim = pfClaim(claims);
    const items = pfItems(input.analyses[0].derivationStages, 0, 0);
    const exactGroup = realizations[0]?.nodeIds.length === ids.length;
    assert.equal(items.length, exactGroup ? 1 : 0);
    assert.equal(Boolean(claim), exactGroup, 'reported recovery must agree with the rendered PF plate');
    assert.equal(evidence.renderer.tierCounts.tier2, exactGroup ? 1 : 0);
    assert.deepEqual(introducedClaims(evidence, 0, 0), claims);
    if (claim) {
      assert.equal(claim.tier, 2);
      assert.deepEqual(claim.facet.outputIdentities, items[0].tier2OutputIdentities);
      assert(claim.consumedEvidence.some(ref => ref.field === 'values' && ref.key === 'surfaceWord'));
      assert(claims.some(item => item.tier === 3), 'unrecovered authored context stays neutral');
    }
    assert.deepEqual(input, original, 'reporting must preserve authored input and provenance');
  }
});

test('qualification carries prior realization groups without borrowing them as current evidence', () => {
  const ids = ['oldA', 'oldB', 'newA', 'newB'];
  const forest = [{ id: 'root', label: 'XP', children: ids.map(id => ({ id, label: 'X', word: id })) }];
  const prior = stage(forest, [{ relation: 'Prior spelling', anchors: { contributors: ids.slice(0, 2) },
    values: { surfaceForm: 'wholeword' } }], [{ nodeIds: ids.slice(0, 2), tokenIndices: [0] }]);
  const current = stage(forest, [{ relation: 'Later spelling', anchors: { contributors: ids.slice(2) },
    priorAnchors: { previousContributors: ids.slice(0, 2) }, values: { surfaceForm: 'wholeword' } }],
  [{ nodeIds: ids.slice(2), tokenIndices: [0] }]);
  const input = bundle([prior, current]), original = structuredClone(input);
  const evidence = buildQualificationAnalysisEvidence(input), claims = relationClaims(evidence, 1, 0);
  const claim = pfClaim(claims), items = pfItems(input.analyses[0].derivationStages, 1, 0);
  assert(claim);
  assert.equal(items.length, 1);
  assert.deepEqual(claim.facet.outputIdentities, items[0].tier2OutputIdentities);
  assert(claim.consumedEvidence.some(ref => ref.field === 'priorAnchors' && ref.key === 'previousContributors'));
  assert.equal(claims.some(item => item.tier === 3), false, 'the proved prior group is part of the recovered claim');
  assert.deepEqual(introducedClaims(evidence, 1, 0), claims);
  assert.deepEqual(input, original);

  const absentCurrent = structuredClone(input);
  delete absentCurrent.analyses[0].derivationStages[1].realizations;
  const withoutCurrent = buildQualificationAnalysisEvidence(absentCurrent);
  assert.equal(pfClaim(relationClaims(withoutCurrent, 1, 0)), undefined);
  assert.equal(pfItems(absentCurrent.analyses[0].derivationStages, 1, 0).length, 0);
});

test('qualification shares production assignment history when later claims restate an earlier assignment', () => {
  const forest = [{ id: 'vp', label: 'VP', children: [
    { id: 'verb', label: 'V', word: 'read' }, { id: 'object', label: 'NP', word: 'books' }
  ] }];
  const stages = [
    stage(forest, [{ relation: 'ThetaAssignment', anchors: { predicate: 'verb', Theme: 'object' } }]),
    stage(forest, [{ relation: 'Restatement', anchors: { verbalChain: 'verb', thetaPosition: 'object' },
      values: { thetaPosition: 'Theme' } }])
  ];
  const input = { ...bundle(stages), sentence: 'read books', inputTokens: ['read', 'books'] };
  const original = structuredClone(input), evidence = buildQualificationAnalysisEvidence(input);
  const claims = relationClaims(evidence, 1, 0);
  assert(claims.some(claim => claim.facet?.id === 'theta-grid'));
  assert(compileRelationRenderPlan(stages).frames[1].items.some(item => item.plaqueStyle === 'theta-grid'
    && planItemRelationRefs(item).some(ref => ref.stageIndex === 1 && ref.relationIndex === 0)));
  assert.deepEqual(introducedClaims(evidence, 1, 0), claims);
  assert.deepEqual(input, original);
});

test('qualification claims match the render plan when a later line ends on a structure-only plaque', () => {
  const forest = [{ id: 'vp', label: 'VP', children: [{ id: 'v', label: 'V', word: 'v' }, { id: 'obj', label: 'DP', word: 'obj' }] }];
  const stages = [
    stage(forest, [{ relation: 'An open note', anchors: { host: 'obj' }, values: { note: 'opaque' } }]),
    stage(forest, [{ relation: 'CaseAssignment', anchors: { assigner: 'v', bearer: 'obj' }, values: { feature: 'Case', value: 'ACC' } }])
  ];
  const previous = process.env.BABEL_STRUCTURAL_RECOGNITION;
  process.env.BABEL_STRUCTURAL_RECOGNITION = '1';
  try {
    const plaque = compileRelationRenderPlan(stages).frames[1].items.find(item => item.relationRef.stageIndex === 0);
    assert.equal(plaque.kind, 'node-plaque');
    const evidence = buildQualificationAnalysisEvidence(bundle(stages));
    assert.deepEqual(relationClaims(evidence, 0, 0).map(claim => claim.tier), [plaque.claimTier]);
    assert.equal(evidence.renderer.tierCounts.tier3, 0);
  } finally {
    if (previous === undefined) delete process.env.BABEL_STRUCTURAL_RECOGNITION;
    else process.env.BABEL_STRUCTURAL_RECOGNITION = previous;
  }
});

test('OpenAI cache counts and reasoning subsets do not get billed twice', () => {
  const usage = { input_tokens: 10000, input_tokens_details: { cached_tokens: 4000, cache_write_tokens: 2000 },
    output_tokens: 5000, output_tokens_details: { reasoning_tokens: 3000 } };
  const cost = estimateApiTokenCost('openai:gpt-6.1-sol', usage);
  assert.equal(cost.estimatedUsd, 0.0634);
  assert.equal(cost.actualChargeUsd, null);
  assert.equal(estimateApiTokenCost('gpt-6-astra', usage).estimatedUsd, 0.319);
});

test('Anthropic exclusive cache input and write TTL use their own rates', () => {
  const usage = { input_tokens: 1000, cache_read_input_tokens: 4000, cache_creation_input_tokens: 3000,
    cache_creation: { ephemeral_5m_input_tokens: 1000, ephemeral_1h_input_tokens: 2000 }, output_tokens: 5000 };
  const cost = estimateApiTokenCost('claude-fable-5-1', usage);
  assert.equal(cost.estimatedUsd, 0.3135);
  assert.equal(cost.tokens.totalInput, 8000);
  delete usage.cache_creation;
  const range = estimateApiTokenCost('claude-fable-5-1', usage);
  assert.equal(range.minimumUsd, 0.2985);
  assert.equal(range.maximumUsd, 0.321);
});

test('missing counters stay unknown; long-context boundaries use published model thresholds', () => {
  assert.equal(estimateApiTokenCost('gpt-6.1-sol', null).status, 'unavailable');
  assert.equal(estimateApiTokenCost('invented-model', { input_tokens: 1, output_tokens: 1 }).status, 'unavailable');
  const unknownCache = estimateApiTokenCost('gpt-6.1-sol', { input_tokens: 10000, output_tokens: 5000 });
  assert.equal(unknownCache.estimatedUsd, null);
  assert.equal(unknownCache.minimumUsd, 0.051);
  assert.equal(unknownCache.maximumUsd, 0.075);
  const usage = input_tokens => ({ input_tokens, output_tokens: 1,
    input_tokens_details: { cached_tokens: 0, cache_write_tokens: 0 } });
  assert.equal(estimateApiTokenCost('gpt-6.1-sol', usage(272000)).ratesPerMillion.input, 2);
  assert.equal(estimateApiTokenCost('gpt-6.1-sol', usage(272001)).ratesPerMillion.input, 4);
  assert.equal(estimateApiTokenCost('grok-4.6', usage(200000)).ratesPerMillion.input, 4);
  assert.equal(estimateApiTokenCost('gpt-6.1-sol', { ...usage(1), input_tokens_details: { cached_tokens: 2 } }).status, 'unavailable');
});
