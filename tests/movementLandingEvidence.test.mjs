import assert from 'node:assert/strict';
import fs, { readFileSync } from 'node:fs';
import test, { describe } from 'node:test';
import { recoverMovementEvidence } from '../replay/relations/movementEvidence.ts';
import { dispatchRelationClaims } from '../replay/relations/tier2RelationDispatch.ts';
import { prepareReplay } from '../replay/prepareReplay.ts';
import { buildReplayPanelContent } from '../replay/replayPanel.ts';
import { isPlanItemRevealed, planItemRelationRefs } from '../replay/relations/renderPlan.ts';
import * as invariants from './helpers/replayInvariants.mjs';
import { checkRelationMoments, frameStructure } from './helpers/replayInvariants.mjs';
import { checkMovementUnrendered } from './helpers/replayContractWarnings.mjs';
import { checkMarkPersistence, checkStepSemantics } from './helpers/replayStepInvariants.mjs';
import * as d3 from 'd3';
import { applyVizIds, getNodeId } from '../replay/displayIdentity.ts';
import { reserveCompleteComponentLifetime } from '../replay/workspaceComponentLifetime.ts';

const record = JSON.parse(fs.readFileSync(new URL('../fixtures/movement/open-landing-head-context.json', import.meta.url)));
const nodes = node => [node, ...(node.children ?? []).flatMap(nodes)];
const find = (forest, id) => forest.flatMap(nodes).find(node => node.id === id);
const example = () => {
  const copy = structuredClone(record);
  return { ...copy, priorForest: copy.derivationStages[2].workspaceForest,
    currentForest: copy.derivationStages[3].workspaceForest,
    relation: copy.derivationStages[3].relations[0], stageIndex: 3, relationIndex: 0 };
};
const recover = input => recoverMovementEvidence(input.relation, input.currentForest, input.priorForest);

test('an exact phrase pair distinguishes an open landing field from a retained head', () => {
  const input = example(), original = structuredClone(input);
  const movement = recover(input).movement;
  assert.deepEqual([movement?.priorSourceNodeId, movement?.sourceNodeId, movement?.targetNodeId,
    movement?.witnessNodeId, movement?.trajectoryKind],
  ['a2-object-low', 'a2-object-low', 'a2-object-high', 'a2-object-low', 'phrasal']);
  assert.deepEqual(movement.context, [{ key: 'landingClause', nodeId: 'a2-cp', kind: 'site' }]);
  const dispatch = dispatchRelationClaims(input);
  assert.ok(dispatch.facets.some(facet => facet.recipe.id === 'movement.path'));
  for (const key of ['raisedVerbalHead', 'verbalGovernor']) {
    const field = dispatch.evidenceCoverage.fields.find(field => field.field === 'anchors' && field.key === key);
    assert.deepEqual(field.recognizedBy, []);
    assert.ok(dispatch.claims.some(claim => claim.tier === 3 && claim.consumedEvidence.some(field =>
      field.field === 'anchors' && field.key === key)));
  }
  assert.deepEqual(input, original);
});

test('the exact pair is independent of participant names, relation text and pronunciation', () => {
  const input = example();
  const rename = id => `opaque-${id}`;
  for (const forest of [input.priorForest, input.currentForest]) for (const node of forest.flatMap(nodes)) {
    node.id = rename(node.id);
    if (node.lineageId) node.lineageId = rename(node.lineageId);
    delete node.word;
    delete node.silent;
  }
  input.relation.relation = 'An independently authored association';
  input.relation.anchors = { participant: rename('a2-object-high'), upperClauseHead: rename('a2-verb-high'),
    landingSite: rename('a2-cp'), lowerOccurrence: rename('a2-object-low') };
  input.relation.priorAnchors = { sourceOccurrence: rename('a2-object-low') };
  const movement = recover(input).movement;
  assert.equal(movement?.sourceNodeId, rename('a2-object-low'));
  assert.equal(movement?.targetNodeId, rename('a2-object-high'));
  assert.equal(movement?.trajectoryKind, 'phrasal');
});

test('the source, lower replacement and attaching parent change only at the owning moment', () => {
  const input = example();
  input.derivationStages[3].relations.unshift({ relation: 'Independent inspection', anchors: { participant: 'a2-verb-high' } });
  const replay = prepareReplay({ ...input, includePlayback: true });
  const index = replay.playbackSteps.findIndex(step => step.replayRelationIdentity?.stageIndex === 3
    && step.replayRelationIdentity.relationIndex === 1);
  assert.ok(index > 0);
  for (const step of replay.playbackSteps.slice(0, index).filter(step => step.replayFrameIndex === 3)) {
    assert.deepEqual(find([step.replayCanvasData], 'a2-object-low')?.children?.map(node => node.id), ['a2-object-nbar']);
    assert.ok(!step.replayVisibleNodeIds.includes('a2-object-high'));
    assert.ok(!step.replayVisibleNodeIds.includes('a2-cp'));
  }
  const moment = replay.playbackSteps[index];
  assert.ok(moment.replayVisibleNodeIds.includes('a2-object-high'));
  assert.ok(moment.replayVisibleNodeIds.includes('a2-cp'));
  assert.equal(find([moment.replayCanvasData], 'a2-object-low').silent, true);
  assert.equal(moment.replayRelationLinks.filter(link => link.authoredRelationKey === '3:1'
    && link.sourceNodeId === 'a2-object-low' && link.targetNodeId === 'a2-object-high').length, 1);
});

for (const [name, mutate] of [
  ['a changed contextual head', input => { find(input.currentForest, 'a2-verb-high').word = 'other'; }],
  ['a head outside the landing domain', input => {
    for (const forest of [input.priorForest, input.currentForest]) forest.push({ id: 'unrelated', label: 'XP',
      children: [{ id: 'other-head', label: 'T' }] });
    input.relation.anchors.raisedVerbalHead = 'other-head';
  }],
  ['a reparented contextual head', input => {
    const complex = find(input.currentForest, 'a2-complex-i');
    input.currentForest.push(complex.children.shift());
  }],
  ['a branching contextual head', input => { for (const forest of [input.priorForest, input.currentForest])
    find(forest, 'a2-verb-high').children = [{ id: 'head-member', label: 'V' }]; }],
  ['a duplicate contextual head', input => { input.currentForest.push(structuredClone(find(input.currentForest, 'a2-verb-high'))); }],
  ['a second real landing', input => {
    const other = { ...structuredClone(find(input.currentForest, 'a2-object-high')), id: 'other-landing', children: [] };
    input.currentForest.push(other); input.relation.anchors.raisedPhrase = other.id;
  }],
  ['a contradictory phrase claim on the head', input => { input.relation.anchors.movedPhrase = 'a2-verb-high'; }],
  ['a conflicting explicit current source', input => { input.relation.anchors.sourceOccurrence = 'a2-verb-low'; }],
  ['a conflicting explicit prior source', input => { input.relation.priorAnchors.sourceOccurrence = 'a2-verb-high'; }],
  ['an unrelated lower slot', input => { find(input.currentForest, 'a2-vbar').children.reverse(); }],
  ['a changed landing lineage', input => { find(input.currentForest, 'a2-object-high').lineageId = 'other'; }],
  ['an out-of-source witness', input => { input.relation.anchors.trace = 'a2-verb-low'; }]
]) test(`open landing recovery preserves refusal for ${name}`, () => {
  const input = example(); mutate(input);
  assert.equal(recover(input).movement, undefined);
  assert.ok(!dispatchRelationClaims(input).facets.some(facet => facet.recipe.id === 'movement.path'));
});

test('ordinary clause projection does not turn a retained object into movement', () => {
  const input = example();
  input.currentForest[0].children.shift();
  find(input.currentForest, 'a2-vbar').children[1] = structuredClone(find(input.priorForest, 'a2-object-low'));
  input.relation = { relation: 'Clause interpretation', anchors: {
    clause: 'a2-cp', predicate: 'a2-verb-high', participant: 'a2-object-low'
  } };
  assert.deepEqual(recover(input), { diagnostics: [] });
  assert.ok(!dispatchRelationClaims(input).facets.some(facet => facet.recipe.id === 'movement.path'));
});

// A later claim of a stage that names a movement an earlier claim of that stage
// already owns (same moved phrase, source and landing) keeps its own moment and
// its own marks, but neither owns nor redraws the arrow. Francis chose this on
// 23 Oct ("option B").
const load = (file, pointer) => pointer.split('/').filter(Boolean)
  .reduce((value, key) => value[key], JSON.parse(readFileSync(new URL(`../fixtures/${file}`, import.meta.url))));
const prepare = record => prepareReplay({ sentence: record.sentence, derivationStages: structuredClone(record.derivationStages), includePlayback: true });
const trajectories = (replay, stageIndex, source, target) => replay.relationRenderPlan.frames[stageIndex].items
  .filter(item => item.kind === 'trajectory' && item.sourceNodeId === source && item.targetNodeId === target);
const sameStageOwners = (item, stageIndex) => planItemRelationRefs(item)
  .filter(ref => ref.stageIndex === stageIndex).map(ref => ref.relationIndex);
const momentOf = (replay, stageIndex, relationIndex) => replay.playbackSteps.findIndex(step =>
  step.replayRelationIdentity?.stageIndex === stageIndex && step.replayRelationIdentity?.relationIndex === relationIndex);
const ownedKinds = (replay, stageIndex, relationIndex) => replay.relationRenderPlan.frames[stageIndex].items
  .filter(item => planItemRelationRefs(item).some(ref => ref.stageIndex === stageIndex && ref.relationIndex === relationIndex))
  .map(item => item.kind);

const cases = [
  { name: 'Mia seems to want to leave: A-trace licensing after raising', file: 'movement/clause-context.json', pointer: '/cases/0',
    stage: 1, movements: [{ source: 'miaTrace', target: 'miaNP', owner: 0, later: [3] }] },
  { name: 'Georgian: chain interpretation and empty-category licensing', file: 'showcase/agreement-and-case.json', pointer: '/cases/4',
    stage: 2, movements: [{ source: 'verbTrace', target: 'verb', owner: 0, later: [3] },
      { source: 'subjectTrace', target: 'subjectNP', owner: 1, later: [2] }] },
  { name: 'Tier-1 A-movement, then a recovered antecedent-licensing claim', file: 'movement/restated-chains.json', pointer: '/0',
    stage: 3, movements: [{ source: 'miaLow', target: 'miaHigh', owner: 7, later: [11] }] },
  { name: 'subject movement restated by two later claims', file: 'showcase/scope-ellipsis-coordination.json', pointer: '/cases/1',
    stage: 2, movements: [{ source: 'patTrace', target: 'patNP', owner: 1, later: [2, 3] }] }
];

for (const { name, file, pointer, stage, movements } of cases) test(`${name}: only the earlier claim draws the arrow`, () => {
  const record = load(file, pointer);
  const replay = prepare(record);
  for (const { source, target, owner, later } of movements) {
    const [path, ...others] = trajectories(replay, stage, source, target);
    assert(path, `${source} -> ${target} keeps its arrow`);
    assert.equal(others.length, 0);
    assert.deepEqual(sameStageOwners(path, stage), [owner], 'the earlier claim alone owns the arrow');
    assert(isPlanItemRevealed(path, stage, new Set([owner]), owner), 'the arrow appears at the earlier claim\'s moment');
    for (const relationIndex of later) {
      assert(momentOf(replay, stage, relationIndex) > momentOf(replay, stage, owner), 'the later claim keeps its own later moment');
      const kinds = ownedKinds(replay, stage, relationIndex);
      assert(kinds.length > 0, 'the later claim still draws its own content');
      assert(!kinds.includes('trajectory'), 'the later claim draws no arrow of its own');
      const step = replay.playbackSteps[momentOf(replay, stage, relationIndex)];
      assert(!step.replayRelationLinks?.some(link => link.authoredRelationKey === `${stage}:${relationIndex}`
        && link.renderFamily === 'trajectory'), 'its Replay moment adds no trajectory');
      const panel = buildReplayPanelContent(step, record.derivationStages);
      assert.equal(panel.authoredRelation, record.derivationStages[stage].relations[relationIndex]);
      const anchors = Object.keys(record.derivationStages[stage].relations[relationIndex].anchors);
      assert(anchors.length > 0 && panel.supportLines.length >= anchors.length, 'the panel still lists the claim\'s own anchors');
    }
  }
});

test('a later claim that is the only one naming its movement still owns it', () => {
  const record = structuredClone(load('movement/clause-context.json', '/cases/0'));
  // Without the raising claim, A-trace licensing (now relation 2) is the stage's only claim of this movement.
  record.derivationStages[1].relations.splice(0, 1);
  const replay = prepare(record);
  const [path] = trajectories(replay, 1, 'miaTrace', 'miaNP');
  assert(path);
  assert.deepEqual(sameStageOwners(path, 1), [2]);
});

test('a restatement in a later stage still shares the earlier stage\'s arrow', () => {
  const record = load('movement/restated-chains.json', '/1');
  const replay = prepare(record);
  const [path] = replay.relationRenderPlan.frames.at(-1).items.filter(item => item.kind === 'trajectory'
    && item.sourceNodeId === record.source && item.targetNodeId === record.target);
  assert.deepEqual(planItemRelationRefs(path).map(ref => ref.stageIndex), [4, 5]);
});

describe('Listed traces', () => {
  // GPT-6.1 Sol (Codex qualification batch sol-120-20261026, n4-24) moved a relative
  // operator a second time and named both its traces in one list field
  // (`traces: [riptrace, rsubtrace]`), under an open field name. Structure proves the
  // hop (the operator keeps its id; its new trace holds its old slot; the older trace
  // is unchanged), but wording drew only a coindex over the chain's occurrences, and a
  // claim that drew anything kept that drawing: the hop had no path, and the merge of
  // the landing's parent stood as an empty step before the operator jumped in.
  const leaf = (id, label, word, extra = {}) => ({ id, label, children: [], ...(word === null ? { silent: true } : { word }), ...extra });
  const node = (id, label, children, extra = {}) => ({ id, label, children, ...extra });
  const operator = () => node('op', 'DP', [leaf('who', 'D', 'who')], { lineageId: 'operator' });
  const trace = id => leaf(id, 'DP', null, { lineageId: 'operator' });
  const clause = (specifier, lower) => node('tp', 'TP', [...specifier ? [specifier] : [], node('tbar', "T'", [leaf('t', 'T', null),
    node('vp', 'VP', [lower, node('vbar', "V'", [leaf('v', 'V', 'left')])])])]);
  const cp = (specifier, tp) => node('cp', 'CP', [...specifier ? [specifier] : [], node('cbar', "C'", [leaf('c', 'C', null), tp])]);
  const stages = [
    { statement: 'Build the clause with the operator in its base position.', stageRecord: 'Base position.',
      relations: [{ relation: 'theta-assignment', anchors: { predicate: 'v', argument: 'op' } }],
      workspaceForest: [cp(null, clause(null, operator()))] },
    { statement: 'Move the operator to Spec-TP.', stageRecord: 'First hop.',
      relations: [{ relation: 'operator-chain', anchors: { operator: 'op', trace: 'lowTrace' } }],
      workspaceForest: [cp(null, clause(operator(), trace('lowTrace')))] },
    { statement: 'Move the operator on to Spec-CP.', stageRecord: 'Second hop.',
      relations: [{ relation: 'operator-chain', anchors: { operator: 'op', traces: ['highTrace', 'lowTrace'] } }],
      workspaceForest: [cp(operator(), clause(trace('highTrace'), trace('lowTrace')))] }
  ];
  const record = { sentence: 'who left', derivationStages: stages };

  test('a claim listing its new and its older trace draws the stage\'s hop at its own moment', () => {
    const replay = prepareReplay({ ...structuredClone(record), includePlayback: true }), steps = replay.playbackSteps;
    const items = replay.relationRenderPlan.frames[2].items.filter(item => item.relationRef.stageIndex === 2);
    assert.deepEqual(items.filter(item => item.kind === 'trajectory').map(item => [item.sourceNodeId, item.targetNodeId]), [['highTrace', 'op']],
      'the second hop draws its path');
    // The coindex and its forest light keep the whole chain, and no field is left to a neutral mark.
    assert.deepEqual(items.filter(item => item.kind === 'coindex').map(item => [item.familyId, item.tier2OutputPieces, item.nodeIds]),
      [['identity.occurrences', ['Coindex', 'Forest light'], ['op', 'highTrace', 'lowTrace']]]);
    assert.deepEqual(items.filter(item => item.kind === 'fallback'), [], 'no neutral leftover');
    const moment = steps.findIndex(step => step.replayKind === 'relation' && step.replayRelationIdentity?.stageIndex === 2);
    assert.equal(frameStructure(steps[moment - 1]).parent.get('op'), 'tp', 'the operator keeps its preceding place until its moment');
    assert.equal(frameStructure(steps[moment]).parent.get('op'), 'cp', 'the operator lands at its moment');
    assert(steps.slice(0, moment).every(step => !step.replayVisibleNodeIds.includes('highTrace')), 'the new trace waits for its moment');
    assert.deepEqual([...checkRelationMoments(replay, record), ...checkStepSemantics(replay, record), ...checkMarkPersistence(replay, record),
      ...checkMovementUnrendered(replay, record)], []);
  });

  // Claude Opus 5.5 (opus-parts batch: n3-15, n3-30, n3-56, n4-01, n4-03) named each hop
  // `movement-chain` with open fields {head: landing, tail: trace}. Wording proves no
  // movement from them and refuses none; it drew a coindex, which kept the hop's path off.
  test('a chain claim naming only the hop under open fields draws the path beside its coindex', () => {
    const headTail = structuredClone(record);
    headTail.derivationStages[1].relations = [{ relation: 'movement-chain', anchors: { head: 'op', tail: 'lowTrace' } }];
    headTail.derivationStages[2].relations = [{ relation: 'movement-chain', anchors: { head: 'op', tail: 'highTrace' } }];
    const replay = prepareReplay({ ...structuredClone(headTail), includePlayback: true });
    for (const [stage, lower] of [[1, 'lowTrace'], [2, 'highTrace']]) {
      const items = replay.relationRenderPlan.frames[stage].items.filter(item => item.relationRef.stageIndex === stage);
      assert.deepEqual(items.filter(item => item.kind === 'trajectory').map(item => [item.sourceNodeId, item.targetNodeId]), [[lower, 'op']]);
      assert.deepEqual(items.filter(item => item.kind === 'coindex').map(item => item.nodeIds), [['op', lower]]);
      assert.deepEqual(items.filter(item => item.kind === 'fallback' && Object.keys(item.relationRef.anchors).length), [], 'no field is left to a neutral mark');
    }
    assert.deepEqual([...checkRelationMoments(replay, headTail), ...checkStepSemantics(replay, headTail), ...checkMarkPersistence(replay, headTail),
      ...checkMovementUnrendered(replay, headTail)], []);
  });
});

const saved = JSON.parse(readFileSync(new URL('../fixtures/movement/restated-chains.json', import.meta.url)));
// The authored claims naming each record's movement: [stageIndex, relationIndex], movement first.
const claims = {
  'raising-control-xbar-sol': [[3, 7], [3, 11]],
  'english-negation-minimalism-sol': [[4, 5], [5, 5]],
  'english-negation-minimalism-astra': [[3, 0], [4, 1]],
  'english-passive-minimalism-astra': [[4, 1], [4, 3]]
};
for (const record of saved) test(`${record.name}: a later stage's chain description shares the movement's one curve; one of the same stage draws none`, () => {
  const before = structuredClone(record);
  const replay = prepareReplay({ ...record, includePlayback: true });
  const paths = replay.relationRenderPlan.frames.at(-1).items.filter(item => item.kind === 'trajectory'
    && item.sourceNodeId === record.source && item.targetNodeId === record.target);
  assert.equal(paths.length, 1);
  const [[movementStage, movementRelation], [laterStage, laterRelation]] = claims[record.name];
  const owners = planItemRelationRefs(paths[0]).map(ref => [ref.stageIndex, ref.relationIndex]);
  assert.deepEqual(owners, laterStage === movementStage ? [[movementStage, movementRelation]] : claims[record.name]);
  claims[record.name].forEach(([stageIndex, relationIndex]) => {
    assert(replay.playbackSteps.some(step => step.replayRelationIdentity?.stageIndex === stageIndex
      && step.replayRelationIdentity?.relationIndex === relationIndex), 'both authored claims retain a Replay moment');
  });
  const movementFrame = replay.relationRenderPlan.frames[movementStage];
  const path = movementFrame.items.find(item => item.kind === 'trajectory' && item.sourceNodeId === record.source && item.targetNodeId === record.target);
  assert(isPlanItemRevealed(path, movementStage, new Set([movementRelation])));
  if (laterStage === movementStage)
    assert(!movementFrame.items.some(item => item.kind === 'trajectory' && planItemRelationRefs(item)
      .some(ref => ref.stageIndex === laterStage && ref.relationIndex === laterRelation)), 'the same stage\'s later claim draws no second arrow');
  replay.relationRenderPlan.frames.forEach((frame, i) => frame.items.forEach(item =>
    planItemRelationRefs(item).forEach(ref => assert(ref.stageIndex <= i, 'no later owner leaks into an earlier stage'))));
  assert.deepEqual(record, before);
});

describe('Movement source ownership', () => {
  const records = JSON.parse(readFileSync(new URL('../fixtures/movement/source-occurrence-ownership.json', import.meta.url)));
  const nodes = forest => forest.flatMap(node => [node, ...nodes(node.children ?? [])]);
  const node = (forest, id) => nodes(forest).find(candidate => candidate.id === id);
  const cases = [
    { id: 'sol-danish-active/0', stageIndex: 3, source: 'a1_i', target: 'a1_ic', witness: 'a1_i', kind: 'head', host: 'a1_cbar' },
    { id: 'astra-danish-impersonal/0', stageIndex: 2, source: 'subjectLow', target: 'subjectHigh', witness: 'subjectTrace', kind: 'phrasal' },
    { id: 'astra-danish-impersonal/2', stageIndex: 2, source: 'locLow', target: 'locHigh', witness: 'locTrace', kind: 'phrasal' }
  ];
  const inputFor = c => structuredClone(records.find(record => record.id === c.id));
  const recover = (record, c) => recoverMovementEvidence(record.derivationStages[c.stageIndex].relations[0],
    record.derivationStages[c.stageIndex].workspaceForest, record.derivationStages[c.stageIndex - 1].workspaceForest);

  for (const c of cases) test(`${c.id}: movement owns its root occurrence and retains a separate authored witness`, () => {
    const record = inputFor(c), original = structuredClone(record);
    const movement = recover(record, c).movement;
    assert.ok(movement);
    assert.equal(movement.priorSourceNodeId, c.source);
    assert.equal(movement.sourceNodeId, c.source);
    assert.equal(movement.targetNodeId, c.target);
    assert.equal(movement.witnessNodeId, c.witness);
    assert.equal(movement.trajectoryKind, c.kind);
    assert.equal(movement.transition, true);
    const steps = prepareReplay({ ...record, includePlayback: true }).playbackSteps;
    const index = steps.findIndex(step => step.replayRelationIdentity?.stageIndex === c.stageIndex
      && step.replayRelationIdentity.relationIndex === 0);
    assert.ok(index > 0);
    const before = steps[index - 1], moment = steps[index];
    const priorRoot = node(record.derivationStages[c.stageIndex - 1].workspaceForest, c.source);
    for (const member of nodes([priorRoot])) {
      assert.ok(before.replayVisibleNodeIds.includes(member.id), `preceding source member ${member.id}`);
      const shown = node([before.replayCanvasData], member.id);
      assert.equal(shown.word, member.word);
      assert.equal(shown.silent, member.silent);
    }
    const landing = node(record.derivationStages[c.stageIndex].workspaceForest, c.target);
    for (const member of nodes([landing])) {
      assert.ok(!before.replayVisibleNodeIds.includes(member.id), `landing waits: ${member.id}`);
      assert.ok(moment.replayVisibleNodeIds.includes(member.id), `complete landing: ${member.id}`);
    }
    assert.ok(moment.replayVisibleNodeIds.includes(c.witness));
    if (c.witness !== c.source) assert.ok(!before.replayVisibleNodeIds.includes(c.witness));
    if (c.host) {
      assert.ok(!before.replayVisibleNodeIds.includes(c.host));
      assert.ok(moment.replayVisibleNodeIds.includes(c.host), 'smallest attachment parent appears with movement');
      assert.ok(!moment.replayVisibleNodeIds.includes('a1_npsc'), 'the independent later subject movement waits');
    }
    assert.equal(moment.replayRelationLinks.filter(link => link.authoredRelationKey === `${c.stageIndex}:0`
      && link.renderFamily === 'trajectory' && link.sourceNodeId === c.source && link.targetNodeId === c.target).length, 1);
    assert.deepEqual(record, original);
  });

  for (const c of cases) test(`${c.id}: source ownership is independent of names, spelling, field order, and pronunciation`, () => {
    const record = inputFor(c), id = value => `opaque-${value}`;
    for (const stage of record.derivationStages) {
      for (const n of nodes(stage.workspaceForest)) {
        n.id = id(n.id);
        if (n.lineageId) n.lineageId = id(n.lineageId);
        if (n.word) n.word = `word-${n.word.length}`;
      }
      for (const relation of stage.relations) {
        relation.relation = 'An authored dependency';
        for (const field of ['anchors', 'priorAnchors']) if (relation[field]) {
          relation[field] = Object.fromEntries(Object.entries(relation[field]).reverse()
            .map(([role, ids]) => [role, Array.isArray(ids) ? ids.map(id) : id(ids)]));
        }
      }
    }
    node(record.derivationStages[c.stageIndex].workspaceForest, id(c.source)).silent = false;
    const movement = recover(record, c).movement;
    assert.equal(movement?.priorSourceNodeId, id(c.source));
    assert.equal(movement?.sourceNodeId, id(c.source));
    assert.equal(movement?.targetNodeId, id(c.target));
    assert.equal(movement?.witnessNodeId, id(c.witness));
  });

  for (const c of cases.filter(c => c.source !== c.witness)) {
    test(`${c.id}: a lower root and its contained trace describe one movement witness`, () => {
      const record = inputFor(c), relation = record.derivationStages[c.stageIndex].relations[0];
      relation.anchors.lowerWitness = c.source;
      const original = structuredClone(record);
      const movement = recover(record, c).movement;
      assert.equal(movement?.sourceNodeId, c.source);
      assert.equal(movement?.targetNodeId, c.target);
      assert.equal(movement?.witnessNodeId, c.witness);
      const steps = prepareReplay({ ...record, includePlayback: true }).playbackSteps;
      const index = steps.findIndex(step => step.replayRelationIdentity?.stageIndex === c.stageIndex
        && step.replayRelationIdentity.relationIndex === 0);
      assert.ok(index > 0);
      assert.ok(!steps[index - 1].replayVisibleNodeIds.includes(c.target));
      assert.ok(steps[index].replayVisibleNodeIds.includes(c.target));
      assert.equal(steps[index].replayRelationLinks.filter(link => link.renderFamily === 'trajectory'
        && link.authoredRelationKey === `${c.stageIndex}:0`).length, 1);
      assert.deepEqual(record, original);
    });

    test(`${c.id}: distinct nested-witness branches and multi-occurrence fields remain unresolved`, () => {
      for (const listField of [false, true]) {
        const record = inputFor(c), stage = record.derivationStages[c.stageIndex];
        const source = node(stage.workspaceForest, c.source), relation = stage.relations[0];
        if (listField) relation.anchors.lowerWitness = [c.source, c.witness];
        else {
          source.children.push({ id: 'other-witness', label: 't', silent: true });
          relation.anchors.lowerWitness = c.source;
          relation.anchors.departureWitness = 'other-witness';
        }
        assert.equal(recover(record, c).movement, undefined);
      }
    });
  }

  test('a contained head that actually leaves its complex remains the moving unit', () => {
    const member = { id: 'member', label: 'V', lineageId: 'verb', word: 'word' };
    const host = { id: 'host', label: 'I', silent: true };
    const complex = { id: 'complex', label: 'I', lineageId: 'inflection', children: [member, host] };
    const prior = [{ id: 'root', label: 'IP', children: [complex] }];
    const current = [{ id: 'root', label: 'IP', children: [
      { ...complex, children: [{ id: 'trace', label: 'V', lineageId: 'verb', silent: true }, host] },
      { id: 'receiving', label: 'C', children: [
        { ...member, id: 'landing' }, { id: 'c', label: 'C', silent: true }
      ] }
    ] }];
    const relation = { relation: 'An authored dependency',
      anchors: { movedHead: 'landing', trace: 'trace', landingHead: 'receiving' },
      priorAnchors: { source: 'member', sourceComplex: 'complex' } };
    const movement = recoverMovementEvidence(relation, current, prior).movement;
    assert.equal(movement?.priorSourceNodeId, 'member');
    assert.equal(movement?.sourceNodeId, 'trace');
    assert.equal(movement?.targetNodeId, 'landing');
    assert.deepEqual(movement?.priorContextKeys, ['sourceComplex']);
  });

  for (const c of cases) test(`${c.id}: incomplete or competing root evidence remains unresolved`, () => {
    const mutations = {
      'missing root lineage': ({ source }) => { delete source.lineageId; },
      'different landing lineage': ({ target }) => { target.lineageId = 'unrelated'; },
      'duplicate lower occurrence': ({ stage, source }) => { stage.workspaceForest.push(structuredClone(source)); },
      'duplicate prior occurrence': ({ previous, before }) => { previous.workspaceForest.push(structuredClone(before)); },
      'lower occurrence in a different structural slot': ({ stage, source }) => {
        const parent = nodes(stage.workspaceForest).find(n => n.children?.includes(source));
        parent.children = parent.children.filter(n => n !== source);
        stage.workspaceForest.push(source);
      },
      'independent asserted current source': ({ stage, relation }) => {
        stage.workspaceForest.push({ id: 'other-source', label: 'XP', lineageId: 'other' });
        relation.anchors.source = 'other-source';
      },
      'independent asserted prior source': ({ previous, relation }) => {
        previous.workspaceForest.push({ id: 'other-prior-source', label: 'XP', lineageId: 'other' });
        relation.priorAnchors.source = 'other-prior-source';
      },
      'competing anchored landing': ({ stage, relation, target }) => {
        const other = { ...target, id: 'other-landing', children: undefined };
        stage.workspaceForest.push({ id: 'other-landing-parent', label: 'XP', children: [other] });
        relation.anchors.movedOccurrence = 'other-landing';
      },
      'witness outside its source root': ({ stage, relation }) => {
        stage.workspaceForest.push({ id: 'other-trace', label: 'trace', silent: true });
        for (const key of Object.keys(relation.anchors)) if (/trace/i.test(key) && !/lowerVerb/.test(key)) {
          relation.anchors[key] = 'other-trace';
        }
      }
    };
    for (const [name, mutate] of Object.entries(mutations)) {
      const record = inputFor(c), stage = record.derivationStages[c.stageIndex];
      const previous = record.derivationStages[c.stageIndex - 1];
      mutate({ stage, previous, relation: stage.relations[0], source: node(stage.workspaceForest, c.source),
        target: node(stage.workspaceForest, c.target), before: node(previous.workspaceForest, c.source) });
      assert.equal(recover(record, c).movement, undefined, name);
    }
  });

  test('whole-head ownership requires the named member at the same landing path and lineage', () => {
    const c = cases[0];
    for (const mutate of [
      landing => { landing.children.reverse(); },
      landing => { delete landing.children[0].lineageId; },
      landing => { landing.children[0].lineageId = 'unrelated'; },
      landing => { landing.children[0].label = 'VP'; }
    ]) {
      const record = inputFor(c);
      mutate(node(record.derivationStages[c.stageIndex].workspaceForest, c.target));
      assert.equal(recover(record, c).movement, undefined);
    }
  });

  const branch = (id, children) => ({ id, label: id, children }), part = id => branch(id, [{ id: id + 'Word', label: id, word: id }]);
  function example(direction, variant = 'valid') {
      const a = () => part('a'), b = () => part('b'), forest = () => branch('workspace', [a(), b()]);
      const joined = () => branch('phrase', [a(), b()]);
      const host = joined();
      if (variant === 'hidden-ancestry')
          host.children[1] = branch('hidden', [b()]);
      const wrapper = branch('wrapper', [part('aHigh'), host]);
      const next = variant === 'unrelated' ? branch('workspace', [branch('wrapper', [joined()]), branch('otherWrapper', [part('aHigh')])]) : wrapper;
      const end = branch('outer', [part('bHigh'), branch('wrapper', [part('aHigh'), joined()])]);
      const canvases = [a(), forest(), forest(), joined(), next, end];
      const base = new Map();
      const link = { authoredRelationKey: variant === 'stale' ? '1:0' : '2:0', renderFamily: variant === 'nontrajectory' ? 'authored-anchor-link' : 'trajectory', priorSourceNodeId: variant === 'missing-source' ? 'missing' : 'a', witnessNodeId: variant === 'missing-witness' ? 'missing' : variant === 'same-landing' ? 'aHigh' : 'a', targetNodeId: variant === 'missing-landing' ? 'missing' : 'aHigh' };
      const scenes = canvases.map((canvas, index) => {
          const hierarchy = d3.hierarchy(canvas);
          applyVizIds(hierarchy);
          const visible = new Set(hierarchy.descendants().map(getNodeId).filter(id => id !== 'workspace' && id !== 'hidden'));
          const positions = new Map(hierarchy.descendants().map(n => { const id = getNodeId(n); const x = id === 'a' || id === 'aWord' ? (index < 2 ? 0 : 500) : id === 'b' || id === 'bWord' ? (index < 2 ? 500 : 1000) : id.startsWith('aHigh') ? 0 : id.startsWith('bHigh') ? -500 : 750; const y = id.endsWith('Word') ? 300 : ['a', 'b', 'aHigh', 'bHigh'].includes(id) ? 100 : -150; return [id, { x, y }]; }));
          base.set(canvas, positions);
          const nodes = new Map(hierarchy.descendants().filter(n => visible.has(getNodeId(n))).map(n => [getNodeId(n), Object.assign(n, { ...positions.get(getNodeId(n)), x: direction === 'rtl' ? 3000 - positions.get(getNodeId(n)).x : positions.get(getNodeId(n)).x })]));
          const step = index === 3 ? { replayKind: 'micro', operation: 'ExternalMerge', targetNodeId: 'phrase' } : index === 4 ? { replayKind: 'relation', operation: 'InternalMerge', replayRelationIdentity: { stageIndex: 2, relationIndex: 0 }, replayRelationLinks: [link] } : index === 5 ? { replayKind: 'relation', operation: 'InternalMerge', replayRelationIdentity: { stageIndex: 3, relationIndex: 0 }, replayRelationLinks: [{ authoredRelationKey: '3:0', renderFamily: 'trajectory', priorSourceNodeId: 'b', witnessNodeId: 'b', targetNodeId: 'bHigh' }] } : { replayKind: 'micro', operation: index ? 'LexicalSelect' : 'Project', targetNodeId: index ? 'b' : 'a' };
          return { canvas, nodes, coordinates: positions, size: [3000, 1000], step };
      });
      const cache = new Map(), created = [];
      const render = (scene, positions) => { let perScene = cache.get(scene); if (!perScene)
          cache.set(scene, perScene = new Map()); if (perScene.has(positions))
          return perScene.get(positions); const h = d3.hierarchy(scene.canvas); applyVizIds(h); const ns = h.descendants().filter(n => scene.nodes.has(getNodeId(n))).map(n => Object.assign(n, { ...positions.get(getNodeId(n)), x: direction === 'rtl' ? 3000 - positions.get(getNodeId(n)).x : positions.get(getNodeId(n)).x })); perScene.set(positions, ns); created.push([ns, ns.map(n => [getNodeId(n), n.x, n.y])]); return ns; };
      const output = reserveCompleteComponentLifetime(scenes, base, direction, 2, 'a', render, { throughRelations: true, carryUntilMovement: true });
      for (const [nodes, points] of created)
          assert.deepEqual(nodes.map(n => [getNodeId(n), n.x, n.y]), points, 'cache remains immutable');
      const delta = index => output.get(canvases[index]).get('b').x - base.get(canvases[index]).get('b').x;
      delta.relative = index => { let root = scenes[index].nodes.get('b'); while (root.parent && scenes[index].nodes.has(getNodeId(root.parent)))
          root = root.parent; const rootId = getNodeId(root), after = output.get(canvases[index]), before = base.get(canvases[index]); return (after.get('b').x - after.get(rootId).x) - (before.get('b').x - before.get(rootId).x); };
      return delta;
  }
  for (const direction of ['ltr', 'rtl']) {
      test(`${direction}: exact owned wrapper carries the selected source until its own movement`, () => { const delta = example(direction); assert(Math.abs(delta(1)) > 1); assert.equal(delta(3), delta(1), 'its ordinary merge keeps its slot'); assert.equal(delta(4), delta(3), 'an exact other movement adds only a containing wrapper'); assert.equal(delta(5), 0, 'its own movement ends clearance even if the unchanged lower copy remains pronounced'); });
      for (const variant of ['unrelated', 'stale', 'nontrajectory', 'missing-source', 'missing-witness', 'missing-landing', 'same-landing', 'hidden-ancestry'])
          test(`${direction}: ${variant} cannot extend source ownership`, () => { const delta = example(direction, variant); assert(Math.abs(delta(3)) > 1, 'the selected source was cleared through its valid join'); assert.equal(delta.relative(4), 0, 'the unproven owner change stops source clearance; rigid component placement is independent'); });
  }

  // Sol n4-34 (Irish, sol-final 2026-10-27, stage 2) raises three verbs to I in
  // one claim whose source, landing and target are parallel lists. Both landing
  // and target can name a landing, so each source must find its own items.
  const leaf = (id, label, word, extra = {}) => ({ id, label, ...(word ? { word } : { silent: true }), children: [], ...extra });
  const ip = (n, verb, raised, inner) => ({ id: `IP${n}`, label: 'IP', children: [
    raised
      ? { id: `i${n}`, label: 'I', children: [leaf(`m${n}`, 'V', verb, { lineageId: `V${n}` }), leaf(`tense${n}`, 'I')] }
      : leaf(`i${n}`, 'I'),
    { id: `VP${n}`, label: 'VP', children: [raised ? leaf(`v${n}`, 'V', undefined, { lineageId: `V${n}` }) : leaf(`v${n}`, 'V', verb, { lineageId: `V${n}` }),
      ...(inner ? [inner] : [])] }] });
  const tree = raised => ip(0, 'said', raised, { id: 'CP1', label: 'CP', children: [leaf('c1', 'C', 'that'), ip(1, 'was', raised)] });
  const raising = { relation: 'V-to-I-head-movement', anchors: { source: ['v0', 'v1'], landing: ['m0', 'm1'], target: ['i0', 'i1'] } };
  const stage = (workspaceForest, relations = []) => ({ statement: 'State', stageRecord: 'Authored state.', relations, workspaceForest });
  const record = () => ({ sentence: 'said that was', derivationStages: [stage([tree(false)]), stage([tree(true)], [raising])] });

  test('a claim listing its landings under both landing and target moves each verb at its moment', () => {
    const authored = record(), replay = prepareReplay({ ...structuredClone(authored), includePlayback: true });
    const steps = replay.playbackSteps;
    const at = steps.findIndex(step => step.replayKind === 'relation' && step.replayRelationIdentity?.stageIndex === 1);
    assert.ok(at > 0);
    for (const id of ['m0', 'm1', 'tense0', 'tense1']) assert.equal(steps.findIndex(step => step.replayVisibleNodeIds?.includes(id)), at, `${id} appears at the moment`);
    assert.deepEqual(steps[at].movementDiagnostics ?? [], []);
    const paths = replay.relationRenderPlan.frames[1].items.filter(item => item.kind === 'trajectory' && item.relationRef.stageIndex === 1);
    assert.deepEqual(paths.map(item => `${item.sourceNodeId}->${item.targetNodeId}`).sort(), ['v0->m0', 'v1->m1']);
    const findings = [invariants.checkNoEarlyReveal(replay), invariants.checkMovementShownAsMovement(replay, authored),
      invariants.checkAttachAtMerge(replay), checkStepSemantics(replay, authored), checkMovementUnrendered(replay, authored)].flat();
    assert.deepEqual(findings, []);
  });

  test('the pairing comes from structure, not list order', () => {
    const shuffled = record();
    Object.assign(shuffled.derivationStages[1].relations[0].anchors, { landing: ['m1', 'm0'] });
    const replay = prepareReplay({ ...structuredClone(shuffled), includePlayback: true });
    const paths = replay.relationRenderPlan.frames[1].items.filter(item => item.kind === 'trajectory' && item.relationRef.stageIndex === 1);
    assert.deepEqual(paths.map(item => `${item.sourceNodeId}->${item.targetNodeId}`).sort(), ['v0->m0', 'v1->m1']);
  });
});
