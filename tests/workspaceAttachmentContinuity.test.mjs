import assert from 'node:assert/strict';
import fs from 'node:fs';
import test, { describe } from 'node:test';
import * as d3 from 'd3';
import { prepareReplay } from '../replay/prepareReplay.ts';
import { applyVizIds, getNodeId } from '../replay/displayIdentity.ts';
import { layoutSyntaxTree } from '../replay/treeLayout.ts';
import { buildStageCoordinateReservations } from '../replay/stageCoordinates.ts';
import { buildStageLayoutGroups, stageTreeLayoutSize } from '../replay/stageCamera.ts';
import { visibleComponentNodes } from '../replay/visibleComponent.ts';
import { measureCategoryText, measureTreeInk } from './helpers/treeFontMetrics.mjs';
import { reserveCompleteComponentLifetime } from '../replay/workspaceComponentLifetime.ts';
import { planCoherentWorkspace } from '../replay/workspaceCoherentPlan.ts';
import { auditVisualRecord, VIEWPORTS } from './helpers/visualFrames.mjs';
import { attachmentShapeChanges } from '../replay/attachmentShapeChanges.ts';
import { unchangedWorkspaceShapeReflows, workspaceContinuityReflows } from '../replay/workspaceShapeReflows.ts';

const { cases } = JSON.parse(fs.readFileSync(new URL('../fixtures/replay-regressions/workspace-attachment-continuity.json', import.meta.url)));
for (const record of cases) for (const direction of ['ltr', 'rtl']) {
  test(`${direction}: a completed clause retains its shape when another projection adopts it`, () => {
    const original = JSON.stringify(record), replay = prepareReplay({ ...record, includePlayback: true });
    const steps = replay.playbackSteps, groups = buildStageLayoutGroups(steps, replay.replayDerivationFrames);
    const sizeFor = stage => stageTreeLayoutSize(steps, stage, 1600, 1100, groups);
    const frame = number => {
      const step = steps[number - 1], size = sizeFor(step.replayFrameIndex), visible = new Set(step.replayVisibleNodeIds);
      const root = d3.hierarchy(step.replayCanvasData); applyVizIds(root);
      const coordinates = buildStageCoordinateReservations(steps, step.replayFrameIndex, size, sizeFor, direction,
        measureCategoryText, measureTreeInk).get(step.replayCanvasData);
      return new Map(layoutSyntaxTree(root, size, direction, coordinates, visible).descendants()
        .filter(node => visible.has(getNodeId(node))).map(node => [getNodeId(node), node]));
    };
    const before = frame(record.boundary.before), after = frame(record.boundary.after);
    const oldRoot = before.get(record.boundary.root), nextRoot = after.get(record.boundary.root);
    assert.equal(steps[record.boundary.after - 1].operation, 'ExternalMerge');
    assert.equal(getNodeId(nextRoot.parent), record.boundary.parent);
    const members = visibleComponentNodes(oldRoot, before); assert(members.length > 20);
    for (const node of members) {
      const next = after.get(getNodeId(node)); assert(next);
      assert(Math.hypot(next.x - nextRoot.x - (node.x - oldRoot.x), next.y - nextRoot.y - (node.y - oldRoot.y)) < 1e-6,
        `${getNodeId(node)} keeps its position within the unchanged clause`);
    }
    assert.equal(JSON.stringify(record), original);
  });
}

const atom = id => ({ id, label: id });
const branch = (id, children) => ({ id, label: id, children });
function example({ direction = 'ltr', attaches = true, hidden = false } = {}) {
  const container = () => branch('container', [atom('child'), atom('peer')]);
  const wrapped = () => hidden ? branch('upper', [branch('invisible', [container()])]) : container();
  const canvases = [branch('forest', [wrapped()]), branch('forest', [wrapped(), atom('selected')]),
    attaches ? branch('newOwner', [wrapped(), atom('arrival')]) : branch('forest', [wrapped(), atom('selected'), atom('arrival')])];
  const base = new Map();
  const scenes = canvases.map((canvas, index) => {
    const root = d3.hierarchy(canvas); applyVizIds(root);
    const coordinates = new Map(root.descendants().map(node => {
      const id = getNodeId(node), shift = index === 2 ? 540 : index === 1 ? 40 : 0;
      const x = id === 'child' ? 100 + shift : id === 'peer' ? 900 + shift : ['selected', 'arrival'].includes(id) ? 6000 : 500 + shift;
      const placedX = hidden && id === 'upper' ? 8000 : x;
      return [id, { x: direction === 'rtl' ? 10000 - placedX : placedX, y: hidden && id === 'newOwner' ? 1000 : hidden && ['upper', 'arrival'].includes(id) ? 1500 : ['child', 'peer'].includes(id) ? 200 : 0 }];
    }));
    base.set(canvas, coordinates);
    const nodes = new Map(root.descendants().filter(node => !['forest', 'invisible'].includes(getNodeId(node))).map(node => {
      const point = coordinates.get(getNodeId(node));
      return [getNodeId(node), Object.assign(node, { x: direction === 'rtl' ? 10000 - point.x : point.x, y: point.y })];
    }));
    return { canvas, coordinates, nodes, size: [10000, 3000], step: { replayKind: 'micro',
      operation: index === 2 && attaches ? 'ExternalMerge' : 'LexicalSelect', targetNodeId: index === 2 && attaches ? 'newOwner' : 'selected' } };
  });
  const render = (scene, positions) => {
    const root = d3.hierarchy(scene.canvas); applyVizIds(root);
    return root.descendants().filter(node => scene.nodes.has(getNodeId(node))).map(node => {
      const point = positions.get(getNodeId(node));
      return Object.assign(node, { x: direction === 'rtl' ? 10000 - point.x : point.x, y: point.y });
    });
  };
  const result = reserveCompleteComponentLifetime(scenes, base, direction, 1, 'child', render, { throughRelations: true });
  return { points: index => result.get(canvases[index]), base: index => base.get(canvases[index]) };
}
for (const direction of ['ltr', 'rtl']) {
  test(`${direction}: a descendant's absolute reference stops before its unchanged containing tree attaches`, () => {
    const { points, base } = example({ direction });
    assert.deepEqual(points(0).get('child'), base(1).get('child'));
    assert.deepEqual(points(1).get('child'), base(1).get('child'));
    for (const [id, point] of base(2)) assert.deepEqual(points(2).get(id), point, 'the later whole-tree pose remains native');
  });
  test(`${direction}: unrelated selection can extend the same contained lifetime`, () => {
    const { points, base } = example({ direction, attaches: false });
    assert.deepEqual(points(0).get('child'), base(2).get('child'));
  });
  test(`${direction}: attachment above an invisible parent cannot bound a separate visible lifetime`, () => {
    const { points, base } = example({ direction, hidden: true });
    assert.deepEqual(points(0).get('child'), base(2).get('child'));
  });
}

describe('Movement hosts', () => {
  function example({ direction = 'ltr', retainedOwner = false, ownRelation = true } = {}) {
    const source = () => branch('mover', [atom('word')]);
    const priorHost = retainedOwner ? atom('compound') : atom('host');
    const currentHost = () => branch('compound', [atom('host'), source()]);
    const canvases = [
      branch('root', [priorHost, source()]),
      branch('root', [currentHost(), atom('lower')]),
      branch('root', [currentHost(), atom('lower'), atom('selected')]),
    ];
    const base = new Map();
    const scenes = canvases.map((canvas, index) => {
      const root = d3.hierarchy(canvas); applyVizIds(root);
      const coordinates = new Map(root.descendants().map(node => {
        const id = getNodeId(node);
        const x = id === 'compound' ? (index ? 2000 : 500)
          : id === 'host' ? (index ? 1800 : 500)
          : id === 'mover' || id === 'word' ? (index ? 2200 : 5000)
          : id === 'lower' ? 5000 : id === 'selected' ? 8000 : 3500;
        return [id, { x: direction === 'rtl' ? 10000 - x : x, y: node.depth * 200 }];
      }));
      base.set(canvas, coordinates);
      const nodes = new Map(root.descendants().map(node => {
        const point = coordinates.get(getNodeId(node));
        return [getNodeId(node), Object.assign(node, {
          x: direction === 'rtl' ? 10000 - point.x : point.x, y: point.y,
        })];
      }));
      return { canvas, nodes, coordinates, size: [10000, 4000], step: index === 1 ? {
        replayKind: 'relation', replayRelationIdentity: { stageIndex: 1, relationIndex: 0 },
        replayRelationLinks: [{ authoredRelationKey: ownRelation ? '1:0' : '1:1',
          renderFamily: 'trajectory', priorSourceNodeId: 'mover', witnessNodeId: 'lower', targetNodeId: 'mover' }],
      } : { replayKind: 'micro', operation: 'LexicalSelect', targetNodeId: 'selected' } };
    });
    const render = (scene, positions) => {
      const root = d3.hierarchy(scene.canvas); applyVizIds(root);
      return root.descendants().map(node => {
        const point = positions.get(getNodeId(node));
        return Object.assign(node, { x: direction === 'rtl' ? 10000 - point.x : point.x, y: point.y });
      });
    };
    const authored = JSON.stringify(canvases);
    const result = reserveCompleteComponentLifetime(scenes, base, direction, 2, 'compound', render, { throughRelations: true });
    assert.equal(JSON.stringify(canvases), authored);
    return { before: result.get(canvases[0]), after: result.get(canvases[1]), old: base.get(canvases[0]) };
  }

  for (const direction of ['ltr', 'rtl']) {
    for (const retainedOwner of [false, true]) test(`${direction}: landing-owned ${retainedOwner ? 'retained' : 'new'} host reserves its prior pose without owning the lower witness`, () => {
      const { before, after, old } = example({ direction, retainedOwner });
      assert.deepEqual(before.get(retainedOwner ? 'compound' : 'host'), after.get('compound'));
      assert.deepEqual(before.get('mover'), old.get('mover'), 'external prior source remains in its own pose');
      assert.deepEqual(before.get('word'), old.get('word'));
    });
    test(`${direction}: a different relation cannot claim the landing-owned host`, () => {
      const { before, old } = example({ direction, ownRelation: false });
      assert.deepEqual(before.get('host'), old.get('host'));
    });
  }
});

function fixture({direction='ltr',deform=true,prefix='',material=false,kind='trajectory',key='1:0'}={}) {
  const id=x=>prefix+x;
  const source=()=>({id:id('source'),label:'XP',children:[{id:id('a'),label:'A'},{id:id('b'),label:'B'}]});
  const forest=children=>({id:id('forest'),label:'Workspace',replayOrigin:{kind:'workspace'},children});
  const source1=source(),source2=source(); if(material)source2.children[0].word='changed';
  const canvases=[forest([{id:id('old'),label:'OP',children:[source1]},{id:id('receiver'),label:'R'}]),forest([{id:id('old'),label:'OP',children:[{id:id('lower'),label:'t',silent:true}]},{id:id('receiver'),label:'R',children:[source2]}])];
  const points=[new Map([['old',[0,0]],['source',[0,400]],['a',[-400,800]],['b',[400,800]],['receiver',[3000,0]]]),new Map([['old',[0,0]],['lower',[0,400]],['receiver',[3000,0]],['source',[3000,400]],['a',[3000-(deform?650:400),deform?900:800]],['b',[3000+(deform?650:400),deform?900:800]]])].map(map=>new Map([...map].map(([key,[x,y]])=>[id(key),{x,y}])));
  const render=(scene,coords)=>{const h=d3.hierarchy(scene.canvas);applyVizIds(h);const visible=new Set(scene.step.replayVisibleNodeIds);return layoutSyntaxTree(h,scene.size,direction,coords,visible).descendants().filter(n=>visible.has(getNodeId(n)));};
  const scenes=canvases.map((canvas,index)=>{const h=d3.hierarchy(canvas);applyVizIds(h);const step={replayCanvasData:canvas,replayVisibleNodeIds:h.descendants().filter(n=>n.data.replayOrigin?.kind!=='workspace').map(getNodeId),replayKind:index?'relation':'micro',replayFrameIndex:index,replayStageStepIndex:0,operation:index?'owned displacement':'ExternalMerge',targetNodeId:id(index?'source':'old'),...(index?{replayRelationIdentity:{stageIndex:1,relationIndex:0},replayRelationLinks:[{authoredRelationKey:key,renderFamily:kind,priorSourceNodeId:id('source'),witnessNodeId:id('lower'),targetNodeId:id('source')}]}:{})};const scene={step,canvas,size:[6000,1600],coordinates:points[index],nodes:new Map()};scene.nodes=new Map(render(scene,points[index]).map(n=>[getNodeId(n),n]));return scene;});
  return {scenes,baseline:new Map(canvases.map((x,i)=>[x,points[i]])),render,direction,id};
}
for(const direction of ['ltr','rtl'])for(const prefix of ['','opaque/'])test(`owned complete subtree keeps internal contour (${direction}, ${prefix})`,()=>{
 const f=fixture({direction,prefix}),original=JSON.stringify(f.scenes.map(s=>s.canvas));const result=planCoherentWorkspace({ scenes: f.scenes, baseline: f.baseline, direction, render: f.render });
 assert.equal(result.diagnostic.status,'resolved',JSON.stringify(result.diagnostic));assert.ok(result.diagnostic.reflows.some(x=>x.kind==='unchanged-subtree-shape'));
 const [a,b]=f.scenes.map(s=>new Map(f.render(s,result.coordinates.get(s.canvas)).map(n=>[getNodeId(n),n])));
 const ar=a.get(f.id('source')),br=b.get(f.id('source'));
 assert.ok(Math.hypot(ar.x-br.x,ar.y-br.y)>1,'actual displacement survives');
 for(const id of ['a','b']){const p=a.get(f.id(id)),q=b.get(f.id(id));assert.ok(Math.abs((p.x-ar.x)-(q.x-br.x))<1e-6);assert.ok(Math.abs((p.y-ar.y)-(q.y-br.y))<1e-6);}
 assert.equal(JSON.stringify(f.scenes.map(s=>s.canvas)),original);
});
for(const options of [{deform:false},{material:true}])test(`no owned complete-shape defect preserves accepted map ${JSON.stringify(options)}`,()=>{
 const f=fixture(options);const fail=()=>{throw Error('unnecessary metric work');};const result=planCoherentWorkspace({ scenes: f.scenes, baseline: f.baseline, direction: f.direction, render: f.render, metrics: {measureCategoryText:fail,measureTreeInk:fail,measureTreeLabel:fail} });
 assert.equal(result.coordinates,f.baseline);assert.equal(result.diagnostic.status,'unchanged');assert.equal(result.diagnostic.evaluations,0);
});
test('exhausted backward clearance budget returns the accepted plan unchanged',()=>{
 const f=fixture(),labels=new Map();
 for(const [index,scene] of f.scenes.entries()){
  const runs=new Map();labels.set(scene.canvas,runs);
  for(let k=0;k<10;k++){
   const id=x=>`gap-${k}/${x}`,x=10000+k*3000;
   const branch={id:id('p'),label:'P',children:[{id:id('left'),label:index?'expanded':'L',children:[{id:id('word'),label:'W'}]},{id:id('right'),label:'R'}]};
   scene.canvas.children.push(branch);
   for(const [name,point] of [['p',{x,y:0}],['left',{x:x-180,y:400}],['right',{x:x+180,y:400}],['word',{x:x-180,y:800}]]){
    scene.step.replayVisibleNodeIds.push(id(name));scene.coordinates.set(id(name),point);
   }
   runs.set(id('left'),[{kind:'category',width:index?1000:80}]);
  }
  scene.nodes=new Map(f.render(scene,scene.coordinates).map(n=>[getNodeId(n),n]));
 }
 const prior=JSON.stringify([...f.baseline].map(([canvas,points])=>[canvas,[...points]]));
 const result=planCoherentWorkspace({ scenes: f.scenes, baseline: f.baseline, direction: f.direction, render: f.render, metrics: {treeLabelRuns:labels,measureTreeLabel:run=>({x:-run.width/2,y:-40,width:run.width,height:55})} });
 assert.equal(result.diagnostic.status,'infeasible');assert.equal(result.diagnostic.corrections,8);assert.equal(result.coordinates,f.baseline);
 assert.equal(JSON.stringify([...f.baseline].map(([canvas,points])=>[canvas,[...points]])),prior);
});

for(const options of [{kind:'authored-anchor-link'},{key:'0:0'}])test(`unowned reparented shape is detected without granting motion ${JSON.stringify(options)}`,()=>{
 const f=fixture(options),result=planCoherentWorkspace({ scenes: f.scenes, baseline: f.baseline, direction: f.direction, render: f.render });
 assert.ok(result.diagnostic.reflows.some(x=>x.kind==='unchanged-subtree-shape'));
 if(result.diagnostic.status==='resolved'){
  const [a,b]=f.scenes.map(s=>new Map(f.render(s,result.coordinates.get(s.canvas)).map(n=>[getNodeId(n),n])));
  for(const id of ['source','a','b']){const p=a.get(f.id(id)),q=b.get(f.id(id));assert.ok(Math.hypot(p.x-q.x,p.y-q.y)<1e-6);}
 }else assert.equal(result.coordinates,f.baseline);
});

const leaf = (id, label, word, extra = {}) => ({ id, label, ...(word === undefined ? {} : { word }), ...extra, children: [] });
const node = (id, label, ...children) => ({ id, label, children });
const stage = (statement, forest, relations = []) => ({ statement, stageRecord: statement, relations, workspaceForest: [forest] });
const send = () => leaf('v_send', 'V', 'send', { lineageId: 'L_send' });
const lower = verb => node('vp_low', 'VP', leaf('np_brother', 'NP', 'her brother'),
  node('vbar_low', "V'", verb, leaf('np_letter', 'NP', 'a letter')));
const raised = () => node('vbar_up', "V'", send(), lower(leaf('t_v', 'V', undefined, { lineageId: 'L_send', silent: true })));
const shell = subject => node('vp_up', 'VP', subject, raised());

// Reduced from Claude Opus 5.5's Larsonian analysis of "She sent her brother a
// letter." (qualification run n3-54-en-double-object). An upper V′ takes an
// empty V head beside the lower VP; the verb later replaces that head. The
// attachment lifetime of the later V′ carried its rows back into the stage that
// built it, raising V′ and the VP but leaving the empty V a row lower.
const larsonianShell = {
  sentence: 'She sent her brother a letter.',
  derivationStages: [
    stage('The lower VP is formed.', lower(send())),
    stage('An upper VP shell with an empty V head takes the lower VP.',
      node('vbar_up', "V'", leaf('v_empty', 'V', undefined, { silent: true }), lower(send()))),
    stage('The verb raises into the empty upper V.', raised(),
      [{ relation: 'head-movement', anchors: { moved: 'v_send', trace: 't_v' }, priorAnchors: { substitutionSite: 'v_empty' } }]),
    stage('The subject merges in the upper specifier.', shell(leaf('np_she', 'NP', 'she', { lineageId: 'L_she' }))),
    stage('Past-tense INFL merges with the VP.', node('ibar', "I'", leaf('i_past', 'I[+past]'),
      shell(leaf('np_she', 'NP', 'she', { lineageId: 'L_she' })))),
    stage('The subject raises to the specifier of IP.', node('ip', 'IP', leaf('np_she', 'NP', 'she', { lineageId: 'L_she' }),
      node('ibar', "I'", leaf('i_past', 'I[+past]'), shell(leaf('t_she', 'NP', undefined, { lineageId: 'L_she', silent: true })))),
    [{ relation: 'NP-movement', anchors: { moved: 'np_she', trace: 't_she' } }])
  ]
};

test('a daughter outside a reserved attachment lifetime stays on its sisters\' row', () => {
  const { findings } = auditVisualRecord('larsonian-shell', larsonianShell, { viewports: VIEWPORTS });
  assert.deepEqual(findings.filter(finding => ['branch-geometry', 'parent-centring'].includes(finding.rule))
    .map(finding => `${finding.frame}@${finding.viewport}: ${finding.detail}`), []);
});

function scene({ attached = false, dx = 0, dy = 0, childX = 0, childY = 100,
  secondX = 80, changedWord = false, hiddenParent = false, extraChild = false } = {}) {
  const component = { id: 'phrase', label: 'XP', children: [
    { id: 'word', label: 'word', word: changedWord ? 'different' : 'same' },
    { id: 'second', label: 'Y' }
  ] };
  if (extraChild) component.children.push({ id: 'new', label: 'Z' });
  const root = d3.hierarchy(attached ? { id: 'parent', label: 'TP', children: [component] } : component);
  applyVizIds(root);
  const positions = { parent: [dx, dy - 100], phrase: [dx, dy], word: [dx + childX, dy + childY],
    second: [dx + secondX, dy + 100], new: [dx + 100, dy + 100] };
  return new Map(root.descendants().filter(node => !(hiddenParent && getNodeId(node) === 'parent')).map(node => {
    const [x, y] = positions[getNodeId(node)];
    return [getNodeId(node), Object.assign(node, { x, y })];
  }));
}
const increased = (baseline, candidate) => [...candidate].some(([pair, value]) => value > (baseline.get(pair) ?? 0) + 1e-6);
for (const sign of [1, -1]) {
  test(`${sign}: an unchanged component may attach by rigid translation`, () => {
    const changes = attachmentShapeChanges(scene(), scene({ attached: true, dx: sign * 400, dy: 500 }));
    assert.equal(changes.size, 3);
    assert([...changes.values()].every(value => value === 0));
  });
  test(`${sign}: the actual merge cannot hide new internal horizontal or rank deformation`, () => {
    const before = scene(), baseline = attachmentShapeChanges(before, scene({ attached: true }));
    assert(increased(baseline, attachmentShapeChanges(before, scene({ attached: true, childX: sign * 40 }))));
    assert(increased(baseline, attachmentShapeChanges(before, scene({ attached: true, childY: 120 }))));
  });
  test(`${sign}: per-member comparison cannot trade an old deformation for a different member`, () => {
    const before = scene();
    const baseline = attachmentShapeChanges(before, scene({ attached: true, childX: sign * 100 }));
    const candidate = attachmentShapeChanges(before, scene({ attached: true, secondX: 80 + sign * 90 }));
    assert(Math.max(...candidate.values()) < Math.max(...baseline.values()));
    assert(increased(baseline, candidate));
  });
}

test('genuine material and topology changes are not unchanged-component attachments', () => {
  assert.equal(attachmentShapeChanges(scene(), scene({ attached: true, changedWord: true })).size, 0);
  assert.equal(attachmentShapeChanges(scene(), scene({ attached: true, extraChild: true })).size, 0);
});
test('invisible ancestry does not create a false attachment', () => {
  assert.equal(attachmentShapeChanges(scene(), scene({ attached: true, hiddenParent: true })).size, 0);
});
test('measuring deformation preserves all original nodes and coordinates', () => {
  const before = scene(), after = scene({ attached: true, childX: 30 });
  const capture = nodes => [...nodes].map(([id, node]) => [id, node.data, node.x, node.y]);
  const original = structuredClone([capture(before), capture(after)]);
  attachmentShapeChanges(before, after);
  assert.deepEqual([capture(before), capture(after)], original);
});

describe('Workspace shape reflows', () => {
  const atom = (id, word) => ({ id, label: id.toUpperCase(), ...(word ? { word } : {}) });
  const fork = (id, ...children) => ({ id, label: id.toUpperCase(), children });
  const forest = (...children) => ({ id: 'forest', label: 'Workspace', replayOrigin: { kind: 'workspace' }, children });
  const subtree = () => fork('sub', atom('a'), atom('b'));
  function fixture(canvases, positions, steps = []) {
    const render = (scene, points) => {
      const root = d3.hierarchy(scene.canvas); applyVizIds(root);
      const visible = new Set(scene.step.replayVisibleNodeIds);
      return root.descendants().filter(node => visible.has(getNodeId(node))).map(node => Object.assign(node, points.get(getNodeId(node))));
    };
    const scenes = canvases.map((canvas, index) => {
      const root = d3.hierarchy(canvas); applyVizIds(root);
      const visible = root.descendants().filter(node => node.data.replayOrigin?.kind !== 'workspace').map(getNodeId);
      const coordinates = new Map(Object.entries(positions[index]).map(([id, [x, y]]) => [id, { x, y }]));
      const step = { replayCanvasData: canvas, replayVisibleNodeIds: visible, replayKind: 'micro', replayFrameIndex: index,
        operation: 'LexicalSelect', targetNodeId: 'fresh', ...steps[index] };
      const scene = { canvas, step, size: [5000, 1800], coordinates, nodes: new Map() };
      scene.nodes = new Map(render(scene, coordinates).map(node => [getNodeId(node), node]));
      return scene;
    });
    return { scenes, baseline: new Map(scenes.map(scene => [scene.canvas, scene.coordinates])), render };
  }
  const detect = input => unchangedWorkspaceShapeReflows(input.scenes, input.baseline, input.render);
  const common = { host: [0, 0], sub: [-400, 300], a: [-700, 600], b: [-100, 600], other: [400, 300] };

  for (const operation of [
    { replayKind: 'micro', operation: 'Project' },
    { replayKind: 'relation', operation: 'PF realization', replayRelationIdentity: { stageIndex: 1, relationIndex: 0 } },
    { replayKind: 'macro', operation: 'StageRecord' },
  ]) test(`same-parent complete-subtree deformation triggers on ${operation.replayKind}`, () => {
    const before = fork('host', subtree(), atom('other')), after = structuredClone(before);
    after.children[1].word = 'new material outside the subtree';
    const input = fixture([before, after], [common, { ...common, a: [-850, 600], b: [50, 600] }], [{}, operation]);
    assert.deepEqual(detect(input), [{ index: 1, rootId: 'sub', kind: 'unchanged-subtree-shape' }]);
  });

  test('an unchanged parent reports the deformation once for its complete subtree', () => {
    const before = fork('host', subtree(), atom('other'));
    const input = fixture([before, structuredClone(before)], [common, { ...common, a: [-850, 600], b: [50, 600] }]);
    assert.deepEqual(detect(input), [{ index: 1, rootId: 'host', kind: 'unchanged-subtree-shape' }]);
  });

  test('complete rigid translation at an owned merge preserves the accepted plan by identity', () => {
    const input = fixture([forest(subtree(), atom('r')), fork('wrapper', subtree(), atom('r'))],
      [{ sub: [0, 0], a: [-300, 300], b: [300, 300], r: [2000, 0] },
        { wrapper: [1500, 0], sub: [1000, 300], a: [700, 600], b: [1300, 600], r: [2000, 300] }],
      [{}, { operation: 'ExternalMerge', targetNodeId: 'wrapper', sourceNodeIds: ['sub', 'r'] }]);
    assert.deepEqual(detect(input), []);
    const forbidden = () => { throw Error('valid plan must not measure'); };
    const result = planCoherentWorkspace({ scenes: input.scenes, baseline: input.baseline, direction: 'ltr', render: input.render, metrics: { measureCategoryText: forbidden, measureTreeInk: forbidden, measureTreeLabel: forbidden } });
    assert.equal(result.coordinates, input.baseline); assert.equal(result.diagnostic.status, 'unchanged');
  });

  for (const change of ['word', 'label', 'silent', 'missing']) test(`changed ${change} material is not claimed as an unchanged complete subtree`, () => {
    const before = subtree(), after = structuredClone(before);
    if (change === 'missing') after.children.pop();
    else after.children[0][change] = change === 'silent' ? true : 'new authored material';
    const input = fixture([before, after], [{ sub: [0, 0], a: [-300, 300], b: [300, 300] },
      { sub: [0, 0], a: [-600, 300], b: [600, 300] }]);
    assert.deepEqual(detect(input), []);
  });

  test('generated display casing is compared through its current authored owner', () => {
    const before = fork('owner', { id: 'word', label: 'The', word: 'The', replayOrigin: { kind: 'word', ownerId: 'owner' } });
    before.word = 'the';
    const after = structuredClone(before); after.children[0].word = after.children[0].label = 'the';
    const input = fixture([before, after], [{ owner: [0, 0], word: [0, 300] }, { owner: [0, 0], word: [0, 500] }]);
    assert.deepEqual(detect(input), [{ index: 1, rootId: 'owner', kind: 'unchanged-subtree-shape' }]);
  });

  test('invisible future ancestors do not claim a disconnected visible subtree', () => {
    const before = fork('host', { ...fork('hidden', subtree()), replayLayoutOnly: true }), after = structuredClone(before);
    const input = fixture([before, after],
      [{ host: [0, 0], hidden: [0, 200], sub: [0, 400], a: [-300, 700], b: [300, 700] },
        { host: [1000, 0], hidden: [1000, 200], sub: [0, 400], a: [-600, 700], b: [600, 700] }]);
    assert.deepEqual(detect(input), [{ index: 1, rootId: 'sub', kind: 'unchanged-subtree-shape' }]);
  });

  test('an unrelated current movement grants no pose exemption to the detected branch', () => {
    const before = forest(subtree(), atom('source', 'move'));
    const after = forest(subtree(), { ...atom('source', 'trace'), silent: true }, atom('landing', 'move'));
    const input = fixture([before, after],
      [{ sub: [0, 0], a: [-300, 300], b: [300, 300], source: [2000, 900] },
        { sub: [700, 0], a: [250, 300], b: [1150, 300], source: [2000, 900], landing: [3000, 900] }],
      [{}, { replayKind: 'relation', replayRelationIdentity: { stageIndex: 1, relationIndex: 0 },
        replayRelationLinks: [{ authoredRelationKey: '1:0', renderFamily: 'trajectory', priorSourceNodeId: 'source', witnessNodeId: 'source', targetNodeId: 'landing' }] }]);
    const result = planCoherentWorkspace({ scenes: input.scenes, baseline: input.baseline, direction: 'ltr', render: input.render });
    assert.equal(result.diagnostic.status, 'resolved', JSON.stringify(result.diagnostic));
    assert.ok(result.diagnostic.reflows.some(seed => seed.kind === 'unchanged-subtree-shape'));
    const points = input.scenes.map(scene => result.coordinates.get(scene.canvas));
    for (const id of ['sub', 'a', 'b']) assert.deepEqual(points[0].get(id), points[1].get(id));
    assert.ok(Math.abs(points[1].get('landing').x - points[0].get('source').x) > 1);
  });

  test('maximal unchanged components render each adjacent scene only once', () => {
    let tree = atom('leaf');
    for (let index = 0; index < 200; index++) tree = fork(`p${index}`, tree);
    const base = Object.fromEntries(d3.hierarchy(tree).descendants().map((node, index) => [node.data.id, [0, index * 220]]));
    const canvases = Array.from({ length: 5 }, () => structuredClone(tree));
    const positions = canvases.map((_, index) => ({ ...base, leaf: [0, base.leaf[1] + index * 50] }));
    const input = fixture(canvases, positions); let renders = 0;
    const result = unchangedWorkspaceShapeReflows(input.scenes, input.baseline, (...args) => { renders++; return input.render(...args); });
    assert.equal(renders, 5); assert.equal(result.length, 4);
    assert.ok(result.every(seed => seed.rootId === 'p199'));
  });

  for (const replayKind of ['micro', 'relation', 'macro']) test(`rigid unowned subtree motion is detected on ${replayKind}`, () => {
    const tree = subtree(), first = { sub: [0, 0], a: [-300, 300], b: [300, 300] };
    const input = fixture([tree, structuredClone(tree)], [first, { sub: [150, 0], a: [-150, 300], b: [450, 300] }], [{}, { replayKind }]);
    assert.deepEqual(detect(input), []);
    assert.deepEqual(workspaceContinuityReflows(input.scenes, input.baseline, input.render),
      [{ index: 1, rootId: 'sub', kind: 'unowned-component-motion' }]);
  });

  test('a current movement does not hide an unchanged singleton sibling teleport', () => {
    const parent = fork('parent', atom('source'), atom('other'));
    const input = fixture([forest(parent), forest(structuredClone(parent), atom('landing'))],
      [{ parent: [0, 0], source: [-300, 300], other: [300, 300] },
        { parent: [100, 0], source: [-200, 300], other: [400, 300], landing: [2000, 0] }],
      [{}, { replayKind: 'relation', replayRelationIdentity: { stageIndex: 1, relationIndex: 0 },
        replayRelationLinks: [{ authoredRelationKey: '1:0', renderFamily: 'trajectory', priorSourceNodeId: 'source', witnessNodeId: 'source', targetNodeId: 'landing' }] }]);
    assert.deepEqual(workspaceContinuityReflows(input.scenes, input.baseline, input.render),
      [{ index: 1, rootId: 'other', kind: 'unowned-component-motion' }]);
  });

  test('PF spelling changes require a stable point without falsely claiming unchanged material', () => {
    const input = fixture([atom('word', 'old'), atom('word', 'new')], [{ word: [0, 0] }, { word: [40, 0] }],
      [{}, { replayKind: 'relation', operation: 'PF' }]);
    assert.deepEqual(detect(input), []);
    assert.deepEqual(workspaceContinuityReflows(input.scenes, input.baseline, input.render),
      [{ index: 1, rootId: 'word', kind: 'unowned-component-motion' }]);
  });

  test('missing material does not fabricate stationary points', () => {
    const input = fixture([atom('old'), atom('new')], [{ old: [0, 0] }, { new: [1000, 0] }]);
    assert.deepEqual(workspaceContinuityReflows(input.scenes, input.baseline, input.render), []);
  });

  test('an exact Project translation returns the existing plan by identity', () => {
    const input = fixture([atom('word'), fork('head', atom('word'))], [{ word: [0, 0] }, { head: [500, 0], word: [500, 300] }],
      [{}, { operation: 'Project', targetNodeId: 'head', sourceNodeIds: ['word'] }]);
    assert.deepEqual(workspaceContinuityReflows(input.scenes, input.baseline, input.render), []);
    const forbidden = () => { throw Error('valid Project must not measure'); };
    const result = planCoherentWorkspace({ scenes: input.scenes, baseline: input.baseline, direction: 'ltr', render: input.render, metrics: { measureCategoryText: forbidden } });
    assert.equal(result.coordinates, input.baseline); assert.equal(result.diagnostic.status, 'unchanged');
  });

  test('same-canvas stable moments retain object identity and deterministic zero-work diagnostics', () => {
    const tree = subtree(), points = { sub: [0, 0], a: [-300, 300], b: [300, 300] };
    const input = fixture([tree, tree], [points, points], [{}, { replayKind: 'relation', operation: 'Agree' }]);
    const forbidden = () => { throw Error('unchanged canvas must not measure'); };
    for (let repeat = 0; repeat < 3; repeat++) {
      assert.deepEqual(workspaceContinuityReflows(input.scenes, input.baseline, input.render), []);
      const result = planCoherentWorkspace({ scenes: input.scenes, baseline: input.baseline, direction: 'ltr', render: input.render, metrics: { measureCategoryText: forbidden } });
      assert.equal(result.coordinates, input.baseline);
      assert.deepEqual(result.diagnostic, { status: 'unchanged', reflows: [], evaluations: 0, corrections: 0 });
    }
  });
});
