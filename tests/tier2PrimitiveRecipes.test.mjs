import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { findRelationRegistryEntry } from '../replay/relationDispatch/relationRegistry.js';
import { productionRelationRegistry } from '../replay/relationDispatch/productionRegistry.js';
import { buildTier2FacetEvidence } from '../replay/relations/relationEvidence.ts';
import { TIER2_FACET_RECIPE_BY_ID, TIER2_FACET_RECIPES } from '../replay/relations/tier2FacetRecipes.ts';
import { evaluateTier2FacetRecipe } from '../replay/relations/tier2FacetEvaluation.ts';
import {
  buildTier2SynonymIndex,
  lookupTier2SynonymCandidates,
  normalizeTier2Synonym
} from '../replay/relations/tier2Synonyms.ts';

const facet = (id) => {
  const entry = TIER2_FACET_RECIPE_BY_ID.get(id);
  assert.ok(entry, `missing facet recipe ${id}`);
  return entry;
};

const leaf = (id, word, extras = {}) => ({ id, label: 'X', word, ...extras });
const node = (id, label, children = [], extras = {}) => ({ id, label, children, ...extras });
const evidence = ({ currentAnchors, currentForest, priorAnchors, priorForest, values = {}, ...rest }) => ({
  currentAnchors,
  currentForest,
  ...(priorAnchors ? { priorAnchors } : {}),
  ...(priorForest ? { priorForest } : {}),
  values,
  ...rest
});

test('the reviewed ownership audit matches the executable facet recipes', async () => {
  const spec = new URL('../docs/design/visual-relations-tier2-shape-dispatch-spec.md', import.meta.url);
  const source = await readFile(spec, 'utf8');
  const audit = source.match(/<!-- tier2-piece-audit:start -->([\s\S]*?)<!-- tier2-piece-audit:end -->/u);
  assert.ok(audit, 'the Tier-2 specification must contain the visual-piece ownership audit');
  const rows = Array.from(audit[1].matchAll(/^\| `([^`]+)` \| ([^|]+) \| ([^|]+) \|$/gmu), ([, id, kind, pieces]) => ({
    id, kind: kind.trim(), pieces: Array.from(pieces.matchAll(/`([^`]+)`/gu), match => match[1])
  }));
  assert.equal(TIER2_FACET_RECIPE_BY_ID.size, TIER2_FACET_RECIPES.length, 'recipe IDs are unique');
  assert.deepEqual(rows, TIER2_FACET_RECIPES.map(({ id, kind, outputs }) => ({
    id, kind: kind.replaceAll('-', ' '), pieces: outputs.map(output => output.piece)
  })));
});

test('Pair Merge earns the shared branch overlay only for one native sibling fork', () => {
  const recipe = facet('pair-merge');
  const anchors = { host: ['host'], 'pair.member': ['member'] };
  const sharedFork = evaluateTier2FacetRecipe(recipe, evidence({
    currentAnchors: anchors,
    currentForest: [node('parent', 'XP', [leaf('host', 'Host'), leaf('member', 'Member')])]
  }));
  assert.equal(sharedFork.complete, true);
  assert.deepEqual(sharedFork.outputs, ['Branch overlay']);

  const separateBranches = evaluateTier2FacetRecipe(recipe, evidence({
    currentAnchors: anchors,
    currentForest: [
      node('left-parent', 'XP', [leaf('host', 'Host')]),
      node('right-parent', 'YP', [leaf('member', 'Member')])
    ]
  }));
  assert.equal(separateBranches.complete, false);
  assert.ok(separateBranches.failures.includes('check:shared-native-parent'));
});

test('movement needs complete occurrence evidence and validated transition ownership', () => {
  const priorSource = node('source', 'DP', [leaf('word-before', 'book', { lineageId: 'word' })], { lineageId: 'chain' });
  const source = node('source', 'DP', [{ id: 'trace', label: 't1', silent: true, lineageId: 'word' }], { lineageId: 'chain' });
  const landing = node('landing', 'DP', [leaf('word-after', 'book', { lineageId: 'word' })], { lineageId: 'chain' });
  const currentForest = [node('cp', 'CP', [landing, node('vp', 'VP', [source])])];
  const priorForest = [node('vp-before', 'VP', [priorSource])];
  const completeEvidence = buildTier2FacetEvidence({
    relation: {
      relation: 'Open dependency',
      anchors: { source: 'source', traceWitness: 'trace', landing: 'landing' },
      values: { outcome: 'prevented' }
    },
    currentForest,
    priorForest
  });

  const complete = evaluateTier2FacetRecipe(facet('movement.path'), completeEvidence);
  assert.equal(complete.complete, true);
  assert.equal(complete.outcomeConcept, 'blocked');
  assert.deepEqual(complete.outputs, ['Movement curve', 'Path states']);
  assert.deepEqual(complete.earnedTransitions, ['movement']);

  const incomplete = evaluateTier2FacetRecipe(facet('movement.path'), {
    ...completeEvidence,
    currentAnchors: {
      'movement.source': ['source'],
      'movement.landing': ['landing']
    }
  });
  assert.equal(incomplete.complete, false);
  assert.deepEqual(incomplete.outputs, []);
  assert.deepEqual(incomplete.earnedTransitions, []);
});

test('a static movement facet cannot independently infer a transition from lower-terminal changes', () => {
  const priorSource = node('source', 'DP', [
    { id: 'old-trace', label: 't1', silent: true, lineageId: 'old-gap', children: [] },
    leaf('word', 'book', { lineageId: 'word' })
  ], { lineageId: 'chain' });
  const currentSource = node('source', 'DP', [
    { id: 'old-trace', label: 't1', silent: true, lineageId: 'old-gap', children: [] },
    leaf('word', 'book', { lineageId: 'word' })
  ], { lineageId: 'chain' });
  const landing = node('landing', 'DP', [leaf('landing-word', 'book', { lineageId: 'word' })], { lineageId: 'chain' });
  const result = evaluateTier2FacetRecipe(facet('movement.path'), evidence({
    currentAnchors: {
      'movement.source': ['source'],
      'movement.witness': ['old-trace'],
      'movement.landing': ['landing']
    },
    currentForest: [node('cp', 'CP', [landing, node('vp', 'VP', [currentSource])])],
    priorForest: [node('vp-before', 'VP', [priorSource])]
  }));

  assert.equal(result.complete, true);
  assert.deepEqual(result.earnedTransitions, []);
});

test('movement geometry is selected from structure, not a relation name', () => {
  const source = node('source', 'DP', [{ id: 'trace', label: 't1', silent: true, lineageId: 'word' }], { lineageId: 'chain' });
  const landing = node('landing', 'DP', [leaf('word', 'book', { lineageId: 'word' })], { lineageId: 'chain' });
  const anchors = {
    'movement.source': ['source'],
    'movement.witness': ['trace'],
    'movement.landing': ['landing']
  };

  const orthogonal = evaluateTier2FacetRecipe(facet('movement.path'), evidence({
    currentAnchors: anchors,
    currentForest: [node('root', 'CP', [landing, source])],
    values: { 'movement.route': ['orthogonal'] }
  }));
  assert.deepEqual(orthogonal.outputs, ['Orthogonal movement']);

  const descriptiveRoute = evaluateTier2FacetRecipe(facet('movement.path'), evidence({
    currentAnchors: anchors,
    currentForest: [node('root', 'CP', [landing, source])],
    values: { 'movement.route': ['not orthogonal'] }
  }));
  assert.deepEqual(
    descriptiveRoute.outputs,
    ['Movement curve'],
    'route selection remains exact after normalization'
  );

  const crossWorkspace = evaluateTier2FacetRecipe(facet('movement.path'), evidence({
    currentAnchors: anchors,
    currentForest: [node('left-root', 'DP', [landing]), node('right-root', 'VP', [source])],
    values: {}
  }));
  assert.deepEqual(crossWorkspace.outputs, ['Cross-workspace crest']);
});

test('gap notation requires an authored trace or gap', () => {
  const trace = evaluateTier2FacetRecipe(facet('gap.notation'), evidence({
    currentAnchors: { gap: ['trace'] },
    currentForest: [node('dp', 'DP', [{ id: 'trace', label: 't2', silent: true }])]
  }));
  assert.equal(trace.complete, true);
  assert.deepEqual(trace.outputs, ['Gap label']);

  const overt = evaluateTier2FacetRecipe(facet('gap.notation'), evidence({
    currentAnchors: { gap: ['overt'] },
    currentForest: [node('dp', 'DP', [leaf('overt', 'book')])]
  }));
  assert.equal(overt.complete, false);
  assert.deepEqual(overt.outputs, []);
});

test('contract-conformant silent traces need no word field', () => {
  const result = evaluateTier2FacetRecipe(facet('gap.notation'), evidence({
    currentAnchors: { gap: ['trace'] },
    currentForest: [{ id: 'trace', label: 'gap', silent: true }]
  }));
  assert.equal(result.complete, true);
  assert.deepEqual(result.outputs, ['Gap label']);
});

test('ghosting requires authored silence and deletion timing requires a real stage change', () => {
  const currentSite = node('site', 'VP', [
    { id: 'verb', label: 'read', silent: true, lineageId: 'verb-lineage', children: [] }
  ], { lineageId: 'site-lineage' });
  const priorSite = node('site', 'VP', [leaf('verb', 'read')], { lineageId: 'site-lineage' });
  const complete = evaluateTier2FacetRecipe(facet('ellipsis.site'), evidence({
    currentAnchors: { 'ellipsis.site': ['site'] },
    currentForest: [currentSite],
    priorForest: [priorSite]
  }));
  assert.equal(complete.complete, true);
  assert.deepEqual(complete.outputs, ['Ghosting']);
  assert.deepEqual(complete.earnedTransitions, ['deletion']);

  const overt = evaluateTier2FacetRecipe(facet('ellipsis.site'), evidence({
    currentAnchors: { 'ellipsis.site': ['site'] },
    currentForest: [priorSite]
  }));
  assert.equal(overt.complete, false);
  assert.deepEqual(overt.outputs, []);
});

test('unchanged mixed ellipsis material does not earn deletion timing', () => {
  const mixedSite = node('site', 'VP', [
    leaf('verb', 'read', { lineageId: 'verb-lineage' }),
    { id: 'object', label: 'book', silent: true, lineageId: 'object-lineage', children: [] }
  ], { lineageId: 'site-lineage' });
  const result = evaluateTier2FacetRecipe(facet('ellipsis.site'), evidence({
    currentAnchors: { 'ellipsis.site': ['site'] },
    currentForest: [mixedSite],
    priorForest: [mixedSite]
  }));

  assert.equal(result.complete, true);
  assert.deepEqual(result.outputs, ['Ghosting']);
  assert.deepEqual(result.earnedTransitions, []);
});

test('outcome facets accept only their declared concepts', () => {
  const tree = [leaf('judged', '*')];
  const blocked = evaluateTier2FacetRecipe(facet('judgment.blocked'), evidence({
    currentAnchors: { 'judged.anchor': ['judged'] },
    currentForest: tree,
    values: { outcome: ['barred'] }
  }));
  assert.equal(blocked.complete, true);
  assert.equal(blocked.outcomeConcept, 'blocked');
  assert.deepEqual(blocked.outputs, ['Blocking cross']);

  const failed = evaluateTier2FacetRecipe(facet('judgment.blocked'), evidence({
    currentAnchors: { 'judged.anchor': ['judged'] },
    currentForest: tree,
    values: { outcome: ['failed'] }
  }));
  assert.equal(failed.complete, false);
  assert.equal(failed.outcomeConcept, null);
  assert.deepEqual(failed.outputs, []);
});

test('presentation and organization companions cannot complete independently', () => {
  const anchors = Array.from({ length: 5 }, (_, index) => leaf(`a${index + 1}`, String(index + 1)));
  const lensRecipe = facet('presentation.lens');
  const lensEvidence = evidence({
    currentAnchors: { 'facet.anchors': ['a1'] },
    currentForest: anchors,
    activeLens: true,
    parentFacetComplete: false
  });
  assert.equal(evaluateTier2FacetRecipe(lensRecipe, lensEvidence).complete, false);
  assert.deepEqual(
    evaluateTier2FacetRecipe(lensRecipe, { ...lensEvidence, parentFacetComplete: true }).outputs,
    ['Lens emphasis']
  );

  const organizationRecipe = facet('organization.large-anchor-set');
  const organizationEvidence = evidence({
    currentAnchors: { 'large.anchor.array': anchors.map((anchor) => anchor.id) },
    currentForest: anchors,
    parentFacetComplete: true
  });
  assert.deepEqual(
    evaluateTier2FacetRecipe(organizationRecipe, organizationEvidence).outputs,
    ['Anchor badge', 'Anchor rail']
  );
  assert.equal(
    evaluateTier2FacetRecipe(organizationRecipe, {
      ...organizationEvidence,
      currentAnchors: { 'large.anchor.array': anchors.slice(0, 4).map((anchor) => anchor.id) }
    }).complete,
    false
  );
});

test('all six transition kinds require their authored stage difference', () => {
  const pronunciation = evaluateTier2FacetRecipe(facet('pf.structured'), evidence({
    currentAnchors: { 'rewrite.output': ['word'] },
    currentForest: [leaf('word', 'laughed', { lineageId: 'word-lineage' })],
    priorForest: [leaf('word', 'laugh', { lineageId: 'word-lineage' })],
    values: { 'pf.rows': ['root: LAUGH -> laughed'] }
  }));
  assert.deepEqual(pronunciation.earnedTransitions, ['pronunciation']);

  const rewrite = evaluateTier2FacetRecipe(facet('pf.rewrite'), evidence({
    currentAnchors: { 'rewrite.output': ['surface'] },
    priorAnchors: { 'rewrite.input': ['underlying'] },
    currentForest: [leaf('surface', 'went')],
    priorForest: [leaf('underlying', 'go')],
    values: { 'rewrite.rows': ['go -> went'] }
  }));
  assert.deepEqual(rewrite.earnedTransitions, ['rewrite']);

  const unchangedRewrite = evaluateTier2FacetRecipe(facet('pf.rewrite'), evidence({
    currentAnchors: { 'rewrite.input': ['form'], 'rewrite.output': ['form'] },
    currentForest: [leaf('form', 'go')],
    priorForest: [leaf('form', 'go')],
    values: { 'rewrite.rows': ['go -> go'] }
  }));
  assert.deepEqual(unchangedRewrite.earnedTransitions, []);

  const fission = evaluateTier2FacetRecipe(facet('pf.fission'), evidence({
    currentAnchors: { 'rewrite.outputs': ['person', 'plural'] },
    priorAnchors: { 'rewrite.input': ['bundle'] },
    currentForest: [node('word', 'Word', [leaf('person', '-su'), leaf('plural', '-e')])],
    priorForest: [leaf('bundle', '-sue')],
    values: { 'fission.input': ['person', 'plural'], 'fission.output': ['person', 'plural'] },
    authoredCurrentAnchors: [{ key: 'outputs', concepts: ['rewrite.outputs'], items: ['person', 'plural'] }],
    authoredValues: [
      { key: 'input features', concepts: ['fission.input'], items: ['person', 'plural'] },
      { key: 'outputs', concepts: [], items: ['person', 'plural'] }
    ]
  }));
  assert.deepEqual(fission.earnedTransitions, ['fission']);

  const impoverishment = evaluateTier2FacetRecipe(facet('pf.impoverishment'), evidence({
    currentAnchors: { terminal: ['terminal'], 'feature.hierarchy': ['f1', 'f2'] },
    currentForest: [node('bundle', 'Bundle', [leaf('terminal', '2'), leaf('f1', 'person'), leaf('f2', 'plural')])],
    priorForest: [node('bundle', 'Bundle', [leaf('terminal', '2pl'), leaf('f1', 'person'), leaf('f2', 'plural')])],
    values: { 'feature.hierarchy': ['person', 'plural'], 'delink.position': ['person'] }
  }));
  assert.deepEqual(impoverishment.earnedTransitions, ['rewrite']);

  const priorOrder = [node('root', 'XP', [node('group', 'YP', [leaf('a', 'A'), leaf('b', 'B')]), leaf('c', 'C')])];
  const currentOrder = [node('root', 'XP', [leaf('a', 'A'), node('group2', 'YP', [leaf('b', 'B'), leaf('c', 'C')])])];
  const rebracketing = evaluateTier2FacetRecipe(facet('pf.local-dislocation'), evidence({
    currentAnchors: { sequence: ['a', 'b', 'c'] },
    currentForest: currentOrder,
    priorForest: priorOrder,
    values: { 'order.rows': ['A B', '[A B]'] }
  }));
  assert.deepEqual(rebracketing.earnedTransitions, ['rebracketing']);

  const scope = evaluateTier2FacetRecipe(facet('scope.movement'), evidence({
    currentAnchors: {
      'scope.source': ['lower'],
      'scope.landing': ['higher'],
      'scope.domain': ['tp']
    },
    currentForest: [node('tp', 'TP', [
      leaf('higher', 'every book', { lineageId: 'qp' }),
      leaf('lower', 'every book', { lineageId: 'qp' })
    ])],
    priorForest: [node('tp-before', 'TP', [leaf('lower', 'every book', { lineageId: 'qp' })])]
  }));
  assert.deepEqual(scope.earnedTransitions, ['movement']);

  const unchangedScopeWithFreshIds = evaluateTier2FacetRecipe(facet('scope.movement'), evidence({
    currentAnchors: {
      'scope.source': ['lower'],
      'scope.landing': ['higher-new'],
      'scope.domain': ['tp-new']
    },
    currentForest: [node('tp-new', 'TP', [
      leaf('higher-new', 'every book', { lineageId: 'qp' }),
      leaf('lower', 'every book', { lineageId: 'qp' })
    ])],
    priorForest: [node('tp-old', 'TP', [
      leaf('higher-old', 'every book', { lineageId: 'qp' }),
      leaf('lower', 'every book', { lineageId: 'qp' })
    ])]
  }));
  assert.equal(unchangedScopeWithFreshIds.complete, true);
  assert.deepEqual(unchangedScopeWithFreshIds.earnedTransitions, []);

  const noChange = evaluateTier2FacetRecipe(facet('pf.structured'), evidence({
    currentAnchors: { 'rewrite.output': ['word'] },
    currentForest: [leaf('word', 'laugh')],
    priorForest: [leaf('word', 'laugh')],
    values: { 'pf.rows': ['root: LAUGH -> laugh'] }
  }));
  assert.deepEqual(noChange.earnedTransitions, []);
});

test('synonym normalization is exact, deterministic, and collision-preserving', () => {
  assert.equal(normalizeTier2Synonym('  LOWER_occurrence  '), 'lower occurrence');
  assert.equal(normalizeTier2Synonym('  SPELL-OUT_domain  '), 'spell out domain');
  assert.equal(normalizeTier2Synonym('adjunctDomain'), 'adjunct domain');
  assert.equal(normalizeTier2Synonym('CPDomain'), 'cp domain');
  const index = buildTier2SynonymIndex();
  const sourceCandidates = lookupTier2SynonymCandidates(index, 'role', 'source');

  assert.ok(sourceCandidates.includes('movement.source'));
  assert.ok(sourceCandidates.includes('feature.source'));
  assert.ok(sourceCandidates.includes('access.source'));
  assert.deepEqual(
    sourceCandidates,
    [...sourceCandidates].sort((left, right) => left.localeCompare(right, 'en-US'))
  );
  assert.deepEqual(lookupTier2SynonymCandidates(index, 'role', 'SOURCE'), sourceCandidates);
  assert.deepEqual(lookupTier2SynonymCandidates(index, 'role', 'sorce'), []);
});

test('the Tier-2 runtime index contains only shared roles and value keys', () => {
  const index = buildTier2SynonymIndex();
  const candidates = [...index.values()].flat();

  assert.deepEqual([...new Set(candidates.map((candidate) => candidate.scope))].sort(), ['role', 'value']);
  assert.deepEqual(lookupTier2SynonymCandidates(index, 'value', 'result'), ['outcome']);
  assert.deepEqual(lookupTier2SynonymCandidates(index, 'value', 'failed'), []);
});

test('every production identity remains private to exact Tier-1 matching', () => {
  productionRelationRegistry.entries.forEach((entry) => {
    entry.identities.forEach((identity) => {
      assert.equal(
        findRelationRegistryEntry(productionRelationRegistry, identity.name)?.id,
        entry.id,
        `${identity.name} must resolve through Tier 1`
      );
    });
  });
});
