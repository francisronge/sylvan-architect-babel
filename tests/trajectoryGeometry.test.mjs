import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test, { describe } from 'node:test';
import { hierarchy } from 'd3';
import { createRelationAnchors } from '../components/renderer/relationAnchors.ts';
import { createTrajectoryDrawing } from '../components/renderer/trajectoryDrawing.ts';
import { createTrajectoryRefinements } from '../components/renderer/trajectoryRefinements.ts';
import { bindRelationPlanFrame } from '../replay/relations/geometryBinding.ts';
import { resolveDisplayedTrajectoryAttachments } from '../replay/relations/renderPlan.ts';
import { createSvgDom, select } from './helpers/svgDom.mjs';
import { layoutVisualFrames, prepareVisualRecord, VIEWPORTS } from './helpers/visualFrames.mjs';
import { adaptDerivationStagesForReplay } from '../replay/authoredFrames.ts';
import { buildAuthoredRelationLinksForFrames } from '../replay/frameRelations.ts';
import { buildMovementArrowsFromLinks } from '../replay/movementPresentation.ts';
import { getNodeId } from '../replay/displayIdentity.ts';
import {
  MOVEMENT_OPERATION_IDENTITIES,
  isMovementIdentity,
  isRegisteredTrajectoryRelation
} from '../replay/relations/movementIdentities.ts';
import { buildDerivationReplayPlan } from '../derivationReplayPlan.js';

/* An arrow ends just below the visible text of its landing. A wordless landing
 * painted only as a word, such as the trace t, used to keep its shell
 * attachment, which has no category label to measure and fell back to the bare
 * node point 53 units above the painted t. Francis, 29 October 2026, on Opus
 * n3-24-qu-evidential step 35 (now step 29): the arrowhead went through the t it points at and
 * ended above it. */

const record = JSON.parse(readFileSync(new URL('./data/wordLandingRecord.json', import.meta.url), 'utf8'));

const quadratic = d => {
  const [sx, sy, cx, cy, ex, ey] = d.match(/-?\d+(?:\.\d+)?/g).map(Number);
  return { start: { x: sx, y: sy }, control: { x: cx, y: cy }, end: { x: ex, y: ey } };
};
const samples = ({ start, control, end }) => Array.from({ length: 129 }, (_, i) => {
  const t = i / 128, a = (1 - t) ** 2, b = 2 * t * (1 - t), c = t * t;
  return { x: a * start.x + b * control.x + c * end.x, y: a * start.y + b * control.y + c * end.y };
});
const crosses = (d, cell) => samples(quadratic(d)).some(({ x, y }) =>
  x > cell.x && x < cell.x + cell.width && y > cell.y && y < cell.y + cell.height);
const endsBelow = (point, cell) => point.y >= cell.y + cell.height && point.y <= cell.y + cell.height + 12
  && point.x >= cell.x - 12 && point.x <= cell.x + cell.width + 12;

test('Opus n3-24 step 29: the head arrow ends just below the painted t of its retained landing', () => {
  const [frame] = layoutVisualFrames(prepareVisualRecord(record), [VIEWPORTS[0]], { steps: [29] });
  const arrow = frame.marks.find(mark => mark.id === 'trajectory-path(3:0)#1');
  assert(arrow, 'the head arrow from tV is shown');
  const landing = frame.texts.find(text => text.id === 'tI:word').cell;
  const departure = frame.texts.find(text => text.id === 'tV:word').cell;
  assert(endsBelow(arrow.end, landing), `the arrow ends just below t: ${JSON.stringify(arrow.end)} under ${JSON.stringify(landing)}`);
  assert(!crosses(arrow.d, landing), `the arrow does not cross the t it points at: ${arrow.d}`);
  assert(endsBelow(arrow.start, departure), 'it still leaves from just below the lower t');
});

// The renderer resolves the same attachment and paints the same endpoint.
function paint(item, forest) {
  const dom = createSvgDom();
  try {
    const tree = hierarchy({ id: 'workspace', children: forest });
    const nodes = tree.descendants();
    nodes.forEach((node, index) => { node.__vizId = node.data.id; node.x = index * 120; node.y = node.depth * 220; });
    const g = select(new dom.Element('g'));
    const anchors = createRelationAnchors({ visibleNodes: nodes, treeData: tree, g });
    // A category label sits on its node point; a word hangs 60 below it.
    const paintsCategory = node => Boolean(node.children?.length) || /^[A-Z]/.test(node.data.label) && !node.data.word;
    const shell = id => { const node = anchors.resolveOverlayAnchor(id);
      return node && paintsCategory(node) ? { x: node.x - 20, y: node.y - 30, width: 40, height: 30 } : null; };
    const word = id => { const node = anchors.resolveMaterializedTerminal(anchors.resolveOverlayAnchor(id), id);
      return node ? { x: node.x - 10, y: node.y + 60, width: 20, height: 30 } : null; };
    const displayed = resolveDisplayedTrajectoryAttachments(item, id => anchors.overlayNodeById.get(id)?.data);
    // relationScene.framePositionFor: a missing category label falls back to the node point.
    const bound = bindRelationPlanFrame({ frames: [{ items: [displayed] }] }, 0, (id, attachment) => {
      if (attachment === 'parent') return null;
      const node = anchors.resolveOverlayAnchor(id), box = attachment === 'terminal' ? word(id) : shell(id);
      return box ? { x: box.x + box.width / 2, y: box.y + box.height + 6 } : node && attachment !== 'terminal' ? { x: node.x, y: node.y + 6 } : null;
    });
    const painter = createTrajectoryDrawing({ ensureTrajectoryRelationLayer: () => g,
      clearMovedCopyClassForAnchors: () => {}, trajectoryMarkerIds: { movement: 'arrow', open: 'open', carrier: 'carrier' } });
    for (const primitive of bound.primitives) painter.drawTrajectoryPath(primitive, displayed, g.append('g'), null);
    const path = g.select('.babel-trajectory-path').node();
    const refinements = createTrajectoryRefinements({ g, measuredTrajectoryShellRect: shell,
      measuredTrajectoryTerminalRect: word, productionTrajectoryPaths: () => [path] });
    (item.trajectoryKind === 'head' ? refinements.refineTerminalTrajectory : refinements.refinePhrasalPath).call(path);
    return { displayed, bound: bound.primitives[0].d, painted: path.getAttribute('d'), word, shell };
  } finally { dom.restore(); }
}

const movement = (kind, targetAttachment = 'shell-bottom') => ({ kind: 'trajectory', trajectoryKind: kind,
  sourceNodeId: 'lower', sourceAttachment: 'terminal', targetNodeId: 'landing', targetAttachment,
  relationRef: { stageIndex: 0, relationIndex: 0, relation: 'Authored movement', anchors: {} } });
const forestWith = landing => [{ id: 'top', label: 'XP', children: [landing,
  { id: 'mid', label: "X'", children: [{ id: 'filler', label: 'Y', word: 'y' }, { id: 'lower', label: 't', silent: true }] }] }];

for (const kind of ['phrasal', 'head']) {
  test(`${kind}: an arrow to a landing painted only as a word ends below that word in the binder and the painter`, () => {
    for (const landing of [{ id: 'landing', label: 't', silent: true }, { id: 'landing', label: 'she', word: 'she' }]) {
      const result = paint(movement(kind), forestWith(landing));
      const cell = result.word('landing');
      for (const [where, d] of [['binder', result.bound], ['painter', result.painted]]) {
        assert(endsBelow(quadratic(d).end, cell), `${where}: ends below ${landing.label}: ${d}`);
        assert(!crosses(d, cell), `${where}: does not cross ${landing.label}: ${d}`);
      }
      assert.equal(result.displayed.targetAttachment, 'terminal', landing.label);
    }
  });
}

test('landings with a category label keep their shell attachment', () => {
  for (const landing of [
    { id: 'landing', label: 'NP', children: [{ id: 'n', label: 'N', word: 'dog' }] },
    { id: 'landing', label: 'C', children: [] },
    { id: 'landing', label: 'V', word: 'chaya' }
  ]) {
    const item = movement('phrasal');
    assert.equal(resolveDisplayedTrajectoryAttachments(item, id => id === 'landing' ? landing : undefined), item, landing.label);
  }
});

// RTL Replay is the LTR Replay reflected. A steep arrow whose departure hangs
// under a parent in its own column, or under none, bows left LTR, so it bows
// right RTL; the binder and the painter's measured refinement agree.

const AXIS = 1000;
const mirror = point => point && { ...point, x: AXIS - point.x };
const mirrorRect = rect => ({ ...rect, x: AXIS - rect.x - rect.width });
const mirrorPath = d => {
  let index = 0;
  return d.replace(/-?\d+(?:\.\d+)?/g, value => (index++ % 2 === 0 ? (AXIS - Number(value)).toFixed(1) : value));
};

const item = (kind = 'phrasal') => ({ kind: 'trajectory', trajectoryKind: kind, sourceNodeId: 'lower',
  targetNodeId: 'landing', sourceAttachment: 'shell-bottom', targetAttachment: 'shell-bottom',
  relationRef: { stageIndex: 0, relationIndex: 0, relation: 'Authored movement', anchors: {} } });

function bind(planItem, points, direction, labels) {
  const flip = direction === 'rtl' ? mirror : point => point;
  return bindRelationPlanFrame({ frames: [{ items: [planItem] }] }, 0, (id, attachment) =>
    flip(attachment === 'parent' ? points.parentOf[id] ?? null : points[id] ?? null),
  { direction, ...(labels ? { trajectoryLabelBoxes: () => direction === 'rtl' ? labels.map(mirrorRect) : labels } : {}) })
    .primitives[0];
}

for (const kind of ['phrasal', 'head']) {
  for (const [why, parent] of [['no parent', undefined], ['a parent in its own column', { x: 100, y: 440 }]]) {
    test(`${kind}: a vertical arrow under ${why} bows right RTL, the reflection of its left bow`, () => {
      const points = { landing: { x: 100, y: 106 }, lower: { x: 100, y: 546 }, parentOf: parent ? { lower: parent } : {} };
      const ltr = bind(item(kind), points, 'ltr'), rtl = bind(item(kind), points, 'rtl');
      assert.equal(ltr.bowSide, -1);
      assert.equal(rtl.bowSide, 1);
      assert.equal(rtl.d, mirrorPath(ltr.d));
    });
  }
}

test('a bow that clears a label takes the reflected side RTL', () => {
  // The vertical arc's preferred left side would cross this label; LTR clears it on the right.
  const points = { landing: { x: 100, y: 106 }, lower: { x: 100, y: 546 }, parentOf: {} };
  const labels = [{ x: 0, y: 300, width: 40, height: 40 }];
  const ltr = bind(item(), points, 'ltr', labels), rtl = bind(item(), points, 'rtl', labels);
  assert.equal(ltr.bowSide, 1);
  assert.equal(rtl.bowSide, -1);
  assert.equal(rtl.d, mirrorPath(ltr.d));
});

test('the measured refinement bows a route the binder left unbowed to the reflected side RTL', () => {
  // The binder's ends lean too far to bow; the painted labels stand in one column.
  const points = { landing: { x: 100, y: 106 }, lower: { x: 300, y: 546 }, parentOf: {} };
  const shells = { landing: { x: 80, y: 70, width: 40, height: 30 }, lower: { x: 80, y: 510, width: 40, height: 30 } };
  const paint = direction => {
    const primitive = bind(item(), points, direction);
    assert.equal(primitive.bowSide, undefined);
    const dom = createSvgDom();
    try {
      const g = select(new dom.Element('g'));
      createTrajectoryDrawing({ ensureTrajectoryRelationLayer: () => g, clearMovedCopyClassForAnchors: () => {},
        trajectoryMarkerIds: { movement: 'arrow', open: 'open', carrier: 'carrier' } })
        .drawTrajectoryPath(primitive, item(), g.append('g'), null);
      const path = g.select('.babel-trajectory-path').node();
      const shell = id => shells[id] ? (direction === 'rtl' ? mirrorRect(shells[id]) : shells[id]) : null;
      createTrajectoryRefinements({ g, direction, laneTrajectoryPaths: () => [],
        measuredTrajectoryShellRect: shell, measuredTrajectoryTerminalRect: shell }).refinePhrasalPath.call(path);
      return path.getAttribute('d');
    } finally { dom.restore(); }
  };
  const ltr = paint('ltr'), rtl = paint('rtl');
  const controlX = d => Number(d.match(/Q (-?\d+(?:\.\d+)?)/)[1]);
  assert(controlX(ltr) < 100, `LTR bows left: ${ltr}`);
  assert.equal(rtl, mirrorPath(ltr));
});

describe('Vertical movement', () => {
  // A quadratic trajectory whose ends share a column used to dip below its
  // departure and climb back up one straight line. It now bows sideways, away
  // from the departure's parent branch, in the binder and the painter alike.
  // A route whose horizontal offset is at least 0.40 of its rise keeps its exact
  // path; steeper routes bow fully at 0.30 or less, blending in between.

  /** Layout points; each shell is 40 wide and 30 tall above its node point. */
  function draw(planItem, { lowerX, parentX }) {
    const nodes = { landing: { x: 100, y: 100 }, lower: { x: lowerX, y: 540 }, parent: { x: parentX, y: 440 } };
    const parentOf = { lower: 'parent' };
    const shell = id => nodes[id] ? { x: nodes[id].x - 20, y: nodes[id].y - 30, width: 40, height: 30 } : null;
    const bound = bindRelationPlanFrame({ frames: [{ items: [planItem] }] }, 0, (id, attachment) => {
      if (attachment === 'parent') return parentOf[id] ? nodes[parentOf[id]] : null;
      const box = shell(id);
      return box ? { x: box.x + box.width / 2, y: box.y + box.height + 6 } : null;
    });
    const dom = createSvgDom();
    try {
      const g = select(new dom.Element('g'));
      const painter = createTrajectoryDrawing({ ensureTrajectoryRelationLayer: () => g,
        clearMovedCopyClassForAnchors: () => {}, trajectoryMarkerIds: { movement: 'arrow', open: 'open', carrier: 'carrier' } });
      for (const primitive of bound.primitives) painter.drawTrajectoryPath(primitive, planItem, g.append('g'), null);
      const path = g.select('.babel-trajectory-path').node();
      const refinements = createTrajectoryRefinements({ g, measuredTrajectoryShellRect: shell,
        measuredTrajectoryTerminalRect: shell, productionTrajectoryPaths: () => [path] });
      (planItem.trajectoryKind === 'head' ? refinements.refineTerminalTrajectory : refinements.refinePhrasalPath).call(path);
      return { primitive: bound.primitives[0], painted: path.getAttribute('d') };
    } finally { dom.restore(); }
  }

  const samples = ({ start, control, end }) => Array.from({ length: 101 }, (_, i) => {
    const t = i / 100, a = (1 - t) ** 2, b = 2 * t * (1 - t), c = t * t;
    return { x: a * start.x + b * control.x + c * end.x, y: a * start.y + b * control.y + c * end.y };
  });

  /** Horizontal distance of the arc beyond its chord, toward `side`, at each sample. */
  const beyondChord = (route, side) => samples(route).map(point => {
    const t = (point.y - route.start.y) / (route.end.y - route.start.y);
    return (point.x - (route.start.x + (route.end.x - route.start.x) * t)) * side;
  });

  for (const kind of ['phrasal', 'head']) {
    for (const [lowerX, parentX, side, why] of [
      [100, 300, -1, 'a vertical arrow with its parent to the right'],
      [100, -100, 1, 'a vertical arrow with its parent to the left'],
      [100, 100, -1, 'a vertical arrow with its parent in the same column'],
      [120, 300, -1, 'an arrow leaning 20 across 440 up'],
      [225, 400, -1, 'an arrow leaning 125 across 440 up, as steep as the flagged K to K hop']
    ]) {
      test(`${kind}: ${why} bows ${side < 0 ? 'left' : 'right'}, never below its departure`, () => {
        const { primitive, painted } = draw(item(kind), { lowerX, parentX });
        for (const [where, d] of [['binder', primitive.d], ['painter', painted]]) {
          const route = quadratic(d), points = samples(route);
          assert(points.every(point => point.y <= route.start.y + 1e-9), `${where}: no hook below the departure: ${d}`);
          const beyond = beyondChord(route, side);
          assert(beyond.every(distance => distance >= -1e-9), `${where}: the whole arc lies on the bow side: ${d}`);
          assert(Math.max(...beyond) > 40, `${where}: the arc visibly bows (${Math.max(...beyond).toFixed(1)}): ${d}`);
        }
        assert.equal(primitive.bowSide, side);
        assert.equal(painted, primitive.d, 'the painter and the binder draw the same arc from the same ends');
      });
    }
  }

  test('a shallow trajectory keeps its exact path in the binder and the painter', () => {
    // 200 across and 440 up: the path string the belly law produced before steep arrows bowed.
    const expected = 'M 292.0 546.0 Q 200.0 588.0, 108.0 106.0';
    for (const kind of ['phrasal', 'head']) {
      const { primitive, painted } = draw(item(kind), { lowerX: 300, parentX: 400 });
      assert.equal(primitive.bowSide, undefined);
      assert.equal(primitive.d, expected);
      assert.equal(painted, expected);
    }
  });

  test('the bow fades into the belly law without a jump as an arrow leans further', () => {
    // One tree unit of lean at a time, from fully bowed to the unchanged belly law.
    let previous = null;
    for (let lowerX = 220; lowerX <= 290; lowerX += 1) {
      const { primitive, painted } = draw(item('phrasal'), { lowerX, parentX: 400 });
      assert.equal(painted, primitive.d);
      const route = quadratic(primitive.d);
      if (previous) for (const key of ['start', 'control', 'end']) {
        const moved = Math.hypot(route[key].x - previous[key].x, route[key].y - previous[key].y);
        assert(moved < 12, `${key} jumps ${moved.toFixed(1)} between ${lowerX - 1} and ${lowerX}`);
      }
      previous = route;
    }
  });

  test('a leaning head arrow bows to the side whose arc clears the word under its landing', () => {
    // Opus n3-24-qu-evidential (3:0) at Replay step 35, as the offline desktop
    // layout measures it: the head moves from the word t (tV) to V (Vcx), 187.5
    // right and 569 up. Bowing away from tV's parent V' would carry the arc past
    // the landing and back up through the word t (tI) hanging below it; the left
    // arc clears every label.
    const cells = {
      VP: { x: 783.1, y: 388, width: 53.8, height: 52.5 },
      tI: { x: 1173.5, y: 499, width: 22.9, height: 70 },
      Vbar: { x: 791.3, y: 608, width: 37.4, height: 52.5 },
      tV: { x: 986, y: 939, width: 22.9, height: 70 },
      chaya: { x: 1424.5, y: 939, width: 195.9, height: 70 }
    };
    const points = { tV: { x: 997.5, y: 1015 }, Vcx: { x: 1185, y: 446 } };
    const planItem = { ...item('head'), sourceNodeId: 'tV', targetNodeId: 'Vcx', sourceAttachment: 'terminal' };
    const bound = bindRelationPlanFrame({ frames: [{ items: [planItem] }] }, 0,
      (id, attachment) => attachment === 'parent' ? (id === 'tV' ? { x: 810, y: 660 } : null) : points[id] ?? null,
      { trajectoryLabelBoxes: () => Object.values(cells) });
    const primitive = bound.primitives[0];
    const dom = createSvgDom();
    let painted;
    try {
      const g = select(new dom.Element('g'));
      createTrajectoryDrawing({ ensureTrajectoryRelationLayer: () => g, clearMovedCopyClassForAnchors: () => {},
        trajectoryMarkerIds: { movement: 'arrow', open: 'open', carrier: 'carrier' } })
        .drawTrajectoryPath(primitive, planItem, g.append('g'), null);
      const path = g.select('.babel-trajectory-path').node();
      createTrajectoryRefinements({ g, productionTrajectoryPaths: () => [path],
        measuredTrajectoryTerminalRect: id => id === 'tV' ? { x: 987.5, y: 939, width: 20, height: 70 } : null,
        measuredTrajectoryShellRect: id => id === 'Vcx' ? { x: 1165, y: 390, width: 40, height: 50 } : null
      }).refineTerminalTrajectory.call(path);
      painted = path.getAttribute('d');
    } finally { dom.restore(); }
    const word = cells.tI;
    for (const [where, d] of [['binder', primitive.d], ['painter', painted]]) {
      const through = samples(quadratic(d)).some(({ x, y }) => x >= word.x && x <= word.x + word.width && y >= word.y && y <= word.y + word.height);
      assert(!through, `${where}: the arc passes through t: ${d}`);
    }
    assert.equal(primitive.bowSide, -1, 'it still bows, to the left');
  });
});

/*
 * Minimal laid-out node fixtures. buildMovementArrowsFromLinks consumes
 * d3-hierarchy-shaped nodes; the only surface it needs is __vizId, data,
 * children, x/y, and descendants().
 */
const makeLeaf = (id, data = {}) => {
  const node = { __vizId: id, data: { id, ...data }, children: [], x: 0, y: 0 };
  node.descendants = () => [node];
  return node;
};

const makeNode = (id, data, children) => {
  const node = { __vizId: id, data: { id, ...data }, children, x: 0, y: 0 };
  node.descendants = () => [node, ...children.flatMap((child) => child.descendants())];
  return node;
};

const flatten = (nodes) => nodes.flatMap((node) => node.descendants());

const stepIndexFor = (nodes) => new Map(flatten(nodes).map((node) => [getNodeId(node), 0]));

test('head movement renders terminal-to-terminal, never onto a preterminal shell', () => {
  // t_head_trace is the authored trace preterminal whose display leaf carries
  // t₁; c_head_did is the authored landing preterminal whose display leaf
  // carries the pronounced word.
  const traceLeaf = makeLeaf('t_head_trace::__leaf', { label: 't₁', word: 't₁', silent: true });
  const tracePreterminal = makeNode('t_head_trace', { label: 'T' }, [traceLeaf]);
  const didLeaf = makeLeaf('c_head_did::__leaf', { label: 'did', word: 'did' });
  const didPreterminal = makeNode('c_head_did', { label: 'C' }, [didLeaf]);
  const visibleNodes = flatten([tracePreterminal, didPreterminal]);

  const arrows = buildMovementArrowsFromLinks(
    visibleNodes,
    [{
      relation: 'HeadMove',
      sourceNodeId: 't_head_trace',
      targetNodeId: 'c_head_did',
      renderFamily: 'trajectory',
      trajectoryKind: 'head',
      stepIndex: 0
    }],
    stepIndexFor([tracePreterminal, didPreterminal]),
    [{ operation: 'StageRecord' }]
  );

  assert.equal(arrows.length, 1);
  assert.equal(getNodeId(arrows[0].source), 't_head_trace::__leaf');
  assert.equal(getNodeId(arrows[0].target), 'c_head_did::__leaf');
});

test('phrasal movement with a witness departs from the trace terminal and lands on the phrase shell', () => {
  const witnessLeaf = makeLeaf('d_what_low', { label: 'D', word: 't₁', silent: true });
  const lowerCopy = makeNode('dp_what_low', { label: 'DP', silent: true }, [witnessLeaf]);
  const highLeaf = makeLeaf('d_what_high', { label: 'D', word: 'What' });
  const landing = makeNode('dp_what_high', { label: 'DP' }, [highLeaf]);
  const visibleNodes = flatten([lowerCopy, landing]);

  const arrows = buildMovementArrowsFromLinks(
    visibleNodes,
    [{
      relation: 'AbarMove',
      sourceNodeId: 'dp_what_low',
      targetNodeId: 'dp_what_high',
      witnessNodeId: 'd_what_low',
      renderFamily: 'trajectory',
      trajectoryKind: 'phrasal',
      stepIndex: 0
    }],
    stepIndexFor([lowerCopy, landing]),
    [{ operation: 'StageRecord' }]
  );

  assert.equal(arrows.length, 1);
  assert.equal(getNodeId(arrows[0].source), 'd_what_low', 'departure is the authored trace terminal');
  assert.equal(getNodeId(arrows[0].target), 'dp_what_high', 'landing is the authored phrase shell');
});

test('a phrasal link with a missing witness fails closed and substitutes nothing', () => {
  const witnessLeaf = makeLeaf('d_gap_low', { label: 'D', word: 't₁', silent: true });
  const lowerCopy = makeNode('dp_gap_low', { label: 'DP', silent: true }, [witnessLeaf]);
  const highLeaf = makeLeaf('d_gap_high', { label: 'D', word: 'What' });
  const landing = makeNode('dp_gap_high', { label: 'DP' }, [highLeaf]);
  const visibleNodes = flatten([lowerCopy, landing]);
  const steps = [{ operation: 'StageRecord' }];

  // No witness authored at all: the phrasal drawing is refused, not repaired
  // from some other leaf or shell.
  const withoutWitness = buildMovementArrowsFromLinks(
    visibleNodes,
    [{
      relation: 'AbarMove',
      sourceNodeId: 'dp_gap_low',
      targetNodeId: 'dp_gap_high',
      renderFamily: 'trajectory',
      trajectoryKind: 'phrasal',
      stepIndex: 0
    }],
    stepIndexFor([lowerCopy, landing]),
    steps
  );
  assert.deepEqual(withoutWitness, []);

  // A witness authored but unresolvable in the laid-out tree also fails
  // closed rather than being replaced.
  const unresolvableWitness = buildMovementArrowsFromLinks(
    visibleNodes,
    [{
      relation: 'AbarMove',
      sourceNodeId: 'dp_gap_low',
      targetNodeId: 'dp_gap_high',
      witnessNodeId: 'd_witness_that_never_existed',
      renderFamily: 'trajectory',
      trajectoryKind: 'phrasal',
      stepIndex: 0
    }],
    stepIndexFor([lowerCopy, landing]),
    steps
  );
  assert.deepEqual(unresolvableWitness, []);
});

test('movement classification is exact folded identity, never substring matching', () => {
  assert.ok(isMovementIdentity('AbarMove'));
  assert.ok(isMovementIdentity('abar move'));
  assert.ok(isMovementIdentity('wh-movement'));
  assert.ok(isMovementIdentity('RollUpMovement'));
  // Names that only *contain* movement-flavored substrings never classify.
  assert.equal(isMovementIdentity('CliticCluster'), false);
  assert.equal(isMovementIdentity('AffixRealization'), false);
  assert.equal(isMovementIdentity('FocusShift'), false);
  assert.equal(isMovementIdentity('Topicalization'), false);
  assert.equal(isMovementIdentity('RaisedEyebrow'), false);
  // The set itself contains folded keys only.
  MOVEMENT_OPERATION_IDENTITIES.forEach((key) => {
    assert.match(key, /^[a-z]+$/);
  });
});

test('authored relations use exact registry dispatch, not Replay operation names', () => {
  assert.equal(isRegisteredTrajectoryRelation('AbarMove'), true);
  assert.equal(isRegisteredTrajectoryRelation('wh-movement'), true);
  assert.equal(isRegisteredTrajectoryRelation('abar move'), false);
  assert.equal(isRegisteredTrajectoryRelation('Move'), false);
  assert.equal(isRegisteredTrajectoryRelation('made-up-movement'), false);
});

test('Replay relation links share production endpoint roles and keep unknown Move neutral', () => {
  const forest = [{
    id: 'cp_exact',
    label: 'CP',
    children: [
      { id: 'dp_high_exact', label: 'DP', children: [{ id: 'd_high_exact', label: 'D', word: 'what' }] },
      {
        id: 'vp_exact',
        label: 'VP',
        children: [{
          id: 'dp_low_exact',
          label: 'DP',
          silent: true,
          children: [{ id: 'trace_exact', label: 'D', word: 't', silent: true }]
        }]
      }
    ]
  }];
  const stage = {
    statement: 'The relation is represented.',
    stageRecord: 'The current tree contains the exact authored witnesses.',
    relations: [
      {
        relation: 'AbarMove',
        anchors: {
          'landing-site': 'dp_high_exact',
          'lower-occurrence': 'dp_low_exact',
          traceWitness: 'trace_exact'
        }
      },
      {
        relation: 'Move',
        anchors: {
          source: 'dp_low_exact',
          target: 'dp_high_exact',
          traceWitness: 'trace_exact'
        }
      }
    ],
    workspaceForest: forest
  };
  const frames = adaptDerivationStagesForReplay([stage]);
  const replayPlan = buildDerivationReplayPlan({ derivationStages: [stage] });
  const links = buildAuthoredRelationLinksForFrames({
    frames,
    replayPlan,
    activeFrameIndex: 0,
    forest
  }
  );

  assert.equal(links[0].renderFamily, 'trajectory');
  assert.equal(links[0].trajectoryKind, 'phrasal');
  assert.equal(links[0].sourceNodeId, 'dp_low_exact');
  assert.equal(links[0].targetNodeId, 'dp_high_exact');
  assert.equal(links[0].witnessNodeId, 'trace_exact');
  assert.equal(links[1].renderFamily, 'authored-anchor-link');

  const trace = makeLeaf('trace_exact', { label: 't', word: 't', silent: true });
  const low = makeNode('dp_low_exact', { label: 'DP', silent: true }, [trace]);
  const highWord = makeLeaf('d_high_exact', { label: 'D', word: 'what' });
  const high = makeNode('dp_high_exact', { label: 'DP' }, [highWord]);
  const arrows = buildMovementArrowsFromLinks(
    flatten([low, high]),
    [links[1]],
    stepIndexFor([low, high]),
    [{ operation: 'Relation', targetNodeId: '', targetLabel: '', sourceLabels: [] }]
  );
  assert.deepEqual(arrows, [], 'an unregistered authored Move relation must stay neutral');
});
