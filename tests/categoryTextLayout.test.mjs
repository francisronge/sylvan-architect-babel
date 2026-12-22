import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import { categoryTextLayout } from '../replay/categoryTextLayout.ts';
import { measureCategoryText } from './helpers/visualFontMetrics.mjs';
import { checkLabelTypography } from './helpers/visualRules.mjs';
import { authoredDeterminerHasNominalComplement } from '../replay/replayCasing.ts';
import { isPhrasalReplayMovement } from '../replay/movementLinks.ts';
import { readCategoryLabel } from '../replay/categoryLabel.ts';
import { recoverMovementEvidence } from '../replay/relations/movementEvidence.ts';
import { readStructuralProjections, writesProjectionLevels } from '../replay/projectionStructure.ts';
import { readStructuralHeads } from '../replay/structuralHeads.ts';
import { structuralSignature } from '../replay/relations/structuralSignature.ts';
import { readFileSync } from 'node:fs';
import { prepareReplay } from '../replay/prepareReplay.ts';

// The lines spell the text in order; a break consumes only whitespace.
const assertSpells = (lines, text) => {
  let rest = text;
  lines.forEach((line, index) => {
    if (index > 0) rest = rest.trimStart();
    assert(rest.startsWith(line), `${JSON.stringify(lines)} does not spell ${JSON.stringify(text)}`);
    rest = rest.slice(line.length);
  });
  assert.equal(rest, '');
};

test('long categories wrap to measured width without losing text or changing short notation', () => {
  const measure = s => [...s].length * 20;
  for (const text of ['V[past, third-person feminine singular]', 'D[proper name, third-person feminine singular]', '日本語のとても長いラベルをここに書きます'.repeat(2), 'N[e\u0301e\u0301e\u0301]'.repeat(8)]) {
    const layout = categoryTextLayout(text, measure);
    assert.equal(layout.lines.join(''), text);
    assert(layout.lines.every(line => measure(line) <= 380));
    assert(layout.lines.every(line => !/^\p{M}/u.test(line)), 'never split a combining sequence');
    assert(layout.lines.length > 1);
  }
  assert.deepEqual(categoryTextLayout('V′', measure).lines, ['V′']);
  const unevenMeasure = s => [...s].reduce((n, c) => n + (c === 'W' ? 50 : 5), 0);
  const uneven = categoryTextLayout('x WWWWWWWWWWWWWWWW', unevenMeasure);
  assert.equal(uneven.lines.join(''), 'x WWWWWWWWWWWWWWWW');
  assert(uneven.lines.every(line => unevenMeasure(line) <= 380));
});

test('a closing mark hangs past the width instead of starting a line, and a word breaks before its bracket', () => {
  const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  const measure = s => [...graphemes.segment(s)].length * 22;
  const lines = text => categoryTextLayout(text, measure).lines;
  // When only the closing mark overflows, it hangs by its own width.
  assert.deepEqual(lines('Coord[alternative]'), ['Coord[alternative]']);
  assert.equal(categoryTextLayout('Coord[alternative]', measure).width, 396);
  assert.deepEqual(lines('ChangeOfStateHead\u2032'), ['ChangeOfStateHead\u2032']);
  const comma = lines('Asp\u2070+Pred+v+V[PST, 3SG]');
  assert.equal(comma.length, 2);
  assert.equal(comma[0], 'Asp\u2070+Pred+v+V[PST,');
  // A space break needs no hanging mark.
  assert.deepEqual(lines('V [raised, finite]'), ['V [raised, ', 'finite]']);
  // A word that overflows breaks before a bracket group that fits on its own line.
  assert.deepEqual(lines('Neg[interrogatives]'), ['Neg', '[interrogatives]']);
  assert.deepEqual(lines('ChangeOfStateParticleHead'), ['ChangeOfStatePart', 'icleHead']);
  // A bracket group too wide for a line of its own keeps the existing grapheme break.
  assert.deepEqual(lines('C[interrogativeness]'), ['C[interrogativene', 'ss]']);
  // Space and comma breaks keep their existing positions.
  assert.deepEqual(lines('C[alternative question]'), ['C[alternative ', 'question]']);
  assert.deepEqual(lines('V[past, third-person feminine singular]'), ['V[past, ', 'third-person ', 'feminine ', 'singular]']);
  const accented = 'e\u0301'.repeat(17) + '\u2032';
  assert.deepEqual(lines(accented), [accented]);
  // Rather than split the word and leave a remnant, the group moves down whole
  // and its closing mark hangs.
  assert.deepEqual(lines(`X[${'e\u0301'.repeat(16)}]`), ['X', `[${'e\u0301'.repeat(16)}]`]);
});

test('a straight double quote after text closes it, so it hangs instead of starting a line', () => {
  const measure = text => [...text].length * 22;
  // Seventeen graphemes fill the 380-unit line; the eighteenth overflows.
  assert.deepEqual(categoryTextLayout('"abcdefghijklmnop"', measure).lines, ['"abcdefghijklmnop"']);
  assert.deepEqual(categoryTextLayout('abcdefghijklmnopq"', measure).lines, ['abcdefghijklmnopq"']);
  // After a space it opens, and its quotation may start the next line.
  assert.deepEqual(categoryTextLayout('abcdefghijklmnopq "x"', measure).lines, ['abcdefghijklmnopq', '"x"']);
  assert.deepEqual(categoryTextLayout('abc "defghijklmnopq"', measure).lines, ['abc ', '"defghijklmnopq"']);
});

test('a hyphenated word breaks after its hyphen rather than inside either word', () => {
  const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  const measure = s => [...graphemes.segment(s)].length * 22;
  const lines = text => categoryTextLayout(text, measure).lines;
  assert.deepEqual(lines('T[personal-infinitive]'), ['T[personal-', 'infinitive]']);
  assert.deepEqual(lines('T[personal\u2010infinitive]'), ['T[personal\u2010', 'infinitive]']);
  assert.deepEqual(lines('V[unaccusative, personal-infinitive]'), ['V[unaccusative, ', 'personal-', 'infinitive]']);
  assert.deepEqual(lines('T[persone\u0301-infinitive]'), ['T[persone\u0301-', 'infinitive]']);
  // A later hyphen wins over an earlier bracket break.
  assert.deepEqual(lines('Asp[non-progressive]'), ['Asp[non-', 'progressive]']);
  // Both words stay whole although the hyphen break adds a line.
  assert.deepEqual(lines('T[finite, indirect-evidential, agreement]'), ['T[finite, ', 'indirect-', 'evidential, ', 'agreement]']);
  // A hyphenated word followed by the overflowing space is already a whole word.
  assert.equal(lines('Experiencer-voice head')[0], 'Experiencer-voice');
  // A minus feature value is not a word-joining hyphen, so it never ends a line on its own.
  assert.deepEqual(lines('Neg[-interrogatives]'), ['Neg', '[-interrogatives]']);
});

test('saved labels end lines between words and never leave a remnant line', () => {
  const lines = text => categoryTextLayout(text, measureCategoryText).lines;
  const findings = wrapped => checkLabelTypography({ texts: [{ id: 'label', kind: 'category', lines: wrapped, boxes: [] }] });
  // These saved labels were split inside a word or left at most two graphemes on their last line.
  for (const [text, expected] of [
    ['D\u2070 [relative, class 7]', ['D\u2070 [relative, ', 'class 7]']],
    ['DP [relative, class 7]', ['DP [relative, ', 'class 7]']],
    ['T: perfect/completive', ['T: perfect/', 'completive']],
    ['Num\u2070 [cardinal\u2013classifier]', ['Num\u2070 [cardinal\u2013', 'classifier]']],
    ['Asp[perfect/completive]', ['Asp[perfect/', 'completive]']],
    ['Appl[recipient/beneficiary]', ['Appl[recipient/', 'beneficiary]']],
    ['T [anterior/perfective, adnominal]', ['T [anterior/', 'perfective, ', 'adnominal]']],
    ['v: external-argument constituent', ['v: external-', 'argument ', 'constituent']]
  ]) {
    assert.deepEqual(lines(text), expected, text);
    assert.deepEqual(findings(expected), [], text);
  }
});

test('a word that fits on a line stays whole even when that adds a line', () => {
  const lines = text => categoryTextLayout(text, measureCategoryText).lines;
  const findings = wrapped => checkLabelTypography({ texts: [{ id: 'label', kind: 'category', lines: wrapped, boxes: [] }] });
  // Each saved label split a word, because keeping it whole needs one more line.
  for (const [text, expected] of [
    ['V[gerund-participle, transitive]', ['V[gerund-', 'participle, ', 'transitive]']],
    ['V[gerund-participle, absolute]', ['V[gerund-', 'participle, ', 'absolute]']],
    ['Mod[circumstantial possibility]', ['Mod', '[circumstantial ', 'possibility]']],
    ['NP[supplementary CP adjunction]', ['NP', '[supplementary ', 'CP adjunction]']],
    ['v[transitive, external-argument-introducing]', ['v[transitive, ', 'external-', 'argument-', 'introducing]']],
    ['v [transitive; external-argument introducer]', ['v [transitive; ', 'external-', 'argument ', 'introducer]']]
  ]) {
    assert.deepEqual(lines(text), expected, text);
    assert.deepEqual(findings(expected), [], text);
  }
  // Only a word wider than a line on its own splits, and it adds no line for that.
  assert.deepEqual(lines('ChangeOfStateParticleHead'), ['ChangeOfStatePa', 'rticleHead']);
  assert.deepEqual(lines('Mod[circumstantialpossibility]'), ['Mod[circumstanti', 'alpossibility]']);
});

test('no line is blank: spaces that would fill a line alone are the break between its neighbours', () => {
  const inked = (text, measure) => {
    const { lines } = categoryTextLayout(text, measure);
    assertSpells(lines, text);
    assert(lines.every(line => line.trim()), `${JSON.stringify(lines)} has a blank line`);
    return lines;
  };
  // Each of these left a line holding only a space.
  assert.deepEqual(inked('Mod[circumstantial interpretation]'), ['Mod', '[circumstantial', 'interpretation]']);
  assert.deepEqual(inked('Mod[circumstantial interpretations]'), ['Mod', '[circumstantial ', 'interpretations]']);
  assert.deepEqual(inked('C [declarative, topic-compatible]'), ['C [declarative, ', 'topic-', 'compatible]']);
  assert.deepEqual(inked('C[interrogativeness, uninterpretability]', measureCategoryText),
    ['C', '[interrogativeness,', 'uninterpretability]']);
  // Spaces at either end of a label stay on the line next to them.
  assert.deepEqual(inked('interrogatives  '), ['interrogatives  ']);
  assert.deepEqual(inked('  interrogatives'), ['  interrogatives']);
});

test('no wrapped line starts with the space that overflowed the line before', () => {
  const lines = text => {
    const wrapped = categoryTextLayout(text, measureCategoryText);
    assert(wrapped.lines.every((line, index) => index === 0 || !/^\s/u.test(line)), `${JSON.stringify(wrapped.lines)} starts a line with a space`);
    assertSpells(wrapped.lines, text);
    assert.equal(wrapped.width, Math.max(...wrapped.lines.map(measureCategoryText)));
    return wrapped.lines;
  };
  // Saved labels whose later line began with the space after a comma or a word.
  assert.deepEqual(lines('I\u2070[+finite, present, nominative]'), ['I\u2070[+finite, present,', 'nominative]']);
  assert.deepEqual(lines('Neg[interpretable negation]'), ['Neg[interpretable', 'negation]']);
  assert.deepEqual(lines('AgrO, abstract object-agreement head'), ['AgrO, abstract ', 'object-agreement', 'head']);
  assert.deepEqual(lines('I\u2070 [finite, nonpast, progressive, agreement 3SG]'),
    ['I\u2070 [finite, nonpast,', 'progressive, ', 'agreement 3SG]']);
  // The whole run of spaces is the break, not only the one that overflowed.
  assert.deepEqual(lines('Neg[interpretable  negation]'), ['Neg[interpretable', 'negation]']);
});

test('joining blank lines takes no measurements beyond the lines it paints', () => {
  let probes = 0;
  const measure = text => { probes++; return measureCategoryText(text); };
  assert.deepEqual(categoryTextLayout('T[uninterpretable, perfect/completive]', measure).lines,
    ['T[uninterpretable,', 'perfect/', 'completive]']);
  assert.equal(probes, 50);
});

test('a slash or dash break replaces a split word, even when it adds a line', () => {
  const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  const measure = s => [...graphemes.segment(s)].length * 22;
  const lines = text => categoryTextLayout(text, measure).lines;
  assert.deepEqual(lines('Asp[perfective/imperfective]'), ['Asp[perfective/', 'imperfective]']);
  assert.deepEqual(lines('Num[cardinal\u2014classifier]'), ['Num[cardinal\u2014', 'classifier]']);
  assert.deepEqual(lines('T[finite/nonfinite, agreement]'), ['T[finite/', 'nonfinite, ', 'agreement]']);
  assert.deepEqual(lines('Num[cardinal\u2014classifier, plural]'), ['Num[cardinal\u2014', 'classifier, ', 'plural]']);
  // A later break after the slash fills the first line instead of leaving the head symbol alone.
  assert.deepEqual(lines('T: perfect/completive'), ['T: perfect/', 'completive']);
  // A line never ends on a slash that does not join two words.
  assert.deepEqual(lines('Neg[/interrogativeness]'), ['Neg[/interrogativ', 'eness]']);
  // Clean wrappings keep their established breaks.
  assert.deepEqual(lines('V[past, third-person feminine singular]'), ['V[past, ', 'third-person ', 'feminine ', 'singular]']);
});

test('a label that would need more than four lines widens them, up to twice the width, instead of pushing its sisters down a row', () => {
  const lines = text => categoryTextLayout(text, measureCategoryText).lines;
  // Both saved labels took five lines at the normal width, which lowered their sisters' row.
  assert.deepEqual(lines('T[finite; evidential-anterior; agreement:3sg; subject-edge]'),
    ['T[finite; ', 'evidential-anterior; ', 'agreement:3sg; ', 'subject-edge]']);
  assert.deepEqual(lines('I\u2070 [finite, perfective/past, third-person masculine singular]'),
    ['I\u2070 [finite, ', 'perfective/past, ', 'third-person ', 'masculine singular]']);
  // Four lines at the normal width stay as they are.
  assert.deepEqual(lines('v[transitive, external-argument-introducing]'), ['v[transitive, ', 'external-', 'argument-', 'introducing]']);
  // A wider wrapping is taken only if it splits no more words than the normal one.
  assert.deepEqual(lines('Fin(antipassivization\u00b7causative\u00b7irrealis\u00b7+definite\u00b7agreement:3sg\u27e9'),
    ['Fin', '(antipassivization\u00b7caus', 'ative\u00b7irrealis\u00b7+definite\u00b7', 'agreement:3sg\u27e9']);
  // A label that needs more than four lines even at twice the width keeps its
  // normal wrapping, without measuring widths four lines could never fill.
  let probes = 0;
  const measure = s => { probes++; return [...s].length * 20; };
  const long = `V[${Array.from({ length: 24 }, (_, index) => `feature${index}`).join(', ')}]`;
  const kept = categoryTextLayout(long, measure);
  assertSpells(kept.lines, long);
  assert(kept.lines.length > 4);
  assert(kept.lines.every(line => measure(line.trimEnd()) <= 380));
  assert(probes < 400, `${probes} measurements`);
});

test('a selected determiner retains its authored nominal context before its projection exists', () => {
  const forest = [{ id: 'phrase', label: 'D', children: [
    { id: 'determiner', label: 'D[negative]', word: 'No' }, { id: 'noun', label: 'N', word: 'student' }
  ] }];
  const selected = { id: 'selected', label: 'No', word: 'No', replayOrigin: { kind: 'lexical', authoredId: 'determiner' } };
  const projected = { id: 'terminal', label: 'No', word: 'No', replayOrigin: { kind: 'word', ownerId: 'determiner' } };
  assert.equal(authoredDeterminerHasNominalComplement(forest, selected), true);
  assert.equal(authoredDeterminerHasNominalComplement(forest, projected), true);
  assert.equal(authoredDeterminerHasNominalComplement([{ id: 'determiner', label: 'D', word: 'Mia' }], selected), false);
});

test('casing follows resolved phrasal movement regardless of the authored operation name', () => {
  for (const operation of ['subject Internal Merge', 'A previously unseen description']) {
    assert.equal(isPhrasalReplayMovement({ operation, trajectoryKind: 'phrasal' }), true);
    assert.equal(isPhrasalReplayMovement({ operation, trajectoryKind: 'head' }), false);
    assert.equal(isPhrasalReplayMovement({ operation }), false);
  }
});

test('wrapping reuse is isolated by font state and returned line arrays cannot corrupt later views', () => {
  const text = 'V[perfect, third-person feminine singular]';
  let probes = 0;
  const measure = value => { probes++; return [...value].length * 20; };
  const first = categoryTextLayout(text, measure), measured = probes;
  const expected = structuredClone(first);
  first.lines[0] = 'changed by caller'; first.width = -1;
  assert.deepEqual(categoryTextLayout(text, measure), expected);
  assert.equal(probes, measured, 'same immutable font state needs no repeated wrapping probes');
  let newProbes = 0;
  const wider = categoryTextLayout(text, value => { newProbes++; return [...value].length * 30; });
  assert.ok(newProbes > 0);
  assertSpells(wider.lines, text);
  assert.notDeepEqual(wider.lines, expected.lines);
});

test('Greek category symbols read as category notation, other scripts stay words', () => {
  for (const [label, kind, head] of [['Σ', 'head', 'Σ'], ['ΣP', 'phrase', 'Σ'], ['Σ′', 'bar', 'Σ'], ['Σ⁰', 'head', 'Σ'], ['Σ+C', 'head', 'Σ']]) {
    assert.equal(readCategoryLabel(label)?.kind, kind, label);
    assert.equal(readCategoryLabel(label)?.head, head, label);
  }
  for (const label of ['洗', 'mú', 'Σ phrase of negation']) assert.equal(readCategoryLabel(label), undefined, label);
});

// Opus n4-35 (Basque long ergative, claude-final-review opus-parts, stage 9):
// the polarity complex Σ raises to C. With Σ unread as a category, the moved
// complex had no head reading and the claim drew no path.
test('a Σ complex raising to C is head movement', () => {
  const leaf = (id, label, extra = {}) => ({ id, label, children: [], ...extra });
  const sigma = (id, silent) => silent ? leaf(id, 'Σ', { lineageId: 'sigma', silent: true })
    : { id, label: 'Σ', lineageId: 'sigma', children: [leaf('neg', 'Σ', { word: 'ez' }), leaf('aux', 'T', { word: 'du', lineageId: 'tense' })] };
  const tense = { id: 'tp', label: 'T', children: [leaf('v', 'V', { word: 'irakurri' }), leaf('aux2', 'T', { silent: true, lineageId: 'tense' })] };
  const prior = [{ id: 'c1', label: 'C', children: [leaf('c', 'C', { word: 'ela' }), { id: 'sigP', label: 'Σ', children: [sigma('sig'), tense] }] }];
  const current = [{ id: 'c1', label: 'C', children: [{ id: 'cx', label: 'C', children: [sigma('sig'), leaf('c', 'C', { word: 'ela' })] },
    { id: 'sigP', label: 'Σ', children: [sigma('sigT', true), structuredClone(tense)] }] }];
  const relation = { relation: 'head-movement', anchors: { mover: 'sig', lowerCopy: 'sigT', host: 'c', complex: 'cx' } };
  const { movement, failure } = recoverMovementEvidence(relation, current, prior);
  assert.equal(failure, undefined);
  assert.deepEqual([movement?.sourceNodeId, movement?.targetNodeId, movement?.trajectoryKind], ['sigT', 'sig', 'head']);
});

test('a starred strong-phase category reads as its category', () => {
  for (const [label, kind, head] of [['v*', 'head', 'v'], ['v*P', 'phrase', 'v'], ["v*'", 'bar', 'v'], ['v*′', 'bar', 'v'], ['v*+T', 'head', 'v'], ['v*[transitive]', 'head', 'v']]) {
    assert.equal(readCategoryLabel(label)?.kind, kind, label);
    assert.equal(readCategoryLabel(label)?.head, head, label);
  }
  for (const label of ['*', '*V', 'v**', 'v*P*']) assert.equal(readCategoryLabel(label), undefined, label);
});

// Opus n4-13 (French long relative, opus-final-20261027, stages 1, 6 and 8):
// lexical verbs raise into v* and the v* complex raises to T. With v* unread as
// a category, none of the three head movements drew a path.
test('a verb raising into a newly merged v* is head movement', () => {
  const leaf = (id, label, extra = {}) => ({ id, label, children: [], ...extra });
  const op = leaf('op', 'Op', { silent: true, lineageId: 'op' });
  const prior = [{ id: 'vp', label: 'VP', children: [leaf('lu', 'V', { word: 'lu', lineageId: 'lu' }), op] }];
  const current = [{ id: 'vstarP', label: 'v*P', children: [
    { id: 'vcx', label: 'v*', children: [leaf('lu', 'V', { word: 'lu', lineageId: 'lu' }), leaf('vstar', 'v*', { silent: true })] },
    { id: 'vp', label: 'VP', children: [leaf('luT', 'V', { silent: true, lineageId: 'lu' }), structuredClone(op)] }] }];
  const relation = { relation: 'head-movement', anchors: { mover: 'lu', trace: 'luT', host: 'vstar' } };
  const { movement, failure } = recoverMovementEvidence(relation, current, prior);
  assert.equal(failure, undefined);
  assert.deepEqual([movement?.sourceNodeId, movement?.targetNodeId, movement?.trajectoryKind], ['luT', 'lu', 'head']);
});

// Minimalist label notations the category reader once left unread or misread
// (minimalism audit, finding 5). Sources are in replay/categoryLabel.ts.
const leaf = (id, label, extra = {}) => ({ id, label, children: [], ...extra });
const node = (id, label, children, extra = {}) => ({ id, label, children, ...extra });
const find = (forest, id) => {
  for (const root of forest) {
    if (root.id === id) return root;
    const hit = find(root.children ?? [], id);
    if (hit) return hit;
  }
};
const reading = label => {
  const shape = readCategoryLabel(label);
  return shape && { kind: shape.kind, head: shape.head, labelling: shape.labelling, members: shape.members };
};

test('a shared-feature label reads as a phrase with no head category', () => {
  for (const label of ['⟨φ,φ⟩', '<φ,φ>', '⟨Q, Q⟩', '〈φ,φ〉', '⟨φ,φ⟩: subject agreement',
    '⟨uφ,uφ⟩', '⟨Focus, Focus⟩', '⟨Top,Top⟩', '⟨person,person⟩', '⟨iQ,iQ⟩'])
    assert.deepEqual(reading(label), { kind: 'phrase', head: '', labelling: 'shared-feature', members: [] }, label);
  for (const label of ['⟨φ,Q⟩', '⟨DP⟩', '⟨φ⟩', '⟨φ,φ'])
    assert.equal(readCategoryLabel(label), undefined, label);
});

test('a repeated category in angle brackets is an adjunction label with that category', () => {
  for (const [label, head] of [['⟨v,v⟩', 'v'], ['⟨v*, v*⟩', 'v'], ['<T,T>', 'T'], ['⟨C, C⟩', 'C']])
    assert.deepEqual(reading(label), { kind: 'head', head, labelling: undefined, members: [head] }, label);
  assert.equal(readCategoryLabel('⟨v,T⟩'), undefined);
});

test('set notation reads as an unlabelled phrase unless it may be a complex head or names its label', () => {
  for (const label of ['{T, vP}', '{DP, vP}', '{T[uφ:_], vP}', '{DP, {T, vP}}', '{⟨φ,φ⟩, CP}', '{<φ,φ>, CP}'])
    assert.deepEqual(reading(label), { kind: 'phrase', head: '', labelling: 'unlabelled', members: [] }, label);
  // {v, V} may be a complex head; {T, {T, vP}} is Chomsky's 1995 labelled set.
  for (const label of ['{v, V}', '{T, {T, vP}}', '{T, vP, DP}', '{the, cat}', '{uφ}', '{T, vP'])
    assert.equal(readCategoryLabel(label), undefined, label);
});

test('α, β, γ and δ are unlabelled objects, not heads of category α', () => {
  for (const label of ['α', 'β', 'γ', 'δ', 'α (unlabelled)'])
    assert.deepEqual(reading(label), { kind: 'phrase', head: '', labelling: 'unlabelled', members: [] }, label);
});

test('a root is an acategorial terminal and √P its phrase', () => {
  for (const label of ['√EAT', '√', '√eat[+V]', '√207', '√STOP', '√PUT'])
    assert.deepEqual(reading(label), { kind: 'head', head: '√', labelling: 'root', members: ['√'] }, label);
  assert.deepEqual(reading('√P'), { kind: 'phrase', head: '√', labelling: 'root', members: ['√'] });
  assert.deepEqual(reading('√′'), { kind: 'bar', head: '√', labelling: 'root', members: ['√'] });
  assert.deepEqual(reading('√EAT+v'), { kind: 'head', head: '√', labelling: 'root', members: ['√', 'v'] });
  assert.deepEqual(reading('v+√EAT'), { kind: 'head', head: 'v', labelling: undefined, members: ['v', '√'] });
});

test('features in braces annotate the category, as brackets do', () => {
  for (const [label, kind, head] of [['T{uφ}', 'head', 'T'], ['T{uφ, EPP}', 'head', 'T'], ['T{uφ}[past]', 'head', 'T'],
    ['v*{uφ}', 'head', 'v'], ['TP{uφ}', 'phrase', 'T'], ['T[uφ:_]', 'head', 'T']])
    assert.deepEqual(reading(label), { kind, head, labelling: undefined, members: [head] }, label);
});

// [⟨φ,φ⟩ she [T will [v she [v v eat]]]]: a labeling-algorithm clause in bare labels.
const labelledClause = () => [node('pair', '⟨φ,φ⟩', [
  leaf('subj', 'D', { word: 'she', lineageId: 'she' }),
  node('tp', 'T', [leaf('t', 'T{uφ}', { word: 'will' }),
    node('vp', 'v', [leaf('subjLow', 'D', { silent: true, lineageId: 'she' }),
      node('vbar', 'v', [leaf('v', 'v', { silent: true }), leaf('eat', 'V', { word: 'eat' })])])])])];

test('a shared-feature set is phrasal and keeps the bare structural reader', () => {
  const forest = labelledClause(), at = id => find(forest, id);
  assert.equal(writesProjectionLevels(forest), false, '⟨φ,φ⟩ writes no level, so structure decides');
  const levels = readStructuralProjections(forest);
  assert.equal(levels.minimal(at('pair')), false, 'a set of two phrases is not a head');
  assert.equal(levels.category(at('pair')), undefined);
  assert.equal(levels.maximal(at('tp')), true, 'T does not project the shared-feature set');
  assert.equal(levels.positionKind(at('subj')), 'phrasal', 'the subject is one of two phrases');
  assert.equal(levels.projects(at('t'), at('tp')), true, 'T{uφ} heads its projection');
  assert.equal(readStructuralHeads(forest).isHead(at('pair')), false);
});

test('an unlabelled α is not read as a head', () => {
  const forest = [node('alpha', 'α', [node('dp', 'D', [leaf('the', 'D', { word: 'the' }), leaf('cat', 'N', { word: 'cat' })]),
    node('vp', 'v', [leaf('v', 'v', { silent: true }), leaf('sleep', 'V', { word: 'sleeps' })])])];
  const levels = readStructuralProjections(forest);
  assert.equal(levels.minimal(forest[0]), false);
  assert.equal(levels.category(forest[0]), undefined);
  assert.equal(readStructuralHeads(forest).isHead(forest[0]), false);
});

test('two unlabelled sets never share a category', () => {
  const forest = [node('alpha', 'α', [node('set', '{DP, vP}', [leaf('d', 'DP', { word: 'it' }), leaf('vp', 'vP', { word: 'rains' })]),
    leaf('c', 'C', { word: 'that' })])];
  const facts = structuralSignature({ relation: { anchors: { inner: 'set' } }, currentForest: forest }).nodes.set;
  assert.equal(facts.sameCategoryAsParent, false);
  assert.equal(facts.segmentOfParent, false);
  assert.equal(facts.category, undefined);
});

test('a root raising into its categorizing v is head movement', () => {
  const prior = [node('vp', 'v', [leaf('v', 'v', { silent: true }), leaf('root', '√EAT', { word: 'eat', lineageId: 'eat' })])];
  const current = [node('vp', 'v', [node('vcx', 'v', [leaf('root', '√EAT', { word: 'eat', lineageId: 'eat' }), leaf('v', 'v', { silent: true })]),
    leaf('rootLow', '√EAT', { silent: true, lineageId: 'eat' })])];
  const relation = { relation: 'head-movement', anchors: { mover: 'root', lowerCopy: 'rootLow', host: 'v' } };
  const { movement, failure } = recoverMovementEvidence(relation, current, prior);
  assert.equal(failure, undefined);
  assert.deepEqual([movement?.sourceNodeId, movement?.targetNodeId, movement?.trajectoryKind], ['rootLow', 'root', 'head']);
});

describe('Replay prose category labels', () => {
  const fixture = JSON.parse(readFileSync(new URL('../fixtures/replay-regressions/unrendered-head-movement.json', import.meta.url), 'utf8'));

  const movementMoments = record => prepareReplay({ ...structuredClone(record), includePlayback: true }).playbackSteps
    .filter(step => step.replayKind === 'relation' && /head movement/u.test(step.operation))
    .map(step => {
      const key = `${step.replayRelationIdentity.stageIndex}:${step.replayRelationIdentity.relationIndex}`;
      return {
        key,
        arrows: (step.replayRelationLinks ?? []).filter(link => link.authoredRelationKey === key && link.renderFamily === 'trajectory')
          .map(link => `${link.trajectoryKind}:${link.sourceNodeId}->${link.targetNodeId}`),
        diagnostics: (step.movementDiagnostics ?? []).map(diagnostic => diagnostic.split(':')[0])
      };
    });
  const find = (nodes, id) => nodes.map(node => node.id === id ? node : find(node.children ?? [], id)).find(Boolean);

  test('head movement between prose-labelled heads draws a head arrow when the relation names its host', () => {
    assert.equal(readCategoryLabel('Honorific head: complex'), undefined, 'the labels spell no category notation');
    assert.deepEqual(movementMoments(fixture), [
      { key: '2:0', arrows: ['head:verbTrace->verbAtHonorific'], diagnostics: [] },
      // The moved complexes keep their phrasal reading: these two stages cannot
      // show that earlier head movement, rather than phrasal movement, built them.
      { key: '3:0', arrows: ['phrasal:honorificTrace->honorificAtInflection'], diagnostics: ['MOVEMENT_CONTEXT_UNPROVEN'] },
      { key: '4:0', arrows: ['phrasal:inflectionTrace->inflectionAtComplementizer'], diagnostics: ['MOVEMENT_CONTEXT_UNPROVEN'] }
    ]);
  });

  test('the prose-label structural reading needs an unchanged host in its slot and an explicitly named host', () => {
    const changed = structuredClone(fixture);
    const complex = find(changed.derivationStages[2].workspaceForest, 'honorificComplex');
    complex.children[1] = { ...complex.children[1], word: '시' };
    assert.deepEqual(movementMoments(changed)[0].arrows, [], 'a changed host proves no adjunction');
    const unnamed = structuredClone(fixture);
    delete unnamed.derivationStages[2].relations[0].anchors['host head'];
    assert.deepEqual(movementMoments(unnamed)[0], { key: '2:0', arrows: [], diagnostics: ['MOVEMENT_CONTEXT_UNRESOLVED'] },
      'the shape alone does not distinguish a phrase beside a bare head');
  });

  test('each member of a compound head may carry its own features', () => {
    assert.deepEqual(readCategoryLabel('Asp⁰[progressive]+Pred+v+V'),
      { category: 'Asp', head: 'Asp', kind: 'head', compound: true, members: ['Asp', 'Pred', 'v', 'V'] });
    assert.equal(readCategoryLabel('Asp⁰[progressive'), undefined, 'malformed notation stays uninterpreted');
  });

  const leaf = (id, label, extra = {}) => ({ id, label, ...extra });

  const recover = ({ relation, current, prior }) => {
    const result = recoverMovementEvidence(relation, current, prior);
    return result.movement ? `${result.movement.trajectoryKind}:${result.movement.sourceNodeId}->${result.movement.targetNodeId}` : result.failure;
  };
  const unproven = ({ relation, current, prior }) => recoverMovementEvidence(relation, current, prior).diagnostics
    .filter(diagnostic => diagnostic.startsWith('MOVEMENT_CONTEXT_UNPROVEN'));

  // A bare D merges beside an unchanged terminal T, in T's preceding slot, under
  // a new prose-labelled parent.
  const besideBareHead = ({ right = false, parentLabel = 'T-projection', landingLabel = 'D',
    host = leaf('t', 'T', { word: 'will' }), anchors = {} } = {}) => {
    const landing = leaf('dHigh', landingLabel, { word: 'she', lineageId: 'dChain' });
    const verb = leaf('v', 'V', { word: 'leave' });
    return {
      prior: [node('tp', 'TP', [host, node('vp', 'VP', [leaf('d', landingLabel, { word: 'she', lineageId: 'dChain' }), verb])])],
      current: [node('tp', 'TP', [node('tProj', parentLabel, right ? [host, landing] : [landing, host]),
        node('vp', 'VP', [leaf('dLow', landingLabel, { silent: true, lineageId: 'dChain' }), verb])])],
      relation: { relation: 'Subject movement to the specifier', anchors: { 'raised subject': 'dHigh', 'subject trace': 'dLow', ...anchors },
        priorAnchors: { 'movement source': 'd' } }
    };
  };

  test('a phrase beside a bare terminal head is not head adjunction without further head evidence', () => {
    for (const right of [false, true]) {
      assert.equal(recover(besideBareHead({ right })), 'MOVEMENT_CONTEXT_UNRESOLVED', `right=${right}`);
      assert.equal(recover(besideBareHead({ right, anchors: { 'landing site': 'tProj' } })), 'MOVEMENT_CONTEXT_UNRESOLVED');
      assert.equal(recover(besideBareHead({ right, anchors: { 'attracting head': 't' } })), 'MOVEMENT_CONTEXT_UNRESOLVED',
        'a phrasal attractor names no adjunction host');
    }
    const named = { 'host head': 't' };
    assert.equal(recover(besideBareHead({ host: node('t', 'T', [leaf('tSubject', 'DP', { word: 'it' }), leaf('tWord', 'T', { word: 'will' })]),
      anchors: named })), 'MOVEMENT_CONTEXT_UNRESOLVED', 'a host with syntactic children is not a bare head');
    assert.equal(recover(besideBareHead({ parentLabel: 'C', anchors: named })), 'MOVEMENT_CONTEXT_UNRESOLVED',
      'when every label reads as notation, the notation decides');
    assert.equal(recover(besideBareHead({ parentLabel: 'C: clitic cluster', anchors: named })), 'MOVEMENT_CONTEXT_UNRESOLVED',
      'an explicit host head of another category does not project the complex');
    for (const right of [false, true]) assert.equal(recover(besideBareHead({ right, anchors: named })), 'head:dLow->dHigh',
      'an explicitly named host proves the adjunction');
  });

  test('the field that authorizes the structural reading is checked in its own role', () => {
    for (const anchors of [{ 'host head': 'tProj' }, { 'head complex': 't' }]) {
      assert.equal(recover(besideBareHead({ anchors })), 'MOVEMENT_CONTEXT_UNRESOLVED',
        `${Object.keys(anchors)[0]} names the wrong node, so it proves no adjunction`);
    }
    for (const anchors of [{ 'host head': 't' }, { 'head complex': 'tProj' }, { host: 't' }, { host: 'tProj' }]) {
      const input = besideBareHead({ anchors });
      assert.equal(recover(input), 'head:dLow->dHigh', JSON.stringify(anchors));
      assert.deepEqual(unproven(input), [], 'an authorizing field is never itself reported unproven');
    }
  });

  // [A N] whose modifier copy left its trace beside it: that earlier movement
  // was phrasal, so moving the whole expression beside a head stays phrasal.
  const copiedModifierNominal = (nominal, anchors = { 'host head': 'v' }) => {
    const modifier = id => leaf(id, 'A', { word: 'big', lineageId: 'aChain' });
    const trace = leaf('aLow', 'A', { silent: true, lineageId: 'aChain' });
    return {
      prior: [node('vp', 'VP', [leaf('v', 'V', { word: 'saw' }), node('obj', 'Nominal phrase', [
        node('np', nominal, [modifier('aHigh'), leaf('n', 'N', { word: 'dog' })], { lineageId: 'npChain' }), trace])])],
      current: [node('vp', 'VP', [
        node('vComplex', 'Verb complex', [node('npHigh', nominal, [modifier('aHigher'), leaf('nHigh', 'N', { word: 'dog' })],
          { lineageId: 'npChain' }), leaf('v', 'V', { word: 'saw' })]),
        node('obj', 'Nominal phrase', [leaf('npLow', nominal, { silent: true, lineageId: 'npChain' }), trace])])],
      relation: { relation: 'Nominal movement', anchors: { 'moved nominal': 'npHigh', trace: 'npLow', ...anchors },
        priorAnchors: { 'movement source': 'np' } }
    };
  };

  test('a moved branching expression stays phrasal when nothing shows earlier head assembly', () => {
    for (const nominal of ['N', 'Nominal expression']) {
      assert.equal(recover(copiedModifierNominal(nominal)), 'phrasal:npLow->npHigh', nominal);
      assert.equal(recover(copiedModifierNominal(nominal, {})), 'phrasal:npLow->npHigh', nominal);
    }
  });
});
