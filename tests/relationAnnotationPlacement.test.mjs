import assert from 'node:assert/strict';
import test from 'node:test';
import { compileRelationRenderPlan } from '../replay/relations/renderPlanCompiler.ts';
import { bindRelationPlanFrame } from '../replay/relations/geometryBinding.ts';
import { fitFallbackGeometry } from '../replay/relations/fallbackGeometry.ts';
import { headTrajectoryAttachment } from '../replay/relations/trajectoryAttachment.ts';
import fs from 'node:fs';
import * as d3 from 'd3';
import { applyVizIds, getNodeId } from '../replay/displayIdentity.ts';
import { prepareReplay } from '../replay/prepareReplay.ts';
import {
  MIN_RELOCATION_GAIN,
  beyondNearbyReach,
  nearbyPlaqueReach,
  placeStagePlaques,
  plaqueAnchorPoint,
  plaqueIdentity,
  plaquesOverlap
} from '../replay/relations/plaquePlacement.ts';
import { buildReplayPlaqueSchedule, buildStageLayoutGroups, measureStagePlaqueSpace } from '../replay/stageCamera.ts';
import { fixtureRecord } from './helpers/replayInvariantCorpus.mjs';

const stage = (workspaceForest, relations = []) => ({ statement: '', stageRecord: '', workspaceForest, relations });
const overlaps = (a, b) => a.x < b.x + b.width && a.x + a.width > b.x
  && a.y < b.y + b.height && a.y + a.height > b.y;

test('a gap label is the model\'s own category text, never one with an index Babel wrote', () => {
  const compile = (label, index = 'i') => {
    const low = { id: 'low', label: 'NP', lineageId: 'chain' };
    const verb = { id: 'verb', label: 'V', word: 'wrote' };
    const before = stage([{ id: 'vp', label: 'VP', children: [low, verb] }]);
    const after = stage([{ id: 'cp', label: 'CP', children: [
      { id: 'high', label: 'NP[Op]', lineageId: 'chain' },
      { id: 'vp', label: 'VP', children: [{ ...low, label, silent: true }, verb] }
    ] }], [{ relation: 'relative-operator movement', anchors: { landingOccurrence: 'high', trace: 'low' },
      priorAnchors: { source: 'low' }, values: { index } }]);
    const original = structuredClone([before, after]);
    const plan = compileRelationRenderPlan([before, after]);
    assert.deepEqual([before, after], original);
    const badge = plan.frames[1].items.find(item => item.badgeStyle === 'gap-notation');
    assert(badge, 'the supported gap claim remains in the plan');
    return { plan, text: badge.badges[0].text };
  };
  for (const label of ['NP[t_i]', 'DP[tᵢ]', 'NP[t_{i}]', 't_i', 'tᵢ']) {
    const { plan, text } = compile(label);
    assert.equal(text, label);
    const bound = bindRelationPlanFrame(plan, 1, () => ({ x: 0, y: 0 }), {
      hasExistingGapNotation: (id, notation) => id === 'low' && notation === label
    });
    assert(bound.primitives.some(p => p.type === 'text-badge' && p.nodeId === 'low' && p.reuseExistingNotation));
  }
  for (const label of ['NP[t_j]', 'NP[feature_i]', 'NP[t]']) {
    assert.equal(compile(label).text, label, 'the authored index is never appended to the model\'s label');
  }
});

test('compound head movement attaches to its exact head, without choosing one of its terminals', () => {
  const compound = { id: 'compound', label: 'Asp⁰', children: [
    { id: 'aspect', label: 'Asp⁰', word: 'me-' },
    { id: 'lowerComplex', label: 'AgrO⁰', children: [
      { id: 'agreement', label: 'AgrO⁰', word: 'vi-' }, { id: 'verb', label: 'V⁰', word: 'soma' }
    ] }
  ] };
  const forest = [{ id: 'root', label: 'IP', children: [
    { id: 'landing', label: 'I⁰', children: [{ id: 'host', label: 'I⁰', word: 'wa-' }, compound] },
    { id: 'trace', label: 'tAsp', silent: true }
  ] }];
  const plan = compileRelationRenderPlan([stage(forest, [{ relation: 'HeadMove',
    anchors: { source: 'trace', target: 'compound' } }])]);
  const item = plan.frames[0].items.find(item => item.kind === 'trajectory');
  assert(item);
  assert.equal(item.targetNodeId, 'compound');
  assert.equal(item.targetAttachment, 'shell-bottom');
  const attachments = [];
  const bound = bindRelationPlanFrame(plan, 0, (id, attachment) => {
    attachments.push([id, attachment]);
    return id === 'compound' && attachment === 'terminal' ? null : { x: id === 'compound' ? 20 : 80, y: 100 };
  });
  assert(bound.primitives.some(p => p.type === 'trajectory-path'));
  assert.equal(bound.failed.length, 0);
  assert(attachments.some(([id, attachment]) => id === 'compound' && attachment === 'shell-bottom'));
  const reversed = structuredClone(compound); reversed.children.reverse();
  assert.equal(headTrajectoryAttachment(reversed), 'shell-bottom');
  assert.equal(headTrajectoryAttachment({ ...compound, label: 'NP' }), 'terminal',
    'a malformed phrasal endpoint does not gain a head attachment');
  assert.equal(headTrajectoryAttachment({ id: 'single', label: 'V', word: 'read' }), 'terminal');
  assert.equal(headTrajectoryAttachment({ id: 'head', label: 'T' }), 'shell-bottom');
  assert.equal(headTrajectoryAttachment({ id: 'unary', label: 'V', children: [{ id: 'word', label: 'V', word: 'read' }] }), 'terminal');
});

// Captured Dutch T-to-C relation: the old 24-unit role reservation touched the
// tense plaque above the source, although the 12px text and outline fit beside T.
const measuredRoleScene = (metrics, plaqueHeight = 140) => {
  const label = { x: 9668.55153969071, y: 809.1764705882352, width: 26.296875, height: 53 };
  const plaque = { x: 9496.7001953125, y: 658.2000122070312, width: 370, height: plaqueHeight };
  const scale = 3.7655012470709592;
  const measurements = { labels: [label], obstacles: [plaque], labelFor: () => label,
    subtreeFor: () => label, bottom: label.y + label.height };
  const plan = compileRelationRenderPlan([stage([{ id: 'head', label: 'T' }], [
    { relation: 'authored context', anchors: { source: 'head' } }
  ])]);
  const bound = bindRelationPlanFrame(plan, 0, () => ({ x: label.x + label.width / 2, y: label.y + label.height / 2 }), {
    fallbackMeasurements: measurements, plaqueTextLayout: { measureText: () => metrics }
  });
  const mark = bound.primitives.find(p => p.type === 'fallback-mark');
  const snapshot = structuredClone(bound);
  const placed = fitFallbackGeometry(bound, { fittedMarkerScale: scale, fallbackMeasurements: measurements }).get(mark);
  assert.deepEqual(bound, snapshot, 'Fit does not mutate the bound relation or syntax');
  const height = placed.textHeight === undefined ? 24 : placed.textHeight + 4;
  const box = { x: placed.x - (placed.textWidth / 2 + 4) * scale, y: placed.y - height / 2 * scale,
    width: (placed.textWidth + 8) * scale, height: height * scale };
  const preferred = { x: label.x + label.width + (placed.textWidth / 2 + 7) * scale, y: label.y + label.height / 2 };
  return { label, plaque, scale, mark, placed, box, preferred };
};

test('measured role height keeps the source beside its anchor when its ink clears the plaque', () => {
  const scene = measuredRoleScene({ width: 32.546875, ascent: 10, descent: 3.5 });
  const { placed, mark, preferred, box, plaque, label, scale } = scene;
  const oldBox = { ...box, y: preferred.y - 12 * scale, height: 24 * scale };
  assert(overlaps(oldBox, plaque), 'the former fixed-height reservation reproduces the obstruction');
  assert.equal(placed.textHeight, 13.5);
  assert.deepEqual({ x: placed.x, y: placed.y }, preferred);
  assert(![label, plaque].some(other => overlaps(box, other)));
  assert.equal(placed.nodeId, mark.nodeId);
  assert.equal(placed.text, 'source');
  assert.equal(placed.itemIndex, mark.itemIndex);
});

test('measured roles still move when the actual outlined text intersects a plaque', () => {
  for (const [metrics, plaqueHeight] of [
    [{ width: 32.546875, ascent: 10, descent: 3.5 }, 170],
    [{ width: 32.546875, ascent: 20, descent: 10 }, 140]
  ]) {
    const { placed, preferred, box, plaque, label, scale } = measuredRoleScene(metrics, plaqueHeight);
    assert(overlaps({ ...box, x: preferred.x - (placed.textWidth / 2 + 4) * scale,
      y: preferred.y - box.height / 2 }, plaque), 'the preferred slot genuinely intersects');
    assert.notDeepEqual({ x: placed.x, y: placed.y }, preferred);
    assert(![label, plaque].some(other => overlaps(box, other)));
    assert.equal(placed.nodeId, 'head');
    assert.equal(placed.text, 'source');
  }
});

test('missing or invalid vertical metrics retain the conservative role reservation', () => {
  for (const metrics of [
    { width: 32.546875 },
    { width: 32.546875, ascent: NaN, descent: 3.5 },
    { width: 32.546875, ascent: 10, descent: -1 }
  ]) {
    const { placed, preferred, box, plaque } = measuredRoleScene(metrics);
    assert.equal(placed.textHeight, undefined);
    assert.notDeepEqual({ x: placed.x, y: placed.y }, preferred);
    assert(!overlaps(box, plaque));
  }
});

const positions = {
  objectNP: { x: 500, y: 200 },
  whichD: { x: 300, y: 400 },
  predicate: { x: 100, y: 300 }
};
const positionFor = (id) => positions[id] ?? null;
const options = { labelWidth: 150, labelHeight: 70, badgeGap: 46, connectorBaselineY: 800 };
const owner = (stageIndex, relationIndex = 0) => ({
  appearsAtStage: stageIndex,
  persistence: 'persistent',
  backward: false,
  priorWitnessNodeIds: [],
  relationRef: { stageIndex, relationIndex, relation: 'Authored claim', anchors: {} }
});
const badge = (stageIndex, relationIndex, extra = {}) => ({
  ...owner(stageIndex, relationIndex),
  kind: 'node-badges',
  badgeStyle: 'local-judgment',
  badges: [{ nodeId: 'objectNP', text: 'x', shape: 'plain' }],
  ...extra
});
const fallback = (stageIndex, relationIndex = 0) => ({
  ...owner(stageIndex, relationIndex),
  kind: 'fallback',
  drawing: {
    row: 2,
    instance: 1,
    marks: ['whichD', 'objectNP'].map((witness) => ({
      witness, role: 'participant', frame: 'circle', position: null, instance: 1, backward: false
    })),
    link: { endpoints: ['whichD', 'objectNP'] }
  }
});
const bind = (items, markerScale = 1, provider = positionFor) =>
  bindRelationPlanFrame({ frames: [{ stageIndex: 0, items }] }, 0, provider, { ...options, markerScale });
const markFor = (bound, type, itemIndex, nodeId = 'objectNP') => {
  const result = bound.primitives.find((p) => p.type === type && p.itemIndex === itemIndex && p.nodeId === nodeId);
  assert.ok(result, `missing ${type} for item ${itemIndex} on ${nodeId}`);
  return result;
};
const offsetOf = (mark, point = positions.objectNP) => ({
  x: mark.x - point.x, y: mark.y - point.y, stackIndex: mark.stackIndex
});

test('saved Astra X-bar wh badges stay fixed when the next stage includes future native theta marks', () => {
  const saved = JSON.parse(fs.readFileSync(new URL('../fixtures/movement/saved-qualification.json', import.meta.url)));
  const astra = saved.find((record) => record.name === 'astra-xbar');
  const plan = compileRelationRenderPlan(astra.derivationStages.slice(0, 2));
  const original = structuredClone(plan);
  const laterItems = plan.frames[1].items;
  assert.ok(laterItems.some((item) => item.kind === 'node-badges' && item.familyId === 'theta.grid'));
  const whIndex = (stage) => plan.frames[stage].items.findIndex((item) =>
    item.kind === 'fallback' && item.relationRef.stageIndex === 0);
  // A neutral fallback marks its own stage only; the next stage's native
  // theta marks therefore share no badge slots with it.
  assert.equal(whIndex(1), -1, 'stage-0 fallback marks do not persist into stage 1');
  // Hold node positions constant to isolate badge allocation, not D3 layout.
  const provider = (id) => positions[id] ?? { x: 0, y: 0 };
  for (const markerScale of [1, 3]) {
    const reference = bindRelationPlanFrame(plan, 0, provider, { ...options, markerScale });
    const before = bindRelationPlanFrame(plan, 0, provider, { ...options, markerScale });
    const after = bindRelationPlanFrame(plan, 1, provider, { ...options, markerScale });
    assert.deepEqual(before.failed, []);
    assert.deepEqual(after.failed, []);
    for (const nodeId of ['objectNP', 'whichD']) {
      assert.deepEqual(
        offsetOf(markFor(before, 'fallback-mark', whIndex(0), nodeId), positions[nodeId]),
        offsetOf(markFor(reference, 'fallback-mark', whIndex(0), nodeId), positions[nodeId])
      );
    }
    assert.equal(after.primitives.some((p) => p.type === 'fallback-mark'), false,
      'no fallback marks are drawn in the later stage');
  }
  assert.deepEqual(plan, original, 'binding cannot rewrite the relation plan');
});

const nativeBadges = [
  ['theta roles', { familyId: 'theta.grid', badgeStyle: 'theta-role' }],
  ['agreement lens', { badgeStyle: 'agreement-goal' }],
  ['idiom lens', { badgeStyle: 'idiom-chunk' }],
  ['boundary cuts', { badgeStyle: 'boundary-cut' }],
  ['anti-locality', { familyId: 'anti-locality.paths', badgeStyle: 'facilitator' }],
  ['improper movement', { familyId: 'improper-movement.landing', badgeStyle: 'improper-hosts' }],
  ['multidominance', { familyId: 'multidominance.shared-node', badgeStyle: 'shared-object' }],
  ['argument sharing', { familyId: 'argument-sharing.domains', badgeStyle: 'shared-object' }],
  ['intervention', { familyId: 'intervention.blocked-path', badgeStyle: 'intervener' }]
];
for (const [name, extra] of nativeBadges) {
  test(`${name} preserves its binding record without consuming a generic slot`, () => {
    const native = badge(0, 0, extra);
    // Earlier native marks must not consume slots either, including before
    // a second generic badge that really needs stack position 1.
    const bound = bind([native, badge(0, 1), fallback(0, 2)], 3);
    const clean = bind([badge(0, 1), fallback(0, 2)], 3);
    assert.deepEqual(bound.failed, []);
    assert.ok(markFor(bound, 'text-badge', 0), 'native scheduling still receives its binding record');
    assert.deepEqual(offsetOf(markFor(bound, 'text-badge', 1)), offsetOf(markFor(clean, 'text-badge', 0)));
    assert.deepEqual(offsetOf(markFor(bound, 'fallback-mark', 2)), offsetOf(markFor(clean, 'fallback-mark', 1)));
  });
}

test('native LF reconstruction indices do not consume generic positions', () => {
  const native = { ...owner(0), kind: 'coindex', familyId: 'lf.reconstruction', nodeIds: ['objectNP'], index: 'i' };
  const bound = bind([native, fallback(0, 1)]);
  assert.ok(markFor(bound, 'index-badge', 0));
  assert.equal(markFor(bound, 'fallback-mark', 1).stackIndex, 0);
});

for (const markerScale of [1, 3]) {
  test(`persistent badges keep their slots ahead of genuine future generic marks at scale ${markerScale}`, () => {
    const old = fallback(0);
    const future = badge(1, 1);
    const later = badge(1, 2);
    const before = bind([old], markerScale);
    // Match production's paint-layer order: text badges precede fallback.
    const entry = bind([future, later, old], markerScale);
    assert.deepEqual(offsetOf(markFor(entry, 'fallback-mark', 2)), offsetOf(markFor(before, 'fallback-mark', 0)));
    assert.deepEqual([markFor(entry, 'text-badge', 0).stackIndex, markFor(entry, 'text-badge', 1).stackIndex], [1, 2]);
    assert.equal(markFor(entry, 'text-badge', 1).x - markFor(entry, 'text-badge', 0).x, 46 * markerScale);
    assert.equal(markFor(entry, 'text-badge', 1).y, markFor(entry, 'text-badge', 0).y);
    const withFirstMomentOnly = bind([future, old], markerScale);
    assert.deepEqual(offsetOf(markFor(entry, 'text-badge', 0)), offsetOf(markFor(withFirstMomentOnly, 'text-badge', 0)));
    assert.deepEqual(entry.primitives.filter((p) => p.type !== 'segment').map((p) => p.itemIndex), [0, 1, 2, 2],
      'authored slot allocation must not change paint-layer order');
    const link = entry.primitives.find((p) => p.type === 'segment');
    assert.deepEqual(link.to, { x: positions.objectNP.x, y: positions.objectNP.y + options.labelHeight / 2 });
  });
}

test('same-stage mixed generic badges receive distinct slots in authored order', () => {
  const coindex = { ...owner(0, 2), kind: 'coindex', familyId: 'coreference.coindex', nodeIds: ['objectNP'], index: 'i' };
  const bound = bind([coindex, badge(0, 1), fallback(0, 0)]);
  assert.deepEqual([
    markFor(bound, 'fallback-mark', 2).stackIndex,
    markFor(bound, 'text-badge', 1).stackIndex,
    markFor(bound, 'index-badge', 0).stackIndex
  ], [0, 1, 2]);
});

test('a gap label still consumes its real bound position', () => {
  const gap = badge(0, 0, { familyId: 'tier2.gap-notation', badgeStyle: 'gap-notation' });
  const bound = bind([gap, fallback(0, 1)]);
  assert.equal(markFor(bound, 'text-badge', 0).stackIndex, 0);
  assert.equal(markFor(bound, 'fallback-mark', 1).stackIndex, 1);
});

test('a coalesced badge retains the slot of its earliest authored contributor', () => {
  const merged = { ...fallback(1), coalescedRefs: [owner(0).relationRef] };
  const bound = bind([badge(0, 1), merged]);
  assert.equal(markFor(bound, 'fallback-mark', 1).stackIndex, 0);
  assert.equal(markFor(bound, 'text-badge', 0).stackIndex, 1);
});

test('failed generic claims roll back their slots before a later valid badge binds', () => {
  const broken = {
    ...owner(0), kind: 'coindex', familyId: 'coreference.coindex',
    nodeIds: ['objectNP', 'missing'], index: 'i'
  };
  const bound = bind([badge(0, 1), broken]);
  assert.equal(markFor(bound, 'text-badge', 0).stackIndex, 0);
  assert.deepEqual(bound.failed.map(({ itemIndex, nodeId }) => ({ itemIndex, nodeId })), [{ itemIndex: 1, nodeId: 'missing' }]);
  assert.equal(bound.primitives.some((p) => p.itemIndex === 1), false);
});

const record = JSON.parse(fs.readFileSync(new URL('../fixtures/replay-regressions/relocated-plaque-anchor.json', import.meta.url)));
// Feature plaques use the bundled JetBrains Mono: a 0.6em advance, 1.02em ascent and 0.3em descent.
const measurePlaqueText = (text, style) => ({ width: [...text].length * (style.fontSize * 0.6 + style.letterSpacing),
  ascent: style.fontSize * 1.02, descent: style.fontSize * 0.3 });
const offset = box => [box.x + box.width / 2 - box.attachmentX, box.y + box.height / 2 - box.attachmentY];
const prepare = (record, width = 1600, height = 1100) => {
  const replay = prepareReplay({ ...record, includePlayback: true }), steps = replay.playbackSteps;
  const input = { steps, stageIndex: 0, completedCanvas: steps.at(-1).replayCanvasData,
    plan: replay.relationRenderPlan, layoutGroups: buildStageLayoutGroups(steps, replay.replayDerivationFrames),
    width, height, measurePlaqueText };
  const schedule = buildReplayPlaqueSchedule(input);
  // The allocator's own distance: from the anchor's word when it bears one.
  const distance = (stepIndex, box) => {
    const root = d3.hierarchy(steps[stepIndex].replayCanvasData);
    applyVizIds(root);
    const node = root.descendants().find(candidate => getNodeId(candidate) === box.attachmentNodeId);
    const point = plaqueAnchorPoint({ x: box.attachmentX, y: box.attachmentY, data: node.data, children: node.children });
    return Math.hypot(box.x + box.width / 2 - point.x, box.y + box.height / 2 - point.y);
  };
  // Words and labels a step newly draws, or draws somewhere new, inside a box.
  const arrivals = (stepIndex, box) => {
    const [before, after] = [stepIndex - 1, stepIndex].map(index => measureStagePlaqueSpace({ ...input, stageIndex: steps[index].replayFrameIndex })
      .scenes.find(scene => scene.stepIndices.includes(index)).nodes);
    const inside = node => node.x >= box.x && node.x <= box.x + box.width && node.y >= box.y && node.y <= box.y + box.height;
    return after.filter(node => inside(node) && !before.some(old => getNodeId(old) === getNodeId(node) && inside(old))).map(getNodeId);
  };
  return { replay, steps, schedule, distance, arrivals };
};

for (const [width, height] of [[1600, 1100], [390, 844]]) test(`${width}px: feature plaques stay beside an anchor that moves twice`, () => {
  const { replay, steps, schedule, distance, arrivals } = prepare(record, width, height);
  const itemsAt = index => replay.relationRenderPlan.frames[steps[index].replayFrameIndex].items;
  const final = steps.length - 1, items = itemsAt(final);
  const features = [...schedule.steps.get(final)].filter(([index]) => items[index].plaqueStyle === 'feature');
  assert.deepEqual(features.map(([index]) => items[index].rows[0].value).sort(), ['declarative', 'nominative', 'past']);
  for (const [index, box] of features) assert(!beyondNearbyReach(distance(final, box), box),
    `[${items[index].rows[0].label}: ${items[index].rows[0].value}] lies within the nearby pockets of ${box.attachmentNodeId}`);

  const previous = new Map();
  steps.forEach((step, stepIndex) => {
    const layout = [...schedule.steps.get(stepIndex) ?? []];
    for (const [index, box] of layout) {
      const key = plaqueIdentity(itemsAt(stepIndex)[index]), before = previous.get(key);
      if (before && itemsAt(stepIndex)[index].plaqueStyle === 'feature'
        && before.attachmentX === box.attachmentX && before.attachmentY === box.attachmentY
        // A head landing in the pocket takes it, as the plaque-teleport rule allows.
        && !arrivals(stepIndex, before).length)
        assert(Math.hypot(...offset(box).map((value, axis) => value - offset(before)[axis])) < 1e-6,
          `frame ${stepIndex + 1} keeps the offset while ${box.attachmentNodeId} stays`);
      previous.set(key, box);
    }
    for (const [a, first] of layout) for (const [b, second] of layout)
      assert(a >= b || !plaquesOverlap(first, second, 0), `frame ${stepIndex + 1} keeps plaques ${a} and ${b} apart`);
  });
});

test('a relocated plaque leaves its pocket only for a nearby or clearly nearer one', () => {
  const nodes = d3.tree().nodeSize([600, 300])(d3.hierarchy({ id: 'cp', label: 'CP', children: [
    { id: 'subject', label: 'DP', children: [{ id: 'd', label: 'D', word: 'Ingen' }] }] })).descendants();
  const anchor = plaqueAnchorPoint(nodes.find(node => node.data.id === 'subject'));
  const feature = { kind: 'node-plaque', plaqueStyle: 'feature', anchorNodeIds: ['subject'], title: 'Features',
    rows: [{ label: 'case', value: 'nominative' }], relationRef: { stageIndex: 0, relationIndex: 0 } };
  const width = 360, height = 129, reach = nearbyPlaqueReach({ width, height });
  // Syntax fills everything below `top`, so a fresh search lands just above it.
  const place = (top, incumbentY) => {
    const obstacles = [{ x: anchor.x - 3000, y: anchor.y + top, width: 6000, height: 6000 }];
    const incumbent = incumbentY !== undefined && { x: anchor.x - width / 2, y: anchor.y + incumbentY - height / 2, width, height,
      location: 'local', domainId: 'cp', attachmentNodeId: 'subject', attachmentX: anchor.x, attachmentY: anchor.y };
    const box = placeStagePlaques([feature], nodes, obstacles, new Map(), undefined, {
      sizes: new Map([[plaqueIdentity(feature), { width, height }]]), incumbents: new Map(incumbent ? [[0, incumbent]] : []),
      spaceFor: () => ({ obstacles, acceptsConnector: () => true }) }).get(0);
    return Math.hypot(box.x + width / 2 - anchor.x, box.y + height / 2 - anchor.y);
  };
  const remote = place(-600), nearby = place(-312);
  assert(remote > reach && remote > MIN_RELOCATION_GAIN * 700 && nearby <= reach && nearby > MIN_RELOCATION_GAIN * 450);
  assert.equal(place(-600, -700), 700, 'a remote pocket less than a quarter nearer keeps the incumbent');
  assert(Math.abs(place(-600, -1000) - remote) < 1e-6, 'a quarter nearer replaces it');
  assert(Math.abs(place(-312, -450) - nearby) < 1e-6, 'a nearby pocket replaces it');
});

test('a plaque keeping its incumbent still takes a clearly nearer pocket beyond the fixed candidates', () => {
  // Every fixed candidate nearer than 341 units is blocked; the one at 341 is clear but
  // not clearly nearer than the incumbent at 400, which main therefore kept without
  // looking past the fixed candidates. The pocket up and to the left, at about 283
  // units, is clear.
  const nodes = d3.tree().nodeSize([600, 300])(d3.hierarchy({ id: 'cp', label: 'CP', children: [
    { id: 'subject', label: 'DP', children: [{ id: 'd', label: 'D', word: 'Ingen' }] }] })).descendants();
  const anchor = plaqueAnchorPoint(nodes.find(node => node.data.id === 'subject'));
  const feature = { kind: 'node-plaque', plaqueStyle: 'feature', anchorNodeIds: ['subject'], title: 'Features',
    rows: [{ label: 'case', value: 'nominative' }], relationRef: { stageIndex: 0, relationIndex: 0 } };
  const width = 360, height = 129, at = (x, y, w, h) => ({ x: anchor.x + x, y: anchor.y + y, width: w, height: h });
  const obstacles = [at(10, -300, 50, 1300), at(-500, -100, 400, 300), at(100, 20, 380, 40), at(100, -150, 380, 30)];
  const incumbent = { ...at(-width / 2, -400 - height / 2, width, height),
    location: 'local', domainId: 'cp', attachmentNodeId: 'subject', attachmentX: anchor.x, attachmentY: anchor.y };
  const box = placeStagePlaques([feature], nodes, obstacles, new Map(), undefined, {
    sizes: new Map([[plaqueIdentity(feature), { width, height }]]), incumbents: new Map([[0, incumbent]]),
    spaceFor: () => ({ obstacles, acceptsConnector: () => true }) }).get(0);
  const distance = Math.hypot(box.x + width / 2 - anchor.x, box.y + height / 2 - anchor.y);
  assert(distance <= MIN_RELOCATION_GAIN * 400, `${Math.round(distance)} units from its anchor`);
  assert(obstacles.every(obstacle => !plaquesOverlap(box, obstacle)), 'the pocket keeps its gap');
});

test('a head carried into the complex head that head movement forms stays near at each position', () => {
  const record = fixtureRecord('replay-regressions/diverse-recovery.json#/examples/7/analysis');
  const { replay, steps, schedule, distance } = prepare(record);
  const positions = new Set();
  steps.forEach((step, stepIndex) => {
    const items = replay.relationRenderPlan.frames[step.replayFrameIndex].items;
    for (const [index, box] of schedule.steps.get(stepIndex) ?? []) {
      if (items[index].plaqueStyle !== 'feature' || items[index].rows[0].label !== 'finiteness') continue;
      positions.add(`${box.attachmentX},${box.attachmentY}`);
      assert(!beyondNearbyReach(distance(stepIndex, box), box), `frame ${stepIndex + 1} keeps [finiteness: finite] near T`);
    }
  });
  assert(positions.size >= 3, 'V-to-T and T-to-Foc each carry T to a new position while the plaque is shown');
});

for (const [width, height] of [[1600, 1100], [390, 844]]) test(`${width}px: a relocated plaque keeps its pocket when a later plaque joins its anchor`, () => {
  const record = fixtureRecord('replay-regressions/workspace-source-continuity.json#/cases/2');
  const { replay, steps, schedule } = prepare(record, width, height);
  const onV = new Set();
  let before, joined = false;
  steps.forEach((step, stepIndex) => {
    const items = replay.relationRenderPlan.frames[step.replayFrameIndex].items;
    const layout = [...schedule.steps.get(stepIndex) ?? []];
    const box = layout.find(([index]) => items[index].plaqueStyle === 'realization' && items[index].anchorNodeIds[0] === 'v')?.[1];
    const added = layout.filter(([index, other]) => other.attachmentNodeId === 'v' && !onV.has(plaqueIdentity(items[index])));
    added.forEach(([index]) => onV.add(plaqueIdentity(items[index])));
    if (box && before && box.attachmentX === before.attachmentX && box.attachmentY === before.attachmentY) {
      joined ||= added.length > 0;
      assert(Math.hypot(...offset(box).map((value, axis) => value - offset(before)[axis])) < 1e-6,
        `frame ${stepIndex + 1} keeps the realization plaque's offset while v stays`);
    }
    before = box;
  });
  assert(joined, 'another plaque on v appears while v and the realization plaque stay');
});
