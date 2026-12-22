import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import * as d3 from 'd3';
import { prepareReplay } from '../replay/prepareReplay.ts';
import * as display from '../replay/displayIdentity.ts';
import { applyVizIds, getNodeId } from '../replay/displayIdentity.ts';
import * as coordinates from '../replay/stageCoordinates.ts';
import { buildStageCoordinateReservations } from '../replay/stageCoordinates.ts';
import * as camera from '../replay/stageCamera.ts';
import { buildStageLayoutGroups, stageTreeLayoutSize } from '../replay/stageCamera.ts';
import * as layout from '../replay/treeLayout.ts';
import { layoutSyntaxTree } from '../replay/treeLayout.ts';
import fs, { readFileSync } from 'node:fs';
import { layoutReplayFrames } from '../scripts/replayFrameLayout.mjs';
import {
  checkAttachAtMerge,
  frameStructure,
  checkStableConstruction,
  checkNoEarlyReveal,
  checkRelationConstruction
} from './helpers/replayInvariants.mjs';

const node = (id, label, children = [], word) => ({ id, label,
  ...(children.length ? { children } : {}), ...(word ? { word } : {}) });
const stage = workspaceForest => ({ statement: 'Build the current syntax.',
  stageRecord: 'Keep the independent topic until the clause is complete.', relations: [], workspaceForest });
function record({ wordlessC = false, wrappedChild = false, multipleChildren = false } = {}) {
  const topic = node('topic', 'DP', [node('topicD', 'D', [], '这'), node('topicNP', 'NP', [node('topicN', 'N', [], '书')])]);
  const subject = node('subject', 'DP', [node('subjectD', 'D', [], '小王')]);
  const verb = node('verb', 'V', [], '看');
  const c = node('c', 'C', [], wordlessC ? undefined : '了');
  const cbar = node('cbar', 'C′', [node('ip', 'IP', [subject, node('vp', 'VP', [verb, node('pro', 'DP')])]), c]);
  const other = node('other', 'C');
  const oldChildren = multipleChildren ? [cbar, other] : [cbar];
  const retained = wrappedChild ? node('wrapper', 'XP', [cbar]) : cbar;
  const nextChildren = multipleChildren ? [topic, retained, other] : [topic, retained];
  return { sentence: '这书小王看了', derivationStages: [stage([topic, subject, verb, c]),
    stage([topic, node('cp', 'CP', oldChildren)]), stage([node('cp', 'CP', nextChildren)])] };
}

for (const wordlessC of [false, true]) for (const [width, height, direction] of [
  [1600, 1100, 'ltr'], [390, 844, 'ltr'], [1600, 1100, 'rtl']
]) test(`${wordlessC ? 'wordless' : 'pronounced'} C, ${width}px ${direction}: a growing unary CP keeps the topic on its landing side`, () => {
  const source = record({ wordlessC }), original = structuredClone(source);
  const prepared = prepareReplay({ ...source, includePlayback: true });
  const steps = prepared.playbackSteps;
  const completed = steps.find(step => step.replayFrameIndex === 1 && step.replayKind === 'macro');
  assert.deepEqual(completed.replayCanvasData.children.map(child => child.id), ['topic', 'cp']);
  assert.deepEqual(completed.replayCanvasData.children[1].children.map(child => child.id), ['cbar'],
    'the future topic is still independent, not an early CP daughter');
  const groups = buildStageLayoutGroups(steps, prepared.replayDerivationFrames);
  const sizeFor = stage => stageTreeLayoutSize(steps, stage, width, height, groups);
  const coordinates = buildStageCoordinateReservations(steps, 1, sizeFor(1), sizeFor, direction);
  for (const step of steps.filter(step => step.replayFrameIndex === 1)) {
    const root = d3.hierarchy(step.replayCanvasData); applyVizIds(root);
    const tree = layoutSyntaxTree(root, sizeFor(1), direction, coordinates.get(step.replayCanvasData),
      new Set(step.replayVisibleNodeIds));
    const topic = tree.descendants().find(n => getNodeId(n) === 'topic');
    const clause = tree.descendants().find(n => getNodeId(n) === 'cp');
    assert((clause.x - topic.x) * (direction === 'rtl' ? -1 : 1) > 0,
      'completed clause construction must not send the waiting topic to the opposite side');
  }
  assert.deepEqual(source, original, 'display order does not rewrite the authored forest or Stage Records');
});

for (const [name, options] of [
  ['a reparented current child', { wrappedChild: true }],
  ['current material on multiple branches', { multipleChildren: true }]
]) test(`${name} cannot borrow one future child slot`, () => {
  const source = record(options), original = structuredClone(source);
  const { playbackSteps } = prepareReplay({ ...source, includePlayback: true });
  const completed = playbackSteps.find(step => step.replayFrameIndex === 1 && step.replayKind === 'macro');
  assert.deepEqual(completed.replayCanvasData.children.map(child => child.id), ['cp', 'topic']);
  assert.deepEqual(source, original);
});

describe('Retained roots', () => {
  const saved = JSON.parse(fs.readFileSync(new URL('../fixtures/replay-regressions/retained-root-growth.json', import.meta.url)));
  const node = (id, label, children = []) => ({ id, label, children });
  const stage = workspaceForest => ({ statement: 'Complete the current objects.', stageRecord: 'The nominal grows while a separate clause receives its C.', relations: [], workspaceForest });
  const reduced = () => {
    const nominal = node('nominal', 'DP', [node('determiner', 'D'), node('noun', 'N')]);
    const relativeBody = node('relativeBody', 'TP', [node('relativeVerb', 'V')]);
    const mainBody = node('mainBody', 'TP', [node('mainVerb', 'V')]);
    return { sentence: '', derivationStages: [stage([nominal, relativeBody, mainBody]), stage([
      node('nominal', 'DP', [nominal.children[0], node('modifiedNominal', 'NP', [nominal.children[1],
        node('relativeClause', 'CP', [node('operator', 'DP'), node('relativeProjection', "C'", [node('relativeHead', 'C'), relativeBody])])])]),
      node('mainClause', 'CP', [node('mainHead', 'C'), mainBody])
    ])] };
  };
  const shape = root => ({ id: root.id, label: root.label, children: (root.children ?? []).map(shape) });
  const visibleForest = step => {
    const visible = new Set(step.replayVisibleNodeIds);
    const visit = current => {
      if (current.replayOrigin?.kind === 'word') return [];
      const children = (current.children ?? []).flatMap(visit);
      if (!visible.has(current.id) || current.replayOrigin?.kind === 'workspace') return children;
      return [{ id: current.replayOrigin?.kind === 'lexical' ? current.replayOrigin.authoredId : current.id, label: current.label, children }];
    };
    return visit(step.replayCanvasData).sort((a, b) => a.id.localeCompare(b.id));
  };

  for (const [name, make, parents] of [
    ['mixed retained and new workspace roots', reduced, ['relativeProjection', 'relativeClause', 'modifiedNominal']],
    ['fresh GPT-6.1 Sol Arabic', () => structuredClone(saved), ['rCProjection', 'rCP', 'bookNominal']]
  ]) test(`${name}: new roots do not discard construction inside a retained root`, () => {
    const record = make(), original = structuredClone(record);
    const { playbackSteps } = prepareReplay({ ...record, includePlayback: true });
    const currentSteps = playbackSteps.filter(step => step.replayFrameIndex === 1);
    for (const id of parents) {
      const mergeIndex = currentSteps.findIndex(step => step.replayKind === 'micro' && step.targetNodeId === id && step.operation === 'ExternalMerge');
      assert(mergeIndex >= 0, `${id} must receive its own binary merge`);
      assert(currentSteps.slice(0, mergeIndex).every(step => !step.replayVisibleNodeIds.includes(id)), `${id} must wait for its merge`);
      for (const source of currentSteps[mergeIndex].sourceNodeIds) assert(currentSteps[mergeIndex - 1].replayVisibleNodeIds.includes(source), `${source} must precede its parent`);
    }
    const completed = currentSteps.find(step => step.replayKind === 'macro');
    const expected = record.derivationStages[1].workspaceForest.map(shape).sort((a, b) => a.id.localeCompare(b.id));
    assert.deepEqual(visibleForest(completed), expected, 'completed Replay must retain every binary internal parent and exact child order');
    assert.deepEqual(record, original);
  });
});

// Each stage gives a retained node new daughters, `child` built last; the merge
// into that node attaches them. A retained bare head can become a head complex
// (`before` is empty); its daughters are reserved beneath it, so its merge
// leaves it where it stood (`mergeMoves`).
const cases = [
  { file: 'retained-parent-attachment.json', child: 'embeddedCP', parent: 'matrixVBar', before: ['wonderV'], after: ['wonderV', 'embeddedCP'], mergeMoves: true },
  { file: 'retained-head-attachment.json', child: 'tDid', parent: 'tI', before: ['tPast'], after: ['tDid', 'tPast'], mergeMoves: true },
  { file: 'head-rewritten-in-place.json', child: 'pastInfl', parent: 'iFinite', before: [], after: ['auxDo', 'pastInfl'], mergeMoves: false }
];

for (const { file, child, parent, before, after, mergeMoves } of cases) {
  const fixture = JSON.parse(readFileSync(new URL(`../fixtures/replay-regressions/${file}`, import.meta.url), 'utf8'));
  const replay = prepareReplay({ ...fixture, includePlayback: true }), steps = replay.playbackSteps;
  const projection = steps.findIndex(step => step.replayKind === 'micro' && step.targetNodeId === child);
  const merge = steps.findIndex((step, index) => index > projection && step.replayKind === 'micro' && step.targetNodeId === parent);

  test(`${file}: ${child} stays a separate workspace until the merge into its retained parent ${parent}`, () => {
    assert(projection > 0 && merge === projection + 1, `${child} projects, then ${parent} merges with it`);
    const projected = frameStructure(steps[projection]), merged = frameStructure(steps[merge]);
    assert(frameStructure(steps[projection - 1]).displayed.has(parent), `${parent} is retained`);
    assert.equal(projected.parent.get(child), null, `the projected ${child} is its own workspace root`);
    assert.deepEqual(projected.children.get(parent) ?? [], before, `${parent} keeps its earlier daughters until its merge`);
    assert.equal(merged.parent.get(child), parent);
    assert.deepEqual(merged.children.get(parent), after);
    assert.deepEqual(checkAttachAtMerge(replay), []);
  });

  test(`${file} at ${child} waits at its reserved slot, and only the merge can move ${parent}`, () => {
    const { scenes } = layoutReplayFrames({ steps, stages: fixture.derivationStages, width: 1600, height: 948, direction: 'ltr' },
      { coordinates, camera, layout, display, d3 });
    const merged = scenes[merge].nodes, stage = steps[merge].replayFrameIndex;
    const held = after.filter(id => !before.includes(id))
      .flatMap(id => merged.get(id).descendants().map(display.getNodeId)).filter(id => merged.has(id));
    const first = steps.findIndex(step => step.replayFrameIndex === stage), parentX = scenes[first].nodes.get(parent).x;
    for (let index = first; index < merge; index++) {
      const frame = scenes[index].nodes;
      // From selection on, the held material keeps the place its merge gives it.
      for (const id of held) if (frame.has(id)) {
        assert.equal(frame.get(id).x, merged.get(id).x, `${id} keeps its x at frame ${index + 1}`);
        assert.equal(frame.get(id).y, merged.get(id).y, `${id} keeps its y at frame ${index + 1}`);
      }
      assert.equal(frame.get(parent).x, parentX, `${parent} stays put at frame ${index + 1}, before its merge`);
    }
    if (mergeMoves) assert.notEqual(merged.get(parent).x, parentX, `${parent} moves at its merge`);
    else assert.equal(merged.get(parent).x, parentX, `${parent} stays put at its merge`);
  });
}

// A stage that keeps a bare head's id and gives it daughters builds those
// daughters forward as their own workspaces; the head's own merge attaches them.
test('a retained bare head that becomes a head complex keeps its daughters apart until its own merge', () => {
  const node = (id, label, children = [], extra = {}) => ({ id, label, children, ...extra });
  const stage = workspaceForest => ({ statement: 'Build the clause.', stageRecord: 'The clause is built.', relations: [], workspaceForest });
  const clause = head => [node('ip', 'IP', [node('subject', 'NP', [], { word: 'She' }),
    node('iBar', 'I′', [head, node('vp', 'VP', [], { word: 'left' })])])];
  const record = { sentence: 'She did left', derivationStages: [
    stage(clause(node('infl', 'I⁰ [past]'))),
    stage(clause(node('infl', 'I⁰ [past]', [node('aux', 'V⁰', [], { word: 'did' }), node('past', 'I⁰', [], { silent: true })])))
  ] };
  const replay = prepareReplay({ ...record, includePlayback: true });
  const steps = replay.playbackSteps.filter(step => step.replayFrameIndex === 1);
  const merges = steps.filter(step => step.replayKind === 'micro' && step.targetNodeId === 'infl');
  assert.equal(merges.length, 1, 'infl has one merge step');
  assert.equal(merges[0].operation, 'ExternalMerge');
  assert.deepEqual(merges[0].sourceNodeIds, ['aux', 'past']);
  const merge = steps.indexOf(merges[0]);
  for (const step of steps.slice(0, merge)) {
    const frame = frameStructure(step);
    assert(frame.displayed.has('infl'), `${step.targetNodeId}: infl stays on screen`);
    assert.deepEqual(frame.children.get('infl') ?? [], [], `${step.targetNodeId}: infl stays bare before its merge`);
    for (const id of ['aux', 'past']) if (frame.displayed.has(id))
      assert.equal(frame.parent.get(id), null, `${step.targetNodeId}: ${id} is its own workspace`);
  }
  assert(frameStructure(steps[merge - 1]).displayed.has('past'), 'both daughters are built before the merge');
  assert.deepEqual(frameStructure(merges[0]).children.get('infl'), ['aux', 'past']);
  assert.deepEqual(checkAttachAtMerge(replay), []);
});

describe('Replay regrouped branches', () => {
  const word = (id, surface) => ({ id, label: 'N', word: surface });
  const stage = workspaceForest => ({ statement: 'State', stageRecord: 'Record', relations: [], workspaceForest });

  // A retained PP dissolves both of its daughters and regroups their words under
  // two new daughters, each built at its own step.
  test('each regrouped branch keeps its preceding material until its own new daughter is built', () => {
    const before = [{ id: 'p', label: 'PP', children: [
      { id: 'x', label: 'XP', children: [word('a', 'one'), word('b', 'two')] },
      { id: 'y', label: 'YP', children: [word('c', 'three'), word('d', 'four')] }] }];
    const after = [{ id: 'p', label: 'PP', children: [
      { id: 'x2', label: 'XP', children: [word('a', 'one'), word('c', 'three')] },
      { id: 'y2', label: 'YP', children: [word('b', 'two'), word('d', 'four')] }] }];
    const steps = prepareReplay({ sentence: 'one three two four', framework: 'xbar',
      derivationStages: [stage(before), stage(after)], includePlayback: true }).playbackSteps;
    const firstBuild = steps.find(step => step.replayFrameIndex === 1 && step.targetNodeId === 'x2');
    const frame = frameStructure(firstBuild);
    assert.equal(frame.parent.get('x2'), 'p');
    assert.equal(frame.parent.get('b'), 'x', 'two stays in its preceding branch until YP is built');
    assert.equal(frame.parent.get('d'), 'y', 'four stays in its preceding branch until YP is built');
    assert.equal(frame.displayed.has('y2'), false);
    const secondBuild = frameStructure(steps.find(step => step.replayFrameIndex === 1 && step.targetNodeId === 'y2'));
    assert.deepEqual(['a', 'b', 'c', 'd'].map(id => secondBuild.parent.get(id)), ['x2', 'y2', 'x2', 'y2']);
    assert.equal(secondBuild.displayed.has('x') || secondBuild.displayed.has('y'), false);
  });

  // The second new daughter also holds new syntax, built at its own steps before
  // the daughter itself; it takes its regrouped material as it is built. It has
  // more construction to do, so it is built first and the first new daughter
  // just before the parent needs it (just-in-time sisters, Francis, 23 Oct).
  test('new syntax inside a waiting regrouped daughter is built at its own steps', () => {
    const before = [{ id: 'p', label: 'PP', children: [
      { id: 'x', label: 'XP', children: [word('a', 'one'), word('b', 'two')] },
      { id: 'y', label: 'YP', children: [word('c', 'three'), word('d', 'four')] }] }];
    const after = [{ id: 'p', label: 'PP', children: [
      { id: 'x2', label: 'XP', children: [word('a', 'one'), word('c', 'three')] },
      { id: 'y2', label: 'YP', children: [word('b', 'two'), { id: 'z', label: 'ZP', children: [word('d', 'four'), word('e', 'five')] }] }] }];
    const replay = prepareReplay({ sentence: 'one three two four five', framework: 'xbar',
      derivationStages: [stage(before), stage(after)], includePlayback: true });
    const steps = replay.playbackSteps.filter(step => step.replayFrameIndex === 1 && step.replayKind === 'micro');
    assert.deepEqual(steps.map(step => [step.operation, step.targetNodeId]),
      [['LexicalSelect', 'e'], ['ExternalMerge', 'z'], ['ExternalMerge', 'y2'], ['ExternalMerge', 'x2']]);
    const [select, merge, second, first] = steps.map(frameStructure);
    assert.equal(select.parent.get('d'), 'y', 'four stays in its preceding branch until ZP takes it');
    assert.equal(select.parent.get('b'), 'x');
    assert.deepEqual([merge.parent.get('d'), merge.parent.get('e'), merge.parent.get('b')], ['z', 'z', 'x']);
    assert.deepEqual([second.parent.get('b'), second.parent.get('a'), second.parent.get('c')], ['y2', 'x', 'y'],
      'one and three stay in their preceding branches until XP is built');
    assert.deepEqual(['a', 'b', 'c', 'd'].map(id => first.parent.get(id)), ['x2', 'y2', 'x2', 'z']);
    assert.equal(first.displayed.has('x') || first.displayed.has('y'), false, 'the preceding branches have no material left');
    assert.deepEqual(checkStableConstruction(replay), []);
  });

  describe('Regrouping during construction', () => {
    const leaf = (id, label, word) => ({ id, label, word, children: [] });
    const node = (id, label, ...children) => ({ id, label, children });
    const stage = (statement, ...forest) => ({ statement, stageRecord: statement, relations: [], workspaceForest: forest });
    const built = node('vp', 'VP', leaf('see', 'V', 'see'), node('old', "N'", leaf('cats', 'N', 'cats')));
    const replayOf = (sentence, final) => {
      const record = { sentence, framework: 'xbar', inputTokens: sentence.split(' '),
        derivationStages: [stage('Build the VP.', built), stage('Change the VP.', final)] };
      const replay = prepareReplay({ ...record, includePlayback: true });
      return { replay, steps: replay.playbackSteps.filter(step => step.replayFrameIndex === 1) };
    };

    // No construction step builds a new child of the VP, so none completes the
    // regrouping: construction keeps the dissolved N′ and the stage's completion
    // shows the completed stage.
    test('a parent that takes a dissolved child\'s material directly shows its completed stage at the Stage Record', () => {
      const { replay, steps } = replayOf('will see cats',
        node('tp', 'TP', leaf('will', 'T', 'will'), node('vp', 'VP', leaf('see', 'V', 'see'), leaf('cats', 'N', 'cats'))));
      const record = steps.at(-1), { children } = frameStructure(record);
      assert.equal(record.operation, 'StageRecord');
      assert.deepEqual(children.get('vp'), ['see', 'cats']);
      assert.equal(children.has('old'), false, 'the dissolved N\u2032 is gone');
      for (const step of steps.slice(0, -1)) assert.deepEqual(frameStructure(step).children.get('vp'), ['see', 'old'],
        `construction keeps the N\u2032 at ${step.operation} ${step.targetNodeId}`);
      assert.deepEqual(checkStableConstruction(replay), []);
    });

    test('new syntax inside a regrouping parent\'s new child is built at its own steps', () => {
      const { replay, steps } = replayOf('see cats here',
        node('vp', 'VP', leaf('see', 'V', 'see'), node('np', 'NP', leaf('cats', 'N', 'cats'), leaf('here', 'A', 'here'))));
      const micro = steps.filter(step => step.replayKind === 'micro');
      assert.deepEqual(micro.map(step => [step.operation, step.targetNodeId]),
        [['LexicalSelect', 'here'], ['ExternalMerge', 'np']]);
      const [select] = micro.map(frameStructure);
      assert.ok(select.children.get(null).includes('here'), 'the new word stands with its category as its own workspace');
      assert.deepEqual(select.children.get('here'), ['here::__leaf']);
      assert.deepEqual(select.children.get('vp'), ['see', 'old'], 'the old N′ stays until the NP is built');
      assert.deepEqual(frameStructure(micro[1]).children.get('vp'), ['see', 'np']);
      assert.deepEqual(checkStableConstruction(replay), []);
    });
  });

  const fixture = JSON.parse(readFileSync(new URL('../fixtures/replay-regressions/rewrite-stage-new-head.json', import.meta.url), 'utf8'));

  test('a rewrite stage still selects and merges its new ordinary head before the rewrite moment', () => {
    const steps = prepareReplay({ ...fixture, includePlayback: true }).playbackSteps;
    const stage = steps.map((step, index) => ({ step, index })).filter(({ step }) => step.replayFrameIndex === 3);
    const at = (predicate) => stage.find(({ step }) => predicate(step))?.index ?? -1;
    const select = at(step => step.operation === 'LexicalSelect' && step.targetNodeId === 's2EllipsisC');
    const merge = at(step => step.operation === 'ExternalMerge' && step.targetNodeId === 's2FocusCbar');
    const rewrite = at(step => step.replayKind === 'relation' && step.replayRelationIdentity?.relationIndex === 0);
    assert.ok(select >= 0 && merge > select && rewrite > merge, `select ${select}, merge ${merge}, rewrite ${rewrite}`);
    const record = stage.at(-1);
    assert.equal(record.step.operation, 'StageRecord');
    const before = new Set(steps[record.index - 1].replayVisibleNodeIds);
    assert.deepEqual(record.step.replayVisibleNodeIds.filter(id => !before.has(id)), [], 'the stage record adds no syntax');
  });
});

describe('Landings that keep their original IDs', () => {
  const fixture = JSON.parse(readFileSync(new URL('../fixtures/replay-regressions/kept-id-landing.json', import.meta.url), 'utf8'));

  const stageSteps = (steps, stageIndex) => steps.map((step, index) => ({ step, index })).filter(({ step }) => step.replayFrameIndex === stageIndex);

  const assertSourceUntilMoment = (steps, { stageIndex, relationIndex, source, landingParent, trace }) => {
    const stage = stageSteps(steps, stageIndex);
    const moment = stage.find(({ step }) => step.replayKind === 'relation' && step.replayRelationIdentity?.relationIndex === relationIndex);
    assert.ok(moment, `stage ${stageIndex + 1} has its rewrite moment`);
    const before = stage.filter(({ index }) => index < moment.index);
    assert.ok(before.length > 0, 'construction precedes the moment');
    for (const { step, index } of before) {
      const frame = frameStructure(step);
      assert.equal(frame.parent.get('a-taro-np'), source, `frame ${index + 1}: 太郎 stays at its source`);
      assert.equal(frame.displayed.has(trace), false, `frame ${index + 1}: the trace waits for the moment`);
    }
    const at = frameStructure(moment.step);
    assert.equal(at.parent.get('a-taro-np'), landingParent, 'the moment places the landing under its new parent');
    assert.equal(at.parent.get(trace), source, 'the moment leaves the trace at the source');
    const rootOf = id => { while (at.parent.get(id)) id = at.parent.get(id); return id; };
    assert.equal(rootOf('a-taro-np'), rootOf(source), 'the moment attaches the landing to the syntax that held its source');
    return { before, at };
  };

  const assertNoTimingConflict = steps => assert.deepEqual(steps.flatMap(step => (step.movementDiagnostics ?? [])
    .filter(diagnostic => diagnostic.startsWith('RELATION_TIMING_CONFLICT'))), []);

  test('an occurrence that keeps its id at the landing stays at its source until its rewrite moment', () => {
    const replay = prepareReplay({ ...structuredClone(fixture), includePlayback: true });
    const raising = assertSourceUntilMoment(replay.playbackSteps,
      { stageIndex: 2, relationIndex: 0, source: 'a-upper-vp', landingParent: 'a-ip', trace: 'a-subject-trace' });
    // The new IP attaches the landing above I′, so it appears with the landing.
    assert.equal(raising.before.some(({ step }) => frameStructure(step).displayed.has('a-ip')), false);
    assert.equal(raising.at.parent.get('a-ibar'), 'a-ip');
    const topicalization = assertSourceUntilMoment(replay.playbackSteps,
      { stageIndex: 4, relationIndex: 0, source: 'a-ip', landingParent: 'a-topic-kp', trace: 'a-topic-trace' });
    // The topic KP and the CP that attaches it above C′ appear with the landing.
    for (const parent of ['a-topic-kp', 'a-cp'])
      assert.equal(topicalization.before.some(({ step }) => frameStructure(step).displayed.has(parent)), false, `${parent} waits for the moment`);
    assert.equal(topicalization.at.parent.get('a-cbar'), 'a-cp');
    assertNoTimingConflict(replay.playbackSteps);
    assert.deepEqual(checkStableConstruction(replay), []);
  });

  test('the moment introduces every new parent between a kept-id landing and its source workspace', () => {
    const record = structuredClone(fixture);
    record.derivationStages = record.derivationStages.slice(0, 3);
    const ip = record.derivationStages[2].workspaceForest[0];
    ip.children[0] = { id: 'a-subject-shell', label: 'NP', children: [ip.children[0]] };
    const replay = prepareReplay({ ...record, includePlayback: true });
    const { before } = assertSourceUntilMoment(replay.playbackSteps,
      { stageIndex: 2, relationIndex: 0, source: 'a-upper-vp', landingParent: 'a-subject-shell', trace: 'a-subject-trace' });
    assert.equal(before.some(({ step }) => ['a-subject-shell', 'a-ip'].some(id => frameStructure(step).displayed.has(id))), false);
    assertNoTimingConflict(replay.playbackSteps);
    assert.deepEqual(checkStableConstruction(replay), []);
  });

  test('a kept-id occurrence stays at its source even when an earlier claim needs its new parent first', () => {
    const record = structuredClone(fixture);
    record.derivationStages[2].relations.unshift({ relation: 'clause typing', anchors: { clause: 'a-ip' }, values: { type: 'declarative' } });
    const replay = prepareReplay({ ...record, includePlayback: true });
    assertSourceUntilMoment(replay.playbackSteps, { stageIndex: 2, relationIndex: 1, source: 'a-upper-vp', landingParent: 'a-ip', trace: 'a-subject-trace' });
    assert.deepEqual(checkStableConstruction(replay), []);
  });

  /* A head movement can keep the moved head's id at its landing and rename the
   * lower copy. In GPT-6.1 Sol's Catalan partitive clitic (sol-final batch,
   * n3-43-ca-partitive-clitic, reading 1, stage 5) the stage also introduces T,
   * which an Agree claim names before the movement. Replay treated the kept-id
   * landing as a whole-stage relocation and built no structural step, so T
   * first appeared floating at Agree's moment. T is ordinary new material: it is
   * selected by its own step, and the movement still introduces the complex
   * head, its parent, the lower copy and the trajectory. */

  const leaf = (id, label, word, extra = {}) => ({ id, label, children: [], ...(word ? { word } : {}), ...extra });
  const node = (id, label, extra, ...children) => ({ id, label, ...extra, children });
  const verbPhrase = () => node('VP', 'V', {}, leaf('verb', 'V', 'read', { silent: true, lineageId: 'verb' }), leaf('obj', 'D', 'it'));
  const record = {
    sentence: 'Mia read it.',
    derivationStages: [
      { statement: 'Build vP.', stageRecord: 'The verb has raised to v.', relations: [],
        workspaceForest: [node('vP', 'v', {}, leaf('subj', 'D', 'Mia'), node('vInner', 'v', {},
          node('vHead', 'v', { lineageId: 'vchain' }, leaf('verbAtV', 'V', 'read', { lineageId: 'verb' }), leaf('lightV', 'v', null, { silent: true, lineageId: 'light' })),
          verbPhrase()))] },
      { statement: 'Merge T, agree with the subject and raise v to T.', stageRecord: 'T agrees with the subject and hosts the raised verb.',
        relations: [
          { relation: 'Agree', anchors: { probe: 'tense', goal: 'subj' }, values: { person: 'third' } },
          { relation: 'head movement', anchors: { source: 'vHeadLower', landing: 'vHead', host: 'tense', complexHead: 'finiteHead' }, priorAnchors: { source: 'vHead' } }
        ],
        workspaceForest: [node('tInner', 'T', {},
          node('finiteHead', 'T', {}, node('vHead', 'v', { lineageId: 'vchain' }, leaf('verbAtV', 'V', 'read', { lineageId: 'verb' }), leaf('lightV', 'v', null, { silent: true, lineageId: 'light' })),
            leaf('tense', 'T[past]', null, { silent: true })),
          node('vP', 'v', {}, leaf('subj', 'D', 'Mia'), node('vInner', 'v', {},
            node('vHeadLower', 'v', { silent: true, lineageId: 'vchain' }, leaf('verbLower', 'V', 'read', { silent: true, lineageId: 'verb' }), leaf('lightVLower', 'v', null, { silent: true, lineageId: 'light' })),
            verbPhrase())))] }
    ]
  };

  test('a kept-id head landing leaves the stage\'s new head to its own selection step', () => {
    const replay = prepareReplay({ ...structuredClone(record), includePlayback: true });
    const steps = replay.playbackSteps;
    const stage = steps.map((step, index) => ({ step, index })).filter(({ step }) => step.replayFrameIndex === 1);
    const first = stage.findIndex(({ step }) => frameStructure(step).displayed.has('tense'));
    assert(first >= 0, 'T is shown in its stage');
    assert.equal(stage[first].step.replayKind, 'micro', 'T appears at a structural step');
    assert.equal(stage[first].step.targetNodeId, 'tense');
    const agree = stage.findIndex(({ step }) => step.replayRelationIdentity?.relationIndex === 0);
    const movement = stage.findIndex(({ step }) => step.replayRelationIdentity?.relationIndex === 1);
    assert(first < agree && agree < movement, 'T is selected before Agree, which plays before the movement');
    const moved = frameStructure(stage[movement].step), before = frameStructure(stage[movement - 1].step);
    assert.equal(before.parent.get('vHead'), 'vInner', 'before the movement v stays in vP');
    assert(!before.displayed.has('finiteHead'), 'the complex head belongs to the movement');
    assert(frameStructure(stage[agree].step).displayed.has('tInner'), 'T has merged with vP before it agrees into it');
    assert.equal(moved.parent.get('vHead'), 'finiteHead', 'the movement moment lands v in the complex head');
    assert(moved.displayed.has('vHeadLower') && moved.displayed.has('tInner'));
    assert.deepEqual(checkNoEarlyReveal(replay, record), []);
    assert.deepEqual(checkRelationConstruction(replay, record), []);
    assert(!JSON.stringify(steps).includes('RELATION_TIMING_CONFLICT'));
  });

  describe('Unchanged witness containers', () => {
    const fixture = JSON.parse(readFileSync(new URL('../fixtures/replay-regressions/unchanged-witness-container.json', import.meta.url), 'utf8'));

    test('a relation that refers to an unchanged earlier constituent does not own the merges around it', () => {
      const steps = prepareReplay({ ...fixture, includePlayback: true }).playbackSteps;
      const stage = steps.map((step, index) => ({ step, index })).filter(({ step }) => step.replayFrameIndex === 2);
      const build = id => stage.find(({ step }) => step.replayKind === 'micro' && step.targetNodeId === id);
      assert.ok(build('matrixVBar'), 'V′ has its own construction step');
      assert.ok(build('matrixVP'), 'VP has its own construction step');
      const firstRelation = stage.find(({ step }) => step.replayKind === 'relation');
      assert.ok(build('matrixVP').index < firstRelation.index);
      const licensing = stage.find(({ step }) => step.replayKind === 'relation' && step.targetNodeId === 'smallClauseSubject');
      const before = frameStructure(steps[licensing.index - 1]), at = frameStructure(licensing.step);
      assert.deepEqual([...at.displayed].filter(id => !before.displayed.has(id)), [], 'the licensing moment reveals no syntax');
      assert.equal(before.parent.get('smallClause'), 'matrixVBar');
    });
  });
});
