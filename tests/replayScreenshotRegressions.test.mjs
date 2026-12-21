import assert from 'node:assert/strict';
import fs, { readFileSync } from 'node:fs';
import test from 'node:test';
import { buildReplayPlayback } from '../replay/replaySnapshot.ts';
import { adaptDerivationStagesForReplay } from '../replay/authoredFrames.ts';
import { buildAuthoredRelationLinksForFrames, getFrameRelations } from '../replay/frameRelations.ts';
import { buildReplayPanelContent } from '../replay/replayPanel.ts';
import { buildDerivationReplayPlan } from '../derivationReplayPlan.js';
import * as d3 from 'd3';
import { prepareReplay } from '../replay/prepareReplay.ts';
import { applyVizIds, getNodeId } from '../replay/displayIdentity.ts';
import { layoutSyntaxTree } from '../replay/treeLayout.ts';
import { stageTreeLayoutSize, buildStageLayoutGroups } from '../replay/stageCamera.ts';
import { buildStageCoordinateReservations } from '../replay/stageCoordinates.ts';
import { directionsFor } from './helpers/rtlMirror.mjs';

const records = JSON.parse(readFileSync(new URL('../fixtures/movement/saved-qualification.json', import.meta.url)));
const nodes = node => [node, ...(node.children || []).flatMap(nodes)];
const visible = (step, id) => step.replayVisibleNodeIds.includes(id);
const moment = (steps, stageIndex, relationIndex) => steps.findIndex(step =>
  step.replayRelationIdentity?.stageIndex === stageIndex && step.replayRelationIdentity.relationIndex === relationIndex);
const play = record => buildReplayPlayback({ sentence: record.sentence, analyses: [record] }).steps;

for (const [name, parent, landing, source, cHead, whRelation] of [
  ['astra-xbar', 'questionCP', 'frontedNP', 'objectNP', 'questionC', 1],
  ['fable-xbar', 'cp1', 'dp3', 'dp1', 'c0', 0]
]) {
  test(`${name}: the waiting projection and complete wh phrase appear together`, () => {
    const record = structuredClone(records.find(item => item.name === name));
    const original = JSON.stringify(record);
    const steps = play(record);
    const move = moment(steps, 4, whRelation);
    const headMove = moment(steps, 3, 0);
    assert(move > headMove && headMove > 0);
    assert(visible(steps[headMove - 1], cHead), 'C must be built before head movement');
    for (const step of steps.slice(0, move)) {
      assert(!visible(step, parent), 'the waiting top projection is withheld');
      assert(!visible(step, landing), 'an earlier relation cannot expose the landing shell');
    }
    assert(visible(steps[move], parent));
    const high = nodes(steps[move].replayCanvasData).find(node => node.id === landing);
    for (const node of nodes(high)) assert(visible(steps[move], node.id), `missing landing descendant ${node.id}`);
    assert(visible(steps[move - 1], source));
    assert(!nodes(steps[move - 1].replayCanvasData).find(node => node.id === source).silent);
    assert(nodes(steps[move].replayCanvasData).find(node => node.id === source).silent);
    assert(!steps.some(step => step.replayKind === 'micro' && step.targetNodeId === parent));
    assert.equal(steps.filter(step => step.replayKind === 'macro').length, record.derivationStages.length);
    assert.equal(JSON.stringify(record), original, 'authored stages must not be edited by presentation');
  });
}

test('early wh licensing retains its original relation and waits for its operator without revealing future syntax', () => {
  const record = records.find(item => item.name === 'astra-xbar');
  const steps = play(record);
  const step = steps[moment(steps, 4, 0)];
  assert.equal(buildReplayPanelContent(step, record.derivationStages).heading, 'wh licensing');
  assert.equal(moment(steps, 4, 0), moment(steps, 4, 1) + 1, 'it plays right after the A′-chain that introduces frontedNP');
  assert(visible(step, 'frontedNP'));
  assert(!steps[moment(steps, 4, 1) - 1].replayVisibleNodeIds.includes('frontedNP'), 'frontedNP is not revealed early');
  assert(!step.movementDiagnostics?.some(message => message.startsWith('RELATION_TIMING_CONFLICT')));
  for (const node of nodes(step.replayCanvasData)) {
    if (node.replayLayoutOnly) assert(!visible(step, node.id), `future node exposed: ${node.id}`);
  }
});

test('an earlier relation needing the unary projection prevents deferring it', () => {
  const record = structuredClone(records.find(item => item.name === 'fable-xbar'));
  record.derivationStages[3].relations.push({ relation: 'Authored projection context', anchors: { context: 'cp1' } });
  const steps = play(record);
  const earlier = steps[moment(steps, 3, 2)];
  assert(visible(earlier, 'cp1'));
});

test('a unary projection with no later movement retains its normal projection step', () => {
  const record = structuredClone(records.find(item => item.name === 'fable-xbar'));
  record.derivationStages = record.derivationStages.slice(0, 4);
  const steps = play(record);
  assert(steps.some(step => step.replayKind === 'micro' && step.operation === 'Project' && step.targetNodeId === 'cp1'));
  assert(visible(steps.at(-1), 'cp1'));
});

test('waiting-projection presentation does not depend on a CP label', () => {
  const record = structuredClone(records.find(item => item.name === 'fable-xbar'));
  for (const stage of record.derivationStages) for (const root of stage.workspaceForest) {
    if (root.id === 'cp1') root.label = 'TopP';
  }
  const steps = play(record);
  const move = moment(steps, 4, 0);
  assert(!steps.slice(0, move).some(step => visible(step, 'cp1')));
  assert(visible(steps[move], 'cp1'));
});

test('saved lexical selection and projection headings identify the selected object', () => {
  for (const record of records) {
    const steps = play(record);
    const select = steps.find(step => step.operation === 'LexicalSelect' && step.targetLabel === 'buy');
    assert(select, record.name);
    assert.equal(buildReplayPanelContent(select).heading, 'Select buy');
    // buy is selected with its category V, so only an authored phrase above V projects.
    assert.equal(nodes(select.replayCanvasData).find(node => node.id === select.targetNodeId)?.label, 'V', record.name);
    assert(visible(select, select.targetNodeId), record.name);
    assert(!steps.some(step => step.operation === 'Project' && step.targetLabel === 'V'), record.name);
    const project = steps.find(step => step.operation === 'Project' && step.targetLabel === 'VP');
    if (record.name.endsWith('-xbar')) assert.equal(buildReplayPanelContent(project).heading, 'Project VP');
    else assert.equal(project, undefined, `${record.name} authors no unary VP`);
  }
});

test('all saved analyses have accurate step numbers after Replay postprocessing', () => {
  for (const record of records) {
    const steps = play(record);
    for (let stageIndex = 0; stageIndex < record.derivationStages.length; stageIndex++) {
      const stageSteps = steps.filter(step => step.replayFrameIndex === stageIndex);
      stageSteps.forEach((step, index) => assert.match(step.replayProgressLabel,
        new RegExp(`Step ${index + 1}/${stageSteps.length}$`), record.name));
    }
  }
});

test('a prior-occurrence reference prevents withholding its projection', () => {
  const record = structuredClone(records.find(item => item.name === 'fable-xbar'));
  record.derivationStages[4].relations.unshift({ relation: 'Projection context', anchors: {}, priorAnchors: { projection: 'cp1' } });
  const steps = play(record);
  assert(visible(steps.find(step => step.replayFrameIndex === 3 && step.replayKind === 'macro'), 'cp1'));
});

test('an unlabelled relation cannot shift the following relation onto a sibling heading', () => {
  const record = structuredClone(records.find(item => item.name === 'astra-xbar'));
  const stage = record.derivationStages[0];
  stage.relations.unshift({ anchors: { context: 'objectNP' } });
  stage.relations.push({ relation: 'Later context', anchors: { context: 'objectNP' } });
  const steps = play(record);
  const relation = steps.find(step => step.replayRelationIdentity?.stageIndex === 0);
  assert.equal(relation.replayRelationIdentity.relationIndex, 1);
  assert.equal(buildReplayPanelContent(relation, record.derivationStages).heading, stage.relations[1].relation);
  const frames = adaptDerivationStagesForReplay(record.derivationStages);
  const plan = buildDerivationReplayPlan(record);
  for (const limit of [0, 1, 2]) {
    const links = buildAuthoredRelationLinksForFrames({
      frames,
      replayPlan: plan,
      activeFrameIndex: 0,
      forest: stage.workspaceForest,
      currentFrameRelationLimit: limit
    });
    assert.deepEqual(links.map(link => link.authoredRelationIndex), Array.from({ length: limit }, (_, i) => i + 1));
  }
});

test('head movement cannot reveal a separate later PF change on an unrelated node', () => {
  const record = structuredClone(records.find(item => item.name === 'fable-xbar'));
  record.derivationStages = record.derivationStages.slice(0, 4);
  const stage = record.derivationStages[3];
  const verb = stage.workspaceForest.flatMap(nodes).find(node => node.word === 'buy');
  verb.word = 'bought';
  stage.relations.push({ relation: 'PFRealization', anchors: { terminal: verb.id }, values: { realization: 'bought' } });
  const steps = play(record);
  const change = moment(steps, 3, 2);
  assert(change > moment(steps, 3, 0));
  for (const step of steps.slice(0, change).filter(step => step.replayFrameIndex === 3)) {
    assert.equal(nodes(step.replayCanvasData).find(node => node.id === `${verb.id}::__leaf`)?.word, 'buy');
  }
  assert.equal(nodes(steps[change].replayCanvasData).find(node => node.id === `${verb.id}::__leaf`)?.word, 'bought');
});

test('a later second child without movement evidence does not defer the earlier projection', () => {
  const record = structuredClone(records.find(item => item.name === 'fable-xbar'));
  record.derivationStages = record.derivationStages.slice(0, 5);
  record.derivationStages[4].relations = [];
  const steps = play(record);
  assert(visible(steps.find(step => step.replayFrameIndex === 3 && step.replayKind === 'macro'), 'cp1'));
});

test('withholding a top projection preserves its carried child and an independent workspace', () => {
  const record = structuredClone(records.find(item => item.name === 'fable-xbar'));
  for (const stage of record.derivationStages) stage.workspaceForest.push({ id: 'independent', label: 'N', word: 'aside' });
  const steps = play(record);
  const before = steps.find(step => step.replayFrameIndex === 3 && step.replayKind === 'macro');
  assert(!visible(before, 'cp1'));
  for (const id of ['cbar1', 'c0', 'independent', 'independent::__leaf']) assert(visible(before, id), id);
  assert(visible(steps[moment(steps, 4, 0)], 'cp1'));
});

const neutralAttachmentRecord = () => {
  const phrase = { id: 'phrase', label: 'YP', children: [{ id: 'word', label: 'Y', word: 'what' }] };
  const body = children => ({ id: 'body', label: 'X', children });
  const root = children => ({ id: 'top', label: 'XP', children });
  return { sentence: 'what stays', derivationStages: [
    { statement: 'First state', stageRecord: 'First state.', relations: [], workspaceForest: [
      root([body([phrase, { id: 'predicate', label: 'V', word: 'stays' }])])
    ] },
    { statement: 'Second state', stageRecord: 'Second state.', relations: [
      { relation: 'Unclassified claim', anchors: { one: 'phrase', two: 'lower' }, priorAnchors: { context: 'body' } },
      { relation: 'Later context', anchors: { context: 'phrase' } }
    ], workspaceForest: [root([structuredClone(phrase), body([
      { id: 'lower', label: 'YP', silent: true }, { id: 'predicate', label: 'V', word: 'stays' }
    ])])] }
  ] };
};

test('a fallback-owned phrase relocation reveals its waiting projection at the relation moment', () => {
  const record = neutralAttachmentRecord();
  const original = JSON.stringify(record);
  const steps = play(record);
  const attachment = moment(steps, 1, 0);
  assert(attachment > 0);
  assert(!steps.slice(0, attachment).some(step => visible(step, 'top')));
  assert(visible(steps[attachment], 'top'));
  for (const id of ['phrase', 'word', 'word::__leaf', 'body', 'lower']) assert(visible(steps[attachment], id), id);
  assert.equal(nodes(steps[attachment - 1].replayCanvasData).find(node => node.id === 'body').children[0].id, 'phrase');
  assert.equal(nodes(steps[attachment].replayCanvasData).find(node => node.id === 'body').children[0].id, 'lower');
  assert(!steps.some(step => step.replayKind === 'micro' && step.targetNodeId === 'top'));
  assert.equal(JSON.stringify(record), original);
  const frames = adaptDerivationStagesForReplay(record.derivationStages);
  const plan = buildDerivationReplayPlan(record);
  const relation = getFrameRelations(frames[1], plan.stages[1], record.derivationStages[0].workspaceForest)[0];
  assert(relation.neutralTransitionEvidence, 'display timing must preserve the neutral claim');
  assert.equal(relation.recoveredMovement, undefined, 'display timing must not invent movement evidence');
});

test('fallback projection deferral requires an owned persistent phrase and respects earlier projection anchors', () => {
  const cases = [
    record => { delete record.derivationStages[1].relations[0].priorAnchors; },
    record => { record.derivationStages[1].relations[0].priorAnchors = { context: 'predicate' }; },
    record => { record.derivationStages[0].workspaceForest.push({ id: 'phrase', label: 'Other' }); },
    record => { record.derivationStages[1].workspaceForest[0].children[0].id = 'new-phrase'; record.derivationStages[1].relations[0].anchors.one = 'new-phrase'; },
    record => { record.derivationStages[0].relations.push({ relation: 'Earlier context', anchors: { context: 'top' } }); },
    record => { record.derivationStages[1].relations.unshift({ relation: 'Earlier context', anchors: {}, priorAnchors: { context: 'top' } }); }
  ];
  for (const alter of cases) {
    const record = neutralAttachmentRecord();
    alter(record);
    const steps = play(record);
    assert(visible(steps.find(step => step.replayFrameIndex === 0 && step.replayKind === 'macro'), 'top'));
  }
});

const cases = JSON.parse(fs.readFileSync(new URL('../fixtures/replay-regressions/reviewed-construction.json', import.meta.url))).cases;
const compiled = new Map();
function replay(number) {
  if (!compiled.has(number)) {
    const record = cases.find(entry => entry.reviewNumber === number);
    const original = structuredClone(record);
    const result = prepareReplay({ ...record, includePlayback: true });
    assert.deepEqual(record, original, 'regression compilation must not alter the saved analysis');
    compiled.set(number, { ...result, groups: buildStageLayoutGroups(result.playbackSteps, result.replayDerivationFrames) });
  }
  return compiled.get(number);
}
function positions(number, frame, width = 1596, height = 1016, direction = number === 30 ? 'rtl' : 'ltr') {
  const { playbackSteps: steps, groups } = replay(number), step = steps[frame - 1];
  const tree = d3.hierarchy(step.replayCanvasData); applyVizIds(tree);
  const size = stageTreeLayoutSize(steps, step.replayFrameIndex, width, height, groups);
  const visible = new Set(step.replayVisibleNodeIds);
  layoutSyntaxTree(tree, size, direction,
    buildStageCoordinateReservations(steps, step.replayFrameIndex, size,
      index => stageTreeLayoutSize(steps, index, width, height, groups), direction).get(step.replayCanvasData), visible);
  return new Map(tree.descendants().filter(node => visible.has(getNodeId(node))).map(node => [getNodeId(node), node]));
}

for (const [number, before, after, id, reference] of [
  [8, 21, 22, 'a', 'chegou']
]) test(`entry ${number}, frames ${before}–${after}: ${id} keeps its place relative to ${reference}`, () => {
  const a = positions(number, before), b = positions(number, after);
  for (const nodes of [a, b]) for (const key of [id, reference]) assert(nodes.has(key), `${key} must be visible`);
  for (const key of [id, reference]) assert.deepEqual(
    { x: b.get(key).x, y: b.get(key).y }, { x: a.get(key).x, y: a.get(key).y },
    `${key} retains both coordinates at the stage boundary`);
});

test('entry 21: CP attachment beneath the retained V prime precedes adjunct merge', () => {
  const steps = replay(21).playbackSteps;
  const stage = steps.filter(step => step.replayFrameIndex === 2);
  const cpAttach = stage.findIndex(step => step.replayKind === 'micro' && step.targetNodeId === 'mVbarCore');
  const adjunct = stage.findIndex(step => step.replayKind === 'micro' && step.targetNodeId === 'mVbar');
  assert(cpAttach >= 0, 'the CP attachment has no construction step');
  assert(adjunct > cpAttach);
  const find = (node, id) => node.id === id ? node : node.children?.map(child => find(child, id)).find(Boolean);
  const beforeAdjunction = stage[cpAttach], afterAdjunction = stage[adjunct];
  assert.equal(find(beforeAdjunction.replayCanvasData, 'cP').label, 'CP', 'the saved node label, not its ID, identifies CP');
  assert.deepEqual(find(beforeAdjunction.replayCanvasData, 'mVbarCore').children.map(child => child.id), ['mV', 'cP']);
  assert.deepEqual(find(beforeAdjunction.replayCanvasData, 'mVP').children.map(child => child.id), ['mLow', 'mVbarCore']);
  assert.equal(beforeAdjunction.replayVisibleNodeIds.includes('mVbar'), false, 'the adjunct wrapper is still unbuilt');
  assert.deepEqual(find(afterAdjunction.replayCanvasData, 'mVP').children.map(child => child.id), ['mLow', 'mVbar']);
  assert.equal(stage.some(step => step.replayKind === 'micro' && step.targetNodeId === 'mVP'), false, 'the retained VP is not recreated');
  for (const step of stage.slice(cpAttach, adjunct + 1)) {
    for (const id of ['mVP', 'mLow', 'mVbarCore']) assert(step.replayVisibleNodeIds.includes(id), 'existing VP context remains visible');
  }
});

// Right to left these run only for a record whose layout is not the reflection of
// its left-to-right layout (tests/helpers/rtlMirror.mjs).
const runs = (number, direction) => directionsFor(
  `replay-regressions/reviewed-construction.json#/cases/${cases.findIndex(entry => entry.reviewNumber === number)}`).includes(direction);
for (const direction of ['ltr', 'rtl']) {
  if (runs(25, direction)) test(`entry 25, ${direction}: the infinitival fork is not stretched before its subject arrives`, () => {
    const before = positions(25, 17, 1596, 1016, direction);
    const after = positions(25, 18, 1596, 1016, direction);
    assert(!before.has('tBarInf'));
    assert(after.has('tBarInf'));
    assert.equal(before.get('tpInf').y, after.get('tBarInf').y);
    assert(Math.abs(before.get('tpInf').x - after.get('tBarInf').x) < 1e-8);
    for (const node of before.get('tpInf').descendants().slice(1)) {
      const next = after.get(getNodeId(node));
      assert(next, 'existing daughters survive the new projection');
      assert.equal(node.y, next.y, 'the earlier fork shortens without moving its daughters');
      assert.equal(node.x, next.x);
    }
  });
  // Right to left as well: no controlled right-to-left change has yet been shown to fail it while the mirror check reports its record.
  test(`entry 21, ${direction}: frame 28 does not reserve an unbuilt V prime rank`, () => {
    const before = positions(21, 28, 1596, 1016, direction);
    const after = positions(21, 29, 1596, 1016, direction);
    const parent = before.get('mVP'), subject = before.get('mLow'), predicate = before.get('mVbarCore');
    assert.equal(subject.parent, parent);
    assert.equal(predicate.parent, parent);
    assert.equal(predicate.y, subject.y, 'the current VP daughters must share a rank');
    assert.equal(after.get('mVbar').y, after.get('mLow').y, 'the built wrapper occupies that rank');
    assert.equal(before.has('mVbar'), false, 'the reserved parent remains invisible');
    // The new wrapper adds its level only when built. The smaller side of the
    // insertion moves (planReplayRows): the predicate drops a row, or, as the
    // larger side, keeps its row while its parent and sister rise.
    const dy = after.get('mVbarCore').y - predicate.y;
    if (dy > 0) assert.equal(after.get('mLow').y, subject.y, 'a dropping predicate leaves its sister in place');
    else assert(dy === 0 && after.get('mLow').y < subject.y, 'a holding predicate lets its sister rise');
    for (const node of predicate.descendants()) {
      const next = after.get(getNodeId(node));
      assert(next, 'the existing subtree survives wrapper insertion');
      assert(Math.abs(next.y - node.y - dy) < 1e-8, 'the subtree translates without stretching its branches');
    }
  });
}

test('entry 24: subject movement preserves the authored lower DP after its words move to the higher occurrence', () => {
  const find = (node, id) => node.id === id ? node : node.children?.map(child => find(child, id)).find(Boolean);
  const steps = replay(24).playbackSteps;
  const movementIndex = steps.findIndex(step => step.replayRelationIdentity?.stageIndex === 1
    && step.replayRelationIdentity.relationIndex === 0);
  assert.equal(movementIndex + 1, 14);
  assert.deepEqual(find(steps[movementIndex - 1].replayCanvasData, 'dpStudentsBase').children.map(child => child.id),
    ['dStudents', 'nStudents'], 'the full source remains until the movement moment');
  for (const step of steps.slice(movementIndex)) {
    const lower = find(step.replayCanvasData, 'dpStudentsBase');
    assert.ok(lower && step.replayVisibleNodeIds.includes('dpStudentsBase'), 'the lower DP label remains visible');
    assert.equal(lower.label, 'DP');
    assert.equal(lower.silent, true);
    assert.equal(lower.word, undefined);
    assert.equal(lower.children?.length || 0, 0, 'the renderer does not invent lower lexical copies');
    assert.deepEqual(find(step.replayCanvasData, 'dpStudentsHigh').children.map(child => child.id), ['dStudents', 'nStudents']);
  }
});
