import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import { recoverMovementEvidence } from '../replay/relations/movementEvidence.ts';
import { prepareReplay } from '../replay/prepareReplay.ts';
import { treeLabelRunsForStep } from '../replay/treeLabelRuns.ts';
import fs from 'node:fs';
import { frameStructure } from './helpers/replayInvariants.mjs';
import { checkMovementUnrendered } from './helpers/replayContractWarnings.mjs';

// The shape of two saved Opus across-the-board analyses (s02, n3-49): a
// finite head already projects in one conjunct's workspace; a copy of it
// merges with the other conjunct, a separate root, and projects its own
// phrase there. The source stays pronounced in its exact slot.
const leaf = (id, label, word, extra = {}) => ({ id, label, word, ...extra });
const node = (id, label, children, extra = {}) => ({ id, label, children, ...extra });
const all = n => [n, ...(n.children ?? []).flatMap(all)];
const find = (forest, id) => forest.flatMap(all).find(n => n.id === id);
const shape = (relation = { relation: 'sideward-head-movement', anchors: { source: 'T2', landing: 'T1' } }) => {
  const first = node('vP1', 'v', [leaf('john', 'D', 'John'), node('v1bar', 'v', [leaf('buy', 'V', 'buy'), leaf('it1', 'D', 'it')])]);
  const second = node('T2bar', 'T', [leaf('T2', 'T[past]', 'did', { lineageId: 'T' }),
    node('vP2', 'v', [leaf('mary', 'D', 'Mary'), node('v2bar', 'v', [leaf('sell', 'V', 'sell'), leaf('it2', 'D', 'it')])])]);
  const priorForest = [first, second];
  const currentForest = [node('T1bar', 'T', [leaf('T1', 'T[past]', 'did', { lineageId: 'T' }), structuredClone(first)]),
    structuredClone(second)];
  return { priorForest, currentForest, relation };
};
const recover = x => recoverMovementEvidence(x.relation, x.currentForest, x.priorForest);
const prepare = x => prepareReplay({ sentence: 'John did buy it Mary did sell it', includePlayback: true,
  derivationStages: [x.priorForest, x.currentForest].map((workspaceForest, i) => ({
    statement: 'Authored state', stageRecord: 'Authored account', workspaceForest, relations: i ? [x.relation] : [] })) });

const relations = [
  ['openly named source and landing', { relation: 'sideward-head-movement', anchors: { source: 'T2', landing: 'T1' } }],
  ['the curated sideward relation with an open copy role', { relation: 'sidewardMovement', anchors: { source: 'T2', copy: 'T1' } }]
];

for (const [name, relation] of relations) test(`a head copied sideward into another workspace is head movement: ${name}`, () => {
  const input = shape(relation), original = structuredClone(input);
  const movement = recover(input).movement;
  assert.deepEqual([movement?.sourceNodeId, movement?.targetNodeId, movement?.trajectoryKind, movement?.transition],
    ['T2', 'T1', 'head', true]);
  const replay = prepare(input), steps = replay.playbackSteps;
  const moment = steps.findIndex(s => s.replayRelationIdentity?.stageIndex === 1 && s.replayRelationIdentity.relationIndex === 0);
  assert(moment > 0);
  assert.deepEqual(steps[moment].movementDiagnostics ?? [], []);
  // The landing and the one new parent attaching it above the existing
  // workspace arrive together at the movement's own moment, never earlier.
  for (const step of steps.slice(0, moment))
    for (const id of ['T1', 'T1bar']) assert(!step.replayVisibleNodeIds.includes(id), `${id} before its moment`);
  for (const id of ['T1', 'T1bar', 'vP1']) assert(steps[moment].replayVisibleNodeIds.includes(id), `${id} at its moment`);
  assert.equal(find([steps[moment].replayCanvasData], 'T2')?.silent, undefined, 'the source keeps its pronunciation');
  const path = replay.relationRenderPlan.frames[1].items.find(item => item.kind === 'trajectory');
  assert.deepEqual([path?.sourceNodeId, path?.targetNodeId, path?.trajectoryKind], ['T2', 'T1', 'sideward']);
  // A source that stays pronounced is no gap, so Babel adds no trace label to it.
  assert.deepEqual(replay.relationRenderPlan.frames[1].items.filter(item => item.badgeStyle === 'gap-notation'), []);
  assert.deepEqual(input, original);
});

test('a curated sideward movement from a silent source adds no trace label: the model\'s word stays', () => {
  const input = shape({ relation: 'sidewardMovement', anchors: { source: 'T2', copy: 'T1' } });
  find(input.currentForest, 'T2').silent = true;
  const replay = prepare(input);
  const badges = replay.relationRenderPlan.frames[1].items.filter(item => item.badgeStyle === 'gap-notation');
  assert.deepEqual(badges.flatMap(item => item.badges.map(badge => `${badge.nodeId}:${badge.text}`)), []);
  const last = replay.playbackSteps.length - 1;
  const text = options => treeLabelRunsForStep(replay, last, undefined, options).get('T2')?.find(run => run.kind === 'terminal')?.text;
  assert.equal(text(), text({ includeRelationIndices: false }), 'the relation leaves the source\'s own text as written');
});

test('a sideward head reading keeps the refusals for malformed or unrelated claims', () => {
  for (const [name, mutate] of [
    ['unrelated lineage', x => { find(x.currentForest, 'T1').lineageId = 'other'; }],
    ['missing landing lineage', x => { delete find(x.currentForest, 'T1').lineageId; }],
    ['complement that was not a separate workspace', x => {
      x.priorForest = [node('outer', 'C', [x.priorForest[0], leaf('c', 'C', 'that')]), x.priorForest[1]];
      x.currentForest[0] = node('outer', 'C', [x.currentForest[0], leaf('c', 'C', 'that')]);
    }],
    ['changed complement', x => { find(x.currentForest, 'buy').word = 'bought'; }],
    ['source that left its slot', x => { find(x.currentForest, 'T2bar').children.reverse(); }],
    ['another occurrence of the head in the landing workspace', x => {
      for (const forest of [x.priorForest, x.currentForest])
        find(forest, 'v1bar').children.unshift(leaf('T0', 'T[past]', 'did', { lineageId: 'T', silent: true }));
    }],
    ['duplicated landing', x => { x.currentForest.push(leaf('T1', 'T[past]', 'did', { lineageId: 'T' })); }]
  ]) {
    const input = shape(); mutate(input);
    assert.notEqual(recover(input).movement?.trajectoryKind, 'head', name);
  }
});

test('the no-generated-gap-label invariant reports any gap label that is not the model\'s own text', async () => {
  const { checkNoGeneratedGapLabel } = await import('./helpers/replayInvariants.mjs');
  const input = shape({ relation: 'sidewardMovement', anchors: { source: 'T2', copy: 'T1' } });
  find(input.currentForest, 'T2').silent = true;
  const relation = { ...input.relation, values: { label: 'T-copy' } };
  const record = { derivationStages: [input.priorForest, input.currentForest].map((workspaceForest, i) => ({ workspaceForest, relations: i ? [relation] : [] })) };
  const planted = text => ({ relationRenderPlan: { frames: [{ items: [] }, { items: [{ kind: 'node-badges', badgeStyle: 'gap-notation',
    relationRef: { stageIndex: 1, relationIndex: 0 }, badges: [{ nodeId: 'T2', text }] }] }] } });
  for (const text of ['t₁', 'did_1', 'pgᵢ'])
    assert.deepEqual(checkNoGeneratedGapLabel(planted(text), record).map(v => v.rule), ['no-generated-gap-label'], text);
  for (const text of ['did', 'T[past]', 'T-copy'])
    assert.deepEqual(checkNoGeneratedGapLabel(planted(text), record), [], `${text} is the model's own text`);
});

describe('Phrasal movement', () => {
  const leaf = (id, label, word = id) => ({ id, label, word });

  const all = n => [n, ...(n.children ?? []).flatMap(all)];
  const find = (forest, id) => forest.flatMap(all).find(n => n.id === id);
  const fixture = ({ cross = true, phrase = true, category = 'D', receiver = 'V', complex = false } = {}) => {
    const lower = phrase || complex
      ? node('low', category, [leaf('first', category, 'one'), leaf('second', 'N', 'two')], { lineageId: 'chain' })
      : { ...leaf('low', category, 'one'), lineageId: 'chain' };
    const domain = phrase
      ? node('domain', receiver, [leaf('predicate', receiver), lower])
      : node('domain', `${category}′`, [lower, node('complement', 'ZP', [leaf('z', 'Z')])]);
    const receiving = leaf('receiver', receiver, 'takes');
    const priorForest = cross ? [domain, receiving] : [node('clause', 'CP', [domain, receiving])];
    const currentForest = structuredClone(priorForest);
    find(currentForest, 'low').silent = true;
    const landing = structuredClone(lower);
    const rename = n => { n.id = `new-${n.id}`; n.children?.forEach(rename); };
    rename(landing);
    const parent = node('new-parent', receiver, [receiving, landing]);
    if (cross) currentForest[1] = parent;
    else currentForest[0].children[1] = parent;
    return { priorForest, currentForest, relation: { relation: 'An authored dependency',
      anchors: { sourceOccurrence: 'low', newOccurrence: 'new-low' }, priorAnchors: { sourceOccurrence: 'low' } } };
  };
  const recover = x => recoverMovementEvidence(x.relation, x.currentForest, x.priorForest);
  const prepare = x => prepareReplay({ sentence: 'one two takes', includePlayback: true,
    derivationStages: [x.priorForest, x.currentForest].map((workspaceForest, i) => ({
      statement: 'Authored state', stageRecord: 'Authored account', workspaceForest, relations: i ? [x.relation] : [] })) });

  for (const cross of [false, true]) for (const [category, receiver] of [['D', 'V'], ['Q', 'Foc']])
    test(`a bare ${category} phrase remains phrasal in a ${receiver} recipient ${cross ? 'across' : 'within'} workspaces`, () => {
      const input = fixture({ cross, category, receiver }), original = structuredClone(input);
      assert.equal(recover(input).movement?.trajectoryKind, 'phrasal');
      const replay = prepare(input), steps = replay.playbackSteps;
      const moment = steps.findIndex(s => s.replayRelationIdentity?.stageIndex === 1);
      assert(moment > 0);
      assert(!steps.slice(0, moment).some(s => s.replayVisibleNodeIds.includes('new-low')));
      assert.equal(find([steps[moment - 1].replayCanvasData], 'low').silent, undefined);
      assert(steps[moment].replayVisibleNodeIds.includes('new-low'));
      assert.equal(find([steps[moment].replayCanvasData], 'low').silent, true);
      const trajectory = replay.relationRenderPlan.frames[1].items.find(item => item.kind === 'trajectory');
      assert.equal(trajectory.trajectoryKind, cross ? 'sideward' : 'phrasal');
      assert.deepEqual(input, original);
    });

  test('opaque identities, child order and explanatory annotations cannot supply head evidence', () => {
    const input = fixture();
    for (const forest of [input.priorForest, input.currentForest]) for (const n of forest.flatMap(all)) {
      n.id = `opaque-${n.id}`;
      if (n.label === 'D') n.label = 'D: position 0';
      n.children?.reverse();
    }
    input.relation = { relation: 'Independent relation wording', anchors: { sourceOccurrence: 'opaque-low', newOccurrence: 'opaque-new-low' },
      priorAnchors: { sourceOccurrence: 'opaque-low' } };
    assert.equal(recover(input).movement?.trajectoryKind, 'phrasal');
  });

  for (const cross of [false, true]) for (const complex of [false, true])
    test(`a genuine ${complex ? 'bare complex' : 'simple'} head retains head movement ${cross ? 'across' : 'within'} workspaces`, () => {
      const input = fixture({ cross, phrase: false, category: 'Agr', receiver: 'Foc', complex });
      const movement = recover(input).movement;
      assert.equal(movement?.trajectoryKind, 'head');
      assert.equal(movement?.transition, true);
      assert.equal(movement?.targetNodeId, 'new-low');
      assert(prepare(input).playbackSteps.some(s => s.replayRelationIdentity?.stageIndex === 1));
    });

  test('explicit zero-level and compound heads keep their authored status outside a projected source slot', () => {
    for (const category of ['Agr⁰', 'Agr^0', 'Agr0', 'Agr+V']) {
      const input = fixture({ category, phrase: true });
      assert.equal(recover(input).movement?.trajectoryKind, 'head', category);
    }
  });

  test('a bare complex head retains its position inside a bare minimal projection', () => {
    for (const cross of [false, true]) {
      const input = fixture({ cross, phrase: false, category: 'Agr', receiver: 'Foc', complex: true });
      for (const forest of [input.priorForest, input.currentForest]) find(forest, 'domain').label = 'Agr';
      assert.equal(recover(input).movement?.trajectoryKind, 'head');
    }
  });

  test('a bare source projection does not prove head status from a flat or same-category sister', () => {
    for (const sister of [leaf('complement', 'Z'), node('complement', 'Agr', [leaf('z', 'Z')])]) {
      const input = fixture({ phrase: false, category: 'Agr', complex: true });
      for (const forest of [input.priorForest, input.currentForest]) {
        const domain = find(forest, 'domain');
        domain.label = 'Agr';
        domain.children[1] = structuredClone(sister);
      }
      assert.equal(recover(input).movement?.trajectoryKind, 'phrasal');
    }
  });

  const assembledHead = (nested = false) => {
    const input = fixture({ phrase: false, category: 'Agr', receiver: 'Foc', complex: true });
    for (const forest of [input.priorForest, input.currentForest]) {
      const domain = find(forest, 'domain');
      domain.label = 'Agr';
      domain.children[1] = { ...leaf('complement', 'N'), lineageId: 'member' };
      for (const id of ['second', 'new-second']) {
        const member = find(forest, id);
        if (!member) continue;
        member.lineageId = 'member';
        if (nested) {
          delete member.word;
          member.children = [leaf(`${id}-host`, 'N'), leaf(`${id}-added`, 'Z')];
        }
      }
    }
    return input;
  };

  for (const nested of [false, true]) test(`an existing ${nested ? 'nested' : 'flat'} head assembly is proved by its member's lower occurrence`, () => {
    const input = assembledHead(nested);
    assert.equal(recover(input).movement?.trajectoryKind, 'head');
    assert.equal(recover(input).movement?.transition, true);
  });

  for (const [name, change] of [
    ['missing lineage', input => { delete find(input.priorForest, 'complement').lineageId; }],
    ['different lineage', input => { find(input.priorForest, 'complement').lineageId = 'other'; }],
    ['projected lower member', input => { find(input.priorForest, 'complement').label = 'NP'; }],
    ['different category', input => { find(input.priorForest, 'complement').label = 'Z'; }],
    ['phrasal member', input => { find(input.priorForest, 'second').label = 'NP'; }],
    ['a projecting member without its own head host', input => { find(input.priorForest, 'second-host').label = 'Q'; }]
  ]) test(`an existing head assembly is not inferred from ${name}`, () => {
    const input = assembledHead(true);
    change(input);
    assert.equal(recover(input).movement?.trajectoryKind, 'phrasal');
  });

  test('an explicitly phrasal landing cannot become a head from its receiving sister', () => {
    const input = fixture({ category: 'DP' });
    assert.equal(recover(input).movement?.trajectoryKind, 'phrasal');
  });

  test('the saved sideward copy retains one phrase-owned moment without head-only scaffolding', () => {
    const { cases } = JSON.parse(fs.readFileSync(new URL('../fixtures/replay-regressions/workspace-historical-continuity.json', import.meta.url)));
    const record = cases.find(record => record.key === 'archive/expansion-parasitic-gap/0');
    const original = structuredClone(record);
    const replay = prepareReplay({ ...record, includePlayback: true });
    const steps = replay.playbackSteps;
    assert.equal(steps.length, 40);
    for (const frame of [16]) {
      const step = steps[frame - 1];
      assert(!step.replayVisibleNodeIds.includes('a_fvp'));
      assert(!step.replayVisibleNodeIds.includes('a_fdp'));
      assert(!find([step.replayCanvasData], 'a_fvp').replayLayoutOnly,
        'a phrase wrapper does not receive the special head-landing reservation');
    }
    const link = steps[16].replayRelationLinks.find(link => link.authoredRelationKey === '1:0' && link.renderFamily === 'trajectory');
    assert.equal(link.trajectoryKind, 'phrasal');
    assert.equal(link.sourceNodeId, 'a_rdp');
    assert.equal(link.targetNodeId, 'a_fdp');
    assert.equal(link.priorSourceNodeId, 'a_rdp');
    for (const id of ['a_fvp', 'a_fdp', 'a_fd', 'a_fn']) assert(steps[16].replayVisibleNodeIds.includes(id));
    assert.equal(replay.relationRenderPlan.frames[1].items.find(item => item.kind === 'trajectory'
      && item.relationRef.relationIndex === 0).trajectoryKind, 'sideward');
    assert.deepEqual(record, original);
  });

  for (const [name, path, select, frames, stageIndex, relationIndex] of [
    ['Spanish intransitive v-to-T', '../fixtures/replay-regressions/workspace-spanish-continuity.json', value => value, 34, 2, 0],
    ['Hungarian nested T-to-Foc', '../fixtures/replay-regressions/workspace-component-lifetime.json', value => value.cases.find(c => c.key === 'hungarian-dative/1'), 42, 5, 1]
  ]) test(`${name} preserves its genuine head movement and saved Replay schedule`, () => {
    const record = select(JSON.parse(fs.readFileSync(new URL(path, import.meta.url))));
    const original = structuredClone(record);
    const stage = record.derivationStages[stageIndex];
    const movement = recoverMovementEvidence(stage.relations[relationIndex], stage.workspaceForest,
      record.derivationStages[stageIndex - 1].workspaceForest).movement;
    assert.equal(movement?.trajectoryKind, 'head');
    assert.equal(movement?.transition, true);
    const replay = prepareReplay({ ...record, includePlayback: true });
    assert.equal(replay.playbackSteps.length, frames);
    const key = `${stageIndex}:${relationIndex}`;
    const moment = replay.playbackSteps.find(step => step.replayRelationIdentity?.stageIndex === stageIndex
      && step.replayRelationIdentity?.relationIndex === relationIndex);
    assert(moment.replayRelationLinks.some(link => link.authoredRelationKey === key && link.trajectoryKind === 'head'));
    assert.deepEqual(record, original);
  });
});

describe('Complement landings', () => {
  // Opus n3-49 (What did John buy and Mary sell?, claude-review-opus, 26 Oct
  // 2026) copies "what" sideward out of the second conjunct into a new
  // workspace, where "buy" selects it. Bare labels write the new [V buy what]
  // exactly like a complex head with "what" adjoined to "buy".
  const leaf = (id, label, word, lineageId) => ({ id, label, word, ...(lineageId ? { lineageId } : {}), children: [] });
  const node = (id, label, children, lineageId) => ({ id, label, ...(lineageId ? { lineageId } : {}), children });
  const sellPhrase = () => node('vP-2', 'v', [leaf('Mary', 'D', 'Mary'), node('v-2-bar', 'v', [{ ...leaf('v-2', 'v'), silent: true },
    node('VP-sell', 'V', [leaf('sell', 'V', 'sell'), leaf('what-1', 'D', 'what', 'what')])])]);
  const sideward = { relation: 'sideward-movement', anchors: { source: 'what-1', copy: 'what-2' } };
  const stage = (workspaceForest, relations = []) => ({ statement: 'stage', stageRecord: 'stage', relations, workspaceForest });
  const stages = () => [
    stage([node('VP-sell', 'V', [leaf('sell', 'V', 'sell'), leaf('what-1', 'D', 'what', 'what')])]),
    stage([sellPhrase()]),
    stage([sellPhrase(), node('VP-buy', 'V', [leaf('buy', 'V', 'buy'), leaf('what-2', 'D', 'what', 'what')])], [sideward])
  ];
  const recover = (relation, derivation = stages()) =>
    recoverMovementEvidence(relation, derivation[2].workspaceForest, derivation[1].workspaceForest);

  test('a one-word copy selected by a head in a new workspace moved as a phrase', () => {
    const { movement, failure } = recover(sideward);
    assert.equal(failure, undefined);
    assert.deepEqual([movement?.sourceNodeId, movement?.targetNodeId, movement?.trajectoryKind], ['what-1', 'what-2', 'phrasal']);
  });

  test('the sideward landing and its new parent appear at the movement moment with its path', () => {
    const record = { sentence: 'Mary sell what buy what', derivationStages: stages() };
    const replay = prepareReplay({ ...structuredClone(record), includePlayback: true }), steps = replay.playbackSteps;
    assert.deepEqual(checkMovementUnrendered(replay, record), []);
    const at = steps.findIndex(step => step.replayKind === 'relation' && step.replayRelationIdentity?.stageIndex === 2
      && step.replayRelationIdentity.relationIndex === 0);
    assert.ok(at > 0);
    for (const id of ['what-2', 'VP-buy']) {
      assert.equal(steps.findIndex(step => frameStructure(step).displayed.has(id)), at, `${id} first appears at the moment`);
    }
    assert.ok(replay.relationRenderPlan.frames.flatMap(frame => frame.items).some(item => item.kind === 'trajectory'
      && item.relationRef.stageIndex === 2 && item.sourceNodeId === 'what-1' && item.targetNodeId === 'what-2'));
  });

  test('a head adjoined over its lower occurrence in the same tree stays a head', () => {
    // A clitic leaves its lower occurrence beside the complex it forms
    // (fixtures/replay-regressions/reserved-wrapper-fork.json, stage 4).
    const verbPhrase = children => node('VP0', 'V', children);
    const prior = [verbPhrase([leaf('V0', 'V', 'vi', 'verb'), leaf('D0', 'D', 'o', 'object')])];
    const current = [verbPhrase([node('VH', 'V', [leaf('V0', 'V', 'vi', 'verb'), leaf('D0', 'D', 'o', 'object')], 'verb-clitic-complex'),
      { ...leaf('D1', 'D', 'o', 'object'), silent: true }])];
    const relation = { relation: 'clitic movement', anchors: { landing: 'D0', source: 'D1' } };
    assert.equal(recoverMovementEvidence(relation, current, prior).movement?.trajectoryKind, 'head');
  });

  test('a receiving head named explicitly keeps a cross-workspace landing a head', () => {
    const derivation = stages();
    const relation = { relation: 'sideward head movement', anchors: { source: 'what-1', landing: 'what-2', 'host head': 'buy', 'complex head': 'VP-buy' } };
    assert.equal(recover(relation, derivation).movement?.trajectoryKind, 'head');
  });
});
