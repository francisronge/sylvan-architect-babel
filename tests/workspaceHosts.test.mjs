import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import * as d3 from 'd3';
import { applyVizIds, getNodeId } from '../replay/displayIdentity.ts';
import { reserveCompleteComponentLifetime } from '../replay/workspaceComponentLifetime.ts';
import fs from 'node:fs';
import { prepareReplay } from '../replay/prepareReplay.ts';
import { layoutSyntaxTree } from '../replay/treeLayout.ts';
import { buildStageCoordinateReservations } from '../replay/stageCoordinates.ts';
import { buildStageLayoutGroups, stageTreeLayoutSize } from '../replay/stageCamera.ts';
import { directionsFor } from './helpers/rtlMirror.mjs';
import { unchangedSourceRankOffsets, sourceSiblingTranslation } from '../replay/sourceSiblingTranslation.ts';

const leaf=id=>({id,label:id});
const branch=(id,children)=>({id,label:id,children});
function example({direction='ltr',oldBranch=false,wrongParent=false,sourceHost=false,unowned=false}={}) {
 const mover=()=>branch('mover',[leaf('word')]);
 const priorHost=oldBranch?branch('host',[leaf('oldHostChild')]):leaf('host');
 const first=branch('root',[wrongParent?branch('oldParent',[priorHost]):priorHost,mover()]);
 const after=()=>branch('root',[branch('host',[leaf('hostMember'),mover()]),leaf('lower')]);
 const canvases=[first,after(),branch('workspace',[after(),leaf('next')])],base=new Map();
 const scenes=canvases.map((canvas,index)=>{
  const root=d3.hierarchy(canvas);applyVizIds(root);
  const positions=new Map(root.descendants().map(node=>{
   const id=getNodeId(node);let x=id==='host'?(index?1000:500):id==='hostMember'?800:id==='mover'||id==='word'?(index?1200:2000):id==='lower'?2200:id==='next'?5000:1600;
   if(index===2)x+=40;
   return[id,{x:direction==='rtl'?6000-x:x,y:(node.depth-(index===2?1:0))*150}];
  }));base.set(canvas,positions);
  const nodes=new Map(root.descendants().filter(node=>getNodeId(node)!=='workspace').map(node=>{const p=positions.get(getNodeId(node));return[getNodeId(node),Object.assign(node,{x:direction==='rtl'?6000-p.x:p.x,y:p.y})];}));
  return{canvas,nodes,coordinates:positions,size:[6000,3000],step:index===1?{replayKind:'relation',replayRelationIdentity:unowned?undefined:{stageIndex:1,relationIndex:0},replayRelationLinks:[{authoredRelationKey:unowned?undefined:'1:0',renderFamily:'trajectory',priorSourceNodeId:sourceHost?'host':'mover',witnessNodeId:'lower',targetNodeId:'mover'}]}:{replayKind:'micro',operation:'LexicalSelect',targetNodeId:'next'}};
 });
 const render=(scene,positions)=>{const root=d3.hierarchy(scene.canvas);applyVizIds(root);return root.descendants().filter(node=>scene.nodes.has(getNodeId(node))).map(node=>{const p=positions.get(getNodeId(node));return Object.assign(node,{x:direction==='rtl'?6000-p.x:p.x,y:p.y});});};
 const result=reserveCompleteComponentLifetime(scenes,base,direction,2,'root',render, { throughRelations: true });
 return{old:base.get(first),before:result.get(first),after:result.get(canvases[1])};
}
for(const direction of ['ltr','rtl']) test(`${direction}: an atomic host keeps its own slot before the owning compound formation`,()=>{
 const {before,after}=example({direction});
 assert.deepEqual(before.get('host'),after.get('host'));
 assert.notDeepEqual(before.get('host'),after.get('hostMember'),'the new inner member does not supply the prior host slot');
});
for(const [name,options] of [['already branched host',{oldBranch:true}],['different parent',{wrongParent:true}],['unowned relation',{unowned:true}]]) test(`${name} cannot claim the atomic-host reservation`,()=>{
 const {old,before}=example(options);assert.deepEqual(before.get('host'),old.get('host'));
});
test('the actual moving source cannot also be the unchanged atomic host',()=>{
 const {before,after}=example({sourceHost:true});
 assert.notDeepEqual(before.get('host'),after.get('host'));
 assert.deepEqual(before.get('host'),after.get('lower'));
});

describe('Atomic states', () => {
  const atom=(id,extra={})=>({id,label:id,...extra});

  function example({direction='ltr',changedLabel=false,word=false,branched=false,mover=false}={}){
   const oldAtom=atom('head',{silent:true,...(word?{word:'pronounced'}:{})});
   const currentAtom=()=>atom('head',{...(changedLabel?{label:'different'}:{}),...(word?{word:'pronounced'}:{}),...(branched?{children:[atom('newChild')]}:{})});
   const prior=branch('root',[oldAtom,atom('peer')]);
   const current=()=>branch('root',[currentAtom(),atom('peer')]);
   const canvases=[prior,current(),branch('workspace',[current(),atom('selected')])],base=new Map();
   const scenes=canvases.map((canvas,index)=>{
    const root=d3.hierarchy(canvas);applyVizIds(root);
    const positions=new Map(root.descendants().map(n=>{
     const id=getNodeId(n),x=id==='head'?(index?1040:500):id==='peer'?4000:id==='selected'?8000:id==='newChild'?1040:2000;
     return[id,{x:direction==='rtl'?10000-x:x,y:id==='newChild'?400:id==='head'||id==='peer'?200:0}];
    }));base.set(canvas,positions);
    const nodes=new Map(root.descendants().filter(n=>getNodeId(n)!=='workspace').map(n=>{const p=positions.get(getNodeId(n));return[getNodeId(n),Object.assign(n,{x:direction==='rtl'?10000-p.x:p.x,y:p.y})];}));
    return{canvas,nodes,coordinates:positions,size:[10000,3000],step:index===1?{replayKind:'relation',replayRelationIdentity:{stageIndex:1,relationIndex:0},replayRelationLinks:mover?[{authoredRelationKey:'1:0',renderFamily:'trajectory',priorSourceNodeId:'head',witnessNodeId:'peer',targetNodeId:'head'}]:[]}:{replayKind:'micro',operation:'LexicalSelect',targetNodeId:'selected'}};
   });
   const render=(scene,positions)=>{const root=d3.hierarchy(scene.canvas);applyVizIds(root);return root.descendants().filter(n=>scene.nodes.has(getNodeId(n))).map(n=>{const p=positions.get(getNodeId(n));return Object.assign(n,{x:direction==='rtl'?10000-p.x:p.x,y:p.y});});};
   const authored=JSON.stringify(canvases);
   const result=reserveCompleteComponentLifetime(scenes,base,direction,2,'root',render,{throughRelations:true});
   assert.equal(JSON.stringify(canvases),authored);
   return{before:result.get(prior).get('head'),after:result.get(canvases[1]).get('head'),old:base.get(prior).get('head'),prior,current:canvases[1]};
  }
  for(const direction of ['ltr','rtl']){
   test(`${direction}: wordless atom keeps its pose across an unrelated silence-state change`,()=>{
    const result=example({direction});assert.deepEqual(result.before,result.after);
    assert.equal(result.prior.children[0].silent,true);assert.equal(result.current.children[0].silent,undefined);
   });
   for(const [name,extra]of [['changed label',{changedLabel:true}],['pronounced silence change',{word:true}],['new internal child',{branched:true}]])test(`${direction}: ${name} retains its distinct contour boundary`,()=>{
    const result=example({direction,...extra});assert.deepEqual(result.before,result.old);assert.notDeepEqual(result.before,result.after);
   });
   test(`${direction}: actual moving atom is not treated as stationary state change`,()=>{
    const result=example({direction,mover:true});assert.notDeepEqual(result.before,result.after);
   });
  }
});

describe('Recursive hosts', () => {
  const atom=(id,label=id)=>({id,label});

  const verb=(id,silent=false)=>({id,label:'V',word:silent?'t':'give',silent,children:[{id:id+'Word',label:silent?'t':'give',word:silent?'t':'give',silent}]});
  function example({direction='ltr',reverse=false,stale=false,oldBranch=false,wrongParent=false}={}) {
   const h1old=oldBranch?branch('h1',[atom('prior')]):atom('h1');
   const canvases=[
    branch('root',[wrongParent?branch('different',[h1old]):h1old,verb('v'),atom('h2')]),
    branch('root',[branch('h1',[atom('member1'),verb('v1')]),verb('v',true),atom('h2')]),
    branch('root',[branch('h1',[atom('member1'),verb('v1',true)]),verb('v',true),branch('h2',[atom('member2'),verb('v2')])]),
    branch('workspace',[branch('root',[branch('h1',[atom('member1'),verb('v1',true)]),verb('v',true),branch('h2',[atom('member2'),verb('v2')])]),atom('new')])
   ];
   const bases=[{h1:300,v:3000,vWord:3000,h2:4200},{member1:1000,v1:1800,v1Word:1800,v:3000,vWord:3000,h2:4200},{member1:1000,v1:1700,v1Word:1700,v:3000,vWord:3000,member2:3900,v2:4500,v2Word:4500},{member1:1200,v1:1900,v1Word:1900,v:3200,vWord:3200,member2:4100,v2:4700,v2Word:4700,new:6000}];
   const base=new Map();
   const render=(scene,positions)=>{
    const root=d3.hierarchy(scene.canvas);applyVizIds(root);
    root.each(n=>{const p=positions.get(getNodeId(n));n.x=direction==='rtl'?7000-p.x:p.x;n.y=p.y;});
    root.eachAfter(n=>{if(n.children?.length)n.x=(n.children[0].x+n.children.at(-1).x)/2;});
    const visible=root.descendants().filter(n=>getNodeId(n)!=='workspace');return reverse?visible.reverse():visible;
   };
   const scenes=canvases.map((canvas,i)=>{
    const tree=d3.hierarchy(canvas);applyVizIds(tree);const coordinates=new Map(tree.descendants().map(n=>{const id=getNodeId(n),x=bases[i][id]??200;return[id,{x:direction==='rtl'?7000-x:x,y:(n.depth-(i===3?1:0))*200}];}));base.set(canvas,coordinates);
    const step=i===1||i===2?{replayKind:'relation',replayRelationIdentity:{stageIndex:i,relationIndex:0},replayRelationLinks:[{authoredRelationKey:stale&&i===1?'0:0':`${i}:0`,renderFamily:'trajectory',priorSourceNodeId:i===1?'v':'v1',witnessNodeId:i===1?'v':'v1',targetNodeId:i===1?'v1':'v2'}]}:{replayKind:'micro',operation:'LexicalSelect',targetNodeId:'new'};
    const scene={canvas,size:[7000,3000],step,coordinates};scene.nodes=new Map(render(scene,coordinates).map(n=>[getNodeId(n),n]));return scene;
   });
   const before=JSON.stringify([...base].map(([c,p])=>[c,[...p]]));
   const result=reserveCompleteComponentLifetime(scenes,base,direction,3,'root',render,{throughRelations:true});
   assert.equal(JSON.stringify([...base].map(([c,p])=>[c,[...p]])),before);
   const points=scenes.map(s=>new Map(render(s,result.get(s.canvas)).map(n=>[getNodeId(n),{x:n.x,y:n.y}])));
   return{points,initial:scenes.map(s=>new Map(render(s,base.get(s.canvas)).map(n=>[getNodeId(n),{x:n.x,y:n.y}])))};
  }
  for(const direction of ['ltr','rtl']) test(`${direction}: an earlier atomic receiver follows its recursively restored landing's complete entry pose`,()=>{
   const {points,initial}=example({direction});
   assert.deepEqual(points[0].get('h1'),points[1].get('h1'));
   assert.notDeepEqual(points[0].get('h1'),initial[0].get('h1'));
   assert.deepEqual(points[3],initial[3],'completed geometry stays exact');
   assert.deepEqual(example({direction,reverse:true}).points,points,'iteration order does not choose the host slot');
  });
  for(const option of ['stale','oldBranch','wrongParent']) for(const direction of ['ltr','rtl']) test(`${direction}: ${option} cannot acquire a recursive atomic host pose`,()=>{
   const {points,initial}=example({direction,[option]:true});assert.deepEqual(points[0].get('h1'),initial[0].get('h1'));
  });
});

describe('Receiving hosts', () => {
  function example(direction, {silentChange=false, pronounced=false, wrongParent=false, stale=false, family='trajectory', changedChild=false, reordered=false, extra=false, missing=false, relabelled=false}={}) {
   const mover=()=>branch('mover',[leaf('word')]);
   const host=()=>branch('host',[leaf('featureA'),leaf('featureB')]);
   const old=host(); if(silentChange)old.silent=true;if(pronounced)old.word='aux';
   const first=branch('root',[wrongParent?branch('oldParent',[old]):old,mover()]);
   const after=()=>{
    const current=host();if(pronounced)current.word='aux';if(relabelled)current.label='different';
    if(changedChild)current.children[0].label='changed feature';
    if(reordered)current.children.reverse();if(missing)current.children.pop();
    current.children.unshift(mover());if(extra)current.children.push(leaf('unrelated'));
    return branch('root',[current,leaf('lower')]);
   };
   const canvases=[first,after(),after()],base=new Map();
   const scenes=canvases.map((canvas,index)=>{
    const root=d3.hierarchy(canvas);applyVizIds(root);
    const positions=new Map(root.descendants().map(node=>{
     const id=getNodeId(node),future=index>0;
     const x=id==='host'?3000:id==='featureA'?2800:id==='featureB'?3200:id==='mover'||id==='word'?(future?2500:500):id==='lower'?600:1800;
     const y=id==='host'?(future?800:150):id.startsWith('feature')?(future?1000:300):id==='mover'?(future?1000:150):id==='word'?(future?1400:300):id==='lower'?300:0;
     return[id,{x:direction==='rtl'?6000-x:x,y}];
    }));base.set(canvas,positions);
    const nodes=new Map(root.descendants().map(node=>{const p=positions.get(getNodeId(node));return[getNodeId(node),Object.assign(node,{x:direction==='rtl'?6000-p.x:p.x,y:p.y})];}));
    const step=index===1?{replayKind:'relation',replayRelationIdentity:{stageIndex:1,relationIndex:0},replayRelationLinks:[{authoredRelationKey:stale?'0:0':'1:0',renderFamily:family,priorSourceNodeId:'mover',witnessNodeId:'lower',targetNodeId:'mover'}]}:{replayKind:'relation'};
    return{canvas,nodes,coordinates:positions,size:[6000,2000],step};
   });
   const cache=new Map(),saved=[];
   const render=(scene,positions)=>{let plans=cache.get(scene);if(!plans)cache.set(scene,plans=new Map());if(plans.has(positions))return plans.get(positions);const root=d3.hierarchy(scene.canvas);applyVizIds(root);const nodes=root.descendants().map(node=>{const p=positions.get(getNodeId(node));return Object.assign(node,{x:direction==='rtl'?6000-p.x:p.x,y:p.y});});plans.set(positions,nodes);saved.push([nodes,nodes.map(n=>[getNodeId(n),n.x,n.y])]);return nodes;};
   const authored=JSON.stringify(canvases),initial=JSON.stringify([...base].map(([c,p])=>[c,[...p]]));
   const result=reserveCompleteComponentLifetime(scenes,base,direction,2,'root',render,{throughRelations:true});
   assert.equal(JSON.stringify(canvases),authored);assert.equal(JSON.stringify([...base].map(([c,p])=>[c,[...p]])),initial);
   for(const [nodes,points]of saved)assert.deepEqual(nodes.map(n=>[getNodeId(n),n.x,n.y]),points);
   for(const canvas of canvases.slice(1))assert.deepEqual([...result.get(canvas)],[...base.get(canvas)]);
   return {before:result.get(first),after:result.get(canvases[1]),first};
  }
  for(const direction of ['ltr','rtl']) {
   for(const silentChange of [false,true])test(`${direction}: a receiver keeps its retained feature branches before the actual landing${silentChange?' changes wordless silence':''}`,()=>{
    const{before,after,first}=example(direction,{silentChange});
    for(const id of ['host','featureA','featureB'])assert.deepEqual(before.get(id),after.get(id));
    assert.deepEqual(first.children[0].children.map(n=>n.id),['featureA','featureB']);
    assert.equal(first.children[0].silent,silentChange?true:undefined);
   });
   for(const[name,options]of [['different ownership',{wrongParent:true}],['stale relation',{stale:true}],['nonmovement relation',{family:'association'}],['changed retained material',{changedChild:true}],['reordered retained children',{reordered:true}],['unrelated extra branch',{extra:true}],['removed retained child',{missing:true}],['relabelled receiver',{relabelled:true}],['changed pronunciation of a word-bearing receiver',{silentChange:true,pronounced:true}]])test(`${direction}: ${name} cannot reserve an additive receiving host`,()=>{
    const{before}=example(direction,options);assert.equal(before.get('host').y,150);
   });
  }
});

describe('Workspace movement ownership', () => {
  const leaf=id=>({id,label:id});
  const branch=(id,children)=>({id,label:id,children});
  const mover=()=>branch('mover',[leaf('word')]);
  function example({ambiguous=false,differentParent=false,existingWrapper=false,unrelatedWrapper=false}={}){
   const host=()=>branch('host',[leaf('hostWord')]);
   const oldHost=existingWrapper?branch('wrapper',[host()]):host();
   const before=branch('root',[branch('core',[...(differentParent?[]:[oldHost]),...(ambiguous?[leaf('secondHost')]:[]),mover()])]);
   if(differentParent)before.children.push(branch('oldHostParent',[host()]));
   if(unrelatedWrapper)before.children.push(branch('peer',[leaf('peerWord')]));
   const after=()=>branch('root',[branch('core',[branch('wrapper',[host(),...(ambiguous?[leaf('secondHost')]:[]),mover()]),{...leaf('lower'),silent:true}]),...(unrelatedWrapper?[branch('unrelated',[branch('peer',[leaf('peerWord')])])]:[])]);
   const first=after(),final=after(),canvases=[before,first,branch('workspace',[final,leaf('next')])];
   const base=new Map();
   const scenes=canvases.map((canvas,index)=>{
    const root=d3.hierarchy(canvas);applyVizIds(root);
    const offset=index===2?1:0;
    const reservation=new Map(root.descendants().map(node=>{const id=getNodeId(node);const x=id==='lower'?2200:id==='mover'||id==='word'?(index?1200:2000):id==='wrapper'?1000:id.startsWith('host')?(index?800:500):id==='secondHost'?650:id.startsWith('peer')?4500:id==='next'?7000:1800;return[id,{x:x+(index===2?40:0),y:(node.depth-offset)*150}];}));
    base.set(canvas,reservation);
    const nodes=new Map(root.descendants().filter(n=>getNodeId(n)!=='workspace').map(n=>[getNodeId(n),Object.assign(n,reservation.get(getNodeId(n)))]));
    const step=index===1?{replayKind:'relation',replayRelationIdentity:{stageIndex:1,relationIndex:0},replayRelationLinks:[{authoredRelationKey:'1:0',renderFamily:'trajectory',priorSourceNodeId:'mover',witnessNodeId:'lower',targetNodeId:'mover'}]}:{replayKind:'micro',operation:index===2?'LexicalSelect':'ExternalMerge',targetNodeId:index===2?'next':'root'};
    return{canvas,nodes,coordinates:reservation,size:[8000,4000],step};
   });
   const render=(scene,positions)=>{const root=d3.hierarchy(scene.canvas);applyVizIds(root);return root.descendants().filter(n=>scene.nodes.has(getNodeId(n))).map(n=>Object.assign(n,positions.get(getNodeId(n))));};
   const saved=JSON.stringify([...base].map(([canvas,p])=>[canvas,[...p]]));
   const result=reserveCompleteComponentLifetime(scenes,base,'ltr',2,'root',render, { throughRelations: true });
   assert.equal(JSON.stringify([...base].map(([canvas,p])=>[canvas,[...p]])),saved,'authored shape and base coordinates are immutable');
   return {before:result.get(before),after:result.get(first),old:base.get(before)};
  }

  test('the full prior mover follows its lower occurrence, not the reused landing IDs',()=>{
   const {before,after}=example();
   assert.equal(before.get('mover').x,after.get('lower').x);
   assert.equal(before.get('word').x,after.get('lower').x);
   assert.notEqual(before.get('word').x,after.get('word').x,'the word does not arrive before its movement');
  });
  test('the exact preceding host occupies its new compound wrapper slot until the owning movement',()=>{
   const {before,after}=example();
   assert.deepEqual(before.get('host'),after.get('wrapper'));
   assert.equal(before.get('hostWord').x,before.get('host').x);
   assert.equal(before.get('hostWord').y-before.get('host').y,150);
   assert.notDeepEqual(before.get('host'),after.get('host'),'the inner future host coordinate is not borrowed early');
  });
  test('two prior hosts cannot both claim one new wrapper slot',()=>{
   const {before,old}=example({ambiguous:true});
   assert.equal(before.get('host').x,old.get('host').x);
   assert.equal(before.get('secondHost').x,old.get('secondHost').x);
  });
  test('a host from a different prior parent cannot claim the wrapper slot',()=>{
   const {before,after}=example({differentParent:true});
   assert.notDeepEqual(before.get('host'),after.get('wrapper'));
  });
  test('an unrelated new wrapper cannot relocate its prior branch through this movement',()=>{
   const {before,old}=example({unrelatedWrapper:true});
   assert.deepEqual(before.get('peer'),old.get('peer'));
  });
  test('an already present wrapper does not collapse its host to the wrapper root',()=>{
   const {before,after}=example({existingWrapper:true});
   assert.notDeepEqual(before.get('host'),after.get('wrapper'));
   assert.equal(before.get('hostWord').y-before.get('host').y,150);
  });

  for (const staleIdentity of [false, true]) test(`a structural merge ignores ${staleIdentity ? 'a stale relation identity' : 'an unowned trajectory without identity'}`, () => {
   const a=()=>branch('staticA',[leaf('wordA')]),b=()=>branch('staticB',[leaf('wordB')]);
   const before=branch('workspace',[a(),b()]);
   const merged=()=>branch('merged',[a(),b()]);
   const canvases=[before,merged(),branch('workspace',[merged(),leaf('next')])];
   const base=new Map();
   const scenes=canvases.map((canvas,index)=>{
    const root=d3.hierarchy(canvas);applyVizIds(root);
    const positions=new Map(root.descendants().map(node=>{
     const id=getNodeId(node);
     const isA=id==='staticA'||id==='wordA';
     const x=id==='next'?7000:id==='merged'?2000:isA?(index?1000:300):3000;
     const y=id.startsWith('word')?450:id==='merged'?150:300;
     return[id,{x,y}];
    }));
    base.set(canvas,positions);
    const nodes=new Map(root.descendants().filter(node=>getNodeId(node)!=='workspace').map(node=>[getNodeId(node),Object.assign(node,positions.get(getNodeId(node)))]));
    const step={replayKind:'micro',operation:index===1?'ExternalMerge':'LexicalSelect',targetNodeId:index===1?'merged':'next',
     ...(index===1?{replayRelationIdentity:staleIdentity?{stageIndex:1,relationIndex:0}:undefined,replayRelationLinks:[{
      authoredRelationKey:staleIdentity?'1:0':undefined,renderFamily:'trajectory',priorSourceNodeId:'staticA',witnessNodeId:'staticA',targetNodeId:'staticB'
     }]}:{})};
    return{canvas,nodes,coordinates:positions,size:[8000,4000],step};
   });
   const render=(scene,positions)=>{
    const root=d3.hierarchy(scene.canvas);applyVizIds(root);
    return root.descendants().filter(node=>scene.nodes.has(getNodeId(node))).map(node=>Object.assign(node,positions.get(getNodeId(node))));
   };
   const result=reserveCompleteComponentLifetime(scenes,base,'ltr',2,'merged',render, { throughRelations: true });
   for(const id of ['staticA','wordA','staticB','wordB']) assert.deepEqual(result.get(before).get(id),result.get(canvases[1]).get(id),`${id} is ordinary merge material, not an owned mover`);
  });
});

const records = JSON.parse(fs.readFileSync(new URL(
  '../fixtures/replay-regressions/workspace-source-continuity.json', import.meta.url))).cases;
const setups = new Map();
function setup(key, width, height, direction) {
  const cacheKey = JSON.stringify([key, width, height, direction]);
  if (setups.has(cacheKey)) return setups.get(cacheKey);
  const record = records.find(record => record.key === key), original = JSON.stringify(record);
  assert(record, key);
  const replay = prepareReplay({ ...record, includePlayback: true }), steps = replay.playbackSteps;
  const groups = buildStageLayoutGroups(steps, replay.replayDerivationFrames);
  const sizeFor = stage => stageTreeLayoutSize(steps, stage, width, height, groups);
  const frames = new Map();
  const frame = number => {
    if (frames.has(number)) return frames.get(number);
    const step = steps[number - 1], size = sizeFor(step.replayFrameIndex);
    const root = d3.hierarchy(step.replayCanvasData); applyVizIds(root);
    const visible = new Set(step.replayVisibleNodeIds);
    const reservation = buildStageCoordinateReservations(steps, step.replayFrameIndex,
      size, sizeFor, direction).get(step.replayCanvasData);
    const tree = layoutSyntaxTree(root, size, direction, reservation, visible);
    const nodes = new Map(tree.descendants().filter(node => visible.has(getNodeId(node)))
      .map(node => [getNodeId(node), node]));
    const result = { number, step, nodes };
    frames.set(number, result);
    return result;
  };
  const result = { steps, frame, immutable: () => assert.equal(JSON.stringify(record), original) };
  setups.set(cacheKey, result);
  return result;
}

function assertPoint(actual, expected, message) {
  assert(actual && expected, `${message}: both occurrences exist`);
  assert(Math.abs(actual.x - expected.x) < 1e-7 && Math.abs(actual.y - expected.y) < 1e-7,
    `${message}: expected (${expected.x}, ${expected.y}), received (${actual.x}, ${actual.y})`);
}
const syntaxParent = (node, nodes) => node.ancestors().slice(1).find(parent =>
  nodes.has(getNodeId(parent)) && !parent.data.replayLayoutOnly && parent.data.replayOrigin?.kind !== 'workspace');
const topology = (node, nodes) => JSON.stringify([
  node.ancestors().slice(1).filter(parent => nodes.has(getNodeId(parent))
    && !parent.data.replayLayoutOnly && parent.data.replayOrigin?.kind !== 'workspace').map(getNodeId),
  (node.children ?? []).filter(child => nodes.has(getNodeId(child))).map(getNodeId)
]);

// Right to left this runs only for a record whose layout is not the reflection of
// its left-to-right layout (tests/helpers/rtlMirror.mjs).
const runs = (key, direction) => directionsFor(`replay-regressions/workspace-source-continuity.json#/cases/${
  records.findIndex(record => record.key === key)}`).includes(direction);
for (const direction of ['ltr', 'rtl']) {
  const context = `${direction}`;
  if (runs('fresh/german-embedded/0', direction)) test(`${context}: selecting finite I leaves all existing German objects stationary`, () => {
    const { frame, immutable } = setup('fresh/german-embedded/0', 1600, 1100, direction);
    const before = frame(25), after = frame(26);
    assert.equal(before.step.replayKind, 'macro');
    assert.equal(after.step.operation, 'LexicalSelect');
    assert.equal(after.step.targetNodeId, 'embeddedI');
    assert(!before.nodes.has('embeddedI'));
    assert(after.nodes.has('embeddedI'));
    let checked = 0;
    for (const [id, node] of before.nodes) {
      const next = after.nodes.get(id);
      if (!next) continue;
      assertPoint(next, node, `${id} at 25→26`);
      checked++;
    }
    assert(checked >= 30, 'the complete existing forest is checked');
    immutable();
  });

  if (runs('fresh/german-embedded/0', direction)) test(`${context}: waiting German heads and words retain their first slots through attachment`, () => {
    const { steps, frame, immutable } = setup('fresh/german-embedded/0', 1600, 1100, direction);
    for (const id of ['glaubeV', 'dassC']) {
      const first = steps.findIndex(step => step.replayVisibleNodeIds.includes(id)) + 1;
      const attachment = steps.findIndex((_, index) => index + 1 >= first
        && syntaxParent(frame(index + 1).nodes.get(id), frame(index + 1).nodes)) + 1;
      assert(first > 0 && attachment > first);
      assert.equal(attachment, id === 'dassC' ? 34 : 37, 'first attachment remains the authored merge');
      for (const member of [id, `${id}::__leaf`]) {
        const appearance = steps.findIndex(step => step.replayVisibleNodeIds.includes(member)) + 1;
        const initial = frame(appearance).nodes.get(member);
        for (let number = appearance; number <= attachment; number++) {
          const current = frame(number);
          assertPoint(current.nodes.get(member), initial, `${member} at frame ${number}`);
          if (number < attachment && current.nodes.has(id)) {
            assert.equal(syntaxParent(current.nodes.get(id), current.nodes), undefined,
              'a reserved future parent stays invisible');
          }
        }
      }
      assertPoint(frame(first).nodes.get(id), frame(attachment).nodes.get(id), 'reverse inspection is identical');
    }
    immutable();
  });

  if (runs('fresh/german-embedded/0', direction)) test(`${context}: the full auxiliary source survives selection, then moves at its relation`, () => {
    const { frame, immutable } = setup('fresh/german-embedded/0', 1600, 1100, direction);
    // One step selects the word with its category.
    const selected = frame(20), prior = frame(31), movement = frame(32);
    assert.equal(selected.step.operation, 'LexicalSelect');
    assert.equal(selected.step.targetNodeId, 'wirdV');
    assert(selected.nodes.has('wirdV::__leaf'));
    assert(selected.nodes.has('wirdV'));
    const sourceWord = selected.nodes.get('wirdV::__leaf');
    for (let number = 20; number <= 31; number++) {
      const current = frame(number);
      assertPoint(current.nodes.get('wirdV::__leaf'), sourceWord, `source word at frame ${number}`);
      assert.equal(current.nodes.get('wirdV::__leaf').data.word, 'wird');
      assert(!current.nodes.has('wirdTrace'), 'the lower occurrence waits for movement');
      assert(!current.step.replayRelationLinks.some(link => link.priorSourceNodeId === 'wirdV'));
      assertPoint(current.nodes.get('wirdV'), selected.nodes.get('wirdV'),
        `source head at frame ${number}`);
    }
    assert.equal(movement.step.replayKind, 'relation');
    assert.equal(getNodeId(syntaxParent(prior.nodes.get('wirdV'), prior.nodes)), 'embeddedVbar');
    assert.equal(getNodeId(syntaxParent(movement.nodes.get('wirdV'), movement.nodes)), 'embeddedI');
    assert(movement.nodes.has('wirdTrace'));
    assert.equal(getNodeId(syntaxParent(movement.nodes.get('wirdTrace'), movement.nodes)), 'embeddedVbar');
    assert(movement.step.replayRelationLinks.some(link => link.priorSourceNodeId === 'wirdV'
      && link.witnessNodeId === 'wirdTrace' && link.targetNodeId === 'wirdV'
      && link.renderFamily === 'trajectory'));
    const a = prior.nodes.get('wirdV'), b = movement.nodes.get('wirdV');
    assert(Math.hypot(a.x - b.x, a.y - b.y) > 1, 'the actual movement is not frozen');
    assert.equal(movement.nodes.get('wirdV::__leaf').data.word, 'wird');
    immutable();
  });

  for (const [key, boundaries] of [
    ['archive/english-negation-xbar-sol/0', [[24, 25], [35, 36]]],
    ['holdout/swahili-passive/0', [[36, 37]]]
  ]) if (runs(key, direction)) test(`${context}: ${key} keeps previously stationary components at later construction boundaries`, () => {
    const { frame, immutable } = setup(key, 1600, 1100, direction);
    for (const [first, second] of boundaries) {
      const before = frame(first), after = frame(second);
      assert.equal(after.step.replayKind, 'micro');
      let checked = 0;
      for (const [id, previous] of before.nodes) {
        const current = after.nodes.get(id);
        if (!current || topology(previous, before.nodes) !== topology(current, after.nodes)) continue;
        assertPoint(current, previous, `${id} at ${first}→${second}`);
        checked++;
      }
      assert(checked >= 20, 'the unchanged component includes its internal nodes and words');
    }
    immutable();
  });
}

describe('Source sibling placement', () => {
  function branch({ word = 'auxiliary', label = 'V', silent = false, extra = false } = {}) {
    return { id: 'source', label, silent, children: [
      { id: 'word', label: word, word }, ...(extra ? [{ id: 'future', label: 'T' }] : [])
    ] };
  }
  function nodes(data, gap, x = 0) {
    const root = d3.hierarchy(data); applyVizIds(root);
    return new Map(root.descendants().map(node => [getNodeId(node), Object.assign(node, { x, y: 100 + node.depth * gap })]));
  }
  for (const x of [0, 2000]) test(`${x}: an unchanged complete source keeps the landing's internal ranks at its current root slot`, () => {
    const current = nodes(branch(), 214.2857142857143, x), future = nodes(branch(), 214.6666666666667, x + 1000);
    const points = new Map([...future].map(([id, node]) => [id, { x: node.x, y: node.y }]));
    const before = JSON.stringify([...current].map(([id, node]) => [id, node.x, node.y]));
    const offsets = unchangedSourceRankOffsets(current.get('source'), current, future, points);
    assert.equal(offsets.get('source'), 0);
    assert.equal(offsets.get('word'), future.get('word').y - future.get('source').y);
    assert.notEqual(offsets.get('word'), current.get('word').y - current.get('source').y);
    assert.equal(JSON.stringify([...current].map(([id, node]) => [id, node.x, node.y])), before);
  });
  for (const [name, change] of [['different pronunciation', { word: 'changed' }], ['different category', { label: 'T' }],
    ['different silence', { silent: true }], ['unbuilt child', { extra: true }]]) test(`${name} cannot provide current source ranks`, () => {
    const current = nodes(branch(), 214), future = nodes(branch(change), 230);
    assert.equal(unchangedSourceRankOffsets(current.get('source'), current, future, future), undefined);
  });
  test('a missing member reservation cannot partially change a source grid', () => {
    const current = nodes(branch(), 214), future = nodes(branch(), 230), points = new Map(future);
    points.delete('word');
    assert.equal(unchangedSourceRankOffsets(current.get('source'), current, future, points), undefined);
  });
  test('a disconnected hidden wrapper cannot qualify as the same current branch', () => {
    const current = nodes(branch(), 214), future = nodes({ id: 'source', label: 'V', children: [
      { id: 'hidden', label: 'T', children: [{ id: 'word', label: 'auxiliary', word: 'auxiliary' }] }
    ] }, 230);
    future.delete('hidden');
    assert.equal(unchangedSourceRankOffsets(current.get('source'), current, future, future), undefined);
  });

  describe('Sibling translation', () => {
    const branch = (id, children = []) => ({ id, label: id, ...(children.length ? { children } : {}) });
    const snapshot = root => root.descendants().map(node => [getNodeId(node), node.x, node.y,
      node.children?.map(getNodeId)]);

    function scenario({ side = 'right', mirror = false } = {}) {
      const source = branch('source', [branch('source-head', [branch('source-word')])]);
      const sister = branch('sister', [branch('inner'), branch('edge')]);
      const root = d3.hierarchy(branch('parent', side === 'right' ? [sister, source] : [source, sister]));
      applyVizIds(root);
      const reflect = x => mirror ? 1000 - x : x;
      const orient = x => reflect(side === 'right' ? x : 300 - x);
      const initial = {
        parent: [100, 0], sister: [60, 80], inner: [20, 140], edge: [120, 140],
        source: [180, 80], 'source-head': [195, 140], 'source-word': [195, 210]
      };
      const current = new Map(root.descendants().map(node => {
        const [x, y] = initial[getNodeId(node)];
        node.x = orient(x); node.y = y;
        return [getNodeId(node), node];
      }));
      const reserved = new Map(Object.entries({
        parent: [125, 100], sister: [90, 180], inner: [-50, 240], edge: [180, 260],
        source: [800, 50], 'source-head': [800, 70], 'source-word': [800, 90]
      }).map(([id, [x, y]]) => [id, { x: orient(x), y }]));
      const relocated = new Set(['source', 'source-head', 'source-word']);
      return { root, source: current.get('source'), sister: current.get('sister'), current, reserved, relocated };
    }

    for (const side of ['left', 'right']) for (const mirror of [false, true]) {
      test(`${side} source, ${mirror ? 'mirrored' : 'ordinary'} coordinates: retain the sister contour gap and source shape`, () => {
        const { root, source, sister, current, reserved, relocated } = scenario({ side, mirror });
        const originalTree = snapshot(root), originalReservations = structuredClone(reserved);
        const originalRelocated = [...relocated], originalCurrent = [...current];
        const translation = sourceSiblingTranslation(source, root, current, reserved, relocated);
        const sign = (side === 'right' ? 1 : -1) * (mirror ? -1 : 1);
        assert.deepEqual(translation, { x: 60 * sign, y: 100 });

        const moved = source.descendants().map(node => ({ id: getNodeId(node),
          x: node.x + translation.x, y: node.y + translation.y }));
        const facingEdge = source.x > sister.x ? Math.max : Math.min;
        const oldEdge = facingEdge(...sister.descendants().map(node => node.x));
        const newEdge = facingEdge(...sister.descendants().map(node => reserved.get(getNodeId(node)).x));
        assert.equal(moved[0].x - newEdge, source.x - oldEdge,
          'changing the sister width cannot consume the source clearance');
        assert.equal(moved[0].y - reserved.get('sister').y, source.y - sister.y,
          'current sisters retain their relative rank');
        for (const [index, node] of source.descendants().entries()) {
          assert.equal(moved[index].x - moved[0].x, node.x - source.x);
          assert.equal(moved[index].y - moved[0].y, node.y - source.y);
        }
        assert.notEqual(moved.at(-1).y - moved[0].y,
          reserved.get('source-word').y - reserved.get('source').y,
          'the compact future source does not replace the current branch lengths');
        assert.deepEqual(snapshot(root), originalTree);
        assert.deepEqual(reserved, originalReservations);
        assert.deepEqual([...relocated], originalRelocated);
        assert.deepEqual([...current], originalCurrent);
      });
    }

    test('a future descendant outside the current visible map supplies no contour', () => {
      const fixture = scenario();
      const { root, source, current, reserved, relocated } = fixture;
      current.delete('edge');
      reserved.set('edge', { x: 9000, y: 260 });
      assert.deepEqual(sourceSiblingTranslation(source, root, current, reserved, relocated), { x: 30, y: 100 });
    });

    test('a current descendant without a reserved point supplies no contour', () => {
      const { root, source, current, reserved, relocated } = scenario();
      reserved.delete('edge');
      assert.deepEqual(sourceSiblingTranslation(source, root, current, reserved, relocated), { x: 30, y: 100 });
    });

    for (const mirror of [false, true]) test(`a detached visible island cannot supply the sister contour, mirrored=${mirror}`, () => {
      const root = d3.hierarchy(branch('parent', [
        branch('sister', [branch('unbuilt', [branch('loose')])]), branch('source')
      ]));
      applyVizIds(root);
      const reflect = x => mirror ? 1000 - x : x;
      const points = { parent: [150, 0], sister: [0, 80], source: [300, 80], unbuilt: [50, 160], loose: [100, 240] };
      const current = new Map(root.descendants().map(node => {
        const [x, y] = points[getNodeId(node)]; node.x = reflect(x); node.y = y;
        return [getNodeId(node), node];
      }));
      current.delete('unbuilt');
      const reserved = new Map([...current].map(([id, node]) => [id, { x: node.x, y: node.y }]));
      reserved.set('loose', { x: reflect(900), y: 240 });
      assert.deepEqual(sourceSiblingTranslation(current.get('source'), root, current,
        reserved, new Set(['source'])), { x: 0, y: 0 },
      'an unavailable parent separates the loose node from the connected sister');
    });

    test('a relocated descendant cannot supply a stationary sister contour', () => {
      const { root, source, current, reserved, relocated } = scenario();
      relocated.add('edge');
      reserved.set('edge', { x: 9000, y: 260 });
      assert.deepEqual(sourceSiblingTranslation(source, root, current, reserved, relocated), { x: 30, y: 100 });
    });

    for (const [name, change] of [
      ['invisible sister', ({ current }) => current.delete('sister')],
      ['relocated sister', ({ relocated }) => relocated.add('sister')],
      ['unreserved sister', ({ reserved }) => reserved.delete('sister')],
      ['vertically aligned sister', ({ sister, source }) => { sister.x = source.x; }],
      ['no sister', ({ root, source }) => { root.children = [source]; }]
    ]) test(`${name} cannot anchor the source`, () => {
      const fixture = scenario(); change(fixture);
      const { root, source, current, reserved, relocated } = fixture;
      assert.equal(sourceSiblingTranslation(source, root, current, reserved, relocated), undefined);
    });

    for (const mirror of [false, true]) for (const conflict of ['none', 'horizontal', 'vertical']) {
      test(`n-ary fork, ${mirror ? 'mirrored' : 'ordinary'} coordinates, ${conflict} conflict`, () => {
        const root = d3.hierarchy(branch('parent', [branch('left'), branch('source'), branch('right')]));
        applyVizIds(root);
        const reflect = x => mirror ? 1000 - x : x;
        const current = new Map(root.descendants().map((node, index) => {
          node.x = reflect(index * 100); node.y = index ? 80 : 0;
          return [getNodeId(node), node];
        }));
        const reserved = new Map([...current].map(([id, node]) => [id,
          { x: node.x + (mirror ? -40 : 40), y: node.y + 70 }]));
        if (conflict === 'horizontal') reserved.get('right').x += 20;
        if (conflict === 'vertical') reserved.get('right').y += 20;
        const before = snapshot(root), points = structuredClone(reserved);
        const translation = sourceSiblingTranslation(current.get('source'), root, current,
          reserved, new Set(['source']));
        assert.deepEqual(translation, conflict === 'none' ? { x: mirror ? -40 : 40, y: 70 } : undefined,
          'all current sister clearances must admit the same rigid translation');
        root.children.reverse();
        assert.deepEqual(sourceSiblingTranslation(current.get('source'), root, current,
          reserved, new Set(['source'])), translation, 'child iteration order does not resolve a conflict');
        root.children.reverse();
        assert.deepEqual(snapshot(root), before);
        assert.deepEqual(reserved, points);
      });
    }
  });
});
