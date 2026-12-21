import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { createTreeLabelMeasure } from '../components/treeLabelMeasure.ts';
import { treeLabelMetricKey } from '../replay/treeLabelMetricKey.ts';
import {
  treeLabelRunKey,
  treeLabelRunsForStep,
  stagedTerminalText,
  identityLabelState,
  thetaLabelState,
  treeLabelIndexAttributes,
  identityLabelTarget,
  thetaLabelTarget
} from '../replay/treeLabelRuns.ts';
import { prepareTreeLabelRuns } from '../replay/prepareTreeLabelRuns.ts';
import * as d3 from 'd3';
import fs, { readFileSync } from 'node:fs';
import { applyVizIds, getNodeId } from '../replay/displayIdentity.ts';
import { prepareReplay } from '../replay/prepareReplay.ts';
import { layoutSyntaxTree } from '../replay/treeLayout.ts';
import {
  buildWorkspaceLifetimeContours,
  prepareWorkspaceLifetimeContours
} from '../replay/workspaceLifetimeContours.ts';
import { TREE_SIBLING_GAP } from '../replay/treeSpacing.ts';
import { buildStageCoordinateReservations } from '../replay/stageCoordinates.ts';
import { buildStageLayoutGroups, stageTreeLayoutSize } from '../replay/stageCamera.ts';
import { workspaceContinuityReflows } from '../replay/workspaceShapeReflows.ts';
import { directionsFor } from './helpers/rtlMirror.mjs';

function documentFixture(measure, measureCanvas) {
 const roots=[], removed=[];
 const context = { measureText(text) { return measureCanvas(text, this); } };
 class Element {
  constructor(tag){this.tag=tag;this.style={};this.attributes={};this.children=[];this.textContent='';}
  setAttribute(key,value){this.attributes[key]=value;}
  appendChild(child){this.children.push(child);return child;}
  getBBox(){return measure(this);}
  remove(){removed.push(this);}
 }
 return {roots,removed,doc:{createElement:()=>({getContext:()=>measureCanvas ? context : null}),createElementNS:(_,tag)=>new Element(tag),body:{appendChild:root=>roots.push(root)}}};
}
test('native styled measurement preserves complete text, ordered mixed indices and exact inherited style',()=>{
 const fixture=documentFixture(label=>{
  assert.equal(label.style.font,'italic 900 56px Quicksand, sans-serif');
  assert.equal(label.attributes['text-anchor'],'middle');assert.equal(label.attributes.y,'115');
  assert.equal(label.textContent,'Book₁₀');
  assert.deepEqual(label.children.map(s=>s.textContent),['猫٢','j']);
  assert.deepEqual(label.children[0].attributes,{dx:'5','font-size':'30px','font-family':'Crimson Pro, Georgia, serif','font-style':'italic','baseline-shift':'sub'});
  assert.deepEqual(label.children[1].attributes,{dx:'5','font-size':'30px','font-family':'Crimson Pro, Georgia, serif','font-style':'italic',dy:'14'});
  return {x:-102,y:58,width:208,height:80};
 });
 const measure=createTreeLabelMeasure(fixture.doc),run={kind:'terminal',text:'Book₁₀',indices:[{text:'猫٢',mode:'identity'},{text:'j',mode:'theta'}]};
 const cell={x:-102,y:58,width:208,height:80};
 assert.deepEqual(measure(run),{x:-118,y:42,width:240,height:112,cell},'the cell keeps the native text box connectors attach to');
 assert.deepEqual(measure({...run}),{x:-118,y:42,width:240,height:112,cell});
 assert.equal(fixture.roots.length,1);assert.equal(fixture.removed.length,1);
});
test('wrapped category measurement uses the painted line baselines and category stroke',()=>{
 const fixture=documentFixture(label=>{
  assert.equal(label.style.font,'900 42px Quicksand, sans-serif');assert.equal(label.attributes['xml:space'],'preserve');
  assert.deepEqual(label.children.map(s=>[s.textContent,s.attributes]),[
   ['DP ',{x:'0',y:'-58'}],['[trace]',{x:'0',y:'-10'}],['χ',{dx:'5','font-size':'22px','font-family':'Crimson Pro, Georgia, serif','font-style':'italic','baseline-shift':'sub'}]
  ]);return {x:-100,y:-99,width:215,height:100};
 });
 assert.deepEqual(createTreeLabelMeasure(fixture.doc)({kind:'category',text:'DP [trace]',lines:['DP ','[trace]'],indices:[{text:'χ',mode:'identity'}]}),{x:-120,y:-119,width:255,height:140,cell:{x:-100,y:-99,width:215,height:100}});
 assert.equal(fixture.removed.length,1);
});
test('failed or invalid native bounds are cached as unavailable and hidden measurement nodes are removed',()=>{
 for(const fn of [()=>{throw Error('detached')},()=>({x:0,y:0,width:0,height:3}),()=>({x:0,y:0,width:5,height:NaN})]){
  const fixture=documentFixture(fn),measure=createTreeLabelMeasure(fixture.doc),run={kind:'terminal',text:'Book',indices:[]};
  assert.equal(measure(run),undefined);assert.equal(measure(run),undefined);assert.equal(fixture.roots.length,1);assert.equal(fixture.removed.length,1);
 }
 assert.equal(createTreeLabelMeasure(undefined)({kind:'terminal',text:'Book',indices:[]}),undefined);
});

// A 30-degree join survives SVG's default miter limit of 4: its tip is
// 3.864 half-widths from the vertex. Half-width-only bounds omit that tip.
test('the native label envelope contains permitted acute stroke joins',()=>{
 for(const [kind,halfWidth]of [['category',5],['terminal',4]]){
  const fixture=documentFixture(()=>({x:0,y:0,width:40,height:40}));
  const bounds=createTreeLabelMeasure(fixture.doc)({kind,text:'acute',indices:[]});
  const tip={x:20,y:-halfWidth/Math.sin(Math.PI/12)};
  assert.ok(tip.y < -halfWidth,'the former half-width envelope misses this allowed join');
  assert.ok(tip.y >= bounds.y && tip.y <= bounds.y+bounds.height);
  assert.ok(tip.x >= bounds.x && tip.x <= bounds.x+bounds.width);
  assert.equal(-bounds.y,halfWidth*4,'reserve derives from the actual miter limit');
 }
});

const glyph = (ascent, descent) => ({width:100,actualBoundingBoxLeft:0,actualBoundingBoxRight:100,
 actualBoundingBoxAscent:ascent,actualBoundingBoxDescent:descent,fontBoundingBoxAscent:56,fontBoundingBoxDescent:14});

test('plain terminal uses its exact glyph height plus the full miter reach',()=>{
 const requests=[];
 const fixture=documentFixture(()=>({x:-67,y:59,width:138,height:70}),(text,context)=>{
  requests.push(text);assert.equal(context.font,'italic 900 56px Quicksand, sans-serif');
  assert.equal(context.textAlign,'left');assert.equal(context.textBaseline,'alphabetic');return glyph(41,0);
 });
 const measure=createTreeLabelMeasure(fixture.doc),run={kind:'terminal',text:'think',indices:[]};
 const cell={x:-67,y:59,width:138,height:70};
 assert.deepEqual(measure(run),{x:-83,y:58,width:170,height:73,cell},'glyph bounds refine the envelope, not the text box');
 assert.deepEqual(measure(run),{x:-83,y:58,width:170,height:73,cell});
 assert.deepEqual(requests,['think']);assert.equal(fixture.removed.length,1);
});
test('plain wrapped category uses each painted line baseline and keeps its full horizontal envelope',()=>{
 const requests=[];
 const fixture=documentFixture(()=>({x:-100,y:-100,width:215,height:101}),(text,context)=>{
  requests.push(text);assert.equal(context.font,'900 42px Quicksand, sans-serif');
  return text==='Á' ? glyph(52,0) : glyph(31,14);
 });
 const run={kind:'category',text:'Ágj',lines:['Á','gj'],indices:[]};
 assert.deepEqual(createTreeLabelMeasure(fixture.doc)(run),{x:-120,y:-130,width:255,height:154,cell:{x:-100,y:-100,width:215,height:101}});
 assert.deepEqual(requests,['Á','gj']);
});
test('generated inline indices and Unicode are measured as the complete actual single-font text',()=>{
 const requests=[];
 const fixture=documentFixture(()=>({x:-110,y:59,width:220,height:75}),text=>{requests.push(text);return glyph(44,19);});
 assert.deepEqual(createTreeLabelMeasure(fixture.doc)({kind:'terminal',text:'Book₁₀猫𝒾',indices:[]}),
  {x:-126,y:55,width:252,height:95,cell:{x:-110,y:59,width:220,height:75}});
 assert.deepEqual(requests,['Book₁₀猫𝒾']);
});
test('styled index runs retain the SVG envelope even when plain glyph metrics are available',()=>{
 for(const mode of ['identity','theta']){
  const fixture=documentFixture(()=>({x:-100,y:50,width:205,height:90}),()=>{throw Error('styled runs must not use plain bounds');});
  assert.deepEqual(createTreeLabelMeasure(fixture.doc)({kind:'terminal',text:'Book₁₀',indices:[{text:'χ作者',mode}]}),
   {x:-116,y:34,width:237,height:122,cell:{x:-100,y:50,width:205,height:90}});
 }
});
test('unavailable, incomplete or empty glyph bounds keep the complete previous envelope',()=>{
 for(const result of [undefined,{},glyph(NaN,0),glyph(0,0),{...glyph(30,0),actualBoundingBoxDescent:undefined}]){
  const fixture=documentFixture(()=>({x:-30,y:-52,width:60,height:53}),()=>result);
  assert.deepEqual(createTreeLabelMeasure(fixture.doc)({kind:'category',text:'DetP',lines:['DetP'],indices:[]}),
   {x:-50,y:-72,width:100,height:93,cell:{x:-30,y:-52,width:60,height:53}});
 }
 const fixture=documentFixture(()=>({x:-100,y:-100,width:200,height:101}),text=>text==='ok'?glyph(30,0):glyph(NaN,0));
 assert.deepEqual(createTreeLabelMeasure(fixture.doc)({kind:'category',text:'okbad',lines:['ok','bad'],indices:[]}),
  {x:-120,y:-120,width:240,height:141,cell:{x:-100,y:-100,width:200,height:101}});
});
test('plain glyph refinement still contains an acute join allowed by the actual miter limit',()=>{
 const fixture=documentFixture(()=>({x:-50,y:-52,width:100,height:53}),()=>glyph(30,0));
 const bounds=createTreeLabelMeasure(fixture.doc)({kind:'category',text:'acute',indices:[]});
 const glyphTop=-10-30,tip=glyphTop-5/Math.sin(Math.PI/12);
 assert.ok(tip<glyphTop-5,'a half-stroke envelope would miss this join');
 assert.ok(tip>=bounds.y);assert.equal(bounds.y,glyphTop-20);
 assert.equal(bounds.x,-70);assert.equal(bounds.width,140);
});

const terminal=(text='Book₁₀',indices=[])=>({kind:'terminal',text,indices});
const bounds=()=>({x:-85,y:70,width:190,height:77});
const fixture=()=>{const first={label:'N'},second={label:'N'};
 const steps=[{replayCanvasData:first},{replayCanvasData:second}];
 const run=terminal('Book₁₀',[{text:'作者₁',mode:'identity'},{text:'θ𝒾',mode:'theta'}]);
 return {first,second,steps,run,labels:new Map([[first,new Map([['n',[run]]])],[second,new Map([['n',[terminal('book')]]])]])};};
test('fresh collectors receive each exact styled request before matching keys reuse geometry',()=>{
 const {steps,labels}=fixture(),first=treeLabelMetricKey(steps,labels,bounds),seen=new Map();
 const collector=run=>{const value=bounds();seen.set(treeLabelRunKey(run),value);return value;};
 assert.equal(treeLabelMetricKey(steps,labels,collector),first);assert.equal(seen.size,2);
 for(const map of labels.values()) for(const runs of map.values()) for(const run of runs) assert(seen.has(treeLabelRunKey(run)));
 assert.notEqual(treeLabelMetricKey(steps,labels,()=>({...bounds(),x:-86})),first);
 assert.notEqual(treeLabelMetricKey(steps,labels,()=>({...bounds(),width:191})),first);
 let calls=0;const memo=()=>{calls++;return bounds();};treeLabelMetricKey(steps,labels,memo);treeLabelMetricKey(steps,labels,memo);assert.equal(calls,2);
});
test('exact descriptor assignments, generated suffixes, Unicode, and index order are part of the key',()=>{
 const {steps,first,second,labels,run}=fixture(),initial=treeLabelMetricKey(steps,labels,bounds);
 const swapped=new Map([[first,labels.get(second)],[second,labels.get(first)]]);
 assert.notEqual(treeLabelMetricKey(steps,swapped,bounds),initial);
 const changed=new Map(labels);changed.set(first,new Map([['n',[{...run,text:'Book₁'}]]]));
 assert.notEqual(treeLabelMetricKey(steps,changed,bounds),initial);
 const reversed=new Map(labels);reversed.set(first,new Map([['n',[{...run,indices:[...run.indices].reverse()}]]]));
 assert.notEqual(treeLabelMetricKey(steps,reversed,bounds),initial);
 assert.notEqual(treeLabelRunKey(terminal('é')),treeLabelRunKey(terminal('e\u0301')));
 assert.equal(treeLabelRunKey(run),treeLabelRunKey({indices:run.indices.map(i=>({mode:i.mode,text:i.text})),text:run.text,kind:run.kind}));
});
test('unprepared, unmeasured, unavailable, and measured runs stay distinct; signed zero is preserved',()=>{
 const {steps,labels}=fixture();
 assert.notEqual(treeLabelMetricKey(steps,undefined,bounds),treeLabelMetricKey(steps,labels));
 const unknown=treeLabelMetricKey(steps,labels,()=>undefined);
 assert.notEqual(unknown,treeLabelMetricKey(steps,labels));
 assert.equal(unknown,treeLabelMetricKey(steps,labels,()=>undefined));
 assert.notEqual(treeLabelMetricKey(steps,labels,()=>({...bounds(),x:0})),treeLabelMetricKey(steps,labels,()=>({...bounds(),x:-0})));
});

test('category line tspans and theta reset text have distinct measurement keys', () => {
 const wrapped={kind:'category',text:'AAABBB',lines:['AAA','BBB'],indices:[]};
 assert.notEqual(treeLabelRunKey(wrapped),treeLabelRunKey({...wrapped,lines:undefined}));
 assert.notEqual(treeLabelRunKey(wrapped),treeLabelRunKey({...wrapped,lines:['AA','ABBB']}));
});

const prepared = () => {
  const canvas={id:'n',label:'N long label that needs wrapping',word:'Book₁₀'};
  const playbackSteps=[0,1].map(stage=>({replayFrameIndex:stage,replayStageStepIndex:0,replayKind:'relation',
    replayRelationIdentity:{stageIndex:stage,relationIndex:0},replayCanvasData:canvas,replayVisibleNodeIds:['n'],replayRelationLinks:[]}));
  return {playbackSteps,replayDerivationFrames:[{workspaceForest:[canvas]},{workspaceForest:[canvas]}],
    relationRenderPlan:{frames:[0,1].map(stage=>({items:[{kind:'coindex',familyId:'identity.occurrences',
      index:stage?'作者₂':'𝒾₁',nodeIds:['n'],appearsAtStage:stage,relationRef:{stageIndex:stage,relationIndex:0}}]}))},
    movementChainIndexCatalogue:{forest:[canvas],links:[],authoredIndicesByNodeId:new Map()}};
};
const measure=text=>[...text].length*45;
test('shared canvas identity keeps exact variants from every relation moment',()=>{
 const replay=prepared(),snapshot=structuredClone(replay),map=prepareTreeLabelRuns(replay,measure),canvas=replay.playbackSteps[0].replayCanvasData;
 assert.equal(map.size,1);const actual=new Set(map.get(canvas).get('n').map(treeLabelRunKey));
 const expected=new Set(replay.playbackSteps.flatMap((_step,index)=>treeLabelRunsForStep(replay,index,measure).get('n').map(treeLabelRunKey)));
 assert.deepEqual(actual,expected);assert(actual.size>=3);
 const terminal=map.get(canvas).get('n').filter(run=>run.kind==='terminal');
 assert(terminal.some(run=>run.indices.some(index=>index.text==='𝒾₁')));
 assert(terminal.some(run=>run.indices.some(index=>index.text==='作者₂')));
 assert.deepEqual(replay,snapshot,'preparing display runs must not alter Replay');
});
test('disabled relation overlays retain exact base notation and omit authored overlay indices',()=>{
 const replay=prepared(),map=prepareTreeLabelRuns(replay,measure,{includeRelationIndices:false});
 const variants=map.get(replay.playbackSteps[0].replayCanvasData).get('n');
 assert(variants.every(run=>run.indices.length===0));
 assert(variants.some(run=>run.kind==='terminal'&&run.text==='Book₁₀'));
});
test('prepared category descriptors preserve the current wrapping callback',()=>{
 const replay=prepared(),wide=prepareTreeLabelRuns(replay,()=>10,{includeRelationIndices:false});
 const narrow=prepareTreeLabelRuns(replay,measure,{includeRelationIndices:false});
 const category=map=>map.get(replay.playbackSteps[0].replayCanvasData).get('n').find(run=>run.kind==='category');
 assert(category(narrow).lines.length>category(wide).lines.length);
 assert.notEqual(treeLabelRunKey(category(narrow)),treeLabelRunKey(category(wide)));
});

describe('Gap labels', () => {
  const ref = relationIndex => ({ stageIndex: 0, relationIndex });
  const gap = (overrides = {}) => ({ kind:'node-badges', badgeStyle:'gap-notation',
    familyId:'trajectory.across-the-board', relationRef:ref(0), appearsAtStage:0,
    badges:[{nodeId:'low',text:'tᵢ',shape:'plain'}], ...overrides });
  const identity = (index='i') => ({kind:'coindex',familyId:'identity.occurrences',
    relationRef:ref(0),appearsAtStage:0,nodeIds:['a'],index});
  function prepared(items, forest) {
    const canvas=forest ?? {id:'root',label:'CP',children:[
      {id:'low',label:'DP',children:[{id:'a',label:'N',word:'book'},{id:'b',label:'N',word:'other'}]},
      {id:'outside',label:'N',word:'book'}]};
    const ids=[];const visit=n=>{ids.push(n.id);n.children?.forEach(visit)};visit(canvas);
    return {playbackSteps:[undefined,0,1].map(relationIndex=>({replayCanvasData:canvas,replayVisibleNodeIds:ids,
      replayFrameIndex:0,replayKind:relationIndex===undefined?'micro':'relation',
      replayRelationIdentity:relationIndex===undefined?undefined:ref(relationIndex),replayRelationLinks:[]})),
      replayDerivationFrames:[{workspaceForest:[canvas]}], relationRenderPlan:{frames:[{items}]},
      movementChainIndexCatalogue:{forest:[canvas],links:[],authoredIndicesByNodeId:new Map()}};
  }
  const terminal = (p,step,id,options) => treeLabelRunsForStep(p,step,undefined,options).get(id)?.filter(r=>r.kind==='terminal');

  // Babel never writes trace notation over the model's words: no relation
  // family's gap label replaces a terminal's text.
  test('a gap label never rewrites the tree: the model\'s words stay as written',()=>{
   for(const familyId of ['trajectory.across-the-board','trajectory.sideward','parasitic-gap.composition','tier2.gap-notation']) {
    const p=prepared([gap({familyId})]);
    assert.deepEqual([terminal(p,1,'a')[0].text,terminal(p,1,'b')[0].text,terminal(p,1,'outside')[0].text],['book','other','book'],familyId);
   }
  });
  test('a gap label on a terminal leaves its identity index in place',()=>{
   for(const items of [[identity('χ'),gap({badges:[{nodeId:'a',text:'tᵢ',shape:'plain'}]})],[gap({badges:[{nodeId:'a',text:'tᵢ',shape:'plain'}]}),identity('χ')]])
    assert.deepEqual(terminal(prepared(items),1,'a'),[{kind:'terminal',text:'book',indices:[{text:'χ',mode:'identity'}]}]);
  });
});

const context=(trace={},aliases={})=>({traceIndices:new Map(Object.entries(trace)),rawTraceAliases:new Map(Object.entries(aliases))});
const leaf=(word,extras={})=>{const root=d3.hierarchy({id:'w',label:'N',word,...extras});applyVizIds(root);return root;};

test('formatted terminal measures all generated digits and preserves authored literals',()=>{
 assert.equal(stagedTerminalText(leaf('Book'),context({w:'10'})),'Book₁₀');
 assert.equal(stagedTerminalText(leaf('猫'),context({w:'10'})),'猫₁₀');
 assert.equal(stagedTerminalText(leaf('Book_12'),context({w:'10'})),'Book_12');
 assert.equal(stagedTerminalText(leaf('Book₁₂'),context({w:'10'})),'Book₁₂');
 assert.equal(stagedTerminalText(leaf('t'),context({w:'12'})),'t');
 assert.equal(stagedTerminalText(leaf('t_V'),context({w:'12'})),'t_V');
 assert.equal(stagedTerminalText(leaf('t_i'),context({w:'12'})),'t_i');
 assert.equal(stagedTerminalText(leaf('∅'),context({w:'12'})),'∅');
});
test('silent/ghost lexical copies retain their lexical display and exact casing',()=>{
 assert.equal(stagedTerminalText(leaf('book',{silent:true}),context({w:'11'})),'book₁₁');
 assert.equal(stagedTerminalText(leaf('Book',{ghost:true}),context({})),'Book');
 assert.equal(stagedTerminalText(leaf('Book',{ghost:true}),context({w:'11'})),'Book₁₁');
});
test('identity deduplicates existing notation, but retains distinct and Unicode indices',()=>{
 const label={kind:'terminal',text:'Book₁₀',indices:[],defaultText:'Book'};
 assert.deepEqual(identityLabelState(label,'10').indices,[]);
 const one=identityLabelState(label,'χ₁');
 const two=identityLabelState(one,'猫٢');
 assert.deepEqual(identityLabelState(two,'χ₁').indices,[{text:'χ₁',mode:'identity'},{text:'猫٢',mode:'identity'}]);
 assert.equal(one.identityBaseText,'Book₁₀');
});
test('theta retains identity runs, uses the existing saved base and avoids duplicate same-index ink',()=>{
 const base={kind:'terminal',text:'Book₁₀',defaultText:'Book',indices:[]};
 assert.deepEqual(thetaLabelState(base,'j'),{...base,text:'Book',lines:undefined,indices:[{text:'j',mode:'theta'}]});
 const identity=identityLabelState(base,'i');
 assert.deepEqual(thetaLabelState(identity,'i').indices,[{text:'i',mode:'identity'}]);
 assert.equal(thetaLabelState(identity,'j').text,'Book₁₀');
 assert.deepEqual(thetaLabelState(thetaLabelState(identity,'j'),'k').indices,[{text:'i',mode:'identity'},{text:'j',mode:'theta'},{text:'k',mode:'theta'}]);
});
test('theta keeps the chain index the step staged on its terminal',()=>{
 const staged={kind:'terminal',text:'PRO₂',stagedText:'PRO₂',defaultText:'PRO',indices:[]};
 assert.deepEqual(thetaLabelState(staged,'k'),{...staged,lines:undefined,indices:[{text:'k',mode:'theta'}]});
});
test('theta reuses a staged subscript equal to its index instead of repeating it',()=>{
 // n4-02-en-multiple-wh-embedded (sol-120-20261026): book₁ with θ index 1 read book₁¹.
 const staged={kind:'terminal',text:'book₁',stagedText:'book₁',defaultText:'book',indices:[]};
 assert.deepEqual(thetaLabelState(staged,'1'),{...staged,lines:undefined,indices:[]});
 assert.deepEqual(thetaLabelState(staged,'2').indices,[{text:'2',mode:'theta'}]);
});
test('a theta grid on a moved head keeps its chain index beside the theta letter',()=>{
 // workspace-source-continuity: the moved head wird is a chain occurrence (wird₁) that a theta grid also indexes.
 const {cases}=JSON.parse(readFileSync(new URL('../fixtures/replay-regressions/workspace-source-continuity.json',import.meta.url),'utf8'));
 const replay=prepareReplay({...cases[0],includePlayback:true});
 const runs=replay.playbackSteps.flatMap((_step,index)=>treeLabelRunsForStep(replay,index).get('wirdV::__leaf')??[])
   .filter(run=>run.indices.some(index=>index.mode==='theta'));
 assert(runs.some(run=>run.text==='wird₁'),'a theta letter follows wird₁ once wird is a chain occurrence');
});
test('a theta grid on a moved one-word phrase keeps the chain index on its label and the letter on its word',()=>{
 // french-relative: the DP Jean is a chain occurrence (D₂) that a theta grid also indexes.
 const {derivationStages,sentence,inputTokens}=JSON.parse(readFileSync(new URL('../fixtures/performance/french-relative.json',import.meta.url),'utf8'));
 const replay=prepareReplay({derivationStages,sentence,inputTokens,includePlayback:true});
 const steps=replay.playbackSteps.map((_step,index)=>treeLabelRunsForStep(replay,index))
   .filter(runs=>runs.get('jean::__leaf')?.some(run=>run.indices.some(index=>index.mode==='theta')));
 assert(steps.some(runs=>runs.get('jean').some(run=>run.kind==='category'&&run.text==='D₂')
   && runs.get('jean::__leaf').some(run=>run.text==='Jean'&&run.indices.some(index=>index.mode==='theta'))),
   'D₂ stands over Jean once Jean is a chain occurrence, and its theta letter stays on the word');
});
test('a word that is an argument of two theta grids keeps both letters in grid order, each once',()=>{
 const staged={kind:'terminal',text:'leave₁',stagedText:'leave₁',defaultText:'leave',indices:[]};
 const both=thetaLabelState(thetaLabelState(identityLabelState(staged,'i'),'l'),'m');
 assert.equal(both.text,'leave₁');
 assert.deepEqual(both.indices,[{text:'i',mode:'identity'},{text:'l',mode:'theta'},{text:'m',mode:'theta'}]);
 assert.deepEqual(thetaLabelState(both,'l').indices,both.indices,'a letter two grids share is shown once');
 const category=thetaLabelState(thetaLabelState({kind:'category',text:'DP [silent]',lines:['DP ','[silent]'],indices:[]},'i'),'j');
 assert.equal(category.text,'DP [silent]','the second grid keeps the base the first grid reset, not its letter');
 assert.deepEqual(category.indices.map(index=>index.text),['i','j']);
});
test('a second theta letter sits on the lowered line the first one opened',()=>{
 assert.equal(treeLabelIndexAttributes('terminal','theta').dy,'14');
 assert.equal(treeLabelIndexAttributes('terminal','theta','identity').dy,'14');
 assert.equal(treeLabelIndexAttributes('terminal','theta','theta').dy,undefined,'SVG dy accumulates');
});
test('the last word of a nominal and a clausal argument shows both grids\' letters',()=>{
 // workspace-component-lifetime: chapter is Theme i of revise and ends the Content clause k of said.
 const {cases}=JSON.parse(readFileSync(new URL('../fixtures/replay-regressions/workspace-component-lifetime.json',import.meta.url),'utf8'));
 const replay=prepareReplay({...cases[0],includePlayback:true});
 const letters=replay.playbackSteps.map((_step,index)=>treeLabelRunsForStep(replay,index).get('chapterN::__leaf')?.[0]?.indices.map(index=>index.text).join('')??'');
 assert(letters.includes('ik'),JSON.stringify([...new Set(letters)]));
 assert(!letters.includes('k'),'the second grid does not replace the first grid\'s letter');
});
test('theta category reset preserves current text content and loses wrapping exactly once',()=>{
 const base={kind:'category',text:'DP [silent]',lines:['DP ','[silent]'],indices:[]};
 const first=thetaLabelState(base,'i');
 assert.equal(first.lines,undefined);assert.equal(first.text,'DP [silent]');
 assert.equal(thetaLabelState(first,'j').text,'DP [silent]');
 assert.deepEqual(thetaLabelState(first,'j').indices.map(index=>index.text),['i','j']);
});
test('index targets use exact anchor material, ambiguity and all-trace category rule',()=>{
 const root=d3.hierarchy({id:'p',label:'DP',children:[{id:'a',label:'D',word:'the'},{id:'b',label:'N',word:'book'}]});applyVizIds(root);
 assert.equal(identityLabelTarget(root).kind,'category');assert.equal(identityLabelTarget(root).ambiguityCount,2);
 assert.equal(thetaLabelTarget(root).labelId,'b');
 const trace=d3.hierarchy({id:'p',label:'DP',children:[{id:'t',label:'N',word:'t'}]});applyVizIds(trace);
 assert.equal(thetaLabelTarget(trace).kind,'category');assert.equal(identityLabelTarget(trace).kind,'terminal');
});
test('styled request identity preserves ordering, wrapping, Unicode and mode',()=>{
 const label={kind:'category',text:'AB',lines:['A','B'],indices:[{text:'猫',mode:'identity'}]};
 assert.notEqual(treeLabelRunKey(label),treeLabelRunKey({...label,lines:undefined}));
 assert.notEqual(treeLabelRunKey(label),treeLabelRunKey({...label,indices:[{text:'猫',mode:'theta'}]}));
});

describe('Tree spacing policy', () => {
  const leaf = (id, word) => ({ id, label: 'N', word, children: [] });
  const nominal = () => ({ id: 'nominal', label: 'N', children: [
    { ...leaf('modifier', 'small'), label: 'A' }, leaf('noun', 'cat')
  ] });
  const subject = () => ({ id: 'subject', label: 'D', children: [leaf('determiner', 'the'), nominal()] });
  const relative = (root, id) => {
    const parent = root.descendants().find(node => node.data.id === id);
    return parent.descendants().map(node => [node.data.id, node.x - parent.x, node.y - parent.y]);
  };

  test('an identical subtree keeps its shape in a larger tree and a different viewport', () => {
    const ordinary = subject();
    const larger = { id: 'clause', label: 'TP', children: [subject(), {
      id: 'predicate', label: 'VP', children: [leaf('verb', 'sleeps'), {
        id: 'adjunct', label: 'PP', children: [leaf('preposition', 'on'), {
          id: 'object', label: 'D', children: [leaf('object-d', 'the'), leaf('object-n', 'sofa')]
        }]
      }]
    }] };
    const standalone = relative(layoutSyntaxTree(d3.hierarchy(ordinary), [1000, 700]), 'nominal');
    for (const size of [[1600, 1000], [390, 844]]) {
      assert.deepEqual(relative(layoutSyntaxTree(d3.hierarchy(larger), size), 'nominal'), standalone);
    }
    const [parent, left, right] = standalone;
    assert.equal(parent[1], 0);
    assert(Math.abs(left[1] + right[1]) < 1e-8);
    assert((right[1] - left[1]) / left[2] > 1.6, 'a short binary fork must retain the requested open proportions');
  });

  test('intrinsic spacing matches the shared tree spacing for the same short fork', () => {
    const tree = nominal();
    const steps = [{ replayCanvasData: tree, replayVisibleNodeIds: ['nominal', 'modifier', 'noun'], replayKind: 'macro', replayFrameIndex: 0 }];
    const contour = buildWorkspaceLifetimeContours(steps)[0].nodes.get('nominal');
    const staticShape = relative(layoutSyntaxTree(d3.hierarchy(tree), [1000, 700]), 'nominal');
    const gap = contour.members.get('noun').x - contour.members.get('modifier').x;
    assert.equal(gap, staticShape[2][1] - staticShape[1][1]);
  });

  test('changing the drawing policy invalidates an otherwise identical contour preference', () => {
    const tree = nominal(), compose = prepareWorkspaceLifetimeContours([{ replayCanvasData: tree,
      replayVisibleNodeIds: ['nominal', 'modifier', 'noun'], replayKind: 'macro', replayFrameIndex: 0 }]);
    const initial = compose()[0].nodes.get('nominal'), points = new Map(initial.members);
    points.set('modifier', { x: -160, y: 220 }); points.set('noun', { x: 160, y: 220 });
    const preferred = new Map([[initial.incarnation, points]]);
    const gap = minimumSiblingGap => {
      const part = compose(undefined, { inheritCurrentSlots: true, preferred, minimumSiblingGap })[0].nodes.get('nominal');
      return part.members.get('noun').x - part.members.get('modifier').x;
    };
    assert.equal(gap(0), 320);
    assert.equal(gap(TREE_SIBLING_GAP), TREE_SIBLING_GAP);
    assert.equal(gap(0), 320);
  });

  test('measured text clearance can widen a fork without changing its retained child shapes', () => {
    const tree = { id: 'parent', label: 'P', children: [subject(), leaf('peer', 'another phrase')] };
    const ids = node => [node.id, ...node.children.flatMap(ids)];
    const steps = [{ replayCanvasData: tree, replayVisibleNodeIds: ids(tree), replayKind: 'macro', replayFrameIndex: 0 }];
    const ordinary = buildWorkspaceLifetimeContours(steps)[0].nodes.get('parent');
    const labels = new Map([[tree, new Map([['peer', [{ kind: 'terminal', width: 1600 }]]])]]);
    const measureTreeLabel = run => ({ x: -run.width / 2, y: 65, width: run.width, height: 110 });
    const wide = buildWorkspaceLifetimeContours(steps, undefined, undefined, labels, measureTreeLabel)[0].nodes.get('parent');
    const gap = part => part.members.get('peer').x - part.members.get('subject').x;
    assert(gap(wide) > gap(ordinary), 'real measured ink must be allowed to request more room');
    const childOffsets = part => {
      const origin = part.members.get('subject');
      return [...part.children[0].members].map(([id]) => [id, part.members.get(id).x - origin.x, part.members.get(id).y - origin.y]);
    };
    assert.deepEqual(childOffsets(wide), childOffsets(ordinary));
    const staticWide = layoutSyntaxTree(d3.hierarchy(tree), [1000, 700], 'ltr', undefined, undefined,
      { treeLabelRuns: labels, measureTreeLabel });
    const nodes = new Map(staticWide.descendants().map(node => [getNodeId(node), node]));
    assert.equal(nodes.get('peer').x - nodes.get('subject').x, gap(wide), 'Canopy uses the same measured clearance');
  });

  test('full Replay keeps local proportions across different outer structures and opaque IDs', () => {
    const shapes = [subject(), { id: 'clause', label: 'TP', children: [subject(), {
      id: 'predicate', label: 'VP', children: [leaf('verb', 'sleeps'), leaf('adverb', 'soundly')]
    }] }, { id: 'outer', label: 'CP', children: [
      { id: 'left', label: 'TP', children: [leaf('long-left', 'an unrelated clause'),
        { id: 'deep', label: 'VP', children: [leaf('long-verb', 'continues'), leaf('long-complement', 'elsewhere')] }] },
      subject()
    ] }];
    const snapshots = [];
    for (const [index, tree] of shapes.entries()) {
      const prefix = `opaque/${index}/`;
      const rename = node => ({ ...node, id: prefix + node.id, children: node.children?.map(rename) });
      const stages = [{ statement: 'Build the phrase.', stageRecord: 'The current phrase is complete.',
        relations: [], workspaceForest: [rename(tree)] }];
      const steps = prepareReplay({ derivationStages: stages, sentence: 'the small cat sleeps soundly', includePlayback: true }).playbackSteps;
      const groups = buildStageLayoutGroups(steps, stages);
      const size = stageTreeLayoutSize(steps, 0, 1600, 948, groups);
      const reservations = buildStageCoordinateReservations(steps, 0, size, () => size);
      const last = steps.at(-1), visible = new Set(last.replayVisibleNodeIds);
      const root = layoutSyntaxTree(d3.hierarchy(last.replayCanvasData), size, 'ltr', reservations.get(last.replayCanvasData), visible);
      snapshots.push(['subject', 'nominal'].map(id => {
        const parent = root.descendants().find(node => getNodeId(node) === prefix + id);
        return parent.descendants().filter(node => visible.has(getNodeId(node))).map(node =>
          [getNodeId(node).slice(prefix.length), Math.round((node.x - parent.x) * 1e6), Math.round((node.y - parent.y) * 1e6)]);
      }));
    }
    for (const shape of snapshots.slice(1)) assert.deepEqual(shape, snapshots[0]);
  });

  const waitingRelative = JSON.parse(fs.readFileSync(new URL('../fixtures/replay-regressions/relative-clause-waiting-clearance.json', import.meta.url)));
  // Right to left this runs only for a record whose layout is not the reflection of
  // its left-to-right layout (tests/helpers/rtlMirror.mjs).
  for (const direction of directionsFor('replay-regressions/relative-clause-waiting-clearance.json#')) {
    test(`${direction}: a waiting relative clause clears existing words without losing continuity`, () => {
      const authored = JSON.stringify(waitingRelative);
      const steps = prepareReplay({ ...waitingRelative, includePlayback: true }).playbackSteps;
      const groups = buildStageLayoutGroups(steps, waitingRelative.derivationStages);
      const sizes = new Map(waitingRelative.derivationStages.map((_, i) => [i, stageTreeLayoutSize(steps, i, 1600, 948, groups)]));
      const coordinates = new Map([...sizes].flatMap(([i, size]) =>
        [...buildStageCoordinateReservations(steps, i, size, i => sizes.get(i), direction)]));
      const render = (scene, points) => {
        const visible = new Set(scene.step.replayVisibleNodeIds);
        return layoutSyntaxTree(d3.hierarchy(scene.canvas), sizes.get(scene.step.replayFrameIndex), direction, points, visible)
          .descendants().filter(node => visible.has(getNodeId(node)) && !node.data.replayLayoutOnly && node.data.replayOrigin?.kind !== 'workspace');
      };
      const scenes = steps.map(step => {
        const scene = { step, canvas: step.replayCanvasData };
        return { ...scene, nodes: new Map(render(scene, coordinates.get(scene.canvas)).map(node => [getNodeId(node), node])) };
      });
      assert.deepEqual(workspaceContinuityReflows(scenes, coordinates, render), []);
      assert.equal(JSON.stringify(waitingRelative), authored);
    });
  }
});
