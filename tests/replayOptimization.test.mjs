import { collectVisibleReplayOvertTokenCounts } from '../replay/playbackVisibility.ts';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  applyPreFrontingSentenceInitialCasing,
  hasDeterminerNominalComplement,
  maybeLowercaseSentenceInitialFunctionSurface
} from '../replay/replayCasing.ts';
import { prepareReplay } from '../replay/prepareReplay.ts';
import { collectPronouncedLeafNodeIdsInOrder, findNodeByIdInForest } from '../replay/syntaxForest.ts';
import { boundedStringTransform } from '../replay/boundedStringTransform.ts';
import { normalizeTier2Synonym } from '../replay/relations/tier2Synonyms.ts';

const counts = (tree, ids) => collectVisibleReplayOvertTokenCounts({
  replayCanvasData: tree, replayVisibleNodeIds: ids
});
const leaf = (id, word = 'the') => ({ id, label: word, word });
const freeze = value => {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
};

test('casing preserves inherited silence, future layout hiding and exact target ownership', () => {
  const tree = { id: 'root', label: 'CP', children: [
    { id: 'future-copy', label: 'P', replayLayoutOnly: true, children: [{ ...leaf('future-word', 'To'), replayLayoutOnly: true }] },
    { id: 'future', label: 'P', replayOrigin: { kind: 'layout' }, children: [leaf('f', 'To')] },
    { id: 'lower', label: 'P', silent: true, children: [leaf('l', 'To')] },
    { id: 'higher', label: 'P', children: [leaf('h', 'to')] }
  ] };
  const input = freeze([{ operation: 'Select', targetNodeId: 'higher', targetLabel: 'to', replayCanvasData: tree }]);
  const [result] = applyPreFrontingSentenceInitialCasing(input, 'To town');
  assert.deepEqual(result.replayCanvasData.children.map(n => n.children[0].word), ['To', 'To', 'to', 'To']);
  assert.equal(result.targetLabel, 'To');
  assert.equal(tree.children[2].children[0].word, 'To');
  assert.equal(tree.children[3].children[0].word, 'to');
});

test('visible token counts deduplicate overlapping subtrees and preserve unnamed-leaf multiplicity', () => {
  const tree = { id: 'root', label: 'XP', children: [{ id: 'p', label: 'DP', children: [
    { ...leaf('ada', 'Ada'), aliasIds: ['alias'] }, leaf('ben', 'Ben'), leaf('', 'word')
  ] }] };
  assert.deepEqual([...counts(tree, ['root', 'p', 'ada', 'alias', 'ben'])], [['ada', 1], ['ben', 1], ['word', 2]]);
  assert.deepEqual([...counts(tree, ['p', 'ben'])], [['ben', 1], ['word', 1]]);
});

test('feature annotations do not disable position-sensitive casing or change authored labels', () => {
  for (const label of ['D', 'D[+wh]', 'D [wh] [case:acc]']) {
    const tree = { id: 'root', label: 'VP', children: [
      { id: 'verb', label: 'V', children: [leaf('v', 'buy')] },
      { id: 'object', label: 'DP', children: [
        { id: 'det', label, children: [leaf('d', 'Which')] },
        { id: 'noun', label: 'N', children: [leaf('n', 'book')] }
      ] }
    ] };
    const input = freeze([{ operation: 'Select', targetNodeId: 'd', targetLabel: 'Which', replayCanvasData: tree }]);
    const [result] = applyPreFrontingSentenceInitialCasing(input, 'Which book');
    assert.equal(result.replayCanvasData.children[1].children[0].children[0].word, 'which');
    assert.equal(result.replayCanvasData.children[1].children[0].label, label);
    assert.equal(tree.children[1].children[0].children[0].word, 'Which');
  }
});

test('a standalone nominal preserves authored capitals before and after movement, even with tokenIndex zero', () => {
  for (const word of ['Mia', 'I']) {
    for (const tokenIndex of [undefined, 0]) {
      const nominal = { id: 'nominal', label: 'D[person:3]', children: [{ ...leaf('name', word), tokenIndex }] };
      const verb = { id: 'verb', label: 'V', children: [leaf('v', 'seems')] };
      const input = freeze([
        { operation: 'Select', targetNodeId: 'name', targetLabel: word, sourceLabels: [word],
          replayCanvasData: { id: 'root', label: 'VP', children: [verb, nominal] } },
        { operation: 'Move', targetNodeId: 'name', targetLabel: word,
          replayCanvasData: { id: 'root', label: 'TP', children: [nominal, verb] } }
      ]);
      const result = applyPreFrontingSentenceInitialCasing(input, `${word} seems ...`);
      assert.equal(result[0].replayCanvasData.children[1].children[0].word, word);
      assert.equal(result[0].targetLabel, word);
      assert.deepEqual(result[0].sourceLabels, [word]);
      assert.equal(result[1].replayCanvasData.children[0].children[0].word, word);
      assert.equal(maybeLowercaseSentenceInitialFunctionSurface({
        surface: word, sentenceInitialSurface: word, parentLabel: nominal.label,
        visibleOvertLeafIds: ['v', 'name'], nodeId: 'name'
      }), word, 'the renderer uses the same lexical-casing rule');
    }
  }
});

test('an explicitly wh-marked nominal loses sentence casing in its lower position', () => {
  const nominal = { id: 'nominal', label: 'D[wh, Q]', children: [leaf('word', 'What')] };
  const verb = { id: 'verb', label: 'V', children: [leaf('v', 'repaired')] };
  const input = freeze([
    { operation: 'LexicalSelect', targetNodeId: 'word', targetLabel: 'What', sourceLabels: ['What'],
      replayCanvasData: { id: 'root', label: 'V', children: [verb, nominal] } },
    { operation: 'Move', targetNodeId: 'word', targetLabel: 'What',
      replayCanvasData: { id: 'root', label: 'C', children: [nominal, verb] } }
  ]);
  const [before, after] = applyPreFrontingSentenceInitialCasing(input, 'What was repaired?');
  assert.equal(before.targetLabel, 'what');
  assert.equal(before.replayCanvasData.children[1].children[0].word, 'what');
  assert.deepEqual(before.sourceLabels, ['what']);
  assert.equal(after.targetLabel, 'What');
  assert.equal(nominal.children[0].word, 'What');
  assert.equal(maybeLowercaseSentenceInitialFunctionSurface({
    surface: 'What', sentenceInitialSurface: 'What', parentLabel: nominal.label,
    visibleOvertLeafIds: ['v', 'word'], nodeId: 'word'
  }), 'what');
});

test('a bare D pronoun or expletive loses sentence casing where it is not first, while names and I keep theirs', () => {
  const verb = { id: 'verb', label: 'V', children: [leaf('v', 'seem')] };
  for (const [word, expected] of [['There', 'there'], ['It', 'it'], ['They', 'they'], ['Nobody', 'nobody'],
    ['Which', 'which'], ['One', 'one'], ['Some', 'some'], ['Neither', 'neither'], ['Mine', 'mine'],
    ['John', 'John'], ['Mia', 'Mia'], ['I', 'I']]) {
    for (const label of ['D', 'D[person:3]']) {
      const nominal = { id: 'nominal', label, children: [leaf('word', word)] };
      const input = freeze([
        { operation: 'LexicalSelect', targetNodeId: 'word', targetLabel: word, sourceLabels: [word],
          replayCanvasData: { id: 'root', label: 'VP', children: [verb, nominal] } },
        { operation: 'Move', targetNodeId: 'word', targetLabel: word,
          replayCanvasData: { id: 'root', label: 'TP', children: [nominal, verb] } }
      ]);
      const [before, after] = applyPreFrontingSentenceInitialCasing(input, `${word} seem ...`);
      assert.equal(before.replayCanvasData.children[1].children[0].word, expected, `${word} under ${label} after the verb`);
      assert.equal(before.targetLabel, expected);
      assert.deepEqual(before.sourceLabels, [expected]);
      assert.equal(after.replayCanvasData.children[0].children[0].word, word, `${word} keeps sentence casing when first`);
      assert.equal(maybeLowercaseSentenceInitialFunctionSurface({
        surface: word, sentenceInitialSurface: word, parentLabel: label,
        visibleOvertLeafIds: ['v', 'word'], nodeId: 'word'
      }), expected, 'the renderer uses the same lexical-casing rule');
      assert.equal(maybeLowercaseSentenceInitialFunctionSurface({
        surface: word, sentenceInitialSurface: word, parentLabel: label,
        visibleOvertLeafIds: ['word', 'v'], nodeId: 'word'
      }), word, 'the first visible word keeps sentence casing');
    }
  }
});

test('the expletive There is lowercase after seem until it raises', () => {
  const fixture = JSON.parse(readFileSync(new URL('../fixtures/replay-regressions/renamed-continuing-nominal.json', import.meta.url), 'utf8'));
  const steps = prepareReplay({ ...fixture, includePlayback: true }).playbackSteps;
  const pronounced = step => collectPronouncedLeafNodeIdsInOrder(step.replayCanvasData)
    .filter(id => !step.replayVisibleNodeIds || step.replayVisibleNodeIds.includes(id))
    .map(id => findNodeByIdInForest([step.replayCanvasData], id)?.word);
  const raised = steps.findIndex(step => step.replayFrameIndex === 4);
  const beforeRaising = steps.slice(0, raised).map(pronounced).filter(words => words.includes('seem'));
  assert.ok(beforeRaising.length > 0);
  for (const words of beforeRaising)
    assert.deepEqual(words.slice(0, 2), ['seem', 'there'], words.join(' '));
  assert.deepEqual(pronounced(steps.at(-1)).slice(0, 2), ['There', 'seem']);
});

test('a determiner with a nominal complement still loses sentence casing before fronting in either notation', () => {
  for (const label of ['D', 'DP', "D'"]) {
    const determiner = { id: 'd', label: 'D[wh]', children: [leaf('w', 'Which')] };
    const phrase = { id: 'p', label, children: [determiner, { id: 'n', label: 'NP', children: [leaf('book', 'book')] }] };
    assert.equal(hasDeterminerNominalComplement(determiner, phrase), true);
    const [before, after] = applyPreFrontingSentenceInitialCasing([
      { replayCanvasData: { id: 'root', label: 'V', children: [leaf('buy', 'buy'), phrase] } },
      { replayCanvasData: { id: 'root', label: 'CP', children: [phrase, leaf('buy', 'buy')] } }
    ], 'Which book');
    assert.equal(before.replayCanvasData.children[1].children[0].children[0].word, 'which');
    assert.equal(after.replayCanvasData.children[0].children[0].children[0].word, 'Which');
  }
});

test('visible token lookup preserves first-preorder ID and alias matches', () => {
  const tree = { id: 'root', children: [
    { ...leaf('first', 'Ada'), aliasIds: ['second'] }, leaf('second', 'Ben')
  ] };
  assert.deepEqual([...counts(tree, ['second'])], []);
  assert.deepEqual([...counts(tree, ['root', 'first', 'second'])], [['ada', 1], ['ben', 1]]);
});

test('visible token accounting does bounded lookup work across a deep tree', () => {
  let reads = 0, tree;
  const ids = [];
  const node = (id, extra) => {
    ids.push(id);
    return { ...extra, get id() { reads++; return id; } };
  };
  for (let i = 0; i < 80; i++) {
    const word = node(`w${i}`, { label: 'word', word: 'word' });
    tree = tree ? node(`p${i}`, { label: 'XP', children: [tree, word] }) : word;
  }
  const result = counts(tree, ids);
  assert.equal(result.get('word'), 80);
  assert.ok(reads < ids.length * 8, `${reads} ID reads for ${ids.length} nodes`);
});

test('interpreted relations are reused only within their own preparation', () => {
  const tree = { id: 'n', label: 'N', word: 'word' };
  const stages = [0, 1, 2].map(i => ({
    statement: `Stage ${i}`, stageRecord: 'Test record.', workspaceForest: [tree],
    relations: [{ relation: 'Context', anchors: { participant: 'n' }, values: { note: 'original' } }]
  }));
  const input = { derivationStages: stages, sentence: 'word', includePlayback: true };
  const first = prepareReplay(input);
  stages[0].relations[0].values.note = 'changed';
  const saved = JSON.stringify(first);
  const second = prepareReplay(input);
  assert.notDeepEqual(first.playbackSteps, second.playbackSteps);
  assert.equal(JSON.stringify(first), saved, 'a later preparation cannot mutate the earlier result');
  assert.ok(second.committedDerivationVisualLinks.some(link => link.values?.note === 'changed'));
});

test('string cache keeps exact keys and empty results, with bounded retention', () => {
  const calls = [];
  const normalize = boundedStringTransform(value => { calls.push(value); return value.trim(); }, 2);
  assert.equal(normalize(' '), '');
  assert.equal(normalize(' '), '');
  assert.equal(normalize(' a '), 'a');
  assert.deepEqual(calls, [' ', ' a ']);
  assert.equal(normalize('a'), 'a', 'different input strings remain distinct cache keys');
  assert.equal(normalize('a'), 'a');
  assert.equal(normalize(' '), '', 'eviction changes work, never the result');
  assert.deepEqual(calls, [' ', ' a ', 'a', ' '], 'exceeding capacity releases earlier entries');
  for (const capacity of [0, -1, 1.5, Infinity])
    assert.throws(() => boundedStringTransform(value => value, capacity), RangeError);
});

test('synonym memoization preserves Unicode normalization and each input coercion', () => {
  const cases = new Map([
    ['  ＣａｓｅAssignment  ', 'case assignment'], ['HTTPServer_ID', 'http server id'],
    ['nominal-genitive_licensing', 'nominal genitive licensing'], ['  ΦValue\tAGREE  ', 'φ value agree'],
    ['', ''], [null, ''], [undefined, ''], [12, '12']
  ]);
  for (let pass = 0; pass < 2; pass++) for (const [input, expected] of cases)
    assert.equal(normalizeTier2Synonym(input), expected);
  let coercions = 0;
  const value = { toString: () => (++coercions === 1 ? 'CaseAssignment' : 'PhiAgree') };
  assert.equal(normalizeTier2Synonym(value), 'case assignment');
  assert.equal(normalizeTier2Synonym(value), 'phi agree');
  for (let i = 0; i < 2050; i++) normalizeTier2Synonym(`authoredRole${i}`);
  for (const [input, expected] of cases) assert.equal(normalizeTier2Synonym(input), expected);
});

test('oversized string keys and results do not occupy cache capacity', () => {
  let calls = 0;
  const oversized = 'X'.repeat(4097);
  const transform = boundedStringTransform(value => { calls++; return value === 'expand' ? oversized : value; }, 1);
  assert.equal(transform('kept'), 'kept');
  for (let pass = 0; pass < 2; pass++) {
    assert.equal(transform(oversized), oversized);
    assert.equal(transform('expand'), oversized);
    assert.equal(transform('kept'), 'kept');
  }
  assert.equal(calls, 5, 'oversized results are recalculated while the small entry remains cached');
  assert.equal(normalizeTier2Synonym(oversized), oversized.toLowerCase());
});
