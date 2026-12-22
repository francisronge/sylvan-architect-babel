import assert from 'node:assert/strict';
import test from 'node:test';
import * as d3 from 'd3';
import { applyVizIds, getNodeId } from '../replay/displayIdentity.ts';
import { reserveCompleteComponentLifetime } from '../replay/workspaceComponentLifetime.ts';
import {
  correctWorkspaceClearancePreference,
  evaluateWorkspaceClearance,
  WORKSPACE_INITIAL_CLEARANCE_CORRECTIONS,
  WORKSPACE_SEED_CLEARANCE_CORRECTIONS
} from '../replay/workspaceClearancePreference.ts';
import { preservesLockedWorkspaceGap } from '../replay/workspaceLockedGapPreference.ts';
import {
  prepareWorkspaceLifetimeContours,
  workspaceContourCandidates
} from '../replay/workspaceLifetimeContours.ts';

function example({sourceIndependent=false,direction='ltr'}={}) {
 const source = () => ({id:'oldSource',label:'full source',children:[{id:'oldWord',label:sourceIndependent?'word':'a deliberately wide full source word',word:sourceIndependent?'word':'a deliberately wide full source word'}]});
 const witness = () => ({id:'lower',label:'t',silent:true});
 const peer = () => ({id:'peer',label:'P',children:[{id:'peerWord',label:'peer',word:'peer'}]});
 const current = () => ({id:'current',label:'X',children:[source(),peer()]});
 const later = () => ({id:'current',label:'X',children:[witness(),peer()]});
 const forest = children => ({id:'workspace',label:'',children});
 const canvases=sourceIndependent ? [forest([source(),peer()]),forest([witness(),peer()]),forest([witness(),peer(),{id:'next',label:'N'}])] : [forest([current(),{id:'separate',label:'other'}]),forest([later(),{id:'separate',label:'other'}]),forest([later(),{id:'separate',label:'other'},{id:'next',label:'N'}])];
 if(sourceIndependent) {
  for(const canvas of canvases) canvas.children.push({id:'separate',label:'other'});
  canvases.push(forest([{id:'attached',label:'P',children:[witness(),{id:'laterChild',label:'X'}]},peer(),{id:'separate',label:'other'},{id:'next',label:'N'}]));
 }
 const base=new Map();
 const scenes=canvases.map((canvas,index)=>{
  const root=d3.hierarchy(canvas);applyVizIds(root);
  const coordinates=new Map(root.descendants().map(node=>{
   const id=getNodeId(node);
   const x=id==='current'?600:id==='oldSource'||id==='oldWord'||id==='lower'?400:id==='peer'||id==='peerWord'?800:id==='separate'?(sourceIndependent?1200:3000):id==='attached'?1200:id==='laterChild'?2000:5000;
   const y=id==='oldWord'||id==='peerWord'||index===3&&['lower','laterChild'].includes(id)?500:id==='current'?100:300;
   return [id,{x:direction==='rtl'?8000-x:x,y}];
  }));
  base.set(canvas,coordinates);
  const nodes=new Map(root.descendants().filter(node=>getNodeId(node)!=='workspace').map(node=>[getNodeId(node),Object.assign(node,{x:direction==='rtl'?8000-coordinates.get(getNodeId(node)).x:coordinates.get(getNodeId(node)).x,y:coordinates.get(getNodeId(node)).y})]));
  const step=index===1?{replayKind:'relation',replayRelationIdentity:{stageIndex:1,relationIndex:0},replayRelationLinks:[{authoredRelationKey:'1:0',renderFamily:'trajectory',priorSourceNodeId:'oldSource',witnessNodeId:'lower',targetNodeId:'landing'}]}:{replayKind:'micro',operation:'LexicalSelect',targetNodeId:'next'};
  return{canvas,nodes,coordinates,size:[8000,2000],step};
 });
 const render=(scene,coordinates)=>{
  const root=d3.hierarchy(scene.canvas);applyVizIds(root);
  return root.descendants().filter(node=>scene.nodes.has(getNodeId(node))).map(node=>{
   const p=coordinates.get(getNodeId(node));return Object.assign(node,{x:direction==='rtl'?8000-p.x:p.x,y:p.y});
  });
 };
 const result=reserveCompleteComponentLifetime(scenes,base,direction,2,sourceIndependent?'lower':'current',render, { throughRelations: true });
 return{result,base,canvases};
}
for(const direction of ['ltr','rtl']) test(`${direction}: clearance does not split a preceding full source from its current component`,()=>{
 const {result,base,canvases}=example({direction});
 const actual=result.get(canvases[0]),initial=base.get(canvases[0]);
 const shift=actual.get('current').x-initial.get('current').x;
 for(const id of ['oldSource','oldWord','peer','peerWord']) assert.equal(actual.get(id).x-initial.get(id).x,shift,`${id} remains in the same rigid current component`);
 assert.deepEqual(actual.get('separate'),initial.get('separate'),'an invisible workspace parent does not join separate syntax');
});

for(const direction of ['ltr','rtl']) test(`${direction}: source-only IDs remain owned before they join the final component`,()=>{
 const {result,base,canvases}=example({sourceIndependent:true,direction});
 const sourceShift=result.get(canvases[0]).get('oldSource').x-base.get(canvases[0]).get('oldSource').x;
 const lowerShift=result.get(canvases[2]).get('lower').x-base.get(canvases[2]).get('lower').x;
 assert.notEqual(lowerShift,0,'later attachment needs clearance');
 assert.equal(sourceShift,lowerShift,'prior source with no surviving IDs belongs to the same reserved lifetime');
 assert.equal(result.get(canvases[0]).get('oldWord').x-base.get(canvases[0]).get('oldWord').x,sourceShift,'full prior source remains rigid');
 assert.deepEqual(result.get(canvases[0]).get('peer'),base.get(canvases[0]).get('peer'),'invisible forest parent does not absorb an independent component');
});

const encode = preferences => JSON.stringify([...preferences].map(([id,points])=>[id,[...points]]));
function fixture(prefix=''){
  const points=new Map([['parent',{x:0,y:0}],['a',{x:-100,y:210}],['b',{x:100,y:210}],['deep',{x:150,y:420}]]
    .map(([id,p])=>[prefix+id,p]));
  const untouched=new Map([['other',{x:500,y:700}]]);
  return {preferences:new Map([[7,points],[8,untouched]]),forks:new Map([[7,{incarnation:7,children:[{id:prefix+'a'},{id:prefix+'b'}]}]]),
    request:{incarnation:7,split:1,side:'both',increase:40},prefix};
}
for(const prefix of ['', 'opaque/'])for(const [side,expected]of[
  ['both',[-120,120]],['left',[-140,100]],['right',[-100,140]]
])test(`exact measured ${side} correction changes only the named fork (${prefix})`,()=>{
  const f=fixture(prefix),before=encode(f.preferences),next=correctWorkspaceClearancePreference(f.preferences,f.forks,{...f.request,side});
  assert.deepEqual([next.get(7).get(prefix+'a').x,next.get(7).get(prefix+'b').x],expected);
  assert.equal(next.get(8),f.preferences.get(8));
  for(const [id,p]of next.get(7))assert.equal(p.y,f.preferences.get(7).get(id).y);
  assert.deepEqual(next.get(7).get(prefix+'parent'),f.preferences.get(7).get(prefix+'parent'));
  assert.deepEqual(next.get(7).get(prefix+'deep'),f.preferences.get(7).get(prefix+'deep'));
  next.get(7).get(prefix+'a').x=999;assert.equal(encode(f.preferences),before);
});
for(const [name,change]of[
  ['unknown incarnation',f=>f.request.incarnation=99],
  ['foreign incarnation under the map key',f=>f.forks.get(7).incarnation=99],
  ['missing fork preference',f=>f.preferences.delete(7)],
  ['missing current child',f=>f.preferences.get(7).delete('a')],
  ['invalid side',f=>f.request.side='any'],
  ['zero split',f=>f.request.split=0],
  ['out-of-range split',f=>f.request.split=2],
  ['fractional split',f=>f.request.split=.5],
  ['nonfinite room',f=>f.request.increase=Infinity],
  ['negative room',f=>f.request.increase=-1],
  ['zero room',f=>f.request.increase=0],
  ['nonfinite point',f=>f.preferences.get(7).get('a').y=NaN],
])test(`refuses malformed measured correction: ${name}`,()=>{
  const f=fixture();change(f);const before=encode(f.preferences);
  assert.equal(correctWorkspaceClearancePreference(f.preferences,f.forks,f.request),undefined);
  assert.equal(encode(f.preferences),before);
});
test('sequential measured requests re-evaluate the complete candidate after each correction',()=>{
  const f=fixture(),before=encode(f.preferences),seen=[];
  const result=evaluateWorkspaceClearance(f.preferences,f.forks,WORKSPACE_SEED_CLEARANCE_CORRECTIONS,preferences=>{
    const a=preferences.get(7).get('a').x,b=preferences.get(7).get('b').x;seen.push([a,b]);
    if(a===-100)return {clearance:{...f.request,side:'left',increase:30}};
    if(b===100)return {clearance:{...f.request,side:'right',increase:15}};
    return {value:'fully checked'};
  });
  assert.deepEqual(seen,[[-100,100],[-130,100],[-130,115]]);
  assert.equal(result.value,'fully checked');assert.equal(result.evaluations,3);assert.equal(result.corrections,2);
  assert.equal(encode(f.preferences),before);
});
test('score, temporal or other rejection cannot cause an invented clearance retry',()=>{
  const f=fixture();let calls=0;
  const result=evaluateWorkspaceClearance(f.preferences,f.forks,WORKSPACE_SEED_CLEARANCE_CORRECTIONS,()=>{calls++;return {};});
  assert.equal(calls,1);assert.equal(result.preferences,f.preferences);assert.equal(result.corrections,0);assert.equal(result.value,undefined);
});
test('a successful candidate stops even if a callback also returns stale clearance',()=>{
  const f=fixture();let calls=0;
  const result=evaluateWorkspaceClearance(f.preferences,f.forks,WORKSPACE_SEED_CLEARANCE_CORRECTIONS,()=>{calls++;return {value:'valid',clearance:f.request};});
  assert.equal(calls,1);assert.equal(result.value,'valid');assert.equal(result.preferences,f.preferences);
});
test('the two alternate seeds permit at most eight corrections and ten total evaluations',()=>{
  const f=fixture();let calls=0,totalCorrections=0;
  for(let seed=0;seed<2;seed++){
    const result=evaluateWorkspaceClearance(f.preferences,f.forks,WORKSPACE_SEED_CLEARANCE_CORRECTIONS,()=>{calls++;return {clearance:f.request};});
    assert.equal(result.value,undefined);assert.equal(result.evaluations,5);assert.equal(result.corrections,4);totalCorrections+=result.corrections;
  }
  assert.equal(calls,10);assert.equal(totalCorrections,8);
});
test('the existing native correction budget remains eight',()=>{
  const f=fixture();let calls=0;
  const result=evaluateWorkspaceClearance(f.preferences,f.forks,WORKSPACE_INITIAL_CLEARANCE_CORRECTIONS,()=>{calls++;return {clearance:f.request};});
  assert.equal(result.corrections,8);assert.equal(calls,9);
});
test('an untyped invalid budget cannot create an unbounded retry loop',()=>{
  const f=fixture();let calls=0;
  const result=evaluateWorkspaceClearance(f.preferences,f.forks,Infinity,()=>{calls++;return {clearance:f.request};});
  assert.equal(result.corrections,0);assert.equal(calls,1);
});
test('a correction below floating-point resolution stops instead of consuming retries',()=>{
  const f=fixture();let calls=0;
  const result=evaluateWorkspaceClearance(f.preferences,f.forks,WORKSPACE_SEED_CLEARANCE_CORRECTIONS,()=>{calls++;return {clearance:{...f.request,increase:Number.MIN_VALUE}};});
  assert.equal(calls,1);assert.equal(result.preferences,f.preferences);assert.equal(result.corrections,0);
});

for(const [side,expected]of[
  ['both',[-420,420]],['left',[-740,100]],['right',[-100,740]]
])test(`measured realized gap replaces a packed preference dead zone (${side})`,()=>{
  const f=fixture(),before=encode(f.preferences);
  const next=correctWorkspaceClearancePreference(f.preferences,f.forks,{...f.request,side,realizedGap:800});
  assert.deepEqual([next.get(7).get('a').x,next.get(7).get('b').x],expected);
  assert.equal(next.get(7).get('b').x-next.get(7).get('a').x,840);
  assert.equal(next.get(8),f.preferences.get(8));
  for(const [id,point]of next.get(7))assert.equal(point.y,f.preferences.get(7).get(id).y);
  assert.deepEqual(next.get(7).get('parent'),f.preferences.get(7).get('parent'));
  assert.deepEqual(next.get(7).get('deep'),f.preferences.get(7).get('deep'));
  assert.equal(encode(f.preferences),before);
});

test('a packed fork reaches its measured required room in one bounded full evaluation',()=>{
  const f=fixture('renamed/'),before=encode(f.preferences),gaps=[];
  const result=evaluateWorkspaceClearance(f.preferences,f.forks,WORKSPACE_INITIAL_CLEARANCE_CORRECTIONS,preferences=>{
    const points=preferences.get(7),preferred=points.get('renamed/b').x-points.get('renamed/a').x;
    // Earlier child ink already requires1000; the later locked fork needs50 more.
    const realized=Math.max(1000,preferred);gaps.push(realized);
    return realized>=1050 ? {value:'all constraints checked'}
      : {clearance:{...f.request,realizedGap:realized,increase:1050-realized}};
  });
  assert.deepEqual(gaps,[1000,1050]);assert.equal(result.corrections,1);assert.equal(result.evaluations,2);
  assert.equal(result.value,'all constraints checked');assert.equal(encode(f.preferences),before);
});

test('a measured request retains the previous correction when no packing changed the gap',()=>{
  const f=fixture(),legacy=correctWorkspaceClearancePreference(f.preferences,f.forks,f.request);
  const measured=correctWorkspaceClearancePreference(f.preferences,f.forks,{...f.request,realizedGap:200});
  assert.equal(encode(measured),encode(legacy));
});

for(const [name,value]of[['zero',0],['negative',-1],['infinite',Infinity],['not a number',NaN]])
  test(`refuses an invalid realized gap: ${name}`,()=>{
    const f=fixture(),before=encode(f.preferences);
    assert.equal(correctWorkspaceClearancePreference(f.preferences,f.forks,{...f.request,realizedGap:value}),undefined);
    assert.equal(encode(f.preferences),before);
  });

test('a request already exceeded by its preference cannot add arbitrary room',()=>{
  const f=fixture(),before=encode(f.preferences);
  assert.equal(correctWorkspaceClearancePreference(f.preferences,f.forks,{...f.request,realizedGap:100}),undefined);
  assert.equal(encode(f.preferences),before);
});

test('an overflowing realized target is rejected without changing preferences',()=>{
  const f=fixture(),before=encode(f.preferences);
  assert.equal(correctWorkspaceClearancePreference(f.preferences,f.forks,{...f.request,realizedGap:Number.MAX_VALUE,increase:Number.MAX_VALUE}),undefined);
  assert.equal(encode(f.preferences),before);
});

const copy = values => new Map([...values].map(([serial, points]) => [serial, new Map([...points].map(([id, p]) => [id, { ...p }]))]));
const canonical = value => JSON.stringify(value, (_, entry) => entry instanceof Map ? [...entry] : entry instanceof Set ? [...entry] : entry);
function referenceExample() {
  const topology = [
    { incarnation: 0, id: 'a', childIds: [], dependencies: [] },
    { incarnation: 1, id: 'b', childIds: [], dependencies: [] },
    { incarnation: 2, id: 'p', childIds: ['a', 'b'], dependencies: [0, 1] },
    { incarnation: 3, id: 'p', childIds: ['a', 'b'], dependencies: [0, 1, 2] },
  ];
  const preferences = new Map(topology.map(part => [part.incarnation, new Map([
    [part.id, { x: 0, y: 0 }], ...part.childIds.map((id, index) => [id, { x: index ? 500 : -500, y: 300 }]),
  ])]));
  const inputs = new Map(topology.map(part => [part.incarnation, { selected: [],
    preferred: [part.id, ...part.childIds].flatMap(id => [id, preferences.get(part.incarnation).get(id).x, preferences.get(part.incarnation).get(id).y]),
  }]));
  const reference = { topology, inputs, locked: new Set([3]) }, next = copy(preferences);
  next.get(3).get('a').x -= 50; next.get(3).get('b').x += 50;
  return { reference, preferences, next, control: { incarnation: 3, split: 1 } };
}
test('only fully locked child X changes retain the accepted composition', () => {
  const e = referenceExample(), before = canonical(e);
  assert.equal(preservesLockedWorkspaceGap(e.reference, e.next, e.control), true);
  assert.equal(canonical(e), before);
});
for (const [name, change] of [
  ['unlocked fork', e => e.reference.locked.clear()],
  ['unknown incarnation', e => { e.control.incarnation = 40; }],
  ['nonintegral split', e => { e.control.split = 0.5; }],
  ['zero split', e => { e.control.split = 0; }],
  ['past last split', e => { e.control.split = 2; }],
  ['root X', e => { e.next.get(3).get('p').x = 1; }],
  ['child Y', e => { e.next.get(3).get('a').y = 301; }],
  ['signed zero Y', e => { e.next.get(3).get('p').y = -0; }],
  ['earlier incarnation', e => { e.next.get(2).get('a').x = -550; }],
  ['child own preference', e => { e.next.get(0).get('a').x = 1; }],
  ['paired second fork', e => { e.next.get(2).get('a').x -= 50; e.next.get(2).get('b').x += 50; }],
  ['missing child point', e => { e.next.get(3).delete('a'); }],
  ['missing earlier input', e => { e.next.delete(2); }],
  ['selected contour', e => { e.reference.inputs.get(3).selected = ['p', 0, 0]; }],
  ['incomplete snapshot', e => { e.reference.inputs.get(3).preferred.pop(); }],
  ['different snapshot node', e => { e.reference.inputs.get(3).preferred[3] = 'different'; }],
  ['missing snapshot part', e => { e.reference.inputs.delete(0); }],
  ['nonpreceding dependency', e => { e.reference.topology[3].dependencies.push(4); }],
  ['self dependency', e => { e.reference.topology[3].dependencies.push(3); }],
]) test(`${name} falls through to the original evaluator`, () => {
  const e = referenceExample(); change(e);
  assert.equal(preservesLockedWorkspaceGap(e.reference, e.next, e.control), false);
});
for (const value of [NaN, Infinity, -Infinity]) {
  test(`nonfinite proposed X ${value} cannot be skipped`, () => {
    const e = referenceExample(); e.next.get(3).get('a').x = value;
    assert.equal(preservesLockedWorkspaceGap(e.reference, e.next, e.control), false);
  });
  test(`nonfinite accepted X ${value} cannot certify a skip`, () => {
    const e = referenceExample(); e.reference.inputs.get(3).preferred[4] = value;
    assert.equal(preservesLockedWorkspaceGap(e.reference, e.next, e.control), false);
  });
}
test('missing reference and unchanged inputs do not manufacture a direct-gap proof', () => {
  const e = referenceExample();
  assert.equal(preservesLockedWorkspaceGap(undefined, e.next, e.control), false);
  assert.equal(preservesLockedWorkspaceGap(e.reference, e.preferences, e.control), false);
});
test('mutation of a retained map is checked against copied consumed values', () => {
  const e = referenceExample();
  e.preferences.get(2).get('a').x -= 1;
  const next = copy(e.preferences); next.get(3).get('a').x -= 50;
  assert.equal(preservesLockedWorkspaceGap(e.reference, next, e.control), false);
});
test('an unconsumed descendant entry does not invent a dependency', () => {
  const e = referenceExample(); e.next.get(3).set('unused-descendant', { x: 123, y: 456 });
  assert.equal(preservesLockedWorkspaceGap(e.reference, e.next, e.control), true);
});

function compositionExample() {
  const atom = id => ({ id, label: 'N' });
  const before = { id: 'p', label: 'P', children: [atom('a'), atom('b')] };
  const after = structuredClone(before); after.label = 'P′';
  const steps = [before, after].map((canvas, index) => ({ replayCanvasData: canvas, replayVisibleNodeIds: ['p', 'a', 'b'],
    replayKind: 'micro', replayFrameIndex: index, operation: 'LexicalSelect', targetNodeId: 'unrelated' }));
  const references = new Map([before, after].map(canvas => [canvas, new Map([
    ['p', { x: 0, y: 0 }], ['a', { x: -500, y: 300 }], ['b', { x: 500, y: 300 }],
  ])]));
  const compose = prepareWorkspaceLifetimeContours(steps, undefined, undefined, undefined, undefined, 'ltr', references);
  const intrinsic = compose(), candidates = workspaceContourCandidates(intrinsic, references);
  const preferences = new Map([...candidates].map(([serial, options]) => [serial, options.at(-1).positions]));
  const render = points => compose(undefined, { inheritCurrentSlots: true, preferred: points });
  const accepted = render(preferences), early = accepted[0].nodes.get('p').incarnation, late = accepted[1].nodes.get('p').incarnation;
  const noOp = copy(preferences); noOp.get(late).get('a').x -= 50; noOp.get(late).get('b').x += 50;
  const changed = copy(preferences); changed.get(early).get('a').x -= 100; changed.get(early).get('b').x += 100;
  const failure = copy(preferences); failure.get(early).get('b').y += 100;
  return { compose, render, preferences, accepted, early, late, noOp, changed, failure };
}
test('the composer certifies only its own complete successful locked composition', () => {
  const e = compositionExample();
  assert.equal(e.compose.preservesLockedGap(e.accepted, e.noOp, { incarnation: e.late, split: 1 }), true);
  assert.equal(e.compose.preservesLockedGap([...e.accepted], e.noOp, { incarnation: e.late, split: 1 }), false);
  assert.equal(e.compose.preservesLockedGap(e.accepted, e.changed, { incarnation: e.early, split: 1 }), false);
  assert.equal(canonical(e.render(e.noOp)), canonical(e.accepted));
});
test('A → skipped no-op → C exactly matches A → composed no-op → C', () => {
  const skipped = compositionExample(), original = compositionExample();
  assert.equal(skipped.compose.preservesLockedGap(skipped.accepted, skipped.noOp, { incarnation: skipped.late, split: 1 }), true);
  original.render(original.noOp);
  const result = skipped.render(skipped.changed), expected = original.render(original.changed);
  assert.equal(canonical(result), canonical(expected));
  assert.notEqual(canonical(result), canonical(skipped.accepted));
});
test('skipping preserves the next failure and recovery after partial invalidation', () => {
  const skipped = compositionExample(), original = compositionExample();
  const error = action => { try { action(); assert.fail('expected composition failure'); } catch (failure) {
    assert.match(failure.message, /Inconsistent current reference ranks/); return [failure.name, failure.message];
  } };
  original.render(original.noOp);
  assert.deepEqual(error(() => skipped.render(skipped.failure)), error(() => original.render(original.failure)));
  // The no-op is proved against the accepted snapshot, not whichever partial
  // cache state the last failing composition left behind.
  assert.equal(skipped.compose.preservesLockedGap(skipped.accepted, skipped.noOp, { incarnation: skipped.late, split: 1 }), true);
  original.render(original.noOp);
  assert.equal(canonical(skipped.render(skipped.changed)), canonical(original.render(original.changed)));
});
test('a changed earlier incarnation cannot be ignored through a later locked fork', () => {
  const e = compositionExample(), paired = copy(e.noOp);
  paired.get(e.early).get('a').x -= 100; paired.get(e.early).get('b').x += 100;
  assert.equal(e.compose.preservesLockedGap(e.accepted, paired, { incarnation: e.late, split: 1 }), false);
  assert.notEqual(canonical(e.render(paired)), canonical(e.accepted));
});
test('selected-contour compositions cannot supply a locked preference certificate', () => {
  const e = compositionExample();
  const selected = new Map([[e.late, e.accepted[1].nodes.get('p').members]]);
  const frames = e.compose(selected, { inheritCurrentSlots: true, preferred: e.preferences });
  assert.equal(e.compose.preservesLockedGap(frames, e.noOp, { incarnation: e.late, split: 1 }), false);
});
test('composer certificates retain value snapshots when callers mutate preferred maps', () => {
  const e = compositionExample();
  e.preferences.get(e.early).get('a').x -= 1;
  const next = copy(e.preferences); next.get(e.late).get('a').x -= 50;
  assert.equal(e.compose.preservesLockedGap(e.accepted, next, { incarnation: e.late, split: 1 }), false);
});
