import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test, { describe } from 'node:test';
import { fileURLToPath } from 'node:url';
import * as d3 from 'd3';
import { carriedShift, paintedShift } from '../replay/cameraCarry.ts';
import { buildCorpusSnapshot } from '../scripts/replayCorpusSnapshot.mjs';
import { replayMotionFaults } from '../scripts/replayMotionContinuity.mjs';
import { fixtureRecord } from './helpers/replayInvariantCorpus.mjs';
import { checkFirstPaintContinuity } from './helpers/cameraInvariants.mjs';
import { CAMERA_VIEWPORTS, traceCamera, auditCameraRecord } from './helpers/cameraTrace.mjs';
import { prepareVisualRecord, VIEWPORTS } from './helpers/visualFrames.mjs';
import { carryCamera } from '../components/treeViewport.ts';

/* The camera carry of a stage crossing takes the median shift of the syntax the
 * crossing leaves in place. With an even count whose middle shifts differ, it
 * takes their midpoint, as on main, except where the stage plan's own closing
 * moves one side of a movement's room across that crossing: there it keeps the
 * block that holds still. The plan records those crossings (closesOnEntry), and
 * stage alignment (carriedShift) and the screen (paintedShift) read the same rule. */

// Three nodes hold still, two close by 150 and one by 60: the middle two shifts are -60 and 0.
const shifts = { a: 0, b: 0, c: 0, d: -150, e: -150, f: -60 };
const before = new Map(Object.keys(shifts).map((id, index) => [id, { x: index * 100, y: 100, parentId: null }]));
const after = new Map(Object.entries(shifts).map(([id, dx], index) => [id, { x: index * 100 + dx, y: 100, parentId: null }]));
const hierarchy = points => {
  const root = d3.hierarchy({ id: 'root', children: Object.keys(shifts).map(id => ({ id })) });
  return new Map(root.children.map(node => { const point = points.get(node.data.id); node.x = point.x; node.y = point.y; return [node.data.id, node]; }));
};

test('a tied crossing without a closing keeps the midpoint, in both carries', () => {
  assert.deepEqual(paintedShift(before, after), { x: -30, y: 0 });
  assert.deepEqual(carriedShift(hierarchy(before), hierarchy(after)), { x: -30, y: 0 });
});

test('a tied crossing the plan closed at keeps the block that holds still, in both carries', () => {
  assert.deepEqual(paintedShift(before, after, { closing: true }), { x: 0, y: 0 });
  assert.deepEqual(carriedShift(hierarchy(before), hierarchy(after), { closing: true }), { x: 0, y: 0 });
});

const root = fileURLToPath(new URL('../', import.meta.url));
async function measure(id, input) {
  const { records: [record] } = await buildCorpusSnapshot(root, [
    { id, input: { ...input, includePlayback: true }, expect: {} }
  ], { width: 1600, height: 948, direction: 'ltr' });
  assert.equal(record.error, undefined, record.error);
  return record;
}
const painted = frame => new Map(frame.points.map(point => [point.id, { x: point.x, y: point.y, parentId: point.parent }]));
// Frame numbers are 1-based, as Replay shows them.
const crossing = ({ frames }, frame) => [frames[frame - 2], frames[frame - 1]];

test('Arabic holdout: the tied crossing into frame 28 has no closing and keeps the midpoint carry', async () => {
  const record = await measure('holdout', fixtureRecord('movement/holdout-transitions.json#/0'));
  const [from, to] = crossing(record, 28);
  assert.notEqual(from.stage, to.stage);
  assert.equal(to.closing, undefined, 'the plan records no closing at this crossing');
  const midpoint = paintedShift(painted(from), painted(to)), tie = paintedShift(painted(from), painted(to), { closing: true });
  assert.ok(Math.abs(midpoint.x - tie.x) > 100, 'the crossing is tied');
  assert.equal(midpoint.x, -22.5);
});

test('Opus n4-12: the plan records its closing at the crossing into frame 69, and the carry it reads keeps the motion rule clean', async () => {
  const { analyses } = JSON.parse(await readFile(new URL('./data/stage-layout-regressions.json', import.meta.url), 'utf8'));
  const { source, ...input } = analyses[18];
  const record = await measure('n4-12', input);
  const [from, to] = crossing(record, 69);
  assert.notEqual(from.stage, to.stage);
  assert.equal(to.closing, true, 'the plan records the closing at this crossing');
  const faults = record => replayMotionFaults(record).filter(fault => fault.frame === 69 && fault.distance >= 20);
  assert.deepEqual(faults(record), []);
  const unrecorded = { ...record, frames: record.frames.map(({ closing, held, ...frame }) => frame) };
  assert.ok(faults(unrecorded).length, 'without the record the midpoint carry jumps the attached syntax');
});

/* The camera audit counts syntax that a movement step's own closing moves (the
 * closing Francis approved on 25 October 2026: "yes, the closing the gap is
 * alright.") as moved. The grant only excuses: other syntax that jumps is still
 * reported, and a grant never raises the median the rule reads. */

const pose = { x: 0, y: 0, k: 1 };
const frame = (positions, closing) => ({ stage: 0, nodes: new Map(Object.entries(positions)
  .map(([id, x]) => [id, { x, y: 100, ancestors: ['root'] }]).concat([['root', { x: 300, y: 0, ancestors: [] }]])), closing });
const trace = (before, after) => ({ canvas: { width: 2000, height: 1000 }, frames: [before, after],
  passes: [{ name: 'forward', steps: [{ from: 0, to: 1, before: pose, first: pose, settled: pose }] }] });
const jumps = value => checkFirstPaintContinuity(value).filter(finding => finding.subtype.startsWith('jump:')).map(finding => finding.measure);

const still = { a: 100, b: 200 }, side = { c: 400, d: 500, e: 600 };
const closed = Object.fromEntries(Object.entries(side).map(([id, x]) => [id, x - 150]));

test('a closing side that is most of the tree is not a first-paint jump', () => {
  assert.deepEqual(jumps(trace(frame({ ...still, ...side }), frame({ ...still, ...closed }, new Set(Object.keys(side))))), []);
});

test('the same motion without the closing grant is a jump', () => {
  // Three of the six attached nodes moving 150 px: a median of 75 px.
  assert.deepEqual(jumps(trace(frame({ ...still, ...side }), frame({ ...still, ...closed }))), [75]);
});

test('syntax outside the closing that jumps is still reported', () => {
  const after = frame({ ...closed, a: 160, b: 260, c: 460 }, new Set(['d', 'e']));
  assert.deepEqual(jumps(trace(frame({ ...still, ...side }), after)), [60]);
});

test('a grant never raises the median the rule reads', () => {
  // Without the grant the median is 15 px; read only over the two that moved it would be 30.
  const after = frame({ a: 100, b: 200, c: 430, d: 530 }, new Set(['a', 'b']));
  assert.deepEqual(jumps(trace(frame({ a: 100, b: 200, c: 400, d: 500 }), after)), []);
});

test('Arabic relative: the audit grants the movement step its closing and would report it without', () => {
  const record = fixtureRecord('movement/holdout-transitions.json#/6');
  const real = traceCamera(prepareVisualRecord(record), CAMERA_VIEWPORTS.find(entry => entry.name === 'desktop'), { reversals: false });
  const forward = { ...real, passes: real.passes.filter(pass => pass.name === 'forward') };
  assert(real.frames[13].closing.size > 0, 'the movement closes the gap it leaves');
  assert.deepEqual(checkFirstPaintContinuity(forward).filter(finding => finding.frame === '13>14'), []);
  const ungranted = { ...forward, frames: forward.frames.map(entry => ({ ...entry, closing: undefined })) };
  assert(checkFirstPaintContinuity(ungranted).some(finding => finding.frame === '13>14' && finding.subtype === 'jump:relayout'));
});

/* The camera carry across a stage crossing holds still the syntax the crossing
 * leaves in place, and never splits the difference between two blocks of it:
 * - when a lowered subtree leaves the held syntax in two equal blocks, the carry
 *   follows the block the rest of the unmoved syntax agrees with;
 * - when the movement opening a stage closes the room it leaves, the stage plan
 *   records the syntax that closing does not move (stageCoordinates.entryCarry)
 *   and the carry holds it, so the closing side slides toward the gap, unless
 *   that would first paint shared syntax farther beyond the view. */

const point = (x, y, parentId = null) => ({ x, y, parentId });

test('a lowered crossing whose held syntax splits evenly follows the block the other unmoved syntax shares', () => {
  // Spanish V-to-v: v is lowered under the new complex head; Ana stays and the
  // trace beside the head is pushed 300 right, so the held nodes split 2:2.
  const before = new Map([['pred', point(0, 0)], ['ana', point(-100, 100, 'pred')], ['core', point(100, 100, 'pred')],
    ['v', point(80, 200, 'core')], ['venga', point(120, 200, 'core')], ['anaWord', point(-100, 300, 'ana')], ['vengaWord', point(120, 300, 'venga')]]);
  const after = new Map([['pred', point(5, 0)], ['ana', point(-100, 100, 'pred')], ['core', point(110, 100, 'pred')],
    ['head', point(-20, 200, 'core')], ['v', point(60, 300, 'head')], ['venga', point(420, 200, 'core')],
    ['anaWord', point(-100, 300, 'ana')], ['vengaWord', point(420, 300, 'venga')]]);
  assert.deepEqual(paintedShift(before, after), { x: 0, y: 0 });
});

const desktop = VIEWPORTS.find(viewport => viewport.name === 'desktop');
const jumpsAt = (id, frames) => auditCameraRecord(id, fixtureRecord(id), { viewports: [desktop] }).findings
  .filter(finding => finding.rule === 'first-paint-continuity' && finding.subtype.startsWith('jump') && frames.includes(finding.frame));

test('Spanish V-to-v: crossing into the head movement keeps the unmoved syntax still', () => {
  assert.deepEqual(jumpsAt('replay-regressions/workspace-spanish-continuity.json#', ['6>7', '7>6']), []);
});

for (const [id, frames] of [
  ['movement/clause-context.json#/cases/3', ['39>40', '40>39']],
  ['movement/holdout-transitions.json#/0', ['27>28', '28>27']],
  ['replay-regressions/diverse-recovery.json#/examples/3/analysis', ['46>47', '47>46']]
]) test(`${id}: a crossing whose movement closes its room holds the rest of the syntax still`, () => {
  assert.deepEqual(jumpsAt(id, frames), []);
});

test('the held carry yields to the ordinary carry where it would paint shared syntax farther beyond the view', () => {
  // The held node stays; the closing node slides 400 left. Holding the held node
  // puts the closing node 300 beyond the view's left edge; the ordinary carry (the
  // midpoint) puts it 100 beyond.
  const before = new Map([['held', point(500, 0)], ['closing', point(100, 0)]]);
  const after = new Map([['held', point(500, 0)], ['closing', point(-300, 0)]]);
  const pose = { x: 0, y: 0, k: 1 }, view = { left: 0, right: 1000, top: -10, bottom: 10 };
  assert.deepEqual(carryCamera(pose, before, after, { held: ['held'] }), pose);
  assert.deepEqual(carryCamera(pose, before, after, { held: ['held'] }, view), { x: 200, y: 0, k: 1 });
  const wide = { left: -1000, right: 1000, top: -10, bottom: 10 };
  assert.deepEqual(carryCamera(pose, before, after, { held: ['held'] }, wide), pose);
});

test('the tie carry yields where it would hide unmoved syntax, even when it paints the farthest node less far off', () => {
  // The lowered tie above, plus one reattached node that both carries paint far
  // off. The tie's end paints that node 750 px off instead of 900, but takes two
  // unmoved words 70 px off the canvas that the ordinary carry keeps in view
  // (GPT-6.1 Sol's reproduction in the review of #348).
  const before = new Map([['pred', point(0, 0)], ['ana', point(-100, 100, 'pred')], ['core', point(100, 100, 'pred')],
    ['v', point(80, 200, 'core')], ['venga', point(120, 200, 'core')], ['anaWord', point(-100, 300, 'ana')],
    ['vengaWord', point(120, 300, 'venga')], ['moved', point(0, 200, 'ana')]]);
  const after = new Map([['pred', point(5, 0)], ['ana', point(-100, 100, 'pred')], ['core', point(110, 100, 'pred')],
    ['head', point(-20, 200, 'core')], ['v', point(60, 300, 'head')], ['venga', point(420, 200, 'core')],
    ['anaWord', point(-100, 300, 'ana')], ['vengaWord', point(420, 300, 'venga')], ['moved', point(-1000, 200, 'core')]]);
  const pose = { x: 250, y: 0, k: 1 }, view = { left: 0, right: 600, top: 0, bottom: 700 };
  const first = carryCamera(pose, before, after, {}, view);
  assert.deepEqual(first, carryCamera(pose, before, after, { tie: false }, view));
  const frame = (nodes, stage) => ({ stage, nodes: new Map([...nodes].map(([id, node]) => {
    const ancestors = [];
    for (let at = node.parentId; at && nodes.has(at); at = nodes.get(at).parentId) ancestors.push(at);
    return [id, { ...node, ancestors }];
  })) });
  const findings = checkFirstPaintContinuity({ canvas: { width: 600, height: 700 }, frames: [frame(before, 0), frame(after, 1)],
    passes: [{ name: 'forward', steps: [{ from: 0, to: 1, before: pose, first, settled: first }] }] });
  assert.equal(findings.some(finding => finding.subtype === 'off-canvas:unmoved'), false);
});

describe('Motion closing', () => {
  // A phrase `s` (with its word `w`) leaves the left daughter slot of `vp` for a
  // new landing under `top`; `t` stands left of it and `v` right of it.
  const before = [
    { id: 'top', x: 500, y: 0, parent: null }, { id: 't', x: 0, y: 220, parent: 'top' },
    { id: 'vp', x: 1000, y: 220, parent: 'top' }, { id: 's', x: 600, y: 440, parent: 'vp' },
    { id: 'w', x: 600, y: 660, parent: 's' }, { id: 'v', x: 1400, y: 440, parent: 'vp' },
    { id: 'vw', x: 1400, y: 660, parent: 'v' },
  ];
  const frame = (points, kind = 'relation') => ({ stage: 1, kind, operation: 'move', target: 's', links: ['s', 'copy'], points });
  const after = (dx, { kind, rigid = true } = {}) => frame([
    { id: 'top', x: 500 + dx / 2, y: 0, parent: null }, { id: 't', x: 0, y: 220, parent: 'top' },
    { id: 'land', x: 300, y: 220, parent: 'top' }, { id: 's', x: 300, y: 440, parent: 'land' },
    { id: 'w', x: 300, y: 660, parent: 's' },
    { id: 'vp', x: 1000 + dx, y: 220, parent: 'top' }, { id: 'copy', x: 600 + dx, y: 440, parent: 'vp' },
    { id: 'v', x: 1400 + dx, y: 440, parent: 'vp' }, { id: 'vw', x: 1400 + dx + (rigid ? 0 : 40), y: 660, parent: 'v' },
  ], kind);
  const faults = next => replayMotionFaults({ frames: [frame(before), next] }).map(fault => `${fault.node} ${fault.kind}`);

  test('the movement step may close the gap its phrase leaves', () => {
    assert.deepEqual(faults(after(-150)), []);
  });

  test('closing stays a fault away from a movement, away from the gap, unevenly or beyond its room', () => {
    assert.ok(faults(after(-150, { kind: 'micro' })).some(fault => fault.startsWith('v ')), 'not a movement step');
    assert.ok(faults(after(150)).some(fault => fault.startsWith('v ')), 'moving away from the gap');
    assert.ok(faults(after(-150, { rigid: false })).some(fault => fault.startsWith('v')), 'side not moving as one');
    assert.ok(faults(after(-900)).some(fault => fault.startsWith('v ')), 'beyond the room the phrase left');
  });

  // A phrase `s` leaves the leftmost daughter slot for a landing further left, so
  // the gap it leaves has syntax only on its right.
  const leftmost = (blockShift, block = 9, sideShift = 0) => {
    const prior = [['top', 800, 0, null], ['vp', 800, 220, 'top'], ['s', 0, 440, 'vp'], ['rest', 1500, 440, 'vp'],
      ['X', 900, 660, 'rest'], ['Y', 3450, 660, 'rest']];
    const next = [['top', 800, 0, null], ['land', -400, 220, 'top'], ['s', -400, 440, 'land'], ['vp', 800, 220, 'top'],
      ['copy', 0, 440, 'vp'], ['rest', 1500 + sideShift, 440, 'vp'], ['X', 900 + blockShift, 660, 'rest'], ['Y', 3450 + sideShift, 660, 'rest']];
    for (let i = 0; i < block; i++) {
      prior.push([`x${i}`, 400 + i * 250, 880, 'X']);
      next.push([`x${i}`, 400 + i * 250 + blockShift, 880, 'X']);
    }
    for (let i = 0; i < 3; i++) {
      prior.push([`y${i}`, 3200 + i * 250, 880, 'Y']);
      next.push([`y${i}`, 3200 + i * 250 + sideShift, 880, 'Y']);
    }
    const points = list => list.map(([id, x, y, parent]) => ({ id, x, y, parent }));
    return [frame(points(prior)), frame(points(next))];
  };
  const faultsOf = frames => replayMotionFaults({ frames }).map(fault => `${fault.node} ${fault.kind}`);

  test('a block that slides away from the gap its phrase leaves is not a closing', () => {
    assert.ok(faultsOf(leftmost(300)).some(fault => fault.startsWith('X ')), 'a block of nine leaves moving away');
    assert.ok(faultsOf(leftmost(150, 1)).some(fault => fault.startsWith('X ')), 'one leaf moving away');
    assert.deepEqual(faultsOf(leftmost(-150, 9, -150)), [], 'the whole side closing toward the gap');
  });

  test('both sides of the gap together close no more than the room the phrase left', () => {
    const both = d => frame([
      { id: 'top', x: 500, y: 0, parent: null }, { id: 't', x: d, y: 220, parent: 'top' }, { id: 'tw', x: d, y: 440, parent: 't' },
      { id: 'land', x: -400, y: 220, parent: 'top' }, { id: 's', x: -400, y: 440, parent: 'land' }, { id: 'w', x: -400, y: 660, parent: 's' },
      { id: 'vp', x: 1000 - d, y: 220, parent: 'top' }, { id: 'copy', x: 600 - d, y: 440, parent: 'vp' },
      { id: 'v', x: 1400 - d, y: 440, parent: 'vp' }, { id: 'vw', x: 1400 - d, y: 660, parent: 'v' }]);
    const prior = frame([
      { id: 'top', x: 500, y: 0, parent: null }, { id: 't', x: 0, y: 220, parent: 'top' }, { id: 'tw', x: 0, y: 440, parent: 't' },
      { id: 'vp', x: 1000, y: 220, parent: 'top' }, { id: 's', x: 600, y: 440, parent: 'vp' }, { id: 'w', x: 600, y: 660, parent: 's' },
      { id: 'v', x: 1400, y: 440, parent: 'vp' }, { id: 'vw', x: 1400, y: 660, parent: 'v' }]);
    assert.ok(faultsOf([prior, both(370)]).length, 'each side closing 370 against a room of 375');
    assert.deepEqual(faultsOf([prior, both(150)]), [], 'each side closing 150');
  });

  // A phrase `s` departs from x=600; the parent `p` of `a` (still) and `b` (closing
  // from 1400 to 1250) recentres from 1200 over its daughters, to 1125.
  test('a parent of a closing daughter is granted only the move that recentres it', () => {
    const prior = frame([
      { id: 'top', x: 900, y: 0, parent: null }, { id: 's', x: 600, y: 220, parent: 'top' },
      { id: 'p', x: 1200, y: 220, parent: 'top' }, { id: 'a', x: 1000, y: 440, parent: 'p' }, { id: 'b', x: 1400, y: 440, parent: 'p' }]);
    const next = parentX => frame([
      { id: 'top', x: 900, y: 0, parent: null }, { id: 'land', x: 900, y: -220, parent: null }, { id: 's', x: 900, y: 0, parent: 'land' },
      { id: 'p', x: parentX, y: 220, parent: 'top' }, { id: 'a', x: 1000, y: 440, parent: 'p' }, { id: 'b', x: 1250, y: 440, parent: 'p' }]);
    assert.deepEqual(faultsOf([prior, next(1125)]), [], 'recentring over its daughters');
    assert.deepEqual(faultsOf([prior, next(1350)]), ['p unowned-motion'], 'moving away from the gap and off its daughters');
  });
});
