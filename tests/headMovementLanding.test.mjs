import assert from 'node:assert/strict';
import fs, { readFileSync } from 'node:fs';
import test, { describe } from 'node:test';
import { compileRelationRenderPlan } from '../replay/relations/renderPlanCompiler.ts';
import { resolveDisplayedTrajectoryAttachments } from '../replay/relations/renderPlan.ts';
import { buildReplayPlayback } from '../replay/replaySnapshot.ts';
import { dispatchRelation } from '../replay/relationDispatch/relationDispatch.js';
import { productionRelationRegistry } from '../replay/relationDispatch/productionRegistry.js';
import * as d3 from 'd3';
import { paintedTextCollisions } from '../replay/treeTextCollision.ts';
import { auditVisualRecord, TEXT_METRICS, VIEWPORTS } from './helpers/visualFrames.mjs';
import { prepareReplay } from '../replay/prepareReplay.ts';
import { checkLandingAttached, checkWholeParent, frameStructure } from './helpers/replayInvariants.mjs';
import { recoverMovementEvidence } from '../replay/relations/movementEvidence.ts';
import { checkMovementUnrendered } from './helpers/replayContractWarnings.mjs';
import { readCategoryLabel } from '../replay/categoryLabel.ts';

const record = JSON.parse(fs.readFileSync(new URL('../fixtures/visual-relations/successive-head-movement.json', import.meta.url)));
const index = forest => {
  const nodes = new Map();
  const visit = n => { nodes.set(n.id, n); (n.children || []).forEach(visit); };
  forest.forEach(visit); return nodes;
};
const trajectory = (plan, frame, stage, relation) => plan.frames[frame].items.find(item =>
  item.kind === 'trajectory' && item.relationRef.stageIndex === stage && item.relationRef.relationIndex === relation);

for (const renamed of [false, true]) {
  test(`successive head movement preserves each landing position${renamed ? ' with renamed IDs and open relation names' : ''}`, () => {
    const input = structuredClone(record);
    const id = x => renamed ? `different-${x}` : x;
    if (renamed) for (const s of input.derivationStages) {
      for (const n of index(s.workspaceForest).values()) {
        n.id = id(n.id);
        if (n.lineageId) n.lineageId = id(n.lineageId);
      }
      for (const r of s.relations) {
        r.relation = 'Authored dependency';
        for (const field of ['anchors', 'priorAnchors']) for (const [key, value] of Object.entries(r[field] || {}))
          r[field][key] = Array.isArray(value) ? value.map(id) : id(value);
      }
    }
    const original = JSON.stringify(input);
    const plan = compileRelationRenderPlan(input.derivationStages);
    const at = (item, frame, played) => resolveDisplayedTrajectoryAttachments(item,
      nodeId => index(input.derivationStages[frame].workspaceForest).get(nodeId),
      { stageIndex: frame, playedRelationIndices: played });
    for (const [firstRelation, nextRelation, firstTarget, witness, finalTarget] of [
      [0, 0, 'vm', 'tim', 'ihm'], [1, 2, 'vl', 'til', 'ihl']
    ]) {
      const first = trajectory(plan, 1, 1, firstRelation);
      assert.equal(at(first, 1, null).targetNodeId, id(firstTarget));
      assert.equal(at(first, 1, null).targetAttachment, 'terminal');
      assert.equal(at(first, 1, null), first, 'the first movement instance keeps its original attachment unchanged');
      assert.deepEqual(first.headLandingSite.transfers, [], 'future witnesses cannot leak into an earlier stage');
      const carried = trajectory(plan, 2, 1, firstRelation);
      assert.equal(at(carried, 2, new Set()).targetNodeId, id(firstTarget), 'do not retarget before the movement moment, even if future nodes are measured');
      assert.equal(at(carried, 2, new Set([nextRelation])).targetNodeId, id(witness));
      const next = trajectory(plan, 2, 2, nextRelation);
      assert.equal(at(next, 2, null).targetNodeId, id(finalTarget));
      assert.equal(at(next, 2, null).targetAttachment, 'terminal');
      assert.equal(at(next, 2, null), next, 'the later movement keeps its original terminal attachment too');
      assert.equal(at(carried, 2, null).targetNodeId, id(witness), 'the completed stage retains the intermediate stop');
    }
    assert.equal(JSON.stringify(input), original);
  });
}

test('a head without a structurally established adjunction site keeps its exact authored endpoint', () => {
  const node = { id: 'word', label: 'V', word: 'word' };
  const item = { kind: 'trajectory', trajectoryKind: 'head', sourceNodeId: 'trace', targetNodeId: 'word', sourceAttachment: 'shell-bottom', targetAttachment: 'terminal' };
  assert.equal(resolveDisplayedTrajectoryAttachments(item, id => id === 'word' ? node : undefined), item);
});

test('the saved sequence introduces each lower witness at its own movement frame', () => {
  const steps = buildReplayPlayback({ sentence: record.sentence, analyses: [record] }).steps;
  for (const [relation, witness] of [[0, 'tim'], [2, 'til']]) {
    const moment = steps.findIndex(s => s.replayRelationIdentity?.stageIndex === 2 && s.replayRelationIdentity.relationIndex === relation);
    assert(moment > 0);
    assert(!steps[moment - 1].replayVisibleNodeIds.includes(witness));
    assert(steps[moment].replayVisibleNodeIds.includes(witness));
  }
});

test('persistent movement and Case keep exact intermediate positions across projected-head and subject movement', () => {
  const input = JSON.parse(fs.readFileSync(new URL('../fixtures/movement/projected-head-landing.json', import.meta.url)));
  const stages = input.analyses[0].derivationStages, original = structuredClone(stages);
  const plan = compileRelationRenderPlan(stages);
  const final = plan.frames[2].items;
  const first = final.find(item => item.kind === 'trajectory' && item.relationRef.stageIndex === 1 && item.relationRef.relationIndex === 4);
  const assignment = final.find(item => item.pathStyle === 'case-assignment' && item.relationRef.stageIndex === 1 && item.relationRef.relationIndex === 5);
  assert(first); assert(assignment);
  assert.equal(first.sourceNodeId, 'bookObjectTrace'); assert.equal(first.targetNodeId, 'bookSubjectTrace');
  assert.equal(assignment.fromNodeId, 'auxITrace'); assert.equal(assignment.toNodeId, 'bookSubjectTrace');
  const at = (item, played) => resolveDisplayedTrajectoryAttachments(item, id => index(stages[2].workspaceForest).get(id),
    { stageIndex: 2, playedRelationIndices: new Set(played) });
  assert.equal(at(first, []).targetNodeId, 'bookSubject');
  assert.equal(at(first, [4]).targetNodeId, 'bookSubject');
  assert.equal(at(first, [4, 5]).targetNodeId, 'bookSubjectTrace');
  assert.equal(at(assignment, []).fromNodeId, 'auxI');
  assert.equal(at(assignment, []).toNodeId, 'bookSubject');
  assert.equal(at(assignment, [4]).fromNodeId, 'auxITrace');
  assert.equal(at(assignment, [4]).toNodeId, 'bookSubject');
  assert.equal(at(assignment, [4, 5]).toNodeId, 'bookSubjectTrace');
  assert.equal(first.relationRef.anchors.landingOccurrence, 'bookSubject');
  assert.equal(plan.frames[1].items.find(item => item.kind === 'trajectory').occurrenceTransfers, undefined);
  assert(!plan.diagnostics.some(d => d.kind === 'anchor-vanished' && /bookSubject|auxI/.test(d.detail)));
  assert.deepEqual(stages, original);
  const steps = buildReplayPlayback(input).steps;
  for (const step of steps.filter(step => step.replayRelationIdentity?.stageIndex === 2)) {
    const played = new Set(Array.from({ length: step.replayRelationIdentity.relationIndex + 1 }, (_, i) => i));
    for (const item of [first, assignment]) {
      const displayed = resolveDisplayedTrajectoryAttachments(item, id => index(step.workspaceForest ?? []).get(id), { stageIndex: 2, playedRelationIndices: played });
      for (const key of item.kind === 'trajectory' ? ['sourceNodeId', 'targetNodeId'] : ['fromNodeId', 'toNodeId']) {
        assert(step.replayVisibleNodeIds.includes(displayed[key]), `${step.replayRelationIdentity.relationIndex}: ${key}=${displayed[key]}`);
      }
    }
  }
});

test('persistent marks do not transfer to a same-lineage substitute without a unique movement witness', () => {
  const input = JSON.parse(fs.readFileSync(new URL('../fixtures/movement/projected-head-landing.json', import.meta.url)));
  for (const mutate of [
    stages => { stages[2].relations.splice(5, 1); },
    stages => { stages[2].relations[5].priorAnchors.sourceOccurrence = 'unresolved'; }
  ]) {
    const stages = structuredClone(input.analyses[0].derivationStages); mutate(stages);
    const plan = compileRelationRenderPlan(stages);
    // The earlier arrow may stay only on its own anchors, until the movement that carries bookSubject away.
    for (const item of plan.frames[2].items.filter(item => item.kind === 'trajectory' && item.relationRef.stageIndex === 1)) {
      assert.equal(item.targetNodeId, 'bookSubject');
      assert.equal(item.occurrenceTransfers, undefined);
      assert.deepEqual([item.supersededAt?.stageIndex, item.supersededAt?.relation], [2, 'subject fronting']);
    }
    assert(plan.diagnostics.some(d => d.kind === 'anchor-vanished' && /bookSubject/.test(d.detail)));
  }
  // A restated movement is the same transition: the mark transfers once, at its first claim.
  const restated = structuredClone(input.analyses[0].derivationStages);
  restated[2].relations.push(structuredClone(restated[2].relations[5]));
  const earlier = compileRelationRenderPlan(restated).frames[2].items.filter(item => item.kind === 'trajectory' && item.relationRef.stageIndex === 1);
  assert.ok(earlier.length);
  for (const item of earlier) {
    assert.equal(item.targetNodeId, 'bookSubjectTrace');
    assert.deepEqual(item.occurrenceTransfers, [{ fromNodeId: 'bookSubject', toNodeId: 'bookSubjectTrace', stageIndex: 2, relationIndex: 5 }]);
  }
});

// French causative head movement as GPT-6.1 Sol authored it
// (sol-ambiguity-test-20261023/n3-39-fr-clitic-climbing): `fait` adjoins to
// silent T, and the exact registered name "head movement" calls that T head
// its `target`.
const causative = (id, extra = {}) => ({ id, label: 'Caus[faire]', lineageId: 'causative', word: 'faire', ...extra });
const vP = lower => ({ id: 'vP', label: 'v', children: [
  { id: 'v', label: 'v', silent: true },
  { id: 'CausP', label: 'Caus', children: [lower, { id: 'V', label: 'V[infinitive]', word: 'lire' }] }
] });
const stages = (relation, tense = 'T') => [{
  statement: 'T merges with the causative phrase.', stageRecord: 'T selects vP.', relations: [],
  workspaceForest: [{ id: 'TP', label: 'T', children: [{ id: tense, label: 'T[present]', silent: true }, vP(causative('faire'))] }]
}, {
  statement: 'The causative head moves to T.', stageRecord: 'faire adjoins to T.', relations: [relation],
  workspaceForest: [{ id: 'TP', label: 'T', children: [
    { id: 'TComplex', label: 'T', children: [causative('fait', { label: 'Caus[faire, finite]', word: 'fait' }), { id: tense, label: 'T[present]', silent: true }] },
    vP(causative('faire', { silent: true }))
  ] }]
}];
const headMovement = anchors => ({ relation: 'head movement', anchors, values: { pronunciation: 'upper occurrence only' } });
const dispatch = derivation => dispatchRelation({ registry: productionRelationRegistry, relation: derivation[1].relations[0],
  stageIndex: 1, relationIndex: 0, currentForest: derivation[1].workspaceForest, priorForest: derivation[0].workspaceForest });
const issues = result => [...(result.signatureIssues ?? []), ...(result.issues ?? [])];
const drawings = derivation => compileRelationRenderPlan(derivation).frames[1].items
  .filter(item => item.relationRef?.stageIndex === 1 && item.relationRef.relationIndex === 0)
  .map(item => item.kind === 'trajectory' ? `trajectory T${item.claimTier} ${item.sourceNodeId}->${item.targetNodeId}` : `${item.kind} T${item.claimTier}`);

test('a head-movement target the tree proves to be the landing host binds as that host, not a second landing', () => {
  const derivation = stages(headMovement({ landing: 'fait', source: 'faire', target: 'T' }));
  const original = JSON.stringify(derivation);
  const result = dispatch(derivation);
  assert.deepEqual(issues(result), []);
  assert.deepEqual(result.roleBindings.find(binding => binding.authoredRole === 'target'),
    { field: 'anchors', authoredRole: 'target', role: 'hostHead', concept: 'movement.host' });
  assert.deepEqual(drawings(derivation), ['trajectory T1 faire->fait']);
  assert.equal(JSON.stringify(derivation), original, 'the authored analysis is unchanged');
});

test('a head-movement target that is neither the landing host nor its complex still competes for the landing', () => {
  for (const target of ['TP', 'vP']) {
    const derivation = stages(headMovement({ landing: 'fait', source: 'faire', target }));
    assert.ok(issues(dispatch(derivation)).some(issue => issue.kind === 'conflicting-role-bindings'), target);
    assert.ok(!drawings(derivation).some(drawing => drawing.startsWith('trajectory T1')), target);
  }
});

test('a target that is the landing itself keeps its registered landing slot', () => {
  const derivation = stages(headMovement({ source: 'faire', target: 'fait' }));
  const result = dispatch(derivation);
  assert.deepEqual(issues(result), []);
  assert.equal(result.roleBindings.find(binding => binding.authoredRole === 'target').role, 'target');
  assert.deepEqual(drawings(derivation), ['trajectory T1 faire->fait']);
});

describe('Text beside the landing', () => {
  const record = JSON.parse(readFileSync(new URL('./data/applicativeHeadLandingRecord.json', import.meta.url)));

  // Opus's Xhosa applicative: stage 3 moves V phek into the Appl complex, whose
  // left daughter it becomes. The attachment plan kept the complex at the old
  // Appl head's place, beside the specifier NP abantwana. It checks ink only
  // between separate components, and the coherent solve that separates sister
  // contours ran only where a component reflows, so phek₁ landed on abantwana.
  test('a head landing beside a specifier keeps its word clear of the specifier word in every frame and the Canopy', () => {
    const { findings } = auditVisualRecord('applicative-head-landing', record, { viewports: VIEWPORTS });
    assert.deepEqual(findings.filter(finding => finding.rule === 'glyph-overlap')
      .map(finding => `${finding.frame}@${finding.viewport}: ${finding.detail}`), []);
    assert.deepEqual(findings.filter(finding => ['branch-geometry', 'parent-centring'].includes(finding.rule))
      .map(finding => `${finding.frame}@${finding.viewport}: ${finding.detail}`), []);
  });

  const word = (id, x, text, indices = []) => {
    const node = d3.hierarchy({ id, label: 'N', word: text, children: [] });
    Object.assign(node, { x, y: 0, __vizId: id });
    return { node, runs: [{ kind: 'terminal', text, indices }] };
  };
  const collisions = (...words) => paintedTextCollisions(words.map(item => item.node),
    new Map(words.map(item => [item.node.data.id, item.runs])), TEXT_METRICS.measureTreeLabel, TEXT_METRICS.measureCategoryText);

  test('paintedTextCollisions measures a word with its index run, as the painter draws it', () => {
    const plain = TEXT_METRICS.measureTreeLabel({ kind: 'terminal', text: 'phek', indices: [] }).cell.width;
    const indexed = TEXT_METRICS.measureTreeLabel({ kind: 'terminal', text: 'phek', indices: [{ text: '₁', mode: 'identity' }] }).cell.width;
    assert.ok(indexed > plain + 10, `the index run widens the word (${plain} → ${indexed})`);
    // Halfway between the plain and the indexed word's reach, only the index run meets the other word.
    const half = TEXT_METRICS.measureTreeLabel({ kind: 'terminal', text: 'el', indices: [] }).cell.width / 2, outline = 4;
    const gap = (plain + indexed) / 4 + half + outline;
    assert.deepEqual([...collisions(word('a', 0, 'phek'), word('b', gap, 'el'))], []);
    assert.deepEqual([...collisions(word('a', 0, 'phek', [{ text: '₁', mode: 'identity' }]), word('b', gap, 'el'))], ['a b']);
    // Two outlines that overlap each other, with each clear of the other's glyphs, are not an overlap.
    assert.deepEqual([...collisions(word('a', 0, 'phek'), word('b', plain / 2 + half + outline + 1, 'el'))], []);
    assert.deepEqual([...collisions(word('a', 0, 'phek'), word('b', plain / 2 + half + outline - 1, 'el'))], ['a b']);
  });
});

describe('Nested head adjunctions', () => {
  // Stage 2 adjoins three heads in turn to build one nested complex:
  // relativeComplexHead[relativeSubjectHead[relativeVerbHead[meetHigh relativeTHead] weHigh] himHigh].
  // Each adjunction's moment introduces its own segment; the outer segments wait
  // for the movements that fill them, and construction attaches the complex.
  const record = JSON.parse(fs.readFileSync(new URL('../fixtures/replay-regressions/nested-head-adjunctions.json', import.meta.url)));
  const replay = prepareReplay({ ...structuredClone(record), includePlayback: true });
  const steps = replay.playbackSteps;
  const momentOf = relationIndex => steps.findIndex(step => step.replayKind === 'relation'
    && step.replayRelationIdentity?.stageIndex === 1 && step.replayRelationIdentity.relationIndex === relationIndex);
  const SEGMENTS = ['relativeVerbHead', 'relativeSubjectHead', 'relativeComplexHead'];

  test('nested-head-adjunctions.json: each adjunction plays at its own moment with only its own segment', () => {
    const moments = [0, 1, 2].map(momentOf);
    assert(moments.every(index => index > 0) && moments[0] < moments[1] && moments[1] < moments[2], 'authored order');
    moments.forEach((index, relationIndex) => {
      const shown = frameStructure(steps[index]).displayed;
      SEGMENTS.forEach((segment, depth) => assert.equal(shown.has(segment), depth <= relationIndex,
        `${segment} at the moment of relation ${relationIndex + 1}`));
      const parent = frameStructure(steps[index]).parent;
      if (relationIndex) assert.equal(parent.get(SEGMENTS[relationIndex - 1]), SEGMENTS[relationIndex], 'the new segment wraps the complex');
    });
    assert.deepEqual(steps.flatMap(step => step.movementDiagnostics ?? []).filter(text => text.startsWith('RELATION_TIMING_CONFLICT')), []);
  });

  test('nested-head-adjunctions.json: every painted parent is whole and every landing is attached', () => {
    assert.deepEqual(checkWholeParent(replay), []);
    assert.deepEqual(checkLandingAttached(replay), []);
  });

  // A segment goes to a later movement only when that movement's own landing
  // path introduces it. Otherwise the earlier movement keeps it.
  const firstPainted = (prepared, id) => prepared.playbackSteps.findIndex(step => frameStructure(step).displayed.has(id));
  const momentIn = (prepared, stageIndex, relationIndex) => prepared.playbackSteps.findIndex(step => step.replayKind === 'relation'
    && step.replayRelationIdentity?.stageIndex === stageIndex && step.replayRelationIdentity.relationIndex === relationIndex);

  test('nested-head-adjunctions.json: a later landing no movement path introduces leaves the segment over it with the earlier movement', () => {
    // Variant: the object clitic claim keeps a registered head-movement name but
    // proves no movement (its source shares no lineage with himHigh), so its
    // landing path is empty. relativeComplexHead stays with the subject clitic's
    // moment instead of being built by construction before its own daughter.
    const variant = structuredClone(record);
    variant.derivationStages[1].relations[2] = { relation: 'head movement', anchors: { landing: 'himHigh', source: 'airportN' } };
    const prepared = prepareReplay({ ...variant, includePlayback: true });
    assert.equal(firstPainted(prepared, 'relativeComplexHead'), momentIn(prepared, 1, 1));
    assert.equal(firstPainted(prepared, 'relativeSubjectHead'), momentIn(prepared, 1, 1));
  });

  test('a later landing whose path is a landing wrapper keeps the wrapper, and the earlier head movement keeps its complex', () => {
    // Hand-built: stage 2 raises sees to T (complex tc) and then Mia to Spec-TP.
    // tp keeps its id, so the A-movement's path is its wrapper tbar. A wrapper
    // path needs the landing's parent to exist in the preceding stage, and an
    // earlier landing's path ends below any such parent, so this control can
    // only confirm that each movement keeps what it introduces.
    const leaf = (id, label, extra = {}) => ({ id, label, ...extra });
    const verbPhrase = (subject, verb) => ({ id: 'vp', label: 'v', children: [subject, { id: 'vbar', label: 'v', children: [
      leaf('v', 'v', { silent: true }), { id: 'bigvp', label: 'V', children: [verb, leaf('bo', 'D', { word: 'Bo' })] }] }] });
    const mia = leaf('mia', 'D', { word: 'Mia', lineageId: 'mia-chain' }), see = leaf('see', 'V', { word: 'sees', lineageId: 'see-chain' });
    const t = leaf('t', 'T', { silent: true });
    const wrapped = {
      sentence: 'Mia sees Bo',
      derivationStages: [
        { statement: 'Build the clause.', stageRecord: 'Merge the verb with its object, then v, the subject and T.', relations: [],
          workspaceForest: [{ id: 'tp', label: 'T', children: [t, verbPhrase(mia, see)] }] },
        { statement: 'Raise the verb to T and the subject to Spec-TP.', stageRecord: 'The verb adjoins to T; the subject moves above T-bar.',
          relations: [
            { relation: 'head movement', anchors: { landing: 'see', source: 'seeTrace' }, priorAnchors: { source: 'see' } },
            { relation: 'A-movement', anchors: { landing: 'mia', source: 'miaTrace' }, priorAnchors: { source: 'mia' } }],
          workspaceForest: [{ id: 'tp', label: 'T', children: [mia, { id: 'tbar', label: 'T', children: [
            { id: 'tc', label: 'T', children: [see, t] },
            verbPhrase(leaf('miaTrace', 'D', { word: 'Mia', silent: true, lineageId: 'mia-chain' }),
              leaf('seeTrace', 'V', { word: 'sees', silent: true, lineageId: 'see-chain' }))] }] }] }]
    };
    const prepared = prepareReplay({ ...structuredClone(wrapped), includePlayback: true });
    assert.equal(firstPainted(prepared, 'tc'), momentIn(prepared, 1, 0));
    assert.equal(firstPainted(prepared, 'tbar'), momentIn(prepared, 1, 1));
    assert.deepEqual([...checkWholeParent(prepared), ...checkLandingAttached(prepared)], []);
  });
});

describe('Movement landings labeled with words', () => {
  // Opus n3-03 (他把衣服洗干净了, claude-review-opus, 26 Oct 2026) labels every node
  // with its lexical item, as the prompt allows: 干净 adjoins to 洗, then 衣服
  // moves to the edge of the 洗 projection. Neither claim names its landing in a
  // known role, and the phrasal claim's target is the projection it merges with.
  const word = (id, text, lineageId, silent) => ({ id, label: text, word: text, ...(lineageId ? { lineageId } : {}), ...(silent ? { silent } : {}), children: [] });
  const smallClause = (silentGan, silentYifu) => ({ id: 'res1', label: '干净',
    children: [word('yifu', '衣服', 'L-yifu', silentYifu), word('gan', '干净', 'L-gan', silentGan)] });
  const complex = () => ({ id: 'xiCx', label: '洗', children: [word('xi', '洗'), word('gan2', '干净', 'L-gan')] });
  const stage = (workspaceForest, relations = []) => ({ statement: 'stage', stageRecord: 'stage', relations, workspaceForest });
  const headMovement = { relation: 'head-movement', anchors: { mover: 'gan2', source: 'gan', host: 'xi', complexHead: 'xiCx' } };
  const internalMerge = { relation: 'internal-merge', anchors: { mover: 'yifu2', source: 'yifu', target: 'vp1' } };
  const stages = () => [
    stage([smallClause(false, false)]),
    stage([{ id: 'vp1', label: '洗', children: [word('xi', '洗'), smallClause(false, false)] }]),
    stage([{ id: 'vp1', label: '洗', children: [complex(), smallClause(true, false)] }], [headMovement]),
    stage([{ id: 'vp2', label: '洗', children: [word('yifu2', '衣服', 'L-yifu'),
      { id: 'vp1', label: '洗', children: [complex(), smallClause(true, true)] }] }], [internalMerge])
  ];
  const recover = (index, relation, derivation = stages()) =>
    recoverMovementEvidence(relation, derivation[index].workspaceForest, derivation[index - 1].workspaceForest);

  test('a head adjoined among word labels is recovered from its anchored host and complex', () => {
    const { movement, failure } = recover(2, headMovement);
    assert.equal(failure, undefined);
    assert.deepEqual([movement?.sourceNodeId, movement?.targetNodeId, movement?.trajectoryKind], ['gan', 'gan2', 'head']);
    assert.deepEqual(movement.context.map(({ key, kind }) => `${key}:${kind}`), ['host:head-landing', 'complexHead:head-complex']);
  });

  test('a specifier among word labels is phrasal, and the projection it merges with names its site', () => {
    const { movement, failure } = recover(3, internalMerge);
    assert.equal(failure, undefined);
    assert.deepEqual([movement?.sourceNodeId, movement?.targetNodeId, movement?.trajectoryKind], ['yifu', 'yifu2', 'phrasal']);
    assert.deepEqual(movement.context, [{ key: 'target', nodeId: 'vp1', kind: 'site' }]);
  });

  test('a target that does not project the landing\'s parent is not its site', () => {
    // Neither the small clause nor the complex head is the landing's sister.
    for (const target of ['res1', 'xiCx']) {
      const { movement } = recover(3, { ...internalMerge, anchors: { ...internalMerge.anchors, target } });
      assert.notEqual(movement?.targetNodeId, 'yifu2', target);
    }
    const relabelled = stages();
    relabelled[3].workspaceForest[0].label = '把';
    assert.notEqual(recover(3, internalMerge, relabelled).movement?.targetNodeId, 'yifu2', 'a parent that repeats no daughter\'s label projects from neither');
  });

  test('both word-labelled movements draw their paths at their own moments', () => {
    const record = { sentence: '衣服洗干净', inputTokens: ['衣服', '洗', '干净'], derivationStages: stages() };
    const replay = prepareReplay({ ...structuredClone(record), includePlayback: true });
    assert.deepEqual(checkMovementUnrendered(replay, record), []);
    const paths = replay.relationRenderPlan.frames.flatMap(frame => frame.items).filter(item => item.kind === 'trajectory');
    for (const [stageIndex, sourceNodeId, targetNodeId] of [[2, 'gan', 'gan2'], [3, 'yifu', 'yifu2']]) {
      assert.ok(paths.some(item => item.relationRef.stageIndex === stageIndex && item.sourceNodeId === sourceNodeId
        && item.targetNodeId === targetNodeId), `stage ${stageIndex + 1} draws ${sourceNodeId} -> ${targetNodeId}`);
    }
  });

  // Prose labels are not category notation either: a landing beside a sister
  // that repeats its parent's label exactly ("T-projection" over "T-projection")
  // is a specifier (movement-id-ab pt-enclisis.astra.B, stage 6).
  test('a landing beside a sister repeating its parent\'s prose label is a specifier', () => {
    const lower = (silent) => ({ id: 'tenseComplement', label: 'T-projection', children: [{ id: 't', label: 'T', word: 'vou', children: [] },
      { id: 'vp', label: 'V-projection', children: [{ id: 'subjectBase', label: 'D[pro, 1sg]', lineageId: 'subject', ...(silent ? { silent } : {}), word: 'eu', children: [] },
        { id: 'v', label: 'V', word: 'cantar', children: [] }] }] });
    const relation = { relation: 'subject Internal Merge', anchors: { landingCopy: 'subjectAtT', sourceCopy: 'subjectBase', result: 'finiteClause' } };
    const current = [{ id: 'finiteClause', label: 'T-projection', children: [
      { id: 'subjectAtT', label: 'D[pro, 1sg]', lineageId: 'subject', word: 'eu', children: [] }, lower(true)] }];
    const { movement, failure } = recoverMovementEvidence(relation, current, [lower(false)]);
    assert.equal(failure, undefined);
    assert.deepEqual([movement?.sourceNodeId, movement?.targetNodeId, movement?.trajectoryKind], ['subjectBase', 'subjectAtT', 'phrasal']);
  });
});

const leaf = (id, label, extra = {}) => ({ id, label, children: [], ...extra });
const node = (id, label, children) => ({ id, label, children });
const find = (forest, id) => {
  for (const item of forest) {
    if (item.id === id) return item;
    const nested = find(item.children ?? [], id);
    if (nested) return nested;
  }
};
const recover = input => recoverMovementEvidence(input.relation, input.currentForest, input.priorForest);
const projection = (category = 'T', label = 'T[Aux, finite]') => {
  const source = leaf('low', 'Aux[finite]', { word: 'has', tokenIndex: 0, lineageId: 'finite' });
  const complement = node('domain', 'Aux', [source,
    node('predicate', 'V', [leaf('verb', 'V', { word: 'read', tokenIndex: 1 })])]);
  const lower = structuredClone(complement);
  Object.assign(find([lower], 'low'), { silent: true });
  delete find([lower], 'low').tokenIndex;
  return {
    priorForest: [complement],
    currentForest: [node('projection', category, [
      leaf('high', label, { word: 'has', tokenIndex: 0, lineageId: 'finite' }), lower
    ])],
    relation: { relation: 'An authored dependency', anchors: { lowerCopy: 'low', higherCopy: 'high' },
      priorAnchors: { source: 'low' } }
  };
};

test('nested trailing annotations preserve category recognition without rewriting labels', () => {
  for (const [label, category, kind] of [
    ['C[T[Aux], finite]', 'C', 'head'],
    ['X [feature[value[nested]]] [other]', 'X', 'head'],
    ['NP[agreement[plural]]', 'NP', 'phrase'],
    ['V′[selection[DP]]', 'V', 'bar']
  ]) {
    const shape = readCategoryLabel(label);
    assert.equal(shape?.category, category, label);
    assert.equal(shape?.kind, kind, label);
  }
  for (const label of ['C[T[Aux], finite', 'C[T[Aux], finite]]', 'C[[T]',
    'C[T[Aux]] prose', 'C[T[Aux]] D', 'C, D[T[Aux]]'])
    assert.equal(readCategoryLabel(label), undefined, label);
});

for (const [category, label] of [['T', 'T[Aux, finite]'], ['C[force]', 'C[T[Aux], finite]'],
  ['Z', 'Z[features[nested]]'], ['T', 'Aux+T[finite]'], ['T', 'T+Aux[finite]']]) test(`a lexical ${label} projects over its exact retained source domain`, () => {
  const input = projection(category, label), original = structuredClone(input);
  const movement = recover(input).movement;
  assert.equal(movement?.trajectoryKind, 'head');
  assert.equal(movement?.transition, true);
  assert.equal(movement?.sourceNodeId, 'low');
  assert.equal(movement?.targetNodeId, 'high');
  assert(!movement.context?.some(item => item.nodeId === 'domain'),
    'the clause complement does not become an adjoined head host');
  assert.deepEqual(input, original);
});

test('a moving lexical head may retain its ID while a new lower occurrence occupies its old slot', () => {
  const input = projection();
  find(input.currentForest, 'low').id = 'lower';
  find(input.currentForest, 'high').id = 'low';
  input.relation.anchors = { lowerCopy: 'lower', higherCopy: 'low' };
  const movement = recover(input).movement;
  assert.equal(movement?.trajectoryKind, 'head');
  assert.equal(movement?.priorSourceNodeId, 'low');
  assert.equal(movement?.sourceNodeId, 'lower');
  assert.equal(movement?.targetNodeId, 'low');
});

test('a first projected head copy need not predeclare lineage on its persistent source', () => {
  const input = projection(); delete find(input.priorForest, 'low').lineageId;
  const original = structuredClone(input), movement = recover(input).movement;
  assert.deepEqual([movement?.priorSourceNodeId, movement?.sourceNodeId, movement?.targetNodeId,
    movement?.trajectoryKind], ['low', 'low', 'high', 'head']);
  assert.deepEqual(input, original);
});

test('bare head projection requires a unique identity and the retained complement', () => {
  for (const [name, mutate] of [
    ['mismatched parent category', input => { input.currentForest[0].label = 'Q'; }],
    ['mismatched landing category', input => { find(input.currentForest, 'high').label = 'Q[finite]'; }],
    ['missing current lineage', input => { delete find(input.currentForest, 'high').lineageId; }],
    ['conflicting prior lineage', input => { find(input.priorForest, 'low').lineageId = 'other'; }],
    ['conflicting lineage', input => { find(input.currentForest, 'low').lineageId = 'other'; }],
    ['missing lower occurrence', input => { find(input.currentForest, 'domain').children.shift(); }],
    ['unrelated complement', input => { find(input.currentForest, 'domain').id = 'unrelated'; }],
    ['changed complement', input => { find(input.currentForest, 'verb').word = 'write'; }],
    ['changed lower position', input => { find(input.currentForest, 'domain').children.reverse(); }],
    ['duplicated landing', input => { input.currentForest.push(structuredClone(find(input.currentForest, 'high'))); }],
    ['duplicated parent', input => { input.currentForest.push(leaf('projection', 'T')); }],
    ['duplicated prior complement', input => { input.priorForest.push(leaf('domain', 'Aux')); }],
    ['branching bare moving object', input => {
      for (const [forest, id] of [[input.priorForest, 'low'], [input.currentForest, 'low'], [input.currentForest, 'high']]) {
        const moving = find(forest, id); delete moving.word;
        moving.children = [leaf(`${id}-member`, 'D', { word: 'some' })];
      }
    }]
  ]) {
    const input = projection(); mutate(input);
    const movement = recover(input).movement;
    if (name === 'branching bare moving object') assert.notEqual(movement?.trajectoryKind, 'head', name);
    else assert.equal(movement, undefined, name);
  }
});

// Bare Phrase Structure: the fused head v+V projects v over a VP that the same
// stage first joined with a locative adjunct, so that complement is new.
const assembledComplement = () => {
  const verb = leaf('verb', 'V', { word: 'saw', tokenIndex: 1, lineageId: 'verb' });
  const object = leaf('object', 'D', { word: 'Peter', tokenIndex: 2, lineageId: 'object' });
  const locative = node('locative', 'D', [leaf('det', 'D', { word: 'the', tokenIndex: 3 }), leaf('noun', 'N', { word: 'cinema', tokenIndex: 4 })]);
  const vp = node('vp', 'V', [verb, object]);
  const lowerVp = structuredClone(vp);
  Object.assign(find([lowerVp], 'verb'), { silent: true });
  delete find([lowerVp], 'verb').tokenIndex;
  return {
    priorForest: [vp, locative],
    currentForest: [node('vP', 'v', [leaf('subject', 'D', { word: 'Anna', tokenIndex: 0 }),
      node('vBar', 'v', [leaf('vHead', 'v+V', { word: 'saw', tokenIndex: 1, lineageId: 'verb' }),
        node('adjoined', 'V', [lowerVp, structuredClone(locative)])])])],
    relation: { relation: 'An authored dependency', anchors: { source: 'verb', landing: 'vHead' } }
  };
};

test('a fused head projecting over a complement assembled in its stage is a head landing', () => {
  const input = assembledComplement(), original = structuredClone(input);
  const movement = recover(input).movement;
  assert.deepEqual([movement?.trajectoryKind, movement?.sourceNodeId, movement?.targetNodeId], ['head', 'verb', 'vHead']);
  assert.deepEqual(input, original);
});

test('a one-word phrase landing in the same assembled shape stays phrasal', () => {
  const input = assembledComplement();
  const vBar = find(input.currentForest, 'vBar');
  vBar.children[0] = leaf('vHead', 'v', { silent: true });
  find(input.currentForest, 'vP').children[0] = leaf('raised', 'D', { word: 'Peter', tokenIndex: 2, lineageId: 'object' });
  Object.assign(find(input.currentForest, 'object'), { silent: true });
  delete find(input.currentForest, 'object').tokenIndex;
  find(input.currentForest, 'verb').word = 'saw'; delete find(input.currentForest, 'verb').silent;
  find(input.currentForest, 'verb').tokenIndex = 1;
  input.relation = { relation: 'An authored dependency', anchors: { source: 'object', landing: 'raised' } };
  const movement = recover(input).movement;
  assert.deepEqual([movement?.trajectoryKind, movement?.sourceNodeId, movement?.targetNodeId], ['phrasal', 'object', 'raised']);
});

// A second adjunct joins over the first: [V [V VP D] A], two new levels.
const twoLevelAssembly = input => {
  input.priorForest.push(leaf('late', 'A', { word: 'late', tokenIndex: 5 }));
  const vBar = find(input.currentForest, 'vBar');
  vBar.children[1] = node('outer', 'V', [vBar.children[1], leaf('late', 'A', { word: 'late', tokenIndex: 5 })]);
  return input;
};

test('an assembled complement may hold several new levels', () => {
  const movement = recover(twoLevelAssembly(assembledComplement())).movement;
  assert.deepEqual([movement?.trajectoryKind, movement?.sourceNodeId, movement?.targetNodeId], ['head', 'verb', 'vHead']);
});

test('an assembled complement joins only unchanged earlier roots under new branching nodes', () => {
  for (const [name, mutate] of [
    ['a part taken from inside another earlier tree', input => {
      input.priorForest[1] = node('scene', 'P', [input.priorForest[1], leaf('at', 'P', { word: 'at' })]);
    }],
    ['a new node claiming an earlier object\'s lineage', input => {
      const other = node('other', 'V', [leaf('rest', 'V', { word: 'rested' })]);
      other.lineageId = 'predicate';
      input.priorForest.push(other); input.currentForest.push(structuredClone(other));
      find(input.currentForest, 'adjoined').lineageId = 'predicate';
    }],
    ['a new leaf in the complement', input => {
      find(input.currentForest, 'adjoined').children.push(leaf('extra', 'A', { word: 'late' }));
    }],
    ['a changed earlier root', input => { find(input.currentForest, 'noun').word = 'theatre'; }],
    ['a duplicated nested new node', input => { twoLevelAssembly(input).currentForest.push(leaf('adjoined', 'V')); }]
  ]) {
    const input = assembledComplement(); mutate(input);
    assert.notEqual(recover(input).movement?.trajectoryKind, 'head', name);
  }
});

test('a branching bare phrase stays phrasal when it moves into a specifier', () => {
  const phrase = node('low', 'D', [leaf('name', 'N', { word: 'Mira', tokenIndex: 0 })]);
  phrase.lineageId = 'nominal';
  const priorForest = [node('domain', 'V', [phrase, leaf('predicate', 'V', { word: 'left', tokenIndex: 1 })])];
  const currentForest = [node('clause', 'T', [
    { ...structuredClone(phrase), id: 'high', children: [leaf('higher-name', 'N', { word: 'Mira', tokenIndex: 0 })] },
    node('inflection', 'T', [leaf('tense', 'T', { silent: true }),
      node('domain', 'V', [{ ...structuredClone(phrase), silent: true }, leaf('predicate', 'V', { word: 'left', tokenIndex: 1 })])])
  ])];
  const result = recoverMovementEvidence({ relation: 'An authored dependency',
    anchors: { lowerCopy: 'low', higherCopy: 'high' }, priorAnchors: { source: 'low' } }, currentForest, priorForest);
  assert.equal(result.movement?.trajectoryKind, 'phrasal');
});

test('Replay introduces the projected head, parent and trajectory atomically', () => {
  const input = projection('C[force]', 'C[T[Aux], finite]');
  const stages = [input.priorForest, input.currentForest].map((workspaceForest, index) => ({
    statement: 'Completed state', stageRecord: '', workspaceForest,
    relations: index ? [{ relation: 'Earlier observation', anchors: { participant: 'verb' } }, input.relation] : []
  }));
  const original = structuredClone(stages);
  const plan = compileRelationRenderPlan(stages);
  const path = plan.frames[1].items.find(item => item.kind === 'trajectory' && item.relationRef.relationIndex === 1);
  assert.equal(path?.trajectoryKind, 'head');
  assert.equal(path?.sourceNodeId, 'low');
  assert.equal(path?.targetNodeId, 'high');
  const { steps } = buildReplayPlayback({ sentence: 'has read', analyses: [{ derivationStages: stages }] });
  const moment = steps.findIndex(step => step.replayRelationIdentity?.stageIndex === 1
    && step.replayRelationIdentity.relationIndex === 1);
  assert(moment > 0);
  for (const step of steps.slice(0, moment)) {
    assert(!step.replayVisibleNodeIds.includes('high'));
    assert(!step.replayVisibleNodeIds.includes('projection'));
  }
  const before = steps[moment - 1], after = steps[moment];
  assert.notEqual(find([before.replayCanvasData], 'low')?.silent, true);
  assert.equal(find([after.replayCanvasData], 'low')?.silent, true);
  assert(after.replayVisibleNodeIds.includes('high'));
  assert(after.replayVisibleNodeIds.includes('projection'));
  assert(after.replayRelationLinks.some(link => link.renderFamily === 'trajectory'
    && link.sourceNodeId === 'low' && link.targetNodeId === 'high'));
  assert.equal(recoverMovementEvidence(input.relation, input.currentForest, input.currentForest).movement?.transition ?? false, false,
    'a restated state does not create another movement transition');
  assert.deepEqual(stages, original);
});

test('a head-sized phrase landing beside a projection of its own category assembled in its stage stays phrasal', () => {
  // [D it [D the [V saw it]]]: the new sister projects the landing's own
  // category, so the landing is its specifier, not a head over a complement.
  const object = leaf('low', 'D', { word: 'it', tokenIndex: 2, lineageId: 'object' });
  const vp = node('oldVP', 'V', [leaf('verb', 'V', { word: 'saw', tokenIndex: 1 }), object]);
  const det = leaf('oldD', 'D', { word: 'the', tokenIndex: 0 });
  const lowerVp = structuredClone(vp);
  Object.assign(find([lowerVp], 'low'), { silent: true });
  delete find([lowerVp], 'low').tokenIndex;
  const movement = recover({
    priorForest: [det, vp],
    currentForest: [node('top', 'D', [leaf('high', 'D', { word: 'it', tokenIndex: 2, lineageId: 'object' }),
      node('dBar', 'D', [structuredClone(det), lowerVp])])],
    relation: { relation: 'An authored dependency', anchors: { source: 'low', landing: 'high' } }
  }).movement;
  assert.deepEqual([movement?.trajectoryKind, movement?.sourceNodeId, movement?.targetNodeId], ['phrasal', 'low', 'high']);
});

test('an assembled complement refuses a non-branching new node', () => {
  for (const [name, mutate] of [
    ['a unary complement over one earlier tree', input => {
      const vBar = find(input.currentForest, 'vBar');
      const [lowerVp, locative] = vBar.children[1].children;
      vBar.children[1] = node('adjoined', 'V', [lowerVp]);
      input.currentForest.push(locative);
    }],
    ['a unary wrapper inside a branching assembly', input => {
      const adjoined = find(input.currentForest, 'adjoined');
      adjoined.children[0] = node('wrap', 'V', [adjoined.children[0]]);
    }]
  ]) {
    const input = assembledComplement(); mutate(input);
    assert.notEqual(recover(input).movement?.trajectoryKind, 'head', name);
  }
});
