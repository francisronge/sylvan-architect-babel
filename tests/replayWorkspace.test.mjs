import assert from 'node:assert/strict';
import fs, { readFileSync } from 'node:fs';
import test, { describe } from 'node:test';
import { adaptDerivationStagesForReplay } from '../replay/authoredFrames.ts';
import { buildPlaybackStepsFromDerivationFrames } from '../replay/replayCompiler.ts';
import { buildReplayWorkspace } from '../replay/replayWorkspace.ts';
import { buildDerivationReplayPlan, __test__ as planTest } from '../derivationReplayPlan.js';
import { buildReplayPlayback } from '../replay/replaySnapshot.ts';
import * as d3 from 'd3';
import { prepareReplay } from '../replay/prepareReplay.ts';
import { buildStageCoordinateReservations } from '../replay/stageCoordinates.ts';
import { buildStageLayoutGroups, stageTreeLayoutSize, treeLayoutSize } from '../replay/stageCamera.ts';
import { layoutSyntaxTree } from '../replay/treeLayout.ts';
import { applyVizIds, getNodeId } from '../replay/displayIdentity.ts';
import { workspaceContinuityReflows } from '../replay/workspaceShapeReflows.ts';
import { directionsFor } from './helpers/rtlMirror.mjs';

const leaf = (id, label, word, extra = {}) => ({ id, label, ...(word ? { word } : {}), ...extra });
const canvas = {
  id: 'root', label: 'TP', children: [
    { id: 'dp', label: 'DP', children: [leaf('d', 'D', 'the', { tokenIndex: 0 }), leaf('n', 'N', 'cat', { tokenIndex: 1 })] },
    { id: 'vp', label: 'VP', children: [leaf('v', 'V', 'slept', { tokenIndex: 2 }), leaf('pro', 'D', 'PRO', { silent: true })] }
  ]
};
const step = (visible, extra = {}) => ({ operation: 'LexicalSelect', replayKind: 'micro', replayCanvasData: canvas, replayVisibleNodeIds: visible, ...extra });
const tokens = ['The', 'cat', 'slept', '.'];

test('the workspace lists the visible syntax objects; hidden parents pass their visible children up', () => {
  const workspace = buildReplayWorkspace(step(['dp', 'd', 'n', 'v'], { targetNodeId: 'v' }), tokens);
  assert.deepEqual(workspace.objects.map(object => object.id), ['dp', 'v']);
  assert.deepEqual(workspace.objects[0].children.map(child => child.id), ['d', 'n']);
  assert.equal(workspace.currentIndex, 1, 'the object holding the step target is current');
  assert.deepEqual(workspace.lexicalArray, [], 'every word is in the workspace; punctuation never counts');
});

test('the lexical array is the sentence words no visible pronounced terminal accounts for, in sentence order', () => {
  assert.deepEqual(buildReplayWorkspace(step(['n']), tokens).lexicalArray, ['The', 'slept']);
  assert.deepEqual(buildReplayWorkspace(step(['pro', 'n']), tokens).lexicalArray, ['The', 'slept'], 'a silent terminal selects no word');
  const realized = buildReplayWorkspace(step(['n'], { replayRealizations: [{ nodeIds: ['n'], tokenIndices: [0, 1] }] }), tokens);
  assert.deepEqual(realized.lexicalArray, ['slept'], 'a word realized by a group counts once the group shows');
});

test('only construction steps with a visible workspace get one; terminals without positions select by their word', () => {
  assert.equal(buildReplayWorkspace(step(['n'], { replayKind: 'relation' }), tokens), null);
  assert.equal(buildReplayWorkspace(step(['n'], { replayKind: 'macro' }), tokens), null);
  assert.equal(buildReplayWorkspace(step([]), tokens), null);
  assert.equal(buildReplayWorkspace(null, tokens), null);
  const unpositioned = { id: 'r', label: 'X', children: [{ id: 'x', label: 'D', word: 'the' }, { id: 'y', label: 'N', word: 'cat' }, { id: 'z', label: 'D', word: 'the' }] };
  assert.deepEqual(buildReplayWorkspace(step(['x'], { replayCanvasData: unpositioned }), tokens).lexicalArray, ['cat', 'slept'],
    'matching ignores case');
  assert.deepEqual(buildReplayWorkspace(step(['x', 'z'], { replayCanvasData: unpositioned }), ['the', 'cat', 'saw', 'the', 'dog']).lexicalArray,
    ['cat', 'saw', 'dog'], 'a repeated word is used once per terminal');
});

test('a saved analysis: the lexical array only shrinks as Replay builds, and the finished tree uses every word', () => {
  const [record] = JSON.parse(readFileSync(new URL('../fixtures/movement/saved-qualification.json', import.meta.url), 'utf8'));
  const stages = record.derivationStages;
  const words = [];
  const collect = node => { if (Number.isInteger(node.tokenIndex) && !node.silent) words[node.tokenIndex] = node.word; (node.children ?? []).forEach(collect); };
  stages.at(-1).workspaceForest.forEach(collect);
  const steps = buildPlaybackStepsFromDerivationFrames({ frames: adaptDerivationStagesForReplay(stages), replayPlan: buildDerivationReplayPlan({ derivationStages: stages }) });
  const arrays = steps.map(current => buildReplayWorkspace(current, words)).filter(Boolean).map(workspace => workspace.lexicalArray);
  assert(arrays.length > 5);
  assert.equal(arrays[0].length, words.length - 1, 'the first step selects one word');
  arrays.slice(1).forEach((array, index) => assert(array.every(word => arrays[index].includes(word)), `step ${index + 2} adds nothing back`));
  // The last construction step can precede a movement that pronounces a word (here T-to-C "did").
  assert.deepEqual(buildReplayWorkspace({ ...steps.at(-1), replayKind: 'micro' }, words).lexicalArray, []);
});

test('a terminal its realization group accounts for is not matched by text a second time', () => {
  const sentenceCanvas = { id: 'r', label: 'X', children: [
    { id: 'd', label: 'D', word: 'The' }, { id: 'n', label: 'N', word: 'cat' }, { id: 'v', label: 'V', word: 'chased' }
  ] };
  const workspace = buildReplayWorkspace(step(['n'], { replayCanvasData: sentenceCanvas, replayRealizations: [{ nodeIds: ['n'], tokenIndices: [1] }] }),
    ['The', 'cat', 'chased', 'the', 'cat']);
  assert.deepEqual(workspace.lexicalArray, ['The', 'chased', 'the', 'cat'], 'only the realized cat is selected');
});

test('words beneath a silent phrase are silent: they select nothing and are drawn dimmed', () => {
  const silentCanvas = { id: 'r', label: 'X', children: [
    { id: 'gap', label: 'DP', silent: true, children: [{ id: 'gapN', label: 'N', word: 'cat' }] },
    { id: 'n', label: 'N', word: 'cat' }
  ] };
  const workspace = buildReplayWorkspace(step(['gap', 'gapN', 'n'], { replayCanvasData: silentCanvas }), ['cat', 'chased', 'cat']);
  assert.deepEqual(workspace.lexicalArray, ['chased', 'cat'], 'only the pronounced cat is selected');
  assert.equal(workspace.objects[0].children[0].silent, true, 'the silent phrase marks its word silent for drawing');
  const hiddenParent = buildReplayWorkspace(step(['gapN', 'n'], { replayCanvasData: silentCanvas }), ['cat', 'chased', 'cat']);
  assert.deepEqual(hiddenParent.lexicalArray, ['chased', 'cat'], 'silence passes down through a phrase not yet drawn');
});

test("a word Replay draws under its category takes the category's token position", () => {
  const drawn = { id: 'r', label: 'X', children: [{ id: 'd2', label: 'D', tokenIndex: 3, children: [{ id: 'd2::word', label: 'the', word: 'the' }] }] };
  assert.deepEqual(buildReplayWorkspace(step(['d2', 'd2::word'], { replayCanvasData: drawn }), ['the', 'cat', 'chased', 'the', 'dog']).lexicalArray,
    ['the', 'cat', 'chased', 'dog'], 'the second the is selected, not the first');
});

test("the step's own realization groups name its drawn nodes, after Replay renames occurrences", () => {
  const renamed = { id: 'r', label: 'X', children: [{ id: 'later', label: 'V', word: 'go' }] };
  const workspace = buildReplayWorkspace(step(['later'], { replayCanvasData: renamed, replayRealizations: [{ nodeIds: ['later'], tokenIndices: [1] }] }), ['They', 'went']);
  assert.deepEqual(workspace.lexicalArray, ['They'], 'went is realized by the renamed occurrence');
});

test('every word inside a phrase a realization group names is accounted for by the group', () => {
  const phrase = { id: 'r', label: 'X', children: [{ id: 'np', label: 'NP', children: [{ id: 'n', label: 'N', children: [{ id: 'n::word', label: 'cat', word: 'cat' }] }] }] };
  const groups = [{ nodeIds: ['np'], tokenIndices: [0] }];
  assert.deepEqual(buildReplayWorkspace(step(['np', 'n', 'n::word'], { replayCanvasData: phrase, replayRealizations: groups }), ['cats', 'saw', 'cat']).lexicalArray,
    ['saw', 'cat'], 'the group selects cats; the final cat stays');
  assert.deepEqual(buildReplayWorkspace(step(['n', 'n::word'], { replayCanvasData: phrase, replayRealizations: groups }), ['cats', 'saw', 'cat']).lexicalArray,
    ['saw', 'cat'], 'also while the named phrase itself is not yet drawn');
});

test('text matching compares words as the parser does, ignoring edge punctuation', () => {
  const punctuated = { id: 'r', label: 'X', children: [{ id: 'n', label: 'N', word: 'cat.' }] };
  assert.deepEqual(buildReplayWorkspace(step(['n'], { replayCanvasData: punctuated }), ['the', 'cat']).lexicalArray, ['the']);
});

test('a word is no longer to come once the item that will spell it is in the tree', () => {
  const farmer = JSON.parse(readFileSync(new URL('../public/farmer-tree.json', import.meta.url), 'utf8'));
  const bundle = farmer.bundle ?? farmer, { derivationStages } = bundle.analyses[0];
  const steps = buildPlaybackStepsFromDerivationFrames({ frames: adaptDerivationStagesForReplay(derivationStages), replayPlan: buildDerivationReplayPlan({ derivationStages }) });
  const holdsEat = object => object.word === 'eat' || (object.children ?? []).some(holdsEat);
  const workspaces = steps.map(current => buildReplayWorkspace(current, bundle.inputTokens, derivationStages.at(-1))).filter(Boolean);
  assert(workspaces.some(({ objects }) => objects.some(holdsEat)));
  for (const { objects, lexicalArray } of workspaces) assert.equal(lexicalArray.includes('ate'), !objects.some(holdsEat));
});

test('a T that ends up spelled "did" is no longer to come once T is in the tree', () => {
  const sentence = ['What', 'did', 'you', 'buy'];
  const finished = (high, realizations) => ({ statement: '', stageRecord: '', relations: [], ...(realizations ? { realizations } : {}), workspaceForest: [{ id: 'cp', label: 'C', children: [
    { id: 'c', label: 'C', children: [{ id: 't-high', label: 'T', lineageId: 'past', ...high }, leaf('c0', 'C', '', { silent: true })] },
    { id: 'tp', label: 'T', children: [leaf('t-low', 'T', '', { silent: true, lineageId: 'past' }), leaf('v', 'V', 'buy')] }] }] });
  const early = low => ({ id: 'tp', label: 'T', children: [{ id: 't-low', label: 'T', lineageId: 'past', ...low }, leaf('v', 'V', 'buy')] });
  const spellings = { word: finished({ word: 'did' }), group: finished({}, [{ nodeIds: ['t-high'], tokenIndices: [1] }]) };
  for (const [spelling, end] of Object.entries(spellings)) for (const low of [{}, { silent: true }]) {
    const array = visible => buildReplayWorkspace(step(visible, { replayCanvasData: early(low) }), sentence, end).lexicalArray;
    assert.deepEqual(array(['v']), ['What', 'did', 'you'], `${spelling}: T is still to come`);
    assert.deepEqual(array(['v', 't-low']), ['What', 'you'], `${spelling}: T is selected`);
  }
  // In the last stage T is on screen a few steps before the word drawn under it.
  const spelledLast = { id: 't-high', label: 'T', silent: true, children: [
    { id: 't-high::__leaf', label: 'did', word: 'did', replayOrigin: { kind: 'word', ownerId: 't-high' } }] };
  assert.deepEqual(buildReplayWorkspace(step(['t-high'], { replayCanvasData: spelledLast }), sentence, spellings.word).lexicalArray, ['What', 'you', 'buy']);
});

test('a wordless affix does not claim the word its verb spells', () => {
  const end = { statement: '', stageRecord: '', relations: [], realizations: [{ nodeIds: ['v', 't'], tokenIndices: [1] }],
    workspaceForest: [{ id: 'r', label: 'T', children: [leaf('v', 'V', 'eat'), leaf('t', 'T')] }] };
  assert.deepEqual(buildReplayWorkspace(step(['t'], { replayCanvasData: end.workspaceForest[0] }), ['They', 'ate'], end).lexicalArray, ['They', 'ate']);
});

test('a repeated item without a lineage does not claim one of two later spellings', () => {
  const spelled = { statement: '', stageRecord: '', relations: [], realizations: [{ nodeIds: ['a'], tokenIndices: [0] }, { nodeIds: ['b'], tokenIndices: [2] }],
    workspaceForest: [{ id: 'r', label: 'X', children: [leaf('a', 'V', 'go'), leaf('b', 'V', 'go')] }] };
  const early = { id: 'r', label: 'X', children: [leaf('other', 'V', 'go'), leaf('b', 'V', 'go')] };
  assert.deepEqual(buildReplayWorkspace(step(['other'], { replayCanvasData: early }), ['went', 'and', 'goes'], spelled).lexicalArray, ['went', 'and', 'goes']);
  assert.deepEqual(buildReplayWorkspace(step(['b'], { replayCanvasData: early }), ['went', 'and', 'goes'], spelled).lexicalArray, ['went', 'and']);
});

test('a symbol word stays in the lexical array until selected; punctuation never appears', () => {
  const symbolCanvas = { id: 'r', label: 'X', children: [{ id: 'v', label: 'V', word: 'go' }] };
  assert.deepEqual(buildReplayWorkspace(step(['v'], { replayCanvasData: symbolCanvas }), ['go', '🙂', '!']).lexicalArray, ['🙂']);
});

// Exact authored identity governs every reference: node ids resolve exactly,
// lineage continuity is decided lineage-to-lineage, and an anchor or endpoint
// that does not resolve is reported or left undrawn, never replaced.

const node = (id, label, children, extra = {}) => ({ id, label, children, ...extra });
const stage = (statement, relations, workspaceForest) => ({
  statement,
  stageRecord: `${statement} The record explains it.`,
  relations,
  workspaceForest
});
const play = (derivationStages, sentence) => buildReplayPlayback({
  sentence,
  analyses: [{ derivationStages, tree: derivationStages.at(-1).workspaceForest[0] }]
}).steps;
const relationMoment = (steps, stageIndex, relationIndex) => steps.find((step) =>
  step.replayRelationIdentity?.stageIndex === stageIndex
  && step.replayRelationIdentity?.relationIndex === relationIndex);

test('anchors are classified exactly: resolved by id, otherwise reported at their authored field', () => {
  const forest = [node('tp', 'TP', [leaf('n', 'N', 'Mia', { tokenIndex: 0 })])];
  const { resolved, unresolved } = planTest.classifyRelationAnchors(
    { probe: 'tp', goals: ['n', 'missing'], lonely: 'absent' },
    forest
  );
  assert.deepEqual(resolved.map((anchor) => [anchor.role, anchor.nodeId, anchor.authoredAnchorIndex]), [
    ['probe', 'tp', 0], ['goals', 'n', 1]
  ]);
  assert.deepEqual(unresolved.map((anchor) => [anchor.fieldPath, anchor.nodeId, anchor.authoredAnchorIndex]), [
    ['anchors.goals[1]', 'missing', 2], ['anchors.lonely', 'absent', 3]
  ]);
});

test('a relation whose anchors do not resolve keeps its Replay moment and names the missing witness', () => {
  const stages = [
    stage('Mia is merged.', [
      { relation: 'Authored claim', anchors: { witness: 'not_here' } },
      { relation: 'Second claim', anchors: { probe: 'tp', goal: 'gone' } }
    ], [node('tp', 'TP', [leaf('n', 'N', 'Mia', { tokenIndex: 0 })])])
  ];
  const steps = play(stages, 'Mia');
  const first = relationMoment(steps, 0, 0);
  const second = relationMoment(steps, 0, 1);
  assert.ok(first, 'the fully unresolved relation still owns a moment');
  assert.ok(second, 'the partly unresolved relation still owns a moment');
  assert.match(first.movementDiagnostics.join('\n'), /RELATION_ANCHOR_UNRESOLVED: Stage 1, relation 1 \(Authored claim\) anchors\.witness names "not_here"/);
  assert.match(second.movementDiagnostics.join('\n'), /relation 2 \(Second claim\) anchors\.goal names "gone"/);
  assert.equal(JSON.stringify(stages[0].relations[0].anchors), '{"witness":"not_here"}', 'authored anchors are untouched');
});

const whChain = (highId, lowExtra = {}) => [
  node('cp', 'CP', [
    node(highId, 'DP', [leaf(`${highId}_d`, 'D', 'What', { tokenIndex: 0, lineageId: 'wh-d' })], { lineageId: 'wh' }),
    node('tp', 'TP', [
      node('dp_mia', 'DP', [leaf('d_mia', 'D', 'Mia', { tokenIndex: 1 })]),
      node('vp', 'VP', [
        leaf('v', 'V', 'saw', { tokenIndex: 2 }),
        node('dp_low', 'DP', [leaf('d_low', 'D', 'what', { silent: true, lineageId: 'wh-d' })], { silent: true, lineageId: 'wh', ...lowExtra })
      ])
    ])
  ])
];

test('a movement endpoint that is absent from a later stage is never replaced by a lineage mate', () => {
  const movement = { relation: 'WhMovement', anchors: { source: 'dp_low', target: 'dp_high' } };
  for (const [title, laterForest] of [
    ['one lineage mate', whChain('dp_high_renamed')],
    ['two lineage mates', [
      node('cp', 'CP', [
        node('dp_high_a', 'DP', [leaf('dp_high_a_d', 'D', 'What', { tokenIndex: 0, lineageId: 'wh-d' })], { lineageId: 'wh' }),
        node('cbar', "C'", [
          node('dp_high_b', 'DP', [leaf('dp_high_b_d', 'D', 'what', { silent: true, lineageId: 'wh-d' })], { silent: true, lineageId: 'wh' }),
          whChain('dp_unused')[0].children[1]
        ])
      ])
    ]]
  ]) {
    const stages = [
      stage('The wh phrase moves.', [movement], whChain('dp_high')),
      stage('The landing id changes.', [], laterForest)
    ];
    const steps = play(stages, 'What Mia saw');
    const laterSteps = steps.filter((step) => step.replayFrameIndex === 1);
    assert.ok(laterSteps.length > 0);
    for (const step of laterSteps) {
      for (const link of step.replayRelationLinks || []) {
        if (link.relation !== 'WhMovement') continue;
        assert.notEqual(link.targetNodeId, 'dp_high_renamed', `${title}: no renamed landing is guessed`);
        assert.notEqual(link.targetNodeId, 'dp_high_a', `${title}: no lineage mate is guessed`);
        assert.notEqual(link.targetNodeId, 'dp_high_b', `${title}: no lineage mate is guessed`);
      }
    }
  }
});

test('lineage continuity compares lineage with lineage, not with node ids', () => {
  const stages = [
    stage('The object is built.', [], [
      node('dp_book_s1', 'DP', [leaf('d_the', 'D', 'the', { tokenIndex: 1 }), leaf('n_book', 'N', 'book', { tokenIndex: 2 })], { lineageId: 'book' })
    ]),
    stage('The verb selects the object.', [], [
      node('vp', 'VP', [
        leaf('v_read', 'V', 'read', { tokenIndex: 0 }),
        node('dp_book_s2', 'DP', [leaf('d_the', 'D', 'the', { tokenIndex: 1 }), leaf('n_book', 'N', 'book', { tokenIndex: 2 })], { lineageId: 'book' })
      ])
    ])
  ];
  const steps = play(stages, 'read the book');
  const stageTwo = steps.filter((step) => step.replayFrameIndex === 1);
  const firstStageTwoStep = stageTwo[0];
  assert.ok(firstStageTwoStep.replayVisibleNodeIds.includes('dp_book_s2'),
    'the continuing object is already visible when its next stage begins');
  assert.equal(
    stageTwo.some((step) => step.replayKind === 'micro' && step.targetNodeId === 'dp_book_s2'),
    false,
    'a continuing object is not rebuilt as new material'
  );
});

test('subtree continuity preserves Unicode-equivalent words and recomputes changed lexical content', () => {
  const phrase = (suffix, words) => node(`phrase_${suffix}`, 'DP', words.map((word, index) =>
    leaf(`word_${index}_${suffix}`, 'N', word)));
  const prior = phrase('before', ['élève', 'livre']);
  const build = words => [
    stage('The phrase is present.', [], [prior]),
    stage('The verb joins it.', [], [node('vp', 'VP', [leaf('verb', 'V', 'voit'), phrase('after', words)])])
  ];
  for (const [words, continues] of [
    [['E\u0301LE\u0300VE', 'LIVRE'], true],
    [['chat', 'livre'], false],
    [['élève', 'livre'], true]
  ]) {
    const stages = build(words);
    const original = structuredClone(stages);
    const steps = play(stages, `voit ${words.join(' ')}`);
    const firstNewStage = steps.find(step => step.replayFrameIndex === 1);
    assert.equal(firstNewStage.replayVisibleNodeIds.includes('phrase_after'), continues);
    assert.deepEqual(stages, original);
  }
});

describe('Construction slots', () => {
  const records = JSON.parse(fs.readFileSync(new URL('../fixtures/replay-regressions/construction-slot-continuity.json', import.meta.url))).cases;
  const close = (a, b, message) => assert(Math.abs(a - b) < 1e-6, `${message}: ${a} vs ${b}`);
  function setup(record, width, height, direction) {
    const steps = prepareReplay({ ...record, includePlayback: true }).playbackSteps;
    const groups = buildStageLayoutGroups(steps, record.derivationStages);
    const sizes = new Map(record.derivationStages.map((_, i) => [i, stageTreeLayoutSize(steps, i, width, height, groups)]));
    const points = new Map([...sizes].flatMap(([i, size]) => [...buildStageCoordinateReservations(steps, i, size, i => sizes.get(i), direction)]));
    const render = (step, coordinates = points.get(step.replayCanvasData)) => {
      const root = d3.hierarchy(step.replayCanvasData); applyVizIds(root);
      const visible = new Set(step.replayVisibleNodeIds);
      return layoutSyntaxTree(root, sizes.get(step.replayFrameIndex), direction, coordinates, visible).descendants()
        .filter(node => visible.has(getNodeId(node)) && !node.data.replayLayoutOnly && node.data.replayOrigin?.kind !== 'workspace');
    };
    const scenes = steps.map(step => ({ step, canvas: step.replayCanvasData, nodes: new Map(render(step).map(node => [getNodeId(node), node])) }));
    assert.deepEqual(workspaceContinuityReflows(scenes, points, (scene, coordinates) => render(scene.step, coordinates)), [],
      'ordinary attachments and movement retain every unaffected component');
    for (const scene of scenes) for (const node of scene.nodes.values()) {
      if (node.parent && scene.nodes.has(getNodeId(node.parent))) assert(node.y > node.parent.y);
      const children = (node.children ?? []).filter(child => scene.nodes.has(getNodeId(child)));
      for (let i = 1; i < children.length; i++) assert(direction === 'rtl' ? children[i - 1].x > children[i].x : children[i - 1].x < children[i].x);
    }
    return { steps, at: n => scenes[n - 1].nodes };
  }

  // Right to left this runs only for a record whose layout is not the reflection of
  // its left-to-right layout (tests/helpers/rtlMirror.mjs).
  const directions = [...new Set([0, 1].flatMap(index => directionsFor(`replay-regressions/construction-slot-continuity.json#/cases/${index}`)))];
  for (const direction of directions) {
    test(`${direction}: selected word and category wait at their merge slot despite sentence casing`, () => {
      const record = records[0], original = JSON.stringify(record), { steps, at } = setup(record, 1600, 948, direction);
      assert.equal(steps[11].operation, 'LexicalSelect'); assert.equal(steps[11].targetNodeId, 'vBase');
      assert.equal(steps[12].operation, 'ExternalMerge');
      assert(at(12).has('vBase'), 'the category is selected with its word');
      const selected = at(12).get('vBase::__leaf');
      for (const frame of [12, 13]) {
        const word = at(frame).get('vBase::__leaf');
        close(word.x, selected.x, 'selection/merge retain the selected word x');
        close(word.y, selected.y, 'selection/merge retain the selected word y');
        close(at(frame).get('vBase').x, word.x, 'the head is above the word');
      }
      assert.equal(JSON.stringify(record), original, 'authored spelling and syntax are untouched');
    });

    test(`${direction}: a future movement wrapper cannot deepen a current VP daughter`, () => {
      const record = records[1], original = JSON.stringify(record), { steps, at } = setup(record, 1600, 948, direction);
      assert.equal(steps[21].operation, 'ExternalMerge'); assert.equal(steps[24].replayKind, 'relation');
      const last = at(24), v = last.get('l_baca_lower'), sister = last.get('l_appl_phrase');
      close(v.y, sister.y, 'current sisters occupy the same row');
      for (let frame = 1; frame <= 24; frame++) {
        const current = at(frame), head = current.get('l_baca_lower'), word = current.get('l_baca_lower::__leaf');
        assert(!current.has('l_v_lexical_head_lower'), 'the future head complex stays hidden');
        if (head) close(head.y, v.y, 'the head keeps its current rank throughout construction');
        if (word) close(word.y, last.get('l_baca_lower::__leaf').y, 'its terminal shares that construction lifetime');
      }
      const moved = at(25), wrapper = moved.get('l_v_lexical_head_lower');
      assert(wrapper, 'the wrapper appears at the owning movement');
      close(wrapper.y, moved.get('l_appl_phrase').y, 'the new wrapper takes the old daughter row');
      assert(moved.get('l_baca_lower').y > wrapper.y, 'only then does the retained head become a granddaughter');
      for (const zoom of [0.4, 1, 2]) close((v.y - last.get('l_lexical_vp').y) * zoom,
        (sister.y - last.get('l_lexical_vp').y) * zoom, 'zoom preserves equal branch depth');
      assert.equal(JSON.stringify(record), original);
    });
  }

  const node = (id, children = []) => ({ id, label: 'XP', children });
  const forest = children => ({ id: 'workspace', label: '', replayOrigin: { kind: 'workspace' }, children });
  const step = (replayCanvasData, replayKind) => ({ replayFrameIndex: 0, replayCanvasData, replayKind });

  test('a temporary construction forest does not add a node to a completed single-tree budget', () => {
    const a = node('a'), b = node('b'), inner = node('inner', [a]), outer = node('outer', [inner, b]);
    const steps = [step(forest([inner, node('outer', [b])]), 'micro'), step(outer, 'macro')];
    assert.deepEqual(stageTreeLayoutSize(steps, 0, 100, 100), treeLayoutSize(4, 2, 100, 100));
  });

  test('genuine completed workspace forests retain their existing layout budget', () => {
    const canvas = forest([node('a'), node('b', [node('c')])]);
    const steps = [step(canvas, 'micro'), step(canvas, 'macro')];
    assert.deepEqual(stageTreeLayoutSize(steps, 0, 100, 100), treeLayoutSize(4, 2, 100, 100));
  });

  test('an unfinished sequence without a completed stage keeps its original forest budget', () => {
    const canvas = forest([node('a'), node('b')]);
    assert.deepEqual(stageTreeLayoutSize([step(canvas, 'micro')], 0, 100, 100), treeLayoutSize(3, 1, 100, 100));
  });

  test('review #8 preserves its completed layout dimensions after retaining the earlier IP branch', () => {
    const record = JSON.parse(fs.readFileSync(new URL('../fixtures/replay-regressions/adjunct-attachment-continuity.json', import.meta.url)));
    const steps = prepareReplay({ ...record, includePlayback: true }).playbackSteps;
    const completed = d3.hierarchy(steps.at(-1).replayCanvasData);
    assert.equal(completed.descendants().length, 44);
    assert.equal(d3.hierarchy(steps[43].replayCanvasData).descendants().length, 45,
      'the construction canvas needs a synthetic container while the wrapper is unbuilt');
    assert.deepEqual(stageTreeLayoutSize(steps, 4, 1600, 1100),
      treeLayoutSize(44, completed.height, 1600, 1100));
  });

  test('a shallow pending wrapper cannot compress an unchanged deeper sister in the completed tree', () => {
    const syntax = (id, children = [], word) => ({ id, label: 'XP', children, ...(word ? { word } : {}) });
    const deep = syntax('deep', [syntax('d1', [syntax('d2', [syntax('d3', [], 'one')])])]);
    const shallow = syntax('shallow', [syntax('v', [], 'two')]);
    const stage = workspaceForest => ({ statement: 'Extend a shallow branch.',
      stageRecord: 'The deep branch is unchanged.', relations: [], workspaceForest });
    const record = { sentence: 'one two too', derivationStages: [
      stage([syntax('p', [deep, shallow])]),
      stage([syntax('p', [deep, syntax('wrapper', [shallow, syntax('adj', [], 'too')])])])
    ] };
    const steps = prepareReplay({ ...record, includePlayback: true }).playbackSteps;
    const final = steps.at(-1), finalRoot = d3.hierarchy(final.replayCanvasData);
    assert(steps.some(step => step.replayFrameIndex === 1
      && d3.hierarchy(step.replayCanvasData).height > finalRoot.height),
    'the temporary forest has one extra container level');
    for (const direction of ['ltr', 'rtl']) {
      const sizeFor = stage => stageTreeLayoutSize(steps, stage, 1600, 1100);
      const size = sizeFor(1);
      const reservations = buildStageCoordinateReservations(steps, 1, size, sizeFor, direction);
      const expected = buildStageCoordinateReservations([final], 1, size);
      const actual = reservations.get(final.replayCanvasData);
      for (const node of finalRoot.descendants()) {
        assert.equal(actual.get(node.data.id).y, expected.get(final.replayCanvasData).get(node.data.id).y,
          `${node.data.id} keeps the completed tree's vertical geometry`);
      }
    }
  });

  test('a temporary construction container changes no intrinsic or retained subtree proportions', () => {
    const record = JSON.parse(fs.readFileSync(new URL('../fixtures/replay-regressions/wrapper-contour-reservation.json', import.meta.url)));
    const steps = prepareReplay({ ...record, includePlayback: true }).playbackSteps;
    const final = steps.at(-1);
    assert(steps.some(step => step.replayFrameIndex === 1 && step.replayPendingAttachmentNodeIds
      && step.replayCanvasData.replayOrigin?.kind === 'workspace'));
    for (const direction of ['ltr', 'rtl']) {
      const sizeFor = stage => stageTreeLayoutSize(steps, stage, 1600, 1100);
      const size = sizeFor(1);
      const actual = buildStageCoordinateReservations(steps, 1, size, sizeFor, direction).get(final.replayCanvasData);
      const local = buildStageCoordinateReservations(steps, 1, size, undefined, direction).get(final.replayCanvasData);
      const expected = buildStageCoordinateReservations([final], 1, size).get(final.replayCanvasData);
      for (const [id] of actual) {
        assert(Math.abs(local.get(id).x - expected.get(id).x) < 1e-8,
          `${id}: the temporary construction container must not change completed stage-local coordinates`);
      }
      // Joining forks may need room for earlier, still separate inputs. Compare
      // the retained components themselves, rather than a new parent's spacing
      // against a drawing that never contained those construction clearances.
      const initial = steps.find(step => step.replayKind === 'macro');
      const before = buildStageCoordinateReservations(steps, 0, sizeFor(0), sizeFor, direction).get(initial.replayCanvasData);
      const finalAuthored = new Map(d3.hierarchy(record.derivationStages.at(-1).workspaceForest[0]).descendants().map(node => [node.data.id, node.data]));
      let retained = 0;
      for (const component of record.derivationStages[0].workspaceForest) {
        if (JSON.stringify(component) !== JSON.stringify(finalAuthored.get(component.id))) continue;
        retained++;
        for (const node of d3.hierarchy(component).descendants()) {
          const id = node.data.id, a = before.get(id), b = actual.get(id);
          assert(Math.abs(a.x - before.get(component.id).x - (b.x - actual.get(component.id).x)) < 1e-8,
            `${id}: the complete retained component keeps its horizontal shape`);
          assert(Math.abs(a.y - before.get(component.id).y - (b.y - actual.get(component.id).y)) < 1e-8,
            `${id}: the complete retained component keeps its vertical shape`);
        }
      }
      assert(retained >= 3, 'the guard must exercise complete independent inputs');
    }
  });

  for (const direction of ['ltr', 'rtl']) {
    test(`review #8, ${direction}: a pending adjunct wrapper adds no early branch rank`, () => {
      const record = JSON.parse(fs.readFileSync(new URL('../fixtures/replay-regressions/adjunct-attachment-continuity.json', import.meta.url)));
      const steps = prepareReplay({ ...record, includePlayback: true }).playbackSteps;
      const sizeFor = stage => stageTreeLayoutSize(steps, stage, 1600, 1100);
      const positions = frame => {
        const step = steps[frame - 1], size = sizeFor(step.replayFrameIndex);
        const reservations = buildStageCoordinateReservations(steps, step.replayFrameIndex, size, sizeFor, direction);
        const root = d3.hierarchy(step.replayCanvasData); applyVizIds(root);
        const visible = new Set(step.replayVisibleNodeIds);
        return new Map(layoutSyntaxTree(root, size, direction, reservations.get(step.replayCanvasData), visible)
          .descendants().filter(node => visible.has(getNodeId(node))).map(node => [getNodeId(node), node]));
      };
      for (const frame of [35, 43, 44, 46]) {
        const nodes = positions(frame);
        assert.equal(nodes.get('subjB').y, nodes.get('ibarB').y, `frame ${frame}: current sisters share one rank`);
      }
      const previous = positions(43), before = positions(46), after = positions(47);
      for (const [id, point] of previous) {
        assert.equal(before.get(id).x, point.x, `${id} keeps its x across the construction boundary`);
        assert.equal(before.get(id).y, point.y, `${id} keeps its y across the construction boundary`);
      }
      // The new wrapper adds its level only at the merge. The smaller side of the
      // insertion moves (planReplayRows): the predicate drops a row, or, as the
      // larger side, keeps its row while its sister rises.
      const dy = after.get('ibarB').y - before.get('ibarB').y;
      if (dy > 0) assert.equal(after.get('subjB').y, before.get('subjB').y, 'a dropping predicate leaves its sister in place');
      else assert(dy === 0 && after.get('subjB').y < before.get('subjB').y, 'a holding predicate lets its sister rise');
      for (const node of before.get('ibarB').descendants()) {
        assert(Math.abs(after.get(getNodeId(node)).y - node.y - dy) < 1e-8,
          'the existing predicate translates as a whole and preserves its internal branch lengths');
      }
    });
  }
});
