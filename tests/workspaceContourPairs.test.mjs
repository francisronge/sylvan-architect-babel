import test from 'node:test';
import assert from 'node:assert/strict';
import {
  prepareWorkspaceContourPair,
  workspaceContourPairCollision,
  createWorkspaceContourPairPreparer
} from '../replay/workspaceContourPairs.ts';
import { cubicIntersectsRect } from '../replay/relations/curveClearance.ts';
import { rigidPoseGraph } from '../replay/workspacePoseGraph.ts';
import { placeRigidGroups } from '../replay/workspacePosePlacement.ts';

const rect = (x, y, width, height) => ({ x, y, width, height });
const translated = (r, dx) => ({ ...r, x: r.x + dx, y: r.y + 0,
  ...(r.curve ? { curve: Object.fromEntries(Object.entries(r.curve).map(([id, p]) => [id, { x: p.x + dx, y: p.y + 0 }])) } : {}) });
// Frozen V9 arithmetic and contact order, retained as the differential oracle.
function legacy(left, right) {
  const pairs = [], sorted = [...right].sort((a, b) => a.y - b.y); let separation = 1;
  for (const a of left) for (const b of sorted) {
    if (b.y >= a.y + a.height) break;
    if (b.y + b.height <= a.y) continue;
    pairs.push([a, b]); separation = Math.max(separation, a.x + a.width - b.x + 16);
  }
  return { separation, pairs, collision: dx => pairs.find(([a, b]) => {
    const shifted = translated(b, dx), width = Math.min(a.x + a.width, shifted.x + shifted.width) - Math.max(a.x, shifted.x);
    return width > 1e-6 && Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) > 1e-6
      && (!a.curve || cubicIntersectsRect(a.curve, shifted, a.curvePadding))
      && (!shifted.curve || cubicIntersectsRect(shifted.curve, a, shifted.curvePadding));
  }) };
}
function parity(left, right, offsets) {
  const old = legacy(left, right), pair = prepareWorkspaceContourPair(left, right);
  assert.ok(Object.is(pair.separation, old.separation));
  for (const dx of offsets) {
    const expected = old.collision(dx), actual = workspaceContourPairCollision(pair, dx);
    assert.equal(actual?.[0], expected?.[0]); assert.equal(actual?.[1], expected?.[1]);
  }
  return pair;
}

test('compact contacts preserve stable equal-Y and left order', () => {
  const left = [rect(0, 10, 100, 50), rect(0, 0, 100, 80)];
  const first = rect(10, 20, 10, 10), second = rect(20, 20, 10, 10), earlier = rect(0, -20, 10, 10);
  const right = [first, second, earlier], before = structuredClone([left, right]), pair = prepareWorkspaceContourPair(left, right);
  assert.equal(pair.separation, legacy(left, right).separation);
  const contact = workspaceContourPairCollision(pair, 0);
  assert.equal(contact[0], left[0]); assert.equal(contact[1], first);
  assert.deepEqual(workspaceContourPairCollision(pair, 0), contact);
  assert.deepEqual([left, right], before);
});

for (const axis of ['x', 'y']) test(`exact overlap threshold is unchanged on ${axis} near +/-1e-6`, () => {
  for (const overlap of [-1e-6, 0, 1e-6 - 1e-12, 1e-6, 1e-6 + 1e-12, 2e-6]) {
    const a = rect(0, 0, 1, 1), b = rect(axis === 'x' ? 1 - overlap : 0, axis === 'y' ? 1 - overlap : 0, 1, 1);
    parity([a], [b], [0, -0]);
  }
});

test('scalar rejection does not inspect or translate a distant curve', () => {
  const b = rect(1000, 0, 10, 10); Object.defineProperty(b, 'curve', { get() { throw Error('unneeded curve access'); } });
  const pair = prepareWorkspaceContourPair([rect(0, 0, 10, 10)], [b]);
  assert.equal(workspaceContourPairCollision(pair, 0), undefined);
});

test('large-coordinate cancellation retains shifted-X then shifted-right arithmetic', () => {
  const large = 2 ** 53;
  parity([rect(0, 0, 5, 10), rect(-large, 0, 4, 10)], [rect(large, 0, 1, 10)], [-large, -large + 2, -large - 2, 0]);
});

for (const sign of [1, -1]) test(`native curves retain exact contact order with RTL-like offsets (${sign})`, () => {
  const curve = { source: { x: 0, y: 0 }, control1: { x: 0, y: 107.5 }, control2: { x: sign * 2200, y: 107.5 }, target: { x: sign * 2200, y: 215 } };
  const branch = { ...rect(Math.min(0, sign * 2200) - 5, -5, 2210, 225), curve, curvePadding: 5 };
  const corner = rect(sign === 1 ? 2125 : -2275, 65, 150, 110), crossing = { ...corner, y: 85 };
  for (const dx of [-2000, -100, 0, 100, 2000]) {
    const shifted = [corner, crossing].map(r => ({ ...r, x: r.x - dx }));
    const pair = parity([branch], shifted, [dx]);
    assert.equal(workspaceContourPairCollision(pair, dx)?.[1], shifted[1]);
    parity(shifted, [branch], [-dx]);
  }
});

test('two curved obstacles keep both legacy curve checks and answer-map ownership', () => {
  const curve = y => ({ source: { x: 0, y }, control1: { x: 0, y: y + 20 }, control2: { x: 40, y: y + 20 }, target: { x: 40, y: y + 40 } });
  const a = { ...rect(-5, -5, 50, 50), curve: curve(0), curvePadding: 5 };
  const b = { ...rect(-5, 5, 50, 50), curve: curve(10), curvePadding: 5 };
  const pair = parity([a], [b], [-100, -20, 0, 20, 100]);
  assert.equal(pair.answers.size, 0); pair.answers.set(0, false); workspaceContourPairCollision(pair, 0); assert.equal(pair.answers.get(0), false);
});

test('prefix skips completed rows without changing equal-Y contact order', () => {
  const earlier = rect(0, -40, 10, 5), touching = rect(0, -20, 10, 10);
  const first = rect(0, -10, 10, 10), second = rect(1, -10, 10, 10);
  const left = [rect(0, -10, 10, 5), rect(0, -9, 10, 5)];
  const pair = parity(left, [first, earlier, second, touching], [0, -10, 10]);
  assert.equal(workspaceContourPairCollision(pair, 0)[1], first);
});

test('a long early rectangle remains eligible behind completed short rows', () => {
  const long = rect(0, -100, 40, 500);
  const right = [long, ...Array.from({ length: 40 }, (_, index) => rect(5, index * 5, 10, 1))];
  const pair = parity([rect(0, 300, 40, 10)], right, [-50, 0, 50]);
  assert.equal(workspaceContourPairCollision(pair, 0)[1], long);
});

test('negative coordinates, exact touches and inverted vertical extents retain the original scan', () => {
  const left = [rect(-30, -20, 10, 10), rect(-30, -10, 10, 0), rect(-30, -5, 10, -10), rect(-30, -0, 10, 10)];
  const right = [rect(-25, -100, 10, 80), rect(-25, -20, 10, 5), rect(-25, -10, 10, 10), rect(-25, 0, 10, -10)];
  parity(left, right, [-20, -0, 0, 20]);
});

test('nonfinite right extents preserve the original ordered scan and pair identities', () => {
  for (const field of ['y', 'height']) for (const value of [NaN, Infinity, -Infinity]) {
    const invalid = { ...rect(1, 2, 3, 4), [field]: value };
    parity([rect(0, 0, 10, 10), rect(-10, -20, 30, 40)], [rect(0, -10, 10, 5), invalid, rect(0, 3, 10, 5)], [-10, -0, 0, 10]);
  }
  parity([rect(0, 0, 10, 10)], [rect(0, Number.MAX_VALUE, 10, Number.MAX_VALUE), rect(0, 0, 10, 10)], [0]);
});

test('nonfinite left extents preserve the original ordered scan and separation arithmetic', () => {
  for (const field of ['y', 'height']) for (const value of [NaN, Infinity, -Infinity]) {
    const invalid = { ...rect(1, 2, 3, 4), [field]: value };
    parity([invalid], [rect(0, -10, 10, 5), rect(0, 0, 10, 10), rect(0, 20, 10, 10)], [-10, -0, 0, 10]);
  }
  parity([rect(0, Number.MAX_VALUE, 10, Number.MAX_VALUE)], [rect(0, 0, 10, 10)], [0]);
});

test('separation and lazy contacts avoid rescanning a fully completed vertical prefix', () => {
  let reads = 0;
  const count = 128;
  const right = Array.from({ length: count }, (_, index) => ({
    x: 0, get y() { reads++; return index * 2; }, width: 10, height: 1
  }));
  const left = Array.from({ length: count }, () => rect(0, 1000, 10, 10));
  const pair = prepareWorkspaceContourPair(left, right);
  assert.equal(pair.separation, 1);
  assert.equal(workspaceContourPairCollision(pair, 0), undefined);
  assert.ok(reads < count * 10, `expected one index build instead of repeated scans, got ${reads} reads`);
});

test('a previously prepared pair without a prefix keeps the legacy scan', () => {
  const left = [rect(0, 0, 10, 10)], right = [rect(0, -10, 10, 30), rect(1, 0, 10, 10)];
  const old = legacy(left, right);
  const pair = { left, rightByY: [...right].sort((a, b) => a.y - b.y), separation: old.separation, answers: new Map() };
  const contact = workspaceContourPairCollision(pair, 0);
  assert.equal(contact[0], old.pairs[0][0]);
  assert.equal(contact[1], old.pairs[0][1]);
});

const compare = (prepare, left, right) => {
  const expected = prepareWorkspaceContourPair(left, right), actual = prepare(left, right);
  assert.ok(Object.is(actual.separation, expected.separation));
  assert.deepEqual(actual.rightByY, expected.rightByY);
  for (const dx of [-100, -0, 0, 1 / 3, 10, 1e6]) {
    const a = workspaceContourPairCollision(actual, dx), b = workspaceContourPairCollision(expected, dx);
    assert.deepEqual(a, b);
    if (a) { assert.equal(a[0], b[0]); assert.equal(a[1], b[1]); }
  }
  return actual;
};

test('vertical index reuse preserves current horizontal arithmetic and exact ordered contact identities', () => {
  const prepare = createWorkspaceContourPairPreparer();
  const curve = { source: { x: 0, y: 0 }, control1: { x: 0, y: 50 }, control2: { x: 100, y: 50 }, target: { x: 100, y: 100 } };
  const left = Array.from({ length: 21 }, (_, i) => ({ x: i / 3 - 50, y: (i % 4) * 20, width: 30, height: 31 }));
  const right = Array.from({ length: 26 }, (_, i) => ({ x: 35 - i / 7, y: ((i * 3) % 5) * 20, width: 25, height: 26 }));
  right.splice(6, 0, { x: -5, y: -5, width: 110, height: 110, curve, curvePadding: 5 });
  const before = compare(prepare, left, right);
  const movedLeft = left.map(rect => ({ ...rect, x: rect.x + 2 ** 53, width: rect.width + 1 }));
  const movedRight = right.map(rect => ({ ...rect, x: rect.x + 2 ** 53 }));
  const after = compare(prepare, movedLeft, movedRight);
  assert.notEqual(after.rightByY, before.rightByY);
  assert.notEqual(after.maximumBottomByPrefix, before.maximumBottomByPrefix);
  assert.notEqual(after.answers, before.answers);
  before.maximumBottomByPrefix.fill(NaN);
  before.rightByY.reverse();
  compare(prepare, movedLeft, movedRight);
});

test('duplicate source objects and equal vertical values retain stable original-index sorting', () => {
  const prepare = createWorkspaceContourPairPreparer();
  const shared = { x: 0, y: 1, width: 10, height: 10 };
  const left = [{ x: 0, y: 0, width: 10, height: 20 }];
  compare(prepare, left, [shared, shared, { ...shared }]);
  const next = compare(prepare, left, [{ ...shared, x: 100 }, { ...shared, x: 200 }, { ...shared, x: 5 }]);
  assert.equal(workspaceContourPairCollision(next, 0)[1].x, 5);
});

test('in-place vertical edits invalidate; horizontal edits reuse; signed zero remains an exact input', () => {
  const prepare = createWorkspaceContourPairPreparer();
  const left = [{ x: 0, y: 0, width: 10, height: 20 }], right = [{ x: 0, y: 5, width: 10, height: 20 }];
  compare(prepare, left, right);
  right[0].x = 99;
  compare(prepare, left, right);
  right[0].y = -10;
  compare(prepare, left, right);
  right[0].y = 5;
  compare(prepare, left, right);
  left[0].y = -0;
  compare(prepare, left, right);
  compare(createWorkspaceContourPairPreparer(), left, right);
});

test('nonfinite vertical inputs retain the original sort and scan without reuse', () => {
  for (const y of [NaN, Infinity, -Infinity]) {
    const prepare = createWorkspaceContourPairPreparer();
    const left = [{ x: 0, y, width: 20, height: 10 }], right = [{ x: 10, y: 0, width: 20, height: 10 }];
    compare(prepare, left, right);
  }
  const overflow = [{ x: 0, y: Number.MAX_VALUE, width: 10, height: Number.MAX_VALUE }];
  compare(createWorkspaceContourPairPreparer(), overflow, overflow);
});

test('touching, negative heights, empty collections and large coordinates match the original scan', () => {
  const prepare = createWorkspaceContourPairPreparer();
  const rectangles = [-20, -0, 0, 1e-6, 1, 2 ** 53].flatMap(y => [-1, 0, 1, 20].map(height => ({ x: y, y, width: 10, height })));
  compare(prepare, rectangles, rectangles);
  compare(prepare, [], rectangles);
  compare(prepare, rectangles, []);
});

test('crossing entry and contact limits preserves outputs and previously returned pairs', () => {
  const prepare = createWorkspaceContourPairPreparer();
  const make = y => [{ x: 0, y, width: 10, height: 10 }];
  const first = compare(prepare, make(0), make(0));
  const snapshot = structuredClone(first);
  for (let i = 1; i <= 256; i++) prepare(make(i), make(i));
  compare(prepare, make(0), make(0));
  assert.deepEqual(first, snapshot);
  const large = (y, count = 400) => Array.from({ length: count }, () => ({ x: 0, y, width: 10, height: 10 }));
  compare(prepare, large(100), large(100));
  prepare(large(200), large(200));
  compare(prepare, large(100), large(100));
  const oversized = compare(prepare, large(300, 513), large(300, 512));
  assert.equal(oversized.separation, prepareWorkspaceContourPair(large(300, 513), large(300, 512)).separation);
});

const atom = (id, incarnation, obstacles = []) => ({ id, incarnation, children: [], obstacles,
  members: new Map([[id, { x: 0, y: 0 }]]) });
const frame = (roots, step = {}) => {
  const nodes = new Map();
  const visit = node => { nodes.set(node.id, node); node.children.forEach(visit); };
  roots.forEach(visit);
  return { roots, nodes, step: { replayCanvasData: {}, replayKind: 'micro', operation: 'LexicalSelect', ...step } };
};
const refs = (...frames) => frames.map(nodes => ({ nodes: Object.entries(nodes).map(([id, [x, y]]) => ({ id, x, y })) }));
const translate = (rect, x, y) => ({ ...rect, x: rect.x + x, y: rect.y + y,
  ...(rect.curve ? { curve: Object.fromEntries(Object.entries(rect.curve).map(([key, point]) =>
    [key, { x: point.x + x, y: point.y + y }])) } : {}) });
const collides = (a, b) => Math.min(a.x + a.width, b.x + b.width) > Math.max(a.x, b.x) + 1e-6
  && Math.min(a.y + a.height, b.y + b.height) > Math.max(a.y, b.y) + 1e-6
  && (!a.curve || cubicIntersectsRect(a.curve, b, a.curvePadding))
  && (!b.curve || cubicIntersectsRect(b.curve, a, b.curvePadding));

test('an isolated pose does not materialize collision ink but later peers still receive clearance', () => {
  const single = atom('single', 0);
  Object.defineProperty(single, 'obstacles', { get() { throw Error('isolated ink has no collision opponent'); } });
  const alone = placeRigidGroups(rigidPoseGraph([frame([single])]), refs({ single: [50, 70] }));
  assert.equal(alone.accepted, true);
  assert.deepEqual(alone.coordinates[0].get('single'), { x: 50, y: 70 });
  const left = atom('left', 1, [{ x: -10, y: -10, width: 20, height: 20 }]);
  const right = atom('right', 2, [{ x: -10, y: -10, width: 20, height: 20 }]);
  const pair = placeRigidGroups(rigidPoseGraph([frame([left, right])]), refs({ left: [0, 0], right: [0, 0] }));
  assert.equal(pair.accepted, true);
  assert.deepEqual(pair.coordinates[0].get('left'), { x: 0, y: 0 });
  assert.deepEqual(pair.coordinates[0].get('right'), { x: -21, y: 0 });
});

test('fixed pose conflicts retain every exact contact, pair order, metadata and shared translated objects', () => {
  const left = atom('left', 0, Array.from({ length: 40 }, (_, index) => ({
    x: -30, y: (index % 9) * 31 - 120, width: 50, height: 22, owner: `left-${index}`
  })));
  const right = atom('right', 1, Array.from({ length: 48 }, (_, index) => ({
    x: -20, y: ((index * 7) % 13) * 23 - 120, width: 40, height: 19, owner: `right-${index}`
  })));
  const curve = { source: { x: 400, y: -500 }, control1: { x: 400, y: 0 },
    control2: { x: 400, y: 100 }, target: { x: 400, y: 500 } };
  right.obstacles.splice(5, 0, { x: -100, y: -500, width: 600, height: 1000, curve, curvePadding: 1, owner: 'curve-miss' });
  right.obstacles.splice(19, 0, { x: -10, y: -1000, width: 10, height: 2000, owner: 'long' });
  right.obstacles.push({ x: -10, y: NaN, width: 10, height: 10, owner: 'nonfinite' });
  const graph = rigidPoseGraph([frame([left, right])]);
  const delta = { x: 1 / 3, y: 2 / 3 };
  graph.union.join(graph.variables[0].get('left'), graph.variables[0].get('right'), delta);
  const before = structuredClone({ parent: graph.union.parent, offset: graph.union.offset });
  const a = left.obstacles.map(rect => translate(rect, 0, 0));
  const b = right.obstacles.map(rect => translate(rect, delta.x, delta.y));
  const pairs = a.flatMap(x => b.filter(y => collides(x, y)).map(y => ({ a: x, b: y })));
  const result = placeRigidGroups(graph, refs({ left: [0, 0], right: [0, 0] }));
  assert.deepEqual(result, { accepted: false, reason: 'fixed-group-clearance',
    conflicts: [{ frame: 1, roots: ['left', 'right'], pairs }] });
  assert.ok(pairs.length > 20);
  assert.equal(result.conflicts[0].pairs.some(pair => pair.b.owner === 'curve-miss'), false);
  const first = result.conflicts[0].pairs[0];
  const sameLeft = result.conflicts[0].pairs.find((pair, index) => index > 0 && pair.a.owner === first.a.owner);
  assert.equal(first.a, sameLeft.a);
  assert.notEqual(first.a, left.obstacles[0]);
  assert.deepEqual({ parent: graph.union.parent, offset: graph.union.offset }, before);
});

test('exact touching, epsilon overlaps and nonfinite boxes retain the nested collision predicate', () => {
  const values = [-Infinity, -1, -0, 0, 1e-6, 1, 1 + 1e-6, 1 + 2e-6, 2 ** 53, Infinity, NaN];
  const left = atom('left', 0, values.map(y => ({ x: 0, y, width: 2, height: 1 })));
  const right = atom('right', 1, values.map(y => ({ x: 0, y, width: 2, height: 1 })));
  const graph = rigidPoseGraph([frame([left, right])]);
  graph.union.join(graph.variables[0].get('left'), graph.variables[0].get('right'), { x: 0, y: 0 });
  const a = left.obstacles.map(rect => translate(rect, 0, 0)), b = right.obstacles.map(rect => translate(rect, 0, 0));
  const pairs = a.flatMap(x => b.filter(y => collides(x, y)).map(y => ({ a: x, b: y })));
  const result = placeRigidGroups(graph, refs({ left: [0, 0], right: [0, 0] }));
  assert.deepEqual(result.conflicts[0].pairs, pairs);
  right.obstacles.forEach(rect => { rect.x = 20; });
  assert.equal(placeRigidGroups(graph, refs({ left: [0, 0], right: [0, 0] })).accepted, true,
    'the broad phase is scoped to the current placement call');
});

test('many disjoint obstacles do not change a rejected optional tie or its later placement', () => {
  const make = padded => {
    const a = atom('a', 0, [{ x: -10, y: -10, width: 20, height: 20 }]);
    const wide = atom('b', 1, [{ x: -100, y: -10, width: 200, height: 20 }]);
    const narrow = atom('b', 2, [{ x: -10, y: -10, width: 20, height: 20 }]);
    const landing = atom('landing', 3);
    if (padded) wide.obstacles.unshift(...Array.from({ length: 30 }, (_, index) => ({
      x: -100, y: 1000 + index * 100, width: 200, height: 20
    })));
    const parent = { id: 'parent', incarnation: 4, children: [a, narrow], obstacles: [],
      members: new Map([['parent', { x: 0, y: 0 }], ['a', { x: -25, y: 100 }], ['b', { x: 25, y: 100 }]]) };
    const movement = { replayKind: 'relation', replayRelationIdentity: { stageIndex: 1, relationIndex: 0 },
      replayRelationLinks: [{ authoredRelationKey: '1:0', renderFamily: 'trajectory', priorSourceNodeId: 'a', witnessNodeId: 'a', targetNodeId: 'landing' }] };
    const graph = rigidPoseGraph([frame([a, wide]), frame([a, narrow, landing], movement),
      frame([parent, landing], { replayKind: 'macro', operation: 'StageRecord' })]);
    return placeRigidGroups(graph, refs({ a: [0, 0], b: [1000, 0] }, { a: [0, 0], b: [1000, 0], landing: [-1000, 0] },
      { parent: [500, -100], a: [0, 0], b: [1000, 0], landing: [-1000, 0] }));
  };
  const expected = make(false);
  assert.equal(expected.accepted, true);
  assert.deepEqual(make(true), expected);
});

test('repeated contours place exactly as distinct copies of them, wherever they meet', () => {
  // The same immutable obstacle lists meet in several frames, at equal and at
  // different offsets. Shared lists are measured once per exact placement;
  // copies are measured per frame.
  const ink = (seed, count) => Array.from({ length: count }, (_, index) => ({
    x: ((seed * 37 + index * 53) % 97) / 3 - 40, y: ((seed * 11 + index * 29) % 41) * 7.25 - 140,
    width: 9 + (index % 5) * 6.5, height: 6 + (index % 3) * 9 }));
  const make = shared => {
    const lists = [ink(1, 40), ink(2, 36)];
    const list = index => shared ? lists[index] : structuredClone(lists[index]);
    // Two peers placed first share one contour list but stand apart. The later
    // contour meets both in every frame, so one pair of lists recurs at two offsets.
    const frames = [frame([atom('a', 0, list(0)), atom('z', 2, list(0))]),
      ...Array.from({ length: 5 }, () => frame([atom('a', 0, list(0)), atom('z', 2, list(0)), atom('b', 1, list(1))]))];
    const positions = [{ a: [-200, 0], z: [20.5, 0] },
      ...Array.from({ length: 5 }, () => ({ a: [-200, 0], z: [20.5, 0], b: [10 / 3, 0.5] }))];
    return placeRigidGroups(rigidPoseGraph(frames), refs(...positions));
  };
  const copies = make(false);
  assert.equal(copies.accepted, true);
  assert.notEqual(copies.coordinates[5].get('b').x, 10 / 3, 'the later contour is cleared from the second peer');
  assert.deepEqual(make(true), copies);
});
