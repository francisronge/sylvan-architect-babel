import assert from 'node:assert/strict';
import fs, { readFileSync } from 'node:fs';
import test, { describe } from 'node:test';
import { prepareReplay } from '../replay/prepareReplay.ts';
import { checkRelationConstruction, frameStructure } from './helpers/replayInvariants.mjs';
import { checkStepSemantics } from './helpers/replayStepInvariants.mjs';

const saved = JSON.parse(fs.readFileSync(new URL('../fixtures/replay-regressions/coordination-and-ellipsis.json', import.meta.url)));
const japanese = JSON.parse(fs.readFileSync(new URL('../fixtures/replay-regressions/independent-clause-and-realization.json', import.meta.url)));
const nodes = forest => forest.flatMap(node => [node, ...nodes(node.children ?? [])]);
const node = (id, children = [], extra = {}) => ({ id, label: 'XP', children, ...extra });
const stage = (workspaceForest, relations = []) => ({ statement: 'Coordinate the current clauses.', stageRecord: 'Coordinate the clauses before suppressing the second predicate.', workspaceForest, relations });
const reduced = () => {
  const first = node('first', [node('antecedent', [], { label: 'V', word: 'read' })]);
  const second = node('second', [node('remnant', [], { label: 'DP', word: 'Mia' }), node('predicate', [], { label: 'V', word: 'read' })]);
  const currentSecond = structuredClone(second);
  currentSecond.children[1].silent = true;
  return { sentence: 'read and Mia', derivationStages: [stage([first, second]), stage([
    node('coordination', [first, node('tail', [node('coordinator', [], { label: '&', word: 'and' }), currentSecond])])
  ], [
    { relation: 'Parallel interpretation', anchors: { antecedent: 'antecedent', remnant: 'remnant', coordinator: 'coordinator' } },
    { relation: 'Predicate suppression', anchors: { output: 'predicate', antecedent: 'antecedent' }, priorAnchors: { original: 'predicate' } }
  ])] };
};
const syntax = step => {
  const visible = new Set(step.replayVisibleNodeIds);
  const visit = current => {
    if (current.replayOrigin?.kind === 'word') return [];
    const children = (current.children ?? []).flatMap(visit);
    if (!visible.has(current.id) || current.replayOrigin?.kind === 'workspace') return children;
    return [{ id: current.id, label: current.label, word: current.word?.toLowerCase(), silent: current.silent, children }];
  };
  return visit(step.replayCanvasData).sort((a, b) => a.id.localeCompare(b.id));
};
const effectiveSilence = (forest, id) => {
  const visit = (current, inherited = false) => {
    const silent = inherited || current.silent === true;
    if (current.id === id) return silent;
    return (current.children ?? []).map(child => visit(child, silent)).find(value => value !== undefined);
  };
  return forest.map(root => visit(root)).find(value => value !== undefined);
};

for (const [name, make, parents, predicate] of [
  ['reduced coordination and suppression', reduced, ['tail', 'coordination'], 'predicate'],
  ['fresh GPT-6.1 Sol gapping', () => structuredClone(saved), ['coordLow', 'coordMax'], 'ordered2']
]) test(`${name}: independent coordination merges precede the relation-owned nonpronunciation`, () => {
  const record = make(), original = structuredClone(record);
  const { playbackSteps } = prepareReplay({ ...record, includePlayback: true });
  const steps = playbackSteps.filter(step => step.replayFrameIndex === 1);
  const relationIndex = steps.findIndex(step => step.replayRelationIdentity?.relationIndex === 1);
  assert(relationIndex >= 0);
  for (const id of parents) {
    const mergeIndex = steps.findIndex(step => step.replayKind === 'micro' && step.operation === 'ExternalMerge' && step.targetNodeId === id);
    assert(mergeIndex >= 0 && mergeIndex < relationIndex, `${id} requires its ordinary merge before suppression`);
    for (const source of steps[mergeIndex].sourceNodeIds) assert(steps[mergeIndex - 1].replayVisibleNodeIds.includes(source));
  }
  const overtBefore = nodes([steps[relationIndex - 1].replayCanvasData]).find(node => node.id === predicate);
  const suppressed = nodes([steps[relationIndex].replayCanvasData]).find(node => node.id === predicate);
  assert.notEqual(overtBefore.silent, true, 'construction must not apply the later pronunciation change');
  const authoredSuppression = nodes(record.derivationStages[1].workspaceForest).find(node => node.id === predicate);
  assert.equal(suppressed.silent, authoredSuppression.silent);
  assert.equal(effectiveSilence([steps[relationIndex - 1].replayCanvasData], predicate), false);
  assert.equal(effectiveSilence([steps[relationIndex].replayCanvasData], predicate), true);
  assert.deepEqual(syntax(steps.at(-1)), syntax(steps.at(-2)), 'Stage Record must not attach a hidden edge');
  assert.deepEqual(record, original);
});

test('a retained relation-owned occurrence does not enter its new parent through an ordinary merge', () => {
  const operand = node('operand', [], { label: 'N', word: 'one' });
  const head = node('head', [], { label: 'V', word: 'read' });
  const record = { sentence: 'one read', derivationStages: [
    stage([node('host', [operand, head])]),
    stage([node('host', [node('wrapper', [operand]), head])], [
      { relation: 'Local restructuring', anchors: { output: 'operand' }, priorAnchors: { input: 'operand' } }
    ])
  ] };
  const { playbackSteps } = prepareReplay({ ...record, includePlayback: true });
  const steps = playbackSteps.filter(step => step.replayFrameIndex === 1);
  const momentIndex = steps.findIndex(step => step.replayKind === 'relation');
  assert(momentIndex >= 0);
  assert(steps.slice(0, momentIndex).every(step => !step.replayVisibleNodeIds.includes('wrapper')),
    'an existing ID does not grant early availability of its relocated current occurrence');
  assert(steps[momentIndex].replayVisibleNodeIds.includes('wrapper'));
  assert.deepEqual(syntax(steps.at(-1)), syntax(steps.at(-2)));
});

test('fresh Japanese: a later embedded realization does not discard matrix clause construction', () => {
  const record = structuredClone(japanese), original = structuredClone(record);
  const { playbackSteps } = prepareReplay({ ...record, includePlayback: true });
  const steps = playbackSteps.filter(step => step.replayFrameIndex === 1);
  const momentIndex = steps.findIndex(step => step.replayRelationIdentity?.relationIndex === 4);
  assert(momentIndex >= 0);
  for (const id of ['buyVbar', 'buyVP', 'matrixIbar', 'matrixIP']) {
    const constructionIndex = steps.findIndex(step => step.replayKind === 'micro' && step.targetNodeId === id);
    assert(constructionIndex >= 0 && constructionIndex < momentIndex, `${id} requires its ordinary construction`);
    const construction = steps[constructionIndex];
    for (const source of construction.sourceNodeIds) assert(steps[constructionIndex - 1].replayVisibleNodeIds.includes(source));
  }
  for (const step of steps.slice(0, momentIndex)) assert.deepEqual(step.replayRealizations, [],
    'embedded pronunciation must wait for its own moment');
  assert.deepEqual(steps[momentIndex].replayRealizations, record.derivationStages[1].realizations);
  assert.deepEqual(syntax(steps.at(-1)), syntax(steps.at(-2)));
  assert.deepEqual(record, original);
});

describe('Attachments to earlier material', () => {
  const node = (id, label, children) => ({ id, label, children });
  const leaf = (id, label, word, extra = {}) => ({ id, label, ...(word ? { word } : {}), ...extra });
  const stage = (workspaceForest, relations = []) => ({
    statement: 'Completed state', stageRecord: 'Authored state', workspaceForest, relations
  });
  const find = (root, id) => root?.id === id ? root : root?.children?.map(child => find(child, id)).find(Boolean);

  // Two clauses whose bare I heads each become [I V tense] in one stage. The one
  // claim naming both new verbs needs their new parents, so the upper clause's
  // tense selection is pulled ahead of the lower I's merge. Its landing list
  // repeats an entry, so Babel cannot resolve it as movement; a resolved group
  // brings each landing and its parent at its own moment instead
  // (tests/movementLandingEvidence.test.mjs).
  function record() {
    const clause = (k, verb, subject, complement, moved) => node(`ip${k}`, 'IP', [node(`ib${k}`, 'I′', [
      moved
        ? node(`i${k}`, 'I', [leaf(`m${k}`, 'V', verb, { lineageId: `verb${k}` }), leaf(`tense${k}`, 'I', undefined, { silent: true })])
        : leaf(`i${k}`, 'I', undefined, { silent: true }),
      node(`vp${k}`, 'VP', [subject, node(`vb${k}`, 'V′', [
        moved ? leaf(`v${k}`, 'V', undefined, { silent: true, lineageId: `verb${k}` }) : leaf(`v${k}`, 'V', verb, { lineageId: `verb${k}` }),
        complement])])])]);
    const tree = moved => clause('0', 'said', leaf('teacher', 'NP', 'the teacher'),
      clause('1', 'was', leaf('book', 'NP', 'the book'), leaf('place', 'PP', 'on the table'), moved), moved);
    return {
      sentence: 'said the teacher was the book on the table',
      derivationStages: [stage([tree(false)]), stage([tree(true)], [{
        relation: 'V-to-I-head-movement',
        anchors: { source: ['v0', 'v1'], landing: ['m0', 'm1', 'm1'], target: ['i0', 'i1'] }
      }])],
      includePlayback: true
    };
  }

  test('a construction step pulled ahead of a parent merge keeps that parent unattached until its merge', () => {
    const steps = prepareReplay(record()).playbackSteps;
    const stageStart = steps.findIndex(step => step.replayKind === 'macro') + 1;
    const stageSteps = steps.slice(stageStart);
    const at = (operation, id) => stageSteps.findIndex(step => step.operation === operation && step.targetNodeId === id);
    assert(at('LexicalSelect', 'tense0') >= 0 && at('LexicalSelect', 'tense0') < at('ExternalMerge', 'i1'),
      'the upper selection plays before the lower I merges');
    for (const head of ['0', '1']) {
      const merge = at('ExternalMerge', `i${head}`);
      assert(merge >= 0);
      stageSteps.slice(0, merge).forEach((step, offset) => assert.deepEqual(
        (find(step.replayCanvasData, `i${head}`)?.children || []).map(child => child.id), [],
        `i${head} gains no daughter before its merge (stage step ${offset + 1}, ${step.operation} ${step.targetNodeId})`));
      stageSteps.slice(merge).forEach(step => assert.deepEqual(
        find(step.replayCanvasData, `i${head}`)?.children?.map(child => child.id), [`m${head}`, `tense${head}`]));
    }
  });
});

describe('Construction prerequisites', () => {
  const node = (id, label, children) => ({ id, label, children });
  const leaf = (id, label, word, extra = {}) => ({ id, label, ...(word ? { word } : {}), ...extra });
  const stage = (workspaceForest, relations = []) => ({
    statement: 'Completed state', stageRecord: 'Authored state', workspaceForest, relations
  });
  const find = (root, id) => root?.id === id ? root : root?.children?.map(child => find(child, id)).find(Boolean);

  function record() {
    const nominalBar = node('nominalBar', 'N′', [leaf('noun', 'N', 'student')]);
    const nominal = node('nominal', 'NP', [nominalBar]);
    const matrixVerb = leaf('matrixVerb', 'V', 'arrived', { lineageId: 'matrix' });
    const relativeVerb = leaf('relativeVerb', 'V', 'spoke', { lineageId: 'relative' });
    const subject = leaf('subject', 'NP', undefined, { silent: true });
    const matrixPhrase = node('matrixPhrase', 'VP', [nominal, node('matrixBar', 'V′', [matrixVerb])]);
    const relativePhrase = node('relativePhrase', 'VP', [subject, node('relativeBar', 'V′', [relativeVerb])]);
    const inflection = (name, verb) => node(`${name}Inflection`, 'I', [verb,
      leaf(`${name}Finite`, 'I', undefined, { silent: true })]);
    const trace = name => leaf(`${name}Trace`, 'V', undefined, { lineageId: name, silent: true });
    const relativeClause = node('relativeClause', 'CP', [leaf('operator', 'NP', undefined, { silent: true }),
      node('complementizerBar', 'C′', [leaf('complementizer', 'C', 'that'), node('relativeIP', 'IP', [
        node('relativeIbar', 'I′', [inflection('relative', relativeVerb), node('relativePhrase', 'VP', [
          subject, node('relativeBar', 'V′', [trace('relative')])])])])])]);
    const adjunctWrapper = node('adjunctWrapper', 'N′', [nominalBar, relativeClause]);
    const completed = node('matrixIP', 'IP', [node('matrixIbar', 'I′', [inflection('matrix', matrixVerb),
      node('matrixPhrase', 'VP', [node('nominal', 'NP', [adjunctWrapper]), node('matrixBar', 'V′', [trace('matrix')])])])]);
    const movement = name => ({ relation: 'V-to-I head movement',
      anchors: { landingHead: `${name}Inflection`, raisedHead: `${name}Verb`, trace: `${name}Trace` },
      priorAnchors: { source: `${name}Verb` } });
    return { sentence: 'student arrived that spoke', derivationStages: [stage([matrixPhrase, relativePhrase]),
      stage([completed], [movement('matrix'), movement('relative')])], includePlayback: true };
  }

  test('a selection pulled forward for a relation preserves current edges until the later wrapper merge', () => {
    const input = record(), original = structuredClone(input);
    const steps = prepareReplay(input).playbackSteps;
    const selected = steps.findIndex(step => step.operation === 'LexicalSelect' && step.targetNodeId === 'matrixFinite');
    const firstRelation = steps.findIndex(step => step.replayRelationIdentity?.stageIndex === 1);
    const merge = steps.findIndex(step => step.operation === 'ExternalMerge' && step.targetNodeId === 'adjunctWrapper');
    assert(selected >= 0 && selected < firstRelation && firstRelation < merge, 'the prerequisite precedes its relation and the independent merge');
    for (const step of steps.slice(selected, merge)) {
      assert.deepEqual(find(step.replayCanvasData, 'nominal')?.children?.map(child => child.id), ['nominalBar']);
      assert(!step.replayVisibleNodeIds.includes('adjunctWrapper'), 'a future wrapper remains hidden and detached');
    }
    for (const step of steps.slice(merge)) {
      assert.deepEqual(find(step.replayCanvasData, 'nominal')?.children?.map(child => child.id), ['adjunctWrapper']);
      assert.deepEqual(find(step.replayCanvasData, 'adjunctWrapper')?.children?.map(child => child.id), ['nominalBar', 'relativeClause']);
      assert(step.replayVisibleNodeIds.includes('adjunctWrapper'), 'the real merge establishes its authored edges');
    }
    assert.deepEqual(steps.filter(step => step.replayKind === 'relation').map(step => step.replayRelationIdentity), [
      { stageIndex: 1, relationIndex: 0 }, { stageIndex: 1, relationIndex: 1 }
    ]);
    assert(!steps[selected].replayVisibleNodeIds.includes('matrixTrace'), 'selecting the prerequisite cannot perform the movement');
    assert(steps[firstRelation].replayVisibleNodeIds.includes('matrixTrace'), 'the owning relation still introduces the trace');
    assert.deepEqual(input, original, 'compilation leaves authored states unchanged');
  });

  test('a relation prerequisite cannot detach a wrapper that was already built in the preceding stage', () => {
    const input = record();
    const nominal = find(input.derivationStages[0].workspaceForest[0], 'nominal');
    nominal.children = [node('existingWrapper', 'N′', nominal.children)];
    const completedWrapper = find(input.derivationStages[1].workspaceForest[0], 'adjunctWrapper');
    completedWrapper.children[0] = node('existingWrapper', 'N′', [completedWrapper.children[0]]);
    const steps = prepareReplay(input).playbackSteps;
    const selected = steps.find(step => step.operation === 'LexicalSelect' && step.targetNodeId === 'matrixFinite');
    assert(selected);
    assert(selected.replayVisibleNodeIds.includes('existingWrapper'));
    assert.deepEqual(find(selected.replayCanvasData, 'nominal')?.children?.map(child => child.id), ['existingWrapper']);
    assert.deepEqual(find(selected.replayCanvasData, 'existingWrapper')?.children?.map(child => child.id), ['nominalBar']);
  });
});

describe('Replay independent construction', () => {
  const node = (id, children) => ({ id, label: 'XP', children });
  const leaf = (id, word, extra = {}) => ({ id, label: 'X', word, ...extra });
  const stage = (workspaceForest, relations = []) => ({ statement: 'Authored state', stageRecord: 'Authored account', workspaceForest, relations });
  const find = (root, id) => root?.id === id ? root : root?.children?.map(child => find(child, id)).find(Boolean);
  const replay = derivationStages => prepareReplay({ derivationStages, sentence: 'one two after', includePlayback: true }).playbackSteps;

  test('an anchored rewrite preserves independent selection and projection before their relations', () => {
    const before = node('base', [leaf('changed', 'before')]);
    const after = node('base', [leaf('changed', 'after')]);
    const independent = node('pair', [leaf('first', 'one'), leaf('second', 'two')]);
    const stages = [stage([before]), stage([after, independent], [
      { relation: 'Independent claim', anchors: { participants: ['first', 'second'], projection: 'pair' } },
      { relation: 'Authored replacement', anchors: { output: 'changed' }, priorAnchors: { input: 'changed' } }
    ])];
    const steps = replay(stages);
    const claimIndex = steps.findIndex(step => step.replayRelationIdentity?.stageIndex === 1 && step.replayRelationIdentity.relationIndex === 0);
    const rewriteIndex = steps.findIndex(step => step.replayRelationIdentity?.stageIndex === 1 && step.replayRelationIdentity.relationIndex === 1);
    assert.ok(claimIndex > 0);
    for (const id of ['first', 'second', 'pair']) {
      assert.ok(steps[claimIndex].replayVisibleNodeIds.includes(id), `${id} must exist at its independent relation`);
      assert.ok(steps.slice(0, claimIndex).some(step => step.replayKind === 'micro' && step.targetNodeId === id), `${id} must receive ordinary construction`);
    }
    const selections = steps.slice(0, claimIndex).filter(step => step.replayKind === 'micro' && step.operation === 'LexicalSelect');
    assert.ok(selections.some(step => step.targetNodeId.startsWith('first')));
    assert.ok(selections.some(step => step.targetNodeId.startsWith('second')));
    for (const step of steps.slice(0, rewriteIndex).filter(step => step.replayFrameIndex === 1)) {
      assert.equal(find(step.replayCanvasData, 'changed')?.word, 'before', 'independent construction must not apply the rewrite');
    }
    assert.equal(find(steps[rewriteIndex].replayCanvasData, 'changed')?.word, 'after');
  });

  test('independent construction can wrap existing syntax without undoing its relation-owned replacement', () => {
    const before = node('base', [leaf('before', 'before')]);
    const after = node('base', [leaf('after', 'after')]);
    const stages = [stage([before]), stage([node('clause', [leaf('aux', 'one'), after])], [
      { relation: 'Independent claim', anchors: { auxiliary: 'aux', clause: 'clause' } },
      { relation: 'Authored replacement', anchors: { output: 'after' }, priorAnchors: { input: 'before' } }
    ])];
    const steps = replay(stages);
    const claim = steps.find(step => step.replayRelationIdentity?.stageIndex === 1 && step.replayRelationIdentity.relationIndex === 0);
    const replacement = steps.find(step => step.replayRelationIdentity?.stageIndex === 1 && step.replayRelationIdentity.relationIndex === 1);
    assert.ok(claim.replayVisibleNodeIds.includes('aux'));
    assert.ok(claim.replayVisibleNodeIds.includes('clause'));
    assert.ok(find(claim.replayCanvasData, 'before'));
    assert.equal(find(claim.replayCanvasData, 'after'), undefined);
    assert.ok(find(replacement.replayCanvasData, 'after'));
    assert.equal(find(replacement.replayCanvasData, 'before'), undefined);
  });

  test('movement owns its new lower occurrence before a later contextual restatement', () => {
    const operator = { id: 'operator', label: 'NP', silent: true, lineageId: 'chain' };
    const verb = leaf('verb', 'read');
    const base = node('vp', [operator, verb]);
    const trace = { ...operator, id: 'trace' };
    const stages = [stage([base]), stage([node('cp', [operator, { ...base, children: [trace, verb] }])], [
      { relation: 'A-movement', anchors: { movedOperator: 'operator', trace: 'trace' }, priorAnchors: { sourceOccurrence: 'operator' } },
      { relation: 'Thematic preservation', anchors: { chainHead: 'operator', thematicPosition: 'trace', predicate: 'verb' }, priorAnchors: { originalArgument: 'operator' } }
    ])];
    const steps = replay(stages);
    const movement = steps.find(step => step.replayRelationIdentity?.stageIndex === 1 && step.replayRelationIdentity.relationIndex === 0);
    assert.ok(movement.replayVisibleNodeIds.includes('trace'));
    assert.ok(movement.replayVisibleNodeIds.includes('operator'));
    assert.equal(movement.movementDiagnostics?.some(message => message.includes('RELATION_TIMING_CONFLICT')) ?? false, false);
  });

  test('a contextual claim waits for the later movement that introduces its anchor, which is never revealed early', () => {
    const source = leaf('source', 'one', { label: 'NP', lineageId: 'chain' });
    const verb = leaf('verb', 'read');
    const base = node('vp', [source, verb]);
    const lower = { ...source, id: 'trace', silent: true };
    const landing = { ...source, id: 'landing' };
    const stages = [stage([base]), stage([node('cp', [landing, { ...base, children: [lower, verb] }])], [
      { relation: 'Contextual observation', anchors: { participant: 'landing' }, priorAnchors: { participant: 'source' } },
      { relation: 'A-movement', anchors: { raisedOccurrence: 'landing', lowerOccurrence: 'trace' }, priorAnchors: { sourceOccurrence: 'source' } }
    ])];
    const original = structuredClone(stages);
    const steps = replay(stages);
    const moments = steps.filter(step => step.replayFrameIndex === 1 && step.replayKind === 'relation');
    assert.deepEqual(moments.map(step => step.replayRelationIdentity.relationIndex), [1, 0], 'the movement plays first');
    const [movement, context] = moments;
    assert.equal(steps.indexOf(context), steps.indexOf(movement) + 1, 'the claim plays right after the movement');
    const before = steps[steps.indexOf(movement) - 1];
    assert.ok(before.replayVisibleNodeIds.includes('source'));
    for (const id of ['landing', 'trace']) {
      assert.ok(!before.replayVisibleNodeIds.includes(id), `${id} waits for the movement`);
      assert.ok(movement.replayVisibleNodeIds.includes(id));
      assert.ok(context.replayVisibleNodeIds.includes(id), `the claim's moment shows ${id}`);
    }
    assert.ok(!steps.some(step => step.movementDiagnostics?.some(message => message.includes('TIMING_CONFLICT'))));
    assert.deepEqual(stages, original, 'the authored relation order is not rewritten');
  });

  test('a retained transition witness does not withhold its newly constructed licensing context', () => {
    const first = node('firstClause', [leaf('firstPredicate', 'one'), leaf('deletedObject', 'two')]);
    const second = node('secondClause', [leaf('secondPredicate', 'after'), leaf('overtObject', 'two')]);
    const deleted = structuredClone(first);
    deleted.children[1].silent = true;
    const current = node('coordination', [deleted, node('tail', [leaf('conjunction', 'and'), second])]);
    const stages = [stage([first, second]), stage([current], [
      { relation: 'Parallel right-edge contexts', anchors: { coordination: 'coordination', first: 'deletedObject', second: 'overtObject' } },
      { relation: 'Backward suppression', anchors: { deletedDomain: 'deletedObject', licensingCoordination: 'coordination', identitySource: 'overtObject' }, priorAnchors: { domain: 'deletedObject' } }
    ])];
    const steps = replay(stages);
    const context = steps.find(step => step.operation === 'Parallel right-edge contexts');
    const deletion = steps.find(step => step.operation === 'Backward suppression');
    for (const id of ['coordination', 'tail', 'conjunction']) {
      assert.ok(context.replayVisibleNodeIds.includes(id), id);
      assert.ok(steps.some(step => step.replayFrameIndex === 1 && step.replayKind === 'micro' && step.targetNodeId === id), id);
    }
    assert.equal(find(context.replayCanvasData, 'deletedObject').silent, undefined);
    assert.equal(find(deletion.replayCanvasData, 'deletedObject').silent, true);
    assert.ok(!steps.some(step => step.movementDiagnostics?.some(message => message.includes('TIMING_CONFLICT'))));
  });

  test('joint realization does not take ownership of independently selected functional heads', () => {
    const source = node('predicate', [leaf('subject', 'one'), leaf('verb', 'two')]);
    const current = node('finiteClause', [node('negativePhrase', [source, leaf('negation', '-not')]), leaf('tense', '-past')]);
    const stages = [stage([source]), stage([current], [
      { relation: 'Finite agreement', anchors: { probe: 'tense', goal: 'subject' }, values: { number: 'singular' } },
      { relation: 'Joint realization', anchors: { verb: 'verb', negation: 'negation', tense: 'tense' }, priorAnchors: { uninflectedVerb: 'verb' }, values: { surface: 'after' } }
    ])];
    const steps = replay(stages);
    const agreement = steps.find(step => step.operation === 'Finite agreement');
    for (const id of ['tense', 'negation']) assert.ok(agreement.replayVisibleNodeIds.includes(id), id);
    assert.ok(!steps.some(step => step.movementDiagnostics?.some(message => message.includes('TIMING_CONFLICT'))));
  });

  test('a fully recovered agreement claim does not become a neutral merge from its prior witnesses', () => {
    const subject = leaf('subject', 'one', { label: 'DP' });
    const tense = { id: 'tense', label: 'T', silent: true, children: [] };
    const current = node('clause', [tense, { ...subject, label: 'DP[Case:NOM]' }]);
    const stages = [stage([subject, tense]), stage([current], [
      { relation: 'T-subject Agree and nominative valuation', anchors: { goal: 'subject', probe: 'tense' },
        priorAnchors: { goalBeforeValuation: 'subject', probeBeforeValuation: 'tense' }, values: { agreement: '3SG', case: 'NOM' } }
    ])];
    const steps = replay(stages);
    const agreement = steps.findIndex(step => step.operation === 'T-subject Agree and nominative valuation');
    const merge = steps.findIndex(step => step.replayKind === 'micro' && step.targetNodeId === 'clause');
    assert.ok(merge >= 0 && merge < agreement);
  });

  test('a new word on a retained head appears at its realization without an empty selection frame', () => {
    const source = leaf('stem', 'two', { label: 'V', lineageId: 'verb' });
    const inflection = { id: 'inflection', label: 'I', children: [] };
    const prior = node('clause', [source, inflection]);
    const current = node('clause', [
      { ...source, id: 'trace', word: undefined, silent: true },
      { id: 'complex', label: 'I', children: [{ ...source, id: 'raised' }, { ...inflection, word: '-ed' }] }
    ]);
    const stages = [stage([prior]), stage([current], [
      { relation: 'V-to-I head movement', anchors: { raisedHead: 'raised', sourceTrace: 'trace', landingHead: 'complex', host: 'inflection' }, priorAnchors: { sourceHead: 'stem', targetHead: 'inflection' } },
      { relation: 'Finite morphological realization', anchors: { inflection: 'inflection', stem: 'raised', complexHead: 'complex' }, priorAnchors: { inflection: 'inflection', stem: 'stem' }, values: { surfaceWord: 'after' } }
    ])];
    const steps = replay(stages);
    const movement = steps.find(step => step.operation === 'V-to-I head movement');
    const realization = steps.find(step => step.operation === 'Finite morphological realization');
    assert.ok(!movement.replayVisibleNodeIds.includes('inflection::__leaf'));
    assert.ok(realization.replayVisibleNodeIds.includes('inflection::__leaf'));
    assert.ok(!steps.some(step => step.replayKind === 'micro' && step.targetNodeId === 'inflection::__leaf'));
  });

  test('a fully recovered realization owns its word even without a neutral residual anchor', () => {
    const abstractHead = { id: 'raised', label: 'I', silent: true, children: [] };
    const stages = [stage([abstractHead]), stage([{ ...abstractHead, word: 'did', silent: false }], [
      { relation: 'do-support', anchors: { supportedHead: 'raised' }, priorAnchors: { abstractHead: 'raised' },
        values: { tense: 'past', exponent: 'did' } }
    ])];
    const steps = replay(stages);
    const realization = steps.find(step => step.operation === 'do-support');
    assert.ok(realization.replayVisibleNodeIds.includes('raised::__leaf'));
    assert.ok(!steps.some(step => step.replayKind === 'micro' && step.targetNodeId === 'raised::__leaf'));
  });

  test('a relation restating a phrase that only grew leaves that growth to ordinary construction', () => {
    const restated = node('restated', [node('innerBar', [leaf('inner', 'two')])]);
    const clause = node('clause', [leaf('modifier', 'after')]);
    const grown = node('restated', [node('adjunction', [node('innerBar', [leaf('inner', 'two')]), clause])]);
    const head = leaf('head', 'one');
    const stages = [stage([node('nominal', [head, restated]), clause]), stage([node('nominal', [head, grown])], [
      { relation: 'Restricted modifier restatement', anchors: { modifier: 'restated', head: 'head' }, priorAnchors: { modifier: 'restated', head: 'head' } }
    ])];
    const steps = replay(stages);
    const shape = value => value && { id: value.id, children: (value.children || []).map(shape) };
    const moment = steps.findIndex(step => step.replayRelationIdentity?.stageIndex === 1 && step.replayRelationIdentity.relationIndex === 0);
    const merge = steps.findIndex(step => step.replayKind === 'micro' && step.targetNodeId === 'adjunction');
    assert.ok(merge >= 0 && merge < moment, 'the adjunction is an ordinary merge before the relation');
    assert.deepEqual(shape(steps[moment].replayCanvasData), shape(steps[moment - 1].replayCanvasData), 'the relation moment changes no structure');
  });
});

const fixture = JSON.parse(readFileSync(new URL('../fixtures/replay-regressions/merged-material-construction.json', import.meta.url), 'utf8'));
const compile = record => prepareReplay({ ...structuredClone(record), includePlayback: true });
const play = index => compile(fixture.cases[index]);
const moment = (steps, stageIndex, relationIndex) => {
  const index = steps.findIndex(step => step.replayKind === 'relation' && step.replayRelationIdentity?.stageIndex === stageIndex
    && step.replayRelationIdentity.relationIndex === relationIndex);
  assert.ok(index >= 0, `relation ${stageIndex}:${relationIndex} has a moment`);
  return index;
};
const firstShown = (steps, id) => steps.findIndex(step => frameStructure(step).displayed.has(id));
const describeStep = (steps, index) => `frame ${index + 1} (${steps[index]?.replayKind} ${steps[index]?.operation} ${steps[index]?.targetNodeId})`;
/** A node first appears at the construction step that builds it. */
const assertBuiltByOwnStep = (steps, id, operation) => {
  const index = firstShown(steps, id), step = steps[index];
  assert.equal(step?.replayKind, 'micro', `${id} first appears at ${describeStep(steps, index)}`);
  assert.ok([id, `${id}::__leaf`].includes(step.targetNodeId), `${id} first appears at ${describeStep(steps, index)}`);
  if (operation) assert.equal(step.operation, operation, `${id} first appears at ${describeStep(steps, index)}`);
};
/** A claim's moment shows the same syntax as the step before it. */
const assertMomentAddsNothing = (steps, at) => {
  const before = frameStructure(steps[at - 1]), after = frameStructure(steps[at]);
  assert.deepEqual([...after.displayed].filter(id => !before.displayed.has(id)), [], `${describeStep(steps, at)} adds no syntax`);
  assert.deepEqual([...after.displayed].filter(id => before.displayed.has(id) && before.parent.get(id) !== after.parent.get(id)), [],
    `${describeStep(steps, at)} attaches nothing`);
};
const emptySteps = (replay, record, stageIndex) => checkStepSemantics(replay, record)
  .filter(found => found.subtype === 'empty-step' && replay.playbackSteps[found.frame - 1].replayFrameIndex === stageIndex)
  .map(found => `frame ${found.frame}: ${found.detail}`);

test('an occurrence shared across conjuncts is selected and merged in its own conjunct, not at the identity claim', () => {
  const record = fixture.cases[0], replay = play(0), steps = replay.playbackSteps;
  for (const [stageIndex, copy, phrase] of [[1, 'whatSellObject', 'sellVP'], [4, 'didSell', 'sellTProjection']]) {
    assertBuiltByOwnStep(steps, copy);
    assertBuiltByOwnStep(steps, phrase, 'ExternalMerge');
    const at = moment(steps, stageIndex, 0);
    assert.ok(firstShown(steps, phrase) < at, `${phrase} is merged before the identity claim names its occurrence`);
    assertMomentAddsNothing(steps, at);
    assert.deepEqual(emptySteps(replay, record, stageIndex), [], `stage ${stageIndex + 1} has no empty construction step`);
  }
});

test('an occurrence shared across conjuncts stays with construction when the stage also joins the conjuncts beneath one root', () => {
  const record = fixture.cases[2], replay = play(2), steps = replay.playbackSteps;
  assertBuiltByOwnStep(steps, 'whatSellObject');
  for (const phrase of ['sellVP', 'vpCoordinationLower', 'vpCoordination']) assertBuiltByOwnStep(steps, phrase, 'ExternalMerge');
  const at = moment(steps, 1, 0);
  assert.ok(firstShown(steps, 'vpCoordination') < at, 'the coordination is merged before the identity claim names its occurrences');
  assertMomentAddsNothing(steps, at);
  assert.deepEqual(emptySteps(replay, record, 1), [], 'stage 2 has no empty construction step');
});

test('a phrase whose boundary a realization claim describes is merged by its own step before both claims', () => {
  const record = fixture.cases[1], replay = play(1), steps = replay.playbackSteps;
  assertBuiltByOwnStep(steps, 'song-dp', 'ExternalMerge');
  const restriction = moment(steps, 1, 0), realization = moment(steps, 1, 1);
  assert.ok(firstShown(steps, 'song-dp') < restriction, 'the restriction claim finds its result built');
  [restriction, realization].forEach(at => assertMomentAddsNothing(steps, at));
  assert.deepEqual(steps.filter(step => step.replayFrameIndex === 1).flatMap(step => step.movementDiagnostics ?? []), [],
    'no claim waits for structure another claim was building');
  assert.deepEqual(emptySteps(replay, record, 1), []);
});

/* Synthetic end-to-end controls. */

const leaf = (id, label, extra = {}) => ({ id, label, children: [], ...extra });
const branch = (id, label, ...children) => ({ id, label, children });
const words = forest => forest.flatMap(node => node.children?.length ? words(node.children) : node.word && !node.silent ? [node.word] : []);
const twoStages = (before, after, relations) => ({ sentence: words(after).join(' '), derivationStages: [
  { statement: 'Preceding state', stageRecord: 'The earlier material is built.', relations: [], workspaceForest: before },
  { statement: 'Completed state', stageRecord: 'The stage is complete.', relations, workspaceForest: after }] });
const firstStepOf = (steps, id) => {
  const index = firstShown(steps, id);
  return steps[index].replayKind === 'relation' ? `relation ${steps[index].replayRelationIdentity.relationIndex}` : `${steps[index].operation} ${steps[index].targetNodeId}`;
};

test('a repeat of an occurrence\'s material is its claim\'s copy only inside the syntactic object that holds the occurrence', () => {
  const object = () => leaf('old', 'D', { word: 'it', lineageId: 'shared' });
  const verb = id => leaf(id, 'V', { word: id });
  const claim = [{ relation: 'shared occurrence', anchors: { first: 'old', second: 'new' } }];
  const apart = compile(twoStages([object(), verb('buy'), verb('sell')], [branch('buyVP', 'VP', verb('buy'), object()),
    branch('sellVP', 'VP', verb('sell'), leaf('new', 'D', { word: 'it', lineageId: 'shared' }))], claim)).playbackSteps;
  assert.deepEqual(['new::__leaf', 'new', 'sellVP'].map(id => firstStepOf(apart, id)),
    ['LexicalSelect new', 'LexicalSelect new', 'ExternalMerge sellVP'], 'it is selected with its D, then merged with sell');
  assertMomentAddsNothing(apart, moment(apart, 1, 0));
  // Joining the conjuncts gives the repeat its occurrence's root, but it was
  // still merged with sell, not beside an object that holds the occurrence.
  const joined = compile(twoStages([object(), verb('buy'), verb('sell')], [branch('both', '&P', branch('buyVP', 'VP', verb('buy'), object()),
    branch('sellVP', 'VP', verb('sell'), leaf('new', 'D', { word: 'it', lineageId: 'shared' })))], claim)).playbackSteps;
  assert.deepEqual(['new::__leaf', 'new', 'sellVP', 'both'].map(id => firstStepOf(joined, id)),
    ['LexicalSelect new', 'LexicalSelect new', 'ExternalMerge sellVP', 'ExternalMerge both']);
  assertMomentAddsNothing(joined, moment(joined, 1, 0));
  const remerged = twoStages([branch('vp', 'VP', verb('buy'), object())], [branch('top', 'XP',
    leaf('new', 'D', { word: 'it', lineageId: 'shared' }), branch('vp', 'VP', verb('buy'), object()))], claim);
  const inside = compile(remerged);
  assert.deepEqual(['new', 'top'].map(id => firstStepOf(inside.playbackSteps, id)), ['relation 0', 'relation 0'],
    'a copy re-merged inside its occurrence\'s object stays the claim\'s, with the parent that attaches it');
  assert.deepEqual(checkRelationConstruction(inside, remerged), [], 'that re-merge is displacement');
});

test('a claim whose prior anchors are only merged leaves their phrase to construction, and one that changes them keeps it', () => {
  const pieces = () => [leaf('det', 'D', { word: 'that' }), leaf('noun', 'N', { word: 'song' })];
  const claim = [{ relation: 'boundary realization', anchors: { first: 'det', second: 'noun', domain: 'dp' }, priorAnchors: { first: 'det', second: 'noun' } }];
  const merged = compile(twoStages(pieces(), [branch('dp', 'DP', ...pieces())], claim)).playbackSteps;
  assert.equal(firstStepOf(merged, 'dp'), 'ExternalMerge dp');
  assertMomentAddsNothing(merged, moment(merged, 1, 0));
  const [det, noun] = pieces();
  const changed = compile(twoStages([branch('np', 'NP', det, noun)], [branch('dp', 'DP', structuredClone(det), structuredClone(noun))],
    claim)).playbackSteps;
  assert.equal(firstStepOf(changed, 'dp'), 'relation 0', 'inputs that leave their parent are the claim\'s rewrite');
});
