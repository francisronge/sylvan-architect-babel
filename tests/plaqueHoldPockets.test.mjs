import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import {
  layoutVisualFrames,
  markMotionFindings,
  prepareVisualRecord,
  VIEWPORTS,
  auditVisualRecord
} from './helpers/visualFrames.mjs';
import { fixtureRecord } from './helpers/replayInvariantCorpus.mjs';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import {
  blocksCarriedPocket,
  casePlaqueSpace,
  collectionPlaqueSpace,
  plaqueTreeObstacles,
  prepareCasePlaqueSpace,
  prepareCollectionPlaqueSpace,
  prepareConnectorScene,
  preparePlaqueGeometryIds,
  projectPlaqueContent
} from '../replay/relations/plaquePlacement.ts';
import { ownOccupant } from '../replay/relations/pocketHold.ts';
import { plaqueNearbyReach } from './helpers/visualRules.mjs';
import { releasablePhase } from '../replay/stageCamera.ts';
import * as d3 from 'd3';
import { prepareLifetimePlaqueSpaces } from '../replay/relations/plaqueLifetimeSpace.ts';
import {
  prepareImmutableObstacleTranslations,
  preparePlaqueColumnIntervals,
  translateObstacle
} from '../replay/relations/plaqueObstacleIndex.ts';

/* Saved analyses where main's Replay schedule and its offline audit disagreed about
 * what blocks a plaque's pocket (replay/relations/pocketHold.ts). Each names the
 * desktop transition main got wrong, the plaque, and whether the plaque keeps its
 * pocket there. */

const recordOf = index => fixtureRecord(`replay-regressions/plaque-hold-pockets.json#/cases/${index}`);
const offset = plaque => [plaque.rect.x - plaque.anchor.x, plaque.rect.y - plaque.anchor.y];

for (const [index, from, subject, keeps, why, through = from + 1] of [
  [0, 23, 'plaque(0:1 directed-path case-assignment)@relativeVerb', true, 'its claim keeps one identity across the transfer of its Case bearer'],
  [1, 24, 'plaque(0:1 directed-path case-assignment)@rV', false, 'the predication route its stage draws later through its pocket moves it as the stage begins', 41],
  [1, 40, 'plaque(0:1 directed-path case-assignment)@rV', true, 'so that route\'s moment does not move it'],
  [2, 31, 'plaque(5:1 directed-path case-assignment)@tense', true, 'a label its arrow already passed does not move it'],
  [3, 26, 'plaque(1:0 theta Agent/Theme)@verb', true, 'a collector row not yet shown does not move it'],
  [4, 15, 'plaque(2:1 directed-path case-assignment)@lightVerbBase', true, 'a plaque its own arrow joins to syntax does not return within reach'],
  [4, 15, 'plaque(2:0 theta Agent)@lightVerbBase', true, 'the grid beside that plaque keeps its pocket once the plaque keeps its own']
]) {
  // The audit sees why a plaque leaves early in the frames of its stage up to `through`.
  test(`plaque hold ${index}, frame ${from} to ${from + 1}: ${why}`, () => {
    const steps = Array.from({ length: through - from + 1 }, (_, offset) => from + offset);
    const frames = layoutVisualFrames(prepareVisualRecord(recordOf(index)), [VIEWPORTS[0]], { steps });
    assert.deepEqual(markMotionFindings(frames).map(found => `${found.frame} ${found.subject} ${found.measure}`), []);
    const [before, after] = frames.slice(0, 2).map(frame => frame.plaques.find(plaque => plaque.id === subject));
    assert(before && after, `${subject} shows at both frames`);
    if (keeps) assert.deepEqual(offset(after), offset(before));
    else assert.notDeepEqual(offset(after), offset(before));
  });
}

// A Case plaque keeps one pocket only while its arrow leaves one source. In the
// do-support stage the bare I⁰ waits while do and the past I⁰ are built beneath it,
// then its merge sends the arrow from do. One pocket clear of both arrows and of the
// waiting daughters lay far right of the tree (5.8 times the nearby reach).
test('a Case plaque takes a new pocket where the head it leaves becomes a head complex', async () => {
  const { plaqueNearbyReach } = await import('./helpers/visualRules.mjs');
  const record = fixtureRecord('replay-regressions/head-rewritten-in-place.json#');
  const subject = 'plaque(1:2 directed-path case-assignment)@iFinite';
  const frames = layoutVisualFrames(prepareVisualRecord(record), [VIEWPORTS[0]]).filter(frame => frame.frame >= 22 && frame.frame <= 31);
  assert.deepEqual(markMotionFindings(frames).map(found => `${found.frame} ${found.subject} ${found.measure}`), []);
  const shown = frames.map(frame => ({ frame: frame.frame, plaque: frame.plaques.find(plaque => plaque.id === subject) }));
  assert(shown.every(({ plaque }) => plaque), `${subject} shows from its moment on`);
  const pockets = [...new Set(shown.map(({ plaque }) => JSON.stringify(offset(plaque))))];
  assert.equal(pockets.length, 2, 'one pocket while the arrow leaves I⁰, one while it leaves do');
  assert.deepEqual(shown.filter(({ plaque }) => JSON.stringify(offset(plaque)) === pockets[0]).map(({ frame }) => frame), [22, 23, 24, 25, 26, 27]);
  for (const { frame, plaque } of shown) {
    const size = plaque.size ?? plaque.rect;
    const distance = Math.hypot(plaque.rect.x + size.width / 2 - plaque.anchor.x, plaque.rect.y + size.height / 2 - plaque.anchor.y);
    assert(distance <= 2 * plaqueNearbyReach(size), `frame ${frame}: ${Math.round(distance)} units from its anchor`);
  }
});

/* A plaque keeps one pocket for its lifetime, clear of every mark painted in that
 * lifetime; a mark its stage first paints after the lifetime ends is no obstacle while
 * the anchor moves first. In this saved Claude analysis the theta grid of lv2 has a
 * lifetime from step 25 to step 34, but lv2 stands still to the end of stage 5 (step
 * 39), so the Replay step hold keeps the grid's pocket until the stage's tense link
 * T2–v_prom appears at step 38. The pocket must stay clear of that link too: a nearer
 * pocket for steps 25–34 that the link takes made the grid jump 529 units beside lv2
 * at frame 38. */

const record = JSON.parse(readFileSync(new URL('./data/laterMarkPocketRecord.json', import.meta.url), 'utf8'));
const frames = layoutVisualFrames(prepareVisualRecord(record), [VIEWPORTS[0]], { steps: Array.from({ length: 11 }, (_, i) => 29 + i) });
const grid = frame => frame.plaques.find(plaque => plaque.grid && plaque.anchorNodeId === 'lv2');

test('control: the pocket stays clear of every mark painted while the plaque holds it', () => {
  // Frames 35–39 hold the grid's next pocket; frame 38 paints the tense link's stem.
  assert(frames.some(frame => frame.frame === 38 && frame.reserves.some(box => box.extendsDownward)), 'frame 38 paints the link stem');
  for (const frame of frames) {
    const plaque = grid(frame), pocket = plaque && { ...plaque.rect, ...plaque.size };
    if (!plaque) continue;
    const blockers = frame.reserves.filter(box => !ownOccupant(plaque.key ?? plaque.id, box) && blocksCarriedPocket(pocket, box));
    assert.deepEqual(blockers, [], `frame ${frame.frame}`);
  }
});

/** Pairs of adjacent frames in one stage where `plaque` keeps its anchor within a unit
 * but changes its offset from it by more than four units. */
const offsetJumps = (list, plaqueOf) => list.slice(1).flatMap((frame, index) => {
  const before = list[index], a = plaqueOf(before), b = plaqueOf(frame);
  if (!a || !b || before.stage !== frame.stage || Math.hypot(b.anchor.x - a.anchor.x, b.anchor.y - a.anchor.y) > 1) return [];
  const shift = Math.hypot(b.rect.x - b.anchor.x - a.rect.x + a.anchor.x, b.rect.y - b.anchor.y - a.rect.y + a.anchor.y);
  return shift > 4 ? [`${before.frame}>${frame.frame}: ${Math.round(shift)} units`] : [];
});

test('a plaque beside a still anchor keeps one offset through the rest of its stage', () => {
  // After the participant movement at frame 35, lv2 stays still to the end of stage 5
  // (frame 39); the grid keeps one offset there, also when the tense link appears at 38.
  const stage = frames.filter(frame => frame.frame >= 35 && frame.stage === 5);
  assert.equal(stage.length, 5);
  for (const frame of stage) assert.deepEqual([frame.painted.get('lv2').x, frame.painted.get('lv2').y],
    [stage[0].painted.get('lv2').x, stage[0].painted.get('lv2').y], `lv2 stays still at frame ${frame.frame}`);
  assert.deepEqual(offsetJumps(stage, grid), []);
});

/* A plaque that shows its owner only by proximity stays within its nearby reach.
 * Where no nearby pocket stays clear for its whole lifetime, its pocket lasts until
 * the first phase that blocks every nearby one, instead of a remote pocket clear of
 * everything the lifetime will ever show. Its moves still follow the pocket-hold
 * contract: none while its anchor holds and nothing new needs its pocket.
 *
 * Before this, the diverse-recovery analysis left the Theme grid on the base verb
 * 35% beyond its reach for 21 frames at 1440×900, and its tense plaque 18% beyond.
 * In saved Claude Opus 5.5 runs the same lifetime pocket held a complement-form
 * plaque about four rows above its anchor, at 2.24 times its reach, for 51 frames.
 * The other analyses guard plaques whose anchors move or whose landings are
 * reclaimed, which take a pocket per anchor position. */

const DESKTOP = VIEWPORTS.filter(viewport => viewport.name === 'desktop');

for (const id of ['replay-regressions/workspace-arabic-continuity.json#/cases/5', 'showcase/movement.json#/cases/1',
  'replay-regressions/diverse-recovery.json#/examples/7/analysis', 'replay-regressions/landing-claimed-again.json#'])
  test(`proximity plaques stay within nearby reach, and move only where the pocket-hold contract allows (${id})`, () => {
    const { findings } = auditVisualRecord(id, fixtureRecord(id), { viewports: DESKTOP, canopy: false });
    const places = rule => findings.filter(finding => finding.rule === rule).map(finding => `${finding.frame} ${finding.subject} ${finding.measure}`);
    assert.deepEqual(places('mark-distance'), []);
    assert.deepEqual(places('mark-motion'), []);
  });

/* Plaques joined to syntax by their own Case arrow choose after proximity plaques
 * and are exempt from the mark-distance audit, so a proximity plaque's nearer pocket
 * could push one far away unseen. A proximity plaque leaving its lifetime pocket
 * reserves the pockets joined plaques hold in that phase. Without that reservation,
 * the Case plaque of claims 0:1 and 1:1 on vTrace went from 0.52 to 2.09 times its
 * nearby reach at 1440×900. */
test('a proximity plaque coming nearer leaves a joined Case plaque its pocket (case-collection-growth)', () => {
  const id = 'visual-relations/case-collection-growth.json#';
  const plaques = layoutVisualFrames(prepareVisualRecord(fixtureRecord(id)), DESKTOP).flatMap(frame => frame.plaques
    .filter(plaque => plaque.joined && plaque.anchor && plaque.id === 'plaque(0:1/1:1 directed-path case-assignment)@vTrace')
    .map(plaque => ({ frame: frame.frame, plaque })));
  assert(plaques.length > 5, 'the plaque is shown');
  const far = plaques.flatMap(({ frame, plaque }) => {
    const size = plaque.size ?? plaque.rect;
    const ratio = Math.hypot(plaque.rect.x + size.width / 2 - plaque.anchor.x, plaque.rect.y + size.height / 2 - plaque.anchor.y)
      / plaqueNearbyReach(size);
    return ratio > 1 ? [`frame ${frame}: ${ratio.toFixed(2)}`] : [];
  });
  assert.deepEqual(far, []);
});

describe('Reserving space for later marks', () => {
  /* A plaque does not keep a pocket that syntax its stage lays out in advance will
   * take while the plaque is still shown beside a still anchor (pocketHold.ts,
   * foreseenPocketBlocker). Francis, 27 October 2026, on a θ-grid left above a noun
   * whose N′ was projected there next: "plaque fucking teleports because IT IS PUT IN
   * THE WORST POSITION POSSIBLE, LITERALLY ABOVE SOMETHING THAT IS ABOUT TO BE
   * PROJECTED". Main kept this θ-grid's stage-7 pocket into stage 8 and moved it at
   * frame 48, the construction step that paints syntax there. */

  const record = fixtureRecord('replay-regressions/review-workspace-boundaries.json#/cases/0');
  const subject = 'plaque(5:1 theta theme)@mV';
  const offset = plaque => [Math.round(plaque.rect.x - plaque.anchor.x), Math.round(plaque.rect.y - plaque.anchor.y)];

  // Since its stage's Agree claims draw Case on their paths (Francis, 30 Oct 2026), a
  // pocket 173 units away opens at frame 48 and the early pocket would cost 501, so the
  // trade of PR #285 keeps the grid until frame 48, where new syntax (bookBase) takes its
  // pocket, and it moves once. Approval: { by: 'Francis', on: '2026-10-30', note: '1. Yes.
  // (accepting the Case-on-Agree layouts: n4-13 Location grid 1.17× reach;
  // review-workspace-boundaries theme grid moves at step 55)' }, in the lead session.
  test('a θ-grid keeps its pocket in stage 8 until new syntax takes it at frame 48, then holds one pocket', () => {
    const frames = layoutVisualFrames(prepareVisualRecord(record), [VIEWPORTS[0]], { steps: [45, 46, 47, 48, 49] });
    const pockets = frames.map(frame => ({ frame: frame.frame, stage: frame.stage,
      offset: offset(frame.plaques.find(plaque => plaque.id === subject)) }));
    assert.deepEqual(pockets.map(({ stage }) => stage), [7, 8, 8, 8, 8]);
    assert.deepEqual(pockets.map(({ offset }) => offset), [[66, -15], [66, -15], [66, -15], [174, 120], [174, 120]],
      JSON.stringify(pockets));
    // The move at frame 48 is owned: that frame paints the bookBase label in the earlier pocket.
    const [, , before, at] = frames, prior = before.plaques.find(plaque => plaque.id === subject);
    const box = prior.rect, overlaps = b => b.x < box.x + box.width && box.x < b.x + b.width && b.y < box.y + box.height && box.y < b.y + b.height;
    assert(at.texts.some(text => text.id === 'bookBase:category' && text.boxes.some(overlaps)));
    assert(!before.texts.some(text => text.id === 'bookBase:category' && text.boxes.some(overlaps)));
    assert.deepEqual(markMotionFindings(frames).map(found => `${found.frame} ${found.subject} ${found.measure}`), []);
  });

  // Francis, 27 October 2026, asked whether plaques that would jump take the farther
  // stretch-clear pocket: "Yes". That trades a jump for a farther pocket, so a plaque that
  // leaves its pocket where its stage begins keeps the one it takes through that stage
  // beside its still anchor. PR #285 review, 29 October 2026: the unfixed schedule moved
  // these early and then moved them again, the θ-grid of reviewed-construction returning
  // within reach at frame 14, the one of ordinary-receiving giving way at frame 33 to the
  // 2:2 feature plaque that arrives there.
  for (const [id, subject, steps] of [
    ['replay-regressions/reviewed-construction.json#/cases/2', 'plaque(0:0 theta agent)@vRestored', [11, 16]],
    ['replay-regressions/ordinary-receiving-width-control.json#', 'plaque(0:0/0:1/1:2 theta theme)@p_v', [27, 36]]
  ]) test(`a plaque that leaves its pocket where its stage begins does not move again in that stage: ${id}`, () => {
    const visual = prepareVisualRecord(fixtureRecord(id));
    const frames = layoutVisualFrames(visual, [VIEWPORTS[0]], { steps: Array.from({ length: steps[1] - steps[0] + 1 }, (_, at) => steps[0] + at) });
    const [last, ...stage] = frames.map(frame => ({ frame: frame.frame, stage: frame.stage, anchor: frame.plaques.find(plaque => plaque.id === subject)?.anchor,
      offset: JSON.stringify(offset(frame.plaques.find(plaque => plaque.id === subject))) }));
    assert(stage.every(entry => entry.stage === stage[0].stage) && last.stage < stage[0].stage, 'the frames after the first are one stage');
    assert(stage.every(entry => Math.hypot(entry.anchor.x - stage[0].anchor.x, entry.anchor.y - stage[0].anchor.y) <= 1), 'its anchor stays still');
    if (stage[0].offset !== last.offset) assert.equal(new Set(stage.map(entry => entry.offset)).size, 1,
      `it keeps the pocket it took: ${stage.map(entry => `${entry.frame} ${entry.offset}`).join(', ')}`);
    assert.deepEqual(markMotionFindings(frames).map(found => `${found.frame} ${found.subject} ${found.measure}`), []);
  });

  // PR #285 review, 29 October 2026: at 9ef8615 this θ-grid took a farther pocket where
  // stage 1 began (frame 12), held it through stage 2 and moved again where stage 3 began
  // (frame 21), where main moves it once (frame 14). A plaque keeps an early pocket until
  // its anchor moves (here at frame 34) or it leaves, across stage boundaries, and takes
  // one only where that costs no more moves beside its still anchor than main, nor more
  // than a twentieth farther in all; otherwise it does what main does.
  test('a plaque that takes a pocket early moves no more often beside its still anchor than without it', () => {
    const id = 'replay-regressions/reviewed-construction.json#/cases/2', subject = 'plaque(0:0 theta agent)@vRestored';
    const visual = prepareVisualRecord(fixtureRecord(id));
    for (const viewport of [VIEWPORTS[0], VIEWPORTS.find(entry => entry.name === 'mobile')]) {
      const frames = layoutVisualFrames(visual, [viewport], { steps: Array.from({ length: 25 }, (_, at) => 9 + at) });
      const offsets = frames.map(frame => `${frame.frame} ${offset(frame.plaques.find(plaque => plaque.id === subject))}`);
      const pockets = offsets.map(entry => entry.split(' ')[1]).filter((pocket, at, all) => at === 0 || pocket !== all[at - 1]);
      assert(pockets.length <= 2, `${viewport.name}: one move from frame 9 to 33: ${offsets.join(', ')}`);
    }
  });

  // A step's hold reads the later steps of its stage, so the schedule enters none of a
  // stage's steps while a phase of it can still change: one not yet allocated, or one a
  // remote run still open may move nearer (bringNear). Phases here belong to stages
  // 0, 1, 1, 1 and 2.
  test('the plaque schedule enters no phase of a stage that an open remote run may still change', () => {
    const stages = [0, 1, 1, 1, 2];
    assert.equal(releasablePhase(stages, 2, []), 0, 'stage 1 is not yet allocated');
    assert.equal(releasablePhase(stages, 3, []), 3, 'stage 1 is allocated');
    // The unfixed schedule released phase 1 here, before the run from phase 2 closed.
    assert.equal(releasablePhase(stages, 3, [2]), 0, 'a remote run from the middle of stage 1 is open');
    assert.equal(releasablePhase(stages, 3, [1]), 0, 'a remote run from the start of stage 1 is open');
    assert.equal(releasablePhase(stages, 4, [4]), 3, 'a remote run of stage 2 holds back only stage 2');
  });

  // Coordinator's decision on PR #285, 29 October 2026: a plaque that does not take a
  // pocket early does exactly what main does and is judged by main's mark-motion rule
  // and excuses. These two plaques have no early pocket that is the trade (one would
  // travel 613 then 824 units, the other 694 for main's 60), so each moves once beside
  // its still anchor as on main, for syntax its stage paints in its pocket, which main's
  // rule excuses.
  for (const [id, subject, steps, at, shift] of [
    ['replay-regressions/reviewed-construction.json#/cases/2', 'plaque(0:0 theta agent)@vRestored', [11, 16], 14, 267],
    ['showcase/movement.json#/cases/2', 'plaque(0:2 theta agent/theme)@rec', [76, 81], 79, 60]
  ]) test(`a plaque without an early pocket moves and is judged as on main: ${id}`, () => {
    const visual = prepareVisualRecord(fixtureRecord(id));
    const frames = layoutVisualFrames(visual, [VIEWPORTS[0]], { steps: Array.from({ length: steps[1] - steps[0] + 1 }, (_, n) => steps[0] + n) });
    const moves = frames.slice(1).flatMap((frame, n) => {
      const [a, b] = [frames[n], frame].map(entry => offset(entry.plaques.find(plaque => plaque.id === subject)));
      const moved = Math.hypot(b[0] - a[0], b[1] - a[1]);
      return moved > 4 ? [[frame.frame, Math.round(moved)]] : [];
    });
    assert.deepEqual(moves, [[at, shift]]);
    assert.deepEqual(markMotionFindings(frames).map(found => `${found.frame} ${found.subject} ${found.measure}`), []);
  });
});

// One clause with two Case sources and a later word; every scene reuses these ids.
const tree = (shift = 0) => {
  const root = d3.tree().nodeSize([420, 260])(d3.hierarchy({ id: 'root', label: 'TP', children: [
    { id: 'subject', label: 'DP', word: 'Mia' },
    { id: 'tbar', label: "T'", children: [
      { id: 'head', label: 'T', word: 'will' },
      { id: 'vp', label: 'VP', children: [{ id: 'verb', label: 'V', word: 'leave' }, { id: 'object', label: 'DP', word: 'home' }] }
    ] }
  ] }));
  root.each(node => { node.x += shift; });
  return root;
};
const curveBox = (x, y) => ({ x, y, width: 40, height: 30, curvePadding: 6,
  curve: { source: { x, y }, control1: { x: x + 10, y: y + 30 }, control2: { x: x + 30, y }, target: { x: x + 40, y: y + 30 } } });
const rows = [{ sourceNodeId: 'subject', y: 40, ownerKeys: ['0:1'] }, { sourceNodeId: 'object', y: 80, ownerKeys: ['0:2'] }];
const boxes = () => {
  const queries = [];
  for (const x of [-900, -520, -260, -40, 180, 430, 760]) for (const y of [-260, -60, 120, 330, 610]) {
    queries.push({ x, y, width: 220, height: 140 });
    for (const edge of [undefined, 'side', 'top', 'bottom'])
      queries.push({ x, y, width: 220, height: 140, drawnWidth: 180, drawnHeight: 120, collectionRows: rows.map(row => ({ ...row, edge, portX: 50 })) });
    queries.push({ x, y, width: 220, height: 140, caseRowY: 60, collectionRows: rows });
    for (const row of rows) queries.push({ x, y, width: 220, height: 140, collectionRows: [{ ...row, edge: 'side' }] });
  }
  return queries;
};

test('a shared connector scene answers every query as its combined obstacle list does', () => {
  const nodes = tree().descendants().filter(node => node.data.id !== 'verb');
  const fixed = [...plaqueTreeObstacles(nodes), ...Array.from({ length: 60 }, (_, i) => ({
    x: (i * 137 % 1500) - 750, y: (i * 89 % 900) - 300, width: 30 + i % 50, height: 20 + i % 40,
    blocksConnectors: i % 3 !== 0, ...(i % 7 === 0 ? { connectorAttachment: `ink-${i}`, connectorInk: { x: (i * 41 % 900) - 450, y: (i * 23 % 500), width: 18, height: 32 } } : {})
  }))];
  // Added plaques stand in the approaches to both collection sources and the Case word.
  const plaques = [{ x: -400, y: 100, width: 380, height: 60 }, { x: 450, y: 600, width: 360, height: 60 },
    { x: -150, y: 640, width: 300, height: 40 }, { x: 120, y: 470, width: 60, height: 200 }].map(box => ({ ...box, blocksConnectors: true }));
  const anchor = nodes.find(node => node.data.id === 'head');
  for (const added of [[], plaques, [...plaques, curveBox(0, 200), { x: 10, y: 10, width: 5, height: 5 }],
    // A label the plaques add, and an exceptional rectangle, need one combined list.
    [...plaques, { x: 900, y: 900, width: 40, height: 40, connectorAttachment: 'object:category' }],
    [...plaques, { x: NaN, y: 100, width: 50, height: 50, blocksConnectors: true }]]) {
    const scene = prepareConnectorScene(nodes, fixed), combined = [...fixed, ...added];
    const shared = collectionPlaqueSpace(scene, added), reference = prepareCollectionPlaqueSpace(nodes, combined);
    const caseShared = casePlaqueSpace(scene, anchor, added), caseReference = prepareCasePlaqueSpace(anchor, combined);
    let accepted = 0, rejected = 0, addedRoutes = 0, addedArrows = 0;
    const unblocked = prepareCollectionPlaqueSpace(nodes, fixed), caseUnblocked = prepareCasePlaqueSpace(anchor, fixed);
    for (const box of boxes()) {
      const clears = reference.clears(box);
      clears ? accepted++ : rejected++;
      if (clears !== unblocked.clears(box)) addedRoutes++;
      if (caseReference(box) !== caseUnblocked(box)) addedArrows++;
      assert.equal(shared.clears(box), clears);
      assert.equal(caseShared(box), caseReference(box));
      assert.deepEqual(shared.candidateXs(box), reference.candidateXs(box));
      assert.deepEqual(shared.candidateYs(box), reference.candidateYs(box));
      assert.deepEqual(shared.attach(box), reference.attach(box));
      assert.deepEqual(shared.attach(box, true, false), reference.attach(box, true, false));
      assert.deepEqual(shared.withClearPorts(box), reference.withClearPorts(box));
      assert.deepEqual(shared.routeRects(box), reference.routeRects(box));
    }
    assert(accepted && rejected, 'exercise accepted and rejected routes');
    assert(!added.length || addedRoutes && addedArrows, 'added plaques decide some collection routes and Case arrows');
  }
  // A second allocation reuses the same scene without seeing the first one's plaques.
  const scene = prepareConnectorScene(nodes, fixed);
  collectionPlaqueSpace(scene, plaques).clears(boxes()[1]);
  for (const box of boxes()) assert.equal(collectionPlaqueSpace(scene).clears(box), prepareCollectionPlaqueSpace(nodes, fixed).clears(box));
});

const firstOfEachGeometry = boxes => boxes.filter((box, index) => boxes.findIndex(other => isDeepStrictEqual(geometryOf(box), geometryOf(other))) === index);
const geometryOf = box => [box.x, box.y, box.width, box.height].map(value => value === 0 ? 0 : value)
  .concat(Boolean(box.extendsDownward), box.curve ? [box.curve, box.curvePadding] : []);

/** The lifetime space as each scene answered separately before scenes shared work. */
function referenceSpace(scenes) {
  const translate = prepareImmutableObstacleTranslations();
  const spaces = scenes.map(scene => {
    const obstacles = [...scene.obstacles, ...scene.added];
    return { ...scene, collection: prepareCollectionPlaqueSpace(scene.nodes, obstacles), caseClears: prepareCasePlaqueSpace(scene.anchor, obstacles) };
  });
  return {
    obstacles: firstOfEachGeometry(scenes.flatMap(scene => [...translate(scene.obstacles, scene.dx, scene.dy),
      ...scene.added.map(box => translateObstacle(box, scene.dx, scene.dy))])),
    connectorCandidateXs: box => spaces.flatMap(scene => scene.collection.candidateXs({ ...box, x: box.x - scene.dx, y: box.y - scene.dy }).map(x => x + scene.dx)),
    connectorCandidateYs: box => spaces.flatMap(scene => scene.collection.candidateYs({ ...box, x: box.x - scene.dx, y: box.y - scene.dy }).map(y => y + scene.dy)),
    acceptsConnector: box => (box.caseRowY === undefined && !box.collectionRows?.length) || spaces.every(scene => {
      const projected = projectPlaqueContent({ ...box, x: box.x - scene.dx, y: box.y - scene.dy }, scene.request);
      projected.collectionRows = projected.collectionRows?.filter(row => scene.rowVisible(row.ownerKeys));
      return (box.caseRowY === undefined || !scene.caseVisible || scene.caseClears(projected))
        && (!projected.collectionRows?.length || scene.collection.clears(projected));
    })
  };
}

test('a lifetime space shares equal scenes without changing obstacles, hints or connector decisions', () => {
  // Microsteps reveal syntax in place; a later stage carries the clause sideways
  // and one scene moves only the anchor's subtree.
  const full = tree(), shifted = tree(310.25), moved = tree(), lifted = tree();
  moved.each(node => { if (['tbar', 'head', 'vp', 'verb', 'object'].includes(node.data.id)) node.y += 57.5; });
  // Only the anchor rises: its sources and their ink stay where they were.
  lifted.each(node => { if (node.data.id === 'head') node.y -= 37; });
  const reveal = (root, hidden) => root.descendants().filter(node => !hidden.includes(node.data.id));
  const sceneNodes = [reveal(full, ['vp', 'verb', 'object']), reveal(full, ['verb', 'object']), reveal(full, ['verb']), reveal(full, []),
    reveal(shifted, []), reveal(shifted, ['object']), reveal(moved, []), reveal(lifted, [])];
  const request = { index: 0, ids: ['head'], width: 220, height: 140, collectionRows: rows };
  const anchor = full.descendants().find(node => node.data.id === 'head');
  const played = [new Set(), new Set([1]), new Set([1, 2]), null, null, new Set([2]), null, null];
  const make = () => sceneNodes.map((nodes, index) => {
    const future = nodes.find(node => node.data.id === 'head');
    const extra = index % 2 ? [{ x: future.x - 500, y: future.y + 200, width: 180, height: 110, blocksConnectors: true }, curveBox(future.x, future.y + 400)] : [];
    return { nodes, obstacles: plaqueTreeObstacles(nodes), added: extra, anchor: future, request,
      dx: anchor.x - future.x, dy: anchor.y - future.y, caseVisible: index !== 2,
      rowVisible: owners => !played[index] || !owners || owners.some(key => played[index].has(Number(key.split(':')[1]))) };
  });
  const spaces = prepareLifetimePlaqueSpaces();
  for (const scenes of [make(), make().slice(2), make().reverse(), make()]) {
    const space = spaces(scenes), expected = referenceSpace(scenes);
    assert.deepEqual(space.obstacles, expected.obstacles);
    let accepted = 0, rejected = 0;
    for (const order of [boxes(), boxes().reverse()]) for (const box of order) {
      for (const axis of ['X', 'Y']) {
        // The search reads each distinct hint once, in first-occurrence order.
        assert.deepEqual([...new Set(space[`connectorCandidate${axis}s`](box))], [...new Set(expected[`connectorCandidate${axis}s`](box))]);
      }
      const accepts = expected.acceptsConnector(box);
      accepts ? accepted++ : rejected++;
      assert.equal(space.acceptsConnector(box), accepts);
    }
    assert(accepted && rejected, 'exercise accepted and rejected lifetime pockets');
  }
});

test('boxes share a number exactly when their geometry is equal', () => {
  const list = [{ x: 0, y: 0, width: 1, height: 1 }, { x: -0, y: 0, width: 1, height: 1 }, { x: NaN, y: 0, width: 1, height: 1 },
    { x: NaN, y: 0, width: 1, height: 1 }, { x: 0, y: 0, width: 1, height: 1, extendsDownward: true }, curveBox(0, 0), curveBox(0, 0),
    { ...curveBox(0, 0), curvePadding: 8 }, { x: 0, y: 0, width: 1, height: 1, blocksConnectors: true }];
  const id = preparePlaqueGeometryIds();
  assert.deepEqual(list.map(id), [0, 0, 1, 1, 2, 3, 3, 4, 0]);
});

test('indexed column intervals match the complete scan for every repeated query', () => {
  const obstacles = [
    ...Array.from({ length: 400 }, (_, i) => ({ x: (i * 137 % 4000) - 2000, y: (i * 71 % 900) - 450,
      width: i * 17 % 340, height: i * 23 % 150, extendsDownward: i % 29 === 0 })),
    // Wider than the cell reach, unbounded, and so far out that low and high round together.
    { x: -9000, y: 0, width: 30000, height: 10 }, { x: 0, y: 5, width: Infinity, height: 10 }, { x: NaN, y: 5, width: 10, height: 10 },
    { x: 100, y: 1e20, width: 10, height: 10 }, { x: 100, y: 1e20, width: 10, height: 1e5 }, { x: -Infinity, y: 0, width: 10, height: 10 },
    // Cells this far out cannot be counted one by one.
    { x: 1e300, y: 0, width: 10, height: 10 }, { x: 2 ** 60, y: 0, width: 300, height: 10 }
  ];
  for (const height of [0, 80.5]) for (const gap of [0, 24]) {
    const prepared = preparePlaqueColumnIntervals(obstacles, height, gap);
    const ordered = obstacles.map(box => ({ x: box.x, right: box.x + box.width + gap, low: box.y - height - gap,
      high: box.extendsDownward ? Infinity : box.y + box.height + gap })).sort((a, b) => a.low - b.low);
    for (const width of [0, 220, 40000, NaN]) for (const x of [-30000, -2100, -256, -0.5, 0, 255.75, 256, 1999, 1e6, 2 ** 60, 1e300, NaN, -Infinity]) {
      const expected = [];
      for (const interval of ordered) {
        if (!(x < interval.right && x + width + gap > interval.x)) continue;
        const last = expected.at(-1);
        if (last && interval.low < last[1]) last[1] = Math.max(last[1], interval.high);
        else expected.push([interval.low, interval.high]);
      }
      assert.deepEqual(prepared(x, width), expected, `x=${x}, width=${width}`);
    }
  }
});
