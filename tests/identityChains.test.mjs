import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { prepareReplay } from '../replay/prepareReplay.ts';
import { buildResolvedLinkChainIndices, buildMovementChainIndexCatalogue } from '../replay/movementIndices.ts';
import {
  formatIndexedSurfaceForDisplayValue,
  formatTraceSurfaceForDisplayValue
} from '../replay/replaySurfaceNotation.ts';
import { operatorBindingIndexPoint } from '../replay/relations/markGeometry.ts';
import { compileRelationRenderPlan } from '../replay/relations/renderPlanCompiler.ts';
import { createIdentityForestLight } from '../components/renderer/identityLighting.ts';
import { identityLightSites, identityLightTargets, mergeIdentityOwners } from '../components/identityForestLight.ts';
import { rethrowViewError } from '../components/viewErrorHandling.ts';

// An identity family lights every occurrence its relation anchors from one
// lineage. Membership is structural: a field whose name the chain wording does
// not cover still names an occurrence of the same chain.
const fixture = name => JSON.parse(readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'utf8'));
const families = (record, stageIndex, relationIndex) => prepareReplay({ ...structuredClone(record) })
  .relationRenderPlan.frames[stageIndex].items
  .filter(item => item.familyId === 'identity.occurrences' && item.kind === 'coindex'
    && item.relationRef.stageIndex === stageIndex && item.relationRef.relationIndex === relationIndex)
  .map(item => [...item.nodeIds].sort());

test('topicalization lights the pronounced topic with both traces of its chain', () => {
  // Stage 5 anchors 太郎 as `topic` and its two traces as `subjectPosition` and
  // `thetaPosition`; all three share the lineage a-taro-chain.
  const record = fixture('replay-regressions/kept-id-landing.json');
  assert.deepEqual(families(record, 4, 0), [['a-subject-trace', 'a-taro-np', 'a-topic-trace']]);
});

test('an across-the-board chain is one family over its shared landing, edge copies and thematic copies', () => {
  const record = fixture('replay-regressions/unrecognized-movement.json').cases[4];
  assert.deepEqual(families(record, 7, 0),
    [['object-buy', 'object-buy-edge', 'object-final', 'object-sell', 'object-sell-edge']]);
});

test('a family never takes in an occurrence nested in one of its members or another lineage', () => {
  const leaf = (id, label, word, extra = {}) => ({ id, label, children: [], ...(word === null ? { silent: true } : { word }), ...extra });
  const node = (id, label, children, extra = {}) => ({ id, label, children, ...extra });
  const stage = {
    statement: 'Front the phrase.', stageRecord: 'The fronted phrase and its trace.',
    relations: [{ relation: 'subject licensing', anchors: {
      chainHead: 'high', chainFoot: 'low', container: 'inner', other: 'name' } }],
    workspaceForest: [node('tp', 'TP', [
      node('high', 'DP', [node('inner', 'DP', [leaf('d', 'D', 'it')], { lineageId: 'x' })], { lineageId: 'x' }),
      node('tbar', "T'", [leaf('t', 'T', null), node('vp', 'VP', [
        leaf('low', 'DP', null, { lineageId: 'x' }), leaf('name', 'V', 'fell', { lineageId: 'y' })])])])]
  };
  assert.deepEqual(families({ sentence: 'it fell', derivationStages: [stage] }, 0, 0), [['high', 'low']]);
});

// Codex review of #362: completion must leave one claim per chain and keep
// every field the merged families read.
const chainStage = anchors => ({
  statement: 'Raise the phrase.', stageRecord: 'One chain of three occurrences.',
  relations: [{ relation: 'subject licensing', anchors }],
  workspaceForest: [{ id: 'tp', label: 'TP', children: [
    { id: 'a', label: 'DP', lineageId: 'x', children: [{ id: 'd', label: 'D', word: 'it', children: [] }] },
    { id: 'tbar', label: "T'", children: [{ id: 't', label: 'T', silent: true, children: [] },
      { id: 'vp', label: 'VP', children: [{ id: 'b', label: 'DP', silent: true, lineageId: 'x', children: [] },
        { id: 'v', label: 'V', word: 'fell', children: [{ id: 'c', label: 'DP', silent: true, lineageId: 'x', children: [] }] }] }] }] }]
});
const planItems = stage => prepareReplay({ sentence: 'it fell', derivationStages: [stage] }).relationRenderPlan.frames[0].items
  .filter(item => item.relationRef.stageIndex === 0 && item.relationRef.relationIndex === 0);

test('a recognized occurrences field completed by another field is one family, not a partial and a whole', () => {
  const items = planItems(chainStage({ occurrences: ['a', 'b'], topic: 'c' }));
  assert.deepEqual(items.filter(item => item.familyId === 'identity.occurrences' && item.kind === 'coindex')
    .map(item => [...item.nodeIds].sort()), [['a', 'b', 'c']]);
});

test('families merged into one claim leave none of their fields to a neutral mark', () => {
  const items = planItems(chainStage({ nominalChain: ['a', 'b', 'c'], unpronouncedOccurrences: ['a', 'b'] }));
  assert.deepEqual(items.filter(item => item.familyId === 'identity.occurrences' && item.kind === 'coindex')
    .map(item => [...item.nodeIds].sort()), [['a', 'b', 'c']]);
  assert.deepEqual(items.filter(item => item.kind === 'fallback').map(item => item.relationRef.relation), []);
});

test('merging families never makes movement recognition depend on field order', () => {
  // Codex review of #362: two families completing to the same chain used to
  // keep only the first one's recognized members, so one field order drew a
  // movement path the other did not. Each family qualifies as the separate claim
  // it was: one names both ends of the hop, the other one end beside an older
  // copy (#357, approved by Francis on 2 Nov), so both orders draw the hop.
  const base = JSON.parse(readFileSync(new URL('../fixtures/movement/holdout-transitions.json', import.meta.url), 'utf8'))
    .find(item => item.id === 'successive-trace');
  const paths = anchors => {
    const record = structuredClone(base.record ?? base), stages = record.derivationStages, last = stages.length - 1;
    stages[last] = { ...stages[last], relations: [{ relation: 'subject licensing', anchors }] };
    return prepareReplay(record).relationRenderPlan.frames[last].items
      .filter(item => item.relationRef.stageIndex === last && item.kind === 'trajectory').length;
  };
  assert.equal(paths({ nominalChain: ['wh', 'tEdge'], lowerChain: ['tEdge', 'tObject'] }), 1);
  assert.equal(paths({ lowerChain: ['tEdge', 'tObject'], nominalChain: ['wh', 'tEdge'] }), 1);
});

const occurrence = (id, word = 'word') => ({ id, label: 'DP', word });
// Each occurrence is a DP over its word, so a phrasal chain's index stands on
// the DP label; the numbering below is the same wherever it is shown.
const buildResolvedLinkTraceIndexMap = (...args) => {
  const { terminals, phrases } = buildResolvedLinkChainIndices(...args);
  return new Map([...terminals, ...phrases]);
};
const movement = (sourceNodeId, targetNodeId, stepIndex = 0, extra = {}) => ({
  relation: 'Internal Merge', sourceNodeId, targetNodeId,
  witnessNodeId: sourceNodeId, renderFamily: 'trajectory',
  trajectoryKind: 'phrasal', stepIndex, ...extra
});

test('separate movement chains have distinct indices at both ends, regardless of relation positions', () => {
  const forest = ['john-low', 'john-high', 'wh-low', 'wh-high', 'unrelated']
    .map(id => occurrence(id, 'John'));
  const links = [
    movement('john-low', 'john-high', 1, { relationIndex: '7' }),
    { relation: 'Agree', sourceNodeId: 'john-high', targetNodeId: 'unrelated', relationIndex: '8' },
    movement('wh-low', 'wh-high', 2, { relationIndex: '19' })
  ];
  const original = structuredClone({ forest, links });
  const map = buildResolvedLinkTraceIndexMap(forest, links, 2);
  assert.deepEqual([...map], [['john-low', '1'], ['john-high', '1'], ['wh-low', '2'], ['wh-high', '2']]);
  assert.equal(buildResolvedLinkChainIndices(forest, links, 2).terminals.size, 0, 'the words carry no phrasal index');
  const renumbered = links.map(link => ({ ...link, relationIndex: '99' }));
  assert.deepEqual(buildResolvedLinkTraceIndexMap(forest, renumbered, 2), map);
  assert.deepEqual({ forest, links }, original);
});

test('complete chain membership keeps indices stable through successive movement and scrubbing', () => {
  const forest = ['base', 'middle', 'high', 'other-low', 'other-high'].map(id => occurrence(id));
  const first = movement('base', 'middle', 1);
  const other = movement('other-low', 'other-high', 2);
  const last = movement('middle', 'high', 3);
  const catalogue = { forest, links: [first, other, last] };
  for (const activeStep of [1, 2, 3, 2, 1]) {
    const played = catalogue.links.filter(link => link.stepIndex <= activeStep);
    const map = buildResolvedLinkTraceIndexMap(forest, played, activeStep, catalogue);
    assert.equal(map.get('base'), '1');
    assert.equal(map.get('middle'), '1');
    assert.equal(map.get('other-low'), activeStep >= 2 ? '2' : undefined);
    assert.equal(map.get('high'), activeStep >= 3 ? '1' : undefined);
  }
});

test('a movement chain keeps its number when its drawing tier changes', () => {
  const forest = ['lower', 'upper'].map(id => occurrence(id));
  const exact = movement('lower', 'upper', 0, { relation: 'wh-movement' });
  const fallback = { ...exact, authoredRelationKey: '0:0', anchors: [
    { role: 'source', nodeId: 'lower' }, { role: 'landing', nodeId: 'upper' },
    { role: 'traceWitness', nodeId: 'lower' }
  ], renderFamily: 'authored-anchor-link' };
  delete fallback.trajectoryKind;
  assert.deepEqual(
    buildResolvedLinkTraceIndexMap(forest, [fallback], 0),
    buildResolvedLinkTraceIndexMap(forest, [exact], 0)
  );
});

test('numeric authored indices take precedence and generated indices avoid their collisions', () => {
  const forest = [occurrence('a-low', 't_4'), occurrence('a-high'),
    occurrence('b-low'), occurrence('b-high'), occurrence('unrelated', 'word₁')];
  const links = [movement('b-low', 'b-high', 0), movement('a-low', 'a-high', 1)];
  const map = buildResolvedLinkTraceIndexMap(forest, links, 1);
  assert.equal(map.get('a-low'), '4');
  assert.equal(map.get('a-high'), '4');
  assert.equal(map.get('b-low'), '2');
  assert.equal(map.get('b-high'), '2');
  assert.equal(formatIndexedSurfaceForDisplayValue('John₄', '2'), 'John₄');
  assert.equal(formatTraceSurfaceForDisplayValue('t_4', '2'), 't_4');
});

test('conflicting authored chain indices are preserved without synthesizing a resolution', () => {
  const forest = [occurrence('low', 'word₁'), occurrence('middle'), occurrence('high', 'word₂')];
  const original = structuredClone(forest);
  const map = buildResolvedLinkTraceIndexMap(forest, [movement('low', 'middle'), movement('middle', 'high')], 0);
  assert.equal(map.size, 0);
  assert.deepEqual(forest, original);
});

test('shared spelling and lineage alone do not establish a movement chain', () => {
  const forest = [occurrence('left'), occurrence('right')].map(node => ({ ...node, lineageId: 'same' }));
  const link = { relation: 'uninterpreted claim', sourceNodeId: 'left', targetNodeId: 'right',
    renderFamily: 'authored-anchor-link', authoredRelationKey: '0:0' };
  assert.equal(buildResolvedLinkTraceIndexMap(forest, [link], 0).size, 0);
});

test('the catalogue preserves removed occurrences and numeric indices authored in any stage', () => {
  const earlier = [occurrence('low', 'word₇'), occurrence('high'), occurrence('removed')];
  const later = [occurrence('low'), occurrence('high'), occurrence('new')];
  const links = [movement('low', 'high')];
  const catalogue = buildMovementChainIndexCatalogue([earlier, later], links);
  assert.ok(catalogue.forest.some(node => node.id === 'removed'));
  const map = buildResolvedLinkTraceIndexMap(later, links, 0, catalogue);
  assert.equal(map.get('low'), '7');
  assert.equal(map.get('high'), '7');
});

test('disappeared parents are resolved in their own stage, never against a later version of their child', () => {
  const stages = [{
    statement: 'First state.', stageRecord: 'First state.',
    relations: [{ relation: 'uninterpreted claim', anchors: { first: 'old-parent', second: 'anchor' } }],
    workspaceForest: [
      { id: 'old-parent', label: 'XP', children: [{ ...occurrence('child'), lineageId: 'earlier' }] },
      { ...occurrence('anchor'), lineageId: 'earlier' }
    ]
  }, {
    statement: 'Second state.', stageRecord: 'Second state.', relations: [],
    workspaceForest: [
      { id: 'new-parent', label: 'XP', children: [{ ...occurrence('child'), lineageId: 'later' }] },
      { ...occurrence('anchor'), lineageId: 'earlier' }
    ]
  }];
  const prepared = prepareReplay({ derivationStages: stages, sentence: 'word word', includePlayback: false });
  const links = prepared.movementChainIndexCatalogue.links;
  assert.equal(links.length, 1);
  assert.equal(links[0].identityKey, 'identity:lineage:earlier');
  assert.equal(buildResolvedLinkTraceIndexMap(stages[1].workspaceForest, links, 1,
    prepared.movementChainIndexCatalogue).size, 0);
});

const glyphs = [
  { y: -22, height: 28 }, { y: -31.25, height: 37.75 },
  { y: -9.5, height: 12 }, { y: -48, height: 59 }, { y: 2, height: 7 }
];
const labels = [
  { x: 10, y: 40, width: 18, height: 20 },
  { x: -80, y: -50, width: 275, height: 32 },
  { x: 0.25, y: 310.5, width: 74.5, height: 51.5 }
];
const endpointFor = (rect, role) => rect.y + rect.height * (role === 'operator' ? 0.62 : 0.58);

test('binding indices retain their exact old placement when the path uses the label left side', () => {
  for (const rect of labels) for (const glyph of glyphs) for (const role of ['operator', 'variable']) {
    assert.deepEqual(operatorBindingIndexPoint(rect, glyph, role, -1, 0),
      { x: rect.x + rect.width + 10, y: rect.y + rect.height * 0.72 });
  }
});

test('both right-side indices clear the whole endpoint interval and their painted outlines', () => {
  for (const rect of labels) for (const glyph of glyphs) for (const role of ['operator', 'variable']) {
    const before = structuredClone({ rect, glyph });
    const endpoint = endpointFor(rect, role);
    for (const otherEndpoint of [endpoint - 1000, endpoint, endpoint + 1000]) {
      const point = operatorBindingIndexPoint(rect, glyph, role, 1, otherEndpoint);
      const paintedTextTop = point.y + glyph.y - 3.5;
      const paintedTextBottom = point.y + glyph.y + glyph.height + 3.5;
      if (endpoint < otherEndpoint) {
        assert.ok(paintedTextBottom <= endpoint - 5.0325 - 3.9999, `${role}: upper index crosses the path interval`);
      } else {
        assert.ok(paintedTextTop >= endpoint + 5.0325 + 3.9999, `${role}: lower index crosses the path interval`);
      }
      assert.equal(point.x, rect.x + rect.width + 10, 'horizontal label/index spacing stays unchanged');
    }
    assert.deepEqual({ rect, glyph }, before, 'measured inputs are never changed');
  }
});

test('an already clear right-side index is not moved', () => {
  const rect = { x: 200, y: 70, width: 40, height: 500 };
  for (const role of ['operator', 'variable']) {
    assert.deepEqual(operatorBindingIndexPoint(rect, glyphs[0], role, 1, 0), { x: 250, y: 430 });
  }
});

test('index clearance survives shared zoom and pan without recomputing relative spacing', () => {
  for (const scale of [0.1, 0.25, 0.5, 1, 2, 5]) for (const role of ['operator', 'variable']) {
    const rect = labels[0], glyph = glyphs[0];
    const endpointY = endpointFor(rect, role);
    for (const otherEndpoint of [endpointY - 1000, endpointY, endpointY + 1000]) {
      const point = operatorBindingIndexPoint(rect, glyph, role, 1, otherEndpoint);
      const panY = -190;
      const textTop = (point.y + glyph.y - 3.5) * scale + panY;
      const textBottom = (point.y + glyph.y + glyph.height + 3.5) * scale + panY;
      const linePadding = Math.max(5.0325 * scale, 0.6);
      const lineBottom = Math.max(endpointY, otherEndpoint) * scale + panY + linePadding;
      const lineTop = Math.min(endpointY, otherEndpoint) * scale + panY - linePadding;
      assert.ok(textTop > lineBottom || textBottom < lineTop, `painted overlap at scale ${scale}`);
      assert.ok(Math.abs(point.x * scale - (rect.x + rect.width) * scale - 10 * scale) < 1e-9);
    }
  }
});

test('repeated measured placement is stable and empty glyphs keep their original position', () => {
  const rect = labels[1], glyph = glyphs[1];
  const point = operatorBindingIndexPoint(rect, glyph, 'operator', 1, 0);
  const renderedBaseline = Number(point.y.toFixed(1));
  const measured = { y: renderedBaseline + glyph.y, height: glyph.height };
  assert.deepEqual(operatorBindingIndexPoint(rect,
    { y: measured.y - renderedBaseline, height: measured.height }, 'operator', 1, 0), point);
  assert.deepEqual(operatorBindingIndexPoint(rect, { y: 0, height: 0 }, 'operator', 1, 0),
    { x: rect.x + rect.width + 10, y: rect.y + rect.height * 0.72 });
});

test('steep aligned binding paths cannot cross either index, including reversed endpoint heights', () => {
  const glyph = { y: -22, height: 28 };
  for (const [operatorY, variableY] of [[0, 1000], [1000, 0], [0, 0.8]]) {
    const rects = { operator: { x: 0, y: operatorY, width: 20, height: 20 },
      variable: { x: 0, y: variableY, width: 20, height: 20 } };
    const fromY = endpointFor(rects.variable, 'variable'), toY = endpointFor(rects.operator, 'operator');
    for (const role of ['operator', 'variable']) {
      const point = operatorBindingIndexPoint(rects[role], glyph, role, 1, role === 'operator' ? fromY : toY);
      const top = point.y + glyph.y - 3.5, bottom = point.y + glyph.y + glyph.height + 3.5;
      for (let step = 0; step <= 500; step++) {
        const t = step / 500;
        const pathY = (1 - t) ** 3 * fromY + 3 * (1 - t) ** 2 * t * fromY
          + 3 * (1 - t) * t ** 2 * toY + t ** 3 * toY;
        assert.ok(pathY + 5.0325 < top || pathY - 5.0325 > bottom,
          `${role} crosses steep/horizontal curve at t=${t}`);
      }
    }
  }
});

test('Orchard-style exact binding and recovered binding retain the same path, domain, and index primitive', () => {
  const forest = [{ id: 'root', label: 'CP', children: [
    { id: 'operator', label: 'DP', children: [{ id: 'who', label: 'D', word: 'Who' }] },
    { id: 'domain', label: 'TP', children: [
      { id: 'variable', label: 'DP', silent: true }, { id: 'verb', label: 'V', word: 'left' }
    ] }
  ] }];
  const draw = relation => compileRelationRenderPlan([{ statement: '', stageRecord: '', workspaceForest: forest,
    relations: [{ relation, anchors: { operator: 'operator', variable: 'variable', scopeDomain: 'domain' } }] }])
    .frames[0].items.filter(item => item.kind === 'operator-variable-binding');
  const exact = draw('OperatorVariableBinding'), recovered = draw('relative operator-variable binding');
  assert.equal(exact.length, 1); assert.equal(recovered.length, 1);
  const shape = ({ kind, operatorNodeId, variableNodeId, scopeDomainNodeId, index }) =>
    ({ kind, operatorNodeId, variableNodeId, scopeDomainNodeId, index });
  assert.deepEqual(shape(exact[0]), shape(recovered[0]));
  assert.equal(exact[0].index, 'i');
  assert.equal(recovered[0].tier2FacetId, 'operator-binding');
});

test('shared terminal ownership keeps both relation moments after repeated decoration', () => {
  const first = { stageIndex: 0, relationIndex: 1, relation: 'First chain' };
  const second = { stageIndex: 1, relationIndex: 0, relation: 'Later chain' };
  assert.deepEqual(mergeIdentityOwners([first], [second, first]), [first, second]);
});

test('overlapping identity claims light each exact terminal once at its strongest emphasis', () => {
  assert.deepEqual(identityLightTargets([
    { occurrencePools: [['word', 'word'], ['copy']], emphasis: 'quiet' },
    { occurrencePools: [['word'], ['other']], emphasis: 'active' },
    { occurrencePools: [['copy']], emphasis: 'quiet' }
  ]), [
    { nodeId: 'word', index: 0, intensity: 1 },
    { nodeId: 'copy', index: 1, intensity: 0.3 },
    { nodeId: 'other', index: 1, intensity: 1 }
  ]);
});

test('identity light follows actual terminal text and wordless witnesses through camera transforms', () => {
  let zoom = 1;
  const label = (id, kind, x, y, width = 40) => ({
    kind,
    getAttribute: name => name === (kind === 'terminal' ? 'data-node-id' : 'data-category-node-id') ? id : null,
    getBoundingClientRect: () => ({ left: 20 + x * zoom, top: 30 + y * zoom, width: width * zoom, height: 20 * zoom })
  });
  const labels = [label('the', 'terminal', 0, 100), label('parcel', 'terminal', 100, 200),
    label('trace', 'category', 300, 80), label('the', 'category', 0, 0), label('hidden', 'terminal', 0, 0, 0)];
  const svg = { querySelectorAll: selector => labels.filter(l => selector.startsWith(`.${l.kind === 'terminal' ? 'terminal' : 'category'}-label`)) };
  const pools = [['the', 'parcel', 'the'], ['trace'], ['unavailable', 'hidden']];
  assert.deepEqual(identityLightSites(svg, { left: 20, top: 30 }, pools), [
    [{ x: 20, y: 110 }, { x: 120, y: 210 }], [{ x: 320, y: 90 }], []
  ]);
  zoom = 2;
  assert.deepEqual(identityLightSites(svg, { left: 20, top: 30 }, pools), [
    [{ x: 40, y: 220 }, { x: 240, y: 420 }], [{ x: 640, y: 180 }], []
  ]);
});

test('production lighting stays idle and coalesces camera and resize invalidations', () => {
  const pending = new Map();
  let nextId = 0, paints = 0, resize;
  const context = new Proxy({}, { get: (_, key) => key === 'clearRect' ? () => paints++
    : key.startsWith('create') ? () => ({ addColorStop() {} }) : () => {} });
  const canvas = { style: {}, isConnected: true, getContext: () => context };
  const mount = { appendChild() {}, getBoundingClientRect: () => ({ width: 1200, height: 800, left: 0, top: 0 }) };
  const svg = { querySelector: () => ({ getScreenCTM: () => ({ a: 1, b: 0 }) }), querySelectorAll: () => [] };
  const window = { devicePixelRatio: 1,
    requestAnimationFrame: fn => { pending.set(++nextId, fn); return nextId; } };
  const Observer = class { constructor(callback) { resize = callback; } observe() {} };
  const previous = {document: globalThis.document, window: globalThis.window, ResizeObserver: globalThis.ResizeObserver};
  globalThis.document = {createElement: () => canvas};
  globalThis.window = window;
  globalThis.ResizeObserver = Observer;
  const light = createIdentityForestLight({container: mount, svg, identityForestLightFamilies: [
    {occurrencePools: [['word']], emphasis: 'active'}
  ], reportViewError: rethrowViewError});
  light.start();
  const refresh = light.refresh;
  assert.equal(paints, 1);
  assert.equal(pending.size, 0, 'a static identity frame schedules no recurring work');
  refresh(); refresh(); resize();
  assert.equal(pending.size, 1, 'multiple invalidations share one paint');
  const [id, callback] = [...pending][0];
  pending.delete(id); callback();
  assert.equal(paints, 2);
  assert.equal(pending.size, 0, 'the repaint does not schedule another frame');
  Object.assign(globalThis, previous);
});
