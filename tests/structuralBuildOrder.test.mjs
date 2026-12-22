import assert from 'node:assert/strict';
import test from 'node:test';
import { prepareReplay } from '../replay/prepareReplay.ts';
import * as d3 from 'd3';
import { inferHeadLikeTrajectoryKindFromForest, isHeadLikeResolvedRelation } from '../replay/movementLinks.ts';
import { readStructuralHeads } from '../replay/structuralHeads.ts';
import { normalizeParseBundle } from '../server/babelParser/parseNormalization.js';
import { inspectDerivationWorkspaces } from '../server/babelParser/derivationCompiler.js';
import { collectNodeReferencesById } from '../server/babelParser/treeBasics.js';
import { applyVizIds, getNodeId } from '../replay/displayIdentity.ts';
import { isUnderTriangulation } from '../replay/triangulation.ts';
import { plaqueTreeObstacles } from '../replay/relations/plaquePlacement.ts';
import { treeInkObstacles } from '../replay/treeInkGeometry.ts';
import { treeLabelRunsForStep } from '../replay/treeLabelRuns.ts';

/* Construction follows bottom-up Merge, read from the tree's shape: a head's
 * complement is built before the head merges with it, and a projection is
 * built before its specifier or adjunct, whatever the categories are called
 * and however the levels are written. */

const node = (id, label, children = [], extra = {}) => ({ id, label, ...(children.length ? { children } : {}), ...extra });
const word = (id, label, text, extra = {}) => ({ id, label, word: text, ...extra });

const constructionOrder = (sentence, root, ids) => prepareReplay({
  sentence, includePlayback: true,
  derivationStages: [{ statement: 'Build the clause.', stageRecord: 'Build the clause.', relations: [], workspaceForest: [root] }]
}).playbackSteps.map(step => String(step.targetNodeId || '').replace(/::__leaf$/u, '')).filter(id => ids.has(id))
  .filter((id, index, list) => list.indexOf(id) === index);

// "Mia will see the cat" in three notations. X-bar adds non-branching VP and
// DP over V′ and D′; the other nodes share ids across notations.
const clause = {
  xbar: () => node('tp', 'TP', [word('mia', 'DP', 'Mia'), node('tbar', 'T′', [word('will', 'T', 'will'),
    node('vp', 'VP', [node('vbar', 'V′', [word('see', 'V', 'see'),
      node('dp', 'DP', [node('dbar', 'D′', [word('the', 'D', 'the'), word('cat', 'NP', 'cat')])])])])])]),
  xpOverXp: () => node('tp', 'TP', [word('mia', 'DP', 'Mia'), node('tbar', 'TP', [word('will', 'T', 'will'),
    node('vbar', 'VP', [word('see', 'V', 'see'), node('dbar', 'DP', [word('the', 'D', 'the'), word('cat', 'NP', 'cat')])])])]),
  bare: () => node('tp', 'T', [word('mia', 'D', 'Mia'), node('tbar', 'T', [word('will', 'T', 'will'),
    node('vbar', 'V', [word('see', 'V', 'see'), node('dbar', 'D', [word('the', 'D', 'the'), word('cat', 'N', 'cat')])])])])
};
const SHARED = new Set(['tp', 'mia', 'tbar', 'will', 'vbar', 'see', 'dbar', 'the', 'cat']);

test('every notation builds a clause complement first, then its specifier', () => {
  const expected = ['cat', 'the', 'dbar', 'see', 'vbar', 'will', 'tbar', 'mia', 'tp'];
  for (const [notation, build] of Object.entries(clause))
    assert.deepEqual(constructionOrder('Mia will see the cat', build(), SHARED), expected, notation);
});

// Categories the old label table never listed are read the same way:
// [TopP DP [Top′ Top [FocP KP [Foc′ Foc VP]]]].
test('unlisted categories build complement, head, then specifier', () => {
  const root = node('top', 'TopP', [word('mia', 'DP', 'Mia'), node('topbar', 'Top′', [word('ka', 'Top', 'ka'),
    node('foc', 'FocP', [word('kp', 'KP', 'ni'), node('focbar', 'Foc′', [word('wa', 'Foc', 'wa'), word('vp', 'VP', 'mo')])])])]);
  const ids = new Set(['top', 'mia', 'topbar', 'ka', 'foc', 'kp', 'focbar', 'wa', 'vp']);
  assert.deepEqual(constructionOrder('Mia ka ni wa mo', root, ids),
    ['vp', 'wa', 'focbar', 'kp', 'foc', 'ka', 'topbar', 'mia', 'top']);
});

// An adjunct joins a projection that is already built: [VP AdvP [VP V DP]].
test('an adjunct attaches to a built projection', () => {
  const root = node('vp', 'VP', [word('adv', 'AdvP', 'often'), node('vlow', 'VP', [word('see', 'V', 'see'), word('obj', 'DP', 'Mia')])]);
  assert.deepEqual(constructionOrder('often see Mia', root, new Set(['vp', 'adv', 'vlow', 'see', 'obj'])),
    ['obj', 'see', 'vlow', 'adv', 'vp']);
});

// A wh-object is built before the verb that selects it, then fronted:
// "Which book did Mia return?". Its base position follows the verb, so it never
// takes the sentence's capital there, not even while it is the only phrase
// built; the capital belongs to the fronted copy.
test('a base object built before its verb keeps the lowercase form until it is fronted', () => {
  const object = (suffix, silent) => node(`dp${suffix}`, 'D', [word(`which${suffix}`, 'D', 'Which', { lineageId: 'which', ...(silent ? { silent } : {}) }),
    word(`book${suffix}`, 'N', 'book', { lineageId: 'book', ...(silent ? { silent } : {}) })], { lineageId: 'obj' });
  const vp = low => node('vp', 'V', [word('return', 'V', 'return'), low]);
  const stages = [
    { statement: 'Return selects its object.', stageRecord: 'The object is built in its base position.', relations: [], workspaceForest: [vp(object('Low'))] },
    { statement: 'The object fronts.', stageRecord: 'Wh-movement.', workspaceForest: [node('cp', 'C', [object('High'),
      node('cbar', 'C', [word('did', 'C', 'did'), node('tp', 'T', [word('mia', 'D', 'Mia'), node('tbar', 'T', [word('t', 'T', 'did', { silent: true }), vp(object('Low', true))])])])])],
    relations: [{ relation: 'WhMove', anchors: { lowerCopy: 'dpLow', pronouncedCopy: 'dpHigh' } }] }
  ];
  const steps = prepareReplay({ sentence: 'Which book did Mia return?', includePlayback: true, derivationStages: stages }).playbackSteps;
  const find = (root, id) => root?.id === id ? root : root?.children?.map(child => find(child, id)).find(Boolean);
  const shown = steps.map(step => [step.replayProgressLabel, find(step.replayCanvasData, 'whichLow::__leaf')?.label,
    (step.replayVisibleNodeIds || []).includes('whichLow::__leaf')]);
  const baseForms = new Set(shown.filter(([label, , visible]) => String(label).startsWith('Stage 1/') && visible).map(([, form]) => form));
  assert.deepEqual([...baseForms], ['which'], 'the base object is never capitalised');
  const high = steps.map(step => find(step.replayCanvasData, 'whichHigh::__leaf')?.label).filter(Boolean);
  assert.equal(high.at(-1), 'Which', 'the fronted copy carries the capital');
});

// A step the scheduler plays at another position than it was built for (here
// the relative C and C′, played before the head noun so the operator can move
// into the CP) names the workspaces it shows, not those it was built among.
test('a repositioned construction step names the workspaces it shows', async () => {
  const { readFile } = await import('node:fs/promises');
  const showcase = JSON.parse(await readFile(new URL('../fixtures/showcase/relatives-and-clitics.json', import.meta.url), 'utf8'));
  const analysis = structuredClone(showcase.cases[5]);
  // The head noun's N′ comes first, so it is built before the relative clause.
  const reverse = root => { if (root.id === 'bookNBar') root.children.reverse(); root.children?.forEach(reverse); };
  analysis.derivationStages.forEach(stage => stage.workspaceForest.forEach(reverse));
  const steps = prepareReplay({ ...analysis, includePlayback: true }).playbackSteps;
  const shownRoots = step => {
    const visible = new Set(step.replayVisibleNodeIds), roots = [];
    const visit = (node, parentShown) => {
      const shown = visible.has(node.id);
      if (shown && !parentShown && node.replayOrigin?.kind !== 'workspace') roots.push(String(node.label || '').trim());
      node.children?.forEach(child => visit(child, shown && node.replayOrigin?.kind !== 'workspace'));
    };
    visit(step.replayCanvasData, false);
    return roots.sort();
  };
  const construction = steps.filter(step => String(step.replayProgressLabel).startsWith('Stage 3/')
    && ['LexicalSelect', 'Project', 'ExternalMerge'].includes(step.operation));
  assert.ok(construction.some(step => step.targetNodeId === 'rC'), 'the relative C is built in this stage');
  for (const step of construction)
    assert.deepEqual([...step.workspaceAfter].sort(), shownRoots(step), `${step.operation} ${step.targetNodeId}`);
});

/* Babel reads heads from the shape of a tree, never from what a category is
 * called. */

// Head X raises into the head Y above it: [YP [Y′ [Y X Y] [XP [X′ tX VP]]]].
const raising = (X, Y) => [node('yp', `${Y}P`, [node('ybar', `${Y}′`, [
  node('ycx', Y, [word('xHigh', X, 'ha', { lineageId: 'x' }), word('y', Y, 'ka')]),
  node('xp', `${X}P`, [node('xbar', `${X}′`, [word('xLow', X, 'ha', { lineageId: 'x', silent: true }),
    node('vp', 'VP', [word('v', 'V', 'mo')])])])])])];

test('a head raising into a complex head is head movement whatever the categories are called', () => {
  for (const [X, Y] of [['T', 'C'], ['Fin', 'Force'], ['Voice', 'Asp'], ['Foc', 'C'], ['Neg', 'T'], ['Appl', 'v']]) {
    const forest = raising(X, Y);
    assert.equal(inferHeadLikeTrajectoryKindFromForest({ forest, targetNodeId: 'xHigh', sourceNodeId: 'xLow' }), 'head', `${X} to ${Y}`);
    const nodeById = new Map(d3.hierarchy(forest[0]).descendants().map(entry => [entry.data.id, entry]));
    assert.equal(isHeadLikeResolvedRelation({ sourceNodeId: 'xLow', targetNodeId: 'xHigh', operation: 'raising' }, nodeById), true,
      `${X} to ${Y} at its moment`);
  }
  // The same shape with a phrase landing in a specifier stays phrasal.
  const phrasal = [node('yp', 'FocP', [node('dp', 'DP', [word('d', 'D', 'ha')], { lineageId: 'x' }), node('ybar', 'Foc′', [word('y', 'Foc', 'ka'),
    node('vp', 'VP', [word('v', 'V', 'mo'), node('dpLow', 'DP', [word('dLow', 'D', 'ha', { silent: true })], { lineageId: 'x' })])])])];
  assert.equal(inferHeadLikeTrajectoryKindFromForest({ forest: phrasal, targetNodeId: 'dp', sourceNodeId: 'dpLow' }), 'phrasal');
});

// "Mia, Leo saw": a one-word phrase fronted to a specifier, as X-bar,
// XP-over-XP and bare labels write it. The word is a phrase, not a head.
const fronted = (notation, label) => {
  const level = (category, bar) => notation === 'bare' ? category : `${category}${bar}`;
  const inner = notation === 'xbar' ? 'C′' : level('C', 'P');
  return [node('cp', level('C', 'P'), [word('miaHigh', label, 'Mia', { lineageId: 'mia' }), node('cbar', inner, [node('c', 'C'),
    node('tp', level('T', 'P'), [word('leo', label, 'Leo'), node('tbar', notation === 'xbar' ? 'T′' : level('T', 'P'), [node('t', 'T'),
      node('vp', level('V', 'P'), [word('saw', 'V', 'saw'), word('miaLow', label, 'Mia', { lineageId: 'mia', silent: true })])])])])])];
};

test('a fronted one-word phrase is phrasal movement in every notation', () => {
  for (const notation of ['xbar', 'xpOverXp', 'bare']) for (const label of ['Mia', 'Pron', 'D', 'N']) {
    const forest = fronted(notation, label);
    assert.equal(inferHeadLikeTrajectoryKindFromForest({ forest, targetNodeId: 'miaHigh', sourceNodeId: 'miaLow' }), 'phrasal',
      `${label} in ${notation}`);
    const nodeById = new Map(d3.hierarchy(forest[0]).descendants().map(entry => [entry.data.id, entry]));
    assert.equal(isHeadLikeResolvedRelation({ sourceNodeId: 'miaLow', targetNodeId: 'miaHigh', operation: 'fronting' }, nodeById), false,
      `${label} in ${notation} at its moment`);
  }
});

test('heads are read from shape, and a written level is respected', () => {
  const forest = [node('pp', 'PP', [node('pbar', 'P′', [word('p', 'P', 'with'), word('np', 'NP', 'Mia')]),
    word('trace', 'DP trace', 't'), word('gloss', 'DP（代词）', 'ta'), node('nbar', 'N-bar', [word('n', 'N', 'cat')])])];
  const heads = readStructuralHeads(forest);
  const at = id => d3.hierarchy(forest[0]).descendants().find(entry => entry.data.id === id).data;
  assert.equal(heads.isHead(at('p')), true, 'P is a preposition head, not a phrase');
  assert.equal(heads.isHead(at('n')), true);
  for (const id of ['np', 'trace', 'gloss', 'nbar', 'pbar']) assert.equal(heads.isHead(at(id)), false, id);
});

const leaf = (id, fields = {}) => ({ id, label: 'N', children: [], word: 'Mia', ...fields });
const stage = (tree) => ({
  statement: 'The nominal is present.',
  stageRecord: 'This stage retains the nominal occurrence.',
  relations: [],
  workspaceForest: [tree]
});
const normalize = (derivationStages) => normalizeParseBundle(
  { derivationStages }, 'xbar', 'Mia', 'gpt', true
);

test('node collection follows roots and children without promoting retained metadata to syntax', () => {
  const child = leaf('child');
  const root = {
    id: 'root', label: 'NP',
    metadata: { objects: [leaf('metadata-only'), leaf('child', { tokenIndex: 99 })] },
    children: [child]
  };
  const result = collectNodeReferencesById([root]);
  assert.deepEqual([...result.keys()], ['root', 'child']);
  assert.equal(result.get('child'), child);
});

test('metadata-only IDs cannot supply earlier subtree references in normalization or inspection', () => {
  const stages = [stage(leaf('real', { metadata: leaf('metadata-only') })), stage({ refId: 'metadata-only' })];
  const original = structuredClone(stages);
  const inspected = inspectDerivationWorkspaces(stages, { sentence: 'Mia' });
  const diagnostic = inspected[1].diagnostics[0];
  assert.equal(diagnostic.ruleId, 'DERIVATION_WORKSPACE_VALID');
  assert.throws(() => normalize(stages), (error) => {
    assert.equal(error.failure.ruleId, diagnostic.ruleId);
    assert.equal(error.failure.fieldPath, diagnostic.fieldPath);
    assert.equal(error.failure.offendingValue, 'metadata-only');
    return true;
  });
  assert.deepEqual(stages, original);
});

test('node-shaped metadata cannot reject valid alignment or replace a real child with the same ID', () => {
  const metadata = { nested: leaf('child', { tokenIndex: 99 }), extra: leaf('metadata-only', { tokenIndex: 7 }) };
  for (const fields of [
    { metadata, children: [leaf('child')] },
    { children: [leaf('child')], metadata }
  ]) {
    const tree = { id: 'root', label: 'NP', ...fields };
    const stages = [stage(tree), stage({ refId: 'child' })];
    const original = structuredClone(stages);
    const result = normalize(stages).analyses[0];
    assert.equal(result.tree.tokenIndex, 0);
    assert.deepEqual(result.tree.surfaceSpan, [0, 0]);
    assert.deepEqual(result.derivationStages[0].workspaceForest[0].metadata, metadata);
    assert.deepEqual(stages, original);

    const invalid = structuredClone(stages);
    invalid[0].workspaceForest[0].children[0].tokenIndex = 99;
    assert.throws(() => normalize(invalid), (error) => {
      assert.equal(error.failure.fieldPath, '$.derivationStages[0].workspaceForest[0].children[0].tokenIndex');
      assert.equal(error.failure.offendingValue, 99);
      return true;
    });
  }
});

const width = text => text.length * 20;
function nodes(data) {
  const root = d3.hierarchy(data);
  applyVizIds(root);
  root.each(node => { node.x = 200; node.y = 300 + node.depth * 210; });
  return root.descendants();
}
const attached = (rects, id, kind) => rects.filter(rect => rect.connectorAttachment === `${id}:${kind}`);
const stems = (rects, id) => rects.filter(rect => rect.terminalStemNodeId === id);
function descriptors(canvas) {
  return treeLabelRunsForStep({
    playbackSteps: [{ replayCanvasData: canvas, replayFrameIndex: 0, replayKind: 'micro', replayRelationLinks: [] }],
    replayDerivationFrames: [{ workspaceForest: [canvas] }],
    movementChainIndexCatalogue: { forest: [canvas], links: [], authoredIndicesByNodeId: new Map() }
  }, 0, width);
}

test('label-only trace and null notation reserve a terminal and its stem, with no phantom category', () => {
  for (const label of ['t', 't₁', 't₂', 't₃', '∅']) {
    const data = { id: 'witness', label, silent: true };
    const current = nodes(data), labels = descriptors(data);
    assert.deepEqual(labels.get('witness').map(run => run.kind), ['terminal']);
    const boxes = plaqueTreeObstacles(current, width);
    assert.equal(attached(boxes, 'witness', 'terminal').length, 1);
    assert.equal(stems(boxes, 'witness').length, 1);
    assert.equal(attached(boxes, 'witness', 'category').length, 0);
    assert.deepEqual(boxes, [
      { x: 125, y: 365, width: 150, height: 110, blocksConnectors: true, connectorAttachment: 'witness:terminal' },
      { x: 194, y: 300, width: 12, height: 130, terminalStemNodeId: 'witness' }
    ]);
  }
});

test('styled trace metrics replace the new base footprint and reserve the exact painted stem once', () => {
  const current = nodes({ id: 'witness', label: 't', silent: true });
  const run = { kind: 'terminal', text: 't₁', indices: [] };
  const labels = new Map([['witness', [run]]]);
  const calls = [];
  const boxes = treeInkObstacles(current, width, undefined, true, labels, value => {
    calls.push(value);
    return { x: -19, y: 63, width: 42, height: 67 };
  });
  assert.deepEqual(calls, [run]);
  assert.deepEqual(attached(boxes, 'witness', 'terminal'), [
    { x: 125, y: 363, width: 150, height: 67, connectorAttachment: 'witness:terminal' }
  ]);
  assert.deepEqual(stems(boxes, 'witness'), [
    { x: 198.5, y: 318.5, width: 3, height: 48, terminalStemNodeId: 'witness' }
  ]);
  assert.equal(attached(boxes, 'witness', 'category').length, 0);
});

test('changing a word-stored trace to identical label-stored notation preserves prior geometry', () => {
  const before = nodes({ id: 'witness', label: 't', word: 't', silent: true });
  const after = nodes({ id: 'witness', label: 't', silent: true });
  assert.deepEqual(plaqueTreeObstacles(after, width), plaqueTreeObstacles(before, width));
  const labels = new Map([['witness', [{ kind: 'terminal', text: 't₁', indices: [] }]]]);
  const measure = () => ({ x: -19, y: 63, width: 42, height: 67 });
  assert.deepEqual(treeInkObstacles(after, width, undefined, true, labels, measure),
    treeInkObstacles(before, width, undefined, true, labels, measure));
});

test('ordinary authored word envelopes retain their exact dimensions, including padded source spelling', () => {
  for (const word of ['Mia', 'children', '  children  ']) {
    const boxes = plaqueTreeObstacles(nodes({ id: 'word', label: word, word }), width);
    const wordWidth = Math.max(150, word.length * 40);
    assert.deepEqual(boxes, [
      { x: 200 - wordWidth / 2, y: 365, width: wordWidth, height: 110, blocksConnectors: true, connectorAttachment: 'word:terminal' },
      { x: 194, y: 300, width: 12, height: 130, terminalStemNodeId: 'word' }
    ]);
  }
});

test('wordless categories and trace-labelled parents have only their painted categories', () => {
  for (const data of [
    { id: 'head', label: 'T', silent: true },
    { id: 'head', label: 'AgrObj⁰', silent: true },
    { id: 'head', label: '', word: '' },
    { id: 'head', label: 't', children: [{ id: 'child', label: 'N', word: 'Mia' }] }
  ]) {
    const current = nodes(data), labels = descriptors(data);
    assert.deepEqual(labels.get('head').map(run => run.kind), ['category']);
    const boxes = plaqueTreeObstacles(current, width);
    assert.equal(attached(boxes, 'head', 'category').length, 1);
    assert.equal(attached(boxes, 'head', 'terminal').length, 0);
    assert.equal(stems(boxes, 'head').length, 0);
  }
});

test('ghost copies retain one terminal, and a wordless ghost category gains no terminal', () => {
  for (const data of [
    { id: 'ghost', label: 'Mia', word: 'Mia', ghost: true },
    { id: 'ghost', label: 't', ghost: true }
  ]) {
    const boxes = plaqueTreeObstacles(nodes(data), width);
    assert.equal(attached(boxes, 'ghost', 'terminal').length, 1);
    assert.equal(stems(boxes, 'ghost').length, 1);
  }
  const boxes = plaqueTreeObstacles(nodes({ id: 'ghost', label: 'NP', ghost: true }), width);
  assert.equal(attached(boxes, 'ghost', 'category').length, 1);
  assert.equal(attached(boxes, 'ghost', 'terminal').length, 0);
  assert.equal(stems(boxes, 'ghost').length, 0);
});

test('visible-node filtering adds no absent or triangulated descendant terminals', () => {
  const current = nodes({ id: 'root', label: 'CP', children: [
    { id: 'collapsed', label: 'DP', children: [{ id: 'hidden', label: '∅', silent: true }] },
    { id: 'future', label: 't', silent: true }
  ] });
  current.find(node => getNodeId(node) === 'collapsed').isTriangulated = true;
  const visible = current.filter(node => !isUnderTriangulation(node) && getNodeId(node) !== 'future');
  const boxes = plaqueTreeObstacles(visible, width);
  assert.equal(attached(boxes, 'collapsed', 'terminal').length, 0);
  assert.equal(boxes.filter(rect => rect.connectorAttachment?.endsWith(':terminal')).length, 0);
  assert.equal(boxes.filter(rect => rect.terminalStemNodeId).length, 0);
});

test('missing styled metrics retain complete new trace protection', () => {
  const current = nodes({ id: 'witness', label: '∅', silent: true });
  const base = plaqueTreeObstacles(current, width, true);
  const labels = descriptors(current[0].data);
  for (const measure of [() => undefined, () => ({ x: 0, y: 0, width: NaN, height: 10 })]) {
    assert.deepEqual(treeInkObstacles(current, width, undefined, true, labels, measure), base);
  }
});
