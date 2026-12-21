import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import * as d3 from 'd3';
import { prepareReplay } from '../replay/prepareReplay.ts';
import { buildStageCameraBounds, measureStagePlaqueSpace } from '../replay/stageCamera.ts';
import {
  bindingDomainEllipse,
  bindingDomainTreeRect,
  bindingEllipseBounds,
  bindingDomainPlaques
} from '../replay/relations/bindingDomainGeometry.ts';
import { availableTreeViewport, containCamera } from '../components/treeViewport.ts';
import { categoryTextLayout } from '../replay/categoryTextLayout.ts';
import { fixtureRecord } from './helpers/replayInvariantCorpus.mjs';
import { layoutVisualFrames, prepareVisualRecord, VIEWPORTS } from './helpers/visualFrames.mjs';
import { compileRelationRenderPlan } from '../replay/relations/renderPlanCompiler.ts';
import { scopeDomainPaint } from '../replay/relations/scopeDomainPaint.ts';

const leaf = (id, word) => ({ id, label: 'N', word });
const branch = (id, label, children) => ({ id, label, children });
const forest = [branch('clause', 'IP', [
  branch('subject', 'DP', [leaf('no', 'No'), leaf('student', 'student')]),
  branch('finite', "I′", [leaf('has', 'has'), branch('domain', 'VP', [
    { id: 'trace', label: 'DP[trace]', silent: true },
    branch('predicate', "V′", [leaf('read', 'read'), branch('object', 'DP', [
      leaf('this', 'this'), branch('nominal', 'NP', [leaf('book', 'book')])
    ])])
  ])])
])];
const stage = (relations) => ({ statement: 'The clause is complete.',
  stageRecord: 'The subject binds its lower occurrence inside the authored local domain.',
  relations, workspaceForest: structuredClone(forest) });
const preferredFit = (bounds, view) => {
  const k = Math.min(1, (view.right - view.left) / (bounds.maxX - bounds.minX + 440),
    (view.bottom - view.top) / (bounds.maxY - bounds.minY + 320));
  return { k, x: (view.left + view.right) / 2 - (bounds.minX + bounds.maxX) * k / 2,
    y: (view.top + view.bottom) / 2 - (bounds.minY + bounds.maxY) * k / 2 };
};
const contains = (outer, inner, message) => {
  for (const key of ['minX', 'minY']) assert(outer[key] <= inner[key] + 1e-6, `${message}: ${key}`);
  for (const key of ['maxX', 'maxY']) assert(outer[key] >= inner[key] - 1e-6, `${message}: ${key}`);
};

test('wordless witnesses reserve their category ink without an invented terminal below it', () => {
  const witness = d3.hierarchy({ id: 'trace', label: 'DP[trace]', silent: true });
  witness.x = 0; witness.y = 0;
  const label = categoryTextLayout(witness.data.label);
  assert.deepEqual(bindingDomainTreeRect([witness]), {
    x: label.x - 8, y: label.y - 8, width: label.width + 16, height: label.height + 16
  });
});

test('the accepted ellipse still encloses every padded domain corner', () => {
  for (const rect of [{ x: -300, y: -50, width: 900, height: 2000 },
    { x: 120, y: 300, width: 2400, height: 300 }, { x: 0, y: 0, width: 30, height: 80 }]) {
    const ellipse = bindingDomainEllipse(rect);
    for (const x of [rect.x - 34, rect.x + rect.width + 34]) {
      for (const y of [rect.y - 26, rect.y + rect.height + 26]) {
        assert(Math.abs(((x - ellipse.cx) / ellipse.rx) ** 2 + ((y - ellipse.cy) / ellipse.ry) ** 2 - 1) < 1e-9);
      }
    }
  }
});

for (const [relation, domain] of [
  [{ relation: 'Binding', anchors: { binder: 'subject', bound: 'trace', domain: 'clause' } }, 'clause'],
  [{ relation: 'local A-binding', anchors: { binder: 'subject', anaphoricTrace: 'trace', localDomain: 'clause' } }, 'clause'],
  [{ relation: 'Binding', anchors: { binder: 'subject', bound: 'trace', domain: 'domain' } }, 'domain']
]) {
  for (const [width, height] of [[1600, 1020], [390, 844]]) {
    test(`${relation.relation} in ${domain}, ${width}px: the full domain fits before and after its relation moment`, () => {
      const stages = [stage([relation])];
      const prepared = prepareReplay({ derivationStages: stages, sentence: 'No student has read this book', includePlayback: true });
      const input = { steps: prepared.playbackSteps, stageIndex: 0, plan: prepared.relationRenderPlan, width, height,
        completedCanvas: prepared.playbackSteps.at(-1).replayCanvasData, plaqueLayout: new Map(),
        includeOverlays: false, includePlaques: false };
      const items = input.plan.frames[0].items.filter(item => item.kind === 'binding-domain');
      assert.equal(items.length, 1);
      assert.equal(items[0].domainNodeId, domain);
      assert(items[0].domainMemberNodeIds.includes('book'), 'the last word remains part of the authored domain');
      const ordinary = buildStageCameraBounds(input);
      const bounds = buildStageCameraBounds({ ...input, includeDomainEnclosures: true });
      const view = availableTreeViewport(width, height, { headerBottom: 80, panelTop: height - 230 });
      const camera = containCamera(preferredFit(ordinary, view), bounds, view);
      const scene = measureStagePlaqueSpace(input);
      let checked = 0;
      for (const { nodes } of scene.scenes) {
        const root = nodes.find(node => node.data.id === domain);
        if (!root) continue;
        const visible = new Set(nodes);
        const rect = bindingDomainTreeRect(root.descendants().filter(node => visible.has(node)));
        if (!rect) continue;
        const ellipse = bindingDomainEllipse(rect), ink = bindingEllipseBounds(ellipse);
        contains(bounds, ink, 'stage reservation contains the ellipse');
        contains({ minX: view.left, minY: view.top, maxX: view.right, maxY: view.bottom }, {
          minX: camera.x + ink.minX * camera.k, maxX: camera.x + ink.maxX * camera.k,
          minY: camera.y + ink.minY * camera.k, maxY: camera.y + ink.maxY * camera.k
        }, 'fitted ellipse stays in the available viewport');
        checked++;
      }
      assert(checked > 0);
      assert(prepared.playbackSteps.some(step => step.replayKind === 'relation'));
      assert.deepEqual(buildStageCameraBounds({ ...input, includeDomainEnclosures: true,
        steps: [...prepared.playbackSteps].reverse() }), bounds, 'Replay traversal does not change the reserved camera');
    });
  }
}

test('a fitting domain retains the accepted camera; user zoom preserves all enclosure geometry', () => {
  const rect = { x: 300, y: 300, width: 300, height: 400 }, ellipse = bindingDomainEllipse(rect);
  const camera = { x: 0, y: 0, k: 1 }, view = { left: 0, top: 0, right: 1000, bottom: 1000 };
  assert.equal(containCamera(camera, bindingEllipseBounds(ellipse), view), camera);
  for (const k of [0.08, 0.5, 2.5]) {
    const zoom = d3.zoomIdentity.translate(120, -80).scale(k);
    for (const point of [[rect.x, rect.y], [rect.x + rect.width, rect.y + rect.height]]) {
      const screen = zoom.apply(point), center = zoom.apply([ellipse.cx, ellipse.cy]);
      assert(((screen[0] - center[0]) / (ellipse.rx * k)) ** 2
        + ((screen[1] - center[1]) / (ellipse.ry * k)) ** 2 < 1);
    }
  }
});

test('long labels and wide-script terminal text remain inside the reserved domain', () => {
  const root = d3.hierarchy({ id: 'domain', label: 'A very long authored category label with several features',
    children: [{ id: 'last', label: 'N', word: '語語語語語語語語語語語語' }] });
  root.x = 100; root.y = 0; root.children[0].x = 500; root.children[0].y = 1000;
  const measure = text => [...text].reduce((width, c) => width + (/語/u.test(c) ? 42 : 24), 0);
  const rect = bindingDomainTreeRect(root.descendants(), measure);
  assert(rect.y < -52, 'all wrapped category lines are reserved');
  assert(rect.x + rect.width >= 500 + 12 * 56 / 2, 'terminal measurement follows its rendered font size');
  assert(rect.y + rect.height >= 1115, 'terminal baseline is inside the domain');
});

const rect = { x: 2544, y: 358, width: 2996, height: 1696 };
const insidePlaque = { x: 2158, y: 578, width: 360, height: 110 };
const cornerDistances = (ellipse, box, pad = 0) => [box.x - pad, box.x + box.width + pad]
  .flatMap(x => [box.y - pad, box.y + box.height + pad].map(y =>
    ((x - ellipse.cx) / ellipse.rx) ** 2 + ((y - ellipse.cy) / ellipse.ry) ** 2));

test('a subject plaque inside its binding domain cannot peek across the ellipse', () => {
  const ordinary = bindingDomainEllipse(rect);
  assert(Math.min(...cornerDistances(ordinary, insidePlaque)) < 1);
  assert(Math.max(...cornerDistances(ordinary, insidePlaque)) > 1, 'reproduce the Mandarin subject plaque crossing');
  const enclosed = bindingDomainEllipse(rect, [insidePlaque]);
  assert(Math.max(...cornerDistances(enclosed, insidePlaque, 8)) <= 1 + 1e-12);
  assert.equal(enclosed.cx, ordinary.cx);
  assert.equal(enclosed.cy, ordinary.cy);
  assert(enclosed.rx / ordinary.rx < 1.02, 'only the required small enclosure clearance changes');
  for (const k of [0.08, 0.5, 2.5]) {
    const project = box => ({ x: box.x * k + 120, y: box.y * k - 80, width: box.width * k, height: box.height * k });
    const ellipse = { cx: enclosed.cx * k + 120, cy: enclosed.cy * k - 80, rx: enclosed.rx * k, ry: enclosed.ry * k };
    assert(Math.max(...cornerDistances(ellipse, project(insidePlaque))) < 1, 'zoom preserves the clearance');
  }
});

test('fitting annotations and outside plaques retain the accepted ellipse exactly', () => {
  const ordinary = bindingDomainEllipse(rect);
  assert.deepEqual(bindingDomainEllipse(rect, [{ x: ordinary.cx - 100, y: ordinary.cy - 50, width: 200, height: 100 }]), ordinary);
  assert.deepEqual(bindingDomainEllipse(rect, [{ x: ordinary.cx - ordinary.rx - 150, y: ordinary.cy, width: 200, height: 100 }]), ordinary);
});

test('an outside topic annotation is not pulled into the authored IP enclosure', () => {
  const items = [
    { kind: 'node-plaque', anchorNodeIds: ['subject'] },
    { kind: 'node-plaque', anchorNodeIds: ['topic'] },
    { kind: 'node-plaque', anchorNodeIds: ['subject', 'topic'] },
    { kind: 'directed-path', fromNodeId: 'subject' }
  ];
  const placements = new Map(items.map((_, index) => [index, { ...insidePlaque, x: insidePlaque.x + index }]));
  assert.deepEqual(bindingDomainPlaques(['ip', 'subject', 'pronoun'], items, placements), [placements.get(0)]);
});

test('actual domain ink can exclude an ancestor that the padded rectangle ellipse captured', () => {
  const domain = { x: 0, y: 200, width: 1600, height: 1200 };
  const members = [
    { x: 760, y: 200, width: 80, height: 50 },
    { x: 0, y: 700, width: 100, height: 50 },
    { x: 1500, y: 1300, width: 100, height: 100 }
  ];
  const ancestors = [{ x: 770, y: 40, width: 60, height: 50 }];
  const plaque = { x: 40, y: 780, width: 260, height: 100 };
  const old = bindingDomainEllipse(domain, [plaque]);
  assert(Math.max(...cornerDistances(old, ancestors[0])) < 1, 'reproduce the included ancestor');
  const result = bindingDomainEllipse(domain, [plaque], members, ancestors);
  assert.notDeepEqual(result, old);
  for (const member of [...members, plaque]) assert(Math.max(...cornerDistances(result, member, 8)) < 1 + 1e-10);
  assert(Math.min(...cornerDistances(result, ancestors[0])) > 1, 'the complete ancestor label stays outside');
});

test('clear accepted domains retain their exact ellipse and impossible exclusions retain their established drawing', () => {
  const members = [{ x: rect.x + 100, y: rect.y + 100, width: 100, height: 100 }];
  const accepted = bindingDomainEllipse(rect, [insidePlaque]);
  assert.deepEqual(bindingDomainEllipse(rect, [insidePlaque], members,
    [{ x: accepted.cx, y: accepted.cy - accepted.ry - 200, width: 100, height: 100 }]), accepted);
  assert.deepEqual(bindingDomainEllipse(rect, [insidePlaque], members, members), accepted,
    'an exclusion intersecting authored member ink cannot produce a misleading replacement');
});

test('an asymmetric binding domain can shift its ellipse center instead of widening empty sides', () => {
  const domain = { x: 0, y: 200, width: 1600, height: 1200 };
  const members = [
    { x: 600, y: 200, width: 80, height: 50 },
    { x: 0, y: 700, width: 100, height: 50 },
    { x: 950, y: 1250, width: 100, height: 100 },
    { x: 1500, y: 750, width: 100, height: 100 }
  ];
  const ancestor = { x: 1000, y: 40, width: 60, height: 50 };
  const accepted = bindingDomainEllipse(domain);
  const ellipse = bindingDomainEllipse(domain, [], members, [ancestor]);
  assert.notEqual(ellipse.cx, accepted.cx, 'the center can follow the actual domain contour');
  assert(ellipse.rx <= accepted.rx, 'ancestor exclusion does not create a wider oval');
  for (const member of members) assert(Math.max(...cornerDistances(ellipse, member, 8)) <= 1 + 1e-10);
  assert(Math.min(...cornerDistances(ellipse, ancestor)) > 1);
});

test('a small-scale browser ink box cannot clip the normal glyph envelope after zoom', () => {
  const rect = { x: 0, y: 200, width: 1600, height: 1150 };
  const measured = [
    { x: 760, y: 200, width: 80, height: 38 },
    { x: 0, y: 700, width: 100, height: 38 },
    { x: 900, y: 1300, width: 100, height: 50 }
  ];
  const normalGlyph = { x: 900, y: 1285, width: 110, height: 100 };
  const ancestor = { x: 770, y: 40, width: 60, height: 50 };
  const undermeasured = bindingDomainEllipse(rect, [], measured, [ancestor]);
  assert(Math.max(...cornerDistances(undermeasured, normalGlyph)) > 1, 'reproduce the Korean glyph changing its reported height on zoom');
  const reserved = bindingDomainEllipse(rect, [], [...measured, normalGlyph], [ancestor]);
  assert(Math.max(...cornerDistances(reserved, normalGlyph, 8)) < 1 + 1e-10);
  assert(Math.min(...cornerDistances(reserved, ancestor)) > 1);
});

// The control dependency is painted after fitting as a dashed orthogonal elbow
// between the measured labels (bindingRefinements.ts, refineControlRelation),
// read here independently of the allocator's estimate: up from just above the
// controllee's label, across, then up to just below the controller's label.
const elbow = (controller, controllee) => {
  const from = { x: controller.x + controller.width / 2, y: controller.y + controller.height / 2 };
  const to = { x: controllee.x + controllee.width / 2, y: controllee.y + controllee.height / 2 };
  const elbowY = Math.max(from.y + 128, Math.min(to.y - 92, from.y + Math.abs(to.y - from.y) * 0.58));
  return [{ x: to.x, y: controllee.y - 12 }, { x: to.x, y: elbowY }, { x: from.x, y: elbowY },
    { x: from.x, y: controller.y + controller.height + 40 }];
};
// The 7.4-unit dashed stroke enters a plaque when its centre line comes within half of it.
const runsInto = (route, rect, half = 3.7) => route.slice(1).some((point, index) => {
  const start = route[index];
  const left = Math.min(start.x, point.x) - half, right = Math.max(start.x, point.x) + half;
  const top = Math.min(start.y, point.y) - half, bottom = Math.max(start.y, point.y) + half;
  return left < rect.x + rect.width && right > rect.x && top < rect.y + rect.height && bottom > rect.y;
});

// "Mia seems to want to leave.": after raising, the PF plaque of "seems" sat on
// the elbow from PRO up to Mia. In the restated chains, the theta grid of "want" did.
const cases = [
  ['movement/clause-context.json#/cases/0', [32, 40]],
  ['movement/restated-chains.json#/0', [25, 59]]
];
for (const [id, [first, last]] of cases) test(`plaques keep clear of the painted control dependency (${id})`, () => {
  const visual = prepareVisualRecord(fixtureRecord(id));
  const plan = visual.prepared.relationRenderPlan, steps = visual.prepared.playbackSteps;
  const frames = layoutVisualFrames(visual, [VIEWPORTS[0]], { steps: Array.from({ length: last - first + 1 }, (_, i) => first + i) });
  assert.equal(frames.length, last - first + 1);
  for (const frame of frames) {
    const items = plan.frames[steps[frame.frame - 1].replayFrameIndex].items;
    const controls = frame.marks.filter(mark => mark.type === 'shape-path' && mark.shapeStyle === 'control'
      && items[mark.itemIndex].familyId === 'control.dependency');
    assert(controls.length, `frame ${frame.frame} shows the control dependency`);
    const label = nodeId => frame.texts.find(text => text.kind === 'category' && text.nodes[0] === nodeId)?.boxes[0];
    for (const mark of controls) {
      const { fromNodeId, toNodeId } = items[mark.itemIndex];
      const route = elbow(label(fromNodeId), label(toNodeId));
      for (const plaque of frame.plaques) assert(!runsInto(route, plaque.rect),
        `frame ${frame.frame}: the control dependency runs through ${plaque.id}`);
    }
  }
});

describe('Control without domain', () => {
  const leaf = (id, label, word, extra = {}) => ({ id, label, word, ...extra });
  const forest = [{ id: 'tp', label: 'TP', children: [leaf('mia', 'DP', 'Mia'),
    { id: 'vp', label: 'VP', children: [leaf('tried', 'V', 'tried'), { id: 'cp', label: 'CP', children: [
      leaf('pro', 'DP', 'PRO', { silent: true }), leaf('leave', 'VP', 'to leave')] }] }] }];
  const items = relation => compileRelationRenderPlan([{ statement: '', stageRecord: '', relations: [relation], workspaceForest: forest }])
    .frames[0].items.map(item => [item.kind, item.familyId, item.claimTier]);

  // Francis approved on 27 Oct 2026 (relayed by the coordinating agent) that a claim
  // named Control with a controller and controllee but no domain draws like
  // obligatory-control: the Control connector and coindex, without the domain rectangle.
  test('a Control claim without a domain draws the same connector and coindex as obligatory-control', () => {
    const control = items({ relation: 'control', anchors: { controller: 'mia', controllee: 'pro' } });
    assert.deepEqual(control, [['directed-path', 'control.dependency', 1], ['coindex', 'control.dependency', 1]]);
    assert.deepEqual(items({ relation: 'obligatory-control', anchors: { controller: 'mia', controllee: 'pro' } })
      .map(([kind, family]) => [kind, family]), control.map(([kind, family]) => [kind, family]));
    // An authored domain still adds its rectangle; a missing controller still draws nothing.
    assert.deepEqual(items({ relation: 'control', anchors: { controller: 'mia', controllee: 'pro', domain: 'cp' } }).map(([kind]) => kind),
      ['domain-mark', 'directed-path', 'coindex']);
    assert.deepEqual(items({ relation: 'control', anchors: { controllee: 'pro' } }).map(([kind]) => kind), ['fallback']);
  });

  test('a controller that is its own controllee draws nothing, with or without a domain', () => {
    // On 50c09be `control [controller:mia, controllee:mia]` drew a Tier-1 path from Mia to itself;
    // main drew the same self-path once a domain was named.
    for (const anchors of [{ controller: 'mia', controllee: 'mia' }, { controller: 'mia', controllee: 'mia', domain: 'cp' },
      { controller: ['mia'], controllee: ['mia'], domain: 'cp' }]) {
      assert.deepEqual(items({ relation: 'control', anchors }).map(([kind]) => kind), ['fallback'], JSON.stringify(anchors));
    }
  });
});

// Sol n4-39 (center embedding, sol-cfc 27 Oct 2026): the small cat-clause domain
// appears at stage 2, the large rat-clause domain at stage 6's third moment.
// Ranking every domain of the stage turned the cat domain orange at stage 7's
// first step; ranking only revealed domains moved its binding lane at the rat's
// moment and put it outside the rat's. Francis: "Why does it change colour in a
// random frame, it's only supposed to have a different colour if there are multiple."
const scope = (domain, stageIndex, relationIndex, members) => ({
  kind: 'operator-variable-binding', scopeDomainNodeId: domain, appearsAtStage: stageIndex,
  scopeMemberNodeIds: Array.from({ length: members }, (_, index) => `${domain}-m${index}`),
  relationRef: { stageIndex, relationIndex, relation: 'x', anchors: {} }
});
const planOf = frames => ({ frames: frames.map((items, stageIndex) => ({ stageIndex, items })) });
const micro = stageIndex => ({ replayKind: 'micro', replayFrameIndex: stageIndex });
const moment = (stageIndex, relationIndex) => ({ replayKind: 'relation', replayFrameIndex: stageIndex,
  replayRelationIdentity: { stageIndex, relationIndex } });
const revealedAt = (item, step, played) => item.appearsAtStage < step.replayFrameIndex
  || item.relationRef.stageIndex === step.replayFrameIndex && played.has(item.relationRef.relationIndex);

/** Each step's paint of every domain on screen, as the renderer reveals them. */
function paintedSteps(plan, steps) {
  return steps.map((step, stepIndex) => {
    const played = new Set(steps.slice(0, stepIndex + 1).filter(other => other.replayKind === 'relation'
      && other.replayRelationIdentity.stageIndex === step.replayFrameIndex).map(other => other.replayRelationIdentity.relationIndex));
    const items = plan.frames[step.replayFrameIndex].items;
    const paint = scopeDomainPaint(plan, step.replayFrameIndex, steps, stepIndex);
    return new Map(items.flatMap((item, itemIndex) => revealedAt(item, step, played)
      ? [[item.scopeDomainNodeId, paint.get(itemIndex)]] : []));
  });
}
/** Every change in a shown domain's paint between adjacent steps. */
const changes = (painted, fields) => painted.slice(1).flatMap((now, index) => [...now].flatMap(([domain, paint]) => {
  const before = painted[index].get(domain);
  return before && fields.some(field => before[field] !== paint[field]) ? [`${index}->${index + 1} ${domain}`] : [];
}));

const cat = scope('cat', 0, 0, 12), rat = scope('rat', 1, 2, 30);
const n439 = planOf([[cat], [cat, rat], [cat, rat]]);
const n439Steps = [micro(0), moment(0, 0), micro(0), micro(1), moment(1, 0), moment(1, 1), moment(1, 2), micro(2), moment(2, 0)];

test('a later domain never moves a shown domain\'s hull or lane, and the larger domain stays outside', () => {
  const painted = paintedSteps(n439, n439Steps);
  assert.deepEqual(changes(painted, ['rank', 'count']), []);
  const together = painted.at(-1);
  assert.ok(together.get('rat').rank < together.get('cat').rank, 'the larger domain takes the outer hull padding');
  const laneOffset = ({ rank, count }) => count - rank - 1;
  assert.ok(laneOffset(together.get('rat')) > laneOffset(together.get('cat')), 'and the outer binding lane');
});

test('a shown domain keeps its colour while others appear; one domain alone is the base colour', () => {
  const painted = paintedSteps(n439, n439Steps);
  assert.deepEqual(changes(painted, ['colourSlot']), []);
  assert.deepEqual(painted.map(step => step.get('cat')?.colourSlot), [undefined, 0, 0, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual(painted.map(step => step.get('rat')?.colourSlot), [undefined, undefined, undefined, undefined, undefined, undefined, 1, 1, 1]);
});

test('a domain left alone when another retires returns to the base colour at that step, and only then', () => {
  const a = scope('a', 0, 0, 10), b = scope('b', 1, 0, 20), c = scope('c', 2, 1, 5);
  const plan = planOf([[a], [a, b], [b, c]]);
  const steps = [moment(0, 0), moment(1, 0), micro(2), moment(2, 1)];
  const painted = paintedSteps(plan, steps);
  assert.deepEqual(changes(painted, ['rank', 'count']), []);
  // Francis: "it's only supposed to have a different colour if there are multiple".
  assert.deepEqual(painted.map(step => Object.fromEntries([...step].map(([domain, paint]) => [domain, paint.colourSlot]))),
    [{ a: 0 }, { a: 0, b: 1 }, { b: 0 }, { b: 0, c: 1 }]);
  assert.deepEqual(changes(painted, ['colourSlot']), ['1->2 b'], 'b recolours only at the step that retires a');
});

test('colour follows played order, not authored relation order', () => {
  const early = scope('early', 0, 1, 10), late = scope('late', 0, 0, 10);
  const painted = paintedSteps(planOf([[late, early]]), [moment(0, 1), moment(0, 0)]);
  assert.deepEqual([...painted.at(-1)].map(([domain, paint]) => [domain, paint.colourSlot]).sort(), [['early', 0], ['late', 1]]);
});

test('two items on one domain node are one domain', () => {
  const first = scope('d', 0, 0, 10), restated = scope('d', 0, 1, 10), other = scope('e', 1, 0, 30);
  const painted = paintedSteps(planOf([[first, restated], [first, restated, other]]), [moment(0, 0), moment(0, 1), moment(1, 0)]);
  assert.deepEqual(changes(painted, ['colourSlot', 'rank', 'count']), []);
  assert.deepEqual(painted.at(-1).get('e'), { rank: 0, count: 2, colourSlot: 1 });
  assert.deepEqual(painted.at(-1).get('d'), { rank: 1, count: 2, colourSlot: 0 });
});

test('a domain a later movement carries stays one domain, before and after its movement moment', () => {
  // The relation plan carries a persisted domain as the occurrence the movement
  // lands, with the transfer; the renderer shows the earlier occurrence until
  // the movement's moment (renderPlan.ts, resolveDisplayedTrajectoryAttachments).
  const moved = scope('d', 0, 0, 10), other = scope('e', 0, 1, 20);
  const carried = { ...scope('d2', 0, 0, 10),
    occurrenceTransfers: [{ fromNodeId: 'd', toNodeId: 'd2', stageIndex: 1, relationIndex: 1 }] };
  const plan = planOf([[moved, other], [carried, other]]);
  const steps = [moment(0, 0), moment(0, 1), micro(1), moment(1, 0), moment(1, 1)];
  const painted = steps.map((step, stepIndex) => [...scopeDomainPaint(plan, step.replayFrameIndex, steps, stepIndex).values()]);
  assert.deepEqual(painted.slice(1), Array(4).fill([{ rank: 1, count: 2, colourSlot: 0 }, { rank: 0, count: 2, colourSlot: 1 }]));
});
