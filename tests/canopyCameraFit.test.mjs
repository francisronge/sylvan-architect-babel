import assert from 'node:assert/strict';
import test from 'node:test';
import { CAMERA_ZOOM } from '../replay/rendererMetrics.ts';
import { checkCanopyPlacement } from './helpers/cameraInvariants.mjs';
import { CAMERA_VIEWPORTS, fitCanopyCamera } from './helpers/cameraTrace.mjs';
import { fixtureRecord } from './helpers/replayInvariantCorpus.mjs';
import {
  prepareVisualRecord,
  compareCanopyToFinalFrame,
  layoutMeasuredScenes,
  VIEWPORTS
} from './helpers/visualFrames.mjs';
import * as d3 from 'd3';
import {
  canopyPlacesInReplayFrame,
  placeCanopy,
  selectCanopyReplayFrame
} from '../components/renderer/frameTreeLayout.ts';
import { applyVizIds, getNodeId } from '../replay/displayIdentity.ts';
import { buildDerivationCanvasData, buildRenderableCommittedCanvasData } from '../replay/replayCanvas.ts';
import fs from 'node:fs';
import { prepareReplay } from '../replay/prepareReplay.ts';
import { buildStageCameraBounds, buildStageLayoutGroups, stageTreeLayoutSize } from '../replay/stageCamera.ts';
import { buildStageCoordinateReservations } from '../replay/stageCoordinates.ts';
import { layoutSyntaxTree } from '../replay/treeLayout.ts';

const visualOf = id => prepareVisualRecord(fixtureRecord(id));

// The widest committed Canopy, about 16,700 tree units across: wider than the
// smallest Replay fit scale shows in a narrow desktop pane or on a phone. The
// camera audit checks canopy-placement on every fixture at desktop and mobile.
const WIDE = 'replay-regressions/successive-cyclic-source.json#/cases/0';
const NARROW = [
  ['a narrow desktop pane', { name: 'pane-990', width: 990, height: 820 }],
  ['mobile', CAMERA_VIEWPORTS.find(({ name }) => name === 'mobile')]
];

const fitted = new Map();
function wideCanopy(viewport) {
  if (!fitted.has(viewport)) fitted.set(viewport, fitCanopyCamera(visualOf(WIDE), viewport));
  return fitted.get(viewport);
}
for (const [where, viewport] of NARROW) test(`the Canopy of a wide tree fits whole and centred in ${where}`, () => {
  const canopy = wideCanopy(viewport);
  assert.deepEqual(checkCanopyPlacement(canopy), []);
  const floor = CAMERA_ZOOM.minimumFitScale[viewport.width < 500 ? 'compact' : 'regular'];
  assert(canopy.pose.k < floor, `the fit goes below Replay's minimum fit scale (k ${canopy.pose.k} < ${floor})`);
  // Wheel and pinch zoom continue from the fitted scale instead of snapping to the user floor.
  assert.equal(canopy.extent[0], Math.min(CAMERA_ZOOM.userZoomExtent[0], canopy.pose.k));
  assert.equal(canopy.extent[1], CAMERA_ZOOM.userZoomExtent[1]);
});

test('control: canopy-placement reports a clipped and an off-centre Canopy', () => {
  const canopy = wideCanopy(NARROW[0][1]), { view, pose } = canopy;
  const centre = { x: (view.left + view.right) / 2, y: (view.top + view.bottom) / 2 };
  const zoomed = { k: pose.k * 1.2, x: centre.x + (pose.x - centre.x) * 1.2, y: centre.y + (pose.y - centre.y) * 1.2 };
  assert.deepEqual(checkCanopyPlacement({ ...canopy, pose: zoomed }).map(({ subtype }) => subtype), ['clipped']);
  const low = checkCanopyPlacement({ ...canopy, pose: { ...pose, y: pose.y + 30 } });
  assert.deepEqual(low.map(({ subtype, measure }) => [subtype, measure]), [['off-centre', 30]]);
});

const mia = fixtureRecord('normalized/mia-laughed.xbar.json#/analyses/0');
const viewports = VIEWPORTS.filter(({ name }) => name === 'desktop' || name === 'mobile');

test('control: canopy-final-frame reports a moved, a missing and an unknown Canopy node', () => {
  const visual = prepareVisualRecord(mia);
  const desktop = viewports[0], frame = layoutMeasuredScenes(visual, desktop).scenes.at(-1).nodes;
  const canopy = [...frame.values()].map(node => Object.assign(Object.create(Object.getPrototypeOf(node)), node));
  assert.deepEqual(compareCanopyToFinalFrame(canopy.map(node => Object.assign(node, { x: node.x + 40, y: node.y - 3 })), frame), [],
    'one translation is the camera');
  const tbar = canopy.find(node => getNodeId(node) === 'tbar_1');
  tbar.x += 7;
  const found = compareCanopyToFinalFrame(canopy.filter(node => getNodeId(node) !== 'vp_laughed'), frame);
  assert.deepEqual(found.map(({ subtype, subject, measure }) => [subtype, subject, measure]),
    [['moved', 'tbar_1', 7], ['unpainted', 'vp_laughed', null]]);
  const unknown = Object.assign(Object.create(Object.getPrototypeOf(tbar)), tbar, { __vizId: 'unknown' });
  assert.equal(compareCanopyToFinalFrame([...canopy, unknown], frame).find(({ subtype }) => subtype === 'unmatched')?.subject, 'unknown');
});

// The Canopy waits for the last Replay frame. A frame that cannot place it is
// a layout fault the view reports as Replay does; only an analysis without
// Replay is laid out fresh.
const desktop = viewports[0];
const canopyCanvas = (forest = mia.derivationStages.at(-1).workspaceForest) =>
  buildRenderableCommittedCanvasData(buildDerivationCanvasData(structuredClone(forest)));
const hierarchyOf = canvas => { const root = d3.hierarchy(structuredClone(canvas)); applyVizIds(root); return root; };
const miaFrame = () => {
  const visual = prepareVisualRecord(mia), steps = visual.prepared.playbackSteps;
  const { coordinates, groups } = layoutMeasuredScenes(visual, desktop);
  return { visual, steps, coordinates, groups, frame: selectCanopyReplayFrame(steps, coordinates, desktop, groups) };
};

test('the Canopy reads the last Replay frame only when Replay has prepared it', () => {
  const { steps, coordinates, groups, frame } = miaFrame();
  assert(frame, 'a prepared Replay supplies its last frame');
  assert.equal(frame.canvas, steps.at(-1).replayCanvasData);
  assert.equal(selectCanopyReplayFrame([], coordinates, desktop, groups), null, 'an analysis without playback');
  assert.equal(selectCanopyReplayFrame(steps, undefined, desktop, groups), null, 'a layout still being prepared');
  const stage = steps.at(-1).replayFrameIndex;
  const otherCanvas = new Map([...coordinates].map(([index, stageCoordinates]) => [index,
    index === stage ? new Map() : stageCoordinates]));
  assert.equal(selectCanopyReplayFrame(steps, otherCanvas, desktop, groups), null, 'a layout without the last canvas');
  // A continuation borrows its size from the first stage of its layout
  // group. Its own reservation alone cannot supply that earlier canvas.
  const continuation = steps.filter(step => step.replayFrameIndex === stage);
  for (const viewport of viewports) {
    const partial = selectCanopyReplayFrame(continuation, coordinates, viewport, [[0, stage]]);
    assert.ok(partial === null, 'a continuation without its layout stage at ' + viewport.name);
  }
});

test('the Canopy is placed through the aliases the last frame keeps for authored terminals', () => {
  const { visual, frame } = miaFrame(), canvas = canopyCanvas();
  const places = canopyPlacesInReplayFrame(canvas, frame, visual.direction);
  assert(places, 'leaf_mia and leaf_laughed are found through their aliases');
  const placed = placeCanopy(hierarchyOf(canvas), places);
  assert(placed.descendants().every(node => Number.isFinite(node.x) && Number.isFinite(node.y)));
});

test('a last frame that does not show the Canopy\'s syntax exactly cannot place it', () => {
  const { visual, frame } = miaFrame();
  const forest = mia.derivationStages.at(-1).workspaceForest;
  const extra = structuredClone(forest);
  extra[0].children.push({ id: 'unknown', label: 'AdvP', children: [] });
  assert.equal(canopyPlacesInReplayFrame(canopyCanvas(extra), frame, visual.direction), null, 'a node the frame lacks');
  const moved = structuredClone(forest);
  const [subject, tbar] = moved[0].children;
  moved[0].children = [tbar];
  tbar.children.push(subject);
  assert.equal(canopyPlacesInReplayFrame(canopyCanvas(moved), frame, visual.direction), null, 'a node under another parent');
  const hidden = { ...frame, visibleIds: new Set([...frame.visibleIds].filter(id => id !== 'vp_laughed')) };
  assert.equal(canopyPlacesInReplayFrame(canopyCanvas(), hidden, visual.direction), null, 'a node the frame does not show');
  const places = canopyPlacesInReplayFrame(canopyCanvas(), frame, visual.direction);
  assert.throws(() => placeCanopy(hierarchyOf(canopyCanvas(extra)), places), /no place for unknown/u,
    'places belong to the canvas they were made for');
});

const record = JSON.parse(fs.readFileSync(new URL('../fixtures/replay-regressions/review-final-framing.json', import.meta.url)))
  .cases.find(record => record.key === 'holdout/mandarin-negative-relative/0');
for (const [width, height] of [[1600, 1100], [390, 844]]) for (const direction of ['ltr', 'rtl']) {
  test(`${width}px ${direction}: completed Replay releases old movement positions while containing every current node`, () => {
    const replay = prepareReplay({ ...record, includePlayback: true }), steps = replay.playbackSteps;
    const last = steps.at(-1), layoutGroups = buildStageLayoutGroups(steps, replay.replayDerivationFrames);
    const input = { steps, stageIndex: last.replayFrameIndex, completedCanvas: last.replayCanvasData,
      plan: null, width, height, direction, layoutGroups, includeOverlays: false };
    const stage = buildStageCameraBounds(input), final = buildStageCameraBounds({ ...input, stepIndex: steps.length - 1 });
    assert(final.maxX - final.minX < (stage.maxX - stage.minX) * .8, 'completed fit releases substantial unused source space');
    const sizeFor = index => stageTreeLayoutSize(steps, index, width, height, layoutGroups);
    const coordinates = buildStageCoordinateReservations(steps, last.replayFrameIndex, sizeFor(last.replayFrameIndex), sizeFor, direction).get(last.replayCanvasData);
    const root = d3.hierarchy(last.replayCanvasData); applyVizIds(root);
    const visible = new Set(last.replayVisibleNodeIds);
    const tree = layoutSyntaxTree(root, sizeFor(last.replayFrameIndex), direction, coordinates, visible);
    for (const node of tree.descendants().filter(node => visible.has(getNodeId(node)))) {
      assert(node.x >= final.minX && node.x <= final.maxX);
      assert(node.y >= final.minY && node.y <= final.maxY);
    }
    assert.deepEqual(buildStageCameraBounds(input), stage, 'the construction stage retains its original common fit');
  });
}
