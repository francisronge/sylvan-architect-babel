import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import * as d3 from 'd3';
import { prepareReplay } from '../replay/prepareReplay.ts';
import { applyVizIds, getNodeId } from '../replay/displayIdentity.ts';
import { layoutSyntaxTree } from '../replay/treeLayout.ts';
import { buildStageCoordinateReservations } from '../replay/stageCoordinates.ts';
import {
  stageTreeLayoutSize,
  buildStageLayoutGroups,
  buildReplayPlaqueSchedule,
  measureStagePlaqueSpace,
  selectReplayPlaqueLayout
} from '../replay/stageCamera.ts';
import { plaqueTreeObstacles, projectPlaqueLayout } from '../replay/relations/plaquePlacement.ts';
import { directionsFor } from './helpers/rtlMirror.mjs';
import {
  bindingDomainTreeRect,
  bindingDomainEllipse,
  bindingDomainPlaques
} from '../replay/relations/bindingDomainGeometry.ts';
import { indexHierarchyNodesByIdAndAliases } from '../replay/replayCanvas.ts';

const records = JSON.parse(fs.readFileSync(new URL('../fixtures/replay-regressions/review-workspace-boundaries.json', import.meta.url))).cases;
const framingRecords = JSON.parse(fs.readFileSync(new URL('../fixtures/replay-regressions/review-final-framing.json', import.meta.url))).cases;
const point = node => ({ x: node.x, y: node.y });
function assertSamePoint(actual, expected, message) {
  assert([actual.x, actual.y, expected.x, expected.y].every(Number.isFinite), `${message}: finite coordinates`);
  assert(Math.hypot(actual.x - expected.x, actual.y - expected.y) <= 1e-8,
    `${message}: (${actual.x}, ${actual.y}) differs from (${expected.x}, ${expected.y})`);
}
function setup(key, width, height, direction) {
  const record = [...records, ...framingRecords].find(record => record.key === key), original = JSON.stringify(record);
  const replay = prepareReplay({ ...record, includePlayback: true }), steps = replay.playbackSteps;
  const groups = buildStageLayoutGroups(steps, replay.replayDerivationFrames);
  const sizeFor = stage => stageTreeLayoutSize(steps, stage, width, height, groups);
  const frame = number => {
    const step = steps[number - 1], root = d3.hierarchy(step.replayCanvasData); applyVizIds(root);
    const visible = new Set(step.replayVisibleNodeIds), size = sizeFor(step.replayFrameIndex);
    const reservation = buildStageCoordinateReservations(steps, step.replayFrameIndex, size, sizeFor, direction).get(step.replayCanvasData);
    const tree = layoutSyntaxTree(root, size, direction, reservation, visible);
    const nodes = new Map(tree.descendants().filter(node => visible.has(getNodeId(node))
      && node.data.replayOrigin?.kind !== 'workspace' && !node.data.replayLayoutOnly).map(node => [getNodeId(node), node]));
    return { step, nodes };
  };
  const unchanged = () => assert.equal(JSON.stringify(record), original, 'authored data stays unchanged');
  return { record, steps, frame, unchanged };
}

// Right to left this runs only for a record whose layout is not the reflection of
// its left-to-right layout (tests/helpers/rtlMirror.mjs).
const runs = (key, direction) => {
  const [file, list] = records.some(record => record.key === key) ? ['review-workspace-boundaries', records] : ['review-final-framing', framingRecords];
  return directionsFor(`replay-regressions/${file}.json#/cases/${list.findIndex(record => record.key === key)}`).includes(direction);
};
for (const direction of ['ltr', 'rtl']) {
  if (runs('holdout/mandarin-negative-relative/0', direction)) test(`${direction}: Mandarin's earlier T fork keeps its shape until subject movement`, () => {
    const { frame, unchanged } = setup('holdout/mandarin-negative-relative/0', 1600, 1100, direction);
    const before = frame(13), movement = frame(16);
    assert(!before.nodes.has('rcTProjection'));
    assert(movement.nodes.has('rcTProjection'));
    assertSamePoint(point(before.nodes.get('rcTP')), point(movement.nodes.get('rcTProjection')),
      'the earlier fork stays at the later fork with the same daughters, not at the higher landing parent');
    for (const number of [12, 14, 15, 13]) {
      assertSamePoint(point(frame(number).nodes.get('rcTP')), point(before.nodes.get('rcTP')),
        `frame ${number}: the earlier fork does not jump at the stage boundary`);
    }
    for (const id of ['rcT', 'rcTemporalV']) {
      assertSamePoint(point(before.nodes.get(id)), point(movement.nodes.get(id)), `${id} remains stationary`);
      assert.equal(before.nodes.get(id).parent.data.id, 'rcTP');
      assert.equal(movement.nodes.get(id).parent.data.id, 'rcTProjection');
    }
    unchanged();
  });
  for (const [key, before, after] of [
    ['fresh/portuguese-relative/0', 29, 30],
    ['fresh/korean-particles/0', 31, 32],
    ['fresh/korean-particles/0', 45, 46],
    ['fresh/mandarin-topic/1', 22, 23],
    ['fresh/mandarin-topic/3', 25, 26]
  ]) if (runs(key, direction)) test(`${direction}: ${key} reserves every existing node across ${before} → ${after}`, () => {
    const { frame, unchanged } = setup(key, 1600, 1100, direction);
    const previous = frame(before), next = frame(after);
    assert.equal(next.step.replayKind, 'micro', 'ordinary construction, not authored movement');
    for (const [id, node] of previous.nodes) {
      assert(next.nodes.has(id), 'existing syntax remains visible');
      assertSamePoint(point(next.nodes.get(id)), point(node), `${id} must not teleport`);
    }
    unchanged();
  });
  if (runs('fresh/portuguese-relative/0', direction)) test(`${direction}: Portuguese loose heads keep their attachment positions across construction stages`, () => {
    const { frame, steps, unchanged } = setup('fresh/portuguese-relative/0', 1600, 1100, direction);
    const before = frame(21);
    for (const number of [22, 23, 24, 25, 26, 27, 28, 29, 30, 28, 22, 21]) {
      const current = frame(number);
      for (const id of ['mT', 'mv', 'mV', 'bookArticle', 'bookN', 'rC', 'mC']) {
        assertSamePoint(point(current.nodes.get(id)), point(before.nodes.get(id)), `${id} in frame ${number}`);
      }
      for (const id of current.nodes.keys()) assert(steps[number - 1].replayVisibleNodeIds.includes(id), 'no reserved future syntax becomes visible');
    }
    unchanged();
  });

  if (runs('fresh/portuguese-relative/0', direction)) test(`${direction}: Portuguese reservation does not move the jump to the preceding subject movement`, () => {
    const { frame } = setup('fresh/portuguese-relative/0', 1600, 1100, direction);
    const before = frame(27), after = frame(28);
    for (const id of ['rT', 'rvHeadAtT', 'rVAtT', 'qEdge', 'rV', 'qBase']) {
      assertSamePoint(point(before.nodes.get(id)), point(after.nodes.get(id)), `${id} stays still when the subject moves`);
    }
    assert.notDeepEqual(point(before.nodes.get('anaArticle')), point(after.nodes.get('anaArticle')), 'the authored subject movement still happens');
  });

  if (runs('holdout/turkish-relative-subject/0', direction)) test(`${direction}: Turkish independent inflection never overlaps the growing verb phrase`, () => {
    const { frame, steps, unchanged } = setup('holdout/turkish-relative-subject/0', 1600, 1100, direction);
    for (let number = 1; number <= steps.length; number++) {
      const { nodes } = frame(number), visible = new Set(nodes.values());
      const roots = [...nodes.values()].filter(node => !visible.has(node.parent));
      const boxes = roots.map(root => plaqueTreeObstacles(root.descendants().filter(node => visible.has(node))));
      for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
        for (const a of boxes[i]) for (const b of boxes[j]) {
          const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
          const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
          assert(w <= 1e-8 || h <= 1e-8, `frame ${number}: independent label, word or branch collision`);
        }
      }
      for (const node of nodes.values()) {
        if (visible.has(node.parent)) assert(node.y > node.parent.y, 'native branches still point down');
        const children = (node.children ?? []).filter(child => visible.has(child));
        for (let i = 1; i < children.length; i++) assert(direction === 'rtl'
          ? children[i - 1].x > children[i].x : children[i - 1].x < children[i].x, 'daughter order stays intact');
      }
    }
    unchanged();
  });
}

for (const [width, height] of [[1600, 1100], [390, 844]]) for (const record of records) {
  test(`${width}px: ${record.key} retains its accepted final node positions`, () => {
    const { frame, steps, unchanged } = setup(record.key, width, height, 'ltr');
    const points = [...frame(steps.length).nodes].map(([id, node]) => [id, Number(node.x.toFixed(6)), Number(node.y.toFixed(6))])
      .sort((a, b) => a[0].localeCompare(b[0]));
    assert.equal(crypto.createHash('sha256').update(JSON.stringify(points)).digest('hex'), record.expectedFinalGeometry[`${width}x${height}`]);
    unchanged();
  });
}

const record = records.find(record => record.key === 'fresh/korean-particles/0');
const metric = (ellipse, x, y) => ((x - ellipse.cx) / ellipse.rx) ** 2 + ((y - ellipse.cy) / ellipse.ry) ** 2;
const corners = (rect, pad = 0) => [rect.x - pad, rect.x + rect.width + pad]
  .flatMap(x => [rect.y - pad, rect.y + rect.height + pad].map(y => [x, y]));
const closest = (ellipse, rect) => metric(ellipse, Math.max(rect.x, Math.min(ellipse.cx, rect.x + rect.width)),
  Math.max(rect.y, Math.min(ellipse.cy, rect.y + rect.height)));

test(`Korean frame 50 encloses IP ink and owned plaques while excluding CP, C′ and C`, () => {
  const original = JSON.stringify(record), replay = prepareReplay({ ...record, includePlayback: true });
  const layoutGroups = buildStageLayoutGroups(replay.playbackSteps, replay.replayDerivationFrames);
  const stageIndex = replay.playbackSteps[49].replayFrameIndex, planFrame = replay.relationRenderPlan.frames[stageIndex];
  const input = { steps: replay.playbackSteps, stageIndex, completedCanvas: replay.playbackSteps[49].replayCanvasData,
    plan: replay.relationRenderPlan, layoutGroups, width: 1600, height: 1100 };
  const schedule = buildReplayPlaqueSchedule(input), space = measureStagePlaqueSpace(input), scene = space.scenes.at(-1);
  const byId = indexHierarchyNodesByIdAndAliases(scene.nodes), visible = new Set(scene.nodes);
  const item = planFrame.items.find(item => item.kind === 'binding-domain');
  assert.equal(item.domainNodeId, 'ip', 'the authored domain remains IP');
  const members = byId.get('ip').descendants().filter(node => visible.has(node)), memberIds = members.map(node => node.data.id);
  const content = members.flatMap(node => bindingDomainTreeRect([node]) ?? []);
  const outside = scene.nodes.filter(node => !members.includes(node)).flatMap(node => bindingDomainTreeRect([node]) ?? []);
  const plaques = projectPlaqueLayout(selectReplayPlaqueLayout(schedule, stageIndex, 49), id => byId.get(id) ?? null);
  const owned = bindingDomainPlaques(memberIds, planFrame.items, plaques), rect = bindingDomainTreeRect(members);
  const ordinary = bindingDomainEllipse(rect, owned), ellipse = bindingDomainEllipse(rect, owned, content, outside);
  assert(ellipse.rx < ordinary.rx, 'excluding CP must not widen the IP ellipse');
  for (const id of ['cp', 'cBar', 'cNull']) {
    const box = bindingDomainTreeRect([byId.get(id)]);
    assert(closest(ordinary, box) < 1, `the old ellipse captured ${id}`);
    assert(closest(ellipse, box) >= 1, `the complete ${id} label is excluded`);
  }
  for (const box of content) assert(Math.max(...corners(box).map(([x, y]) => metric(ellipse, x, y))) <= 1 + 1e-10);
  for (const box of owned) {
    if (metric(ordinary, box.x + box.width / 2, box.y + box.height / 2) >= 1) continue;
    assert(Math.max(...corners(box, 8).map(([x, y]) => metric(ellipse, x, y))) <= 1 + 1e-10, 'owned plaque cannot peek outside');
  }
  for (const zoom of [0.08, 0.5, 2.5]) {
    const projected = { cx: ellipse.cx * zoom + 100, cy: ellipse.cy * zoom - 80, rx: ellipse.rx * zoom, ry: ellipse.ry * zoom };
    for (const box of content) for (const [x, y] of corners(box)) assert(metric(projected, x * zoom + 100, y * zoom - 80) <= 1 + 1e-10);
  }
  assert.equal(JSON.stringify(record), original, 'drawing does not alter authored domain or relations');
});
