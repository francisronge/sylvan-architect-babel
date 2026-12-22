import * as d3 from 'd3';
import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { paintSyntaxTree } from '../components/renderer/syntaxDrawing.ts';
import { applyVizIds } from '../replay/displayIdentity.ts';
import { createSvgDom, select, descendants } from './helpers/svgDom.mjs';
import { readFileSync } from 'node:fs';
import { hasTreeGapNotation, rescaleOverlayMarkers as refineZoom } from '../components/renderer/treeNotation.ts';
import { bindRelationPlanFrame } from '../replay/relations/geometryBinding.ts';
import { compileRelationRenderPlan } from '../replay/relations/renderPlanCompiler.ts';
import { isOwnNodeNotation } from '../replay/replaySurfaceNotation.ts';
import { layoutVisualFrames, prepareVisualRecord, VIEWPORTS } from './helpers/visualFrames.mjs';
import { createPlaqueDrawing } from '../components/renderer/plaqueDrawing.ts';
import { decorateRelationElement as decorate } from '../components/renderer/relationOwnership.ts';
import { refineRelationGeometry } from '../components/renderer/relationRefinements.ts';
import { TRAJECTORY_ROUTES } from '../replay/rendererMetrics.ts';

const { Element, restore } = createSvgDom();
after(restore);

function render(label, x = 400) {
  const canvas = { id: 'root', label: 'XP', children: [{ id: 'child', label }] };
  const tree = d3.hierarchy(canvas);
  applyVizIds(tree);
  tree.x = 0; tree.y = 0;
  tree.children[0].x = x; tree.children[0].y = 180;
  const root = new Element('g');
  paintSyntaxTree({
    treeData: tree, rootHierarchy: tree, clonedCanvasData: canvas, g: select(root),
    playbackSteps: [], animated: false, activeStepIndex: 0, replayVisibleNodeIdSet: null,
    traceDisplayIndexByNodeId: new Map(), traceDisplayFrame: null,
    traceDisplayRelationLinks: [], traceDisplayFrameIndex: 0, usesDerivationFrames: false,
    activeDerivationArrowLinks: [], terminalMorphRef: { current: new Map() },
    firstSentenceReplayToken: '', firstSentenceReplayDisplayToken: '',
    relationRenderPlan: null,
    measureCategoryText: text => [...text].length * 25, currentReplayStep: null,
    pendingPhraseFrontingSourceNodeIds: new Set(), getReplayTokenIndex: () => undefined,
    hasDerivationFrames: false
  });
  return { root, tree };
}

const labels = ['I', 'I[finite, present, perfect, third-person singular]', 'I[' + 'long feature, '.repeat(12) + ']'];

test('wrapped categories preserve the original downward branch instead of moving its endpoint upward', () => {
  const native = d3.linkVertical().x(d => d.x).y(d => d.y);
  for (const label of labels) for (const x of [-400, 400]) {
    const { root, tree } = render(label, x);
    const paths = select(root).selectAll('.branch').nodes();
    assert.equal(paths.length, 1);
    assert.equal(paths[0].getAttribute('d'), native(tree.links()[0]), label);
  }
});

test('multiline category labels retain a local readability halo without masking incoming branches', () => {
  const { root } = render(labels.at(-1));
  const branch = select(root).select('.branch').node();
  assert.equal(branch.getAttribute('mask'), null);
  assert.equal(branch.style.getPropertyValue('mask'), '');
  const category = select(root).selectAll('.category-label').nodes().find(label =>
    label.getAttribute('data-category-node-id') === 'child');
  assert(category.children.length > 1, 'the fixture must wrap onto several lines');
  assert.equal(category.style.getPropertyValue('paint-order'), 'stroke');
  assert.equal(category.style.getPropertyValue('stroke'), '#020806');
  assert.equal(category.style.getPropertyValue('stroke-width'), '10px');
});

/* Babel adds nothing to the model's notation (Francis, PR #322). The Tier-2 gap
 * label shows the label the model wrote for a gap; when that is the node's own
 * label or word, the tree already shows it. The tree may paint the label with a
 * chain index run (the node label "NP (tᵢ)" painted as "NP (tᵢ)ᵢ"); main compared
 * that painted string and drew a second "NP (tᵢ)" beside the node. */

const fixture = name => JSON.parse(readFileSync(new URL(`../fixtures/replay-regressions/${name}`, import.meta.url), 'utf8'));
const drawnGapBadges = (record, steps) => layoutVisualFrames(prepareVisualRecord(record), [VIEWPORTS[0]], { steps })
  .flatMap(frame => frame.marks.filter(mark => mark.type === 'text-badge' && mark.badgeStyle === 'gap-notation'
    && !mark.reuseExistingNotation).map(mark => `${frame.frame}:${mark.nodeId} ${mark.text}`));

test('a gap label that is the node\'s own indexed label is not drawn again beside it', () => {
  assert.deepEqual(drawnGapBadges(fixture('independent-clause-and-realization.json'), [20, 36, 53]), []);
  const continuity = fixture('workspace-historical-continuity.json').cases[3];
  assert.deepEqual(drawnGapBadges(continuity, [26, 40, 67]), []);
});

const paintedLabel = (painted, data, kind = 'category') => {
  const root = new Element('g');
  const label = new Element('text', { class: `${kind}-label`, [kind === 'category' ? 'data-category-node-id' : 'data-node-id']: 'low' },
    { data: { id: 'low', ...data } });
  label.text = painted;
  root.children.push(label);
  return select(root);
};

test('the painter reads the node\'s authored label, not the label with the index runs it appends', () => {
  assert.equal(hasTreeGapNotation(paintedLabel('NP (tᵢ)ᵢ', { label: 'NP (tᵢ)' }), 'low', 'NP (tᵢ)'), true);
  assert.equal(hasTreeGapNotation(paintedLabel('V⁰ (t)ᵢ', { label: 'V⁰ (t)' }), 'low', 'V⁰ (t)'), true);
  assert.equal(hasTreeGapNotation(paintedLabel('NP (tᵢ)ᵢ', { label: 'NP (tᵢ)' }), 'other', 'NP (tᵢ)'), false,
    'another node\'s label never absorbs the badge');
});

test('control: a gap label the model wrote apart from the node\'s label is still drawn', () => {
  const stage = (workspaceForest, relations = []) => ({ statement: '', stageRecord: '', workspaceForest, relations });
  const low = { id: 'low', label: 'NP', lineageId: 'chain' };
  const verb = { id: 'verb', label: 'V', word: 'wrote' };
  const plan = compileRelationRenderPlan([
    stage([{ id: 'vp', label: 'VP', children: [low, verb] }]),
    stage([{ id: 'cp', label: 'CP', children: [
      { id: 'high', label: 'NP[Op]', lineageId: 'chain' },
      { id: 'vp', label: 'VP', children: [{ ...low, label: 'NP (tᵢ)', silent: true }, verb] }
    ] }], [{ relation: 'relative-operator movement', anchors: { landingOccurrence: 'high', trace: 'low' },
      priorAnchors: { source: 'low' }, values: { label: 'e', index: 'i' } }])
  ]);
  const tree = paintedLabel('NP (tᵢ)ᵢ', { label: 'NP (tᵢ)' });
  const bound = bindRelationPlanFrame(plan, 1, () => ({ x: 0, y: 0 }), {
    hasExistingGapNotation: (id, text) => hasTreeGapNotation(tree, id, text)
  });
  const badges = bound.primitives.filter(primitive => primitive.type === 'text-badge' && primitive.badgeStyle === 'gap-notation');
  assert.deepEqual(badges.map(badge => [badge.nodeId, badge.text, badge.reuseExistingNotation]), [['low', 'e', undefined]]);
});

/* Sol, reviewing ecf4c9e: the tree paints only one of a leaf's label and word
 * unless Replay expands it into a category above its word. For {label: "t",
 * word: "t_i"} only "t_i" is painted, so a model-written gap label "t" is new
 * text and must be drawn. */
test('only the authored text the tree paints counts as the node\'s own', () => {
  const traceWord = { label: 't', word: 't_i' };
  assert.equal(isOwnNodeNotation(traceWord, 't'), false, 'a trace-like label above a word is not painted');
  assert.equal(isOwnNodeNotation(traceWord, 't_i'), true);
  assert.equal(hasTreeGapNotation(paintedLabel('t_i', traceWord, 'terminal'), 'low', 't'), false);
  assert.equal(hasTreeGapNotation(paintedLabel('t_i', traceWord, 'terminal'), 'low', 't_i'), true);
  // An expanded preterminal paints its category and its word.
  const preterminal = { label: 'V⁰', word: 't' };
  assert.equal(isOwnNodeNotation(preterminal, 'V⁰'), true);
  assert.equal(isOwnNodeNotation(preterminal, 't'), true);
  const expanded = { id: 'low', ...preterminal, children: [{ id: 'low::__leaf', label: 't', word: 't', replayOrigin: { kind: 'word', ownerId: 'low' } }] };
  assert.equal(isOwnNodeNotation(expanded, 'V⁰'), true, 'Replay\'s display word does not hide the category\'s word');
  assert.equal(isOwnNodeNotation(expanded, 't'), true);
  // A phrase paints its category label, never a word field.
  assert.equal(isOwnNodeNotation({ label: 'NP', word: 'x', children: [{ id: 'n', label: 'N', word: 'x' }] }, 'x'), false);
});

const hasClass = (node, name) => node.classList.contains(name);
const { drawTextBadge } = createPlaqueDrawing({});
const setup = () => {
  const workspaceForest = [{ id: 'root', label: 'XP', children: [
    { id: 'a', label: 'N', word: 'alpha' }, { id: 'a-other', label: 'N', word: 'beta' }
  ] }];
  const relations = ['blocked', 'licensed'].map((outcome, index) => ({ relation: 'Independent local condition',
    anchors: { 'judged.anchor': index ? 'a-other' : 'a' }, values: { outcome } }));
  const plan = compileRelationRenderPlan([{ statement: 'State', stageRecord: '', relations, workspaceForest }]);
  const positions = { a: { x: 100, y: 200 }, 'a-other': { x: 800, y: 400 } };
  const bound = bindRelationPlanFrame(plan, 0, id => positions[id]);
  assert.deepEqual(bound.failed, []);
  const root = new Element('g');
  const marks = bound.primitives.filter(primitive => primitive.type === 'text-badge' && primitive.badgeStyle === 'local-judgment');
  assert.equal(marks.length, 2);
  const hosts = marks.map(primitive => {
    const host = new Element('g'); root.appendChild(host);
    decorate(host, plan.frames[0].items[primitive.itemIndex], 'active');
    drawTextBadge(primitive, plan.frames[0].items[primitive.itemIndex], select(host), 'active');
    return host;
  });
  return { root, marks, hosts };
};

test('local judgments execute native cross and check paint at their exact owned badge anchors', () => {
  const { marks, hosts } = setup();
  for (const [index, host] of hosts.entries()) {
    const primitive = marks[index];
    const marker = host.children[0];
    assert.equal(marker.attrs['data-judgment-anchor'], primitive.nodeId);
    assert.equal(marker.attrs['data-judgment-outcome'], primitive.outcome);
    assert.equal(marker.attrs.transform, `translate(${primitive.x},${primitive.y})`);
    assert.equal(host.attrs['data-vr-owner-refs'], `0:${index}`);
    assert.equal(host.attrs['data-vr-emphasis'], 'active');
    assert.equal(descendants(host).some(node => node.tag === 'text'), false, 'native marks have no font glyph');
    assert.equal(descendants(host).some(node => hasClass(node, 'vr-overlay-marker')), false, 'native mark stays in tree coordinates');
  }
  const cross = hosts[0].children[0].children;
  assert.equal(cross.length, 4);
  assert.deepEqual(cross.filter(node => hasClass(node, 'babel-domain-locality-x')).map(node => node.attrs), [
    { class: 'babel-domain-locality-x', x1: '-17', y1: '-17', x2: '17', y2: '17' },
    { class: 'babel-domain-locality-x', x1: '17', y1: '-17', x2: '-17', y2: '17' }
  ]);
  assert.equal(cross.filter(node => hasClass(node, 'babel-domain-locality-x-shadow')).length, 2);
  assert.deepEqual(hosts[1].children[0].children.map(node => node.attrs), [
    { class: 'babel-domain-locality-check-shadow', d: 'M -13.0 0.0 L -3.6 9.4 L 13.0 -13.0' },
    { class: 'babel-domain-locality-check', d: 'M -13.0 0.0 L -3.6 9.4 L 13.0 -13.0' }
  ]);
});

test('native judgment marks keep their local geometry and owner spacing through production zoom refinement', () => {
  const { root, marks, hosts } = setup();
  const snapshot = () => hosts.map(host => descendants(host).map(node => ({ tag: node.tag, attrs: { ...node.attrs } })));
  const before = snapshot();
  for (const k of [0.25, 0.5, 1, 3]) {
    root.setAttribute('transform', `translate(91,37) scale(${k})`);
    refineZoom(select(root), k);
    assert.deepEqual(snapshot(), before);
    assert.equal(hosts[0].attrs['data-vr-owner-refs'], '0:0');
    assert.equal(hosts[1].attrs['data-vr-owner-refs'], '0:1');
    const screenAnchor = { x: 91 + marks[0].x * k, y: 37 + marks[0].y * k };
    const screenEndpoint = { x: 91 + (marks[0].x - 17) * k, y: 37 + (marks[0].y - 17) * k };
    assert.equal((screenEndpoint.x - screenAnchor.x) / k, -17);
    assert.equal((screenEndpoint.y - screenAnchor.y) / k, -17);
  }
});

test('case and agreement lines thin out with a tiny tree and keep their thickness on a readable one', () => {
  const root = new Element('g');
  const layer = select(root).append('g').attr('class', 'babel-agreement-case-relation-layer').node();
  const scaleAt = zoom => {
    refineZoom(select(root), zoom);
    return Number(layer.style.getPropertyValue('--line-scale'));
  };
  assert.equal(scaleAt(1), 1);
  assert.equal(scaleAt(2), 1, 'zooming in never thickens a line');
  const phone = scaleAt(0.075);
  assert.ok(phone > 0 && phone < 0.25, 'a full-thickness arrow would cover the labels of a tree fitted to a phone');
  assert.ok(Math.abs(scaleAt(0.15) - 2 * phone) < 1e-9, 'a line shrinks in step with the tree');
});

// Remnant and smuggling paths run along numbered lanes under the tree. Head,
// phrasal and roll-up paths take no lane, so however many precede them in the
// frame, the first lane-taking path keeps the first lane and the next the second.

const rect = (x, y) => ({ left: x, top: y, right: x + 40, bottom: y + 30, width: 40, height: 30 });

function paintedLanes(kinds) {
  const root = new Element('g');
  const g = d3.select(root);
  const treeData = d3.hierarchy({ id: 'cp', label: 'CP', children: [
    { id: 'dp', label: 'DP', children: [{ id: 'w', label: 'w', word: 'w' }] }
  ] });
  treeData.each(node => { node.__vizId = node.data.id; });
  const byId = new Map(treeData.descendants().map(node => [node.data.id, node]));
  for (const [id, y] of [['cp', 0], ['dp', 100]]) {
    const label = g.append('text').attr('class', 'category-label').attr('data-category-node-id', id).datum(byId.get(id)).node();
    label.rect = rect(100, y);
  }
  g.append('text').attr('class', 'terminal-label').attr('data-node-id', 'w').datum(byId.get('w')).node().rect = rect(100, 200);
  const paths = kinds.map(kind => {
    const path = g.append('g').append('path')
      .attr('class', `babel-trajectory-path vr-trajectory vr-trajectory-${kind}`)
      .attr('data-trajectory-kind', kind).attr('d', 'M 0 0 L 0 0').node();
    if (kind === 'remnant' || kind === 'smuggling') {
      d3.select(path).attr('data-trajectory-from', 'dp').attr('data-trajectory-to', 'cp');
    }
    path.rect = { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
    return { kind, path };
  });
  refineRelationGeometry({
    treeData, g, svg: d3.select(new Element('svg')), relationRenderPlan: null, activeDerivationFrameIndex: 0,
    replayPlaqueLayout: new Map(), visibleNodes: treeData.descendants(), measureCategoryText: () => 20,
    deferredAcceptedRelationDraws: [], playedRelationIndices: null, updateScreenStableText() {},
    measureGraphicsElementsInTreeSpace: () => null, deferredTreeMatrix: () => root.getScreenCTM()
  });
  return paths.filter(({ kind }) => kind === 'remnant' || kind === 'smuggling')
    .map(({ path }) => Number(path.getAttribute('d').split(' L ')[1].split(' ')[1]));
}

const treeBottom = 230;
const lane = ordinal => treeBottom + TRAJECTORY_ROUTES.orthogonalLaneSpacing * (1 + ordinal);

test('head, phrasal and roll-up paths before a remnant leave it the first lane', () => {
  assert.deepEqual(paintedLanes(['remnant']), [lane(0)], 'a lone remnant takes the first lane');
  assert.deepEqual(paintedLanes(['head', 'phrasal', 'roll-up', 'remnant']), [lane(0)]);
});

test('two lane-taking paths after other movement take the first and second lanes', () => {
  assert.deepEqual(paintedLanes(['head', 'remnant', 'phrasal', 'smuggling']), [lane(0), lane(1)]);
});
