import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  prepareWorkspaceLifetimeContours,
  WorkspaceContourClearanceError
} from '../replay/workspaceLifetimeContours.ts';
import { rigidPoseGraph } from '../replay/workspacePoseGraph.ts';
import * as d3 from 'd3';
import { separateWorkspaceContours } from '../replay/workspaceContourClearance.ts';
import { applyVizIds, getNodeId } from '../replay/displayIdentity.ts';
import { plaqueTreeObstacles } from '../replay/relations/plaquePlacement.ts';
import { cubicIntersectsRect } from '../replay/relations/curveClearance.ts';
import {
  pairedWorkspaceClearance,
  workspaceClearanceObstructions,
  WORKSPACE_PAIRED_EVALUATION_LIMIT
} from '../replay/workspacePairedClearance.ts';
import {
  currentForkBranchesClear,
  currentForkBranchCollision,
  forkWideningCannotClear
} from '../replay/workspaceForkClearance.ts';
import { layoutSyntaxTree } from '../replay/treeLayout.ts';
import { TREE_ROW_HEIGHT } from '../replay/treeSpacing.ts';
import { categoryTextLayout } from '../replay/categoryTextLayout.ts';
import {
  layoutCanopyVisualFrame,
  layoutVisualFrames,
  prepareVisualRecord,
  TEXT_METRICS,
  VIEWPORTS
} from './helpers/visualFrames.mjs';
import { checkBranchGeometry } from './helpers/visualRules.mjs';

function fixture(prefix='', changedChildren=false) {
 const id=x=>prefix+x, atom=(x,label=x)=>({id:id(x),label}), fork=(x,...children)=>({id:id(x),label:'P',children});
 const a=fork('p',fork('left',atom('w')),atom('right'));
 const b=structuredClone(a);b.children[0].label='expanded';
 if(changedChildren)b.children.splice(1,0,atom('new'));
 const ids=n=>[n.id,...(n.children??[]).flatMap(ids)];
 const steps=[a,b].map(canvas=>({replayCanvasData:canvas,replayVisibleNodeIds:ids(canvas),replayKind:'relation',operation:'material',replayFrameIndex:0}));
 const labels=new Map(steps.map((s,index)=>[s.replayCanvasData,new Map([[id('left'),[{kind:'category',width:index?1000:80}]]]) ]));
 const compose=prepareWorkspaceLifetimeContours(steps,undefined,undefined,labels,run=>({x:-run.width/2,y:-40,width:run.width,height:55}));
 const frames=compose(),preferred=new Map();
 for(const frame of frames)for(const part of frame.nodes.values())preferred.set(part.incarnation,new Map([...part.members].map(([id,p])=>[id,{...p}])));
 for(const frame of frames){const points=preferred.get(frame.nodes.get(id('p')).incarnation);points.set(id('left'),{x:-180,y:400});points.set(id('right'),{x:180,y:400});if(changedChildren&&points.has(id('new')))points.set(id('new'),{x:0,y:400});}
 return {id,steps,compose,frames,preferred};
}
for(const prefix of ['', 'renamed/'])test(`later clearance is requested from the earlier free fork (${prefix})`,()=>{
 const f=fixture(prefix),before=JSON.stringify(f.steps);let failure;
 try{f.compose(undefined,{inheritCurrentSlots:true,preferred:f.preferred});}catch(error){failure=error;}
 assert.ok(failure instanceof WorkspaceContourClearanceError,String(failure));
 const request=failure.preference,first=f.frames[0].nodes.get(f.id('p'));
 assert.equal(request.incarnation,first.incarnation);assert.equal(request.split,1);assert.equal(request.side,'both');assert.ok(request.increase>0);
 const next=new Map(f.preferred),points=new Map([...next.get(request.incarnation)].map(([id,p])=>[id,{...p}]));
 first.children.forEach((child,index)=>points.get(child.id).x+=index<request.split?-request.increase/2:request.increase/2);next.set(request.incarnation,points);
 const result=f.compose(undefined,{inheritCurrentSlots:true,preferred:next});
 const graph=rigidPoseGraph(result);assert.equal(graph.conflicts.length,0);
 assert.equal(result[0].nodes.get(f.id('right')),result[1].nodes.get(f.id('right')));
 assert.equal(result[0].nodes.get(f.id('w')),result[1].nodes.get(f.id('w')));
 assert.ok(result[0].nodes.get(f.id('p')).members.get(f.id('right')).x-result[0].nodes.get(f.id('p')).members.get(f.id('left')).x>360);
 assert.equal(JSON.stringify(f.steps),before);
});
test('changed fork membership cannot borrow an unrelated earlier gap control',()=>{
 const f=fixture('',true);assert.throws(()=>f.compose(undefined,{inheritCurrentSlots:true,preferred:f.preferred}),error=>!(error instanceof WorkspaceContourClearanceError));
});
test('backward room uses the free side of a fork with one locked child',()=>{
 const f=fixture(),p={id:'p',label:'P',children:[{id:'right',label:'right'}]};
 const early={replayCanvasData:p,replayVisibleNodeIds:['p','right'],replayKind:'micro',operation:'Project',targetNodeId:'p',replayFrameIndex:0};
 const steps=[early,...f.steps];
 const labels=new Map(steps.map((s,index)=>[s.replayCanvasData,new Map(index?[['left',[{kind:'category',width:index===2?1000:80}]]]:[]) ]));
 const compose=prepareWorkspaceLifetimeContours(steps,undefined,undefined,labels,run=>({x:-run.width/2,y:-40,width:run.width,height:55}));
 const native=compose(),preferred=new Map();
 for(const frame of native)for(const part of frame.nodes.values())preferred.set(part.incarnation,new Map([...part.members].map(([id,p])=>[id,{...p}])));
 for(const frame of native){const points=preferred.get(frame.nodes.get('p').incarnation);if(points.has('left'))points.set('left',{x:-360,y:400});points.set('right',{x:0,y:400});}
 let error;try{compose(undefined,{inheritCurrentSlots:true,preferred});}catch(e){error=e;}
 assert.ok(error instanceof WorkspaceContourClearanceError,String(error));assert.equal(error.preference.incarnation,native[1].nodes.get('p').incarnation);assert.equal(error.preference.side,'left');
 let repeated;try{compose(undefined,{inheritCurrentSlots:true,preferred});}catch(e){repeated=e;}assert.deepEqual(repeated.preference,error.preference);
 const next=new Map(preferred),points=new Map([...next.get(error.preference.incarnation)].map(([id,p])=>[id,{...p}]));
 points.get('left').x-=error.preference.increase;next.set(error.preference.incarnation,points);
 const frames=compose(undefined,{inheritCurrentSlots:true,preferred:next}),graph=rigidPoseGraph(frames);assert.equal(graph.conflicts.length,0);
 for(let i=1;i<frames.length;i++){
  const a=graph.union.find(graph.variables[i-1].get('p')),b=graph.union.find(graph.variables[i].get('p'));
  assert.equal(a.group,b.group);assert.ok(Math.abs(a.offset.x+frames[i-1].nodes.get('p').members.get('right').x-b.offset.x-frames[i].nodes.get('p').members.get('right').x)<1e-6);
 }
});

const leaf = id => ({ id, label: 'N', word: id });
const group = (id, child) => ({ id, label: 'NP', children: [leaf(child)] });
function scene(children, points) {
  const canvas = { id: 'workspace', label: 'Workspace', replayOrigin: { kind: 'workspace' }, children };
  const root = d3.hierarchy(canvas); applyVizIds(root);
  const nodes = new Map(root.descendants().map(node => [getNodeId(node), node]));
  return { canvas, nodes, visible: new Set([...nodes.keys()].filter(id => id !== 'workspace')),
    coordinates: new Map(Object.entries(points).map(([id, [x, y]]) => [id, { x, y }])) };
}

test('clearance moves independent components rigidly by one offset throughout the stage', () => {
  const scenes = [scene([group('a', 'a-word'), group('b', 'b-word')], {
    workspace: [0, 0], a: [0, 50], 'a-word': [0, 250], b: [50, 50], 'b-word': [50, 250]
  }), scene([leaf('a-word'), group('b', 'b-word')], {
    workspace: [0, 0], 'a-word': [0, 250], b: [50, 50], 'b-word': [50, 250]
  })];
  const original = structuredClone(scenes.map(scene => scene.coordinates)), data = JSON.stringify(scenes.map(scene => scene.canvas));
  const result = separateWorkspaceContours(scenes), dx = result[0].coordinates.get('b').x - original[0].get('b').x;
  assert(dx > 0, 'the current collision requires clearance');
  for (let i = 0; i < scenes.length; i++) {
    for (const id of ['b', 'b-word']) {
      assert.equal(result[i].coordinates.get(id).x - original[i].get(id).x, dx);
      assert.equal(result[i].coordinates.get(id).y, original[i].get(id).y);
    }
    assert.deepEqual(result[i].coordinates.get('a-word'), original[i].get('a-word'));
    assert.deepEqual(scenes[i].coordinates, original[i], 'input coordinates remain immutable');
    assert.equal(result[i].canvas, scenes[i].canvas, 'no layout scaffolding enters syntax');
  }
  assert.equal(JSON.stringify(scenes.map(scene => scene.canvas)), data);
});

test('an ambiguous earlier component cannot be assigned to either final workspace', () => {
  const final = scene([group('a', 'a-word'), group('b', 'b-word')], {
    workspace: [0, 0], a: [0, 50], 'a-word': [0, 250], b: [50, 50], 'b-word': [50, 250]
  });
  const prior = scene([{ id: 'mixed', label: 'XP', children: [leaf('a-word'), leaf('b-word')] }], {
    workspace: [0, 0], mixed: [0, 50], 'a-word': [-50, 250], 'b-word': [50, 250]
  });
  const scenes = [final, prior];
  assert.equal(separateWorkspaceContours(scenes), scenes, 'ambiguous membership retains the accepted plan');
});

/** The exhaustive pair search the bounded one must reproduce exactly. */
function exhaustiveSeparation(scenes) {
  const root = [...scenes[0].nodes.values()][0], groups = root.children;
  const membership = new Map(groups.flatMap((node, index) => node.descendants().map(node => [getNodeId(node), index])));
  const constraints = new Map();
  for (const scene of scenes) {
    const tree = d3.hierarchy(scene.canvas); applyVizIds(tree);
    tree.each(node => { const point = scene.coordinates.get(getNodeId(node)); if (point) { node.x = point.x; node.y = point.y; } });
    const visible = new Set(tree.descendants().filter(node => scene.visible.has(getNodeId(node))));
    const boxes = groups.map(() => []);
    for (const component of tree.descendants().filter(node => visible.has(node) && !visible.has(node.parent))) {
      const members = component.descendants().filter(node => visible.has(node));
      const owner = membership.get(getNodeId(members[0]));
      boxes[owner].push(...plaqueTreeObstacles(members));
    }
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      let gap = 0;
      for (const a of boxes[i]) for (const b of boxes[j]) {
        if (Math.min(a.y + a.height, b.y + b.height) <= Math.max(a.y, b.y)) continue;
        gap = Math.max(gap, a.x + a.width + 34 - b.x);
      }
      if (gap > 0) constraints.set(`${i},${j}`, Math.max(constraints.get(`${i},${j}`) ?? 0, gap));
    }
  }
  const shifts = groups.map(() => 0);
  for (let j = 1; j < groups.length; j++) for (let i = 0; i < j; i++) shifts[j] = Math.max(shifts[j], shifts[i] + (constraints.get(`${i},${j}`) ?? 0));
  return scenes.map(scene => new Map([...scene.coordinates].map(([id, point]) => [id, { ...point, x: point.x + (shifts[membership.get(id) ?? -1] ?? 0) }])));
}

test('bounded clearance equals the exhaustive pair search for separate, touching and interleaved components', () => {
  let seed = 2027;
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2**32);
  const tree = (id, depth) => depth ? { id, label: 'XP', children: [tree(`${id}l`, depth - 1), tree(`${id}r`, depth - 1)] } : leaf(id);
  let separated = 0;
  for (let trial = 0; trial < 60; trial++) {
    const children = ['a', 'b', 'c'].map(id => tree(id, 1 + trial % 3));
    const scenes = [0, 1].map(() => {
      const points = { workspace: [0, 0] };
      children.forEach((child, index) => {
        // Components start side by side, touching, overlapping or reversed.
        const origin = [index * 600, index * 180, index * 250 + random(), (2 - index) * 300][trial % 4];
        d3.hierarchy(child).each(node => { points[node.data.id] = [origin + (random() - 0.5) * 400 / (node.depth + 1), node.depth * 210]; });
      });
      return scene(children, points);
    });
    const result = separateWorkspaceContours(scenes).map(scene => scene.coordinates);
    assert.deepEqual(result, exhaustiveSeparation(scenes));
    if (result !== scenes.map(scene => scene.coordinates) && JSON.stringify([...result[0]]) !== JSON.stringify([...scenes[0].coordinates])) separated++;
  }
  assert.ok(separated > 10, `${separated} trials needed clearance`);
});

for (const direction of [1, -1]) test(`native branch clearance preserves padding and rejects empty sample corners, direction ${direction}`, () => {
  const root = d3.hierarchy({ id: 'parent', label: 'VP', children: [{ id: 'child', label: 'DP' }] });
  root.x = 0; root.y = 0;
  root.children[0].x = direction * 2200; root.children[0].y = 215;
  const nodes = root.descendants();
  const coarse = plaqueTreeObstacles(nodes);
  const precise = plaqueTreeObstacles(nodes, undefined, true);
  assert.deepEqual(precise.map(({ curve, curvePadding, ...box }) => box), coarse,
    'precise checks retain every reserved rectangle at its original size');
  const branches = precise.filter(box => box.curve);
  assert.equal(branches.length, 32);
  assert(branches.every(box => box.curvePadding === 5));
  const clear = { x: direction === 1 ? 2125 : -2275, y: 65, width: 150, height: 110 };
  const intersectsBox = box => box.x < clear.x + clear.width && box.x + box.width > clear.x
    && box.y < clear.y + clear.height && box.y + box.height > clear.y;
  assert(branches.some(intersectsBox), 'the broad sample boxes flag the empty corner');
  assert.equal(cubicIntersectsRect(branches[0].curve, clear, 5), false);
  assert.equal(cubicIntersectsRect(branches[0].curve, { ...clear, y: 85 }, 5), true,
    'a real branch contact is still rejected');
  assert.deepEqual(plaqueTreeObstacles([root.children[0]], undefined, true),
    plaqueTreeObstacles([root.children[0]]), 'an invisible parent supplies no native branch');
});

describe('Workspace paired clearance', () => {
  for(const sign of [1,-1])test(`reported incoming-branch contact is the exact rejected rectangle (${sign})`,()=>{
    const ink={x:-190,y:-168,width:380,height:189,connectorAttachment:'actual-owner:category'};
    const children=[{point:{x:-150*sign,y:212},obstacles:[]},{point:{x:150*sign,y:212},obstacles:[ink]}];
    assert.equal(currentForkBranchesClear({x:0,y:0},children),false);
    const contact=currentForkBranchCollision({x:0,y:0},children);
    assert.equal(contact.childIndex,1);assert.equal(contact.obstacle,ink);
    children.forEach(child=>child.point.x*=2);
    assert.equal(currentForkBranchCollision({x:0,y:0},children),undefined);
  });

  const points = (left, right, prefix = '') => new Map([[prefix+'a', {x:left,y:210}], [prefix+'b', {x:right,y:210}], [prefix+'inside', {x:9,y:420}]]);
  const gap = (maps, key, prefix = '') => maps.get(key).get(prefix+'b').x - maps.get(key).get(prefix+'a').x;
  const serialized = maps => JSON.stringify([...maps].map(([key, value]) => [key, [...value]]));
  function example(prefix = '') {
    const accepted = new Map([[1, points(-50,50,prefix)], [2, points(-40,40,prefix)]]);
    const rejected = new Map(accepted).set(1, points(-10,10,prefix));
    const reservation = {incarnation:1,split:1,side:'both',increase:70};
    const obstruction = {incarnation:2,split:1,side:'left',nodeId:prefix+'a'};
    const input = {
      attempted:{incarnation:1,split:1}, accepted, rejected,
      witness:{preference:reservation,obstructions:[obstruction]},
      forks:new Map([1,2].map(id=>[id,{children:[{id:prefix+'a'},{id:prefix+'b'}]}])),
      currentGap:()=>80, budget:{remaining:16,evaluations:0},
      evaluate:maps=>{
        const earlier = gap(maps,1,prefix), required = gap(maps,2,prefix)+10;
        return earlier+1e-6<required ? {clearance:{preference:{...reservation,increase:required-earlier},obstructions:[obstruction]}}
          : earlier<100 ? {value:{score:earlier}} : {};
      }
    };
    return input;
  }
  for (const prefix of ['', 'opaque/']) test(`paired clearance can improve only jointly, preserving the locked side (${prefix})`,()=>{
    const input=example(prefix),before=serialized(input.accepted),failed=serialized(input.rejected);
    const results=pairedWorkspaceClearance(input);
    assert.deepEqual(results.map(result=>result.candidate.score),[70,50]);
    assert.equal(input.budget.evaluations,4);
    for(const result of results){
      assert.equal(result.preferences.get(2).get(prefix+'b').x,40);
      assert.equal(result.preferences.get(2).get(prefix+'inside'),input.accepted.get(2).get(prefix+'inside'));
      for(const map of result.preferences.values())for(const [id,point]of map)assert.equal(point.y,id.endsWith('inside')?420:210);
    }
    assert.equal(serialized(input.accepted),before);assert.equal(serialized(input.rejected),failed);
  });
  for(const [name,change]of[
    ['different failed fork',input=>input.attempted.incarnation=9],
    ['different failed split',input=>input.attempted.split=2],
    ['earlier expansion',input=>input.rejected.set(1,points(-80,80))],
    ['no contact',input=>input.witness.obstructions=[]],
    ['self dependency',input=>input.witness.obstructions[0].incarnation=1],
    ['invalid current gap',input=>input.currentGap=()=>NaN],
  ])test(`does not add search for ${name}`,()=>{
    const input=example();change(input);input.evaluate=()=>{throw Error('unexpected evaluation');};
    assert.deepEqual(pairedWorkspaceClearance(input),[]);assert.equal(input.budget.evaluations,0);
  });
  test('a complete undo or unrelated repair cannot buy a paired improvement',()=>{
    for(const unrelated of [false,true]){
      const input=example();input.evaluate=()=>({clearance:{preference:{...input.witness.preference,incarnation:unrelated?9:1,increase:80},obstructions:[]}});
      assert.deepEqual(pairedWorkspaceClearance(input),[]);assert.equal(input.budget.evaluations,2);
    }
  });
  test('all paired candidates remain subject to caller rejection',()=>{
    const input=example();input.evaluate=()=>({});
    assert.deepEqual(pairedWorkspaceClearance(input),[]);assert.equal(input.budget.evaluations,2);
  });
  test('one shared explicit budget bounds all paired evaluations, including repairs',()=>{
    const budget={remaining:WORKSPACE_PAIRED_EVALUATION_LIMIT,evaluations:0};
    for(let i=0;i<20;i++)pairedWorkspaceClearance({...example(),budget});
    assert.equal(budget.evaluations,16);assert.equal(budget.remaining,0);
    const input={...example(),budget};input.evaluate=()=>{throw Error('exhausted');};
    assert.deepEqual(pairedWorkspaceClearance(input),[]);
  });
  test('an exhausted budget cannot perform a measured repair',()=>{
    const input=example();input.budget.remaining=1;
    assert.deepEqual(pairedWorkspaceClearance(input),[]);assert.equal(input.budget.evaluations,1);
  });

  const leaf=(id,serial)=>({id,serial,first:0,last:5,children:[],fixedSlots:new Map()});
  function contactTree(prefix=''){
    const ink=leaf(prefix+'ink',1),other=leaf(prefix+'other',2);
    const fork={id:prefix+'changed',serial:3,first:2,last:3,children:[ink,other],fixedSlots:new Map([[1,{x:100,y:210}]])};
    return {fork,ink,other,contacts:[{childIndex:0,nodeId:ink.id}]};
  }
  for(const prefix of ['', 'renamed/'])test(`only the actual ink owner's free transient path supplies a dependency (${prefix})`,()=>{
    const f=contactTree(prefix),before=JSON.stringify(f);
    assert.deepEqual(workspaceClearanceObstructions([f.fork],0,5,f.contacts),[{incarnation:3,split:1,side:'left',nodeId:f.ink.id}]);
    assert.equal(JSON.stringify(f),before);
  });
  for(const [name,change]of[
    ['unrelated ink owner',f=>f.contacts[0].nodeId='elsewhere'],
    ['wrong current child',f=>f.contacts[0].childIndex=1],
    ['locked contacting side',f=>f.fork.fixedSlots.set(0,{x:-100,y:210})],
    ['already-existing incarnation',f=>f.fork.first=0],
    ['final persistent fork',f=>f.fork.last=5],
  ])test(`does not infer a dependency from ${name}`,()=>{
    const f=contactTree();change(f);assert.deepEqual(workspaceClearanceObstructions([f.fork],0,5,f.contacts),[]);
  });
  test('a nearby free fork not containing the contact cannot replace its locked ancestor',()=>{
    const f=contactTree(),nearby={...f.fork,id:'nearby',serial:8,children:[leaf('nearA',9),leaf('nearB',10)],fixedSlots:new Map()};
    const root={...f.fork,id:'root',serial:11,children:[f.ink,nearby],fixedSlots:new Map([[0,{x:0,y:210}],[1,{x:100,y:210}]])};
    assert.deepEqual(workspaceClearanceObstructions([root],0,5,f.contacts),[]);
  });
  test('a fork category has a recentering dependency only around a locked child side',()=>{
    const f=contactTree(),contact=[{childIndex:0,nodeId:f.fork.id}];
    assert.deepEqual(workspaceClearanceObstructions([f.fork],0,5,contact),[{incarnation:3,split:1,side:'left',nodeId:f.fork.id}]);
    f.fork.fixedSlots.clear();
    assert.deepEqual(workspaceClearanceObstructions([f.fork],0,5,contact),[]);
  });

  describe('Measured gaps', () => {
    const points = (gap) => new Map([['a', { x: -gap / 2, y: 210 }], ['b', { x: gap / 2, y: 210 }]]);
    const gap = (preferences, id) => preferences.get(id).get('b').x - preferences.get(id).get('a').x;
    function plateau(side = 'both', acceptedGap = 150) {
      const accepted = new Map([[1, points(acceptedGap)], [2, points(80)]]);
      const rejected = new Map(accepted).set(1, points(20));
      const reservation = { incarnation: 1, split: 1, side, increase: 45, realizedGap: 70 };
      const obstruction = { incarnation: 2, split: 1, side: 'left', nodeId: 'a' };
      return {
        attempted: { incarnation: 1, split: 1 }, accepted, rejected,
        witness: { preference: reservation, obstructions: [obstruction] },
        forks: new Map([1, 2].map(id => [id, { children: [{ id: 'a' }, { id: 'b' }] }])),
        currentGap: () => 80, budget: { remaining: 16, evaluations: 0 },
        evaluate: preferences => {
          const preferred = gap(preferences, 1), realized = Math.max(70, preferred);
          const required = gap(preferences, 2) + 35;
          return realized < required
            ? { clearance: { preference: { ...reservation, realizedGap: realized, increase: required - realized }, obstructions: [obstruction] } }
            : { value: { preferred, realized } };
        },
      };
    }
    for (const side of ['left', 'right', 'both']) test(`one paired repair escapes a packed-gap plateau (${side})`, () => {
      const input = plateau(side), before = structuredClone(input.rejected);
      const results = pairedWorkspaceClearance(input);
      // A legacy +25/+5 correction produces preferences45/25, both still packed
      // to70; targeting the actual gap95/75 needs exactly the existing one retry.
      assert.deepEqual(results.map(result => result.candidate), [{ preferred: 95, realized: 95 }, { preferred: 75, realized: 75 }]);
      assert.equal(input.budget.evaluations, 4);
      assert.deepEqual(input.rejected, before);
      for (const result of results) {
        assert.equal(result.preferences.get(2).get('b').x, 40);
        for (const value of result.preferences.values()) for (const point of value.values()) assert.equal(point.y, 210);
        if (side === 'left') assert.equal(result.preferences.get(1).get('b').x, 10);
        if (side === 'right') assert.equal(result.preferences.get(1).get('a').x, -10);
      }
    });
    for (const realizedGap of [NaN, Infinity, 0, -1]) test(`invalid measured gap ${realizedGap} cannot authorize a retry`, () => {
      const input = plateau();
      input.evaluate = () => ({ clearance: { preference: { ...input.witness.preference, realizedGap }, obstructions: [] } });
      assert.deepEqual(pairedWorkspaceClearance(input), []);
      assert.equal(input.budget.evaluations, 2);
    });
    test('an actual target beyond the accepted gap cannot masquerade as a partial repair', () => {
      const input = plateau('both', 100);
      input.evaluate = () => ({ clearance: { preference: { ...input.witness.preference, realizedGap: 90, increase: 20 }, obstructions: [] } });
      assert.deepEqual(pairedWorkspaceClearance(input), []);
      assert.equal(input.budget.evaluations, 2);
    });
    test('a measured target already below the stored preference does not shrink in a clearance retry', () => {
      const input = plateau();
      input.evaluate = () => ({ clearance: { preference: { ...input.witness.preference, realizedGap: 10, increase: 5 }, obstructions: [] } });
      assert.deepEqual(pairedWorkspaceClearance(input), []);
      assert.equal(input.budget.evaluations, 2);
    });
    test('measured repair cannot evaluate after the shared budget is exhausted', () => {
      const input = plateau(); input.budget.remaining = 1;
      assert.deepEqual(pairedWorkspaceClearance(input), []);
      assert.equal(input.budget.evaluations, 1);
    });
  });
});

const atom = id => ({ id, label: id });
const fork = (id, ...children) => ({ id, label: 'IP', children });
const ids = node => [node.id, ...(node.children ?? []).flatMap(ids)];
const step = canvas => ({ replayCanvasData: canvas, replayVisibleNodeIds: ids(canvas), replayKind: 'micro', operation: 'LexicalSelect', targetNodeId: canvas.id, replayFrameIndex: 0 });
const tall = { x: -190, y: -168, width: 380, height: 189 };
function setup(steps, tallId) {
  const labels = new Map(steps.map(s => [s.replayCanvasData, new Map([[tallId, [{ kind: 'category' }]]]) ]));
  const compose = prepareWorkspaceLifetimeContours(steps, undefined, undefined, labels, () => tall);
  const initial = compose(), preferred = new Map();
  for (const frame of initial) for (const part of frame.nodes.values())
    preferred.set(part.incarnation, new Map([...part.members].map(([id, p]) => [id, { ...p }])));
  return { compose, initial, preferred };
}
const clear = shape => currentForkBranchesClear({ x: 0, y: 0 }, shape.children.map(child => ({ point: shape.members.get(child.id), obstacles: child.obstacles })));

for (const sign of [1, -1]) test(`fork clearance uses the cubic, including mirrored geometry (${sign})`, () => {
  const children = [{ point: { x: -150 * sign, y: 212 }, obstacles: [] },
    { point: { x: 150 * sign, y: 212 }, obstacles: [tall] }];
  assert.equal(currentForkBranchesClear({ x: 0, y: 0 }, children), false);
  children[0].point.x *= 2; children[1].point.x *= 2;
  assert.equal(currentForkBranchesClear({ x: 0, y: 0 }, children), true);
});

test('clear sister labels still require room for their incoming branches', () => {
  const canvas = fork('p', atom('V'), atom('I')), { compose, initial, preferred } = setup([step(canvas)], 'I');
  const part = initial[0].nodes.get('p'), points = preferred.get(part.incarnation);
  points.set('V', { x: -150, y: 212 }); points.set('I', { x: 150, y: 212 });
  const unsafe = { ...part, members: points };
  assert.equal(clear(unsafe), false);
  const frame = compose(undefined, { inheritCurrentSlots: true, preferred })[0], fixed = frame.nodes.get('p');
  assert.equal(clear(fixed), true);
  assert.ok(fixed.members.get('I').x - fixed.members.get('V').x > 300);
  assert.ok(fixed.members.get('I').x - fixed.members.get('V').x < 400);
  assert.equal(fixed.members.get('I').y, 212);
  for (const id of ['V', 'I']) assert.equal(frame.nodes.get(id), initial[0].nodes.get(id));
  assert.throws(() => compose(new Map([[part.incarnation, points]]), { inheritCurrentSlots: true, preferred }), /Selected fork branches cross child ink/);
});

test('branch clearance preserves a previously clear preferred fork exactly', () => {
  const canvas = fork('p', atom('V'), atom('I')), { compose, initial, preferred } = setup([step(canvas)], 'I');
  const part = initial[0].nodes.get('p'), points = preferred.get(part.incarnation);
  points.set('V', { x: -250, y: 212 }); points.set('I', { x: 250, y: 212 });
  const fixed = compose(undefined, { inheritCurrentSlots: true, preferred })[0].nodes.get('p');
  assert.deepEqual(fixed.members.get('V'), points.get('V')); assert.deepEqual(fixed.members.get('I'), points.get('I'));
});

test('branch clearance cannot release two locked bystanders', () => {
  const a = atom('A'), b = atom('B'), canvases = [fork('p', a, b), fork('p', a, atom('I'), b)];
  const { compose, initial, preferred } = setup(canvases.map(step), 'I');
  for (const frame of initial) {
    const points = preferred.get(frame.nodes.get('p').incarnation);
    points.set('A', { x: -230, y: 212 }); points.set('B', { x: 230, y: 212 });
    if (frame.nodes.has('I')) points.set('I', { x: 0, y: 212 });
  }
  assert.throws(() => compose(undefined, { inheritCurrentSlots: true, preferred }), error =>
    /Locked current fork branches cross child ink/.test(error.message) && !(error instanceof WorkspaceContourClearanceError));
});

for (const tallId of ['A', 'B']) test(`later locked branch clearance is reserved before the fork appears (${tallId})`, () => {
  const before = fork('p', atom('A'), atom('B'));
  const after = fork('p', ...before.children.map(node => node.id === tallId ? { ...node, label: 'changed category' } : node));
  const steps = [step(before), { ...step(after), replayKind: 'relation', operation: 'Category update' }, step(structuredClone(after))];
  const labels = new Map(steps.map((s, index) => [s.replayCanvasData, new Map(index ? [[tallId, [{ kind: 'category' }]]] : [])]));
  const compose = prepareWorkspaceLifetimeContours(steps, undefined, undefined, labels, () => tall);
  const initial = compose(), preferred = new Map();
  for (const frame of initial) for (const part of frame.nodes.values())
    preferred.set(part.incarnation, new Map([...part.members].map(([id, p]) => [id, { ...p }])));
  const safePreferred = new Map([...preferred].map(([id, points]) => [id, new Map(points)]));
  for (const frame of initial) {
    const points = safePreferred.get(frame.nodes.get('p').incarnation);
    points.set('A', { x: -250, y: 212 }); points.set('B', { x: 250, y: 212 });
  }
  const baseline = compose(undefined, { inheritCurrentSlots: true, preferred: safePreferred });
  compose.retainBaseline(baseline);
  for (const frame of initial) {
    const points = preferred.get(frame.nodes.get('p').incarnation);
    points.set('A', { x: -150, y: 212 }); points.set('B', { x: 150, y: 212 });
  }
  let request;
  assert.throws(() => compose(undefined, { inheritCurrentSlots: true, preferred, baseline }), error => {
    if (!(error instanceof WorkspaceContourClearanceError)) return false;
    request = error.preference; return true;
  });
  assert.equal(request.incarnation, initial[0].nodes.get('p').incarnation);
  assert.ok(request.increase > 0 && request.increase < 100);
  assert.equal(request.realizedGap, 300);
  const revised = new Map(preferred), points = new Map(preferred.get(request.incarnation));
  for (const [index, id] of ['A', 'B'].entries()) {
    const shift = request.side === 'both' ? (index < request.split ? -.5 : .5)
      : request.side === 'left' ? (index < request.split ? -1 : 0) : (index < request.split ? 0 : 1);
    points.set(id, { ...points.get(id), x: points.get(id).x + shift * request.increase });
  }
  revised.set(request.incarnation, points);
  const frames = compose(undefined, { inheritCurrentSlots: true, preferred: revised, baseline });
  const fresh = prepareWorkspaceLifetimeContours(steps, undefined, undefined, labels, () => tall)(undefined,
    { inheritCurrentSlots: true, preferred: revised });
  assert.deepEqual(frames, fresh);
  for (const frame of frames) assert.equal(clear(frame.nodes.get('p')), true);
  for (const id of ['A', 'B']) assert.deepEqual(frames[0].nodes.get('p').members.get(id), frames[1].nodes.get('p').members.get(id));
  assert.equal(frames[1].nodes.get('p'), frames[2].nodes.get('p'));
  assert.equal(rigidPoseGraph(frames).conflicts.length, 0);
  assert.deepEqual(preferred.get(request.incarnation).get('A'), { x: -150, y: 212 });
});

test('a widened current fork preserves its sole unchanged bystander world slot', () => {
  const right = atom('I'), before = fork('p', atom('V'), right);
  const after = { id: 'workspace', label: 'Workspace', replayOrigin: { kind: 'workspace' },
    children: [fork('p', { id: 'V', label: 'V[trace]' }, right), atom('landing')] };
  const next = step(after); next.replayKind = 'relation'; next.replayRelationIdentity = { stageIndex: 1, relationIndex: 0 };
  next.replayRelationLinks = [{ authoredRelationKey: '1:0', renderFamily: 'trajectory', priorSourceNodeId: 'V', witnessNodeId: 'V', targetNodeId: 'landing' }];
  const { compose, initial, preferred } = setup([step(before), next], 'I');
  initial.forEach((frame, index) => {
    const points = preferred.get(frame.nodes.get('p').incarnation), halfGap = index ? 150 : 250;
    points.set('V', { x: -halfGap, y: 212 }); points.set('I', { x: halfGap, y: 212 });
  });
  const frames = compose(undefined, { inheritCurrentSlots: true, preferred }), graph = rigidPoseGraph(frames);
  assert.equal(graph.conflicts.length, 0);
  assert.ok(graph.constraints.some(item => item.id === 'I'));
  assert.equal(frames[0].nodes.get('I'), frames[1].nodes.get('I'));
  assert.equal(clear(frames[1].nodes.get('p')), true);
  const roots = [0, 1].map(index => graph.union.find(graph.variables[index].get('p')));
  assert.equal(roots[0].group, roots[1].group);
  assert.ok(Math.abs(roots[0].offset.x + frames[0].nodes.get('p').members.get('I').x
    - roots[1].offset.x - frames[1].nodes.get('p').members.get('I').x) < 1e-6);
});

test('one repaired contour remains identical through its entire current lifetime', () => {
  const canvas = fork('p', atom('V'), atom('I')), next = structuredClone(canvas);
  const { compose, initial, preferred } = setup([step(canvas), step(next)], 'I');
  const points = preferred.get(initial[0].nodes.get('p').incarnation);
  points.set('V', { x: -150, y: 212 }); points.set('I', { x: 150, y: 212 });
  const frames = compose(undefined, { inheritCurrentSlots: true, preferred });
  assert.equal(frames[0].nodes.get('p'), frames[1].nodes.get('p'));
  assert.equal(rigidPoseGraph(frames).conflicts.length, 0);
  assert.equal(clear(frames[0].nodes.get('p')), true);
});

// A ternary V′ whose middle sister's feature label wraps to three lines and
// rises most of a row above it, beside a silent trace and a PP.
const ternary = () => ({ id: 'vbar', label: 'V′', children: [
  { id: 'vt', label: 'V⁰ trace', silent: true },
  { id: 'theme', label: 'NP[uφ:3.sg.fem, +wh, +Q, EPP, iT:past]', children: [
    { id: 'el', label: 'D⁰ (Spec-NP)', word: 'el' },
    { id: 'themeNbar', label: 'N′', children: [{ id: 'libro', label: 'N⁰', word: 'libro' }] }] },
  { id: 'recipient', label: 'PP', children: [{ id: 'pbar', label: 'P′', children: [
    { id: 'a', label: 'P⁰', word: 'a' },
    { id: 'maria', label: 'NP', children: [{ id: 'mariaNbar', label: 'N′', children: [{ id: 'mariaN', label: 'N⁰', word: 'María' }] }] }] }] }] });

// Branches always span one row. Francis rejected stretched branches and, on
// 24 October 2026, accepted lines that cross words and labels, so a fork that no
// widening clears keeps its row and its slots instead of lowering its daughters.
test('a fork no widening clears keeps its row and slots, and its branch crosses the inner label', () => {
  const { measureCategoryText, measureTreeInk } = TEXT_METRICS;
  const part = prepareWorkspaceLifetimeContours([step(ternary())], measureCategoryText, measureTreeInk)()[0].nodes.get('vbar');
  for (const child of part.children) assert.equal(part.members.get(child.id).y, TREE_ROW_HEIGHT, `${child.id} stays one row below`);
  assert.equal(clear(part), false);
  // Every widening still crosses the label at one height.
  assert.equal(forkWideningCannotClear({ x: 0, y: 0 }, part.children.map(child => ({ point: part.members.get(child.id), obstacles: child.obstacles }))), true);
  for (const factor of [1, 4, 64, 512]) assert.equal(currentForkBranchesClear({ x: 0, y: 0 }, part.children.map(child => ({
    point: { x: part.members.get(child.id).x * factor, y: TREE_ROW_HEIGHT }, obstacles: child.obstacles }))), false);

  const tree = layoutSyntaxTree(d3.hierarchy(ternary()), [1440, 900], 'ltr', undefined, undefined, { measureCategoryText, measureTreeInk });
  const placed = new Map(tree.descendants().map(node => [node.data.id, node]));
  for (const child of part.children) {
    assert.equal(placed.get(child.id).y - placed.get('vbar').y, TREE_ROW_HEIGHT, 'the Canopy keeps one-row branches');
    assert.ok(Math.abs(placed.get(child.id).x - placed.get('vbar').x - part.members.get(child.id).x) < 1e-6, 'the Canopy uses the packed fork');
  }
});

// Sol's Spanish n4-14 (sol-parts-20261026, "Juan quiere que se lo expliquemos a
// su hermana…"), reduced: a three-way V′ whose silent middle object carries a
// four-line feature label, then head movement of V to I. The movement makes the
// coherent planner compose that fork; it used to lower the daughters to a
// second row from the V′'s first frame through the Canopy.
const spanishClause = moved => ({ id: 'eIP', label: 'IP', children: [
  { id: 'eSubj', label: 'NP [pro, 1pl]', silent: true },
  { id: 'eIbar', label: 'I′', children: [
    { id: 'eI', label: 'I⁰', children: [
      { id: 'loCl', label: 'Cl⁰ [accusative, masculine singular]', word: 'lo' },
      moved ? { id: 'eIcore', label: 'I⁰ [present subjunctive, 1pl]', children: [
        { id: 'eV', label: 'V⁰', word: 'expliquemos', lineageId: 'explicar' },
        { id: 'eInfl', label: 'I⁰ [inflectional features]', silent: true }] }
        : { id: 'eIcore', label: 'I⁰ [present subjunctive, 1pl]', silent: true }] },
    { id: 'eVP', label: 'VP', children: [{ id: 'eVbar', label: 'V′', children: [
      moved ? { id: 'eTrace', label: 't [V⁰]', silent: true, lineageId: 'explicar' }
        : { id: 'eV', label: 'V⁰', word: 'expliquemos', lineageId: 'explicar' },
      { id: 'eObj', label: 'NP [pro, accusative, masculine singular]', silent: true },
      { id: 'goalPP', label: 'PP [Goal]', children: [{ id: 'goalPbar', label: 'P′', children: [
        { id: 'goalP', label: 'P⁰ [dative]', word: 'a' },
        { id: 'sisNP', label: 'NP', children: [{ id: 'su', label: 'D⁰ [possessive, third-person possessor]', word: 'su' },
          { id: 'sisNbar', label: 'N′', children: [{ id: 'sisN', label: 'N⁰', word: 'hermana' }] }] }] }] }] }] }] }] });

test('head movement out of a three-way V′ under a four-line inner label keeps every branch on one row', () => {
  const visual = prepareVisualRecord({ sentence: 'lo expliquemos a su hermana', inputTokens: ['lo', 'expliquemos', 'a', 'su', 'hermana'],
    derivationStages: [
      { statement: 'Build the clause.', stageRecord: 'The clause is built.', workspaceForest: [spanishClause(false)],
        relations: [{ relation: 'theta_assignment', anchors: { predicate: 'eV', theme: 'eObj', goal: 'goalPP' } }] },
      { statement: 'Raise the verb to I.', stageRecord: 'The verb raises to I.', workspaceForest: [spanishClause(true)],
        relations: [{ relation: 'V_to_I_movement', anchors: { movedHead: 'eV', landingHead: 'eIcore', sourceTrace: 'eTrace' },
          priorAnchors: { sourceHead: 'eV' } }] }] });
  assert.equal(categoryTextLayout('NP [pro, accusative, masculine singular]', TEXT_METRICS.measureCategoryText).lines.length, 4);
  const desktop = VIEWPORTS.filter(viewport => viewport.name === 'desktop');
  const frames = [...layoutVisualFrames(visual, desktop), layoutCanopyVisualFrame(visual, desktop[0])];
  assert.ok(frames.some(frame => frame.lines.some(line => line.kind === 'branch' && line.nodes[0] === 'eVbar' && line.nodes[1] === 'eTrace')),
    'the moved V leaves its trace in the V′');
  for (const frame of frames) assert.deepEqual(checkBranchGeometry(frame).map(finding => finding.detail), [], `frame ${frame.frame}`);
});

test('a Canopy fork no widening clears is packed with its slots rather than thrown away', () => {
  const canvas = fork('p', atom('A'), atom('I'), atom('B'));
  // The inner label is far taller than any branch could pass above.
  const bounds = { A: { x: -20, y: -40, width: 40, height: 45 }, I: { x: -190, y: -1e5, width: 380, height: 1e5 + 5 },
    B: { x: -700, y: -40, width: 1400, height: 45 } };
  const treeLabelRuns = new Map([[canvas, new Map(Object.keys(bounds).map(id => [id, [{ kind: 'category', id }]]))]]);
  const measureTreeLabel = runs => bounds[runs.id];
  const part = prepareWorkspaceLifetimeContours([step(canvas)], undefined, undefined, treeLabelRuns, measureTreeLabel)()[0].nodes.get('p');
  const tree = layoutSyntaxTree(d3.hierarchy(canvas), [1000, 1000], 'ltr', undefined, undefined, { treeLabelRuns, measureTreeLabel });
  const placed = new Map(tree.descendants().map(node => [node.data.id, node]));
  for (const id of ['A', 'I', 'B']) assert.deepEqual([placed.get(id).x - placed.get('p').x, placed.get(id).y - placed.get('p').y],
    [part.members.get(id).x, part.members.get(id).y], `the Canopy places ${id} as packed`);
  assert.equal(new Set(['A', 'I', 'B'].map(id => placed.get(id).y)).size, 1, 'the sisters share one row');
});
