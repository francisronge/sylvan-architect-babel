import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import { normalizeParseBundle } from '../server/babelParser/parseNormalization.js';
import {
  collectPronouncedLeaves as collectOvertTerminalNodes,
  authoredWord,
  isPronouncedLeaf,
  isSilentWordLeaf,
  isWordlessLeaf,
  collectPronouncedLeaves
} from '../server/babelParser/nodePronunciation.js';
import { ParseApiError } from '../server/babelParser/error.js';
import { adaptDerivationStagesForReplay } from '../replay/authoredFrames.ts';
import { collectOvertLeafNodeIdsInOrder, collectPronouncedLeafNodeIdsInOrder } from '../replay/syntaxForest.ts';
import { isWordlessCategoryLeaf } from '../replay/replaySurfaceNotation.ts';
import { collectPronouncedTerminalSequence } from '../replay/pronouncedTerminals.ts';
import { buildReplaySnapshotProjection } from '../replay/replaySnapshot.ts';
import { inspectDerivationWorkspaces } from '../server/babelParser/derivationCompiler.js';
import { compileRelationRenderPlan } from '../replay/relations/renderPlanCompiler.ts';
import { dispatchRelationClaims } from '../replay/relations/tier2RelationDispatch.ts';

// Pronunciation is authored through `word` and `silent`. Neither the spelling
// of a word nor the casing of a label may change what the parser or Replay
// thinks is pronounced. These trees are contract probes, not linguistics.

const leaf = (id, label, extra = {}) => ({ id, label, children: [], ...extra });
const node = (id, label, children) => ({ id, label, children });
const stage = (workspaceForest) => ({
  statement: 'An authored state.',
  stageRecord: 'The workspace holds the authored occurrences.',
  relations: [],
  workspaceForest
});
const normalize = (workspaceForest, sentence) => normalizeParseBundle(
  { derivationStages: [stage(workspaceForest)] },
  'xbar',
  sentence,
  'claude',
  true,
  { payloadIntegrityFlags: [] }
);
const leaves = (root) => (root.children?.length ? root.children.flatMap(leaves) : [root]);

test('ordinary words spelled like notation stay pronounced on both layers', () => {
  const tree = node('xp', 'XP', [
    node('np', 'NP', [leaf('n_copy', 'N', { word: 'copy', tokenIndex: 0 })]),
    node('vp', 'VP', [
      leaf('v_trace', 'V', { word: 'trace', tokenIndex: 1 }),
      node('dp', 'DP', [leaf('d_pro', 'D', { word: 'pro', tokenIndex: 2 })])
    ])
  ]);
  const bundle = normalize([tree], 'copy trace pro');
  const overt = collectOvertTerminalNodes(bundle.analyses[0].tree);
  assert.deepEqual(overt.map((item) => [item.id, item.tokenIndex]), [['n_copy', 0], ['v_trace', 1], ['d_pro', 2]]);
  assert.deepEqual(collectPronouncedLeafNodeIdsInOrder(tree), ['n_copy', 'v_trace', 'd_pro']);
  for (const item of leaves(tree)) {
    assert.equal(isPronouncedLeaf(item), true);
    assert.equal(isWordlessCategoryLeaf(item), false);
  }
});

test('wordless heads are abstract whatever their label casing says, on both layers', () => {
  const heads = [['appl', 'Appl'], ['voice', 'Voice'], ['neg', 'Neg'], ['infl', 'Infl'], ['book', 'Book']];
  for (const [lower, upper] of heads) {
    for (const label of [lower, upper]) {
      const tree = node('xp', 'XP', [
        node('hp', 'HP', [leaf('head', label), node('np', 'NP', [leaf('n_mia', 'N', { word: 'Mia', tokenIndex: 0 })])])
      ]);
      const bundle = normalize([tree], 'Mia');
      const normalizedHead = leaves(bundle.analyses[0].tree).find((item) => item.id === 'head');
      assert.equal(Object.hasOwn(normalizedHead, 'tokenIndex'), false, `${label} must not receive a token index`);
      assert.equal(Object.hasOwn(normalizedHead, 'surfaceSpan'), false, `${label} must not receive a surface span`);
      assert.deepEqual(collectOvertTerminalNodes(tree).map((item) => item.id), ['n_mia']);
      assert.deepEqual(collectPronouncedLeafNodeIdsInOrder(tree), ['n_mia']);
      assert.deepEqual(collectOvertLeafNodeIdsInOrder(tree), ['n_mia']);
      assert.equal(isWordlessLeaf(leaf('head', label)), true);
      assert.equal(isWordlessCategoryLeaf(leaf('head', label)), true, `${label} keeps category geometry`);
    }
  }
});

test('the parser and Replay agree on every authored pronunciation shape', () => {
  const tree = node('cp', 'CP', [
    node('dp_high', 'DP', [leaf('d_high', 'D', { word: 'Which', tokenIndex: 0, lineageId: 'wh' })]),
    node('tp', 'TP', [
      leaf('t_abstract', 'T'),
      node('vp', 'VP', [
        leaf('v', 'V', { word: 'buy', tokenIndex: 1 }),
        node('dp_low', 'DP', [leaf('d_low', 'D', { word: 'which', silent: true, lineageId: 'wh' })]),
        leaf('gap', 't₁', { silent: true }),
        leaf('null_c', '∅')
      ])
    ])
  ]);
  const serverIds = collectOvertTerminalNodes(tree).map((item) => item.id);
  assert.deepEqual(serverIds, ['d_high', 'v']);
  assert.deepEqual(collectPronouncedLeafNodeIdsInOrder(tree), serverIds);
  const byId = Object.fromEntries(leaves(tree).map((item) => [item.id, item]));
  assert.equal(isSilentWordLeaf(byId.d_low), true);
  assert.equal(authoredWord(byId.d_low), 'which');
  assert.equal(isWordlessLeaf(byId.t_abstract), true);
  assert.equal(isWordlessCategoryLeaf(byId.t_abstract), true);
  // Notation stays terminal material only because the leaf is already unpronounced.
  assert.equal(isWordlessCategoryLeaf(byId.gap), false);
  assert.equal(isWordlessCategoryLeaf(byId.null_c), false);
});

test('a wordless lowercase t is trace notation for display but never pronounced anywhere', () => {
  const tree = node('tp', 'TP', [leaf('t_low', 't'), leaf('t_cat', 'T'), leaf('n', 'N', { word: 'Mia', tokenIndex: 0 })]);
  assert.deepEqual(collectOvertTerminalNodes(tree).map((item) => item.id), ['n']);
  assert.deepEqual(collectPronouncedLeafNodeIdsInOrder(tree), ['n']);
  assert.equal(isWordlessCategoryLeaf(leaf('t_low', 't')), false);
  assert.equal(isWordlessCategoryLeaf(leaf('t_cat', 'T')), true);
});

test('a token index on a silent terminal is diagnosed, not reinterpreted as pronunciation', () => {
  const tree = node('np', 'NP', [
    leaf('n_copy', 'N', { word: 'copy', tokenIndex: 0 }),
    leaf('n_silent', 'N', { word: 'copy', silent: true, tokenIndex: 1 })
  ]);
  assert.throws(() => normalize([tree], 'copy'), (error) => {
    assert.ok(error instanceof ParseApiError);
    assert.equal(error.failure.processingStep, 'token-alignment');
    assert.match(error.failure.fieldPath, /children\[1\]\.tokenIndex$/);
    return true;
  });
});

test('undocumented node fields are ignored and recorded, never read as pronunciation or identity', () => {
  const tree = node('np', 'NP', [
    leaf('n_copy', 'N', { word: 'copy', tokenIndex: 0, type: 'trace', silentFeature: true, ghost: true, aliasIds: ['other'] })
  ]);
  const bundle = normalize([tree], 'copy');
  const compiled = leaves(bundle.analyses[0].tree).find((item) => item.id === 'n_copy');
  assert.equal(compiled.tokenIndex, 0, 'the word stays pronounced');
  const recorded = JSON.stringify(bundle);
  for (const field of ['type', 'silentFeature', 'ghost', 'aliasIds']) {
    assert.ok(
      recorded.includes(`node_field_ignored:1:$.derivationStages[0].workspaceForest[0].children[0].${field}`),
      `${field} is recorded as ignored`
    );
  }
  // Replay projects authored nodes to contract fields before adding its own metadata.
  const frames = adaptDerivationStagesForReplay([stage([tree])]);
  const replayLeaf = leaves(frames[0].workspaceForest[0]).find((item) => item.id === 'n_copy');
  assert.deepEqual(Object.keys(replayLeaf).sort(), ['children', 'id', 'label', 'tokenIndex', 'word']);
  assert.deepEqual(collectPronouncedLeafNodeIdsInOrder(frames[0].workspaceForest[0]), ['n_copy']);
});

const localDislocationTree = {
  id: 'kp_local_dislocation',
  label: 'KP',
  children: [
    {
      id: 'poss_p_local_dislocation',
      label: 'PossP',
      children: [
        { id: 'n_local_dislocation', label: 'N', word: 'tery', tokenIndex: 0 },
        { id: 'poss_local_dislocation', label: 'Poss', word: '-maan', tokenIndex: 2 }
      ]
    },
    { id: 'k_local_dislocation', label: 'K', word: '-eer', tokenIndex: 1 }
  ]
};

test('pronounced terminal sequence is tree order; token indexes never reorder it', () => {
  assert.deepEqual(
    collectPronouncedTerminalSequence(localDislocationTree),
    ['tery', '-maan', '-eer']
  );
});

test('pronounced terminal sequence excludes silent leaves and falls back wholly to branch order', () => {
  const tree = {
    label: 'XP',
    children: [
      { label: 'A', word: 'first' },
      { label: 'B', word: 'silent', tokenIndex: 0, silent: true },
      { label: 'C', word: 'second', tokenIndex: 0 }
    ]
  };
  assert.deepEqual(collectPronouncedTerminalSequence(tree), ['first', 'second']);
});

test('replay snapshot derives its sentence from final pronounced terminal order', () => {
  const bundle = {
    analyses: [{
      tree: localDislocationTree,
      derivationStages: []
    }]
  };
  assert.equal(buildReplaySnapshotProjection(bundle).sentence, 'tery -maan -eer');
});

describe('Silence and pairing', () => {
  // Two contract rules: silence on a phrase covers every terminal beneath it,
  // and per-item literals pair with an anchor list only through a same-name
  // values entry of the same length.

  const node = (id, label, children, extra = {}) => ({ id, label, children, ...extra });
  const stage = (workspaceForest, relations = []) => ({
    statement: 'An authored state.',
    stageRecord: 'The workspace holds the authored occurrences.',
    relations,
    workspaceForest
  });
  const normalize = (workspaceForest, sentence) => normalizeParseBundle(
    { derivationStages: [stage(workspaceForest)] }, 'xbar', sentence, 'claude', true, { payloadIntegrityFlags: [] }
  );

  test('a silent phrase leaves every terminal beneath it unpronounced on both layers', () => {
    const tree = node('cp', 'CP', [
      node('dp_high', 'DP', [leaf('d_high', 'D', { word: 'Which', tokenIndex: 0 }), leaf('n_high', 'N', { word: 'book', tokenIndex: 1 })]),
      node('vp', 'VP', [
        leaf('v', 'V', { word: 'buy', tokenIndex: 2 }),
        node('dp_low', 'DP', [leaf('d_low', 'D', { word: 'which' }), leaf('n_low', 'N', { word: 'book' })], { silent: true })
      ])
    ]);
    const bundle = normalize([tree], 'Which book buy');
    const overt = collectOvertTerminalNodes(bundle.analyses[0].tree).map((item) => item.id);
    assert.deepEqual(overt, ['d_high', 'n_high', 'v']);
    assert.deepEqual(collectPronouncedLeaves(tree).map((item) => item.id), overt);
    assert.deepEqual(collectPronouncedLeafNodeIdsInOrder(tree), overt);
  });

  test('a token index on a terminal beneath a silent phrase is diagnosed, not pronounced', () => {
    const tree = node('vp', 'VP', [
      leaf('v', 'V', { word: 'buy', tokenIndex: 0 }),
      node('dp_low', 'DP', [leaf('d_low', 'D', { word: 'which', tokenIndex: 1 })], { silent: true })
    ]);
    const inspection = inspectDerivationWorkspaces([stage([tree])]);
    const issue = inspection[0].diagnostics.find((diagnostic) => diagnostic.ruleId === 'DERIVATION_TOKEN_INDEX_SILENT');
    assert.equal(issue.fieldPath, '$.derivationStages[0].workspaceForest[0].children[1].children[0].tokenIndex');
    assert.throws(() => normalize([tree], 'buy'), (error) => {
      assert.ok(error instanceof ParseApiError);
      assert.equal(error.failure.processingStep, 'token-alignment');
      return true;
    });
  });

  const thetaForest = [node('root', 'VP', [leaf('v', 'V', { word: 'gave', tokenIndex: 0 }), leaf('a', 'D', { word: 'she', tokenIndex: 1 }), leaf('b', 'D', { word: 'it', tokenIndex: 2 })])];
  const dispatch = (relation) => dispatchRelationClaims({
    relation, currentForest: thetaForest, priorForest: [], stageIndex: 0, relationIndex: 0
  });
  const thetaFacet = (relation) => dispatch(relation).facets.find((item) => item.recipe.id === 'theta-grid');
  const thetaFailures = (relation) => {
    const result = dispatch(relation);
    assert.equal(result.facets.some((item) => item.recipe.id === 'theta-grid'), false);
    return result.facetDiagnostics.find((item) => item.facetId === 'theta-grid').failures.join('\n');
  };

  test('same-name lists of equal length pair by position and are consumed together', () => {
    const relation = { relation: 'Thematic roles of gave', anchors: { predicate: 'v', arguments: ['a', 'b'] }, values: { arguments: ['Agent', 'Theme'] } };
    const facet = thetaFacet(relation);
    assert.ok(facet?.evaluation.complete, JSON.stringify(facet?.evaluation.failures));
    assert.ok(facet.evaluation.consumedEvidence.some((ref) => ref.field === 'values' && ref.key === 'arguments'));
    const plan = compileRelationRenderPlan([stage(thetaForest, [relation])]);
    assert.deepEqual(plan.frames[0].items.find((item) => item.plaqueStyle === 'theta-grid')?.thetaRoles,
      [{ nodeId: 'a', label: 'Agent', index: 'i' }, { nodeId: 'b', label: 'Theme', index: 'j' }]);
  });

  test('differently named lists are not paired by position, and the reason names the rule', () => {
    const failures = thetaFailures({ relation: 'Thematic roles of gave', anchors: { predicate: 'v', arguments: ['a', 'b'] }, values: { roles: ['Agent', 'Theme'] } });
    assert.match(failures, /paired-values:role\.label literals are not paired with theta\.arguments: pairing needs a values entry with the same name and length/);
  });

  test('one item with one literal pairs without ambiguity whatever the names', () => {
    const facet = thetaFacet({ relation: 'Thematic roles of gave', anchors: { predicate: 'v', argument: 'a' }, values: { thetaRole: 'Agent' } });
    assert.ok(facet?.evaluation.complete, JSON.stringify(facet?.evaluation.failures));
  });

  test('same names with different lengths are not a pairing either', () => {
    const failures = thetaFailures({ relation: 'Thematic roles of gave', anchors: { predicate: 'v', arguments: ['a', 'b'] }, values: { arguments: ['Agent'] } });
    assert.match(failures, /use the anchor entry's name but not its length/);
  });
});
