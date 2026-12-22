import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import fs from 'node:fs';
import { prepareReplay } from '../replay/prepareReplay.ts';
import { neutralWorkspaceAttachments } from '../replay/workspaceNeutralAttachments.ts';
import * as d3 from 'd3';
import { applyVizIds, getNodeId } from '../replay/displayIdentity.ts';
import { reserveCompleteComponentLifetime } from '../replay/workspaceComponentLifetime.ts';

const leaf = id => ({id, children: []});
const fork = (id, ...children) => ({id, children});
function view(...roots) {
  const nodes=new Map(), parents=new Map();
  const visit=(node, owner)=>{nodes.set(node.id,node);if(owner)parents.set(node.id,owner);node.children.forEach(c=>visit(c,node.id));};
  roots.forEach(n=>visit(n));
  return {nodes,has:id=>nodes.has(id),parent:id=>parents.get(id),children:id=>nodes.get(id)?.children.map(c=>c.id)??[],
    contains:(root,id)=>{for(let at=id;at;at=parents.get(at))if(at===root)return true;return false;}};
}
const step=(overrides={})=>({replayKind:'relation',replayRelationIdentity:{stageIndex:2,relationIndex:0},
  replayTreeTransition:{relationKey:'2:0',priorNodeIds:['prior','retained','word'],currentNodeIds:['landing','retained','word','lower','verb']},...overrides});
function example() {
  const retained=fork('retained',leaf('word')), object=fork('object',leaf('noun')), verb=leaf('verb');
  const before=view(fork('clause',fork('prior',retained),fork('vp',object,verb)),leaf('outside'));
  const current=view(fork('clause',leaf('lower'),fork('vp',fork('wrapper',object,fork('landing',retained)),verb)),leaf('outside'));
  const same=id=>JSON.stringify(before.nodes.get(id))===JSON.stringify(current.nodes.get(id));
  return {before,current,same};
}
const names=value=>[...value].sort();
test('neutral rewrite retains identity limits while permitting exact changed attachments',()=>{
  const {before,current,same}=example(), input=step(), snapshot=JSON.stringify(input);
  assert.deepEqual(names(neutralWorkspaceAttachments(input,before,current,same)),['object','retained']);
  assert.equal(JSON.stringify(input),snapshot);
});
for(const [name,change] of [
  ['missing proof',s=>delete s.replayTreeTransition],
  ['wrong moment',s=>s.replayTreeTransition.relationKey='1:0'],
  ['macro moment',s=>s.replayKind='macro'],
  ['missing identity',s=>delete s.replayRelationIdentity],
  ['no earlier witness',s=>s.replayTreeTransition.priorNodeIds=['absent']],
  ['no current witness',s=>s.replayTreeTransition.currentNodeIds=[]],
])test(`${name} grants no attachment ownership`,()=>{
  const {before,current,same}=example(),input=step();change(input);
  assert.deepEqual(names(neutralWorkspaceAttachments(input,before,current,same)),[]);
});
test('an existing same-parent participant does not move merely because the rewrite names it',()=>{
  const {before,current,same}=example(), input=step();
  input.replayTreeTransition.priorNodeIds.push('verb','outside');
  input.replayTreeTransition.currentNodeIds.push('outside');
  assert.deepEqual(names(neutralWorkspaceAttachments(input,before,current,same)),['object','retained']);
});
test('topology-stable pronunciation changes grant no translation',()=>{
  const before=view({...leaf('word'),word:'old'}),current=view({...leaf('word'),word:'new'});
  const input=step({replayTreeTransition:{relationKey:'2:0',priorNodeIds:['word'],currentNodeIds:['word']}});
  assert.deepEqual(names(neutralWorkspaceAttachments(input,before,current,()=>false)),[]);
});
for(const mode of ['changed-host','wrong-parent','wrong-slot','extra-sibling'])test(`${mode} cannot prove wrapper attachment`,()=>{
  const {before,current,same}=example();
  if(mode==='wrong-parent')before.parent=id=>id==='object'?'elsewhere':id==='retained'?'prior':undefined;
  if(mode==='wrong-slot')current.nodes.get('vp').children.reverse();
  if(mode==='extra-sibling')current.nodes.get('wrapper').children.push(leaf('extra'));
  const result=neutralWorkspaceAttachments(step(),before,current,id=>mode==='changed-host'&&id==='object'?false:same(id));
  assert(!result.has('object'));
});

test('compiler-proved attachment evidence releases a host whose own rewrite is inside it, and only under its new parent', () => {
  const {before,current}=example(), changed=()=>false;
  const proved=step({replayTreeTransition:{relationKey:'2:0',priorNodeIds:[],currentNodeIds:['landing'],
    attachments:[{host:'object',wrapper:'wrapper'}]}});
  assert.deepEqual(names(neutralWorkspaceAttachments(proved,before,current,changed)),['object']);
  for(const attachment of [{host:'object',wrapper:'vp'},{host:'verb',wrapper:'wrapper'},{host:'outside',wrapper:'wrapper'}])
    assert.deepEqual(names(neutralWorkspaceAttachments(step({replayTreeTransition:{...proved.replayTreeTransition,attachments:[attachment]}}),
      before,current,changed)),[],JSON.stringify(attachment));
  assert.deepEqual(names(neutralWorkspaceAttachments({...proved,replayRelationIdentity:{stageIndex:2,relationIndex:1}},before,current,changed)),[]);
});

test('compiler exports exact neutral rewrite witnesses without promoting the relation to movement', () => {
  const record = JSON.parse(fs.readFileSync(new URL('../fixtures/replay-regressions/astra-turkish-relative-2.json', import.meta.url)));
  const unchanged = structuredClone(record);
  const replay = prepareReplay({ ...record, includePlayback: true });
  const moment = replay.playbackSteps.find(step => step.replayKind === 'relation'
    && step.replayRelationIdentity?.stageIndex === 2 && step.replayRelationIdentity.relationIndex === 0);
  assert.deepEqual(moment.replayTreeTransition, {
    relationKey: '2:0',
    currentNodeIds: ['b_yesterday_low', 'b_yesterday_abar', 'b_yesterday_adv', 'b_read', 'b_yesterday_trace'],
    priorNodeIds: ['b_yesterday', 'b_yesterday_abar', 'b_yesterday_adv'],
    attachments: [{ host: 'b_student', wrapper: 'b_object_domain' }]
  });
  const links = moment.replayRelationLinks.filter(link => link.authoredRelationKey === '2:0');
  assert(links.length);
  assert(links.every(link => link.renderFamily === 'authored-anchor-link' && link.movementTransition !== true));
  assert.deepEqual(record, unchanged);
  assert(replay.playbackSteps.filter(step => step.replayKind !== 'relation').every(step => !step.replayTreeTransition));
});

describe('Unary projections', () => {
  const leaf=id=>({id,children:[]});
  const fork=(id,...children)=>({id,children});
  function view(...roots){
   const nodes=new Map(),parents=new Map();
   const visit=(node,owner)=>{nodes.set(node.id,node);if(owner)parents.set(node.id,owner);node.children.forEach(child=>visit(child,node.id));};
   roots.forEach(node=>visit(node));
   return {nodes,has:id=>nodes.has(id),parent:id=>parents.get(id),children:id=>nodes.get(id)?.children.map(child=>child.id)??[],
   contains:(root,id)=>{for(let node=id;node;node=parents.get(node))if(node===root)return true;return false;}};
  }
  function example({unaryDepth=1,oldUnary=false,extraUnaryChild=false,wrongSlot=false,wrongParent=false,changedHost=false,prefix=''}={}){
   const n=id=>prefix+id,retained=fork(n('retained'),leaf(n('word'))),object=fork(n('object'),leaf(n('noun'))),verb=leaf(n('verb'));
   const before=view(fork(n('clause'),fork(n('prior'),retained),fork(n('vp'),object,verb)),...(oldUnary?[fork(n('unary-0'),leaf(n('unrelated')) )]:[]));
   let branch=fork(n('landing'),retained);
   for(let i=0;i<unaryDepth;i++)branch=fork(n('unary-'+i),branch,...(extraUnaryChild&&i===0?[leaf(n('new-peer'))]:[]));
   const wrapper=fork(n('wrapper'),object,branch),vp=fork(n('vp'),...(wrongSlot?[verb,wrapper]:[wrapper,verb]));
   const current=view(fork(n('clause'),leaf(n('lower')),vp));
   if(wrongParent){const original=before.parent;before.parent=id=>id===n('object')?n('elsewhere'):original(id);}
   const same=id=>!(changedHost&&id===n('object'))&&JSON.stringify(before.nodes.get(id))===JSON.stringify(current.nodes.get(id));
   const step={replayKind:'relation',replayRelationIdentity:{stageIndex:2,relationIndex:0},replayTreeTransition:{relationKey:'2:0',
   priorNodeIds:['prior','retained','word'].map(n),currentNodeIds:['landing','retained','word','lower','verb'].map(n)}};
   return {step,before,current,same,n};
  }
  const result=input=>[...neutralWorkspaceAttachments(input.step,input.before,input.current,input.same)].sort();
  for(const unaryDepth of [0,1,3])for(const prefix of ['', 'opaque/'])test(`exact receiver through ${unaryDepth} new unary shells (${prefix})`,()=>{
   const input=example({unaryDepth,prefix}),before=JSON.stringify(input.step);
   assert.deepEqual(result(input),['object','retained'].map(input.n).sort());
   assert.equal(JSON.stringify(input.step),before);
  });
  for(const option of ['oldUnary','extraUnaryChild','wrongSlot','wrongParent','changedHost'])test(`${option} does not own the receiving host`,()=>{
   const input=example({[option]:true});assert(!result(input).includes(input.n('object')));
  });
  test('a new unary path under an old unrelated ancestor does not reach an outer receiving host',()=>{
   const input=example();input.before.nodes.set('wrapper',fork('wrapper',leaf('unrelated')));
   assert(!result(input).includes('object'));
  });
  test('an unrelated branch cannot act as the unary continuation',()=>{
   const input=example();input.current.nodes.get('unary-0').children=[leaf('elsewhere')];
   assert(!result(input).includes('object'));
  });
  test('wrong authored relation identity still grants no ownership',()=>{
   const input=example();input.step.replayTreeTransition.relationKey='3:0';assert.deepEqual(result(input),[]);
  });
});

describe('Ordinary wrappers', () => {
  const atom = (id, extra = {}) => ({ id, label: id, ...extra });
  const branch = (id, children) => ({ id, label: id, children });
  function example({ direction = 'ltr', wrongTarget = false, relation = false, changedWord = false,
    changedOwner = false, otherAddition = false, loose = false, ownerRelabelled = false, reserveContainer = false, shiftPeer = false } = {}) {
    const host = prior => branch('host', [atom('word', { word: prior && changedWord ? 'old' : 'current' })]);
    const peer = () => shiftPeer ? branch('peer', [atom('peerWord', { word: 'peer word' })]) : atom('peer');
    const first = loose ? branch('forest', [host(true), peer()])
      : branch(changedOwner ? 'oldParent' : 'parent', [peer(), host(true)]);
    const after = () => ({ ...branch('parent', [peer(), branch('wrapper', [host(false), atom('arrival')]),
      ...(otherAddition ? [atom('unrelatedNew')] : [])]), ...(ownerRelabelled ? { label: 'changed parent' } : {}) });
    const canvases = [first, after(), branch('forest', [after(), atom('selected')])];
    const base = new Map();
    const scenes = canvases.map((canvas, index) => {
      const root = d3.hierarchy(canvas); applyVizIds(root);
      const coordinates = new Map(root.descendants().map(node => {
        const id = getNodeId(node), x = id === 'peer' || id === 'peerWord' ? shiftPeer && index ? 500 : 100 : id === 'wrapper' ? 2000
          : id === 'host' || id === 'word' ? index ? 1500 : 900 : id === 'arrival' ? 2500 : 4000;
        const y = id === 'peerWord' ? 200 : id === 'peer' || id === 'wrapper' ? 100 : id === 'host' ? index ? 200 : 100
          : id === 'word' ? index ? 300 : 200 : id === 'arrival' ? 200 : 0;
        return [id, { x: direction === 'rtl' ? 6000 - x : x, y }];
      }));
      base.set(canvas, coordinates);
      const nodes = new Map(root.descendants().filter(node => getNodeId(node) !== 'forest').map(node => {
        const point = coordinates.get(getNodeId(node));
        return [getNodeId(node), Object.assign(node, { x: direction === 'rtl' ? 6000 - point.x : point.x, y: point.y })];
      }));
      return { canvas, nodes, coordinates, size: [6000, 2000], step: index === 1 && relation
        ? { replayKind: 'relation' } : { replayKind: 'micro', operation: index === 1 ? 'ExternalMerge' : 'LexicalSelect',
          targetNodeId: index === 1 ? wrongTarget ? 'unrelated' : 'wrapper' : 'selected' } };
    });
    const render = (scene, positions) => {
      const root = d3.hierarchy(scene.canvas); applyVizIds(root);
      return root.descendants().filter(node => scene.nodes.has(getNodeId(node))).map(node => {
        const point = positions.get(getNodeId(node));
        return Object.assign(node, { x: direction === 'rtl' ? 6000 - point.x : point.x, y: point.y });
      });
    };
    const authored = JSON.stringify(canvases);
    const result = reserveCompleteComponentLifetime(scenes, base, direction, 2, reserveContainer ? 'parent' : 'host', render, { throughRelations: true });
    assert.equal(JSON.stringify(canvases), authored);
    return { before: result.get(canvases[0]), after: result.get(canvases[1]) };
  }
  for (const direction of ['ltr', 'rtl']) {
    test(`${direction}: a complete nested child reserves its attachment x on its current row`, () => {
      const { before, after } = example({ direction });
      assert.equal(before.get('host').x, after.get('host').x);
      assert.equal(before.get('host').y, after.get('wrapper').y);
      assert.equal(before.get('host').y, before.get('peer').y);
      assert.notEqual(before.get('host').x, after.get('wrapper').x);
      for (const axis of ['x', 'y']) assert.equal(before.get('word')[axis] - before.get('host')[axis],
        after.get('word')[axis] - after.get('host')[axis]);
    });
    for (const [name, option] of [['different target', { wrongTarget: true }], ['relation moment', { relation: true }],
      ['changed child material', { changedWord: true }], ['different parent', { changedOwner: true }],
      ['another new sibling', { otherAddition: true }], ['independent prior child', { loose: true }],
      ['relabelled parent', { ownerRelabelled: true }]]) test(`${direction}: ${name} cannot claim the nested ordinary wrapper slot`, () => {
        const { before, after } = example({ direction, ...option });
        assert.notDeepEqual(before.get('host'), after.get('wrapper'));
      });
  }

  for (const direction of ['ltr', 'rtl']) {
    test(`${direction}: a containing reservation uses the same wrapper slot at its recursive child boundary`, () => {
      const { before, after } = example({ direction, reserveContainer: true });
      assert.equal(before.get('host').x, after.get('host').x);
      assert.equal(before.get('host').y, after.get('wrapper').y);
      assert.equal(before.get('host').y, before.get('peer').y);
      for (const axis of ['x', 'y']) assert.equal(before.get('word')[axis] - before.get('host')[axis],
        after.get('word')[axis] - after.get('host')[axis]);
    });
    test(`${direction}: a containing reservation keeps its maximal unchanged sister stationary during an internal join`, () => {
      const { before, after } = example({ direction, reserveContainer: true, shiftPeer: true });
      assert.deepEqual(before.get('peer'), after.get('peer'));
      assert.deepEqual(before.get('peerWord'), after.get('peerWord'));
    });
  }
});
