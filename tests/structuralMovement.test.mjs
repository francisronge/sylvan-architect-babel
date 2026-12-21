import assert from 'node:assert/strict';
import fs from 'node:fs';
import test, { describe } from 'node:test';
import { prepareReplay } from '../replay/prepareReplay.ts';
import { recoverMovementEvidence } from '../replay/relations/movementEvidence.ts';
import { compileRelationRenderPlan } from '../replay/relations/renderPlanCompiler.ts';
import {
  readDerivationStructuralMovement,
  readStageDisplacements,
  readStageStructuralOwnership,
  readStructuralMovementForStages
} from '../replay/relations/structuralMovement.ts';
import { dispatchStageRelations } from '../replay/relations/tier2RelationDispatch.ts';
import { withStructuralMovement } from './helpers/structuralMovementSwitch.mjs';
import * as invariants from './helpers/replayInvariants.mjs';
import { checkStepSemantics } from './helpers/replayStepInvariants.mjs';
import { checkMovementUnrendered } from './helpers/replayContractWarnings.mjs';

const withSwitch = withStructuralMovement;

const cat = (id = 'dp', extra = {}) => ({ id, label: 'DP', lineageId: 'cat', ...extra, children: [
  { id: `${id}-d`, label: 'D', word: 'the' }, { id: `${id}-n`, label: 'N', word: 'cat' }] });
const before = () => [{ id: 'tp', label: 'TP', children: [
  { id: 't', label: 'T', silent: true },
  { id: 'vp', label: 'VP', children: [cat(), { id: 'v', label: 'V', word: 'slept' }] }] }];
// The landing keeps its id; a new occurrence of its lineage holds its old slot.
const keptLanding = () => [{ id: 'tp2', label: 'TP', children: [cat(), { id: 'tbar', label: 'T′', children: [
  { id: 't', label: 'T', silent: true },
  { id: 'vp', label: 'VP', children: [{ id: 'trace', label: 'DP', lineageId: 'cat', silent: true }, { id: 'v', label: 'V', word: 'slept' }] }] }] }];
// Open wording no recognizer knows: Chinese role names and relation title.
const openClaim = { relation: '论元移位', anchors: { 着陆点: 'dp', 起点: 'trace' } };
const stage = (workspaceForest, relations = []) => ({ statement: 'State', stageRecord: 'Record', relations, workspaceForest });

test('a kept-id landing and the new occurrence in its old slot are one displacement', () => {
  const { displacements, refusals } = readStageDisplacements(before(), keptLanding());
  assert.deepEqual(refusals, []);
  assert.equal(displacements.length, 1);
  assert.deepEqual({ ...displacements[0] }, { identity: 'landing-kept', lineageId: 'cat', priorSourceNodeId: 'dp',
    sourceNodeId: 'trace', targetNodeId: 'dp', trajectoryKind: 'phrasal', commands: true, crossWorkspace: false });
  // The phrase's parts travel with it; they are not displacements of their own.
  assert.ok(!displacements.some(entry => entry.targetNodeId.startsWith('dp-')));
});

test('a kept-id lower occurrence and a new copy elsewhere are one displacement; other lineage stays identity', () => {
  const copy = [{ id: 'tp2', label: 'TP', children: [cat('high'), { id: 'tbar', label: 'T′', children: [
    { id: 't', label: 'T', silent: true }, { id: 'vp', label: 'VP', children: [cat('dp', { silent: true }), { id: 'v', label: 'V', word: 'slept' }] }] }] }];
  const [displacement] = readStageDisplacements(before(), copy).displacements;
  assert.equal(displacement.identity, 'lower-kept');
  assert.deepEqual([displacement.priorSourceNodeId, displacement.sourceNodeId, displacement.targetNodeId], ['dp', 'dp', 'high']);
  // A new node of the lineage over different material, beside an unchanged
  // occurrence, is identity or reference, not a displacement.
  const resumptive = structuredClone(before());
  resumptive[0].children.unshift({ id: 'it', label: 'D', word: 'it', lineageId: 'cat' });
  const reading = readStageDisplacements(before(), resumptive);
  assert.deepEqual(reading.displacements, []);
  assert.equal(reading.refusals[0].reason, 'lineage-only-new-material');
});

test('only the earliest claim anchoring both ends owns a displacement', () => {
  const caseClaim = { relation: 'Case', anchors: { assigner: 't', recipient: 'dp' } };
  const restatement = { relation: '链', anchors: { 上: 'dp', 下: 'trace' } };
  const ownership = readStageStructuralOwnership([caseClaim, openClaim, restatement], before(), keptLanding());
  assert.deepEqual([...ownership.owners], [[1, 0]]);
  assert.deepEqual(ownership.claims[0], { named: [], touched: [0] });
  assert.deepEqual(ownership.claims[2], { named: [0], touched: [] });
  // The preceding source can supply the lower end.
  const prior = { relation: 'x', anchors: { a: 'dp' }, priorAnchors: { b: 'dp' } };
  assert.deepEqual([...readStageStructuralOwnership([prior], before(), keptLanding()).owners], [[0, 0]]);
});

test('a chain grows from its newest copy; parallel copies under one commanding landing are read together', () => {
  const s1 = [{ id: 'tp', label: 'TP', children: [cat('mid'), { id: 'tbar', label: 'T′', children: [
    { id: 't', label: 'T', silent: true }, { id: 'vp', label: 'VP', children: [cat('dp', { silent: true }), { id: 'v', label: 'V', word: 'slept' }] }] }] }];
  const s2 = [{ id: 'cp', label: 'CP', children: [cat('top'), { id: 'c', label: 'C', silent: true }, { id: 'tp', label: 'TP', children: [
    cat('mid', { silent: true }), s1[0].children[1]] }] }];
  const stages = [stage(before()), stage(s1, [{ relation: 'a', anchors: { p: 'mid', q: 'dp' } }]), stage(s2, [{ relation: 'b', anchors: { p: 'top', q: 'mid' } }])];
  const [, first, second] = readDerivationStructuralMovement(stages);
  assert.equal(first.displacements[0].sourceNodeId, 'dp');
  assert.deepEqual([second.displacements[0].sourceNodeId, second.displacements[0].targetNodeId], ['mid', 'top']);
  assert.deepEqual([...second.owners], [[0, 0]]);
  // Two copies in separate conjuncts, introduced independently, under one landing.
  const conjunct = id => ({ id: `${id}P`, label: 'VP', children: [{ id: `${id}V`, label: 'V', word: id }, cat(id)] });
  const atbBefore = [{ id: 'and', label: '&P', children: [conjunct('bought'), conjunct('sold')] }];
  const atbAfter = [{ id: 'top', label: 'CP', children: [cat('high'), { id: 'and', label: '&P', children: [conjunct('bought'), conjunct('sold')] }] }];
  const reading = readStageDisplacements(atbBefore, atbAfter);
  assert.deepEqual(reading.refusals, []);
  assert.deepEqual(reading.displacements.map(entry => `${entry.sourceNodeId}->${entry.targetNodeId}`), ['bought->high', 'sold->high']);
  // A new copy that commands only one of them pairs with neither.
  const apart = [conjunct('bought'), { id: 'top', label: 'CP', children: [cat('high'), conjunct('sold')] }];
  const refused = readStageDisplacements(atbBefore, apart);
  assert.deepEqual(refused.displacements, []);
  assert.deepEqual(refused.refusals.map(refusal => refusal.reason), ['shared-landing']);
});

test('head adjunction in the host slot reads as head movement; explicit phrase notation stays phrasal', () => {
  const prior = [{ id: 'tp', label: 'TP', children: [{ id: 't', label: 'T', silent: true },
    { id: 'vp', label: 'VP', children: [{ id: 'v', label: 'V', word: 'read', lineageId: 'verb' }, { id: 'obj', label: 'DP', word: 'it' }] }] }];
  const current = host => [{ id: 'tp', label: 'TP', children: [{ id: 'complex', label: 'T', children: [host, { id: 't', label: 'T', silent: true }] },
    { id: 'vp', label: 'VP', children: [{ id: 'vTrace', label: 'V', lineageId: 'verb', silent: true }, { id: 'obj', label: 'DP', word: 'it' }] }] }];
  const head = readStageDisplacements(prior, current({ id: 'v', label: 'V', word: 'read', lineageId: 'verb' })).displacements[0];
  assert.deepEqual([head.identity, head.trajectoryKind], ['landing-kept', 'head']);
  const phrasePrior = structuredClone(prior);
  phrasePrior[0].children[1].children[0].label = 'NP [clitic]';
  const phraseCurrent = current({ id: 'v', label: 'NP [clitic]', word: 'read', lineageId: 'verb' });
  phraseCurrent[0].children[1].children[0].label = 'NP [clitic trace]';
  assert.notEqual(readStageDisplacements(phrasePrior, phraseCurrent).displacements[0]?.trajectoryKind, 'head');
});

test('a complex head beside a host built in the same stage, and a landing in another workspace, stay unread', () => {
  // The verbal complex adjoins to T, and T is new in this stage. Neither head
  // adjunction to a retained host nor a phrase merged above its source is
  // established, so a branching landing reads neither way.
  const complex = (id, silent) => ({ id, label: 'v[complex head]', lineageId: 'vc', ...(silent ? { silent } : {}), children: [
    { id: `${id}-V`, label: 'V', word: 'read', lineageId: 'verb', ...(silent ? { silent } : {}) },
    { id: `${id}-v`, label: 'v[transitive]', lineageId: 'little', silent: true }] });
  const vp = silent => ({ id: 'vp', label: 'v-projection', children: [complex('vc', silent),
    { id: 'VP', label: 'V-projection', children: [{ id: 'vBase', label: 'V', lineageId: 'verb', silent: true }, { id: 'obj', label: 'D', word: 'it' }] }] });
  const prior = [vp(false)];
  const current = [{ id: 'tp', label: 'T-projection', children: [{ id: 'tComplex', label: 'T[complex head]', children: [
    complex('vcT'), { id: 't', label: 'T[finite]', silent: true }] }, vp(true)] }];
  const [head] = readStageDisplacements(prior, current).displacements;
  assert.deepEqual([head.sourceNodeId, head.targetNodeId, head.trajectoryKind], ['vc', 'vcT', undefined]);
  const claim = { relation: 'v-T', anchors: { a: 'vcT', b: 'vc' } };
  assert.deepEqual([...readStageStructuralOwnership([claim], prior, current).neutral], [[0, 'landing-context-unread']]);
  // A new copy in a separate workspace reads as sideward movement or as a
  // parallel construction, never as one picture.
  const sidewardBefore = [{ id: 'adj', label: 'PP', children: [{ id: 'p', label: 'P', word: 'without' }, cat()] }];
  const sidewardAfter = [structuredClone(sidewardBefore[0]), { id: 'vp2', label: 'VP', children: [{ id: 'v2', label: 'V', word: 'file' }, cat('copy')] }];
  sidewardAfter[0].children[1].silent = true;
  const sideward = readStageStructuralOwnership([{ relation: 'x', anchors: { a: 'copy', b: 'dp' } }], sidewardBefore, sidewardAfter);
  assert.equal(sideward.displacements[0].crossWorkspace, true);
  assert.deepEqual([...sideward.owners], []);
  assert.deepEqual([...sideward.neutral], [[0, 'cross-workspace']]);
});

test('structural movement is on by default; switched off, an unrecognized claim draws nothing', () => {
  const stages = [stage(before()), stage(keptLanding(), [openClaim])];
  assert.equal(recoverMovementEvidence(openClaim, keptLanding(), before()).movement, undefined, 'wording recognizes nothing');
  withSwitch('0', () => {
    assert.equal(readStructuralMovementForStages(stages), undefined);
    const dispatch = dispatchStageRelations(stages)[1][0];
    assert.equal(dispatch.structuralCarriedNodeIds, undefined);
    assert.equal(dispatch.evidence.movement, undefined);
    assert.ok(!compileRelationRenderPlan(stages).frames[1].items.some(item => item.kind === 'trajectory'));
  });
  withSwitch(undefined, () => {
    const dispatches = dispatchStageRelations(stages);
    assert.ok(dispatches[1][0].facets.some(facet => facet.recipe.id === 'movement.path'));
    const trajectory = compileRelationRenderPlan(stages).frames[1].items.find(item => item.kind === 'trajectory');
    assert.deepEqual([trajectory.sourceNodeId, trajectory.targetNodeId, trajectory.trajectoryKind, trajectory.tier2FacetId],
      ['trace', 'dp', 'phrasal', 'movement.path']);
    const steps = prepareReplay({ derivationStages: stages, sentence: 'the cat slept', includePlayback: true }).playbackSteps;
    const moment = steps.find(step => step.replayRelationIdentity?.stageIndex === 1 && step.replayRelationIdentity.relationIndex === 0);
    assert.ok(moment.replayRelationLinks.some(link => link.authoredRelationKey === '1:0' && link.movementTransition === true));
  });
});

test('saved relative pied-piping: the Internal Merge owns the PP, and a displacement holding a worded landing stays neutral', () => {
  // Stage 8 of "This is the man to whom I gave the book.": pp1 -> pp2 is the
  // displacement. The operator-variable dependency names wh2, which the PP
  // carried, and proves no movement of its own, so the relative Internal
  // Merge owns pp1 -> pp2 from structure.
  const record = JSON.parse(fs.readFileSync(new URL('../fixtures/replay-regressions/unrecognized-movement.json', import.meta.url))).cases[2];
  const original = structuredClone(record);
  const prepare = input => withSwitch(undefined, () => prepareReplay({ ...structuredClone(input), includePlayback: true })).relationRenderPlan;
  const paths = (plan, stageIndex) => plan.frames[stageIndex].items.filter(item => item.kind === 'trajectory'
    && item.relationRef?.stageIndex === stageIndex).map(item => `${item.relationRef.relationIndex}:${item.sourceNodeId}->${item.targetNodeId}`);
  const plan = prepare(record);
  assert.deepEqual(paths(plan, 7), ['0:pp1->pp2']);
  // Stage 4's hop pp0 -> pp1 holds no worded landing and is read from structure.
  assert.deepEqual(paths(plan, 3), ['0:pp0->pp1']);
  // When wording does recover a movement landing inside the displaced phrase,
  // that movement keeps its own moment and the displacement stays neutral.
  const worded = structuredClone(record);
  worded.derivationStages[7].relations[1].anchors = { lowerCopy: 'wh0', higherCopy: 'wh2' };
  const off = withSwitch('0', () => prepareReplay({ ...structuredClone(worded), includePlayback: true })).relationRenderPlan;
  const stage8 = items => items.frames[7].items.filter(item => item.relationRef?.stageIndex === 7);
  assert.deepEqual(paths(prepare(worded), 7), ['1:wh0->wh2']);
  assert.deepEqual(stage8(prepare(worded)), stage8(off));
  assert.deepEqual(record, original);
});

test('structure never repairs a registered claim: a malformed Tier-1 movement and a registered non-movement stay neutral', () => {
  // Neither occurrence keeps its id, so wording binds no endpoints; structure
  // reads the displacement and an unregistered claim earns the arrow.
  const renamed = [{ id: 'tp2', label: 'TP', children: [cat('high'), { id: 'tbar', label: 'T′', children: [
    { id: 't', label: 'T', silent: true },
    { id: 'vp', label: 'VP', children: [cat('low', { silent: true }), { id: 'v', label: 'V', word: 'slept' }] }] }] }];
  const claimsOf = relation => {
    const stages = [stage(before()), stage(renamed, [relation])];
    return { claims: dispatchStageRelations(stages)[1][0].claims.map(claim => claim.facet?.recipe.id ?? claim.reason),
      items: compileRelationRenderPlan(stages).frames[1].items.map(item => item.kind) };
  };
  withSwitch(undefined, () => {
    assert.deepEqual(claimsOf({ relation: '论元移位', anchors: { x: 'high', y: 'low' } }),
      { claims: ['movement.path'], items: ['trajectory'] });
    // The exact AMove signature still fails, so its Tier-3 primary is not redrawn by Tier 2.
    assert.deepEqual(claimsOf({ relation: 'AMove', anchors: { x: 'high', y: 'low' } }),
      { claims: ['registered-signature-incomplete'], items: ['fallback'] });
    assert.deepEqual(claimsOf({ relation: 'Agree', anchors: { x: 'high', y: 'low' } }),
      { claims: ['registered-signature-incomplete'], items: ['fallback'] });
  });
  assert.deepEqual([...readStageStructuralOwnership([{ relation: 'Agree', anchors: { x: 'high', y: 'low' } }], before(), renamed).neutral],
    [[0, 'registered-non-movement']]);
});

test('a claim whose own anchors read the displacement more than one way stays neutral', () => {
  const reason = (relation, current = keptLanding(), prior = before()) =>
    readStageStructuralOwnership([relation], prior, current).neutral.get(0) ?? 'owner';
  assert.equal(reason(openClaim), 'owner');
  assert.equal(reason({ relation: 'x', anchors: { a: 'dp', b: 'trace', c: 'missing' } }), 'unresolved-anchor');
  assert.equal(reason({ relation: 'x', anchors: { a: ['dp', 'dp'], b: 'trace' } }), 'repeated-anchor');
  assert.equal(reason({ relation: 'x', anchors: { a: 'dp', b: 'trace' }, priorAnchors: { c: ['dp', 'dp'] } }), 'repeated-anchor');
  assert.equal(reason({ relation: 'x', anchors: { a: 'dp', b: 'trace' }, priorAnchors: { c: 'v' } }), 'prior-anchors-omit-source');
  assert.equal(reason({ relation: 'x', anchors: { a: ['dp', 'v'], b: 'trace' } }), 'endpoint-in-mixed-list');
  assert.equal(reason({ relation: 'x', anchors: { a: ['dp', 'trace'] } }), 'owner', 'a list of both endpoints is one reading');
  assert.equal(reason({ relation: 'No raising', anchors: { a: 'dp', b: 'trace' }, values: { status: 'denied' } }), 'unestablished-outcome');
  // An object that changes lineage, or another object given the moving lineage, contradicts identity.
  const findNode = (forest, id) => forest.flatMap(function all(node) { return [node, ...(node.children ?? []).flatMap(all)]; })
    .find(node => node.id === id);
  const withVerbLineage = (priorLineage, currentLineage) => {
    const prior = before(), current = keptLanding();
    findNode(prior, 'v').lineageId = priorLineage;
    findNode(current, 'v').lineageId = currentLineage;
    return [current, prior];
  };
  assert.equal(reason({ relation: 'x', anchors: { a: 'dp', b: 'trace', c: 'v' } }, ...withVerbLineage('other', 'verb')), 'anchor-changes-lineage');
  const [shared, sharedPrior] = withVerbLineage('cat', 'cat');
  assert.equal(reason({ relation: 'x', anchors: { a: 'dp', b: 'trace', c: 'v' } }, shared, sharedPrior), 'names-another-occurrence');
});

test('a terminal landing beside a bare head reads as head movement only if it left a head position', () => {
  const leaf = (id, label, extra = {}) => ({ id, label, ...extra });
  const shape = (landingLabel, parentLabel) => {
    const host = leaf('t', 'T', { word: 'will' });
    const object = leaf('o', 'D', { word: 'it' });
    const mover = id => leaf(id, landingLabel, { word: 'go', lineageId: 'm' });
    return {
      prior: [{ id: 'tp', label: 'TP', children: [host, { id: 'vp', label: 'VP', children: [mover('low'), object] }] }],
      current: [{ id: 'tp', label: 'TP', children: [{ id: 'cx', label: parentLabel, children: [mover('high'), host] },
        { id: 'vp', label: 'VP', children: [{ ...mover('low'), id: 'low2', silent: true }, object] }] }]
    };
  };
  const kind = (landingLabel, parentLabel) => {
    const { prior, current } = shape(landingLabel, parentLabel);
    return readStageDisplacements(prior, current).displacements[0]?.trajectoryKind;
  };
  // A V left the head of its VP; a D merged inside the VP did not.
  assert.equal(kind('V', 'T-complex'), 'head');
  assert.equal(kind('D', 'T-complex'), undefined);
});

test('a claim that draws anything under wording keeps exactly that drawing', () => {
  // Both claims anchor the landing and the trace of the kept-id displacement,
  // but wording already draws a coindex for one and a plaque for the other.
  for (const relation of [
    { relation: 'A-chain', anchors: { positions: ['dp', 'trace'] } },
    { relation: '论元移位', anchors: { 着陆点: 'dp', 起点: 'trace', bearer: 'dp' }, values: { case: 'nominative' } }
  ]) {
    const stages = [stage(before()), stage(keptLanding(), [relation])];
    const read = value => withSwitch(value, () => {
      const dispatch = dispatchStageRelations(stages)[1][0];
      return JSON.stringify([dispatch.claims, dispatch.facets.map(facet => facet.facetIdentity), compileRelationRenderPlan(stages)]);
    });
    assert.equal(read(undefined), read('0'), relation.relation);
    assert.ok(!JSON.parse(read(undefined))[2].frames[1].items.some(item => item.kind === 'trajectory'), relation.relation);
  }
});

test('a coindex listing a hop with the older, unchanged copies of its chain draws the hop', () => {
  // A second hop: dp moves on to Spec-CP, its new trace holds its old slot, and
  // the first trace stays unchanged in VP. Wording reads the list as identity.
  const onward = () => [{ id: 'cp', label: 'CP', children: [cat(), { id: 'cbar', label: 'C′', children: [
    { id: 'c', label: 'C', silent: true }, { id: 'tp2', label: 'TP', children: [
      { id: 'trace2', label: 'DP', lineageId: 'cat', silent: true }, keptLanding()[0].children[1]] }] }] }];
  const plan = (positions, value) => withSwitch(value, () => compileRelationRenderPlan([stage(before()),
    stage(keptLanding(), [openClaim]), stage(onward(), [{ relation: 'A-chain', anchors: { positions } }])])).frames[2].items
    .filter(item => item.relationRef.stageIndex === 2).map(item => [item.kind, item.sourceNodeId, item.targetNodeId].filter(Boolean));
  assert.deepEqual(plan(['dp', 'trace2', 'trace'], '0'), [['coindex']], 'wording alone draws the coindex');
  assert.deepEqual(plan(['dp', 'trace2', 'trace']), [['trajectory', 'trace2', 'dp'], ['coindex']], 'the path draws the hop and the coindex keeps the whole chain');
  // Naming only the hop's two occurrences, the coindex keeps its drawing.
  assert.deepEqual(plan(['dp', 'trace2']), plan(['dp', 'trace2'], '0'));
});

test('a coindex that lists a hop\'s lower occurrence with older copies, while the claim names the landing elsewhere, draws the hop', () => {
  // Saved Japanese topicalization (movement-id-ab ja-causative.astra.B,
  // fixture kept-id-landing) and Dutch stripping focus (rare-relations
  // 15-dutch-stripping, fixture rewrite-stage-new-head): wording coindexes the
  // new lower occurrence with the older copy and leaves the landing's field
  // neutral, so the copy appeared without an arrow.
  const onward = () => [{ id: 'cp', label: 'CP', children: [cat(), { id: 'cbar', label: 'C′', children: [
    { id: 'c', label: 'C', silent: true }, { id: 'tp2', label: 'TP', children: [
      { id: 'trace2', label: 'DP', lineageId: 'cat', silent: true }, keptLanding()[0].children[1]] }] }] }];
  const plan = (claim, value) => withSwitch(value, () => compileRelationRenderPlan([stage(before()),
    stage(keptLanding(), [openClaim]), stage(onward(), [claim])])).frames[2].items
    .filter(item => item.relationRef.stageIndex === 2).map(item => [item.kind, item.sourceNodeId, item.targetNodeId].filter(Boolean));
  for (const claim of [
    { relation: 'subject topicalization', anchors: { topic: 'dp', subjectPosition: 'trace2', thetaPosition: 'trace' },
      priorAnchors: { subjectInSpecIP: 'dp' } },
    { relation: 'successive-cyclic focus movement', anchors: { focusedRemnant: 'dp', intermediateTrace: 'trace2', thetaPosition: 'trace' },
      priorAnchors: { previousLandingSite: 'dp' } }
  ]) {
    assert.deepEqual(plan(claim, '0'), [['coindex'], ['fallback']], `${claim.relation}: wording alone draws the coindex`);
    // The preceding-source field stays a neutral mark, as it does for every
    // structurally read path today.
    assert.deepEqual(plan(claim), [['trajectory', 'trace2', 'dp'], ['coindex'], ['fallback']],
      `${claim.relation}: the path draws the hop beside the coindex`);
  }
  // Without the landing among the claim's anchors, the claim names no hop:
  // the coindex of the lower occurrence and the older copy stays as it is.
  const lowerOnly = { relation: 'subject topicalization', anchors: { subjectPosition: 'trace2', thetaPosition: 'trace' } };
  assert.deepEqual(plan(lowerOnly), plan(lowerOnly, '0'));
  assert.ok(!plan(lowerOnly).some(([kind]) => kind === 'trajectory'));
});

describe('Structural movement several copies', () => {
  // Several occurrences of one lineage displaced in one stage, read from ids,
  // slots and lineage alone. Every claim below uses open names no recognizer
  // knows, so only structure can draw it.
  const leaf = (id, label, word, extra = {}) => ({ id, label, word, children: [], ...extra });

  const paths = (stages, stageIndex, value) => withStructuralMovement(value, () => compileRelationRenderPlan(stages)).frames[stageIndex].items
    .filter(item => item.kind === 'trajectory' && item.relationRef.stageIndex === stageIndex)
    .map(item => `${item.relationRef.relationIndex}:${item.sourceNodeId}->${item.targetNodeId}`).sort();

  // Saved right-node raising (bughunt2 07-en-rnr, fixture unrecognized-movement
  // case 4, stage 4): each conjunct's object moves to the right edge of its own
  // vP in one stage. Both objects share one lineage and keep their ids below.
  const object = (id, extra = {}) => ({ id, label: 'DP', lineageId: 'obj', ...extra,
    children: [leaf(`${id}-d`, 'D', 'the', extra.silent ? { silent: true } : {}), leaf(`${id}-n`, 'N', 'house', extra.silent ? { silent: true } : {})] });
  const conjunct = (n, verb, edge) => {
    const vp = { id: `vp${n}`, label: 'VP', children: [leaf(`v${n}`, 'V', verb), object(`o${n}`, edge ? { silent: true } : {})] };
    return edge ? { id: `edge${n}`, label: 'VP', children: [vp, object(`o${n}e`)] } : vp;
  };
  const rnr = () => [stage([conjunct(1, 'bought'), leaf('and', '&', 'and'), conjunct(2, 'sold')]),
    stage([conjunct(1, 'bought', true), leaf('and', '&', 'and'), conjunct(2, 'sold', true)], [
      { relation: 'kantenbewegung', anchors: { rand: 'o1e', quelle: 'o1' } },
      { relation: 'kantenbewegung', anchors: { rand: 'o2e', quelle: 'o2' } }])];

  test('copies of one lineage, each landing above its own kept occurrence, are separate displacements', () => {
    const [before, after] = rnr();
    const { displacements, refusals } = readStageDisplacements(before.workspaceForest, after.workspaceForest);
    assert.deepEqual(refusals, []);
    assert.deepEqual(displacements.map(d => `${d.sourceNodeId}->${d.targetNodeId}`).sort(), ['o1->o1e', 'o2->o2e']);
    assert.deepEqual(paths(rnr(), 1, '0'), [], 'wording alone draws no arrow');
    assert.deepEqual(paths(rnr(), 1), ['0:o1->o1e', '1:o2->o2e']);
  });

  test('a copy that commands two kept occurrences pairs with neither on its own', () => {
    // Both new copies sit above both conjuncts: no landing commands one kept
    // occurrence alone, so the pairing reads more than one way.
    const [before] = rnr();
    const after = [{ id: 'top', label: 'XP', children: [object('o1e'), { id: 'mid', label: 'XP', children: [object('o2e'),
      { id: 'coord', label: '&P', children: [conjunct(1, 'bought', false), leaf('and', '&', 'and'), conjunct(2, 'sold', false)] }] }] }];
    after[0].children[1].children[1].children[0].children[1].silent = true;
    after[0].children[1].children[1].children[2].children[1].silent = true;
    const { displacements, refusals } = readStageDisplacements(before.workspaceForest, after);
    assert.deepEqual(displacements, []);
    assert.equal(refusals.length, 1);
  });

  // Saved across-the-board relatives. Kept lower copies (movement-id-ab
  // en-atb-relative.A, stage 4): the operator copies at both conjunct edges keep
  // their ids and one new copy lands in Spec-CP, commanding both.
  const opr = (id, extra = {}) => leaf(id, 'D', undefined, { lineageId: 'op', silent: true, ...extra });
  const tp = (n, subject, verb, operator) => ({ id: `tp${n}`, label: 'TP', children: [leaf(`s${n}`, 'D', subject),
    { id: `vp${n}`, label: 'vP', children: [operator, { id: `v${n}p`, label: 'VP', children: [leaf(`v${n}`, 'V', verb), opr(`obj${n}`)] }] }] });
  const coordination = (left, right) => ({ id: 'andP', label: '&P', children: [tp(1, 'John', 'wrote', left),
    { id: 'andbar', label: '&′', children: [leaf('and', '&', 'and'), tp(2, 'Mary', 'reviewed', right)] }] });
  const relative = (landing, left, right) => [{ id: 'cp', label: 'CP', children: [landing, { id: 'cbar', label: 'C′', children: [
    leaf('that', 'C', 'that'), coordination(left, right)] }] }];
  const keptLower = (claim) => [stage([coordination(opr('e1'), opr('e2'))]), stage(relative(opr('high'), opr('e1'), opr('e2')), [claim])];

  test('one new copy commanding several kept occurrences is one landing with several lower copies', () => {
    const claim = { relation: 'dependencia', anchors: { arriba: 'high', bordes: ['e1', 'e2'], objetos: ['obj1', 'obj2'] } };
    const [before, after] = keptLower(claim);
    const { displacements, refusals } = readStageDisplacements(before.workspaceForest, after.workspaceForest);
    assert.deepEqual(refusals, []);
    assert.deepEqual(displacements.map(d => `${d.sourceNodeId}->${d.targetNodeId}`), ['e1->high', 'e2->high']);
    assert.deepEqual(paths(keptLower(claim), 1, '0'), []);
    assert.deepEqual(paths(keptLower(claim), 1), ['0:e1->high', '0:e2->high']);
    // Naming only one of the lower copies names part of the group: no arrow.
    assert.deepEqual(paths(keptLower({ ...claim, anchors: { arriba: 'high', borde: 'e1' } }), 1), []);
  });

  // Kept landing (spellout-v3 60-en-atb-relative, stage 2): the first conjunct's
  // operator keeps its id in Spec-CP, the second's is removed, and new traces
  // hold both preceding slots.
  const keptLanding = () => [stage([coordination(leaf('x1', 'C', undefined, { silent: true }), leaf('x2', 'C', undefined, { silent: true }))]),
    stage(relative(opr('obj1'), leaf('x1', 'C', undefined, { silent: true }), leaf('x2', 'C', undefined, { silent: true })), [])];

  test('a kept-id landing whose preceding slot and a removed sibling copy\'s slot both hold new copies is one shared landing', () => {
    const stages = keptLanding();
    stages[1].workspaceForest = relative(opr('obj1'), leaf('x1', 'C', undefined, { silent: true }), leaf('x2', 'C', undefined, { silent: true }));
    const vp = (root, n) => root[0].children[1].children[1].children[n === 1 ? 0 : 1].children[n === 1 ? 1 : 1];
    // obj1 moved to Spec-CP; t1 and t2 hold the two objects' preceding slots.
    const andbar = stages[1].workspaceForest[0].children[1].children[1].children[1];
    stages[1].workspaceForest[0].children[1].children[1].children[0].children[1].children[1].children[1] = opr('t1');
    andbar.children[1].children[1].children[1].children[1] = opr('t2');
    void vp;
    stages[1].relations = [{ relation: 'dependencia', anchors: { arriba: 'obj1', huellas: ['t1', 't2'] }, priorAnchors: { antes: ['obj1', 'obj2'] } }];
    const { displacements, refusals } = readStageDisplacements(stages[0].workspaceForest, stages[1].workspaceForest);
    assert.deepEqual(refusals, []);
    assert.deepEqual(displacements.map(d => `${d.priorSourceNodeId}:${d.sourceNodeId}->${d.targetNodeId}`).sort(), ['obj1:t1->obj1', 'obj2:t2->obj1']);
    assert.deepEqual(paths(stages, 1), ['0:t1->obj1', '0:t2->obj1']);
    const replay = prepareReplay({ sentence: 'that John wrote and Mary reviewed', derivationStages: structuredClone(stages), includePlayback: true });
    assert.deepEqual([...invariants.checkMovementShownAsMovement(replay, { derivationStages: stages }), ...invariants.checkNoEarlyReveal(replay)], []);
  });

  // Across-the-board head movement (xbar-check-20261101 XM and XH x23, "What
  // did John buy and Mary sell?"): the auxiliary of both conjuncts raises into
  // C. The landing sits inside the complex head, so its own parent holds no
  // lower copy; the complex head's parent commands both.
  const auxiliary = (id, extra = {}) => leaf(id, 'I⁰[past]', extra.silent ? undefined : 'did', { lineageId: 'past', ...extra });
  const conjunctIP = (n, subject, verb, aux) => ({ id: `ip${n}`, label: 'IP', children: [leaf(`s${n}`, 'N⁰', subject),
    { id: `ibar${n}`, label: 'I′', children: [aux, { id: `vp${n}`, label: 'VP', children: [leaf(`v${n}`, 'V⁰', verb)] }] }] });
  const question = (head, left, right) => [{ id: 'cp', label: 'CP', children: [{ id: 'cbar', label: 'C′', children: [head,
    { id: 'coord', label: 'CoP', children: [conjunctIP(1, 'John', 'buy', left),
      { id: 'cobar', label: 'Co′', children: [leaf('and', 'Co⁰', 'and'), conjunctIP(2, 'Mary', 'sell', right)] }] }] }] }];
  const atbHead = (raised, claim) => [stage(question(leaf('c', 'C⁰[+Q]', undefined, { silent: true }), auxiliary('i1'), auxiliary('i2'))),
    stage(question(raised, auxiliary('i1', { silent: true }), auxiliary('i2', { silent: true })), [claim])];
  const claim = { relation: 'hebung', anchors: { ziel: 'raised', quellen: ['i1', 'i2'] } };

  test('a head raised into C from both conjuncts is one landing with several lower copies', () => {
    const adjoined = { id: 'complex', label: 'C⁰', children: [auxiliary('raised'), leaf('c', 'C⁰[+Q]', undefined, { silent: true })] };
    const substituted = { id: 'c', label: 'C⁰[+Q]', children: [auxiliary('raised')] };
    for (const head of [adjoined, substituted]) {
      const stages = atbHead(head, claim);
      const { displacements, refusals } = readStageDisplacements(stages[0].workspaceForest, stages[1].workspaceForest);
      assert.deepEqual(refusals, []);
      assert.deepEqual(displacements.map(d => `${d.sourceNodeId}->${d.targetNodeId} ${d.trajectoryKind}`), ['i1->raised head', 'i2->raised head']);
      assert.deepEqual(paths(atbHead(head, claim), 1, '0'), [], 'wording alone draws no arrow');
      assert.deepEqual(paths(atbHead(head, claim), 1), ['0:i1->raised', '0:i2->raised']);
      const replay = prepareReplay({ sentence: 'did John buy and Mary sell', derivationStages: structuredClone(stages), includePlayback: true });
      assert.deepEqual([...invariants.checkMovementShownAsMovement(replay, { derivationStages: stages }), ...invariants.checkNoEarlyReveal(replay)], []);
    }
  });

  test('a head complex that commands only one of two kept copies pairs with neither', () => {
    // The raised auxiliary joins the first conjunct's subject head: that
    // complex's parent holds the first copy alone, so the shared landing reads
    // more than one way.
    const stages = atbHead(leaf('c', 'C⁰[+Q]', undefined, { silent: true }), claim);
    const firstIP = stages[1].workspaceForest[0].children[0].children[1].children[0];
    firstIP.children[0] = { id: 'complex', label: 'N⁰', children: [auxiliary('raised'), firstIP.children[0]] };
    const { displacements, refusals } = readStageDisplacements(stages[0].workspaceForest, stages[1].workspaceForest);
    assert.deepEqual(displacements, []);
    assert.deepEqual(refusals.map(refusal => refusal.reason), ['shared-landing']);
    assert.deepEqual(paths(stages, 1), []);
  });
});

describe('Across-the-board lower copies', () => {
  // Opus s03 (John likes and Mary hates the new mayor, claude-final2
  // opus-stress, stage 8): right node raising moves the shared object across
  // the board. The landing keeps the first object's id, the lower copies are
  // listed under "traces" (a fresh t1 and the second object, which keeps its
  // id), and the preceding sources are listed only in priorAnchors.
  const leaf = (id, label, word, extra = {}) => ({ id, label, word, children: [], ...extra });
  const object = (n) => ({ id: `dp${n}`, label: 'DP', lineageId: 'mayor', children: [leaf(`d${n}`, 'D', 'the'), leaf(`n${n}`, 'N', 'mayor')] });
  const trace = (id) => leaf(id, 't', undefined, { lineageId: 'mayor', silent: true });
  const conjunct = (n, verb, complement) => ({ id: `ip${n}`, label: 'IP', children: [leaf(`s${n}`, 'DP', n === 1 ? 'John' : 'Mary'),
    { id: `vp${n}`, label: 'VP', children: [leaf(`v${n}`, 'V', verb), complement] }] });
  const coordination = (left, right) => ({ id: 'conjp1', label: 'ConjP', children: [conjunct(1, 'likes', left),
    { id: 'conjbar', label: "Conj'", children: [leaf('conj', 'Conj', 'and'), conjunct(2, 'hates', right)] }] });
  const atb = { relation: 'across-the-board rightward movement', anchors: { moved: 'dp1', traces: ['t1', 'dp2'], adjunctionHost: 'conjp1' },
    priorAnchors: { sources: ['dp1', 'dp2'] } };
  const stage = (workspaceForest, relations = []) => ({ statement: 'State', stageRecord: 'Authored state.', relations, workspaceForest });
  const record = (relation = atb) => ({ sentence: 'John likes and Mary hates the mayor', derivationStages: [
    stage([coordination(object(1), object(2))]),
    stage([{ id: 'conjp2', label: 'ConjP', children: [coordination(trace('t1'), trace('dp2')), object(1)] }], [relation])
  ] });

  test('lower copies listed as traces beside prior sources move to the one shared landing at its moment', () => {
    const authored = record(), replay = prepareReplay({ ...structuredClone(authored), includePlayback: true });
    const steps = replay.playbackSteps;
    const at = steps.findIndex(step => step.replayKind === 'relation' && step.replayRelationIdentity?.stageIndex === 1);
    assert.ok(at > 0);
    const paths = replay.relationRenderPlan.frames[1].items.filter(item => item.kind === 'trajectory' && item.relationRef.stageIndex === 1);
    assert.deepEqual(paths.map(item => `${item.sourceNodeId}->${item.targetNodeId}`).sort(), ['dp2->dp1', 't1->dp1']);
    assert.equal(steps.findIndex(step => step.replayVisibleNodeIds?.includes('conjp2')), at, 'the new adjunction segment appears at the moment');
    const findings = [invariants.checkNoEarlyReveal(replay), invariants.checkMovementShownAsMovement(replay, authored),
      invariants.checkAttachAtMerge(replay), checkStepSemantics(replay, authored), checkMovementUnrendered(replay, authored)].flat();
    assert.deepEqual(findings, []);
  });

  test('a listed copy that holds no preceding source slot proves no group', () => {
    const unrelated = record({ ...atb, anchors: { ...atb.anchors, traces: ['t1', 'conj'] } });
    const replay = prepareReplay({ ...structuredClone(unrelated), includePlayback: true });
    assert.deepEqual(replay.relationRenderPlan.frames[1].items.filter(item => item.kind === 'trajectory' && item.relationRef.stageIndex === 1), []);
  });

  describe('Lower copies that retain their source IDs', () => {
    // Opus n3-49 (What did John buy and Mary sell?, claude-final-review
    // opus-parts, stage 9) names the two lower copies themselves as the sources
    // of its across-the-board movement, without separate trace witnesses.

    const conjunct = (n, verb, silent) => ({ id: `VP${n}`, label: 'V', children: [leaf(verb, 'V', verb),
      leaf(`what${n}`, 'D', 'what', { lineageId: 'wh', ...(silent ? { silent: true } : {}) })] });
    const coordination = silent => ({ id: 'andP', label: '&', children: [conjunct(1, 'buy', silent),
      { id: 'andbar', label: '&', children: [leaf('and', '&', 'and'), conjunct(2, 'sell', silent)] }] });
    const clause = silent => ({ id: 'CP1', label: 'C', children: [leaf('C0', 'C', 'did'), coordination(silent)] });
    const atb = { relation: 'acrossTheBoardMovement', anchors: { sources: ['what1', 'what2'], landing: 'what3' } };

    const record = () => ({ sentence: 'what did buy and sell', derivationStages: [
      stage([clause(false)]),
      stage([{ id: 'CP2', label: 'C', children: [leaf('what3', 'D', 'what', { lineageId: 'wh' }), clause(true)] }], [atb])
    ] });

    test('an across-the-board claim whose sources are the lower copies moves both to one landing at its moment', () => {
      const authored = record(), replay = prepareReplay({ ...structuredClone(authored), includePlayback: true });
      const steps = replay.playbackSteps;
      const at = steps.findIndex(step => step.replayKind === 'relation' && step.replayRelationIdentity?.stageIndex === 1);
      assert.ok(at > 0);
      for (const id of ['what3', 'CP2']) assert.equal(steps.findIndex(step => step.replayVisibleNodeIds?.includes(id)), at, `${id} appears at the moment`);
      const paths = replay.relationRenderPlan.frames[1].items.filter(item => item.kind === 'trajectory' && item.relationRef.stageIndex === 1);
      assert.deepEqual(paths.map(item => `${item.sourceNodeId}->${item.targetNodeId}`).sort(), ['what1->what3', 'what2->what3']);
      const findings = [invariants.checkNoEarlyReveal(replay), invariants.checkMovementShownAsMovement(replay, authored),
        invariants.checkAttachAtMerge(replay), checkStepSemantics(replay, authored), checkMovementUnrendered(replay, authored)].flat();
      assert.deepEqual(findings, []);
    });

    test('trace witnesses naming the same lower copies change nothing', () => {
      const plain = record(), witnessed = record();
      witnessed.derivationStages[1].relations[0].anchors.traceWitnesses = ['what1', 'what2'];
      const [a, b] = [plain, witnessed].map(input => prepareReplay({ ...structuredClone(input), includePlayback: true }));
      assert.deepEqual(b.playbackSteps.map(step => step.replayVisibleNodeIds), a.playbackSteps.map(step => step.replayVisibleNodeIds));
      assert.deepEqual(invariants.checkNoEarlyReveal(b), []);
    });
  });
});
