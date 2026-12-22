import * as d3 from 'd3';
import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { applyCameraTransform, createFittedCamera } from '../components/renderer/cameraFitting.ts';
import { installCameraInteraction } from '../components/renderer/cameraInteraction.ts';
import { rethrowViewError } from '../components/viewErrorHandling.ts';
import { createSvgDom, descendants } from './helpers/svgDom.mjs';
import {
  CAMERA_ZOOM,
  anchorSetBadgeOuterRadius,
  anchorSetBadgeRadius,
  markerScaleAtZoom,
  RELATION_BINDING_METRICS
} from '../replay/rendererMetrics.ts';
import { queueCopyDrawings } from '../components/renderer/copyDrawing.ts';
import { installRelationHitTargets } from '../components/renderer/relationInteraction.ts';
import { decorateRelationElement } from '../components/renderer/relationOwnership.ts';
import { createFallbackPlacement } from '../components/renderer/fallbackDrawing.ts';
import { bindAnchorSetBadges, bindRelationPlanFrame } from '../replay/relations/geometryBinding.ts';
import { visiblePlanFrameItems } from '../replay/relations/relationFrame.ts';
import { compileRelationRenderPlan } from '../replay/relations/renderPlanCompiler.ts';

const { Element, restore } = createSvgDom();
after(restore);

const setup = () => {
  const behavior = d3.zoom().extent([[0, 0], [1000, 800]]).touchable(false);
  const svg = new Element('svg');
  svg.clientLeft = 0; svg.clientTop = 0;
  const camera = { current: null }, data = {};
  const effects = { revealsFinished: 0, lightRefreshes: 0 };
  const bind = group => {
    const session = {
      cameraRuntime: { applying: false, cancel: undefined, deferred: null },
      cameraAnimationRef: { current: null }, activeStepIndex: 0,
      svg: d3.select(svg), zoom: behavior, manualCameraRef: camera,
      data, derivationStagesSignature: 'same stages', containerWidth: 1000, containerHeight: 800,
      reportViewError: rethrowViewError
    };
    const zoom = installCameraInteraction(session, group, {
      finishCollectionReveal: () => effects.revealsFinished++,
      refreshIdentityForestLight: () => effects.lightRefreshes++
    });
    return { zoom, applyCameraTransform: transform => applyCameraTransform(session, transform), session };
  };
  const group = () => d3.select(new Element('g'));
  const wheel = () => svg.handlers.wheel.call(svg, { type: 'wheel', deltaY: -100, deltaMode: 0,
    clientX: 200, clientY: 200, preventDefault() {}, stopImmediatePropagation() {} });
  return { svg, camera, bind, group, wheel, effects };
};

test('an active wheel gesture uses the new Replay frame handler after redraw', async () => {
  const { svg, camera, bind, group, wheel, effects } = setup();
  const first = group(), next = group();
  const { zoom: firstBehavior } = bind(first);
  const ended = new Promise(resolve => firstBehavior.on('end.test', resolve));
  wheel();
  assert.equal(effects.revealsFinished, 1, 'manual zoom finishes an in-flight collector reveal');
  assert.equal(effects.lightRefreshes, 1, 'manual zoom invalidates static lighting');
  const before = d3.zoomTransform(svg);
  assert(before.k > 1);
  const { zoom: nextBehavior, applyCameraTransform } = bind(next);
  assert.equal(nextBehavior, firstBehavior, 'the gesture dispatcher belongs to the SVG, not a frame');
  applyCameraTransform(before);
  assert.equal(effects.revealsFinished, 1, 'automatic fitting must not end the reveal');
  assert.equal(effects.lightRefreshes, 2, 'automatic fitting also updates light positions');
  assert.equal(next.attr('transform'), String(before));
  const later = before.translate(10, 20);
  applyCameraTransform(later);
  assert.equal(next.attr('transform'), String(later));
  assert.equal(first.attr('transform'), String(before), 'the detached frame must not receive later camera updates');
  assert.deepEqual(camera.current.transform, before, 'programmatic updates must not become manual input');
  await ended;
});

test('a gesture during a camera transition becomes the pose deferred drawing places for', () => {
  const { svg, bind, group } = setup();
  const { zoom, applyCameraTransform, session } = bind(group());
  let cancelled = 0;
  const destination = d3.zoomIdentity.translate(30, 40).scale(0.3);
  Object.assign(session.cameraRuntime, { deferred: destination, cancel: () => { cancelled++; } });
  applyCameraTransform(d3.zoomIdentity.translate(10, 10).scale(0.5));
  assert.equal(session.cameraRuntime.deferred, destination,
    'painting the start of an automatic transition keeps its destination');
  const pan = d3.zoomIdentity.translate(240, 120).scale(0.5);
  d3.select(svg).call(zoom.transform, pan, null, { type: 'mousemove' });
  assert.equal(cancelled, 1);
  assert.deepEqual(session.cameraRuntime.deferred, pan);
});

for (const active of [true, false]) {
  test(`Fit restores automatic camera mode with a ${active ? 'live' : 'finished'} wheel gesture`, async () => {
    const { camera, bind, group, wheel } = setup();
    const current = group();
    const { zoom, applyCameraTransform } = bind(current);
    const ended = new Promise(resolve => zoom.on('end.test', resolve));
    wheel();
    assert(camera.current);
    if (!active) await ended;
    camera.current = null; // Fit button
    const fitted = d3.zoomIdentity.translate(30, 40).scale(0.3);
    applyCameraTransform(fitted);
    assert.equal(current.attr('transform'), String(fitted));
    assert.equal(camera.current, null, 'Fit must leave automatic framing enabled');
    const next = group();
    const nextFrame = bind(next);
    const nextFit = d3.zoomIdentity.translate(50, 60).scale(0.4);
    nextFrame.applyCameraTransform(nextFit);
    assert.equal(next.attr('transform'), String(nextFit));
    assert.equal(camera.current, null);
    wheel();
    assert(camera.current, 'later manual input must still take control');
    await new Promise(resolve => zoom.on('end.test', resolve));
  });
}

// While a resize settles or its new layout is prepared, the SVG already has its
// new size but the frame is still drawn for the earlier one.
test('manual wheel and pan during a held frame keep their pose once the resized frame is drawn', () => {
  for (const gesture of ['wheel', 'pan']) for (const phase of ['settling', 'replacement']) {
    const svg = new Element('svg');
    Object.assign(svg, { clientLeft: 0, clientTop: 0, clientWidth: 1400, clientHeight: 800 });
    const behavior = d3.zoom().extent([[0, 0], [1400, 800]]).touchable(false);
    const manual = { current: null }, data = {};
    const draw = width => {
      const session = {
        cameraRuntime: { applying: false, cancel: undefined, deferred: null }, cameraAnimationRef: { current: null },
        svg: d3.select(svg), svgRef: { current: svg }, zoom: behavior, manualCameraRef: manual, autoCameraRef: { current: null },
        animated: true, data, derivationStagesSignature: 'same stages', fitRevision: 0, activeStepIndex: 0,
        containerWidth: width, containerHeight: 800, reportViewError: rethrowViewError
      };
      const g = d3.select(new Element('g'));
      installCameraInteraction(session, g, {});
      const layout = { g, stagePlaqueContainmentBounds: null, stageFitContainmentBounds: null,
        fitLeft: 16, fitRight: width - 16, fitTop: 16, fitBottom: 784 };
      return () => createFittedCamera({ session, layout }).applyFittedCamera(d3.zoomIdentity.scale(0.3));
    };
    const fitHeldFrame = draw(1000);
    if (gesture === 'wheel') svg.handlers.wheel.call(svg, { type: 'wheel', deltaY: -100, deltaMode: 0,
      clientX: 200, clientY: 200, preventDefault() {}, stopImmediatePropagation() {} });
    else d3.select(svg).call(behavior.transform, d3.zoomIdentity.translate(240, 120).scale(0.5), null, { type: 'mousemove' });
    const pose = d3.zoomTransform(svg);
    assert.equal(manual.current.width, 1400, `${gesture} records the live SVG size, not the held frame's`);
    if (phase === 'replacement') {
      fitHeldFrame();
      assert.deepEqual(d3.zoomTransform(svg), pose, `${gesture}: a redraw of the held frame keeps the pose`);
    }
    draw(1400)();
    assert.deepEqual(d3.zoomTransform(svg), pose, `${gesture} during ${phase}: the resized frame keeps the pose`);
    svg.clientWidth = 1000;
    draw(1000)();
    assert.equal(d3.zoomTransform(svg).x, pose.x - 200, 'a later resize still keeps the view centre');
    assert.equal(d3.zoomTransform(svg).y, pose.y);
  }
});

function mount() {
  // The app's behaviour: TreeVisualizer creates it with the user extent.
  const behavior = d3.zoom().scaleExtent([...CAMERA_ZOOM.userZoomExtent]).extent([[0, 0], [390, 700]]).touchable(false);
  const svg = new Element('svg');
  svg.clientLeft = 0; svg.clientTop = 0;
  const session = {
    cameraRuntime: { applying: false, cancel: undefined, deferred: null },
    cameraAnimationRef: { current: null }, activeStepIndex: 0,
    svg: d3.select(svg), zoom: behavior, manualCameraRef: { current: null },
    data: {}, derivationStagesSignature: 'stages', containerWidth: 390, containerHeight: 700,
    reportViewError: rethrowViewError
  };
  installCameraInteraction(session, d3.select(new Element('g')), {});
  // One notch: d3 scales by 2^(-deltaY * 0.002), so ±100 is about ±15%.
  const wheel = deltaY => svg.handlers.wheel.call(svg, { type: 'wheel', deltaY, deltaMode: 0,
    clientX: 195, clientY: 350, preventDefault() {}, stopImmediatePropagation() {} });
  return { behavior, svg, wheel, apply: transform => applyCameraTransform(session, transform) };
}

const notch = 2 ** 0.2;
const near = (actual, expected) => assert(Math.abs(actual - expected) < 1e-9, `${actual} ≈ ${expected}`);

for (const scale of [CAMERA_ZOOM.minimumFitScale.compact, 0.004]) {
  test(`a gesture continues from an applied ${scale} camera without snapping to the user zoom floor`, () => {
    assert(scale < CAMERA_ZOOM.userZoomExtent[0], 'the probe fit lies below the ordinary zoom floor');
    const out = mount();
    out.apply(d3.zoomIdentity.translate(100, 40).scale(scale));
    out.wheel(100);
    near(d3.zoomTransform(out.svg).k, scale);
    const into = mount();
    into.apply(d3.zoomIdentity.translate(100, 40).scale(scale));
    into.wheel(-100);
    near(d3.zoomTransform(into.svg).k, scale * notch);
  });
}

test('a later ordinary fit restores the user zoom floor', () => {
  const { behavior, svg, wheel, apply } = mount();
  apply(d3.zoomIdentity.scale(CAMERA_ZOOM.minimumFitScale.compact));
  apply(d3.zoomIdentity.translate(30, 20).scale(0.3));
  assert.deepEqual(behavior.scaleExtent(), [...CAMERA_ZOOM.userZoomExtent]);
  wheel(100);
  near(d3.zoomTransform(svg).k, 0.3 / notch);
  for (let i = 0; i < 40; i++) wheel(100);
  near(d3.zoomTransform(svg).k, CAMERA_ZOOM.userZoomExtent[0]);
});

const makeCamera = () => {
  const svg = d3.select(new Element('svg'));
  const zoom = d3.zoom().extent([[0, 0], [1000, 800]]).touchable(false);
  const session = {
    svg, zoom, cameraRuntime: { applying: false, deferred: null },
    cameraAnimationRef: { current: null }, manualCameraRef: { current: null },
    activeStepIndex: 0, data: {}, derivationStagesSignature: 'copy stage',
    containerWidth: 1000, containerHeight: 800, reportViewError: rethrowViewError
  };
  return {
    redraw: () => {
      svg.selectAll('g').remove();
      const frame = svg.append('g');
      installCameraInteraction(session, frame, {});
      return frame;
    },
    move: (k, x = 0, y = 0) => svg.call(zoom.transform, d3.zoomIdentity.translate(x, y).scale(k))
  };
};

const queueCopy = frame => {
  const draws = [];
  const anchors = {
    content: { x: 100, y: 100 }, ordinary: { x: 800, y: 600 }, parasitic: { x: 1000, y: 800 }
  };
  queueCopyDrawings({
    g: frame, deferredAcceptedRelationDraws: draws, decorateRelationElement,
    acceptedEnclosureRequests: [], acceptedPartialCopyStrikeRequests: [], acceptedDeletionTerminalStrikeRequests: [],
    acceptedParasiticGapCopyRequests: [{
      contentNodeId: 'content', ordinaryGapNodeId: 'ordinary', parasiticGapNodeIds: ['parasitic'],
      emphasis: 'active', item: { familyId: 'parasitic-gap.copy', relationRef: { stageIndex: 2, relationIndex: 1 } }
    }],
    resolveOverlayAnchor: id => anchors[id],
    measuredShellBottom: id => anchors[id], measuredShellTop: id => anchors[id]
  });
  return () => {
    draws.forEach(draw => draw());
    installRelationHitTargets(frame);
    return frame.select('.babel-pg-copy-fork-layer');
  };
};

const drawingSnapshot = layer => descendants(layer.node()).map(node => ({ tag: node.tag, attrs: { ...node.attrs } }));

test('deferred copy junctions use the fitted camera regardless of the camera before fitting', () => {
  let expected;
  for (const previousZoom of [0.1, 0.4, 1, 4]) {
    const camera = makeCamera();
    const frame = camera.redraw();
    camera.move(previousZoom, 37, 81);
    const paint = queueCopy(frame);
    camera.move(0.4, 120, 60);
    const layer = paint();
    const marker = layer.select('.vr-overlay-marker');
    assert.equal(marker.attr('transform'), 'translate(292,244) scale(2.5)');
    assert.deepEqual(marker.selectAll('circle').nodes().map(node => [node.attrs.cx, node.attrs.cy, node.attrs.r]), [
      ['0', '0', '9'], ['0', '0', '6.5'], ['0', '0', '9'], ['0', '0', '6.5']
    ], 'shadow, ring and their hit targets share one local coordinate group');
    assert.equal(layer.attr('data-vr-owner-refs'), '2:1');
    const snapshot = drawingSnapshot(layer);
    if (expected) assert.deepEqual(snapshot, expected);
    else expected = snapshot;
  }
});

test('copy junctions retain their anchor and capped screen size through zoom, pan and Replay redraw', () => {
  const camera = makeCamera();
  let frame = camera.redraw();
  camera.move(0.4);
  let layer = queueCopy(frame)();
  const marker = layer.select('.vr-overlay-marker');
  const circles = marker.selectAll('circle').nodes().map(node => ({ ...node.attrs }));
  const paths = layer.selectAll('path').nodes().map(node => ({ ...node.attrs }));

  for (const [k, x, y, scale] of [[2, 31, -70, 0.5], [2, -113, 42, 0.5], [0.1, 0, 20, 3], [0.5, 23, 41, 2]]) {
    camera.move(k, x, y);
    assert.equal(frame.attr('transform'), `translate(${x},${y}) scale(${k})`);
    assert.equal(marker.attr('transform'), `translate(292,244) scale(${scale})`);
    assert.equal(marker.attr('data-vr-x'), '292');
    assert.equal(marker.attr('data-vr-y'), '244');
    assert.deepEqual(marker.selectAll('circle').nodes().map(node => ({ ...node.attrs })), circles);
    assert.deepEqual(layer.selectAll('path').nodes().map(node => ({ ...node.attrs })), paths);
    assert.equal(Number(marker.select('.babel-pg-copy-ring').attr('r')) * scale * k, k < 1 / 3 ? 19.5 * k : 6.5);
  }

  const beforeRedraw = drawingSnapshot(layer);
  frame = camera.redraw();
  layer = queueCopy(frame)();
  assert.deepEqual(drawingSnapshot(layer), beforeRedraw, 'seeking back to the same drawing at the retained camera preserves its size');
  camera.move(1, 50, 60);
  assert.equal(layer.select('.vr-overlay-marker').attr('transform'), 'translate(292,244) scale(1)', 'the current frame receives subsequent camera events');
});

const members = ['a', 'b', 'c', 'd', 'e'];
const compiled = compileRelationRenderPlan([{ statement: 'Test', stageRecord: 'Test',
  relations: [{ relation: 'Current forms', anchors: { verb: members }, values: { verbForm: members.map(() => 'past') } }],
  workspaceForest: members.map(id => ({ id, label: 'V', word: 'read' })) }]);
const plan = { ...compiled, frames: compiled.frames.map((frame, index) => index === 0
  ? { ...frame, items: visiblePlanFrameItems(compiled, 0, new Set([0])) } : frame) };
const positionFor = id => ({ x: members.indexOf(id) * 400, y: 0 });
const transform = node => {
  const [, x, y, scale] = node.attrs.transform.match(/^translate\(([^,]+),([^)]+)\) scale\(([^)]+)\)$/).map(Number);
  return { x, y, scale };
};

test('Fit re-places anchor-set badges for the scale it draws them at, and zoom keeps that spacing', () => {
  // The previous camera (zoom 1) paints the step; the stage's Fit zooms out to 0.5.
  const paintScale = markerScaleAtZoom(1), fitZoom = 0.5, fitScale = markerScaleAtZoom(fitZoom);
  const nominal = bindRelationPlanFrame(plan, 0, positionFor, { ...RELATION_BINDING_METRICS, markerScale: paintScale })
    .primitives.find(primitive => primitive.type === 'anchor-set-badge' && primitive.nodeId === 'b');
  // A label under b that its badge clears at the painting scale but not when drawn at the fitted one.
  const label = { x: nominal.x - 60, y: nominal.y + anchorSetBadgeOuterRadius() * paintScale + 4, width: 120, height: 40 };
  const options = { ...RELATION_BINDING_METRICS, markerScale: paintScale, badgeObstacles: [label] };
  const boundFrame = bindRelationPlanFrame(plan, 0, positionFor, options);
  const covers = ({ x, y }, scale) => {
    const r = anchorSetBadgeOuterRadius() * scale;
    return x + r > label.x && x - r < label.x + label.width && y + r > label.y && y - r < label.y + label.height;
  };
  const painted = boundFrame.primitives.find(primitive => primitive.type === 'anchor-set-badge' && primitive.nodeId === 'b');
  assert(!covers(painted, paintScale) && covers(painted, fitScale), 'the painting scale is the wrong reference for this Fit');

  const svg = d3.select(new Element('svg'));
  const zoom = d3.zoom().extent([[0, 0], [1600, 1000]]).touchable(false);
  const g = svg.append('g');
  installCameraInteraction({ svg, zoom, cameraRuntime: { applying: false, deferred: null },
    cameraAnimationRef: { current: null }, manualCameraRef: { current: null }, activeStepIndex: 0, data: {},
    derivationStagesSignature: 'stage', containerWidth: 1600, containerHeight: 1000, reportViewError: rethrowViewError }, g, {});
  const placement = createFallbackPlacement({
    fallbackMeasurements: { labels: [], obstacles: [], visibleLabels: [], visibleObstacles: [], labelFor: () => null, subtreeFor: () => null, bottom: 0 },
    boundFrame, markerScale: paintScale, badgeGap: RELATION_BINDING_METRICS.badgeGap, frameMaxNodeY: 0, animated: true,
    usesDerivationFrames: true, g, direction: 'ltr',
    placeAnchorSetBadges: scale => bindAnchorSetBadges(plan, 0, positionFor, { ...options, markerScale: scale })
  });
  const groups = new Map(boundFrame.primitives.flatMap(primitive => primitive.type === 'anchor-set-badge'
    ? [[primitive.nodeId, placement.drawBadge(primitive, g).node()]] : []));
  const rail = boundFrame.primitives.find(primitive => primitive.type === 'anchor-set-rail');
  placement.drawRail(rail, g);
  placement.fit(fitZoom, { x: 0, y: 0, width: 3200, height: 2000 });

  const fitted = transform(groups.get('b'));
  assert.equal(fitted.scale, fitScale, 'the badge is drawn at the fitted marker scale');
  assert(!covers(fitted, fitScale), `the fitted badge at ${fitted.y} clears the label`);
  const expected = bindAnchorSetBadges(plan, 0, positionFor, { ...options, markerScale: fitScale }).find(badge => badge.nodeId === 'b');
  assert.deepEqual([fitted.x, fitted.y], [expected.x, expected.y], 'it stands where the binder places it at that scale');
  assert.equal(expected.y, bindRelationPlanFrame(plan, 0, positionFor, { ...options, markerScale: fitScale })
    .primitives.find(primitive => primitive.type === 'anchor-set-badge' && primitive.nodeId === 'b').y, 'as binding the frame at that scale would');
  const stub = descendants(g.node()).find(node => (node.attrs.class || '').includes('babel-anchor-set-stub'));
  assert.match(stub.attrs.d, new RegExp(`M ${fitted.x} ${fitted.y + 9 * fitScale} V`), 'the join leaves the fitted badge');

  const drawn = [...groups.values()].map(node => node.attrs.transform);
  for (const k of [2, 0.1, fitZoom]) {
    svg.call(zoom.transform, d3.zoomIdentity.translate(30, -40).scale(k));
    assert.deepEqual([...groups.values()].map(node => node.attrs.transform), drawn,
      `manual zoom to ${k} keeps the fitted badges, which scale with the tree and its labels`);
  }
});

test('rails on bands 1 and 2 keep their joins on their painted badges through a Fit scale change and zoom', () => {
  // Three overlapping neutral lists take bands 0, 1 and 2 (anchorRailBands.ts).
  // Fit re-places each band's badges for the scale it draws them at, and each
  // rail's joins leave exactly those painted badges.
  const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
  const lists = [ids.slice(0, 5), ids.slice(1, 6), ids.slice(2, 7)];
  const stages = [{ statement: 'Test', stageRecord: 'Test',
    relations: lists.map((members, index) => ({ relation: `List ${index}`, anchors: { members } })),
    workspaceForest: ids.map(id => ({ id, label: 'V', word: 'read' })) }, { statement: 'Next', stageRecord: 'Next', relations: [],
    workspaceForest: ids.map(id => ({ id, label: 'V', word: 'read' })) }];
  const banded = compileRelationRenderPlan(stages);
  const items = visiblePlanFrameItems(banded, 1, null, null);
  assert.deepEqual(items.filter(item => item.kind === 'anchor-set').map(item => item.railBand ?? 0), [0, 1, 2]);
  const bandedPlan = { ...banded, frames: banded.frames.map((frame, index) => index === 1 ? { ...frame, items } : frame) };
  const at = id => ({ x: ids.indexOf(id) * 400, y: 0 });
  const paintScale = markerScaleAtZoom(1), fitZoom = 0.5, fitScale = markerScaleAtZoom(fitZoom);
  const nominal = bindRelationPlanFrame(bandedPlan, 1, at, { ...RELATION_BINDING_METRICS, markerScale: paintScale }).primitives
    .filter(primitive => primitive.type === 'anchor-set-badge' && primitive.nodeId === 'd');
  // A label under d's band-1 badge at the fitted scale, which Fit must clear.
  const band1 = nominal.find(badge => badge.stackIndex === 1);
  const label = { x: band1.x - 60, y: band1.y + anchorSetBadgeOuterRadius() * paintScale + 4, width: 120, height: 200 };
  const options = { ...RELATION_BINDING_METRICS, markerScale: paintScale, badgeObstacles: [label] };
  const boundFrame = bindRelationPlanFrame(bandedPlan, 1, at, options);

  const svg = d3.select(new Element('svg'));
  const zoom = d3.zoom().extent([[0, 0], [1600, 1000]]).touchable(false);
  const g = svg.append('g');
  installCameraInteraction({ svg, zoom, cameraRuntime: { applying: false, deferred: null },
    cameraAnimationRef: { current: null }, manualCameraRef: { current: null }, activeStepIndex: 0, data: {},
    derivationStagesSignature: 'stage', containerWidth: 1600, containerHeight: 1000, reportViewError: rethrowViewError }, g, {});
  const placement = createFallbackPlacement({
    fallbackMeasurements: { labels: [], obstacles: [], visibleLabels: [], visibleObstacles: [], labelFor: () => null, subtreeFor: () => null, bottom: 0 },
    boundFrame, markerScale: paintScale, badgeGap: RELATION_BINDING_METRICS.badgeGap, frameMaxNodeY: 0, animated: false,
    usesDerivationFrames: true, g, direction: 'ltr',
    placeAnchorSetBadges: scale => bindAnchorSetBadges(bandedPlan, 1, at, { ...options, markerScale: scale })
  });
  const badgeNodes = new Map(boundFrame.primitives.flatMap(primitive => primitive.type === 'anchor-set-badge'
    ? [[primitive, placement.drawBadge(primitive, g).node()]] : []));
  const rails = boundFrame.primitives.filter(primitive => primitive.type === 'anchor-set-rail');
  assert.deepEqual(rails.map(rail => rail.lane), [0, 1, 2]);
  const stubs = rails.map(rail => {
    const host = g.append('g');
    placement.drawRail(rail, host);
    return descendants(host.node()).find(node => (node.attrs.class || '').includes('babel-anchor-set-stub'));
  });
  placement.fit(fitZoom, { x: 0, y: 0, width: 3200, height: 2000 });

  const painted = badge => transform(badgeNodes.get(badge));
  const fittedBadges = bindAnchorSetBadges(bandedPlan, 1, at, { ...options, markerScale: fitScale });
  const moved = fittedBadges.find(badge => badge.nodeId === 'd' && badge.stackIndex === 1);
  assert.notEqual(moved.y - band1.y, (2 * RELATION_BINDING_METRICS.badgeGap) * (fitScale - paintScale),
    'the band-1 badge clears the label, so the nominal offset formula would miss it');
  const joins = () => stubs.map(stub => stub.attrs.d);
  rails.forEach((rail, index) => {
    const own = rail.anchors.map(anchor => painted(anchor));
    assert(own.every(at => at.scale === fitScale), `band ${index}: badges drawn at the fitted scale`);
    const expected = own.map(({ x, y }) => `M ${x} ${y + anchorSetBadgeRadius() * fitScale} V`);
    const segments = joins()[index].split(/(?=M )/).map(segment => segment.replace(/ V .*$/, ' V').trim());
    assert.deepEqual(segments, expected, `band ${index}: every join leaves its own painted badge`);
    rail.anchors.forEach((anchor, entry) => {
      const bound = fittedBadges.find(badge => badge.itemIndex === anchor.itemIndex && badge.nodeId === anchor.nodeId
        && badge.stackIndex === anchor.stackIndex);
      assert.deepEqual([own[entry].x, own[entry].y], [bound.x, bound.y], `band ${index}: the painted badge is the bound one`);
    });
  });
  const radius = anchorSetBadgeOuterRadius() * fitScale;
  const placed = [...badgeNodes.values()].map(transform);
  placed.forEach((left, index) => placed.slice(index + 1).forEach(right => assert(
    Math.abs(left.x - right.x) >= 2 * radius || Math.abs(left.y - right.y) >= 2 * radius, 'no two numerals overlap')));

  const settled = [[...badgeNodes.values()].map(node => node.attrs.transform), joins()];
  for (const k of [2, 0.1, fitZoom]) {
    svg.call(zoom.transform, d3.zoomIdentity.translate(30, -40).scale(k));
    assert.deepEqual([[...badgeNodes.values()].map(node => node.attrs.transform), joins()], settled,
      `manual zoom to ${k} keeps every band's badges and joins together`);
  }
});
