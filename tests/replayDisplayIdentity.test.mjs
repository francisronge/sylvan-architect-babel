import assert from 'node:assert/strict';
import fs from 'node:fs';
import test, { describe } from 'node:test';
import * as d3 from 'd3';
import { hierarchy } from 'd3';
import { buildReplayPlayback } from '../replay/replaySnapshot.ts';
import {
  buildRenderableDerivationCanvasData,
  isSyntheticWorkspaceRootNode,
  buildRenderableCommittedCanvasData
} from '../replay/replayCanvas.ts';
import {
  projectAuthoredSyntaxNode,
  collectPronouncedLeafNodeIdsInOrder,
  hasSilentOrGhostAncestor
} from '../replay/syntaxForest.ts';
import { replayOwnerId, isReplayDisplayChild, applyVizIds, getNodeId } from '../replay/displayIdentity.ts';
import { prepareReplay } from '../replay/prepareReplay.ts';
import {
  checkAttachAtMerge,
  checkNoEarlyReveal,
  checkStageCompletion,
  frameStructure
} from './helpers/replayInvariants.mjs';
import { checkStepSemantics } from './helpers/replayStepInvariants.mjs';
import { authoredDisplayWord } from '../replay/displayWordMaterial.ts';
import { workspaceComponentLifetimeSeeds } from '../replay/workspaceComponentLifetime.ts';
import { isWordlessCategoryLeaf, isDisplayTerminalNode } from '../replay/replaySurfaceNotation.ts';
import { formatPlaybackOperationTitle } from '../replay/replayPanelFormatting.ts';

const nodes = tree => tree ? [tree, ...(tree.children ?? []).flatMap(nodes)] : [];
const head = { id: 'head', label: 'V', word: 'read' };

test('authored display-like IDs and workspace labels remain ordinary syntax', () => {
  const authored = { id: 'head::__leaf', label: '__DERIVATION_WORKSPACE__', word: 'books' };
  const canvas = buildRenderableDerivationCanvasData([head, authored]);
  const all = nodes(canvas);
  assert.equal(new Set(all.map(n => n.id)).size, all.length);
  const genuine = all.find(n => n.id === authored.id);
  assert.equal(genuine.word, 'books');
  assert.equal(isSyntheticWorkspaceRootNode(d3.hierarchy(genuine)), false);
  assert.equal(replayOwnerId(canvas, authored.id), authored.id);
  assert.equal(isReplayDisplayChild(genuine, head.id), false);
  const word = all.find(n => n.replayOrigin?.kind === 'word' && n.replayOrigin.ownerId === head.id);
  assert.equal(word.word, 'read');
  assert.notEqual(word.id, authored.id);
  assert.equal(replayOwnerId(canvas, word.id), head.id);
  assert.equal(replayOwnerId(canvas, 'foreign::__leaf'), 'foreign::__leaf');
  assert.deepEqual(projectAuthoredSyntaxNode({ ...head, replayOrigin: { kind: 'workspace' } }), head);
});

test('future authored collisions are reserved before the first lexical selection', () => {
  const later = { id: 'head::__leaf', label: 'N', word: 'books' };
  const stages = [[head], [{ id: 'root', label: 'VP', children: [head, later] }]].map((workspaceForest, index) => ({
    statement: `Stage ${index}`, stageRecord: 'Identity control.', relations: [], workspaceForest
  }));
  const steps = buildReplayPlayback({ sentence: 'read books', analyses: [{ derivationStages: stages }] }).steps;
  const words = steps.flatMap(step => nodes(step.replayCanvasData).filter(n => n.replayOrigin?.kind === 'word' && n.replayOrigin.ownerId === 'head'));
  assert(words.length > 0);
  assert.equal(new Set(words.map(n => n.id)).size, 1);
  assert.notEqual(words[0].id, later.id);
  for (const step of steps.filter(step => step.replayFrameIndex === 0)) {
    assert(!step.replayVisibleNodeIds.includes(later.id), 'future authored syntax must not be revealed through an ID collision');
  }
});

const records = JSON.parse(fs.readFileSync(new URL('../fixtures/movement/saved-qualification.json', import.meta.url)));
for (const record of records) for (const spelling of ['display-like', 'whitespace']) test(`${record.name}: ${spelling} authored IDs preserve every Replay event and visible occurrence`, () => {
  const ids = new Map(record.derivationStages.flatMap(stage => stage.workspaceForest.flatMap(nodes)).map(n => [n.id, spelling === 'whitespace' ? ` ${n.id} ` : `__babel_future_layout_1__${n.id}::__leaf`]));
  const reverse = new Map([...ids].map(([a,b]) => [b,a]));
  const renamed = structuredClone(record);
  for (const stage of renamed.derivationStages) {
    stage.workspaceForest.flatMap(nodes).forEach(n => { n.id = ids.get(n.id); });
    for (const relation of stage.relations) for (const field of ['anchors', 'priorAnchors']) {
      for (const [key, value] of Object.entries(relation[field] ?? {})) relation[field][key] = Array.isArray(value) ? value.map(id => ids.get(id) ?? id) : ids.get(value) ?? value;
    }
  }
  const state = (analysis, decode) => buildReplayPlayback({ sentence: record.sentence, analyses: [analysis] }).steps.map(step => ({
    operation: step.operation, stage: step.replayFrameIndex, relation: step.replayRelationIdentity,
    visible: nodes(step.replayCanvasData).filter(n => step.replayVisibleNodeIds.includes(n.id)).map(n => {
      const origin = n.replayOrigin;
      return [origin?.kind ?? 'authored', decode(origin?.authoredId ?? origin?.ownerId ?? n.id), n.label, n.word];
    }).sort((a,b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))
  }));
  assert.deepEqual(state(renamed, id => reverse.get(id) ?? id), state(record, id => id));
});

// Word-labelled terminals, as in Claude Opus 5.5's Mandarin 他把衣服洗干净了。
// (opus n3-03-zh-ba-resultative): the result head 干净 adjoins the verb 洗,
// which stays where it is while the new complex xiCx forms above it. Each
// terminal is its own authored occurrence, so 洗 is painted as one node
// throughout, and claims and the movement reach the words by their own ids.
const leaf = (id, word, extra = {}) => ({ id, label: word, word, ...extra, children: [] });
const result = gan => ({ id: 'res1', label: '干净', children: [leaf('yifu', '衣服', { lineageId: 'L-yifu' }), gan] });
const record = landingRole => ({
  sentence: '洗衣服干净', inputTokens: ['洗', '衣服', '干净'],
  derivationStages: [
    { statement: 'The result predicate.', stageRecord: '衣服 is the subject of 干净.',
      relations: [{ relation: 'predication', anchors: { subject: 'yifu', predicate: 'gan' } }],
      workspaceForest: [result(leaf('gan', '干净', { lineageId: 'L-gan' }))] },
    { statement: 'The verb selects the result.', stageRecord: '洗 selects the result phrase.',
      relations: [{ relation: 'complement-selection', anchors: { selector: 'xi', complement: 'res1' } }],
      workspaceForest: [{ id: 'vp1', label: '洗', children: [leaf('xi', '洗'), result(leaf('gan', '干净', { lineageId: 'L-gan' }))] }] },
    { statement: 'The result head adjoins the verb.', stageRecord: '干净 forms the complex head 洗干净.',
      relations: [{ relation: 'head-movement', anchors: { [landingRole]: 'gan2', source: 'gan', host: 'xi', complexHead: 'xiCx' } }],
      workspaceForest: [{ id: 'vp1', label: '洗', children: [
        { id: 'xiCx', label: '洗', children: [leaf('xi', '洗'), leaf('gan2', '干净', { lineageId: 'L-gan' })] },
        result(leaf('gan', '干净', { lineageId: 'L-gan', silent: true }))] }] }
  ]
});

// `landing` is recognized as head movement; Opus's own `mover` is not (yet).
for (const landingRole of ['landing', 'mover']) {
  test(`a word-labelled host keeps one painted identity while a head adjoins it (${landingRole})`, () => {
    const input = record(landingRole);
    const replay = prepareReplay({ ...structuredClone(input), includePlayback: true });
    const painted = new Set(), owner = new Map();
    replay.playbackSteps.forEach((step, index) => {
      const { nodes, displayed } = frameStructure(step);
      for (const id of displayed) {
        const data = nodes.get(id).data;
        if ([data.id, ...(data.aliasIds ?? [])].includes('xi')) {
          painted.add(id);
          owner.set(index + 1, nodes.get(id).parent?.data.id);
        }
      }
    });
    assert.deepEqual([...painted], ['xi'], '洗 is painted under its own id at every step');
    assert.deepEqual([...new Set(owner.values())], ['vp1', 'xiCx'], 'the complex forms above the unmoved verb');
    assert.deepEqual(checkStepSemantics(replay, input).map(found => `${found.subtype} ${found.frame} ${found.detail}`), []);
    assert.deepEqual([...checkNoEarlyReveal(replay), ...checkAttachAtMerge(replay), ...checkStageCompletion(replay, input)]
      .map(found => `${found.rule} ${found.frame} ${found.detail}`), []);
  });
}

test('a recognized movement of a word-labelled terminal reaches its landing by its own id', () => {
  const replay = prepareReplay({ ...structuredClone(record('landing')), includePlayback: true });
  const moment = replay.playbackSteps.findIndex(step => step.replayRelationIdentity?.stageIndex === 2);
  const link = replay.playbackSteps[moment].replayRelationLinks.find(item => item.renderFamily === 'trajectory');
  assert.equal(link?.targetNodeId, 'gan2');
  assert.ok(frameStructure(replay.playbackSteps[moment]).displayed.has('gan2'), 'the landing is painted as gan2 at its moment');
});

describe('Replay named node relabel', () => {
  /* In a stage whose claims own tree changes, each relation moment applies only
   * the changes its active claims own. A node a claim names without moving it
   * still changes at that claim's moment. In GPT-6.1 Sol's Basque ergative
   * (sol-final batch, n3-25-eu-ergative, reading 1, stage 6) the subject raises
   * to T's edge and T, named as the attracting head, relabels "edge" to
   * "edge:satisfied"; Replay held the new label until the Stage Record. */

  const leaf = (id, label, word, extra = {}) => ({ id, label, children: [], ...(word ? { word } : {}), ...extra });
  const node = (id, label, ...children) => ({ id, label, children });
  const predicate = (subject, edge) => node('finitePredicate', 'T',
    node('vP', 'v', subject, leaf('sleepV', 'V', 'slept')),
    leaf('finiteT', `T[present, ${edge}]`, 'did'));
  const record = {
    sentence: 'Jonek slept did.',
    inputTokens: ['Jonek', 'slept', 'did'],
    derivationStages: [
      { statement: 'Build the finite predicate.', stageRecord: 'T has an edge feature.', relations: [],
        workspaceForest: [predicate(leaf('jonLow', 'D', 'Jon', { lineageId: 'jon' }), 'edge'), leaf('declarativeC', 'C', null, { silent: true })],
        realizations: [{ nodeIds: ['jonLow'], tokenIndices: [0] }] },
      { statement: 'Raise the subject to the clause edge.', stageRecord: 'The subject satisfies the edge feature of T.',
        relations: [
          { relation: 'subject Internal Merge', anchors: { source: 'jonLow', landing: 'jonHigh', attractingHead: 'finiteT' }, priorAnchors: { source: 'jonLow' } },
          { relation: 'copy pronunciation and realization reassociation', anchors: { pronouncedOccurrence: 'jonHigh', silentOccurrence: 'jonLow' },
            priorAnchors: { previousRealizationSource: 'jonLow' } }
        ],
        workspaceForest: [node('subjectTP', 'T', leaf('jonHigh', 'D', 'Jon', { lineageId: 'jon' }),
          predicate(leaf('jonLow', 'D', 'Jon', { lineageId: 'jon', silent: true }), 'edge:satisfied')), leaf('declarativeC', 'C', null, { silent: true })],
        realizations: [{ nodeIds: ['jonHigh'], tokenIndices: [0] }] }
    ]
  };

  const find = (node, id) => node?.id === id ? node : (node?.children ?? []).map(child => find(child, id)).find(Boolean);

  test('a node a movement claim names but does not move relabels at that claim\'s moment', () => {
    const replay = prepareReplay({ ...structuredClone(record), includePlayback: true });
    const steps = replay.playbackSteps;
    const movement = steps.findIndex(step => step.replayRelationIdentity?.stageIndex === 1 && step.replayRelationIdentity.relationIndex === 0);
    assert(movement > 0);
    assert.equal(find(steps[movement - 1].replayCanvasData, 'finiteT').label, 'T[present, edge]');
    assert.equal(find(steps[movement].replayCanvasData, 'finiteT').label, 'T[present, edge:satisfied]');
    assert.deepEqual(checkStepSemantics(replay, record), []);
  });
});

describe('Replay pronunciation ownership', () => {
  const load = name => JSON.parse(fs.readFileSync(new URL(`../fixtures/replay-regressions/${name}.json`, import.meta.url)));
  const nodes = root => [root, ...(root.children ?? []).flatMap(nodes)];
  const find = (step, id) => nodes(step.replayCanvasData).find(node => node.id === id);
  const hierNode = (step, id) => hierarchy(step.replayCanvasData).descendants().find(node => node.data.id === id);
  const play = record => prepareReplay({ ...record, includePlayback: true }).playbackSteps;
  const material = node => Object.fromEntries(['label', 'word', 'silent', 'tokenIndex']
    .filter(key => Object.hasOwn(node, key)).map(key => [key, node[key]]));
  const hasBoundary = step => nodes(step.replayCanvasData).some(node => Object.hasOwn(node, 'replayPriorInheritedSilence'));

  test('Minimalist pending source keeps its prior pronunciation without undoing an active sibling', () => {
    const record = load('pending-source-pronunciation'), original = structuredClone(record);
    const steps = play(record);
    const moment = steps.findIndex(step => step.replayRelationIdentity?.stageIndex === 1
      && step.replayRelationIdentity.relationIndex === 1);
    const before = steps[moment - 1];
    assert(moment > 0);
    assert.equal(find(before, 'rVP').silent, true, 'current ancestor retains its authored silence');
    assert.equal(hasSilentOrGhostAncestor(hierNode(before, 'rV::__leaf')), true, 'earlier lower head stays silent');
    assert.equal(hasSilentOrGhostAncestor(hierNode(before, 'qBase::__leaf')), false, 'pending source remains pronounced');
    assert(collectPronouncedLeafNodeIdsInOrder(before.replayCanvasData).includes('qBase::__leaf'));
    assert.equal(hasSilentOrGhostAncestor(hierNode(steps[moment], 'qBase::__leaf')), true);
    assert.equal(hasSilentOrGhostAncestor(hierNode(steps[moment], 'qEdge::__leaf')), false);
    assert(!hasBoundary(steps.at(-1)), 'completed Replay contains only current authored pronunciation');
    assert.deepEqual(play(record), steps, 'rebuilding and seeking cannot retain a previous boundary');
    assert.deepEqual(record, original);
  });

  test('prior inherited silence and a source’s own silent child remain silent', () => {
    for (const inherited of [false, true]) {
      const record = load('pending-source-pronunciation');
      const priorSource = nodes(record.derivationStages[0].workspaceForest[0]).find(node => node.id === 'qBase');
      const priorParent = nodes(record.derivationStages[0].workspaceForest[0]).find(node => node.id === 'rVP');
      const currentSource = nodes(record.derivationStages[1].workspaceForest[0]).find(node => node.id === 'qBase');
      if (inherited) priorParent.silent = true;
      // The source’s preceding contents are restored as a whole, including its own silence.
      priorSource.silent = true;
      currentSource.silent = true;
      const original = structuredClone(record), steps = play(record);
      const moment = steps.findIndex(step => step.replayRelationIdentity?.stageIndex === 1
        && step.replayRelationIdentity.relationIndex === 1);
      assert.equal(hasSilentOrGhostAncestor(hierNode(steps[moment - 1], 'qBase::__leaf')), true);
      assert(!collectPronouncedLeafNodeIdsInOrder(steps[moment - 1].replayCanvasData).includes('qBase::__leaf'));
      assert(!hasBoundary(steps.at(-1)));
      assert.deepEqual(record, original);
    }
    const data = { id: 'current', label: 'XP', silent: true, children: [
      { id: 'source', label: 'DP', replayPriorInheritedSilence: false, children: [
        { id: 'overt', label: 'overt', word: 'overt' },
        { id: 'silent', label: 'silent', word: 'silent', silent: true }
      ] }
    ] };
    assert.deepEqual(collectPronouncedLeafNodeIdsInOrder(data), ['overt']);
    for (const node of hierarchy(data).leaves()) {
      assert.equal(hasSilentOrGhostAncestor(node), node.data.id === 'silent');
    }
    data.children[0].replayPriorInheritedSilence = true;
    assert.deepEqual(collectPronouncedLeafNodeIdsInOrder(data), []);
    assert(hierarchy(data).leaves().every(hasSilentOrGhostAncestor));
  });

  test('X-bar retained receiving head takes only its own fields at the head movement', () => {
    const record = load('receiving-head-material'), original = structuredClone(record), steps = play(record);
    const moment = steps.findIndex(step => step.replayRelationIdentity?.stageIndex === 1
      && step.replayRelationIdentity.relationIndex === 0);
    assert(moment > 0);
    assert.equal(find(steps[moment - 1], 'i').label, 'I⁰[finite, perfect, class 8]');
    assert.equal(find(steps[moment - 1], 'i').silent, true);
    assert.equal(find(steps[moment], 'i').label, 'I⁰');
    assert.equal(find(steps[moment], 'i').silent, undefined);
    assert.equal(hasSilentOrGhostAncestor(hierNode(steps[moment], 'v::__leaf')), false);
    assert.equal(find(steps[moment], 'iFeatures').silent, true);
    for (const id of ['i', 'v', 'iFeatures', 'verbTrace']) {
      assert.deepEqual(material(find(steps[moment], id)), material(find(steps.at(-1), id)));
    }
    assert(!hasBoundary(steps.at(-1)));
    assert.deepEqual(play(record), steps);
    assert.deepEqual(record, original);
  });

  test('receiving-container word and token fields wait for an independent later realization', () => {
    const record = load('receiving-head-material');
    const findAuthored = (stageIndex, id) => record.derivationStages[stageIndex].workspaceForest
      .flatMap(nodes).find(node => node.id === id);
    findAuthored(0, 'i').word = 'prior';
    Object.assign(findAuthored(1, 'i'), { word: 'final', tokenIndex: 2 });
    record.derivationStages[1].relations.splice(1, 0, {
      relation: 'VocabularyInsertion', anchors: { terminal: 'i' }, priorAnchors: { terminal: 'i' },
      values: { input: 'prior', output: 'final' }
    });
    const original = structuredClone(record), steps = play(record);
    const moments = steps.filter(step => step.replayRelationIdentity?.stageIndex === 1);
    const receiving = find(moments[0], 'i');
    assert.equal(receiving.label, 'I⁰');
    assert.equal(receiving.silent, undefined);
    assert.deepEqual(receiving.children.map(node => node.id), ['v', 'iFeatures']);
    assert.equal(receiving.word, 'prior');
    assert.equal(receiving.tokenIndex, undefined);
    assert.equal(find(moments[1], 'i').word, 'final');
    assert.equal(find(moments[1], 'i').tokenIndex, 2);
    assert.deepEqual(record, original);
  });
});

describe('Display word material', () => {
  const leaf = (word, changes = {}) => ({ id: 'word', label: word, word, replayOrigin: { kind: 'word', ownerId: 'owner' }, ...changes });
  const owner = (word, display, changes = {}) => ({ id: 'owner', label: 'D', word, children: [leaf(display)], ...changes });
  function seeds(before, after, hiddenOwner = false) {
    const scenes = [before, after].map((canvas, index) => {
      const root = d3.tree().nodeSize([100, 100])(d3.hierarchy(canvas)); applyVizIds(root);
      const nodes = new Map(root.descendants().filter(node => !hiddenOwner || getNodeId(node) !== 'owner').map(node => {
        node.x += index * 50; return [getNodeId(node), node];
      }));
      const coordinates = new Map([...nodes].map(([id, node]) => [id, { x: node.x, y: node.y }]));
      return { canvas, nodes, coordinates, size: [1000, 1000], step: {} };
    });
    return workspaceComponentLifetimeSeeds(scenes, new Map(scenes.map(s => [s.canvas, s.coordinates])), scene => [...scene.nodes.values()]);
  }
  test('sentence-case display change keeps the same authored word lifetime', () => {
    const before = owner('The', 'The'), after = owner('The', 'the');
    const original = JSON.stringify([before, after]);
    assert.deepEqual(seeds(before, after), [{ index: 1, rootId: 'owner' }]);
    assert.equal(JSON.stringify([before, after]), original);
  });
  for (const [name, after] of [
    ['different authored spelling', owner('A', 'A')],
    ['authored casing change', owner('the', 'the')],
    ['silent occurrence', owner('The', 'The', { silent: true })]
  ]) test(`${name} ends the previous material lifetime`, () => assert.deepEqual(seeds(owner('The', 'The'), after), []));
  test('a display child separated by an invisible owner cannot borrow its spelling', () => {
    assert.deepEqual(seeds(owner('The', 'The'), owner('The', 'the'), true), []);
  });
  test('only an exact generated leaf and owner pair can share authored spelling', () => {
    const syntaxOwner = owner('The', 'the');
    assert.equal(authoredDisplayWord(leaf('the'), syntaxOwner), 'The');
    assert.equal(authoredDisplayWord(leaf('the'), undefined), undefined);
    assert.equal(authoredDisplayWord(leaf('the', { replayOrigin: undefined }), syntaxOwner), undefined);
    assert.equal(authoredDisplayWord(leaf('the', { replayOrigin: { kind: 'word', ownerId: 'other' } }), syntaxOwner), undefined);
    assert.equal(authoredDisplayWord(leaf('that'), syntaxOwner), undefined);
    assert.equal(authoredDisplayWord(leaf('the', { children: [{ id: 'child', label: 'N' }] }), syntaxOwner), undefined);
  });

  test('wordless category leaves retain category identity regardless of silence', () => {
    for (const label of ['C', 'T', 'I', 'v', 'D', 'N', 'DP']) {
      for (const silent of [true, false, undefined]) {
        const node = { id: 'n', label, children: [], ...(silent === undefined ? {} : { silent }) };
        const original = structuredClone(node);
        assert.equal(isWordlessCategoryLeaf(node), true);
        assert.deepEqual(buildRenderableCommittedCanvasData(node), original);
        assert.deepEqual(node, original);
      }
    }
  });

  test('lexical content, traces and nulls do not acquire wordless-category styling', () => {
    for (const fields of [
      { label: 'N', word: 'book', silent: true },
      { label: 'I', word: 'I', tokenIndex: 0 },
      { label: 't_1', silent: true },
      { label: '\u2205', silent: true }
    ]) {
      assert.equal(isWordlessCategoryLeaf({ id: 'n', children: [], ...fields }), false);
    }
    // Pronunciation is authored in `word`. A wordless leaf is an abstract
    // category whatever its label spells or however it is cased; a stray
    // tokenIndex on it is a contract defect for diagnostics, not a word.
    for (const fields of [
      { label: 'I', tokenIndex: 0 },
      { label: 'book' },
      { label: 'appl' },
      { label: 'Appl' },
      { label: 'voice', silent: true },
      { label: 'Neg' }
    ]) {
      assert.equal(isWordlessCategoryLeaf({ id: 'n', children: [], ...fields }), true);
    }
    const tree = buildRenderableCommittedCanvasData({ id: 'n', label: 'N', word: 'book', silent: true, children: [] });
    assert.equal(tree.label, 'N');
    assert.equal(tree.children[0].word, 'book');
    assert.equal(isWordlessCategoryLeaf(tree.children[0]), false);
  });

  test('terminal identity follows authored words, not category-shaped spelling', () => {
    for (const word of ['I', 'A', 'P', 'DP', 't', 'unknown']) for (const silent of [true, false]) {
      assert.equal(isDisplayTerminalNode({ label: 'D', word, silent }), true, word);
      assert.equal(isDisplayTerminalNode({ label: word, children: [{ label: 'N', word: 'child' }] }), false);
    }
    for (const label of ['I', 'A', 'P', 'DP', 'unfamiliar category', 't[NP]']) {
      assert.equal(isDisplayTerminalNode({ label }), false, label);
    }
    for (const label of ['t', 't1', '∅']) assert.equal(isDisplayTerminalNode({ label }), true, label);
  });

  // One authored lexical node {label, word} is one lexical item: Replay selects
  // it with its category in one step. Only authored one-child nodes above it
  // (N′, NP) project.
  const noun = { id: 'n', label: 'N', word: 'teachers', children: [] };
  const subject = () => ({ id: 'dp', label: 'DP', children: [{ id: 'd', label: 'D', silent: true, children: [] },
    { id: 'np', label: 'NP', children: [{ id: 'nbar', label: 'N′', children: [structuredClone(noun)] }] }] });
  const verb = () => ({ id: 'v', label: 'V', word: 'sleep', children: [] });
  const stage = (statement, workspaceForest) => ({ statement, stageRecord: statement, relations: [], workspaceForest });
  const replay = prepareReplay({
    sentence: 'teachers sleep',
    includePlayback: true,
    derivationStages: [
      stage('Build the subject.', [subject()]),
      stage('Select the verb.', [subject(), verb()]),
      stage('Merge the clause.', [{ id: 's', label: 'S', children: [subject(), verb()] }])
    ]
  });
  const steps = replay.playbackSteps.filter(step => step.replayKind === 'micro');
  const shown = (step, id) => step.replayVisibleNodeIds.includes(id);

  test('a pronounced lexical item appears once, with its word and category together', () => {
    for (const [id, word, category] of [['n', 'teachers', 'N'], ['v', 'sleep', 'V']]) {
      const introducing = steps.filter(step => step.targetNodeId === id || step.targetNodeId === `${id}::__leaf`);
      assert.deepEqual(introducing.map(step => step.operation), ['LexicalSelect'], `${id} has one structural step`);
      const [select] = introducing;
      assert.equal(select.targetNodeId, id, 'the step selects the authored node');
      assert.equal(formatPlaybackOperationTitle(select), `Select ${word}`);
      assert.ok(shown(select, id) && shown(select, `${id}::__leaf`), `${category} and ${word} appear at the same step`);
      for (const step of replay.playbackSteps)
        assert.equal(shown(step, id), shown(step, `${id}::__leaf`), `${id}: label and word are never shown apart`);
    }
  });

  test('authored one-child nodes above the head still project, and a silent head is still selected', () => {
    const operations = new Map(steps.filter(step => step.sourceFrameIndex === 0).map(step => [step.targetNodeId, step.operation]));
    // Built bottom-up: the complement NP is complete before D is selected to merge with it.
    assert.deepEqual([...operations], [['n', 'LexicalSelect'], ['nbar', 'Project'], ['np', 'Project'], ['d', 'LexicalSelect'],
      ['dp', 'ExternalMerge']]);
  });
});
