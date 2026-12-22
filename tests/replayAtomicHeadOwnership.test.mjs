import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { buildReplayPlayback } from '../replay/replaySnapshot.ts';
import { adaptDerivationStagesForReplay } from '../replay/authoredFrames.ts';
import { getFrameRelations } from '../replay/frameRelations.ts';
import * as d3 from 'd3';
import { prepareReplay } from '../replay/prepareReplay.ts';
import * as display from '../replay/displayIdentity.ts';
import * as camera from '../replay/stageCamera.ts';
import * as coordinates from '../replay/stageCoordinates.ts';
import * as layout from '../replay/treeLayout.ts';
import { layoutReplayFrames } from '../scripts/replayFrameLayout.mjs';
import { frameStructure } from './helpers/replayInvariants.mjs';

const load = name => JSON.parse(readFileSync(new URL(`../fixtures/replay-regressions/${name}.json`, import.meta.url)));
const nodes = node => node ? [node, ...(node.children || []).flatMap(nodes)] : [];
const find = (step, id) => nodes(step.replayCanvasData).find(node => node.id === id);
const visible = (step, id) => step.replayVisibleNodeIds?.includes(id);
const play = record => buildReplayPlayback({ sentence: record.sentence, analyses: [{ derivationStages: record.derivationStages }] }).steps;

// One stage moves the verb to I and the subject to Spec,IP. The head moves
// first (Francis approved head movement before phrasal movement on 23 Oct 2026),
// and the subject's landing brings IP above the I complex the verb now stands in.
test('saved V-to-I head movement plays before the subject movement that lands above it', () => {
  const saved = load('astra-spanish-qr');
  for (const analysis of saved.analyses) {
    const record = { sentence: saved.sentence, derivationStages: analysis.derivationStages.slice(0, 2) };
    const original = structuredClone(record);
    const steps = play(record);
    const subject = steps.find(step => step.operation === 'Subject A-movement');
    const head = steps.find(step => step.operation === 'V-to-I head movement');
    const prefix = analysis.derivationStages[0].workspaceForest[0].id[0];
    const id = suffix => `${prefix}${suffix}`;
    assert.ok(subject && head);
    assert.ok(steps.indexOf(head) < steps.indexOf(subject));
    for (const step of [head, subject]) assert.ok(!step.movementDiagnostics?.some(message => message.includes('TIMING_CONFLICT')));
    assert.deepEqual(find(head, id('Ibar')).children.map(node => node.id), [id('Icomplex'), id('VP')]);
    for (const suffix of ['Ibar', 'VP', 'Icomplex', 'V1', 'VT']) assert.ok(visible(head, id(suffix)), id(suffix));
    for (const suffix of ['IP', 'S1']) assert.ok(!visible(head, id(suffix)), id(suffix));
    assert.deepEqual(find(subject, id('IP')).children.map(node => node.id), [id('S1'), id('Ibar')]);
    assert.deepEqual(find(subject, id('Ibar')).children.map(node => node.id), [id('Icomplex'), id('VP')]);
    for (const suffix of ['IP', 'Ibar', 'S1', 'ST', 'Icomplex', 'V1', 'VT']) assert.ok(visible(subject, id(suffix)), id(suffix));
    assert.deepEqual(record, original);
  }
});

test('saved complex-head movement carries its member before the later chain restatement', () => {
  const record = load('complex-head-chain-restatement');
  const original = structuredClone(record);
  const steps = play(record);
  const stage = steps.filter(step => step.replayFrameIndex === 2);
  const movement = stage.find(step => step.operation === 'I-to-C head movement');
  const restatement = stage.find(step => step.operation === 'Updated lexical-verb head chain');
  assert.ok(movement && restatement);
  assert.ok(stage.indexOf(movement) < stage.indexOf(restatement));
  assert.ok(!stage.some(step => step.replayKind === 'micro' && ['ti', 'i2', 'v2', 'ibase2'].includes(step.targetNodeId)),
    'the complex, its members and lower witness belong to the movement moment');
  for (const step of [movement, restatement]) {
    for (const id of ['ti', 'i2', 'v2', 'ibase2', 'c1', 'c0', 'tv']) assert.ok(visible(step, id), `${step.operation}: ${id}`);
    assert.deepEqual(find(step, 'i2').children.map(node => node.id), ['v2', 'ibase2']);
    assert.equal(find(step, 'v2').word, 'sagte');
    assert.ok(!step.movementDiagnostics?.some(message => message.includes('TIMING_CONFLICT')));
  }
  const preceding = steps[steps.indexOf(movement) - 1];
  for (const id of ['i1', 'v1', 'i0']) assert.ok(visible(preceding, id), id);
  for (const id of ['ti', 'i2', 'v2', 'ibase2']) assert.ok(!visible(preceding, id), id);
  const frames = adaptDerivationStagesForReplay(record.derivationStages);
  const recovered = getFrameRelations(frames[2], null, frames[1].workspaceForest);
  assert.equal(recovered[0].recoveredMovement.transition, true);
  assert.equal(recovered[1].recoveredMovement.transition, false);
  assert.equal(recovered[1].recoveredMovement.drawTrajectory, true, 'its own later drawing is retained');
  assert.ok(movement.replayRelationLinks.some(link => link.relation === movement.operation
    && link.sourceNodeId === 'ti' && link.targetNodeId === 'i2' && link.trajectoryKind === 'head'));
  assert.ok(!movement.replayRelationLinks.some(link => link.relation === restatement.operation));
  assert.ok(restatement.replayRelationLinks.some(link => link.relation === restatement.operation
    && link.sourceNodeId === 'tv' && link.targetNodeId === 'v2' && link.trajectoryKind === 'head'));
  assert.deepEqual(record, original);
});

test('a chain restatement authored before the movement carrying its member still plays after it', () => {
  // Authored order alone does not make a restatement of an earlier stage's
  // movement a new displacement: the carrying movement introduces the complex.
  const record = load('complex-head-chain-restatement');
  const relations = record.derivationStages[2].relations;
  [relations[0], relations[1]] = [relations[1], relations[0]];
  const original = structuredClone(record);
  const frames = adaptDerivationStagesForReplay(record.derivationStages);
  const recovered = getFrameRelations(frames[2], null, frames[1].workspaceForest);
  assert.equal(recovered[0].recoveredMovement.transition, false);
  assert.equal(recovered[0].recoveredMovement.drawTrajectory, true, 'its own drawing is retained');
  assert.equal(recovered[1].recoveredMovement.transition, true);
  const steps = play(record);
  const stage = steps.filter(step => step.replayFrameIndex === 2);
  const movement = stage.find(step => step.operation === 'I-to-C head movement');
  const restatement = stage.find(step => step.operation === 'Updated lexical-verb head chain');
  assert.ok(stage.indexOf(movement) < stage.indexOf(restatement));
  for (const id of ['ti', 'i2', 'v2', 'ibase2', 'c1', 'c0', 'tv']) assert.ok(visible(movement, id), id);
  assert.ok(!stage.some(step => step.movementDiagnostics?.some(message => message.includes('TIMING_CONFLICT'))));
  assert.deepEqual(record, original);
});

for (const change of ['member pronunciation', 'member order', 'lower witness']) {
  test(`a later head relation retains its transition when it changes ${change}`, () => {
    const record = load('complex-head-chain-restatement');
    const current = record.derivationStages[2].workspaceForest.flatMap(nodes);
    if (change === 'member pronunciation') current.find(node => node.id === 'v2').word = 'new exponent';
    if (change === 'member order') current.find(node => node.id === 'i2').children.reverse();
    if (change === 'lower witness') current.find(node => node.id === 'tv').label = 'V⁰ [trace]';
    const frames = adaptDerivationStagesForReplay(record.derivationStages);
    const relations = getFrameRelations(frames[2], null, frames[1].workspaceForest);
    assert.equal(relations[0].recoveredMovement.transition, true);
    assert.equal(relations[1].recoveredMovement.transition, true,
      'an enclosing movement alone does not establish an independent member change');
  });
}

test('independent root order does not change ownership of an unchanged nested chain witness', () => {
  const record = load('complex-head-chain-restatement');
  const independent = { id: 'independent', label: 'Q', word: 'extra' };
  record.derivationStages[1].workspaceForest.unshift(structuredClone(independent));
  record.derivationStages[2].workspaceForest.push(structuredClone(independent));
  let frames = adaptDerivationStagesForReplay(record.derivationStages);
  let relations = getFrameRelations(frames[2], null, frames[1].workspaceForest);
  assert.equal(relations[0].recoveredMovement.transition, true);
  assert.equal(relations[1].recoveredMovement.transition, false);
  const movement = play(record).find(step => step.operation === 'I-to-C head movement');
  for (const id of ['ti', 'i2', 'v2', 'ibase2', 'tv', 'independent']) assert.ok(visible(movement, id), id);

  // A changed nested attachment is different even when every root survives.
  const lowerParent = record.derivationStages[2].workspaceForest.flatMap(nodes).find(node => node.id === 'mvbar');
  lowerParent.children.reverse();
  frames = adaptDerivationStagesForReplay(record.derivationStages);
  relations = getFrameRelations(frames[2], null, frames[1].workspaceForest);
  assert.notEqual(relations[1].recoveredMovement?.transition, false,
    'a changed lower slot cannot be treated as already established');
});

const record = JSON.parse(readFileSync(new URL('../fixtures/replay-regressions/unrendered-head-movement.json', import.meta.url), 'utf8'));

test('a head movement moment attaches the host head under the new complex head, so no branch spans two rows', () => {
  const steps = prepareReplay({ ...structuredClone(record), includePlayback: true }).playbackSteps;
  const at = steps.findIndex(step => step.replayKind === 'relation' && step.replayRelationIdentity?.stageIndex === 4
    && step.replayRelationIdentity.relationIndex === 0);
  assert.ok(at > 0);
  for (const step of steps.slice(0, at).filter(step => step.replayFrameIndex === 4))
    assert.equal(frameStructure(step).parent.get('declarativeComplex'), undefined, 'the complex head waits for its moment');
  const structure = frameStructure(steps[at]);
  assert.equal(structure.parent.get('declarativeComplex'), 'complementizerBar');
  assert.equal(structure.parent.get('complementizer'), 'declarativeComplex', 'the host head joins the complex at its moment');
  const { scenes } = layoutReplayFrames({ steps, stages: record.derivationStages, width: 1600, height: 948, direction: 'ltr' },
    { coordinates, camera, layout, display, d3 });
  const rows = [...new Set([...scenes[at].nodes.values()].map(node => node.y))].sort((a, b) => a - b);
  const row = rows[1] - rows[0];
  for (const [id, node] of scenes[at].nodes) {
    const parentId = structure.parent.get(id);
    if (parentId && scenes[at].nodes.has(parentId))
      assert.ok(node.y - scenes[at].nodes.get(parentId).y <= row + 1e-6, `${parentId}→${id} spans one row`);
  }
});
