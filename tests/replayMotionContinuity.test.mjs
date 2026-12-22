import assert from 'node:assert/strict';
import test from 'node:test';
import fs, { readFileSync } from 'node:fs';
import * as d3 from 'd3';
import { prepareReplay } from '../replay/prepareReplay.ts';
import * as coordinates from '../replay/stageCoordinates.ts';
import { alignedStageFrames } from '../replay/stageCoordinates.ts';
import * as camera from '../replay/stageCamera.ts';
import {
  buildStageLayoutGroups,
  stageTreeLayoutSize,
  buildStageCameraBounds,
  buildStagePlaqueLayout
} from '../replay/stageCamera.ts';
import * as layout from '../replay/treeLayout.ts';
import * as display from '../replay/displayIdentity.ts';
import { layoutReplayFrames } from '../scripts/replayFrameLayout.mjs';
import { motionFrame, replayMotionFaults } from '../scripts/replayMotionContinuity.mjs';
import { carryCamera } from '../components/treeViewport.ts';
import { directionsFor } from './helpers/rtlMirror.mjs';
import * as canvas from '../replay/replayCanvas.ts';
import { buildRenderableDerivationCanvasData } from '../replay/replayCanvas.ts';
import { buildReplayPlayback } from '../replay/replaySnapshot.ts';
import { compileRelationRenderPlan } from '../replay/relations/renderPlanCompiler.ts';
import { siblingContoursOrdered } from '../replay/siblingContours.ts';
import { TREE_ROW_HEIGHT, TREE_SIBLING_GAP } from '../replay/treeSpacing.ts';

const point = (id, x, y, parent = null) => ({ id, x, y, parent });
const frame = (operation, target, points, kind = 'micro', links = []) => ({ kind, operation, target, links, points });
// Deformation has its own controls; these check ownership and joins.
const kinds = faults => faults.filter(fault => fault.kind !== 'shape-motion').map(({ frame, node, kind }) => `${frame}:${node}:${kind}`);

test('a waiting workspace that moves at the merge joining it is an attachment-site fault', () => {
  const waiting = [point('head', 0, 220), point('phrase', 400, 220), point('word', 400, 440, 'phrase')];
  const frames = [frame('LexicalSelect', 'head', waiting),
    frame('ExternalMerge', 'parent', [point('parent', 200, 0), point('head', 0, 220, 'parent'),
      point('phrase', 300, 220, 'parent'), point('word', 300, 440, 'phrase')])];
  const faults = replayMotionFaults({ frames });
  assert.deepEqual(kinds(faults), ['2:phrase:attachment-site-motion']);
  assert.equal(faults[0].distance, 100);
  assert.equal(faults[0].waiting, true);
  frames[1].points[2].x = frames[1].points[3].x = 400; frames[1].points[0].x = 200;
  assert.deepEqual(replayMotionFaults({ frames }), [], 'material already at its merge site joins in place');
});

test('a head that moves under its new projection is reported; an inserted parent may only lower its host', () => {
  const frames = [
    frame('LexicalSelect', 'v', [point('v', 0, 0), point('top', 0, -220), point('vP', 500, 0, 'top')]),
    frame('Project', 'vbar', [point('vbar', 0, 0), point('v', 0, 220, 'vbar'), point('top', 0, -220),
      point('vP', 500, 0, 'top')]),
    frame('ExternalMerge', 'wrapper', [point('vbar', 0, 0), point('v', 0, 220, 'vbar'), point('top', 0, -220),
      point('wrapper', 500, 0, 'top'), point('vP', 500, 220, 'wrapper')])];
  const faults = replayMotionFaults({ frames });
  assert.deepEqual(kinds(faults), ['2:v:attachment-site-motion'], 'the host keeps its column below the parent on its row');
  assert.equal(faults[0].waiting, true);
  frames[2].points[4].x = 800;
  const shifted = replayMotionFaults({ frames });
  assert.deepEqual(kinds(shifted), ['2:v:attachment-site-motion', '3:vP:attachment-site-motion']);
  assert.deepEqual([shifted[1].distance, shifted[1].waiting], [300, false], 'only its horizontal shift counts');
  frames[2].points[3].y = -110;
  assert.equal(replayMotionFaults({ frames })[1].distance, Math.hypot(300, 220), 'a parent elsewhere grants no descent');
});

test('relation steps and existing parents do not count as attachment sites; the threshold excludes nudges', () => {
  const frames = [frame('LexicalSelect', 'a', [point('a', 0, 0), point('b', 500, 0)]),
    frame('Movement', 'a', [point('a', 300, 0), point('b', 500, 0)], 'relation'),
    frame('ExternalMerge', 'b', [point('b', 500, 0), point('a', 300.5, 0)])];
  assert.deepEqual(replayMotionFaults({ frames }), []);
  frames[2] = frame('ExternalMerge', 'c', [point('c', 400, -220), point('a', 300.5, 0, 'c'), point('b', 500, 0, 'c')]);
  assert.deepEqual(replayMotionFaults({ frames }), [], 'half a unit is below the default threshold');
  assert.deepEqual(kinds(replayMotionFaults({ frames }, { threshold: 0.1 })), ['3:a:attachment-site-motion']);
});

test('unowned motion needs no planner diagnostics: a moved bystander is reported with its distance', () => {
  const frames = [frame('LexicalSelect', 'a', [point('a', 0, 0), point('b', 500, 0), point('w', 500, 220, 'b')]),
    frame('LexicalSelect', 'c', [point('a', 0, 0), point('b', 900, 300), point('w', 900, 520, 'b'), point('c', 200, 0)])];
  const faults = replayMotionFaults({ frames });
  assert.deepEqual(kinds(faults), ['2:b:unowned-motion'], 'only the topmost moving node of the subtree');
  assert.equal(faults[0].distance, 500);
});

test('a new stage is measured after the camera carry: a common shift is not motion, a root left behind is', () => {
  const tree = (dx, dy) => [point('root', dx, dy), point('left', dx - 200, dy + 220, 'root'),
    point('right', dx + 200, dy + 220, 'root'), point('loose', 900, 0)];
  const frames = [{ ...frame('StageRecord', 'root', tree(0, 0), 'macro'), stage: 0 },
    { ...frame('LexicalSelect', 'head', [...tree(400, 220), point('head', 1200, 0)]), stage: 1 }];
  const faults = replayMotionFaults({ frames });
  assert.deepEqual(kinds(faults), ['2:loose:unowned-motion'], 'the camera follows the tree; the loose root stayed behind on screen');
  assert.equal(Math.round(faults[0].distance), Math.round(Math.hypot(400, 220)));
  frames[1].stage = 0;
  assert.deepEqual(kinds(replayMotionFaults({ frames })), ['2:root:unowned-motion'], 'within one stage the camera holds, so the tree moved');
});

test('a step owns its target, its trajectory participants, reattached syntax and their recentring ancestors', () => {
  const before = [point('root', 0, 0), point('left', -300, 220, 'root'), point('right', 300, 220, 'root'),
    point('source', 300, 440, 'right'), point('other', 900, 0)];
  const moved = [point('root', 50, 0), point('left', -300, 220, 'root'), point('right', 400, 220, 'root'),
    point('source', 400, 440, 'right'), point('other', 900, 0)];
  assert.deepEqual(kinds(replayMotionFaults({ frames: [frame('Select', 'x', before), frame('Movement', 'x', moved, 'relation', ['source'])] })), [],
    'the trajectory participant, its subtree and its ancestors move');
  assert.deepEqual(kinds(replayMotionFaults({ frames: [frame('Select', 'x', before), frame('Movement', 'x', moved, 'relation')] })),
    ['2:right:unowned-motion', '2:root:unowned-motion'], 'without that link the motion is unowned; right moves farther than its parent');
  const reattached = moved.map(item => item.id === 'right' ? { ...item, parent: null } : item);
  assert.deepEqual(kinds(replayMotionFaults({ frames: [frame('Select', 'x', before), frame('Rewrite', 'x', reattached, 'relation')] })),
    ['2:root:unowned-motion'], 'a detached subtree is owned; the root that recentres without it is not');
});

test('a child is reported when it moves differently from its moving parent', () => {
  const before = [point('parent', 0, 0), point('child', 0, 220, 'parent'), point('word', 0, 440, 'child')];
  const after = [point('parent', 10, 0), point('child', 100, 220, 'parent'), point('word', 100, 440, 'child')];
  const faults = replayMotionFaults({ frames: [frame('Select', 'x', before), frame('Select', 'y', after)] });
  assert.deepEqual(faults.filter(fault => fault.kind === 'unowned-motion').map(fault => [fault.node, fault.distance]), [['child', 100], ['parent', 10]], 'the word rides with its child');
});

test('a later seed that is an earlier seed\'s ancestor still owns its other branches', () => {
  const before = [point('root', 0, 0), point('right', 300, 220, 'root'), point('leafA', 200, 440, 'right'), point('leafB', 400, 440, 'right')];
  const after = before.map(item => item.id === 'leafB' ? { ...item, x: 500 } : item);
  assert.deepEqual(replayMotionFaults({ frames: [frame('Select', 'x', before), frame('Movement', 'leafA', after, 'relation', ['right'])] })
    .filter(fault => fault.kind === 'unowned-motion'), []);
});

test('a host lowered under an inserted parent across a stage crossing is compared after the carry', () => {
  const before = [point('root', 0, 0), point('host', 200, 220, 'root'), point('word', 200, 440, 'host'),
    ...[-200, -400, -600].map((x, index) => point(`sister${index}`, x, 220, 'root'))];
  const shifted = before.filter(item => !['host', 'word'].includes(item.id)).map(item => ({ ...item, x: item.x + 400, y: item.y + 220 }));
  const after = [...shifted, point('wrap', 600, 440, 'root'), point('host', 600, 660, 'wrap'), point('word', 600, 880, 'host'), point('adjunct', 800, 660, 'wrap')];
  const frames = [{ ...frame('StageRecord', 'root', before, 'macro'), stage: 0 }, { ...frame('ExternalMerge', 'wrap', after), stage: 1 }];
  assert.deepEqual(replayMotionFaults({ frames }).filter(fault => fault.kind === 'attachment-site-motion'), [],
    'the new parent takes the carried row the host left');
});

test('a word that shifts under a stationary phrase is reported, whoever owns the step', () => {
  const before = [point('phrase', 0, 0), point('head', 0, 220, 'phrase'), point('word', 0, 440, 'head'), point('other', 600, 0)];
  const shifted = distance => before.map(item => item.id === 'word' ? { ...item, x: distance } : item);
  for (const distance of [20, 200]) {
    const faults = replayMotionFaults({ frames: [frame('Select', 'x', before), frame('Project', 'phrase', shifted(distance))] });
    assert.deepEqual(faults.map(fault => [fault.node, fault.kind, fault.distance]), [['word', 'shape-motion', distance]]);
  }
  const grown = [...before, point('second', 300, 440, 'head')].map(item => ['head', 'phrase'].includes(item.id) ? { ...item, x: 150 } : item);
  assert.deepEqual(replayMotionFaults({ frames: [frame('Select', 'x', before), frame('Project', 'second', grown)] })
    .filter(fault => fault.kind === 'shape-motion'), [], 'a parent recentring over a new child is not deformation');
  const recentred = before.map(item => item.id === 'phrase' ? { ...item, x: 140 } : item);
  assert.deepEqual(replayMotionFaults({ frames: [frame('Select', 'x', before), frame('Project', 'x', recentred)] })
    .filter(fault => fault.kind === 'shape-motion'), [], 'a parent that recentres alone does not deform its still child');
});

// Defects 19–21: GPT-6.1 Sol, 我昨天看见的那个人走了。 Select T jumped 我 and 昨天 (frame
// 13), T + v moved the waiting vP a row (14), the stage-2 subject movement moved 我
// and 昨天 across the clause (35), and D + Top pulled 我 across the tree (now 39). Each
// waiting piece now stands where it attaches from its first frame; 昨天, which
// attaches under the T its own External Merge inserts above matrixTP (frame 37),
// waits on the row it takes there (Francis, 21 Oct); its host, the larger side of
// that insertion, keeps its row while the clause above it rises (Francis, 2 Nov).
// At 35 the subject movement also
// brings T′, which takes 了's clause up a row; 了 rides with it and still slides
// sideways into the raised subject's gap, a stage-crossing slide Francis accepted.
const waitingRoots = JSON.parse(fs.readFileSync(new URL('../fixtures/replay-regressions/waiting-root-continuity.json', import.meta.url)));
// Right to left this runs only for a record whose layout is not the reflection of
// its left-to-right layout (tests/helpers/rtlMirror.mjs).
for (const direction of directionsFor('replay-regressions/waiting-root-continuity.json#')) {
  test(`${direction}: defects 19–21 — 我 and 昨天 keep their place in the tree from their first frame`, () => {
    const authored = JSON.stringify(waitingRoots);
    const { playbackSteps: steps } = prepareReplay({ ...waitingRoots, includePlayback: true });
    const { scenes } = layoutReplayFrames({ steps, stages: waitingRoots.derivationStages, width: 1440, height: 900, direction },
      { coordinates, camera, layout, display, d3 });
    const frames = scenes.map(scene => motionFrame(scene.step, scene.nodes, display.getNodeId));
    const faults = replayMotionFaults({ frames });
    const pieces = ['topic', 'topic::__leaf', 'yesterday', 'yesterday::__leaf'];
    assert.deepEqual(faults.filter(fault => pieces.includes(fault.node) || [13, 14, 39].includes(fault.frame)), []);
    // The camera carry is the only motion a stage crossing may show for them,
    // and 昨天 stays put at its own merge under the inserted T.
    const painted = frame => new Map(frame.points.map(item => [item.id, { x: item.x, y: item.y, parentId: item.parent }]));
    for (let index = 1; index < frames.length; index++) {
      const crossing = frames[index].stage !== frames[index - 1].stage;
      const carry = crossing ? carryCamera({ x: 0, y: 0, k: 1 }, painted(frames[index - 1]), painted(frames[index])) : { x: 0, y: 0 };
      for (const id of pieces) {
        const before = frames[index - 1].points.find(item => item.id === id), after = frames[index].points.find(item => item.id === id);
        if (!before || !after) continue;
        const own = frames[index].points.find(item => item.id === 'yesterday'), prior = frames[index - 1].points.find(item => item.id === 'yesterday');
        const joins = id.startsWith('yesterday') && Boolean(own?.parent && !prior?.parent);
        assert(Math.hypot(after.x + carry.x - before.x, after.y + carry.y - before.y) < 1e-6, `${id} moves at frame ${index + 1}`);
        if (joins) assert.equal(own.parent, 'timedMatrixTP');
      }
    }
    assert.deepEqual(faults.filter(fault => fault.kind !== 'shape-motion')
      .map(fault => `${fault.frame}:${fault.node}:${fault.kind}:${Math.round(fault.distance)}`), ['35:le:unowned-motion:541']);
    assert.equal(JSON.stringify(waitingRoots), authored);
  });
}

test('stage alignment offsets follow every later stage, not only the next stage size', () => {
  const sizesFor = (steps, extra) => {
    const groups = camera.buildStageLayoutGroups(steps, waitingRoots.derivationStages);
    const sizes = waitingRoots.derivationStages.map((_, stage) => camera.stageTreeLayoutSize(steps, stage, 1440, 900, groups));
    sizes[2] = [sizes[2][0] + extra, sizes[2][1]];
    return stage => sizes[stage];
  };
  const prepare = () => prepareReplay({ ...structuredClone(waitingRoots), includePlayback: true }).playbackSteps;
  const frames = (steps, sizeFor) => JSON.stringify([...alignedStageFrames(steps, 0, sizeFor(0), sizeFor)].map(([, points]) => [...points]));
  const reused = prepare();
  const narrow = frames(reused, sizesFor(reused, 0)), changed = frames(reused, sizesFor(reused, 600));
  assert.notEqual(changed, narrow, 'a wider final stage moves the earlier stages it anchors');
  const fresh = prepare();
  assert.equal(changed, frames(fresh, sizesFor(fresh, 600)), 'reused preparation matches a fresh one');
});

const records = JSON.parse(fs.readFileSync(new URL('../fixtures/movement/saved-qualification.json', import.meta.url)));
const astra = records.find(record => record.name === 'astra-xbar');
const steps = buildReplayPlayback({ sentence: astra.sentence, analyses: [astra] }).steps;
const layoutGroups = buildStageLayoutGroups(steps, astra.derivationStages);
const beforeDoSupport = steps.find(step => step.replayFrameIndex === 4 && step.replayKind === 'macro');
const doSupport = steps.find(step => step.replayFrameIndex === 5 && step.replayKind === 'relation');
const tree = (step, size) => d3.tree().size(size).separation((a, b) => a.parent === b.parent ? 2.5 : 3.5)(d3.hierarchy(step.replayCanvasData));

test('saved do-support keeps every existing node at its exact preceding coordinates', () => {
  assert.deepEqual(layoutGroups, [[0], [1], [2], [3], [4, 5]]);
  const original = JSON.stringify(steps);
  const before = beforeDoSupport, after = doSupport;
  for (const [width, height] of [[1596, 1016], [1100, 800], [386, 698]]) {
    const oldSize = stageTreeLayoutSize(steps, 4, width, height);
    assert.deepEqual(stageTreeLayoutSize(steps, 4, width, height, layoutGroups), oldSize, 'keep accepted preceding dimensions');
    assert.deepEqual(stageTreeLayoutSize(steps, 5, width, height, layoutGroups), oldSize);
    const next = new Map(tree(after, oldSize).descendants().map(node => [node.data.id, node]));
    for (const node of tree(before, oldSize).descendants()) {
      const match = next.get(node.data.id);
      assert(match, `${node.data.id} survives`);
      assert.deepEqual([match.x, match.y], [node.x, node.y], `${node.data.id} stays put`);
    }
    assert(next.has('raisedI::__leaf'), 'did still appears');
    assert(!tree(before, oldSize).descendants().some(node => node.data.id === 'raisedI::__leaf'), 'did never appears early');
  }
  assert.equal(JSON.stringify(steps), original);
  assert.deepEqual(buildStageLayoutGroups([...steps].reverse(), astra.derivationStages), layoutGroups);
});

test('do-support preserves the preceding fit with either overlay policy and in either traversal direction', () => {
  const plan = compileRelationRenderPlan(astra.derivationStages);
  for (const includeOverlays of [false, true]) {
    const input = { steps, stageIndex: 4, width: 1596, height: 1016, plan, includeOverlays,
      layoutGroups, completedCanvas: beforeDoSupport.replayCanvasData };
    const original = buildStageCameraBounds(input);
    assert.deepEqual(buildStageCameraBounds({ ...input, stageIndex: 5, layoutGroups }), original);
    assert.deepEqual(buildStageCameraBounds({ ...input, stageIndex: 5, layoutGroups, steps: [...steps].reverse() }), original);
  }
});

test('extreme plaques reserve their scroll viewport before their relation moment', () => {
  const plan = compileRelationRenderPlan(astra.derivationStages);
  const pf = plan.frames[5].items.find(item => item.kind === 'node-plaque' && item.familyId === 'pf.realization');
  pf.rows = Array.from({ length: 60 }, (_, index) => ({ label: `Row ${index}`, value: 'A long authored explanation remains available in full.' }));
  const input = { steps, stageIndex: 4, layoutGroups, width: 1596, height: 1016, plan,
    completedCanvas: beforeDoSupport.replayCanvasData };
  const before = buildStageCameraBounds(input);
  const after = buildStageCameraBounds({ ...input, stageIndex: 5 });
  assert.deepEqual(after, before, 'future content must not trigger a refit at reveal');
  const placements = buildStagePlaqueLayout({ ...input, stageIndex: 5 });
  const placement = placements.get(plan.frames[5].items.indexOf(pf));
  assert.equal(placement.height, 560);
  assert.equal(placement.scrollHeight, placement.height);
  assert(placement.y + placement.height <= before.maxY, 'the whole plaque contributes to the layout');
});

const forest = word => [{ id: 'root', label: 'XP', children: [
  { id: 'head', label: 'X', ...(word ? { word } : {}) },
  { id: 'phrase', label: 'YP', children: [{ id: 'bar', label: "Y'", children: [{ id: 'noun', label: 'N', word: 'word' }] }] }
] }];
const stage = workspaceForest => ({ statement: 'Open statement', stageRecord: 'Open prose',
  relations: [{ relation: 'Arbitrary relation wording', anchors: { arbitraryRole: 'head' } }], workspaceForest });
const mockSteps = stages => stages.map((stage, replayFrameIndex) => ({ replayFrameIndex, replayKind: 'macro',
  replayCanvasData: buildRenderableDerivationCanvasData(stage.workspaceForest) }));

test('the rule depends on exact structure and geometry, never relation names or ID suffixes', () => {
  const stages = [stage(forest('first')), stage(forest('second')), stage(forest('third'))];
  for (const s of stages) s.workspaceForest[0].children[0].id = 'authored::__leaf';
  const playback = mockSteps(stages);
  assert.deepEqual(buildStageLayoutGroups(playback, stages), [[0, 1, 2]]);
  const groups = buildStageLayoutGroups(playback, stages);
  assert.deepEqual(stageTreeLayoutSize(playback, 2, 1200, 900, groups), stageTreeLayoutSize(playback, 0, 1200, 900),
    'surface wording cannot resize unchanged syntax');
});

test('compatible stages retain their original layout dimensions', () => {
  const pair = [beforeDoSupport, doSupport].map((step, replayFrameIndex) => ({ ...step, replayFrameIndex }));
  const groups = buildStageLayoutGroups(pair, astra.derivationStages.slice(4));
  assert.deepEqual(groups, [[0, 1]]);
  const original = stageTreeLayoutSize(pair, 0, 1596, 1016);
  assert.notDeepEqual(stageTreeLayoutSize(pair, 1, 1596, 1016), original, 'the new leaf increases the independent stage size');
  assert.deepEqual(stageTreeLayoutSize(pair, 1, 1596, 1016, groups), original);
});

for (const [name, change] of [
  ['new node identity', f => { f[0].children[0].id = 'new-head'; }],
  ['new category', f => { f[0].children[0].label = 'Z'; }],
  ['reordered siblings', f => { f[0].children.reverse(); }],
  ['new parent', f => { f[0].children[0] = { id: 'wrapper', label: 'W', children: [f[0].children[0]] }; }],
  ['new workspace', f => { f.push({ id: 'other', label: 'Other' }); }],
  ['duplicate identity', f => { f[0].children[0].id = 'root'; }],
  ['missing identity', f => { delete f[0].children[0].id; }]
]) test(`${name} starts a new layout group`, () => {
  const next = forest('appears'); change(next);
  const stages = [stage(forest()), stage(next)];
  assert.deepEqual(buildStageLayoutGroups(mockSteps(stages), stages), [[0], [1]]);
});

test('unchanged authored topology cannot bypass incompatible rendered positions or missing exact occurrences', () => {
  const stages = [stage(forest()), stage(forest('appears'))];
  const playback = mockSteps(stages);
  playback[1].replayCanvasData.children[1].children[0].children[0].children.push({ id: 'extra', label: 'extra' });
  assert.deepEqual(buildStageLayoutGroups(playback, stages), [[0], [1]]);
  const missing = mockSteps(stages);
  missing[1].replayCanvasData.children[0].id = 'replacement';
  missing[1].replayCanvasData.children[0].aliasIds = ['head'];
  assert.deepEqual(buildStageLayoutGroups(missing, stages), [[0], [1]], 'aliases cannot stand in for unchanged identity');
});

for (const record of records.filter(record => record !== astra)) test(`${record.name}: other saved layouts remain independent`, () => {
  const playback = buildReplayPlayback({ sentence: record.sentence, analyses: [record] }).steps;
  assert.deepEqual(buildStageLayoutGroups(playback, record.derivationStages), record.derivationStages.map((_, index) => [index]));
});

// 我昨天看见的那个人走了。: at frame 36, 昨天 joins under a new T above the
// matrix TP. The phrase under the new T is the larger side of that insertion,
// so it keeps its rows and the syntax above it rises; 我, a separate piece the
// step does not touch, and 昨天, waiting at the row it merges at, keep theirs.
const record = JSON.parse(fs.readFileSync(new URL('../fixtures/replay-regressions/waiting-root-continuity.json', import.meta.url)));

for (const direction of ['ltr', 'rtl']) {
  test(`${direction}: a parent inserted above the larger side lets the smaller side rise`, () => {
    const steps = prepareReplay({ ...record, includePlayback: true }).playbackSteps;
    const { scenes } = layoutReplayFrames({ steps, stages: record.derivationStages, width: 1440, height: 900, direction },
      { coordinates, camera, layout, display, d3, canvas });
    const y = (frame, id) => scenes[frame - 1].nodes.get(id)?.y;
    for (const id of ['matrixTP', 'matrixT', 'matrixVP', 'subjectHigher', 'see', 'topic', 'yesterday'])
      assert.equal(y(36, id), y(35, id), `${id} keeps its row at the insertion`);
    for (const id of ['matrixClause', 'le']) assert(y(36, id) < y(35, id), `${id}, above the new parent, rises`);
    for (const id of ['topic', 'yesterday']) for (let frame = 31; frame < 36; frame++)
      assert.equal(y(frame + 1, id), y(frame, id), `${id} keeps its row from frame ${frame} to ${frame + 1}`);
  });
}

const read = name => JSON.parse(readFileSync(new URL(`../fixtures/replay-regressions/${name}`, import.meta.url), 'utf8'));
const phaseEdge = read('es-wh-phase-edge-contour.json');
const headFinal = read('diverse-recovery.json').examples.find(example => example.id === 'sol-korean-long-negation');
const compactLanding = read('hi-correlative-landing-contour.json');
const viewports = [[1600, 948], [390, 844]];

function layoutRecord(record, [width, height], direction) {
  const input = { sentence: record.sentence, inputTokens: record.inputTokens,
    derivationStages: (record.analysis ?? record).derivationStages, includePlayback: true };
  const steps = prepareReplay(structuredClone(input)).playbackSteps;
  return { steps, scenes: layoutReplayFrames({ steps, stages: input.derivationStages, width, height, direction },
    { coordinates, camera, layout, display, d3 }).scenes };
}
const frames = (...args) => layoutRecord(...args).scenes;

/** Nodes that persist into a frame but change position, keyed by frame number,
 * kind and operation target, with their [reading-order x, y] displacement. */
function movers(scenes, direction) {
  const sign = direction === 'rtl' ? -1 : 1, round = value => +value.toFixed(1) || 0, result = {};
  scenes.forEach((scene, index) => {
    const moved = Object.fromEntries([...scene.nodes].flatMap(([id, node]) => {
      const old = index ? scenes[index - 1].nodes.get(id) : undefined;
      return old && Math.hypot(node.x - old.x, node.y - old.y) > 1e-6
        ? [[id, [round((node.x - old.x) * sign), round(node.y - old.y)]]] : [];
    }));
    if (Object.keys(moved).length) result[`f${index + 1} ${scene.step.replayKind}:${scene.step.targetNodeId}`] = moved;
  });
  return result;
}

/** Independent of the planner's helper: on each row of one tree, nodes from
 * disjoint subtrees appear in the tree's own reading order. */
function contourInversions(scene, direction) {
  const parentOf = node => node.parent && scene.nodes.has(display.getNodeId(node.parent)) ? node.parent : null;
  const order = new Map(), rootOf = new Map();
  const visit = (node, root) => {
    order.set(node, order.size); rootOf.set(node, root);
    for (const child of node.children ?? []) if (scene.nodes.has(display.getNodeId(child))) visit(child, root);
  };
  for (const node of scene.nodes.values()) if (!parentOf(node)) visit(node, node);
  const ancestor = (a, b) => { for (let node = parentOf(b); node; node = parentOf(node)) if (node === a) return true; return false; };
  const rows = Map.groupBy(scene.nodes.values(), node => node.y.toFixed(3));
  const inversions = [];
  for (const row of rows.values()) for (const a of row) for (const b of row) {
    if (rootOf.get(a) !== rootOf.get(b) || order.get(a) >= order.get(b) || ancestor(a, b) || ancestor(b, a)) continue;
    if (direction === 'rtl' ? a.x <= b.x : a.x >= b.x) inversions.push(`${display.getNodeId(a)} / ${display.getNodeId(b)}`);
  }
  return inversions;
}

test('sister subtrees must stay ordered on every row, not only at their roots', () => {
  // a and c each have a node on row 3, which b does not occupy.
  const ordered = ({ aMid = 0, aDeep = 0, direction = 'ltr' } = {}) => {
    const at = { p: [150, 0], a: [0, 1], aMid: [aMid, 2], aDeep: [aDeep, 3], b: [100, 1], b1: [60, 2], b2: [140, 2],
      c: [300, 1], cMid: [300, 2], cDeep: [300, 3] };
    const node = id => ({ id, label: id });
    const root = d3.hierarchy({ ...node('p'), children: [
      { ...node('a'), children: [{ ...node('aMid'), children: [node('aDeep')] }] },
      { ...node('b'), children: [node('b1'), node('b2')] },
      { ...node('c'), children: [{ ...node('cMid'), children: [node('cDeep')] }] }
    ] });
    const sign = direction === 'rtl' ? -1 : 1;
    return siblingContoursOrdered(root.descendants(), direction,
      current => ({ x: at[current.data.id][0] * sign, y: at[current.data.id][1] * 220 }));
  };
  for (const direction of ['ltr', 'rtl']) {
    assert.equal(ordered({ direction }), true);
    // a < b on their own row, but a's daughter passes under b's left daughter.
    assert.equal(ordered({ aMid: 80, direction }), false);
    // a's deeper node passes under c on a row b does not occupy, so each
    // neighbouring pair is ordered and only the earlier sisters' union catches it.
    assert.equal(ordered({ aDeep: 320, direction }), false);
  }
});

test('a deep unary chain is checked in linear work', () => {
  const size = 2048;
  let data = { id: 'leaf', label: 'X' };
  for (let index = 0; index < size - 1; index++) data = { id: `n${index}`, label: 'X', children: [data] };
  const root = d3.hierarchy(data);
  root.each(node => { node.x = 0; node.y = node.depth * TREE_ROW_HEIGHT; });
  const nodes = root.descendants(), set = Map.prototype.set;
  let writes = 0;
  Map.prototype.set = function (...args) { writes++; return set.apply(this, args); };
  let ordered;
  try { ordered = siblingContoursOrdered(nodes); } finally { Map.prototype.set = set; }
  assert.equal(ordered, true);
  // Copying every descendant row through every ancestor would need about size² / 2 writes.
  assert.ok(writes <= 2 * size, `${writes} row writes for ${size} nodes`);
});

// Right to left these run only for a record whose layout is not the reflection
// of its left-to-right layout (tests/helpers/rtlMirror.mjs).
const directions = [...new Set(['es-wh-phase-edge-contour.json#', 'diverse-recovery.json#/examples/5/analysis',
  'hi-correlative-landing-contour.json#'].flatMap(id => directionsFor(`replay-regressions/${id}`)))];
for (const viewport of viewports) for (const direction of directions) {
  test(`${viewport[0]}px ${direction}: a phase-edge specifier stays outside the retained subject's contour`, () => {
    const scenes = frames(phaseEdge, viewport, direction);
    const moment = scenes.findIndex(scene => scene.step.replayKind === 'relation' && scene.step.targetNodeId === 'what1');
    assert.ok(moment > 0, 'the movement to the phase edge has its own moment');
    scenes.forEach((scene, index) => assert.deepEqual(contourInversions(scene, direction), [], `frame ${index + 1}`));
    const sign = direction === 'rtl' ? -1 : 1;
    for (const scene of scenes.slice(moment)) {
      const word = scene.nodes.get('what1::__leaf'), juan = scene.nodes.get('juan');
      assert.ok(word && juan && word.y === juan.y, 'the edge word leaf shares the row of the lower specifier');
      assert.ok((juan.x - word.x) * sign >= TREE_SIBLING_GAP, `${scene.step.replayFrameIndex}: ${word.x} vs ${juan.x}`);
    }
    // In this record the repaired plan adds no motion: only v and T move, each
    // down into the complex the arriving verb forms with it.
    assert.deepEqual(movers(scenes, direction), { 'f15 relation:verb1': { v0: [187.5, 220] }, 'f21 relation:complexV2': { tense: [187.5, 220] } });
    for (const id of ['juan', 'subjectDomain']) {
      const points = scenes.flatMap(scene => scene.nodes.has(id) ? [`${scene.nodes.get(id).x},${scene.nodes.get(id).y}`] : []);
      assert.equal(new Set(points).size, 1, `${id} keeps one position from its first frame`);
    }
    const landed = new Set(scenes.slice(moment).map(scene => `${scene.nodes.get('what1').x},${scene.nodes.get('what1').y}`));
    assert.equal(landed.size, 1, 'the landing keeps its position after its moment');
  });

  test(`${viewport[0]}px ${direction}: a waiting head-final C does not merge inside TP's contour`, () => {
    const scenes = frames(headFinal, viewport, direction);
    scenes.forEach((scene, index) => assert.deepEqual(contourInversions(scene, direction), [], `frame ${index + 1}`));
    assert.deepEqual(movers(scenes, direction), {}, 'no existing syntax moves in any frame');
  });

  test(`${viewport[0]}px ${direction}: a later compact slot is not carried back under the full landing`, () => {
    const scenes = frames(compactLanding, viewport, direction);
    assert.ok(scenes.some(scene => scene.step.replayKind === 'relation' && scene.step.targetNodeId === 'rD1'),
      'the subject movement has its own moment');
    scenes.forEach((scene, index) => assert.deepEqual(contourInversions(scene, direction), [], `frame ${index + 1}`));
    // The repair trades the interleaving for motion at both movement moments: the
    // lower occurrence takes its compact slot and its ancestors recentre over it.
    const raised = [0, -440];
    assert.deepEqual(movers(scenes, direction), {
      'f13 relation:rD1': { rJo: [-375, -440], rN: [-375, -440], 'rJo::__leaf': [-375, -440], 'rN::__leaf': [-375, -440],
        rD0: [412.5, 0], rAP: [206.3, 0], rTCore: [103.1, 0] },
      'f18 relation:rD2': { rJo: raised, rN: raised, 'rJo::__leaf': raised, 'rN::__leaf': raised,
        rD1: [787.5, 0], rTP: [393.8, 0], rCCore: [196.9, 0] },
      'f30 relation:mD1': { mVah: [-525, -440], 'mVah::__leaf': [-525, -440] }
    });
  });
}
