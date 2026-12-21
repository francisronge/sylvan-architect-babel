import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import * as d3 from 'd3';
import { applyVizIds, getNodeId } from '../replay/displayIdentity.ts';
import { rigidMovementHosts } from '../replay/movementHostContinuity.ts';
import fs, { readFileSync } from 'node:fs';
import { checkFirstPaintContinuity } from './helpers/cameraInvariants.mjs';
import { CAMERA_VIEWPORTS, traceCamera } from './helpers/cameraTrace.mjs';
import { layoutMeasuredScenes, prepareVisualRecord, VIEWPORTS, auditVisualRecord } from './helpers/visualFrames.mjs';
import { prepareReplay } from '../replay/prepareReplay.ts';
import * as invariants from './helpers/replayInvariants.mjs';
import { checkAttachAtMerge, checkNoEarlyReveal, checkStageCompletion } from './helpers/replayInvariants.mjs';
import { checkMarkPersistence, checkStepSemantics } from './helpers/replayStepInvariants.mjs';
import { motionFrame, replayMotionFaults } from '../scripts/replayMotionContinuity.mjs';
import { reserveMovementSlotClearance } from '../replay/movementSlotClearance.ts';
import { layoutSyntaxTree } from '../replay/treeLayout.ts';

const host = () => ({id:'host',label:'V',children:[{id:'word',label:'file',word:'file'}]});
const source = () => ({id:'source',label:'DP'});
function scenario({ stale=false, nonmovement=false, structural=false, stretch=false, existing=false, ambiguous=false, hidden=false }={}) {
  const beforeTree={id:'workspace',children:[host(),source(),...(ambiguous?[{id:'peer',label:'N'}]:[])]};
  if(existing) beforeTree.children[0]={id:'wrapper',label:'VP',children:[host()]};
  const afterTree={id:'workspace',children:[{id:'wrapper',label:'VP',children:[host(),{id:'landing',label:'DP'},...(ambiguous?[{id:'peer',label:'changed'}]:[])]},source()]};
  if(hidden)afterTree.children[0].children[0]={id:'hidden',children:[host()]};
  const nodes=(tree,moved)=>{
    const root=d3.hierarchy(tree);applyVizIds(root);
    return new Map(root.descendants().filter(n=>!['workspace','hidden'].includes(getNodeId(n))).map(n=>{
      const id=getNodeId(n),x=id==='host'||id==='word'?(moved?400:100):0;
      n.x=x+(moved&&stretch&&id==='word'?30:0);n.y=(id==='word'?200:100)+(moved?150:0);
      return[id,n];
    }));
  };
  const before=nodes(beforeTree,false),after=nodes(afterTree,true);
  const step={replayKind:structural?'micro':'relation',operation:structural?'ExternalMerge':'Internal Merge',replayRelationIdentity:{stageIndex:1,relationIndex:0},replayRelationLinks:[{
    authoredRelationKey:stale?'0:0':'1:0',renderFamily:nonmovement?'authored-anchor-link':'trajectory',priorSourceNodeId:'source',witnessNodeId:'source',targetNodeId:'landing'
  }]};
  return rigidMovementHosts(step,before,after,before,after);
}
test('the complete unchanged host can translate when its owning movement inserts its parent',()=>{
  assert.deepEqual([...scenario()].sort(),['host','word']);
});
for(const [name,options] of [
  ['one descendant deforms',{stretch:true}],['the trajectory is stale',{stale:true}],
  ['the current relation is not movement',{nonmovement:true}],['a structural step retains earlier links',{structural:true}],
  ['the parent already existed',{existing:true}],['two prior hosts compete, even if one changes material',{ambiguous:true}],
  ['an invisible parent disconnects the host',{hidden:true}]
]) test(`host translation is not permitted when ${name}`,()=>assert.equal(scenario(options).size,0));

// Stage 6 selects a silent Foc head beside the finite clause mTP, which waits as
// its own workspace from stage 5. T-to-Foc movement then builds the landing from
// the raised mTComplex and that head and attaches mTP below the new mFocCore.
// The phrase the head leaves must keep its place at that moment; only the moved
// head, its landing and the selected head that receives it may move.
const record = JSON.parse(fs.readFileSync(new URL('../fixtures/replay-regressions/selected-head-receives-raised-head.json', import.meta.url)));
const visual = prepareVisualRecord(record);
const steps = visual.prepared.playbackSteps;
const moment = steps.findIndex(step => step.replayKind === 'relation' && step.targetNodeId === 'mTComplex' && step.replayFrameIndex === 5);

test('selected-head-receives-raised-head.json: the waiting clause keeps its place when its head raises to the selected head', () => {
  assert(moment > 0 && steps[moment - 1].replayFrameIndex === 5 && steps[moment - 1].operation === 'LexicalSelect',
    'the movement directly follows the selection of its receiving head');
  const { scenes } = layoutMeasuredScenes(visual, VIEWPORTS.find(viewport => viewport.name === 'desktop'));
  const before = scenes[moment - 1].nodes, after = scenes[moment].nodes;
  const landing = new Set(['mTComplex', 'mFocHead']);
  for (const id of landing) after.get(id).each(node => landing.add(node.data.id));
  const moved = [...after].filter(([id, node]) => before.has(id) && !landing.has(id) && id !== 'mTP'
    && Math.hypot(node.x - before.get(id).x, node.y - before.get(id).y) > 1e-6).map(([id]) => id);
  assert.deepEqual(moved, [], 'only the landing moves, and mTP recentres over its new daughters');
  // The selected head stands on the side of the clause it joins.
  assert(before.get('mFocHead').x < before.get('mvDomain').x);
  assert(after.get('mFocHead').x < after.get('mTP').x);
});

test('selected-head-receives-raised-head.json: no first-paint jump at the head movement in any camera viewport', () => {
  for (const viewport of CAMERA_VIEWPORTS) {
    const trace = traceCamera(visual, viewport, { reversals: false });
    const jumps = checkFirstPaintContinuity(trace).filter(finding => finding.subtype.startsWith('jump:'));
    assert.deepEqual(jumps, [], viewport.name);
  }
});

describe('Rewrapped heads', () => {
  // A receiving head that keeps its id while a new inner head re-wraps its old
  // daughters: I⁰ 'inflection' [agreement, present] becomes
  // [inflectionBase [agreement, present], verb]. The shape is Sol's isiZulu
  // "Abafana bayadlala ibhola." (sol-parts-20261026, n3-22-zu-noun-class a1,
  // stage 3), reduced to the head movement. The inner head is part of the
  // movement's landing, so the moment shows it with the moved verb instead of a
  // never-authored three-daughter I⁰, and no later step reveals it.
  const node = (id, label, children, extra = {}) => ({ id, label, ...extra, ...(children ? { children } : {}) });
  const inflectionBefore = () => [node('agreement', 'Agr⁰', null, { silent: true }), node('present', 'T⁰', null, { silent: true })];
  const record = {
    sentence: 'Mia sings.',
    inputTokens: ['Mia', 'sings'],
    derivationStages: [{
      statement: 'Build the clause.',
      stageRecord: 'Merge the verb phrase with I, whose agreement and tense heads are silent, and the subject.',
      relations: [],
      workspaceForest: [node('ip', 'IP', [node('subject', 'NP', null, { word: 'Mia' }), node('ibar', 'I′', [
        node('inflection', 'I⁰', inflectionBefore()),
        node('vp', 'VP', [node('verb', 'V⁰', null, { word: 'sings', lineageId: 'verb-chain' })])])])]
    }, {
      statement: 'Raise the verb to I.',
      stageRecord: 'The verb adjoins to I; the former I becomes the inner head of the complex.',
      // A later claim of the stage restates the verb chain, as Sol's did, so the
      // movement does not own the whole stage difference alone.
      relations: [{ relation: 'V-to-I-head-movement', anchors: { movedHead: 'verb', trace: 'verbTrace', landingHead: 'inflection' } },
        { relation: 'trace-government', anchors: { raisedGovernor: 'verb', governorTrace: 'verbTrace' }, priorAnchors: { governor: 'verb' } }],
      workspaceForest: [node('ip', 'IP', [node('subject', 'NP', null, { word: 'Mia' }), node('ibar', 'I′', [
        node('inflection', 'I⁰', [node('inflectionBase', 'I⁰', inflectionBefore()), node('verb', 'V⁰', null, { word: 'sings', lineageId: 'verb-chain' })]),
        node('vp', 'VP', [node('verbTrace', 'V⁰', null, { silent: true, lineageId: 'verb-chain' })])])])]
    }]
  };

  test('a re-wrapped receiving head shows its new inner head at the movement', () => {
    const replay = prepareReplay({ ...structuredClone(record), includePlayback: true });
    const steps = replay.playbackSteps;
    const moment = steps.findIndex(step => step.replayKind === 'relation' && (step.replayRelationLinks ?? [])
      .some(link => link.renderFamily === 'trajectory' && link.priorSourceNodeId === 'verb' && link.witnessNodeId === 'verbTrace'));
    assert.ok(moment > 0, 'the head movement has its moment');
    assert.ok(!steps[moment - 1].replayVisibleNodeIds.includes('inflectionBase'), 'the inner head waits for the movement');
    assert.ok(steps[moment].replayVisibleNodeIds.includes('inflectionBase'), 'the movement shows the inner head');
    const structural = Object.entries(invariants)
      .filter(([name, check]) => typeof check === 'function' && /^check/.test(name) && !['checkInputUnchanged', 'checkOneLetterPerLabel'].includes(name))
      .flatMap(([, check]) => check(replay, record));
    const violations = [...structural, ...checkStepSemantics(replay, record), ...checkMarkPersistence(replay, record)];
    assert.deepEqual(violations.map(violation => `${violation.rule}${violation.subtype ? `:${violation.subtype}` : ''} ${violation.frame} ${violation.detail}`), []);
  });
});

describe('Receiving head inside a container', () => {
  // A receiving head that keeps its id as the new head complex's container gains
  // a new inner head at the movement (Sol, Cantonese 佢食咗飯未呀？: Asp⁰
  // "aspect" becomes [v, aspect-suffix]). That inner head arrives with the
  // movement, so the completed stage shows it and no later step reveals it.
  const record = JSON.parse(fs.readFileSync(new URL('../fixtures/replay-regressions/receiving-head-container.json', import.meta.url)));

  test('receiving-head-container.json: a retained receiving head shows its new inner head at the movement', () => {
    const replay = prepareReplay({ ...structuredClone(record), includePlayback: true });
    const steps = replay.playbackSteps;
    const moment = steps.findIndex(step => step.replayKind === 'relation' && (step.replayRelationLinks ?? [])
      .some(link => link.renderFamily === 'trajectory' && link.priorSourceNodeId === 'v' && link.witnessNodeId === 'verb-trace'));
    assert.ok(moment > 0, 'the head movement has its moment');
    assert.ok(!steps[moment - 1].replayVisibleNodeIds.includes('aspect-suffix'), 'the inner head waits for the movement');
    assert.ok(steps[moment].replayVisibleNodeIds.includes('aspect-suffix'), 'the movement shows the inner head');
    const violations = [...checkStageCompletion(replay, record), ...checkNoEarlyReveal(replay), ...checkAttachAtMerge(replay)];
    assert.deepEqual(violations.map(violation => `${violation.rule} ${violation.frame} ${violation.detail}`), []);
  });

  // Asp′ keeps its children [aspect, vp] through the movement, so Asp⁰ has no
  // reason to move within it: the fork before the movement already holds the slot
  // the head complex is centred on.
  test('receiving-head-container.json: the receiving head keeps its place in its unchanged fork at the movement', () => {
    const visual = prepareVisualRecord(structuredClone(record));
    const frames = layoutMeasuredScenes(visual, VIEWPORTS[0]).scenes.map(scene => ({
      ...motionFrame(scene.step, scene.nodes, getNodeId), relationIndex: scene.step.replayRelationIdentity?.relationIndex
    }));
    const moment = frames.findIndex(frame => frame.kind === 'relation' && frame.links.includes('verb-trace'));
    assert.ok(moment > 0, 'the head movement has its moment');
    const offset = index => {
      const point = id => frames[index].points.find(item => item.id === id);
      return point('aspect').x - point('aspbar').x;
    };
    assert.ok(Math.abs(offset(moment) - offset(moment - 1)) <= 1,
      `Asp⁰ stands at the same place under Asp′ (${offset(moment - 1).toFixed(1)} before, ${offset(moment).toFixed(1)} at the movement)`);
    assert.deepEqual(replayMotionFaults({ frames }).map(fault => `${fault.frame} ${fault.kind} ${fault.node}`), []);
  });
});

/* A later stage's attachment carries its layout back over earlier frames. Where
 * that layout holds a movement's slot for the compact lower occurrence, the
 * complete source painted there before its movement must still clear its sister,
 * and the sisters of its ancestors. */

const fixture = name => JSON.parse(readFileSync(new URL(`../fixtures/replay-regressions/${name}.json`, import.meta.url), 'utf8'));
const CASES = [
  // whose car stands in Spec-TP (frames 22-26) beside the T′ that stage 6 holds for the trace.
  ['later-occupant-intermediate-landing', 'car', 'was'],
  // Péter stands in Spec-VP (frame 24) beside the V′ that stage 3 holds for the A-trace.
  ['later-occupant-source-before-movement', 'd_pbar', 'd_v'],
  // Péter stands in Spec-VP (frames 24-26) beside the I⁰ complex of its parent's sister.
  ['later-occupant-source-beside-ancestor-sister', 'a-peter', 'a-infl']
];
const viewports = VIEWPORTS.filter(viewport => viewport.name !== 'mobile');
// Construction order can depend on later stages, so a frame is named by its
// stage and step rather than by its position in Replay.
const stepNames = record => {
  const seen = new Map();
  return prepareReplay({ ...structuredClone(record), includePlayback: true }).playbackSteps.map(step => {
    const name = JSON.stringify([step.replayFrameIndex, step.replayKind, step.operation, step.targetNodeId,
      step.replayRelationIdentity?.relationIndex]);
    seen.set(name, (seen.get(name) ?? 0) + 1);
    return { stage: step.replayFrameIndex, name: `${name}#${seen.get(name)}` };
  });
};
const overlaps = record => {
  const steps = stepNames(record);
  return auditVisualRecord('slot', record, { viewports, canopy: false }).findings
    .filter(finding => finding.rule === 'glyph-overlap' || finding.rule === 'line-clearance' && finding.subtype === 'branch-text')
    .map(finding => ({ stage: steps[finding.frame - 1].stage,
      key: `${finding.viewport} ${steps[finding.frame - 1].name}: ${finding.rule} ${finding.subject}`, frame: finding.frame }));
};

for (const [name, occupant, sister] of CASES) {
  const record = fixture(name);
  test(`${name}: the source standing in a held slot clears its sister`, () => {
    const found = overlaps(record).map(entry => `frame ${entry.frame} ${entry.key}`);
    assert.deepEqual(found.filter(entry => entry.includes(occupant) && entry.includes(sister)), [], 'the reported collision is gone');
    assert.deepEqual(found, [], 'no text overlap or branch through text in any frame');
  });

  test(`${name}: adding later stages adds no overlap to earlier frames`, () => {
    const full = overlaps(record);
    for (let stages = 1; stages < record.derivationStages.length; stages++) {
      const alone = new Set(overlaps({ ...record, derivationStages: record.derivationStages.slice(0, stages) }).map(entry => entry.key));
      const added = full.filter(entry => entry.stage < stages && !alone.has(entry.key)).map(entry => `frame ${entry.frame} ${entry.key}`);
      assert.deepEqual(added, [], `stages after ${stages} add none of these overlaps`);
    }
  });
}

// A wide source moves out beside its sister and leaves a narrow trace; the next
// stage is laid out 500 units to the left. With `insert`, it inserts a unary parent
// above the trace, so the trace leaves the slot at that stage's first step.
function heldSlot(insert) {
  const node = (id, label, children) => ({ id, label, ...(children ? { children } : {}) });
  const word = (id, text) => ({ id, label: text, word: text });
  const forest = (...roots) => ({ id: 'forest', label: '', replayOrigin: { kind: 'workspace' }, children: roots });
  const phrase = (id, label) => node(id, label, [word('a', 'alpha'), word('b', 'beta')]);
  const sister = () => node('sis', 'VP', [word('c', 'gamma')]), trace = () => node('t', 't');
  const later = insert ? { canvas: forest(phrase('land', 'DP'), node('P', 'TP', [node('U', 'DP', [trace()]), sister()])), kind: 'micro',
    operation: 'Project', target: 'U', at: { U: [-200, 220], t: [-200, 440] } }
    : { canvas: forest(phrase('land', 'DP'), node('P', 'TP', [trace(), sister()])), kind: 'macro', operation: 'StageRecord', target: 'P',
      at: { t: [-200, 220] } };
  const frames = [
    { canvas: node('P', 'TP', [phrase('src', 'DP'), sister()]), stage: 0, kind: 'micro', operation: 'ExternalMerge', target: 'P',
      at: { P: [450, 0], src: [300, 220], a: [150, 440], b: [450, 440], sis: [600, 220], c: [600, 440] } },
    { canvas: forest(phrase('land', 'DP'), node('P', 'TP', [trace(), sister()])), stage: 0, kind: 'relation', operation: 'movement',
      target: 'land', at: { land: [-300, 0], a: [-450, 220], b: [-150, 220], P: [450, 0], t: [300, 220], sis: [600, 220], c: [600, 440] } },
    { ...later, stage: 1, at: { land: [-800, 0], a: [-950, 220], b: [-650, 220], P: [-50, 0], ...later.at, sis: [100, 220], c: [100, 440] } }
  ];
  const steps = frames.map(({ canvas, stage, kind, operation, target, at }, index) => ({
    replayCanvasData: canvas, replayFrameIndex: stage, replayStageStepIndex: index, replayKind: kind, operation, targetNodeId: target,
    replayVisibleNodeIds: Object.keys(at),
    ...(kind === 'relation' ? { replayRelationIdentity: { stageIndex: 0, relationIndex: 0 }, replayRelationLinks: [{ authoredRelationKey: '0:0',
      renderFamily: 'trajectory', priorSourceNodeId: 'src', witnessNodeId: 't', targetNodeId: 'land' }] } : {})
  }));
  const coordinates = new Map(frames.map(({ canvas, at }) => [canvas,
    new Map([['forest', { x: 0, y: -220 }], ...Object.entries(at).map(([id, [x, y]]) => [id, { x, y }])])]));
  const sizes = new Map([[0, [3000, 1000]], [1, [3000, 1000]]]);
  const faults = plan => replayMotionFaults({ frames: steps.map(step => {
    const root = d3.hierarchy(step.replayCanvasData); applyVizIds(root);
    const visible = new Set(step.replayVisibleNodeIds);
    const nodes = new Map(layoutSyntaxTree(root, sizes.get(step.replayFrameIndex), 'ltr', plan.get(step.replayCanvasData), visible)
      .descendants().filter(laid => visible.has(getNodeId(laid))).map(laid => [getNodeId(laid), laid]));
    return motionFrame(step, nodes, getNodeId);
  }) }).map(fault => `${fault.frame}:${fault.kind}:${fault.node}`);
  const planned = reserveMovementSlotClearance({ steps, sizes, coordinates, direction: 'ltr' });
  return { before: faults(coordinates), after: faults(planned), source: planned.get(frames[0].canvas).get('src').x };
}

test('a held slot widens across a stage crossing and keeps its lower occurrence in place', () => {
  const { before, after, source } = heldSlot(false);
  assert.deepEqual(before, []);
  assert.ok(source < 300, 'the source moves away from its sister');
  assert.deepEqual(after, [], 'the carried stage shows no motion');
});

test('a widened slot that ends before a later stage inserts a parent adds no motion there', () => {
  const { before, after } = heldSlot(true);
  assert.deepEqual(before, [], 'the trace joins its new parent in place');
  assert.deepEqual(after, [], 'widening the slot defers no jump to the inserted parent');
});

// The held slot of `heldSlot`, one level down: TP stands beside its own sister
// XP under CP, to its right (`right`) or left. Beside a sister on the right,
// the source moving alone would carry TP away from XP and widen the fork
// above, so the source and TP's other daughter each take half and TP keeps its
// place. Beside a sister on the left, the source moving alone carries TP toward
// XP and tightens that fork, so the source moves alone.
function nestedSlot(right) {
  const node = (id, label, children) => ({ id, label, ...(children ? { children } : {}) });
  const word = (id, text) => ({ id, label: text, word: text });
  const forest = (...roots) => ({ id: 'forest', label: '', replayOrigin: { kind: 'workspace' }, children: roots });
  const host = first => {
    const tp = node('P', 'TP', [first, node('sis', 'VP', [word('c', 'gamma')])]), xp = node('X', 'XP', [word('d', 'delta')]);
    return node('G', 'CP', right ? [tp, xp] : [xp, tp]);
  };
  const phrase = id => node(id, 'DP', [word('a', 'alpha'), word('b', 'beta')]);
  const x = right ? 1200 : -600;
  const held = { G: [(450 + x) / 2, 0], P: [450, 220], sis: [600, 440], c: [600, 660], X: [x, 220], d: [x, 440] };
  const frames = [
    { canvas: host(phrase('src')), kind: 'micro', operation: 'ExternalMerge', target: 'G',
      at: { ...held, src: [300, 440], a: [150, 660], b: [450, 660] } },
    { canvas: forest(phrase('land'), host(node('t', 't'))), kind: 'relation', operation: 'movement', target: 'land',
      at: { land: [-1300, 0], a: [-1450, 220], b: [-1150, 220], ...held, t: [300, 440] } }
  ];
  const steps = frames.map(({ canvas, kind, operation, target, at }, index) => ({
    replayCanvasData: canvas, replayFrameIndex: 0, replayStageStepIndex: index, replayKind: kind, operation, targetNodeId: target,
    replayVisibleNodeIds: Object.keys(at),
    ...(kind === 'relation' ? { replayRelationIdentity: { stageIndex: 0, relationIndex: 0 }, replayRelationLinks: [{ authoredRelationKey: '0:0',
      renderFamily: 'trajectory', priorSourceNodeId: 'src', witnessNodeId: 't', targetNodeId: 'land' }] } : {})
  }));
  const coordinates = new Map(frames.map(({ canvas, at }) => [canvas,
    new Map([['forest', { x: 0, y: -220 }], ...Object.entries(at).map(([id, [x, y]]) => [id, { x, y }])])]));
  const sizes = new Map([[0, [4000, 1000]]]);
  const planned = reserveMovementSlotClearance({ steps, sizes, coordinates, direction: 'ltr' });
  return frames.map(frame => {
    const root = d3.hierarchy(frame.canvas); applyVizIds(root);
    const visible = new Set(Object.keys(frame.at));
    return new Map(layoutSyntaxTree(root, sizes.get(0), 'ltr', planned.get(frame.canvas), visible).descendants()
      .filter(laid => visible.has(getNodeId(laid))).map(laid => [getNodeId(laid), laid]));
  });
}

test('a widened slot keeps its parent in place when moving the source alone would widen the fork above', () => {
  const painted = nestedSlot(true);
  assert.ok(painted[0].get('src').x < 300, 'the source moves away from its sister');
  for (const nodes of painted) {
    assert.equal(nodes.get('P').x, 450, 'the slot\'s parent keeps its place');
    assert.equal(nodes.get('X').x - nodes.get('P').x, 750, 'the fork above the slot keeps its width');
  }
});

test('a widened slot moves the source alone when that tightens the fork above', () => {
  const painted = nestedSlot(false);
  assert.ok(painted[0].get('src').x < 300, 'the source moves away from its sister');
  for (const nodes of painted) {
    assert.equal(nodes.get('sis').x, 600, 'the sister keeps its place');
    assert.ok(nodes.get('P').x - nodes.get('X').x < 1050, 'the fork above the slot tightens');
  }
});
