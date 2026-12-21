import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import * as d3 from 'd3';
import { constructionReceivingAttachments } from '../replay/workspaceReceivingHost.ts';
import { normalizePlaybackSequence } from '../replay/playbackVisibility.ts';
import { prepareReplay } from '../replay/prepareReplay.ts';
import { buildStageCoordinateReservations } from '../replay/stageCoordinates.ts';
import { buildStageLayoutGroups, stageTreeLayoutSize } from '../replay/stageCamera.ts';
import { applyVizIds, getNodeId } from '../replay/displayIdentity.ts';
import { layoutSyntaxTree } from '../replay/treeLayout.ts';
import { resolveFallbackTreeTransitionOwnership } from '../replay/treeTransitions.ts';
import { buildDerivationReplayPlan } from '../derivationReplayPlan.js';
import {
  reserveCompleteComponentLifetime as reserve,
  prepareComponentLifetimeReservations,
  reserveCompleteComponentLifetime,
  retainUnchangedComponentLifetime
} from '../replay/workspaceComponentLifetime.ts';

const atom = (id, label, extra = {}) => ({ id, label, ...extra });
const tree = (id, label, ...children) => ({ id, label, children });
const nodes = node => [node, ...(node.children ?? []).flatMap(nodes)];
const find = (forest, id) => forest.flatMap(nodes).find(node => node.id === id);
const topology = rows => {
  const all = new Map(rows), parents = new Map(rows.flatMap(([id, children]) => children.map(child => [child, id])));
  return { has: id => all.has(id), parent: id => parents.get(id), children: id => all.get(id) ?? [],
    contains: (root, id) => { for (let node = id; node; node = parents.get(node)) if (node === root) return true; return false; } };
};

test('an unpainted wrapper grants no attachment, even when future metadata describes its final children', () => {
  const before = topology([['root', ['host', 'peer']], ['host', []], ['peer', []], ['input', []]]);
  const full = topology([['root', ['wrapper', 'peer']], ['wrapper', ['input', 'host']], ['host', []], ['peer', []], ['input', []]]);
  const step = { replayKind: 'micro', operation: 'ExternalMerge', targetNodeId: 'wrapper', sourceNodeIds: ['input', 'host'] };
  assert.deepEqual(constructionReceivingAttachments(step, before, full, () => true), [{ host: 'host', wrapper: 'wrapper' }]);
  const pending = { ...full, has: id => id !== 'wrapper' && full.has(id) };
  assert.deepEqual(constructionReceivingAttachments(step, before, pending, () => true), []);
  const strict = { ...pending, parent: id => { assert.notEqual(id, 'wrapper'); return full.parent(id); },
    children: id => { assert.notEqual(id, 'wrapper'); return full.children(id); } };
  assert.deepEqual(constructionReceivingAttachments(step, before, strict, () => true), [], 'reject before querying an absent current node');
});

for (const operation of ['LexicalSelect', 'Project', 'ExternalMerge']) {
  test(`${operation} cannot narrate an invisible future target and its progress is recounted`, () => {
    const pending = tree('root', 'XP', atom('current', 'N', { word: 'ready' }), atom('future', 'X', { replayLayoutOnly: true }));
    const complete = tree('root', 'XP', atom('current', 'N', { word: 'ready' }), atom('future', 'X'));
    const steps = [{ replayKind: 'micro', operation, targetNodeId: 'future', targetLabel: 'X', sourceLabels: [], replayFrameIndex: 0,
      replayCanvasData: pending, replayVisibleNodeIds: ['current'], preserveReplayStep: true, replayProgressLabel: 'Stage 1/1 · Step 1/2' },
    { replayKind: 'macro', operation: 'StageRecord', targetNodeId: 'root', targetLabel: 'XP', sourceLabels: [], replayFrameIndex: 0,
      replayCanvasData: complete, replayVisibleNodeIds: ['root', 'current', 'future'], replayProgressLabel: 'Stage 1/1 · Step 2/2' }];
    const original = structuredClone(steps);
    const result = normalizePlaybackSequence(steps, [], { stages: [{ stageIndex: 0, stageNumber: 1 }] });
    assert.equal(result.length, 1);
    assert.equal(result[0].operation, 'StageRecord');
    assert.equal(result[0].replayProgressLabel, 'Stage 1/1 · Step 1/1');
    assert.deepEqual(result[0].replayCanvasData, complete);
    assert.deepEqual(steps, original);
    const visible = normalizePlaybackSequence([{ ...original[0], replayCanvasData: complete,
      replayVisibleNodeIds: ['root', 'current', 'future'] }, original[1]], [], { stages: [{ stageIndex: 0, stageNumber: 1 }] });
    assert.ok(visible.some(step => step.operation === operation), 'a painted ordinary target keeps its construction step');
  });
}

const deferredCopy = () => {
  const lower = atom('lower', 'V descriptive', { word: 'was', tokenIndex: 0, lineageId: 'verbal-chain' });
  const predicate = tree('predicate', 'PredP', atom('adjective', 'A', { word: 'ready', tokenIndex: 1 }));
  const before = [tree('base', 'V', lower, predicate)];
  const after = [tree('root', 'C', atom('force', 'C declarative', { silent: true }),
    tree('clause', 'T', atom('subject', 'D expletive', { silent: true }), tree('bar', 'T',
      tree('complex', 'T', atom('higher', 'V descriptive', { ...lower, id: 'higher' }), atom('host', 'T', { silent: true })),
      tree('base', 'V', atom('lower', lower.label, { word: lower.word, lineageId: lower.lineageId, silent: true }), predicate))))];
  return { sentence: 'was ready', derivationStages: [
    { statement: 'Prior state', stageRecord: 'Retain the preceding lexical predicate.', relations: [], workspaceForest: before },
    { statement: 'Completed state', stageRecord: 'Commit the authored higher occurrence.', workspaceForest: after, relations: [
      { relation: 'An open authored association', anchors: { higherCopula: 'higher', lowerCopula: 'lower', landingHead: 'host' },
        priorAnchors: { sourceCopula: 'lower' }, values: { pronunciation: 'higher copy pronounced as was' } },
      { relation: 'Independent subject account', anchors: { subject: 'subject', clause: 'clause', finiteHead: 'host' } },
      { relation: 'Clause typing', anchors: { force: 'force', clause: 'clause' } }
    ] }
  ] };
};

test('late wrapper refinement keeps current construction honest and preserves the completed authored copy graph', () => {
  const input = deferredCopy(), original = structuredClone(input);
  const prepared = prepareReplay({ ...input, includePlayback: true }), steps = prepared.playbackSteps;
  for (const step of steps.filter(step => step.replayKind === 'micro')) {
    assert.ok(step.replayVisibleNodeIds.includes(step.targetNodeId), `${step.operation} shows its exact target`);
    assert.notEqual(find([step.replayCanvasData], step.targetNodeId).replayLayoutOnly, true);
  }
  const relationMoment = steps.findIndex(step => step.replayRelationIdentity?.stageIndex === 1 && step.replayRelationIdentity.relationIndex === 0);
  assert.ok(relationMoment > 0);
  // As for a recovered movement's landing, the moment's new parents attach the
  // copy above the preceding base; the merges above them remain construction.
  assert.ok(!steps.slice(0, relationMoment).some(step => step.replayVisibleNodeIds.includes('bar')));
  assert.ok(['complex', 'bar'].every(id => steps[relationMoment].replayVisibleNodeIds.includes(id)));
  assert.ok(steps.some(step => step.replayKind === 'micro' && step.operation === 'ExternalMerge' && step.targetNodeId === 'clause'));
  const drawings = prepared.relationRenderPlan.frames[1].items.filter(item => item.relationRef.relationIndex === 0);
  assert.ok(drawings.some(item => item.kind === 'fallback'));
  assert.ok(!drawings.some(item => item.kind === 'trajectory'));
  assert.ok(!steps.slice(0, relationMoment).some(step => step.replayKind === 'micro' && step.targetNodeId === 'complex'));
  for (const step of steps.slice(0, relationMoment).filter(step => step.replayFrameIndex === 1)) {
    assert.equal(find([step.replayCanvasData], 'lower').word, 'was');
    assert.notEqual(find([step.replayCanvasData], 'lower').silent, true);
    assert.ok(!step.replayVisibleNodeIds.includes('higher'));
  }
  for (const step of steps.slice(relationMoment)) {
    assert.ok(step.replayVisibleNodeIds.includes('higher'), 'the higher copy appears when the lower copy changes');
    assert.equal(find([step.replayCanvasData], 'higher').word, 'was');
    assert.notEqual(find([step.replayCanvasData], 'higher').silent, true);
    assert.equal(find([step.replayCanvasData], 'lower').silent, true);
  }
  const complete = steps.at(-1);
  assert.equal(complete.operation, 'StageRecord');
  for (const authored of input.derivationStages.at(-1).workspaceForest.flatMap(nodes)) {
    const painted = find([complete.replayCanvasData], authored.id);
    assert.ok(complete.replayVisibleNodeIds.includes(authored.id), authored.id);
    for (const key of ['label', 'word', 'silent', 'lineageId']) assert.equal(painted[key], authored[key], `${authored.id}.${key}`);
  }
  assert.deepEqual(input, original);
});

test('a neutral copy change does not consume a later independent contextual rewrite', () => {
  const input = deferredCopy();
  input.derivationStages[0].workspaceForest.push(atom('independent', 'X', { word: 'before-context' }));
  input.derivationStages[1].workspaceForest.push(atom('independent', 'X', { word: 'after-context' }));
  input.derivationStages[1].relations[0].anchors.context = 'independent';
  input.derivationStages[1].relations[1] = { relation: 'Independent contextual rewrite',
    anchors: { output: 'independent' }, priorAnchors: { input: 'independent' } };
  const original = structuredClone(input);
  const steps = prepareReplay({ ...input, includePlayback: true }).playbackSteps;
  const moments = steps.filter(step => step.replayRelationIdentity?.stageIndex === 1);
  assert.equal(find([moments[0].replayCanvasData], 'higher').word, 'was');
  assert.equal(find([moments[0].replayCanvasData], 'independent').word, 'before-context');
  assert.equal(find([moments[1].replayCanvasData], 'independent').word, 'after-context');
  assert.deepEqual(input, original);
});

test('neutral copy ownership requires a unique authored pair and retains independent context', () => {
  const ownership = input => {
    const plan = buildDerivationReplayPlan(input);
    return resolveFallbackTreeTransitionOwnership(plan.stages[1].relationSteps[0],
      input.derivationStages[0].workspaceForest, input.derivationStages[1].workspaceForest);
  };
  const input = deferredCopy();
  const result = ownership(input);
  assert.ok(result.currentNodeIds.has('higher'));
  assert.ok(result.currentNodeIds.has('lower'));
  assert.ok(!result.currentNodeIds.has('host'));
  assert.deepEqual([...result.priorNodeIds], ['lower']);
  for (const variant of ['different-lineage', 'missing-lineage', 'duplicate-id', 'second-landing', 'wrong-slot']) {
    const changed = deferredCopy(), stages = changed.derivationStages;
    const current = stages[1].workspaceForest;
    if (variant === 'different-lineage') find(current, 'higher').lineageId = 'other';
    if (variant === 'missing-lineage') delete find(current, 'higher').lineageId;
    if (variant === 'duplicate-id') current.push(structuredClone(find(current, 'higher')));
    if (variant === 'second-landing') {
      current.push({ ...find(current, 'higher'), id: 'another' });
      stages[1].relations[0].anchors.anotherCopy = 'another';
    }
    if (variant === 'wrong-slot') find(current, 'base').children.reverse();
    assert.ok(!ownership(changed)?.currentNodeIds.has('higher'), variant);
  }
});

for (const direction of ['ltr', 'rtl']) {
  test(`${direction}: an unrecognized copy graph has finite geometry through completion`, () => {
    const input = deferredCopy(), original = structuredClone(input);
    const steps = prepareReplay({ ...input, includePlayback: true }).playbackSteps;
    const groups = buildStageLayoutGroups(steps, input.derivationStages);
    const sizes = new Map(input.derivationStages.map((_, i) => [i, stageTreeLayoutSize(steps, i, 1600, 948, groups)]));
    const positions = new Map([...sizes].flatMap(([i, size]) => [...buildStageCoordinateReservations(steps, i, size, i => sizes.get(i), direction)]));
    for (const step of steps) {
      const root = d3.hierarchy(step.replayCanvasData); applyVizIds(root);
      const visible = new Set(step.replayVisibleNodeIds);
      for (const node of layoutSyntaxTree(root, sizes.get(step.replayFrameIndex), direction,
        positions.get(step.replayCanvasData), visible).descendants().filter(node => visible.has(getNodeId(node)) && !node.data.replayLayoutOnly)) {
        assert.ok(Number.isFinite(node.x) && Number.isFinite(node.y));
      }
    }
    assert.deepEqual(input, original);
  });
}

function scenario(direction, { owned = true, needed = true } = {}) {
  const branch = (id, label, children) => ({ id, label, children });
  const word = (id, text) => ({ id, label: text, word: text });
  const peer = () => branch('peer', 'N', [word('peerWord', 'peer')]);
  const before = branch('root', 'P', [
    branch('source', 'DP', [word('sourceWord', 'complete source')]), peer()
  ]);
  const after = () => branch('root', 'P', [
    { id: 'source', label: 'DP', silent: true }, peer(),
    branch('landing', 'DP', [word('landingWord', 'complete source')])
  ]);
  const canvases = [before, after(), branch('workspace', '', [after(), word('next', 'next')])];
  const base = new Map();
  const scenes = canvases.map((canvas, index) => {
    const root = d3.hierarchy(canvas); applyVizIds(root);
    const points = new Map(root.descendants().map(node => {
      const id = getNodeId(node);
      const x = id === 'source' || id === 'sourceWord' ? (index ? 300 : 0)
        : id === 'peer' || id === 'peerWord' ? (needed ? 450 : 900)
          : id === 'landing' || id === 'landingWord' ? 1400 : id === 'next' ? 2200 : 800;
      const y = id.endsWith('Word') ? 300 : id === 'root' ? 0 : 150;
      return [id, { x, y }];
    }));
    base.set(canvas, points);
    const nodes = new Map(root.descendants().filter(node => getNodeId(node) !== 'workspace').map(node => {
      const point = points.get(getNodeId(node));
      return [getNodeId(node), Object.assign(node, { ...point, x: direction === 'rtl' ? 3000 - point.x : point.x })];
    }));
    const step = index === 1 ? {
      replayKind: 'relation', replayRelationIdentity: { stageIndex: 1, relationIndex: 1 },
      replayRelationLinks: [{ authoredRelationKey: owned ? '1:1' : '1:0', renderFamily: 'trajectory',
        priorSourceNodeId: 'source', witnessNodeId: 'source', targetNodeId: 'landing' }]
    } : { replayKind: 'micro', operation: index ? 'LexicalSelect' : 'ExternalMerge',
      targetNodeId: index ? 'next' : 'root' };
    return { canvas, nodes, coordinates: points, size: [3000, 1000], step };
  });
  const cache = new Map(), created = [];
  const render = (scene, points) => {
    let plans = cache.get(scene);
    if (!plans) cache.set(scene, plans = new Map());
    if (plans.has(points)) return plans.get(points);
    const root = d3.hierarchy(scene.canvas); applyVizIds(root);
    const nodes = root.descendants().filter(node => scene.nodes.has(getNodeId(node))).map(node => {
      const point = points.get(getNodeId(node));
      return Object.assign(node, { ...point, x: direction === 'rtl' ? 3000 - point.x : point.x });
    });
    plans.set(points, nodes);
    created.push({ nodes, positions: nodes.map(node => [getNodeId(node), node.x, node.y]) });
    return nodes;
  };
  const saved = JSON.stringify([...base].map(([canvas, points]) => [canvas, [...points]]));
  const ordinary = reserve(scenes, base, direction, 2, 'root', render, { throughRelations: true });
  const cleared = reserve(scenes, base, direction, 2, 'root', render, { throughRelations: true, clearPriorSources: true });
  assert.equal(JSON.stringify([...base].map(([canvas, points]) => [canvas, [...points]])), saved);
  for (const { nodes, positions } of created) {
    assert.deepEqual(nodes.map(node => [getNodeId(node), node.x, node.y]), positions,
      'cached rendered nodes must remain immutable');
  }
  return { ordinary, cleared, canvases, scenes, base, render };
}

for (const direction of ['ltr', 'rtl']) {
  test(`${direction}: clear the complete prior source, retaining its contour and other current syntax`, () => {
    const { ordinary, cleared, canvases } = scenario(direction);
    const before = ordinary.get(canvases[0]), after = cleared.get(canvases[0]);
    const dx = after.get('source').x - before.get('source').x;
    assert(Math.abs(dx) > 1);
    assert.equal(after.get('sourceWord').x - before.get('sourceWord').x, dx);
    assert.equal(after.get('sourceWord').y - before.get('sourceWord').y, 0);
    assert.deepEqual(after.get('peer'), before.get('peer'));
    assert.deepEqual(after.get('peerWord'), before.get('peerWord'));
    for (const canvas of canvases.slice(1)) assert.deepEqual([...ordinary.get(canvas)], [...cleared.get(canvas)],
      'own movement and final geometry stay native');
  });
  test(`${direction}: clear prior sources only for the exact owning relation`, () => {
    const { ordinary, cleared, canvases } = scenario(direction, { owned: false });
    for (const canvas of canvases) assert.deepEqual([...ordinary.get(canvas)], [...cleared.get(canvas)]);
  });
  test(`${direction}: leave a clear current source unchanged`, () => {
    const { ordinary, cleared, canvases } = scenario(direction, { needed: false });
    for (const canvas of canvases) assert.deepEqual([...ordinary.get(canvas)], [...cleared.get(canvas)]);
  });

  test(`${direction}: repeated clearance policies reuse the reservation without changing any attempt`, () => {
    const { canvases, scenes, base, render } = scenario(direction);
    const prepared = prepareComponentLifetimeReservations(scenes, base, direction, 2, 'root', render);
    const policies = [
      {}, { throughRelations: true },
      { throughRelations: true, reserveSourceProjections: true },
      { throughRelations: true, carryUntilMovement: true },
      { throughRelations: true, clearPriorSources: true },
      { throughRelations: true, reserveSourceProjections: true, carryUntilMovement: true, clearPriorSources: true }
    ];
    const snapshot = plan => canvases.map(canvas => [...plan.get(canvas)].map(([id, point]) => [id, { ...point }]));
    const original = snapshot(base), prior = [];
    for (const policy of policies) {
      const expected = snapshot(reserve(scenes, base, direction, 2, 'root', render, policy));
      const actual = prepared(policy);
      assert.deepEqual(snapshot(actual), expected, JSON.stringify(policy));
      prior.push({ actual, expected });
      for (const result of prior) assert.deepEqual(snapshot(result.actual), result.expected,
        'a later rejected policy cannot mutate an earlier completed attempt');
    }
    assert.notDeepEqual(prior[1].expected, prior[4].expected,
      'the two prefixes retain distinct prior-source clearance behavior');
    for (const index of [2, 5, 1, 4, 3, 0]) assert.deepEqual(snapshot(prepared(policies[index])), prior[index].expected,
      'later clearance cannot mutate a cached prefix before reuse');
    assert.deepEqual(snapshot(base), original, 'the captured baseline remains immutable');
  });

  test(`${direction}: prepared reservations belong only to their captured baseline`, () => {
    const { canvases, scenes, base, render } = scenario(direction);
    const alternate = new Map([...base].map(([canvas, points]) => [canvas,
      new Map([...points].map(([id, point]) => [id, { ...point, x: point.x + 137 }]))]));
    const policy = { throughRelations: true, clearPriorSources: true };
    const first = prepareComponentLifetimeReservations(scenes, base, direction, 2, 'root', render);
    const second = prepareComponentLifetimeReservations(scenes, alternate, direction, 2, 'root', render);
    const expectedFirst = reserve(scenes, base, direction, 2, 'root', render, policy);
    const expectedSecond = reserve(scenes, alternate, direction, 2, 'root', render, policy);
    for (const [prepared, expected] of [[first, expectedFirst], [second, expectedSecond], [first, expectedFirst]]) {
      const actual = prepared(policy);
      for (const canvas of canvases) assert.deepEqual([...actual.get(canvas)], [...expected.get(canvas)]);
    }
    assert.notDeepEqual([...expectedFirst.get(canvases[0])], [...expectedSecond.get(canvases[0])]);
  });
}

describe('History source clearance', () => {
  function scenario(direction, { owned = true, needed = true, changedSource = false } = {}) {
    const word = (id, text) => ({ id, label: text, word: text });
    const branch = (id, label, children) => ({ id, label, children });
    const source = () => branch('source', 'DP', [word('sourceWord', 'source')]);
    const small = () => branch('obstacle', 'N', [word('obstacleWord', 'small')]);
    const before = branch('root', 'P', [source(), branch('obstacle', 'N', [word('obstacleWord', 'earlier complete obstacle')])]);
    if (changedSource) before.children[0].children[0].word = 'different source material';
    const prior = branch('root', 'P', [source(), small()]);
    const after = () => branch('root', 'P', [{ id: 'source', label: 'DP', silent: true }, small(),
      branch('landing', 'DP', [word('landingWord', 'source')])]);
    const canvases = [before, prior, after(), after()];
    const base = new Map();
    const scenes = canvases.map((canvas, index) => {
      const hierarchy = d3.hierarchy(canvas); applyVizIds(hierarchy);
      const points = new Map(hierarchy.descendants().map(node => {
        const id = getNodeId(node);
        const x = id.startsWith('source') ? (index < 2 ? 0 : 300)
          : id.startsWith('obstacle') ? (index || !needed ? 1100 : 460)
            : id.startsWith('landing') ? 2100 : 900;
        const y = id.endsWith('Word') ? 300 : id === 'root' ? 0 : 150;
        return [id, { x, y }];
      }));
      base.set(canvas, points);
      const nodes = new Map(hierarchy.descendants().map(node => {
        const point = points.get(getNodeId(node));
        return [getNodeId(node), Object.assign(node, { ...point, x: direction === 'rtl' ? 3000 - point.x : point.x })];
      }));
      const step = index === 2 ? { replayKind: 'relation', replayRelationIdentity: { stageIndex: 1, relationIndex: 1 },
        replayRelationLinks: [{ authoredRelationKey: owned ? '1:1' : '1:0', renderFamily: 'trajectory',
          priorSourceNodeId: 'source', witnessNodeId: 'source', targetNodeId: 'landing' }] }
        : { replayKind: index ? 'relation' : 'micro', operation: index ? 'Relation' : 'ExternalMerge', targetNodeId: 'root' };
      return { canvas, nodes, coordinates: points, size: [3000, 1000], step };
    });
    const cache = new Map(), retained = [];
    const render = (scene, points) => {
      let plans = cache.get(scene); if (!plans) cache.set(scene, plans = new Map());
      if (plans.has(points)) return plans.get(points);
      const hierarchy = d3.hierarchy(scene.canvas); applyVizIds(hierarchy);
      const nodes = hierarchy.descendants().map(node => {
        const point = points.get(getNodeId(node));
        return Object.assign(node, { ...point, x: direction === 'rtl' ? 3000 - point.x : point.x });
      });
      plans.set(points, nodes); retained.push([nodes, nodes.map(node => [getNodeId(node), node.x, node.y])]);
      return nodes;
    };
    const input = JSON.stringify([...base].map(([canvas, points]) => [canvas, [...points]]));
    const result = reserve(scenes, base, direction, 3, 'root', render, { throughRelations: true, clearPriorSources: true });
    assert.equal(JSON.stringify([...base].map(([canvas, points]) => [canvas, [...points]])), input);
    for (const [nodes, points] of retained) assert.deepEqual(nodes.map(node => [getNodeId(node), node.x, node.y]), points);
    return { result, canvases, base };
  }

  for (const direction of ['ltr', 'rtl']) {
    test(`${direction}: one rigid source slot clears its earlier complete neighbor and later compact neighbor`, () => {
      const { result, canvases, base } = scenario(direction);
      const first = result.get(canvases[0]), last = result.get(canvases[1]);
      assert(Math.abs(first.get('source').x - 300) > 1);
      assert.equal(first.get('source').x, last.get('source').x);
      assert.equal(first.get('sourceWord').x, first.get('source').x);
      assert.equal(last.get('sourceWord').x, last.get('source').x);
      for (let index = 0; index < 2; index++) for (const id of ['obstacle', 'obstacleWord'])
        assert.deepEqual(result.get(canvases[index]).get(id), base.get(canvases[index]).get(id), 'other current syntax is unchanged');
      for (const canvas of canvases.slice(2)) assert.deepEqual([...result.get(canvas)], [...base.get(canvas)], 'clearance stops at its own movement');
    });
    test(`${direction}: another relation cannot borrow the trajectory's source history`, () => {
      const { result, canvases } = scenario(direction, { owned: false });
      assert.equal(result.get(canvases[0]).get('source').x, 0);
    });
    test(`${direction}: a source clear in every current scene needs no extra offset`, () => {
      const { result, canvases } = scenario(direction, { needed: false });
      assert.equal(result.get(canvases[0]).get('source').x, 300);
      assert.equal(result.get(canvases[1]).get('source').x, 300);
    });
    test(`${direction}: changed earlier material is outside the exact source lifetime`, () => {
      const { result, canvases } = scenario(direction, { changedSource: true });
      assert.equal(result.get(canvases[0]).get('sourceWord').x, 0);
      assert.equal(result.get(canvases[1]).get('sourceWord').x, 300);
    });
  }
});

function example(direction,{material=false,unownedWrapper=false,ownMerge=true}={}){
 const branch=(id,children)=>({id,label:id,children});const part=(id,changed=false)=>branch(id,[{id:id+'Word',label:changed?'changed':id,word:changed?'changed':id}]);
 const a=()=>part('a'), b=(change=false)=>part('b',change),forest=()=>branch('workspace',[a(),b()]);
 const joined=(changed=false)=>branch('phrase',[a(),b(changed)]);
 const semantic=unownedWrapper?branch('extra',[joined()]):joined(material);
 const landed=branch('landing',[a(),b(material)]);
 const canvases=[a(),forest(),forest(),joined(),semantic,landed];
 const base=new Map();const scenes=canvases.map((canvas,index)=>{
  const root=d3.hierarchy(canvas);applyVizIds(root);const coordinates=new Map(root.descendants().map(n=>{
   const id=getNodeId(n);let x=id.startsWith('a')?(index<2?0:500):id.startsWith('b')?(index<2?500:1000):750;let y=id.endsWith('Word')?300:id==='a'||id==='b'?100:-100;return[id,{x,y}];
  }));base.set(canvas,coordinates);const nodes=new Map(root.descendants().filter(n=>getNodeId(n)!=='workspace').map(n=>[getNodeId(n),Object.assign(n,{...coordinates.get(getNodeId(n)),x:direction==='rtl'?2000-coordinates.get(getNodeId(n)).x:coordinates.get(getNodeId(n)).x})]));
  const step=index===3?{replayKind:ownMerge?'micro':'relation',operation:ownMerge?'ExternalMerge':'semantic attachment',targetNodeId:'phrase'}:index===4?{replayKind:'relation',operation:'PFRealization',replayRelationIdentity:{stageIndex:2,relationIndex:1},replayRelationLinks:[{authoredRelationKey:'2:0',renderFamily:'trajectory',priorSourceNodeId:'phrase'}]}:index===5?{replayKind:'relation',operation:'InternalMerge',replayRelationIdentity:{stageIndex:3,relationIndex:0},replayRelationLinks:[{authoredRelationKey:'3:0',renderFamily:'trajectory',priorSourceNodeId:'phrase',targetNodeId:'landing'}]}:{replayKind:'micro',operation:index?'LexicalSelect':'Project',targetNodeId:index?'b':'a'};
  return{canvas,nodes,coordinates,size:[2000,1000],step};
 });
 const render=(scene,coordinates)=>{const root=d3.hierarchy(scene.canvas);applyVizIds(root);return root.descendants().filter(n=>scene.nodes.has(getNodeId(n))).map(n=>Object.assign(n,{...coordinates.get(getNodeId(n)),x:direction==='rtl'?2000-coordinates.get(getNodeId(n)).x:coordinates.get(getNodeId(n)).x}));};
 const saved=JSON.stringify([...base].map(([c,p])=>[c,[...p]]));const output=reserveCompleteComponentLifetime(scenes,base,direction,2,'a',render, { throughRelations: true, carryUntilMovement: true });
 const delta=i=>output.get(canvases[i]).get('b').x-base.get(canvases[i]).get('b').x;
 assert.equal(JSON.stringify([...base].map(([c,p])=>[c,[...p]])),saved);
 return{delta,output,base,canvases};
}
for(const direction of ['ltr','rtl']){
 test(direction+': exact merge carries clearance to the containing source movement',()=>{const {delta}=example(direction);assert(Math.abs(delta(1))>1);assert.equal(delta(3),delta(1));assert.equal(delta(4),delta(3),'a stale earlier trajectory on PF does not release clearance');assert.equal(delta(5),0,'only exact current movement releases it');});
 test(direction+': changed material ends the selected-source contour',()=>{const {delta}=example(direction,{material:true});assert(Math.abs(delta(3))>1);assert.equal(delta(4),0);});
 test(direction+': an unowned wrapper still ends selected-source ownership',()=>{const {delta}=example(direction,{unownedWrapper:true});assert(Math.abs(delta(3))>1);assert.equal(delta(4),0);});
 test(direction+': semantic attachment cannot use the structural-merge allowance',()=>{const {delta}=example(direction,{ownMerge:false});assert(Math.abs(delta(1))>1);assert.equal(delta(3),0);});
}

describe('Workspace source clearance', () => {
  for (const [replayKind, operation, name] of [
    ['micro', 'ExternalMerge', 'initial clearance preserves the proportions of the completed tree'],
    ['relation', 'Attach a current phrase', 'a relation attachment ends clearance of a newly selected source']
  ]) for (const direction of ['ltr', 'rtl']) test(`${direction}: ${name}`, () => {
    const subtree = (id, label) => ({id, label, children:[{id:`${id}-word`,label:label.toLowerCase(),word:label.toLowerCase()}]});
    const a = () => subtree('a','N'), b = () => subtree('b','V');
    const forest = () => ({id:'workspace',label:'',replayOrigin:{kind:'workspace'},children:[a(),b()]});
    const canvases = [a(),forest(),forest(),{id:'phrase',label:'VP',children:[a(),b()]}];
    const coordinates = new Map();
    const size = [2000,1000];
    const scenes=canvases.map((canvas,index)=>{
      const root=d3.hierarchy(canvas);applyVizIds(root);
      const visible=new Set(root.descendants().map(getNodeId).filter(id=>id!=='workspace'));
      const points=new Map([
        ['a',{x:index<2?0:500,y:100}],['a-word',{x:index<2?0:500,y:300}],
        ['b',{x:index<2?500:1000,y:100}],['b-word',{x:index<2?500:1000,y:300}],['phrase',{x:750,y:0}]
      ]);
      coordinates.set(canvas,points);
      const nodes=new Map(layoutSyntaxTree(root,size,direction,points,visible).descendants().filter(n=>visible.has(getNodeId(n))).map(n=>[getNodeId(n),n]));
      return {canvas,coordinates:points,size,nodes,step:{replayKind:index===3?replayKind:'micro',operation:index===3?operation:'LexicalSelect',targetNodeId:index===3?'phrase':'b'}};
    });
    const render=(scene,points)=>{
      const root=d3.hierarchy(scene.canvas);applyVizIds(root);
      return layoutSyntaxTree(root,size,direction,points,new Set(scene.nodes.keys())).descendants().filter(n=>scene.nodes.has(getNodeId(n)));
    };
    const saved=structuredClone([...coordinates].map(([canvas,points])=>[canvas,[...points]]));
    const result=reserveCompleteComponentLifetime(scenes,coordinates,direction,2,'a',render, { throughRelations: true });
    const atBirth=new Map(render(scenes[1],result.get(canvases[1])).map(n=>[getNodeId(n),n]));
    assert(Math.abs(atBirth.get('a').x-atBirth.get('b').x)>150,'birth receives real clearance');
    const before=new Map(render(scenes[3],coordinates.get(canvases[3])).map(n=>[getNodeId(n),n]));
    const after=new Map(render(scenes[3],result.get(canvases[3])).map(n=>[getNodeId(n),n]));
    for(const [id,node] of before){
      assert(Math.abs((after.get(id).x-after.get('phrase').x)-(node.x-before.get('phrase').x))<1e-6,`${id} keeps its final horizontal offset`);
      assert.equal(after.get(id).y-after.get('phrase').y,node.y-before.get('phrase').y);
    }
    assert.deepEqual([...coordinates].map(([canvas,points])=>[canvas,[...points]]),saved);
  });

  function scenario(direction, materialChange) {
    const nominal = () => ({id:'noun',label:'N',children:[{id:'noun-word',label:'name',word:'name'}]});
    const verbal = (changed=false) => ({id:'verb',label:'V',children:[{id:'verb-word',label:changed?'went':'go',word:changed?'went':'go'}]});
    const independent = () => ({id:'other-phrase',label:'XP',children:[{id:'other-a',label:'X'},{id:'other-b',label:'Y'}]});
    const separate = (index) => ({id:'workspace',label:'',replayOrigin:{kind:'workspace'},children:[nominal(),verbal(materialChange&&index>=3),...(index>=3?[independent()]:[])]});
    const canvases=[nominal(),separate(1),separate(2),separate(3),separate(4),{
      id:'workspace',label:'',replayOrigin:{kind:'workspace'},children:[
        {id:'phrase',label:'VP',children:[nominal(),verbal(materialChange)]},independent()]
    }];
    const size=[2200,1000],coordinates=new Map();
    const scenes=canvases.map((canvas,index)=>{
      const root=d3.hierarchy(canvas);applyVizIds(root);
      const visible=new Set(root.descendants().map(getNodeId).filter(id=>id!=='workspace'&&!(index===1&&id==='verb')));
      const points=new Map([
        ['noun',{x:index<4?0:500,y:100}],['noun-word',{x:index<4?0:500,y:300}],
        ['verb',{x:index<4?500:1000,y:100}],['verb-word',{x:index<4?500:1000,y:300}],
        ['phrase',{x:750,y:0}],['other-phrase',{x:1900,y:0}],['other-a',{x:1800,y:100}],['other-b',{x:2000,y:100}]
      ]);
      coordinates.set(canvas,points);
      const nodes=new Map(layoutSyntaxTree(root,size,direction,points,visible).descendants().filter(n=>visible.has(getNodeId(n))).map(n=>[getNodeId(n),n]));
      return {canvas,coordinates:points,size,nodes,step:{
        replayKind:index===3&&materialChange?'relation':'micro',
        operation:['Project','LexicalSelect','Project',materialChange?'PFRealization':'ExternalMerge','LexicalSelect','ExternalMerge'][index],
        targetNodeId:['noun','verb-word','verb',materialChange?'verb-word':'other-phrase','future','phrase'][index]
      }};
    });
    const render=(scene,points)=>{
      const root=d3.hierarchy(scene.canvas);applyVizIds(root);
      return layoutSyntaxTree(root,size,direction,points,new Set(scene.nodes.keys())).descendants().filter(n=>scene.nodes.has(getNodeId(n)));
    };
    const original=structuredClone([...coordinates].map(([canvas,points])=>[canvas,[...points]]));
    const result=reserveCompleteComponentLifetime(scenes,coordinates,direction,4,'noun',render, { throughRelations: true });
    const frame=(index,plan=result)=>new Map(render(scenes[index],plan.get(canvases[index])).map(n=>[getNodeId(n),n]));
    return {frame,coordinates,original,scenes};
  }

  for (const direction of ['ltr','rtl']) {
    test(`${direction}: source clearance survives projection and an unrelated merge, then ends at its own merge`,()=>{
      const run=scenario(direction,false),birth=run.frame(1),project=run.frame(2),other=run.frame(3);
      assert(Math.abs(birth.get('noun-word').x-birth.get('verb-word').x)>150,'the selected word receives clearance');
      assert.equal(project.get('verb-word').x,birth.get('verb-word').x,'unary projection keeps the selected word fixed');
      assert.equal(other.get('verb-word').x,project.get('verb-word').x,'a merge in another workspace cannot release clearance');
      const before=run.frame(5,run.coordinates),after=run.frame(5);
      for(const id of ['phrase','noun','noun-word','verb','verb-word']) {
        assert(Math.abs((after.get(id).x-after.get('phrase').x)-(before.get(id).x-before.get('phrase').x))<1e-6,`${id} retains the completed relative geometry`);
        assert.equal(after.get(id).y,before.get(id).y);
      }
      assert.deepEqual([...run.coordinates].map(([canvas,points])=>[canvas,[...points]]),run.original);
    });
    test(`${direction}: a changed material lifetime does not inherit the preceding birth offset`,()=>{
      const run=scenario(direction,true),before=run.frame(2),changed=run.frame(3),native=run.frame(3,run.coordinates);
      assert.notEqual(before.get('verb-word').x,run.frame(2,run.coordinates).get('verb-word').x,'the prior source had a clearance offset');
      assert.equal(changed.get('verb-word').data.word,'went');
      assert.equal(changed.get('verb-word').x,native.get('verb-word').x,
        'the new material does not inherit the preceding word offset');
    });
  }

  for (const direction of ['ltr', 'rtl']) test(`${direction}: a selected word reserves its projected head's clearance before either moves`, () => {
    const existing = () => ({id:'a',label:'NP',children:[{id:'aw',label:'long noun',word:'long noun'}]});
    const selected = () => ({id:'b',label:'V',children:[{id:'bw',label:'go',word:'go'}]});
    const forest = () => ({id:'workspace',label:'',children:[existing(),selected()]});
    const canvases = [existing(),forest(),forest(),{id:'phrase',label:'VP',children:[existing(),selected()]}];
    const size=[2200,1200],base=new Map();
    const scenes=canvases.map((canvas,index)=>{
      const hierarchy=d3.hierarchy(canvas);applyVizIds(hierarchy);
      const visible=new Set(hierarchy.descendants().map(getNodeId).filter(id=>id!=='workspace'&&!(index===1&&id==='b')));
      const coordinates=new Map([['a',{x:index===0?500:0,y:100}],['aw',{x:index===0?500:0,y:500}],['b',{x:500,y:100}],['bw',{x:500,y:700}],['phrase',{x:250,y:0}]]);
      base.set(canvas,coordinates);
      const nodes=new Map(layoutSyntaxTree(hierarchy,size,direction,coordinates,visible).descendants().filter(n=>visible.has(getNodeId(n))).map(n=>[getNodeId(n),n]));
      return{canvas,coordinates,size,nodes,step:{replayKind:'micro',operation:['Project','LexicalSelect','Project','ExternalMerge'][index],targetNodeId:['a','bw','b','phrase'][index]}};
    });
    const render=(scene,coordinates)=>{const hierarchy=d3.hierarchy(scene.canvas);applyVizIds(hierarchy);return layoutSyntaxTree(hierarchy,size,direction,coordinates,new Set(scene.nodes.keys())).descendants().filter(n=>scene.nodes.has(getNodeId(n)));};
    const result=retainUnchangedComponentLifetime(scenes,base,direction,1,'a',render);
    const frame=(index,reservations=result)=>new Map(render(scenes[index],reservations.get(canvases[index])).map(n=>[getNodeId(n),n]));
    const birth=frame(1),project=frame(2);
    assert.equal(birth.get('bw').x,project.get('bw').x,'projection cannot move the already selected word');
    assert(Math.abs(project.get('a').x-project.get('b').x)>150,'the future head receives clearance before selection');
    assert.deepEqual([...frame(3)].map(([id,n])=>[id,n.x,n.y]),[...frame(3,base)].map(([id,n])=>[id,n.x,n.y]),'the real attachment keeps native geometry');
  });
});
