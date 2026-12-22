import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  canonicalFrame,
  compareSnapshots,
  describeComparison,
  frameRanges,
  readSnapshot
} from './helpers/layoutSnapshot.mjs';
import { fixtureRecord } from './helpers/replayInvariantCorpus.mjs';
import {
  layoutVisualFrames,
  prepareVisualRecord,
  snapshotVisualRecord,
  VIEWPORTS,
  layoutMeasuredScenes
} from './helpers/visualFrames.mjs';

const SNAPSHOT = readSnapshot(fileURLToPath(new URL('../fixtures/replay-snapshots/fixture-layout.json', import.meta.url)));
const SAMPLE = 'normalized/what-did-mia-see.xbar.json#/analyses/0';
const snapshotOf = record => snapshotVisualRecord(prepareVisualRecord(record));

test('a changed word or relation changes the fingerprint where it shows', () => {
  const id = SAMPLE, record = fixtureRecord(id), before = SNAPSHOT[id];
  assert.match(JSON.stringify(record.derivationStages.at(-1).workspaceForest), /"Mia"/, 'the control word is in the final stage');
  const reword = { ...record, sentence: record.sentence.replace('Mia', 'Miabella'),
    derivationStages: JSON.parse(JSON.stringify(record.derivationStages).replaceAll('"Mia"', '"Miabella"')) };
  const { changed: [words] } = compareSnapshots({ [id]: before }, { [id]: snapshotOf(reword) });
  assert.ok(words.frames.length && words.canopy, 'a wider word moves frames and the Canopy');

  const unrelated = structuredClone(record);
  unrelated.derivationStages.at(-1).relations = [];
  const { changed: [relations] } = compareSnapshots({ [id]: before }, { [id]: snapshotOf(unrelated) });
  assert.ok(relations.tiers.removed.length && !relations.tiers.added.length, 'removed relations leave the tier list');
  assert.notDeepEqual(relations.frameCount[0], relations.frameCount[1], 'their Replay moments leave the frame list');
});

test('rounding noise and painting order do not count; a hundredth of a unit does', () => {
  const frame = { zoom: 0.5, chrome: { canvas: { x: 0, y: 0, width: 10, height: 10 } }, plaques: [], lines: [],
    texts: [{ id: 'b', boxes: [{ x: 1, y: 2, width: 3, height: 4 }] }, { id: 'a', boxes: [{ x: 5, y: 6, width: 7, height: 8 }] }] };
  const shifted = by => ({ ...frame, texts: [{ ...frame.texts[0], boxes: [{ ...frame.texts[0].boxes[0], x: 1 + by }] }, frame.texts[1]] });
  assert.equal(canonicalFrame(frame), canonicalFrame({ ...frame, texts: [...frame.texts].reverse() }));
  assert.equal(canonicalFrame(frame), canonicalFrame(shifted(0.004)));
  assert.notEqual(canonicalFrame(frame), canonicalFrame(shifted(0.01)));
  assert.notEqual(canonicalFrame(frame), canonicalFrame({ ...frame, zoom: 0.51 }));
  assert.notEqual(canonicalFrame(frame, { heading: 'Merge' }), canonicalFrame(frame, { heading: 'Move' }));
  // Layout works in eighths, so a hundredth boundary is common: one floating-point
  // step either side of it must round alike.
  const at = x => canonicalFrame({ ...frame, zoom: x });
  assert.equal(at(2653.125), at(2653.1249999999995));
  assert.equal(at(2653.125), at(2653.1250000000005));
  assert.notEqual(canonicalFrame(frame), canonicalFrame({ ...frame, marks: [{ id: 'trajectory-path(0:0)#1', d: 'M 0 0 L 1 1' }] }));
});

test('movement arrows and other relation marks are part of a frame', () => {
  const visual = prepareVisualRecord(fixtureRecord(SAMPLE));
  const frames = layoutVisualFrames(visual, VIEWPORTS.filter(({ name }) => name === 'desktop'));
  assert.ok(frames.some(frame => frame.marks.some(mark => mark.type === 'trajectory-path')), 'the movement arrow is recorded');
});

test('a comparison names changed frames, tiers and analyses', () => {
  const before = { a: { frames: 'x1 x2 x3 x4 x5', canopy: 'c', tiers: ['0:0 T1 node-plaque', '0:1 T3 fallback'] },
    b: { frames: 'y1', canopy: 'c', tiers: [] }, gone: { frames: 'z', canopy: null, tiers: [] } };
  const after = { a: { frames: 'x1 q2 q3 x4 x5 q6', canopy: 'c', tiers: ['0:0 T2 node-plaque', '0:1 T3 fallback'] },
    b: { frames: 'y1', canopy: 'c', tiers: [] }, fresh: { frames: 'n', canopy: null, tiers: [] } };
  const comparison = compareSnapshots(before, after);
  assert.deepEqual(comparison.changed, [{ id: 'a', frames: [2, 3, 6], frameCount: [5, 6], canopy: false,
    tiers: { removed: ['0:0 T1 node-plaque'], added: ['0:0 T2 node-plaque'] } }]);
  assert.deepEqual([comparison.added, comparison.removed], [['fresh'], ['gone']]);
  assert.deepEqual(compareSnapshots(before, after, { complete: false }).removed, []);
  assert.deepEqual(describeComparison(comparison).slice(0, 4),
    ['  a', '    frames 2–3, 6 (was 5 frames, now 6)', '    - 0:0 T1 node-plaque', '    + 0:0 T2 node-plaque']);
  assert.equal(frameRanges([1, 2, 3, 7, 9, 10]), '1–3, 7, 9–10');
});

/* Right-to-left relation plaques and neutral role labels are the reflection of
 * their left-to-right placement (Francis, 22 October 2026), measured with the
 * bundled fonts as the offline visual audit lays them out. Each record once
 * placed its plaques or role labels right of their anchors in both directions,
 * so its right-to-left stage camera, plaques or labels were not the mirror. */
const RECORDS = ['replay-regressions/hi-correlative-landing-contour.json#',
  'replay-regressions/diverse-recovery.json#/examples/4/analysis', 'showcase/agreement-and-case.json#/cases/0',
  'replay-regressions/workspace-reservation.json#/cases/1', 'replay-regressions/retained-root-growth.json#'];
const desktop = VIEWPORTS.find(({ name }) => name === 'desktop');
const close = (a, b, message) => assert(Math.abs(a - b) <= 0.01, `${message}: ${a} versus ${b}`);
const center = box => box.x + box.width / 2;

for (const id of RECORDS) test(`${id}: right-to-left plaques, role labels and camera reflect left to right`, () => {
  const record = fixtureRecord(id), visual = direction => ({ ...prepareVisualRecord(record), direction });
  const ltr = visual('ltr'), rtl = visual('rtl');
  const scenes = { ltr: layoutMeasuredScenes(ltr, desktop), rtl: layoutMeasuredScenes(rtl, desktop) };
  // Every stage reflects about the completed stage's width (stageCoordinates.ts, rightToLeftAxis).
  const axis = scenes.ltr.sizes.get(record.derivationStages.length - 1)[0];
  const left = layoutVisualFrames(ltr, [desktop]), right = layoutVisualFrames(rtl, [desktop]);
  assert.equal(right.length, left.length);
  let plaques = 0, roles = 0;
  const screen = new Set();
  left.forEach((frame, index) => {
    const mirror = right[index], at = `frame ${frame.frame}`;
    // The finished tree may use the corner beside the Replay panel (besidePanelFit),
    // which stands on the left in both directions; every earlier frame's camera mirrors.
    const finished = index === left.length - 1;
    if (!finished) close(mirror.zoom, frame.zoom, `${at}: zoom`);
    const mirrorPlaques = new Map(mirror.plaques.map(plaque => [plaque.id, plaque]));
    assert.deepEqual([...mirrorPlaques.keys()].sort(), frame.plaques.map(plaque => plaque.id).sort(), `${at}: the same plaques`);
    for (const plaque of frame.plaques) {
      const other = mirrorPlaques.get(plaque.id).rect;
      close(other.x + other.width, axis - plaque.rect.x, `${at}: ${plaque.id} right edge`);
      close(other.y, plaque.rect.y, `${at}: ${plaque.id} row`);
      plaques++;
    }
    const mirrorTexts = new Map(mirror.texts.map(text => [text.id, text]));
    for (const role of frame.texts.filter(text => text.kind === 'role')) {
      const other = mirrorTexts.get(role.id);
      assert(other, `${at}: ${role.id} is drawn right to left`);
      close(center(other.boxes[0]), axis - center(role.boxes[0]), `${at}: ${role.id} centre`);
      close(other.boxes[0].y, role.boxes[0].y, `${at}: ${role.id} row`);
      roles++;
    }
    // On screen a node's two x positions sum to twice the fitted view's centre.
    const stem = frame.lines.find(line => line.kind === 'stem');
    if (stem && !finished) screen.add(Math.round(((stem.paths[0][0].x - frame.chrome.canvas.x)
      + (mirror.lines.find(line => line.id === stem.id).paths[0][0].x - mirror.chrome.canvas.x)) * frame.zoom * 100));
  });
  assert(plaques + roles > 0, 'the record draws plaques or role labels');
  assert.equal(screen.size, 1, `one mirrored camera until Replay ends: ${[...screen]}`);
  for (const stage of record.derivationStages.keys()) {
    const a = scenes.ltr.stageCamera(stage, undefined).bounds, b = scenes.rtl.stageCamera(stage, undefined).bounds;
    if (!a) continue;
    close(b.maxX, axis - a.minX, `stage ${stage + 1} camera bounds right`);
    close(b.minX, axis - a.maxX, `stage ${stage + 1} camera bounds left`);
    close(b.minY, a.minY, `stage ${stage + 1} camera bounds top`);
    close(b.maxY, a.maxY, `stage ${stage + 1} camera bounds bottom`);
  }
});
