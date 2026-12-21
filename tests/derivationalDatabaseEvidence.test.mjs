import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import {
  GENERATION_RECORD_EVIDENCE_SCHEMA_IDENTITY,
  hashDurableRecordData,
  RECORD_EVIDENCE_ARTIFACT_NAMES,
  validateAmbiguityGroupEvidence,
  validateGenerationRecordEvidence,
  validateProviderNoticeEvidence,
  validateRecordEvidenceArtifacts,
  validateReviewStateEvidence,
  createEvidenceBoundDurableRecord,
  createNativeRecordExport,
  validateNativeRecordExport
} from '../derivationalDatabase/index.js';
import { createHash } from 'node:crypto';

const digest = (text) => hashDurableRecordData({ text });

const makeArtifacts = () => ({
  generationRecord: {
    schemaIdentity: GENERATION_RECORD_EVIDENCE_SCHEMA_IDENTITY,
    provider: 'Provider Verbatim',
    model: 'Model Verbatim',
    effort: 'Effort Verbatim',
    promptContract: {
      framework: 'Open Framework',
      promptRoute: 'Open Route',
      systemInstructionSha256: digest('system instruction'),
      promptSha256: digest('prompt'),
      promptTemplateSha256: digest('prompt template')
    },
    sentConfig: {
      model: 'Model Verbatim',
      maxOutputTokens: 12345,
      providerSpecificFlag: true,
      optionalSetting: null
    },
    timing: {
      requestStartedAt: 'opaque-start',
      durationMs: 12.5
    },
    tokenUse: {
      input: 10,
      output: 20,
      reasoning: 30
    },
    costEstimate: {
      label: 'externally-labeled estimate',
      currency: 'external-unit',
      value: 1.25
    },
    provenance: {
      suppliedBy: 'test'
    }
  },
  reviewState: {
    tier: 'Open Review Tier',
    reviewerIdentity: 'Reviewer Verbatim',
    reviewedAt: 'opaque-review-time',
    judgment: 'Open Judgment',
    notes: 'Authored  review note e\u0301.',
    provenance: { suppliedBy: 'test' }
  },
  ambiguityGroup: {
    bundleId: 'bundle-verbatim',
    analysisIndex: 2
  },
  providerNotice: {
    provider: 'Provider Verbatim',
    noticeRef: 'evidence://provider/notice',
    noticeSha256: digest('notice'),
    quotationRef: 'evidence://provider/quotation',
    quotationSha256: digest('quotation'),
    observedAt: 'opaque-notice-time',
    provenance: { suppliedBy: 'test' }
  }
});

test('validates all four record-evidence artifacts as immutable exact copies', () => {
  const input = makeArtifacts();
  const before = structuredClone(input);
  const validated = validateRecordEvidenceArtifacts(input);
  assert.deepEqual(validated, before);
  assert.deepEqual(input, before);
  assert.deepEqual(Object.keys(validated), RECORD_EVIDENCE_ARTIFACT_NAMES);
  assert.ok(Object.isFrozen(validated));
  assert.ok(Object.isFrozen(validated.generationRecord.promptContract));
  assert.ok(Object.isFrozen(validated.reviewState.provenance));
});

test('preserves open provider, model, effort, framework, and route identities', () => {
  const record = makeArtifacts().generationRecord;
  record.provider = '未来 Provider';
  record.model = 'Model Ω';
  record.effort = null;
  record.promptContract.framework = 'Framework β';
  record.promptContract.promptRoute = 'Route α';
  record.sentConfig.model = record.model;
  const validated = validateGenerationRecordEvidence(record);
  assert.equal(validated.provider, '未来 Provider');
  assert.equal(validated.model, 'Model Ω');
  assert.equal(validated.effort, null);
  assert.equal(validated.promptContract.framework, 'Framework β');
  assert.equal(validated.promptContract.promptRoute, 'Route α');
});

test('generation evidence requires exact prompt hashes and no extra fields', () => {
  const wrongSchema = makeArtifacts().generationRecord;
  wrongSchema.schemaIdentity = 'other-generation-schema';
  assert.throws(
    () => validateGenerationRecordEvidence(wrongSchema),
    /generationRecord\.schemaIdentity must equal/u
  );

  const badHash = makeArtifacts().generationRecord;
  badHash.promptContract.promptSha256 = 'not-a-digest';
  assert.throws(
    () => validateGenerationRecordEvidence(badHash),
    /promptContract\.promptSha256 must be a lowercase SHA-256 digest/u
  );

  const extra = makeArtifacts().generationRecord;
  extra.publicationAuthorized = true;
  assert.throws(
    () => validateGenerationRecordEvidence(extra),
    /generationRecord must contain exactly/u
  );
});

test('sent configuration remains scalar, finite, and model-consistent', () => {
  const missingModel = makeArtifacts().generationRecord;
  delete missingModel.sentConfig.model;
  assert.throws(
    () => validateGenerationRecordEvidence(missingModel),
    /sentConfig must contain its externally sent model/u
  );

  const nested = makeArtifacts().generationRecord;
  nested.sentConfig.providerOptions = { hidden: true };
  assert.throws(
    () => validateGenerationRecordEvidence(nested),
    /sentConfig\.providerOptions must be a JSON scalar/u
  );

  const nonFinite = makeArtifacts().generationRecord;
  nonFinite.sentConfig.maxOutputTokens = Number.POSITIVE_INFINITY;
  assert.throws(
    () => validateGenerationRecordEvidence(nonFinite),
    /sentConfig\.maxOutputTokens must be finite/u
  );

  const mismatch = makeArtifacts().generationRecord;
  mismatch.sentConfig.model = 'Different Model';
  assert.throws(
    () => validateGenerationRecordEvidence(mismatch),
    /sentConfig\.model must equal generationRecord\.model/u
  );
});

test('timing, token use, cost estimate, and provenance remain external JSON', () => {
  const record = makeArtifacts().generationRecord;
  record.timing = { opaqueClock: ['first', 'second'] };
  record.tokenUse = { providerShape: { input: 1, cached: 2 } };
  record.costEstimate = {
    label: 'externally-labeled method',
    externalMethod: 'method-x',
    amount: -0
  };
  record.provenance = { sourceRefs: ['b', 'a'] };
  const validated = validateGenerationRecordEvidence(record);
  assert.deepEqual(validated.timing, record.timing);
  assert.deepEqual(validated.tokenUse, record.tokenUse);
  assert.deepEqual(validated.costEstimate, record.costEstimate);
  assert.deepEqual(validated.provenance, record.provenance);

  const unlabeled = makeArtifacts().generationRecord;
  delete unlabeled.costEstimate.label;
  assert.throws(
    () => validateGenerationRecordEvidence(unlabeled),
    /costEstimate\.label must be a nonempty string/u
  );
});

test('review labels stay open and nullable without creating workflow states', () => {
  const open = makeArtifacts().reviewState;
  open.tier = 'Open Tier Ω';
  open.judgment = 'Open Judgment β';
  assert.deepEqual(validateReviewStateEvidence(open), open);

  const unreviewed = makeArtifacts().reviewState;
  unreviewed.tier = null;
  unreviewed.reviewerIdentity = null;
  unreviewed.reviewedAt = null;
  unreviewed.judgment = null;
  unreviewed.notes = null;
  assert.deepEqual(validateReviewStateEvidence(unreviewed), unreviewed);
});

test('review state rejects policy extras and non-string authored notes', () => {
  const policy = makeArtifacts().reviewState;
  policy.releaseReady = true;
  assert.throws(
    () => validateReviewStateEvidence(policy),
    /reviewState must contain exactly/u
  );

  const notes = makeArtifacts().reviewState;
  notes.notes = ['rewritten', 'notes'];
  assert.throws(
    () => validateReviewStateEvidence(notes),
    /reviewState\.notes must be a string or null/u
  );
});

test('ambiguity grouping requires a stable bundle and nonnegative safe index', () => {
  assert.deepEqual(
    validateAmbiguityGroupEvidence(makeArtifacts().ambiguityGroup),
    makeArtifacts().ambiguityGroup
  );
  for (const analysisIndex of [-1, 0.5, Number.MAX_SAFE_INTEGER + 1]) {
    const group = makeArtifacts().ambiguityGroup;
    group.analysisIndex = analysisIndex;
    assert.throws(
      () => validateAmbiguityGroupEvidence(group),
      /analysisIndex must be a nonnegative safe integer/u
    );
  }
});

test('provider notice is dated hash evidence, not a legal conclusion', () => {
  const notice = makeArtifacts().providerNotice;
  assert.deepEqual(validateProviderNoticeEvidence(notice), notice);

  const legal = makeArtifacts().providerNotice;
  legal.licenseApproved = true;
  assert.throws(
    () => validateProviderNoticeEvidence(legal),
    /providerNotice must contain exactly/u
  );

  const badHash = makeArtifacts().providerNotice;
  badHash.quotationSha256 = 'wrong';
  assert.throws(
    () => validateProviderNoticeEvidence(badHash),
    /quotationSha256 must be a lowercase SHA-256 digest/u
  );
});

test('aggregate evidence requires all four exact artifact identities', () => {
  const missing = makeArtifacts();
  delete missing.reviewState;
  assert.throws(
    () => validateRecordEvidenceArtifacts(missing),
    /recordEvidence must contain exactly/u
  );

  const extra = makeArtifacts();
  extra.normalizedDerivation = {};
  assert.throws(
    () => validateRecordEvidenceArtifacts(extra),
    /recordEvidence must contain exactly/u
  );

  const providerMismatch = makeArtifacts();
  providerMismatch.providerNotice.provider = 'Different Provider';
  assert.throws(
    () => validateRecordEvidenceArtifacts(providerMismatch),
    /providerNotice\.provider must equal generationRecord\.provider/u
  );
});

test('non-JSON evidence fails without mutating the caller', () => {
  const cyclic = makeArtifacts();
  cyclic.generationRecord.provenance.self =
    cyclic.generationRecord.provenance;
  assert.throws(
    () => validateRecordEvidenceArtifacts(cyclic),
    /must not contain a cycle/u
  );

  const nonPlain = makeArtifacts();
  nonPlain.providerNotice.provenance = new Date();
  assert.throws(
    () => validateRecordEvidenceArtifacts(nonPlain),
    /must be a plain object/u
  );
});

describe('Derivational database native export', () => {
  const digest = (text) => hashDurableRecordData({ text });
  const hashUtf8 = (text) => createHash('sha256')
    .update(text, 'utf8')
    .digest('hex');

  const makeRecord = () => {
    const normalizedDerivation = {
      sentence: 'Mía laughed. 👁️',
      derivationStages: [{
        statement: 'Authored  scalar e\u0301.',
        stageRecord: 'Authored note.',
        relations: [{
          relation: 'Open Relation Ω',
          anchors: [{ role: 'Open Role β', nodeId: 'node-1' }],
          values: { ordered: ['z', 'a'], signed: -0 },
          priorAnchors: [{ role: 'Prior Role', nodeId: 'node-0' }]
        }],
        workspaceForest: [{ nodeId: 'node-1', label: 'XP' }]
      }]
    };
    const evidence = {
      generationRecord: {
        schemaIdentity: GENERATION_RECORD_EVIDENCE_SCHEMA_IDENTITY,
        provider: 'Provider Exact',
        model: 'Model Exact',
        effort: 'Effort Exact',
        promptContract: {
          framework: 'Framework Exact',
          promptRoute: 'Route Exact',
          systemInstructionSha256: digest('system'),
          promptSha256: digest('prompt'),
          promptTemplateSha256: digest('template')
        },
        sentConfig: { model: 'Model Exact', outputLimit: 8192 },
        timing: { observedAt: 'opaque-time' },
        tokenUse: { input: 10, output: 20 },
        costEstimate: { label: 'external estimate', value: -0 },
        provenance: { suppliedBy: 'test' }
      },
      reviewState: {
        tier: null,
        reviewerIdentity: null,
        reviewedAt: null,
        judgment: null,
        notes: null,
        provenance: { suppliedBy: 'test' }
      },
      ambiguityGroup: {
        bundleId: 'bundle-exact',
        analysisIndex: 0
      },
      providerNotice: {
        provider: 'Provider Exact',
        noticeRef: 'evidence://notice',
        noticeSha256: digest('notice'),
        quotationRef: 'evidence://quotation',
        quotationSha256: digest('quotation'),
        observedAt: 'opaque-notice-time',
        provenance: { suppliedBy: 'test' }
      }
    };
    const artifacts = { normalizedDerivation, ...evidence };
    return createEvidenceBoundDurableRecord({
      normalizedDerivation,
      evidence,
      plan: {
        recordId: 'record-exact',
        contractVersion: 'adopted-contract-version-exact',
        contractArtifactRef: 'contract://adopted/exact',
        contractArtifactSha256: digest('contract'),
        engineVersion: 'engine-version-exact',
        frameworkIdentity: 'Framework Exact',
        supersedesRecordId: null,
        artifactBindings: Object.fromEntries(Object.entries(artifacts).map(
          ([artifactName, artifact]) => [artifactName, {
            sourceRef: `artifact://${artifactName}`,
            canonicalSha256: hashDurableRecordData(artifact)
          }]
        )),
        provenance: { suppliedBy: 'test' }
      }
    });
  };

  test('exports the canonical native JSON bytes of a complete W17 record', () => {
    const record = makeRecord();
    const artifact = createNativeRecordExport(record);
    assert.equal(artifact.mediaType, 'application/json');
    assert.equal(artifact.encoding, 'utf-8');
    assert.equal(artifact.recordSha256, record.recordSha256);
    assert.equal(JSON.parse(artifact.body).recordSha256, record.recordSha256);
    assert.deepEqual(validateNativeRecordExport(artifact), artifact);
  });

  test('the sole full-record carrier preserves authored relation data exactly', () => {
    const artifact = createNativeRecordExport(makeRecord());
    const relation =
      JSON.parse(artifact.body).artifacts.normalizedDerivation
        .derivationStages[0].relations[0];
    assert.equal(relation.relation, 'Open Relation Ω');
    assert.deepEqual(relation.values.ordered, ['z', 'a']);
    assert.equal(Object.is(relation.values.signed, -0), true);
    assert.deepEqual(
      relation.priorAnchors,
      [{ nodeId: 'node-0', role: 'Prior Role' }]
    );
    assert.match(artifact.body, /"signed":-0/u);
  });

  test('raw byte and record bindings both fail closed', () => {
    const artifact = createNativeRecordExport(makeRecord());
    assert.throws(
      () => validateNativeRecordExport({
        ...artifact,
        body: artifact.body.replace('Mía', 'Mia')
      }),
      /bodySha256 does not match/u
    );
    assert.throws(
      () => validateNativeRecordExport({
        ...artifact,
        recordSha256: digest('different record')
      }),
      /recordSha256 does not match/u
    );
  });

  test('the export validator rejects noncanonical or malformed record bytes', () => {
    const artifact = createNativeRecordExport(makeRecord());
    const noncanonicalBody = ` ${artifact.body}`;
    const noncanonical = {
      ...artifact,
      body: noncanonicalBody,
      bodySha256: hashUtf8(noncanonicalBody)
    };
    assert.throws(
      () => validateNativeRecordExport(noncanonical),
      /canonical native-JSON bytes/u
    );
  });

  test('export metadata is exact and cannot become a publication policy', () => {
    const artifact = createNativeRecordExport(makeRecord());
    assert.throws(
      () => validateNativeRecordExport({ ...artifact, publish: true }),
      /nativeRecordExport must contain exactly/u
    );
    assert.throws(
      () => validateNativeRecordExport({ ...artifact, mediaType: 'text/xml' }),
      /mediaType must equal application\/json/u
    );
  });

  test('exports are deterministic, immutable, and do not mutate records', () => {
    const record = makeRecord();
    const before = structuredClone(record);
    const first = createNativeRecordExport(record);
    const second = createNativeRecordExport(record);
    assert.deepEqual(record, before);
    assert.deepEqual(first, second);
    assert.ok(Object.isFrozen(first));
  });
});
