import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import { normalizeParseBundle } from '../server/babelParser/parseNormalization.js';
import { parseModelJsonDetailed } from '../server/babelParser/modelJson.js';
import { ParseApiError } from '../server/babelParser/error.js';
import { createParseRoutes } from '../server/babelParser/parseRoutes.js';
import { buildParseContentsPrompt } from '../server/babelParser/prompts.js';
import { resolveSavedInputTokens, tokenizeSentenceSurfaceOrder } from '../server/babelParser/surfaceTokens.js';
import { createTreeBankBundleSnapshot, loadTreeBankBundleSnapshot } from '../services/treeBankSnapshot.js';
import { buildReplaySnapshotProjection } from '../replay/replaySnapshot.ts';
import { runQualificationAttempt, validateQualificationPlan } from '../contractQualification/run.js';
import { buildCodexQualificationRequest } from '../contractQualification/codexOAuth.js';
import { convertSpelloutPayload } from '../server/babelParser/spellout.js';
import { recoverLegacyInputTokens } from '../services/legacyInputTokens.ts';

const payloadFor = inputTokens => ({ derivationStages: [{
  statement: 'The complete phrase is established.',
  stageRecord: 'The supplied words form the phrase.', relations: [],
  workspaceForest: [{ id: 'root', label: 'DP', children: inputTokens.map((word, tokenIndex) => ({
    id: `word${tokenIndex}`, label: 'N', word, tokenIndex, children: []
  })) }]
}] });

const spelledPayloadFor = words => ({ derivationStages: [{
  statement: 'The complete phrase is established.',
  stageRecord: 'The model spells the phrase.', relations: [],
  workspaceForest: [{ id: 'root', label: 'DP', children: words.map((word, index) => ({
    id: `word${index}`, label: 'N', word, children: []
  })) }]
}] });

test('apostrophe-s is not English morphology: the prompt sends no split, and the model\'s spelling decides', () => {
  for (const sentence of ["Mia's book", "It's blue", 'Mia’s book', 'It’s blue']) {
    // The tokenizer still reads older records this way.
    assert.deepEqual(tokenizeSentenceSurfaceOrder(sentence), sentence.split(' '));
    for (const route of ['gpt', 'claude', 'grok', 'kimi']) {
      assert.equal(buildParseContentsPrompt(sentence, 'xbar', route), `Sentence: ${JSON.stringify(sentence)}`);
    }
    const [whole] = convertSpelloutPayload(spelledPayloadFor(sentence.split(' ')), sentence);
    assert.deepEqual(whole.inputTokens, sentence.split(' '));
  }
  const request = { sentence: 'Mia’s book', framework: 'xbar' };
  const codex = buildCodexQualificationRequest({ ...request, model: 'openai:gpt-6-sol', effort: 'high' });
  assert.equal(codex.inputTokens, undefined);
  assert.equal(codex.body.input[0].content[0].text, 'Sentence: "Mia’s book"');
  // Saved qualification plans keep their recorded addresses.
  const savedTokens = ['Mia’s', 'book'];
  const plan = validateQualificationPlan({ schemaVersion: 1, label: 'token-address-test',
    purpose: 'Saved input addresses only.', itemSetStatus: 'unselected', contractManifest: 'unused.json',
    attempts: [{ id: 'saved', request: { ...request, inputTokens: savedTokens },
      model: { catalogId: 'openai:gpt-6-sol', nativeSettings: { 'reasoning.effort': 'high' } },
      source: { kind: 'raw-text-file', path: 'unused.txt' } }] });
  const result = runQualificationAttempt({ attempt: plan.attempts[0],
    rawOutputBytes: Buffer.from(JSON.stringify(payloadFor(savedTokens))) });
  assert.equal(result.receipt.outcome.status, 'valid-pending-review');
  assert.deepEqual(result.bundle.inputTokens, savedTokens);
});

test('normalization, saved snapshots and Replay retain supplied addresses without retokenization', t => {
  const sentence = 'Mia’s book';
  const inputTokens = ['Mia’s', 'book'];
  const payload = payloadFor(inputTokens);
  t.mock.method(Intl, 'Segmenter', () => { throw new Error('Must use the sent token list'); });
  const bundle = { ...normalizeParseBundle(payload, 'xbar', sentence, 'fixture', true, { inputTokens }), sentence };
  inputTokens[0] = 'caller mutation';
  assert.deepEqual(bundle.inputTokens, ['Mia’s', 'book']);
  assert.deepEqual(bundle.analyses[0].derivationStages, payload.derivationStages);
  const snapshot = createTreeBankBundleSnapshot(bundle);
  const restored = loadTreeBankBundleSnapshot(snapshot);
  assert.deepEqual(restored.inputTokens, ['Mia’s', 'book']);
  assert.deepEqual(buildReplaySnapshotProjection(restored), buildReplaySnapshotProjection(bundle));
  assert.deepEqual(resolveSavedInputTokens(sentence, restored.inputTokens), ['Mia’s', 'book']);
  snapshot.inputTokens[0] = 'snapshot mutation';
  assert.equal(restored.inputTokens[0], 'Mia’s');
});

test('legacy records keep apostrophe-s addresses and exact authored syntax on reopen', () => {
  const sentence = 'Mia’s book';
  const inputTokens = ['Mia', "'s", 'book'];
  const bundle = { ...normalizeParseBundle(payloadFor(inputTokens), 'xbar', sentence, 'fixture', true, { inputTokens }), sentence };
  const expected = buildReplaySnapshotProjection(bundle);
  delete bundle.inputTokens;
  const original = structuredClone(bundle);
  const restored = loadTreeBankBundleSnapshot(createTreeBankBundleSnapshot(bundle));
  assert.equal(Object.hasOwn(restored, 'inputTokens'), false);
  assert.deepEqual(resolveSavedInputTokens(sentence), inputTokens);
  assert.deepEqual(buildReplaySnapshotProjection(restored), expected);
  assert.deepEqual(bundle, original);
});

test('malformed saved token lists fail explicitly instead of silently changing addresses', () => {
  for (const value of [null, 'Mia book', ['Mia', null], ['Mia', '  ']]) {
    assert.throws(() => resolveSavedInputTokens('Mia book', value), /inputTokens/);
  }
  assert.deepEqual(resolveSavedInputTokens('', []), []);
});

test('written token addresses permit separate morphemes across scripts without dictating syntax', () => {
  const cases = [
    ["Mia's book", ["Mia's", 'book'], ['Mia', "'s", 'book'], [[[0, 1], [0]], [[2], [1]]]],
    ["It's blue", ["It's", 'blue'], ['It', 'is', 'blue'], [[[0, 1], [0]], [[2], [1]]]],
    ['kitabı', ['kitabı'], ['kitap', '-ı'], [[[0, 1], [0]]]],
    ['الكتاب', ['الكتاب'], ['ال', 'كتاب'], [[[0, 1], [0]]]],
    ['読んだ', ['読', 'ん', 'だ'], ['読ん', 'だ'], [[[0], [0, 1]], [[1], [2]]]],
    ['كتاب Mia 12', ['كتاب', 'Mia', '12'], ['كتاب', 'Mia', '12'], [[[0], [0]], [[1], [1]], [[2], [2]]]]
  ];
  for (const [sentence, inputTokens, words, groups] of cases) for (const framework of ['xbar', 'minimalism']) {
    const tree = { id: 'root', label: 'X', children: words.map((word, i) => ({ id: `m${i}`, label: `M${i}`, word, children: [] })) };
    const realizations = groups.map(([ids, tokenIndices]) => ({ nodeIds: ids.map(id => `m${id}`), tokenIndices }));
    const stages = [{ statement: 'The authored association holds.', stageRecord: 'Written positions and syntax are distinct.',
      workspaceForest: [tree], realizations, relations: [] }];
    const original = structuredClone(stages);
    const bundle = { ...normalizeParseBundle({ derivationStages: stages }, framework, sentence, 'fixture', true, { inputTokens }), sentence };
    const restored = loadTreeBankBundleSnapshot(createTreeBankBundleSnapshot(bundle));
    assert.deepEqual(restored.inputTokens, inputTokens);
    assert.deepEqual(restored.analyses[0].derivationStages[0].realizations, realizations);
    assert.deepEqual(restored.analyses[0].tree.children.map(n => n.word), words);
    assert.deepEqual(buildReplaySnapshotProjection(restored), buildReplaySnapshotProjection(bundle));
    assert.deepEqual(stages, original);
  }
});

test('every generation route sends only the sentence and takes the word list from the model\'s spelling', async t => {
  for (const key of ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'MOONSHOT_API_KEY', 'XAI_API_KEY']) {
    const previous = process.env[key];
    process.env[key] = 'offline-test-only';
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }
  const sentence = 'Mia’s book';
  const prompts = [];
  const generate = async ({ contents }) => {
    prompts.push(contents);
    return { text: JSON.stringify(spelledPayloadFor(['Mia’s', 'book'])), status: 'completed',
      candidates: [{ finishReason: 'COMPLETED' }] };
  };
  const routes = createParseRoutes({ ParseApiError,
    normalizeParseBundle: normalizeParseBundle,
    parseModelJsonDetailed: parseModelJsonDetailed,
    generateOpenAI: generate, generateClaude: generate, generateKimi: generate, generateGrok: generate
  });
  const modelIds = ['openai:gpt-6-astra', 'anthropic:claude-opus-5', 'moonshot:kimi-k3', 'xai:grok-4.6'];
  for (const modelId of modelIds) {
    const bundle = await routes.parseSentenceWithResearchModel(sentence, 'xbar', modelId);
    assert.equal(prompts.at(-1), 'Sentence: "Mia’s book"');
    assert.deepEqual(bundle.inputTokens, ['Mia’s', 'book']);
  }
  assert.equal(prompts.length, modelIds.length);
});

const leaf = (id, word, extra = {}) => ({ id, label: 'X', word, ...extra });
const analysis = (words, extra = {}) => ({
  finalForest: [{ id: 'root', label: 'XP', children: words.map((word, index) => leaf(`w${index}`, word)) }],
  derivationStages: [{ statement: '', stageRecord: '', relations: [], workspaceForest: [] }], ...extra
});

test('a record without saved tokens recovers them from its own words, spelled as in the sentence', () => {
  assert.deepEqual(recoverLegacyInputTokens(analysis(['which', 'book', 'did', 'John', 'buy']), 'Which book did John buy?'),
    ['Which', 'book', 'did', 'John', 'buy']);
  assert.deepEqual(recoverLegacyInputTokens(analysis(['太郎', 'は', '読ん', 'だ']), '太郎は読んだ。'), ['太郎', 'は', '読ん', 'だ']);
  assert.deepEqual(recoverLegacyInputTokens(analysis(['John', "'s", 'book']), "John's book"), ['John', "'s", 'book']);
});

test('records whose words cannot be recovered keep the legacy fallback', () => {
  assert.equal(recoverLegacyInputTokens(analysis(['colour']), 'color'), undefined);
  assert.equal(recoverLegacyInputTokens(analysis(['b', 'a']), 'a b'), undefined, 'words must appear in order');
  const grouped = analysis(['太郎']);
  grouped.derivationStages[0].realizations = [{ nodeIds: ['w0'], tokenIndices: [0, 1] }];
  assert.equal(recoverLegacyInputTokens(grouped, '太郎'), undefined, 'realization groups need the original token list');
  assert.equal(recoverLegacyInputTokens(null, 'text'), undefined);
  assert.equal(recoverLegacyInputTokens(analysis([]), 'text'), undefined);
});

describe('Token index recovery', () => {
  const stage = workspaceForest => ({ statement: 'Construct the expression.',
    stageRecord: 'The selected words combine in their authored order.', relations: [], workspaceForest });
  const leaf = (id, word, tokenIndex) => ({ id, label: 'N', word, children: [],
    ...(tokenIndex === undefined ? {} : { tokenIndex }) });
  const expression = (words, indices = words.map((_, index) => index)) => ({ derivationStages: [
    stage([{ id: 'root', label: 'XP', children: words.map((word, index) => leaf(`n${index}`, word, indices[index])) }])
  ] });
  const normalize = (payload, sentence, options) => normalizeParseBundle(payload, 'minimalism', sentence, 'gpt', true, options);
  const withoutIndices = value => {
    const copy = structuredClone(value);
    const visit = node => {
      if (!node || typeof node !== 'object') return;
      delete node.tokenIndex;
      Object.values(node).forEach(visit);
    };
    visit(copy);
    return copy;
  };

  test('two Dutch readings recover the six mismatched optional indices through carried references', () => {
    const words = ['De', 'redacteur', 'heeft', 'gezegd', 'dat', 'de', 'minister', 'het', 'voorstel', 'steunt'];
    const authoredIndices = [0, 1, 2, 8, 3, 4, 5, 6, 7, 9];
    const analysis = prefix => ({ derivationStages: [
      stage(words.map((word, index) => leaf(`${prefix}${index}`, word, authoredIndices[index]))),
      stage([{ id: `${prefix}root`, label: 'CP', children: words.map((_, index) => ({ refId: `${prefix}${index}` })) }])
    ] });
    const payload = { analyses: [analysis('a'), analysis('b')] }, original = structuredClone(payload);
    const sentence = words.join(' ') + '.';
    const bundle = normalize(payload, sentence);
    const baseline = normalize(withoutIndices(payload), sentence);
    assert.equal(bundle.analyses.length, 2);
    for (const [index, result] of bundle.analyses.entries()) {
      const corrections = result.provenance.tokenIndexCorrections;
      assert.equal(corrections.length, 6);
      assert.deepEqual(corrections.map(({ authoredTokenIndex }) => authoredTokenIndex), [8, 3, 4, 5, 6, 7]);
      assert.deepEqual(corrections.map(({ word }) => word), words.slice(3, 9));
      assert.equal(corrections[0].fieldPath, `$.analyses[${index}].derivationStages[0].workspaceForest[3].tokenIndex`);
      assert.equal(corrections[0].stageIndex, 0);
      assert.equal(corrections[0].inputTokenAtAuthoredIndex, 'voorstel');
      assert.deepEqual(result.tree.children.map(({ tokenIndex }) => tokenIndex), words.map((_, i) => i));
      assert.deepEqual(result.finalForest, baseline.analyses[index].finalForest);
      assert.deepEqual(withoutIndices(result.derivationStages), withoutIndices(baseline.analyses[index].derivationStages));
      assert.equal(result.derivationStages[0].workspaceForest[0].tokenIndex, 0, 'correct authored fields stay intact');
      assert.equal(Object.hasOwn(result.derivationStages[0].workspaceForest[3], 'tokenIndex'), false);
    }
    assert.deepEqual(payload, original, 'the original model payload is never edited');
    assert.deepEqual(buildReplaySnapshotProjection(bundle), buildReplaySnapshotProjection(baseline));
    const restored = loadTreeBankBundleSnapshot(createTreeBankBundleSnapshot(bundle));
    assert.deepEqual(restored.analyses, JSON.parse(JSON.stringify(bundle.analyses)),
      'the silent diagnostic survives saving and reopening');
  });

  test('only the affected analysis receives corrections, with its exact authored field path', () => {
    const valid = expression(['Mia', 'smiled']);
    const payload = { analyses: [valid, expression(['Mia', 'smiled'], [1, 0])] };
    const outcomes = [];
    const result = normalize(payload, 'Mia smiled.', { analysisOutcomes: outcomes });
    assert.equal(result.analyses[0].provenance.tokenIndexCorrections, undefined);
    assert.equal(result.analyses[1].provenance.tokenIndexCorrections[0].fieldPath,
      '$.analyses[1].derivationStages[0].workspaceForest[0].children[0].tokenIndex');
    assert.deepEqual(outcomes.map(({ status }) => status), ['succeeded', 'succeeded']);
    assert.equal(normalize(valid, 'Mia smiled.').analyses[0].provenance.tokenIndexCorrections, undefined);
  });

  test('normalization uses the retained input-token addresses rather than retokenizing the sentence', () => {
    const result = normalize(expression(['花子が', '走った'], [1, 0]), '花子が走った', { inputTokens: ['花子が', '走った'] });
    assert.deepEqual(result.inputTokens, ['花子が', '走った']);
    assert.equal(result.analyses[0].provenance.tokenIndexCorrections.length, 2);
  });

  const refused = [
    ['wrong order', expression(['smiled', 'Mia'], [1, 0]), 'Mia smiled.'],
    ['wrong word', expression(['Mia', 'laughed'], [1, 0]), 'Mia smiled.'],
    ['ambiguous repeated word', expression(['the', 'the'], [1, 0]), 'the the'],
    ['duplicate ownership', expression(['Mia', 'smiled'], [1, 1]), 'Mia smiled.'],
    ['noninteger index', expression(['Mia', 'smiled'], ['1', 0]), 'Mia smiled.'],
    ['out-of-range index', expression(['Mia', 'smiled'], [99, 0]), 'Mia smiled.'],
    ['incorrect surface span', (() => {
      const value = expression(['Mia', 'smiled'], [1, 0]);
      value.derivationStages[0].workspaceForest[0].surfaceSpan = [1, 1];
      return value;
    })(), 'Mia smiled.'],
    ['silent source tag', { derivationStages: [stage([{ id: 'root', label: 'XP', children: [
      { ...leaf('silent', 'Mia', 0), silent: true }, leaf('n0', 'Mia', 1), leaf('n1', 'smiled', 0)
    ] }])] }, 'Mia smiled.'],
    ['pronunciation group', (() => {
      const value = expression(['Mia', 'smiled'], [1, 0]);
      value.derivationStages[0].realizations = [{ nodeIds: ['n0'], tokenIndices: [0] }];
      return value;
    })(), 'Mia smiled.'],
    ['incorrect repeated-word address beside a recoverable tag', expression(['the', 'the', 'cat', 'ran'], [1, 0, 3, 2]), 'the the cat ran']
  ];
  for (const [label, payload, sentence] of refused) test(`recovery refuses ${label}`, () => {
    const original = structuredClone(payload);
    assert.throws(() => normalize(payload, sentence), error => error.code === 'BAD_MODEL_RESPONSE');
    assert.deepEqual(payload, original);
  });

  test('a valid pronunciation group and valid repeated-word addresses remain unchanged', () => {
    const payload = expression(['walk', '-ed'], [undefined, undefined]);
    payload.derivationStages[0].realizations = [{ nodeIds: ['n0', 'n1'], tokenIndices: [0] }];
    assert.equal(normalize(payload, 'walked').analyses[0].provenance.tokenIndexCorrections, undefined);
    assert.equal(normalize(expression(['the', 'the']), 'the the').analyses[0].provenance.tokenIndexCorrections, undefined);
  });
});
