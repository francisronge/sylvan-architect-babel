import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import * as d3 from 'd3';
import { applyVizIds, getNodeId } from '../replay/displayIdentity.ts';
import { collisionAreas, ForbiddenShifts, minimumClearanceShift } from '../replay/workspaceComponentLifetime.ts';
import { treeInkObstacles } from '../replay/treeInkGeometry.ts';
import { plaqueTreeObstacles } from '../replay/relations/plaquePlacement.ts';
import { cubicIntersectsRect } from '../replay/relations/curveClearance.ts';
import { sampleCubic } from '../replay/relations/markGeometry.ts';
import {
  plaquesOverlap,
  preparePlaqueObstacleIndex,
  translateObstacle,
  prepareImmutableObstacleTranslations
} from '../replay/relations/plaqueObstacleIndex.ts';
import { clearTreeText } from '../replay/treeTextClearance.ts';
import { auditVisualRecord, VIEWPORTS } from './helpers/visualFrames.mjs';

function word(id, x, y = 0) { const n = d3.hierarchy({ id, label: id, word: id }); applyVizIds(n); Object.assign(n, { x, y }); return n; }
const changed = (before, after) => [...after].some(([pair, area]) => area > (before.get(pair) ?? 0) + 1e-6);
for (const direction of [1, -1]) {
    test(`${direction}: unchanged native ink overlap alone cannot request clearance`, () => { const own = [word('source', 0)], other = [word('oldPeer', 20 * direction)]; const a = collisionAreas(own, other), b = collisionAreas(own, other); assert([...a.values()].some(n => n > 0)); assert(!changed(a, b)); });
    test(`${direction}: reducing an old collision cannot hide a new collision with another object`, () => { const own = [word('source', 0)], old = [word('oldPeer', 0), word('newPeer', 500 * direction)], next = [word('oldPeer', 500 * direction), word('newPeer', 180 * direction)]; const a = collisionAreas(own, old), b = collisionAreas(own, next); assert([...b.values()].reduce((x, y) => x + y, 0) < [...a.values()].reduce((x, y) => x + y, 0)); assert(changed(a, b)); assert(b.get(JSON.stringify(['source', 'newPeer'])) > 0); });
    test(`${direction}: native branch collisions belong to the exact current child`, () => { const h = d3.hierarchy({ id: 'parent', label: 'P', children: [{ id: 'child', label: 'child', word: 'child' }] }); applyVizIds(h); Object.assign(h, { x: 500 * direction, y: -250 }); Object.assign(h.children[0], { x: 500 * direction, y: 350 }); const own = [word('source', 0)], a = collisionAreas(own, h.descendants()); h.x = 0; h.children[0].x = 0; const before = h.descendants().map(n => [getNodeId(n), n.x, n.y]); const b = collisionAreas(own, h.descendants()); assert(changed(a, b)); assert(b.get(JSON.stringify(['source', 'child'])) > 0); assert.deepEqual(h.descendants().map(n => [getNodeId(n), n.x, n.y]), before); });
}

// Exhaustive rectangle comparison is the reference for the owner-level pruning.
function exhaustiveAreas(own, other) {
    const ink = nodes => {
        const included = new Set(nodes);
        return nodes.map(node => [getNodeId(node), [
            ...treeInkObstacles([node], undefined, undefined, false),
            ...(included.has(node.parent) ? plaqueTreeObstacles([node.parent, node], undefined, true).filter(rect => rect.curve) : [])
        ]]);
    };
    const result = new Map();
    for (const [aId, left] of ink(own)) for (const [bId, right] of ink(other)) {
        let area = 0;
        for (const a of left) for (const b of right) {
            const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
            const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
            if (width > 0 && height > 0 && (!a.curve || cubicIntersectsRect(a.curve, b, a.curvePadding))
                && (!b.curve || cubicIntersectsRect(b.curve, a, b.curvePadding))) area += width * height;
        }
        if (area) result.set(JSON.stringify([aId, bId]), area);
    }
    return result;
}

for (const direction of [1, -1]) {
    test(`${direction}: owner pruning preserves every exact branch and label collision`, () => {
        const tree = d3.hierarchy({ id: 'root', label: 'CP', children: [
            { id: 'left', label: 'NP', children: [{ id: 'word', label: 'N', word: 'a long source word' }] },
            { id: 'right', label: 'VP', word: 'other' }
        ] });
        applyVizIds(tree);
        tree.descendants().forEach((node, i) => Object.assign(node, { x: direction * [0, -300, 400, -300][i], y: node.depth * 220 }));
        for (const shift of [-1000, -350, -1, 0, 150, 400, 1000]) {
            const own = [word('source', shift * direction, 190), word('high', 400 * direction, -1000), word('low', 0, 1500)];
            assert.deepEqual(collisionAreas(own, tree.descendants()), exhaustiveAreas(own, tree.descendants()));
        }
    });
}

function node(id, x) { const root = d3.hierarchy({ id, label: id }); applyVizIds(root); return Object.assign(root, { x, y: 0 }); }
for (const direction of [1, -1]) {
  test(`${direction}: source clearance measures the same styled label bounds as validation`, () => {
    const a = node('a', 0), b = node('b', 500 * direction), labels = new Map([['a', [{ kind: 'category' }]], ['b', [{ kind: 'category' }]]]);
    const metrics = { treeLabelRuns: labels, measureTreeLabel: () => ({ x: -400, y: -40, width: 800, height: 80 }) };
    assert.equal(collisionAreas([a], [b]).size, 0);
    const measured = collisionAreas([a], [b], undefined, metrics);
    assert(measured.get(JSON.stringify(['a', 'b'])) > 0);
    assert.deepEqual(collisionAreas([a], [b], undefined, metrics), measured, 'unchanged measured ink is not a new collision');
    assert.equal(a.x, 0); assert.equal(b.x, 500 * direction);
  });
  test(`${direction}: unavailable styled bounds preserve the existing footprint`, () => {
    const a = node('a', 0), b = node('b', 30 * direction);
    const metrics = { treeLabelRuns: new Map([['a', [{ kind: 'category' }]]]), measureTreeLabel: () => undefined };
    assert.deepEqual(collisionAreas([a], [b], undefined, metrics), collisionAreas([a], [b]));
  });
}

test('a missing opposing component cannot require native ink measurement', () => {
  const a = node('a', 0);
  const measure = () => { throw Error('No collision pair exists to measure'); };
  assert.equal(collisionAreas([a], [], measure).size, 0);
  assert.equal(collisionAreas([], [a], measure).size, 0);
});

test('clearance preserves connected unions and endpoint ties when zero is uncovered', () => {
  assert.equal(minimumClearanceShift([{ low: -10, high: -1 }, { low: 1, high: 10 }]), undefined);
  assert.equal(minimumClearanceShift([{ low: -10, high: 0 }, { low: 0, high: 10 }]), 11);
  assert.equal(minimumClearanceShift([{ low: -10, high: 0 }]), undefined);
  assert.equal(minimumClearanceShift([{ low: 0, high: 10 }]), undefined);
  assert.equal(minimumClearanceShift([{ low: -10, high: 1 }, { low: 1, high: 2 }]), 3);
  assert.equal(minimumClearanceShift([{ low: -Infinity, high: -1 }, { low: 1, high: Infinity }]), undefined);
});

test('lazily collected forbidden shifts give the shift of every interval, built or not', () => {
  let seed = 4111;
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2**32);
  // Coarse rows and columns so boxes touch exactly, plus fractional strays.
  const ink = (count, x) => Array.from({ length: count }, () => ({ x: x + Math.floor(random() * 12) * 10 + (random() < 0.2 ? random() : 0),
    y: Math.floor(random() * 8) * 20, width: Math.floor(random() * 4) * 10, height: Math.floor(random() * 3) * 20 }));
  const exhaustive = pairs => {
    const intervals = [];
    for (const [own, other] of pairs) for (const a of own) for (const b of other)
      if (!(a.y + a.height <= b.y || a.y >= b.y + b.height) && !(Math.min(a.y + a.height, b.y + b.height) <= Math.max(a.y, b.y)))
        intervals.push({ low: b.x - a.x - a.width, high: b.x + b.width - a.x });
    return minimumClearanceShift(intervals);
  };
  let shifted = 0, clear = 0;
  for (let trial = 0; trial < 300; trial++) {
    const pairs = Array.from({ length: 1 + (trial % 3) }, () => [ink(12, 0), ink(16, Math.floor(random() * 5) * 40)]);
    const shifts = new ForbiddenShifts();
    for (const [own, other] of pairs) shifts.add(own, other);
    const expected = exhaustive(pairs);
    assert.equal(shifts.minimum(), expected);
    assert.equal(shifts.minimum(), expected, 'a repeated request returns the same shift');
    if (expected === undefined) clear++; else shifted++;
  }
  assert.ok(shifted > 20 && clear > 20, `${shifted} shifted, ${clear} clear`);
});

test('a long diagonal connector does not occupy the empty corners of its sample rectangles', () => {
  const curve = { source: { x: 0, y: 0 }, control1: { x: 1000, y: 1000 },
    control2: { x: 2000, y: 2000 }, target: { x: 3000, y: 3000 } };
  const clear = { x: 65, y: 20, width: 10, height: 10 };
  const blocked = { x: 45, y: 45, width: 10, height: 10 };
  assert.equal(cubicIntersectsRect(curve, clear, 6), false);
  assert.equal(cubicIntersectsRect(curve, blocked, 6), true);
  assert.equal(preparePlaqueObstacleIndex([clear]).some({ x: 0, y: 0, width: 3000, height: 3000 },
    rect => cubicIntersectsRect(curve, rect, 6)), false);
  assert.equal(preparePlaqueObstacleIndex([clear, blocked]).some({ x: 0, y: 0, width: 3000, height: 3000 },
    rect => cubicIntersectsRect(curve, rect, 6)), true);
});

test('curve clearance catches the bowed middle, tangent contact, and the stroke margin', () => {
  const curve = { source: { x: 0, y: 0 }, control1: { x: 0, y: 100 },
    control2: { x: 100, y: 100 }, target: { x: 100, y: 0 } };
  assert.equal(cubicIntersectsRect(curve, { x: 49, y: 74, width: 2, height: 2 }, 0), true);
  assert.equal(cubicIntersectsRect(curve, { x: 49, y: 75, width: 2, height: 2 }, 0), true);
  assert.equal(cubicIntersectsRect(curve, { x: 49, y: 78, width: 2, height: 2 }, 4), true);
  assert.equal(cubicIntersectsRect(curve, { x: 49, y: 78, width: 2, height: 2 }, 2), false);
  assert.equal(cubicIntersectsRect(curve, { x: 45, y: 0, width: 10, height: 10 }, 0), false);
});

test('placing a plaque beside a reserved arrow uses the same ink clearance as placing the arrow beside the plaque', () => {
  const curve = { source: { x: 0, y: 0 }, control1: { x: 100, y: 100 },
    control2: { x: 200, y: 200 }, target: { x: 300, y: 300 } };
  const obstacle = { x: -8, y: -8, width: 316, height: 316, curve, curvePadding: 8 };
  const clear = { x: 160, y: 40, width: 40, height: 40 }, blocked = { x: 140, y: 140, width: 40, height: 40 };
  assert(!plaquesOverlap(clear, obstacle));
  assert(plaquesOverlap(blocked, obstacle));
  assert.equal(preparePlaqueObstacleIndex([obstacle]).overlaps(clear), false);
  const shifted = translateObstacle(obstacle, 2000, -700);
  assert(!plaquesOverlap(translateObstacle(clear, 2000, -700), shifted));
  assert(plaquesOverlap(translateObstacle(blocked, 2000, -700), shifted));
  assert.deepEqual(obstacle.curve, curve, 'projecting a future frame cannot mutate the original curve');
});

test('stationary obstacle reuse preserves signed zero and every original curve addition', () => {
  const points = [{ x: 1e30, y: -1e30 }, { x: -0, y: 0 }, { x: 0.125, y: -400.5 }, { x: 123, y: 456 }];
  const curve = { source: points[0], control1: points[1], control2: points[2], target: points[3] };
  const box = { x: 1e30, y: -0, width: 120, height: 300, curve, curvePadding: 8 };
  const original = structuredClone(box);
  for (const [dx, dy] of [[0, 0], [-0, -0], [1, 1], [0.125, -400.5], [1e30, -1e30]]) {
    const point = p => ({ x: p.x + dx, y: p.y + dy });
    const expected = { ...box, x: box.x + dx, y: box.y + dy,
      curve: { source: point(curve.source), control1: point(curve.control1),
        control2: point(curve.control2), target: point(curve.target) } };
    assert.deepEqual(translateObstacle(box, dx, dy), expected);
  }
  assert.deepEqual(box, original);
  const stationary = { x: 10, y: 20, width: 30, height: 40 };
  assert.equal(translateObstacle(stationary, 0, 0), stationary);
  assert.notEqual(translateObstacle(box, 0, 0), box, 'adding positive zero must still change the negative-zero coordinates');
});

test('scene translation reuse keeps offset signs, metadata and schedule ownership separate', () => {
  const curve = { source: { x: -0, y: -0 }, control1: { x: 10, y: 20 },
    control2: { x: 30, y: 40 }, target: { x: 50, y: 60 } };
  const scene = [{ x: -0, y: -0, width: 70, height: 80, curve, curvePadding: 6, owner: 'source' }];
  const translate = prepareImmutableObstacleTranslations();
  for (const [dx, dy] of [[0, 0], [-0, -0], [12.5, -9.125], [NaN, Infinity]]) {
    const actual = translate(scene, dx, dy);
    assert.deepEqual(actual, scene.map(box => translateObstacle(box, dx, dy)));
    assert.equal(translate(scene, dx, dy), actual);
  }
  assert.notEqual(translate(scene, 0, 0), translate(scene, -0, -0));
  assert(Object.is(translate(scene, 0, 0)[0].x, 0));
  assert(Object.is(translate(scene, -0, -0)[0].x, -0));
  const independent = scene.map(box => ({ ...box, owner: 'independent' }));
  assert.equal(translate(independent, 0, 0)[0].owner, 'independent');
  scene[0].width = 200;
  assert.equal(prepareImmutableObstacleTranslations()(scene, 0, 0)[0].width, 200,
    'a later schedule cannot reuse a stale translated array');
});

test('cubic sampling retains exact coordinates at every collision-planning resolution', () => {
  const curves = [
    [{ x: -123.5, y: 987.25 }, { x: 1e5, y: -230.75 }, { x: -47.625, y: 5000 }, { x: 641.25, y: 9.5 }],
    [{ x: 0, y: 0 }, { x: 0, y: 100 }, { x: 100, y: 100 }, { x: 100, y: 0 }]
  ];
  for (const [from, c1, c2, to] of curves) for (const samples of [0, 1, 16, 32, 64, 3.5, -1, NaN]) {
    const expected = Array.from({ length: samples + 1 }, (_, index) => {
      const t = index / samples, u = 1 - t;
      return {
        x: u * u * u * from.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * to.x,
        y: u * u * u * from.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * to.y
      };
    });
    assert.deepEqual(sampleCubic(from, c1, c2, to, samples), expected);
  }
  assert.throws(() => sampleCubic(...curves[0], Infinity), RangeError);
});

test('subdivision preserves endpoint, interior and padded contact over different coordinate scales', () => {
  for (const scale of [0.125, 1, 1024, 1e6]) for (const offset of [-1e9, -15.75, 0, 1e9]) {
    const point = (x, y) => ({ x: offset + x * scale, y: offset + y * scale });
    const curve = { source: point(0, 0), control1: point(0, 100),
      control2: point(100, 100), target: point(100, 0) };
    const rect = (x, y, width, height) => ({ ...point(x, y), width: width * scale, height: height * scale });
    assert.equal(cubicIntersectsRect(curve, rect(0, 0, 0, 0), 0), true);
    assert.equal(cubicIntersectsRect(curve, rect(100, 0, 0, 0), 0), true);
    assert.equal(cubicIntersectsRect(curve, rect(50, 75, 0, 0), 0), true);
    assert.equal(cubicIntersectsRect(curve, rect(49, 78, 2, 2), 4 * scale), true);
    assert.equal(cubicIntersectsRect(curve, rect(49, 78, 2, 2), 2 * scale), false);
    assert.equal(cubicIntersectsRect(curve, rect(40, 0, 20, 10), 0), false);
  }
});

describe('Tree text clearance', () => {
  const leaf = (id, label, word) => ({ id, label, word, children: [] });
  const node = (id, label, ...children) => ({ id, label, children });
  const clause = () => node('ip', 'IP', node('np', 'NP', leaf('pronoun', 'N⁰[pronoun]', '佢')),
    node('vp', 'VP', leaf('verb', 'V⁰', '食')));
  const stage = (statement, forest) => ({ statement, stageRecord: statement, relations: [], workspaceForest: [forest] });

  // Reduced from GPT-6.1 Sol's Cantonese analysis of "佢食咗飯未呀？" (qualification
  // run n3-04-yue-sfp): two head-final C heads stand on the right edge. The lower
  // head's label wraps onto three lines and grows up into the row of the higher
  // head's word, whose fork D3 placed only by its own row.
  const stackedHeadFinalHeads = {
    sentence: '佢食未呀？', inputTokens: ['佢', '食', '未', '呀'],
    derivationStages: [
      stage('Build the clause.', clause()),
      stage('Complete the clause with interrogative 未 and discourse-final 呀.',
        node('cp_discourse', 'CP[discourse]', node('cbar_discourse', 'C′[discourse]',
          node('cp_question', 'CP[interrogative]', node('cbar_question', 'C′[interrogative]', clause(),
            leaf('c_question', 'C⁰[polar question, not-yet alternative]', '未'))),
          leaf('c_discourse', 'C⁰[discourse particle]', '呀'))))
    ]
  };

  test('a wrapped label below a word on the row above keeps clear of it in every frame and the Canopy', () => {
    const { findings } = auditVisualRecord('stacked-head-final-heads', stackedHeadFinalHeads, { viewports: VIEWPORTS });
    const overlaps = findings.filter(finding => finding.rule === 'glyph-overlap');
    assert.deepEqual(overlaps.map(finding => `${finding.frame}@${finding.viewport}: ${finding.detail}`), []);
    // Widening a fork keeps rows, sister order and centring.
    assert.deepEqual(findings.filter(finding => ['branch-geometry', 'parent-centring'].includes(finding.rule)), []);
  });

  // A fork's left daughter carries a deep word; its right daughter's text sits a
  // row lower and further left than D3's own-row spacing can see.
  const tree = () => {
    const root = d3.hierarchy(node('root', 'R', node('left', 'L', leaf('word', 'W', 'w')), node('right', 'Q',
      node('rightInner', 'Q2', leaf('low', 'X', 'x')))));
    const points = { root: [0, 0], left: [-100, 100], word: [-100, 200], right: [100, 100], rightInner: [100, 200], low: [100, 300] };
    root.each(item => { [item.x, item.y] = points[item.data.id]; });
    return root;
  };
  const boxes = { word: [{ x: -30, y: 60, width: 60, height: 40, halo: 4 }], low: [{ x: -200, y: -50, width: 400, height: 40, halo: 5 }] };

  test('clearTreeText widens only the fork where the colliding paths divide, keeping rows and centring', () => {
    const root = tree(), before = new Map(root.descendants().map(item => [item.data.id, [item.x, item.y]]));
    const widenings = clearTreeText(root, () => true, item => boxes[item.data.id] ?? []);
    assert.equal(widenings, 1);
    const at = new Map(root.descendants().map(item => [item.data.id, item]));
    // The word ends at -70 with its outline at -66; the label starts at -100, less its outline at -105, so it moves 47 right.
    assert.equal(at.get('low').x - before.get('low')[0], 47);
    assert.equal(at.get('left').x, before.get('left')[0]);
    assert.equal(at.get('word').x, before.get('word')[0]);
    for (const item of root.descendants()) {
      assert.equal(item.y, before.get(item.data.id)[1]);
      if (item.children) assert.equal(item.x, (item.children[0].x + item.children.at(-1).x) / 2);
    }
    // Text that already clears, or grazes by less than an outline, is left alone.
    const clear = tree();
    assert.equal(clearTreeText(clear, () => true, item => item.data.id === 'low' ? [{ ...boxes.low[0], x: 0 }] : boxes[item.data.id] ?? []), 0);
    const grazing = tree();
    assert.equal(clearTreeText(grazing, () => true, item => item.data.id === 'low' ? [{ ...boxes.low[0], y: -5 }] : boxes[item.data.id] ?? []), 0);
  });

  // Reduced from Claude Opus 5.5's analysis of "The prize was given to the young
  // scientist whose research on climate change had been ignored for a decade."
  // (qualification run n4-05-en-passive-ditransitive-long). The raised phrase's
  // silent lower copy shows its whole word between "ignored" and "for" on one
  // row, where D3's fixed pitch leaves too little room; the stage contours then
  // capped the widened gap back to that pitch.
  const phrase = () => ({ ...node('dp_whose', 'D', leaf('d_whose', 'D', 'whose'), node('np_research', 'N', leaf('n_research', 'N', 'research'),
    node('pp_on', 'P', leaf('p_on', 'P', 'on'), node('n_compound', 'N', leaf('n_climate', 'N', 'climate'), leaf('n_change', 'N', 'change'))))),
  lineageId: 'whose' });
  const relativeClause = object => node('tbar', 'T', { ...leaf('t', 'T'), silent: true }, node('perfp', 'Perf', leaf('perf', 'Perf', 'had'),
    node('vp_adj', 'V', node('vp', 'V', leaf('v', 'V', 'ignored'), object), node('pp_for', 'P', leaf('p_for', 'P', 'for'), leaf('dp_decade', 'D', 'a decade')))));
  const longLowerCopy = {
    sentence: 'whose research on climate change had ignored for a decade',
    derivationStages: [
      stage('The clause is built around its object.', relativeClause(phrase())),
      { ...stage('The object raises to the subject position.', node('tp', 'T', phrase(),
        relativeClause({ ...leaf('copy', 'D', 'whose research on climate change'), lineageId: 'whose', silent: true }))),
      relations: [{ relation: 'internalMerge', anchors: { mover: 'dp_whose', lowerCopy: 'copy', landingSite: 'tp' } }] }
    ]
  };

  test('a long word keeps clear of its neighbours on its own row in every frame and the Canopy', () => {
    const { findings } = auditVisualRecord('long-lower-copy', longLowerCopy, { viewports: VIEWPORTS });
    assert.deepEqual(findings.filter(finding => finding.rule === 'glyph-overlap')
      .map(finding => `${finding.frame}@${finding.viewport}: ${finding.detail}`), []);
    assert.deepEqual(findings.filter(finding => ['branch-geometry', 'parent-centring'].includes(finding.rule)), []);
  });
});
