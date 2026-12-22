import assert from 'node:assert/strict';
import fs, { readFileSync } from 'node:fs';
import test, { describe } from 'node:test';
import { dispatchRelationClaims } from '../replay/relations/tier2RelationDispatch.ts';
import { compileRelationRenderPlan } from '../replay/relations/renderPlanCompiler.ts';
import { visiblePlanFrameItems } from '../replay/relations/relationFrame.ts';
import { bindRelationPlanFrame } from '../replay/relations/geometryBinding.ts';
import { prepareReplay } from '../replay/prepareReplay.ts';
import { recoverMovementEvidence } from '../replay/relations/movementEvidence.ts';
import { prepareLocalDislocationContent } from '../replay/relations/localDislocationContent.ts';
import { normalizeParseBundle } from '../server/babelParser/parseNormalization.js';

const saved = JSON.parse(readFileSync(new URL('../fixtures/replay-regressions/pf-correspondence-evidence.json', import.meta.url))).examples;
const realizationCases = saved.filter(example => example.id.includes('japanese'));
const correspondenceCases = saved.filter(example => example.id.includes('spanish'));
const inspect = example => {
  const stage = example.stage, relation = stage.relations[example.relationIndex];
  const dispatch = dispatchRelationClaims({ relation, currentForest: stage.workspaceForest,
    currentRealizations: stage.realizations, stageIndex: 0, relationIndex: example.relationIndex });
  const items = compileRelationRenderPlan([stage]).frames[0].items;
  return { dispatch, items: items.filter(item => item.relationRef.relationIndex === example.relationIndex) };
};
const plates = example => inspect(example).items.filter(item => item.kind === 'node-plaque' && item.plaqueStyle === 'realization');
const pairs = example => inspect(example).items.filter(item => item.kind === 'undirected-link').flatMap(item => item.pairs);

test('saved ordered surface tokens draw one PF plate owned by the complete exact group', () => {
  for (const example of realizationCases) {
    const original = structuredClone(example), relation = example.stage.relations[example.relationIndex];
    const result = inspect(example), plate = plates(example);
    assert.equal(plate.length, 1, example.id);
    assert.deepEqual(plate[0].anchorNodeIds, Object.values(relation.anchors));
    assert.deepEqual(plate[0].rows, relation.values.surfaceTokens.map(value => ({ label: 'surfaceTokens', value })));
    assert(plate[0].realizationRowKinds.every(kind => kind === 'literal'));
    assert.deepEqual(result.dispatch.evidenceCoverage.fields.find(field => field.key === 'surfaceTokens').unrecoveredItemIndices, []);
    assert.deepEqual(result.dispatch.evidenceCoverage.fields.find(field => field.key === 'process').unrecoveredItemIndices, [0]);
    assert(!result.items.some(item => ['trajectory', 'directed-path'].includes(item.kind)), 'joint realization is not head movement or a rewrite');
    assert.deepEqual(example, original);
  }
});

test('plural token spellings require the exact association rather than a realization name or lexical stem', () => {
  for (const field of ['surfaceTokens', 'surface_tokens', 'inputTokens']) {
    const input = structuredClone(realizationCases[0]), relation = input.stage.relations[input.relationIndex];
    relation.values = { [field]: relation.values.surfaceTokens };
    assert.equal(plates(input).length, 1);
    for (const mutate of [
      x => { delete x.stage.realizations; },
      x => { x.stage.realizations[0].nodeIds.pop(); },
      x => { x.stage.realizations.push(structuredClone(x.stage.realizations[0])); },
      x => { x.stage.realizations[0].tokenIndices.pop(); },
      x => { x.stage.realizations.push({ nodeIds: [Object.values(relation.anchors)[0]], tokenIndices: [4] }); },
      x => { x.stage.relations[x.relationIndex].values[field][1] = ''; },
      x => { delete x.stage.relations[x.relationIndex].anchors.tense; },
      x => { x.stage.relations[x.relationIndex].anchors.tense = 'missing'; }
    ]) {
      const changed = structuredClone(input); mutate(changed);
      assert.equal(plates(changed).length, 0, `${field}: ${mutate}`);
    }
    const competing = structuredClone(input);
    competing.stage.relations[competing.relationIndex].values.surfaceForm = 'independent lexical form';
    assert(!plates(competing).some(plate => plate.rows.some(row => row.label === field)), 'a competing surface value cannot complete the token-group claim');
    assert.deepEqual(inspect(competing).dispatch.evidenceCoverage.fields.find(entry => entry.key === field).unrecoveredItemIndices, [0, 1, 2]);
  }
});

test('saved PF/LF arrays preserve unique families while the ambiguous verb family remains neutral', () => {
  for (const example of correspondenceCases) {
    const original = structuredClone(example), result = inspect(example);
    assert.deepEqual(pairs(example), [
      { fromNodeId: 'sub', toNodeId: 'lsub' }, { fromNodeId: 'obj', toNodeId: 'lobj' }, { fromNodeId: 'i', toNodeId: 'li' }
    ], example.id);
    for (const field of ['PF_occurrences', 'LF_occurrences']) {
      const coverage = result.dispatch.evidenceCoverage.fields.find(entry => entry.key === field);
      assert.deepEqual(coverage.unrecoveredItemIndices, [2, 3]);
    }
    const fallback = result.items.find(item => item.kind === 'fallback');
    assert.deepEqual(fallback.relationRef.anchors, { PF_occurrences: ['v', 'tv'], LF_occurrences: ['lv', 'ltv'] });
    assert.deepEqual(fallback.relationRef.values, original.stage.relations[original.relationIndex].values);
    assert.deepEqual(example, original);
  }
});

test('partially recovered arrays keep each supported entry after neutral organization expires', () => {
  for (const example of correspondenceCases) {
    const stage = example.stage;
    const plan = compileRelationRenderPlan([stage, { ...stage, relations: [] }]);
    const owned = items => items.filter(item => item.relationRef.stageIndex === 0
      && item.relationRef.relationIndex === example.relationIndex);
    const moment = owned(visiblePlanFrameItems(plan, 0, new Set([example.relationIndex]), example.relationIndex));
    const rails = moment.filter(item => item.kind === 'anchor-set');
    assert.equal(rails.length, 1, 'all co-visible owners share one organizational set');
    assert(rails[0].set.roles.every(role => role.anchors.length === 5), 'the authored arrays remain complete at their moment');
    assert.equal(moment.filter(item => item.kind === 'undirected-link').length, 3);
    const nodeIds = stage.workspaceForest.flatMap(function walk(node) { return [node.id, ...(node.children ?? []).flatMap(walk)]; });
    const bind = items => bindRelationPlanFrame({ ...plan, frames: [{ stageIndex: 0, items }] }, 0,
      id => ({ x: nodeIds.indexOf(id) * 140, y: 0 }));
    const activeGeometry = bind(moment);
    assert.equal(activeGeometry.primitives.filter(mark => mark.type === 'anchor-set-rail').length, 2);
    assert.equal(activeGeometry.primitives.filter(mark => mark.type === 'anchor-set-badge').length, 0,
      'existing exact neutral context numerals are reused at the moment, without duplicate badges');
    assert.deepEqual(activeGeometry.failed, []);
    for (const later of [owned(visiblePlanFrameItems(plan, 0, new Set([example.relationIndex]), null)),
      owned(visiblePlanFrameItems(plan, 1, new Set(), null))]) {
      const sets = later.filter(item => item.kind === 'anchor-set');
      assert.equal(sets.length, 1);
      assert(sets[0].set.roles.every(role => JSON.stringify(role.anchors.map(anchor => anchor.arrayIndex)) === '[0,1,4]'),
        'supported entries keep their original array ordinals, without promoting the ambiguous entries');
      assert.equal(later.filter(item => item.kind === 'undirected-link').length, 3);
      const geometry = bind(later);
      assert.equal(geometry.primitives.filter(mark => mark.type === 'anchor-set-rail').length, 2);
      assert.deepEqual(geometry.primitives.filter(mark => mark.type === 'anchor-set-badge').map(mark => mark.numeral), [1, 2, 5, 1, 2, 5]);
      assert(!geometry.primitives.some(mark => mark.type === 'fallback-mark'));
      assert.deepEqual(geometry.failed, []);
    }
  }
});

test('one vanished correspondence witness retires only its owning pair and array entries', () => {
  const example = correspondenceCases[0], next = structuredClone(example.stage);
  const remove = node => ({ ...node, children: (node.children ?? []).filter(child => child.id !== 'lsub').map(remove) });
  next.workspaceForest = next.workspaceForest.filter(node => node.id !== 'lsub').map(remove);
  next.relations = [];
  const plan = compileRelationRenderPlan([example.stage, next]);
  const items = visiblePlanFrameItems(plan, 1, new Set()).filter(item => item.relationRef.stageIndex === 0
    && item.relationRef.relationIndex === example.relationIndex);
  assert.deepEqual(items.filter(item => item.kind === 'undirected-link').flatMap(item => item.pairs), [
    { fromNodeId: 'obj', toNodeId: 'lobj' }, { fromNodeId: 'i', toNodeId: 'li' }
  ]);
  const set = items.find(item => item.kind === 'anchor-set');
  assert(set.set.roles.every(role => JSON.stringify(role.anchors.map(anchor => anchor.arrayIndex)) === '[1,4]'));
  assert(!set.set.roles.some(role => role.anchors.some(anchor => ['sub', 'lsub'].includes(anchor.nodeId))),
    'a surviving source cannot keep its organization when the complete owning pair disappears');
});

test('correspondence never chooses a member of a duplicate lineage family or pairs array positions', () => {
  const original = correspondenceCases[0];
  const reversed = structuredClone(original);
  reversed.stage.relations[reversed.relationIndex].anchors.LF_occurrences.reverse();
  assert.deepEqual(pairs(reversed), pairs(original));
  const nodes = root => [root, ...(root.children ?? []).flatMap(nodes)];
  for (const [changedId, lineage, expected] of [
    ['lsub', 'object', [{ fromNodeId: 'i', toNodeId: 'li' }]],
    ['sub', 'object', [{ fromNodeId: 'i', toNodeId: 'li' }]],
    ['i', 'unmatched', [{ fromNodeId: 'sub', toNodeId: 'lsub' }, { fromNodeId: 'obj', toNodeId: 'lobj' }]]
  ]) {
    const changed = structuredClone(original);
    changed.stage.workspaceForest.flatMap(nodes).find(node => node.id === changedId).lineageId = lineage;
    assert.deepEqual(pairs(changed), expected);
  }
  for (const mutate of [
    x => { x.stage.relations[x.relationIndex].anchors.PF_occurrences[1] = 'sub'; },
    x => { x.stage.relations[x.relationIndex].anchors.LF_occurrences[1] = 'missing'; },
    x => { x.stage.relations[x.relationIndex].anchors.interpretedOccurrences = ['lsub']; },
    x => { x.stage.workspaceForest.push(structuredClone(x.stage.workspaceForest[0])); }
  ]) {
    const changed = structuredClone(original); mutate(changed);
    assert.deepEqual(pairs(changed), []);
  }
});

test('lineage cannot override denied or provisional correspondence while unrelated prose stays neutral', () => {
  const source = correspondenceCases[0];
  for (const status of ['failed', 'pending', 'denied', 'blocked', 'unknown', 'not established']) {
    const example = structuredClone(source);
    example.stage.relations[example.relationIndex].values.status = status;
    assert.deepEqual(pairs(example), [], status);
  }
  for (const relation of ['No cross-interface correspondence', 'Possible PF–LF correspondence',
    'Cross-interface correspondence not established', 'Denied cross-interface correspondence', 'Cross-interface correspondence is denied']) {
    const example = structuredClone(source);
    example.stage.relations[example.relationIndex].relation = relation;
    assert.deepEqual(pairs(example), [], relation);
  }
  const example = structuredClone(source), relation = example.stage.relations[example.relationIndex];
  relation.relation = 'Cross-interface correspondence; no movement';
  relation.values.explanation = 'A separate interpretation is unresolved; no extra movement is asserted.';
  relation.values.status = 'successful';
  assert.deepEqual(pairs(example), pairs(source));
  assert.deepEqual(inspect(example).dispatch.evidenceCoverage.fields.find(field => field.key === 'explanation').unrecoveredItemIndices, [0]);
});

test('recovering these claims leaves independent sibling drawings unchanged', () => {
  for (const example of saved) {
    const before = structuredClone(example.stage);
    before.relations[example.relationIndex] = { relation: 'Unspecified independent claim', anchors: {}, values: {} };
    const siblings = stage => compileRelationRenderPlan([stage]).frames[0].items
      .filter(item => item.relationRef.relationIndex !== example.relationIndex);
    assert.deepEqual(siblings(example.stage), siblings(before), example.id);
  }
});

const { fixtures } = JSON.parse(fs.readFileSync(new URL('../fixtures/replay-regressions/clitic-displacement.json', import.meta.url)));
const walk = forest => forest.flatMap(n => [n, ...walk(n.children ?? [])]);
const parent = (forest, id) => walk(forest).find(n => n.children?.some(c => c.id === id));
const expand = analysis => {
  const bank = new Map();
  const node = n => {
    if (n.refId) return structuredClone(bank.get(n.refId));
    const value = { ...n, children: (n.children ?? []).map(node) };
    bank.set(n.id, value);
    return value;
  };
  return analysis.derivationStages.map(s => ({ ...s, workspaceForest: s.workspaceForest.map(node) }));
};
const input = fixture => {
  const stages = expand(structuredClone(fixture.analysis));
  return { stages, before: stages.at(-2).workspaceForest, after: stages.at(-1).workspaceForest,
    relation: stages.at(-1).relations[0] };
};
const recover = value => recoverMovementEvidence(value.relation, value.after, value.before);

for (const fixture of fixtures) {
  test(`${fixture.model}: displacement owns its first relation moment and its complete landing`, () => {
    const original = structuredClone(fixture), value = input(fixture);
    const movement = recover(value).movement;
    const carrier = fixture.model === 'astra' ? 'object' : 'objectD';
    assert.deepEqual([movement?.priorSourceNodeId, movement?.sourceNodeId, movement?.targetNodeId],
      [carrier, 'objectTrace', carrier]);
    assert.equal(movement.trajectoryKind, fixture.model === 'astra' ? 'phrasal' : 'head');
    const replay = prepareReplay({ ...fixture, derivationStages: fixture.analysis.derivationStages, includePlayback: true });
    const stageIndex = value.stages.length - 1;
    const n = replay.playbackSteps.findIndex(s => s.replayRelationIdentity?.stageIndex === stageIndex
      && s.replayRelationIdentity.relationIndex === 0);
    assert(n > 0);
    const before = replay.playbackSteps[n - 1], moment = replay.playbackSteps[n];
    assert.equal(parent([before.replayCanvasData], carrier)?.id, parent(value.before, carrier)?.id);
    assert(!before.replayVisibleNodeIds.includes('objectTrace'));
    const host = parent(value.after, carrier).id;
    assert.equal(parent([moment.replayCanvasData], carrier)?.id, host);
    assert(moment.replayVisibleNodeIds.includes(host));
    assert(moment.replayVisibleNodeIds.includes('objectTrace'));
    assert(moment.replayRelationLinks.some(l => l.authoredRelationKey === `${stageIndex}:0`
      && l.sourceNodeId === 'objectTrace' && l.targetNodeId === carrier));
    assert.deepEqual(fixture, original);
  });

  test(`${fixture.model}: relation names, lexical spelling and IDs cannot supply movement proof`, () => {
    const value = input(fixture);
    const remap = new Map([...walk(value.before), ...walk(value.after)].map(n => [n.id, `renamed-${n.id}`]));
    for (const n of [...walk(value.before), ...walk(value.after)]) {
      n.id = remap.get(n.id);
      if (n.word) n.word = 'unrelated';
    }
    for (const field of ['anchors', 'priorAnchors']) for (const [key, ids] of Object.entries(value.relation[field] ?? {})) {
      value.relation[field][key] = Array.isArray(ids) ? ids.map(id => remap.get(id)) : remap.get(ids);
    }
    value.relation.relation = 'An authored dependency';
    value.relation.values = {};
    assert.equal(recover(value).movement?.targetNodeId, remap.get(fixture.model === 'astra' ? 'object' : 'objectD'));
  });

  test(`${fixture.model}: directional role names cannot repair missing or conflicting structural evidence`, () => {
    for (const mutate of [
      v => { v.before = []; },
      v => { delete walk(v.after).find(n => n.id === 'objectTrace').lineageId; },
      v => { walk(v.after).find(n => n.id === 'objectTrace').lineageId = 'unrelated'; },
      v => { parent(v.after, 'objectTrace').children.unshift({ id: 'extra', label: 'N', children: [] }); },
      v => { delete v.relation.anchors.sourceTrace; },
      v => { v.relation.anchors.sourceTrace = ['objectTrace', 'objectTrace']; },
      v => { v.relation.priorAnchors.sourceClitic = fixture.model === 'astra' ? 'read' : 'readV'; }
    ]) {
      const value = input(fixture); mutate(value);
      assert.equal(recover(value).movement, undefined, String(mutate));
    }
  });
}

test('a containing source phrase remains context, never the moving unit or a consumed claim', () => {
  const value = input(fixtures.find(f => f.model === 'sol'));
  const result = dispatchRelationClaims({ relation: value.relation, currentForest: value.after, priorForest: value.before,
    stageIndex: value.stages.length - 1, relationIndex: 0 });
  assert(result.facets.some(f => f.recipe.id === 'movement.path'));
  const field = result.evidenceCoverage.fields.find(f => f.field === 'anchors' && f.key === 'sourceDP');
  assert(!field.recognizedBy.some(c => c.claim === 'movement.path'));
  value.relation.anchors.sourceDP = 'subjectDP';
  assert.equal(recover(value).movement, undefined, 'an unrelated competing source must not be discarded');
});

describe('Local dislocation', () => {
  const leaf = id => ({ id, label: 'X', word: id });
  const node = (id, ...children) => ({ id, label: 'XP', children });
  const sequenceNodeIds = ['a', 'b', 'c'];
  const priorForest = [node('before', leaf('a'), node('bc', leaf('b'), leaf('c')))];
  const currentForest = [node('after', node('ab', leaf('a'), leaf('b')), leaf('c'))];
  const input = { sequenceNodeIds, priorForest, currentForest };
  const expected = { kind: 'local-dislocation', beforeGroupSizes: [1, 2], afterGroupSizes: [2, 1] };
  const rowsFor = (before, after) => [
    ...before.map(value => ({ label: 'beforeGroupSizes', value: String(value) })),
    ...after.map(value => ({ label: 'afterGroupSizes', value: String(value) }))
  ];

  test('local dislocation preserves the actual [A][BC] to [AB][C] regrouping', () => {
    const untouched = structuredClone(input);
    assert.deepEqual(prepareLocalDislocationContent(input), expected);
    assert.deepEqual(input, untouched);
  });

  test('parent renaming and unary projection changes do not establish rebracketing', () => {
    const renamed = [node('renamed', leaf('a'), node('renamed-bc', leaf('b'), leaf('c')))];
    assert.equal(prepareLocalDislocationContent({ ...input, currentForest: renamed }), undefined);
    const wrapped = [node('wrapper', node('renamed', node('a-wrapper', leaf('a')),
      node('bc-wrapper', node('renamed-bc', leaf('b'), leaf('c')))))];
    assert.equal(prepareLocalDislocationContent({ ...input, currentForest: wrapped }), undefined);
    assert.equal(prepareLocalDislocationContent({
      sequenceNodeIds: ['a', 'b'],
      priorForest: [node('old-root', node('old-group', leaf('a'), leaf('b')))],
      currentForest: [node('new-root', leaf('a'), leaf('b'))]
    }), undefined);
  });

  test('forest evidence requires the same unique sequence occurrences in the same order', () => {
    for (const invalid of [
      { sequenceNodeIds: ['a', 'a', 'c'] },
      { sequenceNodeIds: ['a', 'b', 'missing'] },
      { sequenceNodeIds: ['a'] },
      { priorForest: [] },
      { priorForest: [node('before', leaf('a'), leaf('b'))] },
      { priorForest: [...priorForest, leaf('a')] },
      { currentForest: [...currentForest, leaf('b')] },
      { currentForest: [node('after', node('ac', leaf('a'), leaf('c')), leaf('b'))] },
      { currentForest: [leaf('a'), node('bc', leaf('b'), leaf('c'))] },
      { currentForest: [node('after', node('ab', leaf('a'), leaf('b')), leaf('unlisted'), leaf('c'))] },
      { sequenceNodeIds: ['ab', 'a', 'c'] }
    ]) assert.equal(prepareLocalDislocationContent({ ...input, ...invalid }), undefined, JSON.stringify(invalid));
  });

  test('sequence items may be whole phrases and unrelated context stays outside the grouping', () => {
    const phrase = id => node(id, leaf(`${id}-head`), leaf(`${id}-complement`));
    assert.deepEqual(prepareLocalDislocationContent({
      sequenceNodeIds,
      priorForest: [node('context-before', leaf('outside'),
        node('before', phrase('a'), node('bc', phrase('b'), phrase('c'))))],
      currentForest: [node('context-after', leaf('outside'),
        node('after', node('ab', phrase('a'), phrase('b')), phrase('c')))]
    }), expected);
  });

  test('nested brackets are not silently flattened into the designed single-level lanes', () => {
    assert.equal(prepareLocalDislocationContent({
      sequenceNodeIds: ['a', 'b', 'c', 'd'],
      priorForest: [node('before', leaf('a'), node('bcd', leaf('b'), node('cd', leaf('c'), leaf('d'))))],
      currentForest: [node('after', node('ab', leaf('a'), leaf('b')), node('cd2', leaf('c'), leaf('d')))]
    }), undefined);
  });

  test('complete authored partitions support the existing Tier 1 lanes without a prior forest', () => {
    assert.deepEqual(prepareLocalDislocationContent({
      sequenceNodeIds, currentForest, rows: rowsFor([1, 2], [2, 1])
    }), expected);
    assert.deepEqual(prepareLocalDislocationContent({
      sequenceNodeIds: ['a', 'b'], currentForest: [node('root', leaf('a'), leaf('b'))],
      rows: rowsFor([1, 1], [2])
    }), { kind: 'local-dislocation', beforeGroupSizes: [1, 1], afterGroupSizes: [2] });
  });

  test('malformed or unchanged authored partitions remain neutral despite valid forest evidence', () => {
    for (const [before, after] of [
      [[], [2, 1]], [[1, 2], []], [[1, 2], [1, 2]], [[1], [2, 1]], [[1, 3], [2, 1]],
      [[0, 3], [2, 1]], [[-1, 4], [2, 1]], [[1.5, 1.5], [2, 1]],
      [['1e0', 2], [2, 1]], [['1.0', 2], [2, 1]], [['1,2'], [2, 1]],
      [[Number.MAX_SAFE_INTEGER + 1], [2, 1]]
    ]) assert.equal(prepareLocalDislocationContent({ ...input, rows: rowsFor(before, after) }), undefined,
      JSON.stringify({ before, after }));
  });

  test('authored grouping cannot rescue missing, repeated, or overlapping sequence anchors', () => {
    const rows = rowsFor([1, 2], [2, 1]);
    for (const invalid of [
      { sequenceNodeIds: ['a', 'b', 'missing'] },
      { sequenceNodeIds: ['a', 'a', 'c'] },
      { sequenceNodeIds: ['ab', 'a', 'c'] },
      { currentForest: [...currentForest, leaf('a')] }
    ]) assert.equal(prepareLocalDislocationContent({ ...input, rows, ...invalid }), undefined);
  });

  test('raw grouping values preserve explicitly empty arrays instead of inferring a replacement', () => {
    for (const values of [
      { beforeGroupSizes: [], afterGroupSizes: [] },
      { beforeGroupSizes: [] },
      { afterGroupSizes: [] }
    ]) assert.equal(prepareLocalDislocationContent({ ...input, values }), undefined);
    assert.deepEqual(prepareLocalDislocationContent({
      ...input, values: { beforeGroupSizes: ['1', '2'], afterGroupSizes: ['2', '1'] }
    }), expected);
    assert.equal(prepareLocalDislocationContent({
      ...input, rows: rowsFor([1, 2], [2, 1]), values: { beforeGroupSizes: [], afterGroupSizes: [] }
    }), undefined);
  });

  const forest = [{ id: 'root', label: 'XP', children: ['a', 'b', 'c'].map(id => ({
    id, label: 'N', word: id, children: []
  })) }];
  const relation = name => ({ relation: name, anchors: { sequence: ['a', 'b', 'c'] },
    values: { beforeGroupSizes: ['1', '2'], afterGroupSizes: ['2', '1'] } });

  test('first-stage explicit PF partitions draw the same lanes in native and open records without inventing a prior stage', () => {
    const content = [];
    for (const name of ['LocalDislocation', 'An explicit PF regrouping']) {
      const r = relation(name);
      const authored = { derivationStages: [{ statement: 'PF groups the sequence.',
        stageRecord: 'The authored PF partitions differ.', relations: [r], workspaceForest: forest }] };
      const bundle = normalizeParseBundle(authored, 'xbar', 'a b c', 'grok', true);
      const items = compileRelationRenderPlan(bundle.analyses[0].derivationStages).frames[0].items;
      const lanes = items.filter(item => item.familyId === 'pf.local-dislocation');
      assert.equal(lanes.length, 1, name);
      assert.equal(items.some(item => item.kind === 'fallback'), false, name);
      content.push(lanes[0].nativeContent);
    }
    assert.deepEqual(content, [
      { kind: 'local-dislocation', beforeGroupSizes: [1, 2], afterGroupSizes: [2, 1] },
      { kind: 'local-dislocation', beforeGroupSizes: [1, 2], afterGroupSizes: [2, 1] }
    ]);
    const facet = dispatchRelationClaims({ relation: relation('An explicit PF regrouping'), currentForest: forest,
      stageIndex: 0, relationIndex: 0 }).facets.find(facet => facet.recipe.id === 'pf.local-dislocation');
    assert(facet);
    assert.deepEqual(facet.evaluation.earnedTransitions, []);
  });
});

const leaf = (id, label, word) => ({ id, label, ...(word ? { word } : {}), children: [] });
const stage = (workspaceForest, relations = []) => ({ statement: 'Authored state', stageRecord: 'Authored account', workspaceForest, relations });
const find = (node, id) => node?.id === id ? node : node?.children?.map(child => find(child, id)).find(Boolean);
const cases = [
  { name: 'past-conditioned stem allomorphy', before: '書く', after: '書い', priorRole: 'lexicalForm',
    values: { lexicalCitationForm: '書く', surfaceStem: '書い', process: 'i-onbin before past た' }, pastBefore: 'た' },
  { name: 'past-tense morphological realization', before: '読む', after: '読ん', priorRole: 'lexicalVerb',
    values: { lexicalVerb: '読む', stemAllomorph: '読ん', pastAllomorph: 'だ', surfaceWord: '読んだ' }, pastBefore: undefined }
];

for (const c of cases) test(`${c.name}: the recovered output changes at its own moment, not the Stage Record`, () => {
  const forest = (word, past) => [{ id: 'infl', label: 'I⁰', children: [
    leaf('stem', 'V⁰', word), leaf('tense', 'I⁰[past]', past)
  ] }];
  const relation = { relation: c.name, anchors: { morphologicalDomain: 'infl', stem: 'stem', conditioner: 'tense' },
    priorAnchors: { [c.priorRole]: 'stem', conditioner: 'tense' }, values: c.values };
  const stages = [stage(forest(c.before, c.pastBefore)), stage(forest(c.after, c.pastBefore ?? 'だ'), [
    { relation: 'Independent context', anchors: { context: 'infl' } },
    relation,
    { relation: 'orthographic input association', anchors: { stem: 'stem' }, values: { inputPieces: [...c.after] } }
  ])];
  const original = structuredClone(stages);
  const { playbackSteps: steps, relationRenderPlan: plan } = prepareReplay({ derivationStages: stages,
    sentence: `${c.after}${c.pastBefore ?? 'だ'}`, includePlayback: true });
  const moment = steps.findIndex(step => step.replayRelationIdentity?.stageIndex === 1 && step.replayRelationIdentity?.relationIndex === 1);
  assert(moment > 0);
  assert(plan.frames[1].items.some(item => item.tier2FacetId === 'pf.rewrite'));
  for (const [index, step] of steps.entries()) {
    const stem = find(step.replayCanvasData, 'stem');
    if (!stem) continue;
    const word = index < moment ? c.before : c.after;
    assert.equal(stem.word, word, `${step.operation} frame ${index + 1}`);
    assert.equal(find(step.replayCanvasData, 'stem::__leaf')?.word, word);
  }
  assert.equal(find(steps[moment].replayCanvasData, 'tense').word, c.pastBefore ?? 'だ');
  assert.deepEqual(stages, original);
});

test('native VocabularyInsertion retains its existing relation-owned word update', () => {
  const stages = [stage([leaf('verb', 'V', '√GO')]), stage([leaf('verb', 'V', 'went')], [
    { relation: 'Independent context', anchors: { context: 'verb' } },
    { relation: 'VocabularyInsertion', anchors: { terminal: 'verb' }, values: { input: '√GO', output: 'went' } }
  ])];
  const { playbackSteps: steps } = prepareReplay({ derivationStages: stages, sentence: 'went', includePlayback: true });
  const context = steps.find(step => step.replayRelationIdentity?.stageIndex === 1 && step.replayRelationIdentity?.relationIndex === 0);
  const native = steps.find(step => step.replayRelationIdentity?.stageIndex === 1 && step.replayRelationIdentity?.relationIndex === 1);
  assert.equal(find(context.replayCanvasData, 'verb').word, '√GO');
  assert.equal(find(native.replayCanvasData, 'verb').word, 'went');
});
