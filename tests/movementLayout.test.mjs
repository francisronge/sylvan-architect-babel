import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import { fixtureRecord } from './helpers/replayInvariantCorpus.mjs';
import { fileURLToPath } from 'node:url';
import { buildCorpusSnapshot } from '../scripts/replayCorpusSnapshot.mjs';
import { replayMotionFaults } from '../scripts/replayMotionContinuity.mjs';
import { carryReference } from '../replay/cameraCarry.ts';
import { readFileSync } from 'node:fs';
import { layoutVisualFrames, prepareVisualRecord } from './helpers/visualFrames.mjs';

// The Spanish subject that raises to Spec-IP (sol-spanish-qr, analysis 1), on the
// corpus gate's layout (1600x948). Frame numbers are 1-based; frame 28 is the
// subject's A-movement, the first frame of its stage, and frame 31 the object's
// Quantifier Raising, which adjoins a new IP segment below C.
const positions = {
  subject: 'replay-regressions/sol-spanish-qr.json#/analyses/1',
  source: 'movement/source-occurrence-ownership.json#/1',
  tense: 'replay-regressions/unrendered-head-movement.json#',
  question: 'replay-regressions/shared-landing-source.json#',
  'clause-context/2': 'movement/clause-context.json#/cases/2',
  'turkish-embedded': 'performance/turkish-embedded.json#'
};
const root = fileURLToPath(new URL('../', import.meta.url));
const layouts = new Map();
async function layout(id) {
  if (!layouts.has(id)) {
    const input = { ...fixtureRecord(positions[id]), includePlayback: true };
    const { records: [record] } = await buildCorpusSnapshot(root, [{ id, input, expect: {} }],
      { width: 1600, height: 948, direction: 'ltr' });
    assert.equal(record.error, undefined, `${id}: ${record.error}`);
    layouts.set(id, record);
  }
  return layouts.get(id);
}
const point = (record, frame, node) => record.frames[frame - 1].points.find(item => item.id === node);

// Una (D) and profesora's NP stand at the normal layout's spacing all their
// lives: a seat never narrows a fork inside the landing (Francis, 31 Oct 2026).
test('a landing keeps its own shape', async () => {
  const measured = await layout('subject');
  const spans = measured.frames.flatMap((frame, index) => {
    const d = point(measured, index + 1, 'sd'), np = point(measured, index + 1, 'snp');
    return d && np ? [Math.round(np.x - d.x)] : [];
  });
  assert.ok(spans.length > 20);
  assert.deepEqual([...new Set(spans)], [525]);
});

// From the subject's A-movement on, no node of the landed subject stands nearer
// a node of its row than ordinary sisters stand (375, centre to centre).
test('a landing never stands nearer its neighbours than ordinary sisters', async () => {
  const measured = await layout('subject');
  const landing = measured.frames.findIndex(frame => frame.points.some(item => item.id === 'sh'));
  assert.ok(landing > 0, 'the subject lands');
  for (let index = landing; index < measured.frames.length; index++) {
    const points = measured.frames[index].points, inside = new Set(['sh']);
    for (let grown = true; grown;) {
      grown = false;
      for (const item of points) if (item.parent && inside.has(item.parent) && !inside.has(item.id)) { inside.add(item.id); grown = true; }
    }
    const above = new Set();
    for (let id = 'sh'; id; id = points.find(item => item.id === id)?.parent) above.add(id);
    for (const a of points.filter(item => inside.has(item.id)))
      for (const b of points.filter(item => !inside.has(item.id) && !above.has(item.id) && Math.abs(item.y - a.y) < 1e-6))
        assert.ok(Math.abs(b.x - a.x) >= 375 - 1e-6, `frame ${index + 1}: ${a.id} ${Math.round(Math.abs(b.x - a.x))} from ${b.id}`);
  }
});

// At the Quantifier Raising crossing everything under the new IP segment drops a
// row while C keeps its own. C stays where it stands and the new segment, with
// all it carries, stands nearer it: C jumped 1110 relative to the syntax the
// camera follows.
test('a leaf that keeps its row across a crossing stays, and its sister side stands nearer it', async () => {
  const measured = await layout('subject');
  const c = replayMotionFaults(measured).find(fault => fault.frame === 31 && fault.node === 'c')?.distance ?? 0;
  assert.ok(c < 600, `C unowned motion ${c}`);
  assert.ok(Math.abs(point(measured, 31, 'c').x - point(measured, 30, 'c').x) < 1e-6, 'C stays where it stands');
});

test('a source that keeps its ID waits at its lower occurrence', async () => {
  const source = await layout('source');
  assert.ok(Math.abs(point(source, 30, 'subjectLow').x - point(source, 31, 'subjectLow').x) < 1);
  assert.deepEqual(replayMotionFaults(source).filter(item => item.frame === 31 && item.distance >= 20), []);
});

for (const [id, frame, node, limit, name] of [
  ['tense', 37, 'inflectionBar', 88, 'a receiving host avoids a slot that moves its parent farther'],
  ['question', 42, 'matrixCBar', 157, 'a detached receiving host waits near the slot that keeps its parent still']
]) test(name, async () => {
  const jump = replayMotionFaults(await layout(id)).find(item => item.frame === frame && item.node === node)?.distance ?? 0;
  assert.ok(jump < limit, `${node} moves ${jump} at frame ${frame}`);
});

// Stage crossings that insert a parent above an existing subtree (an
// extraposition's new IP over the matrix IP), where the next stage lays the
// lowered subtree out again sideways and the camera, holding too few nodes,
// follows it, so the sister head jumps. Measured on the corpus gate's layout
// (1600x948); main 870b6d4 jumps the head by the distance named.
const cases = [
  { id: 'clause-context/2', frame: 55, node: 'matrixC', main: 573.67 },
  { id: 'turkish-embedded', frame: 89, node: 'b-mc', main: 683.6 }
];
for (const { id, frame, node, main } of cases) test(`${id}: the head beside the lowered subtree jumps less at frame ${frame}`, async () => {
  const record = await layout(id);
  const jump = replayMotionFaults(record).find(fault => fault.frame === frame && fault.node === node)?.distance ?? 0;
  assert.ok(jump < 0.6 * main, `${node} at ${frame} moves ${jump.toFixed(1)} (main ${main})`);
});

test('the camera holds a lone sister when the lowered subtree beside it keeps its place', () => {
  // C stays; IP, lowered under a new IP', keeps its words' x and drops a row.
  const before = new Map([['CP', { x: 100, y: 0, parentId: null }], ['C', { x: 0, y: 100, parentId: 'CP' }],
    ['IP', { x: 200, y: 100, parentId: 'CP' }], ['NP', { x: 150, y: 200, parentId: 'IP' }], ['I', { x: 250, y: 200, parentId: 'IP' }]]);
  const after = new Map([['CP', { x: 150, y: 0, parentId: null }], ['C', { x: 0, y: 100, parentId: 'CP' }],
    ['IPx', { x: 300, y: 100, parentId: 'CP' }], ['IP', { x: 200, y: 200, parentId: 'IPx' }], ['CP2', { x: 400, y: 200, parentId: 'IPx' }],
    ['NP', { x: 150, y: 300, parentId: 'IP' }], ['I', { x: 250, y: 300, parentId: 'IP' }]]);
  assert.deepEqual(carryReference(before, after), ['C']);
  // Laid out sideways instead, the lowered words still decide, as before.
  const sideways = new Map([...after].map(([id, point]) => [id, ['IP', 'NP', 'I'].includes(id) ? { ...point, x: point.x - 300 } : point]));
  assert.notDeepEqual(carryReference(before, sideways), ['C']);
});

describe('Landing seat clearance', () => {
  // A seat (seatLandings, movementGapClosing.ts) is refused where it would run a
  // trajectory into a tree label, or deeper into one it already grazed
  // (keepsLabelsClear). In both analyses of the Spanish subject that raises to
  // Spec-IP (sol-spanish-qr), seating the subject at ordinary sister spacing
  // beside I' carries the subject's trajectory through V⁰ (the verb's head
  // position) from the movement on. Corpus gate layout (1600x948).
  const doc = JSON.parse(readFileSync(new URL('../fixtures/replay-regressions/sol-spanish-qr.json', import.meta.url), 'utf8'));

  const point = (mark, t) => {
    const { start: a, control: b, control2: c, end: d } = mark, u = 1 - t;
    return c ? { x: u ** 3 * a.x + 3 * u * u * t * b.x + 3 * u * t * t * c.x + t ** 3 * d.x, y: u ** 3 * a.y + 3 * u * u * t * b.y + 3 * u * t * t * c.y + t ** 3 * d.y }
      : { x: u * u * a.x + 2 * u * t * b.x + t * t * d.x, y: u * u * a.y + 2 * u * t * b.y + t * t * d.y };
  };

  /** Each frame's trajectories that run more than a tree unit into a label's or word's glyphs. */
  function labelCrossings(index) {
    const record = structuredClone({ ...doc.analyses[index], sentence: doc.sentence, inputTokens: doc.inputTokens });
    const crossings = [];
    for (const frame of layoutVisualFrames(prepareVisualRecord(record), [{ name: 'corpus', width: 1600, height: 948 }]))
      for (const mark of frame.marks.filter(item => item.type === 'trajectory-path' && item.control))
        for (const text of frame.texts.filter(item => item.kind === 'category' || item.kind === 'word'))
          for (const box of text.boxes) {
            let depth = 0;
            for (let step = 0; step <= 200; step++) {
              const { x, y } = point(mark, step / 200);
              depth = Math.max(depth, Math.min(x - box.x, box.x + box.width - x, y - box.y, box.y + box.height - y));
            }
            if (depth > 1) crossings.push(`frame ${frame.frame}: ${mark.id} ${depth.toFixed(1)} into ${text.id}`);
          }
    return crossings;
  }

  test('a seat never runs a trajectory into a label', () => {
    for (const index of [0, 1]) assert.deepEqual(labelCrossings(index), [], `analysis ${index}`);
  });

  test('one trajectory already in a label does not hide another newly entering it', async () => {
    const { keepsLabelsClear } = await import('../replay/movementGapClosing.ts');
    // One label; trajectory a already runs 10 units into it before and after the
    // shift, trajectory b is clear before and runs 5 units in after it.
    const before = new Map(), after = new Map();
    const a = { x: 45, y: 0, width: 10, height: 100, trajectory: true, trajectoryKey: 'a' };
    const bBefore = { x: 200, y: 0, width: 5, height: 100, trajectory: true, trajectoryKey: 'b' };
    const bAfter = { x: 30, y: 0, width: 5, height: 100, trajectory: true, trajectoryKey: 'b' };
    const context = {
      scenes: [{ step: {} }], frames: [before],
      inkOf: () => [{ x: 0, y: 0, width: 100, height: 100, connectorAttachment: 'n:category' }],
      plaques: { marks: (_, frame) => [a, frame === before ? bBefore : bAfter] }
    };
    assert.equal(keepsLabelsClear(context, { start: 0, end: 1, view: () => after }), false);
    context.plaques.marks = (_, frame) => [a, bBefore];
    assert.equal(keepsLabelsClear(context, { start: 0, end: 1, view: () => after }), true, 'unchanged paths pass');
  });

  // A seated landing (seatLandings, movementGapClosing.ts) keeps every plaque as
  // near its anchor as Replay's plaque layout stood it, including plaques that
  // travel with the landing: the syntax they now pass can take their pocket.
  // The Spanish subject that raises to Spec-IP (sol-spanish-qr), on the corpus
  // gate's layout (1600x948). Frame numbers are 1-based.

  const analysis = index => structuredClone({ ...doc.analyses[index], sentence: doc.sentence, inputTokens: doc.inputTokens });

  /** Each frame's distance of the plaque whose id starts with `prefix`, at `anchor`, from that anchor. */
  function plaqueDistances(record, prefix, anchor) {
    const frames = layoutVisualFrames(prepareVisualRecord(record), [{ name: 'corpus', width: 1600, height: 948 }]);
    return new Map(frames.flatMap(frame => frame.plaques
      .filter(plaque => plaque.anchor && plaque.anchorNodeId === anchor && plaque.id.startsWith(prefix))
      .map(plaque => [frame.frame, Math.hypot(plaque.rect.x + plaque.size.width / 2 - plaque.anchor.x,
        plaque.rect.y + plaque.size.height / 2 - plaque.anchor.y)])));
  }

  // Analysis 0: seating the subject (and keeping its D-NP fork at the sibling gap
  // over its whole life) took the pocket of the verb's theta grid, which then
  // stood 410.5 from v instead of 254.7 from its first frame to the movement.
  test('seating a landing never takes the pocket of another anchor\'s plaque', () => {
    const distances = plaqueDistances(analysis(0), 'plaque(0:0 theta', 'v');
    for (const frame of [22, 23, 24, 25, 26, 27]) {
      assert.ok(distances.has(frame), `theta grid shown at frame ${frame}`);
      assert.ok(distances.get(frame) < 256, `theta grid ${distances.get(frame)} from v at frame ${frame}`);
    }
  });

  // Analysis 1 with the nominative Case claimed on the subject's NP instead of its
  // D: the Case plaque travels with the landing, and the seat with the closed
  // fork stood it 400.6 from its anchor instead of 313.7. The seat without that
  // fork leaves it where it stood.
  test('a plaque that travels with a seated landing keeps its pocket against the syntax it now passes', () => {
    const record = analysis(1);
    record.derivationStages[2].relations[1].anchors.subject = 'snp';
    const distances = plaqueDistances(record, 'plaque(2:1 case: nominative)', 'snp');
    for (const frame of [29, 30, 31, 32, 33]) {
      assert.ok(distances.has(frame), `Case plaque shown at frame ${frame}`);
      assert.ok(distances.get(frame) < 315, `Case plaque ${distances.get(frame)} from snp at frame ${frame}`);
    }
  });
});
