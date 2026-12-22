import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { withinWorkspaceVisualPreference } from '../replay/workspaceVisualPreference.ts';
import {
  workspaceVisualScore,
  compareWorkspaceVisualScores,
  workspaceGapProposals,
  adjustWorkspaceGapPreference,
  workspaceRealizedGap,
  workspaceFinalWidth,
  keepsWorkspaceFinalWidth,
  keepsWorkspaceFinalExtent,
  workspaceVisualSummary
} from '../replay/workspaceVisualScore.ts';
import * as d3 from 'd3';
import { applyVizIds, getNodeId } from '../replay/displayIdentity.ts';
import { reserveCompleteComponentLifetime as reserve } from '../replay/workspaceComponentLifetime.ts';
import { workspaceReferenceRank } from '../replay/workspaceReferenceRank.ts';
import { stageVerticalGeometry } from '../replay/stageVerticalGeometry.ts';
import { TREE_ROW_HEIGHT } from '../replay/treeSpacing.ts';
import { prepareWorkspaceLifetimeContours, workspaceContourCandidates } from '../replay/workspaceLifetimeContours.ts';
import {
  workspaceNativeVerticalReference,
  matchesWorkspaceNativeVerticalReference
} from '../replay/workspaceNativeVerticalReference.ts';

const tree = (id, ...children) => ({id,children});
function frame(roots, positions) {
  const nodes = new Map();
  const build = node => {
    const children = node.children.map(build),origin=positions.get(node.id);
    const members = new Map([[node.id,{x:0,y:0}]]);
    for(const child of children) for(const[id,p]of child.members) {
      const offset=positions.get(child.id);
      members.set(id,{x:p.x+offset.x-origin.x,y:p.y+offset.y-origin.y});
    }
    const result={id:node.id,incarnation:nodes.size,first:0,last:0,children,members,obstacles:[]};
    nodes.set(node.id,result);return result;
  };
  return {roots:roots.map(build),nodes,step:{}};
}
const coordinates = entries => new Map(entries.map(([id,x,y=0])=>[id,{x,y}]));
function simple(delta=0) {
  const roots=[tree('p',tree('a'),tree('b'))];
  const before=coordinates([['p',80,40],['a',-420,240],['b',580,240]]);
  const after=coordinates([['p',0,0],['a',-500-delta,200],['b',500+delta,200]]);
  return {roots,before,after};
}
for(const[delta,expected]of[[0,true],[5,true],[10,true],[10.01,false]])test(`global preference bound ${delta}`,()=>{
  const {roots,before,after}=simple(delta);
  assert.equal(withinWorkspaceVisualPreference(frame(roots,after),before),expected);
});
for(const[halfGap,expected]of[[11,true],[11.01,false],[30,false]])test(`a tiny fork in a large tree retains its own span bound (${halfGap})`,()=>{
  const roots=[tree('root',tree('left'),tree('small',tree('a'),tree('b')),tree('right'))];
  const before=coordinates([['root',0],['left',-10000,200],['small',0,200],['a',-10,400],['b',10,400],['right',10000,200]]);
  const after=new Map([...before].map(([id,p])=>[id,{...p}]));after.get('a').x=-halfGap;after.get('b').x=halfGap;
  assert.equal(withinWorkspaceVisualPreference(frame(roots,after),before),expected);
});
test('vertical geometry cannot be traded for a small horizontal score',()=>{
  const {roots,before,after}=simple();after.get('a').y+=0.01;
  assert.equal(withinWorkspaceVisualPreference(frame(roots,after),before),false);
});
for(const[start,end]of[[0,1],[1,0],[1,-1]])test(`zero or direction-changing local span ${start} to ${end}`,()=>{
  const roots=[tree('p',tree('a'),tree('middle'),tree('b'))];
  const before=coordinates([['p',0],['a',-1000,200],['middle',start,200],['b',1000,200]]);
  const after=new Map([...before].map(([id,p])=>[id,{...p}]));after.get('middle').x=end;
  assert.equal(withinWorkspaceVisualPreference(frame(roots,after),before),false);
});
test('each independent root gets its own displacement bound',()=>{
  const input=simple(11);input.roots.push(tree('distant',tree('x'),tree('y')));
  for(const map of [input.before,input.after]) for(const[id,p]of coordinates([['distant',0],['x',-100000,200],['y',100000,200]]))map.set(id,p);
  assert.equal(withinWorkspaceVisualPreference(frame(input.roots,input.after),input.before),false);
});
test('preference evaluation does not mutate coordinates or depend on opaque IDs',()=>{
  const input=simple(5),snapshot=JSON.stringify([...input.before]),value=frame(input.roots,input.after);
  const encode=part=>tree(`opaque/${part.id}`,...part.children.map(encode));
  const rename=map=>new Map([...map].map(([id,p])=>[`opaque/${id}`,{...p}]));
  assert.equal(withinWorkspaceVisualPreference(value,input.before),true);
  assert.equal(withinWorkspaceVisualPreference(frame(input.roots.map(encode),rename(input.after)),rename(input.before)),true);
  assert.equal(JSON.stringify([...input.before]),snapshot);
});
test('incomplete accepted reference cannot terminate refinement',()=>{
  const input=simple();input.before.delete('a');
  assert.equal(withinWorkspaceVisualPreference(frame(input.roots,input.after),input.before),false);
});

describe('Scoring alternative layouts', () => {
  const tree = (id, ...children) => ({ id, children });
  const points = entries => new Map(entries.map(([id, x, y = 0]) => [id, { x, y }]));
  function frame(roots, positions) {
    const nodes = new Map();
    const visit = node => {
      const children = node.children.map(visit), origin = positions.get(node.id);
      const members = new Map([[node.id, { x: 0, y: 0 }]]);
      for (const child of children) for (const [id, point] of child.members) {
        const offset = positions.get(child.id);
        members.set(id, { x: point.x + offset.x - origin.x, y: point.y + offset.y - origin.y });
      }
      const result = { id: node.id, incarnation: nodes.size, first: 0, last: 0, children, members, obstacles: [] };
      nodes.set(node.id, result); return result;
    };
    return { roots: roots.map(visit), nodes, step: {} };
  }
  const root = tree('p', tree('small', tree('a'), tree('b')), tree('right'));
  const reference = points([['p', 0], ['small', -500, 210], ['a', -510, 420], ['b', -490, 420], ['right', 500, 210]]);

  const metrics = ({ local = [.5], drift = .01, width = .01, aggregate = 10, roots } = {}) => ({
    localDistortions: local, rootDisplacement: drift, widthDeviation: width, squaredDisplacement: aggregate,
    maxX: drift * 1000, roots: roots ?? new Map([['root', { widthError: width * 1000, maxX: drift * 1000 }]])
  });

  test('local improvement cannot purchase worse final width or root displacement', () => {
    const before = metrics({ local: [2.490], drift: 425.967 / 3282.669, width: .1186 });
    const after = metrics({ local: [2.018], drift: 1252.194 / 3282.669, width: .3139, aggregate: 1 });
    assert.equal(compareWorkspaceVisualScores(after, before), 1);
    assert.equal(keepsWorkspaceFinalExtent(after, before), false);
  });
  test('a balanced-score improvement is still refused when final width worsens', () => {
    const before = metrics({ local: [.5], width: .01 }), after = metrics({ local: [.4], width: .02 });
    assert.equal(compareWorkspaceVisualScores(after, before), -1);
    assert.equal(keepsWorkspaceFinalExtent(after, before), false);
  });
  test('a balanced-score improvement is still refused when root drift worsens', () => {
    const before = metrics({ local: [.5], drift: .01 }), after = metrics({ local: [.4], drift: .02 });
    assert.equal(compareWorkspaceVisualScores(after, before), -1);
    assert.equal(keepsWorkspaceFinalExtent(after, before), false);
  });
  test('closer local proportions with preserved final extent are eligible', () => {
    const before = metrics(), after = metrics({ local: [.4], aggregate: 1000 });
    assert.equal(compareWorkspaceVisualScores(after, before), -1);
    assert.equal(keepsWorkspaceFinalExtent(after, before), true);
  });
  test('a small root cannot worsen behind the unchanged maximum of a large root', () => {
    const before = metrics({ roots: new Map([['small', { widthError: 10, maxX: 20 }], ['large', { widthError: 1000, maxX: 2000 }]]) });
    const after = metrics({ roots: new Map([['small', { widthError: 30, maxX: 40 }], ['large', { widthError: 1000, maxX: 2000 }]]) });
    assert.equal(keepsWorkspaceFinalExtent(after, before), false);
    assert.equal(keepsWorkspaceFinalExtent(metrics(), before), false);
  });
  test('balanced ranking uses the existing local and root preference scales', () => {
    const local = metrics({ local: [.20], drift: .01, width: 0 });
    const global = metrics({ local: [.10], drift: .03, width: 0 });
    assert.equal(compareWorkspaceVisualScores(local, global), -1);
  });
  test('aggregate error remains only a final tie-break', () => {
    const before = metrics();
    assert.equal(compareWorkspaceVisualScores({ ...before, squaredDisplacement: 9 }, before), -1);
    assert.equal(compareWorkspaceVisualScores(before, before), 0);
  });
  test('rounding in an unchanged dominant fork does not hide a narrower, closer plan', () => {
    const before = metrics({ local: [2.4895151447343133, 2.4895151447343133, 2.4895151447343125],
      drift: 504.713 / 3282.669, width: .157, aggregate: 900 });
    const after = metrics({ local: [2.4895151447343133, 2.4895151447343133, 2.4895151447343133],
      drift: 425.967 / 3282.669, width: .1186, aggregate: 700 });
    assert.equal(compareWorkspaceVisualScores(after, before), -1);
    assert.equal(compareWorkspaceVisualScores(before, after), 1);
    assert.equal(keepsWorkspaceFinalExtent(after, before), true);
  });
  test('preference roundoff does not mask a substantive dominant error', () => {
    const before = metrics({ local: [2.49], aggregate: 1000 });
    const after = metrics({ local: [2.49 + 1e-10], aggregate: 1 });
    assert.equal(compareWorkspaceVisualScores(after, before), 1);
  });
  test('equal unbounded errors still allow finite dimensions to decide', () => {
    const before = metrics({ local: [Infinity, .5], aggregate: 1 });
    const after = metrics({ local: [Infinity, .4], aggregate: 1000 });
    assert.equal(compareWorkspaceVisualScores(after, before), -1);
    assert.equal(compareWorkspaceVisualScores(after, after), 0);
  });
  test('actual score includes width deviation and per-root world-coordinate caps', () => {
    const after = new Map(reference);
    after.set('small', { x: -600, y: 210 }); after.set('a', { x: -610, y: 420 });
    after.set('b', { x: -590, y: 420 }); after.set('right', { x: 600, y: 210 });
    const score = workspaceVisualScore(frame([root], after), reference);
    assert.equal(score.roots.get('p').widthError, 200);
    assert.equal(score.roots.get('p').maxX, 100);
    assert.equal(score.widthDeviation, 200 / 1010);
    assert.equal(score.rootDisplacement, 100 / 1010);
  });
  test('score is independent of whole-tree translation, reflection and opaque IDs', () => {
    const expected = workspaceVisualScore(frame([root], reference), reference);
    const transform = map => new Map([...map].map(([id, point]) => ['id/' + id, { x: 1000 - point.x, y: point.y + 700 }]));
    const renamed = part => tree('id/' + part.id, ...part.children.map(renamed));
    const positions = transform(reference), actual = workspaceVisualScore(frame([renamed(root)], positions), positions);
    assert.deepEqual(workspaceVisualSummary(actual), workspaceVisualSummary(expected));
    assert.deepEqual([...actual.roots.values()], [...expected.roots.values()]);
  });
  test('zero-span changes compare and serialize explicitly without NaN', () => {
    const roots = [tree('p', tree('left'), tree('middle'), tree('right'))];
    const before = points([['p', 0], ['left', -500, 210], ['middle', 0, 210], ['right', 500, 210]]);
    const after = new Map(before); after.set('middle', { x: 100, y: 210 });
    const changed = workspaceVisualScore(frame(roots, after), before), original = workspaceVisualScore(frame(roots, before), before);
    assert.equal(changed.localDistortions[0], Infinity);
    assert.equal(compareWorkspaceVisualScores(changed, changed), 0);
    assert.equal(compareWorkspaceVisualScores(changed, original), 1);
    assert.equal(workspaceVisualSummary(changed).worstLocal, 'unbounded');
  });
  test('missing and nonfinite reference geometry cannot receive a preference score', () => {
    const missing = new Map(reference); missing.delete('a');
    assert.equal(workspaceVisualScore(frame([root], reference), missing), undefined);
    const invalid = new Map(reference); invalid.set('a', { x: NaN, y: 420 });
    assert.equal(workspaceVisualScore(frame([root], invalid), reference), undefined);
  });
  test('sub-epsilon world-coordinate noise does not reorder exact poses', () => {
    const noisy = new Map(reference); noisy.set('a', { x: -510 + 1e-8, y: 420 });
    assert.equal(compareWorkspaceVisualScores(workspaceVisualScore(frame([root], noisy), reference), workspaceVisualScore(frame([root], reference), reference)), 0);
  });
  test('the exact old gap is tried within the original three-proposal budget', () => {
    assert.deepEqual(workspaceGapProposals(1000, 913), [913, 750, 1500]);
    assert.deepEqual(workspaceGapProposals(1000, 1000), [750, 1500, 250]);
    assert.deepEqual(workspaceGapProposals(1000, 750), [750, 1500, 250]);
    assert.deepEqual(workspaceGapProposals(1000, NaN), [750, 1500, 250]);
  });
  test('proposals target the actual final fork instead of its unfulfilled preferred gap', () => {
    const roots = [tree('p', tree('a'), tree('b'))];
    const prior = frame(roots, points([['p', 0], ['a', -20, 210], ['b', 20, 210]]));
    const current = frame(roots, points([['p', 0], ['a', -200, 210], ['b', 200, 210]]));
    const finalReference = points([['p', 0], ['a', -100, 210], ['b', 100, 210]]);
    const realized = workspaceRealizedGap(prior.roots[0], 1, [prior, current], finalReference, points([['a', -20], ['b', 20]]));
    assert.deepEqual(realized, { current: 400, reference: 200 });
    assert.equal(workspaceGapProposals(realized.current, realized.reference)[0], 200);
  });
  test('an earlier-only fork uses its own complete occurrence and reference', () => {
    const prior = frame([tree('p', tree('a'), tree('b'))], points([['p', 0], ['a', -200, 210], ['b', 200, 210]]));
    const final = frame([tree('other', tree('c'), tree('d'))], points([['other', 0], ['c', -700, 210], ['d', 700, 210]]));
    assert.deepEqual(workspaceRealizedGap(prior.roots[0], 1, [prior, final], new Map(), points([['a', -100], ['b', 100]])), { current: 400, reference: 200 });
  });
  test('reused parent ID with different current children cannot lend its final gap', () => {
    const prior = frame([tree('p', tree('a'), tree('b'))], points([['p', 0], ['a', -200, 210], ['b', 200, 210]]));
    const final = frame([tree('p', tree('c'), tree('d'))], points([['p', 0], ['c', -700, 210], ['d', 700, 210]]));
    assert.deepEqual(workspaceRealizedGap(prior.roots[0], 1, [prior, final], new Map(), points([['a', -100], ['b', 100]])), { current: 400, reference: 200 });
  });

  test('independent final roots cannot spread farther apart behind unchanged local widths', () => {
    const reference = points([['a', 0], ['b', 1000]]), accepted = points([['a', -100], ['b', 1100]]);
    const expanded = points([['a', -200], ['b', 1200]]), better = points([['a', -50], ['b', 1050]]);
    assert.equal(keepsWorkspaceFinalWidth(workspaceFinalWidth(expanded), workspaceFinalWidth(accepted), workspaceFinalWidth(reference)), false);
    assert.equal(keepsWorkspaceFinalWidth(workspaceFinalWidth(better), workspaceFinalWidth(accepted), workspaceFinalWidth(reference)), true);
    assert.equal(keepsWorkspaceFinalWidth(1, 0, NaN), false);
  });

  test('a realized target adjusts the stored preference by its composed residual', () => {
    const stored = points([['parent', 0], ['a', -1895, 210], ['b', 1895, 210]]);
    const result = adjustWorkspaceGapPreference(stored, ['a', 'b'], 1, 3424, 1096);
    assert.equal(result.get('b').x - result.get('a').x, 1462);
    // Composition retains the same -366 offset for this local candidate.
    assert.equal(result.get('b').x - result.get('a').x - 366, 1096);
    assert.deepEqual(stored, points([['parent', 0], ['a', -1895, 210], ['b', 1895, 210]]));
    assert.deepEqual(result.get('parent'), stored.get('parent'));
  });
  test('a gap adjustment preserves both sister groups and their current row', () => {
    const stored = points([['p', 0], ['a', -900, 210], ['b', -700, 210], ['c', 700, 210], ['d', 1000, 210]]);
    const result = adjustWorkspaceGapPreference(stored, ['a', 'b', 'c', 'd'], 2, 1200, 600);
    assert.equal(result.get('c').x - result.get('b').x, 800);
    assert.equal(result.get('b').x - result.get('a').x, 200);
    assert.equal(result.get('d').x - result.get('c').x, 300);
    assert.equal(result.get('b').x + result.get('c').x, 0);
    assert.deepEqual([...result.values()].map(point => point.y), [...stored.values()].map(point => point.y));
  });
  test('matching preferred and realized gaps retain direct target behavior', () => {
    const stored = points([['a', -200, 210], ['b', 200, 210]]);
    const result = adjustWorkspaceGapPreference(stored, ['a', 'b'], 1, 400, 800);
    assert.deepEqual(result, points([['a', -400, 210], ['b', 400, 210]]));
  });
  test('unrepresentable gap corrections cannot create reversed stored slots', () => {
    const stored = points([['a', -100, 210], ['b', 100, 210]]);
    assert.equal(adjustWorkspaceGapPreference(stored, ['a', 'b'], 1, 1000, 100), undefined);
    assert.equal(adjustWorkspaceGapPreference(stored, ['a', 'b'], 0, 200, 100), undefined);
    assert.equal(adjustWorkspaceGapPreference(stored, ['a', 'missing'], 1, 200, 100), undefined);
    assert.equal(adjustWorkspaceGapPreference(stored, ['a', 'b'], 1, NaN, 100), undefined);
  });
});

const n = (id, children, label=id) => ({id,label,...(children?{children}:{})});
function scenario(direction, mode, {owned=true, changed=false}={}) {
 const source = () => n('source',[n('inside',[n('end')])], 'DP');
 const host = () => n('host',[n('h1',[n('h2')])]);
 const before = n('root',[source(),host()]);
 const later = () => n('root',[n('lower'),n('wrapper',[n('landing',mode==='source'?[n('inside',[n('end')])]:[n('landingWord')],changed?'XP':'DP'),host()])]);
 const canvases=[before,later(),later()];
 const points=[{root:[1500,0],source:[0,200],inside:[0,400],end:[0,600],host:[3000,200],h1:[2900,400],h2:[2900,600]},
 {root:[1500,0],lower:[600,200],wrapper:[3000,200],landing:[2500,500],landingWord:[2500,800],inside:[2300,800],end:[2300,1100],host:[3500,500],h1:[3700,800],h2:[3700,1100]}];
 const base=new Map(), scenes=canvases.map((canvas,i)=>{
  const root=d3.hierarchy(canvas); applyVizIds(root);
  const coords=new Map(root.descendants().map(node=>[getNodeId(node),{x:points[Math.min(i,1)][getNodeId(node)][0],y:points[Math.min(i,1)][getNodeId(node)][1]}]));
  base.set(canvas,coords);
  const nodes=new Map(root.descendants().map(node=>{const p=coords.get(getNodeId(node));Object.assign(node,{x:direction==='rtl'?5000-p.x:p.x,y:p.y});return[getNodeId(node),node];}));
  const step=i===1?{replayKind:'relation',replayRelationIdentity:{stageIndex:1,relationIndex:0},replayRelationLinks:[{authoredRelationKey:owned?'1:0':'0:0',renderFamily:'trajectory',priorSourceNodeId:'source',witnessNodeId:'lower',targetNodeId:'landing'}]}:{replayKind:'relation'};
  return{canvas,nodes,coordinates:coords,size:[5000,2000],step};
 });
 const render=(scene,coords)=>{const root=d3.hierarchy(scene.canvas);applyVizIds(root);return root.descendants().map(node=>{const p=coords.get(getNodeId(node));return Object.assign(node,{x:direction==='rtl'?5000-p.x:p.x,y:p.y});});};
 const initial=JSON.stringify([...base].map(([c,m])=>[c,[...m]]));
 const result=reserve(scenes,base,direction,2,'root',render,{throughRelations:true});
 assert.equal(JSON.stringify([...base].map(([c,m])=>[c,[...m]])),initial);
 const at=i=>new Map(render(scenes[i],result.get(canvases[i])).map(node=>[getNodeId(node),node]));
 return{at,base,canvases,result};
}
for(const direction of ['ltr','rtl']) {
 test(`${direction}: an unchanged movement host uses one complete contour before and after wrapping`,()=>{
  const {at}=scenario(direction,'host'),a=at(0),b=at(1);
  for(const id of ['h1','h2'])for(const axis of ['x','y'])assert(Math.abs(a.get(id)[axis]-a.get('host')[axis]-(b.get(id)[axis]-b.get('host')[axis]))<1e-6);
  assert.equal(a.get('host').y,b.get('wrapper').y);
 });
 test(`${direction}: a complete retained source uses the same contour at its landing`,()=>{
  const {at}=scenario(direction,'source'),a=at(0),b=at(1);
  for(const id of ['inside','end'])for(const axis of ['x','y'])assert(Math.abs(a.get(id)[axis]-a.get('source')[axis]-(b.get(id)[axis]-b.get('landing')[axis]))<1e-6);
  assert.equal(a.get('source').y,b.get('lower').y);
 });
 test(`${direction}: an unrelated relation cannot supply a landing contour`,()=>{
  const {at}=scenario(direction,'source',{owned:false}),a=at(0);
  assert.equal(a.get('source').x,direction==='rtl'?5000:0);
 });
 test(`${direction}: changed landing material cannot replace the preceding source contour`,()=>{
  const {at}=scenario(direction,'source',{changed:true}),a=at(0),b=at(1);
  assert.notEqual(a.get('inside').x-a.get('source').x,b.get('inside').x-b.get('landing').x);
 });
}

const choose = (preferred, ranks = [210], latest = ranks.at(-1), complete = true) =>
  workspaceReferenceRank(preferred, new Set(ranks), latest, 220, complete);

for (const preferred of [[420, 210], [210, 420], [420], [420, 420]]) {
  test(`current stage row replaces a reserved descendant gap: ${preferred}`, () => {
    assert.equal(choose(preferred), 210);
  });
}
test('a genuine uniform 420-unit current row is retained', () => {
  assert.equal(choose([420, 420], [420]), 420);
});
test('an unchanged lifetime keeps a valid earlier stage row', () => {
  assert.equal(choose([210, 210], [210, 214], 214), 210);
});
test('heterogeneous references without current stage evidence fail explicitly', () => {
  assert.throws(() => choose([420, 210], [], undefined), /without stage row evidence/);
});
test('unmeasured uniform references retain the existing API behavior', () => {
  assert.equal(choose([300, 300], [], undefined), 300);
  assert.equal(choose([], [], undefined, false), 220);
});
test('nonfinite or negative reference rows use only explicit current evidence', () => {
  assert.equal(choose([NaN, 210]), 210);
  assert.equal(choose([-210, -210]), 210);
  assert.throws(() => choose([NaN, 210], [], undefined), /without stage row evidence/);
});

const atom = id => ({ id, label: 'N' });
const fork = (id, ...children) => ({ id, label: 'P', children });
const ids = node => [node.id, ...(node.children ?? []).flatMap(ids)];
const step = (canvas, extra = {}) => ({ replayCanvasData: canvas, replayVisibleNodeIds: ids(canvas), replayKind: 'micro', replayFrameIndex: 0, ...extra });
const points = entries => new Map(entries.map(([id, x, y]) => [id, { x, y }]));

test('native stage row excludes only the temporary construction workspace', () => {
  const completed = fork('p', fork('compound', atom('a'), atom('b')), fork('right', atom('c')));
  const workspace = { id: 'workspace', label: 'Workspace', replayOrigin: { kind: 'workspace' }, children: [completed] };
  const geometry = stageVerticalGeometry([step(workspace), step(completed, { replayKind: 'macro' })]);
  assert.equal(geometry.rowHeight, TREE_ROW_HEIGHT);
  assert.equal(geometry.temporaryRootDepth(workspace), 1);
  assert.equal(geometry.temporaryRootDepth(completed), 0);
});
test('an authored completed forest keeps its actual container depth', () => {
  const forest = { id: 'workspace', label: 'Workspace', replayOrigin: { kind: 'workspace' }, children: [fork('p', atom('a'))] };
  const geometry = stageVerticalGeometry([step(forest, { replayKind: 'macro' })]);
  assert.equal(geometry.rowHeight, TREE_ROW_HEIGHT);
  assert.equal(geometry.temporaryRootDepth(forest), 0);
});
test('head insertion cannot preserve a future nested leaf rank in the current fork', () => {
  const host = atom('host'), source = atom('source');
  const before = fork('p', host, source);
  const after = fork('p', fork('compound', host, atom('landing')), { ...source, label: 'trace' });
  const steps = [step(before), step(after, { replayKind: 'relation', replayRelationIdentity: { stageIndex: 0, relationIndex: 0 },
    replayRelationLinks: [{ authoredRelationKey: '0:0', renderFamily: 'trajectory', priorSourceNodeId: 'source', witnessNodeId: 'source', targetNodeId: 'landing' }] })];
  const reference = new Map([
    [before, points([['p', 0, 0], ['host', -1200, 420], ['source', 1200, 210]])],
    [after, points([['p', 0, 0], ['compound', -1200, 210], ['host', -1500, 420], ['landing', -900, 420], ['source', 1200, 210]])]
  ]);
  const input = JSON.stringify(steps), saved = JSON.stringify([...reference].map(([canvas, map]) => [canvas.id, [...map]]));
  const compose = prepareWorkspaceLifetimeContours(steps, undefined, undefined, undefined, undefined, 'ltr', reference, new Map(steps.map(s => [s, 210])));
  const intrinsic = compose(), candidates = workspaceContourCandidates(intrinsic, reference);
  const preferred = new Map([...candidates].map(([id, values]) => [id, values.at(-1).positions]));
  const frames = compose(undefined, { inheritCurrentSlots: true, preferred });
  assert.equal(frames[0].nodes.get('p').members.get('host').y, 210);
  assert.equal(frames[0].nodes.get('p').members.get('source').y, 210);
  assert.equal(frames[1].nodes.get('p').members.get('compound').y, 210);
  assert.equal(frames[1].nodes.get('p').members.get('source').y, 210);
  assert.equal(frames[1].nodes.get('compound').members.get('host').y, 210);
  assert.equal(JSON.stringify(steps), input);
  assert.equal(JSON.stringify([...reference].map(([canvas, map]) => [canvas.id, [...map]])), saved);
});

function carriedRowExample({ changedMaterial = false, hidden = false, foreign = false } = {}) {
  const before = fork('p', atom('source'), atom('right'));
  const currentParent = fork(foreign ? 'other' : 'p', atom('trace'), atom('right'));
  if (changedMaterial) currentParent.label = 'Different';
  if (hidden) currentParent.children[0] = { ...fork('hidden', atom('trace')), replayLayoutOnly: true };
  const after = fork('q', atom('source'), currentParent);
  const steps = [step(before), step(after, { replayFrameIndex: 1, replayKind: 'relation',
    replayRelationIdentity: { stageIndex: 1, relationIndex: 0 },
    replayRelationLinks: [{ authoredRelationKey: '1:0', renderFamily: 'trajectory',
      priorSourceNodeId: 'source', witnessNodeId: 'trace', targetNodeId: 'source' }] })];
  if (hidden) steps[1].replayVisibleNodeIds = steps[1].replayVisibleNodeIds.filter(id => id !== 'hidden');
  const reference = new Map([
    [before, points([['p', 0, 0], ['source', -1000, 214], ['right', 1000, 214]])],
    [after, points([['q', 0, 0], ['source', -2000, 214], [currentParent.id, 2000, 214],
      ['trace', 1000, 428], ['right', 3000, 428], ...(hidden ? [['hidden', 1000, 300]] : [])])]
  ]);
  const compose = prepareWorkspaceLifetimeContours(steps, undefined, undefined, undefined, undefined, 'ltr', reference,
    new Map([[steps[0], 212], [steps[1], 214]]));
  const intrinsic = compose(), candidates = workspaceContourCandidates(intrinsic, reference);
  const preferred = new Map([...candidates].map(([id, values]) => [id, values.at(-1).positions]));
  return compose(undefined, { inheritCurrentSlots: true, preferred });
}
test('source-to-lower substitution preserves a row proved on the same current parent', () => {
  const frames = carriedRowExample();
  assert.equal(frames[0].nodes.get('p').members.get('source').y, 214);
  assert.equal(frames[0].nodes.get('p').members.get('right').y, 214);
  assert.equal(frames[1].nodes.get('p').members.get('trace').y, 214);
  assert.equal(frames[1].nodes.get('p').members.get('right').y, 214);
});
for (const [name, option] of [['changed own material', 'changedMaterial'], ['hidden intermediary', 'hidden'], ['different parent', 'foreign']]) {
  test(`${name} cannot certify another incarnation's current row`, () => {
    const frames = carriedRowExample({ [option]: true });
    assert.equal(frames[0].nodes.get('p').members.get('source').y, 212);
    assert.equal(frames[0].nodes.get('p').members.get('right').y, 212);
  });
}

describe('Vertical reference', () => {
  const tree = (id, ...children) => ({ id, children });
  const points = entries => new Map(entries.map(([id, x, y = 0]) => [id, { x, y }]));
  function frame(roots, positions, step = { replayCanvasData: {} }) {
    const nodes = new Map();
    const build = node => {
      const children = node.children.map(build), origin = positions.get(node.id);
      const members = new Map([[node.id, { x: 0, y: 0 }]]);
      for (const child of children) for (const [id, p] of child.members) {
        const offset = positions.get(child.id);
        members.set(id, { x: p.x + offset.x - origin.x, y: p.y + offset.y - origin.y });
      }
      const value = { id: node.id, incarnation: nodes.size, first: 0, last: 1, children, members, obstacles: [] };
      nodes.set(node.id, value);
      return value;
    };
    return { roots: roots.map(build), nodes, step };
  }
  function example(delta = 0) {
    const roots = [tree('p', tree('a'), tree('b'))];
    const old = points([['p', 80, 40], ['a', -420, 440], ['b', 580, 440]]);
    const nativePoints = points([['p', 0, 0], ['a', -500, 210], ['b', 500, 210]]);
    const native = frame(roots, nativePoints), reference = workspaceNativeVerticalReference(native);
    const currentPoints = points([['p', 0, 0], ['a', -500 - delta, 210], ['b', 500 + delta, 210]]);
    return { roots, old, nativePoints, native, reference, current: frame(roots, currentPoints, native.step) };
  }

  test('the default predicate still rejects corrected native Y; explicit native certification permits it', () => {
    const e = example();
    assert.ok(e.reference);
    assert.equal(withinWorkspaceVisualPreference(e.current, e.old), false);
    assert.equal(withinWorkspaceVisualPreference(e.current, e.old, e.reference), true);
  });
  for (const [delta, expected] of [[0, true], [5, true], [10, true], [10.01, false]]) {
    test(`certification leaves the root displacement threshold unchanged: ${delta}`, () => {
      const e = example(delta);
      assert.equal(withinWorkspaceVisualPreference(e.current, e.old, e.reference), expected);
    });
  }
  for (const [halfGap, expected] of [[11, true], [11.01, false], [30, false]]) {
    test(`certification leaves small local spans bounded independently: ${halfGap}`, () => {
      const roots = [tree('p', tree('left'), tree('fork', tree('a'), tree('b')), tree('right'))];
      const old = points([['p', 0], ['left', -10000, 400], ['fork', 0, 400], ['a', -10, 800], ['b', 10, 800], ['right', 10000, 400]]);
      const nativePoints = new Map([...old].map(([id, p]) => [id, { x: p.x, y: p.y / 2 }]));
      const native = frame(roots, nativePoints), reference = workspaceNativeVerticalReference(native);
      const after = new Map([...nativePoints].map(([id, p]) => [id, { ...p }]));
      after.get('a').x = -halfGap; after.get('b').x = halfGap;
      assert.equal(withinWorkspaceVisualPreference(frame(roots, after, native.step), old, reference), expected);
    });
  }
  for (const [before, after] of [[0, 1], [1, 0], [1, -1]]) {
    test(`zero and reversed spans remain rejected: ${before} to ${after}`, () => {
      const roots = [tree('p', tree('a'), tree('middle'), tree('b'))];
      const old = points([['p', 0], ['a', -1000, 400], ['middle', before, 400], ['b', 1000, 400]]);
      const nativePoints = new Map([...old].map(([id, p]) => [id, { x: p.x, y: p.y / 2 }]));
      const native = frame(roots, nativePoints), reference = workspaceNativeVerticalReference(native);
      nativePoints.get('middle').x = after;
      assert.equal(withinWorkspaceVisualPreference(frame(roots, nativePoints, native.step), old, reference), false);
    });
  }
  test('matching the final frame does not certify a changed earlier relative Y', () => {
    const earlier = example(), final = example();
    earlier.current.nodes.get('p').members.get('a').y += 0.01;
    assert.equal(matchesWorkspaceNativeVerticalReference(final.current, final.reference), true);
    assert.equal([earlier, final].every(e => matchesWorkspaceNativeVerticalReference(e.current, e.reference)), false);
  });
  test('a native snapshot cannot follow later mutations of its source points', () => {
    const e = example();
    e.native.nodes.get('p').members.get('a').y += 20;
    assert.equal(matchesWorkspaceNativeVerticalReference(e.current, e.reference), true);
    assert.equal(matchesWorkspaceNativeVerticalReference(e.native, e.reference), false);
  });
  for (const [name, change] of [
    ['relative Y', e => { e.current.nodes.get('p').members.get('a').y += 0.01; }],
    ['step identity', e => { e.current.step = { ...e.current.step }; }],
    ['canvas identity', e => { e.current.step.replayCanvasData = {}; }],
    ['incarnation', e => { e.current.nodes.get('a').incarnation += 1; }],
    ['first appearance', e => { e.current.nodes.get('a').first += 1; }],
    ['last appearance', e => { e.current.nodes.get('a').last += 1; }],
    ['child order', e => { e.current.nodes.get('p').children.reverse(); }],
    ['missing child', e => { e.current.nodes.get('p').children.pop(); }],
    ['duplicate child', e => { e.current.nodes.get('p').children[1] = e.current.nodes.get('a'); }],
    ['missing node', e => { e.current.nodes.delete('a'); }],
    ['extra node', e => { e.current.nodes.set('extra', { ...e.current.nodes.get('a'), id: 'extra' }); }],
    ['node identity', e => { e.current.nodes.set('a', { ...e.current.nodes.get('a') }); }],
    ['missing member', e => { e.current.nodes.get('p').members.delete('a'); }],
    ['extra member', e => { e.current.nodes.get('p').members.set('extra', { x: 1, y: 1 }); }],
    ['substituted member', e => { e.current.nodes.get('p').members.delete('a'); e.current.nodes.get('p').members.set('extra', { x: -500, y: 210 }); }],
    ['nonfinite X', e => { e.current.nodes.get('p').members.get('a').x = Infinity; }],
    ['nonfinite Y', e => { e.current.nodes.get('p').members.get('a').y = NaN; }],
  ]) test(`${name} cannot use the native vertical stopping certificate`, () => {
    const e = example(); change(e);
    assert.equal(matchesWorkspaceNativeVerticalReference(e.current, e.reference), false);
    assert.equal(withinWorkspaceVisualPreference(e.current, e.old, e.reference), false);
  });
  test('independent root order is part of the native forest identity', () => {
    const roots = [tree('p'), tree('q')], coordinates = points([['p', 0], ['q', 100]]);
    const native = frame(roots, coordinates), reference = workspaceNativeVerticalReference(native);
    const current = frame(roots, coordinates, native.step); current.roots.reverse();
    assert.equal(matchesWorkspaceNativeVerticalReference(current, reference), false);
  });
  for (const [name, change] of [
    ['nonfinite point', f => { f.nodes.get('p').members.get('a').y = NaN; }],
    ['nonfinite incarnation', f => { f.nodes.get('a').incarnation = Infinity; }],
    ['missing member', f => { f.nodes.get('p').members.delete('a'); }],
    ['foreign member', f => { f.nodes.get('a').members = new Map([['foreign', { x: 0, y: 0 }]]); }],
    ['extra node', f => { f.nodes.set('extra', { ...f.nodes.get('a'), id: 'extra' }); }],
    ['duplicate root', f => { f.roots.push(f.roots[0]); }],
  ]) test(`invalid native ${name} cannot be certified`, () => {
    const e = example(); change(e.native);
    assert.equal(workspaceNativeVerticalReference(e.native), undefined);
  });
  for (const value of [NaN, Infinity, -Infinity]) test(`nonfinite legacy reference ${value} cannot terminate scoped refinement`, () => {
    const e = example(); e.old.get('a').x = value;
    assert.equal(withinWorkspaceVisualPreference(e.current, e.old, e.reference), false);
  });
  test('finite endpoints with an overflowing span cannot terminate scoped refinement', () => {
    const e = example(); e.old.get('a').x = -1e308; e.old.get('b').x = 1e308;
    assert.equal(withinWorkspaceVisualPreference(e.current, e.old, e.reference), false);
  });
  test('missing legacy membership cannot terminate scoped refinement', () => {
    const e = example(); e.old.delete('a');
    assert.equal(withinWorkspaceVisualPreference(e.current, e.old, e.reference), false);
  });
});
