import test from 'node:test';
import assert from 'node:assert/strict';
import {
  prepareTreeBankSave,
  reopenedReplayStep,
  restoreTreeBankBundle,
  validateTreeBankRecord,
  validateTreeBankWork,
  validateTreeBankPreview
} from '../services/treeBankRecords.ts';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { captureVisibleTreeSnapshot } from '../services/treeSnapshot.ts';
import { buildMilesNotation } from '../services/milesNotation.ts';

const input = () => ({ id: 'work', sentence: '猫 sees café 🦉', framework: 'minimalism', activeParseIndex: 1, createdAt: '2026-10-06T00:00:00Z', updatedAt: '2026-10-06T01:00:00Z', view: 'derivation', replayStep: 12, abstractionMode: true, bundle: { analyses: [{ tree: { id: '猫' }, derivationStages: [], provenance: { framework: 'minimalism', timestamp: 'exact' } }, { finalForest: [{ id: 'café' }], derivationStages: [{ statement: 'exact stage', stageRecord: 'exact record', workspaceForest: [], relations: [] }] }], ambiguityDetected: true, ambiguityNote: 'é', sentence: '猫 sees café 🦉', inputTokens: ['猫', 'sees', 'café', '🦉'], requestedModelRoute: 'gpt', requestedModelId: 'exact', requestedReasoningEffort: 'high', modelUsed: 'actual', rawModelOutput: { text: '{raw}' }, generationRecord: { prompt: 'exact', usage: { tokens: 12 }, extra: [null, false, 'é'] } } });
test('exact multi-analysis bundle and view roundtrip, immutable and content addressed', async () => {
  const source = input(); const result = await prepareTreeBankSave(source);
  assert.deepEqual(await restoreTreeBankBundle(result.work, result.records), source.bundle);
  assert.equal(result.work.activeParseIndex, 1); assert.equal(result.work.replayStep, 12);
  assert.deepEqual(result.work.stageCounts, [0, 1]); assert.ok(Object.isFrozen(result.records[0].payload));
  assert.equal(result.records.filter(record => record.payload.rawModelOutput).length, 1);
  const again = await prepareTreeBankSave({ ...source, id: 'another' });
  assert.deepEqual(again.work.analysisIds, result.work.analysisIds);
  source.bundle.analyses.reverse(); const reordered = await prepareTreeBankSave(source);
  assert.deepEqual(reordered.work.analysisIds, [...result.work.analysisIds].reverse());
});
test('different alternatives never overwrite and identical alternatives deduplicate', async () => {
  const source = input(); const first = await prepareTreeBankSave(source);
  source.bundle.analyses[0].tree.id = 'different'; const next = await prepareTreeBankSave(source);
  assert.notEqual(first.work.analysisIds[0], next.work.analysisIds[0]);
  source.bundle.analyses = [source.bundle.analyses[0], source.bundle.analyses[0]];
  const repeated = await prepareTreeBankSave(source); assert.equal(repeated.records.length, 2);
  assert.deepEqual(await restoreTreeBankBundle(repeated.work, repeated.records), source.bundle);
});
test('tampering, missing joins and invalid view metadata fail closed', async () => {
  const saved = await prepareTreeBankSave(input());
  await assert.rejects(validateTreeBankRecord({ ...saved.records[0], payload: { tree: { id: 'tamper' } } }), /integrity/);
  await assert.rejects(validateTreeBankWork({ ...saved.work, activeParseIndex: 0 }), /integrity/);
  await assert.rejects(restoreTreeBankBundle(saved.work, saved.records.slice(1)), /Missing/);
  for (const patch of [{ activeParseIndex: 2 }, { activeParseIndex: -1 }, { replayStep: -1 }, { replayStep: 1.5 }, { view: 'bad' }, { framework: 'xbar' }, { updatedAt: '2020-01-01' }]) await assert.rejects(prepareTreeBankSave({ ...input(), ...patch }));
});
test('rejects non-JSON input and malformed bundle without repair', async () => {
  for (const bad of [NaN, Infinity, undefined, new Date()]) { const source = input(); source.bundle.generationRecord = bad; await assert.rejects(prepareTreeBankSave(source)); }
  const source = input(); source.bundle.self = source.bundle; await assert.rejects(prepareTreeBankSave(source), /cycle/);
  for (const bundle of [{ analyses: [], ambiguityDetected: false }, { analyses: [{}], ambiguityDetected: false }, { analyses: [{ tree: {} }], ambiguityDetected: 'false' }]) await assert.rejects(prepareTreeBankSave({ ...input(), bundle }));
});
test('large raw output remains exact; absent optional fields remain absent', async () => {
  const source = input(); source.bundle.rawModelOutput.text = '🦉'.repeat(600_000); delete source.bundle.generationRecord;
  const saved = await prepareTreeBankSave(source); const restored = await restoreTreeBankBundle(saved.work, saved.records);
  assert.deepEqual(restored, source.bundle); assert.equal('generationRecord' in restored, false);
});
test('preview hash and reference roundtrip', async () => {
  const saved = await prepareTreeBankSave({ ...input(), treeSnapshotDataUrl: 'data:image/png;base64,YQ==' });
  assert.equal(saved.work.previewId, saved.preview.id);
  assert.deepEqual(await validateTreeBankPreview(saved.preview), saved.preview);
  await assert.rejects(validateTreeBankPreview({ ...saved.preview, dataUrl: 'data:image/png;base64,Yg==' }), /integrity/);
});
test('accepts the existing SVG snapshot image carrier and preserves its bytes', async () => {
  const dataUrl = `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><text>猫</text></svg>').toString('base64')}`;
  const saved = await prepareTreeBankSave({ ...input(), treeSnapshotDataUrl: dataUrl });
  assert.equal(saved.preview.dataUrl, dataUrl);
  assert.deepEqual(await validateTreeBankPreview(saved.preview), saved.preview);
  await assert.rejects(prepareTreeBankSave({ ...input(), treeSnapshotDataUrl: 'data:text/html;base64,YQ==' }), /preview/);
});
test('generation prompt contract framework must match the saved work', async () => {
  const source = input();
  delete source.bundle.analyses[0].provenance.framework;
  source.bundle.generationRecord.promptContract = { framework: 'minimalism', exactExtra: 'unchanged' };
  const saved = await prepareTreeBankSave(source);
  assert.deepEqual(await restoreTreeBankBundle(saved.work, saved.records), source.bundle);
  await assert.rejects(prepareTreeBankSave({ ...source, framework: 'xbar' }), /Generation framework/);
});
test('an analysis kept by the sentence check is saved with its check and counted as invalid', async () => {
  const source = input();
  const check = { status: 'failed', ruleId: 'SPELLOUT_MISMATCH', sentence: '猫 sees café 🦉', treeReading: 'sees 猫 café 🦉', spaced: true, inputTokens: ['sees', '猫', 'café', '🦉'],
    words: [{ text: 'sees', sentenceIndex: 1, span: [2, 6], outOfOrder: true, nodeIds: ['s'] }, { text: '猫', sentenceIndex: 0, span: [0, 1], outOfOrder: true, nodeIds: ['猫'] },
      { text: 'café', sentenceIndex: 2, span: [7, 11], outOfOrder: false, nodeIds: ['café'] }, { text: '🦉', sentenceIndex: 3, span: [12, 13], outOfOrder: false, nodeIds: ['o'] }] };
  source.bundle.analyses[1].sentenceCheck = check;
  const result = await prepareTreeBankSave(source);
  assert.equal(result.work.invalidAnalyses, 1);
  assert.deepEqual((await restoreTreeBankBundle(result.work, result.records)).analyses[1].sentenceCheck, check);
  // A work without one keeps the old record shape.
  assert.equal('invalidAnalyses' in (await prepareTreeBankSave(input())).work, false);
  source.bundle.analyses[1].sentenceCheck = { ...check, words: [{ text: 'sees' }] };
  await assert.rejects(prepareTreeBankSave(source), /Invalid sentence check/);
});
test('a kept flag is true or absent, and starring rehashes only the wrapper', async () => {
  const { setTreeBankWorkKept } = await import('../services/treeBankRecords.ts');
  const saved = await prepareTreeBankSave(input());
  assert.equal('kept' in saved.work, false);
  const kept = await setTreeBankWorkKept(saved.work, true);
  assert.equal(kept.kept, true); assert.notEqual(kept.sha256, saved.work.sha256);
  assert.deepEqual(await restoreTreeBankBundle(kept, saved.records), input().bundle);
  assert.deepEqual(await setTreeBankWorkKept(kept, false), saved.work);
  assert.equal((await prepareTreeBankSave({ ...input(), kept: true })).work.kept, true);
  await assert.rejects(validateTreeBankWork({ ...saved.work, kept: false }), /kept must be true/);
  await assert.rejects(validateTreeBankWork({ ...kept, kept: undefined }), /integrity|kept/);
  await assert.rejects(prepareTreeBankSave({ ...input(), kept: 'yes' }), /kept/);
});

test('Replay saves reopen on their frame; Canopy and Notes saves reopen paused on the finished tree', async () => {
  assert.equal(reopenedReplayStep('derivation', 12), 12);
  assert.equal(reopenedReplayStep('derivation', null), null, 'a Replay save with no frame plays from the start');
  for (const view of ['tree', 'notes']) for (const step of [null, 3]) {
    assert.equal(reopenedReplayStep(view, step), Number.MAX_SAFE_INTEGER, `${view} opens on Replay's last frame`);
  }
  const { view: _view, ...unnamed } = input();
  assert.equal((await prepareTreeBankSave(unnamed)).work.view, 'derivation', 'a save naming no view records Replay');
  for (const view of ['tree', 'notes']) {
    const earlier = await prepareTreeBankSave({ ...input(), view });
    assert.equal((await validateTreeBankWork(earlier.work)).view, view, 'earlier views stay readable');
  }
});

const parse = path => ts.createSourceFile(path, readFileSync(new URL(path, import.meta.url), 'utf8'),
  ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
// Use the mounted tree's real selector attributes, so the capture test catches
// a broken integration even when toolbar SVG icons still exist.
const visualizer = parse('../components/TreeVisualizer.tsx');
const find = (root, predicate) => {
  if (predicate(root)) return root;
  return ts.forEachChild(root, node => find(node, predicate));
};
const treeSvg = find(visualizer, node => ts.isJsxSelfClosingElement(node)
  && node.tagName.getText(visualizer) === 'svg'
  && node.attributes.properties.some(prop => prop.name?.getText(visualizer) === 'ref'
    && prop.initializer?.getText(visualizer) === '{svgRef}'));
assert.ok(treeSvg, 'the rendered tree SVG must exist');
const treeAttributes = Object.fromEntries(treeSvg.attributes.properties
  .filter(prop => prop.initializer && ts.isStringLiteral(prop.initializer))
  .map(prop => [prop.name.getText(visualizer), prop.initializer.text]));

// The production capture runs against ordered SVG candidates. Browser checks
// cover actual DOM selection, geometry, rasterization and IndexedDB persistence.
const element = (tag, attrs, textContent, parent = null, computed = {}) => ({
  tag, attrs: { ...attrs }, textContent, parent,
  computed,
  styles: {},
  children: [],
  get style() { return { setProperty: (key, value) => { this.styles[key] = value; } }; },
  get firstChild() { return null; },
  cloneNode() {
    const clone = element(this.tag, this.attrs, this.textContent);
    clone.children = this.children.map(child => child.cloneNode());
    if (this.getBBox) clone.getBBox = this.getBBox;
    return clone;
  },
  setAttribute(name, value) { this.attrs[name] = value; },
  insertBefore() {},
  querySelector(selector) { return select(this.querySelectorAll('*'), selector); },
  querySelectorAll(selector = '*') {
    const all = this.children.flatMap(child => [child, ...child.querySelectorAll('*')]);
    return selector === '*' ? all : all.filter(node => matches(node, selector));
  },
  appendChild(child) { child.parent = this; this.children.push(child); },
  remove() { this.parent.children.splice(this.parent.children.indexOf(this), 1); },
  replaceChildren(...children) { this.children = children; },
  get viewBox() { const [x, y, width, height] = this.attrs.viewBox.split(' ').map(Number); return { baseVal: { x, y, width, height } }; }
});
const matches = (node, selector) => {
  const tag = selector.match(/^[a-z]+/u)?.[0];
  const className = selector.match(/\.([\w-]+)/u)?.[1];
  const attribute = selector.match(/\[([\w-]+)(?:="([^"]*)")?\]/u);
  return (!tag || node.tag === tag)
    && (!className || (node.attrs.class || '').split(' ').includes(className))
    && (!attribute || (attribute[2] === undefined
      ? attribute[1] in node.attrs : node.attrs[attribute[1]] === attribute[2]));
};
const select = (nodes, selector) => {
  const parts = selector.trim().split(/\s+/u);
  return nodes.find(node => {
    if (!matches(node, parts.at(-1))) return false;
    let ancestor = node.parent;
    for (const part of parts.slice(0, -1).reverse()) {
      while (ancestor && !matches(ancestor, part)) ancestor = ancestor.parent;
      if (!ancestor) return false;
      ancestor = ancestor.parent;
    }
    return true;
  }) ?? null;
};
const capture = (nodes, serialized = [], body = element('body', {}, '')) => {
  const document = {
    body,
    querySelector: selector => select(nodes, selector),
    createElementNS: (_namespace, tag) => element(tag, {}, '')
  };
  const XMLSerializer = class { serializeToString(node) { serialized.push(node); return node.textContent; } };
  const getComputedStyle = node => ({ getPropertyValue: property => node.computed[property] || '' });
  const globals = { XMLSerializer, getComputedStyle };
  const originals = Object.fromEntries(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  try {
    for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { value, configurable: true });
    return captureVisibleTreeSnapshot(document);
  } finally {
    for (const [key, descriptor] of Object.entries(originals)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  }
};

test('Tree Bank preview captures syntax when Replay toolbar icons precede it', () => {
  const canvas = element('div', { class: 'tree-canvas-bg' }, '');
  const button = element('button', {}, '', canvas);
  const icon = element('svg', { class: 'lucide lucide-scan' }, 'Fit icon', button);
  const tree = element('svg', treeAttributes, 'CP → Which book did John buy? ∅', canvas);
  const before = { ...tree.attrs };
  const snapshot = capture([icon, tree]);
  assert.equal(Buffer.from(snapshot.split(',')[1], 'base64').toString('utf8'), tree.textContent);
  assert.deepEqual(tree.attrs, before, 'capturing must not mutate the live tree');
});

test('Tree Bank preview does not substitute an icon when no tree is mounted', () => {
  const canvas = element('div', { class: 'tree-canvas-bg' }, '');
  const icon = element('svg', { class: 'lucide lucide-scan' }, 'Fit icon', canvas);
  assert.equal(capture([icon]), undefined);
});

test('Tree Bank preview keeps stylesheet-only paint and hidden syntax without changing geometry', () => {
  const tree = element('svg', treeAttributes, 'tree');
  const path = element('path', { d: 'M 0 0 L 20 20' }, '', tree,
    { fill: 'none', stroke: 'rgb(52, 211, 153)', 'stroke-width': '2px' });
  const hidden = element('text', { transform: 'translate(20,30)' }, 'later', tree,
    { opacity: '0', fill: 'rgb(236, 253, 245)', 'font-size': '14px' });
  tree.children = [path, hidden];
  const serialized = [];
  capture([tree], serialized);
  const [savedPath, savedHidden] = serialized[0].children;
  assert.equal(savedPath.styles.fill, 'none', 'open paths must not become filled polygons');
  assert.equal(savedPath.styles.stroke, path.computed.stroke);
  assert.equal(savedPath.styles['stroke-width'], '2px');
  assert.equal(savedHidden.styles.opacity, '0', 'unrevealed syntax must stay hidden');
  assert.equal(savedHidden.styles.fill, hidden.computed.fill);
  assert.equal(savedHidden.styles['font-size'], '14px');
  assert.deepEqual(savedHidden.attrs, hidden.attrs);
  assert.equal('transform' in savedHidden.styles, false, 'paint must not override the geometry transform');
  assert.deepEqual(path.styles, {}, 'the live tree must remain untouched');
});

test('Tree Bank fits the visible plaque viewport without dropping its clipped rows', () => {
  const tree = element('svg', treeAttributes, 'tree');
  const group = element('g', {}, '', tree);
  const viewport = element('svg', { 'data-babel-plaque-viewport': 'true', viewBox: '4 4 582 552' }, '', group);
  viewport.children = [element('text', {}, 'All authored rows, including the last one', viewport)];
  group.children = [viewport];tree.children = [group];
  group.getBBox = function () {
    return { x: 0, y: 0, width: 1000, height: this.querySelector('text') ? 6000 : 600 };
  };
  const body = element('body', {}, '');
  const saved = [];
  capture([tree], saved, body);
  assert.equal(saved[0].querySelector('text').textContent, viewport.children[0].textContent);
  const transform = saved[0].querySelector('g').attrs.transform;
  assert.match(transform, /scale\(1\.393/);
  assert.equal(body.children.length, 0, 'the measurement copy is removed');
  assert.equal(group.attrs.transform, undefined, 'the live tree remains untouched');
  assert.equal(viewport.children.length, 1);
});

test('Tree Bank preview is unavailable outside a browser', () => {
  assert.equal(captureVisibleTreeSnapshot(), undefined);
});

test('Tree Bank preview keeps the current transform when SVG bounds are unavailable', () => {
  const tree = element('svg', treeAttributes, 'tree');
  const group = element('g', { transform: 'translate(4,5) scale(0.8)' }, '', tree);
  group.getBBox = () => { throw new Error('SVG is detached'); };
  tree.children = [group];
  const saved = [];
  capture([tree], saved);
  assert.equal(saved[0].querySelector('g').attrs.transform, group.attrs.transform);
});

test('Tree Bank removes its measurement copy even when plaque measurement fails', () => {
  const tree = element('svg', treeAttributes, 'tree');
  const group = element('g', { transform: 'translate(4,5)' }, '', tree);
  const viewport = element('svg', { 'data-babel-plaque-viewport': 'true', viewBox: '4 4 582 552' }, '', group);
  viewport.children = [element('text', {}, 'Authored row', viewport)];
  group.children = [viewport];
  tree.children = [group];
  group.getBBox = function () {
    if (!this.querySelector('text')) throw new Error('Measurement unavailable');
    return { x: 0, y: 0, width: 1000, height: 6000 };
  };
  const body = element('body', {}, '');
  const saved = [];
  capture([tree], saved, body);
  assert.equal(body.children.length, 0);
  assert.equal(saved[0].querySelector('text').textContent, 'Authored row');
  assert.equal(saved[0].querySelector('g').attrs.transform, group.attrs.transform);
});

const terminal = (label, word) => ({ id: label, label, ...(word === undefined ? {} : { word }) });
const branch = (label, children) => ({ id: label, label, children });

test('bracket notation preserves the ordered forest and Unicode lexical content', () => {
  const forest = [
    branch('TP', [branch('DP', [terminal('N', 'Öğretmenin')]), branch('T’', [terminal('T'), branch('VP', [terminal('V', 'okuduğu')])])]),
    branch('NP', [terminal('N', 'الطالبة')])
  ];
  const original = structuredClone(forest);
  assert.equal(buildMilesNotation(forest), '[TP [DP Öğretmenin] [T’ [T ∅] [VP okuduğu]]]\n[NP الطالبة]');
  assert.deepEqual(forest, original, 'serialization must leave authored syntax unchanged');
});

test('bracket notation escapes token delimiters and keeps existing leaf conventions', () => {
  assert.equal(buildMilesNotation([
    branch('NP [subject]', [terminal('N', 'a [quoted] word')]),
    terminal('word'),
    terminal('NP'),
    terminal(''),
    terminal('D’')
  ]), '[NP_(subject) a_(quoted)_word]\nword\n[NP ∅]\n∅\n[D’ ∅]');
});

test('bracket notation skips absent nodes without merging independent roots', () => {
  assert.equal(buildMilesNotation([null, branch('X', [null, terminal('noun')]), terminal('another')]), '[X noun]\nanother');
  assert.equal(buildMilesNotation([]), '');
});
