import assert from 'node:assert/strict';
import test from 'node:test';
import * as d3 from 'd3';
import { applyVizIds, getNodeId } from '../replay/displayIdentity.ts';
import {
  collectTreeInkMeasurements,
  createTreeBranchInk,
  createTreeInkCache,
  treeInkObstacles,
  prepareTreeInkSubtrees
} from '../replay/treeInkGeometry.ts';
import { visibleComponentNodes } from '../replay/visibleComponent.ts';
import { plaqueTreeObstacles } from '../replay/relations/plaquePlacement.ts';
import {
  REPLAY_GENERATED_TERMINAL_GLYPHS,
  formatIndexedSurfaceForDisplayValue
} from '../replay/replaySurfaceNotation.ts';
import { categoryTextLayout } from '../replay/categoryTextLayout.ts';
import { treeInkMetricKey } from '../replay/treeInkMetricKey.ts';
import { buildStageCoordinateReservations } from '../replay/stageCoordinates.ts';
import { createTreeInkTextMeasure } from '../components/treeInkTextMeasure.ts';
import { TERMINAL_FONT, TERMINAL_INDEX_FONT } from '../replay/rendererMetrics.ts';

const widths = text => [...text].length * 20;
const metrics = (text, style) => ({ width: widths(text), left: 0, right: widths(text),
  ascent: style === 'category' ? 31 : 43, descent: style.includes('index') ? 24 : 2,
  fontAscent: style === 'terminal' ? 56 : 42, fontDescent: 14 });
const nodes = () => {
  const root = d3.hierarchy({ id: 'root:with:colons', label: 'V', children: [
    { id: 'word:with:colons', label: 'mér', word: 'mér' }
  ] });
  applyVizIds(root);
  root.each(node => { node.x = 300; node.y = node.depth * 210; });
  return root.descendants();
};

test('composed subtree ink exactly preserves roots, visibility holes, styled variants and precise branch order', () => {
  const root = d3.hierarchy({ id: 'forest', label: 'workspace', replayOrigin: { kind: 'workspace' }, children: [
    { id: 'root', label: 'CP', children: [
      { id: 'left', label: 'NP', children: [{ id: 'word', label: 'N', word: 'Mér' }] },
      { id: 'hidden', label: 'VP', children: [
        { id: 'gap', label: 't_i' }, { id: 'right', label: 'V', word: 'saw' }
      ] }
    ] }, { id: 'other', label: 'C', word: 'that' }
  ] });
  applyVizIds(root);
  root.each((node, i) => { node.x = (i % 2 ? -1 : 1) * (125.25 + i * 200); node.y = node.depth * 210.75; });
  const all = root.descendants();
  const labels = new Map(all.map(node => [getNodeId(node), [
    { kind: 'category', bounds: { x: -48, y: -39, width: 97, height: 46 } },
    { kind: 'category', bounds: { x: -58, y: -41, width: 114, height: 53 } },
    { kind: 'terminal', bounds: { x: -88, y: 66, width: 161, height: 72 } }
  ]]));
  for (const hidden of [[], ['forest'], ['hidden'], ['forest', 'hidden'], ['left', 'word']]) {
    const visible = new Map(all.filter(node => !hidden.includes(getNodeId(node))).map(node => [getNodeId(node), node]));
    for (const precise of [false, true]) for (const inkMeasure of [undefined, metrics])
      for (const styled of [undefined, run => run.bounds, run => run.kind === 'terminal' ? undefined : run.bounds]) {
        const prepared = prepareTreeInkSubtrees(visible, widths, inkMeasure, precise, labels, styled);
        for (const node of [...all].reverse()) assert.deepEqual(prepared(node),
          treeInkObstacles(visibleComponentNodes(node, visible), widths, inkMeasure, precise, labels, styled),
          `${getNodeId(node)} with hidden ${hidden} retains complete ordered ink`);
      }
  }
});

test('cached tree ink equals direct measurement of any node list, and follows moved nodes', () => {
  const root = d3.hierarchy({ id: 'forest', label: 'workspace', replayOrigin: { kind: 'workspace' }, children: [
    { id: 'root', label: 'CP', children: [
      { id: 'left', label: 'NP', children: [{ id: 'word', label: 'N', word: 'Mér' }] },
      { id: 'hidden', label: 'VP', children: [{ id: 'gap', label: 't_i' }, { id: 'right', label: 'V', word: 'saw' }] }
    ] }, { id: 'other', label: 'C', word: 'that' }
  ] });
  applyVizIds(root);
  const all = root.descendants();
  const labels = new Map(all.map(node => [getNodeId(node), [
    { kind: 'category', bounds: { x: -48, y: -39, width: 97, height: 46 } },
    { kind: 'terminal', bounds: { x: -88, y: 66, width: 161, height: 72 } }
  ]]));
  for (const inkMeasure of [undefined, metrics]) for (const styled of [undefined, run => run.bounds]) {
    const cache = createTreeInkCache(widths, inkMeasure, labels, styled);
    // Whole moves, then the parent alone: a branch follows either endpoint.
    for (const [dx, dy, only] of [[0, 0], [1 / 3, 0], [1 / 3, 1 / 7], [0, 1 / 7], [-0, 0], [0, 9, 'root'], [5, 0, 'root']]) {
      root.each((node, i) => {
        if (only && getNodeId(node) !== only) return;
        node.x = (i % 2 ? -1 : 1) * (125.25 + i * 200) + dx; node.y = node.depth * 210.75 - dy;
      });
      const visible = new Map(all.filter(node => getNodeId(node) !== 'hidden').map(node => [getNodeId(node), node]));
      const lists = [all, all.slice(1).reverse(), all.filter((_, i) => i % 2), ...all.map(node => visibleComponentNodes(node, visible))];
      for (const list of lists) for (const precise of [false, true]) {
        assert.deepEqual(cache.obstacles(list, precise), treeInkObstacles(list, widths, inkMeasure, precise, labels, styled));
      }
    }
  }
});

test('canvases sharing one branch store sample each branch once and keep their own label ink', () => {
  const root = d3.hierarchy({ id: 'root', label: 'VP', children: [{ id: 'left', label: 'N', word: 'Mia' }, { id: 'right', label: 'V', word: 'saw' }] });
  applyVizIds(root);
  root.each((node, i) => { node.x = 100.5 + i * 140; node.y = node.depth * 210.75; });
  const all = root.descendants(), [parent, child] = all;
  // Two canvases of one placement: the same branches, differently styled labels.
  const runs = width => new Map(all.map(node => [getNodeId(node), [{ kind: 'category', bounds: { x: -width / 2, y: -39, width, height: 46 } }]]));
  const [narrow, wide] = [runs(40), runs(160)], styled = run => run.bounds, branches = createTreeBranchInk();
  const first = createTreeInkCache(widths, metrics, narrow, styled, branches), second = createTreeInkCache(widths, metrics, wide, styled, branches);
  for (const precise of [false, true]) {
    assert.equal(first.branch(parent, child, precise), second.branch(parent, child, precise), 'one sampled array per exact branch');
    assert.deepEqual(first.obstacles(all, precise), treeInkObstacles(all, widths, metrics, precise, narrow, styled));
    assert.deepEqual(second.obstacles(all, precise), treeInkObstacles(all, widths, metrics, precise, wide, styled));
  }
  assert.notDeepEqual(first.own(parent), second.own(parent), 'label ink stays with its canvas');
  const separate = createTreeInkCache(widths, metrics, narrow, styled);
  assert.notEqual(separate.branch(parent, child, true), first.branch(parent, child, true));
  assert.deepEqual(separate.branch(parent, child, true), first.branch(parent, child, true));
});

test('missing or nonfinite font metrics preserve the existing rectangles exactly', () => {
  for (const measure of [undefined, () => undefined, () => ({width:1,left:0,right:1}),
    () => ({...metrics('', 'terminal'), descent: NaN})]) {
    const current = nodes();
    assert.deepEqual(treeInkObstacles(current, widths, measure, true), plaqueTreeObstacles(current, widths, true));
  }
});

test('terminal envelope includes case variants, fallback font and every generated index glyph', () => {
  const requests = [];
  const measure = (text, style) => {
    requests.push([text, style]);
    return { ...metrics(text, style),
      descent: text === REPLAY_GENERATED_TERMINAL_GLYPHS && style === 'terminal' ? 29 : 2,
      fontAscent: text === 'Mér' && style === 'terminal' ? 71 : 56 };
  };
  const result = collectTreeInkMeasurements('V', 'mér', widths, measure);
  assert.equal(result.terminal.ascent, 71);
  assert.equal(result.terminal.descent, 29);
  assert(requests.some(([text, style]) => text === 'Mér' && style === 'terminal'));
  for (const index of [...'abcdefghijklmnopqrstuvwxyz', ...Array.from({length:100}, (_, i) => String(i + 1))]) {
    const appended = formatIndexedSurfaceForDisplayValue('word', index).slice(4);
    assert([...appended].every(glyph => REPLAY_GENERATED_TERMINAL_GLYPHS.includes(glyph)));
  }
});

test('syntax validation uses exact baselines and stroke while plaque placement is unchanged', () => {
  const current = nodes(), old = plaqueTreeObstacles(current, widths, true);
  const ink = treeInkObstacles(current, widths, metrics, true);
  assert.deepEqual(plaqueTreeObstacles(current, widths, true), old);
  const id = getNodeId(current[1]);
  const terminal = ink.find(rect => rect.connectorAttachment === `${id}:terminal`);
  const oldTerminal = old.find(rect => rect.connectorAttachment === `${id}:terminal`);
  assert.equal(terminal.x, oldTerminal.x);
  assert.equal(terminal.width, oldTerminal.width);
  assert.equal(terminal.y, 210 + 115 - 56 - 4);
  assert.equal(terminal.y + terminal.height, 210 + 115 + 24 + 4);
  assert.deepEqual(ink.find(rect => rect.terminalStemNodeId === id),
    {x: 298.5, y:228.5, width:3, height:48, terminalStemNodeId:id});
  const category = ink.find(rect => rect.connectorAttachment === 'root:with:colons:category');
  assert.equal(category.y, -10 - 43 - 5);
  assert.equal(category.y + category.height, -10 + 24 + 5);
});

test('an unavailable index baseline prevents a smaller terminal envelope', () => {
  const current = nodes();
  const measure = (text, style) => style === 'terminal-index' ? undefined : metrics(text, style);
  const original = plaqueTreeObstacles(current, widths);
  const changed = treeInkObstacles(current, widths, measure);
  for (const rect of original.filter(rect => rect.terminalStemNodeId || rect.connectorAttachment?.endsWith(':terminal'))) {
    assert(changed.some(other => JSON.stringify(other) === JSON.stringify(rect)));
  }
});

test('wrapped category lines are measured separately with native 48px baselines', () => {
  const current = nodes(); current[0].data.label = 'a very long category label that wraps over several lines';
  const requests = [];
  const measure = (text, style) => { requests.push([text, style]); return metrics(text, style); };
  const measured = collectTreeInkMeasurements(current[0].data.label, undefined, widths, measure);
  assert(measured.category.length > 1);
  assert.equal(measured.category.map(run => run.line).join(''), current[0].data.label);
  assert(measured.category.every(run => requests.some(([text, style]) => text === run.line && style === 'category')));
  const ink = treeInkObstacles(current, widths, measure).filter(rect => rect.connectorAttachment === 'root:with:colons:category');
  assert.equal(ink[1].y - ink[0].y, 48);
});

test('a coincident foreign stem keeps its old envelope when its metrics are unavailable', () => {
  const current = nodes();
  const foreign = {...current[1], data: {...current[1].data, id:'foreign', label:'unavailable', word:'unavailable'}};
  delete foreign.__vizId;
  const all = [...current, foreign];
  const measure = (text, style) => text.toLowerCase() === 'unavailable' ? undefined : metrics(text, style);
  const old = plaqueTreeObstacles(all, widths);
  const ownStem = old.find(rect => rect.terminalStemNodeId === getNodeId(current[1]));
  const foreignStem = old.find(rect => rect.terminalStemNodeId === 'foreign');
  assert.deepEqual([ownStem.x, ownStem.y, ownStem.width, ownStem.height],
    [foreignStem.x, foreignStem.y, foreignStem.width, foreignStem.height]);
  const after = treeInkObstacles(all, widths, measure);
  assert.deepEqual(after.find(rect => rect.terminalStemNodeId === 'foreign'), foreignStem);
  assert.equal(after.find(rect => rect.terminalStemNodeId === getNodeId(current[1])).height, 48);
});

test('a glyph wider than the old word reserve keeps that entire conservative envelope', () => {
  const current = nodes();
  const measure = (text, style) => ({...metrics(text, style),
    ...(style === 'terminal' && text === 'mér' ? {width:300,right:300} : {})});
  const old = plaqueTreeObstacles(current, widths), after = treeInkObstacles(current, widths, measure);
  const key = `${getNodeId(current[1])}:terminal`;
  assert.deepEqual(after.find(rect => rect.connectorAttachment === key), old.find(rect => rect.connectorAttachment === key));
  assert.equal(after.find(rect => rect.terminalStemNodeId).height, 130);
});

const measureCategoryText = text => [...text].length * 45;
const measureTreeInk = (text, style) => ({ width: [...text].length * 20,
  left: -2, right: [...text].length * 20 + 2,
  ascent: style.startsWith('category') ? 32 : 40,
  descent: style.endsWith('index') ? 32 : 12,
  fontAscent: 44, fontDescent: 16 });
const forest = () => {
  const canvas = { id: 'workspace', label: '', replayOrigin: { kind: 'workspace' }, children: [
    { id: 'left', label: 'AAA BBB CCC', word: 'word' },
    { id: 'right', label: 'T (past, finite, agreement)', word: 'traces₁' }
  ] };
  const steps = [{ replayFrameIndex: 0, replayStageStepIndex: 0, replayKind: 'macro', operation: 'Stage',
    replayCanvasData: canvas, replayVisibleNodeIds: ['left', 'right'] }];
  return { canvas, steps };
};
const textKey = (text, style) => JSON.stringify([text, style]);

for (const direction of ['ltr', 'rtl']) test(`${direction}: equal painted ink reuses geometry after collecting all worker probes`, () => {
  const { canvas, steps } = forest(), saved = JSON.stringify(steps), size = [500, 500];
  const plan = (measureInk, measureWidth = measureCategoryText) => buildStageCoordinateReservations(
    steps, 0, size, () => size, direction, measureWidth, measureInk).get(canvas);
  const painted = plan(measureTreeInk), widths = new Map(), glyphs = new Map();
  const collectWidths = text => { const width = measureCategoryText(text); widths.set(text, width); return width; };
  const collectGlyphs = (text, style) => {
    const metrics = measureTreeInk(text, style); glyphs.set(textKey(text, style), metrics); return metrics;
  };
  assert.equal(plan(collectGlyphs, collectWidths), painted, 'matching metric values share the reserved maps');
  const requiredWidth = text => { assert(widths.has(text), `missing category probe ${text}`); return widths.get(text); };
  const requiredGlyph = (text, style) => {
    assert(glyphs.has(textKey(text, style)), `missing glyph probe ${textKey(text, style)}`);
    return glyphs.get(textKey(text, style));
  };
  for (const node of [canvas, ...canvas.children]) {
    assert.deepEqual(collectTreeInkMeasurements(node.label, node.word, requiredWidth, requiredGlyph),
      collectTreeInkMeasurements(node.label, node.word, measureCategoryText, measureTreeInk));
  }
  assert.equal(new Set([...glyphs.keys()].map(key => JSON.parse(key)[1])).size, 4, 'both glyph and index styles reach the worker');
  assert.notEqual(plan((text, style) => ({ ...measureTreeInk(text, style), left: -22 })), painted,
    'equal text advances with different glyph edges must invalidate the planner');
  assert.notEqual(plan((text, style) => ({ ...measureTreeInk(text, style), fontAscent: 100 })), painted,
    'terminal vertical font metrics must invalidate the planner');
  assert.notEqual(plan((text, style) => ({ ...measureTreeInk(text, style), descent: style.endsWith('index') ? 100 : 12 })), painted,
    'shifted index ink must invalidate the planner');
  assert.equal(JSON.stringify(steps), saved);
});

test('ink memoization includes category wrapping and immutable callback identity', () => {
  const { steps, canvas } = forest(), calls = [];
  const measure = (text, style) => { calls.push(textKey(text, style)); return measureTreeInk(text, style); };
  const first = treeInkMetricKey(steps, measureCategoryText, measure), count = calls.length;
  assert.equal(treeInkMetricKey(steps, measureCategoryText, measure), first);
  assert.equal(calls.length, count, 'the same font state does not repeat collection');
  const narrow = text => [...text].length * 5;
  const second = treeInkMetricKey(steps, narrow, measure);
  assert.notEqual(second, first);
  for (const node of canvas.children) for (const line of categoryTextLayout(node.label, narrow).lines) {
    assert(calls.slice(count).includes(textKey(line, 'category')), `new wrapping must collect ${line}`);
  }
  assert.notEqual(treeInkMetricKey([{ replayCanvasData: { label: 'new label', word: 'another' } }], narrow, measure), second);
});

test('missing optional metrics preserve the conservative fallback and stay distinct from absent measurement', () => {
  const { steps } = forest();
  const fallback = treeInkMetricKey(steps, measureCategoryText);
  const unknown = treeInkMetricKey(steps, measureCategoryText, () => undefined);
  assert.notEqual(unknown, fallback, 'a supplied collector must still run its fallback probes');
  assert.equal(unknown, treeInkMetricKey(steps, measureCategoryText, () => undefined));
});

function documentStub(fail = false) {
  const probes = [], nodes = [];
  let removed = 0, appended = 0;
  const canvas = { measureText: text => ({width: text.length * 10,
    actualBoundingBoxLeft: -2, actualBoundingBoxRight: text.length * 10 + 3,
    actualBoundingBoxAscent: 40, actualBoundingBoxDescent: 7,
    fontBoundingBoxAscent: 56, fontBoundingBoxDescent: 14}) };
  const doc = {
    body: {appendChild(node) {appended++;}},
    createElement: () => ({getContext: () => canvas}),
    createElementNS: (_, tag) => {
      const attributes = new Map(), node = {style: {}, children: [],
        appendChild(child) {this.children.push(child);},
        setAttribute(key, value) {attributes.set(key, value);},
        removeAttribute(key) {attributes.delete(key);},
        remove() {removed++;},
        getBBox() {
          probes.push({font:node.style.font, attributes:new Map(attributes)});
          if (fail) throw new Error('unavailable SVG');
          return attributes.has('baseline-shift') ? {x:1,y:-20,width:35,height:47} : {x:0,y:-16,width:40,height:36};
        }
      };
      nodes.push([tag,node]);
      return node;
    }
  };
  return {doc,canvas,probes,nodes,counts:() => ({removed,appended})};
}

test('base text metrics use the renderer font and preserve glyph overhang', () => {
  const state = documentStub(), measure = createTreeInkTextMeasure(state.doc);
  assert.deepEqual(measure('word','terminal'), {width:40,left:2,right:43,ascent:40,descent:7,fontAscent:56,fontDescent:14});
  assert.equal(state.canvas.font, TERMINAL_FONT);
  assert.equal(state.canvas.textBaseline,'alphabetic');
  assert.equal(state.canvas.textAlign,'left');
});

test('index metrics union native subscript and explicit theta baselines once then remove the SVG', () => {
  const state = documentStub(), measure = createTreeInkTextMeasure(state.doc);
  assert.deepEqual(measure('ijk','terminal-index'),
    {width:40,left:0,right:40,ascent:20,descent:27,fontAscent:20,fontDescent:27});
  assert.equal(state.probes[0].font, TERMINAL_INDEX_FONT);
  assert.equal(state.probes[0].attributes.get('baseline-shift'),'sub');
  assert.equal(state.probes[1].attributes.get('dy'),'14');
  assert(!state.probes[1].attributes.has('baseline-shift'));
  assert.equal(state.nodes.find(([tag]) => tag === 'text')[1].style.font, TERMINAL_FONT);
  measure('ijk','terminal-index');
  assert.deepEqual(state.counts(),{removed:1,appended:1});
  assert.equal(state.probes.length,2);
});

test('failed native measurement removes the probe and reports unavailable metrics', () => {
  const state = documentStub(true), measure = createTreeInkTextMeasure(state.doc);
  assert.equal(measure('i','category-index'),undefined);
  assert.deepEqual(state.counts(),{removed:1,appended:1});
  assert.equal(createTreeInkTextMeasure(undefined)('word','terminal'),undefined);
});

const width=t=>t.length*25;
function scene(){const root=d3.hierarchy({id:'root',label:'N',children:[{id:'book:1',label:'Book',word:'Book'}]});applyVizIds(root);root.each(n=>{n.x=0;n.y=n.depth*200;});return root.descendants();}
const runs=new Map([['root',[{kind:'category',text:'N',lines:['N'],indices:[]}]],['book:1',[{kind:'terminal',text:'Book₁₀',indices:[{text:'猫',mode:'identity'}]}]]]);
const metric=r=>r.kind==='category'?{x:-22,y:-60,width:44,height:60}:{x:-106,y:56,width:216,height:83};
test('full styled measurement extends the old horizontal reserve for inline and arbitrary styled indices',()=>{
 const nodes=scene(),before=plaqueTreeObstacles(nodes,width,true),after=treeInkObstacles(nodes,width,undefined,true,runs,metric);
 const old=before.find(r=>r.connectorAttachment==='book:1:terminal'),actual=after.find(r=>r.connectorAttachment==='book:1:terminal');
 assert(actual.x<old.x);assert(actual.x+actual.width>old.x+old.width);
 assert.deepEqual(actual,{x:-106,y:256,width:216,height:83,connectorAttachment:'book:1:terminal'});
 assert.deepEqual(plaqueTreeObstacles(nodes,width,true),before);
});
test('missing map, descriptor variant or metric retains the complete prior footprint for that node',()=>{
 const nodes=scene(),old=plaqueTreeObstacles(nodes,width,true);
 for(const [map,measure]of [[undefined,metric],[new Map(),metric],[runs,()=>undefined],[runs,()=>({x:0,y:0,width:NaN,height:1})]])assert.deepEqual(treeInkObstacles(nodes,width,undefined,true,map,measure),old);
 const multiple=new Map(runs);multiple.set('book:1',[...runs.get('book:1'),{kind:'terminal',text:'other',indices:[]}]);
 const actual=treeInkObstacles(nodes,width,undefined,true,multiple,r=>r.text==='other'?undefined:metric(r));
 for(const oldRect of old.filter(r=>r.connectorAttachment==='book:1:terminal'||r.terminalStemNodeId==='book:1'))assert(actual.some(r=>JSON.stringify(r)===JSON.stringify(oldRect)));
});
test('variant union keeps both visible labels and only changes the exact owned stem',()=>{
 const nodes=scene(),foreign={...nodes[1],data:{...nodes[1].data,id:'foreign'},__vizId:'foreign'};nodes.push(foreign);
 const map=new Map(runs);map.set('book:1',[...runs.get('book:1'),{kind:'terminal',text:'earlier',indices:[]}]);
 const actual=treeInkObstacles(nodes,width,undefined,true,map,r=>r.text==='earlier'?{x:-120,y:45,width:260,height:100}:metric(r));
 const terminal=actual.filter(r=>r.connectorAttachment==='book:1:terminal');assert.equal(terminal.length,2);assert(terminal.every(r=>r.x===-120&&r.width===260));
 const before=plaqueTreeObstacles(nodes,width,true);assert.deepEqual(actual.find(r=>r.terminalStemNodeId===getNodeId(foreign)),before.find(r=>r.terminalStemNodeId===getNodeId(foreign)));
});
