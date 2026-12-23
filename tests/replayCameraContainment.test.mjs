import * as d3 from 'd3';
import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { fitTreeCamera } from '../components/renderer/frameCamera.ts';
import { availableTreeViewport, containCamera } from '../components/treeViewport.ts';
import {
  STAGE_CAMERA_PADDING,
  buildStageCameraBounds,
  measureStagePlaqueSpace,
  buildStageCameraFit
} from '../replay/stageCamera.ts';
import { createCameraHarness } from './helpers/cameraHarness.mjs';
import { createSvgDom } from './helpers/svgDom.mjs';
import { animateReplayCamera, CAMERA_GLIDE_MS } from '../components/replayCameraMotion.ts';
import { rawCases } from '../docs/design/visual-relations-lab-cards.ts';
import { toRendererStages } from '../docs/design/visual-relations-lab-adapter.ts';
import { prepareReplay } from '../replay/prepareReplay.ts';
import { buildRenderableDerivationCanvasData, indexHierarchyNodesByIdAndAliases } from '../replay/replayCanvas.ts';
import { bindingDomainTreeRect } from '../replay/relations/bindingDomainGeometry.ts';
import { trajectoryPlaqueObstacles } from '../replay/relations/trajectoryObstacles.ts';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildReplayPlayback } from '../replay/replaySnapshot.ts';

const { Element, restore } = createSvgDom();
after(restore);

// A supplied harness keeps one session across steps; with motion enabled, the
// returned pose is an animation's first frame.
function camera(input) {
  const harness = input.harness ?? createCameraHarness(Element, { ...input, animated: true });
  harness.session.activeStepIndex = input.step ?? 0;
  const painted = harness.run(() => fitTreeCamera({ session: harness.session, layout: {
    relationRenderPlan: null, activeDerivationFrameIndex: input.stage ?? 0, completedReplayStep: input.completed,
    stageCameraBounds: input.bounds, stagePlaqueContainmentBounds: input.plaques ?? null,
    uiBounds: input.uiBounds, g: harness.group,
    derivationFrameFitNodes: [{}], overlayFitBounds: null, visibleNodes: input.nodes ?? []
  } }));
  if (!input.harness) {
    assert.deepEqual(harness.session.cameraRuntime.deferred, painted,
      'deferred panels use the destination or retained manual camera');
  }
  return painted;
}

const enclosed = (transform, bounds, view) => {
  assert(transform.x + bounds.minX * transform.k >= view.left - 1e-7);
  assert(transform.x + bounds.maxX * transform.k <= view.right + 1e-7);
  assert(transform.y + bounds.minY * transform.k >= view.top - 1e-7);
  assert(transform.y + bounds.maxY * transform.k <= view.bottom + 1e-7);
};

for (const [width, height, panelTop] of [[1596, 996, 721], [390, 844, 585]]) {
  for (const withPlaques of [false, true]) {
    test(`${width}px: sequential Replay keeps both edge-label margins${withPlaques ? ' and plaques' : ''}`, () => {
      const uiBounds = { headerBottom: 64, panelTop };
      const view = availableTreeViewport(width, height, uiBounds);
      // Saved French geometry; the left-edge control mirrors the same failure
      // observed in the saved parasitic-gap Replay.
      const bounds = { minX: 290, maxX: 6670, minY: 0, maxY: 2470 };
      const plaques = withPlaques ? { ...bounds, maxY: 2725 } : null;
      const envelope = { minX: 70, maxX: 6890, minY: -160, maxY: withPlaques ? 2725 : 2630 };
      const data = {};
      const input = { bounds, plaques, width, height, uiBounds, data, step: 0, auto: { current: null } };
      const direct = camera(input);
      enclosed(direct, envelope, view);
      for (const side of ['left', 'right']) {
        const previous = { ...direct, x: side === 'left'
          ? view.left - bounds.minX * direct.k
          : view.right - bounds.maxX * direct.k };
        const auto = { current: { ...input.auto.current, transform: previous } };
        const next = camera({ ...input, auto, step: 1 });
        enclosed(next, envelope, view);
        assert.equal(next.k, direct.k, 'recover the margin by panning, without shrinking');
        assert.notEqual(next.x, previous.x, 'a terminal centre at the edge is insufficient containment');
        for (let step = 2; step < 7; step++) {
          assert.deepEqual(camera({ ...input, auto, step }), next, 'one camera throughout the same authored stage');
        }
      }
    });
  }

  test(`${width}px: containment preserves a user-controlled camera`, () => {
    const data = {}, uiBounds = { headerBottom: 64, panelTop };
    const bounds = { minX: 290, maxX: 6670, minY: 0, maxY: 2470 };
    const transform = d3.zoomIdentity.translate(-450, 98).scale(0.7);
    const manual = { current: { data, signature: 'saved-stage-records', width, height, transform } };
    const input = { bounds, plaques: { ...bounds, maxY: 2725 }, width, height, uiBounds,
      data, step: 0, auto: { current: null }, manual };
    assert.deepEqual(camera(input), transform);
    assert.deepEqual(camera({ ...input, step: 1 }), transform, 'Next does not replace manual pan or zoom');
  });
}

// Saved GPT-6 Astra/high geometry for "The man whose car was stolen called the
// police." at Replay frames 20 and 21: [x, y, parent]. Stage 2 lays out the same
// syntax in its own coordinates, thousands of units from where stage 1 drew it,
// and passive movement reattaches carDP from V' to the new IP.
const whoseRelative = {
  stage1: { minX: 357.5, minY: 220, maxX: 1927.5, maxY: 2110 },
  stage2: { minX: 4510.375, minY: 1980, maxX: 6224.625, maxY: 3430 },
  frame20: { relativeIBar: [1140, 220, null], was: [877.5, 440, 'relativeIBar'], passiveVP: [1402.5, 440, 'relativeIBar'],
    'was::__leaf': [877.5, 660, 'was'], passiveVBar: [1402.5, 660, 'passiveVP'], stolen: [1140, 880, 'passiveVBar'],
    carDP: [1665, 880, 'passiveVBar'], 'stolen::__leaf': [1140, 1100, 'stolen'], carDBar: [1665, 1100, 'carDP'],
    whose: [1402.5, 1320, 'carDBar'], carNP: [1927.5, 1320, 'carDBar'], 'whose::__leaf': [1402.5, 1540, 'whose'],
    carNBar: [1927.5, 1540, 'carNP'], car: [1927.5, 1760, 'carNBar'], 'car::__leaf': [1927.5, 1980, 'car'] },
  frame21: { relativeIP: [5295, 1980, null], carDP: [5004.375, 2200, 'relativeIP'],
    relativeIBar: [5585.625, 2200, 'relativeIP'], carDBar: [5004.375, 2420, 'carDP'], was: [5323.125, 2420, 'relativeIBar'],
    passiveVP: [5848.125, 2420, 'relativeIBar'], whose: [4741.875, 2640, 'carDBar'], carNP: [5266.875, 2640, 'carDBar'],
    'was::__leaf': [5323.125, 2640, 'was'], passiveVBar: [5848.125, 2640, 'passiveVP'],
    'whose::__leaf': [4741.875, 2860, 'whose'], carNBar: [5266.875, 2860, 'carNP'], stolen: [5660.625, 2860, 'passiveVBar'],
    themeTrace: [6035.625, 2860, 'passiveVBar'], car: [5266.875, 3080, 'carNBar'],
    'stolen::__leaf': [5660.625, 3080, 'stolen'], 'car::__leaf': [5266.875, 3300, 'car'] }
};
const { stage1, stage2, frame20, frame21 } = whoseRelative;
// Painted hierarchy nodes, as the frame camera reads them.
const paintedNodes = points => Object.entries(points).map(([id, [x, y, parent]]) =>
  ({ __vizId: id, x, y, parent: parent && { __vizId: parent } }));
const onScreen = (pose, [x, y]) => [pose.x + x * pose.k, pose.y + y * pose.k];
const unmoved = ['relativeIBar', 'was', 'was::__leaf', 'passiveVP', 'passiveVBar'];
const whoseCamera = (width, height, uiBounds) => (auto, step, stage, bounds, points, harness) =>
  camera({ bounds, width, height, uiBounds, data: whoseRelative, step, stage, nodes: paintedNodes(points), auto, harness });

test('1440px: Next into a stage with moved coordinates carries the view with its unmoved syntax', () => {
  const uiBounds = { headerBottom: 57, panelTop: 564, right: 16 };
  const at = whoseCamera(1440, 840, uiBounds), auto = { current: null };
  const previous = at(auto, 19, 0, stage1, frame20);
  const entered = at(auto, 20, 1, stage2, frame21);
  assert.equal(entered.k, previous.k, 'forward playback does not zoom in');
  enclosed(entered, { minX: stage2.minX - STAGE_CAMERA_PADDING.x, maxX: stage2.maxX + STAGE_CAMERA_PADDING.x,
    minY: stage2.minY - STAGE_CAMERA_PADDING.y, maxY: stage2.maxY + STAGE_CAMERA_PADDING.y }, availableTreeViewport(1440, 840, uiBounds));
  for (const id of unmoved) {
    assert(Math.abs(onScreen(entered, frame21[id])[0] - onScreen(previous, frame20[id])[0]) < 1e-6,
      `${id} keeps its column; only containment pans the view, instead of parking it at the edge`);
  }
  for (let step = 21; step < 24; step++) {
    assert.deepEqual(at(auto, step, 1, stage2, frame21), entered, 'one camera throughout the same authored stage');
  }
  for (const step of [22, 21, 20]) {
    assert.deepEqual(at(auto, step, 1, stage2, frame21), entered, `Prev to frame ${step + 1} keeps the stage camera`);
  }
});

test('390px control: a new stage that needs a smaller scale settles on its own fit', () => {
  const at = whoseCamera(390, 844, { headerBottom: 72, panelTop: 585, right: 72 }), auto = { current: null };
  const direct = at({ current: null }, 20, 1, stage2, frame21);
  at(auto, 19, 0, stage1, frame20);
  for (let step = 20; step < 24; step++) assert.deepEqual(at(auto, step, 1, stage2, frame21), direct);
});

test('1440px: a stage entry that the accepted view leaves flush against one edge takes the stage fit', () => {
  const width = 1440, height = 840, uiBounds = { headerBottom: 57, panelTop: 564, right: 16 };
  const at = whoseCamera(width, height, uiBounds);
  // The earlier stage reserved its extra room only above and left of the same syntax.
  const lopsided = { ...stage2, minX: stage2.minX - 600, minY: stage2.minY - 900 };
  const { themeTrace: _added, ...unchanged } = frame21;
  const auto = { current: null };
  const accepted = at(auto, 19, 0, lopsided, unchanged);
  const view = availableTreeViewport(width, height, uiBounds);
  const gaps = pose => [pose.x + (stage2.minX - STAGE_CAMERA_PADDING.x) * pose.k - view.left,
    view.right - pose.x - (stage2.maxX + STAGE_CAMERA_PADDING.x) * pose.k,
    pose.y + (stage2.minY - STAGE_CAMERA_PADDING.y) * pose.k - view.top,
    view.bottom - pose.y - (stage2.maxY + STAGE_CAMERA_PADDING.y) * pose.k];
  const [left, right, top, bottom] = gaps(accepted);
  assert(Math.max(Math.abs(left - right) / (view.right - view.left), Math.abs(top - bottom) / (view.bottom - view.top)) > 0.25,
    'the accepted view would leave the new stage to one side');
  assert.deepEqual(at(auto, 20, 1, stage2, frame21), at({ current: null }, 20, 1, stage2, frame21), 'Next settles on the stage fit');
});

for (const [width, height, uiBounds] of [[1440, 840, { headerBottom: 57, panelTop: 564, right: 16 }],
  [390, 844, { headerBottom: 72, panelTop: 585, right: 72 }]]) {
  const at = whoseCamera(width, height, uiBounds);

  // Control: an earlier stage reserved more room on every side of the same syntax.
  const earlier = { minX: stage2.minX - 300, maxX: stage2.maxX + 300, minY: stage2.minY - 450, maxY: stage2.maxY + 450 };

  test(`${width}px: shared syntax at unchanged coordinates still keeps the accepted view on stage entry`, () => {
    const { themeTrace: _added, ...unchanged } = frame21;
    const auto = { current: null };
    const accepted = at(auto, 19, 0, earlier, unchanged);
    const entered = at(auto, 20, 1, stage2, frame21);
    assert.deepEqual(entered, accepted, 'forward playback does not zoom in merely because the new stage has room');
    assert(entered.k < at({ current: null }, 20, 1, stage2, frame21).k, 'direct selection still fits the stage');
  });

  test(`${width}px: Prev within a stage keeps its retained camera; Prev into an earlier stage refits`, () => {
    const { themeTrace: _added, ...unchanged } = frame21;
    const auto = { current: null };
    at(auto, 19, 0, earlier, unchanged);
    const retained = at(auto, 20, 1, stage2, frame21);
    for (const step of [21, 22, 21, 20]) {
      assert.deepEqual(at(auto, step, 1, stage2, frame21), retained, `frame ${step + 1} keeps the stage camera`);
    }
    assert.deepEqual(at(auto, 19, 0, earlier, unchanged), at({ current: null }, 19, 0, earlier, unchanged));
  });

  test(`${width}px: Prev out of the completed last Stage Record refits instead of keeping its pose`, () => {
    // The completed record's own fit here frames more than its stage's earlier steps need.
    const completedBounds = { ...stage2, minX: stage2.minX - 600, minY: stage2.minY - 900 };
    const auto = { current: null };
    const final = camera({ bounds: completedBounds, width, height, uiBounds, data: whoseRelative, step: 23, stage: 1,
      completed: 23, nodes: paintedNodes(frame21), auto });
    const back = at(auto, 22, 1, stage2, frame21);
    assert.deepEqual(back, at({ current: null }, 22, 1, stage2, frame21), 'Prev settles on the stage fit');
    assert.notDeepEqual(back, final);
  });

  test(`${width}px: an animated step into a new stage first paints its unmoved syntax where it was`, () => {
    const harness = createCameraHarness(Element, { width, height, data: whoseRelative, animated: true, reducedMotion: false });
    const previous = at(undefined, 19, 0, stage1, frame20, harness);
    const first = at(undefined, 20, 1, stage2, frame21, harness);
    const auto = { current: null };
    at(auto, 19, 0, stage1, frame20);
    const settled = at(auto, 20, 1, stage2, frame21);
    assert.deepEqual(harness.session.cameraRuntime.deferred, settled, 'the animation is aimed at the settled pose');
    assert.equal(first.k, previous.k, 'the camera begins at the painted scale');
    for (const id of unmoved) {
      const [x, y] = onScreen(first, frame21[id]), [oldX, oldY] = onScreen(previous, frame20[id]);
      assert(Math.hypot(x - oldX, y - oldY) < 1e-6, `${id} first paints where stage 1 showed it`);
    }
    for (const id of Object.keys(frame20)) {
      const [x, y] = onScreen(first, frame21[id]);
      assert(x >= 0 && x <= width && y >= 0 && y <= height, `${id} stays on the canvas, including the moved DP`);
    }
    harness.advance(CAMERA_GLIDE_MS);
    assert.deepEqual(harness.paints.at(-1), settled, 'the animation finishes at the settled pose');
    assert.equal(harness.session.svgRef.current.getAttribute('data-babel-camera-settled-step'), '20');
    assert.equal(harness.frames.size, 0);
  });

  test(`${width}px: rapid Next and Prev across the stage boundary cancel and then settle`, () => {
    const harness = createCameraHarness(Element, { width, height, data: whoseRelative, animated: true, reducedMotion: false });
    const settledStep = () => harness.session.svgRef.current.getAttribute('data-babel-camera-settled-step');
    // Each Replay draw cancels the previous draw's camera animation before painting.
    const step = (index, stage, bounds, points) => {
      harness.run(() => harness.session.cameraRuntime.cancel?.());
      return at(undefined, index, stage, bounds, points, harness);
    };
    const stage1Fit = step(19, 0, stage1, frame20);
    assert.equal(settledStep(), '19', 'the first frame has no animation');
    const start = step(20, 1, stage2, frame21);
    const destination = harness.session.cameraRuntime.deferred;
    assert.equal(settledStep(), null);
    assert.equal(harness.frames.size, 1);
    harness.advance(180);
    const midway = harness.paints.at(-1);
    for (const axis of ['x', 'y', 'k']) {
      assert(midway[axis] >= Math.min(start[axis], destination[axis]) - 1e-9
        && midway[axis] <= Math.max(start[axis], destination[axis]) + 1e-9, `midway ${axis} lies on the path`);
    }
    assert.notDeepEqual(midway, destination, 'the animation is still running');
    const back = step(19, 0, stage1, frame20);
    assert.equal(harness.frames.size, 1, 'Prev cancels the unfinished animation and starts one');
    for (const id of unmoved) {
      const [x, y] = onScreen(back, frame20[id]), [oldX, oldY] = onScreen(midway, frame21[id]);
      assert(Math.hypot(x - oldX, y - oldY) < 1e-6, `${id} begins Prev where the interrupted camera showed it`);
    }
    harness.advance(CAMERA_GLIDE_MS);
    assert.deepEqual(harness.paints.at(-1), stage1Fit, 'Prev settles on the stage 1 fit');
    assert.equal(settledStep(), '19');
    assert.equal(harness.frames.size, 0);
    assert.equal(harness.session.cameraAnimationRef.current, null);
  });
}

function clock() {
  let now = 0, next = 0;
  const pending = new Map();
  return {
    now: () => now, request: callback => { pending.set(++next, callback); return next; },
    cancel: id => pending.delete(id),
    advance(time) { now = time; const callbacks = [...pending.values()]; pending.clear(); callbacks.forEach(callback => callback(now)); },
    get pending() { return pending.size; }
  };
}

test('a camera fit travels continuously and reaches the exact requested transform', () => {
  const timer = clock(), poses = []; let finished = 0;
  const from = { x: -257, y: 62, k: .211 }, to = { x: 211, y: 202, k: .141 };
  animateReplayCamera(from, to, 360, pose => poses.push(pose), () => finished++, timer);
  assert.deepEqual(poses[0], from, 'the new scene starts with the currently painted camera');
  for (let time = 16; time < 360; time += 16) timer.advance(time);
  assert.equal(finished, 0);
  assert(poses.length > 20);
  for (let i = 1; i < poses.length; i++) {
    const a = poses[i - 1], b = poses[i];
    assert(b.x > a.x && b.y > a.y && b.k < a.k);
    const displacement = Math.abs((b.x + 1510 * b.k) - (a.x + 1510 * a.k));
    assert(displacement < 30, 'the reported Korean node does not jump hundreds of pixels in one paint');
  }
  timer.advance(360);
  assert.deepEqual(poses.at(-1), to);
  assert.equal(finished, 1);
  assert.equal(timer.pending, 0);
});

test('a gesture or a new Replay step cancels the old fit without a final snap', () => {
  const timer = clock(), poses = []; let finished = 0;
  const stop = animateReplayCamera({ x: 0, y: 0, k: 1 }, { x: 100, y: 50, k: .5 }, 360,
    pose => poses.push(pose), () => finished++, timer);
  timer.advance(120); stop(); const last = poses.at(-1);
  timer.advance(500);
  assert.equal(poses.at(-1), last);
  assert.equal(finished, 0);
  assert.equal(timer.pending, 0);
});

test('reduced motion and an unchanged camera finish synchronously without scheduling frames', () => {
  for (const [to, duration] of [[{ x: 100, y: 50, k: .5 }, 0], [{ x: 0, y: 0, k: 1 }, 360]]) {
    const timer = clock(), poses = []; let finished = 0;
    animateReplayCamera({ x: 0, y: 0, k: 1 }, to, duration, pose => poses.push(pose), () => finished++, timer);
    assert.deepEqual(poses, [to]); assert.equal(finished, 1); assert.equal(timer.pending, 0);
  }
});

// Stage cameras that left relation marks under the Replay controls (Orchard
// cards K and G3, reproduced in the app at 1600×1200 and 1440×900).
const prepare = code => {
  const card = rawCases.find(item => item.archetype.startsWith(code));
  const derivationStages = toRendererStages(card.derivationStages);
  const prepared = prepareReplay({ derivationStages, sentence: card.sentence, includePlayback: true });
  return { derivationStages, steps: prepared.playbackSteps, plan: prepared.relationRenderPlan };
};
const stageInput = ({ derivationStages, steps, plan }, stageIndex, width, height) => ({ steps, stageIndex, plan, width, height,
  completedCanvas: buildRenderableDerivationCanvasData(derivationStages[stageIndex].workspaceForest) });

test('a long movement curve that bows past the stage margin widens the stage camera by that excess', () => {
  const card = prepare('K.');
  let checked = 0;
  card.derivationStages.forEach((_, stageIndex) => {
    const input = stageInput(card, stageIndex, 1596, 1076);
    const bounds = buildStageCameraBounds(input);
    const trajectories = input.plan.frames[stageIndex].items.filter(item => item.kind === 'trajectory');
    for (const { nodes } of measureStagePlaqueSpace(input).scenes) {
      // The binder's actual routes, sampled into boxes with 5 units of stroke room.
      for (const box of trajectoryPlaqueObstacles(input.plan, stageIndex, trajectories, indexHierarchyNodesByIdAndAliases(nodes))) {
        assert(box.y + box.height - 5 <= bounds.maxY + STAGE_CAMERA_PADDING.y + 1e-6,
          `stage ${stageIndex + 1}: a curve reaches ${Math.round(box.y + box.height - 5)}, past the fitted ${Math.round(bounds.maxY + STAGE_CAMERA_PADDING.y)}`);
        checked++;
      }
    }
  });
  assert(checked > 0, 'the card draws its movement curves');
});

test('argument-sharing ovals stay in the view their tree-first stage camera contains', () => {
  const card = prepare('G3.');
  const stageIndex = card.derivationStages.length - 1;
  for (const [width, height] of [[1436, 718], [1596, 1076], [386, 528]]) {
    const input = stageInput(card, stageIndex, width, height);
    const ordinary = buildStageCameraBounds({ ...input, includeOverlays: false });
    const containment = buildStageCameraBounds({ ...input, includeOverlays: false, includePlaques: true, includeDomainEnclosures: true });
    const view = availableTreeViewport(width, height, { headerBottom: 80, panelTop: height - 230 });
    const k = Math.min(1, (view.right - view.left) / (ordinary.maxX - ordinary.minX + 2 * STAGE_CAMERA_PADDING.x),
      (view.bottom - view.top) / (ordinary.maxY - ordinary.minY + 2 * STAGE_CAMERA_PADDING.y));
    const fit = { k, x: (view.left + view.right) / 2 - (ordinary.minX + ordinary.maxX) * k / 2,
      y: (view.top + view.bottom) / 2 - (ordinary.minY + ordinary.maxY) * k / 2 };
    const camera = containCamera(fit, {
      minX: Math.min(containment.minX, ordinary.minX - STAGE_CAMERA_PADDING.x), maxX: Math.max(containment.maxX, ordinary.maxX + STAGE_CAMERA_PADDING.x),
      minY: Math.min(containment.minY, ordinary.minY - STAGE_CAMERA_PADDING.y), maxY: Math.max(containment.maxY, ordinary.maxY + STAGE_CAMERA_PADDING.y)
    }, view);
    const domains = input.plan.frames[stageIndex].items.filter(item => item.familyId === 'argument-sharing.domains' && item.kind === 'domain-mark');
    assert.equal(domains.length, 2);
    for (const { nodes } of measureStagePlaqueSpace(input).scenes) {
      const byId = indexHierarchyNodesByIdAndAliases(nodes), visible = new Set(nodes);
      for (const domain of domains) {
        // The painted oval (sharingDrawing.ts): label ink padded and widened by √2, tilted 10°.
        const members = [domain.rootNodeId, domain.sharedNodeId].flatMap(id => byId.get(id)?.descendants() ?? []);
        const rect = bindingDomainTreeRect(members.filter(node => visible.has(node)));
        if (!rect) continue;
        const rx = (rect.width / 2 + 18) * Math.SQRT2, ry = (rect.height / 2 + 16) * Math.SQRT2, angle = Math.PI / 18;
        const bottom = rect.y + rect.height / 2 + Math.hypot(rx * Math.sin(angle), ry * Math.cos(angle));
        assert(camera.y + bottom * camera.k <= view.bottom + 1e-6,
          `${width}×${height}: an oval reaches ${Math.round(camera.y + bottom * camera.k - view.bottom)}px under the controls`);
      }
    }
  }
});

const root = fileURLToPath(new URL('..', import.meta.url));
const ref = { stageIndex: 0, relationIndex: 0, relation: 'Fixture', anchors: {} };
const label = 'gender: feminine; number: plural; person: third';

function fit(measurePlaqueText) {
  const tree = { id: 'root', label: 'XP', children: [
    { id: 'a', label: 'A', word: 'one', children: [] },
    { id: 'b', label: 'B', word: 'two', children: [] }
  ] };
  const stage = { statement: 'Test', stageRecord: 'Test', workspaceForest: [tree], relations: [] };
  const steps = buildReplayPlayback({ sentence: 'one two', analyses: [{ tree, derivationStages: [stage] }] }).steps;
  const item = { kind: 'undirected-link', linkStyle: 'feature-sharing', label, pairs: [{ fromNodeId: 'a', toNodeId: 'b' }], relationRef: ref };
  return buildStageCameraFit({ steps, stageIndex: 0, completedCanvas: steps.at(-1).replayCanvasData,
    plan: { frames: [{ items: [item] }] }, width: 800, height: 700, plaqueSchedule: { stages: [new Map()], steps: new Map() },
    measurePlaqueText, measureCategoryText: undefined, measureTreeInk: undefined, treeLabelRuns: undefined, measureTreeLabel: undefined });
}

test('the stage camera fit sizes native plaques with the text measure the painter uses', () => {
  const narrow = fit(text => ({ width: [...text].length * 8, ascent: 25, descent: 7 })).bounds;
  const wide = fit(text => ({ width: [...text].length * 40, ascent: 25, descent: 7 })).bounds;
  // Wider text wraps the shared-feature plaque onto more lines below the words.
  assert(wide.maxY > narrow.maxY, 'measured plaque text must reach the camera bounds');
});

const sources = directory => readdirSync(path.join(root, directory), { recursive: true, withFileTypes: true })
  .filter(entry => entry.isFile() && /\.(ts|tsx|mjs)$/u.test(entry.name))
  .map(entry => path.relative(root, path.join(entry.parentPath, entry.name)));

test('the app and offline audit cannot bypass the shared fit by calling buildStageCameraBounds directly', () => {
  // A second call site could pass different inputs, so the audit would verify a camera the app never fits.
  for (const file of [...sources('components'), ...sources('scripts')]) {
    assert.doesNotMatch(readFileSync(path.join(root, file), 'utf8'), /buildStageCameraBounds\s*\(/u,
      `${file} must fit through buildStageCameraFit`);
  }
});
