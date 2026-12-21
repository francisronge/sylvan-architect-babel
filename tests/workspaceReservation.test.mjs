import assert from 'node:assert/strict';
import fs from 'node:fs';
import test, { describe } from 'node:test';
import * as d3 from 'd3';
import { prepareReplay } from '../replay/prepareReplay.ts';
import { applyVizIds, getNodeId } from '../replay/displayIdentity.ts';
import { layoutSyntaxTree } from '../replay/treeLayout.ts';
import { buildStageCoordinateReservations } from '../replay/stageCoordinates.ts';
import { stageTreeLayoutSize, buildStageLayoutGroups, buildStageCameraBounds } from '../replay/stageCamera.ts';
import { directionsFor } from './helpers/rtlMirror.mjs';
import { prepareWorkspaceLifetimeContours } from '../replay/workspaceLifetimeContours.ts';
import { extractionReceivingHosts } from '../replay/workspaceReceivingHost.ts';
import { rigidPoseGraph } from '../replay/workspacePoseGraph.ts';
import { visibleComponentNodes } from '../replay/visibleComponent.ts';
import { workspaceComponentLifetimeSeeds } from '../replay/workspaceComponentLifetime.ts';
import { reserveWorkspaceAttachments } from '../replay/workspacePlacement.ts';
import { planCoherentWorkspace } from '../replay/workspaceCoherentPlan.ts';

const records = JSON.parse(fs.readFileSync(new URL('../fixtures/replay-regressions/workspace-reservation.json', import.meta.url))).cases;
function setup(key, width, height, direction) {
  const record = records.find(record => record.key === key), original = JSON.stringify(record);
  const replay = prepareReplay({ ...record, includePlayback: true }), steps = replay.playbackSteps;
  const groups = buildStageLayoutGroups(steps, replay.replayDerivationFrames);
  const sizeForStage = index => stageTreeLayoutSize(steps, index, width, height, groups);
  const frame = (number, renderDirection = direction) => {
    const step = steps[number - 1], size = sizeForStage(step.replayFrameIndex);
    const root = d3.hierarchy(step.replayCanvasData); applyVizIds(root);
    const visible = new Set(step.replayVisibleNodeIds);
    const coordinates = buildStageCoordinateReservations(steps, step.replayFrameIndex, size, sizeForStage, renderDirection).get(step.replayCanvasData);
    const tree = layoutSyntaxTree(root, size, renderDirection, coordinates, visible);
    return { step, size, nodes: new Map(tree.descendants().filter(node => visible.has(getNodeId(node))).map(node => [getNodeId(node), node])) };
  };
  const immutable = () => assert.equal(JSON.stringify(record), original, 'layout does not rewrite the model record');
  const bounds = number => {
    const step = steps[number - 1];
    return buildStageCameraBounds({ steps, stageIndex: step.replayFrameIndex,
      completedCanvas: step.replayCanvasData, plan: null, width, height, direction,
      layoutGroups: groups, includeOverlays: false });
  };
  return { frame, steps, immutable, bounds };
}
const point = node => ({ x: node.x, y: node.y });

test('retained workspace coordinates cannot reuse the other direction’s cache', () => {
  const { frame } = setup('arabic-relative-predicate/1', 1408, 680, 'ltr');
  const snapshots = new Map();
  for (const direction of ['ltr', 'rtl', 'ltr', 'rtl']) {
    const before = frame(43, direction), after = frame(44, direction);
    const ids = before.nodes.get('restricted-books').descendants().map(getNodeId);
    const positions = ids.map(id => [id, point(after.nodes.get(id))]);
    for (const id of ids) {
      const a = after.nodes.get(id), b = before.nodes.get(id);
      assert(Math.abs(a.x - b.x) < 1e-8 && Math.abs(a.y - b.y) < 1e-8);
    }
    if (snapshots.has(direction)) assert.deepEqual(positions, snapshots.get(direction));
    snapshots.set(direction, positions);
  }
});

// Right to left these run only for a record whose layout is not the reflection of
// its left-to-right layout (tests/helpers/rtlMirror.mjs). The camera test below
// runs in both directions: the mirror check does not cover stage camera bounds.
const runs = (key, direction) => directionsFor(`replay-regressions/workspace-reservation.json#/cases/${
  records.findIndex(record => record.key === key)}`).includes(direction);
for (const [width, height] of [[1408, 680], [386, 698]]) for (const direction of ['ltr', 'rtl']) {
  // Right to left as well: no controlled right-to-left change has yet been shown to fail it while the mirror check reports its record.
  for (const reading of [0, 1]) test(`${width}px ${direction}: Arabic ${reading + 1} uses one branch rank through head movement`, () => {
    const { frame, immutable } = setup(`arabic-relative-predicate/${reading}`, width, height, direction);
    for (const number of [17, 18, 19, 20]) {
      const { nodes } = frame(number);
      for (const id of ['vp-agent', 'v-complement']) {
        const parent = nodes.get(id), children = parent.children.filter(child => nodes.has(getNodeId(child)));
        assert(children.length >= 2, 'the saved branch must be visible');
        assert(Math.abs(children[0].y - children[1].y) < 1e-8, `frame ${number}: ${id} daughters share their rank`);
      }
      for (const node of nodes.values()) if (node.parent && nodes.has(getNodeId(node.parent))) {
        assert(node.y > node.parent.y, `frame ${number}: every current branch points down`);
      }
    }
    immutable();
  });

  test(`${width}px ${direction}: Arabic's unchanged workspace retains its position through the next stage`, () => {
    const { frame, immutable, bounds } = setup('arabic-relative-predicate/1', width, height, direction);
    const before = frame(43), root = before.nodes.get('restricted-books');
    const ids = root.descendants().map(getNodeId);
    for (const number of [44, 45, 46, 47, 48, 49, 50, 51, 52, 44, 43]) {
      const after = frame(number);
      for (const id of ids) {
        const expected = point(before.nodes.get(id)), actual = point(after.nodes.get(id));
        assert(Math.abs(actual.x - expected.x) < 1e-8, `frame ${number}: ${id} keeps x after direction is applied`);
        assert(Math.abs(actual.y - expected.y) < 1e-8, `frame ${number}: ${id} keeps y`);
      }
      // Changing the direction rebases the whole stage. Its internal geometry
      // must remain an exact reflection, including the other workspace's gap.
      const opposite = frame(number, direction === 'ltr' ? 'rtl' : 'ltr');
      const anchor = after.nodes.get('restricted-books'), reflectedAnchor = opposite.nodes.get('restricted-books');
      for (const [id, node] of after.nodes) {
        const reflected = opposite.nodes.get(id);
        assert(Math.abs((node.x - anchor.x) + (reflected.x - reflectedAnchor.x)) < 1e-8,
          `frame ${number}: ${id} retains its spacing relative to the workspace`);
        assert.equal(node.y, reflected.y);
      }
      // TopP is built before C is selected to merge with it, so its own merge is frame 47.
      if (number >= 44 && number < 47) assert(!after.nodes.has('topic-projection'), 'future parent remains invisible');
      if (number >= 47) assert(after.nodes.has('topic-projection'), 'actual topic merge is still frame 47');
    }
    const final = frame(52), top = final.nodes.get('matrix-cp'), fit = bounds(52);
    assert(top.y < root.y, 'new surrounding parents extend above the retained workspace');
    assert(fit.minY <= top.y && fit.maxY > top.y, 'stage fit includes the new top parent');
    assert(fit.minX < top.x && fit.maxX > top.x, 'stage fit includes its horizontal position');
    immutable();
  });

  // Raising completes IP before C merges with it, so the subject lands first and C′ then adopts
  // the completed IP. The verb moves to I just before the raising lands above it (head movement
  // before phrasal movement, approved 23 Oct 2026), so C waits through frames 30 and 31.
  if (runs('icelandic-raising-passive/0', direction)) test(`${width}px ${direction}: Icelandic lands the subject without moving C, then merges C with the completed IP`, () => {
    const { frame, immutable } = setup('icelandic-raising-passive/0', width, height, direction);
    const waiting = frame(31), landed = frame(32), merged = frame(33);
    assert(!waiting.nodes.has('matrixSubjectDP') && waiting.nodes.has('rootC'));
    assert(landed.nodes.has('matrixSubjectDP'));
    assert(!landed.nodes.has('rootCbar'), 'C′ waits for the movement that completes its IP daughter');
    assert.equal(merged.nodes.get('rootCbar').data.label, "C′");
    assert.deepEqual(merged.nodes.get('rootCbar').children.map(getNodeId), ['rootC', 'matrixIP']);
    for (const [from, to] of [[waiting, landed], [landed, merged]])
      assert(Math.hypot(from.nodes.get('rootC').x - to.nodes.get('rootC').x, from.nodes.get('rootC').y - to.nodes.get('rootC').y) < 1e-8,
        'C stays put as the subject arrives and as C′ adopts the IP');
    const ip = landed.nodes.get('matrixIP'), adopted = merged.nodes.get('matrixIP');
    for (const node of ip.descendants().filter(node => landed.nodes.has(getNodeId(node)))) {
      const next = merged.nodes.get(getNodeId(node));
      assert(next && Math.hypot(next.x - adopted.x - (node.x - ip.x), next.y - adopted.y - (node.y - ip.y)) < 1e-6,
        `${getNodeId(node)} keeps its place in the completed IP`);
    }
    assert(Math.abs(merged.nodes.get('declarativeFeatures').x - merged.nodes.get('matrixSubjectDP').x) > 200,
      'the C child and landed subject retain separate same-rank slots');
    immutable();
  });

  if (runs('arabic-relative-predicate/1', direction)) test(`${width}px ${direction}: Arabic builds the clause in its attachment position and keeps its lower witness there`, () => {
    const { frame, immutable } = setup('arabic-relative-predicate/1', width, height, direction);
    const completed = frame(43), clause = completed.nodes.get('matrix-t-complement');
    const members = clause.descendants().map(getNodeId);
    assert(!frame(32).nodes.has('matrix-pro'), 'the reservation cannot reveal the clause early');
    for (const number of [...Array.from({ length: 20 }, (_, i) => i + 33), 44, 43, 33]) {
      const current = frame(number);
      for (const id of members) {
        const visibleId = number >= 44 && id === 'matrix-pro' ? 'matrix-pro-trace' : id;
        const actual = current.nodes.get(visibleId);
        if (!actual) continue;
        const expected = completed.nodes.get(id);
        assert(Math.abs(actual.x - expected.x) < 1e-8, `frame ${number}: ${visibleId} keeps its reserved x`);
        assert(Math.abs(actual.y - expected.y) < 1e-8, `frame ${number}: ${visibleId} keeps its reserved rank`);
      }
      if (number < 44) assert(!current.nodes.has('matrix-pro-trace'), 'lower witness waits for its movement moment');
    }
    const movement = frame(44);
    assert(movement.nodes.has('matrix-pro-trace'));
    assert.notDeepEqual(point(movement.nodes.get('matrix-pro')), point(movement.nodes.get('matrix-pro-trace')),
      'the actual landing and lower occurrence still occupy separate positions');
    assert(movement.step.replayRelationLinks.some(link => link.priorSourceNodeId === 'matrix-pro'
      && link.witnessNodeId === 'matrix-pro-trace'), 'the owning trajectory remains at frame 44');
    immutable();
  });
}

const atom = id => ({ id, label: 'N' });
const fork = (id, ...children) => ({ id, label: 'P', children });
const ids = n => [n.id, ...(n.children ?? []).flatMap(ids)];
function fixture(option) {
  const source = () => fork('source', atom('word'));
  const before = fork('host', atom('head'), fork('pred', source(), fork('still', atom('bystander'))));
  const pred = fork('pred', atom('lower'), fork('still', atom('bystander')));
  const after = fork('wrapper', source(), fork('host', atom('head'), pred));
  if (option === 'wrong-parent') pred.children[0] = fork('other-parent', atom('lower'));
  if (option === 'reordered') pred.children.reverse();
  if (option === 'extra-child') pred.children.splice(1, 0, atom('extra'));
  const step = (canvas, move) => ({ replayCanvasData: canvas, replayVisibleNodeIds: ids(canvas), replayKind: move ? 'relation' : 'micro', ...(move ? {
    replayRelationIdentity: { stageIndex: 1, relationIndex: 0 },
    replayRelationLinks: [{ authoredRelationKey: '1:0', renderFamily: 'trajectory', priorSourceNodeId: 'source', witnessNodeId: 'lower', targetNodeId: 'source' }]
  } : {}) });
  const steps = [step(before, false), step(after, true)], link = steps[1].replayRelationLinks[0];
  if (option === 'stale') link.authoredRelationKey = '0:0';
  if (option === 'nonmovement') link.renderFamily = 'authored-anchor-link';
  if (option === 'structural') steps[1].replayKind = 'micro';
  if (option === 'same-id') {
    after.children[0].id = 'landing'; pred.children[0].id = 'source';
    steps[1].replayVisibleNodeIds = ids(after);
    link.witnessNodeId = 'source'; link.targetNodeId = 'landing';
  }
  const sourcePoint = { x: option === 'mirrored' ? -600 : 600, y: 600 };
  const witnessPoint = { ...sourcePoint };
  if (['moving-x', 'mutate-moving-to-fixed', 'later-fixed-reference'].includes(option)) witnessPoint.x += 40;
  if (option === 'moving-y') witnessPoint.y += 40;
  if (option === 'nonfinite') witnessPoint.x = NaN;
  const accepted = new Map([[before, new Map([['source', sourcePoint]])], [after, new Map([[link.witnessNodeId, witnessPoint]])]]);
  if (option === 'missing-boundary') accepted.delete(before);
  if (option === 'missing-point') accepted.get(after).clear();
  if (option === 'later-fixed-reference') {
    const later = structuredClone(after); steps.push(step(later, false));
    accepted.set(later, new Map([[link.witnessNodeId, { ...sourcePoint }]]));
  }
  const compose = prepareWorkspaceLifetimeContours(steps, undefined, undefined, undefined, undefined, 'ltr', option === 'missing-references' ? undefined : accepted);
  if (option === 'mutate-after-prepare') witnessPoint.x += 40;
  if (option === 'mutate-moving-to-fixed') witnessPoint.x = sourcePoint.x;
  const initial = compose(), preferred = new Map();
  for (const frame of initial) for (const c of frame.nodes.values()) preferred.set(c.incarnation, new Map([...c.members].map(([id, p]) => [id, { ...p }])));
  for (let i = 0; i < 2; i++) {
    const points = preferred.get(initial[i].nodes.get('host').incarnation);
    points.set('head', { x: i ? -1000 : -1500, y: 300 }); points.set('pred', { x: i ? 1000 : 1500, y: 300 });
    const inner = initial[i].nodes.get('pred'), slots = preferred.get(inner.incarnation);
    inner.children.forEach((child, index) => slots.set(child.id, { x: index ? 900 : i ? -300 : -900, y: 300 }));
  }
  return { steps, compose, preferred };
}
const dx = (shape, id) => shape.members.get(id).x - shape.members.get('head').x;
for (const option of [undefined, 'mirrored', 'mutate-after-prepare']) test(`stationary accepted witness keeps its source slot without copying source syntax: ${option ?? 'default'}`, () => {
  const f = fixture(option), input = JSON.stringify(f.steps), frames = f.compose(undefined, { inheritCurrentSlots: true, preferred: f.preferred });
  const a = frames[0].nodes.get('host'), b = frames[1].nodes.get('host');
  for (const id of ['still', 'bystander']) assert.ok(Math.abs(dx(a, id) - dx(b, id)) < 1e-6);
  assert.ok(Math.abs(dx(a, 'source') - dx(b, 'lower')) < 1e-6);
  assert.equal(frames[0].nodes.get('source').children.length, 1);
  assert.equal(frames[1].nodes.get('lower').children.length, 0);
  assert.equal(JSON.stringify(f.steps), input);
});
for (const option of ['stale', 'nonmovement', 'structural', 'wrong-parent', 'reordered', 'extra-child', 'same-id', 'missing-references', 'missing-boundary', 'missing-point', 'moving-x', 'moving-y', 'nonfinite', 'mutate-moving-to-fixed', 'later-fixed-reference']) test(`lower root cannot borrow the source slot through ${option}`, () => {
  const f = fixture(option);
  let frames;
  try { frames = f.compose(undefined, { inheritCurrentSlots: true, preferred: f.preferred }); }
  catch (error) { assert.match(String(error), /current slots|current ranks|clear/); return; }
  const a = frames[0].nodes.get('host'), b = frames[1].nodes.get('host');
  assert.ok(Math.abs(dx(a, 'source') - dx(b, f.steps[1].replayRelationLinks[0].witnessNodeId)) > 1);
});

describe('Receiving hosts', () => {
  function fixture(change={}) {
   const before=new Map([['p',['head','host']],['host',['still','source']],['source',['word']],['still',[]],['head',[]],['word',[]],['other',[]]]);
   const current=new Map([['p',['head','wrapper']],['wrapper',['host','source']],['host',['still','lower']],['source',['word']],['lower',[]],['still',[]],['head',[]],['word',[]],['other',[]]]);
   const step={replayKind:'relation',replayRelationIdentity:{stageIndex:1,relationIndex:0},replayRelationLinks:[{renderFamily:'trajectory',authoredRelationKey:'1:0',priorSourceNodeId:'source',witnessNodeId:'lower',targetNodeId:'source'}]};
   if(change.stale)step.replayRelationLinks[0].authoredRelationKey='0:0';
   if(change.structural)step.replayKind='micro';
   if(change.nonmovement)step.replayRelationLinks[0].renderFamily='authored-anchor-link';
   if(change.wrongSlot){before.set('p',['head','old']);before.set('old',['host']);}
   if(change.competing){before.get('p').push('other');current.get('wrapper').push('other');}
   if(change.unrelated){step.replayRelationLinks[0].priorSourceNodeId='other';}
   if(change.missingWitness)current.get('host').splice(1,1);
   if(change.preexistingWrapper)before.set('wrapper',[]);
   const topology=nodes=>{const parents=new Map([...nodes].flatMap(([id,children])=>children.map(child=>[child,id])));return{has:id=>nodes.has(id),parent:id=>parents.get(id),children:id=>nodes.get(id)??[],contains:(root,id)=>{for(let at=id;at;at=parents.get(at))if(at===root)return true;return false;}};};
   return {before,current,step,a:topology(before),b:topology(current)};
  }
  test('current extraction owns exactly the receiving host at its prior slot',()=>{const f=fixture();assert.deepEqual([...extractionReceivingHosts(f.step,f.a,f.b)],['host']);});
  for(const option of ['stale','structural','nonmovement','wrongSlot','competing','unrelated','missingWitness','preexistingWrapper'])test(`extraction host excludes ${option}`,()=>{const f=fixture({[option]:true});assert.deepEqual([...extractionReceivingHosts(f.step,f.a,f.b)],[]);});
  // A is genuinely moved; an independently reparented B is not part of that claim.
  test('one real movement cannot release an unrelated reparented subtree',()=>{
   const contour=(id,incarnation,children=[])=>({id,incarnation,members:new Map([[id,{x:0,y:0}],...children.flatMap((c,i)=>[...c.members].map(([id,p])=>[id,{x:p.x+200*i,y:p.y+300}]))]),children,obstacles:[],first:0,last:1});
   const a=contour('a',0),b=contour('b',1),oldA=contour('oldA',2,[a]),oldB=contour('oldB',3,[b]);
   const lower=contour('lower',4),newA=contour('newA',5,[a]),newB=contour('newB',6,[b]);
   const frames=[{step:{replayCanvasData:{},replayKind:'micro',operation:'ExternalMerge'},roots:[oldA,oldB]},{step:{replayCanvasData:{},replayKind:'relation',operation:'move A',replayRelationIdentity:{stageIndex:1,relationIndex:0},replayRelationLinks:[{authoredRelationKey:'1:0',renderFamily:'trajectory',priorSourceNodeId:'a',witnessNodeId:'lower',targetNodeId:'a'}]},roots:[lower,newA,newB]}];
   for(const frame of frames){frame.nodes=new Map();const visit=c=>{frame.nodes.set(c.id,c);c.children.forEach(visit);};frame.roots.forEach(visit);}
   const graph=rigidPoseGraph(frames);assert.equal(graph.conflicts.length,0);assert.ok(graph.constraints.some(c=>c.id==='b'));assert.ok(!graph.constraints.some(c=>c.id==='a'));
   const from=graph.union.find(graph.variables[0].get('oldB')),to=graph.union.find(graph.variables[1].get('newB'));
   assert.equal(from.group,to.group,'unrelated B remains point-locked');
  });
  function projectGraph(options={}){
   const shape=(id,incarnation,children=[])=>({id,incarnation,members:new Map([[id,{x:0,y:0}],...children.flatMap((c,i)=>[...c.members].map(([id,p])=>[id,{x:p.x+(i?500:-500),y:p.y+300}]))]),children,obstacles:[],first:0,last:1});
   const a=shape('a',1,[shape('word',2)]),b=shape('b',3),p=shape('p',4,[a,b]);
   const changed=options.material?shape('a',5,a.children):a,wrapper=shape('wrapper',6,[changed]),q=shape('p',7,[wrapper,b]);
   const first={step:{replayCanvasData:{},replayKind:'micro',operation:'LexicalSelect'},roots:[p]};
   const last={step:{replayCanvasData:{},replayKind:options.relation?'relation':'micro',operation:'Project',targetNodeId:options.wrongTarget?'other':'wrapper',sourceNodeIds:[options.wrongSource?'b':'a']},roots:[q]};
   for(const frame of [first,last]){frame.nodes=new Map();const visit=x=>{frame.nodes.set(x.id,x);x.children.forEach(visit);};frame.roots.forEach(visit);}
   if(options.existing){const priorWrapper=shape('wrapper',30);first.roots.push(priorWrapper);first.nodes.set('wrapper',priorWrapper);}
   if(options.wrongSlot){const old=shape('old',8,[a]);first.roots=[shape('p',9,[old,b])];first.nodes=new Map();const visit=x=>{first.nodes.set(x.id,x);x.children.forEach(visit);};first.roots.forEach(visit);}
   return rigidPoseGraph([first,last]);
  }
  test('exact unary Project permits rigid attachment while retaining unrelated child',()=>{const graph=projectGraph();assert.equal(graph.conflicts.length,0);assert.ok(graph.constraints.some(x=>x.id==='b'));assert.ok(!graph.constraints.some(x=>x.id==='a'));});
  for(const option of ['wrongTarget','wrongSource','relation','existing','material','wrongSlot'])test(`unary Project cannot exempt ${option}`,()=>{const graph=projectGraph({[option]:true});assert.ok(graph.constraints.some(x=>x.id==='a'||x.id==='word'));});
});

describe('Current slot identity', () => {
  const atom=(id,label=id)=>({id,label}),fork=(id,...children)=>({id,label:'P',children});
  const ids=n=>[n.id,...(n.children??[]).flatMap(ids)];
  const step=canvas=>({replayCanvasData:canvas,replayVisibleNodeIds:ids(canvas),replayFrameIndex:0,replayKind:'relation',operation:'feature valuation'});
  function prepare(steps,alter){const compose=prepareWorkspaceLifetimeContours(steps),initial=compose(),preferred=new Map();for(const frame of initial)for(const part of frame.nodes.values())preferred.set(part.incarnation,new Map([...part.members].map(([id,p])=>[id,{...p}])));alter(initial,preferred);return {compose,initial,preferred};}
  for(const field of ['label','word','silent'])test(`topology-stable ${field} update keeps its existing world position`,()=>{
   const old=fork('p',{id:'head',label:'H',word:'head',silent:false},fork('body',atom('word'))),next=structuredClone(old);next.children[0][field]=field==='silent'?true:'new';const steps=[step(old),step(next)],input=JSON.stringify(steps);
   const {compose,preferred}=prepare(steps,(frames,preferred)=>frames.forEach((frame,index)=>{const root=frame.nodes.get('p'),points=preferred.get(root.incarnation);points.set('head',{x:index?-250:-600,y:300});points.set('body',{x:600,y:300});}));
   const frames=compose(undefined,{inheritCurrentSlots:true,preferred}),graph=rigidPoseGraph(frames);assert.equal(graph.conflicts.length,0);
   const a=graph.union.find(graph.variables[0].get('p')),b=graph.union.find(graph.variables[1].get('p'));
   for(const id of ['head','body','word']){const x=frames[0].nodes.get('p').members.get(id),y=frames[1].nodes.get('p').members.get(id);assert.ok(Math.hypot(a.offset.x+x.x-b.offset.x-y.x,a.offset.y+x.y-b.offset.y-y.y)<1e-6);}
   assert.equal(JSON.stringify(steps),input);assert.notEqual(frames[0].nodes.get('head').incarnation,frames[1].nodes.get('head').incarnation);
  });
  function wrapperFixture(options={}){
   const head=atom('head'),body=fork('body',{id:'lower',label:'D',silent:true},atom('verb'));
   const before=fork('p',head,body),wrapper=fork('wrapper',head,body),after=fork('p',atom('high'),wrapper);
   if(options.label)wrapper.label='Different';
   if(options.reorder)wrapper.children.reverse();
   if(options.extra)wrapper.children.push(atom('extra'));
   if(options.changedChild){wrapper.children[1]=structuredClone(body);wrapper.children[1].label='Changed';}
   if(options.wrongParent)after.children[1]=fork('newParent',wrapper);
   const forest=children=>({id:'forest',label:'Workspace',replayOrigin:{kind:'workspace'},children});
   let a=before,b=after;
   if(options.existing)a=forest([before,atom('wrapper')]);
   if(options.sourceOutside){a=forest([before,atom('outside')]);b=forest([after,atom('outside')]);}
   if(options.witnessOutside)b=forest([after,atom('otherLower')]);
   const next=step(b);next.operation='movement';next.replayKind=options.structural?'micro':'relation';next.replayRelationIdentity={stageIndex:1,relationIndex:0};next.replayRelationLinks=[{renderFamily:options.nonmovement?'authored-anchor-link':'trajectory',authoredRelationKey:options.stale?'0:0':'1:0',priorSourceNodeId:options.sourceOutside?'outside':'lower',witnessNodeId:options.witnessOutside?'otherLower':'lower',targetNodeId:'high'}];
   const steps=[step(a),next];const setup=prepare(steps,(frames,preferred)=>{const p=preferred.get(frames[0].nodes.get('p').incarnation);p.set('head',{x:-600,y:300});p.set('body',{x:600,y:300});const w=preferred.get(frames[1].nodes.get('wrapper').incarnation);w.set('head',{x:-300,y:300});w.set('body',{x:300,y:300});});return {steps,...setup};
  }
  for (const option of ['unchanged', 'label', 'changedChild']) test(`current owned wrapper retains the old fork slots across ${option} material`, () => {
   const f = wrapperFixture({ [option]: true }), input = JSON.stringify(f.steps);
   const frames = f.compose(undefined, { inheritCurrentSlots: true, preferred: f.preferred });
   const before = frames[0].nodes.get('p'), wrapper = frames[1].nodes.get('wrapper');
   for (const child of before.children) {
    assert.deepEqual(before.members.get(child.id), wrapper.members.get(child.id));
    if (option === 'changedChild' && child.id === 'body') assert.notEqual(child, frames[1].nodes.get(child.id));
    else assert.equal(child, frames[1].nodes.get(child.id));
   }
   assert.notEqual(before.incarnation, wrapper.incarnation);
   assert.equal(rigidPoseGraph(frames).conflicts.length, 0);
   assert.equal(JSON.stringify(f.steps), input);
  });
  for(const option of ['stale','structural','nonmovement','reorder','extra','wrongParent','existing','sourceOutside','witnessOutside'])test(`wrapper cannot inherit an old fork through ${option}`,()=>{const f=wrapperFixture({[option]:true});assert.throws(()=>f.compose(undefined,{inheritCurrentSlots:true,preferred:f.preferred}));});

  test('topology-stable shell may recenter around its owned changing descendant while bystanders stay fixed',()=>{
   const forest=children=>({id:'forest',label:'Workspace',replayOrigin:{kind:'workspace'},children});
   const prior=fork('outer',fork('p',{id:'head',label:'H',word:'verb'},fork('body',atom('word'))),atom('other'));
   const current=structuredClone(prior);current.children[0].children[0].silent=true;
   const before=step(forest([prior])),after=step(forest([current,atom('high')]));
   after.replayRelationIdentity={stageIndex:1,relationIndex:0};after.replayRelationLinks=[{renderFamily:'trajectory',authoredRelationKey:'1:0',priorSourceNodeId:'head',witnessNodeId:'head',targetNodeId:'high'}];
   const steps=[before,after],input=JSON.stringify(steps);
   const {compose,preferred}=prepare(steps,(frames,prefs)=>frames.forEach((frame,index)=>{
    const points=prefs.get(frame.nodes.get('p').incarnation);points.set('head',{x:index?-200:-600,y:300});points.set('body',{x:600,y:300});
    const outer=prefs.get(frame.nodes.get('outer').incarnation);outer.set('p',{x:-1500,y:300});outer.set('other',{x:1500,y:300});
   }));
   const frames=compose(undefined,{inheritCurrentSlots:true,preferred}),graph=rigidPoseGraph(frames);assert.equal(graph.conflicts.length,0);
   const a=graph.union.find(graph.variables[0].get('outer')),b=graph.union.find(graph.variables[1].get('outer'));
   for(const id of ['body','word','other']){const x=frames[0].nodes.get('outer').members.get(id),y=frames[1].nodes.get('outer').members.get(id);assert.ok(Math.hypot(a.offset.x+x.x-b.offset.x-y.x,a.offset.y+x.y-b.offset.y-y.y)<1e-6);}
   assert.equal(JSON.stringify(steps),input);
  });
});

describe('Workspace merge order', () => {
  const atom = (id, word) => ({ id, label: 'N', word });
  const branch = (id, children) => ({ id, label: 'XP', children });
  function fixture(left) {
    const host = () => branch('opaque/host', [atom('opaque/a', 'alpha'), atom('opaque/b', 'beta')]);
    const incoming = () => branch('opaque/incoming', [atom('opaque/c', 'gamma')]);
    const root = child => branch('opaque/root', [child]);
    const stage = workspaceForest => ({ statement: 'Construct the current objects.', stageRecord: 'Current syntax.', relations: [], workspaceForest });
    return {
      sentence: 'alpha beta gamma', inputTokens: ['alpha', 'beta', 'gamma'],
      derivationStages: [stage(left ? [root(host()), incoming()] : [incoming(), root(host())]),
        stage([root(branch('opaque/join', left ? [incoming(), host()] : [host(), incoming()]))])],
    };
  }

  function orderSeeds({ relation = false, target = 'join', sourceNodeIds = ['incoming', 'host'],
    incomingOwner = false, changedWord = false, reversedPeers = false } = {}) {
    const host = () => branch('host', [atom('word', 'same')]);
    const incoming = after => atom('incoming', after && changedWord ? 'changed' : 'same');
    const canvases = [branch('forest', [branch('root', [atom('peer', 'fixed'), host()]),
      incomingOwner ? branch('other', [incoming(false)]) : incoming(false)]),
    branch('forest', [branch('root', reversedPeers ? [branch('join', [incoming(true), host()]), atom('peer', 'fixed')]
      : [atom('peer', 'fixed'), branch('join', [incoming(true), host()])])])];
    const scenes = canvases.map((canvas, index) => {
      const root = d3.hierarchy(canvas); applyVizIds(root);
      const nodes = root.descendants().filter(node => getNodeId(node) !== 'forest');
      for (const node of nodes) Object.assign(node, {
        x: getNodeId(node) === 'incoming' ? index ? 100 : 1000 : getNodeId(node) === 'peer' ? 0 : index ? 700 : 400,
        y: node.depth * 100,
      });
      return { canvas, nodes: new Map(nodes.map(node => [getNodeId(node), node])), coordinates: new Map(), size: [1400, 1000],
        step: { replayKind: relation ? 'relation' : 'micro', operation: 'ExternalMerge', targetNodeId: target, sourceNodeIds } };
    });
    return workspaceComponentLifetimeSeeds(scenes, new Map(scenes.map(scene => [scene.canvas, scene.coordinates])),
      scene => [...scene.nodes.values()], 'merge-order');
  }

  test('a side reversal reserves the complete unique ordinary join', () => {
    assert.deepEqual(orderSeeds(), [{ index: 1, rootId: 'join', attachment: 'order' }]);
  });
  for (const [name, options] of [
    ['authored movement', { relation: true }], ['stale target', { target: 'root' }],
    ['unproved inputs', { sourceNodeIds: ['incoming', 'unrelated'] }], ['already connected input', { incomingOwner: true }],
    ['changed material', { changedWord: true }], ['reordered existing peers', { reversedPeers: true }],
  ]) test(`${name} cannot reserve an ordinary merge order`, () => assert.deepEqual(orderSeeds(options), []));

  test('a reversed join cannot widen an already completed receiving tree', () => {
    const host = () => branch('host', [branch('a', []), branch('b', [])]);
    const forest = children => ({ ...branch('forest', children), replayOrigin: { kind: 'workspace' } });
    const before = forest([branch('root', [branch('peer', []), host()]), branch('incoming', [])]);
    const after = forest([branch('root', [branch('peer', []), branch('join', [branch('incoming', []), host()])])]);
    const points = (values) => new Map(Object.entries(values).map(([id, [x, y]]) => [id, { x, y }]));
    const original = new Map([
      [before, points({ root: [800, 0], peer: [0, 400], host: [1600, 400], a: [1200, 800], b: [2000, 800], incoming: [5000, 0] })],
      [after, points({ root: [2250, 0], peer: [0, 400], join: [4500, 400], incoming: [3000, 800], host: [6000, 800], a: [5600, 1200], b: [6400, 1200] })],
    ]);
    const steps = [before, after, after].map((canvas, index) => {
      const tree = d3.hierarchy(canvas); applyVizIds(tree);
      return { replayCanvasData: canvas, replayVisibleNodeIds: tree.descendants().map(getNodeId).filter(id => id !== 'forest'),
        replayFrameIndex: index ? 1 : 0, replayStageStepIndex: index === 2 ? 1 : 0,
        replayKind: index === 1 ? 'micro' : 'macro', operation: index === 1 ? 'ExternalMerge' : 'Stage Record',
        targetNodeId: 'join', sourceNodeIds: ['incoming', 'host'] };
    });
    const size = [10000, 2000];
    const result = reserveWorkspaceAttachments({ steps, sizes: new Map([[0, size], [1, size]]), direction: 'ltr',
      coordinatesForStage: stage => new Map([[stage ? after : before, original.get(stage ? after : before)]]) });
    const tree = d3.hierarchy(before); applyVizIds(tree);
    const nodes = new Map(layoutSyntaxTree(tree, size, 'ltr', result.get(before), new Set(steps[0].replayVisibleNodeIds))
      .descendants().map(node => [getNodeId(node), node]));
    const xs = visibleComponentNodes(nodes.get('root'), nodes).map(node => node.x);
    assert(Math.max(...xs) - Math.min(...xs) <= 2000, 'future attachment space must not stretch the existing fork');
    assert.equal(nodes.get('a').x, 1200, 'the unsafe reservation retains the accepted component positions');
  });

  for (const left of [true, false]) for (const direction of ['ltr', 'rtl']) {
    test(`nested merge reserves the eventual ${left ? 'left' : 'right'} daughter (${direction})`, () => {
      const input = fixture(left), authored = JSON.stringify(input);
      const replay = prepareReplay({ ...input, includePlayback: true }), steps = replay.playbackSteps;
      const groups = buildStageLayoutGroups(steps, replay.replayDerivationFrames);
      const sizeFor = stage => stageTreeLayoutSize(steps, stage, 1600, 1000, groups);
      const scenes = steps.map(step => {
        const size = sizeFor(step.replayFrameIndex), tree = d3.hierarchy(step.replayCanvasData);
        applyVizIds(tree);
        const visible = new Set(step.replayVisibleNodeIds);
        const coordinates = buildStageCoordinateReservations(steps, step.replayFrameIndex, size, sizeFor, direction).get(step.replayCanvasData);
        return new Map(layoutSyntaxTree(tree, size, direction, coordinates, visible).descendants()
          .filter(node => visible.has(getNodeId(node))).map(node => [getNodeId(node), node]));
      });
      const join = steps.findIndex(step => step.operation === 'ExternalMerge' && step.targetNodeId === 'opaque/join');
      assert(join > 0);
      const before = scenes[join - 1], after = scenes[join], host = after.get('opaque/host');
      for (const member of visibleComponentNodes(host, after)) {
        const id = getNodeId(member), old = before.get(id);
        assert(Math.abs((old.x - before.get('opaque/host').x) - (member.x - host.x)) < 1e-6,
          `${id} changes the existing horizontal branch shape`);
        assert(Math.abs((old.y - before.get('opaque/host').y) - (member.y - host.y)) < 1e-6,
          `${id} changes the existing branch shape`);
        for (let index = 0; index < join; index++) {
          const earlier = scenes[index].get(id);
          if (earlier) assert(Math.abs(earlier.x - old.x) < 1e-6, `${id} defers the jump to frame ${index + 1}`);
        }
      }
      const a = before.get('opaque/incoming').x - before.get('opaque/host').x;
      const b = after.get('opaque/incoming').x - host.x;
      assert(a * b > 0, 'the waiting object starts on its eventual side');
      assert(!before.has('opaque/join'), 'reserved space never reveals the future wrapper');
      assert.equal(JSON.stringify(input), authored, 'authored syntax remains unchanged');
    });
  }
});

describe('Consistent workspace placement', () => {
  const stringify = value => JSON.stringify(value, (_, item) => item instanceof Map ? [...item] : item);
  function fixture({ prefix = '', unary = false, direction = 'ltr', stationary = false, wordChange = false, silentChange = false } = {}) {
      const id = value => prefix + value;
      const leaf = (name, word) => ({ id: id(name), label: word, word });
      const branch = () => ({ id: id('root'), label: 'XP', children: [unary ? { id: id('left'), label: 'X′', children: [leaf('leftWord', 'one')] } : leaf('left', 'one'), leaf('right', 'two')] });
      const first = { id: id('forest'), label: 'Workspace', replayOrigin: { kind: 'workspace' }, children: [branch()] };
      const second = structuredClone(first);
      second.children.push(leaf('fresh', 'new'));
      if (wordChange)
          second.children[0].children[1].word = 'changed';
      if (silentChange)
          second.children[0].children[1].silent = true;
      const original = [first, second];
      const render = (scene, reservations) => {
          const root = d3.hierarchy(scene.canvas);
          applyVizIds(root);
          const visible = new Set(scene.step.replayVisibleNodeIds);
          return layoutSyntaxTree(root, scene.size, direction, reservations, visible).descendants().filter(node => visible.has(getNodeId(node)));
      };
      const baseline = new Map();
      const scenes = original.map((canvas, index) => {
          const root = d3.hierarchy(canvas);
          applyVizIds(root);
          const nodes = root.descendants().filter(node => node.data.replayOrigin?.kind !== 'workspace');
          const step = { replayCanvasData: canvas, replayVisibleNodeIds: nodes.map(getNodeId), replayKind: 'micro', replayFrameIndex: index, replayStageStepIndex: index, operation: 'LexicalSelect', targetNodeId: id(index ? 'fresh' : 'root') };
          const x = index && !stationary ? 1000 : 0;
          const points = new Map([[id('root'), { x, y: 0 }], [id('left'), { x: x - 300, y: 300 }], [id('right'), { x: x + 300, y: 300 }], [id('fresh'), { x: 2500, y: 0 }]]);
          if (unary)
              points.set(id('leftWord'), { x: x - 300, y: 600 });
          const scene = { step, canvas, size: [4000, 1200], nodes: new Map(), coordinates: points };
          scene.nodes = new Map(render(scene, points).map(node => [getNodeId(node), node]));
          baseline.set(canvas, points);
          return scene;
      });
      return { id, scenes, baseline, render, original, direction };
  }
  function run(input, metrics) { return planCoherentWorkspace({ scenes: input.scenes, baseline: input.baseline, direction: input.direction, render: input.render, metrics }); }
  function current(input, result, index) { return new Map(input.render(input.scenes[index], result.coordinates.get(input.scenes[index].canvas)).map(node => [getNodeId(node), node])); }
  test('a renderer rejection at native-rank stopping continues refinement and retained-plan fallback', () => {
      const ordinary = fixture();
      ordinary.scenes.forEach(scene => { scene.currentRowHeight = 210; });
      const accepted = run(ordinary);
      assert.equal(accepted.diagnostic.status, 'resolved');
      const input = fixture();
      input.scenes.forEach(scene => { scene.currentRowHeight = 210; });
      const render = input.render;
      let rejected = false, replacementCalls = 0;
      input.render = (scene, reservations) => {
          const nodes = render(scene, reservations);
          if (reservations !== input.baseline.get(scene.canvas)) {
              replacementCalls++;
              if (!rejected) { rejected = true; nodes.find(node => getNodeId(node) === 'root').x += 1; }
          }
          return nodes;
      };
      const result = run(input);
      assert.equal(result.diagnostic.status, 'resolved');
      assert.equal(rejected, true);
      assert.ok(replacementCalls > input.scenes.length, 'the rejected render must not end the search');
      assert.ok(result.diagnostic.evaluations > accepted.diagnostic.evaluations, 'remaining proposals still run');
      assert.deepEqual([...result.coordinates.values()].map(map => [...map]), [...accepted.coordinates.values()].map(map => [...map]));
  });
  for (const direction of ['ltr', 'rtl'])
      for (const unary of [false, true])
          test(`retains current syntax across unrelated selection (${direction}, unary=${unary})`, () => {
              const input = fixture({ direction, unary }), source = stringify(input.original), maps = stringify(input.baseline), result = run(input);
              assert.equal(result.diagnostic.status, 'resolved');
              assert.equal(result.diagnostic.reflows.length, 1);
              const a = current(input, result, 0), b = current(input, result, 1);
              for (const [id, node] of a) {
                  assert.equal(b.get(id).x, node.x);
                  assert.equal(b.get(id).y, node.y);
              }
              assert.equal(stringify(input.original), source);
              assert.equal(stringify(input.baseline), maps);
          });
  for (const direction of ['ltr', 'rtl'])
      test(`opaque renaming preserves geometry (${direction})`, () => {
          const original = fixture({ direction, unary: true }), renamed = fixture({ direction, unary: true, prefix: 'arbitrary-name/' }), a = run(original), b = run(renamed);
          assert.equal(a.diagnostic.status, 'resolved');
          assert.equal(b.diagnostic.status, 'resolved');
          for (let i = 0; i < 2; i++)
              for (const [id, p] of current(original, a, i)) {
                  const other = current(renamed, b, i).get('arbitrary-name/' + id);
                  assert.deepEqual({ x: other.x, y: other.y }, { x: p.x, y: p.y });
              }
      });
  test('valid plans return by identity before metric or contour work', () => {
      const input = fixture({ stationary: true });
      const fail = () => { throw Error('must not measure'); };
      const result = run(input, { measureCategoryText: fail, measureTreeInk: fail, measureTreeLabel: fail });
      assert.equal(result.coordinates, input.baseline);
      assert.equal(result.diagnostic.status, 'unchanged');
      assert.equal(result.diagnostic.evaluations, 0);
  });
  for (const field of ['wordChange', 'silentChange'])
      test(`authored ${field} starts a distinct material lifetime`, () => {
          const input = fixture({ [field]: true, stationary: true }), result = run(input);
          assert.equal(result.coordinates, input.baseline);
          assert.equal(result.diagnostic.status, 'unchanged');
      });
  test('a shared canvas with incompatible reflected stage sizes is explicitly infeasible', () => {
      const input = fixture({ direction: 'rtl' }), shared = input.scenes[1].canvas, points = input.scenes[1].coordinates;
      input.scenes[0].canvas = shared;
      input.scenes[0].step.replayCanvasData = shared;
      input.scenes[0].coordinates = points;
      input.scenes[1].size = [5000, 1200];
      input.baseline = new Map([[shared, points]]);
      input.scenes.forEach(scene => scene.nodes = new Map(input.render(scene, points).map(node => [getNodeId(node), node])));
      const source = stringify(input.original), maps = stringify(input.baseline), result = run(input);
      assert.equal(result.diagnostic.status, 'infeasible');
      assert.equal(result.coordinates, input.baseline);
      assert.equal(stringify(input.original), source);
      assert.equal(stringify(input.baseline), maps);
  });
  for (const field of ['word', 'silent'])
      test(`unowned PF ${field} keeps its loose component fixed during another repair`, () => {
          const input = fixture();
          input.original.forEach((canvas, index) => {
              canvas.children.push({ id: 'spoken', label: 'spoken', word: index && field === 'word' ? 'spoken differently' : 'spoken', ...(field === 'silent' ? { silent: Boolean(index) } : {}) });
              const scene = input.scenes[index];
              scene.step.replayVisibleNodeIds.push('spoken');
              scene.coordinates.set('spoken', { x: 2500 + index * 300, y: 900 });
              if (index) {
                  scene.step.replayKind = 'relation';
                  scene.step.operation = 'PF';
              }
              scene.nodes = new Map(input.render(scene, scene.coordinates).map(node => [getNodeId(node), node]));
          });
          const source = stringify(input.original), result = run(input);
          assert.equal(result.diagnostic.status, 'resolved');
          const a = current(input, result, 0).get('spoken'), b = current(input, result, 1).get('spoken');
          assert.equal(a.x, b.x);
          assert.equal(a.y, b.y);
          assert.equal(stringify(input.original), source);
      });
  test('repair keeps actual owned movement separate from unowned stationary syntax', () => {
      const input = fixture();
      input.original[0].children.push({ id: 'source', label: 'N', word: 'spoken source' });
      input.original[1].children.push({ id: 'source', label: 'N', word: 'lower copy' }, { id: 'landing', label: 'N', word: 'spoken source' });
      for (const [index, scene] of input.scenes.entries()) {
          scene.step.replayVisibleNodeIds.push('source');
          scene.coordinates.set('source', { x: 500, y: 900 });
          if (index) {
              scene.step.replayVisibleNodeIds.push('landing');
              scene.coordinates.set('landing', { x: 2500, y: 900 });
              scene.step.replayKind = 'relation';
              scene.step.replayRelationIdentity = { stageIndex: 1, relationIndex: 0 };
              scene.step.replayRelationLinks = [{ authoredRelationKey: '1:0', renderFamily: 'trajectory', priorSourceNodeId: 'source', witnessNodeId: 'source', targetNodeId: 'landing' }];
          }
          scene.nodes = new Map(input.render(scene, scene.coordinates).map(node => [getNodeId(node), node]));
      }
      const source = stringify(input.original), result = run(input);
      assert.equal(result.diagnostic.status, 'resolved');
      const before = current(input, result, 0), after = current(input, result, 1);
      for (const id of ['root', 'left', 'right'])
          assert.deepEqual({ x: before.get(id).x, y: before.get(id).y }, { x: after.get(id).x, y: after.get(id).y });
      assert.ok(Math.hypot(after.get('landing').x - before.get('source').x, after.get('landing').y - before.get('source').y) > 1);
      assert.equal(before.get('source').data.word, 'spoken source');
      assert.equal(after.get('source').data.word, 'lower copy');
      assert.equal(stringify(input.original), source);
  });

  for (const [name, kind, key] of [
      ['current trajectory', 'trajectory', '1:0'],
      ['stale trajectory', 'trajectory', '0:0'],
      ['nonmovement relation', 'authored-anchor-link', '1:0'],
  ]) test(`only exact current movement may exempt the observed root (${name})`, () => {
      const input = fixture();
      const step = input.scenes[1].step;
      step.replayKind = 'relation';
      step.replayRelationIdentity = { stageIndex: 1, relationIndex: 0 };
      step.replayRelationLinks = [{ authoredRelationKey: key, renderFamily: kind,
          priorSourceNodeId: 'root', witnessNodeId: 'root', targetNodeId: 'fresh' }];
      const result = run(input);
      if (name === 'current trajectory') {
          assert.equal(result.diagnostic.status, 'unchanged');
          assert.equal(result.coordinates, input.baseline);
      } else {
          assert.equal(result.diagnostic.status, 'resolved');
          const before = current(input, result, 0).get('root');
          const after = current(input, result, 1).get('root');
          assert.deepEqual({ x: before.x, y: before.y }, { x: after.x, y: after.y });
      }
  });
});
