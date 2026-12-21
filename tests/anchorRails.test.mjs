import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import { compileRelationRenderPlan } from '../replay/relations/renderPlanCompiler.ts';
import { projectVisibleAnchorSetOrganization, visiblePlanFrameItems } from '../replay/relations/relationFrame.ts';
import { bindRelationPlanFrame, bindAnchorSetBadges } from '../replay/relations/geometryBinding.ts';
import { isPlanItemRevealed, planItemRelationRefs, planItemDependencyNodeIds } from '../replay/relations/renderPlan.ts';
import { RELATION_BINDING_METRICS, anchorSetBadgeOuterRadius } from '../replay/rendererMetrics.ts';
import { prepareReplay } from '../replay/prepareReplay.ts';
import { readFileSync } from 'node:fs';
import { clearAnchorBadgeY, planAnchorSetLayout } from '../replay/relations/overlayGeometry.ts';
import { classifyText } from '../scripts/visualAudit/pageProbe.mjs';
import { toFrameModel } from '../scripts/visualAudit/frameModel.mjs';
import { layoutVisualFrames, prepareVisualRecord, VIEWPORTS } from './helpers/visualFrames.mjs';
import { checkFrame, checkGlyphOverlap } from './helpers/visualRules.mjs';
import { fitFallbackGeometry } from '../replay/relations/fallbackGeometry.ts';

// Rails shown together over shared terminals take distinct lanes and badge
// slots, and each keeps them while it stays on screen (anchorRailBands.ts).
const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l'];
const stage = (relations, present = ids) => ({ statement: 'Test', stageRecord: 'Test', relations,
  workspaceForest: present.map(id => ({ id, label: 'V', word: 'read' })) });
const open = (members, relation = 'Open list') => ({ relation, anchors: { members } });
const forms = members => ({ relation: 'Current forms', anchors: { verb: members }, values: { verbForm: members.map(() => 'past') } });
const span = (from, to) => ids.slice(ids.indexOf(from), ids.indexOf(to) + 1);

const view = (plan, index, played, active = null) => {
  const items = visiblePlanFrameItems(plan, index, played, active);
  const geometry = bindRelationPlanFrame({ ...plan, frames: plan.frames.map((frame, i) => i === index ? { ...frame, items } : frame) },
    index, id => ({ x: ids.indexOf(id) * 180, y: 0 }));
  const owner = primitive => `${items[primitive.itemIndex].set.stageIndex}:${items[primitive.itemIndex].set.relationIndex}`;
  return {
    rails: geometry.primitives.filter(mark => mark.type === 'anchor-set-rail')
      .map(rail => ({ rail: owner(rail), x1: rail.x1, x2: rail.x2, y: rail.y, lane: rail.lane })),
    badges: geometry.primitives.filter(mark => mark.type === 'anchor-set-badge')
      .map(badge => ({ rail: owner(badge), nodeId: badge.nodeId, x: badge.x, y: badge.y, numeral: badge.numeral }))
  };
};

/** Every Replay step: each stage's entry, each relation moment in turn, and the completed stage. */
const steps = (plan, stages) => plan.frames.flatMap((_frame, index) => [
  [index, new Set(), null],
  ...stages[index].relations.map((_relation, relationIndex) =>
    [index, new Set(Array.from({ length: relationIndex + 1 }, (_unused, i) => i)), relationIndex]),
  [index, null, null]
].map(([frame, played, active]) => ({ label: `stage ${frame + 1} ${played === null ? 'complete' : `moment ${active ?? 'entry'}`}`,
  ...view(plan, frame, played, active) })));

const assertNoCollisions = ({ label, rails, badges }) => {
  rails.forEach((left, index) => rails.slice(index + 1).forEach(right => assert.ok(
    left.lane !== right.lane || left.x2 < right.x1 || right.x2 < left.x1,
    `${label}: rails ${left.rail} and ${right.rail} share lane ${left.lane} over ${Math.max(left.x1, right.x1)}–${Math.min(left.x2, right.x2)}`)));
  const positions = badges.map(badge => `${badge.x},${badge.y}`);
  assert.equal(new Set(positions).size, positions.length, `${label}: two numerals at one point`);
};

/** A rail's lane and numerals never change while it stays on screen. */
const assertStable = timeline => {
  const seen = new Map();
  let previous = new Set();
  for (const step of timeline) {
    const shown = new Set(step.rails.map(rail => rail.rail));
    for (const rail of shown) {
      const drawing = JSON.stringify([step.rails.filter(r => r.rail === rail).map(({ lane, y }) => [lane, y]),
        step.badges.filter(b => b.rail === rail)]);
      if (previous.has(rail)) assert.equal(drawing, seen.get(rail), `${step.label}: rail ${rail} moved while on screen`);
      seen.set(rail, drawing);
    }
    previous = shown;
  }
};

const play = stages => {
  const plan = compileRelationRenderPlan(stages);
  const timeline = steps(plan, stages);
  timeline.forEach(assertNoCollisions);
  assertStable(timeline);
  return { plan, timeline };
};

test('overlapping neutral rails take distinct lanes and badge slots from their own moments on', () => {
  const stages = [stage([open(span('a', 'e')), open(span('c', 'g'), 'Scope set')]), stage([])];
  const { timeline } = play(stages);
  const last = timeline.at(-1);
  assert.deepEqual(last.rails.map(rail => [rail.rail, rail.lane]), [['0:0', 0], ['0:1', 1]]);
  assert.equal(last.badges.length, 10, 'both rails keep every numeral');
});

test('a neutral rail over a recognized rail takes the next lane, and a lone rail keeps lane 0', () => {
  const { timeline } = play([stage([forms(span('a', 'e')), open(span('c', 'g'))]), stage([])]);
  assert.deepEqual(timeline.at(-1).rails.map(rail => [rail.rail, rail.lane]), [['0:0', 0], ['0:1', 1]]);
  const apart = play([stage([forms(span('a', 'e')), open(span('f', 'j'))]), stage([])]).timeline.at(-1);
  assert.deepEqual(apart.rails.map(rail => rail.lane), [0, 0], 'rails over separate terminals share the first lane');
});

test('recognized rails restated over shared entries in a later stage never meet', () => {
  const { timeline } = play([stage([forms(span('a', 'e'))]), stage([forms(span('a', 'f'))]), stage([])]);
  assert.deepEqual(timeline.at(-1).rails.map(rail => rail.lane), [0, 1]);
});

test('recognized rails restated with the same entries in a later stage draw one rail', () => {
  // Restatements number the same sequence, so they share a band and their
  // copies coincide, as before rails had bands.
  const plan = compileRelationRenderPlan([stage([forms(span('a', 'e'))]), stage([forms(span('a', 'e'))]), stage([])]);
  assert.deepEqual(plan.frames.flatMap(frame => frame.items.filter(item => item.kind === 'anchor-set').map(item => item.railBand ?? 0)),
    [0, 0, 0, 0, 0]);
  const bound = bindRelationPlanFrame({ ...plan, frames: plan.frames.map((frame, i) => i === 2 ? { ...frame, items: visiblePlanFrameItems(plan, 2, null) } : frame) },
    2, id => ({ x: ids.indexOf(id) * 180, y: 0 }), { badgeObstacles: [] });
  const drawn = type => new Set(bound.primitives.filter(mark => mark.type === type)
    .map(mark => JSON.stringify(type === 'anchor-set-rail' ? [mark.y, mark.lane] : [mark.nodeId, mark.numeral, mark.x, mark.y])));
  assert.equal(drawn('anchor-set-rail').size, 1, 'one rail line');
  assert.equal(drawn('anchor-set-badge').size, 5, 'one row of numerals');
});

test('only an exact restatement in a later stage replaces a neutral rail; a grown, narrowed or reordered list stands beside it', () => {
  // The same entries in the same order restate the claim. A subset, superset
  // or reordering numbers differently, so it is a different claim, and both
  // rails stay.
  for (const [label, later, replaces] of [['restated', span('a', 'f'), true], ['reordered', span('a', 'f').reverse(), false],
    ['grown', span('a', 'g'), false], ['narrowed', span('b', 'f'), false]]) {
    const stages = [stage([open(span('a', 'f'))]), stage([open(later)]), stage([])];
    const { timeline } = play(stages);
    const at = text => timeline.find(step => step.label === text);
    assert.deepEqual(at('stage 2 moment entry').rails.map(rail => rail.rail), ['0:0'], `${label}: the earlier rail stands until then`);
    for (const text of ['stage 2 moment 0', 'stage 3 complete']) {
      assert.deepEqual(at(text).rails.map(rail => [rail.rail, rail.lane]), replaces ? [['1:0', 0]] : [['0:0', 0], ['1:0', 1]],
        `${label} at ${text}`);
      assert.deepEqual(at(text).badges.filter(badge => badge.rail === '1:0').map(badge => badge.numeral), later.map((_id, index) => index + 1));
    }
  }
});

test('one claim\'s moment never removes another claim\'s rail over a subset or superset of its entries', () => {
  const ten = span('a', 'j'), scope = span('c', 'g');
  for (const [first, second] of [[open(ten), open(scope, 'Scope set')], [open(scope, 'Scope set'), open(ten)]]) {
    const { timeline } = play([stage([first]), stage([second]), stage([])]);
    assert.deepEqual(timeline.at(-1).rails.map(rail => [rail.rail, rail.lane]), [['0:0', 0], ['1:0', 1]],
      `${first.relation} then ${second.relation}: both rails stay on separate bands`);
    assert.equal(timeline.at(-1).badges.length, ten.length + scope.length, 'each keeps every numeral');
  }
  // A restatement in stage 2 retires only the rail it restates.
  const { timeline } = play([stage([open(span('a', 'e')), open(span('c', 'g'), 'Scope set')]), stage([open(span('a', 'e'))]), stage([])]);
  assert.deepEqual(timeline.at(-1).rails.map(rail => [rail.rail, rail.lane]), [['0:1', 1], ['1:0', 0]]);
});

test('a list restated in reverse within one stage is its own rail with its own numerals and band', () => {
  const list = span('a', 'f');
  const { plan, timeline } = play([stage([open(list), open([...list].reverse())]), stage([])]);
  assert.deepEqual(plan.frames[0].items.filter(item => item.kind === 'anchor-set').map(item => item.railBand ?? 0), [0, 1]);
  const last = timeline.at(-1);
  assert.deepEqual(last.rails.map(rail => [rail.rail, rail.lane]), [['0:0', 0], ['0:1', 1]]);
  assert.deepEqual(last.badges.filter(badge => badge.nodeId === 'a').map(badge => [badge.rail, badge.numeral]), [['0:0', 1], ['0:1', 6]]);
});

test('a superseded rail\'s badges never push its replacement\'s badges, as the renderer binds them', () => {
  // The renderer binds every item of the frame, the hidden predecessor too
  // (relationScene.ts), with badge clearance and item reveal.
  const list = span('a', 'f');
  const stages = [stage([open(list)], list), stage([open(list)], list), stage([], list)];
  const plan = compileRelationRenderPlan(stages);
  const rows = [[0, new Set([0]), 0], [0, null, null], [1, new Set(), null], [1, new Set([0]), 0], [1, null, null], [2, new Set(), null]]
    .map(([index, played, active]) => {
      const revealed = item => isPlanItemRevealed(item, index, played, active);
      const items = projectVisibleAnchorSetOrganization(plan.frames[index].items, revealed);
      const shown = new Set(items.flatMap((item, itemIndex) => revealed(item) ? [itemIndex] : []));
      const geometry = bindRelationPlanFrame({ ...plan, frames: plan.frames.map((frame, i) => i === index ? { ...frame, items } : frame) },
        index, id => ({ x: ids.indexOf(id) * 180, y: 0 }),
        { ...RELATION_BINDING_METRICS, badgeObstacles: [], isItemRevealed: itemIndex => shown.has(itemIndex) });
      return JSON.stringify(geometry.primitives.filter(mark => mark.type === 'anchor-set-badge' && shown.has(mark.itemIndex))
        .map(badge => [badge.nodeId, badge.numeral, badge.x, badge.y]));
    });
  assert.equal(new Set(rows).size, 1, `the badges hold through the replacement: ${rows.join(' | ')}`);
});

test('a list grown within one stage keeps both rails, on separate bands with separate numerals', () => {
  // Coordinator decision B: two claims, each numbered faithfully, never colliding.
  const { timeline } = play([stage([open(span('a', 'e')), open(span('a', 'f'))]), stage([])]);
  const last = timeline.at(-1);
  assert.deepEqual(last.rails.map(rail => [rail.rail, rail.lane]), [['0:0', 0], ['0:1', 1]]);
  assert.equal(last.badges.length, 11);
});

test('a rail keeps its lane while another leaves, and a new rail takes the lowest free lane', () => {
  // The restated list in stage 2 replaces its stage-1 rail; the scope rail
  // beside it keeps its second lane, the restatement takes the first lane the
  // old list left, and a rail over other terminals starts on the first lane too.
  const stages = [stage([open(span('a', 'e')), open(span('c', 'g'), 'Scope set')]),
    stage([open(span('a', 'e')), open(span('h', 'l'), 'Other list')]), stage([])];
  const { timeline } = play(stages);
  assert.deepEqual(timeline.at(-1).rails.map(rail => [rail.rail, rail.lane]), [['0:1', 1], ['1:0', 0], ['1:1', 0]]);
});

const ps = ['p1', 'p2', 'p3', 'p4', 'p5'];
const phrase = (id, silent = false) => ({ id, label: 'DP', lineageId: id.replace(/_hi$/, '').toUpperCase(),
  word: id.replace(/_hi$/, ''), ...(silent ? { silent: true } : {}) });
// The open list names b's landing, so Replay plays it after the movement:
// the scope set, authored second, is shown first.
const record = { sentence: 'b p1 p2 p3 p4 p5', derivationStages: [
  { statement: 'Phrases.', stageRecord: 'Six phrases are built.', relations: [], workspaceForest: [phrase('b'), ...ps.map(id => phrase(id))] },
  { statement: 'Movement.', stageRecord: 'b moves.', relations: [
    open(['b_hi', ...ps.slice(0, 4)]), open(ps, 'Scope set'),
    { relation: 'Internal Merge', anchors: { lowerCopy: 'b', higherCopy: 'b_hi' }, priorAnchors: { source: 'b' } }],
  workspaceForest: [{ id: 'root', label: 'XP', children: [{ id: 'host_b', label: 'XP', children: [phrase('b_hi'), phrase('b', true)] },
    ...ps.map(id => phrase(id))] }] }] };
const order = ['b_hi', 'b', ...ps];
const positionFor = id => order.includes(id) ? { x: order.indexOf(id) * 180, y: 0 } : null;

test('bands follow the order Replay plays a stage\'s moments, not authored order', () => {
  const { playbackSteps: replaySteps, relationRenderPlan: plan } = prepareReplay({ ...record, includePlayback: true });
  const moments = replaySteps.filter(step => step.replayKind === 'relation' && step.replayFrameIndex === 1);
  assert.deepEqual(moments.map(step => step.replayRelationIdentity.relationIndex), [1, 2, 0], 'the stage is reordered');
  const lanes = replaySteps.map((step, index) => {
    const played = new Set(replaySteps.slice(0, index + 1).filter(other => other.replayKind === 'relation'
      && other.replayFrameIndex === step.replayFrameIndex).map(other => other.replayRelationIdentity.relationIndex));
    const items = visiblePlanFrameItems(plan, step.replayFrameIndex, played, step.replayKind === 'relation'
      ? step.replayRelationIdentity.relationIndex : null);
    const geometry = bindRelationPlanFrame({ ...plan, frames: plan.frames.map((frame, i) => i === step.replayFrameIndex ? { ...frame, items } : frame) },
      step.replayFrameIndex, positionFor);
    const rails = geometry.primitives.filter(mark => mark.type === 'anchor-set-rail');
    const badges = geometry.primitives.filter(mark => mark.type === 'anchor-set-badge').map(badge => `${badge.x},${badge.y}`);
    assert.equal(new Set(badges).size, badges.length, `step ${index + 1}: two numerals at one point`);
    return rails.map(rail => `${items[rail.itemIndex].set.relationIndex}:${rail.lane}`).sort().join(' ');
  }).filter(Boolean);
  assert.deepEqual([...new Set(lanes)], ['1:0', '0:1 1:0'], 'the scope set keeps the first lane from its own moment on');
});

test('bands do not depend on whether playback is requested', () => {
  const bands = includePlayback => prepareReplay({ ...structuredClone(record), includePlayback }).relationRenderPlan.frames
    .map(frame => frame.items.filter(item => item.kind === 'anchor-set').map(item => [item.set.relationIndex, item.railBand ?? 0]));
  const played = bands(true);
  assert.deepEqual(played, [[], [[0, 1], [1, 0]]]);
  assert.deepEqual(bands(false), played);
});

test('a wholly neutral rail depends only on the entries it numbers, not on a scalar context anchor', () => {
  // The rail organizes the authored array and asserts nothing about the claim,
  // so losing the claim's other anchor ends only the neutral labels; losing an
  // entry still ends the rail.
  const list = span('a', 'e');
  const withoutContext = ids.filter(id => id !== 'z');
  const contextual = { relation: 'Open list', anchors: { members: list, context: 'z' } };
  const stages = [stage([contextual], [...ids, 'z']), stage([], withoutContext), stage([], withoutContext.filter(id => id !== 'c'))];
  const plan = compileRelationRenderPlan(stages);
  const rails = index => view(plan, index, null).rails.map(rail => rail.rail);
  assert.deepEqual(rails(0), ['0:0']);
  assert.deepEqual(rails(1), ['0:0'], 'the rail stays when only the context anchor leaves');
  assert.deepEqual(view(plan, 1, null).badges.map(badge => badge.numeral), [1, 2, 3, 4, 5]);
  assert.deepEqual(rails(2), [], 'the rail stops when an entry leaves');
});

test('a rail\'s badges hold when a rail authored before it but shown after it is revealed', () => {
  const { playbackSteps, relationRenderPlan: plan } = prepareReplay({ ...structuredClone(record), includePlayback: true });
  const nominal = bindAnchorSetBadges(plan, 1, positionFor, RELATION_BINDING_METRICS)
    .find(badge => badge.nodeId === 'p1' && badge.numeral === 1);
  // A label under p1 reaches past the scope set's nominal badge, so it moves
  // below the label, toward where the open list's band nominally numbers p1.
  const label = { x: nominal.x - 60, y: nominal.y - 41, width: 120, height: 76.4 };
  const timeline = playbackSteps.flatMap((step, index) => {
    if (step.replayFrameIndex !== 1) return [];
    const played = new Set(playbackSteps.slice(0, index + 1).filter(other => other.replayKind === 'relation'
      && other.replayFrameIndex === 1).map(other => other.replayRelationIdentity.relationIndex));
    const active = step.replayKind === 'relation' ? step.replayRelationIdentity.relationIndex : null;
    const revealed = item => isPlanItemRevealed(item, 1, played, active);
    const items = projectVisibleAnchorSetOrganization(plan.frames[1].items, revealed);
    const shown = new Set(items.flatMap((item, itemIndex) => revealed(item) ? [itemIndex] : []));
    const framePlan = { ...plan, frames: plan.frames.map((frame, i) => i === 1 ? { ...frame, items } : frame) };
    const options = { ...RELATION_BINDING_METRICS, badgeObstacles: [label], isItemRevealed: itemIndex => shown.has(itemIndex) };
    const describe = badges => badges.filter(badge => shown.has(badge.itemIndex))
      .map(badge => ({ rail: items[badge.itemIndex].set.relationIndex, nodeId: badge.nodeId, numeral: badge.numeral, y: badge.y }));
    const bound = describe(bindRelationPlanFrame(framePlan, 1, positionFor, options).primitives
      .filter(mark => mark.type === 'anchor-set-badge'));
    // Fit re-places the drawn badges with the same allocation.
    assert.deepEqual(describe(bindAnchorSetBadges(framePlan, 1, positionFor, options)), bound, `step ${index + 1}: Fit agrees`);
    return [{ step: index + 1, bound }];
  });
  const scope = timeline.map(({ step, bound }) => ({ step, badges: JSON.stringify(bound.filter(badge => badge.rail === 1)) }))
    .filter(({ badges }) => badges !== '[]');
  assert.ok(timeline.some(({ bound }) => bound.some(badge => badge.rail === 0)), 'the open list is revealed later');
  assert.ok(JSON.parse(scope[0].badges).find(badge => badge.nodeId === 'p1').y > nominal.y, 'the label moves the scope set\'s badge down');
  for (const { step, badges } of scope) assert.equal(badges, scope[0].badges, `step ${step}: the scope set's badges moved`);
  for (const { step, bound } of timeline) {
    bound.forEach((left, i) => bound.slice(i + 1).forEach(right => assert.ok(
      left.nodeId !== right.nodeId || Math.abs(left.y - right.y) >= 2 * anchorSetBadgeOuterRadius('standard'),
      `step ${step}: badges ${left.rail}:${left.numeral} and ${right.rail}:${right.numeral} at ${left.nodeId} overlap (${left.y}, ${right.y})`)));
  }
});

describe('Badge clearance', () => {
  const members = ['a', 'b', 'c', 'd', 'e'];
  const stage = relations => ({ statement: 'Test', stageRecord: 'Test', relations,
    workspaceForest: members.map(id => ({ id, label: 'V', word: 'read' })) });
  const plan = compileRelationRenderPlan([stage([{ relation: 'Current forms', anchors: { verb: members },
    values: { verbForm: members.map(() => 'past') } }])]);
  // Markers at three times their size, as at a zoomed-out Fit.
  const markerScale = 3;
  const bind = badgeObstacles => bindRelationPlanFrame({ ...plan,
    frames: plan.frames.map((frame, i) => i === 0 ? { ...frame, items: visiblePlanFrameItems(plan, 0, new Set([0])) } : frame) }, 0,
    id => ({ x: members.indexOf(id) * 400, y: 0 }), { ...RELATION_BINDING_METRICS, markerScale, ...(badgeObstacles ? { badgeObstacles } : {}) });
  const badges = bound => bound.primitives.filter(mark => mark.type === 'anchor-set-badge');
  const covers = (badge, box) => {
    const r = anchorSetBadgeOuterRadius(badge.badgeSize) * markerScale;
    return badge.x + r > box.x && badge.x - r < box.x + box.width && badge.y + r > box.y && badge.y - r < box.y + box.height;
  };

  test('a badge that would cover a wrapped label below its node moves up its own column to clear it', () => {
    const nominal = badges(bind());
    assert.equal(nominal.length, 5);
    // A two-line label on the next row reaches up to where b's badge nominally sits.
    const b = nominal.find(badge => badge.nodeId === 'b');
    const wrapped = [{ x: b.x - 150, y: b.y - 35, width: 300, height: 52 }, { x: b.x - 170, y: b.y + 13, width: 340, height: 52 }];
    assert(wrapped.some(box => covers(b, box)), 'the nominal badge covers the label');
    const cleared = badges(bind(wrapped));
    const moved = cleared.find(badge => badge.nodeId === 'b');
    assert(!wrapped.some(box => covers(moved, box)), 'the badge clears every line of the label');
    assert.equal(moved.x, b.x, 'it stays in its own column');
    assert(moved.y < b.y && moved.y - anchorSetBadgeOuterRadius(moved.badgeSize) * markerScale >= RELATION_BINDING_METRICS.labelHeight / 2,
      'it moves toward its own node and stays below its nominal box');
    assert.deepEqual(cleared.filter(badge => badge.nodeId !== 'b'), nominal.filter(badge => badge.nodeId !== 'b'),
      'badges that already clear their labels keep their places');
  });

  test('the clear height prefers the side of the badge\'s own node and falls back below', () => {
    const box = { x: -10, y: 100, width: 20, height: 40 };
    assert.equal(clearAnchorBadgeY(0, 60, 20, 10, [box]), 60, 'a clear badge keeps its height');
    assert.equal(clearAnchorBadgeY(0, 135, 20, 10, [box]), 90, 'nearer below, but the clear height above wins');
    assert.equal(clearAnchorBadgeY(0, 105, 100, 10, [box]), 150, 'nothing clear above: the nearest height below');
    assert.equal(clearAnchorBadgeY(30, 120, 20, 10, [box]), 120, 'an obstacle beside the column does not move it');
  });

  test('a badge that clears its obstacles still clears the badge before it on the same node', () => {
    const sets = [{ relation: 'Forms', instanceIndex: 0, roles: [{ role: 'verb', large: true,
      anchors: [0, 1].map(arrayIndex => ({ nodeId: 'a', arrayIndex, resolved: true })) }] }];
    // A label under the first badge's nominal height (34) pushes it down toward the second's (48).
    const label = { x: -10, y: 23, width: 20, height: 12 }, radius = 7;
    const { badges } = planAnchorSetLayout(sets, () => ({ x: -10, y: 0, width: 20, height: 20 }),
      { clearance: { obstacles: [label], radiusFor: () => radius, gap: 1 } });
    assert.equal(badges.length, 2);
    for (const badge of badges) assert(badge.y - radius >= label.y + label.height || badge.y + radius <= label.y, `badge ${badge.arrayIndex} clears the label`);
    assert(Math.abs(badges[1].y - badges[0].y) >= 2 * radius, `badges at ${badges.map(badge => badge.y)} must not overlap`);
  });

  test('the audit judges two anchor-set badges of one claim against each other', () => {
    const badge = (numeral, y) => ({ id: `badge(0:4 ${numeral})@a#${numeral - 1}`, kind: 'badge', text: String(numeral),
      boxes: [{ x: 0, y, width: 20, height: 20 }], halo: 0, nodes: [], claims: ['0:4'] });
    const frame = texts => ({ frame: 1, viewport: 'desktop', zoom: 1, texts, plaques: [] });
    assert.deepEqual(checkGlyphOverlap(frame([badge(1, 0), badge(2, 5)])).map(finding => finding.subject),
      ['badge(0:4 1)@a#0 badge(0:4 2)@a#1']);
    assert.deepEqual(checkGlyphOverlap(frame([badge(1, 0), badge(2, 21)])), [], 'separate badges of one claim pass');
    const role = { id: 'role(0:4 verb)@a', kind: 'role', text: 'verb', boxes: [{ x: 0, y: 5, width: 20, height: 20 }], halo: 0, nodes: [], claims: ['0:4'] };
    assert.deepEqual(checkGlyphOverlap(frame([badge(1, 0), role])), [], 'other mark text of one claim is still laid out with it');
  });

  test('a badge is mark text: it may not cover a label, even its own anchor\'s, in either audit adapter', () => {
    const category = { id: 'subjectHad:category', kind: 'category', text: 'I⁰', boxes: [{ x: 0, y: 0, width: 300, height: 40 }],
      halo: 5, nodes: ['subjectHad'], claims: [] };
    const badge = { id: 'badge(0:4 1)@subjectHad#0', kind: 'badge', text: '1', boxes: [{ x: 120, y: 20, width: 58, height: 58 }],
      halo: 0, nodes: [], claims: ['0:4'] };
    assert.deepEqual(checkGlyphOverlap({ frame: 1, viewport: 'desktop', zoom: 0.1, texts: [category, badge], plaques: [] })
      .map(finding => finding.subject), ['badge(0:4 1)@subjectHad#0 subjectHad:category']);
    // The browser probe records the badge circle as the numeral's box.
    assert.equal(classifyText({ tag: 'text', classes: [], owned: true, badge: true }), 'badge');
    const { model } = toFrameModel({ camera: { x: 0, y: 0, k: 1 }, nodes: [], edges: [], plaques: [], connectors: [], branches: [],
      texts: [{ uid: 't0', kind: 'badge', text: '1', nodeId: null, owners: ['0:4'], refs: ['subjectHad'],
        box: { x: 0, y: 0, width: 20, height: 20 }, inkBoxes: [{ x: 0, y: 0, width: 20, height: 20 }], strokePx: 0, lines: [], opacity: 1 }] },
    { frame: 1, viewport: 'desktop' });
    assert.deepEqual(model.texts.map(text => [text.kind, text.nodes, text.claims]), [['badge', [], ['0:4']]]);
  });

  test('Sol n4-18-sv-long-v2: no anchor-set badge covers a label or plaque at the desktop Fits', () => {
    const record = JSON.parse(readFileSync(new URL('../fixtures/replay-regressions/anchor-set-badge-label-clearance.json', import.meta.url)));
    const steps = Array.from({ length: 21 }, (_, index) => 57 + index);
    const frames = layoutVisualFrames(prepareVisualRecord(record), VIEWPORTS.filter(viewport => viewport.name !== 'mobile'), { steps });
    assert.equal(frames.length, 2 * steps.length);
    for (const frame of frames) {
      assert(frame.texts.some(text => text.kind === 'badge'), `frame ${frame.frame} paints badges`);
      assert.deepEqual(checkFrame(frame).filter(finding => finding.subject.includes('badge(')).map(finding => finding.detail), [],
        `${frame.viewport} frame ${frame.frame}`);
    }
  });
});

describe('Anchor set claim ownership', () => {
  const members = ['a', 'b', 'c', 'd', 'e'];
  const forest = members.map(id => ({ id, label: 'V', word: 'read' }));
  const stage = relations => ({ statement: 'Test', stageRecord: 'Test', relations, workspaceForest: forest });
  const forms = (value = 'past') => ({ relation: 'Current forms', anchors: { verb: members },
    values: { verbForm: members.map(() => value) } });
  const sets = items => items.filter(item => item.kind === 'anchor-set');
  const entries = item => item.set.roles.map(role => ({ role: role.role, roleIndex: role.roleIndex,
    entries: role.anchors.map(anchor => [anchor.nodeId, anchor.arrayIndex]) }));
  const bind = (plan, index, played, active = null) => bindRelationPlanFrame({ ...plan,
    frames: plan.frames.map((frame, i) => i === index
      ? { ...frame, items: visiblePlanFrameItems(plan, i, played, active) } : frame) }, index,
    id => ({ x: members.indexOf(id) * 180, y: 0 }));

  test('independently supported generic array entries share a persistent role rail', () => {
    const plan = compileRelationRenderPlan([stage([forms()]), stage([])]);
    assert.equal(sets(visiblePlanFrameItems(plan, 0, new Set())).length, 0);
    for (const [index, played] of [[0, new Set([0])], [1, new Set()]]) {
      const items = visiblePlanFrameItems(plan, index, played);
      assert.equal(items.filter(item => item.kind === 'node-plaque').length, 5);
      assert.equal(sets(items).length, 1);
      assert.deepEqual(entries(sets(items)[0]), [{ role: 'verb', roleIndex: 0, entries: members.map((id, i) => [id, i]) }]);
      const geometry = bind(plan, index, played);
      assert.deepEqual(geometry.primitives.filter(mark => mark.type === 'anchor-set-badge').map(mark => mark.numeral), [1, 2, 3, 4, 5]);
      assert.equal(geometry.primitives.filter(mark => mark.type === 'anchor-set-rail').length, 1);
      assert.deepEqual(geometry.failed, []);
    }
  });

  test('generic mixed roles preserve supported organization without lending its lifetime to context', () => {
    for (const reversed of [false, true]) {
      const relation = forms();
      relation.anchors = reversed ? { context: members, verb: members } : { verb: members, context: members };
      const plan = compileRelationRenderPlan([stage([relation]), stage([])]);
      const moment = visiblePlanFrameItems(plan, 0, new Set([0]), 0);
      assert.equal(sets(moment).length, 1);
      assert.deepEqual(sets(moment)[0].set.roles.map(role => role.role), Object.keys(relation.anchors));
      const active = bind(plan, 0, new Set([0]), 0);
      assert.equal(active.primitives.filter(mark => mark.type === 'anchor-set-rail').length, 2);
      assert.equal(active.primitives.filter(mark => mark.type === 'anchor-set-badge').length, 0,
        'exact context numerals are reused, so roles sharing nodes never get duplicate badges');
      for (const [index, played] of [[0, new Set([0])], [1, new Set()]]) {
        const after = visiblePlanFrameItems(plan, index, played);
        assert.equal(sets(after).length, 1);
        assert.deepEqual(sets(after)[0].set.roles.map(role => role.role), ['verb']);
        assert.equal(sets(after)[0].set.roles[0].roleIndex, reversed ? 1 : 0);
        const geometry = bind(plan, index, played);
        assert.equal(geometry.primitives.filter(mark => mark.type === 'anchor-set-rail').length, 1);
        assert.equal(geometry.primitives.filter(mark => mark.type === 'anchor-set-badge').length, 5);
        assert(!geometry.primitives.some(mark => mark.type === 'fallback-mark'));
      }
      const reversedPlan = structuredClone(plan);
      reversedPlan.frames.forEach(frame => frame.items.reverse());
      assert.deepEqual(entries(sets(visiblePlanFrameItems(reversedPlan, 0, new Set([0]), 0))[0]), entries(sets(moment)[0]),
        'claim output order cannot change array membership or ordering');
      assert.deepEqual(sets(visiblePlanFrameItems(reversedPlan, 0, new Set([0]), 0))[0].badgeEntries,
        sets(moment)[0].badgeEntries, 'badge ownership cannot depend on the first compiled output');
    }
  });

  // Francis, 27 Oct 2026, on Sol n4-02's rail vanishing after one frame: "Why does
  // the rail disappear after one frame???" The rail is a designed drawing, so it
  // persists even when its claim draws nothing but neutral marks.
  const others = ['f', 'g', 'h', 'i', 'j'];
  const wideForest = [...members, ...others, 'z'].map(id => ({ id, label: 'V', word: 'read' }));
  const wideStage = relations => ({ ...stage(relations), workspaceForest: wideForest });
  const railView = (plan, index, played, active = null) => {
    const items = visiblePlanFrameItems(plan, index, played, active);
    const geometry = bindRelationPlanFrame({ ...plan, frames: plan.frames.map((frame, i) => i === index
      ? { ...frame, items } : frame) }, index, id => ({ x: wideForest.findIndex(node => node.id === id) * 180, y: 0 }));
    const badges = geometry.primitives.filter(mark => mark.type === 'anchor-set-badge');
    return {
      sets: sets(items),
      rails: geometry.primitives.filter(mark => mark.type === 'anchor-set-rail')
        .map(({ x1, x2, y, lane }) => ({ x1, x2, y, lane })),
      badges: badges.map(({ nodeId, x, y, numeral, stackIndex }) => ({ nodeId, x, y, numeral, stackIndex })),
      badgedNodes: badges.map(badge => badge.nodeId)
    };
  };
  const open = (anchors, relation = 'Open list') => ({ relation, anchors });

  test('a pure Tier 3 rail is fixed from its own moment on and persists after it', () => {
    const plan = compileRelationRenderPlan([wideStage([open({ members }), { relation: 'Other note', anchors: { thing: 'z' } }]),
      wideStage([])]);
    assert.equal(sets(visiblePlanFrameItems(plan, 0, new Set())).length, 0, 'nothing before its moment');
    const own = railView(plan, 0, new Set([0]), 0);
    assert.equal(own.rails.length, 1);
    assert.deepEqual(own.badges.map(badge => badge.numeral), [1, 2, 3, 4, 5],
      'its own moment already numbers its entries, as a recognized rail does');
    for (const [label, later] of [['next relation moment', railView(plan, 0, new Set([0, 1]), 1)],
      ['later stage', railView(plan, 1, new Set())]]) {
      assert.deepEqual(later.rails, own.rails, `${label}: the rail does not move at a moment it does not own`);
      assert.deepEqual(later.badges, own.badges, `${label}: no numeral appears or moves after its moment`);
    }
  });

  test('a pure Tier 3 rail takes its identity from its entries, never from relation or role names', () => {
    const entries = view => view.sets.map(item => `${item.set.stageIndex}:${item.set.roles.flatMap(role =>
      role.anchors.map(anchor => anchor.nodeId)).join('')}`).sort();
    const unique = view => assert.equal(new Set(view.badgedNodes).size, view.badgedNodes.length,
      'no node carries two numerals');
    const different = compileRelationRenderPlan([wideStage([open({ members })]), wideStage([open({ members: others })]), wideStage([])]);
    assert.deepEqual(entries(railView(different, 2, new Set())), ['0:abcde', '1:fghij'],
      'a later rail over different entries is an independent claim');
    const renamed = compileRelationRenderPlan([wideStage([open({ members })]),
      wideStage([open({ items: members }, 'Open list (restated)')]), wideStage([])]);
    assert.deepEqual(entries(railView(renamed, 1, new Set())), ['0:abcde'], 'the earlier rail stands until the restatement');
    for (const view of [railView(renamed, 1, new Set([0]), 0), railView(renamed, 2, new Set())]) {
      assert.deepEqual(entries(view), ['1:abcde'], 'a restatement over the same entries replaces the earlier rail');
      unique(view);
    }
    const repeated = compileRelationRenderPlan([wideStage([open({ members }), open({ members })]), wideStage([])]);
    const first = railView(repeated, 0, new Set([0]), 0);
    for (const view of [railView(repeated, 0, new Set([0, 1]), 1), railView(repeated, 1, new Set())]) {
      assert.equal(view.rails.length, 1, 'identical restatements in one stage share one rail');
      assert.deepEqual(view.badges, first.badges);
      unique(view);
    }
    const shared = sets(visiblePlanFrameItems(repeated, 0, new Set([0, 1]), 1))[0];
    assert.deepEqual(planItemRelationRefs(shared).map(ref => ref.relationIndex).sort(), [0, 1],
      'the shared rail keeps both authored moments');
  });

  test('a malformed exact claim keeps only neutral ink beside its persisting rail', () => {
    // Sol n4-02's shape: a registered name whose parallel arrays fail its signature.
    const theta = { relation: 'theta-role assignment', anchors: { predicates: members, arguments: others } };
    const plan = compileRelationRenderPlan([wideStage([theta]), wideStage([])]);
    assert.ok(plan.diagnostics.some(d => d.kind === 'signature-incomplete'), 'the exact claim stays malformed');
    const kinds = items => items.map(item => `${item.kind}:T${item.claimTier}`).sort();
    assert.deepEqual(kinds(visiblePlanFrameItems(plan, 0, new Set([0]), 0)), ['anchor-set:T3', 'fallback:T3'],
      'Tier 1 and Tier 2 draw nothing for it');
    assert.deepEqual(kinds(visiblePlanFrameItems(plan, 1, new Set())), ['anchor-set:T3'],
      'its neutral labels expire; only the organization of its authored arrays persists');
    const own = railView(plan, 0, new Set([0]), 0), later = railView(plan, 1, new Set());
    assert.equal(own.rails.length, 2);
    assert.equal(own.badges.length, 10);
    assert.deepEqual([later.rails, later.badges], [own.rails, own.badges]);
  });

  test('organization follows the exact replacement moment of its owner without retiring independent claims', () => {
    const identity = { relation: 'OpenChorus', anchors: { occurrences: members } };
    const replacement = { ...identity, priorAnchors: identity.anchors };
    const plan = compileRelationRenderPlan([stage([identity, forms()]), stage([replacement]), stage([])]);
    const before = visiblePlanFrameItems(plan, 1, new Set());
    assert.equal(sets(before).length, 2);
    assert(before.filter(item => item.kind === 'coindex' || item.kind === 'anchor-set').every(item => item.relationRef.stageIndex === 0));
    for (const [index, played] of [[1, new Set([0])], [2, new Set()]]) {
      const items = visiblePlanFrameItems(plan, index, played);
      assert.deepEqual(items.filter(item => item.kind === 'coindex').map(item => item.relationRef.stageIndex), [1]);
      const oldSets = sets(items).filter(item => item.relationRef.stageIndex === 0);
      assert.equal(oldSets.length, 1);
      assert.equal(oldSets[0].relationRef.relationIndex, 1, 'the independent properties keep their own organization');
      const newSets = sets(items).filter(item => item.relationRef.stageIndex === 1);
      assert.equal(newSets.length, 1);
      assert.deepEqual(newSets[0].set.roles[0].anchors.map(anchor => anchor.arrayIndex), [0, 1, 2, 3, 4]);
    }
  });

  test('a narrow Tier 1 plaque cannot keep a rail whose own participants disappeared', () => {
    const source = { ...stage([{ relation: 'CooperStorage', anchors: { scope: 'scope', quantifiers: members },
      values: { category: 'S' } }]), workspaceForest: [{ id: 'scope', label: 'S' }, ...forest] };
    const next = { ...source, relations: [], workspaceForest: source.workspaceForest.filter(node => node.id !== 'c') };
    const plan = compileRelationRenderPlan([source, next]);
    assert.equal(sets(visiblePlanFrameItems(plan, 0, new Set([0]))).length, 1);
    const items = visiblePlanFrameItems(plan, 1, new Set());
    assert.equal(items.filter(item => item.kind === 'node-plaque').length, 1, 'the independent scope plaque still has its own witness');
    assert.equal(sets(items).length, 0, 'missing members fail the organization closed without rewriting its authored array');
  });

  const examples = JSON.parse(readFileSync(new URL('../fixtures/replay-regressions/pf-correspondence-evidence.json', import.meta.url)))
    .examples.filter(example => example.id.includes('spanish'));
  const nodes = forest => forest.flatMap(function walk(node) { return [node, ...(node.children ?? []).flatMap(walk)]; });

  // TreeVisualizer binds every frame item for stable allocation, then filters
  // paint by owner and witnesses. Never replace this with a filtered test plan.
  const nativeBind = (plan, stages, index, played, active, hide = () => false) => {
    const rawItems = plan.frames[index].items;
    const visibleNodes = new Set(nodes(stages[index].workspaceForest).map(node => node.id));
    const revealed = (item, itemIndex) => !hide(item, itemIndex) && isPlanItemRevealed(item, index, played, active);
    const items = projectVisibleAnchorSetOrganization(rawItems, (item, itemIndex) => revealed(item, itemIndex)
      && planItemDependencyNodeIds(item).every(id => visibleNodes.has(id)));
    assert.equal(items.length, rawItems.length, 'native plaque and mark indices cannot shift');
    rawItems.forEach((item, itemIndex) => {
      if (item.kind !== 'anchor-set' || !revealed(item, itemIndex)) assert.equal(items[itemIndex], item,
        'unrelated and hidden allocation records remain in their exact original slots');
    });
    const revealedIndices = new Set(items.flatMap((item, itemIndex) => revealed(item, itemIndex) ? [itemIndex] : []));
    const ids = [...visibleNodes];
    const displayedPlan = { ...plan, frames: plan.frames.map((frame, i) => i === index ? { ...frame, items } : frame) };
    const bound = bindRelationPlanFrame(displayedPlan, index,
      id => visibleNodes.has(id) ? { x: ids.indexOf(id) * 140, y: 0 } : null,
      { isItemRevealed: itemIndex => revealedIndices.has(itemIndex), separateFallbackMoments: true });
    const visible = bound.primitives.filter(primitive => {
      if (!revealedIndices.has(primitive.itemIndex)) return false;
      const item = items[primitive.itemIndex];
      if (item.kind === 'fallback' && primitive.type === 'fallback-mark') return visibleNodes.has(primitive.nodeId);
      if (item.kind === 'fallback' && primitive.type === 'segment') return primitive.witnessNodeIds.every(id => visibleNodes.has(id));
      return planItemDependencyNodeIds(item).every(id => visibleNodes.has(id));
    });
    return { items, bound, visible };
  };

  for (const example of examples) test(`${example.id}: native full-frame allocation preserves supported badges after neutral paint disappears`, () => {
    const stage = structuredClone(example.stage);
    // A later plaque must reserve its original slot before its relation plays.
    stage.relations.push({ relation: 'PFRealization', anchors: { stem: 'sub' }, values: { number: 'singular' } });
    const stages = [stage, { ...stage, relations: [] }];
    const plan = compileRelationRenderPlan(stages), original = structuredClone(plan);
    const belongs = (items, primitive) => items[primitive.itemIndex].relationRef.stageIndex === 0
      && items[primitive.itemIndex].relationRef.relationIndex === example.relationIndex;
    for (let read = 0; read < 2; read++) {
      const before = nativeBind(plan, stages, 0, new Set(), null);
      assert(!before.visible.some(primitive => belongs(before.items, primitive)));
      const moment = nativeBind(plan, stages, 0, new Set([example.relationIndex]), example.relationIndex);
      const momentRails = moment.visible.filter(primitive => primitive.type === 'anchor-set-rail' && belongs(moment.items, primitive));
      assert.equal(momentRails.length, 2, 'raw mixed owners compose to exactly one visible rail for each authored role');
      assert(momentRails.every(rail => rail.anchors.length === 5));
      if (Math.max(momentRails[0].x1, momentRails[1].x1) < Math.min(momentRails[0].x2, momentRails[1].x2)) {
        assert.notEqual(momentRails[0].lane, momentRails[1].lane, 'overlapping roles require distinct lanes');
      }
      assert(!moment.visible.some(primitive => primitive.type === 'anchor-set-badge' && belongs(moment.items, primitive)),
        'the owning moment reuses its exact neutral context numerals without duplicating them');
      for (const index of [0, 1]) {
        const after = nativeBind(plan, stages, index, index ? new Set() : new Set([example.relationIndex]), null);
        const own = after.visible.filter(primitive => belongs(after.items, primitive));
        const badges = own.filter(primitive => primitive.type === 'anchor-set-badge');
        assert.deepEqual(badges.map(badge => badge.numeral), [1, 2, 5, 1, 2, 5]);
        const rails = own.filter(primitive => primitive.type === 'anchor-set-rail');
        assert.equal(rails.length, 2);
        assert(rails.every(rail => rail.anchors.every(anchor => badges.includes(anchor))),
          'every join terminates at its actual visible supported badge, never a hidden fallback position');
        assert(!own.some(primitive => primitive.type === 'fallback-mark'));
        if (!index) assert(after.bound.primitives.some(primitive => primitive.type === 'fallback-mark'),
          'hidden fallback geometry still exists for allocation; this test exercises native paint filtering');
        const fitted = fitFallbackGeometry(after.bound, { fittedMarkerScale: 1, fittedAnchorScale: 1,
          markerScale: 1, separateFallbackMoments: true });
        for (const rail of rails) {
          const fittedRail = fitted.get(rail);
          assert(fittedRail);
          assert.deepEqual(fittedRail.anchors.map(anchor => [anchor.nodeId, anchor.x, anchor.y]),
            rail.anchors.map(anchor => [anchor.nodeId, anchor.x, anchor.y]));
          assert(fittedRail.anchors.every(anchor => anchor.type === 'anchor-set-badge'));
        }
      }
      assert.deepEqual(plan, original, 'seeking and rebinding do not mutate the prepared plan or allocation');
    }
  });

  test('native organization projection keeps an independent visible owner when its companion is hidden', () => {
    const members = ['a', 'b', 'c', 'd', 'e'];
    const stage = { statement: 'Test', stageRecord: 'Test', workspaceForest: [...members, 'note'].map(id => ({ id, label: 'XP' })),
      relations: [{ relation: 'OpenChorus', anchors: { members, occurrences: members, annotation: 'note' } }] };
    const plan = compileRelationRenderPlan([stage]), original = structuredClone(plan);
    const hide = item => item.kind === 'anchor-set' && item.tier2FacetId === 'organization.large-anchor-set';
    const after = nativeBind(plan, [stage], 0, new Set([0]), null, hide);
    const badges = after.visible.filter(primitive => primitive.type === 'anchor-set-badge');
    assert.deepEqual(badges.map(badge => badge.numeral), [1, 2, 3, 4, 5]);
    const rails = after.visible.filter(primitive => primitive.type === 'anchor-set-rail');
    assert.equal(rails.length, 1);
    assert(rails[0].anchors.every(anchor => badges.includes(anchor)));
    assert.deepEqual(after.items[rails[0].itemIndex].set.roles.map(role => role.role), ['occurrences']);
    assert(after.bound.primitives.some(primitive => hide(after.items[primitive.itemIndex])),
      'the hidden companion still reserves geometry and keeps its original allocation index');
    assert.deepEqual(plan, original);
  });

  test('organization pieces of one relation merge when it is not first in its stage', () => {
    const members = ['a', 'b', 'c', 'd', 'e'];
    const chorus = { relation: 'OpenChorus', anchors: { members, occurrences: members, annotation: 'note' } };
    const roleSets = relations => {
      const stage = { statement: 'Test', stageRecord: 'Test', workspaceForest: [...members, 'note'].map(id => ({ id, label: 'XP' })), relations };
      const items = projectVisibleAnchorSetOrganization(compileRelationRenderPlan([stage]).frames[0].items, () => true);
      return items.filter(item => item.kind === 'anchor-set').map(item => item.set.roles.map(role => role.role).sort());
    };
    const alone = roleSets([chorus]);
    assert.deepEqual(alone[0], ['members', 'occurrences'], 'both pieces share one rail set');
    assert.deepEqual(roleSets([{ relation: 'Note', anchors: { target: 'note' } }, chorus]), alone);
  });
});
