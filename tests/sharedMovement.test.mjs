import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { dispatchStageRelations, dispatchRelationClaims } from '../replay/relations/tier2RelationDispatch.ts';
import { compileRelationRenderPlan } from '../replay/relations/renderPlanCompiler.ts';
import { buildReplayPlayback } from '../replay/replaySnapshot.ts';
import { recoverMovementEvidence } from '../replay/relations/movementEvidence.ts';

const record = JSON.parse(fs.readFileSync(new URL('../fixtures/movement/shared-landing.json', import.meta.url)));
const nodes = forest => {
  const result = new Map();
  const visit = node => { result.set(node.id, node); node.children?.forEach(visit); };
  forest.forEach(visit); return result;
};

for (const renamed of [false, true]) test(`two exact sources reach one shared landing in one moment${renamed ? ' after renaming and independent list reordering' : ''}`, () => {
  const response = structuredClone(record);
  const id = value => renamed ? `opaque-${value}` : value;
  const stages = response.analyses[0].derivationStages;
  if (renamed) for (const stage of stages) {
    for (const node of nodes(stage.workspaceForest).values()) {
      node.id = id(node.id);
      if (node.lineageId) node.lineageId = id(node.lineageId);
    }
    for (const r of stage.relations) {
      r.relation = 'An unfamiliar authored claim';
      for (const block of [r.anchors, r.priorAnchors]) if (block) for (const key of Object.keys(block)) {
        block[key] = Array.isArray(block[key]) ? block[key].map(id) : id(block[key]);
      }
    }
    stage.realizations?.forEach(group => { group.nodeIds = group.nodeIds.map(id); });
  }
  if (renamed) stages[1].relations[0].priorAnchors.sourceOccurrences.reverse();
  const original = structuredClone(response);
  const dispatch = dispatchStageRelations(stages)[1][0];
  const movements = dispatch.facets.filter(f => f.recipe.id === 'movement.path');
  assert.equal(movements.length, 2);
  assert.deepEqual(new Set(movements.map(f => f.evidence.movement.sourceNodeId)), new Set([id('objectN'), id('objectE')]));
  assert(movements.every(f => f.evidence.movement.targetNodeId === id('objectHigh')));
  assert(!dispatch.facets.some(f => f.recipe.id === 'identity.occurrences'), 'source-list recognition must not add an extra identity rail to the movement');
  for (const field of ['anchors', 'priorAnchors']) {
    const entry = dispatch.evidenceCoverage.fields.find(f => f.field === field && f.key === 'sourceOccurrences');
    assert.deepEqual(entry.unrecoveredItemIndices, []);
    assert.deepEqual(new Set(entry.recognizedBy.flatMap(x => x.itemIndices)), new Set([0, 1]));
  }
  const plan = compileRelationRenderPlan(stages);
  const paths = plan.frames[1].items.filter(i => i.kind === 'trajectory' && i.relationRef.relationIndex === 0);
  assert.equal(paths.length, 2);
  assert(paths.every(p => p.relationRef.stageIndex === 1 && p.targetNodeId === id('objectHigh')));
  const playback = buildReplayPlayback(response);
  const moment = playback.steps.findIndex(s => s.replayRelationIdentity?.stageIndex === 1 && s.replayRelationIdentity.relationIndex === 0);
  assert(moment > 0);
  const before = playback.steps[moment - 1], after = playback.steps[moment];
  assert(!before.replayVisibleNodeIds.includes(id('objectHigh')));
  assert(!before.replayVisibleNodeIds.includes(id('raisedCoordination')));
  for (const source of ['objectN', 'objectE']) {
    assert(before.replayVisibleNodeIds.includes(id(source)));
    assert(after.replayVisibleNodeIds.includes(id(source)));
    assert.equal(nodes([before.replayCanvasData]).get(id(source)).silent, undefined);
    assert.equal(nodes([after.replayCanvasData]).get(id(source)).silent, true);
  }
  assert(after.replayVisibleNodeIds.includes(id('objectHigh')));
  assert(after.replayVisibleNodeIds.includes(id('raisedCoordination')));
  const links = after.replayRelationLinks.filter(l => l.authoredRelationKey === '1:0' && l.renderFamily === 'trajectory');
  assert.equal(links.length, 2);
  assert.deepEqual(new Set(links.map(l => l.sourceNodeId)), new Set([id('objectN'), id('objectE')]));
  assert(links.every(l => l.targetNodeId === id('objectHigh')));
  assert.deepEqual(response, original);
});

test('equivalent source and landing roles do not require the word shared', () => {
  for (const [source, prior, landing] of [['lowerCopies', 'priorSources', 'landing'], ['sources', 'sourceOccurrences', 'target']]) {
    const stages = structuredClone(record.analyses[0].derivationStages);
    const r = stages[1].relations[0];
    r.anchors = { [source]: ['objectE', 'objectN'], [landing]: 'objectHigh' };
    r.priorAnchors = { [prior]: ['objectN', 'objectE'] };
    r.relation = 'Unfamiliar';
    const d = dispatchStageRelations(stages)[1][0];
    assert.equal(d.facets.filter(f => f.recipe.id === 'movement.path').length, 2, JSON.stringify(r));
    const playback = buildReplayPlayback({ ...record, analyses: [{ derivationStages: stages }] });
    const moment = playback.steps.findIndex(s => s.replayRelationIdentity?.stageIndex === 1 && s.replayRelationIdentity.relationIndex === 0);
    assert(moment > 0);
    assert(!playback.steps[moment - 1].replayVisibleNodeIds.includes('objectHigh'));
    assert(playback.steps[moment].replayVisibleNodeIds.includes('objectHigh'));
  }
});

test('shared movement rejects missing, conflicting, repeated, or ambiguous source associations', () => {
  for (const mutate of [
    stages => {
      delete stages[1].relations[0].priorAnchors;
      nodes(stages[1].workspaceForest).get('objectN').id = 'objectNLow';
      stages[1].relations[0].anchors.sourceOccurrences = ['objectNLow', 'objectE'];
    },
    stages => { stages[1].relations[0].anchors.sourceOccurrences = ['objectN', 'objectN']; },
    stages => { stages[1].relations[0].priorAnchors.sourceOccurrences = ['objectN', 'objectN']; },
    stages => { stages[1].relations[0].anchors.sharedLandingOccurrence = ['objectHigh', 'objectN']; },
    stages => { nodes(stages[1].workspaceForest).get('objectE').lineageId = 'different'; },
    stages => { delete nodes(stages[1].workspaceForest).get('objectHigh').lineageId; },
    stages => { stages[1].workspaceForest.push({ id: 'objectN', label: 'D', lineageId: 'sharedObject' }); },
    stages => { stages[1].relations[0].relation = 'HeadMove'; },
    stages => { stages[1].relations[0].anchors.traceWitness = 'noraHigh'; }
  ]) {
    const stages = structuredClone(record.analyses[0].derivationStages);
    mutate(stages);
    const d = dispatchStageRelations(stages)[1][0];
    assert(!d.facets.some(f => f.recipe.id === 'movement.path'), JSON.stringify(stages[1].relations[0]));
  }
});

test('shared sources that keep their IDs match their preceding occurrences without prior anchors', () => {
  const stages = structuredClone(record.analyses[0].derivationStages);
  delete stages[1].relations[0].priorAnchors;
  const paths = dispatchStageRelations(stages)[1][0].facets.filter(f => f.recipe.id === 'movement.path');
  assert.deepEqual(paths.map(f => f.evidence.movement.sourceNodeId).sort(), ['objectE', 'objectN']);
  assert(paths.every(f => f.evidence.movement.targetNodeId === 'objectHigh'));
});

test('a later converging source keeps its preceding state until its own relation moment', () => {
  for (const sourceRole of ['sourceOccurrences', 'source', 'lowerCopy', 'origin']) {
  const response = structuredClone(record), stages = response.analyses[0].derivationStages;
  const shared = stages[1].relations[0];
  shared.anchors[sourceRole] = shared.anchors.sourceOccurrences;
  if (sourceRole !== 'sourceOccurrences') delete shared.anchors.sourceOccurrences;
  stages[1].relations = [{ relation: 'First source moves', anchors: { sourceOccurrence: 'objectN', landingOccurrence: 'objectHigh' },
    priorAnchors: { sourceOccurrence: 'objectN' } }, stages[1].relations[0]];
  const playback = buildReplayPlayback(response);
  const moments = playback.steps.filter(s => s.replayRelationIdentity?.stageIndex === 1);
  const first = nodes([moments[0].replayCanvasData]), second = nodes([moments[1].replayCanvasData]);
  assert.equal(first.get('objectN').silent, true);
  assert.equal(first.get('objectE').silent, undefined);
  assert.equal(second.get('objectN').silent, true);
  assert.equal(second.get('objectE').silent, true);
  assert(moments.every(moment => moment.replayVisibleNodeIds.includes('objectHigh')));
  assert.equal(moments[0].replayRelationLinks.filter(l => l.renderFamily === 'trajectory').length, 1);
  assert.equal(moments[1].replayRelationLinks.filter(l => l.renderFamily === 'trajectory').length, 2);
  }
});

test('shared movement validates and preserves host context and route instead of replacing them', () => {
  for (const [role, node, owned] of [['landingSite', 'raisedCoordination', true], ['hostHead', 'noraHigh', false]]) {
    const response = structuredClone(record), stages = response.analyses[0].derivationStages;
    const r = stages[1].relations[0];
    r.anchors[role] = node;
    r.values.route = 'orthogonal';
    const d = dispatchStageRelations(stages)[1][0];
    const movements = d.facets.filter(f => f.recipe.id === 'movement.path');
    assert.equal(movements.length, 2);
    assert(movements.every(f => f.evaluation.outputs.includes('Orthogonal movement')));
    assert.equal(d.evidenceCoverage.fields.find(f => f.key === role).unrecoveredItemIndices.length === 0, owned);
    const playback = buildReplayPlayback(response);
    const moment = playback.steps.find(s => s.replayRelationIdentity?.stageIndex === 1 && s.replayRelationIdentity.relationIndex === 0);
    if (!owned) assert.match(moment.movementDiagnostics.join('\n'), /anchors.hostHead.*not-in-a-supported-head-complex/);
  }
});

test('one source may retain its ID at the shared landing while both prior positions are restored', () => {
  const response = structuredClone(record), stages = response.analyses[0].derivationStages;
  const rename = id => id === 'objectN' ? 'freshLowerN' : id === 'objectHigh' ? 'objectN' : id;
  for (const node of nodes(stages[1].workspaceForest).values()) node.id = rename(node.id);
  const r = stages[1].relations[0];
  for (const key of Object.keys(r.anchors)) r.anchors[key] = Array.isArray(r.anchors[key]) ? r.anchors[key].map(rename) : rename(r.anchors[key]);
  stages[1].relations = [r];
  const movements = dispatchStageRelations(stages)[1][0].facets.filter(f => f.recipe.id === 'movement.path');
  assert.equal(movements.length, 2);
  assert(movements.every(f => f.evidence.movement.transition && f.evidence.movement.targetNodeId === 'objectN'));
  const playback = buildReplayPlayback(response);
  const at = playback.steps.findIndex(s => s.replayRelationIdentity?.stageIndex === 1 && s.replayRelationIdentity.relationIndex === 0);
  const before = nodes([playback.steps[at - 1].replayCanvasData]);
  const after = nodes([playback.steps[at].replayCanvasData]);
  assert.equal(before.get('predicateN').children[1].id, 'objectN');
  assert.equal(before.get('objectN').silent, undefined);
  assert.equal(before.get('objectE').silent, undefined);
  assert(!playback.steps[at - 1].replayVisibleNodeIds.includes('freshLowerN'));
  assert.equal(after.get('predicateN').children[1].id, 'freshLowerN');
  assert.equal(after.get('freshLowerN').silent, true);
  assert.equal(after.get('objectE').silent, true);
  assert.equal(after.get('raisedCoordination').children[1].id, 'objectN');
  assert.equal(playback.steps[at].replayRelationLinks.filter(l => l.renderFamily === 'trajectory').length, 2);
});

const independentMovements = kinds => {
  const prior = kinds.map((kind, i) => ({ id: `domain-${i}`, label: 'TP', children: [
    { id: `tense-${i}`, label: 'T⁰', silent: true },
    { id: `predicate-${i}`, label: 'VP', children: [
      { id: `low-${i}`, label: kind === 'head' ? 'V⁰' : 'DP', lineageId: `chain-${i}`,
        ...(kind === 'head' ? { word: `word-${i}` } : { children: [{ id: `noun-${i}`, label: 'N', word: `word-${i}` }] }) },
      { id: `other-${i}`, label: kind === 'head' ? 'DP' : 'V⁰', word: `other-${i}` }
    ] }
  ] }));
  const current = structuredClone(prior).map((domain, i) => {
    const lower = domain.children[1].children[0];
    lower.silent = true;
    const upper = { ...structuredClone(prior[i].children[1].children[0]), id: `high-${i}` };
    if (upper.children) upper.children[0].id = `high-noun-${i}`;
    if (kinds[i] === 'head') {
      domain.children[0] = { id: `attachment-${i}`, label: 'T⁰', children: [upper, domain.children[0]] };
      return domain;
    }
    return { id: `attachment-${i}`, label: 'TP', children: [upper, domain] };
  });
  return { sentence: 'Independent dependencies', analyses: [{ derivationStages: [
    { statement: 'Establish the sources', stageRecord: 'Each source is present in its own clause.', relations: [], workspaceForest: prior },
    { statement: 'Move together', stageRecord: 'Each dependency is established at one simultaneous moment.', workspaceForest: current,
      relations: [{ relation: 'An unfamiliar dependency', anchors: { lowerOccurrences: kinds.map((_, i) => `low-${i}`),
        higherOccurrences: kinds.map((_, i) => `high-${i}`).reverse() },
        priorAnchors: { sources: kinds.map((_, i) => `low-${i}`).reverse() } }] }
  ] }] };
};

for (const kinds of [['phrasal', 'phrasal', 'phrasal'], ['head', 'head'], ['head', 'phrasal']])
test(`independent ${kinds.join('/')} movements share one atomic moment with independently reordered endpoints`, () => {
  const response = independentMovements(kinds), original = structuredClone(response);
  const stages = response.analyses[0].derivationStages;
  const dispatch = dispatchStageRelations(stages)[1][0];
  const paths = dispatch.facets.filter(f => f.recipe.id === 'movement.path');
  assert.equal(paths.length, kinds.length);
  for (let i = 0; i < kinds.length; i++) {
    const movement = paths.find(f => f.evidence.movement.sourceNodeId === `low-${i}`).evidence.movement;
    assert.equal(movement.targetNodeId, `high-${i}`);
    assert.equal(movement.trajectoryKind, kinds[i]);
  }
  for (const key of ['lowerOccurrences', 'higherOccurrences'])
    assert.deepEqual(dispatch.evidenceCoverage.fields.find(f => f.field === 'anchors' && f.key === key).unrecoveredItemIndices, []);
  const playback = buildReplayPlayback(response);
  const moments = playback.steps.filter(s => s.replayRelationIdentity?.stageIndex === 1);
  assert.equal(moments.length, 1);
  const at = playback.steps.indexOf(moments[0]), before = playback.steps[at - 1], after = moments[0];
  for (let i = 0; i < kinds.length; i++) {
    assert(!before.replayVisibleNodeIds.includes(`high-${i}`));
    assert(!before.replayVisibleNodeIds.includes(`attachment-${i}`));
    assert.equal(nodes([before.replayCanvasData]).get(`low-${i}`).silent, undefined);
    assert(after.replayVisibleNodeIds.includes(`high-${i}`));
    assert(after.replayVisibleNodeIds.includes(`attachment-${i}`));
    assert.equal(nodes([after.replayCanvasData]).get(`low-${i}`).silent, true);
  }
  assert.equal(after.replayRelationLinks.filter(l => l.renderFamily === 'trajectory').length, kinds.length);
  assert.deepEqual(response, original);
});

test('independent movement lists reject partial proof, ambiguous lineages, duplicates and unrelated context', () => {
  for (const mutate of [
    stages => { stages[1].relations[0].priorAnchors.sources.pop(); },
    stages => { stages[1].relations[0].anchors.higherOccurrences[1] = 'high-1'; },
    stages => { delete nodes(stages[1].workspaceForest).get('high-1').lineageId; },
    stages => { nodes(stages[1].workspaceForest).get('high-1').lineageId = 'chain-0'; },
    stages => { stages[1].workspaceForest.push(structuredClone(nodes(stages[1].workspaceForest).get('high-1'))); },
    stages => { stages[1].relations[0].anchors.traceWitness = 'other-0'; },
    stages => { stages[1].relations[0].relation = 'HeadMove'; }
  ]) {
    const response = independentMovements(['phrasal', 'phrasal']), stages = response.analyses[0].derivationStages;
    mutate(stages);
    assert(!dispatchStageRelations(stages)[1][0].facets.some(f => f.recipe.id === 'movement.path'), mutate.toString());
  }
});

const stage = (workspaceForest, relations = []) => ({
  statement: 'Authored state', stageRecord: '', workspaceForest, relations
});
const stagesFor = input => [stage(input.priorForest), stage(input.currentForest, [input.relation])];
const recover = input => recoverMovementEvidence(input.relation, input.currentForest, input.priorForest);
const find = (forest, id) => forest.flatMap(node => [node, ...flatten(node.children ?? [])]).find(node => node.id === id);
const flatten = forest => forest.flatMap(node => [node, ...flatten(node.children ?? [])]);
const owns = (dispatch, field, key) => {
  const entry = dispatch.evidenceCoverage.fields.find(item => item.field === field && item.key === key);
  return Boolean(entry?.recognizedBy.length && !entry.unrecoveredItemIndices.length);
};
const pathFor = input => compileRelationRenderPlan(stagesFor(input)).frames.at(-1).items
  .find(item => item.kind === 'trajectory' && item.relationRef.stageIndex === 1);
const replayFor = input => {
  const { steps } = buildReplayPlayback({ sentence: 'token', analyses: [{ derivationStages: stagesFor(input) }] });
  const moment = steps.findIndex(step => step.replayRelationIdentity?.stageIndex === 1
    && step.replayRelationIdentity.relationIndex === 0);
  assert(moment > 0, 'the authored relation must retain its own Replay moment');
  return { steps, moment, before: steps[moment - 1], after: steps[moment] };
};

const retainedInflectionHead = (qualified = false) => {
  const source = { id: 'low', label: 'V', lineageId: 'verb', word: 'read' };
  const stem = { id: 'read-domain', label: 'VP', children: [source] };
  const inflection = { id: 'inflection', label: 'I: participial inflection', children: [
    { id: 'tense', label: 'T', word: '-DIK' },
    { id: 'agreement', label: 'Agr', word: '-u' }
  ] };
  return {
    priorForest: [structuredClone(stem), structuredClone(inflection)],
    currentForest: [{ id: 'ip', label: 'IP', children: [{ id: 'ibar', label: 'I′', children: [
      { ...structuredClone(stem), children: [{ ...source, silent: true }] },
      { ...structuredClone(inflection), children: [{ ...source, id: 'high' }, ...structuredClone(inflection.children)] }
    ] }] }],
    relation: { relation: 'An independently authored dependency',
      anchors: { lowerOccurrence: 'low', [qualified ? 'raisedVerb' : 'raisedHead']: 'high', landingHead: 'inflection' },
      priorAnchors: { [qualified ? 'sourceVerb' : 'sourceOccurrence']: 'low' } },
    stageIndex: 1, relationIndex: 0
  };
};

for (const qualified of [false, true]) test(`a retained inflection head receives one exact member${qualified ? ' through qualified verb roles' : ''}`, () => {
  const input = retainedInflectionHead(qualified);
  const original = structuredClone(input);
  const movement = recover(input).movement;
  assert.equal(movement?.trajectoryKind, 'head');
  assert.equal(movement?.transition, true);
  assert.equal(movement?.sourceNodeId, 'low');
  assert.equal(movement?.targetNodeId, 'high');
  const dispatch = dispatchRelationClaims(input);
  assert(owns(dispatch, 'anchors', 'landingHead'));
  const path = pathFor(input);
  assert.equal(path?.sourceNodeId, 'low');
  assert.equal(path?.targetNodeId, 'high');
  const { steps, moment, before, after } = replayFor(input);
  assert(!steps.slice(0, moment).some(step => step.replayVisibleNodeIds.includes('high')));
  assert(after.replayVisibleNodeIds.includes('high'));
  assert.equal(find([before.replayCanvasData], 'low')?.silent, undefined);
  assert.equal(find([after.replayCanvasData], 'low')?.silent, true);
  const visibleChildren = (step, id) => find([step.replayCanvasData], id)?.children
    .filter(node => step.replayVisibleNodeIds.includes(node.id)).map(node => node.id);
  assert.deepEqual(visibleChildren(before, 'inflection'), ['tense', 'agreement']);
  assert.deepEqual(visibleChildren(after, 'inflection'), ['high', 'tense', 'agreement']);
  assert.deepEqual(input, original, 'recovery and Replay preserve the authored trees');
});

test('retained-head insertion needs the exact unchanged ordered companions', () => {
  for (const [name, mutate] of [
    ['changed literal', input => { find(input.currentForest, 'tense').word = '-OTHER'; }],
    ['changed identity', input => { find(input.currentForest, 'agreement').id = 'replacement-agreement'; }],
    ['reordered companions', input => { find(input.currentForest, 'inflection').children.reverse(); }],
    ['missing preceding head', input => { input.priorForest.pop(); }],
    ['ambiguous preceding head', input => { input.priorForest.push(structuredClone(input.priorForest.at(-1))); }]
  ]) {
    const input = retainedInflectionHead();
    mutate(input);
    assert.notEqual(recover(input).movement?.trajectoryKind, 'head', name);
    assert(!owns(dispatchRelationClaims(input), 'anchors', 'landingHead'), name);
  }
});

test('head insertion does not turn XP or X-prime participants into heads', () => {
  for (const label of ['XP', 'X′', 'XP: a projection', 'X′: an intermediate projection']) {
    for (const target of ['inflection', 'high']) {
      const input = retainedInflectionHead();
      find(input.currentForest, target).label = label;
      if (target === 'inflection') find(input.priorForest, target).label = label;
      assert.notEqual(recover(input).movement?.trajectoryKind, 'head', `${target}: ${label}`);
      assert(!owns(dispatchRelationClaims(input), 'anchors', 'landingHead'), `${target}: ${label}`);
    }
  }
});

test('a head landing never consumes a higher projection as its immediate host', () => {
  const input = retainedInflectionHead();
  input.relation.anchors.landingHead = 'ip';
  const dispatch = dispatchRelationClaims(input);
  assert(!owns(dispatch, 'anchors', 'landingHead'));
  assert(dispatch.claims.some(claim => claim.tier === 3
    && claim.consumedEvidence.some(entry => entry.field === 'anchors' && entry.key === 'landingHead')));
});

const qualifiedPhrase = (subject = false, descriptive = false) => {
  const category = subject ? 'DP' : 'PP';
  const lower = { id: 'low', label: descriptive ? `${category}: relative operator` : category, lineageId: 'phrase',
    ...(descriptive ? { silent: true } : { word: 'token' }) };
  const sourceDomain = { id: 'domain', label: 'VP', children: [lower, { id: 'verb', label: 'V', word: 'read' }] };
  return {
    priorForest: [structuredClone(sourceDomain)],
    currentForest: [{ id: 'landing-parent', label: descriptive ? 'CP: relative clause' : 'CP', children: [
      { ...structuredClone(lower), id: 'high' },
      { id: 'cbar', label: 'C′', children: [{ id: 'head', label: 'C', silent: true },
        { ...structuredClone(sourceDomain), children: [{ ...lower, silent: true }, { id: 'verb', label: 'V', word: 'read' }] }
      ] }
    ] }],
    relation: { relation: 'An independently authored dependency',
      anchors: subject ? { raisedSubject: 'high', subjectTrace: 'low', T: 'head' }
        : { raisedPP: 'high', complementTrace: 'low', relativeC: 'head' },
      priorAnchors: { [subject ? 'subjectPosition' : 'complementPosition']: 'low' } },
    stageIndex: 1, relationIndex: 0
  };
};

for (const subject of [false, true]) test(`qualified ${subject ? 'subject' : 'PP'} roles retain exact phrasal movement`, () => {
  const input = qualifiedPhrase(subject);
  const original = structuredClone(input);
  const movement = recover(input).movement;
  assert.equal(movement?.trajectoryKind, 'phrasal');
  assert.equal(movement?.transition, true);
  assert.equal(movement?.priorSourceNodeId, 'low');
  assert.equal(movement?.sourceNodeId, 'low');
  assert.equal(movement?.targetNodeId, 'high');
  const path = pathFor(input);
  assert.equal(path?.sourceNodeId, 'low');
  assert.equal(path?.targetNodeId, 'high');
  const { steps, moment, after } = replayFor(input);
  assert(!steps.slice(0, moment).some(step => step.replayVisibleNodeIds.includes('high')));
  assert(after.replayVisibleNodeIds.includes('high'));
  assert(after.replayVisibleNodeIds.includes('landing-parent'));
  assert.deepEqual(input, original);
});

test('descriptive categories preserve a silent DP landing and its projection level', () => {
  const input = qualifiedPhrase(true, true);
  input.relation.anchors = { higherOccurrence: 'high', objectTrace: 'low' };
  input.relation.priorAnchors = { sourceOccurrence: 'low' };
  assert.equal(recover(input).movement?.trajectoryKind, 'phrasal');
  const path = pathFor(input);
  assert.equal(path?.targetNodeId, 'high');
  assert.equal(path?.targetAttachment, 'shell-bottom');
  assert.equal(find(input.currentForest, 'high').label, 'DP: relative operator');
});

test('qualified wording never chooses among ambiguous exact endpoints or conflicting prior sources', () => {
  for (const mutate of [
    input => { input.currentForest[0].children.unshift({ id: 'also-high', label: 'DP', lineageId: 'phrase' }); input.relation.anchors.raisedSubject = ['high', 'also-high']; },
    input => { input.relation.anchors.raisedSubject = ['high', 'high']; },
    input => { find(input.currentForest, 'high').lineageId = 'different'; },
    input => { input.relation.priorAnchors = { sourceOccurrence: 'other' }; input.priorForest.push({ id: 'other', label: 'DP', lineageId: 'other' }); },
    input => { input.relation.anchors = { controller: 'low', target: 'high' }; delete input.relation.priorAnchors; return true; }
  ]) {
    const input = qualifiedPhrase(true);
    // Control wording names no movement, but the claim anchors both ends of the
    // displacement the stages show, so structure draws low -> high.
    const structural = mutate(input) === true;
    assert.equal(recover(input).movement, undefined);
    assert.deepEqual(pathFor(input) && [pathFor(input).sourceNodeId, pathFor(input).targetNodeId], structural ? ['low', 'high'] : undefined);
  }
});

test('zero-level annotations retain heads while prime-level annotations retain projections', () => {
  for (const zero of ['⁰', '^0', '0']) {
    const input = retainedInflectionHead();
    find(input.currentForest, 'high').label = `V${zero}: verbal head`;
    find(input.currentForest, 'low').label = `V${zero}: verbal head`;
    find(input.priorForest, 'low').label = `V${zero}: verbal head`;
    assert.equal(recover(input).movement?.trajectoryKind, 'head', zero);
    find(input.currentForest, 'high').label = 'V′: verbal projection';
    assert.notEqual(recover(input).movement?.trajectoryKind, 'head', zero);
  }
});

test('bare P is a head category rather than an empty-base phrase', () => {
  const input = retainedInflectionHead();
  for (const forest of [input.priorForest, input.currentForest]) find(forest, 'low').label = 'P';
  find(input.currentForest, 'high').label = 'P';
  assert.equal(recover(input).movement?.trajectoryKind, 'head');
});

const fpLeaf = (id, label, extra = {}) => ({ id, label, ...extra });
const fpNode = (id, label, children) => ({ id, label, children });
const fpFind = (roots, id) => {
  const forest = Array.isArray(roots) ? roots : [roots];
  for (const node of forest) {
    if (node?.id === id) return node;
    const found = fpFind(node?.children ?? [], id);
    if (found) return found;
  }
};
const fpStage = (workspaceForest, relations = []) => ({
  statement: 'An authored syntactic state.', stageRecord: 'The named occurrences have the authored positions.',
  workspaceForest, relations
});
const fpFrench = () => {
  const oldHost = fpNode('tCl', 'T⁰', [
    fpNode('clitic', 'DP', [fpLeaf('cliticWord', 'D⁰', { word: 'lui' })]),
    fpLeaf('tAux', 'T⁰', { word: 'a' })
  ]);
  const lower = fpLeaf('negLow', 'Neg⁰', { word: 'ne', lineageId: 'negative-root' });
  const before = [fpNode('tBar', 'T′', [oldHost,
    fpNode('negP', 'NegP', [fpNode('negBar', 'Neg′', [lower,
      fpNode('vp', 'VP', [fpLeaf('verb', 'V⁰', { word: 'parlé' })])])])])];
  const after = structuredClone(before);
  after[0].children[0] = fpNode('tNeg', 'T⁰', [
    { ...lower, id: 'negHigh' }, structuredClone(oldHost)
  ]);
  fpFind(after, 'negLow').silent = true;
  const relation = { relation: 'An unfamiliar authored dependency',
    anchors: { host: 'tNeg', lowerCopy: 'negLow', raisedHead: 'negHigh' },
    priorAnchors: { host: 'tCl', source: 'negLow' } };
  return { before, after, relation };
};

const fpPolish = () => {
  const before = [fpNode('clauseIP', 'IP', [fpNode('clauseIBar', 'I′', [
    fpLeaf('iHead', 'I', { silent: true }),
    fpNode('outerVP', 'VP', [fpNode('outerVBar', 'V′', [
      fpLeaf('vHigh', 'V_light', { silent: true }),
      fpNode('innerVP', 'VP', [fpNode('innerVBar', 'V′', [
        fpLeaf('vLow', 'V', { word: 'pokazała', lineageId: 'showVerb' }),
        fpLeaf('theme', 'DP', { word: 'zdjęcie' })
      ])])
    ])])
  ])])];
  const middle = structuredClone(before);
  Object.assign(fpFind(middle, 'vHigh'), { label: 'V_light+V', word: 'pokazała', lineageId: 'showVerb', silent: false });
  fpFind(middle, 'vLow').silent = true;
  const final = structuredClone(middle);
  Object.assign(fpFind(final, 'iHead'), { label: 'I+V', word: 'pokazała', lineageId: 'showVerb', silent: false });
  fpFind(final, 'vHigh').silent = true;
  const relations = [
    { relation: 'An unfamiliar authored dependency', anchors: { higherOccurrence: 'vHigh', lowerOccurrence: 'vLow' } },
    { relation: 'A second unfamiliar authored dependency', anchors: { higherOccurrence: 'iHead', lowerOccurrence: 'vHigh' } }
  ];
  return { before, middle, final, relations };
};

test('a recursive retained T host gives negative-head movement its exact head landing', () => {
  const { before, after, relation } = fpFrench();
  const input = structuredClone({ before, after, relation });
  const movement = recoverMovementEvidence(relation, after, before).movement;
  assert.equal(movement?.trajectoryKind, 'head');
  assert.equal(movement?.transition, true);
  assert.equal(movement?.sourceNodeId, 'negLow');
  assert.equal(movement?.targetNodeId, 'negHigh');
  assert.ok(movement.context?.some(item => item.nodeId === 'tNeg' && item.kind === 'head-landing'));
  const plan = compileRelationRenderPlan([fpStage(before), fpStage(after, [relation])]);
  const path = plan.frames[1].items.find(item => item.kind === 'trajectory' && item.targetNodeId === 'negHigh');
  assert.equal(path?.trajectoryKind, 'head');
  assert.equal(path?.headLandingSite?.nodeId, 'tNeg');
  assert.deepEqual({ before, after, relation }, input, 'classification does not rewrite authored categories or hosts');
});

test('a recursive host does not borrow an unrelated or projected terminal spine', () => {
  for (const badLabel of ['C⁰', 'TP', 'T′']) {
    const { before, after, relation } = fpFrench();
    fpFind(after, 'tAux').label = badLabel;
    const result = recoverMovementEvidence(relation, after, before);
    assert.notEqual(result.movement?.trajectoryKind, 'head', `invalid retained host spine ${badLabel}`);
  }
});

test('compound projected heads fill existing positions with source lineage without using the relation title', () => {
  const { before, middle, final, relations } = fpPolish();
  for (const [previous, current, relation, source, target] of [
    [before, middle, relations[0], 'vLow', 'vHigh'],
    [middle, final, relations[1], 'vHigh', 'iHead']
  ]) {
    const input = structuredClone({ previous, current, relation });
    const movement = recoverMovementEvidence(relation, current, previous).movement;
    assert.equal(movement?.trajectoryKind, 'head');
    assert.equal(movement?.transition, true, 'new source lineage fills the pre-existing exact head position');
    assert.equal(movement?.sourceNodeId, source);
    assert.equal(movement?.targetNodeId, target);
    assert.equal(recoverMovementEvidence(relation, current, current).movement?.transition, false,
      'restating the completed state does not create another movement');
    const spelling = structuredClone(current);
    fpFind(spelling, target).word = 'inny';
    assert.equal(recoverMovementEvidence(relation, spelling, current).movement?.transition, false,
      'a later pronunciation change does not create another movement');
    assert.deepEqual({ previous, current, relation }, input);
  }
});

test('compound spelling cannot turn phrase projections or unproved companions into a projected head', () => {
  for (const badLabel of ['IP+V', 'I′+V', 'Q+V']) {
    const { middle, final, relations } = fpPolish();
    fpFind(final, 'iHead').label = badLabel;
    assert.notEqual(recoverMovementEvidence(relations[1], final, middle).movement?.trajectoryKind, 'head', badLabel);
  }
  const { middle, final, relations } = fpPolish();
  fpFind(final, 'outerVP').label = 'Q';
  assert.notEqual(recoverMovementEvidence(relations[1], final, middle).movement?.trajectoryKind, 'head',
    'an unproved nonprojection companion does not establish the head position');
});

test('Replay keeps source pronunciation and existing head forms until each compound-head relation moment', () => {
  const { before, middle, final, relations } = fpPolish();
  const stages = [fpStage(before),
    fpStage(middle, [{ relation: 'Earlier observation', anchors: { witness: 'theme' } }, relations[0]]),
    fpStage(final, [{ relation: 'Earlier observation', anchors: { witness: 'theme' } }, relations[1]])];
  const original = structuredClone(stages);
  const steps = buildReplayPlayback({ sentence: 'pokazała zdjęcie', analyses: [{ framework: 'xbar', derivationStages: stages }] }).steps;
  for (const [stageIndex, source, target, oldLabel, newLabel] of [
    [1, 'vLow', 'vHigh', 'V_light', 'V_light+V'],
    [2, 'vHigh', 'iHead', 'I', 'I+V']
  ]) {
    const at = steps.findIndex(step => step.replayRelationIdentity?.stageIndex === stageIndex
      && step.replayRelationIdentity.relationIndex === 1);
    assert.ok(at > 0, 'movement has a distinct authored relation moment');
    const preceding = steps[at - 1];
    assert.equal(fpFind(preceding.replayCanvasData, source)?.word, 'pokazała');
    assert.notEqual(fpFind(preceding.replayCanvasData, source)?.silent, true,
      'the source stays pronounced before movement');
    assert.equal(fpFind(preceding.replayCanvasData, target)?.label, oldLabel);
    assert.equal(fpFind(preceding.replayCanvasData, target)?.word || '', '',
      'the pre-existing head does not show the future landed word');
    const moment = steps[at];
    assert.equal(fpFind(moment.replayCanvasData, source)?.silent, true);
    assert.equal(fpFind(moment.replayCanvasData, target)?.label, newLabel);
    assert.equal(fpFind(moment.replayCanvasData, target)?.word, 'pokazała');
    assert.notEqual(fpFind(moment.replayCanvasData, target)?.silent, true);
    assert.ok(moment.replayRelationLinks.some(link => link.renderFamily === 'trajectory'
      && link.sourceNodeId === source && link.targetNodeId === target));
  }
  const plan = compileRelationRenderPlan(stages);
  const finalPaths = plan.frames.at(-1).items.filter(item => item.kind === 'trajectory');
  assert.ok(finalPaths.some(item => item.sourceNodeId === 'vLow' && item.targetNodeId === 'vHigh'));
  assert.ok(finalPaths.some(item => item.sourceNodeId === 'vHigh' && item.targetNodeId === 'iHead'));
  assert.deepEqual(stages, original);
});
