import assert from 'node:assert/strict';
import test from 'node:test';
import {
  caseAssignmentDrawnRoute,
  caseAssignmentExits,
  caseAssignmentPlaqueCurve,
  caseAssignmentRoutes
} from '../replay/relations/overlayGeometry.ts';
import { sampleCubic } from '../replay/relations/markGeometry.ts';
import { cubicIntersectsRect } from '../replay/relations/curveClearance.ts';
import { CATEGORY_LINE_HEIGHT } from '../replay/rendererMetrics.ts';
import fs, { readFileSync } from 'node:fs';
import * as d3 from 'd3';
import { prepareReplay } from '../replay/prepareReplay.ts';
import { compileRelationRenderPlan } from '../replay/relations/renderPlanCompiler.ts';
import {
  caseAssignmentClears,
  placeStagePlaques,
  prepareStagePlaqueRequests,
  caseAssignmentSource,
  measuredCaseSourceRect,
  projectPlaqueLayout
} from '../replay/relations/plaquePlacement.ts';
import {
  buildReplayPlaqueSchedule,
  buildStageLayoutGroups,
  measureStagePlaqueSpace,
  selectReplayPlaqueLayout
} from '../replay/stageCamera.ts';
import {
  layoutVisualFrames,
  prepareVisualRecord,
  staleShellFindings,
  VIEWPORTS,
  labelGeometry,
  layoutMeasuredScenes,
  TEXT_METRICS
} from './helpers/visualFrames.mjs';
import { checkStaleShell } from './helpers/visualRules.mjs';
import { getNodeId } from '../replay/displayIdentity.ts';
import { isPlanItemRevealed } from '../replay/relations/renderPlan.ts';
import { fixtureRecord } from './helpers/replayInvariantCorpus.mjs';
import { normalizeParseBundle } from '../server/babelParser/parseNormalization.js';
import { TIER2_FACET_RECIPES } from '../replay/relations/tier2FacetRecipes.ts';
import { buildPublicFacetFixture } from './helpers/tier2PublicFixtures.mjs';
import { bindRelationPlanFrame } from '../replay/relations/geometryBinding.ts';
import { visiblePlanFrameItems } from '../replay/relations/relationFrame.ts';
import { blockedCollectionCases, blockedCollectionStage } from './helpers/blockedCollectionFixtures.mjs';
import { createTrajectoryRefinements } from '../components/renderer/trajectoryRefinements.ts';
import { createSvgDom, select } from './helpers/svgDom.mjs';

test('a Case row beside its source exits the source side, clear of the category below', () => {
  // Measured Japanese final-frame word and wrapped V label, in tree coordinates.
  const word = { x: 5379.99, y: 1122.62, width: 64.56, height: 68.94 };
  const lowerCategory = { x: 5268.90, y: 1175.27, width: 278.19, height: 99.71 };
  for (const direction of [-1, 1]) {
    const plaque = { x: direction > 0 ? 5928 : 4500, y: 1033.4, width: 380, height: 138 };
    const curve = caseAssignmentPlaqueCurve(word, plaque, plaque.y + 93);
    assert.equal(curve.source.y, word.y + word.height / 2);
    assert.equal(curve.source.x, direction > 0 ? word.x + word.width + 8 : word.x - 8);
    assert(!cubicIntersectsRect(curve, lowerCategory, 6), 'the arrow must not start in or cross V');
    assert(!cubicIntersectsRect(curve, word, 6), 'the arrow must leave the word clear');
  }
});

test('near-aligned Case arrows retain a visible turn into either side of the plaque', () => {
  const source = { x: -75, y: -60, width: 150, height: 60 };
  for (const direction of [-1, 1]) {
    const box = { x: direction === 1 ? 11 : -491, y: 65, width: 480, height: 238 };
    const curve = caseAssignmentPlaqueCurve(source, box, box.y + 93);
    const points = sampleCubic(curve.source, curve.control1, curve.control2, curve.target, 64);
    assert(Math.max(...points.map(point => -direction * point.x)) > 25,
      'the vertical approach needs a visible bow, even when its endpoints almost align');
    assert(direction * (curve.target.x - curve.control2.x) > 50,
      'the arrow reaches the Case row with a full horizontal turn');
    assert.equal(curve.target.y, box.y + 93);
    assert(points.every(point => direction === 1 ? point.x < box.x : point.x > box.x + box.width),
      'the whole curve remains outside the plaque');
  }
});

test('level side attachments keep a bounded bow instead of collapsing to a straight line', () => {
  // The French auxiliary and Case row differ by only nine tree units.
  const word = { x: 2976.1, y: 1773.7, width: 64, height: 69 };
  for (const direction of [-1, 1]) {
    const plaque = { x: direction < 0 ? 1792.1 : 3732.1, y: 1724.3, width: 480, height: 238 };
    const curve = caseAssignmentPlaqueCurve(word, plaque, 1817.3);
    const points = sampleCubic(curve.source, curve.control1, curve.control2, curve.target, 64);
    const bow = Math.max(...points.map((point, index) => {
      const fraction = index / (points.length - 1);
      return curve.source.y + fraction * (curve.target.y - curve.source.y) - point.y;
    }));
    assert(bow >= 45 && bow <= 76, `the long level connector needs a visible bounded bow: ${bow}`);
    assert(!cubicIntersectsRect(curve, word, 6));
    assert(!cubicIntersectsRect(curve, plaque, 6));
    assert.equal(curve.source.y, word.y + word.height / 2);
    assert.equal(curve.target.y, 1817.3);
  }
});

test('ordinary Orchard side approaches and vertically aligned arrows retain their geometry', () => {
  const source = { x: 225, y: 0, width: 150, height: 60 };
  assert.deepEqual(caseAssignmentPlaqueCurve(source, { x: -200, y: 80, width: 300, height: 200 }, 173), {
    source: { x: 300, y: 68 }, target: { x: 112, y: 173, side: 'right' },
    control1: { x: 300, y: 120.5 }, control2: { x: 188, y: 173 }
  });
  assert.deepEqual(caseAssignmentPlaqueCurve(source, { x: 200, y: 200, width: 300, height: 200 }, 293), {
    source: { x: 300, y: 68 }, target: { x: 300, y: 188, side: 'vertical' },
    control1: { x: 332, y: 128 }, control2: { x: 300, y: 128 }
  });
});

test('a Case row just above or below its word still bends instead of running straight', () => {
  // Measured Mandarin 把: its Case row sat a few units above the word's box.
  const word = { x: 1000, y: 900, width: 64, height: 69 };
  const deviation = curve => {
    const { source, target } = curve;
    const length = Math.hypot(target.x - source.x, target.y - source.y);
    return Math.max(...sampleCubic(curve.source, curve.control1, curve.control2, curve.target, 64)
      .map(point => Math.abs((target.x - source.x) * (source.y - point.y) - (source.x - point.x) * (target.y - source.y)) / length));
  };
  for (const direction of [-1, 1]) {
    for (const offset of [-20, -2, 2, 20]) {
      const rowY = offset < 0 ? word.y + offset : word.y + word.height + offset;
      const plaque = { x: direction > 0 ? 1300 : 400, y: rowY - 40, width: 280, height: 120 };
      const curve = caseAssignmentPlaqueCurve(word, plaque, rowY);
      const dx = Math.abs(curve.target.x - curve.source.x);
      assert(deviation(curve) >= 0.5 * Math.min(76, dx / 4) * 0.75,
        `row ${offset} units from the word needs a visible bend (direction ${direction})`);
      assert(!cubicIntersectsRect(curve, word, 6), 'the arrow leaves the word clear');
      assert(!cubicIntersectsRect(curve, plaque, 0), 'the arrow stays outside the plaque');
    }
  }
});

// Francis, 24 Oct: "i dont want straight arrows i want them to bend, that is
// the design of the case arrow". A bend is visible when the curve leaves its
// chord by a tenth of the chord's length, or by 30 tree units on a long arrow.
const chordSag = curve => {
  const { source, target } = curve;
  const length = Math.hypot(target.x - source.x, target.y - source.y);
  const sag = Math.max(...sampleCubic(curve.source, curve.control1, curve.control2, curve.target, 128)
    .map(point => Math.abs((target.x - source.x) * (source.y - point.y) - (source.x - point.x) * (target.y - source.y)) / length));
  return { length, sag };
};
const assertBends = (curve, message) => {
  const { length, sag } = chordSag(curve);
  assert(sag >= Math.min(length / 10, 30),
    `${message}: the curve leaves its ${length.toFixed(1)}-unit chord by only ${sag.toFixed(2)}`);
};
const mirror = (rect, axis) => ({ ...rect, x: 2 * axis - rect.x - rect.width });
const rect = ([x, y, width, height]) => ({ x, y, width, height });

test('a Case row level with the top of its source bends over instead of running straight', () => {
  // Measured do-support Replay (ship1 s1-11, frames 27-33, with the head-rewrite
  // fix): the plaque sits just left of "I⁰ [finite, past, 3sg]" and its row lies
  // a unit below the stem's exit.
  const label = rect([1437.3, 340, 305.5, 100.5]), plaque = rect([1016.3, 240, 379, 262]);
  for (const flip of [false, true]) {
    const word = flip ? mirror(label, 1500) : label, box = flip ? mirror(plaque, 1500) : plaque;
    const curve = caseAssignmentPlaqueCurve(word, box, 333, caseAssignmentDrawnRoute(word, box, 333));
    assertBends(curve, `do-support${flip ? ', mirrored' : ''}`);
    assert.equal(curve.source.y, word.y - 8, 'the stem leaves the top of the label');
    assert(curve.control1.y < curve.source.y, 'the stem rises before it turns');
    assert.equal(curve.control2.y, curve.target.y, 'the arrow turns fully into the Case row');
    assert(!cubicIntersectsRect(curve, word, 6), 'the arrow leaves the label clear');
    assert(!cubicIntersectsRect(curve, box, 0), 'the arrow stays outside the plaque');
  }
});

test('Case arrows that main drew along their chord bend', () => {
  // Desktop production layouts in which the main-branch curve stayed within a
  // few units of its chord: [label, plaque, Case row].
  const measured = {
    // showcase/agreement-and-case.json cases/4, frame 21: a row level with the top exit.
    'level top exit': [[1276.3, 1159, 184.8, 70], [1512.8, 1145, 379, 138], 1238],
    // replay-regressions/workspace-reservation.json cases/0, frame 21: a long row level with the bottom exit.
    'long level bottom exit': [[2872.9, 1488, 291.7, 52.5], [817.3, 1532, 379, 138], 1625],
    // visual-relations/case-collection-growth.json, frame 28: a long aligned gap.
    'long aligned gap': [[1382.7, 828, 159.6, 52.5], [1404.9, -72.7, 379, 138], 20.3],
    // replay-regressions/plaque-hold-pockets.json cases/4, frame 14: a narrow gap beside a tall label.
    'narrow gap, tall label': [[3098, 904, 269, 196.5], [2669.3, 993, 361, 138], 1086],
    // Saved run spellout-night-20261018 33-tr-evidential-relative, frame 52: a row at a tall label's foot.
    'row at a tall label\'s foot': [[4538.9, 684, 406, 196.5], [4996.9, 780, 480, 300], 873]
  };
  for (const [name, [label, plaque, rowY]] of Object.entries(measured)) {
    const word = rect(label), box = rect(plaque);
    const curve = caseAssignmentPlaqueCurve(word, box, rowY, caseAssignmentDrawnRoute(word, box, rowY));
    assertBends(curve, name);
    assert(!cubicIntersectsRect(curve, word, 6), `${name}: the arrow leaves the label clear`);
    assert(!cubicIntersectsRect(curve, box, 0), `${name}: the arrow stays outside the plaque`);
  }
});

test('every allocatable Case arrow bends, clear of its label and plaque', () => {
  // Labels from one-word leaves to wrapped categories, with plaques beside,
  // above and below them. The allocator rejects shafts under two category lines.
  const cases = [];
  for (const [width, height] of [[64, 52.5], [150, 70], [300, 100.5], [406, 196.5]])
    for (const gap of [30, 42, 60, 100, 200, 400, 800])
      for (const direction of [-1, 1])
        for (const offset of [-600, -300, -150, -80, -40, -20, -8, -2, 0, 2, 8, 20, 40, 80, 150, 300, 600]) {
          const word = { x: 1000, y: 1000, width, height };
          const rowY = offset < 0 ? word.y + offset : offset === 0 ? word.y + height / 2 : word.y + height + offset;
          const x = direction > 0 ? word.x + width + gap : word.x - gap - 379;
          cases.push([word, { x, y: rowY - 93, width: 379, height: 262 }, rowY]);
        }
  for (const [width, height] of [[64, 52.5], [150, 70], [300, 100.5]])
    for (const gap of [30, 60, 100, 200, 400, 800])
      for (const shift of [-150, -50, 0, 50, 150])
        for (const below of [false, true]) {
          const word = { x: 1000, y: 1000, width, height };
          const y = below ? word.y + height + gap : word.y - gap - 262;
          cases.push([word, { x: word.x + width / 2 - 190 + shift, y, width: 379, height: 262 }, y + 93]);
        }
  // Every route the allocator may fall back on bends too.
  let checked = 0, alternatives = 0;
  for (const [word, box, rowY] of cases) for (const route of caseAssignmentRoutes(word, box, rowY)) {
    const curve = caseAssignmentPlaqueCurve(word, box, rowY, route);
    if (Math.hypot(curve.target.x - curve.source.x, curve.target.y - curve.source.y) < 2 * CATEGORY_LINE_HEIGHT) continue;
    checked++;
    if (route.bend < 1 || route.exit !== caseAssignmentExits(word, box, rowY)[0]) alternatives++;
    const where = `label ${JSON.stringify(word)}, plaque ${JSON.stringify(box)}, row ${rowY}, ${route.exit} exit, bend ${route.bend}`;
    assertBends(curve, where);
    assert(!cubicIntersectsRect(curve, word, 6), `${where}: the arrow leaves the label clear`);
    assert(!cubicIntersectsRect(curve, box, 0), `${where}: the arrow stays outside the plaque`);
  }
  assert(checked > 800, `the sweep checks ${checked} allocatable arrows`);
  assert(alternatives > 20, `the sweep checks ${alternatives} alternative exits`);
});

test('a row just beyond reach may also take the side exit, never a longer arrow', () => {
  const word = { x: 1000, y: 1000, width: 150, height: 70 };
  const plaqueFor = rowY => ({ x: 1500, y: rowY - 93, width: 379, height: 262 });
  // reach = min(76, (1488 - 1158) / 4) = 76.
  assert.deepEqual(caseAssignmentExits(word, plaqueFor(1035), 1035), ['side'], 'a row beside the word');
  assert.deepEqual(caseAssignmentExits(word, plaqueFor(1070 + 76), 1070 + 76), ['side'], 'a row within reach');
  assert.deepEqual(caseAssignmentExits(word, plaqueFor(1070 + 300), 1070 + 300), ['stem'], 'a row beyond twice the reach');
  assert.deepEqual(caseAssignmentExits(word, plaqueFor(1070 + 120), 1070 + 120), ['stem', 'side'], 'a row just beyond reach');
  const length = curve => {
    const points = sampleCubic(curve.source, curve.control1, curve.control2, curve.target, 16);
    return points.slice(1).reduce((sum, point, i) => sum + Math.hypot(point.x - points[i].x, point.y - points[i].y), 0);
  };
  for (let rowY = 1070 + 77; rowY <= 1070 + 152; rowY += 5) {
    const exits = caseAssignmentExits(word, plaqueFor(rowY), rowY);
    if (exits.includes('side')) assert(length(caseAssignmentPlaqueCurve(word, plaqueFor(rowY), rowY, { exit: 'side', bend: 1 }))
      <= length(caseAssignmentPlaqueCurve(word, plaqueFor(rowY), rowY, { exit: 'stem', bend: 1 })), `row ${rowY}: the side arrow is not longer`);
  }
  // A plaque overlapping the word's columns would turn the side exit back on itself.
  const behind = { x: 690, y: 1190 - 93, width: 379, height: 262 };
  assert.deepEqual(caseAssignmentExits(word, behind, 1190), ['stem']);
});

test('a shallower route keeps the plain curve as its limit and offers only visible bends', () => {
  // Bend 0 is main's curve before every arrow had to bend: here the do-support
  // stem, which lay along its chord, is never offered.
  const label = { x: 1437.3, y: 340, width: 305.5, height: 100.5 }, plaque = { x: 1016.3, y: 240, width: 379, height: 262 };
  assert.deepEqual(caseAssignmentPlaqueCurve(label, plaque, 333, { exit: 'stem', bend: 0 }), {
    source: { x: 1590.05, y: 332 }, target: { x: 1407.3, y: 333, side: 'right' },
    control1: { x: 1590.05, y: 332.5 }, control2: { x: 1483.3, y: 333 } });
  const routes = [...caseAssignmentRoutes(label, plaque, 333)];
  assert.deepEqual(routes[0], { exit: 'stem', bend: 1 });
  assert(!routes.some(route => route.bend === 0), 'the straight plain curve is not a fallback');
  for (const route of routes) assertBends(caseAssignmentPlaqueCurve(label, plaque, 333, route), `bend ${route.bend}`);
  // The Orchard side approach already bends visibly: Babel draws main's plain curve.
  const word = { x: 225, y: 0, width: 150, height: 60 }, orchard = { x: -200, y: 80, width: 300, height: 200 };
  assert.deepEqual(caseAssignmentDrawnRoute(word, orchard, 173), { bend: 0 });
  assert.deepEqual([...caseAssignmentRoutes(word, orchard, 173)], [{ exit: 'stem', bend: 0 }]);
});

test('a right-to-left Replay draws the reflection of the bent arrow its left-to-right allocation cleared', () => {
  // Measured Arabic VSO run (indexed-night 31-ar-vso-agreement, steps 24-27): the
  // allocation bowed the aligned arrow away from "a-v-complex"; drawn unreflected in
  // the mirrored tree, the same bow ran through that label.
  const word = rect([4253.3, 1000, 209.5, 100.5]), plaque = rect([3986, 613.4, 379, 138]), axis = 2050;
  const route = caseAssignmentDrawnRoute(word, plaque, 706.4);
  assert.equal(route.bend, 1, 'the plain arrow runs too straight');
  const left = caseAssignmentPlaqueCurve(word, plaque, 706.4, route);
  const right = caseAssignmentPlaqueCurve(mirror(word, axis), mirror(plaque, axis), 706.4, { ...route, mirror: true });
  for (const key of ['source', 'control1', 'control2', 'target']) {
    assert(Math.abs(right[key].x - (2 * axis - left[key].x)) < 1e-9, `${key} reflects`);
    assert(Math.abs(right[key].y - left[key].y) < 1e-9, `${key} keeps its height`);
  }
});

const forest = [{ id: 'root', label: 'TP', children: [
  { id: 'assigner', label: 'T' }, { id: 'recipient', label: 'DP', word: 'they' }
] }];
const all = d3.tree().nodeSize([600, 300])(d3.hierarchy(forest[0])).descendants();
const recipient = all.filter(node => node.data.id === 'recipient');
const source = all.filter(node => node.data.id === 'assigner');
const stage = relations => ({ statement: 'Case', stageRecord: 'Authored state.', workspaceForest: forest, relations });
const native = compileRelationRenderPlan([stage([{
  relation: 'CaseAssignment', anchors: { assigner: 'assigner', bearer: 'recipient' }, values: { feature: 'Case', value: 'NOM' }
}])]).frames[0].items;
const recovered = compileRelationRenderPlan([stage([{
  relation: 'A licensing claim', anchors: { licensor: 'assigner', recipient: 'recipient' }, values: { case: 'nominative' }
}])]).frames[0].items;

test('native and recovered Case wait for their exact assigning source to become available', () => {
  assert(recipient[0].parent.children.some(node => node.data.id === 'assigner'),
    'the source exists in the hidden canvas, but not in the visible scene');
  for (const items of [native, recovered]) {
    assert(items.some(item => item.pathStyle === 'case-assignment'));
    assert.equal(prepareStagePlaqueRequests(items, recipient).filter(request => request.caseAssignment).length, 0);
    assert.equal(placeStagePlaques(items, recipient).size, 0);
    const request = prepareStagePlaqueRequests(items, all).find(request => request.caseAssignment);
    assert(request);
    assert.equal(placeStagePlaques(items, all).get(request.index).attachmentNodeId, 'assigner');
  }
});

test('Case reservation can start at the exact source before its recipient appears', () => {
  const request = prepareStagePlaqueRequests(native, source).find(request => request.caseAssignment);
  assert(request);
  assert.equal(placeStagePlaques(native, source).get(request.index).attachmentNodeId, 'assigner');
});

test('a neutral one-anchor plaque needs no assigning source', () => {
  const plaque = { kind: 'node-plaque', plaqueStyle: 'feature', anchorNodeIds: ['recipient'],
    rows: [{ label: 'literal', value: 'unknown content' }], relationRef: { stageIndex: 0, relationIndex: 0 } };
  assert.equal(prepareStagePlaqueRequests([plaque], recipient).length, 1);
  assert.equal(placeStagePlaques([plaque], recipient).get(0).attachmentNodeId, 'recipient');
});

test('a feature collection keeps its own host reservation before its goal appears', () => {
  const items = compileRelationRenderPlan([stage([{
    relation: 'An open collection', anchors: { collector: 'assigner', goal: 'recipient' }, values: { number: 'plural' }
  }])]).frames[0].items;
  for (const nodes of [all, source]) {
    const requests = prepareStagePlaqueRequests(items, nodes);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].collectionRows.length, 1);
    assert.equal(placeStagePlaques(items, nodes).get(requests[0].index).attachmentNodeId, 'assigner');
  }
});

test('Icelandic Case stays at the old I until transfer; the later claim waits for tI', () => {
  const record = JSON.parse(fs.readFileSync(new URL('../fixtures/replay-regressions/case-source-transfer.json', import.meta.url)));
  const stages = record.derivationStages;
  const prepared = prepareReplay({ sentence: record.sentence, inputTokens: record.inputTokens,
    derivationStages: stages, includePlayback: true });
  const steps = prepared.playbackSteps, plan = prepared.relationRenderPlan;
  const input = { steps, stageIndex: 2, completedCanvas: steps.at(-1).replayCanvasData, plan,
    width: 1200, height: 900, layoutGroups: buildStageLayoutGroups(steps, stages) };
  const schedule = buildReplayPlaqueSchedule(input), space = measureStagePlaqueSpace(input);
  const indices = plan.frames[2].items.flatMap((item, index) =>
    item.pathStyle === 'case-assignment' && item.fromNodeId === 'tI' ? [index] : []);
  assert.equal(indices.length, 2);
  const carried = indices.find(index => plan.frames[2].items[index].relationRef.stageIndex === 1);
  const later = indices.find(index => plan.frames[2].items[index].relationRef.stageIndex === 2);
  assert.notEqual(carried, undefined);
  assert.notEqual(later, undefined);
  // Frame 23 is I-to-C, whose moment introduces tI.
  for (const frame of [22]) {
    const layout = selectReplayPlaqueLayout(schedule, 2, frame - 1);
    const box = layout.get(carried);
    assert.equal(box?.attachmentNodeId, 'iComplex2', `frame ${frame}: the earlier Case remains at its displayed I`);
    assert(!layout.has(later), `frame ${frame}: the later claim cannot allocate unavailable tI`);
    const scene = space.scenes.find(scene => scene.stepIndices.includes(frame - 1));
    const anchor = scene.nodes.find(node => node.data.id === 'iComplex2');
    assert(anchor);
    assert(caseAssignmentClears(anchor, box, scene.obstacles), `frame ${frame}: the retained Case curve stays clear`);
  }
  for (const frame of [23, 24, 25, 26, 27, 32]) {
    const scene = space.scenes.find(scene => scene.stepIndices.includes(frame - 1));
    const anchor = scene.nodes.find(node => node.data.id === 'tI');
    assert(anchor);
    for (const index of indices) {
      const box = selectReplayPlaqueLayout(schedule, 2, frame - 1).get(index);
      assert.equal(box?.attachmentNodeId, 'tI');
      assert(caseAssignmentClears(anchor, box, scene.obstacles), `frame ${frame}, item ${index}: Case curve crosses label ink`);
    }
  }
});

/* When rows leave a plaque, its shell fits the rows that remain at that same step, in
 * its pocket. Francis, 27 October 2026, on Sol n3-14-hu-verbal-particle: "Why does the
 * plaque content disappear then shrink size? if that should be happening, then why do
 * it in 2 steps, just make them disappear and shrink at one step?" At frame 34
 * finite-agreement-checking supersedes the finite-features row of the nominative Case
 * plaque; main kept the two-row shell empty until stage 3 began at frame 36. */

const record = JSON.parse(readFileSync(new URL('./data/caseRowsLeaveRecord.json', import.meta.url), 'utf8'));
const subject = 'plaque(0:2 directed-path case-assignment)@a_i';

test('a Case plaque shrinks in place at the step its features row leaves', () => {
  const frames = layoutVisualFrames(prepareVisualRecord(record), [VIEWPORTS[0]], { steps: [33, 34, 35, 36] });
  const shells = frames.map(frame => ({ frame: frame.frame, stage: frame.stage, plaque: frame.plaques.find(plaque => plaque.id === subject) }));
  assert.deepEqual(shells.map(({ frame, stage }) => [frame, stage]), [[33, 1], [34, 1], [35, 1], [36, 2]]);
  const [full, left, ...later] = shells.map(({ plaque }) => plaque);
  assert(full.content.height > full.rect.height - 62, 'two rows fill the shell before');
  assert.deepEqual([left.rect.width, left.rect.height], [left.content.width, left.content.height], 'the shell fits the remaining row');
  assert.deepEqual([left.rect.x, left.rect.y], [full.rect.x, full.rect.y], 'in its pocket');
  for (const plaque of later) assert.deepEqual([plaque.rect.width, plaque.rect.height], [left.rect.width, left.rect.height]);
  assert.deepEqual(staleShellFindings(frames), []);
});

test('control: stale-shell reports a shell that keeps a size its content no longer has', () => {
  const plaque = (height, content) => ({ id: 'plaque(0:2 case)@i', text: 'case', rect: { x: 0, y: 0, width: 480, height }, radius: 14,
    claims: ['0:2'], content: { width: 480, height: content } });
  const frame = (number, ...plaques) => ({ frame: number, viewport: 'desktop', zoom: 0.2, texts: [], lines: [], plaques });
  const run = list => { const history = new Map(); return list.flatMap((after, index) => checkStaleShell(list[index - 1], after, history)); };
  assert.deepEqual(run([frame(38, plaque(390, 390)), frame(39, plaque(390, 138)), frame(40, plaque(390, 138))])
    .map(found => [found.subtype, found.frame, found.measure]), [['stale-shell', '38>39', 252], ['stale-shell', '39>40', 252]]);
  assert.deepEqual(run([frame(38, plaque(390, 390)), frame(39, plaque(138, 138))]), [], 'it shrinks with its rows');
  assert.deepEqual(run([frame(38, plaque(390, 138)), frame(39, plaque(390, 390))]), [], 'a shell reserved for a row still to come');
  assert.deepEqual(run([frame(38, plaque(390, 390)), frame(39), frame(40, plaque(390, 138))]), [], 'a plaque shown again starts afresh');
});

/** Every revealed Case arrow, drawn as caseFeatureDrawing draws it: from the painted
 * source label's SVG text box (`labelGeometry(...).cell`) to its plaque row, by the
 * exit its placement accepted. */
const paintedCaseArrows = id => {
  const visual = prepareVisualRecord(fixtureRecord(id));
  const { scenes, schedule } = layoutMeasuredScenes(visual, { width: 1436, height: 776 }, { ...TEXT_METRICS });
  const plan = visual.prepared.relationRenderPlan, steps = visual.prepared.playbackSteps;
  return scenes.flatMap((scene, stepIndex) => {
    const layout = schedule.steps.get(stepIndex);
    if (!layout || !scene.tree) return [];
    const stage = steps[stepIndex].replayFrameIndex, items = plan.frames[stage]?.items ?? [], runs = visual.stepRuns(stepIndex);
    const played = new Set(steps.slice(0, stepIndex + 1).flatMap(step => step.replayKind === 'relation'
      && step.replayRelationIdentity?.stageIndex === stage ? [step.replayRelationIdentity.relationIndex] : []));
    const active = steps[stepIndex].replayKind === 'relation' && steps[stepIndex].replayRelationIdentity?.stageIndex === stage
      ? steps[stepIndex].replayRelationIdentity.relationIndex : null;
    const all = new Map(scene.tree.descendants().map(node => [getNodeId(node), node]));
    return [...projectPlaqueLayout(layout, nodeId => all.get(nodeId) ?? null)].flatMap(([index, box]) => {
      const item = items[index], assigner = item?.pathStyle === 'case-assignment' && isPlanItemRevealed(item, stage, played, active)
        && scene.nodes.get(item.fromNodeId);
      if (!assigner) return [];
      const source = caseAssignmentSource(assigner), word = !source.children?.length && source.data.word;
      const run = runs.get(getNodeId(source))?.find(candidate => candidate.kind === (word ? 'terminal' : 'category'));
      if (!run) return [];
      const drawn = { ...box, width: box.drawnWidth ?? box.width, height: box.drawnHeight ?? box.height };
      const curve = caseAssignmentPlaqueCurve(labelGeometry(source, run).cell, drawn, box.y + (box.caseRowY ?? 93), box.caseRoute);
      return [{ frame: stepIndex + 1, claim: `${item.relationRef.stageIndex}:${item.relationRef.relationIndex}`, source, run, curve, box,
        cell: labelGeometry(source, run).cell, length: Math.hypot(curve.target.x - curve.source.x, curve.target.y - curve.source.y) }];
    });
  });
};

// On main the allocator tested a curve from a nominal 150-unit word box and an
// unmeasured category layout. In cases/7 it accepted a 98.6-unit shaft for claim 4:1
// that painted at 34.6 from frame 42, shorter than its arrowhead allows.
for (const id of ['showcase/agreement-and-case.json#/cases/7', 'showcase/agreement-and-case.json#/cases/0'])
  test(`Case allocation reserves the painted shaft of every arrow (${id})`, () => {
    const arrows = paintedCaseArrows(id);
    assert(arrows.length > 10, 'the fixture shows Case arrows');
    if (id.endsWith('/7')) assert(arrows.some(arrow => arrow.frame === 42 && arrow.claim === '4:1'), 'frame 42 shows claim 4:1');
    for (const { frame, claim, length } of arrows) assert(length >= CATEGORY_LINE_HEIGHT * 2,
      `frame ${frame}, claim ${claim}: the painted shaft is ${length.toFixed(1)} units`);
  });

test('the allocator measures a Case source as the native text box the painter measures', () => {
  const arrows = paintedCaseArrows('showcase/agreement-and-case.json#/cases/7');
  const kinds = new Set();
  for (const { source, run, cell } of arrows) {
    const rect = measuredCaseSourceRect(source, [run], TEXT_METRICS.measureTreeLabel, TEXT_METRICS.measureCategoryText);
    for (const key of ['x', 'y', 'width', 'height']) assert(Math.abs(rect[key] - cell[key]) < 1e-6,
      `${getNodeId(source)} ${run.kind}: ${key} ${rect[key]} is painted at ${cell[key]}`);
    kinds.add(run.kind);
  }
  assert.deepEqual([...kinds].sort(), ['category', 'terminal'], 'both word and category sources are compared');
});

test('a blocked bend keeps its pocket by the other exit instead of sending the plaque away', () => {
  // workspace-reservation case 0, claim 3:1: main drew a 1,812-unit arrow along its
  // chord. Its stem, bent deep enough to show, meets samer-n's category label, and
  // the plaque went 2,387 units farther out for a 4,198-unit arrow. The side exit
  // bends above that label and keeps a nearer pocket.
  const arrow = paintedCaseArrows('replay-regressions/workspace-reservation.json#/cases/0')
    .find(({ frame, claim }) => frame === 19 && claim === '3:1');
  assert(arrow, 'frame 19 shows claim 3:1');
  assert(arrow.length <= 1812.1, `the arrow is ${arrow.length.toFixed(1)} units, longer than main's straight one`);
  const { source, target } = arrow.curve;
  const sag = Math.max(...sampleCubic(source, arrow.curve.control1, arrow.curve.control2, target, 128)
    .map(point => Math.abs((target.x - source.x) * (source.y - point.y) - (source.x - point.x) * (target.y - source.y)) / arrow.length));
  assert(sag >= Math.min(arrow.length / 10, 30), `the arrow leaves its chord by only ${sag.toFixed(1)}`);
});

test('an arrow that already bends on main keeps main\'s pocket and curve', () => {
  // Francis, 24 Oct, of agreement-and-case case 7 step 25: "This was fine? Why did
  // you change this?" The [Case: inherent objective] plaque sits left of "sent",
  // and its arrow already bowed on main; a fuller bend must not move it.
  const arrow = paintedCaseArrows('showcase/agreement-and-case.json#/cases/7')
    .find(({ frame, claim }) => frame === 25 && claim === '1:1');
  assert(arrow, 'frame 25 shows claim 1:1');
  assert.deepEqual([arrow.box.x, arrow.box.y].map(value => Math.round(value * 100) / 100), [5025.86, 2019]);
  assert.equal(arrow.box.caseRoute, undefined, 'the plaque keeps main\'s plain route');
  assert.deepEqual([arrow.curve.source, arrow.curve.control1, arrow.curve.control2, arrow.curve.target]
    .map(point => [Math.round(point.x * 10) / 10, Math.round(point.y * 10) / 10]),
  [[5921.2, 2074], [5845.2, 1998], [5593.9, 2055], [5517.9, 2131]]);
});

const recipe = TIER2_FACET_RECIPES.find(recipe => recipe.id === 'feature.dependency');
const point = id => ({ x: id.length * 17, y: [...id].reduce((total, character) => total + character.codePointAt(0), 0) });

for (const framework of ['xbar', 'minimalism']) {
  test(`${framework}: failed Case retains its literal and owning moment without a successful assignment arrow`, () => {
    for (const outcome of ['licensed', 'blocked', 'failed', 'unlicensed']) {
      const fixture = buildPublicFacetFixture(recipe);
      const relation = fixture.derivationStages[fixture.relationStageIndex].relations[0];
      delete relation.values['feature.rows'];
      relation.values = { ...relation.values, 'case.literal': 'nominative', outcome };
      const original = structuredClone(fixture.derivationStages);
      const bundle = normalizeParseBundle({ derivationStages: fixture.derivationStages }, framework,
        fixture.sentence, 'grok', true);
      const replay = prepareReplay({ sentence: fixture.sentence, inputTokens: bundle.inputTokens,
        derivationStages: bundle.analyses[0].derivationStages, includePlayback: true });
      const frame = replay.relationRenderPlan.frames[fixture.relationStageIndex];
      const assignment = frame.items.find(item => item.pathStyle === 'case-assignment');
      assert(assignment, outcome);
      assert.equal(assignment.label, 'nominative');
      assert.equal(assignment.relationRef.values.outcome, outcome);
      assert(!visiblePlanFrameItems(replay.relationRenderPlan, fixture.relationStageIndex, new Set())
        .some(item => item.pathStyle === 'case-assignment'), 'Case appears only at its authored moment');
      const bound = bindRelationPlanFrame(replay.relationRenderPlan, fixture.relationStageIndex, point);
      const path = bound.primitives.find(primitive => primitive.shapeStyle === 'case-assignment');
      assert(path, outcome);
      assert.equal(path.stroke, 'solid', 'the native Case curve remains a solid Case curve');
      assert.equal(path.arrowhead, outcome === 'licensed');
      assert.equal(path.blocked === true, outcome !== 'licensed');
      assert.equal(path.tip?.kind, outcome === 'licensed' ? undefined : 'cross');
      assert.deepEqual(bound.failed, []);
      assert.deepEqual(fixture.derivationStages, original);
    }
  });
}

test('collection painter fixtures enter through canonical normalization and produce complete Replay', () => {
  for (const { id, relations } of blockedCollectionCases) {
    const input = { analyses: [{ derivationStages: [blockedCollectionStage(relations)] }] };
    const bundle = normalizeParseBundle(input, 'minimalism', 'with children', 'fixture', true);
    assert.equal(bundle.analyses.length, 1, id);
    assert.equal(bundle.analyses[0].finalForest.length, 1, id);
    assert.equal(bundle.analyses[0].tree.id, 'root', id);
    assert.deepEqual(bundle.inputTokens, ['with', 'children']);
    const replay = prepareReplay({ sentence: 'with children', inputTokens: bundle.inputTokens,
      derivationStages: bundle.analyses[0].derivationStages, includePlayback: true });
    assert(replay.playbackSteps.length > relations.length, id);
    assert.deepEqual(replay.playbackSteps.flatMap(step => step.replayRelationIdentity ? [step.replayRelationIdentity] : []),
      relations.map((_, relationIndex) => ({ stageIndex: 0, relationIndex })), id);
    const items = replay.relationRenderPlan.frames[0].items;
    assert(items.some(item => item.pathStyle === 'case-agree'), id);
    assert.equal(items.some(item => item.pathStyle === 'case-agree' && item.outcome === 'blocked'),
      id !== 'native-outcome-control', id);
    if (id === 'unpaired') assert(!items.some(item => item.kind === 'node-plaque'));
  }
});

for (const nodeId of ['ordinary-edge', 'edge"quoted', String.raw`edge\segment`, 'edge"].other-branch[data-x="value']) {
  test(`blocked-edge refinement preserves opaque anchor ID ${JSON.stringify(nodeId)}`, () => {
    const { Element, restore } = createSvgDom();
    try {
      const root = new Element('g');
      const g = select(root);
      g.append('path').attr('class', 'branch')
        .attr('data-target-node-id', `${nodeId}-neighbor`)
        .attr('d', 'M 1000 0 C 1033.333 0 1066.667 0 1100 0');
      g.append('path').attr('class', 'branch')
        .attr('data-target-node-id', nodeId)
        .attr('d', 'M 0 0 C 33.333 0 66.667 0 100 0');
      const layer = g.append('g');
      const slashes = [0, 1].map(() => layer.append('line')
        .attr('class', 'babel-pg-blocked-edge')
        .attr('data-blocked-edge-node', nodeId).node());

      const { refinePhillipsBlockedEdge } = createTrajectoryRefinements({ g });
      refinePhillipsBlockedEdge.call(layer.node());

      assert.deepEqual(slashes.map(slash => ['x1', 'y1', 'x2', 'y2'].map(name => slash.getAttribute(name))), [
        ['30.0', '-20.0', '30.0', '20.0'],
        ['86.0', '-20.0', '86.0', '20.0']
      ]);
      assert(slashes.every(slash => !slash.hasAttribute('data-blocked-edge-node')));
      assert.equal(g.selectAll('.branch').nodes()[1].getAttribute('data-target-node-id'), nodeId);
    } finally {
      restore();
    }
  });
}
