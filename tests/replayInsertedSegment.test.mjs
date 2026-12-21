import assert from 'node:assert/strict';
import fs, { readFileSync } from 'node:fs';
import test, { describe } from 'node:test';
import { prepareReplay } from '../replay/prepareReplay.ts';
import {
  checkContinuedOccurrences,
  checkWholeParent,
  frameStructure,
  checkMovementLandingParent
} from './helpers/replayInvariants.mjs';
import * as d3 from 'd3';
import { applyVizIds, getNodeId } from '../replay/displayIdentity.ts';
import { layoutSyntaxTree } from '../replay/treeLayout.ts';
import { stageTreeLayoutSize, buildStageLayoutGroups } from '../replay/stageCamera.ts';
import { buildStageCoordinateReservations } from '../replay/stageCoordinates.ts';

/* A stage can keep a phrase's id on a new node above it and give the phrase
 * itself a new id: the new node takes over the phrase's daughters and gains a
 * new sister. The phrase under its new id is the same occurrence, already
 * built; the node above it is new and appears at the merge that creates it.
 * Replay used to build the phrase again under its new id while the kept id
 * stood over it alone, a unary parent that no stage authors. */

const fixture = JSON.parse(readFileSync(new URL('../fixtures/replay-regressions/inserted-adjunction-segment.json', import.meta.url), 'utf8'));

const stageSteps = (steps, stage) => steps.map((step, index) => ({ step, index })).filter(({ step }) => step.replayFrameIndex === stage);
const shownAs = (structure, authored) => [...structure.displayed].filter(id => id === authored
  || structure.nodes.get(id).data.aliasIds?.includes(authored));

function assertRaisedContinuation(record, { stage, kept, continuation, sister }) {
  const replay = prepareReplay({ ...structuredClone(record), includePlayback: true }), steps = replay.playbackSteps;
  const own = stageSteps(steps, stage), previous = frameStructure(steps[own[0].index - 1]);
  assert.deepEqual(checkWholeParent(replay), []);
  assert.deepEqual(checkContinuedOccurrences(replay, record), []);
  assert.deepEqual(shownAs(previous, kept), [continuation], `the preceding ${kept} is painted as ${continuation}`);
  assert.deepEqual(shownAs(frameStructure(own[0].step), continuation), [continuation]);
  assert.equal(own.find(({ step }) => step.replayKind === 'micro' && step.targetNodeId === continuation), undefined,
    `${continuation} is not built again`);
  const merge = own.findIndex(({ step }) => frameStructure(step).displayed.has(kept));
  assert(merge > 0, `${kept} is new in its stage`);
  assert.equal(own[merge].step.replayKind, 'micro');
  assert.equal(own[merge].step.targetNodeId, kept, `${kept} appears at its own merge`);
  const merged = frameStructure(own[merge].step);
  assert.deepEqual([...merged.children.get(kept)].sort(), [continuation, sister].sort());
  for (const { step } of own.slice(0, merge)) assert.equal(frameStructure(step).parent.get(continuation), null);
}

test('an adjoined relative clause: the DP built in stage 1 stays, and the higher DP segment appears at its merge', () => {
  assertRaisedContinuation(fixture, { stage: 1, kept: 'hdp', continuation: 'hcore', sister: 'rcp' });
});

const leaf = (id, label, word, extra = {}) => ({ id, label, children: [], ...(word ? { word } : { silent: true }), ...extra });
const node = (id, label, ...children) => ({ id, label, children });
const nominal = () => node('pr', 'D', leaf('md', 'D', 'the'), leaf('mn', 'N', 'manager'));
// The shape of GPT-6.1 Sol's it-cleft (sol-120 batch, n4-07-en-cleft-relative,
// reading 2, stage 7): the copula raises to T, and the expletive merges with
// the T projection, whose id moves to the new projection above it.
const cleft = {
  sentence: 'It was the manager.',
  derivationStages: [
    {
      statement: 'Build the copular clause.',
      stageRecord: 'Past T selects the copula and its nominal.',
      relations: [],
      workspaceForest: [node('mt', 'T', leaf('mh', 'T[past]'),
        node('vc', 'V', leaf('was0', 'V[copula, past]', 'was', { lineageId: 'copula' }), nominal()))]
    },
    {
      statement: 'Raise the copula and merge the expletive.',
      stageRecord: 'The copula sits in T and the expletive is its subject.',
      relations: [{ relation: 'head_movement', anchors: { source: 'was0', landing: 'wasH', target: 'mh' } }],
      workspaceForest: [node('mc', 'C', leaf('mdecl', 'C[declarative]'),
        node('mt', 'T', leaf('it', 'D[expletive]', 'It'),
          node('mtm', 'T', node('mcomplex', 'T', leaf('wasH', 'V[copula, past]', 'was', { lineageId: 'copula' }), leaf('mh', 'T[past]')),
            node('vc', 'V', leaf('was0', 'V[trace]', null, { lineageId: 'copula' }), nominal()))))]
    }
  ]
};

test('a raised copula and a new expletive subject: T stays built, and the T above it appears with the expletive', () => {
  assertRaisedContinuation(cleft, { stage: 1, kept: 'mt', continuation: 'mtm', sister: 'it' });
  const steps = prepareReplay({ ...structuredClone(cleft), includePlayback: true }).playbackSteps;
  const movement = stageSteps(steps, 1).find(({ step }) => step.replayKind === 'relation');
  assert.equal(movement.step.operation, 'head_movement');
  assert.deepEqual(frameStructure(movement.step).children.get('mtm'), ['mcomplex', 'vc'], 'the head moves inside the continuing T');
});

// A phrase that moves and then has its id raised onto a new adjunction segment:
// the movement's trajectory names the landing, whose earlier frames keep that
// exact id, so the stage cannot continue it under the inner id. It keeps its
// painted identity rather than disappearing behind the new daughter.
const moved = id => ({ ...node(id, 'D', leaf('d', 'D', 'the'), leaf('n', 'N', 'cat')), lineageId: 'cat' });
const lowerClause = () => node('vp', 'V', { ...leaf('sub', 'D[trace]'), lineageId: 'cat' }, leaf('v', 'V', 'slept'));
const moveThenAdjoin = {
  sentence: 'The cat that purred slept.',
  derivationStages: [
    { statement: 'Build the verb phrase.', stageRecord: 'The cat is the subject of slept.', relations: [],
      workspaceForest: [node('vp', 'V', moved('sub'), leaf('v', 'V', 'slept'))] },
    { statement: 'Raise the subject.', stageRecord: 'The subject moves to Spec,TP.',
      relations: [{ relation: 'internal_merge', anchors: { source: 'sub', landing: 'p' } }],
      workspaceForest: [node('tp', 'T', moved('p'), node('tb', 'T', leaf('t', 'T[past]'), lowerClause()))] },
    { statement: 'Adjoin the relative clause.', stageRecord: 'The relative clause modifies the raised subject.', relations: [],
      workspaceForest: [node('tp', 'T', { ...node('p', 'D', { ...moved('w'), lineageId: undefined },
        node('cp', 'C', leaf('c', 'C', 'that'), leaf('pv', 'V', 'purred'))), lineageId: 'cat' },
      node('tb', 'T', leaf('t', 'T[past]'), lowerClause()))] }
  ]
};

test('a moved phrase whose id a later adjunction raises keeps its painted identity', async () => {
  const { checkStepSemantics } = await import('./helpers/replayStepInvariants.mjs');
  const replay = prepareReplay({ ...structuredClone(moveThenAdjoin), includePlayback: true }), steps = replay.playbackSteps;
  assert.deepEqual(checkContinuedOccurrences(replay, moveThenAdjoin), []);
  assert.deepEqual(checkStepSemantics(replay, moveThenAdjoin).filter(found => found.subtype === 'authored-removal'), []);
  const from = stageSteps(steps, 1).at(-1).index;
  for (const { index } of stageSteps(steps, 2)) assert(frameStructure(steps[index]).displayed.has('p'), `p stays painted at step ${index + 1}`);
  assert(frameStructure(steps[from]).displayed.has('p'));
});

describe('Inserting a parent at the landing', () => {
  const find = (node, id) => node.id === id ? node : node.children?.map(child => find(child, id)).find(Boolean);
  const childrenAt = (step, id) => find(step.replayCanvasData, id)?.children?.map(child => child.id) || [];
  const leaf = (id, word = id) => ({ id, label: 'N', word });
  const node = (id, children, label = 'NP') => ({ id, label, children });
  const stage = (workspaceForest, relations = []) => ({
    statement: 'The current syntax is established.', stageRecord: 'The authored witnesses establish the local change.',
    workspaceForest, relations
  });
  const localChange = { relation: 'Local repositioning', anchors: { result: 'landing', residue: 'trace' }, priorAnchors: { source: 'source' } };
  const compile = input => {
    const original = structuredClone(input);
    const p = prepareReplay({ sentence: 'before one two after', ...input, includePlayback: true });
    assert.deepEqual(input, original, 'Replay must preserve the authored records');
    return p;
  };
  const relationMoment = (p, index = 0) => p.playbackSteps.find(s => s.replayRelationIdentity?.stageIndex === 1 && s.replayRelationIdentity.relationIndex === index);
  const synthetic = ({ siblings = [leaf('one')], unrelated = false, pending = false } = {}) => {
    const source = node('source', [leaf('adv', 'before')], 'AdvP');
    const head = leaf('head');
    const oldHost = node('host', [...siblings, head], 'V′');
    const landing = node('landing', [leaf('adv', 'before')], 'AdvP');
    const trace = { id: 'trace', label: 'AdvP', silent: true };
    const afterSiblings = pending === true ? siblings.map(child => child.id === 'two' ? { ...child, word: 'changed' } : child) : siblings;
    const afterHost = node('host', [node('wrapper', [...afterSiblings, landing]), head], 'V′');
    const detached = node('detached', [leaf('unrelated')]);
    if (unrelated) afterHost.children[0].children.splice(1, 0, detached);
    const relations = [localChange, ...(pending ? [{ relation: 'Later lexical update', anchors: { output: 'two' }, priorAnchors: { input: 'two' } }] : [])];
    return compile({ derivationStages: [
      stage([node('root', [source, oldHost], 'VP'), ...(unrelated ? [detached] : [])]),
      stage([node('root', [trace, afterHost], 'VP')], relations)
    ] });
  };

  const saved = JSON.parse(fs.readFileSync(new URL('../fixtures/replay-regressions/astra-turkish-relative-2.json', import.meta.url)));
  test('Astra Turkish analysis 2: the object is already inside the landing parent in frame 41', () => {
    const p = compile(saved), steps = p.playbackSteps;
    assert.equal(steps.length, 42);
    const before = steps[39], movement = steps[40], final = steps[41];
    assert.equal(movement.operation, 'local temporal-adjunct repositioning');
    assert.equal(movement.replayKind, 'relation');
    assert.equal(final.operation, 'StageRecord');
    assert.deepEqual(childrenAt(before, 'b_matrix_vbar'), ['b_student', 'b_read']);
    assert.equal(before.replayVisibleNodeIds.includes('b_object_domain'), false);
    for (const step of [movement, final]) {
      assert.deepEqual(childrenAt(step, 'b_matrix_vbar'), ['b_object_domain', 'b_read']);
      assert.deepEqual(childrenAt(step, 'b_object_domain'), ['b_student', 'b_yesterday_low']);
      for (const id of ['b_student', 'b_yesterday_low', 'b_yesterday_trace']) assert(step.replayVisibleNodeIds.includes(id));
    }
    const groups = buildStageLayoutGroups(steps, p.replayDerivationFrames);
    const positions = step => {
      const tree = d3.hierarchy(step.replayCanvasData); applyVizIds(tree);
      const size = stageTreeLayoutSize(steps, step.replayFrameIndex, 1596, 1016, groups);
      layoutSyntaxTree(tree, size, 'ltr',
        buildStageCoordinateReservations(steps, step.replayFrameIndex, size).get(step.replayCanvasData),
        new Set(step.replayVisibleNodeIds));
      return tree.descendants().map(n => ({ id: getNodeId(n), x: n.x, y: n.y }));
    };
    assert.deepEqual(positions(movement), positions(final), 'the Stage Record must not finish an incomplete relation topology');
  });

  test('an inserted landing parent takes over several consecutive retained children at once', () => {
    const p = synthetic({ siblings: [leaf('one'), leaf('two')] });
    const moment = relationMoment(p);
    assert.deepEqual(childrenAt(moment, 'host'), ['wrapper', 'head']);
    assert.deepEqual(childrenAt(moment, 'wrapper'), ['one', 'two', 'landing']);
  });

  test('an inserted landing parent does not pull in an unrelated detached workspace', () => {
    const moment = relationMoment(synthetic({ unrelated: true }));
    assert.deepEqual(childrenAt(moment, 'host'), ['wrapper', 'head']);
    assert.deepEqual(childrenAt(moment, 'wrapper'), ['one', 'landing']);
    assert.ok(find(moment.replayCanvasData, 'detached'));
  });

  // The new parent's moment attaches every sibling in the slot it takes over, so
  // no branch spans the row it adds; a later claim keeps the sibling's material.
  test('a later relation retains ownership of its changed sibling\'s word, not of its attachment', () => {
    const p = synthetic({ siblings: [leaf('one'), leaf('two')], pending: true });
    const first = relationMoment(p), second = relationMoment(p, 1);
    assert.deepEqual(childrenAt(first, 'wrapper'), ['one', 'two', 'landing']);
    assert.deepEqual(childrenAt(first, 'host'), ['wrapper', 'head']);
    assert.equal(find(first.replayCanvasData, 'two').word, 'two');
    assert.deepEqual(childrenAt(second, 'wrapper'), ['one', 'two', 'landing']);
    assert.equal(find(second.replayCanvasData, 'two').word, 'changed');
  });

  test('a sibling whose word a later relation keeps attaches at the new parent\'s moment', () => {
    const p = synthetic({ siblings: [leaf('one'), leaf('two')], pending: 'unchanged' });
    const first = relationMoment(p), second = relationMoment(p, 1);
    assert.deepEqual(childrenAt(first, 'wrapper'), ['one', 'two', 'landing']);
    assert.deepEqual(childrenAt(first, 'host'), ['wrapper', 'head']);
    assert.deepEqual(childrenAt(second, 'wrapper'), ['one', 'two', 'landing']);
    assert.equal(find(second.replayCanvasData, 'two').word, 'two');
  });

  test('an inserted parent cannot silently reverse existing siblings as part of another output', () => {
    const one = leaf('one'), two = leaf('two'), head = leaf('head');
    const source = node('source', [leaf('adv')]);
    const p = compile({ derivationStages: [
      stage([node('root', [source, node('host', [one, two, head])])]),
      stage([node('root', [{ id: 'trace', label: 'AdvP', silent: true },
        node('host', [node('wrapper', [two, one, node('landing', [leaf('adv')])]), head])])], [localChange])
    ] });
    const moment = relationMoment(p);
    assert.deepEqual(childrenAt(moment, 'wrapper'), ['landing']);
    assert.deepEqual(childrenAt(moment, 'host'), ['wrapper', 'one', 'two', 'head']);
  });

  test('an inserted parent does not reveal unrelated new syntax before its own step', () => {
    const one = leaf('one'), head = leaf('head'), fresh = leaf('fresh');
    const source = node('source', [leaf('adv')]);
    const p = compile({ derivationStages: [
      stage([node('root', [source, node('host', [one, head])])]),
      stage([node('root', [{ id: 'trace', label: 'AdvP', silent: true },
        node('host', [node('wrapper', [one, node('landing', [leaf('adv')])]), head, fresh])])], [localChange])
    ] });
    const moment = relationMoment(p);
    assert.deepEqual(childrenAt(moment, 'wrapper'), ['one', 'landing']);
    // The unrelated node is ordinary construction: its own steps build it, and
    // the merge into its retained parent attaches it, not the relation moment.
    const steps = p.playbackSteps, first = steps.findIndex(step => step.replayVisibleNodeIds.includes('fresh'));
    assert.equal(steps[first].replayKind, 'micro');
    assert.equal(steps[first].replayFrameIndex, 1);
    assert.ok(['fresh', 'fresh::__leaf'].includes(steps[first].targetNodeId), `fresh first appears at ${steps[first].operation} ${steps[first].targetNodeId}`);
    assert.equal(childrenAt(moment, 'host').includes('fresh') && moment.replayVisibleNodeIds.includes('host'), false, 'the moment does not attach it');
    assert.ok(steps.some(step => step.replayKind === 'micro' && step.targetNodeId === 'host' && childrenAt(step, 'host').includes('fresh')));
    assert.equal(steps.at(-1).replayVisibleNodeIds.includes('fresh'), true);
  });

  // The landing's parent keeps its earlier id and the new parent below it, which
  // only attaches the landing above that parent's earlier daughters, gets the new
  // id. Another change of the stage can hold an earlier daughter inside a new node
  // in its own slot; the new parent is still the movement's.
  const keptHost = JSON.parse(fs.readFileSync(new URL('../fixtures/replay-regressions/inserted-landing-parent-below-kept-host.json', import.meta.url)));
  test('Sol French analysis 1: the subject movement introduces T′ below the kept TP, with no construction step for it', () => {
    const p = compile(keptHost), stage = p.playbackSteps.filter(step => step.replayFrameIndex === 1);
    assert.deepEqual(stage.map(step => step.replayKind === 'relation' ? step.operation : `${step.replayKind} ${step.operation}`),
      ['clitic-movement', 'subject-movement', 'macro StageRecord']);
    const [clitic, subject] = stage.map(frameStructure);
    assert.deepEqual(clitic.children.get('tp'), ['cliticHead', 'voiceProj'], 'the clitic complex takes finite T\'s place under TP');
    assert.equal(clitic.displayed.has('tinner') || clitic.displayed.has('marieHigh'), false);
    assert.notEqual(clitic.nodes.get('marieLow').data.silent, true, 'the source keeps its pronunciation until its movement');
    assert.deepEqual(subject.children.get('tp'), ['marieHigh', 'tinner']);
    assert.deepEqual(subject.children.get('tinner'), ['cliticHead', 'voiceProj']);
    assert.equal(subject.nodes.get('marieLow').data.silent, true);
    const trajectory = step => (step.replayRelationLinks ?? []).some(link => link.authoredRelationKey === '1:1' && link.movementTransition);
    assert.deepEqual(stage.map(trajectory), [false, true, true]);
    assert.deepEqual(checkMovementLandingParent(p, keptHost), []);
  });

  test('the subject movement authored first waits for the clitic complex its new T′ holds', () => {
    const record = structuredClone(keptHost);
    record.derivationStages[1].relations.reverse();
    const p = compile(record), stage = p.playbackSteps.filter(step => step.replayFrameIndex === 1);
    assert.deepEqual(stage.map(step => step.operation), ['clitic-movement', 'subject-movement', 'StageRecord']);
    assert.deepEqual(frameStructure(stage[0]).children.get('tp'), ['cliticHead', 'voiceProj']);
    assert.deepEqual(frameStructure(stage[1]).children.get('tinner'), ['cliticHead', 'voiceProj']);
    assert.deepEqual(stage.flatMap(step => step.movementDiagnostics ?? []).filter(text => text.startsWith('RELATION_TIMING_CONFLICT')), []);
    assert.deepEqual(checkMovementLandingParent(p, record), []);
  });

  test('an ordinary adjunction in an earlier daughter\'s slot leaves the inserted landing parent to the movement', () => {
    const word = (id, label, extra = {}) => ({ id, label, word: id, ...extra });
    const record = { sentence: 'sa ho ad zu', derivationStages: [
      stage([node('p', [word('ho', 'X0'), node('c', [word('sa', 'Y', { lineageId: 'S' }), word('zu', 'Z0')], 'Z')], 'X')]),
      stage([node('p', [word('sa2', 'Y', { lineageId: 'S', word: 'sa' }), node('w', [word('ho', 'X0'),
        node('a', [word('ad', 'Adv'), node('c', [word('sa', 'Y', { lineageId: 'S', silent: true }), word('zu', 'Z0')], 'Z')], 'Z')], 'X')], 'X')],
      [{ relation: 'movement', anchors: { higherOccurrence: 'sa2', lowerOccurrence: 'sa' }, priorAnchors: { source: 'sa' } }])
    ] };
    const p = compile(record), steps = p.playbackSteps, moment = steps.findIndex(step => step.replayKind === 'relation');
    assert.equal(steps.some(step => step.replayKind === 'micro' && step.targetNodeId === 'w'), false, 'no construction step builds w');
    assert.deepEqual(frameStructure(steps[moment - 1]).children.get('p'), ['ho', 'a'], 'the adjunction merges in place under p');
    assert.deepEqual(frameStructure(steps[moment]).children.get('p'), ['sa2', 'w']);
    assert.deepEqual(frameStructure(steps[moment]).children.get('w'), ['ho', 'a']);
    assert.deepEqual(checkMovementLandingParent(p, record), []);
  });
});

describe('Attaching adjuncts', () => {
  const saved = JSON.parse(fs.readFileSync(new URL('../fixtures/replay-regressions/adjunct-attachment-continuity.json', import.meta.url)));
  const node = (id, label, children = [], extra = {}) => ({ id, label, children, ...extra });
  const stage = (workspaceForest, relations = []) => ({
    statement: 'Extend the clause with an adjunct.',
    stageRecord: 'The existing predicate is retained while the adjunct is built and externally merged.',
    relations, workspaceForest
  });
  const reduced = () => {
    const subject = node('subject', 'NP', [], { word: 'Felix' });
    const predicate = node('predicate', "I'", [node('tense', 'I', [], { word: 'did' }), node('verbPhrase', 'VP')]);
    const adjunct = node('adjunct', 'AdvP', [node('adverb', 'Adv', [], { word: 'too' })]);
    return { sentence: 'Felix did too', derivationStages: [
      stage([node('clause', 'IP', [subject, predicate])]),
      stage([node('clause', 'IP', [subject, node('outerPredicate', "I'", [predicate, adjunct])])])
    ] };
  };
  const find = (root, id) => root.id === id ? root : root.children?.map(child => find(child, id)).find(Boolean);
  const children = (step, id) => (find(step.replayCanvasData, id)?.children ?? []).map(child => child.id);
  const visibleEdges = step => {
    const visible = new Set(step.replayVisibleNodeIds), edges = [];
    const visit = current => {
      for (const child of current.children ?? []) {
        if (visible.has(current.id) && visible.has(child.id)) edges.push(`${current.id}->${child.id}`);
        visit(child);
      }
    };
    visit(step.replayCanvasData);
    return edges;
  };

  for (const [name, make, stageIndex, parent, oldChild, wrapper, adjunct] of [
    ['reduced wrapper-only attachment', reduced, 1, 'clause', 'predicate', 'outerPredicate', 'adjunct'],
    ['review #8 ellipsis', () => structuredClone(saved), 4, 'ipB', 'ibarB', 'ibarBOuter', 'advpToo']
  ]) test(`${name}: existing branches remain until the new wrapper's single merge`, () => {
    const record = make(), original = structuredClone(record);
    const { playbackSteps } = prepareReplay({ ...record, includePlayback: true });
    const steps = playbackSteps.filter(step => step.replayFrameIndex === stageIndex);
    const mergeIndex = steps.findIndex(step => step.replayKind === 'micro' && step.targetNodeId === wrapper);
    assert(mergeIndex > 0);
    const priorStage = playbackSteps.findLast(step => step.replayFrameIndex === stageIndex - 1);
    const priorEdges = visibleEdges(priorStage);
    for (const step of steps.slice(0, mergeIndex)) {
      assert(children(step, parent).includes(oldChild), `${step.targetNodeId}: the prior predicate remains attached`);
      assert(!step.replayVisibleNodeIds.includes(wrapper), 'the future wrapper remains hidden');
      const edges = visibleEdges(step);
      for (const edge of priorEdges) assert(edges.includes(edge), `existing branch ${edge} was removed before merge`);
    }
    const merge = steps[mergeIndex];
    assert.equal(merge.operation, 'ExternalMerge');
    assert.deepEqual(merge.sourceNodeIds, [oldChild, adjunct]);
    assert(children(merge, parent).includes(wrapper));
    assert.deepEqual(children(merge, wrapper), [oldChild, adjunct]);
    assert.equal(steps.filter(step => step.replayKind === 'micro' && step.targetNodeId === wrapper).length, 1);
    assert(!steps.some(step => step.replayKind === 'micro' && step.targetNodeId === parent), 'the already-built IP is not rebuilt');
    assert.deepEqual(record, original, 'the saved authored analysis is unchanged');
    if (name === 'review #8 ellipsis') {
      assert.equal(playbackSteps.length, 52, 'no extra construction moment is introduced');
      assert.equal(playbackSteps.indexOf(merge) + 1, 47);
      assert.deepEqual(steps.slice(0, mergeIndex).map(step => playbackSteps.indexOf(step) + 1), [44, 45, 46]);
    }
  });

  // A replaced node stays until its replacement swaps in at the replacement's own step.
  test('a sibling replacement swaps in at its own step, and the replaced branch never stands beside it', () => {
    const retained = node('retained', 'N', [], { word: 'word' });
    const gone = node('gone', 'Adj', [], { word: 'old' });
    const replacement = node('replacement', 'AP', [node('new', 'Adj', [], { word: 'new' })]);
    const record = { sentence: 'new word', derivationStages: [
      stage([node('parent', 'NP', [gone, retained])]),
      stage([node('parent', 'NP', [replacement, retained])])
    ] };
    const { playbackSteps } = prepareReplay({ ...record, includePlayback: true });
    const steps = playbackSteps.filter(step => step.replayFrameIndex === 1);
    const own = steps.findLastIndex(step => step.replayKind === 'micro' && step.targetNodeId === 'replacement');
    const shownChildren = step => children(step, 'parent').filter(id => step.replayVisibleNodeIds.includes(id));
    assert(own >= 0, 'the replacement has its own construction step');
    steps.slice(0, own).forEach(step => assert.deepEqual(shownChildren(step), ['gone', 'retained'], `${step.targetNodeId}: the replaced branch stays`));
    steps.slice(own).forEach(step => assert.deepEqual(shownChildren(step), ['replacement', 'retained'], `${step.targetNodeId}: the replacement has swapped in`));
    for (const step of steps) assert(!(step.replayVisibleNodeIds.includes('gone') && step.replayVisibleNodeIds.includes('replacement')),
      `${step.targetNodeId}: the replaced branch and its replacement are never shown together`);
  });

  for (const numberOfChildren of [1, 2]) test(`nested wrappers preserve ${numberOfChildren} earlier child attachments as each parent is built`, () => {
    const oldChildren = Array.from({ length: numberOfChildren }, (_, index) => node(`child${index}`, 'XP'));
    const untouched = node('untouched', 'XP');
    const inner = node('inner', 'XP', [...oldChildren, node('innerAdjunct', 'Adv')]);
    const outer = node('outer', 'XP', [inner, node('outerAdjunct', 'Adv')]);
    const record = { sentence: '', derivationStages: [
      stage([node('context', 'XP', [untouched, ...oldChildren])]),
      stage([node('context', 'XP', [untouched, outer])])
    ] };
    const steps = prepareReplay({ ...record, includePlayback: true }).playbackSteps.filter(step => step.replayFrameIndex === 1);
    const innerIndex = steps.findIndex(step => step.targetNodeId === 'inner');
    const outerIndex = steps.findIndex(step => step.targetNodeId === 'outer');
    assert(innerIndex > 0 && outerIndex > innerIndex);
    for (const step of steps.slice(0, innerIndex)) assert.deepEqual(children(step, 'context'), ['untouched', ...oldChildren.map(child => child.id)]);
    for (const step of steps.slice(innerIndex, outerIndex)) {
      assert.deepEqual(children(step, 'context'), ['untouched', 'inner']);
      assert.deepEqual(children(step, 'inner'), [...oldChildren.map(child => child.id), 'innerAdjunct']);
      assert(!step.replayVisibleNodeIds.includes('outer'));
    }
    assert.deepEqual(children(steps[outerIndex], 'context'), ['untouched', 'outer']);
    assert.deepEqual(children(steps[outerIndex], 'outer'), ['inner', 'outerAdjunct']);
    for (const step of steps) {
      const allIds = [];
      const visit = current => { allIds.push(current.id); current.children?.forEach(visit); };
      visit(step.replayCanvasData);
      assert.equal(new Set(allIds).size, allIds.length, 'the same occurrence must not be duplicated under old and new parents');
    }
  });
});
