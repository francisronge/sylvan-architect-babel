import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import * as d3 from 'd3';
import {
  fitFallbackGeometry,
  clearLabelPath,
  FALLBACK_STROKE_WIDTHS,
  fallbackLabelRect,
  fallbackMarkerScale,
  routeFallbackSegments
} from '../replay/relations/fallbackGeometry.ts';
import { bindRelationPlanFrame } from '../replay/relations/geometryBinding.ts';
import { compileRelationRenderPlan } from '../replay/relations/renderPlanCompiler.ts';
import { pathPolylines, layoutVisualFrames, prepareVisualRecord, VIEWPORTS } from './helpers/visualFrames.mjs';
import { isUnderTriangulation } from '../replay/triangulation.ts';
import { fixtureRecord } from './helpers/replayInvariantCorpus.mjs';
import { TREE_ROW_HEIGHT } from '../replay/treeSpacing.ts';
import { coveredWordSpan } from '../replay/relations/fallbackSpans.ts';

// A neutral (Tier 3) connector stands for the words each participant covers.
// A participant high in the tree gets a bracket under its words below the
// tree, a silent one a tick at its place in word order, and nothing rises
// into the tree; two words on one row keep the stems they always had.

const word = (id, text) => ({ id, label: text, word: text });
const head = (id, label, text) => ({ id, label, children: [word(`${id}_w`, text)] });
// [C [I [will [read [the book]]]]] with C silent, as a laid-out tree whose
// words hang at different rows, as Babel's tidy layout hangs them.
const forest = [{ id: 'CP', label: 'CP', children: [
  { id: 'C', label: 'C', silent: true },
  { id: 'TP', label: 'TP', children: [
    head('I', 'D', 'I'),
    { id: 'Tbar', label: 'T′', children: [
      { id: 'T', label: 'T', silent: true },
      { id: 'VP', label: 'VP', children: [head('read', 'V', 'read'),
        { id: 'DP', label: 'DP', children: [head('the', 'D', 'the'), head('book', 'N', 'book')] }] }
    ] }
  ] }
] }];
const ROW = 220;
const place = { CP: [400, 0], C: [180, 1], TP: [620, 1], I: [380, 2], I_w: [380, 3], Tbar: [860, 2], T: [640, 3],
  VP: [1080, 3], read: [860, 4], read_w: [860, 5], DP: [1300, 4], the: [1180, 5], the_w: [1180, 6], book: [1420, 5], book_w: [1420, 6] };
const root = d3.hierarchy(forest[0]);
root.each(node => { const [x, row] = place[node.data.id]; node.x = x; node.y = row * ROW; });
const byId = new Map(root.descendants().map(node => [node.data.id, node]));
const isWordNode = node => !node.children && node.data.word;
const labelRect = node => isWordNode(node)
  ? { x: node.x - node.data.word.length * 14, y: node.y + 70, width: node.data.word.length * 28, height: 56 }
  : { x: node.x - 24, y: node.y - 24, width: 48, height: 48 };
const rects = new Map(root.descendants().map(node => [node.data.id, labelRect(node)]));
const union = list => {
  const x = Math.min(...list.map(r => r.x)), y = Math.min(...list.map(r => r.y));
  return { x, y, width: Math.max(...list.map(r => r.x + r.width)) - x, height: Math.max(...list.map(r => r.y + r.height)) - y };
};
const measurements = {
  labels: [...rects.values()], obstacles: [], visibleLabels: [...rects.values()], visibleObstacles: [],
  labelFor: id => rects.get(id) ?? null,
  subtreeFor: id => byId.has(id) ? union(byId.get(id).descendants().map(node => rects.get(node.data.id))) : null,
  spanFor: id => byId.has(id) ? coveredWordSpan(byId.get(id), node => isWordNode(node) ? rects.get(node.data.id) : null) : null,
  bottom: Math.max(...[...rects.values()].map(r => r.y + r.height))
};
const positionFor = id => byId.has(id) ? { x: byId.get(id).x, y: byId.get(id).y } : null;
const stage = relations => ({ statement: 'Test', stageRecord: 'Test', relations, workspaceForest: forest });
const SCALE = 2;
const route = relation => {
  const plan = compileRelationRenderPlan([stage([relation])]);
  const bound = bindRelationPlanFrame(plan, 0, positionFor, { fallbackMeasurements: measurements, separateFallbackMoments: true,
    relationNameFor: ref => [relation][ref.relationIndex]?.relation });
  const fitted = fitFallbackGeometry(bound, { fittedMarkerScale: SCALE, fallbackMeasurements: measurements, separateFallbackMoments: true });
  const pick = type => bound.primitives.filter(p => p.type === type).map(p => fitted.get(p) ?? p);
  return { segment: pick('segment')[0], marks: pick('fallback-mark') };
};
const points = d => pathPolylines(d).flat();
const lowest = ids => Math.max(...ids.map(id => measurements.subtreeFor(id)).map(r => r.y + r.height));
const wordRect = id => rects.get(`${id}_w`);

test('a connector whose anchor is a high phrase never draws inside the tree above the floor', () => {
  for (const anchors of [{ typer: 'C', clause: 'CP' }, { valuer: 'T', host: 'read' }, { first: 'I', second: 'VP' }]) {
    const { segment } = route({ relation: 'open claim', anchors });
    const floor = lowest(Object.values(anchors));
    const above = points(segment.d).filter(point => point.y < floor);
    assert.deepEqual(above, [], `${JSON.stringify(anchors)}: no stem rises above the participants' lowest word (y ${floor})`);
  }
});

test('two words on one row are bracketed and labelled too', () => {
  const { segment, marks } = route({ relation: 'open claim', anchors: { first: 'the', second: 'book' } });
  const [the, book] = [wordRect('the'), wordRect('book')];
  assert.ok(segment.brackets, 'no connector keeps the stems of the old design');
  assert.equal(segment.brackets.inner, null);
  const paths = pathPolylines(segment.d);
  for (const word of [the, book]) assert.ok(paths.some(path => path.length === 2 && path[0].y === path[1].y
    && Math.min(path[0].x, path[1].x) === word.x && Math.max(path[0].x, path[1].x) === word.x + word.width),
  'each word has its bracket');
  assert.ok(points(segment.d).every(point => point.y > Math.max(the.y + the.height, book.y + book.height)), 'all below the words');
  assert.deepEqual(marks.map(mark => mark.text), ['D · first', 'N · second', 'open claim']);
});

test('a silent head gets a tick at its place in word order, between its neighbouring words', () => {
  const { segment } = route({ relation: 'open claim', anchors: { valuer: 'T', host: 'book' } });
  const [I, read] = [wordRect('I'), wordRect('read')];
  const ticks = pathPolylines(segment.d).filter(path => path.length === 2 && path[0].x === path[1].x && path[1].y > path[0].y
    && path[1].y - path[0].y <= 8 * SCALE + 0.1);
  const tick = ticks.find(path => path[0].x > I.x + I.width && path[0].x < read.x);
  assert.ok(tick, `a tick stands between "I" and "read": ${segment.d}`);
  assert.equal(tick[0].x, 640, 'at the silent head\'s own x, which lies between them');
  assert.ok(tick[0].y >= lowest(['T', 'book']), 'below the tree');
});

test('nested C and CP stack their brackets, the inner tick nearest the words, joined without rising', () => {
  const { segment, marks } = route({ relation: 'clause typing', anchors: { typer: 'C', clause: 'CP' } });
  const { brackets } = segment;
  assert.ok(brackets, 'the connector brackets its participants');
  assert.equal(brackets.inner, 0, 'CP dominates C, so C is the inner end');
  const [cLevel, cpLevel] = brackets.levels;
  assert.ok(cLevel < cpLevel, 'the inner tick stands nearer the words than the outer bracket');
  assert.equal(cpLevel, segment.laneY, 'the outer bracket is the joining run');
  const paths = pathPolylines(segment.d);
  const run = paths.find(path => path.length === 2 && path[0].y === cpLevel && path[1].y === cpLevel);
  const first = wordRect('I'), last = wordRect('book');
  assert.ok(run, 'CP has one horizontal bracket line');
  assert.ok(Math.min(run[0].x, run[1].x) <= first.x && Math.max(run[0].x, run[1].x) >= last.x + last.width - 0.1,
    'spanning its first word to its last and reaching the tick');
  const stem = paths.find(path => path.length === 2 && path[0].x === path[1].x && path[0].y === cLevel && path[1].y === cpLevel);
  assert.ok(stem, 'one short stem joins the tick to the bracket below it');
  assert.ok(stem[0].x < first.x, 'the silent C stands before the first word');
  const texts = marks.map(mark => mark.text);
  assert.deepEqual(texts, ['C · typer', 'CP · clause', 'clause typing']);
  for (const mark of marks) assert.ok(mark.y > cpLevel, `${mark.text} sits below the brackets`);
});

test('a bracket names its node as painted: features dropped, a chain index kept', () => {
  const cp = byId.get('CP'), wordOf = node => isWordNode(node) ? rects.get(node.data.id) : null;
  assert.equal(coveredWordSpan(cp, wordOf, 'ltr', 'CP₁').category, 'CP₁');
  assert.equal(coveredWordSpan(cp, wordOf, 'ltr', 'T[past]₁').category, 'T₁');
  assert.equal(coveredWordSpan(cp, wordOf, 'ltr', 'C [declarative]').category, 'C');
  assert.equal(coveredWordSpan(cp, wordOf).category, 'CP');
});

test('Arabic determiner and noun: no connector point above the words it brackets (Francis, 29 October)', () => {
  const record = fixtureRecord('showcase/agreement-and-case.json#/cases/0');
  const frames = layoutVisualFrames(prepareVisualRecord(record), VIEWPORTS.filter(viewport => viewport.name !== 'mobile'), { steps: [8, 9] });
  let checked = 0;
  for (const frame of frames) for (const line of frame.lines.filter(line => line.kind === 'connector')) {
    const words = frame.texts.filter(text => text.kind === 'word' && text.nodes.some(node => line.nodes.includes(node)));
    const bottom = Math.max(...words.flatMap(text => text.boxes.map(box => box.y + box.height)));
    assert.ok(words.length >= 2, `${line.id} covers its words`);
    assert.deepEqual(line.paths.flat().filter(point => point.y < bottom), [], `frame ${frame.frame} ${frame.viewport}: ${line.id} stays below its words`);
    for (const word of words) {
      const box = word.cell;
      assert.ok(line.paths.some(path => path.length === 2 && path[0].y === path[1].y && Math.min(path[0].x, path[1].x) <= box.x + 0.5
        && Math.max(path[0].x, path[1].x) >= box.x + box.width - 0.5), `${line.id} brackets ${word.text} from end to end`);
    }
    checked++;
  }
  assert.ok(checked >= 2);
});

// Codex review on #301: pronunciation, not spelling, makes a leaf a word, and
// Constituent Glyphing paints a triangulated phrase's words on its triangle.
const spanTree = (data, xs) => {
  const tree = d3.hierarchy(data);
  tree.each(node => { node.x = xs[node.data.id]; node.y = 0; });
  return tree;
};
const boxAt = node => ({ x: node.x - 40, y: 100, width: 80, height: 50 });

test('a pronounced word spelled like trace notation is bracketed; a silent trace still ticks', () => {
  for (const text of ['copy', 't', 'book']) {
    const tree = spanTree({ id: 'VP', label: 'VP', children: [
      { id: 'V', label: 'V', children: [{ id: 'w', label: text, word: text }] }, { id: 'it', label: 'it', word: 'it' }] },
    { VP: 150, V: 0, w: 0, it: 300 });
    const span = coveredWordSpan(tree.leaves()[0], boxAt);
    assert.deepEqual(span.runs, [{ x1: -40, x2: 40 }], `pronounced "${text}" is a bracketed word`);
    assert.equal(span.tick, null);
  }
  for (const trace of [{ id: 'w', label: 't' }, { id: 'w', label: 'copy', word: 'copy', silent: true }]) {
    const tree = spanTree({ id: 'VP', label: 'VP', children: [trace, { id: 'it', label: 'it', word: 'it' }] }, { VP: 150, w: 0, it: 300 });
    const span = coveredWordSpan(tree.leaves()[0], boxAt);
    assert.deepEqual(span.runs, [], `unpronounced ${JSON.stringify(trace)} covers no word`);
    assert.notEqual(span.tick, null);
  }
});

test('a triangulated phrase is bracketed under the words painted on its triangle', async () => {
  const { markTriangulatedNodes } = await import('../replay/triangulation.ts');
  const tree = spanTree({ id: 'VP', label: 'VP', children: [
    { id: 'V', label: 'V', children: [{ id: 'read', label: 'read', word: 'read' }] },
    { id: 'DP', label: 'DP', children: [{ id: 'the', label: 'D', word: 'the' }, { id: 'book', label: 'N', word: 'book' }] }] },
  { VP: 300, V: 100, read: 100, DP: 500, the: 420, book: 580 });
  markTriangulatedNodes(tree, new Set());
  const dp = tree.descendants().find(node => node.data.id === 'DP');
  assert.ok(dp.isTriangulated, 'Constituent Glyphing collapses the DP');
  const triangleWords = { x: 380, y: 130, width: 240, height: 50 };
  // As the painter measures: no box under a triangle, the triangle's word string on it.
  const painted = node => isUnderTriangulation(node) ? null : node.isTriangulated ? triangleWords : boxAt(node);
  assert.deepEqual(coveredWordSpan(dp, painted).runs, [{ x1: 380, x2: 620 }]);
  assert.deepEqual(coveredWordSpan(tree.descendants().find(node => node.data.id === 'V'), painted).runs, [{ x1: 60, x2: 140 }]);
});

// A neutral connector's brackets hang below the words they bracket in the frame
// that shows them. Syntax that appears later in the same stage is not painted
// yet and must not push the lane down: in this Opus held-out run the degree
// modification at step 8 (now step 6) hung about 1,780 tree units (1,250 px at 2560×1440)
// below its two words and off the canvas.
const ID = 'replay-regressions/bracket-lane-current-frame.json#/analysis';
const record = fixtureRecord(ID);

test('a bracket lane hangs within one row of the words it brackets, inside the canvas', () => {
  const frames = layoutVisualFrames(prepareVisualRecord(record), VIEWPORTS, { steps: [6] });
  assert.equal(frames.length, VIEWPORTS.length);
  for (const frame of frames) {
    const line = frame.lines.find(candidate => candidate.kind === 'connector');
    assert.ok(line, `${frame.viewport}: step 6 draws the degree-modification connector`);
    const words = frame.texts.filter(text => text.kind === 'word' && text.nodes.some(node => line.nodes.includes(node)));
    const bottom = Math.max(...words.map(word => word.cell.y + word.cell.height));
    const lowest = Math.max(...line.paths.flat().map(point => point.y));
    assert.ok(lowest - bottom <= TREE_ROW_HEIGHT, `${frame.viewport}: lane ${Math.round(lowest - bottom)} units below its words`);
    const canvas = frame.chrome.canvas, panelTop = frame.chrome.panel?.y ?? canvas.y + canvas.height;
    for (const text of frame.texts.filter(text => text.claims.length)) for (const box of text.boxes)
      assert.ok(box.y + box.height <= panelTop, `${frame.viewport}: ${text.text} stays above the Replay panel`);
    assert.ok(lowest <= panelTop, `${frame.viewport}: the connector stays above the Replay panel`);
  }
});

describe('Fallback plaque clearance', () => {
  // Spokes are round-capped, so each stroke reaches half its width past a cut end.
  const LINE_HALF_WIDTH = FALLBACK_STROKE_WIDTHS.direct.line / 2, SHADOW_HALF_WIDTH = FALLBACK_STROKE_WIDTHS.direct.shadow / 2;
  // The closeout contract: a cut spoke leaves four marker units of dark space beyond its shadow.
  const PLAQUE_GAP = SHADOW_HALF_WIDTH + 4;
  // Path coordinates are written with one decimal.
  const ROUNDING = 0.1;

  const pieces = d => [...d.matchAll(/M ([\d.-]+) ([\d.-]+) L ([\d.-]+) ([\d.-]+)/g)]
    .map(match => match.slice(1).map(Number)).map(([x1, y1, x2, y2]) => [{ x: x1, y: y1 }, { x: x2, y: y2 }]);
  const pointRectDistance = (p, r) => Math.hypot(Math.max(r.x - p.x, 0, p.x - r.x - r.width), Math.max(r.y - p.y, 0, p.y - r.y - r.height));
  const segmentRectDistance = ([a, b], r) => {
    let enter = 0, leave = 1;
    for (const [origin, delta, min, max] of [[a.x, b.x - a.x, r.x, r.x + r.width], [a.y, b.y - a.y, r.y, r.y + r.height]]) {
      if (Math.abs(delta) < 1e-9) { if (origin < min || origin > max) { enter = 1; leave = 0; } continue; }
      const s = (min - origin) / delta, t = (max - origin) / delta;
      enter = Math.max(enter, Math.min(s, t)); leave = Math.min(leave, Math.max(s, t));
    }
    if (enter <= leave) return 0;
    // Closest approach of a straight piece to a rectangle is at a piece end or a rectangle corner.
    const corners = [[r.x, r.y], [r.x + r.width, r.y], [r.x, r.y + r.height], [r.x + r.width, r.y + r.height]];
    const toSegment = (x, y) => {
      const dx = b.x - a.x, dy = b.y - a.y, u = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy)));
      return Math.hypot(x - a.x - u * dx, y - a.y - u * dy);
    };
    return Math.min(pointRectDistance(a, r), pointRectDistance(b, r), ...corners.map(([x, y]) => toSegment(x, y)));
  };
  const clearance = (d, box) => Math.min(...pieces(d).map(piece => segmentRectDistance(piece, box)));
  const routeSpoke = (from, to, { labels = [], plaques = [], markerScale = 1 } = {}) => routeFallbackSegments([{
    type: 'segment', route: 'direct', witnessNodeIds: ['a', 'b'], from, to, directed: false, itemIndex: 0
  }], { markerScale, labelClearances: labels, obstacles: plaques, occlusions: plaques })[0].d;
  const assertCutClear = (d, box, markerScale) => assert(clearance(d, box) >= PLAQUE_GAP * markerScale - ROUNDING,
    `a cut spoke keeps four marker units beyond its shadow (${clearance(d, box).toFixed(2)})`);

  // A scalar domain and two referential expressions form a neutral fan, as in
  // Binding Principle C on "Jean a fait réparer la voiture". A feature plaque sits
  // between the domain and the first witness, so that spoke must pass it.
  const nodes = { cp: { x: 1000, y: 0 }, np1: { x: 300, y: 1100 }, np2: { x: 1700, y: 1100 } };
  const labels = Object.fromEntries(Object.entries(nodes).map(([id, p]) => [id, { x: p.x - 40, y: p.y - 56, width: 80, height: 52 }]));
  const plaque = { x: 680, y: 470, width: 330, height: 100 };
  const measurements = {
    labels: Object.values(labels), obstacles: [plaque], visibleLabels: Object.values(labels), visibleObstacles: [plaque],
    labelFor: id => labels[id], subtreeFor: id => labels[id], bottom: 1100
  };
  const stage = { statement: '', stageRecord: '', relations: [{ relation: 'Unfamiliar binding condition',
    anchors: { domain: 'cp', referentialExpressions: ['np1', 'np2'] } }],
  workspaceForest: [{ id: 'cp', label: 'CP', children: [{ id: 'np1', label: 'NP' }, { id: 'np2', label: 'NP' }] }] };
  const bound = bindRelationPlanFrame(compileRelationRenderPlan([stage]), 0, id => nodes[id] ?? null,
    { fallbackMeasurements: measurements, separateFallbackMoments: true });

  // Automatic Fit chooses this tree's zoom from the viewport, from a phone to a 2560-pixel window.
  for (const fitZoom of [0.12, 0.2, 0.3, 0.45, 0.6, 1]) test(`a neutral fan keeps a visible gap from a plaque it passes at Fit zoom ${fitZoom}`, () => {
    const scale = fallbackMarkerScale(fitZoom, measurements.labels.map(rect => rect.height));
    const fitted = [...fitFallbackGeometry(bound, { fittedMarkerScale: scale, fallbackMeasurements: measurements,
      separateFallbackMoments: true }).values()];
    const marks = fitted.filter(primitive => primitive.type === 'fallback-mark');
    const spokes = fitted.filter(primitive => primitive.type === 'segment' && primitive.route === 'direct');
    assert.equal(spokes.length, 2);
    const crossing = spokes.find(spoke => spoke.witnessNodeIds.includes('np1'));
    assert.equal(segmentRectDistance([crossing.from, crossing.to], plaque), 0, 'the undrawn straight spoke passes through the plaque');
    assertCutClear(crossing.d, plaque, scale);
    assert((clearance(crossing.d, plaque) - LINE_HALF_WIDTH * scale) * fitZoom >= 2, 'at least two screen pixels separate the line from the plaque');
    assert.equal(pieces(crossing.d).length, 2, 'the spoke continues on both sides of the plaque');
    for (const spoke of spokes) {
      assert(clearance(spoke.d, plaque) >= SHADOW_HALF_WIDTH * scale, 'no shadow reaches the plaque');
      // The gap is cut beside the plaque only; each end still joins its own role label.
      const drawn = pieces(spoke.d);
      const [hub, target] = [spoke.fromMark, spoke.toMark].map(order => marks.find(mark => mark.allocationOrder === order));
      assert(pointRectDistance(drawn[0][0], fallbackLabelRect(hub, scale)) < ROUNDING);
      assert(pointRectDistance(drawn.at(-1)[1], fallbackLabelRect(target, scale)) < ROUNDING);
    }
  });

  // Role labels may sit flush against a plaque. A spoke that only runs beside the
  // plaque never meets it, so it must reach its own label without a new break.
  for (const markerScale of [0.5, 1, 2, 3]) test(`a spoke running beside a plaque stays whole at marker scale ${markerScale}`, () => {
    const from = { x: 1000, y: 0 }, to = { x: 1004, y: 400 };
    const labels = [{ x: 960, y: -12, width: 80, height: 24 }, { x: 964, y: 388, width: 80, height: 24 }];
    const beside = { x: 1007, y: 14, width: 100, height: 86 };
    const d = routeSpoke(from, to, { labels, plaques: [beside], markerScale });
    assert(clearance(d, beside) > SHADOW_HALF_WIDTH * markerScale);
    assert.equal(d, clearLabelPath(from, to, labels));
    assert.equal(d, 'M 1000.1 12.0 L 1003.9 388.0');
  });

  test('a spoke passing a plaque corner beyond its shadow stays whole', () => {
    const corner = { x: 0, y: 0, width: 10, height: 10 };
    const d = routeSpoke({ x: -10, y: 7 }, { x: 7, y: -10 }, { plaques: [corner] });
    assert(clearance(d, corner) > SHADOW_HALF_WIDTH, 'the true distance to the corner is 2.12 marker units');
    assert.equal(d, 'M -10.0 7.0 L 7.0 -10.0');
  });

  test('plaque contact hidden beneath a role label does not break the visible spoke', () => {
    const label = { x: -20, y: -12, width: 40, height: 24 }, flush = { x: 20, y: -10, width: 10, height: 10 };
    const from = { x: 0, y: 0 }, to = { x: 100, y: -60 };
    const d = routeSpoke(from, to, { labels: [label], plaques: [flush] });
    assert.equal(d, clearLabelPath(from, to, [label]), 'the spoke still leaves its own label at (20, -12)');
    assert(clearance(d, flush) > SHADOW_HALF_WIDTH);
  });

  for (const markerScale of [0.5, 1, 3]) test(`a shallow crossing keeps the full gap at marker scale ${markerScale}`, () => {
    const wide = { x: 0, y: 0, width: 100, height: 20 };
    const from = { x: -50, y: -3 }, to = { x: 150, y: 5 };
    const d = routeSpoke(from, to, { plaques: [wide], markerScale });
    const drawn = pieces(d);
    assert.equal(drawn.length, 2);
    assert.deepEqual([drawn[0][0], drawn[1][1]], [from, to]);
    // Pulling back only the gap along a shallow spoke would leave it a fraction of a unit from the border.
    assertCutClear(d, wide, markerScale);
  });

  for (const markerScale of [0.5, 1, 3]) test(`a spoke whose end lies inside a plaque stays attached at marker scale ${markerScale}`, () => {
    const host = { x: 0, y: 0, width: 10, height: 10 };
    assert.equal(routeSpoke({ x: 5, y: 5 }, { x: 100, y: 5 }, { plaques: [host], markerScale }), 'M 5.0 5.0 L 100.0 5.0');
  });

  test('a short piece still attached to a role label is kept', () => {
    const from = { x: 0, y: 0 }, to = { x: 100, y: 0 };
    const labels = [{ x: -20, y: -12, width: 40, height: 24 }, { x: 80, y: -12, width: 40, height: 24 }];
    for (const [plaque, expected] of [
      [{ x: 26.8, y: -5, width: 10, height: 10 }, 'M 20.0 0.0 L 21.0 0.0 M 42.6 0.0 L 80.0 0.0'],
      // Both one-unit end pieces remain, so the spoke never becomes an empty path.
      [{ x: 26.8, y: -5, width: 46.4, height: 10 }, 'M 20.0 0.0 L 21.0 0.0 M 79.0 0.0 L 80.0 0.0']
    ]) {
      const d = routeSpoke(from, to, { labels, plaques: [plaque] });
      assert.equal(d, expected);
      assertCutClear(d, plaque, 1);
    }
  });

  test('attachment wins over plaque clearance at a labelled end', () => {
    const from = { x: 0, y: 0 }, to = { x: 100, y: 0 };
    const labels = [{ x: -20, y: -12, width: 40, height: 24 }, { x: 80, y: -12, width: 40, height: 24 }];
    for (const [plaque, expected] of [
      // The gap would reach a label, so the plaque cuts only at its own edge.
      [{ x: 25, y: -5, width: 10, height: 10 }, 'M 20.0 0.0 L 25.0 0.0 M 35.0 0.0 L 80.0 0.0'],
      [{ x: 25, y: -5, width: 50, height: 10 }, 'M 20.0 0.0 L 25.0 0.0 M 75.0 0.0 L 80.0 0.0'],
      // Even the plaque's edge reaches the label, so the spoke stays uncut.
      [{ x: 15, y: -5, width: 10, height: 10 }, 'M 20.0 0.0 L 80.0 0.0']
    ]) assert.equal(routeSpoke(from, to, { labels, plaques: [plaque] }), expected);
  });

  // Every gap boundary in this sweep leaves end pieces that round to zero length.
  test('attached end pieces stay drawable after coordinate rounding', () => {
    const from = { x: 0, y: 0 }, to = { x: 100, y: 0 };
    const labels = [{ x: -20, y: -12, width: 40, height: 24 }, { x: 80, y: -12, width: 40, height: 24 }];
    for (let i = 1; i <= 49; i++) {
      const x = 25.8 + i / 1000, drawn = pieces(routeSpoke(from, to, { labels, plaques: [{ x, y: -5, width: 100 - 2 * x, height: 10 }] }));
      assert(drawn[0][0].x === 20 && drawn[0][1].x > 20, `a drawn piece leaves the source label with the plaque at ${x}`);
      assert(drawn.at(-1)[1].x === 80 && drawn.at(-1)[0].x < 80, `a drawn piece reaches the target label with the plaque at ${x}`);
    }
  });

  // Syntax labels are measured boxes `rise` units above their nodes.
  const assertPlacedSpokeAttached = (near, rise = 10) => {
    const nodes = { a: { x: 0, y: 0 }, b: { x: 0, y: 60 }, c: { x: 200, y: 60 } };
    const syntax = Object.fromEntries(Object.entries(nodes).map(([id, p]) => [id, { x: p.x - 10, y: p.y - rise, width: 20, height: 20 }]));
    const measurements = { labels: Object.values(syntax), obstacles: [near], visibleLabels: Object.values(syntax),
      visibleObstacles: [near], labelFor: id => syntax[id], subtreeFor: id => syntax[id], bottom: 70 };
    const stage = { statement: '', stageRecord: '', relations: [{ relation: 'Unfamiliar relation', anchors: { h: 'a', p: ['b', 'c'] } }],
      workspaceForest: [{ id: 'a', label: 'A', children: [{ id: 'b', label: 'B' }, { id: 'c', label: 'C' }] }] };
    const bound = bindRelationPlanFrame(compileRelationRenderPlan([stage]), 0, id => nodes[id] ?? null,
      { fallbackMeasurements: measurements, separateFallbackMoments: true });
    const fitted = [...fitFallbackGeometry(bound, { fittedMarkerScale: 1, fallbackMeasurements: measurements,
      separateFallbackMoments: true }).values()];
    const marks = fitted.filter(primitive => primitive.type === 'fallback-mark');
    // Role placement treats rectangles within half a unit as touching, not overlapping.
    for (const mark of marks) {
      const role = fallbackLabelRect(mark, 1);
      assert(role.x + role.width <= near.x + 0.5 || near.x + near.width <= role.x + 0.5
        || role.y + role.height <= near.y + 0.5 || near.y + near.height <= role.y + 0.5, 'role labels avoid the plaque');
    }
    const spokes = fitted.filter(primitive => primitive.type === 'segment');
    for (const spoke of spokes) {
      assert(pieces(spoke.d).length > 0, `spoke ${spoke.witnessNodeIds.join('→')} is drawn`);
      assert(!spoke.d.includes('-0.0'), 'paths never write a signed zero');
    }
    // The a→b spoke meets the plaque right below its hub label; it is cut only at the plaque's edges.
    const meeting = spokes.find(spoke => spoke.witnessNodeIds.includes('b')), drawn = pieces(meeting.d);
    const [hub, target] = [meeting.fromMark, meeting.toMark].map(order => marks.find(mark => mark.allocationOrder === order));
    assert(pointRectDistance(drawn[0][0], fallbackLabelRect(hub, 1)) < ROUNDING);
    assert(pointRectDistance(drawn.at(-1)[1], fallbackLabelRect(target, 1)) < ROUNDING);
    for (const [p, q] of [drawn[0], drawn.at(-1)]) assert(p.x !== q.x || p.y !== q.y, `each attached piece has length: ${meeting.d}`);
  };
  for (const near of [{ x: 13, y: 15, width: 50, height: 30 }, { x: 13, y: 17.81, width: 50, height: 24.38 }])
    test(`a placed spoke near plaque ${JSON.stringify(near)} stays attached to both role labels`, () => assertPlacedSpokeAttached(near));

  // These gap boundaries put the source piece at y = -0.0..0.0; a signed zero must not hide its zero length.
  test('a placed spoke stays attached across signed-zero rounding boundaries', () => {
    for (let i = 1; i <= 49; i++) assertPlacedSpokeAttached({ x: 13, y: 5.8 + i / 1000, width: 50, height: 18 }, 22 + i / 1000);
  });

  test('close plaques leave no zero-length or dot-sized fragment between their gaps', () => {
    const from = { x: -50, y: 0 }, to = { x: 80, y: 0 };
    const first = { x: 0, y: -5, width: 10, height: 10 };
    for (const [secondX, expected] of [
      [21.62, 'M -50.0 0.0 L -5.8 0.0 M 37.4 0.0 L 80.0 0.0'],
      [22.6, 'M -50.0 0.0 L -5.8 0.0 M 38.4 0.0 L 80.0 0.0']
    ]) {
      const second = { ...first, x: secondX };
      const d = routeSpoke(from, to, { plaques: [first, second] });
      assert.equal(d, expected);
      for (const box of [first, second]) assertCutClear(d, box, 1);
    }
    const apart = { ...first, x: 30 };
    const d = routeSpoke(from, to, { plaques: [first, apart] });
    assert.equal(d, 'M -50.0 0.0 L -5.8 0.0 M 15.8 0.0 L 24.2 0.0 M 45.8 0.0 L 80.0 0.0', 'a real stretch between plaques remains');
    for (const box of [first, apart]) assertCutClear(d, box, 1);
  });
});
