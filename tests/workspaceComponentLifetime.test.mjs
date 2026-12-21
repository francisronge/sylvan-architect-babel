import assert from 'node:assert/strict';
import fs from 'node:fs';
import test, { describe } from 'node:test';
import * as d3 from 'd3';
import { prepareReplay } from '../replay/prepareReplay.ts';
import { applyVizIds, getNodeId } from '../replay/displayIdentity.ts';
import { layoutSyntaxTree } from '../replay/treeLayout.ts';
import { buildStageCoordinateReservations } from '../replay/stageCoordinates.ts';
import { buildStageLayoutGroups, stageTreeLayoutSize } from '../replay/stageCamera.ts';
import { visibleComponentNodes } from '../replay/visibleComponent.ts';
import { plaqueTreeObstacles } from '../replay/relations/plaquePlacement.ts';
import {
  workspaceComponentLifetimeSeeds,
  workspaceComponentIsStationary,
  retainUnchangedComponentLifetime,
  reserveCompleteComponentLifetime
} from '../replay/workspaceComponentLifetime.ts';
import { measureCategoryText, measureTreeInk } from './helpers/treeFontMetrics.mjs';
import { directionsFor } from './helpers/rtlMirror.mjs';
import { currentWorkspaceMovements } from '../replay/currentWorkspaceMovements.ts';
import { workspaceMotionOwnership } from '../replay/workspaceMotionOwnership.ts';
import { buildWorkspaceLifetimeContours } from '../replay/workspaceLifetimeContours.ts';

const cases = JSON.parse(fs.readFileSync(new URL('../fixtures/replay-regressions/workspace-component-lifetime.json', import.meta.url))).cases;
const cache = new Map();
function setup(key, width, height, direction) {
  const id = JSON.stringify([key, width, height, direction]);
  if (cache.has(id)) return cache.get(id);
  const record = cases.find(row => row.key === key), original = JSON.stringify(record);
  const replay = prepareReplay({ ...record, includePlayback: true });
  const steps = replay.playbackSteps;
  const groups = buildStageLayoutGroups(steps, replay.replayDerivationFrames);
  const sizeFor = stage => stageTreeLayoutSize(steps, stage, width, height, groups);
  // This complete-lifetime repair needs the same ink bounds as the browser.
  // Missing metrics deliberately retain the conservative placement envelope.
  const metrics = key === 'english-late-adjunct/1' ? [measureCategoryText, measureTreeInk] : [];
  const frames = new Map();
  const frame = number => {
    if (frames.has(number)) return frames.get(number);
    const step = steps[number - 1], size = sizeFor(step.replayFrameIndex);
    const root = d3.hierarchy(step.replayCanvasData); applyVizIds(root);
    const visible = new Set(step.replayVisibleNodeIds);
    const coordinates = buildStageCoordinateReservations(steps, step.replayFrameIndex, size, sizeFor, direction, ...metrics).get(step.replayCanvasData);
    const tree = layoutSyntaxTree(root, size, direction, coordinates, visible);
    const nodes = new Map(tree.descendants().filter(node => visible.has(getNodeId(node))).map(node => [getNodeId(node), node]));
    const result = { step, nodes }; frames.set(number, result); return result;
  };
  const result = { frame, steps, immutable: () => assert.equal(JSON.stringify(record), original) };
  cache.set(id, result); return result;
}
function stationary(before, after) {
  let count = 0;
  for (const [id, node] of before.nodes) {
    const next = after.nodes.get(id);
    if (!next) continue;
    assert(Math.hypot(next.x - node.x, next.y - node.y) < 1e-6,
      `${id} moved from ${node.x},${node.y} to ${next.x},${next.y}`);
    count++;
  }
  assert(count >= 20, 'checks the complete existing scene');
}

// Right to left these run only for a record whose layout is not the reflection of
// its left-to-right layout (tests/helpers/rtlMirror.mjs), and for the record laid
// out with measured text, which the unmeasured mirror check does not cover.
const runs = (key, direction) => key === 'english-late-adjunct/1' || directionsFor(
  `replay-regressions/workspace-component-lifetime.json#/cases/${cases.findIndex(row => row.key === key)}`).includes(direction);
for (const direction of ['ltr', 'rtl']) {
  for (const [key, boundaries] of [
    ['english-late-adjunct/1', [[37, 38]]],
    ['dutch-auxiliary/0', [[45, 46]]],
    ['hungarian-dative/1', [[26, 27], [31, 32]]],
    ['turkish-relative/0', [[42, 43], [48, 49]]]
  ]) if (runs(key, direction)) test(`${direction}: ${key} keeps unchanged syntax fixed at selection or relation-only entry`, () => {
    const run = setup(key, 1600, 1100, direction);
    for (const [a, b] of boundaries) stationary(run.frame(a), run.frame(b));
    run.immutable();
  });

  if (runs('english-late-adjunct/1', direction)) test(`${direction}: the late adjunct keeps selection and its following merge continuous`, () => {
    const run = setup('english-late-adjunct/1', 1600, 1100, direction);
    stationary(run.frame(37), run.frame(38));
    const before = run.frame(38), after = run.frame(39);
    assert.equal(after.step.operation, 'ExternalMerge');
    assert.equal(after.step.targetNodeId, 'matrixIbar');
    const oldRoot = before.nodes.get('matrixVP'), newRoot = after.nodes.get('matrixVP');
    for (const node of visibleComponentNodes(oldRoot, before.nodes)) {
      const next = after.nodes.get(getNodeId(node)); assert(next);
      assert(Math.hypot(next.x - newRoot.x - (node.x - oldRoot.x),
        next.y - newRoot.y - (node.y - oldRoot.y)) < 1e-6,
      `${getNodeId(node)} must not defer its internal reflow from selection to the merge`);
    }
    run.immutable();
  });

  // Right to left as well: no controlled right-to-left change has yet been shown to fail it while the mirror check reports its record.
  test(`${direction}: the Turkish source and real movement remain authored`, () => {
    const run = setup('turkish-relative/0', 1600, 1100, direction);
    const before = run.frame(49), after = run.frame(50);
    assert(before.nodes.has('matrixVerb'));
    assert(!before.nodes.has('matrixVerbRaised'));
    assert.equal(before.nodes.get('matrixVerb::__leaf').data.word, 'okudu');
    assert(after.nodes.has('matrixVerbRaised'));
    assert.equal(after.nodes.get('matrixVerbRaised::__leaf').data.word, 'okudu');
    const a = before.nodes.get('matrixVerb'), b = after.nodes.get('matrixVerbRaised');
    assert(Math.hypot(a.x - b.x, a.y - b.y) > 1, 'the real head movement remains visible');
    run.immutable();
  });
}

test('current components stop at invisible canvas parents and include every visible node once', () => {
  const tree = d3.hierarchy({ id: 'a', label: 'A', children: [
    { id: 'visible-child', label: 'B' },
    { id: 'future-parent', label: 'P', children: [{ id: 'separate', label: 'C', children: [{ id: 'word', label: 'word' }] }] }
  ] }); applyVizIds(tree);
  const visible = new Map(tree.descendants().filter(node => getNodeId(node) !== 'future-parent').map(node => [getNodeId(node), node]));
  assert.deepEqual(visibleComponentNodes(tree, visible).map(getNodeId), ['a', 'visible-child']);
  const components = [...visible.values()].filter(node => !node.parent || !visible.has(getNodeId(node.parent)));
  const ids = components.flatMap(root => visibleComponentNodes(root, visible).map(getNodeId));
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(ids.length, visible.size);
});

test('deep unchanged components use a bounded structural signature and do not create seeds', () => {
  let data = { id: 'word', label: 'word' };
  for (let depth = 0; depth < 40; depth++) data = { id: `n${depth}`, label: 'N', children: [data] };
  const root = d3.tree().nodeSize([100, 100])(d3.hierarchy(data)); applyVizIds(root);
  const nodes = new Map(root.descendants().map(node => [getNodeId(node), node]));
  const coordinates = new Map([...nodes].map(([id, node]) => [id, { x: node.x, y: node.y }]));
  const scene = { canvas: data, nodes, coordinates, size: [1000, 1000], step: {} };
  assert.deepEqual(workspaceComponentLifetimeSeeds([scene, scene], new Map([[data, coordinates]]), () => [...nodes.values()]), []);
});

test('component clearance remains rigid across shared relation canvases', async () => {
  const { reserveCompleteComponentLifetime } = await import('../replay/workspaceComponentLifetime.ts');
  const a = () => ({ id: 'a', label: 'NP', children: [{ id: 'word', label: 'name', word: 'name' }] });
  const before = a();
  const forest = () => ({ id: 'workspace', label: '', replayOrigin: { kind: 'workspace' }, children: [a(), { id: 'head', label: 'T[finite]' }] });
  const first = forest(), shared = forest();
  const coordinates = new Map();
  const scenes = [before, first, shared, shared].map((canvas, index) => {
    const root = d3.hierarchy(canvas); applyVizIds(root);
    const visible = new Set(root.descendants().map(getNodeId).filter(id => id !== 'workspace'));
    const reservation = coordinates.get(canvas) ?? new Map([
      ['a', { x: index ? 500 : 0, y: 100 }],
      ['word', { x: index ? 500 : 0, y: 300 }],
      ['head', { x: 500, y: 100 }]
    ]);
    coordinates.set(canvas, reservation);
    const tree = layoutSyntaxTree(root, [2000, 1000], 'ltr', reservation, visible);
    const nodes = new Map(tree.descendants().filter(node => visible.has(getNodeId(node))).map(node => [getNodeId(node), node]));
    return { canvas, coordinates: reservation, nodes, size: [2000, 1000], step: { replayKind: index === 1 ? 'micro' : 'relation', operation: index === 1 ? 'LexicalSelect' : 'Observe', targetNodeId: 'head' } };
  });
  const render = (scene, reservation) => {
    const root = d3.hierarchy(scene.canvas); applyVizIds(root);
    return layoutSyntaxTree(root, scene.size, 'ltr', reservation, new Set(scene.nodes.keys())).descendants().filter(node => scene.nodes.has(getNodeId(node)));
  };
  const saved = JSON.stringify([...coordinates].map(([canvas, positions]) => [canvas, [...positions]]));
  const result = reserveCompleteComponentLifetime(scenes, coordinates, 'ltr', 1, 'a', render);
  assert.notEqual(result.get(first).get('a').x, 500, 'the reserved component receives clearance');
  assert.deepEqual(result.get(first).get('a'), result.get(shared).get('a'), 'shared relation frames do not add the offset twice');
  for (const scene of scenes.slice(1)) {
    const nodes = new Map(render(scene, result.get(scene.canvas)).map(node => [getNodeId(node), node]));
    const own = plaqueTreeObstacles(visibleComponentNodes(nodes.get('a'), nodes));
    const other = plaqueTreeObstacles([nodes.get('head')]);
    for (const a of own) for (const b of other) assert(
      Math.min(a.x + a.width, b.x + b.width) <= Math.max(a.x, b.x)
      || Math.min(a.y + a.height, b.y + b.height) <= Math.max(a.y, b.y), 'current components have clearance');
    assert.equal(nodes.get('word').x - nodes.get('a').x, 0, 'internal horizontal spacing is rigid');
    assert.equal(nodes.get('word').y - nodes.get('a').y, 200, 'internal branch height is rigid');
  }
  assert.equal(JSON.stringify([...coordinates].map(([canvas, positions]) => [canvas, [...positions]])), saved, 'source reservations remain immutable');
});

function nodes({ root = 0, child = 0, other = 0 } = {}) {
  const tree = d3.hierarchy({ id: 'workspace', children: [
    { id: 'root', children: [{ id: 'child' }] }, { id: 'other' }
  ] });
  applyVizIds(tree);
  return new Map(tree.descendants().filter(node => getNodeId(node) !== 'workspace').map(node => {
    const id = getNodeId(node);
    Object.assign(node, { x: { root, child, other }[id], y: id === 'child' ? 100 : 0 });
    return [id, node];
  }));
}

test('a cloned no-op plan does not resolve an existing component jump', () => {
  assert.equal(workspaceComponentIsStationary(nodes(), nodes({ root: 50, child: 50 }), 'root'), false);
});
test('fixing only the root or only another component does not resolve the seed', () => {
  assert.equal(workspaceComponentIsStationary(nodes(), nodes({ child: 50 }), 'root'), false);
  assert.equal(workspaceComponentIsStationary(nodes({ other: 50 }), nodes({ root: 50, child: 50 }), 'root'), false);
});
test('all unchanged current members must survive at the same coordinates', () => {
  const before = nodes(), after = nodes();
  assert.equal(workspaceComponentIsStationary(before, after, 'root'), true);
  after.delete('child');
  assert.equal(workspaceComponentIsStationary(before, after, 'root'), false);
  assert.equal(workspaceComponentIsStationary(before, after, 'missing'), false);
});
test('reserving both sides at the same translated position resolves the seed', () => {
  assert.equal(workspaceComponentIsStationary(nodes({ root: -70, child: -70 }),
    nodes({ root: -70, child: -70, other: 80 }), 'root'), true);
});

describe('Bounded component lifetime', () => {
  const branch = (word = 'name', silent) => ({ id: 'a', label: 'NP', children: [{ id: 'word', label: word, word, silent }] });
  const forest = a => ({ id: 'workspace', label: '', replayOrigin: { kind: 'workspace' }, children: [a, { id: 'head', label: 'T' }] });
  function setup(canvases, direction) {
    const base = new Map();
    const scenes = canvases.map((canvas, index) => {
      const h = d3.hierarchy(canvas); applyVizIds(h);
      const visible = new Set(h.descendants().map(getNodeId).filter(id => id !== 'workspace'));
      const coordinates = base.get(canvas) ?? new Map(h.descendants().map((node, i) => [getNodeId(node), { x: 100 + index * 300 + i * 90, y: 100 + node.depth * 100 }]));
      base.set(canvas, coordinates);
      const t = layoutSyntaxTree(h, [2000, 1500], direction, coordinates, visible);
      return { canvas, size: [2000, 1500], coordinates, nodes: new Map(t.descendants().filter(n => visible.has(getNodeId(n))).map(n => [getNodeId(n), n])), step: {} };
    });
    const render = (scene, coordinates) => {
      const h = d3.hierarchy(scene.canvas); applyVizIds(h);
      return layoutSyntaxTree(h, scene.size, direction, coordinates, new Set(scene.nodes.keys())).descendants().filter(n => scene.nodes.has(getNodeId(n)));
    };
    return { scenes, base, render };
  }
  for (const direction of ['ltr', 'rtl']) {
    test(`${direction}: bounded retention keeps the whole unchanged component fixed and leaves its real attachment native`, () => {
      const shared = forest(branch());
      const attached = { id: 'parent', label: 'TP', children: [branch(), { id: 'head', label: 'T' }] };
      const run = setup([branch(), shared, shared, attached], direction);
      const original = JSON.stringify([...run.base].map(([canvas, coordinates]) => [canvas, [...coordinates]]));
      const result = retainUnchangedComponentLifetime(run.scenes, run.base, direction, 1, 'a', run.render);
      const before = new Map(run.render(run.scenes[0], run.base.get(run.scenes[0].canvas)).map(n => [getNodeId(n), n]));
      for (const scene of run.scenes.slice(1, 3)) for (const node of run.render(scene, result.get(scene.canvas))) {
        if (!before.has(getNodeId(node))) continue;
        const old = before.get(getNodeId(node));
        assert.equal(node.x, old.x); assert.equal(node.y, old.y);
      }
      assert.strictEqual(result.get(attached), run.base.get(attached), 'retention ends before the component acquires a parent');
      assert.equal(JSON.stringify([...run.base].map(([canvas, coordinates]) => [canvas, [...coordinates]])), original);
    });
    for (const [name, next] of [
      ['authored word change', branch('changed')],
      ['source becoming silent', branch('name', true)],
      ['new child', { id: 'a', label: 'NP', children: [...branch().children, { id: 'new', label: 'AP' }] }]
    ]) test(`${direction}: bounded retention stops at ${name}`, () => {
      const exit = forest(next), run = setup([branch(), forest(branch()), exit], direction);
      const result = retainUnchangedComponentLifetime(run.scenes, run.base, direction, 1, 'a', run.render);
      assert.strictEqual(result.get(exit), run.base.get(exit));
    });
  }
});

function example(direction, childOffset) {
  const component = () => ({ id: 'a', label: 'NP', children: [{ id: 'word', label: 'name', word: 'name' }] });
  const head = () => ({ id: 'head', label: 'T' });
  const first = component();
  const waiting = { id: 'workspace', label: '', replayOrigin: { kind: 'workspace' }, children: [component(), head()] };
  const attached = { id: 'parent', label: 'TP', children: [component(), head()] };
  const coordinates = [
    new Map([['a', { x: 100, y: 0 }], ['word', { x: 100, y: 200 }]]),
    new Map([['a', { x: 500, y: 0 }], ['word', { x: 500, y: 200 }], ['head', { x: 1400, y: 0 }]]),
    new Map([['parent', { x: 1150, y: 800 }], ['a', { x: 900, y: 1000 }],
      ['word', { x: 900, y: 1000 + childOffset }], ['head', { x: 1400, y: 1000 }]])
  ];
  const canvases = [first, waiting, attached], base = new Map(canvases.map((canvas, index) => [canvas, coordinates[index]]));
  const scenes = canvases.map((canvas, index) => {
    const root = d3.hierarchy(canvas); applyVizIds(root);
    const visible = new Set(root.descendants().filter(node => node.data.replayOrigin?.kind !== 'workspace').map(getNodeId));
    const tree = layoutSyntaxTree(root, [2000, 2000], direction, coordinates[index], visible);
    const nodes = new Map(tree.descendants().filter(node => visible.has(getNodeId(node))).map(node => [getNodeId(node), node]));
    return { canvas, coordinates: coordinates[index], nodes, size: [2000, 2000], step: {
      replayFrameIndex: index, replayKind: index ? 'micro' : 'macro',
      operation: index === 1 ? 'LexicalSelect' : index === 2 ? 'ExternalMerge' : 'StageRecord',
      targetNodeId: index === 1 ? 'head' : index === 2 ? 'parent' : 'a'
    } };
  });
  const render = (scene, reservation) => {
    const root = d3.hierarchy(scene.canvas); applyVizIds(root);
    return layoutSyntaxTree(root, scene.size, direction, reservation, new Set(scene.nodes.keys())).descendants()
      .filter(node => scene.nodes.has(getNodeId(node)));
  };
  return { scenes, base, waiting, attached, render };
}

for (const direction of ['ltr', 'rtl']) {
  test(`${direction}: retaining a waiting component cannot defer its internal deformation to attachment`, () => {
    const run = example(direction, 400), original = JSON.stringify([...run.base].map(([canvas, points]) => [canvas, [...points]]));
    const result = retainUnchangedComponentLifetime(run.scenes, run.base, direction, 1, 'a', run.render);
    assert.equal(result, run.base, 'the unsafe fallback must decline so a complete attachment strategy can be tried');
    assert.equal(JSON.stringify([...run.base].map(([canvas, points]) => [canvas, [...points]])), original);
  });

  test(`${direction}: a rigid attachment keeps the valid waiting reservation`, () => {
    const run = example(direction, 200);
    const result = retainUnchangedComponentLifetime(run.scenes, run.base, direction, 1, 'a', run.render);
    assert.notEqual(result, run.base);
    assert.deepEqual(result.get(run.waiting).get('a'), { x: 100, y: 0 });
    assert.deepEqual(result.get(run.waiting).get('word'), { x: 100, y: 200 });
    assert.equal(result.get(run.attached), run.base.get(run.attached), 'the real attachment keeps its existing rigid translation');
  });
}

describe('Lower copies', () => {
  const leaf = id => ({ id, label: id });
  const branch = (id, children) => ({ id, label: id, children });
  const object = () => branch('object', [{ ...leaf('determiner'), word: 'this' }, { ...leaf('noun'), word: 'book' }]);
  const predicate = () => branch('predicate', [leaf('subject'), branch('verbDomain', [object(), leaf('verb')])]);

  function example({ changedMaterial = false, changedParent = false } = {}) {
    const before = predicate();
    const after = () => {
      const old = predicate(), domain = old.children[1], lower = domain.children[0];
      if (changedMaterial) lower.silent = true;
      if (changedParent) domain.children[0] = branch('differentParent', [lower]);
      return branch('phaseEdge', [leaf('landing'), old]);
    };
    const merged = after(), canvases = [before, merged, branch('workspace', [after(), leaf('next')])];
    const base = new Map();
    const scenes = canvases.map((canvas, index) => {
      const root = d3.hierarchy(canvas); applyVizIds(root);
      const offset = index === 2 ? 1 : 0;
      const coordinates = new Map(root.descendants().map(node => {
        const id = getNodeId(node);
        const x = id === 'next' ? 8000 : id === 'subject' ? 600 : id === 'landing' ? 100 : id === 'object' ? (index ? 1900 : 1500)
          : id === 'determiner' ? (index ? 1650 : 1400) : id === 'noun' ? (index ? 2150 : 1600)
          : id === 'verb' ? 2800 : id === 'verbDomain' ? (index ? 2350 : 2150) : 1000;
        return [id, { x, y: (node.depth - offset) * 180 }];
      }));
      base.set(canvas, coordinates);
      const nodes = new Map(root.descendants().filter(node => getNodeId(node) !== 'workspace')
        .map(node => [getNodeId(node), Object.assign(node, coordinates.get(getNodeId(node)))]));
      const step = index === 1 ? {
        replayKind: 'relation', replayRelationIdentity: { stageIndex: 1, relationIndex: 0 },
        replayRelationLinks: [{ authoredRelationKey: '1:0', renderFamily: 'trajectory',
          priorSourceNodeId: 'object', witnessNodeId: 'object', targetNodeId: 'landing' }]
      } : { replayKind: 'micro', operation: index === 2 ? 'LexicalSelect' : 'ExternalMerge', targetNodeId: index === 2 ? 'next' : 'predicate' };
      return { canvas, nodes, coordinates, size: [9000, 4000], step };
    });
    const render = (scene, coordinates) => {
      const root = d3.hierarchy(scene.canvas); applyVizIds(root);
      return root.descendants().filter(node => scene.nodes.has(getNodeId(node)))
        .map(node => Object.assign(node, coordinates.get(getNodeId(node))));
    };
    const result = reserveCompleteComponentLifetime(scenes, base, 'ltr', 2, 'phaseEdge', render, { throughRelations: true });
    return { before: result.get(before), after: result.get(merged), original: base.get(before) };
  }

  test('an exact unchanged lower occurrence can carry its complete current component through copy creation', () => {
    const { before, after } = example();
    for (const id of ['verbDomain', 'object', 'determiner', 'noun', 'verb']) assert.deepEqual(before.get(id), after.get(id), `${id} stays in the same place`);
    assert.notDeepEqual(before.get('object'), after.get('landing'), 'the lower occurrence does not inherit its new landing');
  });

  test('a changed lower occurrence does not lend its new contour to the preceding pronounced source', () => {
    const { before, original } = example({ changedMaterial: true });
    assert.equal(before.get('noun').x - before.get('determiner').x, original.get('noun').x - original.get('determiner').x);
  });

  test('a same-ID occurrence under a different current parent is not an unchanged lower survivor', () => {
    const { before, original } = example({ changedParent: true });
    assert.equal(before.get('noun').x - before.get('determiner').x, original.get('noun').x - original.get('determiner').x);
  });
});

function pronounce(direction, { owner = 'head', authoredChild = false, priorWord, changedSilence = false, displayWord = 'did' } = {}) {
  const peer = () => ({ id: 'peer', label: 'N' });
  const before = { id: 'phrase', label: 'P', children: [{ id: 'head', label: 'T', ...(priorWord ? { word: priorWord } : {}) }, peer()] };
  const after = () => ({ id: 'phrase', label: 'P', children: [{ id: 'head', label: 'T', word: 'did',
    ...(changedSilence ? { silent: true } : {}), children: [{ id: 'head-word', label: displayWord, word: displayWord,
      ...(!authoredChild ? { replayOrigin: { kind: 'word', ownerId: owner } } : {}) }] }, peer()] });
  const canvases = [before, after(), { id: 'workspace', label: '', children: [after(), { id: 'next', label: 'C' }] }];
  const size = [2400, 1000], base = new Map();
  const scenes = canvases.map((canvas, index) => {
    const root = d3.hierarchy(canvas); applyVizIds(root);
    const visible = new Set(root.descendants().map(getNodeId).filter(id => id !== 'workspace'));
    const coordinates = new Map([
      ['phrase', { x: index === 2 ? 900 : 600, y: 0 }],
      ['head', { x: index === 2 ? 600 : 300, y: 200 }],
      ['head-word', { x: index === 2 ? 600 : 300, y: 400 }],
      ['peer', { x: index === 2 ? 1200 : 900, y: 200 }], ['next', { x: 2000, y: 0 }]
    ]);
    base.set(canvas, coordinates);
    const nodes = new Map(layoutSyntaxTree(root, size, direction, coordinates, visible).descendants()
      .filter(node => visible.has(getNodeId(node))).map(node => [getNodeId(node), node]));
    return { canvas, coordinates, nodes, size, step: { replayKind: index === 1 ? 'relation' : 'micro',
      operation: index === 1 ? 'Realization' : 'LexicalSelect', targetNodeId: index === 1 ? 'head' : 'next' } };
  });
  const render = (scene, coordinates) => {
    const root = d3.hierarchy(scene.canvas); applyVizIds(root);
    return layoutSyntaxTree(root, size, direction, coordinates, new Set(scene.nodes.keys())).descendants()
      .filter(node => scene.nodes.has(getNodeId(node)));
  };
  const saved = structuredClone([...base].map(([canvas, points]) => [canvas, [...points]]));
  const result = reserveCompleteComponentLifetime(scenes, base, direction, 2, 'phrase', render, { throughRelations: true });
  const frame = index => new Map(render(scenes[index], result.get(canvases[index])).map(node => [getNodeId(node), node]));
  assert.deepEqual([...base].map(([canvas, points]) => [canvas, [...points]]), saved);
  return { frame, canvases };
}

for (const direction of ['ltr', 'rtl']) {
  test(`${direction}: an existing wordless head retains its position when its generated word appears`, () => {
    const { frame } = pronounce(direction), before = frame(0), after = frame(1);
    assert.equal(before.has('head-word'), false);
    assert.equal(before.get('head').data.word, undefined);
    assert.equal(after.get('head-word').data.word, 'did');
    for (const [id, node] of before) {
      assert.equal(after.get(id).x, node.x, `${id} keeps its current position`);
      assert.equal(after.get(id).y, node.y);
    }
  });
  for (const [description, options] of [
    ['authored child', { authoredChild: true }],
    ['another display owner', { owner: 'other-head' }],
    ['another displayed word', { displayWord: 'go' }],
    ['replacement of an existing word', { priorWord: 'will' }],
    ['pronunciation state change', { changedSilence: true }]
  ]) test(`${direction}: ${description} does not qualify as generated-word appearance`, () => {
    const { frame } = pronounce(direction, options);
    assert.notEqual(frame(0).get('head').x, frame(1).get('head').x);
  });
}

const atom=(id,label='N')=>({id,label,children:[]});
const fork=(id,...children)=>({id,label:'P',children});
function view(root){const nodes=new Map(),parents=new Map();const visit=(n,p)=>{nodes.set(n.id,n);if(p)parents.set(n.id,p);n.children.forEach(c=>visit(c,n.id));};visit(root);return{nodes,ids:()=>nodes.keys(),has:id=>nodes.has(id),parent:id=>parents.get(id),children:id=>nodes.get(id)?.children.map(c=>c.id)??[],contains:(root,id)=>{for(let p=id;p;p=parents.get(p))if(p===root)return true;return false;},members:function*(id){const queue=[id];while(queue.length){const id=queue.shift();yield id;queue.push(...nodes.get(id).children.map(c=>c.id));}}};}
const step=(options={})=>({replayKind:'relation',replayRelationIdentity:{stageIndex:1,relationIndex:0},replayRelationLinks:[{authoredRelationKey:'1:0',renderFamily:'authored-anchor-link',movementTransition:true,priorSourceNodeId:'source',witnessNodeId:'lower',targetNodeId:'landing',...options}]});
function pair(){const host=fork('host',atom('word'));return{before:view(fork('p',host,atom('source'),atom('other'))),current:view(fork('p',fork('wrapper',atom('landing'),{...structuredClone(host),label:'changed'}),atom('lower'),atom('other')))};}
const key=(v,id)=>JSON.stringify([id,...v.children(id).map(c=>key(v,c))]);
function ownership(before,current,op){return workspaceMotionOwnership({step:op,before,current,sameMaterial:id=>JSON.stringify(before.nodes.get(id))===JSON.stringify(current.nodes.get(id)),sameTopology:id=>before.has(id)&&current.has(id)&&key(before,id)===key(current,id)});}
test('proved covert transition owns exact endpoints and material-changing receiving host',()=>{const {before,current}=pair(),op=step(),result=ownership(before,current,op);assert.equal(currentWorkspaceMovements(op,before,current).length,1);assert.deepEqual([...result.owned].sort(),['host','landing','lower','source','word']);assert.deepEqual(result.stationary,['other']);});
for(const options of [{movementTransition:false,renderFamily:'trajectory'},{movementTransition:undefined},{authoredRelationKey:'0:0'},{priorSourceNodeId:'missing'},{witnessNodeId:'landing'},{targetNodeId:'missing'}])test(`unproved/stale endpoints cannot acquire ownership ${JSON.stringify(options)}`,()=>{const {before,current}=pair();assert.equal(currentWorkspaceMovements(step(options),before,current).length,0);assert.equal(ownership(before,current,step(options)).owned.size,0);});
test('persisted proof cannot authorize a structural or unrelated relation frame',()=>{const {before,current}=pair();assert.equal(currentWorkspaceMovements({...step(),replayKind:'micro'},before,current).length,0);assert.equal(currentWorkspaceMovements({...step(),replayRelationIdentity:{stageIndex:1,relationIndex:1}},before,current).length,0);});
test('receiving-host topology change cannot release its retained descendant',()=>{const {before,current}=pair();current.nodes.get('host').children.push(atom('added'));const rebuilt=view(current.nodes.get('p')),result=ownership(before,rebuilt,step());assert(!result.owned.has('host'));assert(!result.owned.has('word'));assert(result.stationary.includes('word'));});
const ids=n=>[n.id,...n.children.flatMap(ids)];
test('material-changing receiver retains its child contour under its exact new wrapper',()=>{const {before,current}=pair();const a=before.nodes.get('p'),b=current.nodes.get('p'),steps=[{replayCanvasData:a,replayVisibleNodeIds:ids(a),replayKind:'micro'},{...step(),replayCanvasData:b,replayVisibleNodeIds:ids(b)}];const initial=buildWorkspaceLifetimeContours(steps),preferred=new Map(initial.flatMap(f=>[...f.nodes.values()].map(s=>[s.incarnation,new Map(s.members)])));const frames=buildWorkspaceLifetimeContours(steps,undefined,undefined,undefined,undefined,undefined,{inheritCurrentSlots:true,preferred});assert.deepEqual(frames[0].nodes.get('host').members.get('word'),frames[1].nodes.get('host').members.get('word'));assert.equal(frames[1].nodes.get('p').members.get('wrapper').y,frames[1].nodes.get('p').members.get('lower').y);});
function covertRecord(){const lower={id:'lower',label:'DP',lineageId:'object',children:[{id:'n',label:'N',word:'book'}]};const host={id:'host',label:'TP',children:[{id:'v',label:'V',word:'read'},lower]};const high={id:'high',label:'DP',lineageId:'object',silent:true,children:[{id:'nh',label:'N',word:'book'}]};return{sentence:'read book',includePlayback:true,derivationStages:[{statement:'one',stageRecord:'one',relations:[],workspaceForest:[structuredClone(host)]},{statement:'two',stageRecord:'two',relations:[{relation:'covert object Internal Merge',anchors:{higherOccurrence:'high',lowerOccurrence:'lower',scopeHost:'host'},priorAnchors:{source:'lower'},values:{pronunciation:'lower copy'}}],workspaceForest:[{id:'wrapper',label:'TP',children:[high,host]}]}]};}
test('compiler exports covert proof without changing its identity presentation',()=>{const record=covertRecord(),copy=structuredClone(record),prepared=prepareReplay(record),op=prepared.playbackSteps.find(s=>s.replayKind==='relation');assert(op);const link=op.replayRelationLinks.find(l=>l.authoredRelationKey==='1:0');assert.equal(link.movementTransition,true);assert.equal(link.renderFamily,'authored-anchor-link');assert.equal(link.priorSourceNodeId,'lower');assert.equal(link.witnessNodeId,'lower');assert.equal(link.targetNodeId,'high');assert.deepEqual(record,copy);});
test('a continuing covert occurrence may introduce lineage with its first copy', () => {
  const record = covertRecord();
  delete record.derivationStages[0].workspaceForest[0].children[1].lineageId;
  const original = structuredClone(record), prepared = prepareReplay(record);
  assert(prepared.playbackSteps.some(s => s.replayRelationLinks?.some(l => l.movementTransition === true)));
  assert.deepEqual(record, original);
});
for (const conflictingPrior of [false, true]) test(`unproved current identity or conflicting prior identity cannot gain a transition: ${conflictingPrior}`, () => {
  const record = covertRecord();
  if (conflictingPrior) record.derivationStages[0].workspaceForest[0].children[1].lineageId = 'another-object';
  else delete record.derivationStages[1].workspaceForest[0].children[1].children[1].lineageId;
  const prepared = prepareReplay(record);
  assert(!prepared.playbackSteps.some(s => s.replayRelationLinks?.some(l => l.movementTransition === true)));
});
test('a retained lower occurrence follows its rigid host through an owned new wrapper',()=>{const source=atom('source'),still=atom('still'),host=fork('host',source,still),side=atom('side');const a=fork('p',side,host),b=fork('p',side,fork('wrapper',atom('landing'),host));const steps=[{replayCanvasData:a,replayVisibleNodeIds:ids(a),replayKind:'micro'},{...step({witnessNodeId:'source'}),replayCanvasData:b,replayVisibleNodeIds:ids(b)}];const initial=buildWorkspaceLifetimeContours(steps),preferred=new Map(initial.flatMap(f=>[...f.nodes.values()].map(s=>[s.incarnation,new Map(s.members)])));const frames=buildWorkspaceLifetimeContours(steps,undefined,undefined,undefined,undefined,undefined,{inheritCurrentSlots:true,preferred});assert.equal(frames[0].nodes.get('host'),frames[1].nodes.get('host'));assert.equal(frames[1].nodes.get('p').members.get('side').y,frames[1].nodes.get('p').members.get('wrapper').y);for(const bad of [{movementTransition:false},{authoredRelationKey:'0:0'}]){const invalid=structuredClone(steps);Object.assign(invalid[1].replayRelationLinks[0],bad);assert.throws(()=>buildWorkspaceLifetimeContours(invalid,undefined,undefined,undefined,undefined,undefined,{inheritCurrentSlots:true,preferred}),/Incompatible current ranks/);}});
