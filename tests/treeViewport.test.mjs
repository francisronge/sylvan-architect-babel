import test from 'node:test';
import assert from 'node:assert/strict';
import {
  advanceFittedCamera,
  availableTreeViewport,
  besidePanelFit,
  carryCamera,
  containCamera,
  createViewportSettler,
  detachedPanelFitViewport,
  linearizationViewport,
  VIEWPORT_SETTLE_MS
} from '../components/treeViewport.ts';
import * as d3 from 'd3';
import * as layout from '../replay/treeLayout.ts';
import { layoutSyntaxTree } from '../replay/treeLayout.ts';
import * as camera from '../replay/stageCamera.ts';
import { buildStageCameraBounds, measureStagePlaqueSpace } from '../replay/stageCamera.ts';
import { prepareReplay } from '../replay/prepareReplay.ts';
import { buildRenderableDerivationCanvasData } from '../replay/replayCanvas.ts';
import { bindRelationPlanFrame } from '../replay/relations/geometryBinding.ts';
import * as display from '../replay/displayIdentity.ts';
import * as coordinates from '../replay/stageCoordinates.ts';
import { layoutReplayFrames } from '../scripts/replayFrameLayout.mjs';
import { motionFrame, replayMotionFaults } from '../scripts/replayMotionContinuity.mjs';
import wrapperContour from '../fixtures/replay-regressions/wrapper-contour-reservation.json' with { type: 'json' };
import receivingWidth from '../fixtures/replay-regressions/receiving-slot-width-control.json' with { type: 'json' };
import laterOccupant from '../fixtures/replay-regressions/later-occupant-intermediate-landing.json' with { type: 'json' };

test('a finished tree grows into the corner beside the Replay panel only where it fits and gains', () => {
  // The panel covers x < 880 and y > 620 of a 1440 x 830 canvas.
  const above = { left: 16, top: 90, right: 1424, bottom: 604 }, controls = { bottom: 16, panelRight: 880 };
  // Right-branching: three marks stepping down to the right.
  const corners = [{ x: 0, y: 900 }, { x: 1500, y: 1500 }, { x: 2600, y: 2100 }];
  const picture = { box: { minX: 0, minY: 0, maxX: 3600, maxY: 2100 }, corners };
  const ordinary = { x: 280, y: 90, k: 0.24 };
  const { view, panel, pose } = besidePanelFit(above, 830, controls, picture, ordinary);
  assert(pose.k > 0.24 * 1.1, 'drawn larger');
  assert(pose.y + 2100 * pose.k > above.bottom, 'it uses the corner');
  for (const { x, y } of corners) assert(pose.y + y * pose.k <= panel.top + 1e-6 || pose.x + x * pose.k >= panel.right - 1e-6);
  assert(pose.x >= view.left && pose.x + 3600 * pose.k <= view.right + 1e-6);
  assert(pose.y >= view.top - 1e-6 && pose.y + 2100 * pose.k <= view.bottom + 1e-6);
  const fits = (change, from = ordinary) => besidePanelFit(above, 830, controls, { ...picture, ...change }, from);
  assert.equal(fits({ corners: [{ x: 0, y: 2100 }] }), null, 'low material on the left keeps the ordinary fit');
  assert.equal(besidePanelFit(above, 830, { bottom: 16, panelRight: 1424 }, picture, ordinary), null, 'no corner beside a full-width panel');
  assert.equal(fits({}, { ...ordinary, k: 0.35 }), null, 'a tree of comfortable size does not grow');
  assert.equal(fits({}, { ...ordinary, k: pose.k * 0.95 }), null, 'a slight gain is not worth the move');
  assert.notEqual(fits({}, { ...ordinary, y: 140, k: pose.k * 0.95 }), null, 'unless the ordinary fit leaves a mark behind the panel');
});

test('plaque containment leaves an already fitting camera exactly unchanged', () => {
  const preferred = { x: 173.4, y: 93.1, k: 0.27 };
  assert.equal(containCamera(preferred, { minX: 0, maxX: 800, minY: 0, maxY: 300 },
    { left: 16, right: 790, top: 16, bottom: 450 }), preferred);
});

test('plaque containment pans before shrinking and uses only the necessary shrink', () => {
  const view = { left: 16, right: 784, top: 80, bottom: 484 };
  const preferred = { x: 0, y: 120, k: 0.5 };
  const narrow = { minX: -100, maxX: 500, minY: 0, maxY: 300 };
  assert.deepEqual(containCamera(preferred, narrow, view), { x: 66, y: 120, k: 0.5 });
  const wide = { ...narrow, maxX: 2000, maxY: 1800 };
  const result = containCamera(preferred, wide, view);
  assert.equal(result.k, (view.bottom - view.top) / (wide.maxY - wide.minY));
  for (const [axis, min, max, start, end] of [
    ['x', 'minX', 'maxX', 'left', 'right'], ['y', 'minY', 'maxY', 'top', 'bottom']
  ]) {
    assert(result[axis] + wide[min] * result.k >= view[start] - 1e-7);
    assert(result[axis] + wide[max] * result.k <= view[end] + 1e-7);
  }
  assert.deepEqual(containCamera(result, wide, view), result, 'repeated fitting must not drift');
});

test('automatic fitting excludes measured Replay and app controls on desktop and mobile', () => {
  for (const [width, height, obstacles] of [
    [1600, 920, { headerBottom: 72, panelTop: 644, right: 108 }],
    [390, 530, { headerBottom: 72, panelTop: 323, right: 72 }]
  ]) {
    const view = availableTreeViewport(width, height, obstacles);
    assert.equal(view.top, obstacles.headerBottom + 16);
    assert.equal(view.bottom, obstacles.panelTop - 16);
    assert.equal(view.right, width - obstacles.right);
    assert.ok(view.top < view.bottom);
  }
});

test('Canopy and standalone inspection reserve only controls that actually exist', () => {
  assert.deepEqual(availableTreeViewport(800, 600), { left:16, top:16, right:784, bottom:584 });
  assert.equal(availableTreeViewport(800, 600, { bottom: 250 }).bottom, 350);
});

test('cyclic columns and tree use the same remaining viewport instead of projecting behind Replay', () => {
  for (const width of [390, 1600]) {
    const view = availableTreeViewport(width, 530, { headerBottom: 65, panelTop: 302, right: 72 });
    const layout = linearizationViewport(view, 155);
    assert.ok(layout.top + 155 * layout.scale <= view.bottom);
    assert.ok(layout.left + 350 * layout.scale <= view.right);
    assert.ok(layout.treeTop < view.bottom);
    assert.ok(layout.treeRight > view.left);
    if (width === 390) assert.ok(layout.treeTop >= layout.top + 155 * layout.scale);
    else assert.ok(layout.treeRight < layout.left);
  }
});

test('a same-scale Replay advance retains framing and only pans for actual overflow', () => {
  const previous = { x: 294, y: 72, k: 0.128 };
  const recentered = { ...previous, x: 332 };
  const bounds = { minX: 0, maxX: 5000, minY: 0, maxY: 2100 };
  const view = { left: 16, right: 1264, top: 60, bottom: 430 };
  assert.equal(advanceFittedCamera(previous, recentered, bounds, view), previous);
  const wider = { ...bounds, maxX: 8000 };
  const corrected = advanceFittedCamera(previous, recentered, wider, view);
  assert.equal(corrected.k, previous.k);
  assert.equal(corrected.y, previous.y);
  assert.equal(corrected.x + wider.maxX * corrected.k, view.right);
  const smaller = { ...recentered, k: 0.1 };
  assert.equal(advanceFittedCamera(previous, smaller, bounds, view), smaller);
  const larger = { ...recentered, k: previous.k * 1.08, y: 48 };
  assert.equal(advanceFittedCamera(previous, larger, bounds, view), previous,
    'an eight-percent opportunity to zoom in is not a reason to move the camera');
  const overflow = advanceFittedCamera(previous, larger, { ...bounds, maxX: 12000 }, view);
  assert(overflow.k < previous.k, 'new content still earns the scale reduction needed to remain visible');
});

test('entering a new stage centres an axis that clearance has to pan; within a stage the least pan remains', () => {
  const previous = { x: 294, y: 72, k: 0.128 };
  const view = { left: 16, right: 1264, top: 60, bottom: 430 };
  // The new stage grows leftward: at the retained scale it overflows the left edge.
  const grown = { minX: -2400, maxX: 5000, minY: 0, maxY: 2100 };
  const fitted = { x: 0, y: 0, k: 0.2 };
  const within = advanceFittedCamera(previous, fitted, grown, view);
  assert.equal(within.x + grown.minX * within.k, view.left, 'within a stage the envelope is clamped flush to the edge it overflowed');
  const entered = advanceFittedCamera(previous, fitted, grown, view, { crossing: true });
  assert.equal(entered.k, previous.k, 'the retained zoom is kept');
  assert.equal(entered.y, previous.y, 'an axis that needs no pan keeps its place');
  const left = entered.x + grown.minX * entered.k - view.left, right = view.right - (entered.x + grown.maxX * entered.k);
  assert(Math.abs(left - right) < 1e-6 && left > 0, 'the panned axis is centred on the envelope');
  const bounds = { minX: 0, maxX: 5000, minY: 0, maxY: 2100 };
  assert.equal(advanceFittedCamera(previous, fitted, bounds, view, { crossing: true }), previous, 'a pose that contains the stage is kept');
  const smaller = { ...fitted, k: 0.1 };
  assert.equal(advanceFittedCamera(previous, smaller, grown, view, { crossing: true }), smaller, 'a smaller fit is taken as it is');
});

// Opus n4-12-de-verb-cluster-long#0 at 390x844, Next 90>91: stage 18's envelope
// loses its left part, so the retained zoom left it flush right with a third of
// the view empty on the left (content-placement `pinned`) for all of stages 18-19.
test('entering a new stage that the retained pose leaves lopsided takes the stage fit; within a stage the pose is kept', () => {
  const previous = { x: 17.91, y: 256.17, k: 0.0261 };
  const view = { left: 16, right: 314, top: 82, bottom: 428 };
  const shrunk = { minX: 3760, maxX: 11344, minY: -2360, maxY: 1830 };
  const fitted = { x: -132, y: 265, k: 0.0393 };
  const left = previous.x + shrunk.minX * previous.k - view.left, right = view.right - (previous.x + shrunk.maxX * previous.k);
  assert(right >= 0 && right < 2 && left > 0.33 * (view.right - view.left), 'the retained pose pins the stage to the right edge');
  assert.equal(advanceFittedCamera(previous, fitted, shrunk, view), previous, 'within a stage the pose is kept');
  assert.equal(advanceFittedCamera(previous, fitted, shrunk, view, { crossing: true }), fitted, 'entering the stage takes its fit');
  const balanced = { ...shrunk, minX: 0, maxX: 11000 };
  assert.equal(advanceFittedCamera(previous, fitted, balanced, view, { crossing: true }), previous,
    'a retained pose that frames the new stage evenly is kept');
  const offset = { ...shrunk, minX: 1500, maxX: 11344 };
  assert.equal(advanceFittedCamera(previous, fitted, offset, view, { crossing: true }), previous,
    'a slightly off-centre stage keeps the retained pose');
});

function settlerHarness() {
  const timers = new Map(), applied = [];
  let now = 0, id = 0, painted = false;
  const settler = createViewportSettler({
    apply: size => applied.push({ ...size, at: now }), painted: () => painted,
    schedule: (callback, delay) => { timers.set(++id, { callback, at: now + delay }); return id; },
    cancel: timer => timers.delete(timer)
  });
  const advance = ms => {
    now += ms;
    for (const [timer, { callback, at }] of [...timers]) if (at <= now) { timers.delete(timer); callback(); }
  };
  return { settler, applied, timers, advance, paint: () => { painted = true; } };
}

test('opening sizes apply at once, so the first paint is never delayed', () => {
  const { settler, applied, timers, paint } = settlerHarness();
  settler.observe({ width: 1200, height: 750 });
  settler.observe({ width: 1200, height: 750 });
  settler.observe({ width: 1196, height: 750 });
  assert.deepEqual(applied, [{ width: 1200, height: 750, at: 0 }, { width: 1196, height: 750, at: 0 }]);
  assert.equal(timers.size, 0);
  paint();
  settler.observe({ width: 1196, height: 750 });
  assert.equal(settler.pending, false, 'an unchanged size after painting schedules nothing');
});

test('a resize burst after painting applies its last size once, after it settles', () => {
  const { settler, applied, advance, paint } = settlerHarness();
  settler.observe({ width: 1200, height: 750 }); paint();
  settler.observe({ width: 1400, height: 860 });
  advance(VIEWPORT_SETTLE_MS - 1);
  settler.observe({ width: 1600, height: 1000 });
  assert(settler.pending);
  advance(VIEWPORT_SETTLE_MS - 1);
  assert.equal(applied.length, 1, 'the painted frame stays in place while the canvas keeps changing');
  advance(1);
  assert.deepEqual(applied.at(-1), { width: 1600, height: 1000, at: 2 * VIEWPORT_SETTLE_MS - 1 });
  assert.equal(settler.pending, false);
  settler.observe({ width: 1200, height: 750 });
  settler.observe({ width: 1600, height: 1000 });
  advance(VIEWPORT_SETTLE_MS);
  assert.equal(applied.length, 3, 'a burst that returns to the committed size still settles, so a refit clears its pending state');
  assert.deepEqual(applied.at(-1), { width: 1600, height: 1000, at: 3 * VIEWPORT_SETTLE_MS - 1 });
  settler.observe({ width: 900, height: 700 }); settler.dispose();
  advance(VIEWPORT_SETTLE_MS);
  assert.equal(applied.length, 3, 'unmounting cancels an unsettled resize');
});

test('a stage crossing carries the camera with unmoved shared syntax, not the reattached constituent', () => {
  const pose = { x: 474, y: 60, k: 0.2 };
  const node = (x, y, parentId = null) => ({ x, y, parentId });
  const before = new Map([['root', node(1000, 200)], ['head', node(800, 400, 'root')], ['comp', node(1200, 400, 'root')],
    ['moved', node(1400, 600, 'comp')], ['word', node(1400, 800, 'moved')]]);
  // Stage 2 shifts everything by (+3000, +1500), then reattaches `moved` under a new root.
  const after = new Map([['top', node(3800, 1500)], ['root', node(4000, 1700, 'top')], ['head', node(3800, 1900, 'root')],
    ['comp', node(4200, 1900, 'root')], ['moved', node(3600, 1700, 'top')], ['word', node(3600, 1900, 'moved')]]);
  const carried = carryCamera(pose, before, after);
  const screen = (camera, { x, y }) => [camera.x + x * camera.k, camera.y + y * camera.k];
  assert.equal(carried.k, pose.k);
  for (const id of ['root', 'head', 'comp']) {
    assert.deepEqual(screen(carried, after.get(id)), screen(pose, before.get(id)), `${id} keeps its place on screen`);
  }
  assert.notDeepEqual(screen(carried, after.get('moved')), screen(pose, before.get('moved')),
    'the reattached constituent is the syntax that visibly moves');
  assert.deepEqual(carryCamera(pose, before, before), pose, 'unchanged coordinates leave the pose');
  assert.deepEqual(carryCamera(pose, before, new Map([['new', node(1, 1)]])), pose, 'nothing shared leaves the pose');
});

test('a stage crossing carries the camera with static syntax, not a larger subtree lowered under an inserted parent', () => {
  const pose = { x: 474, y: 60, k: 0.2 };
  const node = (x, y, parentId = null) => ({ x, y, parentId });
  const before = new Map([['CP', node(1000, 200)], ['Topic', node(700, 400, 'CP')], ['TopicWord', node(700, 600, 'Topic')],
    ['Cbar', node(1100, 400, 'CP')], ['C', node(900, 600, 'Cbar')], ['Cword', node(900, 800, 'C')],
    ['TP', node(1300, 600, 'Cbar')], ['T', node(1200, 800, 'TP')], ['Tword', node(1200, 1000, 'T')],
    ['VP', node(1400, 800, 'TP')], ['V', node(1400, 1000, 'VP')], ['Vword', node(1400, 1200, 'V')]]);
  // Stage 2 shifts everything by (+3000, +1500) and inserts `mid` between Cbar
  // and TP, which lowers TP's six nodes one row and moves them right; their
  // shared ancestors (Cbar, CP) are unchanged, and they outnumber the static
  // nodes. CP and Cbar recentre over them by half that shift.
  const shifted = (id, dx = 0, dy = 0, parentId = before.get(id).parentId) =>
    node(before.get(id).x + 3000 + dx, before.get(id).y + 1500 + dy, parentId);
  const after = new Map([['CP', shifted('CP', 300)], ['Topic', shifted('Topic')], ['TopicWord', shifted('TopicWord')],
    ['Cbar', shifted('Cbar', 300)], ['C', shifted('C')], ['Cword', shifted('Cword')],
    ['mid', node(4300, 2100, 'Cbar')], ['TP', shifted('TP', 600, 200, 'mid')],
    ...['T', 'Tword', 'VP', 'V', 'Vword'].map(id => [id, shifted(id, 600, 200)])]);
  const carried = carryCamera(pose, before, after);
  const screen = (camera, { x, y }) => [camera.x + x * camera.k, camera.y + y * camera.k];
  for (const id of ['Topic', 'TopicWord', 'C', 'Cword']) {
    assert.deepEqual(screen(carried, after.get(id)), screen(pose, before.get(id)), `${id} keeps its place on screen`);
  }
  assert.notDeepEqual(screen(carried, after.get('TP')), screen(pose, before.get('TP')), 'the lowered subtree is the syntax that visibly moves');
  // With too little static syntax the shared-ancestor rule decides, as before.
  const without = ['Topic', 'TopicWord'];
  const small = new Map([...after].filter(([id]) => !without.includes(id)));
  const smallBefore = new Map([...before].filter(([id]) => !without.includes(id)));
  const loose = carryCamera(pose, smallBefore, small);
  assert.deepEqual(screen(loose, small.get('T')), screen(pose, smallBefore.get('T')), 'the larger lowered subtree is the reference then');
});

test('a detached panel keeps a clear place: the tree yields a band only when none is left', () => {
  const panel = { width: 290, height: 66, gap: 14 };
  const view = { left: 16, top: 50, right: 370, bottom: 552 };
  const filling = { left: 40, top: 80, right: 340, bottom: 530 };
  assert.deepEqual(detachedPanelFitViewport(view, filling, panel), { ...view, bottom: 472 });
  for (const tree of [{ ...filling, bottom: 472 }, { ...filling, top: 130 }]) assert.equal(detachedPanelFitViewport(view, tree, panel), view);
  const wide = { left: 16, top: 50, right: 1420, bottom: 552 };
  assert.equal(detachedPanelFitViewport(wide, { ...filling, right: 1000 }, panel), wide, 'beside the tree is clear');
  const short = { left: 16, top: 50, right: 370, bottom: 200 };
  assert.equal(detachedPanelFitViewport(short, { ...filling, top: 60, bottom: 190 }, panel), short,
    'a view too short for both keeps the tree, and the panel stays inside it');
});

const forest = [{ id: 'ip', label: 'IP', children: [
  { id: 'v', label: 'V', word: 'قرأت' },
  { id: 'subject', label: 'NP', word: 'ماري' },
  { id: 'object', label: 'NP', word: 'الكتاب' }
] }];
const stages = [{ workspaceForest: forest, statement: 'A complete clause.', stageRecord: 'Authored order is verb, subject, object.',
  relations: [{ relation: 'An open assignment', anchors: { assigner: 'v', recipient: 'object' }, values: { case: 'accusative' } }]
}];

test('RTL reflects positions while preserving authored order, glyphs, IDs and every tree edge', () => {
  const before = structuredClone(forest);
  const ltr = layoutSyntaxTree(d3.hierarchy(forest[0]), [900, 400]);
  const rtl = layoutSyntaxTree(d3.hierarchy(forest[0]), [900, 400], 'rtl');
  assert.deepEqual(rtl.links().map(n => [n.source.data.id, n.target.data.id]), ltr.links().map(n => [n.source.data.id, n.target.data.id]));
  rtl.descendants().forEach((node, index) => {
    assert.equal(node.x, 900 - ltr.descendants()[index].x);
    assert.equal(node.y, ltr.descendants()[index].y);
    assert.deepEqual(node.data, ltr.descendants()[index].data);
  });
  assert.deepEqual(forest, before);
});

for (const [width, height] of [[1596, 1016], [390, 844]]) test(`RTL reservation, relation anchors and Fit share one coordinate system at ${width}px`, () => {
  const prepared = prepareReplay({ derivationStages: stages, sentence: 'قرأت ماري الكتاب', includePlayback: true });
  const input = { steps: prepared.playbackSteps, stageIndex: 0, completedCanvas: buildRenderableDerivationCanvasData(forest),
    plan: prepared.relationRenderPlan, width, height };
  const ltr = measureStagePlaqueSpace(input).nodes;
  const rtl = measureStagePlaqueSpace({ ...input, direction: 'rtl' }).nodes;
  const offsets = rtl.map((node, i) => node.x + ltr[i].x);
  offsets.forEach(offset => assert(Math.abs(offset - offsets[0]) < 1e-8));
  const byId = new Map(rtl.map(node => [node.data.id, node]));
  assert(byId.get('v').x > byId.get('subject').x && byId.get('subject').x > byId.get('object').x);
  const bound = bindRelationPlanFrame(prepared.relationRenderPlan, 0, id => byId.get(id) ?? null);
  assert(bound.primitives.length > 0);
  const bounds = buildStageCameraBounds({ ...input, direction: 'rtl' });
  assert(bounds && Object.values(bounds).every(Number.isFinite));
  rtl.forEach(node => assert(node.x >= bounds.minX && node.x <= bounds.maxX));
});

for (const direction of ['ltr', 'rtl']) test(`a future landing cannot bend an authored unary branch in ${direction}`, () => {
  const current = { id: 'ip', label: 'IP', children: [
    { id: 'future', label: 'NP', replayLayoutOnly: true, word: 'Mia' },
    { id: 'ibar', label: "I'", children: [{ id: 'head', label: 'I' }, { id: 'vp', label: 'VP' }] }
  ] };
  const before = structuredClone(current);
  const tree = layoutSyntaxTree(d3.hierarchy(current), [900, 400], direction);
  assert.equal(tree.x, tree.children[1].x);
  assert.deepEqual(current, before);
  const complete = structuredClone(current);delete complete.children[0].replayLayoutOnly;
  const landed = layoutSyntaxTree(d3.hierarchy(complete), [900, 400], direction);
  assert(Math.abs(landed.x - (landed.children[0].x + landed.children[1].x) / 2) < 1e-8);
});

// Stages differ in width. The right-to-left planner once measured painted x from
// the right edge of each stage, so at a stage of another width "the same place"
// moved: these Replays changed rows, recentred within a stage or translated at a
// stage boundary right to left only, and moved syntax left to right did not.
for (const [name, record] of [['wrapper-contour-reservation', wrapperContour],
  ['receiving-slot-width-control', receivingWidth], ['later-occupant-intermediate-landing', laterOccupant]]) {
  test(`${name}: right-to-left Replay is the left-to-right Replay reflected about the completed stage`, () => {
    const replay = direction => layoutReplayFrames({ steps: prepareReplay({ ...structuredClone(record), includePlayback: true }).playbackSteps,
      stages: record.derivationStages, width: 1440, height: 900, direction }, { coordinates, camera, layout, display, d3 });
    const ltr = replay('ltr'), rtl = replay('rtl'), widths = new Set([...ltr.sizes.values()].map(([width]) => width));
    assert(widths.size > 1, 'the record keeps stages of different widths');
    const axis = ltr.sizes.get(record.derivationStages.length - 1)[0];
    ltr.scenes.forEach(({ nodes }, index) => {
      const mirror = rtl.scenes[index].nodes;
      assert.deepEqual([...mirror.keys()].sort(), [...nodes.keys()].sort(), `frame ${index + 1} paints the same syntax`);
      for (const [id, node] of nodes) {
        assert(Math.abs(node.x + mirror.get(id).x - axis) < 1e-6, `frame ${index + 1}: ${id} reflects about ${node.x + mirror.get(id).x}, not ${axis}`);
        assert.equal(mirror.get(id).y, node.y, `frame ${index + 1}: ${id} keeps its row`);
      }
    });
    const faults = ({ scenes }) => replayMotionFaults({ frames: scenes.map(scene => motionFrame(scene.step, scene.nodes, display.getNodeId)) })
      .map(({ frame, kind, node, distance }) => `${frame} ${kind} ${node} ${distance.toFixed(6)}`);
    assert.deepEqual(faults(rtl), faults(ltr), 'the same motion in both directions');
  });
}
