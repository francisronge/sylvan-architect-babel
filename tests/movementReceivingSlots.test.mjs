import assert from 'node:assert/strict';
import fs from 'node:fs';
import test, { describe } from 'node:test';
import * as d3 from 'd3';
import { prepareReplay } from '../replay/prepareReplay.ts';
import * as coordinates from '../replay/stageCoordinates.ts';
import {
  buildStageCoordinateReservations,
  alignmentImprovesMotion,
  slotsReduceMotion
} from '../replay/stageCoordinates.ts';
import * as camera from '../replay/stageCamera.ts';
import { buildStageLayoutGroups, stageTreeLayoutSize } from '../replay/stageCamera.ts';
import * as layout from '../replay/treeLayout.ts';
import { layoutSyntaxTree } from '../replay/treeLayout.ts';
import * as display from '../replay/displayIdentity.ts';
import { applyVizIds, getNodeId } from '../replay/displayIdentity.ts';
import { workspaceContinuityReflows } from '../replay/workspaceShapeReflows.ts';
import {
  constructionReceivingAttachments,
  movementReceivingAttachments,
  movementReceivingHosts
} from '../replay/workspaceReceivingHost.ts';
import { directionsFor } from './helpers/rtlMirror.mjs';
import { withStructuralMovement } from './helpers/structuralMovementSwitch.mjs';
import { layoutReplayFrames } from '../scripts/replayFrameLayout.mjs';
import { motionFrame, replayMotionFaults } from '../scripts/replayMotionContinuity.mjs';
import { retainMovementSourceSlots } from '../replay/movementSourceContinuity.ts';
import { treeInkObstacles } from '../replay/treeInkGeometry.ts';
import { overlapsKept } from '../replay/waitingSlots.ts';
import { collisionAreas } from '../replay/workspaceComponentLifetime.ts';

const record = JSON.parse(fs.readFileSync(new URL('../fixtures/replay-regressions/receiving-head-slot.json', import.meta.url)));
const close = (a,b,message) => assert(Math.abs(a-b)<1e-6,`${message}: ${a} vs ${b}`);
function setup(input,width,height,direction) {
  const steps=prepareReplay({...input,includePlayback:true}).playbackSteps;
  const groups=buildStageLayoutGroups(steps,input.derivationStages);
  const sizes=new Map(input.derivationStages.map((_,i)=>[i,stageTreeLayoutSize(steps,i,width,height,groups)]));
  const points=new Map([...sizes].flatMap(([i,size])=>[...buildStageCoordinateReservations(steps,i,size,i=>sizes.get(i),direction)]));
  const render=(step,p)=>{const root=d3.hierarchy(step.replayCanvasData);applyVizIds(root);const v=new Set(step.replayVisibleNodeIds);return layoutSyntaxTree(root,sizes.get(step.replayFrameIndex),direction,p,v).descendants().filter(n=>v.has(getNodeId(n))&&!n.data.replayLayoutOnly&&n.data.replayOrigin?.kind!=='workspace');};
  const scenes=steps.map(step=>({step,canvas:step.replayCanvasData,nodes:new Map(render(step,points.get(step.replayCanvasData)).map(n=>[getNodeId(n),n]))}));
  assert.deepEqual(workspaceContinuityReflows(scenes,points,(s,p)=>render(s.step,p)),[]);
  return {steps,scenes};
}
// Right to left this runs only for a record whose layout is not the reflection of
// its left-to-right layout (tests/helpers/rtlMirror.mjs).
for(const direction of directionsFor('replay-regressions/receiving-head-slot.json#'))test(`${direction}: successive movement wrappers retain the same outer attachment slot`,()=>{
  const original=JSON.stringify(record),{steps,scenes}=setup(record,1600,948,direction);
  const before=scenes[25].nodes,after=scenes[26].nodes;
  assert.equal(steps[26].replayKind,'relation');
  assert(!before.has('cliticizedI'));assert(after.has('cliticizedI'));
  close(before.get('finiteHost').x,after.get('cliticizedI').x,'the existing host occupies the new outer parent slot');
  close(before.get('finiteHost').y,after.get('cliticizedI').y,'the outer attachment row is retained');
  for(const frame of [22,23,24,25])for(const id of ['matrixIP','matrixIbar','giuliaNP','matrixVP']) {
    close(scenes[frame].nodes.get(id).x,after.get(id).x,`${id} does not reserve a later horizontal gap`);
    close(scenes[frame].nodes.get(id).y,after.get(id).y,`${id} keeps its row`);
  }
  for(const id of ['want','finiteI','want::__leaf'])for(const zoom of [0.4,1,2]){
    close((before.get(id).x-before.get('finiteHost').x)*zoom,(after.get(id).x-after.get('finiteHost').x)*zoom,'the compound keeps its whole interior under zoom');
    close(before.get(id).y-before.get('finiteHost').y,after.get(id).y-after.get('finiteHost').y,'the compound translates rigidly');
  }
  assert.equal(before.get('object').data.word,'lo','source pronunciation is retained');
  assert(!before.has('objectTrace'));assert(after.has('objectTrace'));
  assert.equal(JSON.stringify(record),original,'authored syntax and claims stay unchanged');
});

test('opaque occurrence IDs retain the same receiving-slot geometry',()=>{
  const ids=new Set();const visit=n=>{ids.add(n.id);n.children?.forEach(visit);};record.derivationStages.forEach(s=>s.workspaceForest.forEach(visit));
  const renamed=JSON.parse(JSON.stringify(record,(_,v)=>typeof v==='string'&&ids.has(v)?`opaque/${v}`:v));
  const a=setup(record,1600,948,'ltr'),b=setup(renamed,1600,948,'ltr');
  a.scenes.forEach((scene,i)=>{for(const[id,node]of scene.nodes){const other=b.scenes[i].nodes.get('opaque/'+id);assert(other);close(node.x,other.x,'ID-independent x');close(node.y,other.y,'ID-independent y');}});
});

const ordinaryWrapper = JSON.parse(fs.readFileSync(new URL('../fixtures/replay-regressions/head-movement-ordinary-wrapper.json', import.meta.url)));
// Right to left this runs only for a record whose layout is not the reflection of
// its left-to-right layout (tests/helpers/rtlMirror.mjs).
for (const direction of directionsFor('replay-regressions/head-movement-ordinary-wrapper.json#')) {
  test(`${direction}: movement followed by an ordinary wrapper uses one outer receiving slot`, () => {
    const original = JSON.stringify(ordinaryWrapper), { steps, scenes } = setup(ordinaryWrapper, 1600, 948, direction);
    const before = scenes[21].nodes, movement = scenes[22].nodes, merge = scenes[23].nodes;
    assert.equal(steps[22].replayKind, 'relation');
    assert.equal(steps[23].operation, 'ExternalMerge');
    for (const axis of ['x', 'y']) {
      close(before.get('i_infl')[axis], movement.get('i_finite')[axis], 'the bare receiver occupies the complete landing slot');
      close(movement.get('i_finite')[axis], merge.get('i_complex')[axis], 'the later ordinary wrapper retains that outer slot');
      close(before.get('i_pro')[axis], merge.get('i_pro')[axis], 'the unrelated subject stays stationary');
    }
    assert.equal(before.get('i_v').data.word, 'vive');
    assert(!before.has('i_finite') && !before.has('i_complex') && !before.has('i_vtrace'));
    assert(movement.has('i_finite') && movement.has('i_vtrace') && !movement.has('i_complex'));
    for (const id of ['i_v', 'i_infl', 'i_v::__leaf']) for (const zoom of [0.4, 1, 2]) {
      close((movement.get(id).x - movement.get('i_finite').x) * zoom,
        (merge.get(id).x - merge.get('i_finite').x) * zoom, 'ordinary merge translates the complete compound rigidly');
      close(movement.get(id).y - movement.get('i_finite').y,
        merge.get(id).y - merge.get('i_finite').y, 'the compound keeps its internal ranks');
    }
    const receivingX = before.get('i_infl').x;
    for (const scene of scenes.slice(0, 22)) if (scene.nodes.has('i_infl'))
      close(scene.nodes.get('i_infl').x, receivingX, 'construction uses the same receiving slot throughout its lifetime');
    assert.equal(JSON.stringify(ordinaryWrapper), original, 'authored syntax, relation order and words are preserved');
  });
}

test('the combined receiving lifetime does not depend on occurrence-ID spelling', () => {
  const ids = new Set();
  const visit = n => { ids.add(n.id); n.children?.forEach(visit); };
  ordinaryWrapper.derivationStages.forEach(stage => stage.workspaceForest.forEach(visit));
  const renamed = JSON.parse(JSON.stringify(ordinaryWrapper, (_, value) =>
    typeof value === 'string' && ids.has(value) ? `opaque/${value}` : value));
  const a = setup(ordinaryWrapper, 1600, 948, 'ltr'), b = setup(renamed, 1600, 948, 'ltr');
  a.scenes.forEach((scene, i) => { for (const [id, node] of scene.nodes) {
    const other = b.scenes[i].nodes.get('opaque/' + id); assert(other);
    close(node.x, other.x, 'ID-independent x'); close(node.y, other.y, 'ID-independent y');
  } });
});

// Right to left this runs only for a record whose layout is not the reflection of
// its left-to-right layout (tests/helpers/rtlMirror.mjs).
for (const direction of directionsFor('replay-regressions/ordinary-receiving-width-control.json#')) test(`${direction}: ordinary wrappers preserve an already compact movement receiver`, () => {
  const control = JSON.parse(fs.readFileSync(new URL('../fixtures/replay-regressions/ordinary-receiving-width-control.json', import.meta.url)));
  const { scenes } = setup(control, 1600, 948, direction), before = scenes[21].nodes;
  const receivingTree = before.get('p_ip').descendants().filter(node => before.has(getNodeId(node)));
  const xs = receivingTree.map(node => node.x);
  assert(Math.max(...xs) - Math.min(...xs) <= 2426.976378643945 + 1e-6,
    'a later ordinary wrapper must not undo the earlier accepted movement contraction');
});

function topology(rows){const map=new Map(rows),parents=new Map(rows.flatMap(([id,children])=>children.map(child=>[child,id])));return {has:id=>map.has(id),parent:id=>parents.get(id),children:id=>map.get(id)??[],contains:(root,id)=>{for(let x=id;x;x=parents.get(x))if(x===root)return true;return false;}};}

test('ordinary receiving slots require the exact new wrapper, sources and sole retained child', () => {
  const before = topology([['root', ['host', 'peer']], ['host', ['word']], ['word', []], ['peer', []], ['input', []]]);
  const after = topology([['root', ['wrapper', 'peer']], ['wrapper', ['input', 'host']], ['host', ['word']], ['word', []], ['peer', []], ['input', []]]);
  const step = { replayKind: 'micro', operation: 'ExternalMerge', targetNodeId: 'wrapper', sourceNodeIds: ['input', 'host'] };
  assert.deepEqual(constructionReceivingAttachments(step, before, after, () => true), [{ host: 'host', wrapper: 'wrapper' }]);
  assert.deepEqual(constructionReceivingAttachments(step, before, after, () => false), []);
  for (const patch of [{ replayKind: 'relation' }, { operation: 'Project' }, { targetNodeId: 'unrelated' },
    { sourceNodeIds: [] }, { sourceNodeIds: ['host', 'host'] }, { sourceNodeIds: ['other', 'host'] }])
    assert.deepEqual(constructionReceivingAttachments({ ...step, ...patch }, before, after, () => true), []);
  const attachedInput = topology([['root', ['host', 'peer']], ['host', ['word']], ['word', []], ['peer', ['input']], ['input', []]]);
  assert.deepEqual(constructionReceivingAttachments(step, attachedInput, after, () => true), [], 'a source inside another subtree cannot borrow the slot');
  assert.deepEqual(constructionReceivingAttachments(step, after, after, () => true), [], 'an existing wrapper is not a new receiving boundary');
});
for(const count of [0,1,2,3])test(`receiving slots recognize arbitrary interior branching: ${count} daughters`,()=>{
  const members=Array.from({length:count},(_,i)=>'member'+i),leaves=members.map(id=>[id,[]]);
  const before=topology([['root',['host','source']],['host',members],['source',[]],...leaves]);
  const after=topology([['root',['wrapper','lower']],['wrapper',['landing','host']],['landing',[]],['host',members],['lower',[]],...leaves]);
  const step={replayKind:'relation',replayRelationIdentity:{stageIndex:1,relationIndex:0},replayRelationLinks:[{authoredRelationKey:'1:0',movementTransition:true,priorSourceNodeId:'source',witnessNodeId:'lower',targetNodeId:'landing'}]};
  assert.deepEqual(movementReceivingAttachments(step,before,after,()=>true),[{host:'host',wrapper:'wrapper'}]);
  assert.deepEqual(movementReceivingAttachments(step,before,after,()=>false),[],'changed topology cannot borrow a receiving slot');
  assert.deepEqual(movementReceivingAttachments({...step,replayKind:'micro'},before,after,()=>true),[],'construction cannot borrow movement ownership');
  assert.deepEqual(movementReceivingAttachments({...step,replayRelationIdentity:{stageIndex:2,relationIndex:0}},before,after,()=>true),[],'a stale drawing cannot authorize placement');
});

test('an existing head opens its preserved receiving material only at the proved head-movement moment', () => {
  const before = topology([['clause', ['receiver', 'domain']], ['receiver', ['tense', 'agreement']],
    ['tense', []], ['agreement', []], ['domain', ['source']], ['source', []]]);
  const current = topology([['clause', ['receiver', 'domain']], ['receiver', ['landing', 'tense', 'agreement']],
    ['landing', []], ['tense', []], ['agreement', []], ['domain', ['lower']], ['lower', []]]);
  const step = { replayKind: 'relation', replayRelationIdentity: { stageIndex: 1, relationIndex: 0 }, replayRelationLinks: [{
    authoredRelationKey: '1:0', movementTransition: true, trajectoryKind: 'head',
    priorSourceNodeId: 'source', witnessNodeId: 'lower', targetNodeId: 'landing' }] };
  assert.deepEqual([...movementReceivingHosts(step, before, current, () => true)], ['receiver', 'tense', 'agreement']);
  assert.deepEqual([...movementReceivingHosts({ ...step, replayKind: 'micro' }, before, current, () => true)], []);
  assert.deepEqual([...movementReceivingHosts(step, before, current, () => false)], []);
  const phrasal = structuredClone(step); phrasal.replayRelationLinks[0].trajectoryKind = 'phrasal';
  assert.deepEqual([...movementReceivingHosts(phrasal, before, current, () => true)], []);
  const reordered = topology([['clause', ['receiver', 'domain']], ['receiver', ['landing', 'agreement', 'tense']],
    ['landing', []], ['tense', []], ['agreement', []], ['domain', ['lower']], ['lower', []]]);
  assert.deepEqual([...movementReceivingHosts(step, before, reordered, () => true)], []);
});

for (const retainedChildren of [1, 2]) for (const direction of ['ltr','rtl']) {
  test(`${direction}: head movement with ${retainedChildren} retained items cannot expand the earlier clause during C selection`, () => {
    const r = JSON.parse(fs.readFileSync(new URL('../fixtures/movement/qualified-contexts.json', import.meta.url)))
      .find(r => r.name === 'preserved-progressive-contents');
    if (retainedChildren === 1) {
      const omitAgreement = node => {
        if (!node.children) return;
        node.children = node.children.filter(child => child.id !== 'mAgr');
        node.children.forEach(omitAgreement);
      };
      r.priorForest.forEach(omitAgreement);
      r.currentForest.forEach(omitAgreement);
    }
    const stages = [r.priorForest, r.currentForest].map((workspaceForest, i) => ({
      statement: '', stageRecord: '', workspaceForest, relations: i ? [r.relation] : [] }));
    const { scenes, steps } = setup({ sentence: '', derivationStages: stages }, 1600, 948, direction);
    const prior = scenes.findLast(s => s.step.replayFrameIndex === 0 && s.step.replayKind === 'macro');
    const selectionIndex = steps.findIndex(s => s.replayFrameIndex === 1 && s.operation === 'LexicalSelect');
    assert(selectionIndex >= 0);
    for (const id of ['mI', 'mProgressive', ...(retainedChildren === 2 ? ['mAgr'] : [])]) {
      close(prior.nodes.get(id).x, scenes[selectionIndex].nodes.get(id).x, `${id} keeps its x before movement`);
      close(prior.nodes.get(id).y, scenes[selectionIndex].nodes.get(id).y, `${id} keeps its rank before movement`);
    }
    if (retainedChildren === 1) {
      const movement = scenes.find(s => s.step.replayRelationIdentity);
      assert(movement.nodes.has('mVHigh'), 'the moved head is introduced at its owning moment');
      for (const axis of ['x', 'y']) close(prior.nodes.get('mProgressive')[axis],
        movement.nodes.get('mProgressive')[axis], 'the sole retained child remains stationary through movement');
    }
  });
}

for (const direction of ['ltr','rtl']) test(`${direction}: a receiving slot cannot widen an earlier completed workspace`, () => {
  const control=JSON.parse(fs.readFileSync(new URL('../fixtures/replay-regressions/receiving-slot-width-control.json',import.meta.url)));
  const {scenes}=setup(control,1600,948,direction);
  const limits=direction==='ltr'?[5211.004132903316,5211.004132903316,5211.004132903316,5211.004132903316,5211.004132903316,6148.776695324776,6148.776695324776]
    :[5762.373922334782,5762.373922334782,5762.373922334782,5762.373922334782,5762.373922334781,6594.768638462082,6594.768638462082];
  scenes.filter(s=>s.step.replayKind==='macro').forEach((scene,i)=>{
    const xs=[...scene.nodes.values()].map(n=>n.x);
    assert(Math.max(...xs)-Math.min(...xs)<=limits[i]+1e-6,'slot alignment cannot transfer excess width to an earlier completed state');
  });
});

// The same Neg-to-I incorporation, authored with neutral role names and with worded
// movement roles. The receiving head keeps its identity while a new inner I⁰ takes
// over its auxiliary and tense beside the landing. Read as movement, the claim must
// reserve exactly the room its neutral reading reserves, in every frame. Structure
// reads the neutral claim as the same movement, so its neutral reading is laid out
// with structural movement off.
const retainedHead = JSON.parse(fs.readFileSync(new URL('../fixtures/replay-regressions/retained-head-attachment.json', import.meta.url)));
const retainedHeadAsMovement = structuredClone(retainedHead);
Object.assign(retainedHeadAsMovement.derivationStages[2].relations[0],
  { anchors: { lowerCopy: 'tNegTrace', higherCopy: 'tNegHigh' }, priorAnchors: { source: 'tNeg' } });
for (const direction of ['ltr', 'rtl']) {
  test(`${direction}: a head landing whose receiver keeps its identity reserves the room of its neutral reading`, () => {
    const laid = input => {
      const steps = prepareReplay({ ...structuredClone(input), includePlayback: true }).playbackSteps;
      const groups = buildStageLayoutGroups(steps, input.derivationStages);
      const sizes = new Map(input.derivationStages.map((_, i) => [i, stageTreeLayoutSize(steps, i, 1600, 948, groups)]));
      const points = new Map([...sizes].flatMap(([i, size]) => [...buildStageCoordinateReservations(steps, i, size, i => sizes.get(i), direction)]));
      return { steps, scenes: steps.map(step => {
        const root = d3.hierarchy(step.replayCanvasData); applyVizIds(root);
        const visible = new Set(step.replayVisibleNodeIds);
        return new Map(layoutSyntaxTree(root, sizes.get(step.replayFrameIndex), direction, points.get(step.replayCanvasData), visible)
          .descendants().filter(n => visible.has(getNodeId(n))).map(n => [getNodeId(n), n]));
      }) };
    };
    const playsAsMovement = steps => steps.some(step => (step.replayRelationLinks ?? [])
      .some(link => link.renderFamily === 'trajectory' && link.authoredRelationKey === '2:0'));
    const neutral = withStructuralMovement('0', () => laid(retainedHead)), movement = laid(retainedHeadAsMovement);
    assert(!playsAsMovement(neutral.steps) && playsAsMovement(movement.steps), 'only the worded claim is read as movement');
    assert.equal(movement.scenes.length, neutral.scenes.length);
    neutral.scenes.forEach((nodes, frame) => {
      for (const [id, node] of nodes) {
        const other = movement.scenes[frame].get(id);
        if (!other) continue;
        close(node.x, other.x, `frame ${frame + 1} ${id} x`);
        close(node.y, other.y, `frame ${frame + 1} ${id} y`);
      }
    });
  });
}

const fixture = (file, ...path) => path.reduce((value, key) => value[key],
  JSON.parse(fs.readFileSync(new URL(`../fixtures/${file}`, import.meta.url))));
const shapeFaults = (analysis, [width, height]) => {
  const { playbackSteps: steps } = prepareReplay({ ...analysis, includePlayback: true });
  const { scenes } = layoutReplayFrames({ steps, stages: analysis.derivationStages, width, height, direction: 'ltr' },
    { coordinates, camera, layout, display, d3 });
  return replayMotionFaults({ frames: scenes.map(scene => motionFrame(scene.step, scene.nodes, display.getNodeId)) })
    .filter(fault => fault.kind === 'shape-motion').map(fault => `${fault.frame}:${fault.node}`);
};

// A lower occurrence whose own slot stands farther out than its source would
// pull their parent outward at the movement, and the clauses above it with it.
// The source waits in that slot from its first frame instead, where that clears,
// no completed tree or forest grows wider and the Replay then moves less, with no
// motion new or larger. The finished tree keeps its layout.
test(`a moved theme waits in its lower occurrence's farther slot`, () => {
  // Before: vbar and vp deformed at the theme's A-movement (frame 23).
  assert.deepEqual(shapeFaults(fixture('movement/independent-infl-context.json'), [1440, 900]).filter(id => id.startsWith('23:')), []);
});
test(`a raised auxiliary waits in its lower occurrence's farther slot`, () => {
  // Before: didLow and matrixTBase deformed at T-to-C movement (frame 42).
  assert.deepEqual(shapeFaults(fixture('replay-regressions/compact-current-root.json', 'cases', 0), [1440, 900]).filter(id => id.startsWith('42:')), []);
});

// A complete phrase that moves away waits, from its first frame, in the smaller
// slot its lower occurrence takes, so its parent and the clause above keep
// their shape at the movement. Planning keeps that slot only where the Replay
// then moves less, with no motion new or larger anywhere.
test(`a moving subject phrase waits in its lower occurrence's slot`, () => {
  // Before: subjectLow, externalArgumentStructure and perfect deformed at the
  // subject's Internal Merge (frame 30).
  assert.deepEqual(shapeFaults(fixture('movement/restated-chains.json', 2), [1440, 900]), []);
});
test(`a wh phrase that leaves keeps its clause's shape at its movement`, () => {
  // Before: whMatrixV and the clause above it deformed at frame 43.
  assert.deepEqual(shapeFaults(fixture('replay-regressions/compact-current-root.json', 'cases', 0), [1440, 900]).filter(id => id.startsWith('43:')), []);
});

describe('Receiving text width', () => {
  const atom = (id, word) => ({ id, label: id, ...(word ? { word } : {}) });
  const fork = (id, ...children) => ({ id, label: id, children });
  const points = rows => new Map(rows.map(([id, x, y]) => [id, { x, y }]));

  function fixture({ direction, measured = false, forest = false, short = false, hostX = 400 }) {
    const host = fork('host', fork('inner', atom('word', measured || short ? 'w' : 'longword'.repeat(11))));
    const beforeTree = fork('p', atom('left'), host, fork('right', atom('source')));
    const afterTree = fork('p', atom('left'), fork('wrapper', atom('landing'), host), fork('right', atom('lower')));
    const canvas = tree => forest
      ? { id: 'canvas', replayOrigin: { kind: 'workspace' }, children: [atom('farLeft'), tree, atom('farRight')] }
      : tree;
    const before = canvas(beforeTree), after = canvas(afterTree);
    const beforePoints = points([
      ['p', 0, 0], ['left', -2000, 220], ['host', hostX, 220], ['inner', hostX, 440],
      ['word', hostX, 660], ['right', 2000, 220], ['source', 2000, 440]
    ]);
    const afterPoints = points([
      ['p', 0, 0], ['left', -2000, 220], ['wrapper', 600, 220], ['landing', 200, 440],
      ['host', 1000, 440], ['inner', 1000, 660], ['word', 1000, 880], ['right', 2000, 220], ['lower', 2000, 440]
    ]);
    if (forest) for (const coords of [beforePoints, afterPoints]) {
      coords.set('farLeft', { x: -10000, y: 0 });
      coords.set('farRight', { x: 10000, y: 0 });
    }
    const frame = (tree, stage) => ({ replayFrameIndex: stage, replayCanvasData: tree,
      replayVisibleNodeIds: d3.hierarchy(tree).descendants().map(node => node.data.id) });
    const steps = [{ ...frame(before, 0), replayKind: 'macro' }, {
      ...frame(after, 1), replayKind: 'relation', replayRelationIdentity: { stageIndex: 1, relationIndex: 0 },
      replayRelationLinks: [{ authoredRelationKey: '1:0', movementTransition: true,
        priorSourceNodeId: 'source', witnessNodeId: 'lower', targetNodeId: 'landing' }]
    }];
    const size = [4000, 1000], sizes = new Map([[0, size], [1, size]]);
    const baseline = new Map([[before, beforePoints], [after, afterPoints]]);
    const labels = measured ? new Map([['word', [{ kind: 'terminal', text: 'w', indices: [] }]]]) : undefined;
    const labelRuns = measured ? new Map([[before, labels], [after, labels]]) : undefined;
    const measureLabel = measured ? () => ({ x: -1760, y: 65, width: 3520, height: 110 }) : undefined;
    const bounds = coords => {
      const root = d3.hierarchy(before); applyVizIds(root);
      const visible = new Set(steps[0].replayVisibleNodeIds);
      const nodes = layoutSyntaxTree(root, size, direction, coords, visible).descendants()
        .filter(node => node.data.replayOrigin?.kind !== 'workspace');
      const inkWidth = nodes => {
        const boxes = treeInkObstacles(nodes, undefined, undefined, true, labels, measureLabel);
        return Math.max(...boxes.map(box => box.x + box.width)) - Math.min(...boxes.map(box => box.x));
      };
      return {
        pointWidth: Math.max(...nodes.map(node => node.x)) - Math.min(...nodes.map(node => node.x)),
        forestWidth: inkWidth(nodes),
        rootWidth: inkWidth(nodes.find(node => getNodeId(node) === 'p').descendants())
      };
    };
    const proposed = new Map(beforePoints);
    for (const id of ['host', 'inner', 'word']) proposed.set(id, { ...proposed.get(id), x: 600 });
    return { before, after, beforePoints, afterPoints, baseline, proposed, bounds,
      run: () => retainMovementSourceSlots(steps, sizes, baseline, direction, undefined, undefined, labelRuns, measureLabel) };
  }

  for (const direction of ['ltr', 'rtl']) for (const measured of [false, true]) for (const forest of [false, true]) {
    test(`${direction}, ${measured ? 'measured' : 'fallback'} text, ${forest ? 'forest' : 'one root'}: reject painted growth behind unchanged node spans`, () => {
      const f = fixture({ direction, measured, forest });
      const before = f.bounds(f.beforePoints), proposed = f.bounds(f.proposed);
      assert.equal(proposed.pointWidth, before.pointWidth);
      assert(proposed.rootWidth > before.rootWidth + 190, 'the candidate expands the receiving tree despite stationary outer nodes');
      if (forest) assert.equal(proposed.forestWidth, before.forestWidth, 'other roots mask that growth at forest level');
      assert.equal(f.run(), f.baseline, 'keep the accepted placement when any completed tree would grow');
    });
  }

  for (const direction of ['ltr', 'rtl']) for (const short of [false, true]) {
    test(`${direction}: accept ${short ? 'short text' : 'a contraction with long text'} when painted bounds fit`, () => {
      const f = fixture({ direction, short, hostX: short ? 400 : 900 });
      assert(f.bounds(f.proposed).rootWidth <= f.bounds(f.beforePoints).rootWidth);
      const result = f.run();
      assert.notEqual(result, f.baseline, 'the guard must still admit safe receiving slots');
      assert.equal(result.get(f.before).get('host').x, 600);
      assert.deepEqual(result.get(f.after), f.afterPoints, 'movement and later geometry stay unchanged');
    });
  }

  test('an ordinary receiving slot cannot widen its completed tree behind a detached input', () => {
    const before = { id: 'canvas', replayOrigin: { kind: 'workspace' },
      children: [fork('p', atom('peer'), fork('host', atom('feature'))), atom('input', 'stem')] };
    const after = { id: 'canvas', replayOrigin: { kind: 'workspace' },
      children: [fork('p', atom('peer'), fork('wrapper', fork('host', atom('feature')), atom('input', 'stem')))] };
    const beforePoints = points([['canvas', 0, 0], ['p', 3000, 0], ['peer', 1000, 220],
      ['host', 5000, 220], ['feature', 5000, 440], ['input', 12000, 220]]);
    const afterPoints = points([['canvas', 0, 0], ['p', 7000, 0], ['peer', 1000, 220], ['wrapper', 13000, 220],
      ['host', 11000, 440], ['feature', 11000, 660], ['input', 15000, 440]]);
    const frame = (canvas, stage) => ({ replayFrameIndex: stage, replayCanvasData: canvas,
      replayVisibleNodeIds: d3.hierarchy(canvas).descendants().map(node => node.data.id) });
    const steps = [{ ...frame(before, 0), replayKind: 'macro' }, {
      ...frame(after, 1), replayKind: 'micro', operation: 'ExternalMerge', targetNodeId: 'wrapper', sourceNodeIds: ['host', 'input']
    }];
    const size = [16000, 1000], baseline = new Map([[before, beforePoints], [after, afterPoints]]);
    assert.equal(retainMovementSourceSlots(steps, new Map([[0, size], [1, size]]), baseline), baseline,
      'the receiving tree itself must not grow even when a loose input masks that growth at forest level');
  });
});

test('a slot that resolves one overlap but introduces a smaller one is rejected', () => {
  assert.equal(overlapsKept(new Map([['A|B', 5904]]), new Map([['A|C', 1428]])), false);
  assert.equal(overlapsKept(new Map([['A|B', 5904]]), new Map([['A|B', 5904]])), true, 'an unchanged overlap is kept');
  assert.equal(overlapsKept(new Map([['A|B', 5904]]), new Map()), true, 'resolving an overlap alone is fine');
});

test('overlaps between two pieces of the same slotted component are measured and may not grow', () => {
  const tree = d3.hierarchy({ id: 'piece', label: 'DP', children: [{ id: 'left', label: 'D', word: 'that' }, { id: 'right', label: 'N', word: 'person' }] });
  applyVizIds(tree);
  const place = gap => {
    const nodes = layoutSyntaxTree(tree, [2000, 1000], 'ltr', new Map([['piece', { x: 1000, y: 0 }],
      ['left', { x: 1000 - gap / 2, y: 220 }], ['right', { x: 1000 + gap / 2, y: 220 }]])).descendants();
    return collisionAreas(nodes, nodes);
  };
  const internal = areas => [...areas].filter(([pair]) => pair.includes('left') && pair.includes('right')).reduce((sum, [, area]) => sum + area, 0);
  assert(internal(place(40)) > 0, 'two members of one component are a measured pair');
  assert(internal(place(20)) > internal(place(40)));
  assert.equal(overlapsKept(place(40), place(20)), false, 'an enlarged internal overlap rejects the slot');
});

test('the aligned plan may not let a surviving jump grow, even when another disappears', () => {
  const motion = (unowned, count = unowned.size) => ({ unowned, joins: new Map(), count, final: [['a', 0, 0]], moves: new Map() });
  const before = motion(new Map([['5:x', 10], ['7:y', 300]]));
  assert.equal(alignmentImprovesMotion(before, motion(new Map([['5:x', 500]]))), false);
  assert.equal(alignmentImprovesMotion(before, motion(new Map([['5:x', 10]]))), true, 'a surviving jump that keeps its distance is fine');
});

test('slots may not trade one jump for another that the camera carry exposes', () => {
  // Raw moves are measured before the stage-crossing carry; unowned jumps after it.
  const motion = (unowned, moves) => ({ unowned, joins: new Map(), count: unowned.size, final: [['a', 0, 0]], moves: new Map(moves) });
  const before = motion(new Map([['5:x', 300], ['7:y', 200]]), [['5:x', 300], ['7:y', 200], ['9:z', 40]]);
  assert.equal(slotsReduceMotion(before, motion(new Map([['9:z', 120]]), [['5:x', 0], ['7:y', 0], ['9:z', 40]])), false,
    'a new jump after the carry is not paid for by removed ones');
  assert.equal(slotsReduceMotion(before, motion(new Map([['7:y', 200]]), [['5:x', 0], ['7:y', 200], ['9:z', 40]])), true,
    'a surviving jump that keeps its distance is fine');
});

test('the aligned plan may translate the whole final tree, which the camera absorbs, but not reshape it', () => {
  const final = [['a', 0, 0], ['b', -110, 220], ['c', 110, 220]];
  const motion = (points, unowned = new Map()) => ({ unowned, joins: new Map(), count: unowned.size, final: points, moves: new Map() });
  const before = motion(final, new Map([['5:x', 300]]));
  const shifted = final.map(([id, x, y]) => [id, x + 734, y - 220]);
  assert.equal(alignmentImprovesMotion(before, motion(shifted)), true, 'one translation of every final node is the same tree');
  assert.equal(alignmentImprovesMotion(before, motion(shifted.map(([id, x, y]) => [id, id === 'c' ? x + 1 : x, y]))), false,
    'a final node that moves relative to the others changes the tree');
  assert.equal(alignmentImprovesMotion(before, motion(shifted.slice(1))), false, 'a missing final node changes the tree');
});

test('repeated identical layout requests reuse one slot pass', () => {
  const record = JSON.parse(fs.readFileSync(new URL('../fixtures/replay-regressions/waiting-root-continuity.json', import.meta.url)));
  const steps = prepareReplay({ ...record, includePlayback: true }).playbackSteps;
  const groups = buildStageLayoutGroups(steps, record.derivationStages);
  const sizeFor = stage => stageTreeLayoutSize(steps, stage, 1440, 900, groups);
  const first = buildStageCoordinateReservations(steps, 1, sizeFor(1), sizeFor);
  const second = buildStageCoordinateReservations(steps, 1, sizeFor(1), sizeFor);
  assert(first.size > 0);
  for (const [canvas, coordinates] of first) assert.equal(second.get(canvas), coordinates, 'the same slotted reservation is returned');
});
