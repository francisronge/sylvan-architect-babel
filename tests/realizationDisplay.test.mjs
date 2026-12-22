import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test, { describe } from 'node:test';
import { prepareReplay } from '../replay/prepareReplay.ts';
import { isPlanItemRevealed } from '../replay/relations/renderPlan.ts';
import { withRealizationDisplays } from '../replay/realizationDisplay.ts';
import {
  layoutVisualFrames,
  prepareVisualRecord,
  realizationDistanceFindings,
  VIEWPORTS
} from './helpers/visualFrames.mjs';
import { checkMarkDistance, checkRealizationDistance, plaqueNearbyReach } from './helpers/visualRules.mjs';
import { nearbyPlaqueReach } from '../replay/relations/plaquePlacement.ts';
import { returnsWithinReach } from '../replay/relations/pocketHold.ts';
import { normalizeParseBundle } from '../server/babelParser/parseNormalization.js';
import { inspectDerivationWorkspaces } from '../server/babelParser/derivationCompiler.js';
import { createTreeBankBundleSnapshot, loadTreeBankBundleSnapshot } from '../services/treeBankSnapshot.js';
import { runQualificationAttempt } from '../contractQualification/run.js';

/** Every realization-style plate each Replay step reveals, as the renderer selects it. */
const platesPerStep = prepared => {
  const played = new Map();
  return prepared.playbackSteps.map(step => {
    const stage = step.replayFrameIndex;
    if (!played.has(stage)) played.set(stage, new Set());
    const identity = step.replayKind === 'relation' ? step.replayRelationIdentity : null;
    if (identity?.stageIndex === stage) played.get(stage).add(identity.relationIndex);
    return { step, plates: (prepared.relationRenderPlan.frames[stage]?.items ?? []).filter(item => item.kind === 'node-plaque'
      && item.plaqueStyle === 'realization'
      && isPlanItemRevealed(item, stage, played.get(stage), identity?.relationIndex ?? null)) };
  });
};
const canopyPlates = plan => {
  const frame = plan.frames.at(-1);
  return frame.items.filter(item => item.kind === 'node-plaque' && item.plaqueStyle === 'realization'
    && isPlanItemRevealed(item, frame.stageIndex, null));
};
const text = item => item.rows.map(row => row.label ? `${row.label} → ${row.value}` : row.value).join(' / ');

const leaf = (id, label, word, extra = {}) => ({ id, label, word, ...extra });
const forest = [{ id: 'tp', label: 'TP', children: [
  { id: 'dp', label: 'DP', children: [leaf('mia', 'N', 'Mia')] },
  { id: 'tbar', label: "T'", children: [
    { id: 'vt', label: 'T', children: [leaf('go', 'V', 'go'), leaf('past', 'T', 'past', { silent: true })] },
    { id: 'np', label: 'NP', children: [leaf('home', 'N', 'home')] }
  ] }
] }];
const stage = (relations, realizations) => ({ statement: 'Authored stage', stageRecord: 'The authored analysis.',
  workspaceForest: forest, relations, ...(realizations ? { realizations } : {}) });
const association = (name, ids) => ({ relation: name, anchors: { participants: ids } });
const record = relations => ({ sentence: 'Mia went home.', inputTokens: ['Mia', 'went', 'home'], includePlayback: true,
  derivationStages: [stage([]), stage(relations, [{ nodeIds: ['vt'], tokenIndices: [1] }, { nodeIds: ['mia'], tokenIndices: [0] }])] });

test('a realized form its leaves do not spell is drawn at its owner moment, persists and reaches the Canopy', () => {
  const prepared = prepareReplay(record([association('Clause typing', ['tp']), association('Tense realization', ['vt'])]));
  const steps = platesPerStep(prepared);
  const owner = steps.findIndex(({ step }) => step.replayKind === 'relation' && step.replayFrameIndex === 1
    && step.replayRelationIdentity.relationIndex === 1);
  assert(owner > 0);
  steps.forEach(({ plates }, index) => assert.deepEqual(plates.map(text), index < owner ? [] : ['go → went'], `step ${index + 1}`));
  assert.deepEqual(steps[owner].plates[0].anchorNodeIds, ['go'], 'anchored on the pronounced contributor, where the word stands');
  assert.equal(steps[owner].plates[0].relationRef.relationIndex, 1, 'the owning relation focuses its plate');
  // The group whose leaves spell its text ("Mia") draws nothing.
  assert.deepEqual(canopyPlates(prepareReplay({ ...record([association('Clause typing', ['tp']),
    association('Tense realization', ['vt'])]), includePlayback: false }).relationRenderPlan).map(text), ['go → went']);
});

test('an association no single relation owns is drawn at its latest covering relation, never first at a Stage Record', () => {
  // Relations 1 and 2 both cover vt; relation 3, which follows them, does not.
  const prepared = prepareReplay(record([association('Tense lowering', ['vt']), association('Tense realization', ['vt']),
    association('Clause typing', ['tp'])]));
  const steps = platesPerStep(prepared);
  const firstShown = steps.findIndex(({ plates }) => plates.length);
  assert(firstShown >= 0, 'the realized form is drawn');
  assert.equal(steps[firstShown].step.replayKind, 'relation');
  assert.deepEqual(steps[firstShown].step.replayRelationIdentity, { stageIndex: 1, relationIndex: 1 });
  assert.deepEqual(steps[firstShown].plates.map(text), ['go → went']);
  assert.deepEqual(steps[firstShown].step.replayRealizations.find(group => group.nodeIds.includes('vt')), { nodeIds: ['vt'], tokenIndices: [1] },
    'the plate shows exactly when Replay makes the association active');
  assert(steps.slice(0, firstShown).every(({ step }) => !step.replayRealizations?.some(group => group.nodeIds.includes('vt'))));
});

test('do-support shows "did" at its latest covering relation, never first at the Stage Record, without duplicating "left"', () => {
  const fixture = JSON.parse(readFileSync(new URL('../fixtures/showcase/scope-ellipsis-coordination.json', import.meta.url), 'utf8')).cases[3];
  assert.equal(fixture.sentence, 'John left, and Mary did too.');
  const prepared = prepareReplay({ derivationStages: fixture.derivationStages, sentence: fixture.sentence,
    inputTokens: fixture.inputTokens, includePlayback: true });
  const steps = platesPerStep(prepared);
  // Relation 3 states "did" but also anchors the elided VP outside the group,
  // so it does not settle the tie with the ellipsis licensing relation 4: the
  // plate waits for relation 4, the latest covering relation.
  const firstShown = steps.findIndex(({ plates }) => plates.some(item => item.realization));
  assert(firstShown >= 0, 'the realized form is drawn');
  assert.equal(steps[firstShown].step.replayKind, 'relation');
  assert.deepEqual(steps[firstShown].step.replayRelationIdentity, { stageIndex: 2, relationIndex: 3 });
  const did = steps.at(-1).plates.filter(item => item.realization);
  assert.deepEqual(did.map(text), ['do → did']);
  assert.deepEqual(did[0].anchorNodeIds, ['do']);
  // "left" is already drawn by the relation's own PF realization plate: one plate, not two.
  const onLeft = canopyPlates(prepared.relationRenderPlan).filter(item => item.anchorNodeIds.includes('jcomplex'));
  assert.equal(onLeft.length, 1);
  assert.equal(onLeft[0].realization, undefined);
  assert.deepEqual(canopyPlates(prepared.relationRenderPlan).filter(item => item.realization).map(text), ['do → did']);
});

test('of relations covering one association, the one stating its realized text owns it, whatever its field names', () => {
  // The s1-11 shape: do-support names the head among many anchors; a separate realization states the text.
  const support = { relation: 'do-support', anchors: { finiteHead: 'vt', insertedAuxiliary: 'go', inflection: 'past' },
    values: { operation: 'Insert the supporting verb in finite T.' } };
  const stating = { relation: 'past-tense realization', anchors: { source: 'vt' }, values: { morphology: 'irregular past', text: 'WENT' } };
  const steps = platesPerStep(prepareReplay(record([support, stating])));
  const firstShown = steps.findIndex(({ plates }) => plates.length);
  assert(firstShown >= 0, 'the realized form is drawn');
  assert.equal(steps[firstShown].step.replayKind, 'relation');
  assert.deepEqual(steps[firstShown].step.replayRelationIdentity, { stageIndex: 1, relationIndex: 1 });
  assert.equal(steps[firstShown].plates[0].relationRef.relationIndex, 1);
  assert(!steps[firstShown].step.replayRealizationDiagnostics?.some(text => text.includes('AMBIGUOUS')), 'no ambiguity remains');
  // Two relations stating the text stay ambiguous: the plate waits for the latter.
  const both = platesPerStep(prepareReplay(record([stating, { ...support, values: { form: 'went' } }])));
  assert.deepEqual(both[both.findIndex(({ plates }) => plates.length)].step.replayRelationIdentity, { stageIndex: 1, relationIndex: 1 });
});

test('realized text is the sentence stretch at the word-list positions', async () => {
  const { realizedInputText } = await import('../replay/realizationDisplay.ts');
  assert.equal(realizedInputText([4], 'John left, and Mary did too.', ['John', 'left', 'and', 'Mary', 'did', 'too']), 'did');
  assert.equal(realizedInputText([0, 1, 2], '読んだ本', ['読', 'ん', 'だ', '本']), '読んだ');
  assert.equal(realizedInputText([0, 2], 'a b c', ['a', 'b', 'c']), 'a … c');
});

test('a realized-form plate takes a nearby pocket beside its pronounced word', async () => {
  const { VIEWPORTS, prepareVisualRecord, layoutVisualFrames } = await import('./helpers/visualFrames.mjs');
  const { nearbyPlaqueReach } = await import('../replay/relations/plaquePlacement.ts');
  const { includePlayback, ...input } = record([association('Clause typing', ['tp']), association('Tense realization', ['vt'])]);
  const frames = layoutVisualFrames(prepareVisualRecord(input), VIEWPORTS.filter(viewport => viewport.name === 'desktop'));
  const plates = frames.flatMap(frame => frame.plaques.filter(plaque => plaque.text.includes('went')));
  assert(plates.length > 0);
  for (const plate of plates) {
    assert.match(plate.id, /@go::__leaf$/u, "attached at the word go itself");
    const distance = Math.hypot(plate.rect.x + plate.rect.width / 2 - plate.anchor.x, plate.rect.y + plate.rect.height / 2 - plate.anchor.y);
    assert(distance <= nearbyPlaqueReach(plate.size), `${plate.id} sits ${Math.round(distance)} from its word`);
  }
});

// Stage 2 activates the group realizing "went" (go + silent past); stage 3 retains it.
const retained = (relations, verb = 'go') => {
  const groups = [{ nodeIds: ['vt'], tokenIndices: [1] }, { nodeIds: ['mia'], tokenIndices: [0] }];
  const restated = structuredClone(forest);
  restated[0].children[1].children[0].children[0].word = verb;
  return { ...record([]), derivationStages: [stage([]), stage([association('Tense realization', ['vt'])], groups),
    { ...stage(relations, groups), workspaceForest: restated }] };
};
const stagePlates = (prepared, stageIndex) => platesPerStep(prepared).filter(({ step }) => step.replayFrameIndex === stageIndex);

test('a retained group plate stays until a plate the stage introduces shows the same form at its own moment', () => {
  const suppletive = { relation: 'Suppletive past-tense realization', anchors: { tense: 'past', verb: 'go', verbalComplex: 'vt' },
    values: { lexicalBase: 'go', realization: 'went', tense: 'past' } };
  const steps = stagePlates(prepareReplay(retained([association('Clause typing', ['tp']), suppletive])), 2);
  assert.deepEqual(steps.map(({ step }) => step.replayRelationIdentity?.relationIndex ?? step.operation), [0, 1, 'StageRecord']);
  assert.deepEqual(steps[0].plates.map(text), ['go → went'], 'the realized form stays before the relation plate appears');
  for (const { plates } of steps.slice(1))
    assert.deepEqual(plates.map(text), ['realization → went / tense → past'], 'one plate, not two, once the relation plate shows');
});

test('a retained group keeps its preceding display until the moment Replay paints its restated word', () => {
  const prepared = prepareReplay(retained([association('Clause typing', ['tp']),
    { relation: 'Past spell-out', anchors: { verb: 'go' } }], 'went'));
  const steps = stagePlates(prepared, 2);
  assert.deepEqual(steps.map(({ step }) => step.replayRelationIdentity?.relationIndex ?? step.operation), [0, 1, 'StageRecord']);
  assert.deepEqual(steps[0].plates.map(text), ['go → went'], 'the tree still shows go');
  assert.deepEqual(steps[1].plates.map(text), [], 'went now stands in the tree');
  assert.deepEqual(steps[2].plates.map(text), []);
  assert.deepEqual(canopyPlates(prepared.relationRenderPlan).map(text), []);
});

test('a restated group plate retires at the restatement even when a later plate shows the same form', () => {
  // Relation 2 restates go as went; relation 3, on the silent tense, shows "went" again.
  const tense = { relation: 'Suppletive past-tense realization', anchors: { tense: 'past' },
    values: { lexicalBase: 'go', realization: 'went', tense: 'past' } };
  const steps = stagePlates(prepareReplay(retained([association('Clause typing', ['tp']),
    { relation: 'Past spell-out', anchors: { verb: 'go' } }, tense], 'went')), 2);
  assert.deepEqual(steps.map(({ step }) => step.replayRelationIdentity?.relationIndex ?? step.operation), [0, 1, 2, 'StageRecord']);
  assert.deepEqual(steps[0].plates.map(text), ['go → went'], 'the tree still shows go');
  assert.deepEqual(steps[1].plates.map(text), [], 'went stands in the tree from the restatement on');
  for (const { plates } of steps.slice(2)) assert.deepEqual(plates.map(text), ['realization → went / tense → past']);
});

test('a retained group plate retires at the replacement plate Replay reaches first, whatever its authored order', () => {
  const tense = realization => ({ relation: 'Suppletive past-tense realization', anchors: { tense: 'past' },
    values: { lexicalBase: 'go', realization, tense: 'past' } });
  const prepared = prepareReplay(retained([tense('went'), tense('WENT')]));
  // Replay may play a stage's moments out of authored order; play relation 1 first.
  const steps = [...prepared.playbackSteps], moments = steps.flatMap((step, index) => step.replayFrameIndex === 2
    && step.replayKind === 'relation' ? [index] : []);
  assert.equal(moments.length, 2);
  [steps[moments[0]], steps[moments[1]]] = [steps[moments[1]], steps[moments[0]]];
  const base = { ...prepared.relationRenderPlan, frames: prepared.relationRenderPlan.frames.map(frame =>
    ({ ...frame, items: frame.items.filter(item => !item.realization) })) };
  const plan = withRealizationDisplays(base, prepared.replayDerivationFrames, { sentence: 'Mia went home.',
    inputTokens: ['Mia', 'went', 'home'], steps });
  const group = plan.frames[2].items.filter(item => item.realization);
  assert.deepEqual(group.map(item => item.realization.retiredAt), [{ stageIndex: 2, relationIndex: 1 }]);
});

describe('Realization plate near owner', () => {
  /* A realization group's plate takes the nearest clear pocket to its owner, whatever
   * its width. Francis, 27 October 2026, on Sol n4-26-tr-long-embedded: "Plaque very
   * low". Main sent plates wider than the 480-unit local pocket below their subtree;
   * this 590-unit plate for oku -DIK-AGR.3SG -(n)I stood 5.9 nearby reaches from its
   * verb, below the whole tree, from frame 66 on. */

  const record = JSON.parse(readFileSync(new URL('./data/realizationPlateRecord.json', import.meta.url), 'utf8'));

  test('a wide realization plate stands by its owner, in the nearest pocket that stays clear', () => {
    const frames = layoutVisualFrames(prepareVisualRecord(record), [VIEWPORTS[0]], { steps: Array.from({ length: 28 }, (_, i) => 66 + i) });
    const plates = frames.flatMap(frame => frame.plaques.filter(plaque => plaque.realization && plaque.id.includes('okuduğunu')));
    assert.equal(plates.length, 28, 'the plate shows from frame 66');
    for (const plate of plates) {
      const size = plate.size ?? plate.rect;
      const distance = Math.hypot(plate.rect.x + size.width / 2 - plate.anchor.x, plate.rect.y + size.height / 2 - plate.anchor.y);
      assert(distance < 1.5 * plaqueNearbyReach(size), `${Math.round(distance)} units from its owner`);
    }
    assert.deepEqual(realizationDistanceFindings(frames), []);
  });

  test('control: a realization plate far from its owner is reported only while a nearer pocket stays clear', () => {
    const plate = (x, y) => ({ id: 'plaque(3:1 : oku → okuduğunu)@eV::__leaf', text: 'oku', rect: { x, y, width: 590, height: 182 }, radius: 14,
      claims: ['3:1'], realization: true, anchor: { x: 0, y: 0 } });
    const frame = (plaque, reserves) => ({ frame: 83, viewport: 'desktop', zoom: 0.08, texts: [], lines: [], plaques: [plaque], reserves });
    assert.deepEqual(checkRealizationDistance(frame(plate(-1500, 2700), [])).map(found => [found.rule, found.subtype]),
      [['mark-distance', 'realization']], 'below the tree with open space beside its owner');
    assert.deepEqual(checkRealizationDistance(frame(plate(100, 60), [])), [], 'beside its owner');
    const wall = [{ x: -6000, y: -6000, width: 12000, height: 8660 }];
    assert.deepEqual(checkRealizationDistance(frame(plate(-1500, 2700), wall)), [], 'every nearer pocket is taken');
  });

  test('control: mark-distance still reports a realization plate beyond its reach where every nearer pocket is taken', () => {
    // A plate the realization subtype passes, since nothing nearer is clear, is still a
    // plaque standing beyond its nearby reach, as it was before that subtype.
    const plate = (width, height, distance) => ({ id: 'plaque(3:1 : oku → okuduğunu)@eV::__leaf', text: 'oku',
      rect: { x: -width / 2, y: distance - height / 2, width, height }, radius: 14, claims: ['3:1'], realization: true, anchor: { x: 0, y: 0 } });
    // Reserved boxes over every pocket nearer than the plate by the audit's margin.
    const frame = plaque => ({ frame: 83, viewport: 'desktop', zoom: 0.08, texts: [], lines: [], plaques: [plaque],
      reserves: [{ x: -6000, y: -6000, width: 12000, height: 6000 + (plaque.rect.y + plaque.rect.height / 2) / 1.1 + plaque.rect.height }] });
    const judged = plaque => [...checkMarkDistance(frame(plaque)), ...checkRealizationDistance(frame(plaque))]
      .map(found => [found.rule, found.subtype, Math.round(found.measure * 100) / 100]);
    const small = plate(200, 40, 2.12 * plaqueNearbyReach({ width: 200, height: 40 }));
    assert.deepEqual(judged(small), [['mark-distance', 'plaque', 2.12]], 'a 200 by 40 plate');
    // Allocation places a plate wider than the local pocket beside its owner too (placedLocally).
    const wide = plate(590, 182, 2.12 * plaqueNearbyReach({ width: 590, height: 182 }));
    assert.deepEqual(judged(wide), [['mark-distance', 'plaque', 2.12]], 'a 590 by 182 plate');
  });

  test('a realization plate wider than the local pocket has the nearby reach of the pocket it is placed in', () => {
    // Allocation places such a plate beside its owner, as it places a wide theta grid,
    // so the schedule brings it near (bringNear) and lets it return within reach.
    const wide = { width: 590, height: 182 };
    assert.equal(nearbyPlaqueReach(wide), Infinity, 'a wide plaque of another kind goes below its subtree');
    assert.equal(nearbyPlaqueReach({ ...wide, realizedForm: true }), nearbyPlaqueReach({ ...wide, thetaGrid: true }));
    assert(Number.isFinite(nearbyPlaqueReach({ ...wide, realizedForm: true })));
    const anchor = { x: 0, y: 0 }, far = { x: -295, y: 2000, ...wide }, near = { x: 110, y: -91, ...wide };
    const blocker = { x: 120, y: -80, width: 40, height: 40 };
    assert.equal(returnsWithinReach({ before: { pocket: far, anchor }, after: { pocket: near, anchor }, owner: 'plate', move: { x: 0, y: 0 },
      realizedForm: true }, [blocker], []), true, 'it comes back within reach once what blocked the nearer pocket has gone');
  });
});

describe('Realizations', () => {
  const leaf = (id, word, fields = {}) => ({ id, label: id, children: [], ...(word === undefined ? {} : { word }), ...fields });
  const root = (children, fields = {}) => ({ id: 'phrase', label: 'VP', children, ...fields });
  const stage = (tree, realizations, relations = []) => ({
    statement: 'The authored realization holds.', stageRecord: 'These syntax objects realize the supplied input.',
    relations, workspaceForest: [tree], ...(realizations === undefined ? {} : { realizations })
  });
  const group = (nodeIds, tokenIndices) => ({ nodeIds, tokenIndices });
  const normalize = (stages, sentence, framework = 'minimalism') =>
    normalizeParseBundle({ derivationStages: stages }, framework, sentence, 'grok', true);
  const nodes = (tree) => [tree, ...(tree.children || []).flatMap(nodes)];

  test('collective realizations preserve morphology, ordinary indices and all saved/replayed stage state in both frameworks', () => {
    for (const framework of ['xbar', 'minimalism']) {
      const tree = root([leaf('subject', 'Mia', { tokenIndex: 0 }), leaf('root', 'walk'), leaf('past', '-ed')]);
      const groups = [group(['root', 'past'], [1])];
      const stages = [stage(tree), stage({ refId: 'phrase' }, groups, [{
        relation: 'Authored realization', anchors: { participants: ['root', 'past'] }, values: { form: 'walked' }
      }])];
      const original = structuredClone(stages);
      const bundle = normalize(stages, 'Mia walked', framework);
      const analysis = bundle.analyses[0];
      assert.deepEqual(nodes(analysis.tree).filter((node) => node.word).map(({ word }) => word), ['Mia', 'walk', '-ed']);
      assert.deepEqual(nodes(analysis.tree).filter((node) => 'tokenIndex' in node).map(({ id, tokenIndex }) => [id, tokenIndex]), [['subject', 0]]);
      assert.deepEqual(analysis.tree.surfaceSpan, [0, 1]);
      assert.deepEqual(analysis.derivationStages[1].realizations, groups);
      assert.ok(prepareReplay({ derivationStages: analysis.derivationStages, sentence: 'Mia walked', includePlayback: true }).playbackSteps.length > 0);
      assert.deepEqual(loadTreeBankBundleSnapshot(createTreeBankBundleSnapshot(bundle)), JSON.parse(JSON.stringify(bundle)));
      assert.deepEqual(stages, original);
      assert.deepEqual(inspectDerivationWorkspaces(stages, { sentence: 'Mia walked' }).flatMap(({ diagnostics }) => diagnostics), []);
    }
  });

  test('explicit groups support irregular, phrasal, repeated, separated and shared-source associations', () => {
    const cases = [
      ['went', root([leaf('root'), leaf('past')]), [group(['root', 'past'], [0])]],
      ['has walked', root([leaf('complex', 'walk')]), [group(['complex'], [0, 1])]],
      ['walked', root([root([leaf('root', 'walk'), leaf('past', '-ed')], { id: 'domain' })]), [group(['domain'], [0])]],
      ['had had', root([leaf('first', 'have'), leaf('second', 'have')]), [group(['first'], [0]), group(['second'], [1])]],
      ['a middle b', root([leaf('pair', 'pieces'), leaf('middle', 'middle')]), [group(['pair'], [0, 2])]],
      ['dogs cats', root([leaf('dogs', 'dog'), leaf('cats', 'cat'), leaf('plural')]),
        [group(['dogs', 'plural'], [0]), group(['cats', 'plural'], [1])]],
      ['walked', root([leaf('word', 'walked', { tokenIndex: 0 }), leaf('past')]), [group(['word', 'past'], [0])]]
    ];
    for (const [sentence, tree, groups] of cases) {
      const result = normalize([stage(tree, groups)], sentence).analyses[0];
      assert.deepEqual(result.derivationStages[0].realizations, groups, sentence);
      assert.deepEqual(inspectDerivationWorkspaces([stage(tree, groups)], { sentence })[0].diagnostics, [], sentence);
      if (sentence === 'a middle b') {
        assert.equal(nodes(result.tree).find(({ id }) => id === 'pair').surfaceSpan, undefined);
        assert.equal(nodes(result.tree).find(({ id }) => id === 'middle').tokenIndex, 1);
      }
    }
  });

  test('realizations cannot bypass whole-phrase silence or hide additional pronounced material', () => {
    const invalid = [
      [root([leaf('root', 'walk'), leaf('past', '-ed')], { silent: true }), [group(['root', 'past'], [0])], 'DERIVATION_REALIZATION_SILENT'],
      [root([root([leaf('root', 'walk')], { id: 'silent-domain', silent: true })]), [group(['silent-domain'], [0])], 'DERIVATION_REALIZATION_SILENT'],
      [root([leaf('root', 'walk'), leaf('extra', 'again')]), [group(['root'], [0])], 'DERIVATION_REALIZATION_COVERAGE']
    ];
    for (const [tree, groups, ruleId] of invalid) {
      assert.throws(() => normalize([stage(tree, groups)], 'walked'), (error) => error.failure.ruleId === ruleId);
    }
    const tree = root([leaf('root', 'walk'), leaf('past', '-ed'), leaf('lower', 'walk', { silent: true })]);
    assert.deepEqual(normalize([stage(tree, [group(['phrase'], [0])])], 'walked').analyses[0].tree.children[2], tree.children[2]);
  });

  test('precise diagnostics preserve invalid group shape, references, indices and conflicts', () => {
    const cases = [
      [null, {}, '.realizations', 'DERIVATION_REALIZATION_SHAPE'],
      [[{ nodeIds: ['root'], tokenIndices: [0], form: 'walked' }], {}, '.realizations[0]', 'DERIVATION_REALIZATION_SHAPE'],
      [[group(['root', 'root'], [0])], {}, '.realizations[0].nodeIds[1]', 'DERIVATION_REALIZATION_SHAPE'],
      [[group(['missing'], [0])], {}, '.realizations[0].nodeIds[0]', 'DERIVATION_REALIZATION_SOURCE'],
      [[group(['root'], [1])], {}, '.realizations[0].tokenIndices[0]', 'DERIVATION_REALIZATION_TOKEN'],
      [[group(['root'], [0]), group(['past'], [0])], {}, '.realizations[1].tokenIndices[0]', 'DERIVATION_REALIZATION_TOKEN'],
      [[group(['root', 'past'], [0])], { tokenIndex: 0 }, '.workspaceForest[0].children[0].tokenIndex', 'DERIVATION_REALIZATION_DIRECT_INDEX']
    ];
    for (const [groups, fields, suffix, ruleId] of cases) {
      const stages = [stage(root([leaf('root', 'walk', fields), leaf('past', '-ed')]), groups)];
      const original = structuredClone(stages);
      assert.throws(() => normalize(stages, 'walked'), (error) => {
        assert.equal(error.failure.ruleId, ruleId);
        assert.equal(error.failure.fieldPath, `$.derivationStages[0]${suffix}`);
        return true;
      });
      const inspected = inspectDerivationWorkspaces(stages, { sentence: 'walked', analysisIndex: 2, fieldPath: '$.analyses[2]' });
      assert.ok(inspected[0].diagnostics.some((issue) => issue.ruleId === ruleId && issue.fieldPath === `$.analyses[2].derivationStages[0]${suffix}`));
      assert.deepEqual(inspected[0].authoredStage, original[0]);
      assert.deepEqual(stages, original);
    }
  });

  test('groups are current-stage state; omission neither inherits earlier groups nor relaxes ordinary matching', () => {
    const tree = root([leaf('root', 'walk'), leaf('past', '-ed')]);
    assert.throws(() => normalize([stage(tree, [group(['root', 'past'], [0])]), stage({ refId: 'phrase' })], 'walked'),
      (error) => error.failure.ruleId === 'SURFACE_ORDER_EXACT');
    const plain = leaf('word', 'walked');
    assert.deepEqual(normalize([stage(plain, [])], 'walked').analyses[0].tree, normalize([stage(plain)], 'walked').analyses[0].tree);
    const earlier = leaf('word', 'walk', { tokenIndex: 0 });
    assert.deepEqual(normalize([stage(earlier, []), stage(plain)], 'walked').analyses[0].tree,
      normalize([stage(earlier), stage(plain)], 'walked').analyses[0].tree);
    const partial = [stage(tree, [group(['root', 'past'], [1])]), stage(root([leaf('subject', 'Mia'), tree], { id: 'final' }), [group(['root', 'past'], [1])])];
    assert.equal(normalize(partial, 'Mia walked').analyses.length, 1);
  });

  test('collective realization coverage accepts a final forest without inventing a tree', () => {
    const split = { ...stage(leaf('root', 'walk'), [group(['root', 'past'], [0])]),
      workspaceForest: [leaf('root', 'walk'), leaf('past', '-ed')] };
    const analysis = normalize([split], 'walked').analyses[0];
    assert.equal(analysis.tree, undefined);
    assert.deepEqual(analysis.finalForest.map(({ id }) => id), ['root', 'past']);
    assert.deepEqual(analysis.finalForest.map(({ surfaceSpan }) => surfaceSpan), [[0, 0], [0, 0]]);
    assert.deepEqual(inspectDerivationWorkspaces([split], { sentence: 'walked' })[0].diagnostics.map(({ ruleId }) => ruleId),
      ['DERIVATION_FINAL_WORKSPACE_MULTIPLE_ROOTS']);
  });

  test('realization membership and assignments use exact authored IDs, including spaces', () => {
    const tree = root([leaf(' whole ', 'Mia'), leaf(' stem ', 'walk'), leaf(' past ', '-ed')]);
    const groups = [group([' stem ', ' past '], [1])];
    const result = normalize([stage(tree, groups)], 'Mia walked').analyses[0];
    assert.equal(result.tree.children[0].id, ' whole ');
    assert.equal(result.tree.children[0].tokenIndex, 0);
    assert.deepEqual(result.derivationStages[0].realizations, groups);
    assert.throws(() => normalize([stage(tree, [group(['stem', ' past '], [1])])], 'Mia walked'),
      (error) => error.failure.ruleId === 'DERIVATION_REALIZATION_SOURCE');
  });

  test('inspection retains exact input, raw groups and missing ownership without putting diagnostics in Replay prose', () => {
    const tree = root([leaf('root', 'walk'), leaf('past', '-ed')]);
    const stages = [stage(tree), stage({ refId: 'phrase' }, [group(['root', 'past'], [0])])];
    const attempt = { id: 'realization-inspection', request: { sentence: 'walked', framework: 'minimalism' },
      model: { providerRoute: 'grok', providerModel: 'fixture', nativeSettings: {} }, source: { kind: 'raw-text-file', path: 'in-memory' } };
    const outcome = runQualificationAttempt({ attempt, rawOutputBytes: Buffer.from(JSON.stringify({ derivationStages: stages })) });
    assert.ok(outcome.bundle);
    assert.deepEqual(outcome.inspection.input, { sentence: 'walked', tokens: ['walked'] });
    assert.deepEqual(outcome.inspection.analyses[0].stages[1].authoredStage, stages[1]);
    assert.match(outcome.inspection.analyses[0].realizationReplayDiagnostics.join('\n'), /REALIZATION_MISSING_OWNER/);
    const malformed = structuredClone(stages);
    malformed[1].realizations[0].tokenIndices = [1];
    const failed = runQualificationAttempt({ attempt, rawOutputBytes: Buffer.from(JSON.stringify({ derivationStages: malformed })) });
    assert.equal(failed.bundle, null);
    assert.deepEqual(failed.inspection.input, outcome.inspection.input);
    assert.deepEqual(failed.inspection.analyses[0].stages[1].authoredStage, malformed[1]);
  });
});
