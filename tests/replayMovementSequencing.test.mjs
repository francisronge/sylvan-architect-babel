import assert from 'node:assert/strict';
import test from 'node:test';
import * as d3 from 'd3';

import { buildDerivationReplayPlan } from '../derivationReplayPlan.js';
import { prepareReplay } from '../replay/prepareReplay.ts';
import { adaptDerivationStagesForReplay } from '../replay/authoredFrames.ts';
import { applyPreFrontingSentenceInitialCasing } from '../replay/replayCasing.ts';
import { buildMovementArrowsFromLinks, buildMovementCopyTraceIndexByTerminalId } from '../replay/movementPresentation.ts';
import { buildPlaybackStepsFromDerivationFrames } from '../replay/replayCompiler.ts';
import { applyVizIds } from '../replay/displayIdentity.ts';

const clone = (value) => structuredClone(value);

test('a thematic description of an ordinary merge waits for that merge without inventing predication', () => {
  const predicate = { id: 'verb', label: 'V', word: 'read' };
  const theme = { id: 'object', label: 'DP', word: 'books' };
  const other = { id: 'other', label: 'C', silent: true };
  const relation = { relation: 'Authored combination', anchors: { predicate: 'verb', theme: 'object', result: 'vp' },
    priorAnchors: { predicate: 'verb', theme: 'object' }, values: { selection: 'a DP theme' } };
  const stage = (workspaceForest, relations = []) => ({ statement: 'Authored state', stageRecord: 'Authored account', workspaceForest, relations });
  const stages = [stage([predicate, theme, other]), stage([
    { id: 'vp', label: 'VP', children: [predicate, theme] }, other
  ], [relation])];
  const original = clone(stages);
  const prepared = prepareReplay({ derivationStages: stages, sentence: 'read books', includePlayback: true });
  const steps = prepared.playbackSteps;
  const moment = steps.findIndex(s => s.replayRelationIdentity?.stageIndex === 1);
  assert.ok(moment > 0);
  // Its prior anchors keep their content and only gain a parent, so the
  // claim describes vp's External Merge rather than performing it.
  const merge = steps.findIndex(s => s.replayVisibleNodeIds.includes('vp'));
  assert.equal(merge, moment - 1);
  assert.deepEqual([steps[merge].replayKind, steps[merge].operation, steps[merge].targetNodeId], ['micro', 'ExternalMerge', 'vp']);
  assert.deepEqual([...steps[moment].replayVisibleNodeIds].sort(), [...steps[merge].replayVisibleNodeIds].sort());
  for (const id of ['verb', 'object', 'other']) assert.ok(steps[moment].replayVisibleNodeIds.includes(id));
  assert.ok(!prepared.relationRenderPlan.frames.flatMap(f => f.items).some(item => item.familyId === 'predication.paths'));
  assert.deepEqual(stages, original);
});

test('a loose verb merged and raised in one stage waits in place, then moves at its own moment', () => {
  const verb = { id: 'V', label: 'V', word: 'waited', lineageId: 'wait' };
  const stage = (workspaceForest, relations = []) => ({ statement: 'State', stageRecord: 'Account', workspaceForest, relations });
  const built = { id: 'vbar', label: 'v', children: [
    { id: 'complex', label: 'v', children: [verb, { id: 'v0', label: 'v', silent: true }] },
    { id: 'lower', label: 'V', word: 'waited', silent: true, lineageId: 'wait' }] };
  const raising = { relation: 'Head movement', anchors: { source: 'lower', landing: 'V', host: 'v0' } };
  const play = (forest, loose = verb) => {
    const { playbackSteps: steps } = prepareReplay({ derivationStages: [stage([loose]), stage(forest, [raising])],
      sentence: 'waited', includePlayback: true });
    return { steps, shows: id => steps.map((step, i) => step.replayVisibleNodeIds.includes(id) ? i : -1).filter(i => i >= 0),
      moment: steps.findIndex(step => step.replayRelationIdentity?.stageIndex === 1) };
  };
  const { steps, shows, moment } = play([built]);
  assert.deepEqual(shows('V'), steps.map((_, i) => i), 'the verb never leaves the screen');
  assert.ok(shows('v0')[0] < moment, 'its host is selected first');
  assert.deepEqual([shows('lower')[0], shows('complex')[0]], [moment, moment]);
  assert.ok(shows('vbar')[0] > moment);
  assert.ok(steps[moment].replayRelationLinks.some(link => link.renderFamily === 'trajectory'
    && link.sourceNodeId === 'lower' && link.targetNodeId === 'V'));
  assert.ok(!steps[moment].movementDiagnostics?.length);
  // A model may name the lineage only once there are two positions to connect.
  const { lineageId, ...untagged } = verb;
  assert.deepEqual(play([built], untagged).steps.map(step => step.replayVisibleNodeIds), steps.map(step => step.replayVisibleNodeIds));
  // A third occurrence leaves the verb's first position open.
  const doubled = clone(built);
  doubled.children[1] = { id: 'vp', label: 'V', children: [doubled.children[1], { ...doubled.children[1], id: 'other' }] };
  const open = play([doubled]);
  assert.ok(open.steps[open.moment].movementDiagnostics.some(text => text.startsWith('MOVEMENT_PRIOR_POSITION_UNPROVEN')));
});

// The contract requires a moved occurrence to be shown in place by an earlier
// stage. This builds that base stage from the final tree: the landing is
// absent and the listed lower occurrences are pronounced with their words.
const baseStageBefore = (forest, { landingIds = [], pronounce = {} }, statement = 'The base structure is built.') => {
  const roots = clone(forest);
  const restore = (item) => {
    if (!item || typeof item !== 'object') return;
    if (Object.hasOwn(pronounce, item.id)) {
      delete item.silent;
      if (typeof pronounce[item.id] === 'string') item.word = pronounce[item.id];
    }
    (item.children || []).forEach(restore);
  };
  const withhold = (item) => {
    if (!item?.children) return;
    item.children = item.children.filter((child) => !landingIds.includes(child.id));
    item.children.forEach(withhold);
  };
  roots.forEach(restore);
  roots.forEach(withhold);
  return {
    statement,
    stageRecord: `${statement} The occurrence that later moves is in its base position.`,
    relations: [],
    workspaceForest: roots.filter((root) => !landingIds.includes(root.id))
  };
};

const leaf = (id, label, word, extra = {}) => ({
  id,
  label,
  word,
  children: [],
  ...extra
});

const node = (id, label, children, extra = {}) => ({
  id,
  label,
  children,
  ...extra
});

// Replay may give a pronounced leaf a stable synthetic id and keep the
// authored id in aliasIds, exactly as the compiler's own lookups resolve it.
const findNode = (root, nodeId) => {
  if (!root) return null;
  if (root.id === nodeId || (Array.isArray(root.aliasIds) && root.aliasIds.includes(nodeId))) return root;
  for (const child of root.children || []) {
    const found = findNode(child, nodeId);
    if (found) return found;
  }
  return null;
};

test('successive movement arrows keep one display index across connected occurrences', () => {
  const tree = node('cp_chain', 'CP', [
    node('dp_high', 'DP', [leaf('d_high', 'D', 'Which')]),
    node('dp_mid', 'DP', [leaf('d_mid', 'D', 'which', { silent: true })], { silent: true }),
    node('dp_base', 'DP', [leaf('d_base', 'D', 'which', { silent: true })], { silent: true })
  ]);
  const hierarchy = d3.hierarchy(tree);
  applyVizIds(hierarchy);
  hierarchy.descendants().forEach((candidate, index) => {
    candidate.x = index * 10;
    candidate.y = index * 20;
  });
  const arrows = buildMovementArrowsFromLinks(
    hierarchy.descendants(),
    [
      {
        relationIndex: '2',
        relation: 'AbarMove',
        sourceNodeId: 'dp_base',
        targetNodeId: 'dp_mid',
        witnessNodeId: 'd_base',
        renderFamily: 'trajectory',
        trajectoryKind: 'phrasal',
        stepIndex: 0
      },
      {
        relationIndex: '1',
        relation: 'AbarMove',
        sourceNodeId: 'dp_mid',
        targetNodeId: 'dp_high',
        witnessNodeId: 'd_mid',
        renderFamily: 'trajectory',
        trajectoryKind: 'phrasal',
        stepIndex: 0
      }
    ],
    new Map([
      ['dp_base', 0], ['d_base', 0], ['dp_mid', 0], ['d_mid', 0], ['dp_high', 0]
    ]),
    [{ targetNodeId: 'cp_chain', operation: 'AbarMove' }]
  );

  assert.equal(arrows.length, 2);
  assert.deepEqual(arrows.map((arrow) => arrow.index), ['1', '1']);
  const traceIndices = buildMovementCopyTraceIndexByTerminalId(arrows);
  assert.equal(traceIndices.get('d_base'), '1');
  assert.equal(
    traceIndices.get('d_mid'),
    '1',
    'an intermediate landing becomes a trace after the later movement vacates it'
  );
});

test('independent movement chains receive indices in authored rather than canvas order', () => {
  const tree = node('root', 'Root', [
    node('dp_a_high', 'DP', [leaf('d_a_high', 'D', 'A')]),
    node('dp_a_low', 'DP', [leaf('d_a_low', 'D', 't', { silent: true })], { silent: true }),
    node('dp_b_high', 'DP', [leaf('d_b_high', 'D', 'B')]),
    node('dp_b_low', 'DP', [leaf('d_b_low', 'D', 't', { silent: true })], { silent: true })
  ]);
  const hierarchy = d3.hierarchy(tree);
  applyVizIds(hierarchy);
  hierarchy.descendants().forEach((candidate) => {
    candidate.x = candidate.data.id.startsWith('dp_b') ? 200 : 20;
    candidate.y = candidate.data.id.startsWith('dp_b') ? 300 : 30;
  });
  const arrows = buildMovementArrowsFromLinks(
    hierarchy.descendants(),
    [
      {
        relation: 'AbarMove',
        sourceNodeId: 'dp_a_low',
        targetNodeId: 'dp_a_high',
        witnessNodeId: 'd_a_low',
        renderFamily: 'trajectory',
        trajectoryKind: 'phrasal',
        stepIndex: 0
      },
      {
        relation: 'AbarMove',
        sourceNodeId: 'dp_b_low',
        targetNodeId: 'dp_b_high',
        witnessNodeId: 'd_b_low',
        renderFamily: 'trajectory',
        trajectoryKind: 'phrasal',
        stepIndex: 0
      }
    ],
    new Map(hierarchy.descendants().map((candidate) => [candidate.data.id, 0])),
    [{ targetNodeId: 'root', operation: 'AbarMove' }]
  );

  assert.deepEqual(
    Object.fromEntries(arrows.map((arrow) => [arrow.sourceOccurrence?.data.id, arrow.index])),
    { dp_b_low: '2', dp_a_low: '1' }
  );
});

test('a larger remnant movement does not overwrite its nested object chain index', () => {
  const tree = node('root', 'Root', [
    node('dp_object_high', 'DP', [leaf('d_object_high', 'D', 'book', { lineageId: 'object' })], { lineageId: 'object' }),
    node('vp_high', 'VP', [leaf('v_high', 'V', 'read', { lineageId: 'verb' })], { lineageId: 'carrier' }),
    node('vp_low', 'VP', [
      node('dp_object_low', 'DP', [
        leaf('d_object_low', 'D', 'book', { silent: true })
      ], { silent: true, lineageId: 'object' }),
      leaf('v_low', 'V', 'read', { silent: true, lineageId: 'verb' })
    ], { silent: true, lineageId: 'carrier' })
  ]);
  const hierarchy = d3.hierarchy(tree);
  applyVizIds(hierarchy);
  const byId = new Map(hierarchy.descendants().map((candidate) => [candidate.data.id, candidate]));

  const indices = buildMovementCopyTraceIndexByTerminalId([
    {
      source: byId.get('d_object_low'),
      sourceOccurrence: byId.get('dp_object_low'),
      target: byId.get('dp_object_high'),
      step: 0,
      index: '1',
      trajectoryKind: 'phrasal'
    },
    {
      source: byId.get('v_low'),
      sourceOccurrence: byId.get('vp_low'),
      target: byId.get('vp_high'),
      step: 1,
      index: '2',
      trajectoryKind: 'phrasal'
    }
  ]);

  assert.equal(indices.get('d_object_low'), '1');
  assert.equal(indices.get('v_low'), '2');
});

test('a later passenger movement updates its lineage inside the lower carrier copy', () => {
  const tree = node('root', 'Root', [
    node('dp_book_high', 'DP', [leaf('d_book_high', 'D', 'book', { lineageId: 'book-d' })], { lineageId: 'book-dp' }),
    node('vp_carrier_high', 'VP', [
      leaf('v_high', 'V', 'read', { lineageId: 'verb' }),
      node('dp_book_mid', 'DP', [
        leaf('d_book_mid', 'D', 'book', { silent: true, lineageId: 'book-d' })
      ], { silent: true, lineageId: 'book-dp' })
    ], { lineageId: 'carrier' }),
    node('vp_carrier_low', 'VP', [
      leaf('v_low', 'V', 'read', { silent: true, lineageId: 'verb' }),
      node('dp_book_low', 'DP', [
        leaf('d_book_low', 'D', 'book', { silent: true, lineageId: 'book-d' })
      ], { silent: true, lineageId: 'book-dp' })
    ], { silent: true, lineageId: 'carrier' })
  ]);
  const hierarchy = d3.hierarchy(tree);
  applyVizIds(hierarchy);
  const byId = new Map(hierarchy.descendants().map((candidate) => [candidate.data.id, candidate]));

  const indices = buildMovementCopyTraceIndexByTerminalId([
    {
      source: byId.get('v_low'),
      sourceOccurrence: byId.get('vp_carrier_low'),
      target: byId.get('vp_carrier_high'),
      step: 0,
      index: '1',
      trajectoryKind: 'phrasal'
    },
    {
      source: byId.get('d_book_mid'),
      sourceOccurrence: byId.get('dp_book_mid'),
      target: byId.get('dp_book_high'),
      step: 1,
      index: '2',
      trajectoryKind: 'phrasal'
    }
  ]);

  assert.equal(indices.get('v_low'), '1');
  assert.equal(indices.get('d_book_low'), '2');
  assert.equal(indices.get('d_book_mid'), '2');
});

test('Replay keeps gap-only ParasiticGap non-trajectory beside an explicit AbarMove', () => {
  const finalTree = node('cp_pg_gated', 'CP', [
    node('dp_pg_gated_high', 'DP', [
      leaf('d_pg_gated_high', 'D', 'Which', { lineageId: 'pg-gated-d' })
    ], { lineageId: 'pg-gated-dp' }),
    node('cbar_pg_gated', "C'", [
      leaf('c_pg_gated', 'C', 'did'),
      node('vp_pg_gated', 'VP', [
        leaf('v_pg_gated', 'V', 'file'),
        node('dp_pg_gated_low', 'DP', [
          leaf('d_pg_gated_low', 'D', 't', {
            lineageId: 'pg-gated-d',
            silent: true
          })
        ], { lineageId: 'pg-gated-dp', silent: true }),
        node('pp_pg_gated', 'PP', [
          leaf('p_pg_gated', 'P', 'without'),
          node('dp_pg_gated_parasitic', 'DP', [
            leaf('d_pg_gated_parasitic', 'D', 'gap', { silent: true })
          ], { silent: true })
        ])
      ])
    ])
  ]);
  const stages = [{
    statement: 'The filler moves and separately licenses a parasitic gap.',
    stageRecord: 'AbarMove owns the movement; ParasiticGap marks only the parasitic site.',
    relations: [
      {
        relation: 'AbarMove',
        anchors: {
          lowerCopy: 'dp_pg_gated_low',
          traceWitness: 'd_pg_gated_low',
          pronouncedCopy: 'dp_pg_gated_high'
        }
      },
      {
        relation: 'ParasiticGap',
        anchors: { parasiticGap: 'dp_pg_gated_parasitic' }
      }
    ],
    workspaceForest: [finalTree]
  }];

  const steps = buildPlaybackStepsFromDerivationFrames({
    frames: adaptDerivationStagesForReplay(stages),
    sentence: 'Which did file without',
    replayPlan: buildDerivationReplayPlan({ derivationStages: stages })
  }
  );
  const parasiticFrame = steps.find((step) => (
    step.replayKind === 'relation'
    && step.replayRelationIdentity?.stageIndex === 0
    && step.replayRelationIdentity?.relationIndex === 1
  ));
  assert.ok(parasiticFrame, 'Replay must preserve the gap-only ParasiticGap relation moment');

  const links = parasiticFrame.replayRelationLinks || [];
  const parasiticLink = links.find((link) => link.authoredRelationKey === '0:1');
  assert.equal(parasiticLink?.relation, 'ParasiticGap');
  assert.equal(parasiticLink?.renderFamily, 'authored-anchor-evidence');
  assert.equal(Object.hasOwn(parasiticLink || {}, 'trajectoryKind'), false);
  assert.deepEqual(
    links
      .filter((link) => link.renderFamily === 'trajectory')
      .map((link) => link.relation),
    ['AbarMove'],
    'only the explicitly authored AbarMove may own the Replay trajectory'
  );
});

test('SidewardMovement atomically transfers the complete phrase between workspaces', () => {
  const finalForest = [
    node('vp_sideward_target', 'VP', [
      leaf('v_sideward_target', 'V', 'stood'),
      node('dp_sideward_high', 'DP', [
        leaf('d_sideward_high', 'D', 'a', { lineageId: 'sideward-d' }),
        leaf('n_sideward_high', 'N', 'tamer', { lineageId: 'sideward-n' })
      ], { lineageId: 'sideward-dp' })
    ]),
    node('vp_sideward_source', 'VP', [
      node('dp_sideward_low', 'DP', [
        leaf('d_sideward_low', 'D', 'a', { lineageId: 'sideward-d', silent: true }),
        leaf('n_sideward_low', 'N', 'tamer', { lineageId: 'sideward-n', silent: true })
      ], { lineageId: 'sideward-dp', silent: true }),
      leaf('v_sideward_source', 'V', 'stroked')
    ])
  ];
  const stages = [baseStageBefore(finalForest, {
    landingIds: ['dp_sideward_high'],
    pronounce: { dp_sideward_low: true, d_sideward_low: 'a', n_sideward_low: 'tamer' }
  }), {
    statement: 'The subject moves between workspaces.',
    stageRecord: 'The complete subject leaves one workspace and is remerged in the other.',
    relations: [{
      relation: 'SidewardMovement',
      anchors: {
        lowerCopy: 'dp_sideward_low',
        traceWitness: 'd_sideward_low',
        pronouncedCopy: 'dp_sideward_high'
      }
    }],
    workspaceForest: finalForest
  }];
  const steps = buildPlaybackStepsFromDerivationFrames({
    frames: adaptDerivationStagesForReplay(stages),
    sentence: 'A tamer stood and stroked',
    replayPlan: buildDerivationReplayPlan({ derivationStages: stages })
  }
  );
  const relationIndex = steps.findIndex((step) => step.operation === 'SidewardMovement');
  assert.ok(relationIndex > 0);
  const before = steps[relationIndex - 1];
  const movement = steps[relationIndex];
  assert.equal(before.replayVisibleNodeIds?.includes('dp_sideward_high'), false);
  assert.equal(findNode(before.replayCanvasData, 'd_sideward_low')?.word, 'a');
  assert.equal(findNode(before.replayCanvasData, 'n_sideward_low')?.word, 'tamer');
  assert.notEqual(findNode(before.replayCanvasData, 'd_sideward_low')?.silent, true);
  assert.notEqual(findNode(before.replayCanvasData, 'n_sideward_low')?.silent, true);
  assert.ok(findNode(movement.replayCanvasData, 'dp_sideward_high'));
  assert.equal(findNode(movement.replayCanvasData, 'd_sideward_low')?.silent, true);
  assert.equal(findNode(movement.replayCanvasData, 'n_sideward_low')?.silent, true);
  assert.deepEqual(movement.replayRelationIdentity, { stageIndex: 1, relationIndex: 0 });
});

test('a one-stage OperatorVariableBinding waits for complete syntax and changes no tree material', () => {
  const finalTree = node('cp_operator', 'CP', [
    node('dp_operator_high', 'DP', [
      leaf('d_operator_high', 'D', 'Who', { lineageId: 'operator-d' })
    ], { lineageId: 'operator-dp' }),
    node('cbar_operator', "C'", [
      leaf('c_operator', 'C', 'did'),
      node('tp_operator', 'TP', [
        node('vp_operator', 'VP', [
          leaf('v_operator', 'V', 'leave'),
          node('dp_operator_low', 'DP', [
            leaf('d_operator_low', 'D', 't', {
              lineageId: 'operator-d',
              silent: true
            })
          ], { lineageId: 'operator-dp', silent: true })
        ])
      ])
    ])
  ]);
  const stages = [{
    statement: 'Who binds the lower variable.',
    stageRecord: 'The complete operator-variable dependency is present.',
    relations: [{
      relation: 'OperatorVariableBinding',
      anchors: {
        operator: 'dp_operator_high',
        variable: 'dp_operator_low',
        traceWitness: 'd_operator_low',
        scopeDomain: 'tp_operator'
      }
    }],
    workspaceForest: [finalTree]
  }];

  const frames = adaptDerivationStagesForReplay(stages);
  const replayPlan = buildDerivationReplayPlan({ derivationStages: stages });
  const steps = buildPlaybackStepsFromDerivationFrames({
    frames,
    sentence: 'Who did leave',
    replayPlan
  }
  );
  const relationIndex = steps.findIndex((step) => step.replayKind === 'relation');
  assert.ok(relationIndex > 0);

  const beforeRelation = steps[relationIndex - 1];
  for (const nodeId of [
    'cp_operator',
    'dp_operator_high',
    'd_operator_high',
    'cbar_operator',
    'tp_operator',
    'dp_operator_low',
    'd_operator_low'
  ]) {
    assert.ok(findNode(beforeRelation.replayCanvasData, nodeId), `${nodeId} must exist before the semantic relation`);
    assert.ok(beforeRelation.replayVisibleNodeIds?.includes(nodeId), `${nodeId} must be visible before the semantic relation`);
  }
  assert.equal(findNode(beforeRelation.replayCanvasData, 'd_operator_low')?.word, 't');
  assert.equal(findNode(beforeRelation.replayCanvasData, 'd_operator_low')?.silent, true);

  const relationFrame = steps[relationIndex];
  assert.deepEqual(relationFrame.replayRelationIdentity, { stageIndex: 0, relationIndex: 0 });
  assert.deepEqual(relationFrame.replayCanvasData, beforeRelation.replayCanvasData);
  assert.deepEqual(relationFrame.replayVisibleNodeIds, beforeRelation.replayVisibleNodeIds);
  const semanticLink = relationFrame.replayRelationLinks?.find((link) => link.authoredRelationKey === '0:0');
  assert.equal(semanticLink?.renderFamily, 'operator-variable-binding');
  assert.equal(semanticLink?.trajectoryKind, undefined);
  assert.equal(semanticLink?.sourceNodeId, 'dp_operator_low');
  assert.equal(semanticLink?.targetNodeId, 'dp_operator_high');
  assert.equal(semanticLink?.witnessNodeId, 'd_operator_low');
  assert.deepEqual(
    findNode(relationFrame.replayCanvasData, 'cp_operator')?.children?.map((child) => child.id),
    ['dp_operator_high', 'cbar_operator']
  );

  const macroFrame = steps.at(-1);
  assert.equal(macroFrame?.replayKind, 'macro');
  assert.ok(findNode(macroFrame?.replayCanvasData, 'cp_operator'));
  assert.ok(findNode(macroFrame?.replayCanvasData, 'dp_operator_high'));
});

test('ordered phrase and head movements do not leak the later head trace into earlier moments', () => {
  const finalTree = node('cp_ordered', 'CP', [
    node('dp_what_high', 'DP', [
      leaf('d_what_high', 'D', 'What', { lineageId: 'what-terminal', tokenIndex: 0 })
    ], { lineageId: 'what-chain' }),
    node('cbar_ordered', "C'", [
      node('c_ordered', 'C', [
        leaf('did_high', 'did', 'did', { lineageId: 'did-terminal', tokenIndex: 1 })
      ], { lineageId: 'did-chain' }),
      node('tp_ordered', 'TP', [
        node('dp_mia', 'DP', [leaf('d_mia', 'D', 'Mia')]),
        node('tbar_ordered', "T'", [
          node('t_did', 'T', [
            leaf('did_low', 'did', undefined, {
              lineageId: 'did-terminal',
              silent: true
            })
          ], { lineageId: 'did-chain', silent: true }),
          node('vp_see', 'VP', [
            leaf('v_see', 'V', 'see'),
            node('dp_what_low', 'DP', [
              leaf('d_what_low', 'D', undefined, {
                lineageId: 'what-terminal',
                silent: true
              })
            ], { lineageId: 'what-chain', silent: true })
          ])
        ])
      ])
    ])
  ]);
  const stages = [baseStageBefore([finalTree], {
    landingIds: ['dp_what_high', 'did_high'],
    pronounce: { dp_what_low: true, d_what_low: 'what', t_did: true, did_low: 'did' }
  }), {
    statement: 'The complete question is derived.',
    stageRecord: 'The object moves before the auxiliary moves.',
    relations: [
      {
        relation: 'AbarMove',
        anchors: {
          lowerCopy: 'dp_what_low',
          traceWitness: 'd_what_low',
          pronouncedCopy: 'dp_what_high'
        }
      },
      {
        relation: 'HeadMove',
        anchors: { source: 't_did', target: 'c_ordered' }
      }
    ],
    workspaceForest: [finalTree]
  }];

  const frames = adaptDerivationStagesForReplay(stages);
  const replayPlan = buildDerivationReplayPlan({ derivationStages: stages });
  const steps = buildPlaybackStepsFromDerivationFrames({
    frames,
    sentence: 'What did Mia see',
    replayPlan
  }
  );
  // The auxiliary moves to C before the object lands above it in Spec,CP
  // (head movement before phrasal movement in one stage, approved by Francis on
  // 23 Oct 2026), whatever order the stage lists them in.
  const phraseMoveIndex = steps.findIndex((step) => step.operation === 'AbarMove');
  const headMoveIndex = steps.findIndex((step) => step.operation === 'HeadMove');
  assert.ok(headMoveIndex > 0);
  assert.equal(phraseMoveIndex, headMoveIndex + 1);

  for (const step of steps.slice(0, headMoveIndex).filter((step) => step.replayFrameIndex === 1)) {
    assert.notEqual(findNode(step.replayCanvasData, 'did_high')?.replayLayoutOnly, false);
    assert.equal(step.replayVisibleNodeIds?.includes('dp_what_high'), false);
    assert.equal(step.replayVisibleNodeIds?.includes('did_high'), false);
    assert.equal(
      findNode(step.replayCanvasData, 'd_what_low')?.word
        || findNode(step.replayCanvasData, 'd_what_low')?.label,
      'what'
    );
    assert.notEqual(findNode(step.replayCanvasData, 'd_what_low')?.silent, true);
    assert.equal(
      findNode(step.replayCanvasData, 'did_low')?.word
        || findNode(step.replayCanvasData, 'did_low')?.label,
      'did'
    );
    assert.notEqual(findNode(step.replayCanvasData, 'did_low')?.silent, true);
  }

  const headMove = steps[headMoveIndex];
  assert.equal(headMove.replayVisibleNodeIds?.includes('dp_what_high'), false);
  assert.equal(
    findNode(headMove.replayCanvasData, 'c_ordered')?.children?.[0]?.word
      || findNode(headMove.replayCanvasData, 'c_ordered')?.children?.[0]?.label,
    'did'
  );
  assert.equal(findNode(headMove.replayCanvasData, 'did_low')?.silent, true);
  assert.equal(
    findNode(headMove.replayCanvasData, 'd_what_low')?.word
      || findNode(headMove.replayCanvasData, 'd_what_low')?.label,
    'what'
  );
  assert.notEqual(findNode(headMove.replayCanvasData, 'd_what_low')?.silent, true);

  const phraseMove = steps[phraseMoveIndex];
  assert.ok(findNode(phraseMove.replayCanvasData, 'dp_what_high'));
  assert.equal(findNode(phraseMove.replayCanvasData, 'd_what_low')?.silent, true);
  assert.equal(findNode(phraseMove.replayCanvasData, 'did_low')?.silent, true);
});

test('a persistent projected ancestor never reveals later descendants ahead of their microsteps', () => {
  const firstCycleTree = node('cp_embedded_cycle', 'CP', [
    leaf('c_that_cycle', 'C', 'that'),
    node('vbar_embedded_cycle', "v'", [
      leaf('v_probe_embedded_cycle', 'v', '[uφ]', { silent: true }),
      node('vp_embedded_cycle', 'VP', [
        leaf('v_saw_embedded_cycle', 'V', 'saw'),
        node('dp_internal_embedded_cycle', 'DP', [leaf('d_noa_embedded_cycle', 'D', 'Noa')])
      ])
    ])
  ]);
  const secondCycleTree = node('cp_embedded_cycle', 'CP', [
    leaf('c_that_cycle', 'C', 'that'),
    node('vp_external_embedded_cycle', 'vP', [
      node('dp_external_embedded_cycle', 'DP', [leaf('d_mia_embedded_cycle', 'D', 'Mia')]),
      node('vbar_embedded_cycle', "v'", [
        leaf('v_probe_embedded_cycle', 'v', '[uφ]', { silent: true }),
        node('vp_embedded_cycle', 'VP', [
          leaf('v_saw_embedded_cycle', 'V', 'saw'),
          node('dp_internal_embedded_cycle', 'DP', [leaf('d_noa_embedded_cycle', 'D', 'Noa')])
        ])
      ])
    ])
  ]);
  const stages = [
    {
      statement: 'The embedded probe searches its complement.',
      stageRecord: 'Cycle 1 reaches the internal DP.',
      relations: [{ relation: 'CyclicAgree', anchors: { probe: 'v_probe_embedded_cycle', goal: 'dp_internal_embedded_cycle' } }],
      workspaceForest: [firstCycleTree]
    },
    {
      statement: 'The external argument is merged.',
      stageRecord: 'Cycle 2 reaches the new external DP.',
      relations: [{ relation: 'CyclicAgree', anchors: { probe: 'v_probe_embedded_cycle', goal: 'dp_external_embedded_cycle' } }],
      workspaceForest: [secondCycleTree]
    }
  ];

  const steps = buildPlaybackStepsFromDerivationFrames({
    frames: adaptDerivationStagesForReplay(stages),
    sentence: 'that Mia saw Noa',
    replayPlan: buildDerivationReplayPlan({ derivationStages: stages })
  }
  );
  const stageTwoSteps = steps.filter((step) =>
    String(step.replayProgressLabel || '').startsWith('Stage 2/2')
  );
  assert.deepEqual(
    stageTwoSteps.map((step) => [step.replayKind, step.operation, step.targetNodeId]),
    [
      ['micro', 'LexicalSelect', 'd_mia_embedded_cycle'],
      ['micro', 'Project', 'dp_external_embedded_cycle'],
      ['micro', 'ExternalMerge', 'vp_external_embedded_cycle'],
      ['relation', 'CyclicAgree', 'v_probe_embedded_cycle'],
      ['macro', 'StageRecord', 'cp_embedded_cycle']
    ]
  );

  const lexicalStep = stageTwoSteps[0];
  const dpProjectionStep = stageTwoSteps[1];
  assert.equal(
    new Set(lexicalStep.replayVisibleNodeIds).has('dp_external_embedded_cycle'),
    false,
    'selecting Mia must not reveal its DP shell'
  );
  assert.equal(
    new Set(lexicalStep.replayVisibleNodeIds).has('vp_external_embedded_cycle'),
    false,
    'selecting Mia with its D must not reveal the later vP host'
  );
  assert.equal(
    new Set(dpProjectionStep.replayVisibleNodeIds).has('vp_external_embedded_cycle'),
    false,
    'projecting DP must not perform the later external merge'
  );
});

test('A-movement folds a complete phrasal landing before a following identity moment', () => {
  const lowerObject = node('dp_book_low', 'DP', [
    leaf('d_book_low', 'D', 'The', { lineageId: 'book-d' }),
    node('np_book_low', 'NP', [
      leaf('n_book_low', 'N', 'book', { lineageId: 'book-n' })
    ], { lineageId: 'book-np' })
  ], { lineageId: 'book-dp' });
  const baseTBar = node('tbar_passive', "T'", [
    leaf('t_was', 'T', 'was'),
    node('vp_passive', 'VP', [leaf('v_read', 'V', 'read'), lowerObject])
  ]);
  const baseTree = node('tp_passive', 'TP', [baseTBar]);

  const finalLowerObject = clone(lowerObject);
  findNode(finalLowerObject, 'd_book_low').word = 't';
  findNode(finalLowerObject, 'd_book_low').silent = true;
  findNode(finalLowerObject, 'n_book_low').word = 't';
  findNode(finalLowerObject, 'n_book_low').silent = true;
  const finalTBar = clone(baseTBar);
  findNode(finalTBar, 'vp_passive').children[1] = finalLowerObject;
  const highObject = node('dp_book_high', 'DP', [
    leaf('d_book_high', 'D', 'The', { lineageId: 'book-d' }),
    node('np_book_high', 'NP', [
      leaf('n_book_high', 'N', 'book', { lineageId: 'book-n' })
    ], { lineageId: 'book-np' })
  ], { lineageId: 'book-dp' });
  const finalTree = node('tp_passive', 'TP', [highObject, finalTBar]);

  const stages = [
    {
      statement: 'The passive predicate contains the object in its base position.',
      stageRecord: 'The book is overt inside VP before A-movement.',
      relations: [],
      workspaceForest: [baseTree]
    },
    {
      statement: 'The object raises to subject position.',
      stageRecord: 'A-movement creates the complete higher occurrence; Identity then inspects the chain.',
      relations: [
        {
          relation: 'AMove',
          anchors: {
            lowerCopy: 'dp_book_low',
            traceWitness: 'd_book_low',
            pronouncedCopy: 'dp_book_high'
          }
        },
        {
          relation: 'Identity',
          anchors: {
            pronouncedCopy: 'dp_book_high',
            lowerCopy: 'dp_book_low'
          }
        }
      ],
      workspaceForest: [finalTree]
    }
  ];

  const frames = adaptDerivationStagesForReplay(stages);
  const replayPlan = buildDerivationReplayPlan({ derivationStages: stages });
  const steps = buildPlaybackStepsFromDerivationFrames({
    frames,
    sentence: 'The book was read',
    replayPlan
  }
  );
  const casedSteps = applyPreFrontingSentenceInitialCasing(steps, 'The book was read');
  const baseStageSteps = casedSteps.filter((step) =>
    String(step.replayProgressLabel || '').startsWith('Stage 1/2')
  );
  assert.equal(
    baseStageSteps.find((step) => step.targetNodeId === 'd_book_low')?.targetLabel,
    'the',
    'a determiner in the base object position must not inherit sentence-initial capitalization'
  );
  assert.equal(
    findNode(baseStageSteps.at(-1)?.replayCanvasData, 'd_book_low::__leaf')?.word,
    'the'
  );
  const stageTwoSteps = steps.filter((step) =>
    String(step.replayProgressLabel || '').startsWith('Stage 2/2')
  );

  assert.deepEqual(
    stageTwoSteps.map((step) => step.operation),
    ['AMove', 'Identity', 'StageRecord'],
    'the complete landing must not be constructed in separate microsteps'
  );
  assert.deepEqual(
    stageTwoSteps.slice(0, 2).map((step) => step.replayRelationIdentity),
    [
      { stageIndex: 1, relationIndex: 0 },
      { stageIndex: 1, relationIndex: 1 }
    ]
  );
  const movementFrame = stageTwoSteps[0];
  for (const nodeId of [
    'tp_passive',
    'dp_book_high',
    'd_book_high',
    'np_book_high',
    'n_book_high',
    'dp_book_low',
    'd_book_low',
    'np_book_low',
    'n_book_low'
  ]) {
    assert.ok(findNode(movementFrame.replayCanvasData, nodeId), `${nodeId} must appear in the A-movement moment`);
  }
  assert.equal(findNode(movementFrame.replayCanvasData, 'd_book_low')?.silent, true);
  assert.equal(findNode(movementFrame.replayCanvasData, 'n_book_low')?.silent, true);
});

test('AMove builds the chain before AntiLocality judges it without changing syntax', () => {
  const baseTree = node('vp_single_stage', 'vP', [
    node('vbar_single', "v'", [
      leaf('v_single', 'V', 'arrived', { tokenIndex: 2 }),
      node('dp_single_low', 'DP', [
        leaf('d_single_low_surface', 'D', 'A', {
          lineageId: 'single-d',
          tokenIndex: 0
        }),
        node('np_single_low', 'NP', [
          leaf('n_single_low_surface', 'N', 'package', {
            lineageId: 'single-n',
            tokenIndex: 1
          })
        ], { lineageId: 'single-np' })
      ], { lineageId: 'single-dp' })
    ])
  ]);
  const finalTree = node('vp_single_stage', 'vP', [
    node('dp_single_high', 'DP', [
      leaf('d_single_high', 'D', 'A', { lineageId: 'single-d', tokenIndex: 0 }),
      node('np_single_high', 'NP', [
        leaf('n_single_high', 'N', 'package', { lineageId: 'single-n' })
      ], { lineageId: 'single-np' })
    ], { lineageId: 'single-dp' }),
    node('vbar_single', "v'", [
      leaf('v_single', 'V', 'arrived', { tokenIndex: 2 }),
      node('dp_single_low', 'DP', [
        node('d_single_low', 'D', [
          leaf('d_single_low_surface', 'a', undefined, {
            silent: true,
            lineageId: 'single-d'
          })
        ], { silent: true, lineageId: 'single-d' }),
        node('np_single_low', 'NP', [
          node('n_single_low', 'N', [
            leaf('n_single_low_surface', 'package', undefined, {
              silent: true,
              lineageId: 'single-n'
            })
          ], { silent: true, lineageId: 'single-n' })
        ], { silent: true })
      ], { silent: true, lineageId: 'single-dp' })
    ])
  ]);
  const stages = [
    {
      statement: 'The package is merged as the internal argument.',
      stageRecord: 'The complete lower DP is present before movement.',
      relations: [],
      workspaceForest: [baseTree]
    },
    {
      statement: 'The package moves to Spec,vP.',
      stageRecord: 'AMove creates the higher occurrence and silent lower copy.',
      relations: [{
        relation: 'AMove',
        anchors: {
          lowerCopy: 'dp_single_low',
          traceWitness: 'n_single_low',
          pronouncedCopy: 'dp_single_high'
        }
      }],
      workspaceForest: [finalTree]
    },
    {
      statement: 'The completed movement is too short.',
      stageRecord: 'AntiLocality judges the existing chain and introduces no syntax.',
      relations: [{
        relation: 'AntiLocality',
        anchors: {
          source: 'dp_single_low',
          traceWitness: 'n_single_low',
          landing: 'dp_single_high'
        },
        values: { outcome: 'blocked' }
      }],
      workspaceForest: [finalTree]
    }
  ];

  const frames = adaptDerivationStagesForReplay(stages);
  const replayPlan = buildDerivationReplayPlan({ derivationStages: stages });
  const steps = buildPlaybackStepsFromDerivationFrames({
    frames,
    sentence: 'A package arrived',
    replayPlan
  }
  );
  const movementIndex = steps.findIndex((step) => step.operation === 'AMove');
  const judgmentIndex = steps.findIndex((step) => step.operation === 'AntiLocality');
  assert.ok(movementIndex > 0);
  assert.ok(judgmentIndex > movementIndex);
  const beforeMovement = steps[movementIndex - 1];
  const movement = steps[movementIndex];

  assert.equal(findNode(beforeMovement.replayCanvasData, 'd_single_low_surface')?.word, 'A');
  assert.equal(findNode(beforeMovement.replayCanvasData, 'n_single_low_surface')?.word, 'package');
  assert.notEqual(findNode(beforeMovement.replayCanvasData, 'd_single_low_surface')?.silent, true);
  assert.notEqual(findNode(beforeMovement.replayCanvasData, 'n_single_low_surface')?.silent, true);
  assert.notEqual(findNode(beforeMovement.replayCanvasData, 'np_single_low')?.silent, true);
  const pendingLanding = findNode(beforeMovement.replayCanvasData, 'dp_single_high');
  assert.ok(!pendingLanding || pendingLanding.replayLayoutOnly === true);
  assert.equal(beforeMovement.replayVisibleNodeIds?.includes('dp_single_high'), false);
  assert.deepEqual(beforeMovement.replayRelationLinks || [], []);

  assert.ok(findNode(movement.replayCanvasData, 'dp_single_high'));
  assert.equal(findNode(movement.replayCanvasData, 'd_single_high')?.word, 'A');
  assert.equal(findNode(movement.replayCanvasData, 'd_single_low_surface')?.silent, true);
  assert.equal(findNode(movement.replayCanvasData, 'n_single_low_surface')?.silent, true);
  assert.deepEqual(movement.replayRelationIdentity, { stageIndex: 1, relationIndex: 0 });
  assert.deepEqual(steps[judgmentIndex].replayCanvasData, movement.replayCanvasData);
  assert.deepEqual(steps[judgmentIndex].replayRelationIdentity, { stageIndex: 2, relationIndex: 0 });
});

test('AbarMove builds the chain before Intervention judges it without changing syntax', () => {
  const finalTree = node('cp_intervention', 'CP', [
    node('dp_what_high', 'DP', [
      leaf('d_what_high', 'D', 'What', { lineageId: 'what-d', tokenIndex: 0 })
    ], { lineageId: 'what-dp' }),
    node('cbar_intervention', "C'", [
      leaf('c_do', 'C', 'do'),
      node('tp_intervention', 'TP', [
        node('dp_intervener', 'DP', [leaf('d_intervener', 'D', 'which student')]),
        node('vp_intervention', 'VP', [
          leaf('v_bought', 'V', 'bought'),
          node('dp_what_low', 'DP', [
            leaf('d_what_low', 'D', 'What', { lineageId: 'what-d', silent: true })
          ], { lineageId: 'what-dp' })
        ])
      ])
    ])
  ]);
  const stages = [
    baseStageBefore([finalTree], { landingIds: ['dp_what_high'], pronounce: { d_what_low: 'what' } }),
    {
      statement: 'The object wh-DP moves to the matrix edge.',
      stageRecord: 'AbarMove builds the chain required by the deviant input.',
      relations: [{
        relation: 'AbarMove',
        anchors: {
          lowerCopy: 'dp_what_low',
          traceWitness: 'd_what_low',
          pronouncedCopy: 'dp_what_high'
        }
      }],
      workspaceForest: [finalTree]
    },
    {
      statement: 'The closer wh subject blocks the completed object dependency.',
      stageRecord: 'Intervention judges the existing chain and adds no syntax.',
      relations: [{
        relation: 'Intervention',
        anchors: {
          target: 'dp_what_low',
          landing: 'dp_what_high',
          intervener: 'dp_intervener'
        },
        values: { outcome: 'blocked' }
      }],
      workspaceForest: [finalTree]
    }
  ];
  const steps = buildPlaybackStepsFromDerivationFrames({
    frames: adaptDerivationStagesForReplay(stages),
    sentence: 'What do which student bought',
    replayPlan: buildDerivationReplayPlan({ derivationStages: stages })
  }
  );
  const movementIndex = steps.findIndex((step) => step.operation === 'AbarMove');
  const interventionIndex = steps.findIndex((step) => step.operation === 'Intervention');
  assert.ok(movementIndex > 0);
  assert.ok(interventionIndex > movementIndex);

  const before = steps[movementIndex - 1];
  assert.equal(before.replayVisibleNodeIds?.includes('dp_what_high'), false);
  assert.equal(findNode(before.replayCanvasData, 'd_what_low')?.word, 'what');
  assert.notEqual(findNode(before.replayCanvasData, 'd_what_low')?.silent, true);

  const movement = steps[movementIndex];
  assert.deepEqual(movement.replayRelationIdentity, { stageIndex: 1, relationIndex: 0 });
  assert.ok(findNode(movement.replayCanvasData, 'dp_what_high'));
  assert.equal(findNode(movement.replayCanvasData, 'd_what_low')?.silent, true);

  const beforeIntervention = steps[interventionIndex - 1];
  const intervention = steps[interventionIndex];
  assert.deepEqual(intervention.replayRelationIdentity, { stageIndex: 2, relationIndex: 0 });
  assert.deepEqual(
    [...(intervention.replayVisibleNodeIds || [])].sort(),
    [...(beforeIntervention.replayVisibleNodeIds || [])].sort()
  );
  assert.deepEqual(intervention.replayCanvasData, beforeIntervention.replayCanvasData);
  assert.equal(
    intervention.replayRelationLinks?.filter((link) => link.relation === 'Intervention').length,
    1
  );
  assert.equal(
    intervention.replayRelationLinks?.some((link) => link.relation === 'AbarMove'),
    true
  );
});

test('repeated lexical surfaces keep distinct selection microsteps by node identity', () => {
  const repeatedTree = node('coord_repeat', 'CoordP', [
    node('left_repeat', 'DP', [leaf('left_repeat_d', 'D', 'the')]),
    node('right_repeat', 'DP', [leaf('right_repeat_d', 'D', 'the')])
  ]);
  const stages = [{
    statement: 'Build both repeated determiners.',
    stageRecord: 'Both occurrences are independently selected and projected.',
    relations: [],
    workspaceForest: [repeatedTree]
  }];
  const frames = adaptDerivationStagesForReplay(stages);
  const replayPlan = buildDerivationReplayPlan({ derivationStages: stages });
  const steps = buildPlaybackStepsFromDerivationFrames({
    frames,
    sentence: 'the the',
    replayPlan
  });
  const selectedTargets = steps
    .filter((step) => step.replayKind === 'micro' && step.operation === 'LexicalSelect')
    .map((step) => step.targetNodeId);
  assert.ok(selectedTargets.some((nodeId) => String(nodeId).includes('left_repeat_d')));
  assert.ok(selectedTargets.some((nodeId) => String(nodeId).includes('right_repeat_d')));
  assert.equal(new Set(selectedTargets).size, selectedTargets.length,
    'one existing surface must not erase another occurrence\'s lexical selection');
});

test('relation-owned PF and Fission outputs appear in their relation frames, never lexical microsteps', () => {
  const pfInput = node('tp_pf_transition', 'TP', [
    leaf('root_pf_transition', 'Root', '√GO')
  ]);
  const pfOutput = node('tp_pf_transition', 'TP', [
    leaf('root_pf_transition', 'Root', 'went')
  ]);
  const pfStages = [
    {
      statement: 'Build the abstract PF input.',
      stageRecord: 'The root is abstract.',
      relations: [],
      workspaceForest: [pfInput]
    },
    {
      statement: 'Realize the root.',
      stageRecord: 'PF realizes the root as went.',
      relations: [{
        relation: 'PFRealization',
        anchors: { root: 'root_pf_transition', exponent: 'root_pf_transition' }
      }],
      workspaceForest: [pfOutput]
    }
  ];
  const pfSteps = buildPlaybackStepsFromDerivationFrames({
    frames: adaptDerivationStagesForReplay(pfStages),
    sentence: 'went',
    replayPlan: buildDerivationReplayPlan({ derivationStages: pfStages })
  }
  );
  const pfStageTwo = pfSteps.filter((step) =>
    String(step.replayProgressLabel || '').startsWith('Stage 2/2')
  );
  assert.deepEqual(pfStageTwo.map((step) => step.operation), ['PFRealization', 'StageRecord']);
  const beforePf = pfSteps[pfSteps.indexOf(pfStageTwo[0]) - 1];
  assert.equal(findNode(beforePf.replayCanvasData, 'root_pf_transition')?.word, '√GO');
  assert.equal(findNode(pfStageTwo[0].replayCanvasData, 'root_pf_transition')?.word, 'went');

  const fissionInput = node('auxp_fission_transition', 'AuxP', [
    leaf('clitic_fission_transition_input', 'Clitic', '[2PL]')
  ]);
  const fissionOutput = node('auxp_fission_transition', 'AuxP', [
    leaf('clitic_fission_transition_person', 'Clitic', '-su'),
    leaf('clitic_fission_transition_plural', 'Num', '-e')
  ]);
  const fissionStages = [
    {
      statement: 'Build one clitic terminal.',
      stageRecord: 'One terminal bears the complete bundle.',
      relations: [],
      workspaceForest: [fissionInput]
    },
    {
      statement: 'Split the terminal.',
      stageRecord: 'Fission creates two outputs.',
      relations: [{
        relation: 'Fission',
        anchors: { outputs: ['clitic_fission_transition_person', 'clitic_fission_transition_plural'] },
        priorAnchors: { input: 'clitic_fission_transition_input' }
      }],
      workspaceForest: [fissionOutput]
    }
  ];
  const fissionSteps = buildPlaybackStepsFromDerivationFrames({
    frames: adaptDerivationStagesForReplay(fissionStages),
    sentence: '-su -e',
    replayPlan: buildDerivationReplayPlan({ derivationStages: fissionStages })
  }
  );
  const fissionStageTwo = fissionSteps.filter((step) =>
    String(step.replayProgressLabel || '').startsWith('Stage 2/2')
  );
  assert.deepEqual(fissionStageTwo.map((step) => step.operation), ['Fission', 'StageRecord']);
  const beforeFission = fissionSteps[fissionSteps.indexOf(fissionStageTwo[0]) - 1];
  assert.ok(findNode(beforeFission.replayCanvasData, 'clitic_fission_transition_input'));
  assert.equal(findNode(beforeFission.replayCanvasData, 'clitic_fission_transition_person'), null);
  assert.equal(findNode(fissionStageTwo[0].replayCanvasData, 'clitic_fission_transition_input'), null);
  assert.ok(findNode(fissionStageTwo[0].replayCanvasData, 'clitic_fission_transition_person'));
  assert.ok(findNode(fissionStageTwo[0].replayCanvasData, 'clitic_fission_transition_plural'));
});

test('head movement owns the new path back to its source workspace, not an unrelated higher projection', () => {
  const base = node('tp', 'TP', [
    leaf('tLow', 'T', 'did', { lineageId: 'tense' }),
    node('vp', 'VP', [leaf('v', 'V', 'buy')])
  ]);
  const q = leaf('cQ', 'C[Q]', '', { silent: true });
  const lower = clone(base);
  lower.children[0].silent = true;
  const landing = node('cComplex', 'C', [
    leaf('tHigh', 'T', 'did', { lineageId: 'tense' }), q
  ]);
  const clause = node('cPrime', 'C′', [landing, lower]);
  const stages = [
    { statement: 'The clause and C are available.', stageRecord: 'C is separately selected.', relations: [], workspaceForest: [base, q] },
    { statement: 'The head moves and higher structure is merged.', stageRecord: 'T moves to C, then a separate higher projection is formed.',
      relations: [{ relation: 'T-to-C head chain', anchors: { lowerHeadOccurrence: 'tLow', higherHeadOccurrence: 'tHigh', attractingHead: 'cQ' }, priorAnchors: { source: 'tLow' } }],
      workspaceForest: [node('higher', 'XP', [clause, leaf('particle', 'X', 'x')])] }
  ];
  const steps = prepareReplay({ derivationStages: stages, sentence: 'did buy x', includePlayback: true }).playbackSteps;
  const movementIndex = steps.findIndex(step => step.replayRelationIdentity?.stageIndex === 1);
  assert(movementIndex > 0);
  const before = steps[movementIndex - 1], movement = steps[movementIndex];
  for (const id of ['cComplex', 'cPrime', 'tHigh']) {
    assert(!before.replayVisibleNodeIds.includes(id), `${id} must wait for movement`);
    assert(movement.replayVisibleNodeIds.includes(id), `${id} belongs in the movement moment`);
  }
  for (const id of ['tp', 'vp', 'v', 'tLow', 'cQ']) assert(movement.replayVisibleNodeIds.includes(id));
  assert(!movement.replayVisibleNodeIds.includes('higher'), 'unrelated higher projection retains its own step');
  assert(steps.slice(movementIndex + 1).some(step => step.replayKind === 'micro'
    && step.targetNodeId === 'higher'), 'higher projection is still constructed normally');
  assert(!steps.slice(movementIndex + 1).some(step => step.replayKind === 'micro'
    && step.targetNodeId === 'cPrime'), 'no delayed attachment after movement');
});

test('a pending head complex preserves the existing host branch until movement', () => {
  const head = leaf('v0', 'v[transitive]', '', { silent: true });
  const verb = leaf('vLow', 'V', 'read', { lineageId: 'verb' });
  const phrase = node('vp', 'VP', [verb, leaf('object', 'DP', 'books')]);
  const previous = node('shell', 'vP', [head, phrase]);
  const current = clone(previous);
  current.children[0] = node('complex', 'v', [leaf('vHigh', 'V', 'read', { lineageId: 'verb' }), head]);
  current.children[1].children[0].silent = true;
  const stages = [
    { statement: 'Base', stageRecord: 'Base', workspaceForest: [previous], relations: [] },
    { statement: 'Head adjunction', stageRecord: 'Head adjunction', workspaceForest: [current], relations: [
      { relation: 'Earlier observation', anchors: { witness: 'v0' } },
      { relation: 'Head adjunction', anchors: { higherOccurrence: 'vHigh', lowerOccurrence: 'vLow', host: 'v0', resultingHead: 'complex' },
        priorAnchors: { source: 'vLow', target: 'v0' } }
    ] }
  ];
  const original = clone(stages);
  const steps = prepareReplay({ derivationStages: stages, sentence: 'read books', includePlayback: true }).playbackSteps;
  const before = steps.find(s => s.replayRelationIdentity?.stageIndex === 1 && s.replayRelationIdentity.relationIndex === 0);
  assert.deepEqual(findNode(before.replayCanvasData, 'shell').children.map(n => n.id), ['v0', 'vp']);
  assert(before.replayVisibleNodeIds.includes('v0'));
  const movement = steps.find(s => s.replayRelationIdentity?.stageIndex === 1 && s.replayRelationIdentity.relationIndex === 1);
  assert.deepEqual(findNode(movement.replayCanvasData, 'complex').children.map(n => n.id), ['vHigh', 'v0']);
  assert.deepEqual(stages, original);
});

test('head adjunction attaches its receiving head before a later pronunciation change', () => {
  const source = leaf('vBase', 'V', 'read', { lineageId: 'verb' });
  const infl = leaf('infl', 'I[past]', '', { silent: true });
  const previous = node('ibar', "I'", [node('vp', 'VP', [source]), infl]);
  const current = node('ibar', "I'", [node('vp', 'VP', [leaf('trace', 'V trace', '', { silent: true, lineageId: 'verb' })]),
    node('complex', 'I', [leaf('raised', 'V', 'read', { lineageId: 'verb' }), leaf('infl', 'I[past]', '-ed')])]);
  const stages = [
    { statement: 'Base', stageRecord: 'Base', workspaceForest: [previous], relations: [] },
    { statement: 'Inflected head', stageRecord: 'Inflected head', workspaceForest: [current], relations: [
      { relation: 'V-to-I head movement', anchors: { inflectionalHost: 'infl', landingHead: 'complex', raisedHead: 'raised', sourceTrace: 'trace' },
        priorAnchors: { sourceHead: 'vBase', targetHead: 'infl' } },
      { relation: 'Finite realization', anchors: { complexHead: 'complex', inflection: 'infl', stem: 'raised' },
        priorAnchors: { inflection: 'infl', stem: 'vBase' }, values: { exponent: '-ed' } }
    ] }
  ];
  const original = clone(stages);
  const steps = prepareReplay({ derivationStages: stages, sentence: 'read', includePlayback: true }).playbackSteps;
  const move = steps.find(s => s.replayRelationIdentity?.stageIndex === 1 && s.replayRelationIdentity.relationIndex === 0);
  assert.deepEqual(findNode(move.replayCanvasData, 'ibar').children.map(n => n.id), ['vp', 'complex']);
  assert.deepEqual(findNode(move.replayCanvasData, 'complex').children.map(n => n.id), ['raised', 'infl']);
  assert.equal(findNode(move.replayCanvasData, 'infl').word || '', '');
  const realize = steps.find(s => s.replayRelationIdentity?.stageIndex === 1 && s.replayRelationIdentity.relationIndex === 1);
  assert.equal(findNode(realize.replayCanvasData, 'infl').word, '-ed');
  assert.deepEqual(stages, original);
});
