import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildCorpusSnapshot } from '../scripts/replayCorpusSnapshot.mjs';
import { loadCorpusManifest } from '../scripts/replayCorpusInputs.mjs';
import * as d3 from 'd3';
import { retainCurrentRootFork } from '../replay/currentRootFork.ts';
import { applyVizIds, getNodeId } from '../replay/displayIdentity.ts';
import fs from 'node:fs';
import { prepareReplay } from '../replay/prepareReplay.ts';
import { buildStageCoordinateReservations } from '../replay/stageCoordinates.ts';
import { buildStageLayoutGroups, stageTreeLayoutSize } from '../replay/stageCamera.ts';
import { reserveWorkspaceAttachments } from '../replay/workspacePlacement.ts';
import { layoutSyntaxTree } from '../replay/treeLayout.ts';
import { workspaceContinuityReflows } from '../replay/workspaceShapeReflows.ts';
import { compactCurrentRootForks } from '../replay/currentRootCompaction.ts';
import { TREE_SIBLING_GAP } from '../replay/treeSpacing.ts';
import { directionsFor } from './helpers/rtlMirror.mjs';

// Corpus guard records in which holding a head or a phrase at a later step's
// place once laid out a finished workspace wider at its Stage Record. Each names
// the workspace and its width there as main c7baa3f lays it out, measured on the
// corpus gate's layout (1600x948); a closing or hold may narrow it, never widen it.
const root = fileURLToPath(new URL('../', import.meta.url));
const guards = {
  'ordinary-receiving-width-control': { frame: 22, root: 'p_ip', width: 1575 },
  'relative-clause-waiting-clearance': { frame: 38, root: 'relativeIP', width: 1244.8065 },
  'showcase-78-sw-relative': { frame: 38, root: 'dpBook', width: 2845.3125 }
};
let manifest;
for (const [id, guard] of Object.entries(guards)) test(`${id}: ${guard.root} is no wider at its Stage Record than its plan`, async () => {
  manifest ??= await loadCorpusManifest(fileURLToPath(new URL('../fixtures/replay-corpus/manifest.json', import.meta.url)));
  const input = manifest.records.find(record => record.id === id);
  assert.ok(input, `Missing corpus record ${id}`);
  const { records: [record] } = await buildCorpusSnapshot(root, [input], { width: 1600, height: 948, direction: 'ltr' });
  assert.ok(record && !record.error, `${id}: ${record?.error ?? 'not measured'}`);
  const frame = record.frames[guard.frame - 1];
  assert.equal(frame.kind, 'macro');
  const width = frame.widths.find(entry => entry.root === guard.root)?.width;
  assert.ok(width !== undefined && width <= guard.width + 1e-3, `${guard.root} at ${guard.frame}: ${width} > ${guard.width}`);
});

describe('Current root layout', () => {
  const node = (id, children = []) => ({ id, label: id, children });
  function scene(root, points) {
    const hierarchy = d3.hierarchy(root); applyVizIds(hierarchy);
    const nodes = new Map(hierarchy.descendants().map(node => [node.data.id, node]));
    return { nodes, visible: new Set(nodes.keys()),
      coordinates: new Map(Object.entries(points).map(([id, y]) => [id, { x: 0, y }])) };
  }
  function example() {
    const children = [node('head'), node('complement')];
    return {
      current: scene(node('root', children), { root: 0, head: 100, complement: 100 }),
      future: scene(node('root', [node('specifier'), node('fork', children)]),
        { root: 0, specifier: 50, fork: 50, head: 100, complement: 100 })
    };
  }

  test('root growth keeps the current fork above its retained daughters even after a rigid translation', () => {
    const { current, future } = example();
    current.coordinates.forEach(point => { point.y += 400; });
    const futureBefore = structuredClone(future.coordinates);
    retainCurrentRootFork(current, future);
    assert.equal(current.coordinates.get('root').y, 450);
    assert.equal(current.coordinates.get('head').y, 500);
    assert.equal(current.coordinates.get('complement').y, 500);
    assert.deepEqual(future.coordinates, futureBefore);
  });

  for (const [name, alter] of [
    ['an internal parent with an incoming branch', ({ current }) => {
      const parent = d3.hierarchy(node('outer', [current.nodes.get('root').data, node('sister')]));
      applyVizIds(parent);
      current.nodes = new Map(parent.descendants().map(node => [node.data.id, node]));
      current.visible = new Set(current.nodes.keys());
      current.coordinates.set('outer', { x: 0, y: -50 });
      current.coordinates.set('sister', { x: 0, y: 0 });
    }],
    ['a fork already visible in the current scene', ({ current }) => current.visible.add('fork')],
    ['daughters with different retained vertical offsets', ({ current }) => { current.coordinates.get('head').y += 30; }],
    ['a changed daughter order', ({ future }) => future.nodes.get('fork').children.reverse()],
    ['an extra future daughter', scenes => {
      scenes.future = scene(node('root', [node('specifier'), node('fork', [node('head'), node('complement'), node('extra')])]),
        { root: 0, specifier: 50, fork: 50, head: 100, complement: 100, extra: 100 });
    }],
    ['a future fork outside the old root', ({ future }) => { future.nodes.get('fork').parent = null; }]
  ]) test(`${name} does not borrow a future fork position`, () => {
    const scenes = example();
    alter(scenes);
    const before = structuredClone(scenes.current.coordinates);
    retainCurrentRootFork(scenes.current, scenes.future);
    assert.deepEqual(scenes.current.coordinates, before);
  });

  const records = JSON.parse(fs.readFileSync(new URL('../fixtures/replay-regressions/compact-current-root.json', import.meta.url))).cases;
  function setup(record, width, height, direction) {
    const replay = prepareReplay({ ...record, includePlayback: true }), steps = replay.playbackSteps;
    const groups = buildStageLayoutGroups(steps, record.derivationStages);
    const sizes = new Map(record.derivationStages.map((_, stage) => [stage, stageTreeLayoutSize(steps, stage, width, height, groups)]));
    const points = new Map();
    for (const [stage, size] of sizes) for (const [canvas, coords] of buildStageCoordinateReservations(steps, stage, size,
      stage => sizes.get(stage), direction)) points.set(canvas, coords);
    const baseline = reserveWorkspaceAttachments({ steps, sizes, direction, minimumSiblingGap: TREE_SIBLING_GAP,
      coordinatesForStage: () => { throw new Error('the existing plan should be cached'); } });
    const compacted = compactCurrentRootForks(steps, sizes, baseline);
    const render = (step, coordinates = points) => {
      const root = d3.hierarchy(step.replayCanvasData); applyVizIds(root);
      const visible = new Set(step.replayVisibleNodeIds);
      return layoutSyntaxTree(root, sizes.get(step.replayFrameIndex), direction,
        coordinates.get(step.replayCanvasData), visible).descendants().filter(node => visible.has(getNodeId(node)) && !node.data.replayLayoutOnly);
    };
    const at = (number, coordinates = points) => new Map(render(steps[number - 1], coordinates).map(node => [getNodeId(node), node]));
    return { steps, sizes, points, baseline, compacted, render, at };
  }
  const close = (a, b, message) => assert(Math.abs(a - b) < 1e-6, `${message}: ${a} versus ${b}`);
  const examples = [
    { key: 'compact-movement/astra-english', frame: 16, head: 'had', host: 'embeddedVPhase', fork: 'embeddedTBase' },
    { key: 'compact-movement/sol-spanish', frame: 27, head: 'c', host: 'ip', fork: 'cbar' },
  ];

  // Planning is direction-free (right to left reflects the left-to-right plan), so
  // these planner checks run right to left only for a record whose layout is not
  // the reflection of its left-to-right layout (tests/helpers/rtlMirror.mjs).
  const directions = example => directionsFor(`replay-regressions/compact-current-root.json#/cases/${records.findIndex(record => record.key === example.key)}`);
  for (const direction of ['ltr', 'rtl']) {
    for (const example of examples) if (directions(example).includes(direction)) test(`${direction}: ${example.key} opens landing space at movement, not construction`, () => {
      const record = records.find(record => record.key === example.key), original = JSON.stringify(record);
      const { steps, points, baseline, compacted, render, at } = setup(record, 1600, 948, direction);
      const before = at(example.frame, compacted), wide = at(example.frame, baseline), movement = at(example.frame + 1, compacted);
      const oldGap = Math.abs(wide.get(example.head).x - wide.get(example.host).x);
      const gap = Math.abs(before.get(example.head).x - before.get(example.host).x);
      if (example.head === 'had') assert(gap < oldGap - 100, `a material reserved gap is removed: ${oldGap} -> ${gap}`);
      // A landing added to an existing projection keeps the room its plan reserved
      // for it during construction, as the same movement does with the landing
      // keeping the source ID (lead decision 30 Oct 2026: reserved during
      // construction; the 8 Oct expectation was an unowned-motion shape).
      else assert(gap > 800, `the existing-projection insertion keeps the landing's reserved fork: ${gap}`);
      close(before.get(example.head).x, wide.get(example.head).x, 'the fixed head is not moved');
      close(before.get(example.head).x, movement.get(example.head).x, 'the head stays stationary at the movement');
      const delta = before.get(example.host).x - wide.get(example.host).x;
      const members = new Set(before.get(example.host).descendants().filter(node => before.has(getNodeId(node))).map(getNodeId));
      for (const id of members) {
        close(before.get(id).x - wide.get(id).x, delta, `${id} retains the complete receiving shape`);
        close(before.get(id).y, wide.get(id).y, `${id} retains its existing rank`);
      }
      for (let index = 0; index < example.frame; index++) {
        const frame = at(index + 1, compacted), old = at(index + 1, baseline);
        for (const id of members) if (frame.has(id) && old.has(id)) {
          close(frame.get(id).x - old.get(id).x, delta, `${id}: construction frame ${index + 1} uses the same translation`);
          close(frame.get(id).y, old.get(id).y, 'ordinary selection and merge keep existing vertical geometry');
        }
        for (const node of frame.values()) {
          if (node.parent && frame.has(getNodeId(node.parent))) assert(node.y > node.parent.y);
          const children = (node.children ?? []).filter(child => frame.has(getNodeId(child)));
          for (let child = 1; child < children.length; child++) assert(direction === 'rtl'
            ? children[child - 1].x > children[child].x : children[child - 1].x < children[child].x);
        }
      }
      const scenes = steps.map(step => ({ step, canvas: step.replayCanvasData, nodes: new Map(render(step).map(node => [getNodeId(node), node])) }));
      assert.deepEqual(workspaceContinuityReflows(scenes, points, (scene, coordinates) => render(scene.step, new Map([[scene.canvas, coordinates]]))), [],
        'all ordinary attachment and movement ownership constraints remain satisfied');
      for (const zoom of [0.4, 1, 2]) for (const id of members) {
        close((before.get(id).x - before.get(example.host).x) * zoom,
          (wide.get(id).x - wide.get(example.host).x) * zoom, `${id} has the same internal spacing under zoom`);
      }
      assert.equal(JSON.stringify(record), original, 'authored stages, order, and pronunciation are untouched');
      for (let index = example.frame; index < steps.length; index++) {
        assert.deepEqual(compacted.get(steps[index].replayCanvasData), baseline.get(steps[index].replayCanvasData),
          'movement and later coordinates keep their established layout');
      }
    });
  }

  test('a nonmovement moment cannot request compact construction geometry', () => {
    const record = records[0], { steps, sizes, baseline } = setup(record, 1600, 948, 'ltr');
    const controls = steps.map(step => ({ ...step, replayKind: step.replayKind === 'relation' ? 'macro' : step.replayKind }));
    const points = new Map(baseline);
    assert.equal(compactCurrentRootForks(controls, sizes, points), points);
  });

  test('a stale movement drawing cannot reserve compact construction space', () => {
    const record = records[0], { steps, sizes, baseline } = setup(record, 1600, 948, 'ltr');
    const controls = steps.map(step => ({ ...step, replayRelationLinks: step.replayRelationLinks.map(link => ({
      ...link, authoredRelationKey: 'unrelated:0'
    })) }));
    const points = new Map(baseline);
    assert.equal(compactCurrentRootForks(controls, sizes, points), points);
  });
});

const word = id => ({ id, label: 'X', word: id });
const branch = (id, children) => ({ id, label: 'XP', children });
const stage = workspaceForest => ({ statement: 'Build.', stageRecord: 'Current syntax.', relations: [], workspaceForest });
const first = () => branch('p', [word('a'), word('b')]);
const wrapped = () => branch('p', [branch('bar', [word('a'), word('b')])]);
const stages = () => [[word('a'), word('b'), word('late')], [first(), word('late')],
  [wrapped(), word('late')], [branch('q', [word('late'), wrapped()])]].map(stage);
const compile = derivationStages => prepareReplay({ sentence: 'a b late', derivationStages, includePlayback: true });

function componentOrder(result) {
  const step = result.playbackSteps.find(step => step.replayFrameIndex === 0 && step.replayKind === 'macro');
  assert.equal(step.replayCanvasData.replayOrigin?.kind, 'workspace');
  return step.replayCanvasData.children.map(child => child.id);
}

test('detached placement looks through an intervening projection without changing selection order', () => {
  const input = stages(), original = structuredClone(input), result = compile(input);
  assert.deepEqual(componentOrder(result), ['late', 'p']);
  const selects = result.playbackSteps.filter(step => step.replayFrameIndex === 0 && step.operation === 'LexicalSelect');
  assert.deepEqual(selects.map(step => step.targetNodeId), ['a', 'b', 'late']);
  for (const step of result.playbackSteps.filter(step => step.replayFrameIndex === 0)) {
    for (const id of ['p', 'bar', 'q']) assert(!step.replayVisibleNodeIds.includes(id), `${id} must remain unbuilt`);
  }
  assert.deepEqual(input, original);
});

for (const [name, change] of [
  ['relocation outside the first parent', input => { input[2].workspaceForest = [branch('p', [word('b')]), word('a'), word('late')]; }],
  ['a duplicate future occurrence', input => { input[3].workspaceForest[0].children.unshift(word('late')); }]
]) test(`${name} cannot supply the earlier detached placement`, () => {
  const input = stages(); change(input);
  assert.deepEqual(componentOrder(compile(input)), ['p', 'late']);
});

test('internal sibling changes do not reverse a separate component or leak future syntax', () => {
  const input = stages();
  input[2].workspaceForest[0] = branch('p', [branch('bar', [word('b'), word('a')])]);
  const original = structuredClone(input), result = compile(input);
  assert.deepEqual(componentOrder(result), ['late', 'p']);
  const firstStage = result.playbackSteps.filter(step => step.replayFrameIndex === 0);
  const group = firstStage.at(-1).replayCanvasData.children.find(child => child.id === 'p');
  assert.deepEqual(group.children.map(child => child.id), ['a', 'b'], 'only the outside placement comes from the later attachment');
  assert(firstStage.every(step => !step.replayVisibleNodeIds.includes('bar')));
  assert.deepEqual(input, original);
});

const record = JSON.parse(fs.readFileSync(new URL('../fixtures/replay-regressions/reviewed-construction.json', import.meta.url)))
  .cases.find(entry => entry.reviewNumber === 25);
const result = prepareReplay({ ...record, includePlayback: true });
const groups = buildStageLayoutGroups(result.playbackSteps, result.replayDerivationFrames);
for (const direction of ['ltr', 'rtl']) {
  test(`modal frame 15 to 16, ${direction}: the detached head stays on its eventual side`, () => {
    assert.equal(result.playbackSteps.length, 24);
    for (const frame of [15, 16]) {
      const step = result.playbackSteps[frame - 1];
      const tree = d3.hierarchy(step.replayCanvasData); applyVizIds(tree);
      const size = stageTreeLayoutSize(result.playbackSteps, step.replayFrameIndex, 1596, 1016, groups);
      layoutSyntaxTree(tree, size, direction,
        buildStageCoordinateReservations(result.playbackSteps, step.replayFrameIndex, size).get(step.replayCanvasData),
        new Set(step.replayVisibleNodeIds));
      const find = id => tree.descendants().find(node => getNodeId(node) === id);
      assert(direction === 'ltr' ? find('must').x < find('leave').x : find('must').x > find('leave').x);
      assert(!step.replayVisibleNodeIds.includes('tBarMatrix'), 'the modal has not merged yet');
    }
    assert.equal(result.playbackSteps[15].targetNodeId, 'tpInf');
  });
}

const arabic = JSON.parse(fs.readFileSync(new URL('../fixtures/replay-regressions/reviewed-construction.json', import.meta.url)))
  .cases.find(entry => entry.reviewNumber === 30);
const arabicResult = prepareReplay({ ...arabic, includePlayback: true });
const arabicGroups = buildStageLayoutGroups(arabicResult.playbackSteps, arabicResult.replayDerivationFrames);
for (const direction of ['ltr', 'rtl']) {
  test(`Arabic loose Neg starts on its eventual outside edge, ${direction}`, () => {
    assert.equal(arabicResult.playbackSteps.length, 25);
    for (const step of arabicResult.playbackSteps) {
      if (!step.replayVisibleNodeIds.includes('negA')) continue;
      const tree = d3.hierarchy(step.replayCanvasData); applyVizIds(tree);
      const size = stageTreeLayoutSize(arabicResult.playbackSteps, step.replayFrameIndex, 1596, 1016, arabicGroups);
      const visible = new Set(step.replayVisibleNodeIds);
      layoutSyntaxTree(tree, size, direction,
        buildStageCoordinateReservations(arabicResult.playbackSteps, step.replayFrameIndex, size).get(step.replayCanvasData), visible);
      const nodes = tree.descendants().filter(node => visible.has(getNodeId(node)));
      const neg = nodes.find(node => getNodeId(node) === 'negA');
      for (const node of nodes.filter(node => ['subjA', 'tenseA', 'lightA', 'vWordA', 'themeA'].includes(getNodeId(node)))) {
        assert(direction === 'rtl' ? neg.x > node.x : neg.x < node.x,
          `${step.replayFrameIndex}: Neg must not start among future clause members`);
      }
      if (step.replayFrameIndex < 6) assert(!visible.has('negPA'), 'future attachment must remain invisible');
    }
  });
}
