import assert from 'node:assert/strict';
import test from 'node:test';
import { prepareReplay } from '../replay/prepareReplay.ts';
import { recoverMovementEvidence } from '../replay/relations/movementEvidence.ts';
import { checkMovementUnrendered } from './helpers/replayContractWarnings.mjs';
import { compileRelationRenderPlan } from '../replay/relations/renderPlanCompiler.ts';
import { dispatchRelationClaims } from '../replay/relations/tier2RelationDispatch.ts';

const node = (id, label, children = [], extra = {}) => ({ id, label, children, ...extra });
const word = (id, label, text, extra = {}) => node(id, label, [], { word: text, ...extra });
const stage = (workspaceForest, relations = []) => ({ statement: 'State', stageRecord: 'Authored state.', relations, workspaceForest });
const moment = (replay, stageIndex, relationIndex) => replay.playbackSteps.find(step => step.replayKind === 'relation'
  && step.replayRelationIdentity?.stageIndex === stageIndex && step.replayRelationIdentity.relationIndex === relationIndex);
const movementCodes = step => (step?.movementDiagnostics ?? []).filter(text => /^MOVEMENT_/u.test(text));

// Sol n4-26 and n4-28 (sol-120-20261026) name the thematic Source of an
// ablative or elative phrase: "source phrase" and "source head" read like
// one end of a movement, but nothing in the claim has a second occurrence.
const ablative = (lineageId) => {
  const phrase = node('ppS', 'PP', [node('npS', 'NP', [word('nS', 'N', 'kütüphaneden')]), node('pS', 'P', [], { silent: true })]);
  const verb = word('vR', 'V', 'al', lineageId ? { lineageId } : {});
  return [node('vp', 'VP', [phrase, verb])];
};
const sourceClaim = { relation: 'source-and-ablative-licensing',
  anchors: { predicate: 'vR', sourcePhrase: 'ppS', caseLicensor: 'pS', caseBearer: 'npS' }, values: { case: 'ablative' } };

test('a claim naming one end alone, with no second occurrence, states no movement', () => {
  const result = recoverMovementEvidence(sourceClaim, ablative(), []);
  assert.deepEqual(result, { diagnostics: [] });
  const record = { sentence: 'kütüphaneden al', derivationStages: [stage(ablative(), [sourceClaim])] };
  const replay = prepareReplay({ ...structuredClone(record), includePlayback: true });
  assert.deepEqual(movementCodes(moment(replay, 0, 0)), []);
  assert.deepEqual(checkMovementUnrendered(replay, record), []);
});

test('one end of a lineage with another occurrence, or a movement name, still asserts movement', () => {
  const copied = ablative('take');
  copied.push(word('vHigh', 'V', 'al', { lineageId: 'take' }));
  assert.equal(recoverMovementEvidence({ ...sourceClaim, anchors: { ...sourceClaim.anchors } }, copied, []).failure,
    'MOVEMENT_ENDPOINTS_UNRESOLVED', 'the anchored verb has another occurrence the claim leaves unnamed');
  assert.equal(recoverMovementEvidence({ ...sourceClaim, relation: 'wh-movement' }, ablative(), []).failure,
    'MOVEMENT_ENDPOINTS_UNRESOLVED');
});

// Sol n3-78 (sol-120-20261026, stage 3): after V-to-I movement, a government
// claim restates the head chain beside the unchanged object trace of another
// chain. Read with that trace as its witness, it asserted a second movement
// with no shared lineage; the earlier claim already draws the chain.
const headChain = (withMovement = true) => {
  const objectTrace = node('objectTrace', 'NP [t]', [], { lineageId: 'operator', silent: true });
  const before = node('ip', 'IP', [node('ibar', 'I′', [word('i', 'I⁰', 'ni-li'),
    node('vp', 'VP', [node('vbar', 'V′', [word('readV', 'V⁰', 'soma', { lineageId: 'read' }), structuredClone(objectTrace)])])])]);
  const after = node('ip', 'IP', [node('ibar', 'I′', [node('complexI', 'I⁰', [word('i', 'I⁰', 'ni-li'), word('readV', 'V⁰', 'soma', { lineageId: 'read' })]),
    node('vp', 'VP', [node('vbar', 'V′', [node('verbTrace', 'V⁰ [t]', [], { lineageId: 'read', silent: true }), structuredClone(objectTrace)])])])]);
  const movement = { relation: 'V-to-I-head-movement', anchors: { landingVerb: 'readV', sourceTrace: 'verbTrace', targetInflection: 'i', resultingHead: 'complexI' },
    priorAnchors: { sourceVerb: 'readV' } };
  const government = { relation: 'head-chain-government', anchors: { raisedHead: 'readV', lowerHeadTrace: 'verbTrace', objectTrace: 'objectTrace' } };
  return { sentence: 'ni-li soma', derivationStages: [stage([before]), stage([after], withMovement ? [movement, government] : [government])] };
};

test('a claim restating a head chain an earlier claim draws, beside another chain\'s trace, asserts no second movement', () => {
  const record = headChain(), replay = prepareReplay({ ...structuredClone(record), includePlayback: true });
  assert.deepEqual(movementCodes(moment(replay, 1, 1)), []);
  assert.deepEqual(checkMovementUnrendered(replay, record), []);
  assert.equal(replay.relationRenderPlan.frames[1].items.filter(item => item.kind === 'trajectory'
    && item.sourceNodeId === 'verbTrace' && item.targetNodeId === 'readV').length, 1, 'the chain is drawn once');
});

test('without the earlier movement claim the restating claim keeps its refusal and the audit reports it', () => {
  const record = headChain(false), replay = prepareReplay({ ...structuredClone(record), includePlayback: true });
  assert.ok(movementCodes(moment(replay, 1, 0)).some(text => text.startsWith('MOVEMENT_LINEAGE_UNPROVEN')));
  assert.ok(checkMovementUnrendered(replay, record).some(found => found.subject === '1:0'));
});

// Sol n3-49 (sol-parts-20261026, stage 6): do-support pronounces T raised
// across the board a stage earlier and lists its lower copies. Nothing of the
// chain moves in that stage; the earlier stage's claim draws the movement.
const doSupportRecord = () => {
  const clause = (suffix, verb) => node(`tp${suffix}`, 'T', [word(`t${suffix}`, 'T[past]', '', { lineageId: 'past', silent: true }), word(`v${suffix}`, 'V', verb)]);
  const coordination = () => node('coord', '&', [clause('Buy', 'buy'), word('and', '&', 'and'), clause('Sell', 'sell')]);
  const before = [node('cp', 'C', [word('cQ', 'C[Q]', '', { silent: true }), coordination()])];
  const raised = spelled => [node('cp', 'C', [node('cHead', 'C', [word('tHigh', 'T[past]', spelled, { lineageId: 'past', ...(spelled ? {} : { silent: true }) }),
    word('cQ', 'C[Q]', '', { silent: true })]), coordination()])];
  const doSupport = { relation: 'do-support', anchors: { finiteHead: 'tHigh', interrogativeHost: 'cQ', lowerTenseOccurrences: ['tBuy', 'tSell'] },
    values: { exponent: 'did' } };
  return { before, raised: raised(''), pronounced: raised('did'), doSupport };
};

test('a later stage listing the unchanged lower copies of an earlier chain asserts no movement', () => {
  const { before, raised, pronounced, doSupport } = doSupportRecord();
  assert.equal(recoverMovementEvidence(doSupport, pronounced, raised).failure, 'MOVEMENT_ENDPOINTS_UNRESOLVED',
    'the resolver refusal remains inspectable');
  const record = { sentence: 'did buy and sell', derivationStages: [stage(before), stage(raised), stage(pronounced, [doSupport])] };
  const replay = prepareReplay({ ...structuredClone(record), includePlayback: true });
  assert.deepEqual(movementCodes(moment(replay, 2, 0)), []);
  assert(!checkMovementUnrendered(replay, record).some(found => found.subject === '2:0'));
});

test('the same claim at the stage that raises T asserts the movement, and listing a copy twice keeps its refusal', () => {
  const { before, raised, pronounced, doSupport } = doSupportRecord();
  // At the raising stage the claim names the landing and every lower copy,
  // so it owns the across-the-board head movement, as it owns the movement
  // when T raises from one clause; wording alone refuses its endpoint list.
  const atRaising = { sentence: 'buy and sell', derivationStages: [stage(before), stage(raised, [doSupport])] };
  const raisingReplay = prepareReplay({ ...structuredClone(atRaising), includePlayback: true });
  assert.equal(recoverMovementEvidence(doSupport, raised, before).failure, 'MOVEMENT_ENDPOINTS_UNRESOLVED');
  assert.deepEqual(raisingReplay.relationRenderPlan.frames[1].items.filter(item => item.kind === 'trajectory')
    .map(item => `${item.sourceNodeId}->${item.targetNodeId} ${item.trajectoryKind}`), ['tBuy->tHigh head', 'tSell->tHigh head']);
  assert.deepEqual(movementCodes(moment(raisingReplay, 1, 0)), []);
  assert.deepEqual(checkMovementUnrendered(raisingReplay, atRaising), []);
  const repeated = { ...doSupport, anchors: { ...doSupport.anchors, lowerTenseOccurrences: ['tBuy', 'tBuy'] } };
  const twice = { sentence: 'did buy and sell', derivationStages: [stage(before), stage(raised), stage(pronounced, [repeated])] };
  assert.ok(movementCodes(moment(prepareReplay({ ...structuredClone(twice), includePlayback: true }), 2, 0))
    .some(text => text.startsWith('MOVEMENT_ENDPOINTS_UNRESOLVED')));
});

// Sol n4-20 (sol-parts-20261026, stage 3): a pied-piping claim names the
// relative phrase the stage's earlier claim moves, and material inside it.
const piedPiping = (withMovement = true) => {
  const subject = () => node('subj', 'NP', [node('poss', 'NP', [word('rel', 'N', 'której')]), word('n', 'N', 'syn')], { lineageId: 'son' });
  const verbPhrase = () => node('ibar', 'I′', [word('i', 'I', '', { silent: true }), word('v', 'V', 'wyjechał')]);
  const before = [node('ip', 'IP', [subject(), verbPhrase()])];
  const after = [node('cp', 'CP', [subject(), node('cbar', 'C′', [word('c', 'C', '', { silent: true }),
    node('ip', 'IP', [node('subjTrace', 'NP', [], { lineageId: 'son', silent: true }), verbPhrase()])])])];
  const movement = { relation: 'A_bar_movement', anchors: { landing: 'subj', sourceTrace: 'subjTrace', landingClause: 'cp' }, priorAnchors: { source: 'subj' } };
  const piped = { relation: 'pied_piping', anchors: { relativeOperator: 'poss', movedPhrase: 'subj', possessedHead: 'n' } };
  return { sentence: 'której syn wyjechał', derivationStages: [stage(before), stage(after, withMovement ? [movement, piped] : [piped])] };
};

test('a claim naming only the landing an earlier claim of its stage moves asserts no second movement', () => {
  const record = piedPiping(), replay = prepareReplay({ ...structuredClone(record), includePlayback: true });
  assert.deepEqual(movementCodes(moment(replay, 1, 1)), []);
  assert.deepEqual(checkMovementUnrendered(replay, record), []);
  assert.equal(replay.relationRenderPlan.frames[1].items.filter(item => item.kind === 'trajectory'
    && item.sourceNodeId === 'subjTrace' && item.targetNodeId === 'subj').length, 1, 'the movement is drawn once');
});

test('without the earlier movement claim the landing-only claim keeps its refusal and the audit reports it', () => {
  const record = piedPiping(false), replay = prepareReplay({ ...structuredClone(record), includePlayback: true });
  assert.ok(movementCodes(moment(replay, 1, 0)).some(text => text.startsWith('MOVEMENT_ENDPOINTS_UNRESOLVED')));
  assert.ok(checkMovementUnrendered(replay, record).some(found => found.subject === '1:0'));
});

// Opus n4-16 (opus-parts, stage 7): antecedent government names the moved
// operator, its trace and the C head it lands beside; the stage's earlier
// claim draws that hop. C has no other occurrence, so it lands nowhere: the
// operator kept its ID and tOp2 holds its preceding slot, so C is context.
const government = (withMovement = true) => {
  const lowerClause = () => node('ibar', 'I′', [word('i', 'I', '', { silent: true }),
    node('vp', 'VP', [word('v', 'V', 'morava'), node('tOp1', 'DP', [], { lineageId: 'op', silent: true })])]);
  const before = [node('ip', 'IP', [word('op', 'DP', 'que', { lineageId: 'op' }), lowerClause()])];
  const after = [node('cp', 'CP', [word('op', 'DP', 'que', { lineageId: 'op' }), node('cbar', 'C′', [word('c', 'C', '', { silent: true }),
    node('ip', 'IP', [node('tOp2', 'DP', [], { lineageId: 'op', silent: true }), lowerClause()])])])];
  const movement = { relation: 'A-bar-movement', anchors: { moved: 'op', trace: 'tOp2' } };
  const governs = { relation: 'antecedent-government', anchors: { antecedent: 'op', head: 'c', trace: 'tOp2' } };
  return { sentence: 'que morava', derivationStages: [stage(before), stage(after, withMovement ? [movement, governs] : [governs])] };
};

test('a government claim citing the head beside a hop an earlier claim draws asserts no second movement', () => {
  const record = government(), replay = prepareReplay({ ...structuredClone(record), includePlayback: true });
  assert.ok(replay.relationRenderPlan.frames[1].items.some(item => item.kind === 'trajectory'
    && item.sourceNodeId === 'tOp2' && item.targetNodeId === 'op'), 'the earlier claim draws the hop');
  assert.deepEqual(movementCodes(moment(replay, 1, 1)), []);
  assert(!checkMovementUnrendered(replay, record).some(found => found.subject === '1:1'));
});

// Alone, the claim's own structure proves the hop, as it does without the head
// field; the head it cites stays context (tests/movementFirstCopyIdentity.test.mjs).
test('without the earlier movement claim the government claim draws the hop its structure proves', () => {
  const record = government(false), replay = prepareReplay({ ...structuredClone(record), includePlayback: true });
  assert.deepEqual(replay.relationRenderPlan.frames[1].items.filter(item => item.kind === 'trajectory')
    .map(item => [item.relationRef.relationIndex, item.sourceNodeId, item.targetNodeId]), [[0, 'tOp2', 'op']]);
  assert.deepEqual(movementCodes(moment(replay, 1, 0)), []);
  assert.deepEqual(checkMovementUnrendered(replay, record), []);
});

// Opus s58 (opus-stress, stage 22): after topicalization takes the last hop,
// an A-bar chain claim inventories the head, a list of intermediate copies and
// the foot. Earlier stages left the lower copies; the stage's first claim
// draws the new hop.
const chainSummary = (withMovement = true, { strandedCopy = false } = {}) => {
  const copy = id => node(id, 'DP', [], { lineageId: 'book', silent: true });
  const clause = () => node('cbar', 'C′', [word('c', 'C', '', { silent: true }),
    node('vp', 'VP', [copy('t2'), node('vbar', 'V′', [word('v', 'V', '看过'), copy('t1')])])]);
  const before = [node('cp', 'CP', [word('book', 'DP', '这本书', { lineageId: 'book' }), clause()])];
  const after = [node('topp', 'TopP', [word('book', 'DP', '这本书', { lineageId: 'book' }),
    node('topbar', 'Top′', [word('top', 'Top', '', { silent: true }), node('cp', 'CP', strandedCopy ? [clause(), copy('t3')] : [copy('t3'), clause()])])])];
  const movement = { relation: 'internal-merge (A-bar topicalization)', anchors: { mover: 'book', tail: 't3', attractor: 'top' } };
  const chain = { relation: 'A-bar chain', anchors: { head: 'book', intermediateCopies: ['t3', 't2'], foot: 't1' } };
  return { sentence: '这本书看过', derivationStages: [stage(before), stage(after, withMovement ? [movement, chain] : [chain])] };
};

test('a chain inventory listing lower copies of hops already drawn asserts no movement', () => {
  const record = chainSummary(), replay = prepareReplay({ ...structuredClone(record), includePlayback: true });
  assert.ok(replay.relationRenderPlan.frames[1].items.some(item => item.kind === 'trajectory'
    && item.sourceNodeId === 't3' && item.targetNodeId === 'book'), 'the stage\'s first claim draws the new hop');
  assert.deepEqual(movementCodes(moment(replay, 1, 1)), []);
  assert(!checkMovementUnrendered(replay, record).some(found => found.subject === '1:1'));
});

test('alone, the chain inventory draws its proven new hop at its own moment', () => {
  const record = chainSummary(false), replay = prepareReplay({ ...structuredClone(record), includePlayback: true });
  assert.equal(replay.relationRenderPlan.frames[1].items.filter(item => item.kind === 'trajectory'
    && item.sourceNodeId === 't3' && item.targetNodeId === 'book').length, 1);
  assert.deepEqual(movementCodes(moment(replay, 1, 0)), []);
  assert.deepEqual(checkMovementUnrendered(replay, record), []);
});

test('a chain inventory whose new hop no claim draws, or that lists a copy twice, keeps its refusal', () => {
  // The new lower copy does not hold the slot the moved phrase left, so no
  // structure proves the hop and no earlier claim draws it.
  const stranded = chainSummary(false, { strandedCopy: true });
  const strandedReplay = prepareReplay({ ...structuredClone(stranded), includePlayback: true });
  assert(!strandedReplay.relationRenderPlan.frames[1].items.some(item => item.kind === 'trajectory'));
  assert.ok(movementCodes(moment(strandedReplay, 1, 0)).some(text => text.startsWith('MOVEMENT_ENDPOINTS_UNRESOLVED')));
  assert.ok(checkMovementUnrendered(strandedReplay, stranded).some(found => found.subject === '1:0'));
  for (const withMovement of [true, false]) {
    const twice = chainSummary(withMovement), relationIndex = withMovement ? 1 : 0;
    twice.derivationStages[1].relations[relationIndex].anchors.intermediateCopies = ['t3', 't3', 't2'];
    const replay = prepareReplay({ ...structuredClone(twice), includePlayback: true });
    assert.ok(movementCodes(moment(replay, 1, relationIndex)).some(text => text.startsWith('MOVEMENT_ENDPOINTS_UNRESOLVED')));
    assert.ok(checkMovementUnrendered(replay, twice).some(found => found.subject === `1:${relationIndex}`));
  }
});

const leaf = (id, label, word = id, extra = {}) => ({ id, label, word, ...extra });
const forests = {
  theta: [{ id: 'vp', label: 'VP', children: [leaf('subject', 'DP'), { id: 'vbar', label: "V'", children: [
    leaf('v', 'V'), leaf('object', 'DP'), leaf('pp', 'PP')] }] }],
  feature: [{ id: 'cp', label: 'CP', children: [leaf('who', 'DP'), { id: 'cbar', label: "C'", children: [
    leaf('c', 'C'), { id: 'ip', label: 'IP', children: [leaf('subject', 'NP'), leaf('infl', 'I')] }] }] }],
  caseGovernment: [{ id: 'clause', label: 'IP', children: [leaf('subject', 'DP', 'Mia'), { id: 'ibar', label: 'I′', children: [
    { id: 'inflection', label: 'I⁰', silent: true },
    { id: 'vp', label: 'VP', children: [leaf('verb', 'V', 'read'), leaf('object', 'NP', 'books')] }] }] }],
  control: [{ id: 'tp', label: 'TP', children: [leaf('mia', 'DP', 'Mia'), { id: 'vp', label: 'VP', children: [
    leaf('tried', 'V', 'tried'), { id: 'cp', label: 'CP', children: [
      leaf('pro', 'DP', 'PRO', { silent: true }), leaf('leave', 'VP', 'to leave')] }] }] }]
};
const drawn = (forest, relation) => compileRelationRenderPlan([{ statement: '', stageRecord: '', relations: [relation], workspaceForest: forests[forest] }])
  .frames[0].items.filter(item => item.kind !== 'fallback').map(item => item.kind);

// Each reading this branch adds drew these negated claims on 0cef8c7, which main
// leaves neutral. A word of the name or of a value from the existing denial list
// (`DENIED_OR_UNSET`) keeps them neutral; `concord mismatch` stays neutral because
// concord does not head its name, and since 29 Oct 2026 also because mismatch is
// a denial word.
const negated = [
  ['theta', { relation: 'no theta assignment', anchors: { assigner: 'v', argument: ['object'] }, values: { argument: ['Theme'] } }],
  ['theta', { relation: 'no theta assignment', anchors: { predicate: 'v', agent: 'subject', theme: 'object' }, values: { roles: ['Agent', 'Theme'] } }],
  ['feature', { relation: 'failed spec-head agreement', anchors: { head: 'infl', specifier: 'subject' }, values: { person: '3', number: 'sg' } }],
  ['feature', { relation: 'failed spec-head agreement', anchors: { head: 'c', specifier: 'who' }, values: { feature: '+wh' } }],
  ['feature', { relation: 'concord mismatch', anchors: { controller: 'subject', target: 'infl' }, values: { number: 'sg' } }],
  ['feature', { relation: 'no feature checking', anchors: { head: 'c', specifier: 'who' }, values: { feature: '+wh' } }],
  ['theta', { relation: 'theta assignment not established', anchors: { assigner: 'v', argument: ['object'] }, values: { argument: ['Theme'] } }],
  ['theta', { relation: 'theta assignment not established', anchors: { predicate: 'v', agent: 'subject', theme: 'object' }, values: { roles: ['Agent', 'Theme'] } }]
];

test('a negated claim stays neutral under every reading this branch adds', () => {
  for (const [forest, relation] of negated) assert.deepEqual(drawn(forest, relation), [], relation.relation);
});

test('a denying value keeps the added readings neutral, as a denying name does', () => {
  for (const [forest, relation] of [
    ['theta', { relation: 'theta-marking', anchors: { assigner: 'v', recipient: 'object' }, values: { role: 'Theme', status: 'failed' } }],
    ['theta', { relation: 'UnregisteredAnalysis', anchors: { assigner: 'v', argument: ['object'] }, values: { argument: ['Theme'], status: 'failed' } }],
    ['feature', { relation: 'spec-head agreement', anchors: { head: 'infl', specifier: 'subject' }, values: { person: '3', number: 'sg', status: 'failed' } }],
    ['feature', { relation: 'spec-head agreement', anchors: { head: 'c', specifier: 'who' }, values: { feature: '+wh', checked: 'no' } }],
    ['feature', { relation: 'failed concord', anchors: { controller: 'subject', target: 'infl' }, values: { number: 'sg' } }],
    ['caseGovernment', { relation: 'no government and Case licensing', anchors: { governor: 'verb', governee: 'object' }, values: { case: 'accusative' } }],
    ['control', { relation: 'control', anchors: { controller: 'mia', controllee: 'pro' }, values: { status: 'failed' } }]
  ]) assert.deepEqual(drawn(forest, relation), [], `${relation.relation} ${JSON.stringify(relation.values)}`);
});

test('the same claims stated positively still draw', () => {
  for (const [forest, relation] of [
    ['theta', { relation: 'theta assignment', anchors: { predicate: 'v', agent: 'subject', theme: 'object' }, values: { roles: ['Agent', 'Theme'] } }],
    ['theta', { relation: 'theta-marking', anchors: { assigner: 'v', recipient: 'object' }, values: { role: 'Theme' } }],
    ['feature', { relation: 'spec-head agreement', anchors: { head: 'infl', specifier: 'subject' }, values: { person: '3', number: 'sg' } }],
    ['feature', { relation: 'feature checking', anchors: { head: 'c', specifier: 'who' }, values: { feature: '+wh' } }],
    ['feature', { relation: 'subject-verb concord', anchors: { controller: 'subject', target: 'infl' }, values: { number: 'sg' } }],
    ['caseGovernment', { relation: 'government and Case licensing', anchors: { governor: 'verb', governee: 'object' }, values: { case: 'accusative' } }],
    ['control', { relation: 'control', anchors: { controller: 'mia', controllee: 'pro' } }]
  ]) assert.notDeepEqual(drawn(forest, relation), [], relation.relation);
});

// Each word added to the denial list on 29 Oct 2026 drew its claim on main.
const agreement = { head: 'infl', specifier: 'subject' }, whChecking = { head: 'c', specifier: 'who' };
const deniedByAddedWord = [
  ['mismatch', ['feature', { relation: 'spec-head agreement mismatch', anchors: agreement, values: { person: '3', number: 'sg' } }]],
  ['mismatches', ['feature', { relation: 'spec-head agreement', anchors: agreement, values: { person: '3', number: 'sg', note: 'person mismatches' } }]],
  ['mismatched', ['feature', { relation: 'mismatched spec-head agreement', anchors: whChecking, values: { feature: '+wh' } }]],
  ['violation', ['theta', { relation: 'theta assignment violation', anchors: { predicate: 'v', agent: 'subject', theme: 'object' }, values: { roles: ['Agent', 'Theme'] } }]],
  ['violations', ['theta', { relation: 'theta-marking', anchors: { assigner: 'v', recipient: 'object' }, values: { role: 'Theme', note: 'theta criterion violations' } }]],
  ['violated', ['feature', { relation: 'spec-head agreement', anchors: agreement, values: { person: '3', number: 'sg', status: 'violated' } }]],
  ['violates', ['feature', { relation: 'feature checking', anchors: whChecking, values: { feature: '+wh', note: 'violates the wh-criterion' } }]],
  ['never', ['theta', { relation: 'theta assignment never established', anchors: { assigner: 'v', argument: ['object'] }, values: { argument: ['Theme'] } }]],
  ['lack', ['feature', { relation: 'lack of feature checking', anchors: whChecking, values: { feature: '+wh' } }]],
  ['lacks', ['control', { relation: 'control', anchors: { controller: 'mia', controllee: 'pro' }, values: { status: 'PRO lacks a controller' } }]],
  ['lacking', ['caseGovernment', { relation: 'lacking government and Case licensing', anchors: { governor: 'verb', governee: 'object' }, values: { case: 'accusative' } }]],
  ['unchecked', ['feature', { relation: 'feature checking', anchors: whChecking, values: { feature: '+wh', note: 'the feature remains unchecked' } }]]
];
// The same claim without its denying wording: the name loses the word and the
// value stating it is dropped.
const withoutDenial = ([forest, relation]) => [forest, {
  ...relation,
  relation: relation.relation.replace(/^(?:mismatched |lack of |lacking )|(?: mismatch| violation| never established)$/u, ''),
  values: Object.fromEntries(Object.entries(relation.values).filter(([key]) => key !== 'status' && key !== 'note'))
}];
const describe = ([forest, relation]) => `${forest}: ${relation.relation} ${JSON.stringify(relation.values)}`;

test('each added denial word keeps its claim neutral', () => {
  assert.deepEqual(deniedByAddedWord.filter(([, claim]) => drawn(...claim).length).map(([word]) => word), []);
});

test('the same claims without the added word draw, as do claims with near positive words', () => {
  const positive = [
    ...deniedByAddedWord.map(([, claim]) => withoutDenial(claim)),
    ['feature', { relation: 'spec-head agreement', anchors: agreement, values: { person: '3', number: 'sg', note: 'person checked' } }],
    ['feature', { relation: 'feature checking', anchors: whChecking, values: { feature: '+wh', note: 'the feature is checked' } }],
    ['feature', { relation: 'matching spec-head agreement', anchors: agreement, values: { person: '3', number: 'sg' } }],
    ['feature', { relation: 'spec-head agreement matched', anchors: agreement, values: { person: '3', number: 'sg' } }]
  ];
  assert.deepEqual(positive.filter(claim => !drawn(...claim).length).map(describe), []);
});

const forest = [
  { id: 'negative', label: 'Neg', word: 'なかっ' },
  { id: 'condition', label: 'T[past]', word: 'た' },
  { id: 'topic', label: 'DP', children: [{ id: 'noun', label: 'N', word: 'books' }] },
  { id: 'pronoun', label: 'D[pronominal]', silent: true },
  { id: 'topicHead', label: 'Top', silent: true },
  { id: 'quantifier', label: 'Q', word: 'all' },
  { id: 'finite', label: 'I', silent: true }
];
const dispatch = (relation, currentForest = forest) => dispatchRelationClaims({
  relation, currentForest, stageIndex: 0, relationIndex: 0
});
const items = (relation, workspaceForest = forest) => compileRelationRenderPlan([
  { statement: '', stageRecord: '', workspaceForest, relations: [relation] }
]).frames[0].items;
const facet = (relation, kind, currentForest) => dispatch(relation, currentForest).facets.find(f => f.recipe.id === kind);
const allomorph = {
  relation: 'contextual negative allomorphy',
  anchors: { conditioner: 'condition', negative: 'negative' },
  values: { inputAssociation: 'なかっ corresponds collectively to なか and っ', realization: 'ない → なかっ before past た' }
};

test('an allomorphy claim names one lexical host and keeps its conditional form literal', () => {
  const original = structuredClone(allomorph), drawn = items(allomorph);
  const plate = drawn.find(i => i.tier2FacetId === 'pf.structured');
  assert.deepEqual(plate.anchorNodeIds, ['negative']);
  assert.deepEqual(plate.rows, [{ label: 'realization', value: original.values.realization }]);
  assert(!drawn.some(i => i.tier2FacetId === 'pf.rewrite'), 'a single current host does not establish two rewrite occurrences');
  assert.deepEqual(facet(allomorph, 'pf.structured').evaluation.consumedEvidence, [
    { field: 'anchors', key: 'negative', itemIndices: [0] }, { field: 'values', key: 'realization', itemIndices: [0] }
  ]);
  const neutral = drawn.find(i => i.kind === 'fallback').relationRef;
  assert.deepEqual(neutral.anchors, { conditioner: 'condition' });
  assert.deepEqual(neutral.values, { inputAssociation: original.values.inputAssociation });
  assert.deepEqual(allomorph, original);
});

test('named realization hosts are independent of language, IDs and field order', () => {
  const r = { relation: 'conditioned adjectival allomorphy',
    anchors: { adjectival: 'form', conditioner: 'environment' }, values: { realization: 'A → B in this environment' } };
  const f = [{ id: 'environment', label: 'D', word: 'the' }, { id: 'form', label: 'A', word: 'B' }];
  assert.deepEqual(items(r, f).find(i => i.tier2FacetId === 'pf.structured').anchorNodeIds, ['form']);
  assert(!facet({ ...r, relation: 'an observation about adjectival forms' }, 'pf.structured', f));
});

test('a named allomorph is not inferred from a missing, silent, nonlexical or ambiguous host', () => {
  for (const changed of [
    forest.filter(n => n.id !== 'negative'), [...forest, { id: 'negative', label: 'Neg', word: 'x' }],
    forest.map(n => n.id === 'negative' ? { ...n, silent: true } : n),
    forest.map(n => n.id === 'negative' ? { id: n.id, label: 'NegP', children: [{ id: 'inner', label: 'Neg', word: 'x' }] } : n),
    forest.map(n => n.id === 'negative' ? { id: n.id, label: 'Neg' } : n)
  ]) assert(!facet(allomorph, 'pf.structured', changed));
  for (const r of [
    { ...allomorph, anchors: { conditioner: 'condition' } },
    { ...allomorph, anchors: { ...allomorph.anchors, verb: 'condition' } },
    { ...allomorph, anchors: { ...allomorph.anchors, negative: ['negative', 'condition'] } },
    ...['failed', 'blocked', 'pending', 'not established'].map(status => ({ ...allomorph, values: { ...allomorph.values, status } })),
    ...['No', 'Possible', 'Failed', 'Required'].map(prefix => ({ ...allomorph, relation: `${prefix} ${allomorph.relation}` }))
  ]) assert(!items(r).some(i => i.tier2FacetId === 'pf.structured'
    && i.anchorNodeIds.includes('negative')), JSON.stringify(r));
});

const topicReference = {
  relation: 'Topic–subject anaphoric dependency',
  anchors: { pronominalSubject: 'pronoun', topic: 'topic', topicHead: 'topicHead' },
  values: { dependency: 'base-generated topic identifies a distinct null subject', agreementCompatibility: 'feminine singular' }
};

test('explicit anaphoric reference uses coindices without asserting a binding path or copy chain', () => {
  for (const r of [topicReference, {
    relation: 'Syntactic topic-resumption dependency',
    anchors: { quantifier: 'quantifier', resumptive: 'pronoun', topic: 'topic', topicLicensor: 'topicHead' },
    values: { construction: 'clitic left dislocation', interpretation: 'the pronoun denotes the topic referent' }
  }]) {
    const original = structuredClone(r), drawn = items(r);
    const index = drawn.find(i => i.familyId === 'coreference.coindex');
    assert.deepEqual(index.nodeIds, ['topic', 'pronoun']);
    assert(!drawn.some(i => ['binding.dependency', 'identity.occurrences'].includes(i.tier2FacetId)));
    assert.deepEqual(r, original);
    assert.deepEqual(drawn.find(i => i.kind === 'fallback').relationRef.values, r.values);
    assert.equal(facet(r, 'coreference.coindex').evaluation.consumedEvidence.length, 2);
  }
});

test('reference roles alone, denied associations and competing referents earn no coindex', () => {
  for (const r of [
    { ...topicReference, relation: 'Topic and subject configuration' },
    ...['No', 'Possible', 'Failed', 'Pending'].map(prefix => ({ ...topicReference, relation: `${prefix} ${topicReference.relation}` })),
    { ...topicReference, values: { status: 'failed' } },
    { ...topicReference, anchors: { ...topicReference.anchors, antecedent: 'noun' } },
    { ...topicReference, anchors: { ...topicReference.anchors, pronoun: 'noun' } },
    { ...topicReference, anchors: { topic: 'topic', pronominalSubject: 'missing' } },
    { ...topicReference, anchors: { topic: 'topic', pronominalSubject: 'topic' } }
  ]) assert(!facet(r, 'coreference.coindex'), JSON.stringify(r));
  assert(!facet(topicReference, 'coreference.coindex', forest.map(n => n.id === 'pronoun' ? { ...n, label: 'T' } : n)));
});

test('a qualified subject owns its features without turning default agreement into successful agreement', () => {
  const r = { relation: 'Default finite agreement', anchors: { finiteHead: 'finite', quirkySubject: 'topic' },
    values: { agreementStatus: 'default; the dative DP is not a nominative agreement controller',
      finiteFeatures: 'present, third-person singular', subjectFeatures: 'dative plural' } };
  const drawn = items(r);
  assert.deepEqual(drawn.filter(i => i.tier2FacetId === 'plaque.structured').map(i => [i.anchorNodeIds, i.rows]), [
    [['finite'], [{ label: 'finiteFeatures', value: 'present, third-person singular' }]],
    [['topic'], [{ label: 'subjectFeatures', value: 'dative plural' }]]
  ]);
  assert(!drawn.some(i => i.kind === 'directed-path'));
  const residual = drawn.find(i => i.kind === 'fallback').relationRef;
  assert.deepEqual(residual.values, { agreementStatus: r.values.agreementStatus });
  for (const anchors of [{ finiteHead: 'finite', lowerSubject: 'topic' },
    { ...r.anchors, subject: 'pronoun' }, { finiteHead: 'finite', quirkySubject: 'missing' }]) {
    assert(!items({ ...r, anchors }).some(i => i.tier2FacetId === 'plaque.structured'
      && i.rows.some(row => row.label === 'subjectFeatures')));
  }
});

test('a named object-clitic claim associates its pronominal features independently of the theta role', () => {
  const r = { relation: 'Object-clitic licensing', anchors: { inflectedVerb: 'negative', pronominalArgument: 'pronoun' },
    values: { objectFeatures: 'third person feminine singular', implementation: 'the suffix licenses a silent pronoun' } };
  const plate = items(r).find(i => i.tier2FacetId === 'plaque.structured');
  assert.deepEqual(plate.anchorNodeIds, ['pronoun']);
  assert.deepEqual(plate.rows, [{ label: 'objectFeatures', value: r.values.objectFeatures }]);
  assert(!items(r).some(i => i.kind === 'directed-path'));
  for (const changed of [
    { ...r, relation: 'argument licensing' }, { ...r, relation: 'No object-clitic licensing' },
    { ...r, relation: 'Possible object-clitic licensing' },
    { ...r, anchors: { ...r.anchors, resumptiveClitic: 'noun' } },
    { ...r, anchors: { ...r.anchors, pronominalArgument: 'missing' } }
  ]) assert(!items(changed).some(i => i.tier2FacetId === 'plaque.structured'
    && i.rows.some(row => row.label === 'objectFeatures')));
});
