import assert from 'node:assert/strict';
import fs, { readFileSync } from 'node:fs';
import test, { describe } from 'node:test';
import {
  layoutVisualFrames,
  markMotionFindings,
  prepareVisualRecord,
  VIEWPORTS,
  layoutMeasuredScenes,
  TEXT_METRICS
} from './helpers/visualFrames.mjs';
import { checkRegionOverlap } from './helpers/visualRules.mjs';
import { fixtureRecord } from './helpers/replayInvariantCorpus.mjs';
import {
  plaqueBranchObstacles,
  plaqueTreeObstacles,
  prepareCollectionPlaqueSpace,
  prepareCasePlaqueSpace,
  caseAssignmentClears,
  placeStagePlaques,
  plaqueIdentity,
  plaquesOverlap,
  MIN_RELOCATION_GAIN,
  plaqueAnchorPoint
} from '../replay/relations/plaquePlacement.ts';
import * as d3 from 'd3';
import { featureCollectionPlaqueCurve } from '../replay/relations/overlayGeometry.ts';
import { sampleCubic } from '../replay/relations/markGeometry.ts';

/* Plaque allocation keeps plaques off region marks of other claims: an enclosure's
 * shaded box, and the outline of a domain box. Francis, 27 October 2026, on Sol
 * n3-47-en-sluicing: "tiny collisions". Main placed the subjectCase plaque of who
 * (stage 4) left of who, where the sluicing remnant's enclosure (stage 6) later
 * covered its right edge from frame 30 on. */

const record = JSON.parse(readFileSync(new URL('./data/regionOverlapRecord.json', import.meta.url), 'utf8'));
const subject = 'plaque(3:1 subjectCase: nominative)@who';

test('a feature plaque keeps clear of the remnant enclosure its stage draws later, without moving when it appears', () => {
  const frames = layoutVisualFrames(prepareVisualRecord(record), [VIEWPORTS[0]], { steps: Array.from({ length: 12 }, (_, i) => 23 + i) });
  const enclosed = frames.filter(frame => frame.marks.some(mark => mark.type === 'enclosure'));
  assert(enclosed.length && enclosed.every(frame => frame.plaques.some(plaque => plaque.id === subject)), 'the plaque shows beside the enclosure');
  assert.deepEqual(frames.flatMap(frame => checkRegionOverlap(frame)).map(found => `${found.frame} ${found.subject}`), []);
  assert.deepEqual(markMotionFindings(frames), []);
  const offsets = new Set(frames.flatMap(frame => frame.plaques.filter(plaque => plaque.id === subject)
    .map(plaque => `${Math.round(plaque.rect.x - plaque.anchor.x)},${Math.round(plaque.rect.y - plaque.anchor.y)}`)));
  assert.equal(offsets.size, 1, `one pocket from frame 23 through the enclosure: ${[...offsets]}`);
});

test('control: region-overlap reports a plaque on another claim\'s enclosure, or across its domain box or ellipse outline', () => {
  const plaque = (x, y, claims = ['3:1']) => ({ id: 'plaque(3:1 subjectCase: nominative)@who', text: 'subjectCase: nominative',
    rect: { x, y, width: 360, height: 129 }, radius: 14, claims });
  const frame = (plaques, marks) => ({ frame: 37, viewport: 'desktop', zoom: 0.11, texts: [], lines: [], plaques, marks });
  const box = { id: 'enclosure(5:0)#1', type: 'enclosure', x: 7496, y: 1910, width: 300, height: 210 };
  assert.deepEqual(checkRegionOverlap(frame([plaque(7257, 2018)], [box])).map(found => [found.rule, found.subtype, found.measure]),
    [['region-overlap', 'plaque', 11.22]], 'main: 121 units across its left edge, 102 into its height');
  assert.deepEqual(checkRegionOverlap(frame([plaque(7824, 1915)], [box])), [], 'beside it');
  assert.deepEqual(checkRegionOverlap(frame([plaque(7257, 2018, ['5:0'])], [box])), [], 'its own claim\'s region');
  const domain = { id: 'domain-region(1:1)#1', type: 'domain-region', x: -2000, y: -1000, width: 4000, height: 2000 };
  assert.deepEqual(checkRegionOverlap(frame([plaque(-180, -60)], [domain])), [], 'wholly inside a domain box');
  assert.equal(checkRegionOverlap(frame([plaque(1800, -60)], [domain])).length, 1, 'across its outline');
  assert.deepEqual(checkRegionOverlap(frame([plaque(2100, -60)], [domain])), [], 'outside it');
  // Allocation reserves an enclosure's whole shaded box, so a plaque inside it is on it.
  const shade = { id: 'enclosure(5:0)#1', type: 'enclosure', x: 7000, y: 1800, width: 1200, height: 600 };
  assert.deepEqual(checkRegionOverlap(frame([plaque(7300, 1900)], [shade])).map(found => found.measure), [129 * 0.11], 'wholly inside an enclosure');
  // A domain ellipse, an argument domain's or a binding domain's as it paints it.
  const ellipse = { id: 'domain-ellipse(1:1)#1', type: 'domain-ellipse', cx: 0, cy: 0, rx: 2000, ry: 1000 };
  assert.deepEqual(checkRegionOverlap(frame([plaque(-180, -60)], [ellipse])), [], 'wholly inside a domain ellipse');
  assert.equal(checkRegionOverlap(frame([plaque(1800, -60)], [ellipse])).length, 1, 'across its outline');
  assert.deepEqual(checkRegionOverlap(frame([plaque(2100, -60)], [ellipse])), [], 'outside it');
  assert.deepEqual(checkRegionOverlap(frame([plaque(1638, -60)], [ellipse])), [], 'one unit beyond it, under a pixel');
  const painted = { ...ellipse, painted: { cx: 0, cy: 0, rx: 2400, ry: 1200 } };
  assert.deepEqual(checkRegionOverlap(frame([plaque(1800, -60)], [painted])), [], 'inside the ellipse a binding domain paints');
  assert.equal(checkRegionOverlap(frame([plaque(2200, -60)], [painted])).length, 1, 'across the ellipse it paints');
});

/* Plaques keep off the ellipse a binding domain paints, inside or outside it
 * (coordinator ruling, 29 October 2026: a plaque across a binding domain's ellipse is
 * a fault to fix). Where the ellipse holds a plaque attached inside its domain it
 * grows to fit it; any other plaque, a Case plaque included, stays clear of it. On
 * the unfixed allocation the theme grid of mv, outside its domain, crossed the
 * outline at frames 37-39 (5.2 px), and the Case plaque of iComplex at frames 49-50
 * (9.7 px). */
for (const [id, from, to, subject] of [
  ['replay-regressions/inserted-adjunction-segment.json#', 34, 43, 'plaque(1:6 theta theme)@mv'],
  ['replay-regressions/review-workspace-boundaries.json#/cases/1', 49, 50, 'plaque(4:1 directed-path case-assignment)@iComplex']
]) test(`${subject} keeps off the binding domain ellipse it would cross (${id})`, () => {
  const record = fixtureRecord(id);
  const frames = layoutVisualFrames(prepareVisualRecord(record), [VIEWPORTS[0]], { steps: Array.from({ length: to - from + 1 }, (_, i) => from + i) });
  const painted = frames.filter(frame => frame.plaques.some(plaque => plaque.id === subject)
    && frame.marks.some(mark => mark.type === 'domain-ellipse' && mark.painted));
  assert(painted.length, 'the plaque shows beside the painted ellipse');
  assert.deepEqual(frames.flatMap(frame => checkRegionOverlap(frame)).map(found => `${found.frame} ${found.subject}`), []);
  assert.deepEqual(markMotionFindings(frames), []);
});

function original(parent, node, precise) {
  const middle = (parent.y + node.y) / 2;
  const curve = precise ? { source: { ...parent }, control1: { x: parent.x, y: middle },
    control2: { x: node.x, y: middle }, target: { ...node } } : undefined;
  const boxes = []; let previous = { ...parent };
  for (let i = 1; i <= 32; i++) {
    const t = i / 32, u = 1 - t;
    const point = { x: (u ** 3 + 3 * u * u * t) * parent.x + (3 * u * t * t + t ** 3) * node.x,
      y: u ** 3 * parent.y + (3 * u * u * t + 3 * u * t * t) * middle + t ** 3 * node.y };
    boxes.push({ x: Math.min(previous.x, point.x) - 5, y: Math.min(previous.y, point.y) - 5,
      width: Math.abs(previous.x - point.x) + 10, height: Math.abs(previous.y - point.y) + 10,
      ...(curve ? { curve, curvePadding: 5 } : {}) });
    previous = point;
  }
  return boxes;
}
test('branch-only sampling preserves every native rectangle and floating-point operation', () => {
  for (const [parent, child] of [
    [{ x: 0, y: 0 }, { x: 37.1, y: 220 }], [{ x: -0, y: -0 }, { x: 0, y: 220 }],
    [{ x: -582.1234, y: 79.124 }, { x: -984.832, y: 1520.633 }],
    [{ x: 1e8, y: -1e6 }, { x: 1e8 - .001, y: 1e8 + .333 }]
  ]) for (const precise of [false, true]) {
    const actual = plaqueBranchObstacles(parent, child, precise);
    assert.deepEqual(actual, original(parent, child, precise));
    if (precise) assert.equal(actual[0].curve, actual[31].curve);
  }
});
test('tree reservations and branch-only reservations share the same sampled geometry', () => {
  const parent = { x: 20, y: 30, data: { id: 'p', label: 'NP' } };
  const child = { x: -300, y: 290, data: { id: 'n', label: 'N', word: 'tree' }, parent };
  parent.children = [child]; child.children = [];
  assert.deepEqual(plaqueTreeObstacles([parent, child], undefined, true).filter(box => box.curve),
    plaqueBranchObstacles(parent, child, true));
});

// Exhaustive sampling is the reference for the optimized crossing lookup. Keep
// every duplicate candidate and its order, since stable ties choose a placement.
function exhaustiveCandidates(box, nodes, obstacles, axis) {
  const sources = new Map(nodes.map(node => {
    const id = node.data.id;
    const find = list => list.find(rect => rect.connectorAttachment === `${id}:category`)
      ?? list.find(rect => rect.connectorAttachment === `${id}:terminal`);
    return [id, find(obstacles) ?? find(plaqueTreeObstacles([node]))];
  }));
  const curves = sidesOnly => (box.collectionRows ?? []).flatMap(row => {
    const attachment = sources.get(row.sourceNodeId);
    return attachment ? [{ row, attachment, ...featureCollectionPlaqueCurve(box, box.y + row.y,
      attachment.connectorInk ?? attachment, row.lane ?? 0, row.edge ?? (sidesOnly ? 'side' : undefined), row.portX) }] : [];
  });
  const routes = curves(false);
  if (box.collectionRows?.some(row => !row.edge)) for (const route of curves(true)) {
    if (!routes.some(old => old.row === route.row && old.source.x === route.source.x && old.source.y === route.source.y
      && old.target.x === route.target.x && old.target.y === route.target.y)) routes.push(route);
  }
  const other = axis === 'x' ? 'y' : 'x';
  const extent = axis === 'x' ? 'width' : 'height';
  const otherExtent = axis === 'x' ? 'height' : 'width';
  const result = [];
  for (const curve of routes) {
    const points = sampleCubic(curve.source, curve.control1, curve.control2, curve.target, 64);
    for (const obstacle of obstacles.filter(rect => rect.blocksConnectors)) {
      if (obstacle.connectorAttachment === curve.attachment.connectorAttachment) continue;
      const rect = obstacle.connectorInk ?? obstacle;
      const matches = [];
      for (let i = 1; i < 64; i++) {
        if (points[i][other] >= rect[other] - 8 && points[i][other] <= rect[other] + rect[otherExtent] + 8) matches.push(i);
      }
      if (!matches.length) continue;
      for (const i of [matches[0], matches.at(-1)]) {
        const t = i / 64, u = 1 - t, weight = u ** 3 + 3 * u * u * t;
        for (const edge of [rect[axis] - 8, rect[axis] + rect[extent] + 8]) result.push(box[axis] + (edge - points[i][axis]) / weight);
      }
    }
  }
  return result;
}

test('collection search preserves every sampled crossing and its order across orientation, ink and boundary changes', () => {
  const nodes = d3.tree().nodeSize([600, 300])(d3.hierarchy({ id: 'root', label: 'XP', children: [
    { id: 'left', label: 'X', word: 'left' }, { id: 'right', label: 'Y', word: 'right' }
  ] })).descendants();
  const obstacles = plaqueTreeObstacles(nodes);
  // A terminal may precede a category in input order. Category preference and
  // the first matching source rectangle must both survive attachment indexing.
  obstacles.unshift({ x: 8000, y: 8000, width: 20, height: 40, connectorAttachment: 'left:terminal' });
  obstacles.push({ x: 9000, y: 9000, width: 20, height: 40, connectorAttachment: 'left:category' });
  for (let i = 0; i < 100; i++) obstacles.push({
    x: i * 71 % 1400 - 700, y: i * 137 % 1200 - 600, width: i % 4 ? 23.125 : 0,
    height: i % 3 ? 51.25 : 0, blocksConnectors: true, connectorAttachment: `ink-${i}`,
    ...(i % 5 === 0 ? { connectorInk: { x: i * 41 % 700 - 350, y: i * 23 % 800 - 400, width: 18, height: 32 } } : {})
  });
  const snapshot = structuredClone(obstacles);
  const space = prepareCollectionPlaqueSpace(nodes, obstacles);
  let candidates = 0;
  for (const edge of [undefined, 'side', 'bottom', 'top']) for (const lane of [0, 2, -20]) {
    for (const [x, y] of [[-500, -300], [150, 600], [-150, 250], [0, 0], [300, -123.125]]) {
      const box = { x, y, width: 240, height: 110, collectionRows: [
        { sourceNodeId: 'left', y: 41, edge, lane }, { sourceNodeId: 'right', y: 73, edge, lane: 0 },
        { sourceNodeId: 'missing', y: 90 }
      ] };
      for (const axis of ['x', 'y']) {
        const expected = exhaustiveCandidates(box, nodes, obstacles, axis);
        const actual = axis === 'x' ? space.candidateXs(box) : space.candidateYs(box);
        candidates += actual.length;
        assert.deepEqual(actual, expected, `edge=${edge}, lane=${lane}, box=${x}/${y}, axis=${axis}`);
      }
    }
  }
  assert(candidates > 10000, 'exercise many clearances, including reversed and nonmonotone curves');
  assert.deepEqual(obstacles, snapshot, 'prepared searches do not mutate shared geometry');
});

test('repeated Case clearance reuses only identical painted geometry within its own obstacle space', () => {
  const source = d3.hierarchy({ id: 'source', label: 'T' });
  source.x = 0; source.y = 0;
  const obstacles = [{ x: 150, y: 90, width: 120, height: 100, blocksConnectors: true }];
  const prepared = prepareCasePlaqueSpace(source, obstacles);
  const otherSpace = prepareCasePlaqueSpace(source, [{ x: -1000, y: -1000, width: 2000, height: 2000, blocksConnectors: true }]);
  const outcomes = new Set();
  const box = { x: 0, y: 0, width: 240, height: 140 };
  for (const x of [-500, -120, 80, 400]) for (const y of [-300, -80, 0, 180, 600]) {
    for (const drawnWidth of [undefined, 160]) for (const drawnHeight of [undefined, 100]) for (const caseRowY of [undefined, 30, 160]) {
      // Reusing and mutating the caller's rectangle must not mutate the cache key.
      Object.assign(box, { x, y, drawnWidth, drawnHeight, caseRowY });
      const expected = caseAssignmentClears(source, box, obstacles);
      outcomes.add(expected);
      assert.equal(prepared(box), expected);
      assert.equal(prepared({ ...box, collectionRows: [{ sourceNodeId: 'source', y: 30, portX: 48 }] }), expected,
        'collector port changes do not affect the independently owned Case approach');
      assert.equal(otherSpace(box), false, 'cached answers cannot cross obstacle spaces');
      assert.equal(prepared(box), expected);
    }
  }
  assert.deepEqual(outcomes, new Set([false, true]), 'exercise blocked and clear routes across every painted dimension');
});

const tree = () => d3.tree().nodeSize([600, 300])(d3.hierarchy({ id: 'root', label: 'TP', children: [
  { id: 'tense', label: 'I' }, { id: 'subject', label: 'DP' }
]}));
const assignment = { kind: 'directed-path', pathStyle: 'case-assignment', fromNodeId: 'tense', toNodeId: 'subject',
  label: 'nominative', relationRef: { stageIndex: 0, relationIndex: 0 } };
const feature = { kind: 'node-plaque', plaqueStyle: 'feature', anchorNodeIds: ['tense'], title: 'Features',
  rows: [{ label: 'number', value: 'plural' }], relationRef: { stageIndex: 0, relationIndex: 0 } };
const lifetime = (obstacles, reconsider = true) => ({ sizes: new Map(), reconsider: new Set(reconsider ? [0] : []),
  spaceFor: (_index, anchor) => ({ obstacles, acceptsConnector: box =>
    box.caseRowY === undefined || caseAssignmentClears(anchor, box, obstacles) }) });

test('a changed participant geometry can replace a clear but remote Case pocket', () => {
  const nodes = tree().descendants(), obstacles = plaqueTreeObstacles(nodes);
  const ordinary = placeStagePlaques([assignment], nodes, obstacles).get(0);
  const remote = { ...ordinary, y: ordinary.y + 3000, location: 'below' };
  const source = nodes.find(node => node.data.id === 'tense');
  assert(obstacles.every(obstacle => !plaquesOverlap(remote, obstacle)));
  assert(caseAssignmentClears(source, remote, obstacles), 'the old pocket is still valid');
  const previous = new Map([[plaqueIdentity(assignment), remote]]);
  assert.deepEqual(placeStagePlaques([assignment], nodes, obstacles, previous, undefined,
    lifetime(obstacles, false)).get(0), remote, 'unchanged geometry keeps its current pocket');
  assert.deepEqual(placeStagePlaques([assignment], nodes, obstacles, previous, undefined,
    lifetime(obstacles)).get(0), ordinary, 'the relation boundary can restore the nearby pocket');
});

test('a valid earlier pocket seeds the complete local search when the initial pockets are blocked', () => {
  const nodes = tree().descendants();
  const obstacles = [...plaqueTreeObstacles(nodes), { x: -1500, y: -1500, width: 3000, height: 3000 }];
  const ordinary = placeStagePlaques([feature], nodes, obstacles).get(0);
  assert.equal(ordinary.location, 'local', 'the exhaustive gap search finds a pocket');
  const remote = { ...ordinary, y: ordinary.y + 6000 };
  const result = placeStagePlaques([feature], nodes, obstacles,
    new Map([[plaqueIdentity(feature), remote]]), undefined, lifetime(obstacles)).get(0);
  assert.deepEqual(result, ordinary);
  assert(obstacles.every(obstacle => !plaquesOverlap(result, obstacle)));
});

test('a tied prior Case pocket retains its geometry and ports', () => {
  const nodes = tree().descendants(), obstacles = plaqueTreeObstacles(nodes);
  const original = placeStagePlaques([assignment], nodes, obstacles).get(0);
  const result = placeStagePlaques([assignment], nodes, obstacles,
    new Map([[plaqueIdentity(assignment), original]]), undefined, lifetime(obstacles)).get(0);
  assert.deepEqual(result, original);
});

describe('Relocation incumbent order', () => {
  // Hand-built control: the Swedish subject's forests and movements (relocated-plaque-anchor)
  // with two synthetic feature plaques on its D head, which relocate with each movement.
  // The wide plaque is sized so that at the final movement the pocket it would take
  // first overlaps the small plaque's incumbent pocket; without that conflict the
  // control proves nothing.
  const record = JSON.parse(fs.readFileSync(new URL('../fixtures/replay-regressions/relocated-plaque-anchor.json', import.meta.url)));
  for (const stage of record.derivationStages) stage.relations = stage.relations.filter(relation => /movement/i.test(relation.relation));
  const plaque = (label, value) => ({ kind: 'node-plaque', plaqueStyle: 'feature', anchorNodeIds: ['subjectD'], rows: [{ label, value }],
    familyId: 'feature-bundle.plaque', tier: 1,
    relationRef: { stageIndex: 1, relationIndex: label === 'wide' ? 50 : 51, relation: 'Synthetic', anchors: { bearer: 'subjectD' } } });
  const wide = plaque('wide', 'a longer feature value that wraps across several plaque lines for size');
  const small = plaque('small', 'x');

  /** The synthetic plaques' pockets per frame, with their stage-3 allocation order reversed when `swap`. */
  const pockets = swap => {
    const visual = prepareVisualRecord(structuredClone(record));
    const plan = visual.prepared.relationRenderPlan, steps = visual.prepared.playbackSteps;
    plan.frames.forEach((frame, stageIndex) => {
      if (stageIndex >= 1) frame.items.push(...swap && stageIndex === 3 ? [small, wide] : [wide, small]);
    });
    const { schedule, scenes } = layoutMeasuredScenes(visual, { width: 1436, height: 776 }, { ...TEXT_METRICS });
    return steps.map((step, stepIndex) => ({ stage: step.replayFrameIndex,
      ...Object.fromEntries([...schedule.steps.get(stepIndex) ?? []].flatMap(([index, box]) => {
        const item = plan.frames[step.replayFrameIndex].items[index];
        if (item !== wide && item !== small) return [];
        const node = scenes[stepIndex].tree.descendants().find(candidate => (candidate.__vizId ?? candidate.data.id) === box.attachmentNodeId);
        const point = plaqueAnchorPoint({ x: box.attachmentX, y: box.attachmentY, data: node.data, children: node.children });
        return [[item.rows[0].label, [box.attachmentNodeId, box.x - box.attachmentX, box.y - box.attachmentY,
          Math.hypot(box.x + box.width / 2 - point.x, box.y + box.height / 2 - point.y)]]];
      })) }));
  };

  // Stage 3 moves the subject to Spec-CP. Both plaques relocate; the small one's old pocket
  // stays clear. Before 67c9267 the wide plaque, listed first, took that pocket and pushed the small
  // plaque elsewhere; listed second, it left the small plaque its pocket. A relocated plaque
  // leaves its incumbent only for a clearly nearer pocket, which the small one now finds
  // beyond the fixed candidates (306 to 224 units).
  test('which relocating plaque keeps its pocket at a movement does not depend on allocation order', () => {
    const authored = pockets(false), swapped = pockets(true);
    const moved = authored.findIndex(frame => frame.stage === 3 && frame.small);
    assert(moved > 0 && authored[moved - 1].small, 'both plaques are shown across the final movement');
    authored.forEach((frame, index) => assert.deepEqual(swapped[index], frame, `frame ${index + 1}`));
    const [, ...kept] = authored[moved - 1].small, [, ...now] = authored[moved].small;
    assert(now[0] === kept[0] && now[1] === kept[1] || now[2] <= MIN_RELOCATION_GAIN * kept[2],
      'the small plaque keeps its incumbent pocket or takes a clearly nearer one');
  });
});
