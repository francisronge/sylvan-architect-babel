import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test, { describe } from 'node:test';
import { once } from 'node:events';
import { Worker } from 'node:worker_threads';
import { prepareReplay } from '../replay/prepareReplay.ts';
import {
  buildReplayPlaqueSchedule,
  buildStageLayoutGroups,
  selectReplayPlaqueLayout,
  measureStagePlaqueSpace,
  buildStageCameraBounds
} from '../replay/stageCamera.ts';
import { buildRenderableDerivationCanvasData } from '../replay/replayCanvas.ts';
import {
  measurePlaqueLayoutJob,
  plaqueLayoutViewportKey,
  runPlaqueLayoutJob,
  bindPlaqueLayoutResult,
  bindPlaqueLayoutProgress,
  completePlaqueLayoutResult
} from '../replay/plaqueLayoutJob.ts';
import { fallbackPlaqueTextMeasure } from '../replay/relations/plaqueTextLayout.ts';
import { createTreeLabelMeasure } from '../components/treeLabelMeasure.ts';
import { buildStageCoordinateReservations } from '../replay/stageCoordinates.ts';
import { treeLabelRunKey } from '../replay/treeLabelRuns.ts';
import { getCoherentWorkspaceDiagnostics } from '../replay/workspacePlacement.ts';

test('native plaque measurement follows authored lexical aliases through worker serialization', () => {
  const tree = { id: 'root', label: 'NP', children: [
    { id: 'adjective', label: 'A', children: [{ id: 'a', label: 'new', word: 'new', tokenIndex: 0 }] },
    { id: 'nominal', label: 'N', children: [{ id: 'n', label: 'books', word: 'books', tokenIndex: 1 }] }
  ] };
  const record = { sentence: 'new books', derivationStages: [{ statement: 'Build the NP.',
    stageRecord: 'The lexical bearers share number.', workspaceForest: [tree],
    relations: [{ relation: 'FeatureSharing', anchors: { bearers: ['a', 'n'] }, values: { feature: 'plural' } }] }] };
  const prepared = prepareReplay({ ...record, includePlayback: true });
  const input = { steps: prepared.playbackSteps, stageIndex: 0, plan: prepared.relationRenderPlan,
    completedCanvas: buildRenderableDerivationCanvasData([tree]), width: 1600, height: 1000,
    measurePlaqueText: fallbackPlaqueTextMeasure };
  const iterator = measurePlaqueLayoutJob(input);
  let next = iterator.next(); while (!next.done) next = iterator.next();
  const job = structuredClone(next.value);
  assert(job.plaques.size > 0, 'authored IDs resolve to the stable lexical display aliases during probing');
  assert.doesNotThrow(() => runPlaqueLayoutJob(job));
  job.plaques.clear();
  assert.throws(() => runPlaqueLayoutJob(job), /Missing measured text/, 'missing native metrics cannot silently use fallback ink');
});

test('measurement captures a plaque predicate before and after its head becomes complex', () => {
  const actor = { id: 'actor', label: 'DP', word: 'Mia' };
  const before = { id: 'clause', label: 'TP', children: [actor, { id: 'predicate', label: 'V', word: 'go' }] };
  const after = { id: 'clause', label: 'TP', children: [actor, { id: 'predicate', label: 'V', children: [
    { id: 'tense', label: 'T', word: 'will' }, { id: 'verb', label: 'V', word: 'go' }
  ] }] };
  const items = [{ kind: 'node-plaque', plaqueStyle: 'theta-grid', anchorNodeIds: ['predicate'], rows: [],
    thetaRoles: [{ label: 'Agent', index: 'i', nodeId: 'actor' }], relationRef: { stageIndex: 0, relationIndex: 0 } }];
  const input = { steps: [before, after].map((replayCanvasData, replayStageStepIndex) => ({
    replayFrameIndex: 0, replayStageStepIndex, replayKind: replayStageStepIndex ? 'macro' : 'relation', replayCanvasData,
    replayRelationLinks: []
  })), stageIndex: 0, completedCanvas: after, plan: { frames: [{ items }] }, width: 1596, height: 1016,
    measurePlaqueText: fallbackPlaqueTextMeasure };
  const iterator = measurePlaqueLayoutJob(input);
  let next = iterator.next();
  while (!next.done) next = iterator.next();
  const measuredTexts = new Set([...next.value.plaques.keys()].map(key => JSON.parse(key)[0]));
  assert(measuredTexts.has('go'), 'the earlier simple predicate has measured text');
  assert(measuredTexts.has('V'), 'the later complex predicate has measured text');
});

test('serialized allocation preserves measured text, all future reservations and every placement', async () => {
  const record = JSON.parse(readFileSync(new URL('../fixtures/visual-relations/successive-head-movement.json', import.meta.url)));
  const replay = prepareReplay({ ...record, includePlayback: true });
  replay.relationRenderPlan.frames.forEach((frame, stageIndex) => frame.items.push({
    kind: 'node-plaque', plaqueStyle: 'theta-grid', anchorNodeIds: ['vm'], rows: [],
    thetaRoles: [{ label: 'A long role whose text wraps without losing its exact characters', index: 'i', nodeId: 'im' }],
    relationRef: { stageIndex, relationIndex: 90 }
  }, {
    kind: 'node-plaque', plaqueStyle: 'realization', anchorNodeIds: ['vm', 'im'],
    rows: [{ label: 'surfaceForm', value: '샀다' }], realizationRowKinds: ['literal'],
    relationRef: { stageIndex, relationIndex: 91 }
  }, {
    kind: 'node-plaque', plaqueStyle: 'feature', anchorNodeIds: ['vm'],
    rows: [{ label: 'clauseType', value: 'direct constituent question' }],
    relationRef: { stageIndex, relationIndex: 92 }
  }));
  const input = { steps: replay.playbackSteps, stageIndex: 0, plan: replay.relationRenderPlan,
    width: 1596, height: 1016, layoutGroups: buildStageLayoutGroups(replay.playbackSteps, replay.replayDerivationFrames),
    completedCanvas: buildRenderableDerivationCanvasData(record.derivationStages.at(-1).workspaceForest),
    measureCategoryText: text => [...text].length * 21.125,
    measurePlaqueText: (text, style) => ({ ...fallbackPlaqueTextMeasure(text, style), width: [...text].length * style.fontSize * .58 }) };
  const iterator = measurePlaqueLayoutJob(input);
  let next = iterator.next(), stages = 0;
  while (!next.done) { stages++; next = iterator.next(); }
  assert(stages >= replay.relationRenderPlan.frames.length, 'measurement yields between nodes and canvases');
  const job = structuredClone(next.value);
  assert(job.categories.size > 0 && job.plaques.size > 0);
  const expected = buildReplayPlaqueSchedule(input);
  assert.equal(expected.stages.length, replay.relationRenderPlan.frames.length);
  assert(expected.steps.size > 0, 'movement layouts retain their absolute Replay step keys');
  const stagePlacements = new Map();
  for (const [index, step] of replay.playbackSteps.entries()) {
    const placements = stagePlacements.get(step.replayFrameIndex) ?? new Set();
    placements.add(JSON.stringify([...selectReplayPlaqueLayout(expected, step.replayFrameIndex, index)]));
    stagePlacements.set(step.replayFrameIndex, placements);
  }
  assert([...stagePlacements.values()].some(placements => placements.size > 1),
    'the round-trip fixture exercises different movement placements within one authored stage');
  const worker = new Worker(new URL('./support/plaqueLayoutWorkerBridge.mjs', import.meta.url));
  try {
    const response = once(worker, 'message');
    worker.postMessage(job);
    const actual = (await response)[0];
    assert.deepEqual(actual.result.schedule, expected);
    assert(actual.result.coordinates instanceof Map);
    expected.stages.forEach((layout, stageIndex) => {
      assert.deepEqual(selectReplayPlaqueLayout(actual.result.schedule, stageIndex, replay.playbackSteps.length), layout,
        'a missing Replay step falls back to its completed stage placement');
    });
  } finally { await worker.terminate(); }
  job.categories.delete(job.categories.keys().next().value);
  assert.throws(() => runPlaqueLayoutJob(job).schedule, /Missing measured text/);
});

// A resize reuses the painted Replay layout only when the viewport key is unchanged.
test('a resize keeps the layout key even for a small analysis or empty stage', () => {
  const load = path => JSON.parse(readFileSync(new URL(`../fixtures/${path}`, import.meta.url)));
  const holdouts = load('movement/holdout-transitions.json');
  const small = prepareReplay({ ...holdouts[5], includePlayback: true });
  const key = width => plaqueLayoutViewportKey({ steps: small.playbackSteps, plan: small.relationRenderPlan,
    layoutGroups: buildStageLayoutGroups(small.playbackSteps, small.replayDerivationFrames), width, height: 750 });
  assert.equal(key(1600), key(1200), 'a small analysis whose stages used to follow the width shares one layout');
  // A stage with no Replay canvas lays out at its own fixed size, so it does not follow the width either.
  const extraPlan = { ...small.relationRenderPlan, frames: [...small.relationRenderPlan.frames, { items: [] }] };
  const keyWithEmptyStage = width => plaqueLayoutViewportKey({ steps: small.playbackSteps, plan: extraPlan,
    layoutGroups: buildStageLayoutGroups(small.playbackSteps, small.replayDerivationFrames), width, height: 750 });
  assert.equal(keyWithEmptyStage(1600), keyWithEmptyStage(1200), 'a stage without a canvas shares one layout');
});

// Catalog #22: layout reads no window size, so an analysis draws the same tree at
// every canvas. This one placed workspace parts differently at 390, 1200 and 1600.
test('an analysis lays out identically at every canvas width', () => {
  const record = JSON.parse(readFileSync(new URL('../fixtures/replay-regressions/hi-correlative-landing-contour.json', import.meta.url)));
  const replay = prepareReplay({ ...record, includePlayback: true });
  const base = { steps: replay.playbackSteps, stageIndex: 0, plan: replay.relationRenderPlan,
    layoutGroups: buildStageLayoutGroups(replay.playbackSteps, replay.replayDerivationFrames),
    completedCanvas: buildRenderableDerivationCanvasData(record.derivationStages.at(-1).workspaceForest),
    measureCategoryText: text => [...text].length * 21.125,
    measurePlaqueText: (text, style) => ({ ...fallbackPlaqueTextMeasure(text, style), width: [...text].length * style.fontSize * .58 }) };
  for (const direction of ['ltr', 'rtl']) {
    const layout = (width, height) => {
      const iterator = measurePlaqueLayoutJob({ ...base, direction, width, height });
      let next = iterator.next();
      while (!next.done) next = iterator.next();
      const { coordinates, schedule } = runPlaqueLayoutJob(next.value);
      return { coordinates, schedule };
    };
    const reference = layout(1600, 948);
    for (const [width, height] of [[1200, 750], [1436, 776], [2556, 1316], [386, 720]]) {
      const other = layout(width, height);
      assert.deepEqual(other.coordinates, reference.coordinates, `${direction} ${width}x${height} coordinates`);
      assert.deepEqual(other.schedule, reference.schedule, `${direction} ${width}x${height} plaques`);
    }
  }
});

const measureTreeInk = (text, style) => ({ width: [...text].length * 22, left: -3, right: [...text].length * 22 + 3,
  ascent: 42, descent: style.endsWith('index') ? 34 : 12, fontAscent: 48, fontDescent: 17 });
function inputFor(measure) {
  const record = JSON.parse(readFileSync(new URL('../fixtures/visual-relations/successive-head-movement.json', import.meta.url)));
  const replay = prepareReplay({ ...record, includePlayback: true });
  return { steps: replay.playbackSteps, stageIndex: 0, plan: replay.relationRenderPlan,
    width: 1596, height: 1016, layoutGroups: buildStageLayoutGroups(replay.playbackSteps, replay.replayDerivationFrames),
    completedCanvas: buildRenderableDerivationCanvasData(record.derivationStages.at(-1).workspaceForest),
    measureCategoryText: text => [...text].length * 21.125,
    measurePlaqueText: fallbackPlaqueTextMeasure, measureTreeInk: measure };
}
function collect(input) {
  const iterator = measurePlaqueLayoutJob(input);
  let next = iterator.next();
  while (!next.done) next = iterator.next();
  return structuredClone(next.value);
}

test('ink collection survives warm geometry caches, structured clone, and worker allocation exactly', async () => {
  const input = inputFor(measureTreeInk), expected = buildReplayPlaqueSchedule(input);
  const job = collect(input);
  assert(job.treeInk.size > 0);
  assert.equal('measureTreeInk' in job.input, false, 'worker input contains no callback');
  const worker = new Worker(new URL('./support/plaqueLayoutWorkerBridge.mjs', import.meta.url));
  try {
    const response = once(worker, 'message');
    worker.postMessage(job);
    assert.deepEqual((await response)[0].result.schedule, expected);
  } finally { await worker.terminate(); }
  const missing = structuredClone(job);
  missing.treeInk.delete(missing.treeInk.keys().next().value);
  assert.throws(() => runPlaqueLayoutJob(missing), /Missing measured text/);
});

test('intentional unavailable glyph metrics round-trip as fallback; missing captured entries are errors', () => {
  const input = inputFor(() => undefined), expected = buildReplayPlaqueSchedule(input), job = collect(input);
  assert(job.treeInk.size > 0);
  assert([...job.treeInk.values()].every(value => value === undefined));
  assert.deepEqual(runPlaqueLayoutJob(job).schedule, expected);
  job.treeInk = new Map();
  assert.throws(() => runPlaqueLayoutJob(job).schedule, /Missing measured text/);
});

describe('Plaque layout label job', () => {
  const measure=run=>run.kind==='category'?{x:-45,y:-48,width:90,height:48}:{x:-105,y:67,width:215,height:90};
  function inputFor(measureTreeLabel=measure) {
   const canvas={id:'root',label:'TP',children:[{id:'n',label:'N',word:'Book₁₀'},{id:'v',label:'V',word:'arrive'}]};
   const labels=new Map([[canvas,new Map([
    ['root',[{kind:'category',text:'TP',lines:['TP'],indices:[]}]],
    ['n',[{kind:'category',text:'N',lines:['N'],indices:[]},{kind:'terminal',text:'Book₁₀',indices:[{text:'作者𝒾',mode:'identity'},{text:'θ₂',mode:'theta'}]}]],
    ['v',[{kind:'category',text:'V',lines:['V'],indices:[]},{kind:'terminal',text:'arrive',indices:[]}]]
   ])]]);
   return {steps:[{replayCanvasData:canvas,replayFrameIndex:0,replayKind:'macro',replayStageStepIndex:0,replayVisibleNodeIds:['root','n','v']}],
    stageIndex:0,completedCanvas:canvas,plan:{frames:[{items:[{kind:'node-plaque',plaqueStyle:'theta-grid',anchorNodeIds:['v'],rows:[],
     thetaRoles:[{label:'Agent',index:'θ₂',nodeId:'n'}],relationRef:{stageIndex:0,relationIndex:0}}]}]},width:900,height:600,
    measureCategoryText:text=>[...text].length*21,measurePlaqueText:fallbackPlaqueTextMeasure,treeLabelRuns:labels,measureTreeLabel};
  }
  function capture(input) {const iterator=measurePlaqueLayoutJob(input);let next=iterator.next();while(!next.done)next=iterator.next();return structuredClone(next.value);}

  test('styled measurement excludes unused legacy probes even for unavailable bounds or absent descriptors',()=>{
   for(const styled of [measure,()=>undefined,()=>({x:NaN,y:0,width:10,height:20})])for(const descriptors of [true,false]){
    const input=inputFor(styled);
    if(!descriptors)delete input.treeLabelRuns;
    input.measureTreeInk=()=>assert.fail('styled geometry never consumes legacy envelopes');
    const job=capture(input);
    assert.equal(job.treeInk,undefined);
    assert(job.treeLabels instanceof Map);
    const expected=buildReplayPlaqueSchedule({...input,measureTreeInk:undefined});
    assert.deepEqual(runPlaqueLayoutJob(job).schedule,expected);
   }
  });

  test('legacy probes remain available without styled measurement and unused callback changes still invalidate collection',()=>{
   const legacy=inputFor();delete legacy.measureTreeLabel;
   let probes=0;legacy.measureTreeInk=()=>{probes++;return undefined;};
   const job=capture(legacy);assert(probes>0);assert(job.treeInk.size>0);
   const styled=inputFor();styled.measureTreeInk=()=>assert.fail('unused probe');
   const iterator=measurePlaqueLayoutJob(styled);assert.equal(iterator.next().done,false);
   styled.measureTreeInk=()=>undefined;
   assert.throws(()=>iterator.next(),/input changed during measurement/);
  });

  test('styled label collection fills warm cache hits and preserves shared canvas keys across actual workers',async()=>{
   const input=inputFor(),expected=buildReplayPlaqueSchedule(input),job=capture(input);
   assert(job.input.treeLabelRuns.has(job.input.steps[0].replayCanvasData),'structured clone preserves descriptor-to-canvas identity');
   assert.equal('measureTreeLabel' in job.input,false);assert(job.treeLabels.size>0);
   for(const nodes of job.input.treeLabelRuns.values())for(const runs of nodes.values())for(const run of runs)assert(job.treeLabels.has(treeLabelRunKey(run)));
   const worker=new Worker(new URL('./support/plaqueLayoutWorkerBridge.mjs',import.meta.url));
   try {const response=once(worker,'message');worker.postMessage(job);assert.deepEqual((await response)[0].result.schedule,expected);}
   finally{await worker.terminate();}
   job.treeLabels.delete(job.treeLabels.keys().next().value);
   assert.throws(()=>runPlaqueLayoutJob(job).schedule,/Missing measured text/);
  });
  test('a reported unavailable mixed run survives serialization, while an uncaptured request is an error',()=>{
   const input=inputFor(()=>undefined),expected=buildReplayPlaqueSchedule(input),job=capture(input);
   assert(job.treeLabels.size>0);assert([...job.treeLabels.values()].every(value=>value===undefined));
   assert.deepEqual(runPlaqueLayoutJob(job).schedule,expected);job.treeLabels=new Map();
   assert.throws(()=>runPlaqueLayoutJob(job).schedule,/Missing measured text/);
  });
  test('exact mixed-run values and descriptor assignments participate in the coordinate cache',()=>{
   const input=inputFor(),size=[600,500],canvas=input.steps[0].replayCanvasData;
   const plan=(labels,fn)=>buildStageCoordinateReservations(input.steps,0,size,()=>size,'ltr',input.measureCategoryText,undefined,labels,fn).get(canvas);
   const first=plan(input.treeLabelRuns,measure),captured=new Map();
   assert.equal(plan(input.treeLabelRuns,run=>{captured.set(treeLabelRunKey(run),measure(run));return measure(run);}),first);
   assert(captured.size>0);
   assert.notEqual(plan(input.treeLabelRuns,run=>({...measure(run),width:measure(run).width+1})),first);
   const changed=new Map([[canvas,new Map(input.treeLabelRuns.get(canvas))]]);
   changed.get(canvas).set('n',[{kind:'terminal',text:'Book₁',indices:[]}]);
   assert.notEqual(plan(changed,measure),first);
  });

  test('plain glyph bounds for exact displayed text are captured before worker execution',async()=>{
   const glyphRequests=[];
   class Element {
    constructor(tag){this.tag=tag;this.style={};this.children=[];this.textContent='';this.attributes={};}
    setAttribute(key,value){this.attributes[key]=value;}
    appendChild(child){this.children.push(child);return child;}
    remove(){}
    getBBox(){return this.attributes.y==='115'?{x:-110,y:59,width:220,height:70}:{x:-50,y:-52,width:100,height:53};}
   }
   const context={measureText(text){glyphRequests.push([text,this.font]);return {width:110,actualBoundingBoxLeft:0,actualBoundingBoxRight:110,
    actualBoundingBoxAscent:text==='Book₁₀'?44:30,actualBoundingBoxDescent:text==='Book₁₀'?19:0,
    fontBoundingBoxAscent:56,fontBoundingBoxDescent:14};}};
   const doc={createElement:()=>({getContext:()=>context}),createElementNS:(_,tag)=>new Element(tag),body:{appendChild(){}}};
   const input=inputFor(createTreeLabelMeasure(doc)),canvas=input.steps[0].replayCanvasData;
   canvas.children[0].word='Book';
   const run={kind:'terminal',text:'Book₁₀',indices:[]};
   input.treeLabelRuns.get(canvas).set('n',[{kind:'category',text:'N',lines:['N'],indices:[]},run]);
   const expected=buildReplayPlaqueSchedule(input),job=capture(input);
   assert(glyphRequests.some(([text,font])=>text==='Book₁₀'&&font==='italic 900 56px Quicksand, sans-serif'));
   assert(!glyphRequests.some(([text])=>text==='Book'),'the raw node word cannot replace the displayed string');
   assert.deepEqual(job.treeLabels.get(treeLabelRunKey(run)),{x:-126,y:55,width:252,height:95,cell:{x:-110,y:59,width:220,height:70}});
   assert.equal(job.treeInk,undefined,'worker consumes the complete measured label bounds, not an uncollected DOM request');
   assert.deepEqual(runPlaqueLayoutJob(job).schedule,expected);
   const worker=new Worker(new URL('./support/plaqueLayoutWorkerBridge.mjs',import.meta.url));
   try {const response=once(worker,'message');worker.postMessage(job);assert.deepEqual((await response)[0].result.schedule,expected);}
   finally {await worker.terminate();}
  });
});

describe('Plaque layout reservation job', () => {
  function inputFor(direction = 'ltr', abstractionMode = false) {
    const canvas = { id: 'root', label: 'TP', children: [
      { id: 'n', label: 'NP', children: [{ id: 'noun', label: 'N', word: 'Book₁₀' }] },
      { id: 'v', label: 'V', word: 'arrive' }
    ] };
    const steps = [0, 1].map(stage => ({ replayCanvasData: structuredClone(canvas), replayFrameIndex: stage,
      replayKind: 'macro', replayStageStepIndex: 0, replayVisibleNodeIds: ['root', 'n', 'noun', 'v'] }));
    return { steps, stageIndex: 0, completedCanvas: structuredClone(canvas),
      plan: { frames: [0, 1].map(stageIndex => ({ items: [{ kind: 'node-plaque', plaqueStyle: 'theta-grid',
        anchorNodeIds: ['v'], rows: [], thetaRoles: [{ label: 'Agent', index: 'i', nodeId: 'n' }],
        relationRef: { stageIndex, relationIndex: 0 } }] })) }, width: 900, height: 600,
      direction, abstractionMode, protectedNodeIds: new Set(['v']),
      measureCategoryText: text => [...text].length * 21, measurePlaqueText: fallbackPlaqueTextMeasure,
      measureTreeInk: () => undefined, measureTreeLabel: () => undefined };
  }
  function capture(input) {
    const iterator = measurePlaqueLayoutJob(input); let next;
    do { next = iterator.next(); } while (!next.done);
    return next.value;
  }
  const workerResult = job => structuredClone(runPlaqueLayoutJob(structuredClone(job)));

  for (const direction of ['ltr', 'rtl']) for (const abstraction of [false, true]) {
    test('off-thread reservations preserve scenes, schedule and camera: ' + direction + ', abstraction ' + abstraction, () => {
      const input = inputFor(direction, abstraction), job = capture(input);
      assert.deepEqual(getCoherentWorkspaceDiagnostics(input.steps), [], 'font collection must not invoke coordinate planning');
      assert.equal('coordinates' in job, false, 'no provisional geometry crosses to the worker');
      const snapshot = structuredClone(job), result = workerResult(job);
      const bound = bindPlaqueLayoutResult(input, job, result);
      assert.deepEqual(getCoherentWorkspaceDiagnostics(input.steps), [], 'binding does not populate or call the main planner');
      const camera = buildStageCameraBounds({ ...input, plaqueSchedule: bound.schedule, coordinates: bound.coordinates });
      assert.deepEqual(getCoherentWorkspaceDiagnostics(input.steps), [], 'prepared camera fitting does not call the planner');
      assert.deepEqual(bound.schedule, buildReplayPlaqueSchedule(input));
      assert.deepEqual(camera, buildStageCameraBounds({ ...input, plaqueSchedule: bound.schedule }));
      for (let stageIndex = 0; stageIndex < input.plan.frames.length; stageIndex++) {
        const points = bound.coordinates.get(stageIndex);
        assert(points.has(input.steps[stageIndex].replayCanvasData), 'keys are the original canvas objects');
        assert(!points.has(job.input.steps[stageIndex].replayCanvasData), 'the snapshot canvas cannot substitute for the original');
        assert.deepEqual(measureStagePlaqueSpace({ ...input, stageIndex }),
          measureStagePlaqueSpace({ ...input, stageIndex }, { reservations: points }));
      }
      assert.deepEqual(job, snapshot, 'worker and binding do not edit the frozen request');
    });
  }

  test('actual worker returns reservations bound to exact original canvases and an unchanged schedule', async () => {
    const input = inputFor(), job = capture(input);
    const worker = new Worker(new URL('./support/plaqueLayoutWorkerBridge.mjs', import.meta.url));
    try {
      const response = once(worker, 'message'); worker.postMessage(job);
      const actual = (await response)[0];
      assert.equal(actual.error, undefined);
      const bound = bindPlaqueLayoutResult(input, job, actual.result);
      assert(bound.coordinates.get(0).has(input.steps[0].replayCanvasData));
      assert.deepEqual(getCoherentWorkspaceDiagnostics(input.steps), []);
      assert.deepEqual(bound.schedule, buildReplayPlaqueSchedule(input));
    } finally { await worker.terminate(); }
  });

  test('planless Replay still prepares every stage and shares repeated canvas identities', () => {
    const input = inputFor(); input.plan = null;
    input.steps.push({ ...input.steps[0], replayFrameIndex: 3 });
    const job = capture(input), bound = bindPlaqueLayoutResult(input, job, workerResult(job));
    assert.deepEqual(bound.schedule, { stages: [], steps: new Map() });
    assert.deepEqual([...bound.coordinates.keys()], [0, 1, 3]);
    assert(bound.coordinates.get(3).has(input.steps[0].replayCanvasData));
    assert.deepEqual(getCoherentWorkspaceDiagnostics(input.steps), []);
    assert(buildStageCameraBounds({ ...input, coordinates: bound.coordinates, includeOverlays: false }));
    assert.deepEqual(getCoherentWorkspaceDiagnostics(input.steps), []);
  });

  test('Canopy without Replay retains the completed-canvas layout and plaque fallback', () => {
    const input = inputFor(); input.steps = [];
    const job = capture(input), bound = bindPlaqueLayoutResult(input, job, workerResult(job));
    assert.deepEqual(bound.schedule, buildReplayPlaqueSchedule(input));
    assert([...bound.coordinates.values()].every(stage => stage.size === 0));
  });

  for (const [name, mutate] of [
    ['missing stage', result => result.coordinates.delete(0)],
    ['missing canvas', result => result.coordinates.get(0).clear()],
    ['missing node', result => result.coordinates.get(0).values().next().value.delete('v')],
    ['nonfinite coordinate', result => { result.coordinates.get(0).values().next().value.get('v').x = Infinity; }],
    ['unknown ordinal', result => result.coordinates.get(0).set(999, new Map())],
    ['wrong request', result => { result.requestKey += '-old'; }]
  ]) test(name + ' fails closed without main-thread planning', () => {
    const input = inputFor(), job = capture(input), result = workerResult(job); mutate(result);
    assert.throws(() => bindPlaqueLayoutResult(input, job, result), /Replay|prepared/);
    assert.deepEqual(getCoherentWorkspaceDiagnostics(input.steps), []);
  });

  for (const [name, mutate] of [
    ['viewport', input => { input.width += 100; }],
    ['direction', input => { input.direction = 'rtl'; }],
    ['syntax', input => input.steps[0].replayCanvasData.children.reverse()],
    ['same-content replacement canvas', input => { input.steps[0].replayCanvasData = structuredClone(input.steps[0].replayCanvasData); }],
    ['font callback', input => { input.measureCategoryText = text => text.length * 23; }]
  ]) test('stale ' + name + ' cannot accept an earlier worker result', () => {
    const input = inputFor(), job = capture(input), result = workerResult(job); mutate(input);
    assert.throws(() => bindPlaqueLayoutResult(input, job, result), /no longer matches/);
    assert.deepEqual(getCoherentWorkspaceDiagnostics(input.steps), []);
  });

  test('a modified measurement table cannot bind a result made with different font metrics', () => {
    const input = inputFor(), job = capture(input), result = workerResult(job);
    job.categories.set('TP', 100);
    assert.throws(() => bindPlaqueLayoutResult(input, job, result), /no longer matches/);
  });

  test('changed serialized job data is rejected before coordinate planning', () => {
    const job = structuredClone(capture(inputFor())); job.input.width += 100;
    assert.throws(() => runPlaqueLayoutJob(job), /job input changed/);
    assert.deepEqual(getCoherentWorkspaceDiagnostics(job.input.steps), []);
  });

  test('measurement reads its isolated snapshot across yields, even after input is edited and restored', () => {
    const input = inputFor(), iterator = measurePlaqueLayoutJob(input);
    assert.equal(iterator.next().done, false);
    const original = input.steps[0].replayCanvasData.children[0].label;
    input.steps[0].replayCanvasData.children[0].label = 'not part of this request';
    assert.equal(iterator.next().done, false);
    input.steps[0].replayCanvasData.children[0].label = original;
    let next; do { next = iterator.next(); } while (!next.done);
    assert(!next.value.categories.has('not part of this request'));
    assert.deepEqual(workerResult(next.value).schedule, buildReplayPlaqueSchedule(input));
  });

  for (const callback of ['measureCategoryText', 'measurePlaqueText']) {
    test('a ' + callback + ' callback cannot silently change the dispatched input', () => {
      const input = inputFor(), original = input[callback];
      input[callback] = (...args) => { input.width = 1000; return original(...args); };
      assert.throws(() => capture(input), /input changed during measurement/);
      assert.deepEqual(getCoherentWorkspaceDiagnostics(input.steps), []);
    });
  }

  test('cancelled measurement never plans or returns a partial worker job', () => {
    const input = inputFor(), iterator = measurePlaqueLayoutJob(input);
    assert.equal(iterator.next().done, false);
    assert.deepEqual(iterator.return(undefined), { value: undefined, done: true });
    assert.deepEqual(iterator.next(), { value: undefined, done: true });
    assert.deepEqual(getCoherentWorkspaceDiagnostics(input.steps), []);
  });

  test('prepared camera coordinates must cover its Replay stage', () => {
    const input = inputFor();
    assert.throws(() => buildStageCameraBounds({ ...input, coordinates: new Map(), plaqueSchedule: { stages: [], steps: new Map() } }), /Missing prepared Replay coordinates/);
    assert.deepEqual(getCoherentWorkspaceDiagnostics(input.steps), []);
  });

  for (const empty of [false, true]) test('a prepared stage has its final plaques, coordinates and camera: empty ' + empty, () => {
    const input = inputFor();
    if (empty) input.plan.frames[0].items = [];
    const job = capture(input); job.progressStage = 0;
    const messages = [];
    const result = runPlaqueLayoutJob(job, progress => messages.push(structuredClone(progress)));
    assert.equal(messages.length, 1);
    const progress = messages[0], layout = bindPlaqueLayoutProgress(input, job, progress);
    const complete = completePlaqueLayoutResult(input, job, result, { progress, layout });
    assert.deepEqual(progress.preparedStages, [0]);
    assert.deepEqual(progress.coordinates, result.coordinates);
    assert.deepEqual(layout.schedule.stages[0], result.schedule.stages[0]);
    assert.deepEqual(layout.schedule.steps.get(0), result.schedule.steps.get(0));
    assert.equal(layout.schedule.steps.has(1), false, 'later plaques have not been delivered yet');
    assert.deepEqual(buildStageCameraBounds({ ...input, plaqueSchedule: layout.schedule, coordinates: layout.coordinates }),
      buildStageCameraBounds({ ...input, plaqueSchedule: complete.schedule, coordinates: complete.coordinates }));
    assert.equal(complete.coordinates, layout.coordinates, 'completion preserves canvas and coordinate identities');
    assert.equal(complete.schedule.stages[0], layout.schedule.stages[0]);
    assert.equal(complete.schedule.steps.get(0), layout.schedule.steps.get(0));
    assert.deepEqual(complete.schedule, buildReplayPlaqueSchedule(input));
  });

  test('a shared camera waits for every member stage, including a later plaque', () => {
    const input = inputFor(); input.layoutGroups = [[0, 1]];
    input.plan.frames[0].items = [];
    const job = capture(input); job.progressStage = 0;
    let progress;
    const result = runPlaqueLayoutJob(job, value => { assert.equal(progress, undefined); progress = structuredClone(value); });
    assert.deepEqual(progress.preparedStages, [0, 1]);
    assert.deepEqual(progress.schedule, result.schedule);
    assert(progress.schedule.stages[1].size > 0);
  });

  test('ordinary jobs do not emit progress without a requested stage', () => {
    runPlaqueLayoutJob(capture(inputFor()), () => assert.fail('unexpected stage publication'));
  });

  for (const [name, mutate] of [
    ['missing stage plaques', progress => { progress.schedule.stages[0] = undefined; }],
    ['missing step plaques', progress => { progress.schedule.steps.delete(0); }],
    ['duplicate stage', progress => { progress.preparedStages.push(0); }],
    ['unknown stage', progress => { progress.preparedStages.push(99); }]
  ]) test('incomplete progress is rejected: ' + name, () => {
    const input = inputFor(), job = capture(input); job.progressStage = 0;
    let progress; runPlaqueLayoutJob(job, value => { progress = structuredClone(value); });
    mutate(progress);
    assert.throws(() => bindPlaqueLayoutProgress(input, job, progress), /Incomplete prepared Replay stage progress/);
  });

  for (const [name, mutate] of [
    ['coordinate', result => { result.coordinates.get(0).values().next().value.get('v').x += 1; }],
    ['stage plaque', result => { result.schedule.stages[0].clear(); }],
    ['step plaque', result => { result.schedule.steps.set(0, new Map()); }]
  ]) test('completion cannot revise an already displayed ' + name, () => {
    const input = inputFor(), job = capture(input); job.progressStage = 0;
    let progress;
    const result = structuredClone(runPlaqueLayoutJob(job, value => { progress = structuredClone(value); }));
    const layout = bindPlaqueLayoutProgress(input, job, progress);
    mutate(result);
    assert.throws(() => completePlaqueLayoutResult(input, job, result, { progress, layout }), /changed a prepared stage/);
  });
});
