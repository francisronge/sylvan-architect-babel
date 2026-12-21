import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test, { describe } from 'node:test';
import { buildDerivationReplayPlan } from '../derivationReplayPlan.js';
import { adaptDerivationStagesForReplay } from '../replay/authoredFrames.ts';
import { buildPlaybackStepsFromDerivationFrames } from '../replay/replayCompiler.ts';
import { compileRelationRenderPlan } from '../replay/relations/renderPlanCompiler.ts';
import { visiblePlanFrameItems } from '../replay/relations/relationFrame.ts';
import { inferHeadLikeTrajectoryKindFromForest } from '../replay/movementLinks.ts';
import { prepareReplay } from '../replay/prepareReplay.ts';
import { readStructuralProjections } from '../replay/projectionStructure.ts';
import { normalizeReplaySentenceInitialCasing } from '../replay/replayCasing.ts';
import { describeReplayNodePosition } from '../replay/replayNodeDescription.ts';
import { toBareForest } from './helpers/bareLabels.mjs';
import { buildReplayPanelContent } from '../replay/replayPanel.ts';
import { buildReplayDisplayDetailBlocks } from '../replay/replayPanelFormatting.ts';
import { panelText, tierLines } from './helpers/layoutSnapshot.mjs';

const leaf = (id, label, word, extra = {}) => ({
  id, label, ...(word ? { word } : {}), children: [], ...extra
});

test('attaching a head-movement landing replaces its cross-workspace curve at the repeated relation moment', () => {
  const low = leaf('didLow', 'T', 'did', { lineageId: 'did' });
  const high = leaf('didHigh', 'T', 'did', { lineageId: 'did' });
  const question = leaf('questionC', 'C', undefined, { silent: true });
  const verbPhrase = node('verbPhrase', 'VP', []);
  const tensePhrase = () => node('tensePhrase', 'TP', [{ ...low, silent: true }, verbPhrase]);
  const complexC = () => node('complexC', 'C', [high, question]);
  const relation = {
    relation: 'T-to-C head movement',
    anchors: { higherTOccurrence: 'didHigh', lowerTOccurrence: 'didLow' },
    priorAnchors: { source: 'didLow' }
  };
  const stages = [
    stage('The lower T and C are separate.', [
      node('tensePhrase', 'TP', [low, verbPhrase]), question
    ]),
    stage('The raised T reaches the C workspace.', [tensePhrase(), complexC()], [relation]),
    stage('C and TP form one clause.', [
      node('clause', 'CP', [complexC(), tensePhrase()])
    ], [{ ...relation, priorAnchors: undefined }])
  ];
  const plan = compileRelationRenderPlan(stages);
  const trajectories = (stageIndex, played) => visiblePlanFrameItems(plan, stageIndex, played)
    .filter(item => item.kind === 'trajectory').map(item => item.trajectoryKind);
  assert.deepEqual(trajectories(1, new Set([0])), ['sideward']);
  assert.deepEqual(trajectories(2, new Set()), ['sideward']);
  assert.deepEqual(trajectories(2, new Set([0])), ['head']);
  assert.deepEqual(plan.frames[2].items.filter(item => item.kind === 'trajectory')
    .map(item => item.supersededAt?.relationIndex ?? null), [0, null]);
});
const node = (id, label, children, extra = {}) => ({ id, label, children, ...extra });
const stage = (statement, workspaceForest, relations = []) => ({
  statement,
  stageRecord: 'The completed derivational state has been recorded.',
  relations,
  workspaceForest
});
const findNode = (root, id) => {
  if (root?.id === id) return root;
  for (const child of root?.children || []) {
    const match = findNode(child, id);
    if (match) return match;
  }
  return null;
};

test('head movement preserves the old binary parent until subject landing introduces its complete bar projection', () => {
  const subject = node('subjectLow', 'DP', [
    leaf('nounLow', 'N', 'children', { lineageId: 'noun' })
  ], { lineageId: 'subject' });
  const prior = node('tp', 'TP', [
    leaf('tense', 'T', undefined, { silent: true }),
    node('verbalPhrase', 'vP', [
      subject,
      leaf('verbLow', 'V', 'laugh', { lineageId: 'verb' })
    ])
  ]);
  const completed = node('tp', 'TP', [
    node('subjectHigh', 'DP', [
      leaf('nounHigh', 'N', 'children', { lineageId: 'noun' })
    ], { lineageId: 'subject' }),
    node('tenseBar', 'T′', [
      node('tense', 'T', [
        leaf('verbHigh', 'V', 'laugh', { lineageId: 'verb' }),
        leaf('tenseHead', 'T', undefined, { silent: true })
      ]),
      node('verbalPhrase', 'vP', [
        node('subjectLow', 'DP', [
          leaf('nounLow', 'N', 'children', { lineageId: 'noun', silent: true })
        ], { lineageId: 'subject', silent: true }),
        leaf('verbLow', 'V', 'laugh', { lineageId: 'verb', silent: true })
      ])
    ])
  ]);
  const stages = [
    stage('T projects above the verbal phrase.', [prior]),
    stage('The verb reaches T and the subject reaches Spec-TP.', [completed], [
      {
        relation: 'V-to-T head movement',
        anchors: { higherOccurrence: 'verbHigh', lowerOccurrence: 'verbLow' },
        priorAnchors: { source: 'verbLow' }
      },
      {
        relation: 'subject A-movement',
        anchors: { higherCopy: 'subjectHigh', lowerCopy: 'subjectLow' },
        priorAnchors: { source: 'subjectLow' }
      }
    ])
  ];
  const steps = buildPlaybackStepsFromDerivationFrames({
    frames: adaptDerivationStagesForReplay(stages),
    sentence: 'children laugh',
    replayPlan: buildDerivationReplayPlan({ derivationStages: stages })
  }
  );
  const head = steps.find(step => step.operation === 'V-to-T head movement');
  const subjectLanding = steps.find(step => step.operation === 'subject A-movement');
  const stageRecord = steps.at(-1);
  assert.ok(head && subjectLanding);
  assert.deepEqual(findNode(head.replayCanvasData, 'tp').children.map(child => child.id),
    ['tense', 'verbalPhrase']);
  assert.ok(head.replayVisibleNodeIds.includes('tenseHead'));
  assert.ok(!head.replayVisibleNodeIds.includes('subjectHigh'));
  assert.ok(!steps.some(step => step.replayKind === 'micro' && step.targetNodeId === 'tenseBar'),
    'the bar wrapper belongs to the subject landing and has no empty earlier merge moment');
  assert.ok(steps.every(step => step.replayKind !== 'micro' || step.replayVisibleNodeIds.includes(step.targetNodeId)));
  for (const step of [subjectLanding, stageRecord]) {
    assert.deepEqual(findNode(step.replayCanvasData, 'tp').children.map(child => child.id),
      ['subjectHigh', 'tenseBar']);
    assert.ok(step.replayVisibleNodeIds.includes('subjectHigh'));
    assert.ok(step.replayVisibleNodeIds.includes('tenseBar'));
    assert.ok(step.replayVisibleNodeIds.includes('tenseHead'));
  }
});

test('a retained head becomes its complete complex atomically at head movement', () => {
  const source = leaf('source', 'V', 'read', { lineageId: 'verb' });
  const host = leaf('host', 'T', undefined, { silent: true });
  const before = node('clause', 'TP', [host, node('predicate', 'VP', [source])]);
  const after = node('clause', 'TP', [
    node('host', 'T', [{ ...source, id: 'landing' }, leaf('innerHost', 'T', undefined, { silent: true })]),
    node('predicate', 'VP', [{ ...source, silent: true }])
  ]);
  const stages = [stage('T is present.', [before]), stage('The head reaches T.', [after], [
    { relation: 'V-to-T head movement', anchors: { higherOccurrence: 'landing', lowerOccurrence: 'source' }, priorAnchors: { source: 'source' } }
  ])];
  const steps = buildPlaybackStepsFromDerivationFrames({
    frames: adaptDerivationStagesForReplay(stages),
    sentence: 'read',
    replayPlan: buildDerivationReplayPlan({ derivationStages: stages })
  });
  const movementIndex = steps.findIndex(step => step.operation === 'V-to-T head movement');
  assert.ok(movementIndex > 0);
  assert.ok(steps.slice(0, movementIndex).every(step => !step.replayVisibleNodeIds.includes('innerHost')));
  for (const step of steps.slice(0, movementIndex)) {
    assert.ok(!(findNode(step.replayCanvasData, 'host')?.children || []).some(child => !child.replayLayoutOnly),
      'the preceding leaf must not gain a hidden real child before adjunction');
  }
  assert.ok(steps[movementIndex].replayVisibleNodeIds.includes('innerHost'));
  assert.deepEqual(findNode(steps[movementIndex].replayCanvasData, 'host').children.map(child => child.id), ['landing', 'innerHost']);
  assert.ok(!steps.some(step => step.replayKind === 'micro' && step.targetNodeId === 'innerHost'));
});

const assertCompleteLandingParent = (step, landingId) => {
  const findParent = root => root.children?.some(child => child.id === landingId)
    ? root : root.children?.map(findParent).find(Boolean);
  const parent = findParent(step.replayCanvasData);
  assert.ok(parent && step.replayVisibleNodeIds.includes(parent.id));
  assert.ok(parent.children.every(child => step.replayVisibleNodeIds.includes(child.id)),
    `${parent.id} must have every current branch at the landing`);
};

// Head movement before phrasal movement in one stage (approved by Francis on
// 23 Oct 2026): the verb moves into I before the subject lands above I-bar.
test('saved German V-to-I movement uses the independently constructed I-bar before the subject lands', () => {
  const saved = JSON.parse(readFileSync(new URL('../fixtures/movement/independent-infl-context.json', import.meta.url)));
  const steps = buildPlaybackStepsFromDerivationFrames({
    frames: adaptDerivationStagesForReplay(saved.derivationStages),
    sentence: saved.sentence,
    replayPlan: buildDerivationReplayPlan(saved)
  });
  const subject = steps.findIndex(step => step.operation === 'A-movement');
  const head = steps.findIndex(step => step.operation === 'V-to-I head movement');
  const projection = steps.findIndex(step => step.replayKind === 'micro' && step.targetNodeId === 'ibar');
  assert.ok(projection >= 0 && projection < head && head < subject);
  assertCompleteLandingParent(steps[head], 'verbI');
  assert.deepEqual(findNode(steps[head].replayCanvasData, 'ibar').children.map(child => child.id), ['vp', 'inflComplex']);
  assert.ok(!steps[head].replayVisibleNodeIds.includes('subjectIP'));
  assertCompleteLandingParent(steps[subject], 'subjectIP');
  assert.ok(steps[subject].replayVisibleNodeIds.includes('verbI'));
  assert.ok(steps.every(step => step.replayKind !== 'micro' || step.replayVisibleNodeIds.includes(step.targetNodeId)));
});

for (const firstMovement of ['subject', 'head']) {
  test(`${firstMovement} movement first: receiving context respects the earlier authored relation`, () => {
    const subject = leaf('subject', 'DP', 'Ada', { lineageId: 'argument' });
    const verb = leaf('verb', 'V', 'reads', { lineageId: 'predicate' });
    const lower = node('predicate', 'VP', [subject, verb]);
    const current = node('clause', 'TP', [{ ...subject, id: 'raisedSubject' }, node('bar', 'T′', [
      node('complex', 'T', [{ ...verb, id: 'raisedVerb' }, leaf('tense', 'T', undefined, { silent: true })]),
      node('predicate', 'VP', [{ ...subject, silent: true }, { ...verb, silent: true }])
    ])]);
    const relations = {
      subject: { relation: 'A-movement', anchors: { landing: 'raisedSubject', trace: 'subject' }, priorAnchors: { source: 'subject' } },
      head: { relation: 'V-to-T head movement', anchors: { movedHead: 'raisedVerb', trace: 'verb', landingHead: 'complex' }, priorAnchors: { source: 'verb' } }
    };
    const ordered = firstMovement === 'subject' ? [relations.subject, relations.head] : [relations.head, relations.subject];
    const stages = [stage('The predicate is formed.', [lower]), stage('Both landings are complete.', [current], ordered)];
    const steps = buildPlaybackStepsFromDerivationFrames({
      frames: adaptDerivationStagesForReplay(stages),
      sentence: 'Ada reads',
      replayPlan: buildDerivationReplayPlan({ derivationStages: stages })
    });
    const relationSteps = steps.filter(step => step.replayKind === 'relation');
    // Whatever the authored order, the verb moves into T before the subject
    // lands above T′ (head movement before phrasal movement, approved 23 Oct 2026).
    assert.deepEqual(relationSteps.map(step => step.operation), [relations.head.relation, relations.subject.relation]);
    const first = steps.indexOf(relationSteps[0]);
    assert.ok(steps.slice(0, first).some(step => step.replayKind === 'micro' && step.targetNodeId === 'tense'));
    if (firstMovement === 'subject') {
      assert.ok(steps.slice(0, first).some(step => step.replayKind === 'micro' && step.targetNodeId === 'bar'));
    } else {
      assert.ok(steps.slice(0, first).every(step => !step.replayVisibleNodeIds.includes('bar')),
        'without an earlier claim needing its context, the new attachment belongs to head movement');
      assert.ok(relationSteps[0].replayVisibleNodeIds.includes('bar'));
    }
    assertCompleteLandingParent(relationSteps.find(step => step.operation === relations.subject.relation), 'raisedSubject');
    assertCompleteLandingParent(relationSteps.find(step => step.operation === relations.head.relation), 'raisedVerb');
    assert.ok(steps.every(step => step.replayKind !== 'micro' || step.replayVisibleNodeIds.includes(step.targetNodeId)));
  });
}

describe('Projection levels', () => {
  /* Bare Phrase Structure labels (T for TP, T′ and T) leave projection levels
   * to structure. Each consumer that once read the level from the label must
   * read the same structure the same way in either notation. */

  const node = (id, label, children = [], extra = {}) => ({ id, label, ...(children.length ? { children } : {}), ...extra });
  const word = (id, label, text, extra = {}) => ({ id, label, word: text, ...extra });
  const find = (forest, id) => forest.map(root => root.id === id ? root : find(root.children ?? [], id)).find(Boolean);

  // Who did Mia see? as X-bar writes it: wh-phrase in Spec,CP, T-to-C head
  // movement and a subject in Spec,TP.
  const question = () => [node('cp', 'CP', [
    node('whHigh', 'DP', [word('what', 'D', 'What', { lineageId: 'whatHead' }), node('np', 'NP', [word('thing', 'N', 'thing')])], { lineageId: 'wh' }),
    node('cbar', 'C′', [
      node('c', 'C⁰', [word('didHigh', 'T⁰', 'did', { lineageId: 'did' }), node('q', 'C⁰')]),
      node('tp', 'TP', [word('mia', 'DP', 'Mia'), node('tbar', 'T′', [
        word('didLow', 'T⁰', 'did', { lineageId: 'did', silent: true }),
        node('vp', 'VP', [node('vbar', 'V′', [word('see', 'V⁰', 'see'),
          node('whLow', 'DP', [word('whatLow', 'D', 'what', { lineageId: 'whatHead', silent: true }),
            node('npLow', 'NP', [word('thingLow', 'N', 'thing', { silent: true })])], { lineageId: 'wh', silent: true })])])])])])])];

  test('bare labels read levels from structure; X-bar labels keep their notation', () => {
    assert.equal(readStructuralProjections(question()), undefined);
    assert.equal(readStructuralProjections([node('tp', 'T-projection', [node('t', 'T')])]), undefined, 'prose names a level too');
    const forest = toBareForest(question()), bare = readStructuralProjections(forest), at = id => find(forest, id);
    const level = id => `${bare.minimal(at(id)) ? 'min' : ''}${bare.maximal(at(id)) ? 'max' : ''}` || 'bar';
    assert.deepEqual(['cp', 'cbar', 'c', 'didHigh', 'q', 'tp', 'tbar', 'didLow', 'mia', 'whHigh', 'what'].map(level),
      ['max', 'bar', 'min', 'minmax', 'min', 'max', 'bar', 'min', 'minmax', 'max', 'min']);
    assert.equal(bare.positionKind(at('didHigh')), 'head', 'T adjoined inside the complex C');
    assert.equal(bare.positionKind(at('whHigh')), 'phrasal');
    assert.equal(bare.positionKind(at('mia')), 'phrasal', 'a one-word specifier');
  });

  test('a head pair is complex only when structure shows head movement', () => {
    const clitics = toBareForest([node('tp', 'TP', [node('cluster', 'T⁰', [word('gli', 'D', 'gli', { lineageId: 'gli' }),
      node('inner', 'T⁰', [word('lo', 'D', 'lo', { lineageId: 'lo' }), node('t', 'T⁰')])]),
    node('vp', 'VP', [word('verb', 'V', 'dare'), node('objects', 'VP', [word('gliLow', 'D', 'gli', { lineageId: 'gli' }),
      word('loLow', 'D', 'lo', { lineageId: 'lo' })])])])]);
    const cliticReader = readStructuralProjections(clitics);
    assert(cliticReader.minimal(find(clitics, 'inner')) && cliticReader.minimal(find(clitics, 'cluster')),
      'each clitic has its lower occurrence in the domain its cluster c-commands');
    // Object shift: the copy beside VP is a phrase moved out, not a head.
    const shifted = toBareForest([node('vp', 'VP', [word('object', 'DP', 'it', { lineageId: 'it' }),
      node('lower', 'VP', [word('eat', 'V', 'eat'), word('objectLow', 'DP', 'it', { lineageId: 'it', silent: true })])])]);
    const shiftedReader = readStructuralProjections(shifted);
    assert(!shiftedReader.minimal(find(shifted, 'lower')));
    assert.equal(shiftedReader.positionKind(find(shifted, 'object')), 'phrasal');
  });

  test('panel positions use the X-bar names with the authored bare label', () => {
    const xbar = question()[0], bare = toBareForest(question())[0];
    const positions = root => ['whHigh', 'mia', 'tp', 'didLow', 'didHigh', 'whLow'].map(id => describeReplayNodePosition(root, id));
    assert.deepEqual(positions(xbar), ['Spec,CP', 'Spec,TP', 'complement of C', 'T⁰ in T′', 'T⁰ in C⁰', 'complement of V']);
    // Bare labels cannot tell a specifier from an adjunct, so that position stays neutral.
    assert.deepEqual(positions(bare), ['D in C', 'D in T', 'complement of C', 'T in T', 'T in C', 'complement of V']);
    // X-bar's plain P is the preposition head, so its sister NP is a complement.
    const pp = node('pp', 'PP', [node('pbar', 'P′', [word('p', 'P', 'with'), node('np', 'NP', [word('n', 'N', 'Mia')])])]);
    assert.equal(describeReplayNodePosition(pp, 'np'), 'complement of P');
    assert.equal(describeReplayNodePosition(toBareForest([pp])[0], 'np'), 'complement of P');
  });

  test('a word directly under a bare phrase keeps its authored casing, as under an X-bar phrase', () => {
    // "Mia, Leo saw": before fronting, Mia is a raw word inside the verb phrase.
    const clause = phrase => node('tp', phrase('T'), [node('leo', phrase('D'), [word('leoWord', 'Leo', 'Leo')]),
      node('vp', phrase('V'), [node('v', 'V', [word('saw', 'saw', 'saw')]), word('mia', 'Mia', 'Mia')])]);
    for (const phrase of [category => `${category}P`, category => category]) {
      const [step] = normalizeReplaySentenceInitialCasing([{ replayCanvasData: clause(phrase) }], 'Mia');
      assert.equal(find([step.replayCanvasData], 'mia').word, 'Mia', phrase('V'));
    }
  });

  test('an unnamed movement of a bare one-word phrase is phrasal, as its DP is in X-bar', () => {
    const clause = bare => [node('cp', bare ? 'C' : 'CP', [word('who', 'D[wh]', 'who', { lineageId: 'who' }),
      node('cbar', bare ? 'C' : 'C′', [node('c', 'C'), node('tp', bare ? 'T' : 'TP', [word('whoLow', bare ? 'D[wh]' : 'DP[wh]', 'who', { lineageId: 'who', silent: true }),
        node('tbar', bare ? 'T' : 'T′', [node('t', 'T'), node('vp', bare ? 'V' : 'VP', [word('left', 'V', 'left')])])])])])];
    for (const bare of [false, true]) assert.equal(inferHeadLikeTrajectoryKindFromForest({
      forest: clause(bare), targetNodeId: 'who', sourceNodeId: 'whoLow'
    }), 'phrasal', bare ? 'bare' : 'X-bar');
    const forest = toBareForest(question());
    assert.equal(inferHeadLikeTrajectoryKindFromForest({ forest, targetNodeId: 'didHigh', sourceNodeId: 'didLow' }), 'head');
  });

  test('a shifted bare one-word object is recovered as phrasal movement, as in X-bar', () => {
    const derivation = bare => {
      const label = (category, level) => bare ? category : `${category}${level}`;
      const v = (object, lower) => node('vP', label('v', 'P'), [word('mia', label('D', 'P'), 'Mia'), node('vbar', label('v', '′'), [node('vh', 'v'),
        ...(object ? [node('shifted', label('V', 'P'), [object, lower])] : [lower])])]);
      const vp = silent => node('vp', label('V', 'P'), [word('eat', 'V', 'eat'), word('itLow', label('D', 'P'), 'it', { lineageId: 'it', ...(silent ? { silent: true } : {}) })]);
      const stage = (workspaceForest, relations = []) => ({ statement: 'stage', stageRecord: 'stage', relations, workspaceForest });
      return { sentence: 'Mia it eat', derivationStages: [stage([v(null, vp(false))]),
        stage([v(word('it', label('D', 'P'), 'it', { lineageId: 'it' }), vp(true))], [{ relation: 'object shift', anchors: { landing: 'it', source: 'itLow' } }])] };
    };
    const kinds = bare => [...new Set(prepareReplay({ ...derivation(bare), includePlayback: false }).relationRenderPlan.frames
      .flatMap(frame => frame.items).filter(item => item.trajectoryKind).map(item => item.trajectoryKind))];
    assert.deepEqual(kinds(false), ['phrasal']);
    assert.deepEqual(kinds(true), kinds(false));
  });

  test('a one-word head beside a head over its own lower copy keeps the unnamed position', () => {
    // "mange" adjoined to v, with its lower copy as the complement of the pair:
    // [v [V v] V]. A complement and an adjoined head look alike here.
    const clause = node('vp', 'v', [word('je', 'D', 'Je'), node('vInner', 'v', [
      node('pair', 'v', [word('verbHigh', 'V', 'mange', { lineageId: 'verb' }), node('light', 'v')]),
      word('verbLow', 'V', 'mange', { lineageId: 'verb', silent: true })])]);
    assert.equal(describeReplayNodePosition(clause, 'verbHigh'), 'V in v');
    // A head and its one-word complement still name the complement.
    const plain = node('vp', 'v', [word('je', 'D', 'Je'), node('vInner', 'v', [node('light', 'v'), word('eat', 'V', 'mange')])]);
    assert.equal(describeReplayNodePosition(plain, 'eat'), 'complement of v');
    // The landing of a recovered head movement has adjoined, never a complement.
    assert.equal(describeReplayNodePosition(plain, 'eat', { headLanding: true }), 'V in v');
  });

  /* Babel reads projection levels from a tree's shape, not from how its labels
   * spell them. The same derivation written in X-bar notation (TP over T′),
   * Minimalist "XP over XP" (TP over TP) and bare labels (T over T) must name
   * the same heads and complements and recognize the same movements. Only X′
   * tells a specifier from an adjunct, so only X-bar names "Spec,"; the other
   * notations keep that position neutral ("DP in TP"). */

  const NOTATIONS = {
    'X-bar': { max: category => `${category}P`, bar: category => `${category}′` },
    'XP over XP': { max: category => `${category}P`, bar: category => `${category}P` },
    bare: { max: category => category, bar: category => category }
  };

  // "What will Mia see": subject raising from Spec,vP to Spec,TP, then wh-movement
  // to Spec,CP and T-to-C head movement.
  const derivation = ({ max, bar }) => {
    const silent = { silent: true };
    const vp = low => node('vpInner', max('V'), [word('see', 'V', 'see'), word('whatLow', max('D'), 'what', { lineageId: 'what', ...(low ? silent : {}) })]);
    const vP = (low, whatLow) => node('vp', max('v'), [word('miaLow', max('D'), 'Mia', { lineageId: 'mia', ...(low ? silent : {}) }),
      node('vbar', bar('v'), [node('vHead', 'v'), vp(whatLow)])]);
    const tp = (low, whatLow) => node('tp', max('T'), [word('mia', max('D'), 'Mia', { lineageId: 'mia' }),
      node('tbar', bar('T'), [word('willLow', 'T', 'will', { lineageId: 'will', ...(low ? silent : {}) }), vP(true, whatLow)])]);
    const cp = node('cp', max('C'), [word('what', max('D'), 'what', { lineageId: 'what' }),
      node('cbar', bar('C'), [node('cHead', 'C', [word('willHigh', 'T', 'will', { lineageId: 'will' }), node('q', 'C')]), tp(true, true)])]);
    const stage = (workspaceForest, relations = []) => ({ statement: 'stage', stageRecord: 'stage', relations, workspaceForest });
    return {
      sentence: 'what will Mia see',
      derivationStages: [
        stage([vp(false)]),
        stage([vP(false, false)]),
        stage([tp(false, false)], [{ relation: 'raising', anchors: { landing: 'mia', source: 'miaLow' } }]),
        stage([cp], [{ relation: 'fronting', anchors: { landing: 'what', source: 'whatLow' } },
          { relation: 'inversion', anchors: { landing: 'willHigh', source: 'willLow' } }])
      ]
    };
  };

  const POSITIONS = ['what', 'willHigh', 'tp', 'mia', 'willLow', 'vp', 'miaLow', 'vpInner', 'see', 'whatLow'];
  const finalTree = notation => derivation(notation).derivationStages.at(-1).workspaceForest[0];

  const EXPECTED_POSITIONS = {
    'X-bar': ['Spec,CP', 'T in C', 'complement of C', 'Spec,TP', 'T in T′', 'complement of T', 'Spec,vP', 'complement of v', 'V in VP', 'DP in VP'],
    'XP over XP': ['DP in CP', 'T in C', 'complement of C', 'DP in TP', 'T in TP', 'complement of T', 'DP in vP', 'complement of v', 'V in VP', 'DP in VP'],
    bare: ['D in C', 'T in C', 'complement of C', 'D in T', 'T in T', 'complement of T', 'D in v', 'complement of v', 'V in V', 'D in V']
  };

  for (const [name, notation] of Object.entries(NOTATIONS)) {
    test(`${name}: positions read from structure`, () => {
      const root = finalTree(notation);
      assert.deepEqual(POSITIONS.map(id => describeReplayNodePosition(root, id)), EXPECTED_POSITIONS[name]);
    });
  }

  const prepared = notation => {
    const record = derivation(notation);
    return { record, replay: prepareReplay({ ...structuredClone(record), includePlayback: true }) };
  };
  const movements = replay => [...new Set(replay.relationRenderPlan.frames.flatMap(frame => frame.items)
    .filter(item => item.trajectoryKind).map(item => `${item.relationRef.stageIndex}:${item.relationRef.relationIndex} ${item.targetNodeId} ${item.trajectoryKind}`))].sort();
  const sourceAndLanding = ({ record, replay }) => panelText({ buildReplayPanelContent, buildReplayDisplayDetailBlocks },
    replay.playbackSteps, record.derivationStages).filter(panel => panel.kind === 'relation')
    .map(panel => panel.lines.filter(([label]) => label === 'Source' || label === 'Landing')
      .map(([label, value]) => `${label}: ${value}`));

  test('every notation recognizes the same movements; panel positions differ only where X′ names a specifier', () => {
    const [xbar, xp, bare] = Object.values(NOTATIONS).map(prepared);
    assert.deepEqual(movements(xbar.replay), ['2:0 mia phrasal', '3:0 what phrasal', '3:1 willHigh head']);
    for (const other of [xp, bare]) {
      assert.deepEqual(movements(other.replay), movements(xbar.replay));
      assert.deepEqual(tierLines(other.replay.relationRenderPlan), tierLines(xbar.replay.relationRenderPlan));
    }
    // Panels follow Replay order: will moves to C before what lands above it
    // (head movement before phrasal movement, approved 23 Oct 2026).
    assert.deepEqual(sourceAndLanding(xbar), [['Source: Mia (Spec,vP)', 'Landing: Spec,TP'], ['Source: will (T in T′)', 'Landing: will (T) in C'],
      ['Source: what (DP in VP)', 'Landing: Spec,CP']]);
    assert.deepEqual(sourceAndLanding(xp), [['Source: Mia (DP in vP)', 'Landing: DP in TP'], ['Source: will (T in TP)', 'Landing: will (T) in C'],
      ['Source: what (DP in VP)', 'Landing: DP in CP']]);
    assert.deepEqual(sourceAndLanding(bare), [['Source: Mia (D in v)', 'Landing: D in T'], ['Source: will (T in T)', 'Landing: will (T) in C'],
      ['Source: what (D in V)', 'Landing: D in C']]);
  });

  // Labels without X′ cannot tell a specifier from an adjunct, so every phrase
  // beside a projection stays "XP in YP", however many there are; the head's
  // sister is still its complement.
  const STRUCTURAL = { 'XP over XP': NOTATIONS['XP over XP'], bare: NOTATIONS.bare };
  for (const [name, { max, bar }] of Object.entries(STRUCTURAL)) {
    const shell = (...outer) => outer.reduceRight((inner, phrase) => node(`seg${phrase.id}`, bar('v'), [phrase, inner]),
      node('vbar', bar('v'), [node('vHead', 'v'), node('vpInner', max('V'), [word('see', 'V', 'see'), word('obj', max('D'), 'it')])]));
    const root = (...outer) => { const top = shell(...outer); return { ...top, id: 'top', label: max('v') }; };
    const describe = (tree, ids) => ids.map(id => describeReplayNodePosition(tree, id));

    test(`${name}: an adjunct above a specifier and the specifier both stay neutral`, () => {
      const tree = root(word('adv', max('Adv'), 'often'), word('subject', max('D'), 'Mia'));
      assert.deepEqual(describe(tree, ['adv', 'subject', 'vpInner']), [`${max('Adv')} in ${max('v')}`, `${max('D')} in ${bar('v')}`, 'complement of v']);
    });

    test(`${name}: multiple specifiers all stay neutral`, () => {
      const tree = root(word('outer', max('D'), 'what'), word('inner', max('D'), 'Mia'));
      assert.deepEqual(describe(tree, ['outer', 'inner', 'vpInner']), [`${max('D')} in ${max('v')}`, `${max('D')} in ${bar('v')}`, 'complement of v']);
    });

    test(`${name}: a single phrase beside the projection stays neutral`, () => {
      const tree = root(word('subject', max('D'), 'Mia'));
      assert.deepEqual(describe(tree, ['subject', 'vpInner']), [`${max('D')} in ${max('v')}`, 'complement of v']);
    });
  }

  test('mixed notation: only the X′ projection names its specifier, in every stage', () => {
    // T is written with T′, v as vP over vP: the vP edge is unsupported in the
    // stage without X′ and in the stage with it.
    const vP = () => node('vp', 'vP', [word('miaLow', 'DP', 'Mia'), node('vbar', 'vP', [node('vHead', 'v'),
      node('vpInner', 'VP', [word('see', 'V', 'see'), word('obj', 'DP', 'it')])])]);
    const early = vP();
    const late = node('tp', 'TP', [word('mia', 'DP', 'Mia'), node('tbar', 'T′', [word('will', 'T', 'will'), vP()])]);
    assert.equal(describeReplayNodePosition(early, 'miaLow'), 'DP in vP');
    assert.equal(describeReplayNodePosition(early, 'vpInner'), 'complement of v');
    assert.equal(describeReplayNodePosition(late, 'miaLow'), 'DP in vP');
    assert.equal(describeReplayNodePosition(late, 'mia'), 'Spec,TP');
    assert.equal(describeReplayNodePosition(late, 'vp'), 'complement of T');
  });

  test('XP over XP reads segments: a daughter of its own category projects, one of another category is maximal', () => {
    const forest = [finalTree(NOTATIONS['XP over XP'])], at = id => find(forest, id);
    const reader = readStructuralProjections(forest);
    const level = id => `${reader.minimal(at(id)) ? 'min' : ''}${reader.maximal(at(id)) ? 'max' : ''}` || 'bar';
    assert.deepEqual(['cp', 'cbar', 'cHead', 'tp', 'tbar', 'willLow', 'vp', 'vbar', 'vpInner', 'mia'].map(level),
      ['max', 'bar', 'min', 'max', 'bar', 'min', 'max', 'bar', 'max', 'max']);
    assert.equal(reader.positionKind(at('mia')), 'phrasal');
  });

  test('X-bar adjunction and bare head adjunction stay unnamed', () => {
    // VP adjoined to VP: X-bar's repeated VP marks an adjunct, not a specifier.
    const adjoined = node('top', 'TP', [word('subject', 'DP', 'Mia'), node('tbar', 'T′', [node('t', 'T'),
      node('vpTop', 'VP', [node('vpLow', 'VP', [node('vbar', 'V′', [word('v', 'V', 'left')])]),
        node('pp', 'PP', [node('pbar', 'P′', [word('p', 'P', 'early')])])])])]);
    assert.equal(readStructuralProjections([adjoined]), undefined, 'X′ labels state the levels');
    assert.equal(describeReplayNodePosition(adjoined, 'pp'), 'PP in VP');
    assert.equal(describeReplayNodePosition(adjoined, 'vpTop'), 'complement of T');
    // A head adjoined to a head over its own lower copy keeps the unnamed position.
    for (const phrase of [category => category, category => `${category}P`]) {
      const clause = node('vP', phrase('v'), [word('je', phrase('D'), 'Je'), node('vInner', phrase('v'), [
        node('pair', 'v', [word('verbHigh', 'V', 'mange', { lineageId: 'verb' }), node('light', 'v')]),
        word('verbLow', 'V', 'mange', { lineageId: 'verb', silent: true })])]);
      assert.equal(describeReplayNodePosition(clause, 'verbHigh'), 'V in v', phrase('v'));
    }
  });

  test('a phrase label settles a one-word item as a phrase, where structure leaves it open', () => {
    // A one-word clitic adjoined to T over its own lower copy: bare D reads as a
    // head inside the complex T, an authored DP as a phrase.
    const clause = label => [node('tp', 'TP', [node('cluster', 'T', [word('cl', label, 'lo', { lineageId: 'lo' }), node('t', 'T')]),
      node('vp', 'VP', [word('v', 'V', 'vedo'), word('clLow', label, 'lo', { lineageId: 'lo', silent: true })])])];
    const kind = label => {
      const forest = clause(label), reader = readStructuralProjections(forest);
      return [reader.minimal(find(forest, 'cluster')), reader.minimal(find(forest, 'cl')), reader.positionKind(find(forest, 'cl'))];
    };
    assert.deepEqual(kind('D'), [true, true, 'head']);
    assert.deepEqual(kind('DP'), [true, false, undefined]);
  });
});
