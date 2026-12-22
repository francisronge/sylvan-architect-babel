import { hierarchy } from 'd3';
import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { createBindingDrawing } from '../components/renderer/bindingDrawing.ts';
import { applyRelationEmphasis } from '../components/renderer/relationInteraction.ts';
import {
  acceptedRelationDrawingKey,
  decorateRelationElement,
  relationLayerKey
} from '../components/renderer/relationOwnership.ts';
import { paintSyntaxTree } from '../components/renderer/syntaxDrawing.ts';
import { createThetaDrawing } from '../components/renderer/thetaDrawing.ts';
import { applyVizIds, getNodeId } from '../replay/displayIdentity.ts';
import { prepareReplay } from '../replay/prepareReplay.ts';
import { bindRelationPlanFrame } from '../replay/relations/geometryBinding.ts';
import { boundOverlayBounds } from '../replay/relations/geometryBounds.ts';
import { planItemRelationRefs } from '../replay/relations/renderPlan.ts';
import { compileRelationRenderPlan } from '../replay/relations/renderPlanCompiler.ts';
import { extractDisplayedSubscriptIndex, extractMovementIndex } from '../replay/replaySurfaceNotation.ts';
import { normalizeParseBundle } from '../server/babelParser/parseNormalization.js';
import { createSvgDom, descendants, select } from './helpers/svgDom.mjs';
import { readFileSync } from 'node:fs';
import * as movementIndices from '../replay/movementIndices.ts';
import { treeLabelRunsForStep } from '../replay/treeLabelRuns.ts';

const { Element, restore } = createSvgDom();
after(restore);

const leaf = (id, word = id) => ({ id, label: 'N', word, children: [] });
const forest = [{ id: 'root', label: 'XP', children: [leaf('alpha'), leaf('beta'), leaf('unrelated')] }];
const stage = relations => ({ statement: 'The occurrences are identified.', stageRecord: 'Identity holds between the authored occurrences.', relations, workspaceForest: structuredClone(forest) });
const relation = (name = 'Identity', values = { index: 'k' }, ids = ['alpha', 'beta']) => ({ relation: name,
  anchors: { occurrences: ids }, ...(values === undefined ? {} : { values }) });
const position = id => ({ x: id === 'alpha' ? 100 : 300, y: 200 });
const identityItems = plan => plan.frames[0].items.filter(item => item.familyId === 'identity.occurrences');

test('public canonical and recovered identity retain the authored coindex through Replay and binding', () => {
  for (const name of ['Identity', 'An unfamiliar identity assertion']) {
    const authored = { derivationStages: [stage([relation(name)])] };
    const before = structuredClone(authored);
    const bundle = normalizeParseBundle(authored, 'xbar', 'alpha beta unrelated', 'grok', true);
    const prepared = prepareReplay({ derivationStages: bundle.analyses[0].derivationStages,
      sentence: 'alpha beta unrelated', includePlayback: true });
    const plan = prepared.relationRenderPlan;
    assert.equal(identityItems(plan).length, 1);
    assert.equal(identityItems(plan)[0].index, 'k');
    const bound = bindRelationPlanFrame(plan, 0, position);
    assert.deepEqual(bound.primitives.filter(mark => mark.type === 'identity-lens'), [{
      type: 'identity-lens', nodeIds: ['alpha', 'beta'], index: 'k', itemIndex: 0
    }]);
    assert.equal(boundOverlayBounds(bound), null, 'inline coindices add no independent camera bounds');
    assert.deepEqual(authored, before);
  }
});

test('identity without authored notation keeps shared allocation and separates independent occurrence sets', () => {
  const first = relation('Identity', undefined);
  delete first.values;
  const second = relation('Identity', undefined, ['beta', 'unrelated']);
  delete second.values;
  const plan = compileRelationRenderPlan([stage([first, second]), stage([first])]);
  assert.deepEqual(identityItems(plan).map(item => item.index), ['i', 'j']);
  assert.equal(plan.frames[1].items.find(item => item.nodeIds?.includes('alpha')).index, 'i');
});

test('conflicting and empty authored identity indices remain neutral instead of receiving a new letter', () => {
  for (const name of ['Identity', 'An unfamiliar identity assertion']) {
    for (const values of [{ index: '' }, { index: [] }, { index: ['k', 'j'] }, { index: 'k', coindex: 'j' }]) {
      const plan = compileRelationRenderPlan([stage([relation(name, values)])]);
      assert.equal(identityItems(plan).length, 0, JSON.stringify({ name, values }));
      assert(plan.frames[0].items.some(item => item.kind === 'fallback'));
      assert.deepEqual(plan.frames[0].items.find(item => item.kind === 'fallback').relationRef.values, values);
    }
  }
});

/** Labels are hand-made, or with `stagedIndices` (node id → chain index) painted
 * by the production syntax painter for a derivation step that stages them. */
function painter(workspace = forest, decorate = null, { stagedIndices } = {}) {
  const root = new Element('g');
  const nodes = new Map(workspace.flatMap(tree => hierarchy(tree).descendants()).map(node => [node.data.id, node]));
  if (stagedIndices) {
    const [canvas] = workspace, tree = hierarchy(canvas);
    applyVizIds(tree);
    tree.descendants().forEach((node, index) => { node.x = index * 100; node.y = node.depth * 180; });
    paintSyntaxTree({ treeData: tree, rootHierarchy: tree, clonedCanvasData: canvas, g: select(root),
      playbackSteps: [], animated: false, activeStepIndex: 0, replayVisibleNodeIdSet: null,
      traceDisplayIndexByNodeId: new Map(Object.entries(stagedIndices)), traceDisplayFrame: null,
      traceDisplayRelationLinks: [], traceDisplayFrameIndex: 0, usesDerivationFrames: true,
      activeDerivationArrowLinks: [], terminalMorphRef: { current: new Map() },
      firstSentenceReplayToken: '', firstSentenceReplayDisplayToken: '', relationRenderPlan: null,
      measureCategoryText: text => [...text].length * 25, currentReplayStep: { replayCanvasData: canvas },
      pendingPhraseFrontingSourceNodeIds: new Set(), hasDerivationFrames: true });
  } else for (const node of nodes.values()) {
    const word = Boolean(node.data.word);
    const label = new Element('text', { class: word ? 'terminal-label' : 'category-label', 'data-default-label': word ? node.data.word : node.data.label,
      [word ? 'data-node-id' : 'data-category-node-id']: node.data.id }, node);
    label.text = word ? node.data.word : node.data.label;
    root.appendChild(label);
  }
  for (const node of nodes.values()) node.__vizId = node.data.id;
  const owners = new Map(), lights = [], decorations = new Map();
  const dependencies = { terminalAmbiguities: new Map(),
    g: select(root), resolveOverlayAnchor: id => nodes.get(id),
    identityTerminalOwners: owners, identityForestLightFamilies: lights,
    decorateRelationElement: decorate ?? ((element, item) => decorations.set(element, item)), relationEmphasisForItem: () => null,
    markIdentityLensOccurrences() {},
    // Each claim here is drawn alone; tests/indexLetters.test.mjs covers shared letters.
    indexLetterPlan: () => ({ draw: 'glyph', label: null, alsoFor: [] })
  };
  const draw = createBindingDrawing(dependencies).drawIdentityLens;
  const theta = (id, index, item, deferred) => {
    const grid = { ...item, kind: 'node-plaque', familyId: 'theta.grid', plaqueStyle: 'theta-grid',
      anchorNodeIds: [id], thetaRoles: [{ nodeId: id, label: 'Theme', index }] };
    const context = { ...dependencies, relationLayerKey, acceptedRelationDrawingKey,
      scheduledAcceptedPfRelations: new Set(), frameItems: [grid],
      svg: select(new Element('svg')), replayPlaqueLayout: new Map([[0, { x: 400, y: 500 }]]),
      queueAcceptedRelationDraw: (_item, _emphasis, callback) => deferred ? deferred.push(callback) : callback() };
    return createThetaDrawing(context).scheduleAcceptedThetaGrid(grid, null);
  };
  return { root, lights, decorations,
    drawTheta: (id, index, item) => theta(id, index, item),
    queueTheta: (id, index, item, deferred) => theta(id, index, item, deferred),
    draw: item => draw({ type: 'identity-lens', nodeIds: item.nodeIds, index: item.index, itemIndex: 0 },
      item, select(root), null) };
}
const marks = root => descendants(root).filter(element => (element.attrs.class || '').split(' ').includes('babel-identity-index'));

test('the production identity painter draws both coindices and Forest light on exact owned occurrences', () => {
  const item = identityItems(compileRelationRenderPlan([stage([relation()])]))[0];
  const paint = painter();
  paint.draw(item);
  assert.deepEqual(marks(paint.root).map(mark => [mark.attrs['data-identity-anchor'], mark.textContent]), [['alpha', 'k'], ['beta', 'k']]);
  assert.deepEqual(paint.lights.map(light => light.occurrencePools), [[['alpha'], ['beta']]]);
  assert.equal(paint.root.children.find(label => label.attrs['data-node-id'] === 'unrelated').textContent, 'unrelated');
  for (const mark of marks(paint.root)) {
    assert.equal(mark.attrs['baseline-shift'], 'sub');
    assert.equal(mark.attrs.transform, undefined, 'the coindex belongs to its label coordinate group');
    assert.deepEqual(planItemRelationRefs(paint.decorations.get(mark)), planItemRelationRefs(item));
  }
});

test('repeated identity claims share exact inline notation while distinct indices keep their own ownership', () => {
  const item = identityItems(compileRelationRenderPlan([stage([relation()])]))[0];
  const paint = painter();
  paint.draw(item);
  paint.draw({ ...item, relationRef: { ...item.relationRef, relationIndex: 1 } });
  assert.equal(marks(paint.root).length, 2);
  assert.equal(planItemRelationRefs(paint.decorations.get(marks(paint.root)[0])).length, 2);
  paint.draw({ ...item, index: 'j', relationRef: { ...item.relationRef, relationIndex: 2 } });
  assert.deepEqual(marks(paint.root).map(mark => mark.textContent), ['k', 'j', 'k', 'j']);
  for (const mark of marks(paint.root).filter(mark => mark.textContent === 'j'))
    assert.deepEqual(planItemRelationRefs(paint.decorations.get(mark)).map(ref => ref.relationIndex), [2]);
});

test('phrase coindices stay on the phrase while lights cover its leaves; a presentation lens adds no index', () => {
  const workspace = [{ id: 'root', label: 'XP', children: [
    { id: 'phrase', label: 'DP', children: [leaf('a', 'first'), leaf('b', 'second')] }, leaf('copy')
  ] }];
  const item = { kind: 'coindex', familyId: 'identity.occurrences', nodeIds: ['phrase', 'copy'], index: 'k',
    relationRef: { stageIndex: 0, relationIndex: 0, relation: 'Identity', anchors: { occurrences: ['phrase', 'copy'] } } };
  const paint = painter(workspace);
  paint.draw(item);
  assert.deepEqual(marks(paint.root).map(mark => mark.attrs['data-identity-anchor']), ['phrase', 'copy']);
  assert.deepEqual(paint.lights[0].occurrencePools, [['a', 'b'], ['copy']]);
  const lens = painter(workspace);
  lens.draw({ ...item, index: '' });
  assert.equal(marks(lens.root).length, 0);
  assert.equal(lens.lights.length, 1);
});

test('the identity painter reuses matching displayed notation and never overwrites a conflicting literal', () => {
  const item = identityItems(compileRelationRenderPlan([stage([relation()])]))[0];
  const workspace = [{ id: 'root', label: 'XP', children: [leaf('alpha', 'alphaₖ'), leaf('beta', 'betaⱼ')] }];
  const paint = painter(workspace);
  paint.draw(item);
  assert.deepEqual(marks(paint.root).map(mark => mark.attrs['data-identity-anchor']), ['beta']);
  assert.equal(paint.root.children.find(label => label.attrs['data-node-id'] === 'alpha').textContent, 'alphaₖ');
  assert.equal(paint.root.children.find(label => label.attrs['data-node-id'] === 'beta').textContent, 'betaⱼk');
});

test('literal numeric and underscore endings receive coindices without changing the authored words', () => {
  const base = identityItems(compileRelationRenderPlan([stage([relation()])]))[0];
  for (const [index, alpha, beta] of [
    ['1', 'occurrences_1', 'occurrences_2'],
    ['1', 'word_{1}', 'word_[1]'],
    ['1', 'word_(1)', 't1'],
    ['k', 'word_k', 'word_{k}']
  ]) {
    const paint = painter([{ id: 'root', label: 'XP', children: [leaf('alpha', alpha), leaf('beta', beta)] }]);
    paint.draw({ ...base, index });
    assert.deepEqual(marks(paint.root).map(mark => [mark.attrs['data-identity-anchor'], mark.textContent]), [['alpha', index], ['beta', index]]);
    for (const [id, authoredWord] of [['alpha', alpha], ['beta', beta]]) {
      const label = paint.root.children.find(label => label.attrs['data-node-id'] === id);
      assert.equal(label.text, authoredWord, 'the authored word remains byte-for-byte intact');
      assert.equal(label.attrs['data-identity-base-label'], authoredWord);
      assert.equal(label.children.length, 1, 'the coindex is a separate visible span');
    }
  }
});

test('the public identity atlas literal words retain two coindices through normalization and production paint', () => {
  const ids = ['occurrences_1', 'occurrences_2'];
  const authored = { derivationStages: [{ ...stage([relation('UnknownFacet:identity.occurrences', { index: '1' }, ids)]),
    workspaceForest: [{ id: 'root_identity.occurrences', label: 'XP', children: ids.map(id => leaf(id)) }] }] };
  const before = structuredClone(authored);
  const bundle = normalizeParseBundle(authored, 'xbar', ids.join(' '), 'grok', true);
  const stages = bundle.analyses[0].derivationStages;
  const plan = prepareReplay({ derivationStages: stages, sentence: ids.join(' '), includePlayback: true }).relationRenderPlan;
  const [item] = identityItems(plan);
  assert.equal(item.claimTier, 2);
  assert.deepEqual(bindRelationPlanFrame(plan, 0, position).primitives, [{
    type: 'identity-lens', nodeIds: ids, index: '1', itemIndex: 0
  }]);
  const paint = painter(stages[0].workspaceForest);
  paint.draw(item);
  assert.deepEqual(marks(paint.root).map(mark => [mark.attrs['data-identity-anchor'], mark.textContent]), ids.map(id => [id, '1']));
  assert.deepEqual(paint.root.children.filter(label => label.attrs.class === 'terminal-label').map(label => label.text), ids);
  assert.deepEqual(authored, before);
});

test('displayed-subscript detection does not change authored movement-index parsing', () => {
  for (const word of ['occurrences_1', 'word_{1}', 'word_[1]', 'word_(1)', 't1']) {
    assert.equal(extractDisplayedSubscriptIndex(word), null);
    assert.equal(extractMovementIndex(word), '1');
  }
  for (const [word, index] of [['alpha₁', '1'], ['alpha₁₂', '12'], ['alphaₖ', 'k'], ['alphaᵢ', 'i']]) {
    assert.equal(extractDisplayedSubscriptIndex(word), index);
    assert.equal(extractMovementIndex(word), index);
  }
});

test('numeric Unicode subscripts remain reusable displayed notation', () => {
  const base = identityItems(compileRelationRenderPlan([stage([relation()])]))[0];
  const paint = painter([{ id: 'root', label: 'XP', children: [leaf('alpha', 'alpha₁'), leaf('beta', 'beta₂')] }]);
  paint.draw({ ...base, index: '1' });
  assert.deepEqual(marks(paint.root).map(mark => [mark.attrs['data-identity-anchor'], mark.textContent]), [['beta', '1']]);
  assert.equal(paint.root.children.find(label => label.attrs['data-node-id'] === 'alpha').textContent, 'alpha₁');
  assert.equal(paint.root.children.find(label => label.attrs['data-node-id'] === 'beta').text, 'beta₂');
});

test('marked identity notation is reused only on its exact label and preserves other claim owners', () => {
  const base = identityItems(compileRelationRenderPlan([stage([relation()])]))[0];
  const paint = painter();
  const owned = (nodeId, index, relationIndex) => ({ ...base, nodeIds: [nodeId], index,
    relationRef: { ...base.relationRef, relationIndex } });
  paint.draw(owned('alpha', '1', 4));
  paint.draw(owned('beta', '2', 5));
  paint.draw(owned('unrelated', '1', 6));
  const earlier = new Map(marks(paint.root).map(mark => [mark.attrs['data-identity-anchor'], mark]));
  paint.draw({ ...base, index: '1' });
  assert.deepEqual(marks(paint.root).map(mark => [mark.attrs['data-identity-anchor'], mark.textContent]), [
    ['alpha', '1'], ['beta', '2'], ['beta', '1'], ['unrelated', '1']
  ]);
  assert.deepEqual(planItemRelationRefs(paint.decorations.get(earlier.get('alpha'))).map(ref => ref.relationIndex), [4, 0]);
  assert.deepEqual(planItemRelationRefs(paint.decorations.get(earlier.get('beta'))).map(ref => ref.relationIndex), [5]);
  assert.deepEqual(planItemRelationRefs(paint.decorations.get(earlier.get('unrelated'))).map(ref => ref.relationIndex), [6]);
});

test('the later production Theta callback preserves identity notation and shares matching index owners', () => {
  const item = identityItems(compileRelationRenderPlan([stage([relation()])]))[0];
  for (const thetaIndex of ['k', 'j']) {
    const paint = painter();
    const alpha = paint.root.children.find(label => label.attrs['data-node-id'] === 'alpha');
    alpha.text = 'alpha₁';
    paint.draw(item);
    const identity = marks(paint.root).find(mark => mark.attrs['data-identity-anchor'] === 'alpha');
    const thetaOwner = { ...item, familyId: 'theta.grid', relationRef: { ...item.relationRef, relationIndex: 2 } };
    paint.drawTheta('alpha', thetaIndex, thetaOwner);
    assert.equal(alpha.text, 'alpha₁', 'movement/base notation is retained');
    assert(alpha.children.includes(identity), 'the identity index remains attached to its exact label');
    assert.deepEqual(alpha.children.map(span => span.textContent), thetaIndex === 'k' ? ['k'] : ['k', 'j']);
    assert.deepEqual(planItemRelationRefs(paint.decorations.get(identity)).map(ref => ref.relationIndex), thetaIndex === 'k' ? [0, 2] : [0]);
    if (thetaIndex === 'j') assert.deepEqual(planItemRelationRefs(paint.decorations.get(alpha.children[1])).map(ref => ref.relationIndex), [2]);
  }
});

test('the production Theta callback keeps the chain index the syntax painter staged, and shows an equal letter once', () => {
  // n4-02-en-multiple-wh-embedded (sol-120-20261026): book₁ with θ index 1 read book₁¹.
  const item = identityItems(compileRelationRenderPlan([stage([relation()])]))[0];
  const thetaOwner = { ...item, familyId: 'theta.grid', relationRef: { ...item.relationRef, relationIndex: 2 } };
  for (const [thetaIndex, spans] of [['k', ['k']], ['1', []]]) {
    const paint = painter(forest, null, { stagedIndices: { alpha: '1' } });
    const alpha = descendants(paint.root).find(label => label.attrs.class === 'terminal-label' && label.attrs['data-node-id'] === 'alpha');
    assert.equal(alpha.attrs['data-staged-label'], 'alpha₁', 'the syntax painter records the staged text');
    paint.drawTheta('alpha', thetaIndex, thetaOwner);
    assert.equal(alpha.text, 'alpha₁', thetaIndex);
    assert.deepEqual(alpha.children.map(span => span.textContent), spans, thetaIndex);
    if (!spans.length) assert.deepEqual(planItemRelationRefs(paint.decorations.get(alpha)).map(ref => ref.relationIndex), [2],
      'the staged subscript carries the theta row');
  }
});

test('the production Theta painter keeps an earlier grid\'s letter when a second grid indexes the same word', () => {
  // workspace-component-lifetime: chapter is Theme i of revise and ends the Content clause k of said.
  const item = identityItems(compileRelationRenderPlan([stage([relation()])]))[0];
  const grid = relationIndex => ({ ...item, familyId: 'theta.grid', relationRef: { ...item.relationRef, relationIndex } });
  const paint = painter(forest, null, { stagedIndices: { alpha: '1' } });
  const alpha = descendants(paint.root).find(label => label.attrs.class === 'terminal-label' && label.attrs['data-node-id'] === 'alpha');
  paint.draw(item);
  paint.drawTheta('alpha', 'i', grid(2));
  paint.drawTheta('alpha', 'm', grid(3));
  paint.drawTheta('alpha', 'i', grid(4));
  assert.equal(alpha.text, 'alpha₁', 'the staged chain index stays');
  assert.deepEqual(alpha.children.map(span => span.textContent), ['k', 'i', 'm'], 'identity, then each grid\'s letter once, in grid order');
  assert.deepEqual(alpha.children.map(span => span.attrs.dy), [undefined, '14', undefined], 'the second theta letter stays on the lowered line');
  assert.deepEqual(planItemRelationRefs(paint.decorations.get(alpha.children[1])).map(ref => ref.relationIndex), [2, 4],
    'a letter two grids share belongs to both');
  assert.deepEqual(planItemRelationRefs(paint.decorations.get(alpha.children[2])).map(ref => ref.relationIndex), [3]);
});

test('the production Theta scheduler defers its index until after inline identity in either authored order', () => {
  const identity = identityItems(compileRelationRenderPlan([stage([relation()])]))[0];
  const theta = { ...identity, familyId: 'theta.grid', relationRef: { ...identity.relationRef, relationIndex: 2 } };
  for (const order of [[theta, identity], [identity, theta]]) {
    const paint = painter(), deferred = [];
    for (const item of order) {
      if (item.familyId === 'theta.grid') paint.queueTheta('alpha', 'k', item, deferred);
      else paint.draw(item);
    }
    const alpha = paint.root.children.find(label => label.attrs['data-node-id'] === 'alpha');
    assert.equal(deferred.length, 1, 'production scheduling queues Theta instead of drawing it inline');
    assert.deepEqual(alpha.children.map(span => span.textContent), ['k']);
    deferred.forEach(draw => draw());
    assert.deepEqual(alpha.children.map(span => span.textContent), ['k']);
    assert.deepEqual(planItemRelationRefs(paint.decorations.get(alpha.children[0])).map(ref => ref.relationIndex), [0, 2]);
  }
});

// Painted opacity as the shared emphasis CSS resolves it on each element.
const painted = element => !element ? 1 : (element.classList.contains('vr-relation-active') ? 1
  : element.classList.contains('vr-relation-quiet') ? 0.3 : Number(element.attrs.opacity ?? 1)) * painted(element.parentNode);

test('a label never dims an identity index that a later Theta claim makes active', () => {
  // Identity coindexes two occurrences with i; a Theta role then reuses alpha's i.
  const item = identityItems(compileRelationRenderPlan([stage([relation('Identity', { index: 'i' })])]))[0];
  const paint = painter(forest, decorateRelationElement);
  paint.draw(item);
  paint.drawTheta('alpha', 'i', { ...item, familyId: 'theta.grid', relationRef: { ...item.relationRef, relationIndex: 1 } });
  const index = paint.root.children.find(label => label.attrs['data-node-id'] === 'alpha').children.find(child => child.textContent === 'i');
  applyRelationEmphasis(paint.root, { stageIndex: 0, relationIndex: 1 }, null);
  assert.equal(painted(index), 1, 'the Theta moment shows its shared index');
  applyRelationEmphasis(paint.root, { stageIndex: 0, relationIndex: 2 }, null);
  assert.equal(painted(index), 0.3, 'another moment dims it once');
});

test('a label kept bright for an active index still dims its quiet sibling index once', () => {
  // Identity(alpha, beta) uses k; a Theta role then adds i on alpha's label.
  const item = identityItems(compileRelationRenderPlan([stage([relation('Identity', { index: 'k' })])]))[0];
  const paint = painter(forest, decorateRelationElement);
  paint.draw(item);
  paint.drawTheta('alpha', 'i', { ...item, familyId: 'theta.grid', relationRef: { ...item.relationRef, relationIndex: 1 } });
  const alpha = paint.root.children.find(label => label.attrs['data-node-id'] === 'alpha');
  applyRelationEmphasis(paint.root, { stageIndex: 0, relationIndex: 1 }, null);
  assert.deepEqual(alpha.children.map(index => [index.textContent, painted(index)]), [['k', 0.3], ['i', 1]]);
  applyRelationEmphasis(paint.root, { stageIndex: 0, relationIndex: 2 }, null);
  assert.deepEqual(alpha.children.map(index => [index.textContent, painted(index)]), [['k', 0.3], ['i', 0.3]]);
});

// A moved phrase carries its chain index once, on the category label of each
// occurrence; the words inside it carry none unless they head a chain of their
// own. A moved head keeps the index on its word. Theta and identity letters stay put.
const fixture = path => JSON.parse(readFileSync(new URL(`../fixtures/${path}`, import.meta.url), 'utf8'));
const prepare = ({ sentence, inputTokens, derivationStages }) =>
  prepareReplay({ sentence, inputTokens, derivationStages, includePlayback: true });
const finalLabels = prepared => {
  const index = prepared.playbackSteps.length - 1, step = prepared.playbackSteps[index];
  const runs = treeLabelRunsForStep(prepared, index, undefined, { includeRelationIndices: true });
  const tree = hierarchy(step.replayCanvasData);
  applyVizIds(tree);
  const node = id => tree.descendants().find(candidate => getNodeId(candidate) === id);
  const text = (id, kind) => runs.get(id)?.find(run => run.kind === kind)?.text;
  const letters = id => runs.get(id)?.find(run => run.kind === 'terminal')?.indices.map(run => run.text) ?? [];
  const wordsUnder = id => node(id).leaves().map(getNodeId).map(nodeId => text(nodeId, 'terminal')).filter(Boolean);
  return { step, index, node, text, letters, wordsUnder };
};
const CHAIN_DIGIT = /[₀-₉]/;

test('a moved CP shows its index on its label and its trace, not on each of its words', () => {
  // Lena vermutet, dass der neue Nachbar den alten Wagen reparieren wird: the
  // embedded CP extraposes. Before, every word of it read dass₁ der₁ neue₁ …
  const labels = finalLabels(prepare(fixture('movement/clause-context.json').cases[2]));
  assert.equal(labels.text('embeddedCP', 'category'), 'CP₁');
  assert.equal(labels.text('contentTrace', 'category'), 'CP trace₁');
  const words = labels.wordsUnder('embeddedCP');
  assert.deepEqual(words, ['dass', 'der', 'neue', 'Nachbar', 'den', 'alten', 'Wagen', 'reparieren', 'wird']);
  assert(words.every(word => !CHAIN_DIGIT.test(word)));
  // The theta letters each word already had stay where they were.
  assert.deepEqual(labels.letters('neighborN::__leaf'), ['i']);
  assert.deepEqual(labels.letters('carN::__leaf'), ['j']);
  assert.deepEqual(labels.letters('lenaN::__leaf'), ['k']);
});

test('a moved head keeps its index on its word, and a phrase copy shows its index once', () => {
  // What did Mia see? The wh-phrase indexes both DP labels; did keeps its own.
  const labels = finalLabels(prepare(fixture('normalized/what-did-mia-see.xbar.json').analyses[0]));
  assert.equal(labels.text('did_high', 'terminal'), 'did₂');
  assert.equal(labels.text('c_question', 'category'), 'C');
  assert.equal(labels.text('dp_what_high', 'category'), 'DP₁');
  assert.equal(labels.text('what_high', 'terminal'), 'What');
  assert.equal(labels.text('dp_what_low', 'category'), 'DP₁');
  // The trace witness lies inside the lower copy whose label already shows ₁.
  assert.equal(labels.text('what_low', 'category'), 'what');
});

test('a phrase inside a moved phrase keeps the index of its own chain', () => {
  // The woman whose car was stolen: [D₂ the woman [whose car]₁ … D[trace]₁ …].
  const labels = finalLabels(prepare(fixture('replay-regressions/later-occupant-intermediate-landing.json')));
  assert.equal(labels.text('womanDP', 'category'), 'D₂');
  assert.equal(labels.text('carDP', 'category'), 'D₁');
  assert.equal(labels.text('carSubjectTrace', 'category'), 'D[trace]₁');
  const words = labels.wordsUnder('womanDP');
  assert(words.includes('whose') && words.includes('stolen'));
  assert(words.every(word => !CHAIN_DIGIT.test(word)), words.join(' '));
  const car = labels.node('carDP').leaves().map(getNodeId).find(id => labels.text(id, 'terminal') === 'car');
  assert.deepEqual(labels.letters(car), ['i']);
});

test('the painter draws the same category and word texts as the label runs', () => {
  const prepared = prepare(fixture('movement/clause-context.json').cases[2]);
  const { step, index, text } = finalLabels(prepared);
  const frame = prepared.replayDerivationFrames[step.replayFrameIndex];
  const chain = movementIndices.buildResolvedLinkChainIndices(frame.workspaceForest, step.replayRelationLinks,
    step.replayFrameIndex, prepared.movementChainIndexCatalogue);
  const canvas = step.replayCanvasData, tree = hierarchy(canvas), root = new Element('g');
  applyVizIds(tree);
  tree.descendants().forEach((node, order) => { node.x = order * 100; node.y = node.depth * 180; });
  paintSyntaxTree({ treeData: tree, rootHierarchy: tree, clonedCanvasData: canvas, g: select(root),
    playbackSteps: [], animated: false, activeStepIndex: index, replayVisibleNodeIdSet: null,
    traceDisplayIndexByNodeId: chain.terminals, phraseChainIndexByNodeId: chain.phrases, traceDisplayFrame: frame,
    traceDisplayRelationLinks: step.replayRelationLinks, traceDisplayFrameIndex: step.replayFrameIndex,
    usesDerivationFrames: true, activeDerivationArrowLinks: [], terminalMorphRef: { current: new Map() },
    firstSentenceReplayToken: '', firstSentenceReplayDisplayToken: '', relationRenderPlan: null,
    measureCategoryText: value => [...value].length * 25, currentReplayStep: step,
    pendingPhraseFrontingSourceNodeIds: new Set(), hasDerivationFrames: true });
  const painted = (kind, id) => descendants(root).find(element => element.attrs.class === `${kind}-label`
    && element.attrs[kind === 'category' ? 'data-category-node-id' : 'data-node-id'] === id);
  const content = element => element.children.length ? element.children.map(child => child.text).join('') : element.text;
  for (const id of ['embeddedCP', 'contentTrace', 'embeddedC'])
    assert.equal(content(painted('category', id)), text(id, 'category'), id);
  for (const id of ['embeddedC::__leaf', 'neighborD::__leaf', 'embeddedI::__leaf', 'carN::__leaf'])
    assert.equal(content(painted('terminal', id)), text(id, 'terminal'), id);
  assert.equal(content(painted('category', 'embeddedCP')), 'CP₁');
});
