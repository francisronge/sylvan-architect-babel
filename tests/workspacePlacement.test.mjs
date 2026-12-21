import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import * as d3 from 'd3';
import { reserveWorkspaceAttachments } from '../replay/workspacePlacement.ts';
import { applyVizIds, getNodeId } from '../replay/displayIdentity.ts';
import { layoutSyntaxTree } from '../replay/treeLayout.ts';
import {
  reserveCompleteComponentLifetime,
  workspaceComponentLifetimeSeeds
} from '../replay/workspaceComponentLifetime.ts';
import { rigidPoseGraph } from '../replay/workspacePoseGraph.ts';
import { placeRigidGroups } from '../replay/workspacePosePlacement.ts';
import { workspaceAlternateSeeds, WORKSPACE_ALTERNATE_SEED_LIMIT } from '../replay/workspaceAlternateSeeds.ts';

const node = (id, children = []) => ({ id, label: id, ...(children.length ? { children } : {}) });
const forest = (...children) => ({ ...node('workspace', children), replayOrigin: { kind: 'workspace' } });
function scenario({ changedChild = false, ambiguous = false, attached = true, relation = true } = {}) {
  const earlier = forest(node('a'), node('loose'));
  const before = forest(node('r', [node('a'), node('b')]), node('loose'));
  const component = node('r', [node('lower'), node(changedChild ? 'replacement' : 'b')]);
  const after = forest(attached ? node('parent', [node('a'), component]) : component, node('loose'));
  const later = forest(node('r', [node('lower'), node('new-child')]), node('loose'));
  const links = [{ authoredRelationKey: '1:0', priorSourceNodeId: 'a', witnessNodeId: 'lower' }];
  if (ambiguous) links.push({ authoredRelationKey: '1:0', priorSourceNodeId: 'a', witnessNodeId: 'b' });
  const steps = [earlier, before, after, later].map((canvas, i) => ({
    replayCanvasData: canvas, replayFrameIndex: i < 2 ? 0 : i - 1,
    replayStageStepIndex: i === 1 ? 1 : 0,
    replayKind: i === 0 ? 'micro' : i === 1 ? 'macro' : i === 2 && relation ? 'relation' : 'micro',
    replayVisibleNodeIds: d3.hierarchy(canvas).descendants().filter(n => n.data.id !== 'workspace').map(n => n.data.id),
    replayRelationLinks: i >= 2 ? links : []
  }));
  const raw = [
    { a: [10, 20], loose: [200, 0] },
    { r: [20, 0], a: [10, 20], b: [30, 20], loose: [200, 0] },
    { parent: [100, 0], a: [80, 20], r: [120, 20], lower: [90, 60], b: [150, 60], replacement: [150, 60], loose: [200, 0] },
    { r: [220, 0], lower: [200, 20], 'new-child': [240, 20], loose: [300, 0] }
  ];
  const originals = new Map(steps.map((step, i) => [step.replayCanvasData,
    new Map(Object.entries(raw[i]).map(([id, [x, y]]) => [id, { x, y }]))]));
  const sizes = new Map([[0, [400, 200]], [1, [500, 200]], [2, [600, 200]]]);
  const baseline = stage => new Map(steps.filter(s => s.replayFrameIndex === stage)
    .map(s => [s.replayCanvasData, originals.get(s.replayCanvasData)]));
  const positions = (index, maps, direction) => {
    const step = steps[index], root = d3.hierarchy(step.replayCanvasData); applyVizIds(root);
    const visible = new Set(step.replayVisibleNodeIds);
    return new Map(layoutSyntaxTree(root, sizes.get(step.replayFrameIndex), direction, maps.get(step.replayCanvasData), visible)
      .descendants().filter(n => visible.has(getNodeId(n))).map(n => [getNodeId(n), { x: n.x, y: n.y }]));
  };
  return { steps, sizes, originals, baseline, positions };
}

for (const direction of ['ltr', 'rtl']) test(`${direction}: reservation translates the component's own geometry from first selection through attachment`, () => {
  const { steps, sizes, originals, baseline, positions } = scenario();
  const unchanged = JSON.stringify(steps), oldCoordinates = structuredClone(originals);
  const plan = reserveWorkspaceAttachments({ steps, sizes, direction, coordinatesForStage: baseline });
  const selection = positions(0, plan, direction), before = positions(1, plan, direction), after = positions(2, plan, direction);
  assert.deepEqual(selection.get('a'), before.get('a'), 'selection starts at its later location');
  assert.deepEqual(before.get('a'), after.get('lower'), 'old place belongs to the exact lower witness');
  assert.deepEqual(before.get('r'), after.get('r'), 'the enclosing component does not jump');
  assert.deepEqual(before.get('b'), after.get('b'), 'untouched sister stays fixed');
  assert.equal(Math.abs(after.get('b').x - after.get('lower').x), 20, 'original width survives the wider future scene');
  assert.equal(after.get('b').y - after.get('r').y, 20, 'future ranks do not stretch current branches');
  const attachmentPoints = points => new Map([...points].filter(([id]) => id !== 'loose'));
  assert.deepEqual(attachmentPoints(plan.get(steps[3].replayCanvasData)),
    attachmentPoints(originals.get(steps[3].replayCanvasData)), 'a changed attachment ends its component reservation');
  for (let index = 1; index < steps.length; index++) {
    assert.deepEqual(positions(index, plan, direction).get('loose'), selection.get('loose'),
      'the separate unchanged workspace remains fixed throughout its lifetime');
  }
  assert.deepEqual(originals, oldCoordinates, 'baseline maps are immutable');
  assert.equal(JSON.stringify(steps), unchanged, 'visibility, records and timing are immutable');
  assert.deepEqual(reserveWorkspaceAttachments({ steps: [...steps].reverse(), sizes: new Map([...sizes].reverse()), direction, coordinatesForStage: baseline }),
    plan, 'measurement order cannot change the plan');
});

for (const [name, options] of [
  ['changed topology', { changedChild: true }],
  ['ambiguous lower witness', { ambiguous: true }],
  ['still independent workspace', { attached: false }],
  ['ordinary construction boundary', { relation: false }]
]) test(`${name} rejects attachment reservation while keeping the independent workspace stable`, () => {
  const { steps, sizes, originals, baseline, positions } = scenario(options);
  const originalSteps = JSON.stringify(steps), originalCoordinates = structuredClone(originals);
  const plan = reserveWorkspaceAttachments({ steps, sizes, direction: 'ltr', coordinatesForStage: baseline });
  const before = positions(1, plan, 'ltr'), after = positions(2, plan, 'ltr');
  const separate = (a, b) => Math.hypot(a.x - b.x, a.y - b.y) > 1e-6;
  // Rejecting this correspondence must not prevent the general planner from
  // repairing unrelated motion elsewhere in the same synthetic sequence.
  assert(separate(before.get('a'), after.get('lower')), 'an invalid pairing cannot inherit the source slot');
  if (options.ambiguous) assert(separate(before.get('a'), after.get('b')), 'neither ambiguous witness inherits the source slot');
  if (options.changedChild) assert.deepEqual(before.get('a'), after.get('a'), 'the surviving source stays fixed');
  if (options.attached === false) assert.deepEqual(before.get('b'), after.get('b'), 'the unchanged sister stays fixed');
  if (options.ambiguous || options.relation === false) {
    for (const [canvas, coordinates] of originals) {
      for (const [id, point] of coordinates) if (id !== 'loose') {
        assert.deepEqual(plan.get(canvas).get(id), point, `${name}: ${id} does not receive an attachment reservation`);
      }
    }
  }
  const source = positions(0, plan, 'ltr').get('loose');
  for (let index = 1; index < steps.length; index++) {
    assert.deepEqual(positions(index, plan, 'ltr').get('loose'), source,
      'unrelated selection and topology changes cannot teleport the independent workspace');
  }
  assert.deepEqual(originals, originalCoordinates);
  assert.equal(JSON.stringify(steps), originalSteps);
});

const leaf = (id, extra = {}) => ({ id, label: id, ...extra });
const branch = (id, children) => ({ id, label: id, children });
function example({ direction = 'ltr', changedWord = false, changedSilence = false, wrongOwner = false, relation = false, priorOwner = false } = {}) {
  const inner = prior => branch('inner', [leaf('word', {
    word: changedWord && prior ? 'old' : 'current', ...(changedSilence && prior ? { silent: true } : {}),
  })]);
  const left = prior => branch('left', [inner(prior)]);
  const right = () => branch('right', [leaf('rightWord')]);
  const together = () => branch('parent', [left(false), right()]);
  const canvases = [branch('forest', [inner(true), right()]), branch('forest', [priorOwner ? branch('oldOwner', [left(true)]) : left(true), right()]),
    together(), branch('forest', [together(), leaf('selected')])];
  const base = new Map();
  const scenes = canvases.map((canvas, index) => {
    const root = d3.hierarchy(canvas); applyVizIds(root);
    const coordinates = new Map(root.descendants().map(node => {
      const id = getNodeId(node);
      const rank = id === 'parent' ? 0 : ['left', 'right'].includes(id) ? 1
        : ['inner', 'rightWord'].includes(id) ? 2 : id === 'word' ? 3 : 0;
      const x = ['left', 'inner', 'word'].includes(id) ? 500 : id.startsWith('right') ? 4000 : 7000;
      return [id, { x: direction === 'rtl' ? 10000 - x : x, y: rank * (index === 3 ? 101 : 100) }];
    }));
    base.set(canvas, coordinates);
    const nodes = new Map(root.descendants().filter(node => getNodeId(node) !== 'forest').map(node => {
      const point = coordinates.get(getNodeId(node));
      return [getNodeId(node), Object.assign(node, { x: direction === 'rtl' ? 10000 - point.x : point.x, y: point.y })];
    }));
    return { canvas, nodes, coordinates, size: [10000, 3000], step: index === 2 && relation
      ? { replayKind: 'relation', replayRelationIdentity: { stageIndex: 1, relationIndex: 0 }, replayRelationLinks: [] }
      : { replayKind: 'micro', operation: index === 2 ? 'ExternalMerge' : index === 3 ? 'LexicalSelect' : 'Project',
        targetNodeId: index === 2 ? wrongOwner ? 'other' : 'parent' : index === 1 ? 'left' : index === 0 ? 'inner' : 'selected' } };
  });
  const render = (scene, coordinates) => {
    const root = d3.hierarchy(scene.canvas); applyVizIds(root);
    return root.descendants().filter(node => scene.nodes.has(getNodeId(node))).map(node => {
      const point = coordinates.get(getNodeId(node));
      return Object.assign(node, { x: direction === 'rtl' ? 10000 - point.x : point.x, y: point.y });
    });
  };
  const authored = JSON.stringify(canvases);
  const result = reserveCompleteComponentLifetime(scenes, base, direction, 3, 'right', render, { throughRelations: true });
  assert.equal(JSON.stringify(canvases), authored);
  return { points: index => result.get(canvases[index]), base: index => base.get(canvases[index]) };
}
for (const direction of ['ltr', 'rtl']) {
  test(`${direction}: a reconciled wrapper keeps its complete sibling contour through earlier construction`, () => {
    const { points, base } = example({ direction });
    for (const id of ['left', 'inner', 'word']) assert.deepEqual(points(1).get(id), points(2).get(id));
    for (const id of ['inner', 'word']) assert.deepEqual(points(0).get(id), points(1).get(id));
    assert.equal(points(0).get('word').y - points(0).get('inner').y, 101);
    assert.equal(base(0).get('word').y - base(0).get('inner').y, 100);
    for (const id of ['left', 'inner', 'word']) assert.equal(points(1).get(id).x, base(1).get(id).x);
  });
  for (const [name, option] of [['changed pronunciation', { changedWord: true }],
    ['changed silence', { changedSilence: true }], ['unowned wrapper', { wrongOwner: true }],
    ['relation moment', { relation: true }], ['previously contained fragment', { priorOwner: true }]]) test(`${direction}: ${name} cannot reserve an ordinary unchanged sibling contour`, () => {
    const { points, base } = example({ direction, ...option });
    for (const id of ['left', 'inner', 'word']) assert.deepEqual(points(1).get(id), base(1).get(id));
  });
}

describe('Rank continuity', () => {
  function example({ sister = () => branch('sister', [branch('sisterCore', [leaf('sisterWord')])]),
    singleRank = false, hiddenIsland = false, finalY = (node) => node.depth * 101 } = {}) {
    const full = () => singleRank ? leaf('source', { word: 'speak' }) : branch('source', [leaf('sourceWord', { word: 'speak' })]);
    const before = branch('predicate', [sister(), branch('core', [leaf('host'), full()])]);
    const after = () => branch('predicate', [sister(), branch('core', [branch('complexHead', [leaf('host'), branch('landing', [leaf('landingWord', { word: 'speak' })])]), leaf('source', { silent: true })])]);
    if (singleRank) {
      before.children = [leaf('sister'), full()];
    }
    const post = after();
    if (singleRank) post.children = [leaf('sister'), branch('complexHead', [leaf('host'), leaf('landing')]), leaf('source', { silent: true })];
    if (hiddenIsland) {
      for (const data of [before, post]) data.children.push(branch('hiddenFuture', [branch('island', [leaf('islandWord')])]));
    }
    const final = structuredClone(post);
    const roots = [before, post, branch('workspace', [final, leaf('newHead')])];
    const base = new Map();
    const scenes = roots.map((canvas, index) => {
      const root = d3.hierarchy(canvas); applyVizIds(root);
      const currentRoot = index === 2 ? root.children[0] : root;
      const rankOffset = currentRoot.depth;
      const coordinates = new Map(root.descendants().map(node => {
        const id = getNodeId(node), relative = { ...node, depth: node.depth - rankOffset };
        const x = id.startsWith('sister') ? 200 : id.startsWith('source') ? 1400 : id.startsWith('island') ? 4000 : id === 'newHead' ? 6000 : 900;
        const y = index === 2 ? finalY(relative) : relative.depth * 100;
        return [id, { x: x + (index === 2 && id !== 'newHead' ? 40 : 0), y }];
      }));
      const nodes = new Map(root.descendants().filter(node => !['workspace', 'hiddenFuture'].includes(getNodeId(node))).map(node => {
        Object.assign(node, coordinates.get(getNodeId(node)));
        return [getNodeId(node), node];
      }));
      base.set(canvas, coordinates);
      const step = index === 1 ? {
        replayKind: 'relation', replayRelationIdentity: { stageIndex: 1, relationIndex: 0 },
        replayRelationLinks: [{ authoredRelationKey: '1:0', renderFamily: 'trajectory', priorSourceNodeId: 'source', witnessNodeId: 'source', targetNodeId: 'landing' }]
      } : { replayKind: 'micro', operation: index === 2 ? 'LexicalSelect' : 'ExternalMerge', targetNodeId: index === 2 ? 'newHead' : 'predicate' };
      return { canvas, coordinates, nodes, size: [8000, 3000], step };
    });
    const render = (scene, coordinates) => {
      const root = d3.hierarchy(scene.canvas); applyVizIds(root);
      return root.descendants().filter(node => scene.nodes.has(getNodeId(node))).map(node => Object.assign(node, coordinates.get(getNodeId(node))));
    };
    const result = reserveCompleteComponentLifetime(scenes, base, 'ltr', 2, 'predicate', render, { throughRelations: true });
    return { base, scenes, result, points: index => result.get(scenes[index].canvas) };
  }

  test('a later complete workspace supplies one coherent current grid through an earlier head change', () => {
    const { points, base, scenes } = example();
    const before = points(0);
    assert.equal(before.get('sister').y, 101);
    assert.equal(before.get('core').y, 101, 'current sisters share a row');
    assert.equal(before.get('host').y, 202);
    assert.equal(before.get('source').y, 202);
    assert.equal(before.get('sourceWord').y, 303, 'full earlier source retains a complete one-rank stem');
    assert.equal(before.get('sourceWord').x - before.get('source').x, 0, 'vertical reconciliation does not bend the source stem');
    for (const id of scenes[1].nodes.keys()) assert.deepEqual(points(1).get(id), points(2).get(id), `${id} remains fixed during unrelated selection`);
    assert.equal(base.get(scenes[0].canvas).get('core').y, 100, 'source reservations remain immutable');
  });

  test('inconsistent retained ranks do not produce an invented compromise grid', () => {
    const { points } = example({ finalY: node => node.data.id === 'sisterWord' ? 320 : node.depth * 101 });
    assert.equal(points(0).get('core').y, 100, 'an unreserved current branch is not rescaled from conflicting samples');
  });

  test('a single retained rank cannot establish new spacing for the current parent', () => {
    const { points } = example({ singleRank: true, finalY: node => node.depth * 100 + 25 });
    assert.equal(points(0).get('predicate').y, 0);
    assert.equal(points(0).get('sister').y, 125);
    assert.equal(points(0).get('source').y, 125);
  });

  test('an invisible future parent keeps a separate visible island outside the current grid', () => {
    const { points, base, scenes } = example({ hiddenIsland: true });
    assert.equal(points(0).get('core').y, 101);
    for (const id of ['island', 'islandWord']) assert.deepEqual(points(0).get(id), base.get(scenes[0].canvas).get(id));
  });
});

describe('Workspace pose graph', () => {
  const atom = (id, incarnation) => ({ id, incarnation, children: [], members: new Map([[id, { x: 0, y: 0 }]]), obstacles: [] });
  const branch = (id, incarnation, children, slots) => ({ id, incarnation, children, members: new Map([[id, { x: 0, y: 0 }], ...children.flatMap((child, i) => [...child.members].map(([name, p]) => [name, { x: p.x + slots[i], y: p.y + 100 }]))]), obstacles: [] });
  const frame = (roots, step = {}) => {
      const nodes = new Map(), visit = node => { nodes.set(node.id, node); node.children.forEach(visit); };
      roots.forEach(visit);
      return { roots, nodes, step: { replayCanvasData: {}, replayKind: 'micro', operation: 'LexicalSelect', ...step } };
  };
  test('a newly selected loose head cannot break the existing component pose lifetime', () => {
      const a = atom('a', 0), word = atom('word', 1), root = branch('root', 2, [a, word], [-100, 100]), head = atom('head', 3);
      const graph = rigidPoseGraph([frame([root]), frame([head, root])]);
      assert.equal(graph.conflicts.length, 0);
      const before = graph.union.find(graph.variables[0].get('root')), after = graph.union.find(graph.variables[1].get('root'));
      assert.equal(before.group, after.group);
      assert.deepEqual(before.offset, after.offset);
  });
  test('two contradictory unchanged bystanders reject an independently reflowed changing shell', () => {
      const a = atom('a', 0), b = atom('b', 1), left = branch('root', 2, [a, b], [-100, 100]), right = branch('root', 3, [a, b], [-150, 150]);
      const graph = rigidPoseGraph([frame([left]), frame([right])]);
      assert.ok(graph.conflicts.length > 0);
      assert.ok(graph.conflicts.every(item => item.distance > 0));
      assert.ok(graph.constraints.some(item => item.id === 'a'));
      assert.ok(graph.constraints.some(item => item.id === 'b'));
  });
  test('an actual new ordinary merge permits both complete incoming components to translate rigidly', () => {
      const a = atom('a', 0), b = atom('b', 1), joined = branch('joined', 2, [a, b], [-100, 100]);
      const graph = rigidPoseGraph([frame([a, b]), frame([joined], { operation: 'ExternalMerge', targetNodeId: 'joined' })]);
      assert.equal(graph.conflicts.length, 0);
      assert.equal(graph.constraints.length, 0);
  });
  test('projecting a new unary head keeps its already selected terminal at its current world position', () => {
      const word = atom('word', 0), head = branch('head', 1, [word], [0]);
      const graph = rigidPoseGraph([frame([word]), frame([head], { operation: 'Project', targetNodeId: 'head' })]);
      assert.equal(graph.conflicts.length, 0);
      assert.equal(graph.constraints.length, 1);
      const a = graph.union.find(graph.variables[0].get('word')), b = graph.union.find(graph.variables[1].get('head'));
      assert.equal(a.group, b.group);
      assert.equal(a.offset.x, b.offset.x);
      assert.equal(a.offset.y, b.offset.y + 100);
  });
  test('a stale trajectory cannot grant the changed shell a stationary-bystander exemption', () => {
      const a = atom('a', 0), b = atom('b', 1), left = branch('root', 2, [a, b], [-100, 100]), right = branch('root', 3, [a, b], [-150, 150]);
      const step = { replayKind: 'relation', replayRelationIdentity: { stageIndex: 2, relationIndex: 0 }, replayRelationLinks: [{ authoredRelationKey: '1:0', renderFamily: 'trajectory', priorSourceNodeId: 'a', witnessNodeId: 'a', targetNodeId: 'b' }] };
      const graph = rigidPoseGraph([frame([left]), frame([right], step)]);
      assert.ok(graph.conflicts.length > 0);
  });
  test('shared canvas relation moments share one immutable placement map', () => {
      const a = atom('a', 0), b = atom('b', 1), root = branch('root', 2, [a, b], [-100, 100]), canvas = {};
      const step = { replayCanvasData: canvas, replayKind: 'relation', replayRelationIdentity: { stageIndex: 1, relationIndex: 0 }, replayRelationLinks: [{ authoredRelationKey: '1:0', renderFamily: 'trajectory', priorSourceNodeId: 'a', witnessNodeId: 'a', targetNodeId: 'b' }] };
      const graph = rigidPoseGraph([frame([root], { replayCanvasData: canvas }), frame([root], step)]);
      assert.equal(graph.union.find(graph.variables[0].get('root')).group, graph.union.find(graph.variables[1].get('root')).group);
      assert.equal(graph.conflicts.length, 0);
  });
  test('owned pronounced lower occurrence does not release its unchanged sibling', () => {
      const a = atom('a', 0), b = atom('b', 1), parent = branch('parent', 2, [a, b], [-100, 100]), landing = atom('landing', 3);
      const step = { replayKind: 'relation', replayRelationIdentity: { stageIndex: 1, relationIndex: 0 }, replayRelationLinks: [{ authoredRelationKey: '1:0', renderFamily: 'trajectory', priorSourceNodeId: 'a', witnessNodeId: 'a', targetNodeId: 'landing' }] };
      const graph = rigidPoseGraph([frame([parent]), frame([parent, landing], step)]);
      assert.equal(graph.conflicts.length, 0);
      assert.ok(graph.constraints.some(item => item.id === 'b'));
      assert.equal(graph.union.find(graph.variables[0].get('parent')).group, graph.union.find(graph.variables[1].get('parent')).group);
      assert.notEqual(graph.union.find(graph.variables[1].get('landing')).group, graph.union.find(graph.variables[1].get('parent')).group);
  });
  test('a new spelling is a stationary point witness without movement ownership', () => {
      const a = atom('word', 0), b = atom('word', 1), graph = rigidPoseGraph([frame([a]), frame([b], { replayKind: 'relation', operation: 'PF' })]);
      assert.equal(graph.conflicts.length, 0);
      assert.equal(graph.constraints.length, 1);
      const first = graph.union.find(graph.variables[0].get('word')), last = graph.union.find(graph.variables[1].get('word'));
      assert.equal(first.group, last.group);
      assert.deepEqual(first.offset, last.offset);
  });
});

describe('Workspace pose preferences', () => {
  const atom = (id, incarnation) => ({ id, incarnation, children: [], obstacles: [], members: new Map([[id, { x: 0, y: 0 }]]) });
  const branch = (id, incarnation, children, slots) => ({ id, incarnation, children, obstacles: [],
    members: new Map([[id, { x: 0, y: 0 }], ...children.flatMap((child, index) => [...child.members].map(([id, p]) =>
      [id, { x: p.x + slots[index].x, y: p.y + slots[index].y }]))]) });
  const frame = (roots, step = {}) => {
    const nodes = new Map();
    const visit = node => { nodes.set(node.id, node); node.children.forEach(visit); }; roots.forEach(visit);
    return { roots, nodes, step: { replayCanvasData: {}, replayKind: 'micro', operation: 'LexicalSelect', ...step } };
  };
  const refs = (...frames) => frames.map(nodes => ({ nodes: Object.entries(nodes).map(([id, [x, y]]) => ({ id, x, y })) }));
  const projection = { operation: 'Project', targetNodeId: 'newHead', sourceNodeIds: ['word'] };

  test('a stable selected word uses one pose before and after its new unary projection', () => {
    const word = atom('word', 0), head = branch('newHead', 1, [word], [{ x: 0, y: 100 + 1 / 3 }]);
    const graph = rigidPoseGraph([frame([word]), frame([head], projection), frame([head])]);
    assert.equal(graph.constraints.some(item => item.frame === 2 && item.id === 'word'), false, 'the Project still owns translation');
    const original = JSON.stringify({ parent: graph.union.parent, offset: graph.union.offset });
    const baseline = refs({ word: [500, 100] }, { newHead: [500, 0], word: [500, 100] }, { newHead: [500, 0], word: [500, 100] });
    for (let repeat = 0; repeat < 2; repeat++) {
      const result = placeRigidGroups(graph, baseline);
      assert.equal(result.accepted, true);
      assert.deepEqual(result.coordinates[0].get('word'), result.coordinates[1].get('word'));
      assert.deepEqual(result.coordinates[1].get('word'), result.coordinates[2].get('word'));
      assert.equal(result.coordinates[1].get('word').y - result.coordinates[1].get('newHead').y, 100 + 1 / 3);
      assert.equal(JSON.stringify({ parent: graph.union.parent, offset: graph.union.offset }), original);
    }
  });

  test('a reference Project which already translates its input keeps that freedom', () => {
    const word = atom('word', 0), head = branch('newHead', 1, [word], [{ x: 0, y: 100 }]);
    const graph = rigidPoseGraph([frame([word]), frame([head], projection)]);
    const result = placeRigidGroups(graph, refs({ word: [0, 100] }, { newHead: [500, 0], word: [500, 100] }));
    assert.equal(result.accepted, true);
    assert.equal(result.coordinates[0].get('word').x, 0); assert.equal(result.coordinates[1].get('word').x, 500);
  });

  test('already stationary complete inputs retain their poses through an owned ordinary merge', () => {
    const word = atom('word', 0), left = branch('left', 1, [word], [{ x: 0, y: 100 }]), right = atom('right', 2);
    const joined = branch('joined', 3, [left, right], [{ x: -200, y: 300 }, { x: 200, y: 300 }]);
    const graph = rigidPoseGraph([frame([left, right]), frame([joined], { operation: 'ExternalMerge', targetNodeId: 'joined' })]);
    assert.equal(graph.constraints.length, 0, 'both inputs remain owned');
    const baseline = refs({ left: [-200, 300], word: [-200, 400], right: [200, 300] },
      { joined: [0, 0], left: [-200, 300], word: [-200, 400], right: [200, 300] });
    const result = placeRigidGroups(graph, baseline);
    assert.equal(result.accepted, true);
    for (const id of ['left', 'word', 'right']) assert.deepEqual(result.coordinates[0].get(id), result.coordinates[1].get(id));
  });

  test('independent complete inputs wait at their merge positions despite unrelated reference placement', () => {
    const word = atom('word', 0), left = branch('left', 1, [word], [{ x: 0, y: 100 }]), right = atom('right', 2);
    const joined = branch('joined', 3, [left, right], [{ x: -200, y: 300 }, { x: 200, y: 300 }]);
    const graph = rigidPoseGraph([frame([left, right]), frame([joined], { operation: 'ExternalMerge', targetNodeId: 'joined' })]);
    const original = JSON.stringify({ parent: graph.union.parent, offset: graph.union.offset });
    const result = placeRigidGroups(graph, refs({ left: [3000, 100], word: [3000, 200], right: [-2000, 500] },
      { joined: [0, 0], left: [-200, 300], word: [-200, 400], right: [200, 300] }));
    assert.equal(result.accepted, true);
    for (const id of ['left', 'word', 'right']) assert.deepEqual(result.coordinates[0].get(id), result.coordinates[1].get(id));
    assert.equal(result.coordinates[0].get('word').y - result.coordinates[0].get('left').y, 100);
    assert.equal(result.coordinates[0].has('joined'), false, 'waiting inputs do not reveal the future parent');
    assert.equal(JSON.stringify({ parent: graph.union.parent, offset: graph.union.offset }), original);
  });

  test('a relation attachment cannot acquire the waiting pose of an ordinary merge', () => {
    const left = atom('left', 0), right = atom('right', 1);
    const joined = branch('joined', 2, [left, right], [{ x: -200, y: 300 }, { x: 200, y: 300 }]);
    const graph = rigidPoseGraph([frame([left, right]), frame([joined], { replayKind: 'relation', operation: 'ExternalMerge', targetNodeId: 'joined' })]);
    const before = JSON.stringify({ parent: graph.union.parent, offset: graph.union.offset });
    const result = placeRigidGroups(graph, refs({ left: [-1000, 100], right: [1000, 500] },
      { joined: [0, 0], left: [-200, 300], right: [200, 300] }));
    assert.equal(result.accepted, true);
    assert.equal(JSON.stringify({ parent: graph.union.parent, offset: graph.union.offset }), before);
    assert.equal(graph.owned[1].size, 0, 'ordinary merge ownership must not be fabricated for a relation');
  });

  for (const changedHead of [false, true]) test(`a movement receiver ${changedHead ? 'does not pin changed material' : 'keeps its unchanged head while the landing moves'}`, () => {
    const source = atom('source', 0), head = atom('head', 1), bystander = atom('bystander', 2);
    const host = branch('host', 3, [source, head], [{ x: -100, y: 100 }, { x: 100, y: 100 }]);
    const witness = atom('source', 4), landing = atom('landing', 5);
    const afterHost = branch('host', 6, [witness, changedHead ? atom('head', 7) : head],
      [{ x: -100, y: 100 }, { x: 100, y: 100 }]);
    const wrapper = branch('wrapper', 8, [landing, afterHost], [{ x: -200, y: 100 }, { x: 200, y: 100 }]);
    const movement = { replayKind: 'relation', replayRelationIdentity: { stageIndex: 1, relationIndex: 0 },
      replayRelationLinks: [{ authoredRelationKey: '1:0', renderFamily: 'trajectory', priorSourceNodeId: 'source', witnessNodeId: 'source', targetNodeId: 'landing' }] };
    const graph = rigidPoseGraph([frame([host, bystander]), frame([wrapper, bystander], movement)]);
    const result = placeRigidGroups(graph, refs({ host: [0, 0], source: [-100, 100], head: [100, 100], bystander: [-1000, 0] },
      { wrapper: [2000, 0], landing: [1800, 100], host: [2200, 100], source: [2100, 200], head: [2300, 200], bystander: [-1000, 0] }));
    assert.equal(result.accepted, true);
    assert.deepEqual(result.coordinates[0].get('bystander'), result.coordinates[1].get('bystander'));
    if (changedHead) assert.notDeepEqual(result.coordinates[0].get('head'), result.coordinates[1].get('head'));
    else assert.deepEqual(result.coordinates[0].get('head'), result.coordinates[1].get('head'));
    assert.notDeepEqual(result.coordinates[0].get('source'), result.coordinates[1].get('landing'));
    assert.equal(result.coordinates[0].has('landing'), false);
    assert.equal(result.coordinates[1].get('head').y - result.coordinates[1].get('host').y, 100);
  });

  test('an internal Project retains its owned attachment freedom and stationary sister', () => {
    const word = atom('word', 0), sister = atom('sister', 1);
    const first = branch('parent', 2, [word, sister], [{ x: -100, y: 100 }, { x: 100, y: 100 }]);
    const head = branch('newHead', 3, [word], [{ x: 0, y: 100 }]);
    const second = branch('parent', 4, [head, sister], [{ x: -100, y: 100 }, { x: 100, y: 100 }]);
    const graph = rigidPoseGraph([frame([first]), frame([second], projection)]);
    assert.ok(graph.constraints.some(item => item.id === 'sister')); assert.ok(!graph.constraints.some(item => item.id === 'word'));
    const result = placeRigidGroups(graph, refs({ parent: [0, 0], word: [-100, 100], sister: [100, 100] },
      { parent: [0, 0], newHead: [-100, 100], word: [-100, 100], sister: [100, 100] }));
    assert.equal(result.accepted, true);
    assert.deepEqual(result.coordinates[0].get('sister'), result.coordinates[1].get('sister'));
    assert.equal(result.coordinates[1].get('word').y - result.coordinates[0].get('word').y, 100);
  });

  test('a rejected optional tie cannot poison required equations or create fixed lifetime collisions', () => {
    const a = atom('a', 0), wide = atom('b', 1), narrow = atom('b', 2), landing = atom('landing', 3);
    a.obstacles = [{ x: -10, y: -10, width: 20, height: 20 }];
    wide.obstacles = [{ x: -100, y: -10, width: 200, height: 20 }];
    narrow.obstacles = [{ x: -10, y: -10, width: 20, height: 20 }];
    const parent = branch('parent', 4, [a, narrow], [{ x: -25, y: 100 }, { x: 25, y: 100 }]);
    const movement = { replayKind: 'relation', replayRelationIdentity: { stageIndex: 1, relationIndex: 0 },
      replayRelationLinks: [{ authoredRelationKey: '1:0', renderFamily: 'trajectory', priorSourceNodeId: 'a', witnessNodeId: 'a', targetNodeId: 'landing' }] };
    const graph = rigidPoseGraph([frame([a, wide]), frame([a, narrow, landing], movement),
      frame([parent, landing], { replayKind: 'macro', operation: 'StageRecord' })]);
    assert.equal(graph.conflicts.length, 0);
    const original = JSON.stringify({ parent: graph.union.parent, offset: graph.union.offset });
    const baseline = refs({ a: [0, 0], b: [1000, 0] }, { a: [0, 0], b: [1000, 0], landing: [-1000, 0] },
      { parent: [500, -100], a: [0, 0], b: [1000, 0], landing: [-1000, 0] });
    const result = placeRigidGroups(graph, baseline);
    assert.equal(result.accepted, true, 'collision rejects the optional tie, not the complete mandatory plan');
    const startA = result.coordinates[0].get('a'), startB = result.coordinates[0].get('b');
    assert.ok(Math.abs(startA.x - startB.x) >= 110, 'the earlier wider sibling stays clear');
    assert.notEqual(startA.x, result.coordinates[1].get('a').x, 'owned translation remains available when preserving zero motion would collide');
    assert.equal(JSON.stringify({ parent: graph.union.parent, offset: graph.union.offset }), original);
  });
});

const map = entries => new Map(entries.map(([id,x,y])=>[id,{x,y}]));
const serialize = preferences => JSON.stringify([...preferences].map(([id,points])=>[id,[...points]]));
function fixture(prefix='') {
  const id=s=>prefix+s;
  const native=map([[id('parent'),500,12],[id('left'),100,222],[id('right'),900,222],[id('deep'),700,432]]);
  const intrinsic=map([[id('parent'),100,0],[id('left'),80,900],[id('right'),120,900],[id('deep'),130,1800]]);
  const contour={id:id('parent'),incarnation:7,first:0,last:2,members:intrinsic,children:[{id:id('left')},{id:id('right')}]};
  return {id,native,intrinsic,contour,preferences:new Map([[7,native]])};
}
for(const prefix of ['', 'opaque/'])test(`two seeds change only complete fork X preferences (${prefix})`,()=>{
  const f=fixture(prefix),before=serialize(f.preferences),shapeBefore=JSON.stringify([...f.intrinsic]);
  const seeds=workspaceAlternateSeeds(f.preferences,[f.contour]);
  assert.equal(seeds.length,2);
  for(const [index,seed]of seeds.entries()){
    const points=seed.get(7), expected=index?[480,520]:[290,710];
    assert.deepEqual([points.get(f.id('left')).x,points.get(f.id('right')).x],expected);
    for(const [id,point]of points)assert.equal(point.y,f.native.get(id).y);
    assert.equal(points.get(f.id('parent')),f.native.get(f.id('parent')));
    assert.equal(points.get(f.id('deep')),f.native.get(f.id('deep')));
    assert.notEqual(points.get(f.id('left')),f.native.get(f.id('left')));
  }
  assert.equal(serialize(f.preferences),before);assert.equal(JSON.stringify([...f.intrinsic]),shapeBefore);
});
test('native whole-tree translation does not affect the proposed relative gaps',()=>{
  const f=fixture(),original=workspaceAlternateSeeds(f.preferences,[f.contour]);
  const shifted=new Map([[7,new Map([...f.native].map(([id,p])=>[id,{x:p.x+1234,y:p.y+77}]))]]);
  const seeds=workspaceAlternateSeeds(shifted,[f.contour]);
  for(let i=0;i<2;i++)for(const [id,point]of seeds[i].get(7)){
    assert.equal(point.x-original[i].get(7).get(id).x,1234);
    assert.equal(point.y-original[i].get(7).get(id).y,77);
  }
});
test('all material incarnations use the same seed fraction without borrowing their Y grids',()=>{
  const f=fixture(),other=fixture('other/');other.contour.incarnation=8;
  const preferences=new Map([...f.preferences,[8,other.native]]);
  const seeds=workspaceAlternateSeeds(preferences,[f.contour,other.contour]);
  for(let i=0;i<2;i++){
    assert.equal(seeds[i].get(7).get('left').x,seeds[i].get(8).get('other/left').x);
    assert.equal(seeds[i].get(7).get('left').y,222);
    assert.equal(seeds[i].get(8).get('other/left').y,222);
  }
});
test('unary material keeps its native preferred pose',()=>{
  const f=fixture(),unary={...f.contour,id:'unary',incarnation:8,children:[{id:'word'}],members:map([['unary',0,0],['word',100,900]])};
  const native=map([['unary',400,12],['word',400,222]]),preferences=new Map([...f.preferences,[8,native]]);
  for(const seed of workspaceAlternateSeeds(preferences,[f.contour,unary]))assert.equal(seed.get(8),native);
});
test('already equal gap preferences produce no alternate attempts',()=>{
  const f=fixture();f.native.set('left',{x:480,y:222});f.native.set('right',{x:520,y:222});
  assert.deepEqual(workspaceAlternateSeeds(f.preferences,[f.contour]),[]);
});
for(const [name,change]of[
  ['missing native fork',f=>f.preferences.clear()],
  ['missing native child',f=>f.native.delete('left')],
  ['missing intrinsic child',f=>f.intrinsic.delete('left')],
  ['nonfinite native Y',f=>f.native.get('left').y=NaN],
  ['nonfinite intrinsic X',f=>f.intrinsic.get('left').x=NaN],
  ['reversed native order',f=>f.native.get('left').x=1000],
  ['reversed intrinsic order',f=>f.intrinsic.get('left').x=1000],
])test(`invalid complete preference refuses both seeds: ${name}`,()=>{
  const f=fixture();change(f);assert.deepEqual(workspaceAlternateSeeds(f.preferences,[f.contour]),[]);
});
test('a missing fork cannot silently produce a partial whole-plan seed',()=>{
  const f=fixture(),other=fixture('other/');other.contour.incarnation=8;
  assert.deepEqual(workspaceAlternateSeeds(f.preferences,[f.contour,other.contour]),[]);
});
test('repeated occurrences do not multiply seed count or apply the blend twice',()=>{
  const f=fixture(),once=workspaceAlternateSeeds(f.preferences,[f.contour]);
  const repeated=workspaceAlternateSeeds(f.preferences,Array(100).fill(f.contour));
  assert.equal(WORKSPACE_ALTERNATE_SEED_LIMIT,2);assert.equal(repeated.length,2);
  assert.deepEqual(repeated.map(serialize),once.map(serialize));
});

const atom = id => ({ id, label: id });

function seeds({ reverse = false, operation = 'ExternalMerge', target = 'joining', relation = false,
  peerMoves = true, changedOwner = false, changedWord = false, incomingCompound = false, incomingDeforms = false } = {}) {
  const peer = after => branch('peer', [branch('peerChild', [{ ...atom('peerWord'), word: after && changedWord ? 'changed' : 'same' }])]);
  const host = () => branch('host', [atom('hostWord')]);
  const incoming = () => incomingCompound ? branch('incoming', [atom('incomingWord')]) : atom('incoming');
  const oldPeer = changedOwner ? branch('oldOwner', [peer(false)]) : peer(false);
  const canvases = [branch('forest', [branch('root', [oldPeer, host()]), incoming()]),
    branch('forest', [branch('root', [peer(true), branch('joining', [host(), incoming()])])])];
  const scenes = canvases.map((canvas, index) => {
    const root = d3.hierarchy(canvas); applyVizIds(root);
    const nodes = root.descendants().filter(node => getNodeId(node) !== 'forest');
    for (const node of nodes) {
      const id = getNodeId(node);
      Object.assign(node, { x: id.startsWith('peer') ? 100 + (peerMoves && index ? 20 : 0) : 500,
        y: id === 'incomingWord' && incomingDeforms ? node.depth * 100 + index * 10 : id === 'hostWord' ? 200 + index * 10 : id === 'host' ? 100 : node.depth * 100 });
    }
    const ordered = reverse ? nodes.reverse() : nodes;
    return { canvas, nodes: new Map(ordered.map(node => [getNodeId(node), node])), coordinates: new Map(), size: [1000, 1000],
      step: relation ? { replayKind: 'relation', replayRelationIdentity: { stageIndex: 1, relationIndex: 0 },
        replayRelationLinks: [{ authoredRelationKey: '1:0', renderFamily: 'trajectory', priorSourceNodeId: 'peer', targetNodeId: 'host', witnessNodeId: 'peer' }] }
        : { replayKind: 'micro', operation, targetNodeId: target } };
  });
  return workspaceComponentLifetimeSeeds(scenes, new Map(scenes.map(scene => [scene.canvas, scene.coordinates])), scene => [...scene.nodes.values()]);
}

test('the joining attachment is reserved before the maximal unrelated component', () => {
  assert.deepEqual(seeds(), [
    { index: 1, rootId: 'host', attachment: 'shape' },
    { index: 1, rootId: 'peer', unrelated: true },
  ]);
});
test('reversing node and Map iteration preserves the same structural dependency order', () => {
  assert.deepEqual(seeds({ reverse: true }), seeds());
});
for (const [name, option] of [['selection', { operation: 'LexicalSelect' }], ['missing target', { target: 'absent' }],
  ['already visible target', { target: 'root' }], ['owned movement moment', { relation: true }],
  ['unchanged absolute position', { peerMoves: false }], ['different parent', { changedOwner: true }],
  ['different pronunciation', { changedWord: true }]]) test(`${name} cannot create an unchanged unrelated peer seed`, () => {
    assert(!seeds(option).some(seed => seed.rootId === 'peer'));
  });

function hiddenIslandSeeds(reverseHiddenOrder = false) {
  const island = (name, after) => branch(`island${name}`, [branch(`peer${name}`, [atom(`word${name}`)]),
    { ...atom(`change${name}`), word: after ? 'after' : 'before' }]);
  const canvas = after => {
    const children = ['A', 'B'].map(name => island(name, after));
    if (reverseHiddenOrder) children.reverse();
    const shield = branch('shield', [branch('invisible', children)]);
    return branch('forest', [after ? branch('joining', [shield, atom('incoming')]) : shield]);
  };
  const scenes = [false, true].map(after => {
    const data = canvas(after), root = d3.hierarchy(data); applyVizIds(root);
    const visible = root.descendants().filter(node => !['forest', 'invisible'].includes(getNodeId(node)));
    for (const node of visible) {
      const id = getNodeId(node), side = id.endsWith('A') ? 100 : id.endsWith('B') ? 500 : 1000;
      Object.assign(node, { x: side + (after && id.startsWith('peer') ? 20 : 0), y: node.depth * 100 });
    }
    return { canvas: data, nodes: new Map(visible.map(node => [getNodeId(node), node])), coordinates: new Map(),
      size: [2000, 1500], step: { replayKind: 'micro', operation: 'ExternalMerge', targetNodeId: 'joining' } };
  });
  return workspaceComponentLifetimeSeeds(scenes, new Map(scenes.map(scene => [scene.canvas, scene.coordinates])), scene => [...scene.nodes.values()]);
}
test('a merge target and unchanged ancestor above an invisible parent cannot claim its separate visible islands', () => {
  assert.deepEqual(hiddenIslandSeeds().map(seed => seed.rootId), ['peerA', 'peerB']);
});
test('reordering invisible scaffold children cannot change visible-island seed order', () => {
  assert.deepEqual(hiddenIslandSeeds(true), hiddenIslandSeeds(false));
});

test('an independent complete component joining a new nested wrapper receives its own shape seed', () => {
  assert(seeds({ incomingCompound: true, incomingDeforms: true }).some(seed => seed.rootId === 'incoming' && seed.attachment));
});
test('rigid translation alone does not add an independent attachment-shape seed', () => {
  assert(!seeds({ incomingCompound: true }).some(seed => seed.rootId === 'incoming'));
});
test('an unrelated selection cannot own an independent attachment-shape seed', () => {
  assert(!seeds({ incomingCompound: true, incomingDeforms: true, operation: 'LexicalSelect' }).some(seed => seed.rootId === 'incoming'));
});
