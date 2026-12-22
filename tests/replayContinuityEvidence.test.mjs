import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import { prepareReplay } from '../replay/prepareReplay.ts';
import { readFileSync } from 'node:fs';
import * as d3 from 'd3';
import { carryCamera } from '../components/treeViewport.ts';
import * as display from '../replay/displayIdentity.ts';
import * as camera from '../replay/stageCamera.ts';
import * as coordinates from '../replay/stageCoordinates.ts';
import * as layout from '../replay/treeLayout.ts';
import { layoutReplayFrames } from '../scripts/replayFrameLayout.mjs';
import {
  checkAttachAtMerge,
  checkContinuedOccurrences,
  checkStableConstruction,
  frameStructure
} from './helpers/replayInvariants.mjs';
import { continuedOccurrences } from '../replay/continuedOccurrences.ts';
import { buildReplayPlayback } from '../replay/replaySnapshot.ts';
import { recoverMovementEvidence } from '../replay/relations/movementEvidence.ts';

const leaf = (id, word, extra = {}) => ({ id, label: 'X', word, ...extra });
const branch = (id, children, extra = {}) => ({ id, label: 'XP', children, ...extra });
const stage = workspaceForest => ({
  statement: 'The current workspace is established.',
  stageRecord: 'The authored objects have their current structure.',
  relations: [],
  workspaceForest
});
const replay = (before, after) => {
  const derivationStages = [stage(before), stage(after)];
  const original = structuredClone(derivationStages);
  const steps = prepareReplay({ sentence: 'one two three', derivationStages, includePlayback: true }).playbackSteps;
  assert.deepEqual(derivationStages, original, 'continuity must not edit authored stages');
  return steps.filter(step => step.replayFrameIndex === 1);
};
const structuralTarget = (steps, id) => steps.find(step => step.replayKind === 'micro' && step.targetNodeId === id);
const assertFirstVisibleAtConstruction = (steps, id) => {
  const construction = structuralTarget(steps, id);
  assert.ok(construction, `${id} needs its own structural microstep`);
  assert.equal(steps.find(step => step.replayVisibleNodeIds.includes(id)), construction,
    `${id} must not appear before its construction`);
};

test('a retained lineage does not make newly added descendants already constructed', () => {
  const one = leaf('one', 'one');
  const before = branch('phrase', [one], { lineageId: 'phrase-lineage' });
  const after = { ...before, children: [one, leaf('two', 'two')] };
  const steps = replay([before], [after]);
  assertFirstVisibleAtConstruction(steps, 'two');
  const selection = steps.find(step => step.operation === 'LexicalSelect' && step.targetLabel === 'two');
  assert.ok(selection, 'the added word needs a selection step');
  assert.equal(selection, structuralTarget(steps, 'two'), 'the word is selected with its category');
  assert.equal(steps.find(step => step.replayVisibleNodeIds.includes('two::__leaf')), selection,
    'the word does not appear before its selection');
});

test('an unchanged overt yield does not conceal a newly authored wrapper', () => {
  const one = leaf('one', 'one');
  const two = leaf('two', 'two');
  const before = branch('phrase', [one, two]);
  const after = branch('phrase', [branch('wrapper', [one]), two]);
  const steps = replay([before], [after]);
  assertFirstVisibleAtConstruction(steps, 'wrapper');
  assert.equal(structuralTarget(steps, 'wrapper').operation, 'Project');
});

test('an unchanged overt yield does not conceal an added silent head', () => {
  const one = leaf('one', 'one');
  const two = leaf('two', 'two');
  const before = branch('phrase', [one, two]);
  const after = branch('phrase', [one, { id: 'silent', label: 'Z', silent: true }, two]);
  const steps = replay([before], [after]);
  assertFirstVisibleAtConstruction(steps, 'silent');
});

test('an exactly retained subtree with new occurrence IDs is not selected again', () => {
  for (const useLineage of [false, true]) {
    const make = prefix => branch(`${prefix}-phrase`, [
      leaf(`${prefix}-one`, 'one'), leaf(`${prefix}-two`, 'two')
    ], useLineage ? { lineageId: 'retained-phrase' } : {});
    const steps = replay([make('before')], [make('after')]);
    assert.deepEqual(steps.map(step => step.replayKind), ['macro'],
      'complete, unchanged material may retain continuity across reidentified occurrences');
    for (const id of ['after-phrase', 'after-one', 'after-two']) {
      assert.ok(steps.at(-1).replayVisibleNodeIds.includes(id));
    }
  }
});

test('lineage continuity does not treat changed lexical contents as an unchanged subtree', () => {
  const before = branch('before-phrase', [leaf('before-one', 'one'), leaf('before-two', 'two')],
    { lineageId: 'phrase-lineage' });
  const after = branch('after-phrase', [leaf('after-one', 'one'), leaf('after-three', 'three')],
    { lineageId: 'phrase-lineage' });
  const steps = replay([before], [after]);
  assertFirstVisibleAtConstruction(steps, 'after-three');
  assert.ok(steps.some(step => step.operation === 'LexicalSelect' && step.targetLabel === 'three'));
});

const findNode = (node, id) => node.id === id ? node : node.children?.map(child => findNode(child, id)).find(Boolean);
const childrenAt = (step, id) => findNode(step.replayCanvasData, id)?.children?.map(child => child.id) || [];

test('adding an already constructed workspace to a retained parent has its own merge', () => {
  const one = leaf('one', 'one'), two = leaf('two', 'two');
  const before = branch('phrase', [one]);
  const steps = replay([before, two], [{ ...before, children: [one, two] }]);
  const merge = structuralTarget(steps, 'phrase');
  assert.ok(merge);
  assert.equal(merge.operation, 'ExternalMerge');
  assert.deepEqual(merge.sourceNodeIds, ['one', 'two']);
  assert.deepEqual(childrenAt(merge, 'phrase'), ['one', 'two']);
  assert.deepEqual(steps.filter(step => step.replayKind === 'micro').map(step => step.targetNodeId), ['phrase']);
});

test('a selected child stays detached until its retained parent merges it', () => {
  const one = leaf('one', 'one'), two = leaf('two', 'two');
  const before = branch('phrase', [one]);
  const steps = replay([before], [{ ...before, children: [one, two] }]);
  const merge = structuralTarget(steps, 'phrase');
  assert.ok(merge);
  for (const step of steps.slice(0, steps.indexOf(merge))) {
    assert.deepEqual(childrenAt(step, 'phrase'), ['one'], 'an old parent cannot absorb a selected child before merging it');
    assert.ok(step.replayVisibleNodeIds.includes('phrase'));
  }
  assert.deepEqual(childrenAt(merge, 'phrase'), ['one', 'two']);
  assert.ok(steps.indexOf(structuralTarget(steps, 'two')) < steps.indexOf(merge));
});

test('a retained parent gains its complement before a new wrapper replaces its outer attachment', () => {
  const one = leaf('one', 'one'), two = leaf('two', 'two'), three = leaf('three', 'three');
  const left = leaf('left', 'left'), core = branch('core', [one]);
  const outer = branch('outer', [left, core]);
  const expanded = { ...core, children: [one, two] };
  const wrapper = branch('wrapper', [expanded, three]);
  const steps = replay([outer, two, three], [{ ...outer, children: [left, wrapper] }]);
  const attachment = structuralTarget(steps, 'core'), wrap = structuralTarget(steps, 'wrapper');
  assert.ok(attachment && wrap);
  assert.ok(steps.indexOf(attachment) < steps.indexOf(wrap));
  assert.deepEqual(childrenAt(attachment, 'outer'), ['left', 'core']);
  assert.deepEqual(childrenAt(attachment, 'core'), ['one', 'two']);
  assert.equal(attachment.replayVisibleNodeIds.includes('wrapper'), false);
  assert.deepEqual(childrenAt(wrap, 'outer'), ['left', 'wrapper']);
  assert.deepEqual(childrenAt(wrap, 'wrapper'), ['core', 'three']);
  assert.equal(structuralTarget(steps, 'outer'), undefined, 'the unchanged outer context is not reconstructed');
});

test('an ordinary relation cannot erase the pending attachments of later construction', () => {
  const one = leaf('one', 'one'), two = leaf('two', 'two');
  const before = branch('phrase', [one]);
  const derivationStages = [stage([before]), {
    ...stage([{ ...before, children: [one, two] }]),
    relations: [{ relation: 'Local annotation', anchors: { object: 'one' }, values: { note: 'retained' } }]
  }];
  const steps = prepareReplay({ sentence: 'one two', derivationStages, includePlayback: true }).playbackSteps.filter(step => step.replayFrameIndex === 1);
  const merge = structuralTarget(steps, 'phrase');
  assert.ok(merge);
  assert.deepEqual(steps.filter(step => step.replayKind === 'relation').map(step => step.replayRelationIdentity), [{ stageIndex: 1, relationIndex: 0 }]);
  for (const step of steps.slice(0, steps.indexOf(merge))) assert.deepEqual(childrenAt(step, 'phrase'), ['one']);
  assert.deepEqual(childrenAt(merge, 'phrase'), ['one', 'two']);
});

test('a wrapper can replace retained children before their parent gains a separate new child', () => {
  const one = leaf('one', 'one'), two = leaf('two', 'two'), three = leaf('three', 'three');
  const before = branch('phrase', [one, two]);
  const wrapper = branch('wrapper', [one, two], { label: 'X′' });
  const steps = replay([before, three], [{ ...before, children: [wrapper, three] }]);
  const wrap = structuralTarget(steps, 'wrapper'), merge = structuralTarget(steps, 'phrase');
  assert.ok(wrap && merge);
  assert.ok(steps.indexOf(wrap) < steps.indexOf(merge));
  assert.deepEqual(childrenAt(wrap, 'phrase'), ['wrapper']);
  assert.deepEqual(childrenAt(wrap, 'wrapper'), ['one', 'two']);
  assert.deepEqual(childrenAt(merge, 'phrase'), ['wrapper', 'three']);
});

test('a new phrase repeating the material of an earlier phrase that changes in place is built at its own steps', () => {
  // The earlier phrase keeps its id while a modifier joins it, so the new
  // phrase with its former material is a second occurrence, not a renaming.
  const earlierCore = branch('earlierCore', [leaf('second', 'two')]);
  const before = branch('earlier', [leaf('first', 'one'), earlierCore]);
  const after = branch('clause', [
    branch('earlier', [leaf('first', 'one'), branch('wrapper', [branch('modifier', [leaf('three', 'three')]), earlierCore])]),
    branch('repeat', [leaf('repeatFirst', 'one'), branch('repeatCore', [leaf('repeatSecond', 'two')])])
  ]);
  const steps = replay([before], [after]);
  for (const id of ['repeat', 'repeatFirst', 'repeatCore', 'repeatSecond'])
    assertFirstVisibleAtConstruction(steps, id);
  for (const id of ['earlier', 'first', 'earlierCore', 'second'])
    assert.ok(steps[0].replayVisibleNodeIds.includes(id), `${id} continues from the preceding stage`);
});

describe('Replay continued occurrence', () => {
  // Stage 2 authors catsDP as restrictedDP and numberP as restrictedNum: the same
  // D over Num over three and cats, with a new N inserted above cats to hold the PP.
  const fixture = JSON.parse(readFileSync(new URL('../fixtures/replay-regressions/renamed-continuing-nominal.json', import.meta.url), 'utf8'));
  const replay = prepareReplay({ ...fixture, includePlayback: true }), steps = replay.playbackSteps;
  const completion = steps.findLastIndex(step => step.replayFrameIndex === 0);
  const stage = steps.flatMap((step, index) => step.replayFrameIndex === 1 ? [index] : []);

  test('a renamed node that keeps its slot and daughters continues its predecessor: the stage builds only N + P -> N', () => {
    assert.deepEqual(stage.filter(index => steps[index].replayKind === 'micro').map(index => [steps[index].operation, steps[index].targetNodeId]), [
      ['ExternalMerge', 'restrictedN'], ['LexicalSelect', 'be'], ['ExternalMerge', 'existV']
    ], 'no step tears down or rebuilds the Num or the D');
    for (const index of [completion, ...stage]) {
      const { children } = frameStructure(steps[index]);
      assert.deepEqual(children.get('restrictedDP'), ['indefD', 'restrictedNum'], `the D keeps its daughters at frame ${index + 1}`);
      assert.deepEqual(children.get('restrictedNum'), ['three', index === completion ? 'cats' : 'restrictedN'], `the Num keeps three at frame ${index + 1}`);
    }
    assert.deepEqual(frameStructure(steps[completion + 1]).children.get('restrictedN'), ['cats', 'gardenPP'], 'the N merges in place inside the DP');
    // One node on both sides of the rename; the stage-1 claims still reach their authored anchor.
    const dp = d3.hierarchy(steps[completion].replayCanvasData).find(node => node.data.id === 'restrictedDP');
    assert.deepEqual(dp.data.aliasIds, ['catsDP']);
    assert.deepEqual(checkStableConstruction(replay), []);
    assert.deepEqual(checkContinuedOccurrences(replay, fixture), []);
  });

  // A word whose label is the word itself is an authored terminal of its own,
  // painted under its own id (`three`), so a renamed parent carries the same leaf
  // with it rather than give the word a new identity.
  const withLexicalThree = (rename = new Map()) => {
    const record = structuredClone(fixture);
    record.derivationStages.forEach((stage, index) => stage.workspaceForest.forEach(function visit(node) {
      if (node.id === 'three') node.label = 'three';
      if (rename.has(node.id) && index >= rename.get(node.id)[1]) node.id = rename.get(node.id)[0];
      node.children?.forEach(visit);
    }));
    return record;
  };

  test('a word under a continued occurrence keeps its painted identity and is not selected again', () => {
    const record = withLexicalThree(), lexical = prepareReplay({ ...record, includePlayback: true }), list = lexical.playbackSteps;
    const done = list.findLastIndex(step => step.replayFrameIndex === 0);
    const own = list.flatMap((step, index) => step.replayFrameIndex === 1 ? [index] : []);
    assert.deepEqual(own.filter(index => list[index].replayKind === 'micro').map(index => [list[index].operation, list[index].targetNodeId]), [
      ['ExternalMerge', 'restrictedN'], ['LexicalSelect', 'be'], ['ExternalMerge', 'existV']
    ], 'three is already on screen, so the stage never selects it again');
    for (const index of [done, ...own]) {
      const { children } = frameStructure(list[index]);
      assert.deepEqual(children.get('restrictedNum'), ['three', index === done ? 'cats' : 'restrictedN'],
        `the word is one painted node on both sides of the rename at frame ${index + 1}`);
    }
    assert.deepEqual(checkContinuedOccurrences(lexical, record), []);
    assert.deepEqual(checkStableConstruction(lexical), []);
    assert.deepEqual(checkAttachAtMerge(lexical), []);
  });

  test('a word follows its owner through successive renames', () => {
    // numberP -> restrictedNum at stage 2, then restrictedNum -> embeddedNum at stage 3.
    const record = withLexicalThree(new Map([['restrictedNum', ['embeddedNum', 2]]]));
    const chained = prepareReplay({ ...record, includePlayback: true }), list = chained.playbackSteps;
    for (const stageIndex of [0, 1, 2]) {
      const last = list.findLastIndex(step => step.replayFrameIndex === stageIndex);
      assert.deepEqual(frameStructure(list[last]).children.get('embeddedNum')?.[0], 'three', `stage ${stageIndex + 1}`);
    }
    assert(!list.some(step => step.replayKind === 'micro' && step.targetNodeId === 'three' && step.replayFrameIndex > 0),
      'only the first stage selects the word');
    assert.deepEqual(checkContinuedOccurrences(chained, record), []);
    assert.deepEqual(checkAttachAtMerge(chained), []);
  });

  test(`the DP neither jumps when the stage begins nor shifts while it builds`, () => {
    const { scenes } = layoutReplayFrames({ steps, stages: fixture.derivationStages, width: 1600, height: 948, direction: 'ltr' },
      { coordinates, camera, layout, display, d3 });
    const painted = index => new Map([...scenes[index].nodes].map(([id, node]) => [id, { x: node.x, y: node.y,
      parentId: node.parent && scenes[index].nodes.has(display.getNodeId(node.parent)) ? display.getNodeId(node.parent) : null }]));
    const before = painted(completion), after = painted(completion + 1), carry = carryCamera({ x: 0, y: 0, k: 1 }, before, after);
    const at = (points, id, shift = { x: 0, y: 0 }) => ({ x: points.get(id).x + shift.x, y: points.get(id).y + shift.y });
    for (const id of ['indefD', 'three', 'gardenPP', 'gardenDP'])
      assert.deepEqual(at(after, id, carry), at(before, id), `${id} keeps its place where the stage begins`);
    // The one accepted change: cats descends below the N inserted above it.
    assert.equal(at(after, 'cats', carry).x, at(before, 'cats').x);
    assert(at(after, 'cats', carry).y > at(before, 'cats').y);
    const dp = scenes[completion + 1].nodes.get('restrictedDP').descendants().map(display.getNodeId).filter(id => after.has(id));
    for (const index of stage.slice(1)) for (const id of dp)
      assert.deepEqual(at(painted(index), id), at(after, id), `${id} stays put at frame ${index + 1}`);
  });

  // The rule on small forests: `continuedOccurrences(previous, current, owned)`.

  const leaf = (id, label, word) => ({ id, label, word });
  const node = (id, label, ...children) => ({ id, label, children });
  const previous = [node('dp', 'D', leaf('d', 'D', 'the'), node('num', 'Num', leaf('three', 'Num', 'three'), leaf('cats', 'N', 'cats'))),
    node('pp', 'P', leaf('in', 'P', 'in'), leaf('it', 'D', 'it'))];
  const inserted = (dp = 'dp2', num = 'num2') => [node(dp, 'D', leaf('d', 'D', 'the'),
    node(num, 'Num', leaf('three', 'Num', 'three'), node('n', 'N', leaf('cats', 'N', 'cats'), previous[1])))];
  const pairs = (current, owned = []) => [...continuedOccurrences(previous, current, () => new Set(owned))];

  test('the rule pairs renamed nodes that keep category, slot and daughters, with one new node above a daughter', () => {
    assert.deepEqual(pairs(inserted()), [['dp', 'dp2'], ['num', 'num2']]);
    assert.deepEqual(pairs([node('v', 'V', leaf('be', 'V', 'be'), inserted()[0])]), [['dp', 'dp2'], ['num', 'num2']], 'a root may gain a new parent');
    assert.deepEqual(pairs(inserted('dp')), [['num', 'num2']], 'under a parent that keeps its id');
  });

  test('the rule fails closed on regrouping, movement, another slot and changed content', () => {
    const regrouped = [node('dp2', 'D', node('num2', 'Num', leaf('three', 'Num', 'three'), leaf('cats', 'N', 'cats')), leaf('d', 'D', 'the')), previous[1]];
    assert.deepEqual(pairs(regrouped), [], 'daughters in another order');
    const relabeled = inserted(); relabeled[0].label = 'DP';
    assert.deepEqual(pairs(relabeled), [], 'another category, which also leaves the Num without a continuing parent');
    const twice = [node('dp2', 'D', leaf('d', 'D', 'the'), node('num2', 'Num', node('q', 'Num', leaf('three', 'Num', 'three')),
      node('n', 'N', leaf('cats', 'N', 'cats'), previous[1])))];
    assert.deepEqual(pairs(twice), [], 'more than one new node over the daughters');
    const moved = [node('cp', 'C', inserted()[0], node('dp3', 'D', leaf('d3', 'D', 'a')))];
    assert.deepEqual(pairs(moved, ['dp2']), [], 'a relation that moves the material owns it');
    const elsewhere = [node('v', 'V', leaf('be', 'V', 'be'), node('x', 'X', inserted()[0]))];
    elsewhere[0].children.unshift(node('dp', 'D', leaf('other', 'D', 'other')));
    assert.deepEqual(pairs(elsewhere), [], 'the predecessor keeps its id elsewhere, so nothing dissolves');
    const rehung = [node('dp', 'D', leaf('d', 'D', 'the')), node('pp', 'P', leaf('in', 'P', 'in'), leaf('it', 'D', 'it'),
      node('num2', 'Num', leaf('three', 'Num', 'three'), leaf('cats', 'N', 'cats')))];
    assert.deepEqual(pairs(rehung), [], 'the same daughters under another parent');
  });

  test('the rule pairs a node whose id moves to a new parent above it with the new daughter that takes over its daughters', () => {
    const before = [node('dp', 'D', leaf('d', 'D', 'the'), leaf('n', 'N', 'cats'))];
    const lower = (extra = {}) => ({ ...node('core', 'D', leaf('d', 'D', 'the'), leaf('n', 'N', 'cats')), ...extra });
    const adjoined = (inner = lower(), outer = {}) => [{ ...node('dp', 'D', inner, node('cp', 'C', leaf('c', 'C', 'that'))), ...outer }];
    const raised = (current, owned = []) => [...continuedOccurrences(before, current, () => new Set(owned))];
    assert.deepEqual(raised(adjoined()), [['dp', 'core']]);
    before[0].lineageId = 'x';
    assert.deepEqual(raised(adjoined(lower(), { lineageId: 'x' })), [['dp', 'core']], 'the kept id keeps the lineage');
    assert.deepEqual(raised(adjoined(lower({ lineageId: 'y' }), { lineageId: 'x' })), [], 'the new daughter names another lineage');
    delete before[0].lineageId;
    assert.deepEqual(raised(adjoined(), ['cp']), [], 'a relation places the new sister, as a movement places its landing');
    assert.deepEqual(raised(adjoined(), ['dp']), [], 'a relation names the new parent');
    assert.deepEqual(raised(adjoined(), ['n']), [['dp', 'core']], 'material a relation moves inside the continuation keeps it continued');
    const keepsDaughter = [node('dp', 'D', leaf('d', 'D', 'the'), node('core', 'D', leaf('n', 'N', 'cats'), leaf('x', 'N', 'x')))];
    assert.deepEqual(raised(keepsDaughter), [], 'the kept parent still holds a preceding daughter itself');
    assert.deepEqual(raised([node('dp', 'D', lower())]), [], 'a unary parent gains no new sister');
  });
});

describe('Replay structural handoff', () => {
  const node = (id, label, children = [], extra = {}) => ({ id, label, children, ...extra });
  const stage = (workspaceForest, relations = []) => ({ workspaceForest, relations, statement: 'State', stageRecord: 'Authored state.' });
  const example = () => {
    const base = node('base', 'V', [], { word: 'read', lineageId: 'verb' });
    const object = node('object', 'DP', [], { word: 'books' });
    const host = node('host', 'T', [], { silent: true });
    const prior = [node('vp', 'VP', [object, base]), host];
    const current = [node('tp', 'TP', [node('vp', 'VP', [object, { ...base, id: 'trace', word: undefined, silent: true }]),
      node('complex', 'T', [{ ...base, id: 'raised' }, host])])];
    const relation = { relation: 'V-to-T head movement', anchors: { raisedHead: 'raised', resultingHead: 'complex', target: 'host', trace: 'trace' }, priorAnchors: { source: 'base', target: 'host' } };
    return { prior, current, relation };
  };
  const play = ({ prior, current }, relations) => buildReplayPlayback({ sentence: 'read books', analyses: [{ tree: current[0], derivationStages: [stage(prior), stage(current, relations)] }] }).steps;

  test('a host, resulting complex and moved occurrence bind to distinct structural roles', () => {
    const x = example();
    for (const priorKey of ['source', 'sourceHead', 'previousOccurrence']) {
      const relation = { ...x.relation, priorAnchors: { [priorKey]: 'base', target: 'host' } };
      const result = recoverMovementEvidence(relation, x.current, x.prior);
      assert.equal(result.movement?.targetNodeId, 'raised');
      assert.equal(result.movement?.sourceNodeId, 'trace');
      assert.equal(result.movement?.trajectoryKind, 'head');
      assert.equal(result.diagnostics.length, 0);
    }
    const bad = structuredClone(x);
    bad.relation.anchors.target = 'object';
    assert.equal(recoverMovementEvidence(bad.relation, bad.current, bad.prior).movement, undefined);
  });

  test('recognizing gap notation cannot remove its participant from a neutral structural update', () => {
    const x = example();
    for (const root of [...x.prior, ...x.current]) {
      const clear = n => { delete n.lineageId; n.children.forEach(clear); }; clear(root);
    }
    const steps = play(x, [x.relation]);
    const moment = steps.find(s => s.replayKind === 'relation' && s.replayFrameIndex === 1);
    assert(moment.replayVisibleNodeIds.includes('trace'));
    assert(moment.replayVisibleNodeIds.includes('raised'));
    assert(!moment.replayVisibleNodeIds.includes('base'));
  });

  test('a later chain restatement does not steal the lower witness from movement', () => {
    const x = example();
    const restatement = { relation: 'Chain preservation', anchors: { lowerCopy: 'trace', higherCopy: 'raised' }, priorAnchors: { source: 'base' } };
    const steps = play(x, [x.relation, restatement]);
    const moments = steps.filter(s => s.replayKind === 'relation' && s.replayFrameIndex === 1);
    assert.equal(moments.length, 2);
    for (const moment of moments) {
      assert(moment.replayVisibleNodeIds.includes('trace'));
      assert(moment.replayVisibleNodeIds.includes('raised'));
      assert(!moment.movementDiagnostics?.some(d => d.includes('TIMING_CONFLICT')));
    }
  });

  test('a complex moves as one occurrence while its new host is available to an earlier claim', () => {
    const x = example();
    const base = x.prior[0].children[1];
    Object.assign(base, { label: 'v', word: undefined, children: [
      node('verb', 'V', [], { word: 'read', lineageId: 'lexical' }), node('light', 'v', [], { silent: true })
    ] });
    const lower = { ...structuredClone(base), id: 'trace', silent: true };
    const upper = { ...structuredClone(base), id: 'raised' };
    upper.children[0].id = 'upperVerb'; upper.children[1].id = 'upperLight';
    x.current[0].children[0].children[1] = lower;
    x.current[0].children[1].children[0] = upper;
    x.prior.pop(); // T is new this stage; only the moved complex existed earlier.
    const movement = { relation: 'A new compound description', anchors: {
      higherComplex: 'raised', lowerComplex: 'trace', host: 'host', resultingHead: 'complex', pronouncedVerb: 'upperVerb'
    }, priorAnchors: { sourceComplex: 'base', previouslyPronouncedVerb: 'verb' } };
    const agreement = { relation: 'Agreement', anchors: { probe: 'host', goal: 'object' }, values: { agreement: 'plural' } };
    const original = structuredClone(x);
    assert.equal(recoverMovementEvidence(movement, x.current, x.prior).movement?.targetNodeId, 'raised');
    const steps = play(x, [agreement, movement]);
    const before = steps.find(s => s.replayKind === 'relation' && s.operation === 'Agreement');
    const after = steps.find(s => s.replayKind === 'relation' && s.operation === movement.relation);
    assert(before.replayVisibleNodeIds.includes('host'));
    assert(before.replayVisibleNodeIds.includes('base'));
    assert(!before.replayVisibleNodeIds.includes('raised'));
    for (const id of ['raised', 'trace', 'complex', 'tp']) assert(after.replayVisibleNodeIds.includes(id), id);
    assert(!steps.some(s => s.movementDiagnostics?.some(d => d.includes('TIMING_CONFLICT'))));
    assert.deepEqual(x, original);
  });
});
