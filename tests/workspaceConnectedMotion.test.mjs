import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import * as d3 from 'd3';
import { reserveWorkspaceAttachments } from '../replay/workspacePlacement.ts';
import { applyVizIds, getNodeId } from '../replay/displayIdentity.ts';
import { layoutSyntaxTree } from '../replay/treeLayout.ts';
import { workspaceMotionOwnership } from '../replay/workspaceMotionOwnership.ts';
import fs from 'node:fs';
import { prepareReplay } from '../replay/prepareReplay.ts';
import { buildStageCoordinateReservations } from '../replay/stageCoordinates.ts';
import { buildStageLayoutGroups, stageTreeLayoutSize } from '../replay/stageCamera.ts';
import { visibleComponentNodes } from '../replay/visibleComponent.ts';
import { directionsFor } from './helpers/rtlMirror.mjs';

function shorteningScenario(relationName, connected) {
  const longWord = 'abcdefghijklmnopqrstuvwxabcdefghijklmnop';
  const noun = () => ({ id: 'object', label: 'N', children: [{ id: 'object-word', label: 'Bob', word: 'Bob' }] });
  const verb = (long = true) => ({ id: 'verb', label: 'V', children: [{
    id: 'verb-word', label: long ? longWord : 'did', word: long ? longWord : 'did'
  }] });
  const forest = children => ({ id: 'workspace', label: '', replayOrigin: { kind: 'workspace' }, children });
  const phrase = long => ({ id: 'phrase', label: 'VP', children: [noun(), verb(long)] });
  const canvases = [noun(), forest([noun(), verb()]), forest([noun(), verb()]),
    phrase(true), phrase(false), forest([phrase(false), { id: 'tense', label: 'T' }])];
  for (const [index, canvas] of canvases.entries()) {
    const pending = [canvas]; let branch, nominal;
    while (pending.length) { const node = pending.pop(); if (node.id === 'verb') branch = node; if (node.id === 'object') nominal = node; pending.push(...(node.children ?? [])); }
    if (!branch) continue;
    const hidden = { id: 'invisible-parent', label: 'future', children: branch.children };
    branch.children = index < 4 ? [hidden] : [];
    if (index >= 4) nominal.children.push(hidden);
  }
  const visible = [
    ['object', 'object-word'],
    ['object', 'object-word', 'verb-word'],
    ['object', 'object-word', 'verb', 'verb-word'],
    ['phrase', 'object', 'object-word', 'verb', 'verb-word'],
    ['phrase', 'object', 'object-word', 'verb', 'verb-word'],
    ['phrase', 'object', 'object-word', 'verb', 'verb-word', 'tense']
  ];
  if (connected) for (const ids of visible) if (ids.includes('verb-word')) ids.push('invisible-parent');
  const operations = ['Project', 'LexicalSelect', 'Project', 'ExternalMerge', relationName, 'LexicalSelect'];
  const targets = ['object', 'verb-word', 'verb', 'phrase', 'verb-word', 'tense'];
  const steps = canvases.map((canvas, index) => ({
    replayFrameIndex: 0, replayStageStepIndex: index,
    replayKind: index === 4 ? 'relation' : 'micro', operation: operations[index],
    targetNodeId: targets[index], targetLabel: '', sourceLabels: [],
    replayRelationIdentity: index === 4 ? { stageIndex: 0, relationIndex: 1 } : undefined,
    replayCanvasData: canvas, replayVisibleNodeIds: visible[index]
  }));
  // The later selection changes the available layout. The candidate may reserve
  // that space early, but may not move its resulting discontinuity to PF.
  const coordinates = new Map(canvases.map((canvas, index) => [canvas, new Map(Object.entries({
    phrase: { x: 500, y: 0 }, object: { x: index === 5 ? 700 : 0, y: 200 },
    'object-word': { x: index === 5 ? 700 : 0, y: 400 },
    verb: { x: index === 5 ? 1200 : 1000, y: 200 },
    'verb-word': { x: (connected ? index >= 4 : index === 5) ? 1200 : 1000, y: 400 },
    'invisible-parent': {x: (connected ? index >= 4 : index === 5) ? 1200 : 1000, y:300}, tense: { x: 1900, y: 0 }
  }))]));
  return { steps, coordinates, canvases };
}

for (const direction of ['ltr', 'rtl']) for (const relationName of ['PFRealization', 'Exponent correspondence', 'Constituent movement']) {
  const connected = relationName === 'Constituent movement';
  test(`${direction} ${relationName}: ${connected ? 'a connected participant retains authored motion' : 'hidden scaffold reparenting cannot authorize motion'}`, () => {
    const {steps, coordinates} = shorteningScenario(relationName, connected);
    const savedSteps = JSON.stringify(steps), savedCoordinates = structuredClone(coordinates);
    const size = [2200, 1000];
    const result = reserveWorkspaceAttachments({ steps, sizes: new Map([[0, size]]), direction, coordinatesForStage: () => coordinates });
    const point = (frame, id, reservations = result) => {
      const step = steps[frame], root = d3.hierarchy(step.replayCanvasData); applyVizIds(root);
      return layoutSyntaxTree(root, size, direction, reservations.get(step.replayCanvasData), new Set(step.replayVisibleNodeIds))
        .descendants().find(node => getNodeId(node) === id);
    };
    const before = point(3, 'verb-word'), after = point(4, 'verb-word');
    const visibleParent = (node, frame) => node.parent && steps[frame].replayVisibleNodeIds.includes(getNodeId(node.parent)) ? getNodeId(node.parent) : null;
    assert.equal(visibleParent(before,3),visibleParent(after,4),'the immediate visible parent has not changed');
    if (connected) {
      assert(Math.abs(after.x-before.x)>1e-6,'the visible constituent can reparent at its relation');
      const finalRoot = point(5,'phrase'), nativeRoot = point(5,'phrase',coordinates);
      for (const id of steps[5].replayVisibleNodeIds.filter(id => id !== 'tense')) {
        const final = point(5,id), native = point(5,id,coordinates);
        assert(Math.hypot(final.x-finalRoot.x-(native.x-nativeRoot.x), final.y-finalRoot.y-(native.y-nativeRoot.y))<1e-6,
          `${id} preserves the completed relative geometry`);
      }
    }
    else {
      assert.equal(visibleParent(before,3),null,'the terminal remains a separate visible component');
      assert.equal(after.x,before.x,'changing invisible ancestors cannot move the separate terminal');
    }
    assert.equal(after.y,before.y);
    assert.equal(after.data.word,'did');
    assert.equal(JSON.stringify(steps),savedSteps);
    assert.deepEqual(coordinates,savedCoordinates);
  });
}

describe('Visible motion', () => {
  function shorteningScenario(relationName, persistentTrajectory = false) {
    const longWord = 'abcdefghijklmnopqrstuvwxabcdefghijklmnop';
    const noun = () => ({ id: 'object', label: 'N', children: [{ id: 'object-word', label: 'Bob', word: 'Bob' }] });
    const verb = (long = true) => ({ id: 'verb', label: 'V', children: [{
      id: 'verb-word', label: long ? longWord : 'did', word: long ? longWord : 'did'
    }] });
    const forest = children => ({ id: 'workspace', label: '', replayOrigin: { kind: 'workspace' }, children });
    const phrase = long => ({ id: 'phrase', label: 'VP', children: [noun(), verb(long)] });
    const canvases = [noun(), forest([noun(), verb()]), forest([noun(), verb()]),
      phrase(true), phrase(false), forest([phrase(false), { id: 'tense', label: 'T' }])];
    const visible = [
      ['object', 'object-word'],
      ['object', 'object-word', 'verb-word'],
      ['object', 'object-word', 'verb', 'verb-word'],
      ['phrase', 'object', 'object-word', 'verb', 'verb-word'],
      ['phrase', 'object', 'object-word', 'verb', 'verb-word'],
      ['phrase', 'object', 'object-word', 'verb', 'verb-word', 'tense']
    ];
    const operations = ['Project', 'LexicalSelect', 'Project', 'ExternalMerge', relationName, 'LexicalSelect'];
    const targets = ['object', 'verb-word', 'verb', 'phrase', 'verb-word', 'tense'];
    const steps = canvases.map((canvas, index) => ({
      replayFrameIndex: 0, replayStageStepIndex: index,
      replayKind: index === 4 ? 'relation' : 'micro', operation: operations[index],
      targetNodeId: targets[index], targetLabel: '', sourceLabels: [],
      replayRelationIdentity: index === 4 ? { stageIndex: 0, relationIndex: 1 } : undefined,
      replayRelationLinks: index === 4 && persistentTrajectory ? [{
        authoredRelationKey: '0:0', renderFamily: 'trajectory',
        priorSourceNodeId: 'verb', witnessNodeId: 'verb', targetNodeId: 'object'
      }] : [],
      replayCanvasData: canvas, replayVisibleNodeIds: visible[index]
    }));
    // The later selection changes the available layout. The candidate may reserve
    // that space early, but may not move its resulting discontinuity to PF.
    const coordinates = new Map(canvases.map((canvas, index) => [canvas, new Map(Object.entries({
      phrase: { x: 500, y: 0 }, object: { x: index === 5 ? 700 : 0, y: 200 },
      'object-word': { x: index === 5 ? 700 : 0, y: 400 },
      verb: { x: index === 5 ? 1200 : 1000, y: 200 },
      'verb-word': { x: index === 5 ? 1200 : 1000, y: 400 }, tense: { x: 1900, y: 0 }
    }))]));
    return { steps, coordinates, canvases };
  }

  for (const direction of ['ltr', 'rtl']) for (const relationName of ['PFRealization', 'Exponent correspondence']) {
    for (const persistentTrajectory of [false, true]) test(`${direction} ${relationName}${persistentTrajectory ? ' with an earlier trajectory' : ''}: a material-only relation cannot become the exit for a clearance shift`, () => {
      const { steps, coordinates, canvases } = shorteningScenario(relationName, persistentTrajectory);
      const original = JSON.stringify(steps), savedCoordinates = structuredClone(coordinates);
      const size = [2200, 1000];
      const result = reserveWorkspaceAttachments({ steps, sizes: new Map([[0, size]]), direction, coordinatesForStage: () => coordinates });
      const point = (frame, id) => {
        const step = steps[frame], root = d3.hierarchy(step.replayCanvasData);
        applyVizIds(root);
        const tree = layoutSyntaxTree(root, size, direction, result.get(step.replayCanvasData),
          new Set(step.replayVisibleNodeIds));
        return tree.descendants().find(node => getNodeId(node) === id);
      };
      assert.equal(coordinates.get(canvases[3]).get('verb-word').x,
        coordinates.get(canvases[4]).get('verb-word').x, 'the original PF step has no movement');
      const before = point(3, 'verb-word'), after = point(4, 'verb-word');
      assert.equal(after.x, before.x, 'changing the pronounced material must not relocate the same terminal');
      assert.equal(after.y, before.y);
      assert.equal(after.data.word, 'did', 'the authored realization still changes at its own moment');
      assert.equal(JSON.stringify(steps), original, 'placement does not alter the replay records');
      assert.deepEqual(coordinates, savedCoordinates, 'input reservations remain immutable');
    });
  }
});

const atom = (id, word = id) => ({ id, word, children: [] });
const fork = (id, ...children) => ({ id, children });
function view(...roots) {
  const nodes = new Map(), parents = new Map(), material = new Map(), topology = new Map();
  function visit(node, owner) {
    nodes.set(node.id, node);
    if (owner) parents.set(node.id, owner);
    node.children.forEach(child => visit(child, node.id));
    material.set(node.id, JSON.stringify([node.word, node.children.map(child => [child.id, material.get(child.id)])]));
    topology.set(node.id, JSON.stringify(node.children.map(child => [child.id, topology.get(child.id)])));
  }
  roots.forEach(node => visit(node));
  return { material, topology, ids: () => nodes.keys(), has: id => nodes.has(id), parent: id => parents.get(id),
    children: id => nodes.get(id)?.children.map(child => child.id) ?? [],
    contains: (root, id) => { for (let p = id; p; p = parents.get(p)) if (p === root) return true; return false; },
    *members(root) { const pending = [root]; while (pending.length) { const id = pending.pop(); if (!nodes.has(id)) continue; yield id; pending.push(...nodes.get(id).children.map(child => child.id).reverse()); } }
  };
}
const motion = (before, current, step) => workspaceMotionOwnership({ before, current, step,
  sameMaterial: id => before.material.get(id) === current.material.get(id),
  sameTopology: id => before.topology.get(id) === current.topology.get(id) });
const relation = (overrides = {}) => ({ replayKind: 'relation', operation: 'Movement',
  replayRelationIdentity: { stageIndex: 1, relationIndex: 0 }, replayRelationLinks: [{
    authoredRelationKey: '1:0', renderFamily: 'trajectory', priorSourceNodeId: 'source', witnessNodeId: 'witness', targetNodeId: 'landing', ...overrides
  }] });
const names = iterable => [...iterable].sort();

test('new exact unary Project owns its complete unchanged input, not another workspace', () => {
  const input = fork('input', atom('word')), before = view(input, atom('other')), current = view(fork('project', input), atom('other'));
  const result = motion(before, current, { replayKind: 'micro', operation: 'Project', targetNodeId: 'project', sourceNodeIds: ['input'] });
  assert.deepEqual(names(result.owned), ['input', 'word']); assert.deepEqual(result.stationary, ['other']);
  for (const sourceNodeIds of [undefined, [], ['other'], ['input', 'other']]) {
    const invalid = motion(before, current, { replayKind: 'micro', operation: 'Project', targetNodeId: 'project', sourceNodeIds });
    assert.equal(invalid.owned.size, 0); assert.deepEqual(invalid.stationary, ['input', 'other']);
  }
});

test('new ordinary merge owns only its complete unchanged incoming components', () => {
  const left = fork('left', atom('word')), right = atom('right'), other = atom('other');
  const result = motion(view(left, right, other), view(fork('joined', left, right), other),
    { replayKind: 'micro', operation: 'ExternalMerge', targetNodeId: 'joined' });
  assert.deepEqual(names(result.owned), ['left', 'right', 'word']); assert.deepEqual(result.stationary, ['other']);
});

test('current head movement owns its exact receiver and leaves subject/object stationary', () => {
  const before = view(fork('clause', atom('subject'), atom('receiver'), fork('vp', atom('source'), atom('object'))));
  const current = view(fork('clause', atom('subject'), fork('complex', atom('landing'), atom('receiver')), fork('vp', atom('witness'), atom('object'))));
  const result = motion(before, current, relation());
  assert.deepEqual(names(result.owned), ['landing', 'receiver', 'source', 'witness']);
  assert.deepEqual(names(result.stationary), ['object', 'subject']);
  assert.deepEqual(motion(before, current, relation()), result);
});

test('a head waiting as its own workspace belongs to the new landing that its raised head joins', () => {
  const vp = fork('vp', atom('subject'), atom('object'));
  const before = view(fork('tp', fork('source', atom('verb')), vp), atom('receiver'), atom('other'));
  const current = view(fork('core', fork('complex', fork('source', atom('verb')), atom('receiver')), fork('tp', atom('witness'), vp)), atom('other'));
  const head = overrides => relation({ trajectoryKind: 'head', priorSourceNodeId: 'source', targetNodeId: 'source', ...overrides });
  const result = motion(before, current, head());
  assert(result.owned.has('receiver')); assert.deepEqual(result.stationary, ['other']);
  assert(!motion(before, current, head({ trajectoryKind: 'phrasal' })).owned.has('receiver'), 'only a head landing joins its receiver');
  const changed = view(fork('core', fork('complex', fork('source', atom('verb')), atom('receiver', 'word')), fork('tp', atom('witness'), vp)), atom('other'));
  assert(!motion(before, changed, head()).owned.has('receiver'), 'a receiver whose material changes keeps its own constraint');
});

test('an exact new extraction wrapper owns its retained host, never its outside sibling', () => {
  const before = view(fork('clause', atom('subject'), fork('host', atom('source'), atom('object'))));
  const current = view(fork('clause', atom('subject'), fork('wrapper', atom('landing'), fork('host', atom('witness'), atom('object')))));
  const result = motion(before, current, relation());
  assert.deepEqual(names(result.owned), ['host', 'landing', 'object', 'source', 'witness']);
  assert.deepEqual(result.stationary, ['subject']);
});

test('a movement daughter on an existing projection releases the same syntax whichever occurrence keeps the source ID', () => {
  // The same movement written three ways: fresh IDs at both occurrences, the
  // landing keeping the source ID, and the lower occurrence keeping it. None
  // releases the receiving interior (lead decision 30 Oct 2026: reserved during
  // construction; the 8 Oct expectation was an unowned-motion shape).
  const before = view(fork('clause', atom('head'), fork('host', fork('bar', atom('source'), atom('object')))));
  const forms = [
    [view(fork('clause', atom('head'), fork('host', atom('landing'), fork('bar', atom('witness'), atom('object'))))), relation()],
    [view(fork('clause', atom('head'), fork('host', atom('source'), fork('bar', atom('witness'), atom('object'))))), relation({ targetNodeId: 'source' })],
    [view(fork('clause', atom('head'), fork('host', atom('landing'), fork('bar', atom('source', ''), atom('object'))))), relation({ witnessNodeId: 'source' })]
  ];
  for (const [current, step] of forms) {
    const result = motion(before, current, step);
    assert(!result.owned.has('object') && !result.owned.has('bar'), 'the receiving interior is not released');
    assert.deepEqual(result.stationary, ['head', 'object']);
  }
  const [[current]] = forms;
  for (const override of [{ authoredRelationKey: '0:0' }, { movementTransition: false }, { priorSourceNodeId: 'head' }]) {
    const invalid = motion(before, current, relation(override));
    assert(!invalid.owned.has('object'), 'an unrelated or unproved insertion cannot release the existing interior');
  }
  const extra = view(fork('clause', atom('head'), fork('host', atom('landing'), atom('unrelated'), fork('bar', atom('witness'), atom('object')))));
  assert(!motion(before, extra, relation()).owned.has('object'), 'unexplained sibling insertion is not movement-owned');
  const preexisting = view(fork('clause', atom('head'), fork('host', atom('landing'), fork('bar', atom('source'), atom('object')))));
  assert(!motion(preexisting, current, relation()).owned.has('object'), 'a persistent landing does not reopen its host');
});

test('adding a landing beside an existing fork does not release unrelated retained siblings', () => {
  for (const position of [0, 1, 2]) {
    const before = view(fork('host', atom('source'), atom('peer')));
    const children = [atom('witness'), atom('peer')]; children.splice(position, 0, atom('landing'));
    const current = view(fork('host', ...children));
    const result = motion(before, current, relation());
    assert(result.owned.has('source')); assert(result.owned.has('witness'));
    assert(!result.owned.has('peer')); assert(result.stationary.includes('peer'));
    assert(!result.owned.has('host'));
  }
});

for (const invalid of [
  { authoredRelationKey: '0:0' }, { renderFamily: 'authored-anchor-link' },
  { priorSourceNodeId: 'missing' }, { witnessNodeId: 'missing' }, { targetNodeId: 'missing' },
  { witnessNodeId: 'landing' }
]) test(`an invalid or stale relation cannot own anything: ${JSON.stringify(invalid)}`, () => {
  const before = view(atom('source'), atom('receiver'), atom('other'));
  const current = view(atom('witness'), fork('wrapper', atom('landing'), atom('receiver')), atom('other'));
  const result = motion(before, current, relation(invalid));
  assert.equal(result.owned.size, 0); assert.deepEqual(names(result.stationary), ['other', 'receiver']);
});

test('a stale trajectory on a nonrelation moment owns nothing', () => {
  const result = motion(view(atom('source'), atom('other')), view(atom('witness'), atom('landing'), atom('other')),
    { ...relation(), replayKind: 'micro' });
  assert.equal(result.owned.size, 0); assert.deepEqual(result.stationary, ['other']);
});

test('owned lower material does not suppress a wholly unowned sibling', () => {
  const parent = fork('parent', atom('source'), atom('other'));
  const result = motion(view(parent), view(parent, atom('landing')), relation({ witnessNodeId: 'source' }));
  assert.deepEqual(result.stationary, ['other']);
});

test('PF material change retains topology-stable points; missing or changed topology does not fabricate witnesses', () => {
  const before = view(fork('parent', atom('word', 'old')), atom('gone'));
  const current = view(fork('parent', atom('word', 'new')), atom('fresh'));
  const result = motion(before, current, { replayKind: 'relation', operation: 'PF' });
  assert.deepEqual(result.stationary, ['parent', 'word']); assert.equal(result.owned.size, 0);
  assert.deepEqual(motion(view(fork('parent', atom('old'))), view(fork('parent', atom('new'))), { replayKind: 'micro' }).stationary, []);
});

test('repeated identical frame views return deterministic witnesses without mutating either view', () => {
  const current = view(fork('parent', atom('a'), atom('b')), atom('other'));
  const initial = [...current.ids()], step = { replayKind: 'relation', operation: 'Agree' };
  const first = motion(current, current, step);
  for (let repeat = 0; repeat < 3; repeat++) assert.deepEqual(motion(current, current, step), first);
  assert.deepEqual(first.stationary, ['parent', 'other']); assert.deepEqual([...current.ids()], initial);
});

const cases = JSON.parse(fs.readFileSync(new URL('../fixtures/replay-regressions/workspace-arabic-continuity.json', import.meta.url))).cases;
const cache = new Map();
// Right to left a record runs only where its layout is not the reflection of left to right.
const directions = record => directionsFor(`replay-regressions/workspace-arabic-continuity.json#/cases/${cases.indexOf(record)}`);
const parent = (node, nodes) => node.parent && nodes.has(getNodeId(node.parent)) ? getNodeId(node.parent) : null;
const material = (node, nodes) => [getNodeId(node), node.data.label, node.data.word, node.data.silent,
  (node.children ?? []).filter(child => nodes.has(getNodeId(child))).map(child => material(child, nodes))];
const adjunctAttachments = {
  'arabic-relative/4': [24, 25, 'mvb'],
  'arabic-relative/5': [25, 26, 'rvb'],
  'arabic-relative/6': [35, 36, 'mvb'],
  'arabic-relative/7': [25, 26, 'rvb'],
  'arabic-relative/8': [35, 36, 'mvb'],
  'arabic-relative/9': [36, 37, 'mvb']
};

function setup(record, width, height, direction) {
  const key = JSON.stringify([record.key, width, height, direction]);
  if (cache.has(key)) return cache.get(key);
  const original = JSON.stringify(record);
  const replay = prepareReplay({ ...record, includePlayback: true });
  const steps = replay.playbackSteps;
  const groups = buildStageLayoutGroups(steps, replay.replayDerivationFrames);
  const sizeFor = stage => stageTreeLayoutSize(steps, stage, width, height, groups);
  const frames = steps.map(step => {
    const root = d3.hierarchy(step.replayCanvasData); applyVizIds(root);
    const visible = new Set(step.replayVisibleNodeIds), size = sizeFor(step.replayFrameIndex);
    const coordinates = buildStageCoordinateReservations(steps, step.replayFrameIndex, size, sizeFor, direction).get(step.replayCanvasData);
    const tree = layoutSyntaxTree(root, size, direction, coordinates, visible);
    const nodes = new Map(tree.descendants().filter(node => visible.has(getNodeId(node))
      && !node.data.replayLayoutOnly && node.data.replayOrigin?.kind !== 'workspace').map(node => [getNodeId(node), node]));
    return { step, nodes };
  });
  const result = { frames, immutable: () => assert.equal(JSON.stringify(record), original) };
  cache.set(key, result); return result;
}

for (const record of cases.filter(record => adjunctAttachments[record.key])) for (const direction of directions(record)) {
  test(`${direction}: ${record.key} attaches an adjunct without deforming its unchanged clause`, () => {
    const run = setup(record, 1600, 1100, direction);
    const [a, b, id] = adjunctAttachments[record.key];
    const before = run.frames[a - 1].nodes, after = run.frames[b - 1].nodes;
    const oldRoot = before.get(id), nextRoot = after.get(id);
    assert.notEqual(parent(oldRoot, before), parent(nextRoot, after));
    assert.deepEqual(material(oldRoot, before), material(nextRoot, after));
    for (const node of visibleComponentNodes(oldRoot, before)) {
      const next = after.get(getNodeId(node)); assert(next);
      assert(Math.hypot(next.x - nextRoot.x - (node.x - oldRoot.x),
        next.y - nextRoot.y - (node.y - oldRoot.y)) < 1e-6,
      `${getNodeId(node)} keeps its position within ${id} through ${a}→${b}`);
    }
    run.immutable();
  });
}

for (const record of cases) for (const direction of directions(record)) test(`${direction}: ${record.key} keeps every unchanged complete workspace stationary`, () => {
  const run = setup(record, 1600, 1100, direction);
  let checked = 0;
  for (let index = 1; index < run.frames.length; index++) {
    const before = run.frames[index - 1].nodes, after = run.frames[index].nodes;
    for (const [id, root] of before) {
      const next = after.get(id);
      if (parent(root, before) || !next || parent(next, after)
        || JSON.stringify(material(root, before)) !== JSON.stringify(material(next, after))) continue;
      for (const node of visibleComponentNodes(root, before)) {
        const current = after.get(getNodeId(node));
        assert(Math.hypot(node.x - current.x, node.y - current.y) < 1e-6,
          `${getNodeId(node)} in unchanged ${id} moves at frame ${index}→${index + 1}`);
        checked++;
      }
    }
  }
  assert(checked > 100, 'checks complete components through construction and relation moments');
  run.immutable();
});

for (const record of cases) for (const direction of directions(record)) test(`${direction}: ${record.key} keeps the current nominal unary branch at one rank`, () => {
  const run = setup(record, 1600, 1100, direction);
  let checked = 0;
  for (const { nodes } of run.frames) {
    if (nodes.has('nadj')) break;
    if (!['np', 'nb', 'n'].every(id => nodes.has(id))) continue;
    assert.equal(parent(nodes.get('nb'), nodes), 'np');
    const upper = nodes.get('nb').y - nodes.get('np').y;
    const lower = nodes.get('n').y - nodes.get('nb').y;
    assert(Math.abs(upper - lower) < 1e-6, `current np→nb takes ${upper} units while nb→n takes ${lower}`);
    checked++;
  }
  assert(checked > 1);
  run.immutable();
});

for (const record of cases) {
  test(`${record.key}: future adjunction never disconnects the current nominal branch`, () => {
    const run = setup(record, 1600, 1100, 'ltr');
    const attachment = run.frames.findIndex(frame => frame.nodes.has('nadj'));
    assert(attachment > 0);
    for (let index = 0; index < attachment; index++) {
      const { nodes } = run.frames[index];
      if (nodes.has('np') && nodes.has('nb')) assert.equal(parent(nodes.get('nb'), nodes), 'np',
        `frame ${index + 1}: an invisible future adjunct parent must not subdivide np→nb`);
    }
    const { step, nodes } = run.frames[attachment];
    assert.equal(step.operation, 'ExternalMerge');
    assert.equal(step.targetNodeId, 'nadj');
    assert.deepEqual(nodes.get('nadj').children.map(getNodeId), ['nb', 'rc']);
    assert.equal(parent(nodes.get('nb'), nodes), 'nadj');
    assert.equal(parent(nodes.get('nadj'), nodes), 'np');
    run.immutable();
  });

  test(`${record.key}: actual head movement retains pronunciation and introduces its own trace atomically`, () => {
    const run = setup(record, 1600, 1100, 'ltr');
    for (const relation of record.derivationStages[1].relations.filter(relation => relation.relation === 'V-to-I head movement')) {
      const { raisedHead, landingHead, trace } = relation.anchors;
      const index = run.frames.findIndex(frame => frame.step.replayKind === 'relation'
        && frame.step.operation === relation.relation && frame.step.targetNodeId === raisedHead);
      assert(index > 0, `finds movement of ${raisedHead}`);
      const before = run.frames[index - 1].nodes, after = run.frames[index].nodes;
      assert(before.has(raisedHead));
      assert(!before.has(trace), 'the lower occurrence is absent before movement');
      assert(after.has(trace));
      assert(after.has(landingHead));
      assert.equal(parent(after.get(raisedHead), after), landingHead);
      assert.equal(after.get(`${raisedHead}::__leaf`).data.word, before.get(`${raisedHead}::__leaf`).data.word);
      assert(Math.hypot(after.get(raisedHead).x - before.get(raisedHead).x,
        after.get(raisedHead).y - before.get(raisedHead).y) > 1, 'the real head movement is not frozen');
    }
    run.immutable();
  });
}
