import assert from 'node:assert/strict';
import fs from 'node:fs';
import test, { describe } from 'node:test';
import * as d3 from 'd3';
import { applyVizIds, getNodeId } from '../replay/displayIdentity.ts';
import { layoutSyntaxTree } from '../replay/treeLayout.ts';
import { buildStageCoordinateReservations } from '../replay/stageCoordinates.ts';
import { retainCurrentSiblingRanks, retainCurrentDaughterRanks } from '../replay/currentSiblingRanks.ts';
import { buildRenderableDerivationCanvasData } from '../replay/replayCanvas.ts';
import {
  buildStageCameraBounds,
  buildReplayPlaqueLayouts,
  measureStagePlaqueSpace,
  stageTreeLayoutSize,
  buildStageLayoutGroups
} from '../replay/stageCamera.ts';
import { compileRelationRenderPlan } from '../replay/relations/renderPlanCompiler.ts';
import { projectPlaqueLayout, plaqueTreeObstacles, plaquesOverlap } from '../replay/relations/plaquePlacement.ts';
import { prepareReplay } from '../replay/prepareReplay.ts';
import { retainedSubtreeMaterial } from '../replay/displayWordMaterial.ts';

const branch = (id, children) => ({ id, label: 'XP', children });
const leaf = (id, word) => ({ id, label: 'X', word });
const clause = prefix => branch(`${prefix}-clause`, [leaf(`${prefix}-subject`, 'someone'),
  branch(`${prefix}-bar`, [leaf(`${prefix}-head`, 'will'),
    branch(`${prefix}-vp`, [leaf(`${prefix}-verb`, 'read'), leaf(`${prefix}-object`, 'books')])])]);
const left = clause('left'), right = clause('right');
const coordinate = current => branch('coordination', [current, leaf('and', 'and'), right]);
const snapshots = [coordinate(left), coordinate({ ...left, children: [left.children[0],
  { ...left.children[1], children: [branch('left-head', [leaf('raised-verb', 'read'), leaf('tense', 'will')]), left.children[1].children[1]] }] })];
snapshots.push(coordinate(branch('left-cp', [branch('c-head', [leaf('raised-tense', 'will'), leaf('c', 'C')]), snapshots[1].children[0]])));

const stepsFor = canvases => canvases.map((canvas, replayStageStepIndex) => ({
  replayFrameIndex: 0, replayStageStepIndex, replayKind: replayStageStepIndex === canvases.length - 1 ? 'macro' : 'relation',
  replayCanvasData: buildRenderableDerivationCanvasData([canvas]),
  replayRelationLinks: [],
})).map(step => ({ ...step, replayVisibleNodeIds: d3.hierarchy(step.replayCanvasData).descendants().map(node => node.data.id) }));
const laidOut = (step, steps, size, direction = 'ltr', reserve = true) => {
  const root = d3.hierarchy(step.replayCanvasData); applyVizIds(root);
  const reservation = reserve ? buildStageCoordinateReservations(steps, 0, size).get(step.replayCanvasData) : undefined;
  return layoutSyntaxTree(root, size, direction, reservation, new Set(step.replayVisibleNodeIds));
};
const positions = tree => new Map(tree.descendants().map(node => [getNodeId(node), { x: node.x, y: node.y }]));

for (const direction of ['ltr', 'rtl']) {
  test(`${direction}: new head complexes leave the other conjunct and retained syntax in place`, () => {
    const steps = stepsFor(snapshots), original = structuredClone(steps);
    const size = stageTreeLayoutSize(steps, 0, 1596, 1016);
    assert.notDeepEqual(positions(laidOut(steps[0], steps, size, direction, false)).get('right-object'),
      positions(laidOut(steps.at(-1), steps, size, direction, false)).get('right-object'), 'control reproduces the tidy-tree shift');
    const pointAtStart = positions(laidOut(steps[0], steps, size, direction));
    for (const step of steps) {
      const tree = laidOut(step, steps, size, direction), current = positions(tree);
      for (const id of ['right-clause', 'right-subject', 'right-head', 'right-verb', 'right-object', 'and']) {
        assert.deepEqual(pointAtStart.get(id), current.get(id), `${id} retains one slot across the stage`);
      }
      for (const link of tree.links()) assert(link.target.y > link.source.y, 'current branches keep pointing down');
      assert.deepEqual(tree.links().map(link => [link.source.data.id, link.target.data.id]),
        d3.hierarchy(step.replayCanvasData).links().map(link => [link.source.data.id, link.target.data.id]), 'no future parent subdivides a current branch');
    }
    assert.equal(steps[0].replayVisibleNodeIds.includes('raised-verb'), false, 'reservation never reveals the future landing');
    assert.equal(steps[0].replayVisibleNodeIds.includes('left-cp'), false, 'reservation never reveals a future parent');
    assert.deepEqual(steps, original, 'source snapshots and visibility are immutable');
    const reversed = [...steps].reverse();
    for (const step of steps) assert.deepEqual(positions(laidOut(step, reversed, size, direction)), positions(laidOut(step, steps, size, direction)));
  });
}

for (const direction of ['ltr', 'rtl']) test(`${direction}: a later wrapper cannot stretch one current daughter`, () => {
  const sister = clause('sister'), core = clause('core');
  const before = branch('root', [sister, core]);
  const after = branch('root', [sister, branch('wrapper', [core, leaf('adjunct', 'today')])]);
  const steps = stepsFor([before, before, after]);
  const size = stageTreeLayoutSize(steps, 0, 1596, 1016);
  const first = positions(laidOut(steps[0], steps, size, direction));
  const repeated = positions(laidOut(steps[1], steps, size, direction));
  const last = positions(laidOut(steps[2], steps, size, direction));
  assert.deepEqual(first, repeated);
  assert.equal(first.get('sister-clause').y, first.get('core-clause').y);
  for (const node of d3.hierarchy(sister).descendants()) assert.deepEqual(first.get(node.data.id), last.get(node.data.id));
  const dy = last.get('core-clause').y - first.get('core-clause').y;
  for (const node of d3.hierarchy(core).descendants()) {
    assert(Math.abs(last.get(node.data.id).y - first.get(node.data.id).y - dy) < 1e-8, 'the whole earlier subtree retains its branch lengths');
  }
});

for (const direction of ['ltr', 'rtl']) test(`${direction}: root growth keeps the earlier fork at its daughters' current rank`, () => {
  const head = leaf('head', 'will'), complement = clause('complement');
  const before = branch('root', [head, complement]);
  const after = branch('root', [leaf('specifier', 'someone'), branch('bar', [head, complement])]);
  const steps = stepsFor([before, before, after]);
  const size = stageTreeLayoutSize(steps, 0, 1596, 1016);
  const first = positions(laidOut(steps[0], steps, size, direction));
  const last = positions(laidOut(steps[2], steps, size, direction));
  assert.deepEqual(first.get('root'), last.get('bar'), 'the current fork occupies one normal rank above its daughters');
  assert.deepEqual(first.get('head'), last.get('head'), 'the head does not move when its new parent appears');
  assert.deepEqual(first.get('complement-clause'), last.get('complement-clause'), 'the complement stays put');
  assert.deepEqual(first, positions(laidOut(steps[1], steps, size, direction)), 'repeated frames retain the same shape');
  assert(!steps[0].replayVisibleNodeIds.includes('bar'), 'the later fork remains absent until growth');
});

for (const direction of ['ltr', 'rtl']) {
  test(`${direction}: a nested unary branch keeps one rank before adjunct attachment`, () => {
    const core = clause('core'), sister = clause('sister');
    const before = branch('root', [branch('nominal', [core]), sister]);
    const after = branch('root', [branch('nominal', [branch('adjunction', [core, clause('relative')])]), sister]);
    const steps = stepsFor([before, before, after]), source = structuredClone(steps);
    const size = stageTreeLayoutSize(steps, 0, 1596, 1016);
    const first = positions(laidOut(steps[0], steps, size, direction));
    const repeated = positions(laidOut(steps[1], steps, size, direction));
    const last = positions(laidOut(steps[2], steps, size, direction));
    assert(Math.abs((first.get('core-clause').y - first.get('nominal').y)
      - (last.get('core-clause').y - last.get('adjunction').y)) < 1e-8, 'the unbuilt adjunct parent contributes no extra rank');
    assert.deepEqual(first, repeated, 'waiting frames keep one shape');
    const delta = last.get('core-clause').y - first.get('core-clause').y;
    assert(delta > 0, 'the new rank appears at actual adjunction');
    for (const node of d3.hierarchy(core).descendants()) {
      const id = node.data.id;
      assert(Math.abs(last.get(id).y - first.get(id).y - delta) < 1e-8, 'the complete current subtree keeps its vertical proportions');
    }
    assert.equal(first.get('nominal').y, last.get('nominal').y, 'the incoming branch is not stretched');
    for (const node of d3.hierarchy(sister).descendants()) assert.deepEqual(first.get(node.data.id), last.get(node.data.id));
    assert.deepEqual(steps, source, 'rank reservation cannot alter syntax or visibility');
  });
}

test('unary rank correction leaves completed coordinates and horizontal reservations untouched', () => {
  const core = branch('core', [leaf('word', 'books')]);
  const scene = canvas => {
    const root = d3.hierarchy(canvas); applyVizIds(root);
    const tree = d3.tree().nodeSize([100, 100])(root), nodes = new Map(tree.descendants().map(node => [getNodeId(node), node]));
    return { nodes, visible: new Set(nodes.keys()), coordinates: positions(tree) };
  };
  const current = scene(branch('parent', [core]));
  const future = scene(branch('parent', [branch('wrapper', [core, leaf('adjunct', 'today')])]));
  for (const [id, point] of current.coordinates) current.coordinates.set(id, { x: point.x + 23, y: future.coordinates.get(id).y + 37 });
  const completed = structuredClone(future.coordinates), prior = structuredClone(current.coordinates);
  retainCurrentDaughterRanks(current, future);
  assert.equal(current.coordinates.get('core').y - current.coordinates.get('parent').y, 100);
  for (const [id, point] of current.coordinates) assert.equal(point.x, prior.get(id).x, `${id} keeps its horizontal reservation`);
  assert.deepEqual(future.coordinates, completed, 'the completed drawing is unchanged');
});

test('unary rank correction leaves a visible island below an unavailable parent in place', () => {
  const core = branch('core', [branch('unbuilt', [leaf('loose', 'today')])]);
  const scene = canvas => {
    const root = d3.hierarchy(canvas); applyVizIds(root);
    const tree = d3.tree().nodeSize([100, 100])(root);
    const nodes = new Map(tree.descendants().map(node => [getNodeId(node), node]));
    return { nodes, visible: new Set(nodes.keys()), coordinates: positions(tree) };
  };
  const current = scene(branch('parent', [core]));
  const future = scene(branch('parent', [branch('wrapper', [core])]));
  current.visible.delete('unbuilt');
  current.coordinates.set('core', { x: 0, y: 200 });
  const detached = { ...current.coordinates.get('loose') };
  const unavailable = { ...current.coordinates.get('unbuilt') };
  retainCurrentDaughterRanks(current, future);
  assert.equal(current.coordinates.get('core').y, 100, 'the connected unary edge is corrected');
  assert.deepEqual(current.coordinates.get('loose'), detached, 'a disconnected visible object keeps its own position');
  assert.deepEqual(current.coordinates.get('unbuilt'), unavailable, 'the unavailable scaffold is not current syntax');
});

test('sister rank correction leaves a visible island below an unavailable parent in place', () => {
  const core = branch('core', [branch('unbuilt', [leaf('loose', 'today')])]);
  const sister = leaf('sister', 'books');
  const scene = canvas => {
    const root = d3.hierarchy(canvas); applyVizIds(root);
    const tree = d3.tree().nodeSize([100, 100])(root);
    const nodes = new Map(tree.descendants().map(node => [getNodeId(node), node]));
    return { nodes, visible: new Set(nodes.keys()), coordinates: positions(tree) };
  };
  const current = scene(branch('parent', [sister, core]));
  const future = scene(branch('parent', [sister, branch('wrapper', [core])]));
  current.visible.delete('unbuilt');
  current.coordinates.set('core', { ...current.coordinates.get('core'), y: 200 });
  const detached = { ...current.coordinates.get('loose') };
  retainCurrentSiblingRanks(current, future);
  assert.equal(current.coordinates.get('core').y, current.coordinates.get('sister').y);
  assert.deepEqual(current.coordinates.get('loose'), detached, 'the disconnected object is not part of the corrected sister');
});

for (const existingWrapper of [false, true]) test(`unary ranks are untouched ${existingWrapper ? 'when the future wrapper already exists' : 'without an inserted ancestor'}`, () => {
  const core = branch('core', [leaf('word', 'books')]);
  const currentRoot = branch('root', [branch('parent', [core]), ...(existingWrapper ? [leaf('wrapper', 'elsewhere')] : [])]);
  const futureRoot = existingWrapper ? branch('root', [branch('parent', [branch('wrapper', [core])])]) : currentRoot;
  const scene = canvas => {
    const root = d3.hierarchy(canvas); applyVizIds(root);
    const tree = d3.tree().nodeSize([100, 100])(root), nodes = new Map(tree.descendants().map(node => [getNodeId(node), node]));
    const coordinates = positions(tree);
    tree.descendants().filter(node => node.ancestors().some(ancestor => getNodeId(ancestor) === 'core')).forEach(node => {
      const id = getNodeId(node), point = coordinates.get(id);
      coordinates.set(id, { ...point, y: point.y + 100 });
    });
    return { nodes, visible: new Set(nodes.keys()), coordinates };
  };
  const current = scene(currentRoot), future = scene(futureRoot), before = structuredClone(current.coordinates);
  retainCurrentDaughterRanks(current, future);
  assert.deepEqual(current.coordinates, before, 'a current branch cannot be shortened merely because it is long');
});

test('an authored relocation keeps its earlier attachment until movement while unrelated syntax stays fixed', () => {
  const mover = branch('mover', [leaf('mover-word', 'books')]);
  const before = branch('clause', [leaf('subject', 'Ada'), branch('predicate', [leaf('verb', 'reads'), mover])]);
  const after = branch('clause', [mover, branch('new-parent', [leaf('subject', 'Ada'),
    branch('predicate', [leaf('verb', 'reads'), leaf('lower-copy', 'books')])])]);
  const steps = stepsFor([before, before, after]);
  const size = stageTreeLayoutSize(steps, 0, 1596, 1016);
  const first = positions(laidOut(steps[0], steps, size)), second = positions(laidOut(steps[1], steps, size));
  const last = positions(laidOut(steps[2], steps, size));
  assert.deepEqual(first, second, 'prior source geometry is stable before the move');
  assert.notDeepEqual(first.get('mover'), last.get('mover'), 'the source does not take its landing slot prematurely');
  assert(first.get('mover').y > first.get('predicate').y, 'the source is still beneath its original parent');
  assert.deepEqual(first.get('verb'), last.get('verb'), 'the unchanged predicate head stays in place');
  for (const step of steps) for (const link of laidOut(step, steps, size).links()) assert(link.target.y > link.source.y);
});

test('a replaced source wrapper retains its earlier children instead of placing them above their parent', () => {
  const children = [leaf('one', 'one'), leaf('two', 'two')];
  const before = branch('root', [leaf('head', 'head'), branch('old-wrapper', children)]);
  const after = branch('root', [branch('new-wrapper', children), branch('bar', [leaf('head', 'head'), leaf('copy', 'copy')])]);
  const steps = stepsFor([before, after]);
  const tree = laidOut(steps[0], steps, stageTreeLayoutSize(steps, 0, 1596, 1016));
  for (const link of tree.links()) assert(link.target.y > link.source.y, `${link.source.data.id}/${link.target.data.id}`);
});

test('promotion out of a removed wrapper preserves the source branch before the move', () => {
  const a = leaf('a', 'a'), b = leaf('b', 'b'), c = leaf('c', 'c');
  const steps = stepsFor([branch('root', [branch('old', [a, b]), c]), branch('root', [a, branch('new', [b, c])])]);
  for (const step of steps) for (const link of laidOut(step, steps, [1200, 800]).links()) {
    assert(link.target.y > link.source.y, `${link.source.data.id}/${link.target.data.id} must remain downward`);
  }
});

test('a child becoming a root cannot reuse a missing parent attachment', () => {
  const steps = stepsFor([branch('old-parent', [leaf('a', 'a')]), branch('a', [leaf('old-parent', 'old')])]);
  const maps = buildStageCoordinateReservations(steps, 0, [1200, 800]);
  assert.equal(maps.size, 2);
  for (const points of maps.values()) for (const point of points.values()) assert(Number.isFinite(point.x) && Number.isFinite(point.y));
});

test('a reserved sibling cannot bend a currently unary branch toward its empty landing', () => {
  const a = leaf('a', 'a'), b = leaf('b', 'b');
  const steps = stepsFor([branch('root', [a, { ...b, replayLayoutOnly: true }]), branch('root', [a, b])]);
  const before = positions(laidOut(steps[0], steps, [1200, 800]));
  const after = positions(laidOut(steps[1], steps, [1200, 800]));
  assert.equal(before.get('root').x, before.get('a').x);
  assert.equal(after.get('root').x, (after.get('a').x + after.get('b').x) / 2);
  assert.deepEqual(before.get('a'), after.get('a'), 'the retained child does not move when the parent becomes binary');
});

test('an unrevealed real sibling cannot bend the currently visible unary branch', () => {
  const steps = stepsFor([branch('root', [leaf('a', 'a'), leaf('b', 'b')]), branch('root', [leaf('a', 'a'), leaf('b', 'b')])]);
  steps[0].replayVisibleNodeIds = steps[0].replayVisibleNodeIds.filter(id => !id.startsWith('b'));
  const before = positions(laidOut(steps[0], steps, [1200, 800]));
  const after = positions(laidOut(steps[1], steps, [1200, 800]));
  assert.equal(before.get('root').x, before.get('a').x);
  assert.equal(after.get('root').x, (after.get('a').x + after.get('b').x) / 2);
  assert.deepEqual(before.get('a'), after.get('a'));
});

test('an authored sibling reordering receives separate contour slots without losing either order', () => {
  const a = leaf('a', 'a'), b = leaf('b', 'b');
  const steps = stepsFor([branch('root', [a, b]), branch('root', [b, a])]);
  for (const step of steps) {
    const tree = laidOut(step, steps, [1200, 800]);
    assert(tree.children[0].x < tree.children[1].x, 'each authored order keeps its two branches');
  }
});

test('an invisible future parent reserves separate workspace contours without appearing', () => {
  const source = { ...branch('cp', [branch('tp', [branch('vp', [
    branch('subject', [leaf('subject-word', 'Taro'), leaf('subject-case', 'ga')]),
    branch('vbar', [branch('v', [branch('object', [leaf('object-word', 'hon'), leaf('object-case', 'o')]),
      leaf('verb', 'read')]), { id: 'light', label: 'v' }])]), { id: 'tense', label: 'T' }]),
  { id: 'c', label: 'C[declarative]' }]), replayLayoutOnly: true };
  const steps = stepsFor([source, source]);
  steps.forEach(step => { step.replayVisibleNodeIds = step.replayVisibleNodeIds.filter(id => id !== 'cp'); });
  const original = structuredClone(steps);
  const size = stageTreeLayoutSize(steps, 0, 1596, 1016);
  for (const step of steps) {
    const tree = laidOut(step, steps, size), obstacles = plaqueTreeObstacles(tree.descendants());
    const c = obstacles.find(obstacle => obstacle.connectorAttachment === 'c:category').connectorInk;
    const tp = obstacles.find(obstacle => obstacle.connectorAttachment === 'tp:category').connectorInk;
    assert(!plaquesOverlap(c, tp, 0), 'the independent C and TP labels retain separate spaces');
    assert(!step.replayVisibleNodeIds.includes('cp'), 'reserving the future attachment does not reveal it');
  }
  assert.deepEqual(steps, original);
});

test(`the full earlier subject contour remains clear of a later head complex`, () => {
  const record = JSON.parse(fs.readFileSync(new URL('../fixtures/visual-relations/successive-head-movement.json', import.meta.url)));
  const steps = prepareReplay({ ...record, includePlayback: true }).playbackSteps;
  const stage = 2, size = stageTreeLayoutSize(steps, stage, 1596, 1016);
  const reservations = buildStageCoordinateReservations(steps, stage, size);
  const checked = { before: 0, after: 0 };
  for (const step of steps.filter(step => step.replayFrameIndex === stage)) {
    const root = d3.hierarchy(step.replayCanvasData); applyVizIds(root);
    const visible = new Set(step.replayVisibleNodeIds);
    const tree = layoutSyntaxTree(root, size, 'ltr', reservations.get(step.replayCanvasData), visible);
    const nodes = tree.descendants().filter(node => visible.has(getNodeId(node)));
    const subject = nodes.find(node => getNodeId(node) === 'sm');
    const head = nodes.find(node => getNodeId(node) === 'cm');
    if (!subject || !head || getNodeId(subject.parent) !== 'ipm') continue;
    const obstacles = plaqueTreeObstacles(nodes);
    const subjectInk = obstacles.find(obstacle => obstacle.connectorAttachment === 'sm:category').connectorInk;
    const headInk = obstacles.filter(obstacle => obstacle.connectorAttachment === 'cm:category' && obstacle.blocksConnectors);
    assert(headInk.every(ink => !plaquesOverlap(subjectInk, ink, 0)), 'the visible DP and wrapped C feature label must not overlap');
    for (const node of nodes) {
      if (node.parent && visible.has(getNodeId(node.parent))) assert(node.y > node.parent.y);
      const children = (node.children ?? []).filter(child => visible.has(getNodeId(child)));
      for (let index = 1; index < children.length; index++) assert(children[index - 1].x < children[index].x);
    }
    checked[visible.has('chm') ? 'after' : 'before']++;
  }
  assert(checked.before >= 1 && checked.after >= 1, 'the regression must exercise the source before and after head adjunction');
});

test('plaque allocation, camera bounds and painted nodes use the same reserved coordinates', () => {
  const steps = stepsFor(snapshots);
  const stage = { statement: 'The clauses are complete.', stageRecord: 'The head assigns Case.', workspaceForest: [snapshots.at(-1)],
    relations: [{ relation: 'CaseAssignment', anchors: { assigner: 'right-verb', bearer: 'right-object' }, values: { feature: 'Case', value: 'ACC' } }] };
  const plan = compileRelationRenderPlan([stage]);
  assert(plan.frames[0].items.some(item => item.kind === 'directed-path' && item.pathStyle === 'case-assignment'),
    'control needs a real Case plaque and its assigning path');
  for (const direction of ['ltr', 'rtl']) {
    const input = { steps, stageIndex: 0, completedCanvas: steps.at(-1).replayCanvasData, plan, width: 1596, height: 1016, direction };
    const space = measureStagePlaqueSpace(input);
    const size = stageTreeLayoutSize(steps, 0, 1596, 1016);
    const placements = buildReplayPlaqueLayouts(input)[0];
    assert(placements.size > 0);
    const bounds = buildStageCameraBounds({ ...input, plaqueLayout: placements });
    let firstRects;
    for (const [index, step] of steps.entries()) {
      const tree = laidOut(step, steps, size, direction), nodes = new Map(tree.descendants().map(node => [getNodeId(node), node]));
      for (const measured of space.scenes[index].nodes) assert.deepEqual({ x: measured.x, y: measured.y }, positions(tree).get(getNodeId(measured)));
      const rects = projectPlaqueLayout(placements, id => nodes.get(id) ?? null);
      if (firstRects) assert.deepEqual(rects, firstRects, 'the unchanged owner keeps the plaque and connector ports fixed');
      firstRects = rects;
      for (const rect of rects.values()) {
        assert(rect.x >= bounds.minX && rect.x + rect.width <= bounds.maxX);
        assert(rect.y >= bounds.minY && rect.y + rect.height <= bounds.maxY);
      }
      for (const node of tree.descendants()) assert(node.x >= bounds.minX && node.x <= bounds.maxX
        && node.y >= bounds.minY && node.y <= bounds.maxY);
    }
  }
});

test('later stages cannot stretch earlier branches or enlarge their layout budget', () => {
  const early = stepsFor([branch('early', [leaf('a', 'the'), leaf('b', 'students')])]);
  const later = stepsFor([coordinate(snapshots.at(-1))]).map(step => ({ ...step, replayFrameIndex: 1 }));
  const full = [...early, ...later];
  const size = stageTreeLayoutSize(early, 0, 1596, 1016);
  assert.deepEqual(stageTreeLayoutSize(full, 0, 1596, 1016), size);
  assert.deepEqual(positions(laidOut(early[0], full, size)), positions(laidOut(early[0], early, size)),
    'unrelated later syntax must not change early branch proportions');
});

test('a projection that later receives inserted layers is not stretched in advance across stages', async () => {
  const { buildStageLayoutGroups } = await import('../replay/stageCamera.ts');
  const { TREE_ROW_HEIGHT } = await import('../replay/treeSpacing.ts');
  const word = (id, label, surface, tokenIndex) => ({ id, label, word: surface, tokenIndex });
  const node = (id, label, children) => ({ id, label, children });
  const bridges = () => node('nbar', "N'", [word('n', 'N', 'bridges', 2)]);
  const adjective = () => node('ap', 'AP', [word('a', 'A', 'old', 1)]);
  // The model projects NP first and later adjoins inside it under the same NP id.
  const derivationStages = [
    { statement: 'Build the pieces.', stageRecord: 'NP, AP and D are separate.', relations: [],
      workspaceForest: [word('d', 'D', 'those', 0), adjective(), node('np', 'NP', [bridges()])] },
    { statement: 'Adjoin the AP inside NP.', stageRecord: 'A new N′ joins AP and the old N′.', relations: [],
      workspaceForest: [word('d', 'D', 'those', 0), node('np', 'NP', [node('nbar2', "N'", [adjective(), bridges()])])] },
    { statement: 'Merge D.', stageRecord: 'D takes the NP.', relations: [],
      workspaceForest: [node('dp', 'DP', [word('d', 'D', 'those', 0), node('np', 'NP', [node('nbar2', "N'", [adjective(), bridges()])])])] }
  ];
  const { playbackSteps: steps, replayDerivationFrames } = prepareReplay({ sentence: 'those old bridges',
    inputTokens: ['those', 'old', 'bridges'], derivationStages, includePlayback: true });
  const groups = buildStageLayoutGroups(steps, replayDerivationFrames);
  const sizeFor = index => stageTreeLayoutSize(steps, index, 1596, 1016, groups);
  const frames = steps.filter(step => step.replayCanvasData).map(step => {
    const size = sizeFor(step.replayFrameIndex);
    const reservation = buildStageCoordinateReservations(steps, step.replayFrameIndex, size, sizeFor, 'ltr')
      .get(step.replayCanvasData);
    const root = d3.hierarchy(step.replayCanvasData); applyVizIds(root);
    const visible = new Set(step.replayVisibleNodeIds);
    return { stage: step.replayFrameIndex, tree: layoutSyntaxTree(root, size, 'ltr', reservation, visible), visible };
  });
  const npAboveBridges = frames.filter(({ stage, visible }) => stage === 0 && visible.has('np') && visible.has('nbar'));
  assert(npAboveBridges.length > 0, 'stage one shows the authored NP over N′');
  for (const { tree, visible } of frames) {
    for (const child of tree.descendants().filter(item => visible.has(getNodeId(item)) && !item.data.replayLayoutOnly)) {
      const parent = child.ancestors().slice(1).find(item => visible.has(getNodeId(item))
        && !item.data.replayLayoutOnly && item.data.replayOrigin?.kind !== 'workspace');
      if (parent) assert(child.y - parent.y <= TREE_ROW_HEIGHT + 1e-6,
        `${getNodeId(parent)} → ${getNodeId(child)} spans more than one row`);
    }
  }
});

const pointScene = canvas => {
  const root = d3.hierarchy(canvas); applyVizIds(root);
  const tree = d3.tree().nodeSize([100, 100])(root), nodes = new Map(tree.descendants().map(node => [getNodeId(node), node]));
  return { nodes, visible: new Set(nodes.keys()), coordinates: positions(tree) };
};

for (const lowerSmallerAbove of [false, true]) test(`a fork whose daughters all wait for one wrapper stands one row above them${lowerSmallerAbove ? ', lowering the smaller side above' : ''}`, () => {
  const daughters = () => [branch('left', [leaf('left-word', 'vi')]), branch('right', [leaf('right-word', 'o')])];
  const current = pointScene(branch('root', [branch('fork', daughters())]));
  const future = pointScene(branch('root', [branch('fork', [branch('wrapper', daughters()), leaf('copy', 'o')])]));
  // The reserved rows: the fork keeps its own, and its daughters wait one row lower, under the wrapper.
  for (const [id, point] of current.coordinates) current.coordinates.set(id, { x: point.x + 11, y: future.coordinates.get(id).y });
  const prior = structuredClone(current.coordinates), completed = structuredClone(future.coordinates);
  retainCurrentDaughterRanks(current, future, { lowerSmallerAbove });
  const y = id => current.coordinates.get(id).y;
  for (const daughter of ['left', 'right']) assert.equal(y(daughter) - y('fork'), 100, `fork → ${daughter} spans one row`);
  assert.equal(y('fork') - y('root'), 100, 'the branch above the fork keeps one row');
  // Two nodes stand above four waiting ones: within one stage the smaller side moves at the insertion.
  const moved = lowerSmallerAbove ? ['root', 'fork'] : ['left', 'left-word', 'right', 'right-word'];
  for (const [id, point] of current.coordinates) {
    assert.equal(point.x, prior.get(id).x, `${id} keeps its horizontal reservation`);
    assert.equal(point.y, prior.get(id).y + (moved.includes(id) ? (lowerSmallerAbove ? 100 : -100) : 0), `${id} row`);
  }
  assert.deepEqual(future.coordinates, completed, 'the completed drawing is unchanged');
});

test('a fork with a daughter that keeps it as parent is left to the sister rank rule', () => {
  const core = branch('core', [leaf('word', 'books')]), sister = leaf('sister', 'old');
  const current = pointScene(branch('fork', [sister, core]));
  const future = pointScene(branch('fork', [sister, branch('wrapper', [core])]));
  current.coordinates.set('core', { ...current.coordinates.get('core'), y: 200 });
  const before = structuredClone(current.coordinates);
  for (const lowerSmallerAbove of [false, true]) retainCurrentDaughterRanks(current, future, { lowerSmallerAbove });
  assert.deepEqual(current.coordinates, before);
});

describe('Text continuity', () => {
  const leaf = id => ({ id, label: id });
  const find = (node, id) => node.id === id ? node : node.children?.map(child => find(child, id)).find(Boolean);

  function textScenes(word = 'the', displayed = 'The') {
    const determiner = { id: 'd', label: 'D', word, tokenIndex: 0, children: [{
      id: 'display-word', label: displayed, word: displayed, replayOrigin: { kind: 'word', ownerId: 'd' }
    }] };
    const subject = branch('dp', [determiner, branch('n', [leaf('students')])]);
    const predicate = branch('vp', [leaf('v'), leaf('object')]);
    return [branch('root', [subject, predicate]), branch('root', [subject,
      branch('cp', [leaf('c'), branch('tp', [leaf('t'), predicate])])])].map(canvas => structuredClone(canvas));
  }

  function stepsFor(canvases) {
    return canvases.map((replayCanvasData, replayStageStepIndex) => ({
      replayFrameIndex: 0, replayStageStepIndex, replayKind: 'micro', replayCanvasData,
      replayVisibleNodeIds: d3.hierarchy(replayCanvasData).descendants().map(node => node.data.id)
    }));
  }

  function positions(step, steps, size, stage = 0, direction = 'ltr') {
    const root = d3.hierarchy(step.replayCanvasData);
    applyVizIds(root);
    const coordinates = buildStageCoordinateReservations(steps, stage, size).get(step.replayCanvasData);
    layoutSyntaxTree(root, size, direction, coordinates, new Set(step.replayVisibleNodeIds));
    return new Map(root.descendants().map(node => [getNodeId(node), { x: node.x, y: node.y }]));
  }

  for (const [word, displayed] of [['the', 'The'], ['über', 'Über']]) {
    test(`${displayed} to ${word}: display casing alone keeps the unchanged subtree's geometry`, () => {
      const control = stepsFor(textScenes(word, displayed));
      const steps = structuredClone(control);
      Object.assign(find(steps[1].replayCanvasData, 'display-word'), { word, label: word });
      const original = structuredClone(steps);
      for (const size of [[1200, 800], [390, 700]]) for (const direction of ['ltr', 'rtl']) {
        for (let index = 0; index < steps.length; index++) {
          const actual = positions(steps[index], steps, size, 0, direction);
          assert.deepEqual(actual, positions(control[index], control, size, 0, direction),
            'changing only displayed capitalization has no geometry effect anywhere in the scene');
          assert.equal(actual.get('d').y, actual.get('n').y);
        }
      }
      assert.deepEqual(steps, original, 'reservation does not rewrite source or displayed spelling');
      assert.equal(find(steps[0].replayCanvasData, 'display-word').word, displayed);
      assert.equal(find(steps[1].replayCanvasData, 'display-word').word, word);
    });
  }

  const changes = [
    ['a changed authored word', canvases => {
      const d = find(canvases[1], 'd'); d.word = 'this';
      Object.assign(d.children[0], { word: 'This', label: 'This' });
    }],
    ['changed authored capitalization', canvases => { find(canvases[1], 'd').word = 'The'; }],
    ['a changed authored category', canvases => { find(canvases[1], 'd').label = 'D[plural]'; }],
    ['a changed token position', canvases => { find(canvases[1], 'd').tokenIndex = 1; }],
    ['a pronunciation change', canvases => { find(canvases[1], 'd').silent = true; }],
    ['a display child owned by another occurrence', canvases => {
      canvases.forEach(canvas => { find(canvas, 'display-word').replayOrigin.ownerId = 'n'; });
      Object.assign(find(canvases[1], 'display-word'), { word: 'the', label: 'the' });
    }],
    ['a non-word display origin', canvases => {
      canvases.forEach(canvas => { find(canvas, 'display-word').replayOrigin.kind = 'lexical'; });
      Object.assign(find(canvases[1], 'display-word'), { word: 'the', label: 'the' });
    }],
    ['casing beyond the first letter', canvases => {
      Object.assign(find(canvases[1], 'display-word'), { word: 'THE', label: 'THE' });
    }],
    ['a display annotation that differs from its word', canvases => {
      Object.assign(find(canvases[1], 'display-word'), { word: 'the', label: 'the[focus]' });
    }]
  ];

  for (const [name, change] of changes) test(`${name} still invalidates unchanged-subtree retention`, () => {
    const canvases = textScenes(); change(canvases);
    const steps = stepsFor(canvases), original = structuredClone(steps);
    assert.notEqual(retainedSubtreeMaterial(find(canvases[0], 'dp')), retainedSubtreeMaterial(find(canvases[1], 'dp')),
      'the authored occurrence must not be classified as unchanged by the display-only exception');
    assert.deepEqual(steps, original);
  });

  test('entry 24 frames 17–20: the relative-clause subject keeps one form and does not split D and N ranks', () => {
    const record = JSON.parse(fs.readFileSync(new URL('../fixtures/replay-regressions/reviewed-construction.json', import.meta.url)))
      .cases.find(entry => entry.reviewNumber === 24);
    const original = JSON.stringify(record);
    const result = prepareReplay({ ...record, includePlayback: true }), steps = result.playbackSteps;
    const snapshots = JSON.stringify(steps.map(step => step.replayCanvasData));
    const stage = 2, groups = buildStageLayoutGroups(steps, result.replayDerivationFrames);
    // "the students" is never first in the final sentence, so it keeps one
    // lowercase form. Main showed "The" until "which" moved in front of it, a
    // case flip on a word that had not moved; the ranks must hold either way.
    assert.equal(find(steps[16].replayCanvasData, 'dStudents').word, 'the');
    assert.equal(find(steps[16].replayCanvasData, 'dStudents::__leaf').word, 'the');
    assert.equal(find(steps[18].replayCanvasData, 'dStudents::__leaf').word, 'the');
    for (const direction of ['ltr', 'rtl']) {
      const size = stageTreeLayoutSize(steps, stage, 1596, 1016, groups);
      let entry;
      for (const frame of [17, 18, 19, 20]) {
        const actual = positions(steps[frame - 1], steps, size, stage, direction);
        assert.equal(actual.get('dStudents').y, actual.get('nStudents').y, `frame ${frame}: D and N share a rank`);
        if (!entry) entry = actual;
        for (const id of ['dStudents', 'dStudents::__leaf', 'nStudents', 'nStudents::__leaf']) {
          assert.deepEqual(actual.get(id), entry.get(id), `frame ${frame}: ${id} keeps its position`);
        }
      }
    }
    assert.equal(JSON.stringify(record), original, 'the model-authored record is byte-for-byte unchanged');
    assert.equal(JSON.stringify(steps.map(step => step.replayCanvasData)), snapshots, 'the displayed casing is unchanged');
  });
});
