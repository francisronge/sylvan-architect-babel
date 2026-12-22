import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import { prepareReplay } from '../replay/prepareReplay.ts';
import { fixtureRecord } from './helpers/replayInvariantCorpus.mjs';
import {
  frameStructure,
  checkRelationMoments,
  checkNoEarlyReveal,
  checkParentAfterChildren
} from './helpers/replayInvariants.mjs';
import { checkMarkPersistence, checkStepSemantics } from './helpers/replayStepInvariants.mjs';
import { buildDerivationReplayPlan } from '../derivationReplayPlan.js';
import { adaptDerivationStagesForReplay } from '../replay/authoredFrames.ts';
import { buildPlaybackStepsFromDerivationFrames } from '../replay/replayCompiler.ts';
import { registeredTrajectoryDisplayKind } from '../replay/relations/movementIdentities.ts';
import { rawCases } from '../docs/design/visual-relations-lab-cards.ts';
import fs, { readFileSync } from 'node:fs';
import { resolveDisplayedTrajectoryAttachments, planItemRelationRefs } from '../replay/relations/renderPlan.ts';
import { compileRelationRenderPlan } from '../replay/relations/renderPlanCompiler.ts';
import { recoverMovementEvidence } from '../replay/relations/movementEvidence.ts';
import { getFrameRelations } from '../replay/frameRelations.ts';
import { checkMovementUnrendered } from './helpers/replayContractWarnings.mjs';

const stageSteps = (id, stageIndex) => {
  const record = fixtureRecord(id);
  return prepareReplay({ sentence: record.sentence, inputTokens: record.inputTokens,
    derivationStages: record.derivationStages, includePlayback: true }).playbackSteps
    .filter(step => step.replayFrameIndex === stageIndex);
};
const relationAt = (stage, relationIndex) => stage.findIndex(step => step.replayKind === 'relation'
  && step.replayRelationIdentity?.relationIndex === relationIndex);
const mergeAt = (stage, nodeId) => stage.findIndex(step => step.replayKind === 'micro' && step.operation === 'ExternalMerge'
  && step.targetNodeId === nodeId);

// "Only those two students seem to have been invited", stage 5: raising lands the subject in
// Spec,IP[finite], and "only" adjoins to that IP. The adjunction's new IP segment takes the IP
// as its daughter, so it builds forward only once the movement has completed that IP.
test('a merge whose daughter a movement completes plays after the movement', () => {
  const stage = stageSteps('replay-regressions/workspace-attachment-continuity.json#/cases/0', 4);
  const raising = relationAt(stage, 0), adjunction = mergeAt(stage, 'bOuterIP');
  assert.ok(raising >= 0 && adjunction >= 0);
  assert.ok(raising < adjunction, `the adjunction (step ${adjunction + 1}) precedes the raising that completes its daughter (step ${raising + 1})`);
  const landed = stage[raising];
  assert.ok(landed.replayVisibleNodeIds.includes('bSubject') && !landed.replayVisibleNodeIds.includes('bOuterIP'),
    'the movement moment shows the landed subject and not yet the adjunction segment');
  assert.deepEqual(stage.slice(raising + 1).filter(step => step.replayKind === 'relation').map(step => step.replayRelationIdentity.relationIndex), [1, 2, 3],
    'the remaining relations keep authored order after the adjunction');
});

// Stage 2 of the Hungarian clause: V-to-I lands the verb inside I⁰, which does not contain the
// verb's source in VP, so I⁰ and VP merge first and the verb then moves up into I⁰.
test('a head landing does not make its head wait to merge with the phrase containing the source', () => {
  const stage = stageSteps('replay-regressions/later-occupant-source-beside-ancestor-sister.json#', 1);
  const headMovement = relationAt(stage, 0), merge = mergeAt(stage, 'a-ibar');
  assert.ok(headMovement >= 0 && merge >= 0);
  assert.ok(merge < headMovement, `V-to-I (step ${headMovement + 1}) plays before I⁰ merges with the VP containing its source (step ${merge + 1})`);
});

// Stage 2 of the Chinese 把 clause: object movement completes VP, which Ba⁰ then takes as its
// complement, but theta assignment is authored first and relates the subject and Ba⁰ outside
// that VP. Playing the movement before Ba′ would move that claim ahead of the structure it
// relates, so both relations keep their authored place after the construction.
test('a completing movement does not pull an earlier claim ahead of the structure it relates', () => {
  const stage = stageSteps('replay-regressions/unrecognized-movement.json#/cases/5', 1);
  const theta = relationAt(stage, 0), movement = relationAt(stage, 1);
  const baBar = mergeAt(stage, 'bBaBar'), baP = mergeAt(stage, 'bBaP');
  assert.ok(theta >= 0 && movement >= 0 && baBar >= 0 && baP >= 0);
  assert.ok(baP < theta && theta < movement, 'theta assignment plays after BaP, before the object movement');
});

// A parent whose other daughter is built in the same stage, and whose remaining daughter is a
// movement's landing, is no independently buildable shell: it arrives with the movement that
// fills it, never with one daughter. Estonian V2: C′ is built, I moves into C, and the subject's
// movement then creates CP. Root declarative clause typing names CP, so it plays after that.
// "Mia read": Agree is authored before the movements of its stage and holds of the tree they start from.
describe('A claim about parts of one tree waits for the merge that joins them', () => {
  const leaf = (id, label, word, extra = {}) => ({ id, label, ...(word ? { word } : { silent: true }), ...extra });
  const node = (id, label, ...children) => ({ id, label, children });
  const verb = (id, extra) => leaf(id, 'V', 'read', { lineageId: 'verb', ...extra });
  const mia = (id, extra) => leaf(id, 'D', 'Mia', { lineageId: 'mia', ...extra });
  const play = (forests, relations) => prepareReplay({ sentence: 'Mia read', inputTokens: ['Mia', 'read'], includePlayback: true,
    derivationStages: forests.map((workspaceForest, index) => ({ statement: `stage ${index}`, stageRecord: 'record', workspaceForest,
      relations: index === forests.length - 1 ? relations : [] })) }).playbackSteps.filter(step => step.replayFrameIndex === forests.length - 1);
  const order = steps => steps.map(step => step.replayKind === 'relation' ? step.operation : `${step.operation} ${step.targetNodeId ?? ''}`.trim());
  const clause = (subject, high) => node('tp', 'T', ...(high ? [high] : []), node('tbar', 'T', leaf('t', 'T'), node('vp', 'V', subject, verb('v'))));

  test('Agree plays after T merges and before the head it hosts arrives', () => {
    const raised = node('tp', 'T', node('complex', 'T', verb('vHigh'), leaf('t', 'T')), node('vp', 'V', mia('dp'), verb('v', { silent: true })));
    const agree = { relation: 'Agree', anchors: { probe: 't', goal: 'dp' } };
    const headMovement = { relation: 'Head movement', anchors: { source: 'v', landing: 'vHigh', host: 't' }, priorAnchors: { source: 'v' } };
    const before = [node('vp', 'V', mia('dp'), verb('v'))];
    assert.deepEqual(order(play([before, [raised]], [agree, headMovement])),
      ['LexicalSelect t', 'ExternalMerge tp', 'Agree', 'Head movement', 'StageRecord tp']);
    // Without a claim that needs it, the new parent still belongs to the movement.
    assert.deepEqual(order(play([before, [raised]], [headMovement])), ['LexicalSelect t', 'Head movement', 'StageRecord tp']);
  });

  test('Agree with a subject that then raises plays before the raising, whichever occurrence keeps the ID', () => {
    const before = [node('vp', 'V', mia('dp'), verb('v'))];
    for (const [low, high, goal] of [['dpLow', 'dp', 'dpLow'], ['dpLow', 'dp', 'dp'], ['dp', 'dpHigh', 'dp']]) {
      const steps = play([before, [clause(mia(low, { silent: true }), mia(high))]], [
        { relation: 'Agree', anchors: { probe: 't', goal } },
        { relation: 'Internal Merge', anchors: { source: low, landing: high }, priorAnchors: { source: 'dp' } }]);
      assert.deepEqual(order(steps), ['LexicalSelect t', 'ExternalMerge tbar', 'Agree', 'Internal Merge', 'StageRecord tp'], `${low} → ${high}, goal ${goal}`);
      assert.ok(!frameStructure(steps[2]).displayed.has('tp'), 'the landing is not introduced early');
    }
  });
});

test('Estonian V2: CP arrives with the subject movement, never with C′ alone', () => {
  const stage = stageSteps('replay-regressions/native-plaque-footprints.json#', 4);
  const first = stage.findIndex(step => frameStructure(step).displayed.has('cp'));
  assert.ok(first >= 0, 'CP appears in its stage');
  const moment = stage[first];
  assert.equal(moment.replayKind, 'relation');
  assert.equal(moment.operation, 'subject preposing to the V2 field');
  assert.deepEqual(frameStructure(moment).children.get('cp'), ['mNP', 'cBar'], 'CP appears with the landing and C′');
  for (const step of stage.slice(first)) assert.equal(frameStructure(step).children.get('cp')?.length, 2, `${step.operation} ${step.targetNodeId}`);
  const typing = stage.findIndex(step => step.operation === 'root declarative clause typing');
  assert.ok(typing > first, 'the clause typing that names CP waits for the movement that introduces it');
});

describe('Nested landings', () => {
  // GPT-6.1 Sol (Codex qualification batch sol-120-20261026, n4-24) moved a relative
  // operator to Spec-IP inside the subject, and in the same stage raised that
  // subject, authoring the operator's chain first. Both moved phrases keep their
  // ids. The operator lands inside the subject's relocated phrase, so its moment
  // waits for the subject's: before it, Replay showed the operator chain's moment
  // with no change, and the operator then jumped with the subject at the later moment.
  const leaf = (id, label, word, extra = {}) => ({ id, label, children: [], ...(word === null ? { silent: true } : { word }), ...extra });
  const node = (id, label, children, extra = {}) => ({ id, label, children, ...extra });
  const subject = (opPhrase, opTrace) => node('dp', 'DP', [leaf('d', 'D', 'the'), node('np', 'NP', [leaf('n', 'N', 'student'),
    node('cp', 'CP', [node('cbar', "C'", [leaf('c', 'C', null),
      node('tp2', 'TP', [...opPhrase ? [opPhrase] : [], node('tbar2', "T'", [leaf('t2', 'T', null),
        node('vp2', 'VP', [opTrace, node('vbar2', "V'", [leaf('v2', 'V', 'wrote')])])])])])])])], { lineageId: 'student' });
  const operator = node('op', 'DP', [leaf('who', 'D', 'who')], { lineageId: 'operator' });
  const stages = [
    { statement: 'Build the clause with the subject and the relative operator in their base positions.',
      stageRecord: 'Base positions.', relations: [{ relation: 'theta-assignment', anchors: { predicate: 'v', argument: 'dp' } }],
      workspaceForest: [node('tp', 'TP', [node('tbar', "T'", [leaf('t', 'T', null),
        node('vp', 'VP', [subject(null, operator), node('vbar', "V'", [leaf('v', 'V', 'left')])])])])] },
    { statement: 'Move the relative operator to Spec-TP of the relative clause and raise the subject.',
      stageRecord: 'Operator and subject movement.', relations: [
        { relation: 'operator-chain', anchors: { operator: 'op', trace: 'optrace' } },
        { relation: 'subject-chain', anchors: { subject: 'dp', trace: 'dptrace' } }],
      workspaceForest: [node('tp', 'TP', [subject(operator, leaf('optrace', 'DP', null, { lineageId: 'operator' })),
        node('tbar', "T'", [leaf('t', 'T', null), node('vp', 'VP', [leaf('dptrace', 'DP', null, { lineageId: 'student' }),
          node('vbar', "V'", [leaf('v', 'V', 'left')])])])])] }
  ];
  const record = { sentence: 'the student who wrote left', derivationStages: stages };

  test('a movement landing inside a phrase that a later movement of its stage relocates plays right after that movement', () => {
    const replay = prepareReplay({ ...structuredClone(record), includePlayback: true }), steps = replay.playbackSteps;
    const momentOf = relationIndex => steps.findIndex(step => step.replayKind === 'relation'
      && step.replayRelationIdentity?.stageIndex === 1 && step.replayRelationIdentity?.relationIndex === relationIndex);
    const operatorMoment = momentOf(0), subjectMoment = momentOf(1);
    assert(subjectMoment > 0 && operatorMoment === subjectMoment + 1, `the operator chain (${operatorMoment}) plays right after the subject chain (${subjectMoment})`);
    const parentOf = (index, id) => frameStructure(steps[index]).parent.get(id);
    assert.equal(parentOf(subjectMoment, 'dp'), 'tp', 'the subject lands at its own moment');
    assert.equal(parentOf(subjectMoment, 'op'), 'vp2', 'the operator keeps its preceding position inside the moved subject');
    assert.equal(parentOf(operatorMoment, 'op'), 'tp2', 'the operator lands at its own moment');
    assert(!steps[subjectMoment].replayVisibleNodeIds.includes('optrace') && steps[operatorMoment].replayVisibleNodeIds.includes('optrace'),
      'the operator chain introduces its lower occurrence');
    for (const relationIndex of [0, 1]) assert(replay.relationRenderPlan.frames[1].items.some(item => item.kind === 'trajectory'
      && item.relationRef.relationIndex === relationIndex), `relation 1:${relationIndex} draws its path`);
    assert.deepEqual([...checkRelationMoments(replay, record), ...checkStepSemantics(replay, record), ...checkMarkPersistence(replay, record)], []);
  });

  test('relation-moments still reports a relation that plays after a later relocating movement without a landing inside it', () => {
    const withCase = structuredClone(record);
    withCase.derivationStages[1].relations.unshift({ relation: 'Case-assignment', anchors: { assigner: 't2', recipient: 'op' } });
    const replay = prepareReplay({ ...structuredClone(withCase), includePlayback: true });
    const momentOf = (steps, relationIndex) => steps.findIndex(step => step.replayKind === 'relation'
      && step.replayRelationIdentity?.stageIndex === 1 && step.replayRelationIdentity?.relationIndex === relationIndex);
    assert(momentOf(replay.playbackSteps, 0) < momentOf(replay.playbackSteps, 2), 'the Case claim keeps its authored position');
    assert.deepEqual(checkRelationMoments(replay, withCase), []);
    // Play the Case claim's moment after the subject's, changing nothing: its
    // anchors move with the subject but are not introduced, so it had nothing to wait for.
    const steps = [...replay.playbackSteps], [caseStep] = steps.splice(momentOf(steps, 0), 1);
    const subjectMoment = momentOf(steps, 2);
    steps.splice(subjectMoment + 1, 0, { ...steps[subjectMoment], replayRelationIdentity: caseStep.replayRelationIdentity });
    assert.deepEqual(checkRelationMoments({ ...replay, playbackSteps: steps }, withCase).map(finding => finding.detail),
      ['relation 1:0 plays after later authored relation 1:2 without waiting for syntax it introduces']);
  });
});

const collectNodes = (node, nodes = []) => {
  if (!node) return nodes;
  nodes.push(node);
  for (const child of node.children || []) collectNodes(child, nodes);
  return nodes;
};

const findNode = (forest, nodeId) => {
  for (const root of forest || []) {
    const match = collectNodes(root, []).find((node) => String(node.id || '') === nodeId);
    if (match) return match;
  }
  return null;
};

const findParentNodeId = (forest, nodeId) => {
  for (const root of forest || []) {
    for (const node of collectNodes(root, [])) {
      if ((node.children || []).some((child) => String(child.id || '') === nodeId)) {
        return String(node.id || '');
      }
    }
  }
  return '';
};

test('every Orchard phrasal movement creates a new landing host only in its relation moment', () => {
  const findings = [];
  let checkedRelationMoments = 0;

  for (const card of rawCases) {
    const stages = card.derivationStages || [];
    const steps = buildPlaybackStepsFromDerivationFrames({
      frames: adaptDerivationStagesForReplay(stages),
      sentence: card.sentence,
      replayPlan: buildDerivationReplayPlan({ derivationStages: stages })
    }
    );

    for (let stageIndex = 0; stageIndex < stages.length; stageIndex += 1) {
      const stage = stages[stageIndex];
      for (let relationIndex = 0; relationIndex < (stage.relations || []).length; relationIndex += 1) {
        const authored = stage.relations[relationIndex];
        if (registeredTrajectoryDisplayKind(authored.relation, authored.anchors) !== 'phrasal') continue;

        const relationStepIndex = steps.findIndex((step) => (
          step.replayKind === 'relation'
          && step.replayRelationIdentity?.stageIndex === stageIndex
          && step.replayRelationIdentity?.relationIndex === relationIndex
        ));
        if (relationStepIndex < 0) {
          findings.push(`${card.archetype}: ${authored.relation} has no exact relation frame`);
          continue;
        }

        const relationStep = steps[relationStepIndex];
        const link = (relationStep.replayRelationLinks || []).find((candidate) => (
          candidate.relation === authored.relation
          && Number(candidate.stepIndex) === stageIndex
        ));
        const targetNodeId = String(link?.targetNodeId || relationStep.targetNodeId || '');
        const landingHostNodeId = findParentNodeId(stage.workspaceForest, targetNodeId);
        if (!targetNodeId || !landingHostNodeId) {
          findings.push(`${card.archetype}: ${authored.relation} has no resolved target/host`);
          continue;
        }

        checkedRelationMoments += 1;
        const previousForest = stageIndex > 0
          ? stages[stageIndex - 1]?.workspaceForest || []
          : [];
        if (findNode(previousForest, landingHostNodeId)) continue;

        const sameStageEarlierSteps = steps.slice(0, relationStepIndex).filter((step) => (
          String(step.replayProgressLabel || '').startsWith(
            `Stage ${stageIndex + 1}/${stages.length}`
          )
        ));
        const constructsHostEarly = sameStageEarlierSteps.some((step) => (
          ['Project', 'ExternalMerge'].includes(String(step.operation || ''))
          && String(step.targetNodeId || '').replace(/::__leaf$/, '') === landingHostNodeId
        ));
        const constructsAncestorEarly = sameStageEarlierSteps.some((step) => {
          if (!['Project', 'ExternalMerge'].includes(String(step.operation || ''))) return false;
          const structuralTarget = findNode(
            stage.workspaceForest,
            String(step.targetNodeId || '').replace(/::__leaf$/, '')
          );
          return Boolean(
            structuralTarget
            && String(structuralTarget.id || '') !== landingHostNodeId
            && collectNodes(structuralTarget, []).some((node) => (
              String(node.id || '') === landingHostNodeId
            ))
          );
        });
        const revealsHostEarly = sameStageEarlierSteps.some((step) => (
          step.replayVisibleNodeIds || []
        ).includes(landingHostNodeId));
        const relationVisibleNodeIds = new Set(relationStep.replayVisibleNodeIds || []);
        const landingHost = findNode([relationStep.replayCanvasData], landingHostNodeId);
        const targetIsAttached = Boolean(
          (landingHost?.children || []).some((child) => String(child.id || '') === targetNodeId)
        );

        if (
          constructsHostEarly
          || constructsAncestorEarly
          || revealsHostEarly
          || !relationVisibleNodeIds.has(landingHostNodeId)
          || !relationVisibleNodeIds.has(targetNodeId)
          || !targetIsAttached
        ) {
          findings.push(
            `${card.archetype}: ${authored.relation} leaks or fails to create ${landingHostNodeId} `
            + `(hostEarly=${constructsHostEarly}, ancestorEarly=${constructsAncestorEarly}, `
            + `revealedEarly=${revealsHostEarly}, hostVisible=${relationVisibleNodeIds.has(landingHostNodeId)}, `
            + `targetVisible=${relationVisibleNodeIds.has(targetNodeId)}, attached=${targetIsAttached})`
          );
        }
      }
    }
  }

  assert.ok(checkedRelationMoments > 0);
  assert.deepEqual(findings, []);
});

const fixture = JSON.parse(readFileSync(new URL('../fixtures/replay-regressions/successive-cyclic-source.json', import.meta.url), 'utf8'));
const prepared = new Map();
const replay = key => {
  if (!prepared.has(key)) prepared.set(key, prepareReplay({ ...structuredClone(fixture.cases.find(c => c.key === key)), includePlayback: true }));
  return prepared.get(key);
};
const moment = (steps, stageIndex, relationIndex) => {
  const index = steps.findIndex(step => step.replayKind === 'relation' && step.replayRelationIdentity?.stageIndex === stageIndex
    && step.replayRelationIdentity.relationIndex === relationIndex);
  assert.ok(index >= 0, `relation ${stageIndex}:${relationIndex} has a moment`);
  return index;
};
const arrows = (steps, stageIndex, relationIndex) => {
  const step = steps[moment(steps, stageIndex, relationIndex)];
  return step.replayRelationLinks.filter(link => link.renderFamily === 'trajectory'
    && link.authoredRelationKey === `${stageIndex}:${relationIndex}`)
    .map(link => `${link.sourceNodeId}->${link.targetNodeId}${link.movementTransition ? '' : ' without transition'}`);
};

test('each hop starts at the new trace in the moved operator\'s preceding slot, not an older trace', () => {
  const tough = replay('tough-relative').playbackSteps;
  assert.deepEqual(arrows(tough, 2, 0), ['toughEdgeTrace->toughOp']);
  assert.deepEqual(arrows(tough, 4, 0), ['firstEdgeTrace->firstRelOp']);
  assert.deepEqual(arrows(tough, 9, 0), ['secondUpperEdgeTrace->secondRelOp']);
  for (const [stageIndex, relationIndex] of [[2, 0], [4, 0], [9, 0]])
    assert.deepEqual(tough[moment(tough, stageIndex, relationIndex)].movementDiagnostics ?? [], []);
});

test('a second claim of the same hop draws no second arrow and keeps the earlier landing transfer at the hop', () => {
  const record = fixture.cases.find(c => c.key === 'object-wh-shared-hop');
  const original = structuredClone(record.derivationStages), plan = compileRelationRenderPlan(structuredClone(record.derivationStages));
  const nodes = stage => {
    const map = new Map(), visit = node => { map.set(node.id, node); node.children?.forEach(visit); };
    record.derivationStages[stage].workspaceForest.forEach(visit);
    return map;
  };
  const arrowsAt = stage => plan.frames[stage].items.filter(item => item.kind === 'trajectory');
  assert.deepEqual(arrowsAt(3).map(item => `${item.relationRef.stageIndex}:${item.relationRef.relationIndex}`), ['1:1', '3:0']);
  const shared = arrowsAt(3).find(item => item.relationRef.stageIndex === 3);
  assert.deepEqual([shared.sourceNodeId, shared.targetNodeId], ['npEdgeTrace', 'npWhat']);
  // Within its stage the hop's arrow is the earlier claim's alone (Francis, 23 Oct).
  assert.ok(!shared.coalescedRefs?.some(ref => ref.stageIndex === 3 && ref.relationIndex === 1), 'the restating claim draws no arrow of its own');
  assert.ok(plan.frames[3].items.some(item => item.relationRef.stageIndex === 3 && item.relationRef.relationIndex === 1),
    'the restating claim keeps its own marks');
  for (const stage of [3, 4, 5]) {
    const earlier = arrowsAt(stage).find(item => item.relationRef.stageIndex === 1);
    const at = played => resolveDisplayedTrajectoryAttachments(earlier, id => nodes(stage).get(id), { stageIndex: 3, playedRelationIndices: played });
    const endpoints = item => [item.sourceNodeId, item.targetNodeId];
    assert.deepEqual(earlier.occurrenceTransfers, [{ fromNodeId: 'npWhat', toNodeId: 'npEdgeTrace', stageIndex: 3, relationIndex: 0 }]);
    if (stage === 3) {
      assert.deepEqual(endpoints(at(new Set())), ['npObjectTrace', 'npWhat'], 'before the hop the earlier arrow still reaches the operator');
      assert.deepEqual(endpoints(at(new Set([0]))), ['npObjectTrace', 'npEdgeTrace'], 'its landing moves to the new trace at the hop');
      assert.deepEqual(endpoints(at(new Set([0, 1]))), ['npObjectTrace', 'npEdgeTrace'], 'the restating claim does not move it again');
      assert.deepEqual(endpoints(at(new Set())), ['npObjectTrace', 'npWhat'], 'rewinding restores the earlier landing');
    }
    assert.deepEqual(endpoints(resolveDisplayedTrajectoryAttachments(earlier, id => nodes(stage).get(id),
      { stageIndex: stage, playedRelationIndices: null })), ['npObjectTrace', 'npEdgeTrace'], `completed stage ${stage + 1}`);
  }
  assert.deepEqual(record.derivationStages, original);
});

// Prior stage: the operator sits at the lower edge above an older trace.
const hop = () => {
  const older = { id: 'older', label: 'DP trace', lineageId: 'op' };
  const prior = [{ id: 'cp', label: 'CP', children: [{ id: 'c', label: 'C' }, { id: 'edge', label: 'vP', children: [
    { id: 'op', label: 'DP', lineageId: 'op', word: 'who' }, { id: 'vp', label: 'VP', children: [{ id: 'v', label: 'V', word: 'saw' }, older] }] }] }];
  const current = [{ id: 'cp', label: 'CP', children: [{ id: 'op', label: 'DP', lineageId: 'op', word: 'who' }, { id: 'cbar', label: 'C′', children: [
    { id: 'c', label: 'C' }, { id: 'edge', label: 'vP', children: [
      { id: 'newer', label: 'DP trace', lineageId: 'op' }, { id: 'vp', label: 'VP', children: [{ id: 'v', label: 'V', word: 'saw' }, structuredClone(older)] }] }] }] }];
  return { prior, current };
};

test('an older foot cited in a source or witness field is context for the new hop', () => {
  const { prior, current } = hop();
  for (const anchors of [
    { operator: 'op', objectTrace: 'older', previousEdgeTrace: 'newer' },
    { operator: 'op', variable: 'older', edgeTrace: 'newer' },
    { landing: 'op', lowerTrace: 'older', sourceTrace: 'newer' }
  ]) {
    const movement = recoverMovementEvidence({ relation: 'operator chain', anchors }, current, prior).movement;
    assert.equal(movement?.sourceNodeId, 'newer', JSON.stringify(anchors));
    assert.equal(movement.priorSourceNodeId, 'op');
    assert.equal(movement.targetNodeId, 'op');
    assert.equal(movement.witnessNodeId, 'newer');
    assert.equal(movement.transition, true);
  }
});

test('the new-occurrence rule needs the exact preceding slot, an unchanged older foot and a cited source', () => {
  const claim = { relation: 'operator chain', anchors: { operator: 'op', objectTrace: 'older', previousEdgeTrace: 'newer' } };
  const recover = (relation, damage = () => {}) => {
    const { prior, current } = hop();
    damage({ prior, current });
    return recoverMovementEvidence(relation, current, prior).movement;
  };
  const find = (forest, id) => forest.map(node => node.id === id ? node : find(node.children ?? [], id)).find(Boolean);
  // The new trace elsewhere does not occupy the operator's preceding slot.
  assert.notEqual(recover(claim, ({ current }) => find(current, 'edge').children.reverse())?.sourceNodeId, 'newer');
  // A rewritten older trace is not an unchanged earlier copy, so it still competes.
  assert.notEqual(recover({ relation: 'operator chain', anchors: { landing: 'op', lowerTrace: 'older', sourceTrace: 'newer' } },
    ({ current }) => { find(current, 'older').label = 'DP copy'; })?.sourceNodeId, 'newer');
  // Without any source or witness field the claim does not become a movement.
  assert.equal(recover({ relation: 'operator chain', anchors: { operator: 'op', previousEdgeTrace: 'newer' } }), undefined);
});

const saved = JSON.parse(fs.readFileSync(new URL('../fixtures/replay-regressions/unproven-second-landing.json', import.meta.url)));
const nodes = forest => forest.flatMap(n => [n, ...nodes(n.children ?? [])]);
const phrase = (id, silent = false) => ({ id, label: 'NP', lineageId: 'whPhrase', ...(silent ? { silent: true } : {}),
  children: [{ id: `${id}N`, label: 'N', word: 'what', lineageId: 'whWord', ...(silent ? { silent: true } : {}) }] });
const reduced = () => {
  const previous = { statement: 'Build the verb phrase.', stageRecord: 'The interrogative is the object of read.', relations: [],
    workspaceForest: [{ id: 'body', label: 'VP', children: [{ id: 'verb', label: 'V', word: 'read' }, phrase('low')] }] };
  return { sentence: 'what read', derivationStages: [previous, {
    statement: 'Move through the two edges.', stageRecord: 'The phrase first moves to the inner edge and then to the outer edge.',
    relations: [
      { relation: 'wh movement through the phase edge', anchors: { sourceOccurrence: 'low', edgeOccurrence: 'edge' }, priorAnchors: { source: 'low' } },
      { relation: 'wh movement to the interrogative edge', anchors: { sourceOccurrence: 'edge', upperOccurrence: 'high' } }
    ], workspaceForest: [{ id: 'outer', label: 'CP', children: [phrase('high'), { id: 'inner', label: 'vP', children: [
      phrase('edge', true), { ...structuredClone(previous.workspaceForest[0]), children: [previous.workspaceForest[0].children[0], phrase('low', true)] }
    ] }] }]
  }] };
};
const play = record => prepareReplay({ sentence: record.sentence, derivationStages: record.derivationStages, includePlayback: true });
const visible = (step, id) => step.replayVisibleNodeIds.includes(id);

for (const [name, make, landing, parent, source] of [
  ['reduced', reduced, 'high', 'outer', 'edge'],
  ['fresh GPT-6.1 Sol', () => structuredClone(saved), 'whHigh', 'completedQuestion', 'whEdge']
]) test(`${name}: an unproven second hop reveals its exact landing at its own moment`, () => {
  const record = make(), original = structuredClone(record), replay = play(record), steps = replay.playbackSteps;
  const wh = record.derivationStages.length - 1;
  const momentIndex = steps.findIndex(s => s.replayRelationIdentity?.stageIndex === wh && s.replayRelationIdentity?.relationIndex === 1);
  assert(momentIndex >= 0);
  assert(steps.slice(0, momentIndex).every(s => !visible(s, landing)), 'the later landing must remain hidden');
  assert(steps.slice(0, momentIndex).every(s => !visible(s, parent)), 'a parent requiring the later landing must remain hidden');
  const moment = steps[momentIndex];
  assert(visible(moment, landing));
  assert(visible(moment, source));
  assert(moment.movementDiagnostics.some(d => d.startsWith('MOVEMENT_PRIOR_SOURCE_UNPROVEN:')));
  const items = replay.relationRenderPlan.frames[wh].items;
  assert(!items.some(item => item.kind === 'trajectory' && item.relationRef.relationIndex === 1), 'timing ownership does not earn movement');
  const currentLanding = nodes(record.derivationStages[wh].workspaceForest).find(n => n.id === landing);
  const displayed = nodes([moment.replayCanvasData]);
  for (const node of nodes([currentLanding])) {
    const view = displayed.find(n => n.id === node.id || n.replayOrigin?.authoredId === node.id);
    assert(view && visible(moment, view.id), 'the complete authored landing appears together');
    assert.equal(view.silent, node.silent, 'no pronunciation is inferred');
  }
  assert.deepEqual(steps.filter(s => s.replayKind === 'relation' && s.replayFrameIndex === wh).map(s => s.replayRelationIdentity.relationIndex), [0, 1, ...(name.startsWith('fresh') ? [2] : [])]);
  assert.deepEqual(record, original);
});

test('a supported second hop keeps its recovered movement and complete atomic landing', () => {
  const record = reduced();
  const final = record.derivationStages.pop(), intermediate = structuredClone(final);
  intermediate.workspaceForest = intermediate.workspaceForest[0].children.slice(1);
  intermediate.relations = [final.relations[0]];
  final.relations = [final.relations[1]];
  record.derivationStages.push(intermediate, final);
  const replay = play(record), steps = replay.playbackSteps;
  const momentIndex = steps.findIndex(s => s.replayRelationIdentity?.stageIndex === 2 && s.replayRelationIdentity?.relationIndex === 0);
  assert(steps.slice(0, momentIndex).every(s => !visible(s, 'high')));
  assert(visible(steps[momentIndex], 'high'));
  assert(!steps[momentIndex].movementDiagnostics?.some(d => d.startsWith('MOVEMENT_PRIOR_SOURCE_UNPROVEN:')));
  assert(replay.relationRenderPlan.frames[2].items.some(i => i.kind === 'trajectory' && i.targetNodeId === 'high'));
});

test('an ordinary semantic relation does not own new syntax merely by mentioning it', () => {
  const record = reduced(), stage = record.derivationStages[1];
  stage.relations = [{ relation: 'Interpretation', anchors: { participant: 'high', lowerOccurrence: 'edge' } }];
  const steps = play(record).playbackSteps, momentIndex = steps.findIndex(s => s.replayRelationIdentity?.stageIndex === 1);
  assert(steps.slice(0, momentIndex).some(s => visible(s, 'high') && s.replayKind === 'micro'));
  assert(visible(steps[momentIndex], 'high'));
});

for (const priorAnchors of [
  { context: 'verb', currentSource: 'edge' },
  { context: 'missing' },
  { context: ['verb', 'low'], currentSource: 'edge' }
]) test(`exact new landing ownership survives an unusable prior witness ${JSON.stringify(priorAnchors)}`, () => {
  const record = reduced();
  record.derivationStages[1].relations[1].priorAnchors = priorAnchors;
  const replay = play(record), steps = replay.playbackSteps;
  const index = steps.findIndex(s => s.replayRelationIdentity?.stageIndex === 1 && s.replayRelationIdentity?.relationIndex === 1);
  assert(index >= 0);
  assert(steps.slice(0, index).every(s => !visible(s, 'high') && !visible(s, 'outer')));
  assert(visible(steps[index], 'high'));
  assert(visible(steps[index], 'edge'));
  assert(!replay.relationRenderPlan.frames[1].items.some(item => item.kind === 'trajectory' && item.relationRef.relationIndex === 1));
});

for (const ambiguity of ['landing', 'prior source']) test(`ambiguous ${ambiguity} evidence cannot grant an arbitrary movement or landing owner`, () => {
  const record = reduced(), relation = record.derivationStages[1].relations[1];
  if (ambiguity === 'landing') relation.anchors.upperOccurrence = ['high', 'verb'];
  else relation.priorAnchors = { source: ['verb', 'low'] };
  const replay = play(record);
  const derived = getFrameRelations(replay.replayDerivationFrames[1], replay.derivationReplayPlan.stages[1], record.derivationStages[0].workspaceForest)[1];
  assert.equal(derived.unprovenNewLandingNodeId, undefined);
  assert.equal(derived.recoveredMovement, undefined);
  assert(!replay.relationRenderPlan.frames[1].items.some(item => item.kind === 'trajectory' && item.relationRef.relationIndex === 1));
  assert(visible(replay.playbackSteps.at(-1), 'high'), 'the authored completed occurrence remains inspectable');
});

describe('Replay movement moments', () => {
  const fixture = JSON.parse(readFileSync(new URL('../fixtures/replay-regressions/claim-beside-movement.json', import.meta.url), 'utf8'));
  const replay = prepareReplay({ ...structuredClone(fixture), includePlayback: true }), steps = replay.playbackSteps;
  const moment = relationIndex => steps.findIndex(step => step.replayKind === 'relation'
    && step.replayRelationIdentity?.stageIndex === 1 && step.replayRelationIdentity.relationIndex === relationIndex);
  const firstShown = id => steps.findIndex(step => frameStructure(step).displayed.has(id));

  test('a claim naming a moved subject leaves the matrix clause to construction and the subject to its movement (04-en-raising-control-mix)', () => {
    for (const id of ['aSeems', 'aSeemsVP', 'aFiniteI', 'aMatrixIbar', 'aRootCP']) {
      const step = steps[firstShown(id)];
      assert.equal(step.replayKind, 'micro', `${id} first appears at its own construction step, not at ${step.replayKind} ${step.operation}`);
      assert.ok([id, `${id}::__leaf`].includes(step.targetNodeId), `${id} first appears at the step that builds it`);
    }
    const movement = moment(1), landing = frameStructure(steps[movement]);
    assert.deepEqual(landing.children.get('aMatrixIP'), ['aCommittee', 'aMatrixIbar'], 'the subject lands beside the matrix I′');
    assert.equal(landing.parent.get('aCommitteeTrace'), 'aPerfectIP');
    assert.ok(firstShown('aSeems') < moment(0), 'raising selection plays once seems exists');
    const licensing = moment(2), before = frameStructure(steps[licensing - 1]), after = frameStructure(steps[licensing]);
    assert.deepEqual([...after.displayed].filter(id => !before.displayed.has(id)), [], 'the licensing claim adds no syntax');
    assert.deepEqual([...checkParentAfterChildren(replay), ...checkNoEarlyReveal(replay), ...checkRelationMoments(replay, fixture),
      ...checkStepSemantics(replay, fixture), ...checkMarkPersistence(replay, fixture)], []);
  });

  const read = name => JSON.parse(readFileSync(new URL(`../fixtures/replay-regressions/${name}.json`, import.meta.url), 'utf8'));
  const prepare = record => prepareReplay({ ...structuredClone(record), includePlayback: true });
  const momentOf = (steps, stage, relation) => steps.findIndex(step => step.replayKind === 'relation'
    && step.replayRelationIdentity.stageIndex === stage && step.replayRelationIdentity.relationIndex === relation);
  const paths = (step, key) => (step.replayRelationLinks ?? []).filter(link => link.renderFamily === 'trajectory' && link.authoredRelationKey === key)
    .map(link => `${link.sourceNodeId}>${link.targetNodeId}`).sort();
  const planPaths = (replay, stage, relation) => (replay.relationRenderPlan.frames[stage]?.items ?? []).filter(item => item.kind === 'trajectory'
    && planItemRelationRefs(item).some(ref => ref.stageIndex === stage && ref.relationIndex === relation))
    .map(item => `${item.sourceNodeId}>${item.targetNodeId}`).sort();

  test('a movement introduces its landing and path at its own moment when a later claim recovers movement into that landing', () => {
    const fixture = read('landing-claimed-again'), replay = prepare(fixture), steps = replay.playbackSteps;
    const moment = momentOf(steps, 11, 0), chain = momentOf(steps, 11, 1);
    assert.equal(chain, moment + 1, 'the chain claim is the next moment');
    const before = frameStructure(steps[moment - 1]), at = frameStructure(steps[moment]);
    assert.equal(before.displayed.has('who4'), false);
    assert.equal(before.displayed.has('mcbar'), false);
    assert.notEqual(before.nodes.get('who3').data.silent, true, 'the source keeps its pronunciation before the moment');
    assert.equal(at.parent.get('who4'), 'mCP');
    assert.equal(at.parent.get('mcbar'), 'mCP');
    assert.equal(at.parent.get('mTP'), 'mcbar');
    assert.equal(at.nodes.get('who3').data.silent, true);
    assert.deepEqual(paths(steps[moment], '11:0'), ['who3>who4']);
    assert.equal(frameStructure(steps[chain]).key, at.key, 'the chain claim adds no syntax');
    assert.deepEqual(paths(steps[chain], '11:1'), ['who1>who4', 'who2>who4']);
    assert.deepEqual(checkStepSemantics(replay, fixture), []);
  });

  test('a displacement is read from structure, whatever its claim calls its fields', () => {
    // The Hungarian subject topicalization names its occurrences topic,
    // intermediateTrace and movingNP. No wording proves movement; the stage
    // difference does: d_pi keeps its id and slot, and its new copy d_ptop lands
    // in the topic phrase.
    const { cases: [fixture] } = read('unnamed-movement-roles'), replay = prepare(fixture), steps = replay.playbackSteps;
    const moment = momentOf(steps, 2, 0), at = frameStructure(steps[moment]), before = frameStructure(steps[moment - 1]);
    assert.equal(before.displayed.has('d_ptop'), false);
    assert.equal(at.parent.get('d_ptop'), 'd_topp');
    assert.equal(at.nodes.get('d_pi').data.silent, true);
    assert.deepEqual(planPaths(replay, 2, 0), ['d_pi>d_ptop']);
    assert.deepEqual(paths(steps[moment], '2:0'), ['d_pi>d_ptop']);
    assert.deepEqual(steps[moment].movementDiagnostics ?? [], []);
    assert.deepEqual(checkMovementUnrendered(replay, fixture), []);
  });

  test('listed landings pair with the listed sources they command, including occurrences of one shared lineage', () => {
    const { cases: [, fixture] } = read('unnamed-movement-roles'), replay = prepare(fixture), steps = replay.playbackSteps;
    const edges = momentOf(steps, 3, 0), subjects = momentOf(steps, 5, 0);
    assert.deepEqual(paths(steps[edges], '3:0'), ['whatObject>whatBuyEdge', 'whatSellObject>whatSellEdge']);
    assert.deepEqual(planPaths(replay, 3, 0), ['whatObject>whatBuyEdge', 'whatSellObject>whatSellEdge']);
    assert.deepEqual(steps[edges].movementDiagnostics ?? [], [], 'the copies are no longer ambiguous');
    assert.deepEqual(paths(steps[subjects], '5:0'), ['john>johnSubject', 'mary>marySubject']);
    for (const [moment, landings] of [[edges, ['whatBuyEdge', 'whatSellEdge']], [subjects, ['johnSubject', 'marySubject']]]) {
      const before = frameStructure(steps[moment - 1]), at = frameStructure(steps[moment]);
      landings.forEach(id => assert.equal(before.displayed.has(id), false, `${id} waits for its moment`));
      landings.forEach(id => assert.equal(at.displayed.has(id), true, `${id} appears at its moment`));
    }
    assert.deepEqual(checkMovementUnrendered(replay, fixture), [],
      'the shared identity of stage 2 names a new pronounced occurrence but displaces none');
  });

  describe('Paired movement', () => {
    const fixture = JSON.parse(readFileSync(new URL('../fixtures/replay-regressions/paired-retained-movement.json', import.meta.url), 'utf8'));

    test('one claim moving two retained occurrences introduces both landings at its own moment', () => {
      const replay = prepareReplay({ ...fixture, includePlayback: true });
      const steps = replay.playbackSteps;
      const moment = steps.findIndex(step => step.replayKind === 'relation'
        && step.replayRelationIdentity?.stageIndex === 4 && step.replayRelationIdentity.relationIndex === 0);
      assert.ok(moment > 0, 'subject A-movement has its own moment');
      for (const landing of ['j2', 'm2']) {
        steps.slice(0, moment).forEach((step, index) => assert.ok(!(step.replayVisibleNodeIds ?? []).includes(landing),
          `${landing} is visible at step ${index + 1}, before its movement`));
        assert.ok(steps[moment].replayVisibleNodeIds.includes(landing), `${landing} appears at its movement`);
      }
      const paths = replay.relationRenderPlan.frames.flatMap(frame => frame.items).filter(item => item.kind === 'trajectory'
        && item.relationRef?.stageIndex === 4 && item.relationRef.relationIndex === 0);
      assert.deepEqual([...new Set(paths.map(item => `${item.sourceNodeId}->${item.targetNodeId}`))].sort(), ['j1->j2', 'm1->m2']);
    });
  });
});
