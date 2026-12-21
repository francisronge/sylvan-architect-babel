import assert from 'node:assert/strict';
import test from 'node:test';
import { rawCases } from '../docs/design/visual-relations-lab-cards.ts';

import { buildDerivationReplayPlan } from '../derivationReplayPlan.js';
import { applyPreFrontingSentenceInitialCasing, maybeLowercaseSentenceInitialFunctionSurface } from '../replay/replayCasing.ts';
import { adaptDerivationStagesForReplay } from '../replay/authoredFrames.ts';
import { buildPlaybackStepsFromDerivationFrames } from '../replay/replayCompiler.ts';
import { buildResolvedLinkChainIndices, buildResolvedLinkTraceIndexMap } from '../replay/movementIndices.ts';
import { collectPronouncedLeafNodeIdsInOrder } from '../replay/syntaxForest.ts';
import {
  buildTraceDisplayLabel,
  formatAuthoredWitnessSurface,
  isDisplayTraceLabel,
  isTraceLike
} from '../replay/replaySurfaceNotation.ts';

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

const playback = (card) => applyPreFrontingSentenceInitialCasing(
  buildPlaybackStepsFromDerivationFrames({
    frames: adaptDerivationStagesForReplay(card.derivationStages || []),
    sentence: card.sentence,
    replayPlan: buildDerivationReplayPlan({ derivationStages: card.derivationStages || [] })
  }
  ),
  card.sentence
);

/** The chain index each occurrence shows: on its own text or label, or on the
 * label of the indexed phrase it lies inside. */
const occurrenceChainIndices = (forest, links, stepIndex) => {
  const { terminals, phrases } = buildResolvedLinkChainIndices(forest, links, stepIndex);
  const shown = new Map();
  const visit = (node, inherited) => {
    const own = terminals.get(node.id) ?? phrases.get(node.id);
    shown.set(node.id, own ?? inherited);
    (node.children || []).forEach(child => visit(child, phrases.get(node.id) ?? inherited));
  };
  forest.forEach(root => visit(root, undefined));
  return { terminals, phrases, shown };
};

const cardNamed = (rawCases, title) => {
  const card = rawCases.find((candidate) => candidate.title === title);
  assert.ok(card, `missing Atlas card: ${title}`);
  return card;
};

const exactRelationStepIndex = (steps, stageIndex, relationIndex) => steps.findIndex((step) => (
  step.replayKind === 'relation'
  && step.replayRelationIdentity?.stageIndex === stageIndex
  && step.replayRelationIdentity?.relationIndex === relationIndex
));

const isTraceSurface = (value) => /^t(?:[₀-₉]+|[_-](?:\{?[A-Za-z0-9]+\}?|\[[A-Za-z0-9]+\]|\([A-Za-z0-9]+\))|\p{Lm}+)?$/u.test(
  String(value || '').trim()
);

const visibleTraceSurfaces = (step) => {
  const visibleIds = new Set(step?.replayVisibleNodeIds || []);
  return collectNodes(step?.replayCanvasData, [])
    .filter((node) => !(node.children || []).length)
    .filter((node) => visibleIds.has(String(node.id || '')))
    .map((node) => String(node.word || node.label || '').trim())
    .filter(isTraceSurface);
};

test('registered name normalization preserves every covert movement moment and visible tree', () => {
  const cards = rawCases.filter(card => card.derivationStages?.some(stage =>
    stage.relations.some(relation => relation.relation === 'QuantifierRaising')));
  assert.ok(cards.length > 0);
  const visibleFrames = steps => steps.map(step => ({
    kind: step.replayKind, stage: step.replayFrameIndex,
    relationIndex: step.replayRelationIdentity?.relationIndex,
    visible: step.replayVisibleNodeIds,
    tree: collectNodes(step.replayCanvasData, []).map(node => ({
      id: node.id, children: node.children?.map(child => child.id),
      label: node.label, word: node.word, silent: node.silent
    }))
  }));
  for (const card of cards) {
    const expected = visibleFrames(playback(card));
    for (const name of ['QUANTIFIERRAISING', '  QuantifierRaising  ']) {
      const changed = structuredClone(card);
      changed.derivationStages.forEach(stage => stage.relations.forEach(relation => {
        if (relation.relation === 'QuantifierRaising') relation.relation = name;
      }));
      assert.deepEqual(visibleFrames(playback(changed)), expected, `${card.title}: ${name}`);
    }
  }
});

test('PF spell-out and the archived ACD composition reveal tree changes only at their owning relation moment', () => {

  const spelloutSteps = playback(cardNamed(rawCases, 'Phrasal Spell-Out'));
  const spelloutIndex = exactRelationStepIndex(spelloutSteps, 1, 0);
  assert.ok(spelloutIndex > 0);
  const spelloutBefore = collectNodes(spelloutSteps[spelloutIndex - 1].replayCanvasData, [])
    .find((candidate) => candidate.id === 'n_mira_phrasal_spellout');
  const spelloutAtRelation = collectNodes(spelloutSteps[spelloutIndex].replayCanvasData, [])
    .find((candidate) => candidate.id === 'n_mira_phrasal_spellout');
  assert.equal(spelloutBefore?.word || spelloutBefore?.label, '√MIRA');
  assert.equal(spelloutAtRelation?.word || spelloutAtRelation?.label, 'Mirának');

  const acdSteps = playback(cardNamed(rawCases, 'Antecedent-Contained Deletion'));
  const acdIndex = exactRelationStepIndex(acdSteps, 1, 0);
  assert.ok(acdIndex > 0);
  assert.equal(
    new Set(acdSteps[acdIndex - 1].replayVisibleNodeIds).has('qp_high_acd'),
    false,
    'the LF landing must not be constructed before QuantifierRaising'
  );
  assert.equal(
    new Set(acdSteps[acdIndex].replayVisibleNodeIds).has('qp_high_acd'),
    true,
    'QuantifierRaising owns the covert QP transition'
  );
});

test('reported movement cards base-generate lexical material before any trace exists', () => {
  for (const title of [
    'Anti-Locality (too short)',
    'Anti-Locality (facilitated)',
    'Improper Movement (CP origin)',
    'Remnant Movement',
    'Across-the-Board Movement'
  ]) {
    const baseMicrosteps = playback(cardNamed(rawCases, title)).filter((step) => (
      step.replayFrameIndex === 0 && step.replayKind === 'micro'
    ));
    assert.ok(baseMicrosteps.length > 0, `${title}: missing explicit base-generation microsteps`);
    baseMicrosteps.forEach((step) => {
      assert.equal(isTraceSurface(step.targetLabel), false, `${title}: selected trace ${step.targetLabel}`);
      assert.equal(
        (step.sourceLabels || []).some(isTraceSurface),
        false,
        `${title}: built a trace source before movement`
      );
    });
  }

  for (const title of ['Anti-Locality (too short)', 'Anti-Locality (facilitated)']) {
    const antiLocalitySteps = playback(cardNamed(rawCases, title));
    const headMovementIndex = exactRelationStepIndex(antiLocalitySteps, 1, 0);
    const phraseMovementIndex = exactRelationStepIndex(antiLocalitySteps, 2, 0);
    assert.ok(headMovementIndex > 0, `${title}: missing HeadMove relation step`);
    assert.ok(phraseMovementIndex > headMovementIndex, `${title}: missing later AMove relation step`);
    assert.deepEqual(
      visibleTraceSurfaces(antiLocalitySteps[headMovementIndex - 1]),
      [],
      `${title}: no trace may exist before HeadMove`
    );
    assert.deepEqual(
      visibleTraceSurfaces(antiLocalitySteps[headMovementIndex]),
      ['t₁'],
      `${title}: HeadMove must introduce only numeric trace t₁`
    );
    assert.deepEqual(
      visibleTraceSurfaces(antiLocalitySteps[phraseMovementIndex - 1]),
      ['t₁'],
      `${title}: the DP trace must remain absent before AMove`
    );
    assert.deepEqual(
      visibleTraceSurfaces(antiLocalitySteps[phraseMovementIndex]),
      ['t₁', 't₂', 't₂'],
      `${title}: AMove must add only the numeric DP trace chain t₂`
    );
  }

  const improperSteps = playback(cardNamed(rawCases, 'Improper Movement (CP origin)'));
  assert.deepEqual(
    improperSteps.filter((step) => step.replayFrameIndex === 1).map((step) => step.replayKind),
    ['relation', 'macro'],
    'the movement stage must not destroy and structurally rebuild the completed base tree'
  );
  assert.deepEqual(
    improperSteps.filter((step) => step.replayFrameIndex === 2).map((step) => step.replayKind),
    ['relation', 'macro'],
    'the diagnostic stage must judge the existing chain without rebuilding syntax'
  );
  const improperMovementIndex = exactRelationStepIndex(improperSteps, 1, 0);
  const beforeImproperMovement = improperSteps[improperMovementIndex - 1];
  assert.equal(beforeImproperMovement.replayUsesFutureLayoutScaffold, true);
  assert.equal(
    findNode([beforeImproperMovement.replayCanvasData], 'cp_clause_high_improper_cp')?.replayLayoutOnly,
    true,
    'the future matrix landing must reserve geometry without becoming visible'
  );
  for (const nodeId of [
    'n_mia_improper_cp',
    'v_believed_improper_cp',
    'n_noa_low_improper_cp',
    'v_left_low_improper_cp'
  ]) {
    assert.equal(
      beforeImproperMovement.replayVisibleNodeIds?.includes(nodeId),
      true,
      `Improper Movement dropped ${nodeId} before its relation moment`
    );
  }
});

test('movement trace display accepts numeric indices only', () => {
  assert.equal(isTraceLike('tᵥ'), true, 'legacy letter-subscript surfaces must still be recognized as traces');
  assert.equal(buildTraceDisplayLabel('v'), 't', 'the renderer must never synthesize a letter-indexed trace');
  assert.equal(buildTraceDisplayLabel('ᵥ'), 't');
  assert.equal(formatAuthoredWitnessSurface('tᵥ'), 'tᵥ');
  assert.equal(formatAuthoredWitnessSurface('tᵥ', '2'), 'tᵥ');
  assert.equal(isDisplayTraceLabel('tᵥ'), false);
  assert.equal(isDisplayTraceLabel('t₂'), true);

  const final = playback(cardNamed(rawCases, 'Anti-Locality (too short)')).at(-1);
  const legacyForest = structuredClone(final.replayCanvasData);
  const legacyHeadTrace = findNode([legacyForest], 'v_photographs_low_anti_short');
  assert.ok(legacyHeadTrace);
  legacyHeadTrace.word = 'tᵥ';
  const legacyIndexMap = buildResolvedLinkTraceIndexMap(
    [legacyForest],
    final.replayRelationLinks,
    Number.MAX_SAFE_INTEGER
  );
  assert.equal(
    legacyIndexMap.get('v_photographs_low_anti_short'),
    '1',
    'legacy letter indices must yield to the numeric movement-chain fallback'
  );
});

test('Identity reserves one authored outer-wrapper layout across its movement boundaries', () => {
  const steps = playback(cardNamed(rawCases, 'Identity / Copy Chain'));
  const checkpoints = [
    steps.find((step) => step.replayFrameIndex === 0 && step.replayKind === 'macro'),
    steps.find((step) => step.replayFrameIndex === 1 && step.replayKind === 'relation'),
    steps.find((step) => step.replayFrameIndex === 2 && step.replayKind === 'macro'),
    steps.find((step) => step.replayFrameIndex === 3 && step.replayKind === 'relation'),
    steps.find((step) => (
      step.replayFrameIndex === 4
      && step.replayKind === 'relation'
      && step.replayRelationIdentity?.relationIndex === 0
    ))
  ];
  assert.ok(checkpoints.every(Boolean), 'Identity is missing a stage-boundary checkpoint');
  checkpoints.slice(0, -1).forEach((step) => {
    assert.equal(step.replayUsesFutureLayoutScaffold, true);
  });
  assert.equal(checkpoints.at(-1).replayUsesFutureLayoutScaffold, false);

  const baseStep = checkpoints[0];
  assert.equal(findNode([baseStep.replayCanvasData], 'cp_identity')?.replayLayoutOnly, true);
  assert.equal(findNode([baseStep.replayCanvasData], 'dp_book_high')?.replayLayoutOnly, true);
  assert.equal(baseStep.replayVisibleNodeIds?.includes('cp_identity'), false);
  assert.equal(baseStep.replayVisibleNodeIds?.includes('dp_book_high'), false);
  assert.equal(findNode([baseStep.replayCanvasData], 'd_book_file_trace')?.word, 'Which');
  assert.notEqual(findNode([baseStep.replayCanvasData], 'd_book_file_trace')?.silent, true);
});

test('Across-the-Board reserves its matrix wrapper before the shared movement appears', () => {
  const steps = playback(cardNamed(rawCases, 'Across-the-Board Movement'));
  const checkpoints = [
    steps.find((step) => step.replayFrameIndex === 0 && step.replayKind === 'macro'),
    steps.find((step) => step.replayFrameIndex === 1 && step.replayKind === 'relation'),
    steps.find((step) => step.replayFrameIndex === 2 && step.replayKind === 'macro')
  ];
  assert.ok(checkpoints.every(Boolean), 'Across-the-Board is missing a stage-boundary checkpoint');
  assert.equal(checkpoints[0].replayUsesFutureLayoutScaffold, true);
  assert.equal(checkpoints[1].replayUsesFutureLayoutScaffold, true);
  assert.equal(checkpoints[2].replayUsesFutureLayoutScaffold, false);

  const baseStep = checkpoints[0];
  assert.equal(findNode([baseStep.replayCanvasData], 'tp_atb')?.replayLayoutOnly, true);
  assert.equal(findNode([baseStep.replayCanvasData], 'dp_who_atb')?.replayLayoutOnly, true);
  assert.equal(baseStep.replayVisibleNodeIds?.includes('tp_atb'), false);
  assert.equal(baseStep.replayVisibleNodeIds?.includes('dp_who_atb'), false);
});

test('named Atlas regressions keep traces, movement hosts, casing, and copy states honest', () => {
  assert.equal(
    maybeLowercaseSentenceInitialFunctionSurface({
      surface: 'That',
      sentenceInitialSurface: 'That',
      nodeId: 'complementizer',
      parentLabel: 'C',
      visibleOvertLeafIds: ['matrix-subject', 'matrix-verb', 'complementizer']
    }),
    'that',
    'an input-initial complementizer is lowercase while its CP remains a complement'
  );
  for (const [title, nodeId, expectedSurface] of [
    ['Agree / Feature Valuation', 'd_girls', 'The'],
    ['Multiple Agree', 'd_we_multiple_agree', 'We'],
    ['Anti-Locality (too short)', 'd_the_high_anti_short', 'the'],
    ['Feature Sharing', 'd_feature_sharing', 'The'],
    ['Case Assignment / Feature Collection', 'p_case_assignment', 'Af'],
    ['Deletion (structured DP)', 'd_the_deletion_contrast__silent', 'The']
  ]) {
    const lexicalStep = playback(cardNamed(rawCases, title)).find((step) => step.targetNodeId === nodeId);
    assert.equal(lexicalStep?.targetLabel, expectedSurface, `${title}: lexical selection casing drifted`);
    assert.deepEqual(lexicalStep?.sourceLabels, [expectedSurface], `${title}: replay source casing drifted`);
  }

  const multipleAgree = cardNamed(rawCases, 'Multiple Agree');
  const multipleAgreeSteps = playback(multipleAgree);
  const multipleAgreeRelationIndex = exactRelationStepIndex(multipleAgreeSteps, 0, 0);
  const multipleAgreeRelationCanvas = multipleAgreeSteps[multipleAgreeRelationIndex]?.replayCanvasData;
  assert.equal(
    collectPronouncedLeafNodeIdsInOrder(multipleAgreeRelationCanvas)[0],
    'd_we_multiple_agree::__leaf',
    'a silent probe must not displace We as the first pronounced relation-frame leaf'
  );
  assert.equal(
    findNode([multipleAgreeRelationCanvas], 'd_we_multiple_agree::__leaf')?.word,
    'We',
    'Multiple Agree must preserve sentence-initial We during its relation frame'
  );

  const embeddedMultipleAgree = cardNamed(rawCases, 'Multiple Agree (embedded clause)');
  const embeddedMultipleAgreeSteps = playback(embeddedMultipleAgree);
  const embeddedMultipleAgreeRelationIndex = exactRelationStepIndex(embeddedMultipleAgreeSteps, 1, 0);
  assert.equal(
    findNode(
      [embeddedMultipleAgreeSteps[embeddedMultipleAgreeRelationIndex]?.replayCanvasData],
      'd_we_multiple_agree_embedded::__leaf'
    )?.word,
    'we',
    'embedded noninitial we must remain lowercase'
  );

  for (const title of ['Dependent Case (low)', 'Dependent Case (high)']) {
    const dependentCase = cardNamed(rawCases, title);
    const subjectLeafId = title.endsWith('(low)')
      ? 'd_aya_low_dependent_case::__leaf'
      : 'd_aya_high_dependent_case::__leaf';
    const steps = playback(dependentCase);
    const relationCanvas = steps[exactRelationStepIndex(steps, 0, 0)]?.replayCanvasData;
    assert.equal(
      collectPronouncedLeafNodeIdsInOrder(relationCanvas)[0],
      subjectLeafId,
      `${title}: Aya must remain the first pronounced leaf`
    );
    assert.equal(findNode([relationCanvas], subjectLeafId)?.word, 'Aya', `${title}: Aya casing drifted`);
  }

  const cyclicLinearization = cardNamed(rawCases, 'Cyclic Linearization / Edge Movement');
  const cyclicConflict = cardNamed(rawCases, 'Cyclic Linearization / Order Conflict');
  const cyclicConflictSteps = playback(cyclicConflict);
  const cyclicConflictMovementIndex = exactRelationStepIndex(cyclicConflictSteps, 1, 0);
  assert.ok(cyclicConflictSteps[cyclicConflictMovementIndex]?.replayVisibleNodeIds?.includes('cp_cyclic_conflict'));
  assert.equal(cyclicConflictSteps.slice(0, cyclicConflictMovementIndex).some((step) => (
    ['Project', 'ExternalMerge'].includes(String(step.operation || ''))
    && String(step.targetNodeId || '').replace(/::__leaf$/, '') === 'cp_cyclic_conflict'
  )), false);

  const orderingCases = [
    ['Remnant Escape / Pseudogapping', 0, 0, 'tbar_pseudogapping']
  ];
  for (const [title, stageIndex, relationIndex, laterTargetId] of orderingCases) {
    const steps = playback(cardNamed(rawCases, title));
    const relationStepIndex = exactRelationStepIndex(steps, stageIndex, relationIndex);
    const laterStructuralStepIndex = steps.findIndex((step) => (
      ['Project', 'ExternalMerge'].includes(String(step.operation || ''))
      && String(step.targetNodeId || '').replace(/::__leaf$/, '') === laterTargetId
    ));
    assert.ok(relationStepIndex >= 0, `${title}: missing movement relation step`);
    assert.ok(laterStructuralStepIndex > relationStepIndex, `${title}: ancestor appeared before movement`);
  }
  const remnantSteps = playback(cardNamed(rawCases, 'Remnant Movement'));
  assert.ok(exactRelationStepIndex(remnantSteps, 1, 0) >= 0);
  assert.equal(
    remnantSteps.some((step) => step.replayFrameIndex === 1 && step.replayKind === 'micro'),
    false,
    'the evacuation stage must move the completed base object without rebuilding syntax'
  );

  const cyclicSteps = playback(cyclicLinearization);
  const cyclicMovementIndex = exactRelationStepIndex(cyclicSteps, 1, 0);
  assert.equal(cyclicSteps[cyclicMovementIndex]?.targetNodeId, 'dp_which_book_cyclic_licensed_high');
  assert.ok(cyclicSteps[cyclicMovementIndex]?.replayVisibleNodeIds?.includes('cp_cyclic_licensed'));
  assert.equal(cyclicSteps.slice(0, cyclicMovementIndex).some((step) => (
    ['Project', 'ExternalMerge'].includes(String(step.operation || ''))
    && String(step.targetNodeId || '').replace(/::__leaf$/, '') === 'cp_cyclic_licensed'
  )), false);
  const cyclicOrderingIndex = exactRelationStepIndex(cyclicSteps, 2, 0);
  assert.ok(cyclicOrderingIndex > cyclicMovementIndex);
  assert.equal(cyclicSteps[cyclicMovementIndex]?.detailBlocks?.some((block) => (
    block.lines?.some((line) => /ordering/i.test(line))
  )), false);

  for (const [title, relationOperation, leafId, expectedSurface] of [
    [
      'Cyclic Linearization / Edge Movement',
      'AbarMove',
      'd_which_cyclic_licensed_edge::__leaf',
      'which'
    ],
    [
      'Intervention / Relativized Minimality',
      'Intervention',
      'd_what_intervention_low__silent',
      't₂'
    ]
  ]) {
    const steps = playback(cardNamed(rawCases, title));
    const relationStepIndex = steps.findIndex((step) => step.operation === relationOperation);
    assert.ok(relationStepIndex >= 0, `${title}: missing ${relationOperation} relation step`);
    const sourceFrameIndex = steps[relationStepIndex].sourceFrameIndex;
    const retainedSurfaces = steps
      .slice(relationStepIndex)
      .filter((step) => step.sourceFrameIndex === sourceFrameIndex)
      .filter((step) => step.replayVisibleNodeIds?.includes(leafId))
      .filter((step) => collectPronouncedLeafNodeIdsInOrder(step.replayCanvasData)
        .find((nodeId) => step.replayVisibleNodeIds?.includes(nodeId)) !== leafId)
      .map((step) => findNode([step.replayCanvasData], leafId))
      .filter(Boolean)
      .map((leaf) => String(leaf.word || leaf.label || '').trim());
    assert.ok(retainedSurfaces.length > 1, `${title}: expected a post-relation replay state`);
    assert.deepEqual(
      [...new Set(retainedSurfaces)],
      [expectedSurface],
      `${title}: a retained noninitial occurrence changed case after its relation moment`
    );
  }

  const headMovement = cardNamed(rawCases, 'Head Movement');
  assert.equal(findNode(headMovement.derivationStages[0].workspaceForest, 't_head_trace')?.word, 'did');
  assert.equal(findNode(headMovement.derivationStages[1].workspaceForest, 'c_head_did')?.word, 'Did');
  const uppercaseBaseHeadMovement = structuredClone(headMovement);
  findNode(uppercaseBaseHeadMovement.derivationStages[0].workspaceForest, 't_head_trace').word = 'Did';
  const uppercaseBaseHeadSteps = playback(uppercaseBaseHeadMovement);
  // The sentence capital belongs to the C landing. The old display gave the T
  // head 'Did' while it was the first visible word and 'did' once the subject
  // preceded it, a case flip on a head that had not moved.
  assert.equal(
    uppercaseBaseHeadSteps.find((step) => step.targetNodeId === 't_head_trace')?.targetLabel,
    'did',
    'an uppercase authored head waiting to move is lowercase from its selection'
  );
  const headAfterSubjectSelection = uppercaseBaseHeadSteps.find((step) => (
    step.replayFrameIndex === 0
    && step.replayVisibleNodeIds?.includes('subj_noa_n::__leaf')
    && step.replayVisibleNodeIds?.includes('t_head_trace::__leaf')
  ));
  assert.ok(headAfterSubjectSelection, 'the subject and lower head must become visible together');
  assert.equal(
    findNode([headAfterSubjectSelection.replayCanvasData], 't_head_trace::__leaf')?.word,
    'did',
    'the head becomes lowercase once the visible subject precedes it'
  );
  const headMovementMoment = uppercaseBaseHeadSteps.find((step) => step.operation === 'HeadMove');
  assert.ok(headMovementMoment, 'head movement must have its own Replay moment');
  assert.equal(
    findNode([headMovementMoment.replayCanvasData], 'c_head_did::__leaf')?.word,
    'Did',
    'the initial landing receives uppercase at its movement moment'
  );
  assert.equal(
    playback(headMovement).find((step) => step.targetNodeId === 't_head_trace')?.targetLabel,
    'did',
    'an explicitly lowercase authored source must retain its authored form'
  );

  const sluicingSteps = playback(cardNamed(rawCases, 'Ellipsis / Sluicing'));
  const completedSluicingBaseStage = sluicingSteps.find((step) => (
    step.replayFrameIndex === 0 && step.replayKind === 'macro'
  ));
  assert.equal(completedSluicingBaseStage?.replayUsesFutureLayoutScaffold, true);
  assert.equal(
    findNode([completedSluicingBaseStage?.replayCanvasData], 'coordp_sluice')?.replayLayoutOnly,
    true,
    'the final wrapper reserves the detached clauses at their composed positions'
  );
  assert.equal(completedSluicingBaseStage?.replayVisibleNodeIds?.includes('coordp_sluice'), false);
  assert.equal(
    collectNodes(completedSluicingBaseStage?.replayCanvasData, [])
      .filter((node) => node.id === 'why_sluice').length,
    1,
    'future layout geometry must not duplicate the current why occurrence'
  );
  assert.ok(
    findNode(
      [findNode([completedSluicingBaseStage?.replayCanvasData], 'vp_sluice_site')],
      'why_sluice'
    ),
    'why must be built in its VP base position before Sluicing'
  );
  assert.equal(
    completedSluicingBaseStage?.replayVisibleNodeIds?.includes('why_sluice_low'),
    false,
    'the lower silent copy must not exist before movement'
  );
  const sluicingMovementIndex = exactRelationStepIndex(sluicingSteps, 1, 0);
  assert.ok(sluicingSteps[sluicingMovementIndex]?.replayVisibleNodeIds?.includes('tp_sluice_antecedent'));
  assert.ok(sluicingSteps[sluicingMovementIndex]?.replayVisibleNodeIds?.includes('tp_sluice_site'));
  for (const nodeId of ['v_knows_sluice', 't_sluice_second']) {
    assert.equal(sluicingSteps[sluicingMovementIndex - 1]?.replayVisibleNodeIds?.some((visibleNodeId) => (
      visibleNodeId === nodeId
      || visibleNodeId.startsWith(`${nodeId}::__`)
      || visibleNodeId === `${nodeId}__silent`
    )), false, `${nodeId} must not be built before Sluicing applies inside the embedded CP`);
    assert.equal(sluicingSteps[sluicingMovementIndex]?.replayVisibleNodeIds?.some((visibleNodeId) => (
      visibleNodeId === nodeId
      || visibleNodeId.startsWith(`${nodeId}::__`)
      || visibleNodeId === `${nodeId}__silent`
    )), false, `${nodeId} must not be introduced by the Sluicing relation`);
  }
  const completedSluicingRelationStage = sluicingSteps.find((step) => (
    step.replayFrameIndex === 1 && step.replayKind === 'macro'
  ));
  assert.equal(completedSluicingRelationStage?.replayUsesFutureLayoutScaffold, true);
  assert.equal(
    findNode([completedSluicingRelationStage?.replayCanvasData], 'coordp_sluice')?.replayLayoutOnly,
    true,
    'the completed sluice reserves the future coordination geometry without exposing it'
  );
  assert.equal(completedSluicingRelationStage?.replayVisibleNodeIds?.includes('coordp_sluice'), false);
  for (const [stageIndex, relationName] of [
    [1, 'AbarMove'],
    [2, 'Ellipsis']
  ]) {
    assert.ok(
      sluicingSteps.some((step) => (
        step.replayRelationIdentity?.stageIndex === stageIndex
        && step.operation === relationName
      )),
      `missing independent ${relationName} moment`
    );
  }
  const completedSluicing = sluicingSteps.findLast((step) => step.sourceFrameIndex === 3);
  assert.ok(completedSluicing?.replayVisibleNodeIds?.includes('v_knows_sluice'));
  assert.ok(completedSluicing?.replayVisibleNodeIds?.includes('coordp_sluice'));

  for (const title of [
    'QR / Covert Scope',
    'QR / Inverse Scope',
    'QR / Clause-Bounded Scope'
  ]) {
    const qrSteps = playback(cardNamed(rawCases, title));
    const completedSurfaceStage = qrSteps.findLast((step) => step.replayFrameIndex === 0);
    const qrRelationIndex = exactRelationStepIndex(qrSteps, 1, 0);
    assert.ok(completedSurfaceStage, `${title}: missing completed surface stage`);
    assert.ok(qrRelationIndex >= 0, `${title}: missing QuantifierRaising relation step`);

    const surfaceNodeIds = new Set(completedSurfaceStage.replayVisibleNodeIds || []);
    qrSteps
      .slice(qrSteps.indexOf(completedSurfaceStage) + 1)
      .filter((step) => step.replayFrameIndex === 1)
      .forEach((step) => {
        const visibleNodeIds = new Set(step.replayVisibleNodeIds || []);
        surfaceNodeIds.forEach((nodeId) => {
          assert.equal(
            visibleNodeIds.has(nodeId),
            true,
            `${title}: ${nodeId} disappeared during ${step.operation}`
          );
        });
      });

    assert.equal(
      qrSteps.slice(qrSteps.indexOf(completedSurfaceStage) + 1, qrRelationIndex).some((step) => (
        ['LexicalSelect', 'Project', 'ExternalMerge'].includes(String(step.operation || ''))
      )),
      false,
      `${title}: Replay base-generated the LF landing before QuantifierRaising`
    );
  }

  const partial = cardNamed(rawCases, 'Partial Copy Deletion (Resumptive D)');
  const partialSteps = playback(partial);
  const partialRelationIndex = exactRelationStepIndex(partialSteps, 1, 0);
  for (const nodeId of ['t_jiu_resumptive_partial_copy', 'disp_zoeng_resumptive_partial_copy']) {
    assert.equal(
      partialSteps.slice(0, partialRelationIndex + 1).some((step) => (
        step.replayVisibleNodeIds?.includes(nodeId)
      )),
      false,
      `${nodeId} must be selected only after the lower vP and object movement are complete`
    );
  }
  const completedUpperSpine = partialSteps.findLast((step) => step.sourceFrameIndex === 2);
  assert.ok(completedUpperSpine?.replayVisibleNodeIds?.includes('t_jiu_resumptive_partial_copy'));
  assert.ok(completedUpperSpine?.replayVisibleNodeIds?.includes('disp_zoeng_resumptive_partial_copy'));
  const neiSelection = partialSteps.find((step) => (
    step.targetNodeId === 'd_nei_resumptive_partial_copy'
  ));
  assert.equal(neiSelection?.targetLabel, 'Nei');
  assert.deepEqual(neiSelection?.sourceLabels, ['Nei']);

  for (const [title, prefix] of [
    ['Parasitic Gap in a Subject Island (connected)', 'licensed'],
    ['Parasitic Gap in a Subject Island (blocked)', 'blocked']
  ]) {
    const islandCard = cardNamed(rawCases, title);
    const islandSteps = playback(islandCard);
    const relationIndex = exactRelationStepIndex(islandSteps, 1, 0);
    assert.equal(
      findNode([islandSteps[relationIndex - 1]?.replayCanvasData], `d_which_pg_island_${prefix}`)?.word,
      'which'
    );
    assert.ok(findNode(
      [islandSteps[relationIndex]?.replayCanvasData],
      `n_real_pg_island_${prefix}`
    ));
  }

  const remnantMovementIndex = remnantSteps.findLastIndex((step) => step.operation === 'RemnantMovement');
  assert.ok(remnantMovementIndex > 0);
  const preFrontingAuf = findNode([remnantSteps[remnantMovementIndex - 1]?.replayCanvasData], 'p_auf_rt::__leaf');
  const frontedAuf = findNode([remnantSteps[remnantMovementIndex]?.replayCanvasData], 'p_auf_rt::__leaf');
  assert.equal(
    preFrontingAuf?.word,
    'auf',
    'the PP-internal source stays lowercase before remnant fronting'
  );
  assert.equal(preFrontingAuf?.label, 'auf', 'pre-fronting lexical data must match its rendered surface');
  assert.equal(
    frontedAuf?.word,
    'Auf',
    'the moved first-position occurrence receives sentence-initial capitalization'
  );
  assert.equal(frontedAuf?.label, 'Auf', 'fronted lexical data must match its rendered surface');

  for (const [title, leafId, lowerSurface, frontedSurface, stageCount] of [
    ['Anti-Locality (too short)', 'd_the_high_anti_short::__leaf', 'the', 'The', 4],
    ['Improper Movement (CP origin)', 'c_that_low_improper_cp', 'that', 'That', 3]
  ]) {
    const steps = playback(cardNamed(rawCases, title));
    const baseStage = steps.findLast((step) => (
      String(step.replayProgressLabel || '').startsWith(`Stage 1/${stageCount}`)
    ));
    const baseOccurrence = findNode([baseStage?.replayCanvasData], leafId);
    const baseSurfaceNode = title === 'Improper Movement (CP origin)'
      ? collectNodes(baseOccurrence, []).find((node) => (node.children || []).length === 0)
      : baseOccurrence;
    assert.equal(
      baseSurfaceNode?.word || baseSurfaceNode?.label,
      lowerSurface,
      `${title}: the pronounced lower occurrence must follow its current position`
    );
    assert.equal(
      findNode(
        [steps.at(-1)?.replayCanvasData],
        title === 'Improper Movement (CP origin)' ? 'c_that_high_improper_cp::__leaf' : leafId
      )?.word,
      frontedSurface,
      `${title}: the landed occurrence must receive sentence-initial case`
    );
  }

  for (const [title, nodeId, expectedSurface] of [
    // Occupant-as-authored: these cards author their vacated occurrences as
    // traces, so the stable authored surface is the trace itself.
    ['Bounding-Node Crossing (complex NP)', 'd_which_cnpc_low', 't₁'],
    ['Improper Movement (CP origin)', 'c_that_low_improper_cp', 't₁'],
    ['Improper Movement (TP origin)', 't_to_low_improper_tp', 't₁']
  ]) {
    const steps = playback(cardNamed(rawCases, title));
    const occurrence = findNode([steps.at(-1)?.replayCanvasData], nodeId);
    assert.equal(
      occurrence?.word || occurrence?.children?.[0]?.word || occurrence?.children?.[0]?.label,
      expectedSurface,
      `${title}: silent lower copy surface drifted`
    );
  }

  const partialMovement = cardNamed(rawCases, 'Partial Copy Deletion');
  const partialMovementSteps = playback(partialMovement);
  const partialMovementRelationIndex = exactRelationStepIndex(partialMovementSteps, 1, 0);
  for (const nodeId of ['c_partial_copy', 'cbar_partial_copy']) {
    assert.ok(partialMovementSteps.slice(0, partialMovementRelationIndex).some((step) => (
      step.replayVisibleNodeIds?.includes(nodeId)
    )));
  }
  assert.equal(partialMovementSteps.slice(0, partialMovementRelationIndex).some((step) => (
    step.replayVisibleNodeIds?.includes('cp_partial_copy')
  )), false);
});

test('Ordered Case Stacking reveals the recipient only at its movement', () => {
  const card = cardNamed(rawCases, 'Ordered Case Stacking');
  const steps = playback(card);
  const minaMoveIndex = exactRelationStepIndex(steps, 2, 0);
  assert.ok(minaMoveIndex > 0);
  assert.equal(steps[minaMoveIndex].operation, 'AbarMove');
  assert.equal(steps[minaMoveIndex - 1].replayVisibleNodeIds.includes('np_mina_high_case_stacking'), false);
  assert.ok(steps[minaMoveIndex].replayVisibleNodeIds.includes('np_mina_high_case_stacking'));
});

test('Atlas replay never exposes or links to layout-only future syntax', () => {

  for (const card of rawCases) {
    for (const step of playback(card)) {
      const visibleNodeIds = new Set(step.replayVisibleNodeIds || []);
      const layoutOnlyNodeIds = new Set(
        collectNodes(step.replayCanvasData, [])
          .filter((node) => (
            node.replayLayoutOnly === true
            || String(node.id || '').startsWith('__babel_future_layout_')
          ))
          .map((node) => String(node.id || ''))
          .filter(Boolean)
      );
      layoutOnlyNodeIds.forEach((nodeId) => {
        assert.equal(
          visibleNodeIds.has(nodeId),
          false,
          `${card.title}: ${nodeId} became visible at replay step ${step.replayStepIndex}`
        );
      });

      for (const link of step.replayRelationLinks || []) {
        const endpointIds = Object.entries(link)
          .filter(([key]) => /NodeIds?$/u.test(key))
          .flatMap(([, value]) => Array.isArray(value) ? value : [value])
          .map((value) => String(value || ''))
          .filter(Boolean);
        endpointIds.forEach((nodeId) => {
          assert.equal(
            layoutOnlyNodeIds.has(nodeId),
            false,
            `${card.title}: relation link targets layout-only node ${nodeId}`
          );
        });
      }
    }
  }
});

test('single-tree movement cards do not inherit detached-workspace scaffolds', () => {
  const checkpoints = [
    ['Bounding-Node Crossing (complex NP)', 0],
    ['Bounding-Node Crossing (wh-island)', 0],
    ['Anti-Locality (too short)', 1],
    ['Anti-Locality (facilitated)', 1],
    ['Improper Movement (TP origin)', 0],
    ['Intervention / Superiority', 0],
    ['Remnant Movement', 1],
    ['Blocked Extraction Diagnostic (temporal adjunct)', 0]
  ];

  for (const [title, replayFrameIndex] of checkpoints) {
    const completedStage = playback(cardNamed(rawCases, title)).find((step) => (
      step.replayFrameIndex === replayFrameIndex && step.replayKind === 'macro'
    ));
    assert.ok(completedStage, `${title}: missing macro frame ${replayFrameIndex}`);
    assert.equal(
      completedStage.replayUsesFutureLayoutScaffold,
      false,
      `${title}: single-tree movement adopted a detached-workspace scaffold`
    );
  }
});

test('Intervention, Roll-up, and Sideward Replay never build later topology early', () => {

  const interventionSteps = playback(cardNamed(rawCases, 'Intervention / Relativized Minimality'));
  const subjectMovementIndex = exactRelationStepIndex(interventionSteps, 1, 0);
  assert.ok(subjectMovementIndex >= 0);
  const subjectMovement = interventionSteps[subjectMovementIndex];
  assert.equal(subjectMovement.replayVisibleNodeIds?.includes('dp_what_intervention_high'), false);
  assert.equal(subjectMovement.replayVisibleNodeIds?.includes('d_what_intervention_high'), false);
  assert.equal(
    findNode([subjectMovement.replayCanvasData], 'dp_what_intervention_high')?.replayLayoutOnly,
    true,
    'the blocked landing may reserve geometry but cannot become current syntax'
  );

  const objectMovementIndex = exactRelationStepIndex(interventionSteps, 2, 0);
  const interventionIndex = exactRelationStepIndex(interventionSteps, 3, 0);
  assert.ok(objectMovementIndex > subjectMovementIndex);
  assert.ok(interventionIndex > objectMovementIndex);
  assert.equal(interventionSteps[objectMovementIndex]?.replayVisibleNodeIds?.includes('dp_what_intervention_high'), true);
  assert.deepEqual(
    interventionSteps[interventionIndex]?.replayCanvasData,
    interventionSteps[interventionIndex - 1]?.replayCanvasData,
    'Intervention must judge the existing chain without changing the tree'
  );

  const rollUpSteps = playback(cardNamed(rawCases, 'Roll-up Movement'));
  for (const stageIndex of [1, 2]) {
    const relationIndex = exactRelationStepIndex(rollUpSteps, stageIndex, 0);
    assert.ok(relationIndex >= 0);
    assert.equal(
      rollUpSteps[relationIndex].replayUsesFutureLayoutScaffold,
      false,
      `roll-up stage ${stageIndex + 1} must use its authored complete tree`
    );
    assert.equal(
      collectNodes(rollUpSteps[relationIndex].replayCanvasData, [])
        .some((node) => String(node.id || '').startsWith('__babel_future_layout_')),
      false
    );
  }

  const sidewardSteps = playback(cardNamed(rawCases, 'Sideward Movement'));
  for (const [stageIndex, usesFutureWrapper] of [[0, false], [1, true]]) {
    const completedStage = sidewardSteps.find((step) => (
      step.replayFrameIndex === stageIndex && step.replayKind === 'macro'
    ));
    assert.ok(completedStage);
    assert.equal(completedStage.replayUsesFutureLayoutScaffold, usesFutureWrapper);
    const futureWrapper = findNode([completedStage.replayCanvasData], 'coordp_sideward_sw');
    assert.equal(usesFutureWrapper ? futureWrapper?.replayLayoutOnly : futureWrapper, usesFutureWrapper ? true : null);
    assert.equal(completedStage.replayVisibleNodeIds?.includes('coordp_sideward_sw'), false);
  }
});

test('Roll-up builds each modifier complement before selecting the head that merges with it', () => {
  const rollUp = cardNamed(rawCases, 'Roll-up Movement');
  const rollUpSteps = playback(rollUp);
  const baseStageSteps = rollUpSteps.filter((step) => step.replayFrameIndex === 0);
  const baseMicrosteps = baseStageSteps
    .filter((step) => step.replayKind === 'micro')
    .map((step) => [step.operation, step.targetNodeId]);

  baseStageSteps.forEach((step) => {
    assert.equal(
      step.replayUsesFutureLayoutScaffold,
      false,
      'base generation must not borrow a future movement landing for layout'
    );
    assert.equal(
      collectNodes(step.replayCanvasData, []).some((node) => node.replayLayoutOnly === true),
      false,
      'base generation must contain no hidden future movement topology'
    );
  });

  assert.deepEqual(baseMicrosteps, [
    ['LexicalSelect', 'n_books_ru'],
    ['Project', 'np_ru'],
    ['LexicalSelect', 'a_red_ru'],
    ['ExternalMerge', 'abar_red_ru'],
    ['Project', 'ap_red_ru'],
    ['LexicalSelect', 'a_big_ru'],
    ['ExternalMerge', 'abar_big_ru'],
    ['Project', 'ap_big_ru'],
    ['LexicalSelect', 'dem_ru'],
    ['ExternalMerge', 'dembar_ru']
  ]);

  const finalMovementIndex = exactRelationStepIndex(rollUpSteps, 3, 0);
  assert.ok(finalMovementIndex > 0);
  for (const step of rollUpSteps.slice(0, finalMovementIndex)) {
    assert.equal(step.replayVisibleNodeIds.includes('demp_ru'), false,
      'the unused unary top shell waits for its owning specifier movement');
  }
  assert.equal(rollUpSteps.some(step => step.replayKind === 'micro'
    && step.targetNodeId === 'demp_ru'), false);
  for (let stageIndex = 0; stageIndex < 3; stageIndex += 1) {
    const completed = rollUpSteps.find(step => step.replayFrameIndex === stageIndex
      && step.replayKind === 'macro');
    assert.ok(completed);
    for (const root of rollUp.derivationStages[stageIndex].workspaceForest) {
      for (const node of collectNodes(root, [])) {
        if (node.id === 'demp_ru') continue;
        assert.ok(completed.replayVisibleNodeIds.includes(node.id),
          `stage ${stageIndex}: deferring the shell must preserve ${node.id}`);
      }
    }
  }
  const finalMovement = rollUpSteps[finalMovementIndex];
  assert.ok(finalMovement.replayVisibleNodeIds.includes('demp_ru'));
  assert.deepEqual(findNode([finalMovement.replayCanvasData], 'demp_ru').children.map(node => node.id),
    ['ap_big_ru_hi', 'dembar_ru']);
});

test('across-the-board chains share one index across every conjunct gap', () => {

  /*
   * One ATB dependency is one chain: every authored source and witness in its
   * anchor arrays carries the same chain index, and every conjunct gap authors
   * the same trace surface. Guards the multi-source indexing repair — the
   * scalar sourceNodeId/witnessNodeId fields hold only the first pair.
   */
  for (const [title, gapLeafIds] of [
    ['Across-the-Board Movement', [
      'd_trace_left_atb__silent',
      'd_trace_right_atb__silent'
    ]],
    ['Across-the-Board Movement (three conjuncts)', [
      'd_trace_lena_atb_three__silent',
      'd_trace_noa_atb_three__silent',
      'd_trace_mira_atb_three__silent'
    ]]
  ]) {
    const steps = playback(cardNamed(rawCases, title));
    const final = steps.at(-1);
    const { shown } = occurrenceChainIndices(
      [final.replayCanvasData],
      final.replayRelationLinks,
      Number.MAX_SAFE_INTEGER
    );
    const indices = gapLeafIds.map((leafId) => shown.get(leafId));
    assert.ok(
      indices.every(Boolean),
      `${title}: every conjunct gap must carry a chain index (got ${JSON.stringify(indices)})`
    );
    assert.equal(
      new Set(indices).size,
      1,
      `${title}: all conjunct gaps must share one chain index (got ${JSON.stringify(indices)})`
    );
    for (const leafId of gapLeafIds) {
      const leaf = findNode([final.replayCanvasData], leafId);
      assert.ok(leaf, `${title}: missing conjunct gap leaf ${leafId}`);
      assert.equal(
        String(leaf.word || leaf.label || '').trim(),
        't₁',
        `${title}: every conjunct gap authors the shared trace surface`
      );
    }
  }
});

test('a gap keeps its own chain index inside a later-moved constituent', () => {

  /*
   * Müller's remnant notation: the fronted VP's vacated copy shows the VP
   * chain's index on its label, while the object gap inside it keeps the
   * object chain's index — [VP t₁ auf den Tisch gelegt]₂ … [DP das Buch]₁ … t₂.
   * Containment never overwrites chain membership.
   */
  const steps = playback(cardNamed(rawCases, 'Remnant Movement'));
  const final = steps.at(-1);
  const { terminals, phrases, shown } = occurrenceChainIndices(
    [final.replayCanvasData],
    final.replayRelationLinks,
    Number.MAX_SAFE_INTEGER
  );
  for (const [phraseId, index] of [['vp_rt_high', '2'], ['vp_rt_low', '2'], ['dp_obj_high', '1'], ['dp_obj_gap', '1']]) {
    assert.equal(phrases.get(phraseId), index, `${phraseId}: a moved phrase shows its chain index on its label`);
  }
  for (const objectGapLeafId of ['d_das_gap__silent', 'n_buch_gap__silent']) {
    assert.equal(
      shown.get(objectGapLeafId),
      '1',
      `${objectGapLeafId}: the object gap belongs to the evacuation chain`
    );
  }
  for (const vpLeafId of [
    'p_auf_low__silent',
    'd_den_low__silent',
    'n_tisch_low__silent',
    'v_gelegt_low__silent'
  ]) {
    assert.equal(
      shown.get(vpLeafId),
      '2',
      `${vpLeafId}: the remnant VP's own material belongs to the fronting chain`
    );
  }
  assert.equal(terminals.size, 0, 'no word repeats a phrase chain index');
});
