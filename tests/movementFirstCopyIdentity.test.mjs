import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import { recoverMovementEvidence } from '../replay/relations/movementEvidence.ts';
import { dispatchRelationClaims } from '../replay/relations/tier2RelationDispatch.ts';
import { prepareReplay } from '../replay/prepareReplay.ts';
import { indexMovementOccurrences, sourceOccurrencePair } from '../replay/relations/movementSourceEvidence.ts';
import { resolveFallbackTreeTransitionOwnership } from '../replay/treeTransitions.ts';
import fs, { readFileSync } from 'node:fs';
import { checkMovementUnrendered } from './helpers/replayContractWarnings.mjs';
import { checkMovementShownAsMovement, checkExistingNotRemerged } from './helpers/replayInvariants.mjs';
import { carryReference, paintedShift } from '../replay/cameraCarry.ts';
import { adaptDerivationStagesForReplay } from '../replay/authoredFrames.ts';
import { getFrameRelations } from '../replay/frameRelations.ts';

const flatten = forest => forest.flatMap(node => [node, ...flatten(node.children ?? [])]);
const find = (forest, id) => flatten(forest).find(node => node.id === id);
const example = (kind = 'phrasal', pronouncedLower = false) => {
  const source = { id: 'source', label: kind === 'head' ? 'V⁰' : 'AdvP', word: 'before' };
  const priorForest = [{ id: 'base', label: 'VP', children: [source, { id: 'sister', label: 'NP' }] }];
  const lower = { ...source, lineageId: 'new-chain', ...(pronouncedLower ? {} : { silent: true }) };
  const landing = { ...source, id: 'landing', lineageId: 'new-chain', word: 'after' };
  const attachment = kind === 'head'
    ? { id: 'complex', label: 'T⁰', children: [landing, { id: 'host', label: 'T⁰' }] }
    : landing;
  return { priorForest, currentForest: [{ id: 'root', label: 'TP', children: [attachment,
    { ...structuredClone(priorForest[0]), children: [lower, { id: 'sister', label: 'NP' }] }] }],
    relation: { relation: 'An independently named association', anchors: { source: 'source', target: 'landing' },
      priorAnchors: { source: 'source' } }, stageIndex: 1, relationIndex: 0 };
};
const recover = input => recoverMovementEvidence(input.relation, input.currentForest, input.priorForest);
const pair = input => sourceOccurrencePair(indexMovementOccurrences(input.currentForest),
  indexMovementOccurrences(input.priorForest), 'source', Object.values(input.relation.anchors).flat());

for (const kind of ['head', 'phrasal']) for (const pronouncedLower of [false, true])
  test(`the first ${kind} copy can declare lineage with a ${pronouncedLower ? 'pronounced' : 'silent'} persistent lower occurrence`, () => {
    const input = example(kind, pronouncedLower), original = structuredClone(input);
    const movement = recover(input).movement;
    assert.deepEqual([movement?.priorSourceNodeId, movement?.sourceNodeId, movement?.targetNodeId,
      movement?.trajectoryKind, movement?.transition], ['source', 'source', 'landing', kind, true]);
    assert.ok(dispatchRelationClaims(input).facets.some(facet => facet.recipe.id === 'movement.path'));
    assert.deepEqual(input, original);
  });

test('a bare adjunct at a projected modal edge uses the same first-copy identity proof', () => {
  const input = example();
  for (const forest of [input.priorForest, input.currentForest]) find(forest, 'source').label = 'Adv';
  find(input.currentForest, 'landing').label = 'Adv';
  const modal = children => ({ id: 'modal', label: 'ModP', children: [{ id: 'modal-head', label: 'Mod' }, ...children] });
  input.priorForest = [modal(input.priorForest)];
  input.currentForest[0].label = 'ModP';
  input.currentForest[0].children[1] = modal([input.currentForest[0].children[1]]);
  assert.equal(recover(input).movement?.trajectoryKind, 'phrasal');
  assert.ok(dispatchRelationClaims(input).facets.some(facet => facet.recipe.id === 'movement.path'));
});

test('unfamiliar current roles use the exact first-copy root pair and explicit preceding source', () => {
  const input = example();
  input.relation.anchors = { participant: 'source', counterpart: 'landing' };
  const original = structuredClone(input);
  assert.deepEqual([pair(input)?.source.id, pair(input)?.landing.id], ['source', 'landing']);
  assert.deepEqual([recover(input).movement?.sourceNodeId, recover(input).movement?.targetNodeId], ['source', 'landing']);
  assert.deepEqual(input, original);
});

test('an untagged witness is no earlier chain copy of a first copy, so it still competes', () => {
  const input = example();
  input.relation.anchors = { landing: 'landing', sourceTrace: 'source', lowerTrace: 'sister' };
  const result = recover(input);
  assert.equal(result.movement, undefined);
  assert.equal(result.failure, 'MOVEMENT_ENDPOINTS_UNRESOLVED');
});

test('an unknown category keeps one first-copy moment; wording invents no trajectory and structure reads it from the landing context', () => {
  const input = example();
  for (const forest of [input.priorForest, input.currentForest]) find(forest, 'source').label = 'An open syntax label';
  find(input.currentForest, 'landing').label = 'An open syntax label';
  const before = structuredClone(input), dispatch = dispatchRelationClaims(input);
  assert.ok(!dispatch.facets.some(facet => facet.recipe.id === 'movement.path'));
  assert.equal(dispatch.primaryClaim.tier, 3);
  const ownership = resolveFallbackTreeTransitionOwnership(input.relation, input.priorForest, input.currentForest);
  assert.deepEqual([...ownership.currentNodeIds].sort(), ['landing', 'source']);
  assert.deepEqual([...ownership.priorNodeIds], ['source']);
  assert.deepEqual(input, before);
  const replay = prepareReplay({ sentence: '', includePlayback: true, derivationStages: [
    { statement: 'Before', stageRecord: '', workspaceForest: input.priorForest, relations: [] },
    { statement: 'After', stageRecord: '', workspaceForest: input.currentForest, relations: [
      { relation: 'Independent inspection', anchors: { participant: 'sister' } }, input.relation] }
  ] });
  const index = replay.playbackSteps.findIndex(step => step.replayRelationIdentity?.stageIndex === 1
    && step.replayRelationIdentity.relationIndex === 1);
  assert.ok(index > 0);
  for (const step of replay.playbackSteps.slice(0, index).filter(step => step.replayFrameIndex === 1)) {
    assert.equal(find([step.replayCanvasData], 'source')?.lineageId, undefined);
    assert.notEqual(find([step.replayCanvasData], 'source')?.silent, true);
    assert.ok(!step.replayVisibleNodeIds.includes('landing'));
  }
  assert.ok(replay.playbackSteps[index].replayVisibleNodeIds.includes('landing'));
  assert.equal(find([replay.playbackSteps[index].replayCanvasData], 'source').silent, true);
  // Wording reads no trajectory kind for the open label; the stage difference
  // does: the new copy lands inside TP, a phrase projection, so it is phrasal.
  assert.deepEqual(replay.relationRenderPlan.frames[1].items.filter(item => item.kind === 'trajectory')
    .map(item => [item.sourceNodeId, item.targetNodeId, item.trajectoryKind]), [['source', 'landing', 'phrasal']]);
  assert.deepEqual(input, before);
});

test('Replay retains the exact untagged source until its movement moment', () => {
  const input = example();
  const relation = { relation: 'Independent inspection', anchors: { participant: 'sister' } };
  const replay = prepareReplay({ sentence: '', includePlayback: true, derivationStages: [
    { statement: 'Before', stageRecord: '', workspaceForest: input.priorForest, relations: [] },
    { statement: 'After', stageRecord: '', workspaceForest: input.currentForest, relations: [relation, input.relation] }
  ] });
  const index = replay.playbackSteps.findIndex(step => step.replayRelationIdentity?.stageIndex === 1
    && step.replayRelationIdentity.relationIndex === 1);
  assert.ok(index > 0);
  for (const step of replay.playbackSteps.slice(0, index).filter(step => step.replayFrameIndex === 1)) {
    assert.equal(find([step.replayCanvasData], 'source')?.lineageId, undefined);
    assert.equal(find([step.replayCanvasData], 'source')?.silent, undefined);
    assert.ok(!step.replayVisibleNodeIds.includes('landing'));
  }
  const moment = replay.playbackSteps[index];
  assert.equal(find([moment.replayCanvasData], 'source').lineageId, 'new-chain');
  assert.equal(find([moment.replayCanvasData], 'source').silent, true);
  assert.ok(moment.replayVisibleNodeIds.includes('landing'));
  assert.ok(moment.replayRelationLinks.some(link => link.sourceNodeId === 'source' && link.targetNodeId === 'landing'));
});

for (const [name, mutate] of [
  ['a conflicting declared prior lineage', input => { find(input.priorForest, 'source').lineageId = 'different'; }],
  ['an invalid explicitly empty prior lineage', input => { find(input.priorForest, 'source').lineageId = ''; }],
  ['a fresh lower ID', input => {
    find(input.currentForest, 'source').id = 'new-lower'; input.relation.anchors.source = 'new-lower';
  }],
  ['a different lower slot', input => { find(input.currentForest, 'base').children.reverse(); }],
  ['an unrelated containing parent', input => {
    const parent = find(input.currentForest, 'base'); parent.id = 'other-parent'; parent.label = 'XP';
  }],
  ['a duplicate prior occurrence', input => { input.priorForest.push(structuredClone(find(input.priorForest, 'source'))); }],
  ['a duplicate current source', input => { input.currentForest.push(structuredClone(find(input.currentForest, 'source'))); }],
  ['a duplicate landing', input => { input.currentForest.push(structuredClone(find(input.currentForest, 'landing'))); }],
  ['no declared current lineage', input => { delete find(input.currentForest, 'source').lineageId; }],
  ['different current endpoint identities', input => { find(input.currentForest, 'landing').lineageId = 'different'; }],
  ['a lineage already attached to another prior object', input => {
    input.priorForest.push({ id: 'other-object', label: 'NP', lineageId: 'new-chain' });
  }],
  ['a conflicting prior source anchor', input => { input.relation.priorAnchors.source = 'sister'; }]
]) test(`first-copy identity refuses ${name}`, () => {
  const input = example(); mutate(input);
  assert.equal(recover(input).movement, undefined);
  assert.ok(!dispatchRelationClaims(input).facets.some(facet => facet.recipe.id === 'movement.path'));
  if (name !== 'a conflicting prior source anchor') assert.equal(pair(input), undefined);
});

test('an anchored competing first-copy landing remains ambiguous', () => {
  const input = example();
  input.currentForest.push({ ...find(input.currentForest, 'landing'), id: 'other-landing' });
  input.relation.anchors.counterpart = 'other-landing';
  assert.equal(pair(input), undefined);
});

test('neutral first-copy ownership cannot borrow conflicting identity or another landing', () => {
  for (const mutate of [
    input => { find(input.priorForest, 'source').lineageId = 'different'; },
    input => { find(input.currentForest, 'landing').lineageId = 'different'; },
    input => { input.priorForest.push({ id: 'another', label: 'NP', lineageId: 'new-chain' }); },
    input => {
      input.currentForest.push({ ...find(input.currentForest, 'landing'), id: 'another' });
      input.relation.anchors.counterpart = 'another';
    }
  ]) {
    const input = example();
    for (const forest of [input.priorForest, input.currentForest]) find(forest, 'source').label = 'An open syntax label';
    find(input.currentForest, 'landing').label = 'An open syntax label';
    mutate(input);
    const ownership = resolveFallbackTreeTransitionOwnership(input.relation, input.priorForest, input.currentForest);
    assert.ok(!ownership?.currentNodeIds.has('landing'), mutate.toString());
  }
});

test('identity introduced without a new landing is not another movement', () => {
  const input = example();
  assert.equal(recoverMovementEvidence(input.relation, input.currentForest, input.currentForest).movement?.transition ?? false, false);
});

describe('Retained movement copies', () => {
  // Claude Opus 5.5 keeps a moved occurrence's ID at its landing and writes the
  // shared lineage only at the movement stage, with a fresh lower occurrence (here
  // relabelled t). The prompt allows either endpoint to keep the ID, so each
  // movement must still draw its path, introduce its lower occurrence and landing
  // at its own moment, and leave the source in its preceding form until then.
  const record = JSON.parse(fs.readFileSync(new URL('../fixtures/replay-regressions/kept-landing-fresh-trace.json', import.meta.url)));

  test('kept-landing-fresh-trace.json: each movement keeping its landing ID plays as movement at its own moment', () => {
    const original = structuredClone(record);
    const replay = prepareReplay({ sentence: record.sentence, inputTokens: record.inputTokens,
      derivationStages: record.derivationStages, includePlayback: true });
    const steps = replay.playbackSteps;
    for (const [stage, source, lower] of [[3, 'v-oku', 't-v'], [4, 'np-ali', 't-ali']]) {
      const items = replay.relationRenderPlan.frames[stage].items;
      assert(items.some(item => item.kind === 'trajectory' && item.relationRef.relationIndex === 0), `stage ${stage} draws its movement`);
      const moment = steps.findIndex(step => step.replayRelationIdentity?.stageIndex === stage && step.replayRelationIdentity?.relationIndex === 0);
      assert(moment > 0, `stage ${stage} has its movement moment`);
      assert.deepEqual(steps[moment].movementDiagnostics ?? [], [], `stage ${stage} movement is proven`);
      const before = steps.slice(0, moment).filter(step => step.replayFrameIndex === stage || step.replayFrameIndex === stage - 1);
      for (const step of before) {
        assert(!step.replayVisibleNodeIds.includes(lower), `${lower} waits for its moment`);
        assert(step.replayVisibleNodeIds.includes(source), `${source} stays in its preceding form before its moment`);
      }
      assert(steps[moment].replayVisibleNodeIds.includes(lower) && steps[moment].replayVisibleNodeIds.includes(source));
    }
    assert.deepEqual(record, original, 'authored data stays unchanged');
  });

  describe('Attracting heads', () => {
    // Claude Opus 5.5 (held-out batch heldout-20261029, h1-023) names each phrasal
    // movement {mover, trace, target}: `mover` is an open field, `trace` the lower
    // occurrence and `target` the head whose projection receives the landing. The
    // mover keeps its ID at the landing and the new trace holds its exact preceding
    // slot, so structure proves the pair; the target head is context.
    const fixture = JSON.parse(readFileSync(new URL('./data/keptLandingAttractingHeadRecord.json', import.meta.url), 'utf8'));
    const record = { sentence: fixture.sentence, inputTokens: fixture.inputTokens, derivationStages: fixture.derivationStages };
    const MOVEMENTS = [
      { key: '5:2', trace: 'e_shetr', landing: 'e_she', head: 'e_t' },
      { key: '6:0', trace: 'e_objtr', landing: 'e_obj', head: 'e_than' },
      { key: '13:2', trace: 'm_rosatr', landing: 'm_rosa', head: 'm_t' }
    ];
    const recover = (stageIndex, relation) => recoverMovementEvidence(relation,
      record.derivationStages[stageIndex].workspaceForest, record.derivationStages[stageIndex - 1].workspaceForest);

    test('a kept-ID landing beside the head a target field names is the landing, and that head stays context', () => {
      for (const { key, trace, landing, head } of MOVEMENTS) {
        const [stageIndex, relationIndex] = key.split(':').map(Number);
        const relation = record.derivationStages[stageIndex].relations[relationIndex];
        assert.equal(relation.anchors.target, head, `${key} names the head as target`);
        const { movement, failure } = recover(stageIndex, relation);
        assert.equal(failure, undefined, `${key} is recognized`);
        assert.deepEqual([movement.sourceNodeId, movement.targetNodeId, movement.priorSourceNodeId, movement.trajectoryKind],
          [trace, landing, landing, 'phrasal'], `${key} moves ${landing} from ${trace}`);
        assert.equal(movement.roles.target, undefined, `${key} leaves the attracting head out of the endpoints`);
      }
      const replay = prepareReplay({ ...structuredClone(record), includePlayback: true });
      for (const { key, trace, landing } of MOVEMENTS) {
        const stageIndex = Number(key.split(':')[0]);
        const paths = replay.relationRenderPlan.frames[stageIndex].items.filter(item => item.kind === 'trajectory'
          && `${item.relationRef.stageIndex}:${item.relationRef.relationIndex}` === key);
        assert.deepEqual(paths.map(item => [item.sourceNodeId, item.targetNodeId]), [[trace, landing]], `${key} draws its arrow`);
      }
      assert.deepEqual(checkMovementUnrendered(replay, record), []);
      assert.deepEqual(checkMovementShownAsMovement(replay, record), []);
    });

    test('control: a target field naming a phrase, not a head, leaves the movement unproven', () => {
      // vP held the lower occurrence; it is no attracting head.
      const relation = { ...record.derivationStages[5].relations[2], anchors: { mover: 'e_she', trace: 'e_shetr', target: 'e_vP' } };
      assert.equal(recover(5, relation).failure, 'MOVEMENT_LINEAGE_UNPROVEN');
    });
  });

  // Claude Opus 5.5, n3-06 (Hebrew construct state), stages 6-7: the subject DP
  // raises from Spec-AP to Spec-IP. It keeps its ID at the landing but carries no
  // lineageId, while the fresh trace in its exact preceding slot declares one.
  // The kept ID and the slot identify the moved occurrence, so Replay must play
  // the movement at its own moment rather than select the trace as a new word
  // and merge the DP in from scratch.
  const RECORD = JSON.parse(String.raw`{"sentence": "בית המורה גדול.", "inputTokens": ["בית", "ה", "מורה", "גדול"], "derivationStages": [{"statement": "A null present-tense INFL head takes the AP as its complement.", "stageRecord": "Hebrew present-tense copular clauses have no overt copula, so INFL is a silent present-tense head. It merges with the AP and projects I'. This stage is recorded separately because subject raising in the next stage requires I' to exist first. No relation beyond combination is introduced.", "relations": [], "workspaceForest": [{"id": "ibar", "label": "I'", "children": [{"id": "i_pres", "label": "I[+present]", "silent": true, "children": []}, {"id": "ap", "label": "AP", "lineageId": "pred_AP", "children": [{"id": "dp_subj", "label": "DP", "children": [{"id": "dbar_subj", "label": "D'", "children": [{"id": "d_complex", "label": "D[+construct]", "children": [{"id": "n_beit", "label": "N", "word": "בית", "lineageId": "beit_N", "children": []}, {"id": "d_cs", "label": "D[+construct]", "silent": true, "children": []}]}, {"id": "np_beit", "label": "NP", "children": [{"id": "dp_more", "label": "DP", "children": [{"id": "dbar_ha", "label": "D'", "children": [{"id": "d_ha", "label": "D", "word": "ה", "children": []}, {"id": "np_more", "label": "NP", "children": [{"id": "nbar_more", "label": "N'", "children": [{"id": "n_more", "label": "N", "word": "מורה", "children": []}]}]}]}]}, {"id": "nbar_beit", "label": "N'", "children": [{"id": "n_beit_t", "label": "t", "silent": true, "lineageId": "beit_N", "children": []}]}]}]}]}, {"id": "abar", "label": "A'", "children": [{"id": "a_gadol", "label": "A", "word": "גדול", "children": []}]}]}]}]}, {"statement": "The subject DP raises to the specifier of IP, receiving nominative Case and agreeing with INFL.", "stageRecord": "The DP בית המורה moves from the specifier of AP to the specifier of IP, leaving an antecedent-governed trace in the specifier of AP. Because it gets no Case inside AP, it moves to a Case position. In the specifier of IP, the silent present-tense INFL assigns it nominative Case under spec-head government. INFL then agrees with the subject in its masculine singular features. The result is the clause 'The teacher's house is big'.", "relations": [{"relation": "NP-movement", "anchors": {"mover": "dp_subj", "trace": "dp_subj_t"}}, {"relation": "case-assignment", "anchors": {"assigner": "i_pres", "assignee": "dp_subj"}, "values": {"case": "nominative"}}, {"relation": "agreement", "anchors": {"probe": "i_pres", "goal": "dp_subj"}, "values": {"gender": "masculine", "number": "singular", "tense": "present"}}], "workspaceForest": [{"id": "ip", "label": "IP", "children": [{"id": "dp_subj", "label": "DP", "children": [{"id": "dbar_subj", "label": "D'", "children": [{"id": "d_complex", "label": "D[+construct]", "children": [{"id": "n_beit", "label": "N", "word": "בית", "lineageId": "beit_N", "children": []}, {"id": "d_cs", "label": "D[+construct]", "silent": true, "children": []}]}, {"id": "np_beit", "label": "NP", "children": [{"id": "dp_more", "label": "DP", "children": [{"id": "dbar_ha", "label": "D'", "children": [{"id": "d_ha", "label": "D", "word": "ה", "children": []}, {"id": "np_more", "label": "NP", "children": [{"id": "nbar_more", "label": "N'", "children": [{"id": "n_more", "label": "N", "word": "מורה", "children": []}]}]}]}]}, {"id": "nbar_beit", "label": "N'", "children": [{"id": "n_beit_t", "label": "t", "silent": true, "lineageId": "beit_N", "children": []}]}]}]}]}, {"id": "ibar", "label": "I'", "children": [{"id": "i_pres", "label": "I[+present]", "silent": true, "children": []}, {"id": "ap", "label": "AP", "lineageId": "pred_AP", "children": [{"id": "dp_subj_t", "label": "t", "silent": true, "lineageId": "subj_DP", "children": []}, {"id": "abar", "label": "A'", "children": [{"id": "a_gadol", "label": "A", "word": "גדול", "children": []}]}]}]}]}]}]}`);

  const find = (forest, id) => {
    for (const node of forest) {
      if (node.id === id) return node;
      const found = find(node.children ?? [], id);
      if (found) return found;
    }
  };
  const variant = (edit) => {
    const record = structuredClone(RECORD);
    edit(record.derivationStages[0], record.derivationStages[1]);
    return record;
  };
  const recover = (record, relation = record.derivationStages[1].relations[0]) => recoverMovementEvidence(
    relation, record.derivationStages[1].workspaceForest, record.derivationStages[0].workspaceForest);

  test('a kept-ID landing without lineage moves when its fresh trace holds its exact preceding slot', () => {
    const original = structuredClone(RECORD);
    const evidence = recover(RECORD);
    assert.equal(evidence.movement?.sourceNodeId, 'dp_subj_t');
    assert.equal(evidence.movement?.targetNodeId, 'dp_subj');
    assert.equal(evidence.movement?.priorSourceNodeId, 'dp_subj');
    assert(evidence.diagnostics.some(text => text.startsWith('MOVEMENT_LANDING_LINEAGE_OMITTED')), 'the omitted lineage stays recorded');

    const replay = prepareReplay({ ...RECORD, includePlayback: true });
    assert(replay.relationRenderPlan.frames[1].items.some(item => item.kind === 'trajectory'
      && item.relationRef.relationIndex === 0), 'the movement draws its path');
    const stage = replay.playbackSteps.filter(step => step.replayFrameIndex === 1);
    assert.deepEqual(stage.filter(step => ['LexicalSelect', 'ExternalMerge'].includes(step.operation)).map(step => step.operation), [],
      'neither the trace nor the landing is built as new construction');
    const moment = replay.playbackSteps.findIndex(step => step.replayRelationIdentity?.stageIndex === 1
      && step.replayRelationIdentity?.relationIndex === 0);
    assert(moment > 0, 'the movement has its moment');
    for (const step of replay.playbackSteps.slice(0, moment).filter(step => step.replayFrameIndex === 1))
      assert(!step.replayVisibleNodeIds.includes('dp_subj_t'), 'the trace waits for the movement moment');
    assert(['dp_subj_t', 'dp_subj', 'ip'].every(id => replay.playbackSteps[moment].replayVisibleNodeIds.includes(id)));
    assert.deepEqual(checkExistingNotRemerged(replay, RECORD).map(item => item.detail), [], 'construction does not merge the moved DP again');
    assert.deepEqual(RECORD, original, 'authored data stays unchanged');
  });

  test('a kept ID without lineage is not a movement on weaker evidence', () => {
    const refusals = {
      'the fresh trace stands in another slot': [variant((_, after) => {
        find(after.workspaceForest, 'ap').children.reverse();
      })],
      'the anchored occurrence kept its position': [RECORD, { relation: 'NP-movement', anchors: { mover: 'abar', trace: 'dp_subj_t' } }],
      'the claim does not anchor the occurrence holding the slot': [RECORD, { relation: 'NP-movement', anchors: { mover: 'dp_subj', trace: 'abar' } }],
      'the claim anchors the landing alone': [RECORD, { relation: 'NP-movement', anchors: { mover: 'dp_subj' } }],
      'the trace continues a lineage of the preceding stage': [variant(before => {
        find(before.workspaceForest, 'abar').lineageId = 'subj_DP';
      })]
    };
    for (const [name, [record, relation]] of Object.entries(refusals)) {
      const evidence = recover(record, relation);
      assert.equal(evidence.movement, undefined, name);
      assert(!evidence.diagnostics.some(text => text.startsWith('MOVEMENT_LANDING_LINEAGE_OMITTED')), name);
    }
  });

  // A movement may let the landing or the lower occurrence keep the moved
  // phrase's id (systemInstruction.js). The camera carry reads the same movement
  // alike in both spellings: a lower occurrence that keeps the id while the
  // movement takes its material is no more a reference than a new one would be.

  const painted = list => new Map(list.map(([id, x, y, parentId]) => [id, { x, y, parentId }]));
  // A phrase `s` with its word `w` leaves the left daughter slot of `vp` for a
  // landing under `top`; `v` right of it closes the room by 150.
  const before = painted([['top', 500, 0, null], ['t', 0, 220, 'top'], ['vp', 1000, 220, 'top'], ['s', 600, 440, 'vp'],
    ['w', 600, 660, 's'], ['v', 1400, 440, 'vp'], ['vw', 1400, 660, 'v']]);
  // The same picture after the movement, spelled with the landing keeping `s` (the
  // lower occurrence is the new `copy`) or with the lower occurrence keeping it
  // (the landing is the new `L`, holding `w`).
  const after = spelling => {
    const landing = spelling === 'landing' ? 's' : 'L', lower = spelling === 'landing' ? 'copy' : 's';
    return painted([['top', 500, 0, null], ['t', 0, 220, 'top'], ['land', 300, 220, 'top'], [landing, 300, 440, 'land'],
      ['w', 300, 660, landing], ['vp', 925, 220, 'top'], [lower, 600, 440, 'vp'], ['v', 1250, 440, 'vp'], ['vw', 1250, 660, 'v']]);
  };

  test('the camera carry leaves out a lower occurrence its movement emptied, as it never holds a new one', () => {
    assert.ok(!carryReference(before, after('source')).includes('s'), 'the emptied lower occurrence is no reference');
    assert.ok(carryReference(before, after('landing')).includes('v'), 'the rest is still held');
    assert.deepEqual(paintedShift(before, after('source')), paintedShift(before, after('landing')));
  });

  // A head `s` with its word moves to a landing under `top`; the renderer names a
  // word after its owner, so with the lower occurrence keeping `s` its word
  // leaves as `L::__leaf` and no daughter id survives.
  const head = painted([['top', 500, 0, null], ['t', 0, 220, 'top'], ['vp', 1000, 220, 'top'], ['s', 600, 440, 'vp'],
    ['s::__leaf', 600, 660, 's'], ['v', 1400, 440, 'vp'], ['v::__leaf', 1400, 660, 'v']]);
  const headAfter = spelling => {
    const landing = spelling === 'landing' ? 's' : 'L', lower = spelling === 'landing' ? 'copy' : 's';
    return painted([['top', 500, 0, null], ['t', 0, 220, 'top'], ['land', 300, 220, 'top'], [landing, 300, 440, 'land'],
      [`${landing}::__leaf`, 300, 660, landing], ['vp', 925, 220, 'top'], [lower, 600, 440, 'vp'],
      ['v', 1250, 440, 'vp'], ['v::__leaf', 1250, 660, 'v']]);
  };

  test('the camera carry leaves out a moved head\'s lower occurrence that keeps its id, though its word is renamed', () => {
    assert.ok(!carryReference(head, headAfter('source')).includes('s'), 'the emptied lexical lower occurrence is no reference');
    assert.deepEqual(paintedShift(head, headAfter('source')), paintedShift(head, headAfter('landing')));
  });
});

describe('Covert movement continuity', () => {
  const load = name => JSON.parse(readFileSync(new URL(`../fixtures/replay-regressions/${name}.json`, import.meta.url)));
  const prior = load('pf-correspondence-evidence').examples.filter(example => example.id.startsWith('old/sol-spanish-scope/'));
  const current = load('qualified-quantifier-binding').stages;
  const nodes = forest => forest.flatMap(node => [node, ...nodes(node.children ?? [])]);
  const recover = (before, after) => {
    const frames = adaptDerivationStagesForReplay([before, after]);
    return getFrameRelations(frames[1], null, frames[0].workspaceForest)[0].recoveredMovement;
  };
  const dispatch = (before, after) => dispatchRelationClaims({ relation: after.relations[0],
    currentForest: after.workspaceForest, priorForest: before.workspaceForest, stageIndex: 1, relationIndex: 0 });

  for (const [index, after] of current.entries()) {
    test(`saved Sol Spanish reading ${index + 1}: QR preserves its exact LF source alongside the unchanged PF copy`, () => {
      const before = prior.find(example => example.analysisIndex === index).stage;
      const stages = [before, after], original = structuredClone(stages);
      const movement = recover(before, after);
      assert.equal(movement?.transition, true);
      assert.deepEqual([movement.priorSourceNodeId, movement.sourceNodeId, movement.targetNodeId], ['lobj', 'lto', 'lobj']);
      assert.equal(movement.drawTrajectory, false, 'QR owns its covert drawing');
      const scope = dispatch(before, after).facets.find(facet => facet.recipe.id === 'scope.movement');
      assert.deepEqual(scope.evaluation.earnedTransitions, ['movement']);
      const replay = prepareReplay({ sentence: prior[index].sentence, derivationStages: stages, includePlayback: true });
      const stageSteps = replay.playbackSteps.filter(step => step.replayFrameIndex === 1);
      assert.deepEqual(stageSteps.map(step => step.replayKind), ['relation', 'relation', 'macro'],
        'the trace and landing attachment belong to QR, not ordinary selection or merge');
      const moment = stageSteps[0], preceding = replay.playbackSteps[replay.playbackSteps.indexOf(moment) - 1];
      assert(!preceding.replayVisibleNodeIds.includes('lto'));
      assert(moment.replayVisibleNodeIds.includes('lto'));
      const beforeNodes = nodes([preceding.replayCanvasData]), afterNodes = nodes([moment.replayCanvasData]);
      assert.deepEqual(beforeNodes.find(node => node.id === 'lvbar').children.map(node => node.id), ['ltv', 'lobj']);
      assert.deepEqual(afterNodes.find(node => node.id === 'lvbar').children.map(node => node.id), ['ltv', 'lto']);
      const landing = afterNodes.find(node => node.id === after.relations[0].anchors.adjunction_site);
      assert(landing.children.some(node => node.id === 'lobj'));
      const pfIds = nodes([before.workspaceForest[0]]).map(node => node.id);
      assert(pfIds.every(id => moment.replayVisibleNodeIds.includes(id)), 'the independently pronounced PF forest remains visible');
      const qr = replay.relationRenderPlan.frames[1].items.filter(item => item.kind === 'quantifier-raising');
      assert.equal(qr.length, 1);
      assert.deepEqual([qr[0].pronouncedNodeId, qr[0].lfNodeId], ['lto', 'lobj']);
      assert.deepEqual(stages, original, 'authored PF and LF stages are unchanged');
    });
  }

  test('covert continuity is exact and independent of forest order', () => {
    const before = structuredClone(prior[0].stage), after = structuredClone(current[0]);
    before.workspaceForest.reverse();
    after.workspaceForest.reverse();
    assert.equal(recover(before, after).transition, true);
    after.relations[0].relation = 'covert object Internal Merge';
    assert.equal(recover(before, after).transition, true, 'the proof does not depend on the saved QR label');
  });

  test('a repeated QR claim does not perform the same movement again', () => {
    const after = structuredClone(current[0]);
    delete after.relations[0].priorAnchors;
    assert.notEqual(recover(after, after)?.transition, true);
  });

  test('a denied or unproved source cannot earn QR movement from other same-lineage copies', () => {
    for (const change of [
      (before, after) => { after.relations[0].values.status = 'denied'; },
      (before, after) => { after.relations[0].values.status = 'pending'; },
      (before, after) => { after.relations[0].priorAnchors.source_DP = 'obj'; },
      (before, after) => { nodes(after.workspaceForest).find(node => node.id === 'lto').lineageId = 'other'; },
      (before, after) => { nodes(after.workspaceForest).find(node => node.id === 'lvbar').children.reverse(); },
      (before, after) => { before.workspaceForest.push(structuredClone(nodes(before.workspaceForest).find(node => node.id === 'lobj'))); }
    ]) {
      const before = structuredClone(prior[0].stage), after = structuredClone(current[0]);
      change(before, after);
      const scopes = dispatch(before, after).facets.filter(facet => facet.recipe.id === 'scope.movement');
      assert(scopes.every(facet => !facet.evaluation.earnedTransitions.includes('movement')));
      assert.notEqual(recover(before, after)?.transition, true);
    }
  });
});
