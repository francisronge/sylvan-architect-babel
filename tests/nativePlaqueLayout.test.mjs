import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import {
  dependentCaseStatePlaques,
  featureSharingPlaqueRect,
  idiomDomainBracketPath
} from '../replay/relations/markGeometry.ts';
import {
  nativeRelationPlaqueRects,
  plaquesOverlap,
  projectPlaqueLayout,
  beyondNearbyReach,
  plaqueAnchorPoint
} from '../replay/relations/plaquePlacement.ts';
import {
  buildStageCameraBounds,
  measureStagePlaqueSpace,
  buildReplayPlaqueSchedule,
  buildStageLayoutGroups,
  selectReplayPlaqueLayout
} from '../replay/stageCamera.ts';
import { buildReplayPlayback } from '../replay/replaySnapshot.ts';
import { prepareSharedFeatureTextLayout } from '../replay/relations/plaqueTextLayout.ts';
import { assertSpells } from './helpers/spelledLines.mjs';
import * as d3 from 'd3';
import { applyVizIds, getNodeId } from '../replay/displayIdentity.ts';
import { nativePlaqueObstacles, nativePlaqueFootprints } from '../replay/relations/nativePlaqueSpace.ts';
import { PLAQUE_FIT_MARGIN } from '../replay/rendererMetrics.ts';
import { detachedPlaqueOrigin } from '../components/detachedPlaquePlacement.ts';
import { createBindingRefinements } from '../components/renderer/bindingRefinements.ts';
import { predicationPaths } from '../replay/relations/predicationGeometry.ts';
import { predicationPlaqueObstacles } from '../replay/relations/predicationPlaqueSpace.ts';
import { prepareReplay } from '../replay/prepareReplay.ts';
import { createSvgDom, select } from './helpers/svgDom.mjs';
import { fixtureRecord } from './helpers/replayInvariantCorpus.mjs';
import { layoutMeasuredScenes, prepareVisualRecord, TEXT_METRICS } from './helpers/visualFrames.mjs';

const probe = { x: 100, y: 200, width: 80, height: 60 };
const goal = { x: 500, y: 200, width: 80, height: 60 };
const ref = { stageIndex: 0, relationIndex: 0, relation: 'Fixture', anchors: {} };
const items = [
  { kind: 'undirected-link', linkStyle: 'feature-sharing', pairs: [{ fromNodeId: 'a', toNodeId: 'b' }], relationRef: ref },
  { kind: 'directed-path', pathStyle: 'dependent-case', fromNodeId: 'a', toNodeId: 'b',
    label: 'unvalued', secondaryLabel: 'accusative', dependentCaseStep: '1', relationRef: ref }
];

test('native boxes preserve the Orchard dimensions and short connector gaps', () => {
  assert.deepEqual(featureSharingPlaqueRect([probe, goal]), { x: 216, y: 426, width: 248, height: 92 });
  const step1 = dependentCaseStatePlaques(probe, goal, 'u', 'acc', '1', true);
  assert.equal(step1.probe.y, 306);
  assert.equal(step1.goal.y - step1.probe.y, 96);
  assert.equal(step1.probe.height, 68);
  const step2 = dependentCaseStatePlaques(probe, goal, 'u', 'acc', '2', true);
  assert.equal(step2.goal.y + 34 - (step2.probe.y + 68), 72);
  const reversed = dependentCaseStatePlaques(goal, probe, 'acc', 'u', '2', false);
  assert.deepEqual(reversed, { probe: step2.goal, goal: step2.probe });
});

test('stage reservations include both boxes of a compound and require its witnesses', () => {
  const rectFor = id => id === 'a' ? probe : id === 'b' ? goal : null;
  const boxes = nativeRelationPlaqueRects(items, rectFor);
  assert.equal(boxes.length, 3);
  assert.deepEqual(boxes[0], featureSharingPlaqueRect([probe, goal]));
  assert.deepEqual(boxes.slice(1), Object.values(dependentCaseStatePlaques(probe, goal, 'unvalued', 'accusative', '1', true)));
  assert.deepEqual(nativeRelationPlaqueRects(items, () => null), []);
  assert.deepEqual(nativeRelationPlaqueRects(items, id => id === 'a' ? probe : null), []);
});

test('shared feature boxes fit typed values and reserve their wrapped height', () => {
  for (const label of ['number: plural', 'gender: feminine; number: plural; person: third', '値: 複数形の名詞と形容詞の一致']) {
    const measure = text => ({ width: [...text].length * 24, ascent: 25, descent: 7 });
    const layout = prepareSharedFeatureTextLayout(label, measure);
    const box = featureSharingPlaqueRect([probe, goal], label, measure);
    assert.equal(box.width, layout.width); assert.equal(box.height, layout.height);
    assert.equal(box.x + box.width / 2, 340);
    assertSpells(layout.row.lines.map(line => line.text), `[${label}]`);
    for (const line of layout.row.lines) {
      assert(line.x + line.width <= box.width - 18);
      assert(line.y + line.descent <= box.height - 14);
    }
    const reserved = nativeRelationPlaqueRects([{ ...items[0], label }], id => id === 'a' ? probe : goal, measure);
    assert.deepEqual(reserved, [box]);
  }
  assert.deepEqual(featureSharingPlaqueRect([probe, goal], 'φ: uφ'), { x: 216, y: 426, width: 248, height: 92 });
});

for (const item of items) test(`${item.linkStyle || item.pathStyle}: native plaque space is reserved before reveal`, () => {
  const tree = { id: 'root', label: 'XP', children: [
    { id: 'a', label: 'A', word: 'one', children: [] },
    { id: 'b', label: 'B', word: 'two', children: [] }
  ] };
  const stage = { statement: 'Test', stageRecord: 'Test', workspaceForest: [tree], relations: [] };
  const steps = buildReplayPlayback({ sentence: 'one two', analyses: [{ tree, derivationStages: [stage] }] }).steps;
  const input = { steps, stageIndex: 0, completedCanvas: steps.at(-1).replayCanvasData,
    plan: { frames: [{ items: [item] }] }, width: 800, height: 700, includeOverlays: false };
  const bare = buildStageCameraBounds({ ...input, includePlaques: false });
  const reserved = buildStageCameraBounds({ ...input, includePlaques: true });
  assert(reserved.maxY > bare.maxY, 'native plaque height must contribute to the full stage fit');
  assert.deepEqual(buildStageCameraBounds({ ...input, includePlaques: true, steps: [...steps].reverse() }), reserved);
});

test('native plaques grow to contain lines that hanging punctuation extends', async () => {
  const { prepareCasePlaqueRows } = await import('../replay/relations/plaqueTextLayout.ts');
  for (const label of ['[phi: third-person-singular]', 'phi: third-person-singular']) {
    const layout = prepareSharedFeatureTextLayout(label);
    for (const line of layout.row.lines) assert(line.x + line.width <= layout.width - 18, `${label}: ${line.text}`);
    assert.deepEqual(featureSharingPlaqueRect([probe, goal], label).width, layout.width);
  }
  const caseWidth = value => [...value].reduce((width, char) => width
    + (/[^\u0000-ɏ̀-ͯ]/u.test(char) ? 30 : 18) + 0.6, 0);
  const rows = prepareCasePlaqueRows([{ label: 'case', value: 'nominative-accusative-ergative-absolutive.,;:!?' }]);
  for (const line of rows.rows[0].lines) assert(22 + caseWidth(line) <= rows.width - 22, line);
});

test('fixed dependent-case plaques reserve independent label variants that reverse their vertical order', () => {
  for (const direction of [1, -1]) {
    const root = d3.hierarchy({ id: 'root', label: 'XP', children: ['probe', 'goal'].map(id => ({ id, label: 'NP',
      children: [{ id: `${id}-word`, label: 'N', word: id }] })) });
    applyVizIds(root);
    const nodes = root.descendants();
    nodes.forEach(node => {
      node.x = (node.data.id.startsWith('probe') ? 100 : node.data.id.startsWith('goal') ? 600 : 350) * direction;
      node.y = node.parent?.parent ? 350 : node.parent ? 150 : 0;
    });
    const labels = new Map(['probe', 'goal'].map(id => [id,
      [0, 1].map(variant => ({ kind: 'category', text: `${id}:${variant}`, indices: [] }))]));
    for (const id of ['probe-word', 'goal-word']) labels.set(id, [{ kind: 'terminal', text: id, indices: [] }]);
    const measure = run => run.kind === 'terminal' ? { x: -30, y: 90, width: 60, height: 60 }
      : { x: -20, y: (run.text.startsWith('probe') ? -40 : -41) + Number(run.text.split(':')[1]) * 2,
          width: 40, height: 30 };
    const item = { kind: 'directed-path', pathStyle: 'dependent-case', fromNodeId: 'probe', toNodeId: 'goal',
      label: 'probe', secondaryLabel: 'goal', dependentCaseStep: '2' };
    const obstacles = nativePlaqueObstacles([item], nodes, { labels, measureTreeLabel: measure });
    for (const probeVariant of [0, 1]) for (const goalVariant of [0, 1]) {
      const rectFor = (id, terminal) => {
        const node = nodes.find(node => node.data.id === `${id}${terminal ? '-word' : ''}`);
        const box = measure(labels.get(node.data.id)[terminal ? 0 : id === 'probe' ? probeVariant : goalVariant]);
        return { ...box, x: node.x + box.x, y: node.y + box.y };
      };
      for (const box of nativeRelationPlaqueRects([item], rectFor)) assert(obstacles.some(outer =>
        box.x >= outer.x && box.y >= outer.y && box.x + box.width <= outer.x + outer.width
          && box.y + box.height <= outer.y + outer.height),
      'every actually painted state fits its reserved footprint, including mixed metric corners');
    }
    assert.deepEqual(nativePlaqueObstacles([{ kind: 'undirected-link', linkStyle: 'unknown', pairs: [] }], nodes), [],
      'unknown marks cannot gain invented native plaque geometry');
  }
});

describe('Camera fit', () => {
  const tree = { id: 'root', label: 'XP', children: ['probe', 'goal'].map(id => ({ id, label: 'NP',
    children: [{ id: `${id}Word`, label: 'N', word: id }] })) };
  const stage = { statement: 'Test', stageRecord: 'Test', workspaceForest: [tree], relations: [] };
  const steps = buildReplayPlayback({ sentence: 'probe goal', analyses: [{ tree, derivationStages: [stage] }] }).steps;
  // The painted words sit far below the nominal word box the camera used to assume.
  const runs = new Map([
    ...[['root', 'XP'], ['probe', 'NP'], ['goal', 'NP'], ['probeWord', 'N'], ['goalWord', 'N']].map(([id, label]) =>
      [id, [{ kind: 'category', text: label, lines: [label], indices: [] }]]),
    ...['probe', 'goal'].map(word => [`${word}Word::__leaf`, [{ kind: 'terminal', text: word, indices: [] }]])]);
  const treeLabelRuns = new Map(steps.flatMap(step => step.replayCanvasData ? [[step.replayCanvasData, runs]] : []));
  const measureTreeLabel = run => run.kind === 'terminal'
    ? { x: -190, y: 240, width: 380, height: 150 } : { x: -40, y: -60, width: 80, height: 62 };
  const items = [
    { kind: 'undirected-link', linkStyle: 'feature-sharing', pairs: [{ fromNodeId: 'probe', toNodeId: 'goal' }], relationRef: ref },
    { kind: 'directed-path', pathStyle: 'dependent-case', fromNodeId: 'probe', toNodeId: 'goal',
      label: 'unvalued', secondaryLabel: 'accusative', dependentCaseStep: '2', relationRef: ref }
  ];

  for (const item of items) test(`${item.linkStyle ?? item.pathStyle}: the stage camera fits the measured native plaque footprint`, () => {
    const input = { steps, stageIndex: 0, completedCanvas: steps.at(-1).replayCanvasData, plan: { frames: [{ items: [item] }] },
      width: 800, height: 700, includeOverlays: false, treeLabelRuns, measureTreeLabel };
    const bare = buildStageCameraBounds({ ...input, includePlaques: false });
    const fitted = buildStageCameraBounds({ ...input, includePlaques: true });
    // Allocation reserves each plaque from its anchors' measured labels.
    const nodes = measureStagePlaqueSpace(input).nodes, at = id => nodes.find(node => node.data.id === id);
    const measured = (id, kind) => {
      const node = at(id), box = measureTreeLabel({ kind });
      return { x: node.x + box.x, y: node.y + box.y, width: box.width, height: box.height };
    };
    const painted = item.kind === 'undirected-link'
      ? [featureSharingPlaqueRect([measured('probeWord::__leaf', 'terminal'), measured('goalWord::__leaf', 'terminal')])]
      : Object.values(dependentCaseStatePlaques(measured('probeWord::__leaf', 'terminal'), measured('goalWord::__leaf', 'terminal'),
        item.label, item.secondaryLabel, '2', measured('probe', 'category').y <= measured('goal', 'category').y));
    const footprints = nativePlaqueFootprints([item], nodes, { labels: runs, measureTreeLabel });
    assert.equal(footprints.length, painted.length);
    for (const [index, box] of painted.entries()) {
      assert.deepEqual(footprints[index], box, 'the reserved footprint is the painted plaque');
      assert(box.y + box.height > bare.maxY, 'the plaque reaches below the syntax');
    }
    assert.equal(fitted.maxY, Math.max(...painted.map(box => box.y + box.height)) + PLAQUE_FIT_MARGIN,
      'the camera reserves the measured plaque, not one below an estimated word');
  });
});

const clear = (a, b, gap) => a.x + a.width + gap <= b.x || a.x >= b.x + b.width + gap
  || a.y + a.height + gap <= b.y || a.y >= b.y + b.height + gap;
const phone = { left: 12, right: 378, top: 88, bottom: 542 };
const tree = { x: 100, y: 230, width: 230, height: 186 };

for (const [width, height] of [[300, 112], [290, 66], [150, 84]]) {
  test(`${width} by ${height}: a detached panel clears the tree and both phone controls`, () => {
    const preferred = { x: phone.right - width, y: 310, width, height };
    assert(!clear(preferred, tree, 12), 'the old clamped position covers the tree');
    const original = structuredClone({ preferred, phone, tree });
    const result = detachedPlaqueOrigin(preferred, phone, [tree], 12);
    assert(result);const actual = { ...preferred, ...result };
    assert(clear(actual, tree, 12));
    assert(actual.x >= phone.left && actual.x + width <= phone.right);
    assert(actual.y >= phone.top && actual.y + height <= phone.bottom);
    assert.deepEqual({ preferred, phone, tree }, original);
  });
}

test('a clear desktop placement is exactly preserved', () => {
  const preferred = { x: 1210, y: 310, width: 300, height: 112 };
  assert.deepEqual(detachedPlaqueOrigin(preferred, { left: 28, top: 90, right: 1572, bottom: 790 },
    [{ x: 420, y: 150, width: 750, height: 550 }], 12), { x: 1210, y: 310 });
});

test('all obstacles constrain placement, including an already placed panel', () => {
  const obstacles = [tree, { x: 12, y: 428, width: 366, height: 114 }];
  const panel = { x: 78, y: 310, width: 300, height: 112 };
  const result = detachedPlaqueOrigin(panel, phone, obstacles, 12);assert(result);
  assert(obstacles.every(rect => clear({ ...panel, ...result }, rect, 12)));
  assert(result.y < tree.y);
});

test('an infeasible viewport reports no position without hiding or shrinking content', () => {
  assert.equal(detachedPlaqueOrigin({ x: 20, y: 20, width: 100, height: 100 },
    { left: 0, top: 0, right: 90, bottom: 90 }, [], 12), null);
  assert.equal(detachedPlaqueOrigin({ x: 0, y: 0, width: 300, height: 112 }, phone,
    [{ x: 0, y: 0, width: 400, height: 600 }], 12), null);
});

test('placement commutes with a common camera scale and translation', () => {
  const panel = { x: 78, y: 310, width: 300, height: 112 };
  const result = detachedPlaqueOrigin(panel, phone, [tree], 12);assert(result);
  for (const scale of [0.25, 2, 4]) {
    const rect = r => ({ x: r.x * scale + 32, y: r.y * scale - 16, width: r.width * scale, height: r.height * scale });
    const viewport = { left: phone.left * scale + 32, right: phone.right * scale + 32,
      top: phone.top * scale - 16, bottom: phone.bottom * scale - 16 };
    assert.deepEqual(detachedPlaqueOrigin(rect(panel), viewport, [rect(tree)], 12 * scale),
      { x: result.x * scale + 32, y: result.y * scale - 16 });
  }
});

const domain = { x: 40, y: 100, width: 460, height: 600 };

test('the desktop idiom bracket retains its accepted gutter, cap, and vertical margins', () => {
  const accepted = 'M 724.0 20.0 H 820.0 V 780.0 H 724.0';
  assert.equal(idiomDomainBracketPath(domain), accepted);
  assert.equal(idiomDomainBracketPath(domain, 820), accepted);
  assert.equal(idiomDomainBracketPath(domain, 1400), accepted);
});

test('a narrow fitted viewport keeps the whole bracket visible without changing its domain', () => {
  const before = structuredClone(domain);
  assert.equal(idiomDomainBracketPath(domain, 630), 'M 534.0 20.0 H 630.0 V 780.0 H 534.0');
  assert.deepEqual(domain, before);

  const fittedScale = 0.4577669902912621;
  const fittedPan = 83.13592233009709;
  const viewportRight = (390 - 12 - fittedPan) / fittedScale;
  const path = idiomDomainBracketPath({ x: 0, y: 141.8, width: 512.9, height: 566.3 }, viewportRight);
  const bracketRight = Number(path.match(/H ([\d.]+)/)[1]);
  assert.ok(bracketRight * fittedScale + fittedPan <= 378.05, 'the reported390px viewport reserves its right inset');
});

test('the cap shortens only when the available gutter is smaller than the accepted cap', () => {
  assert.equal(idiomDomainBracketPath(domain, 596), 'M 500.0 20.0 H 596.0 V 780.0 H 500.0');
  assert.equal(idiomDomainBracketPath(domain, 540), 'M 500.0 20.0 H 540.0 V 780.0 H 500.0');
  assert.equal(idiomDomainBracketPath(domain, 500), 'M 500.0 20.0 H 500.0 V 780.0 H 500.0');
});

test('the initial bracket remains in tree coordinates when later zoom and pan transform its domain', () => {
  const path = idiomDomainBracketPath(domain, 630);
  const [capLeft, top, bracketRight, bottom] = path.match(/-?[\d.]+/g).map(Number);
  for (const scale of [0.1, 0.5, 1, 3]) for (const pan of [-250, 0, 700]) {
    const transform = value => value * scale + pan;
    assert.ok(Math.abs((transform(bracketRight) - transform(domain.x + domain.width)) / scale - 130) < 1e-9);
    assert.ok(Math.abs((transform(bracketRight) - transform(capLeft)) / scale - 96) < 1e-9);
    assert.ok(Math.abs((transform(domain.y) - transform(top)) / scale - 80) < 1e-9);
    assert.ok(Math.abs((transform(bottom) - transform(domain.y + domain.height)) / scale - 80) < 1e-9);
  }
  assert.equal(path, 'M 534.0 20.0 H 630.0 V 780.0 H 534.0');
});

test('nonfinite viewport measurements preserve the accepted path and invalid domains cannot emit invalid SVG', () => {
  for (const right of [NaN, Infinity, -Infinity]) {
    assert.equal(idiomDomainBracketPath(domain, right), idiomDomainBracketPath(domain));
  }
  for (const key of ['x', 'y', 'width', 'height']) for (const value of [NaN, Infinity, -Infinity]) {
    assert.equal(idiomDomainBracketPath({ ...domain, [key]: value }, 630), null);
  }
  assert.equal(idiomDomainBracketPath({ ...domain, width: -1 }, 630), null);
  assert.equal(idiomDomainBracketPath({ ...domain, height: -1 }, 630), null);
  assert.equal(idiomDomainBracketPath({ ...domain, x: Number.MAX_VALUE, width: Number.MAX_VALUE }, 630), null);
});

const serialize = points => points.map((p, i) => `${i ? 'L' : 'M'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');

test('shared predication geometry preserves the production grouping, ordering and aligned lower elbow', () => {
  const dom = createSvgDom();
  try {
    const rects = {
      a: { x: 0, y: 0, width: 40, height: 20 }, far: { x: 800, y: 100, width: 60, height: 40 },
      near: { x: 300, y: 50, width: 100, height: 30 },
      b: { x: 1000, y: 200, width: 20, height: 20 }, aligned: { x: 1000, y: 250, width: 20, height: 20 }
    };
    const pairs = [{ fromNodeId: 'a', toNodeId: 'far' }, { fromNodeId: 'b', toNodeId: 'aligned' },
      { fromNodeId: 'a', toNodeId: 'near' }, { fromNodeId: 'a', toNodeId: 'missing' }];
    const expected = new Map([
      [0, [{ x: 29, y: 34 }, { x: 29, y: 220 }, { x: 830, y: 220 }, { x: 830, y: 154 }]],
      [1, [{ x: 1010, y: 234 }, { x: 1010, y: 322 }, { x: 1010, y: 322 }, { x: 1010, y: 284 }]],
      [2, [{ x: 11, y: 34 }, { x: 11, y: 192 }, { x: 350, y: 192 }, { x: 350, y: 94 }]]
    ]);
    for (const [dx, dy] of [[0, 0], [-530, 720]]) {
      const shifted = Object.fromEntries(Object.entries(rects).map(([id, box]) => [id, { ...box, x: box.x + dx, y: box.y + dy }]));
      const layer = select(new dom.Element('g'));
      const elements = pairs.map(pair => layer.append('path').attr('class', 'babel-predication-path')
        .attr('data-predicand', pair.fromNodeId).attr('data-predicate', pair.toNodeId).attr('d', 'unresolved').node());
      const { refinePredicationRelation } = createBindingRefinements({
        postFitNodeById: new Map(), measuredTerminalRect: () => null,
        measuredShellRect: id => shifted[id], unionRects: boxes => boxes[0] ?? null
      });
      refinePredicationRelation.call(layer.node());
      const geometry = predicationPaths(pairs, id => shifted[id] ?? null);
      assert.deepEqual(geometry.map(path => path.pairIndex), [2, 0, 1], 'authored group order and nearest predicate order stay distinct');
      for (const { pairIndex, points } of geometry) {
        assert.deepEqual(points, expected.get(pairIndex).map(p => ({ x: p.x + dx, y: p.y + dy })));
        assert.equal(elements[pairIndex].attrs.d, serialize(points));
      }
      assert.equal(elements[3].attrs.d, 'unresolved');
      assert.deepEqual(elements.map(element => [element.attrs['data-predicand'], element.attrs['data-predicate']]),
        pairs.map(pair => [pair.fromNodeId, pair.toNodeId]));
    }
  } finally { dom.restore(); }
});

test('plaque reservations contain existing elbows when measured variants swap target order, including mirrored scenes', () => {
  for (const direction of [1, -1]) for (const [dx, dy] of [[0, 0], [800, -400]]) {
    const root = d3.hierarchy({ id: 'root', label: 'XP', children: ['source', 'first', 'second'].map(id => ({ id, label: 'X' })) });
    applyVizIds(root);
    const nodes = root.descendants();
    nodes.forEach((node, i) => { node.x = [0, 0, 300, 340][i] * direction + dx; node.y = [0, 0, 50, 100][i] + dy; });
    const item = { kind: 'undirected-link', linkStyle: 'predication', pairs: [
      { fromNodeId: 'source', toNodeId: 'first' }, { fromNodeId: 'source', toNodeId: 'second' }
    ] };
    const labels = new Map(nodes.map(node => [node.data.id, [0, 1].map(variant => ({
      kind: 'category', text: `${node.data.id}:${variant}`, indices: []
    }))]));
    const measure = run => {
      const width = run.text === 'first:1' ? 240 : 40;
      return { x: direction > 0 ? -20 : 20 - width, y: -40, width, height: 30 };
    };
    const obstacles = predicationPlaqueObstacles([item], nodes, { labels, measureTreeLabel: measure });
    for (const variant of [0, 1]) {
      const rects = new Map(nodes.map(node => {
        const box = measure(labels.get(node.data.id)[variant]);
        return [node.data.id, { ...box, x: node.x + box.x, y: node.y + box.y }];
      }));
      const paths = predicationPaths(item.pairs, id => rects.get(id));
      assert.deepEqual(paths.map(path => path.pairIndex), variant ? [1, 0] : [0, 1]);
      for (const { points } of paths) for (let i = 1; i < points.length; i++) {
        assert(obstacles.some(box => [points[i - 1], points[i]].every(p =>
          p.x >= box.x && p.x <= box.x + box.width && p.y >= box.y && p.y <= box.y + box.height)),
        `existing segment must fit within its reservation: ${serialize(points)}`);
      }
    }
  }
});

test('coalesced syntax scenes reserve label variants from every distinct canvas identity', () => {
  const first = { id: 'root', label: 'XP', children: [{ id: 'source', label: 'X' }, { id: 'target', label: 'X' }] };
  const second = structuredClone(first);
  const steps = [first, second].map((replayCanvasData, index) => ({
    replayCanvasData, replayFrameIndex: 0, replayStageStepIndex: index, replayKind: 'macro'
  }));
  const labels = indexed => new Map(['root', 'source', 'target'].map(id => [id, [{
    kind: 'category', text: id, indices: indexed && id === 'source' ? [{ text: 'i', mode: 'identity' }] : []
  }]]));
  const treeLabelRuns = new Map([[first, labels(false)], [second, labels(true)]]);
  const measure = run => ({ x: -20, y: -40, width: run.indices.length ? 280 : 40, height: 30 });
  const item = { kind: 'undirected-link', linkStyle: 'predication', pairs: [{ fromNodeId: 'source', toNodeId: 'target' }] };
  const coordinates = new Map([['root', { x: 0, y: 0 }], ['source', { x: 0, y: 150 }], ['target', { x: 600, y: 150 }]]);
  const space = measureStagePlaqueSpace({ steps, stageIndex: 0, completedCanvas: second,
    width: 1600, height: 1100, plan: { frames: [{ items: [item] }] }, treeLabelRuns, measureTreeLabel: measure },
  { reservations: new Map([[first, coordinates], [second, coordinates]]) });
  assert.equal(space.scenes.length, 1);
  assert.deepEqual(space.scenes[0].stepIndices, [0, 1]);
  const nodes = space.scenes[0].nodes;
  const oldReservations = predicationPlaqueObstacles([item], nodes, { labels: labels(false), measureTreeLabel: measure });
  const rects = new Map(nodes.map(node => {
    const box = measure(treeLabelRuns.get(second).get(node.data.id)[0]);
    return [node.data.id, { ...box, x: node.x + box.x, y: node.y + box.y }];
  }));
  const [source, turn] = predicationPaths(item.pairs, id => rects.get(id))[0].points;
  const contains = box => [source, turn].every(p => p.x >= box.x && p.x <= box.x + box.width
    && p.y >= box.y && p.y <= box.y + box.height);
  assert(!oldReservations.some(contains), 'the first canvas alone misses the later indexed source stem');
  assert(space.scenes[0].obstacles.some(contains), 'the coalesced scene reserves that unchanged later stem');
});

const overlapRecord = () => {
  const name = { id: 'name', label: 'D', word: '小王', tokenIndex: 0 };
  const degree = { id: 'degree', label: 'Deg', word: '很' }, adjective = { id: 'adjective', label: 'A', word: '高' };
  const head = { id: 'predicationHead', label: 'Pred', silent: true }, tense = { id: 'tenseHead', label: 'T', silent: true };
  const predicate = { id: 'degreePredicate', label: 'Deg', children: [degree, adjective] };
  const clause = { id: 'subjectPredication', label: 'Pred', children: [name,
    { id: 'predicationComplement', label: 'Pred', children: [head, predicate] }] };
  const stage = (workspaceForest, relations = [], realizations) => ({ statement: 'Establish the current structure.',
    stageRecord: 'The current syntax and its interpretation are recorded separately.', workspaceForest, relations,
    ...(realizations ? { realizations } : {}) });
  const realizations = [{ nodeIds: ['degree', 'adjective'], tokenIndices: [1] }];
  return { sentence: '小王很高。', inputTokens: ['小王', '很高'], derivationStages: [
    stage([name, degree, adjective, head, tense]),
    stage([name, predicate, head, tense], [{ relation: 'collective input realization',
      anchors: { contributors: ['degree', 'adjective'] }, values: { inputToken: '很高' } }], realizations),
    stage([clause, tense], [{ relation: 'subject of predication',
      anchors: { subject: 'name', predicate: 'degreePredicate', predicationHead: 'predicationHead' },
      values: { interpretation: 'the property is predicated of the subject' } }], realizations),
    stage([clause, tense], [], realizations)
  ] };
};

for (const [width, height] of [[1600, 1100], [390, 844]]) test(`${width}px: an earlier PF plaque reserves the later predication elbow for its whole lifetime`, () => {
  const record = overlapRecord(), original = JSON.stringify(record);
  const replay = prepareReplay({ ...record, includePlayback: true });
  const input = { steps: replay.playbackSteps, stageIndex: 2, completedCanvas: replay.playbackSteps.at(-1).replayCanvasData,
    plan: replay.relationRenderPlan, width, height, layoutGroups: buildStageLayoutGroups(replay.playbackSteps, replay.replayDerivationFrames) };
  const schedule = buildReplayPlaqueSchedule(input);
  const unreserved = buildReplayPlaqueSchedule({ ...input, plan: { ...input.plan,
    frames: input.plan.frames.map(frame => ({ ...frame, items: frame.items.filter(item => item.familyId !== 'predication.paths') })) } });
  const pocket = box => [box.x - box.attachmentX, box.y - box.attachmentY];
  const pockets = [];
  for (const stageIndex of [1, 2, 3]) {
    const items = input.plan.frames[stageIndex].items;
    const plaqueIndex = items.findIndex(item => item.kind === 'node-plaque' && item.plaqueStyle === 'realization');
    const space = measureStagePlaqueSpace({ ...input, stageIndex });
    const placement = schedule.stages[stageIndex].get(plaqueIndex);
    pockets.push(pocket(placement));
    for (const scene of space.scenes) {
      const current = selectReplayPlaqueLayout(schedule, stageIndex, scene.stepIndices[0]).get(plaqueIndex);
      const projected = projectPlaqueLayout(new Map([[plaqueIndex, current]]), id => scene.nodes.find(node => node.data.id === id) ?? null).get(plaqueIndex);
      if (!projected) continue;
      for (const obstacle of predicationPlaqueObstacles(items, scene.nodes)) assert(!plaquesOverlap(projected, obstacle, 0));
    }
    if (stageIndex === 2) {
      const old = [...unreserved.stages[stageIndex].values()][0];
      const obstacles = predicationPlaqueObstacles(items, space.scenes.at(-1).nodes);
      assert(obstacles.some(obstacle => plaquesOverlap(old, obstacle, 0)), 'the previously unreserved pocket overlaps the fixed connector');
      assert.notDeepEqual(pocket(placement), pocket(old), 'only the plaque changes pocket');
    }
  }
  for (const point of pockets.slice(1)) point.forEach((coordinate, axis) => assert(Math.abs(coordinate - pockets[0][axis]) < 1e-8));
  assert.equal(JSON.stringify(record), original);
});

// Measured Case sources reject a Case pocket whose painted shaft is too short. The Case
// plaque then moved into the theta grid's pocket and pushed the grid, which shows its
// owner only by proximity, beyond its nearby reach. The grid now chooses first.
const cases = [
  ['movement/clause-context.json#/cases/7', 'ev', [16, 20]],
  ['replay-regressions/adjunct-attachment-continuity.json#', 'vB', [23, 52]]
];
for (const [id, anchorId, [first, last]] of cases) test(`a theta grid keeps a nearby pocket beside a Case plaque (${id})`, () => {
  const visual = prepareVisualRecord(fixtureRecord(id));
  const { schedule, scenes } = layoutMeasuredScenes(visual, { width: 1436, height: 776 }, { ...TEXT_METRICS });
  const plan = visual.prepared.relationRenderPlan, steps = visual.prepared.playbackSteps;
  for (let frame = first; frame <= last; frame++) {
    const items = plan.frames[steps[frame - 1].replayFrameIndex].items, scene = scenes[frame - 1];
    const all = new Map(scene.tree.descendants().map(node => [getNodeId(node), node]));
    const grids = [...projectPlaqueLayout(schedule.steps.get(frame - 1), nodeId => all.get(nodeId) ?? null)]
      .filter(([index, box]) => items[index].plaqueStyle === 'theta-grid' && box.attachmentNodeId === anchorId);
    assert.equal(grids.length, 1, `frame ${frame} shows the grid on ${anchorId}`);
    const [[, box]] = grids, point = plaqueAnchorPoint(all.get(anchorId));
    const distance = Math.hypot(box.x + box.width / 2 - point.x, box.y + box.height / 2 - point.y);
    assert(!beyondNearbyReach(distance, { ...box, thetaGrid: true }), `frame ${frame}: the grid is ${Math.round(distance)} units away`);
  }
});
