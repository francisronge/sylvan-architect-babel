import assert from 'node:assert/strict';
import fs from 'node:fs';
import test, { describe } from 'node:test';
import * as d3 from 'd3';
import { prepareReplay } from '../replay/prepareReplay.ts';
import { applyVizIds, getNodeId } from '../replay/displayIdentity.ts';
import { layoutSyntaxTree } from '../replay/treeLayout.ts';
import {
  buildStageCoordinateReservations,
  buildStageCoordinateReservations as repaired
} from '../replay/stageCoordinates.ts';
import { buildStageLayoutGroups, stageTreeLayoutSize } from '../replay/stageCamera.ts';
import { visibleComponentNodes } from '../replay/visibleComponent.ts';
import { directionsFor } from './helpers/rtlMirror.mjs';
import { measurePlaqueText } from './helpers/visualFontMetrics.mjs';
import { prepareTreeInkSubtrees } from '../replay/treeInkGeometry.ts';
import { currentForkBranchesClear } from '../replay/workspaceForkClearance.ts';
import { getCoherentWorkspaceDiagnostics, reserveWorkspaceAttachments } from '../replay/workspacePlacement.ts';
import { compactCurrentRootForks } from '../replay/currentRootCompaction.ts';
import { retainMovementSourceSlots } from '../replay/movementSourceContinuity.ts';
import { workspaceContinuityReflows } from '../replay/workspaceShapeReflows.ts';
import {
  earlierWorkspaceForks,
  prepareWorkspaceHistoryGuard,
  WORKSPACE_HISTORY_EVALUATION_LIMIT
} from '../replay/workspaceHistoryRefinement.ts';
import { TREE_SIBLING_GAP } from '../replay/treeSpacing.ts';

const record = JSON.parse(fs.readFileSync(new URL('../fixtures/replay-regressions/workspace-spanish-continuity.json', import.meta.url)));
const original = JSON.stringify(record);

// Right to left the selection checks run only for a record whose layout is not
// the reflection of its left-to-right layout (tests/helpers/rtlMirror.mjs).
const runs = direction => directionsFor('replay-regressions/workspace-spanish-continuity.json#').includes(direction);
for (const direction of ['ltr', 'rtl']) {
  const replay = prepareReplay({ ...record, includePlayback: true });
  const steps = replay.playbackSteps, frames = new Map();
  const groups = buildStageLayoutGroups(steps, replay.replayDerivationFrames);
  const sizeFor = stage => stageTreeLayoutSize(steps, stage, 1600, 1100, groups);
  const frame = number => {
    if (frames.has(number)) return frames.get(number);
    const step = steps[number - 1], size = sizeFor(step.replayFrameIndex);
    const root = d3.hierarchy(step.replayCanvasData); applyVizIds(root);
    const visible = new Set(step.replayVisibleNodeIds);
    const coordinates = buildStageCoordinateReservations(steps, step.replayFrameIndex, size, sizeFor, direction).get(step.replayCanvasData);
    const tree = layoutSyntaxTree(root, size, direction, coordinates, visible);
    const nodes = new Map(tree.descendants().filter(node => visible.has(getNodeId(node))
      && !node.data.replayLayoutOnly && node.data.replayOrigin?.kind !== 'workspace').map(node => [getNodeId(node), node]));
    frames.set(number, { step, nodes }); return frames.get(number);
  };

  for (const [beforeFrame, afterFrame, rootId] of [[8, 9, 'b_embPred'], [26, 27, 'b_matrixPred']]) {
    if (runs(direction)) test(`${direction}: Spanish selection ${afterFrame} preserves the complete existing predicate`, () => {
      const before = frame(beforeFrame), after = frame(afterFrame);
      assert.equal(after.step.operation, 'LexicalSelect');
      const component = visibleComponentNodes(before.nodes.get(rootId), before.nodes);
      assert(component.length >= 10);
      for (const node of component) {
        const id = getNodeId(node), next = after.nodes.get(id);
        assert(next, `${id} remains visible`);
        assert(Math.hypot(node.x - next.x, node.y - next.y) < 1e-6, `${id} moves at ${beforeFrame}→${afterFrame}`);
      }
      assert.equal(JSON.stringify(record), original);
    });
  }

  // Right to left as well: no controlled right-to-left change has yet been shown to fail it while the mirror check reports its record.
  test(`${direction}: Spanish movement preserves the preceding full source and sister ranks`, () => {
    for (const [beforeFrame, afterFrame, source, landing] of [
      [6, 7, 'b_vengaLow', 'b_vengaAtv'], [24, 25, 'b_quieroLow', 'b_quieroAtv']
    ]) {
      const before = frame(beforeFrame), after = frame(afterFrame);
      assert(!before.nodes.has(landing));
      assert(after.nodes.has(landing));
      assert(!before.nodes.get(source).data.silent);
      assert(after.nodes.get(source).data.silent);
      assert.equal(after.nodes.get(`${landing}::__leaf`).data.word, before.nodes.get(`${source}::__leaf`).data.word);
      for (const parent of before.nodes.values()) {
        const children = (parent.children ?? []).filter(child => before.nodes.has(getNodeId(child)));
        if (children.length < 2) continue;
        assert(Math.max(...children.map(node => node.y)) - Math.min(...children.map(node => node.y)) < 1e-6,
          `${getNodeId(parent)} has unequal sister ranks before movement`);
      }
      const from = before.nodes.get(source), to = after.nodes.get(landing);
      assert(Math.hypot(to.x - from.x, to.y - from.y) > 1, 'actual head movement remains visible');
    }
    assert.equal(JSON.stringify(record), original);
  });
}

describe('Swedish', () => {
  const {record,expectedFinalCoordinates}=JSON.parse(fs.readFileSync(new URL('../fixtures/replay-regressions/workspace-swedish-continuity.json',import.meta.url)));
  // Right to left the stationary and proportion checks run only for a record whose
  // layout is not the reflection of its left-to-right layout (tests/helpers/rtlMirror.mjs).
  const runs=direction=>directionsFor('replay-regressions/workspace-swedish-continuity.json#/record').includes(direction);
  for(const [width,height] of [[1600,1100],[390,844]]) for(const direction of ['ltr','rtl']) {
   // The production path: the closing pass keeps the room of the plan's proximity plaques.
   const p=prepareReplay({...record,includePlayback:true}),plaques={plan:p.relationRenderPlan,measurePlaqueText},steps=p.playbackSteps,groups=buildStageLayoutGroups(steps,p.replayDerivationFrames),sizeFor=i=>stageTreeLayoutSize(steps,i,width,height,groups);
   const frame=(number,build=repaired)=>{const step=steps[number-1],size=sizeFor(step.replayFrameIndex),root=d3.hierarchy(step.replayCanvasData);applyVizIds(root);const coordinates=build(steps,step.replayFrameIndex,size,sizeFor,direction,undefined,undefined,undefined,undefined,plaques).get(step.replayCanvasData),visible=new Set(step.replayVisibleNodeIds);return new Map(layoutSyntaxTree(root,size,direction,coordinates,visible).descendants().filter(n=>visible.has(getNodeId(n))&&!n.data.replayLayoutOnly&&n.data.replayOrigin?.kind!=='workspace').map(n=>[getNodeId(n),n]));};
   if(runs(direction)) test(`${width}px ${direction}: complete clause stays fixed while the next head is selected`,()=>{const a=frame(31),b=frame(32);assert.equal(steps[31].operation,'LexicalSelect');for(const[id,n]of a){const next=b.get(id);assert(next);assert(Math.hypot(n.x-next.x,n.y-next.y)<1e-6,`${id} jumps`);}});
   // Right to left as well: no controlled right-to-left change has yet been shown to fail it while the mirror check reports its record.
   test(`${width}px ${direction}: real movement retains the source until its own moment`,()=>{for(const [before,after,source,lower]of [[24,25,'book','bookObjectTrace'],[28,29,'aux','auxTrace'],[32,33,'finiteI','iTrace']]){const a=frame(before),b=frame(after);assert(!a.has(lower));assert(b.has(lower));assert(b.get(lower).data.silent);assert(Math.hypot(a.get(source).x-b.get(source).x,a.get(source).y-b.get(source).y)>1);for(const n of a.values()){const children=(n.children??[]).filter(c=>a.has(getNodeId(c)));if(children.length>1)assert(Math.max(...children.map(c=>c.y))-Math.min(...children.map(c=>c.y))<1e-6,`${getNodeId(n)} slants before ${after}`);}}});
   if(runs(direction)) test(`${width}px ${direction}: final tree proportions stay identical within floating-point precision`,()=>{
    const a=frame(39),key=width===1600?(direction==='ltr'?'desktop':'rtl'):(direction==='ltr'?'phone':'phone-rtl');
    const expected=expectedFinalCoordinates[key];
    assert.deepEqual([...a.keys()],expected.map(([id])=>id));
    // A whole-tree translation changes its world origin, not its fitted shape.
    const[rootId,rootX,rootY]=expected[0],root=a.get(rootId);
    for(const[id,x,y]of expected){const n=a.get(id);assert(Math.hypot(n.x-root.x-(x-rootX),n.y-root.y-(y-rootY))<1e-8,`${id} changes final proportions`);}
   });
  }
});

const { cases } = JSON.parse(fs.readFileSync(new URL('../fixtures/replay-regressions/workspace-historical-continuity.json', import.meta.url)));
// Right to left this runs only for a record whose layout is not the reflection of
// its left-to-right layout (tests/helpers/rtlMirror.mjs).
for (const [width, height] of [[1600, 1100], [390, 844]]) for (const direction of ['ltr', 'rtl']) for (const record of cases) {
  if (!directionsFor(`replay-regressions/workspace-historical-continuity.json#/cases/${cases.indexOf(record)}`).includes(direction)) continue;
  test(`${width}px ${direction}: ${record.key} keeps its complete workspace fixed through unrelated selection or Agree`, () => {
    const original = JSON.stringify(record), replay = prepareReplay({ ...record, includePlayback: true }), steps = replay.playbackSteps;
    const groups = buildStageLayoutGroups(steps, replay.replayDerivationFrames), sizeFor = stage => stageTreeLayoutSize(steps, stage, width, height, groups);
    const boundaries = {
      'fresh/english-raising/0': [[31, 32, 'matrixTCore']],
      'holdout/turkish-relative-subject/0': [[32, 33, 'rIP']],
      'archive/expansion-parasitic-gap/0': [[33, 34, 'a_tp']],
      'fresh/japanese-relative/0': [[50, 51, 'matrixIP'], [57, 58, 'matrixCP']],
      'archive/holdout-german-concord/0': [[24, 25, 'tp']],
      'fresh/english-binding/0': [[41, 42, 'mtTop']],
      'fresh/english-binding/1': [[41, 42, 'mtTop']],
      'archive/german-coordination-xbar-astra/0': [[47, 48, 'ipl']]
    }[record.key];
    const frame = number => {
      const step = steps[number - 1], size = sizeFor(step.replayFrameIndex), visible = new Set(step.replayVisibleNodeIds);
      const root = d3.hierarchy(step.replayCanvasData); applyVizIds(root);
      const coordinates = buildStageCoordinateReservations(steps, step.replayFrameIndex, size, sizeFor, direction).get(step.replayCanvasData);
      return new Map(layoutSyntaxTree(root, size, direction, coordinates, visible).descendants()
        .filter(node => visible.has(getNodeId(node)) && !node.data.replayLayoutOnly && node.data.replayOrigin?.kind !== 'workspace')
        .map(node => [getNodeId(node), node]));
    };
    for (const [a, b, id] of boundaries) {
      const before = frame(a), after = frame(b), members = visibleComponentNodes(before.get(id), before);
      assert(members.length > 20);
      for (const node of members) {
        const next = after.get(getNodeId(node)); assert(next);
        assert(Math.hypot(next.x - node.x, next.y - node.y) < 1e-6, `${getNodeId(node)} moved at ${a}→${b}`);
      }
    }
    if (record.key === 'archive/expansion-parasitic-gap/0') {
      const before = frame(16), after = frame(17);
      assert.equal(steps[16].replayKind, 'relation');
      assert.equal(after.get('a_file').parent.data.id, 'a_fvp');
      assert(!before.has('a_fvp'), 'the parent arrives with its owning movement');
      assert(!before.has('a_fdp'), 'the landing is unavailable before its movement');
      assert(after.has('a_fdp'), 'the complete landing arrives at the movement');
      for (const node of visibleComponentNodes(after.get('a_fdp'), after)) {
        assert(!before.has(getNodeId(node)), 'no landing descendant is revealed early');
      }
      assert(Math.hypot(after.get('a_fdp').x - before.get('a_rdp').x,
        after.get('a_fdp').y - before.get('a_rdp').y) > 1, 'the authored source moves to a distinct landing');
      const ownsMovement = link => link.renderFamily === 'trajectory'
        && link.sourceNodeId === 'a_rdp' && link.targetNodeId === 'a_fdp';
      assert(!steps[15].replayRelationLinks.some(ownsMovement), 'the movement arrow is not premature');
      assert.equal(steps[16].replayRelationLinks.filter(ownsMovement).length, 1, 'one trajectory owns the movement');
      const movement = steps[16].replayRelationLinks.find(ownsMovement);
      assert.equal(movement.authoredRelationKey, '1:0');
      assert.equal(movement.priorSourceNodeId, 'a_rdp');
      assert.equal(movement.witnessNodeId, 'a_rdp');
      const dx = after.get('a_file').x - before.get('a_file').x;
      const dy = after.get('a_file').y - before.get('a_file').y;
      // The receiving predicate may already occupy its destination. Its entire
      // contour must remain rigid whether it translates or stays in place.
      for (const node of visibleComponentNodes(before.get('a_file'), before)) {
        const next = after.get(getNodeId(node));
        assert(Math.hypot(next.x - node.x - dx, next.y - node.y - dy) < 1e-6, 'host movement preserves its full contour');
      }
    }
    if (record.expectedFinalRelative) {
      // A coherent lifetime may tighten the final pose. Reviewed geometry is
      // an upper bound; current ranks, order and painted clearance remain strict.
      const final = frame(steps.length), root = [...final.values()].find(node => !node.parent || !final.has(getNodeId(node.parent)));
      const key = width === 1600 ? (direction === 'ltr' ? 'desktop' : 'rtl') : (direction === 'ltr' ? 'phone' : 'phone-rtl');
      const expected = new Map(record.expectedFinalRelative[key].map(([id, x, y]) => [id, { x, y }]));
      const ink = prepareTreeInkSubtrees(final);
      for (const [id, point] of expected) {
        const node = final.get(id); assert(node);
        assert(Number.isFinite(node.x) && Number.isFinite(node.y));
        if (node.parent && final.has(getNodeId(node.parent))) assert(node.y > node.parent.y, `${id}: branch points down`);
        assert(node.y - root.y <= point.y + 1e-6, `${id} does not gain extra vertical depth`);
        const children = (node.children ?? []).filter(child => final.has(getNodeId(child)));
        for (let i = 1; i < children.length; i++) {
          assert(Math.abs(children[i].y - children[0].y) < 1e-8, `${id}: siblings share their rank`);
          assert(direction === 'rtl' ? children[i - 1].x > children[i].x : children[i - 1].x < children[i].x,
            `${id}: daughter order is retained`);
        }
        const checkInterval = (a, b) => {
          const before = expected.get(b).x - expected.get(a).x, after = final.get(b).x - final.get(a).x;
          assert(Math.abs(after) <= Math.abs(before) + 1e-6, `${id}: reviewed interval ${a}–${b} does not widen`);
        };
        if (children.length > 1) assert(currentForkBranchesClear(node, children.map(child => ({
          point: child,
          obstacles: ink(child).map(rect => ({ ...rect, x: rect.x - child.x, y: rect.y - child.y }))
        }))), `${id}: branches avoid sibling ink`);
        for (const child of children) checkInterval(id, getNodeId(child));
        for (let i = 1; i < children.length; i++) checkInterval(getNodeId(children[i - 1]), getNodeId(children[i]));
      }
    }
    assert.equal(JSON.stringify(record), original);
  });
}

describe('Workspace history refinement', () => {
  const record = JSON.parse(fs.readFileSync(new URL('../fixtures/replay-regressions/nested-premovement-width.json', import.meta.url)));
  const close = (a, b, message) => assert(Math.abs(a - b) <= 1e-6, `${message}: ${a} vs ${b}`);
  const widthOf = nodes => Math.max(...nodes.map(node => node.x)) - Math.min(...nodes.map(node => node.x));
  function setup(input, width, height, direction) {
    const steps = prepareReplay({ ...input, includePlayback: true }).playbackSteps;
    const groups = buildStageLayoutGroups(steps, input.derivationStages);
    const sizes = new Map(input.derivationStages.map((_, stage) => [stage, stageTreeLayoutSize(steps, stage, width, height, groups)]));
    const points = new Map();
    for (const [stage, size] of sizes) for (const [canvas, coords] of buildStageCoordinateReservations(steps, stage, size,
      stage => sizes.get(stage), direction)) points.set(canvas, coords);
    const render = (step, coords = points.get(step.replayCanvasData)) => {
      const root = d3.hierarchy(step.replayCanvasData); applyVizIds(root);
      const visible = new Set(step.replayVisibleNodeIds);
      return layoutSyntaxTree(root, sizes.get(step.replayFrameIndex), direction, coords, visible).descendants()
        .filter(node => visible.has(getNodeId(node)) && !node.data.replayLayoutOnly && node.data.replayOrigin?.kind !== 'workspace');
    };
    const reserved = reserveWorkspaceAttachments({ steps, sizes, direction, minimumSiblingGap: TREE_SIBLING_GAP,
      coordinatesForStage: () => { throw Error('expected the prepared plan'); } });
    const preceding = compactCurrentRootForks(steps, sizes, reserved);
    return { steps, sizes, points, preceding, render, diagnostic: getCoherentWorkspaceDiagnostics(steps)[0] };
  }

  // Planning is direction-free (right to left reflects the left-to-right plan), so
  // these planner checks run right to left only for a record whose layout is not
  // the reflection of its left-to-right layout (tests/helpers/rtlMirror.mjs).
  for (const direction of directionsFor('replay-regressions/nested-premovement-width.json#')) {
    test(`${direction}: head movement retains its source slot without a stretched earlier branch`, () => {
      const source = JSON.stringify(record), { steps, sizes, points, preceding, render, diagnostic } = setup(record, 1600, 948, direction);
      assert.deepEqual(retainMovementSourceSlots([...steps].reverse(), sizes, new Map(preceding), direction), points,
        'source slots follow authored Replay order even when measurement visits frames in reverse');
      assert.equal(steps.length, 51);
      assert.equal(diagnostic.status, 'resolved');
      assert.equal(diagnostic.historyCorrections, 1);
      assert(diagnostic.historyEvaluations <= WORKSPACE_HISTORY_EVALUATION_LIMIT);
      const macros = steps.filter(step => step.replayKind === 'macro');
      const oldWidths = [10381.390635558395, 6950.625713752567, 6430.856223175966, 8319.980901287554];
      const before = new Map(render(macros[0]).map(node => [getNodeId(node), node]));
      const movement = new Map(render(steps[44]).map(node => [getNodeId(node), node]));
      close(before.get('matrixVerbBase').x, movement.get('matrixVerbTrace').x, 'the lower occurrence stays at the original source');
      close(before.get('matrixI').x, movement.get('matrixI').x, 'the receiving head opens at its existing center');
      close(before.get('matrixVBar').x, movement.get('matrixVBar').x, 'the source fork no longer contracts at movement');
      assert.equal(before.get('matrixVerbBase').data.word, 'sagte', 'source pronunciation is retained before movement');
      for (let index = 44; index < steps.length; index++) assert.deepEqual(points.get(steps[index].replayCanvasData),
        preceding.get(steps[index].replayCanvasData), 'movement and later frames keep their established layout');
      for (const id of ['matrixVerbBase', 'matrixI']) {
        const initial = new Map(render(macros[0], preceding.get(macros[0].replayCanvasData)).map(node => [getNodeId(node), node]));
        const delta = before.get(id).x - initial.get(id).x;
        for (const step of steps.slice(0, 44)) {
          const now = new Map(render(step).map(node => [getNodeId(node), node]));
          const old = new Map(render(step, preceding.get(step.replayCanvasData)).map(node => [getNodeId(node), node]));
          if (now.has(id)) close(now.get(id).x - old.get(id).x, delta, `${id} uses one translation throughout construction`);
        }
      }
      const gap = Math.abs(before.get('embeddedCP').x - before.get('matrixVerbBase').x);
      assert(gap < 6500, `old8099 gap is materially reduced: ${gap}`);
      assert(widthOf([...before.values()]) < 9000, 'the complete earlier tree also becomes narrower');
      macros.forEach((step, index) => assert(widthOf(render(step)) <= oldWidths[index] + 1e-6, `stage${index + 1} must not pay for the earlier reduction`));
      const scenes = steps.map(step => ({ step, canvas: step.replayCanvasData, nodes: new Map(render(step).map(node => [getNodeId(node), node])) }));
      assert.deepEqual(workspaceContinuityReflows(scenes, points, (scene, coords) => render(scene.step, coords)), [],
        'all construction lifetimes and unowned syntax remain rigid');
      for (const step of steps) for (const node of render(step)) {
        const children = (node.children ?? []).filter(child => step.replayVisibleNodeIds.includes(getNodeId(child)) && !child.data.replayLayoutOnly);
        for (const child of children) assert(child.y > node.y);
        for (let index = 1; index < children.length; index++) assert(direction === 'ltr'
          ? children[index].x > children[index - 1].x : children[index].x < children[index - 1].x);
      }
      for (const zoom of [0.4, 1, 2]) {
        const finalBefore = before.get('embeddedCP');
        const after = new Map(render(steps[44]).map(node => [getNodeId(node), node]));
        for (const node of finalBefore.descendants()) {
          const id = getNodeId(node);
          close((node.x - finalBefore.x) * zoom, (after.get(id).x - after.get('embeddedCP').x) * zoom, 'embedded material keeps its internal geometry during movement and zoom');
          close(node.y - finalBefore.y, after.get(id).y - after.get('embeddedCP').y, 'embedded ranks stay fixed');
        }
      }
      assert.equal(JSON.stringify(record), source, 'authored syntax, explanation and relations are untouched');
    });
  }

  const tree = (id, ...children) => ({ id, children });
  const points = rows => new Map(rows.map(([id, x, y = 0]) => [id, { x, y }]));
  function frame(roots, positions, step = { replayKind: 'macro', replayCanvasData: {} }) {
    const nodes = new Map();
    const visit = node => {
      const children = node.children.map(visit), origin = positions.get(node.id), members = new Map([[node.id, { x: 0, y: 0 }]]);
      for (const child of children) for (const [id, point] of child.members) {
        const offset = positions.get(child.id); members.set(id, { x: point.x + offset.x - origin.x, y: point.y + offset.y - origin.y });
      }
      const result = { id: node.id, incarnation: nodes.size, first: 0, last: 0, children, members, obstacles: [] };
      nodes.set(node.id, result); return result;
    };
    return { roots: roots.map(visit), nodes, step };
  }
  function guardFixture() {
    const roots = [tree('root', tree('left'), tree('right'))];
    const initial = points([['root', 0], ['left', -200, 200], ['right', 200, 200]]);
    const later = points([['root', 0], ['left', -100, 200], ['right', 100, 200]]);
    const frames = [frame(roots, initial), frame(roots, later), frame(roots, later)];
    const references = new Map(frames.map(f => [f.step.replayCanvasData, later]));
    const coordinates = [initial, later, later];
    return { roots, initial, later, frames, coordinates, guard: prepareWorkspaceHistoryGuard(frames, references, coordinates) };
  }
  test('history refinement accepts an earlier reduction while keeping the final contour', () => {
    const { roots, later, frames, guard } = guardFixture();
    assert.equal(guard.contours([frame(roots, later, frames[0].step), ...frames.slice(1)]), true);
  });

  for (const control of ['not-movement', 'stale-claim', 'different-parent']) test(`source-slot continuity rejects ${control}`, () => {
    const { steps, sizes, preceding } = setup(record, 1600, 948, 'ltr');
    const changed = steps.map(step => ({ ...step, replayRelationLinks: step.replayRelationLinks.map(link => ({ ...link,
      ...(control === 'not-movement' ? { movementTransition: false }
        : control === 'stale-claim' ? { authoredRelationKey: 'unrelated:0' } : { witnessNodeId: 'embeddedC' })
    })) }));
    const baseline = new Map(preceding);
    assert.equal(retainMovementSourceSlots(changed, sizes, baseline), baseline);
  });
  test('history refinement cannot transfer width to another completed stage', () => {
    const { roots, later, frames, guard } = guardFixture();
    const expanded = points([['root', 0], ['left', -130, 200], ['right', 130, 200]]);
    assert.equal(guard.contours([frame(roots, later, frames[0].step), frame(roots, expanded, frames[1].step), frames[2]]), false);
  });
  test('narrower total width cannot hide a worsened individual branch', () => {
    const roots = [tree('root', tree('left', tree('a'), tree('b')), tree('right'))];
    const reference = points([['root', 0], ['left', -100, 200], ['right', 100, 200], ['a', -110, 400], ['b', -90, 400]]);
    const expanded = points([['root', 0], ['left', -200, 200], ['right', 200, 200], ['a', -210, 400], ['b', -190, 400]]);
    const candidate = points([['root', 0], ['left', -100, 200], ['right', 100, 200], ['a', -130, 400], ['b', -70, 400]]);
    const before = frame(roots, expanded), final = frame(roots, reference);
    const guard = prepareWorkspaceHistoryGuard([before, final], new Map([[before.step.replayCanvasData, reference], [final.step.replayCanvasData, reference]]), [expanded, reference]);
    assert.equal(guard.contours([frame(roots, candidate, before.step), final]), false);
  });
  for (const field of ['x', 'y']) test(`history refinement cannot change final internal ${field} coordinates`, () => {
    const { roots, frames, later, guard } = guardFixture();
    const moved = new Map([...later].map(([id, point]) => [id, { ...point }])); moved.get('left')[field] += 10;
    assert.equal(guard.contours([...frames.slice(0, -1), frame(roots, moved, frames.at(-1).step)]), false);
  });
  test('independent roots cannot spread out behind unchanged internal contours', () => {
    const { frames, guard, coordinates } = guardFixture();
    const roots = [tree('one'), tree('two')], initial = points([['one', 0], ['two', 500]]), spread = points([['one', -50], ['two', 550]]);
    const final = frame(roots, initial), check = prepareWorkspaceHistoryGuard([frames[0], final], new Map([[frames[0].step.replayCanvasData, coordinates[0]], [final.step.replayCanvasData, initial]]), [coordinates[0], initial]);
    assert.equal(check.contours([frames[0], frame(roots, spread, final.step)]), true);
    assert.equal(check.placement([coordinates[0], spread]), false);
    assert.equal(guard.placement(coordinates), true);
  });
  test('only a completed fork ending at current proved movement is eligible', () => {
    const { frames, later } = guardFixture();
    const part = frames[0].roots[0], references = new Map([[part.incarnation, later]]);
    part.last = 0;
    const movement = { replayKind: 'relation', replayRelationIdentity: { stageIndex: 1, relationIndex: 0 }, replayRelationLinks: [{ authoredRelationKey: '1:0', movementTransition: true, priorSourceNodeId: 'left', witnessNodeId: 'left', targetNodeId: 'right' }] };
    frames[1].step = movement;
    assert.equal(earlierWorkspaceForks(frames, [part], references).length, 1);
    frames[1].step = { ...movement, replayKind: 'micro', operation: 'ExternalMerge' };
    assert.deepEqual(earlierWorkspaceForks(frames, [part], references), []);
    frames[1].step = { ...movement, replayRelationLinks: [{ ...movement.replayRelationLinks[0], authoredRelationKey: '0:0' }] };
    assert.deepEqual(earlierWorkspaceForks(frames, [part], references), []);
    frames[1].step = movement; part.last = frames.length - 1;
    assert.deepEqual(earlierWorkspaceForks(frames, [part], references), []);
  });

  test('opaque occurrence IDs preserve the saved reduction', () => {
    const ids = new Set();
    const visit = node => { ids.add(node.id); node.children?.forEach(visit); };
    record.derivationStages.forEach(stage => stage.workspaceForest.forEach(visit));
    const renamed = JSON.parse(JSON.stringify(record, (_, value) => typeof value === 'string' && ids.has(value) ? `opaque/${value}` : value));
    const original = setup(record, 1600, 948, 'ltr'), changed = setup(renamed, 1600, 948, 'ltr');
    assert.equal(changed.steps.length, original.steps.length);
    assert.equal(changed.diagnostic.historyCorrections, 1);
    original.steps.forEach((step, index) => {
      const before = new Map(original.render(step).map(node => [getNodeId(node), node]));
      const after = new Map(changed.render(changed.steps[index]).map(node => [getNodeId(node), node]));
      for (const [id, point] of before) {
        const next = after.get(`opaque/${id}`);
        assert(next, `renamed occurrence ${id} exists`);
        close(next.x, point.x, 'opaque IDs keep horizontal layout'); close(next.y, point.y, 'opaque IDs keep ranks');
      }
    });
  });

  test('a final middle root cannot shift behind unchanged forest width', () => {
    const roots = [tree('one'), tree('two'), tree('three')];
    const before = points([['one', 0], ['two', 250], ['three', 500]]);
    const after = points([['one', 0], ['two', 300], ['three', 500]]);
    const final = frame(roots, before);
    const guard = prepareWorkspaceHistoryGuard([final], new Map([[final.step.replayCanvasData, before]]), [before]);
    assert.equal(guard.contours([frame(roots, after, final.step)]), true);
    assert.equal(guard.placement([after]), false);
    const translated = new Map([...before].map(([id, point]) => [id, { x: point.x + 100, y: point.y + 20 }]));
    assert.equal(guard.placement([translated]), true);
  });
});
