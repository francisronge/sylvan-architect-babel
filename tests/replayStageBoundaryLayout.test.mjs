import assert from 'node:assert/strict';
import test from 'node:test';
import * as d3 from 'd3';

import { buildDerivationReplayPlan } from '../derivationReplayPlan.js';
import { adaptDerivationStagesForReplay } from '../replay/authoredFrames.ts';
import { buildPlaybackStepsFromDerivationFrames } from '../replay/replayCompiler.ts';
import { isPronouncedHierLeaf } from '../replay/syntaxForest.ts';
import { applyVizIds, getNodeId } from '../replay/displayIdentity.ts';
import { stageTreeLayoutSize } from '../replay/stageCamera.ts';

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

const compile = (stages, sentence) => {
  const frames = adaptDerivationStagesForReplay(stages);
  const replayPlan = buildDerivationReplayPlan({ derivationStages: stages });
  return buildPlaybackStepsFromDerivationFrames({
    frames,
    sentence,
    replayPlan
  });
};

const findNode = (root, targetNodeId) => {
  if (!root) return null;
  if (root.id === targetNodeId) return root;
  for (const child of root.children || []) {
    const found = findNode(child, targetNodeId);
    if (found) return found;
  }
  return null;
};

const collectAllNodes = (root, nodes = []) => {
  if (!root) return nodes;
  nodes.push(root);
  for (const child of root.children || []) collectAllNodes(child, nodes);
  return nodes;
};

const collectExactNodes = (root, targetNodeId) =>
  collectAllNodes(root, []).filter((candidate) => candidate.id === targetNodeId);

const layoutPositions = (canvas) => {
  const hierarchy = d3.hierarchy(structuredClone(canvas));
  applyVizIds(hierarchy);
  const laidOut = d3.tree()
    .size([1200, 900])
    .separation((a, b) => (a.parent === b.parent ? 2.5 : 3.5))(hierarchy);
  return new Map(
    laidOut.descendants().map((entry) => [getNodeId(entry), [entry.x, entry.y]])
  );
};

test('deep future layouts compare tree structure without exponentially escaping child signatures', () => {
  for (const depth of [24, 48, 96]) {
    let tree = leaf('word', 'N', 'word', { tokenIndex: 0 });
    const ids = ['word'];
    for (let index = 0; index < depth; index++) {
      const id = `projection "${index}"`;
      ids.push(id);
      tree = node(id, "N'", [tree]);
    }
    const stage = { statement: 'Project', stageRecord: 'Nested structural control.', relations: [], workspaceForest: [tree] };
    const future = { ...stage, workspaceForest: [node('outer', 'NP', [tree])] };
    const originals = structuredClone([stage, future]);
    const steps = compile([stage, future], 'word');
    const firstRecord = steps.find(step => step.replayFrameIndex === 0 && step.replayKind === 'macro');
    assert.ok(firstRecord);
    for (const id of ids) assert.ok(firstRecord.replayVisibleNodeIds.includes(id), id);
    assert.equal(firstRecord.replayVisibleNodeIds.includes('outer'), false);
    assert.ok(steps.at(-1).replayVisibleNodeIds.includes('outer'));
    assert.deepEqual([stage, future], originals);
  }
});

test('future layout reserves construction positions without relocating or reordering existing syntax', () => {
  const object = node('object', 'DP', [leaf('object-word', 'N', 'books')]);
  const subject = node('subject', 'DP', [leaf('subject-word', 'N', 'Ada')]);
  const vp = node('vp', 'VP', [leaf('verb', 'V', 'reads'), object]);
  const tp = node('tp', 'TP', [subject, vp]);
  const moved = node('cp', 'CP', [object, node('tp', 'TP', [subject,
    node('vp', 'VP', [leaf('verb', 'V', 'reads'), leaf('lower', 'DP', 't', { silent: true })])
  ])]);
  const reordered = node('tp', 'TP', [subject, node('vp', 'VP', [object, leaf('verb', 'V', 'reads')])]);
  const stage = workspaceForest => ({ statement: 'Open operation', stageRecord: 'Authored account.',
    relations: [], workspaceForest });

  // The attachment rule does not need a registered movement name, and
  // authored forest order must not decide the reserved constituent positions.
  for (const relocated of [moved, reordered]) for (const reverseRoots of [false, true]) {
    const stages = [[object], [object, subject], [vp, subject], [tp], [relocated]].map(roots =>
      stage(reverseRoots ? [...roots].reverse() : roots));
    const original = structuredClone(stages);
    const steps = compile(stages, 'Ada reads books');
    const records = steps.filter(step => step.replayKind === 'macro');
    const basePositions = layoutPositions(records[3].replayCanvasData);
    for (const record of records.slice(2, 4)) {
      assert.deepEqual(findNode(record.replayCanvasData, 'vp').children.map(child => child.id), ['verb', 'object'],
        'borrowing a future wrapper cannot reorder the current children');
    }
    for (const [stageIndex, ids] of [[0, ['object', 'object-word']],
      [1, ['object', 'object-word', 'subject', 'subject-word']],
      [2, ['object', 'object-word', 'subject', 'subject-word', 'verb']]]) {
      for (const step of steps.filter(step => step.replayFrameIndex === stageIndex)) {
        const positions = layoutPositions(step.replayCanvasData);
        for (const id of ids.filter(id => step.replayVisibleNodeIds.includes(id))) {
          assert.deepEqual(positions.get(id), basePositions.get(id), `${id} keeps its base position`);
        }
        assert.equal(step.replayVisibleNodeIds.includes('cp'), false, 'no future parent is revealed');
        assert.equal(step.replayVisibleNodeIds.includes('lower'), false, 'no future trace is revealed');
      }
      assert.deepEqual(stageTreeLayoutSize(steps, stageIndex, 1596, 1016),
        stageTreeLayoutSize(steps, 3, 1596, 1016), 'the same scaffold retains its coordinate scale');
    }
    assert.notDeepEqual(layoutPositions(records[4].replayCanvasData).get('object'),
      basePositions.get('object'), 'the later authored relocation still has a different destination');
    assert.deepEqual(stages, original, 'reserving positions does not rewrite the analysis');
  }

  for (const insertionIndex of [0, 1]) {
    const children = [...vp.children];
    children.splice(insertionIndex, 0, leaf('new-sibling', 'Adv', 'often'));
    const expanded = node('tp', 'TP', [subject, node('vp', 'VP', children)]);
    const stages = [[object], [object, subject], [vp, subject], [expanded]].map(stage);
    const steps = compile(stages, 'Ada often reads books');
    const records = steps.filter(step => step.replayKind === 'macro');
    const finalPositions = layoutPositions(records[3].replayCanvasData);
    for (const record of records.slice(0, 3)) {
      assert.deepEqual(layoutPositions(record.replayCanvasData).get('object'), finalPositions.get('object'),
        'new siblings before or between retained children may still reserve space');
      assert.equal(record.replayVisibleNodeIds.includes('new-sibling'), false, 'the reserved sibling remains hidden');
    }
    assert.deepEqual(findNode(records[2].replayCanvasData, 'vp').children
      .filter(child => records[2].replayVisibleNodeIds.includes(child.id)).map(child => child.id), ['verb', 'object'],
    'the existing siblings retain their authored relative order');
  }
});

test('a future layout scaffold never subdivides a current dominance edge', () => {
  const currentTree = node('tp_edge_guard', 'TP', [
    node('vp_edge_guard', 'VP', [
      leaf('v_edge_guard', 'V', 'wonder'),
      node('cbar_edge_guard', "C'", [
        leaf('c_edge_guard', 'C', 'whether')
      ])
    ])
  ]);
  const futureTree = node('tp_edge_guard', 'TP', [
    node('vp_edge_guard', 'VP', [
      leaf('v_edge_guard', 'V', 'wonder'),
      node('cp_edge_guard', 'CP', [
        node('dp_edge_guard', 'DP', [leaf('d_edge_guard', 'D', 'which')]),
        node('cbar_edge_guard', "C'", [
          leaf('c_edge_guard', 'C', 'whether')
        ])
      ])
    ])
  ]);
  const stages = [
    {
      statement: 'The current complement is complete.',
      stageRecord: 'VP directly dominates C bar.',
      relations: [],
      workspaceForest: [currentTree]
    },
    {
      statement: 'The later projection is added.',
      stageRecord: 'CP contains the later landing position.',
      relations: [],
      workspaceForest: [futureTree]
    }
  ];

  const steps = compile(stages, 'wonder whether');
  const completedCurrentStage = steps.find((step) => (
    step.replayFrameIndex === 0 && step.replayKind === 'macro'
  ));
  assert.ok(completedCurrentStage);
  const currentVp = findNode(completedCurrentStage.replayCanvasData, 'vp_edge_guard');
  assert.ok(currentVp);
  assert.deepEqual(
    currentVp.children.map((child) => child.id),
    ['v_edge_guard', 'cbar_edge_guard'],
    'the current VP to C bar edge stays direct'
  );
  assert.equal(
    findNode(currentVp, 'cp_edge_guard'),
    null,
    'a future CP may not be inserted invisibly inside that edge'
  );
});

test('detached workspaces reserve their final wrapper through an intervening internal movement', () => {
  const left = node('tp_left_stable', 'TP', [leaf('left_name_stable', 'N', 'Mia')]);
  const rightBase = node('cbar_right_mutating', "C'", [
    leaf('c_null_mutating', 'C', 'null', { silent: true }),
    node('tp_right_mutating', 'TP', [
      node('adv_low_mutating', 'AdvP', [leaf('why_low_mutating', 'Adv', 'why')])
    ])
  ]);
  const rightMoved = node('cp_right_mutating', 'CP', [
    node('adv_high_mutating', 'AdvP', [leaf('why_high_mutating', 'Adv', 'why')]),
    node('cbar_right_mutating', "C'", [
      leaf('c_null_mutating', 'C', 'null', { silent: true }),
      node('tp_right_mutating', 'TP', [
        node('adv_low_mutating', 'AdvP', [
          leaf('why_low_mutating', 'Adv', 'why', { silent: true })
        ], { silent: true })
      ])
    ])
  ]);
  const finalTree = node('coordp_mutating_wrapper', 'CoordP', [
    left,
    node('coordbar_mutating_wrapper', "Coord'", [
      leaf('coord_but_mutating', 'Coord', 'but'),
      rightMoved
    ])
  ]);
  const stages = [
    {
      statement: 'The clauses are detached.',
      stageRecord: 'The antecedent and lower wh-clause are separate workspace objects.',
      relations: [],
      workspaceForest: [left, rightBase]
    },
    {
      statement: 'The wh-phrase moves inside its own clause.',
      stageRecord: 'Only the right workspace object changes internally.',
      relations: [{
        relation: 'AbarMove',
        anchors: {
          source: 'adv_low_mutating',
          target: 'adv_high_mutating',
          traceWitness: 'why_low_mutating'
        }
      }],
      workspaceForest: [left, rightMoved]
    },
    {
      statement: 'The clauses are coordinated.',
      stageRecord: 'External Merge creates the final wrapper.',
      relations: [],
      workspaceForest: [finalTree]
    }
  ];

  const steps = compile(stages, 'Mia but why');
  const completedDetachedStage = steps.find((step) => (
    step.replayFrameIndex === 0 && step.replayKind === 'macro'
  ));
  const firstWrappingStep = steps.find((step) => step.replayFrameIndex === 2);

  assert.ok(completedDetachedStage);
  assert.ok(firstWrappingStep);
  assert.equal(completedDetachedStage.replayUsesFutureLayoutScaffold, true);
  assert.equal(
    findNode(completedDetachedStage.replayCanvasData, 'coordp_mutating_wrapper')?.replayLayoutOnly,
    true
  );
  assert.equal(
    completedDetachedStage.replayVisibleNodeIds.includes('coordp_mutating_wrapper'),
    false,
    'the future wrapper reserves geometry without becoming visible syntax'
  );
  assert.ok(findNode(completedDetachedStage.replayCanvasData, 'why_low_mutating'));
  assert.equal(
    findNode(completedDetachedStage.replayCanvasData, 'why_high_mutating')?.replayLayoutOnly,
    true,
    'the future landing reserves geometry without becoming visible syntax'
  );
  assert.equal(completedDetachedStage.replayVisibleNodeIds.includes('why_high_mutating'), false);
});

test('a duplicated future landing disables the scaffold instead of reserving a synthetic copy', () => {
  const left = node('tp_left_collision', 'TP', [leaf('left_collision', 'N', 'Mia')]);
  const currentRight = node('cbar_collision', "C'", [
    node('vp_collision', 'VP', [
      node('why_collision', 'AdvP', [leaf('why_word_collision', 'Adv', 'why')])
    ])
  ]);
  const movedRight = node('cp_collision', 'CP', [
    node('why_collision', 'AdvP', [leaf('why_word_collision', 'Adv', 'why')]),
    node('cbar_collision', "C'", [
      node('vp_collision', 'VP', [
        node('why_low_collision', 'AdvP', [
          leaf('why_low_word_collision', 'Adv', 'why', { silent: true })
        ], { silent: true })
      ])
    ])
  ]);
  const finalTree = node('coordp_collision', 'CoordP', [
    left,
    node('coordbar_collision', "Coord'", [
      leaf('coord_collision', 'Coord', 'but'),
      movedRight
    ])
  ]);
  const stages = [
    {
      statement: 'Why is still in its base position.',
      stageRecord: 'The detached clause contains one pronounced lower occurrence.',
      relations: [],
      workspaceForest: [left, currentRight]
    },
    {
      statement: 'Why moves inside the detached clause.',
      stageRecord: 'The high occurrence is pronounced and the lower occurrence is silent.',
      relations: [{
        relation: 'AbarMove',
        anchors: {
          source: 'why_low_collision',
          target: 'why_collision',
          traceWitness: 'why_low_word_collision'
        }
      }],
      workspaceForest: [left, movedRight]
    },
    {
      statement: 'The clauses are coordinated.',
      stageRecord: 'External Merge creates the final wrapper.',
      relations: [],
      workspaceForest: [finalTree]
    }
  ];

  const steps = compile(stages, 'Mia but why');
  const completedBase = steps.find((step) => (
    step.replayFrameIndex === 0 && step.replayKind === 'macro'
  ));
  assert.ok(completedBase);
  assert.equal(completedBase.replayUsesFutureLayoutScaffold, false);
  const matchingOccurrences = completedBase.replayCanvasData
    ? collectExactNodes(completedBase.replayCanvasData, 'why_collision')
    : [];
  assert.equal(matchingOccurrences.length, 1);
  assert.ok(findNode(findNode(completedBase.replayCanvasData, 'vp_collision'), 'why_collision'));
  assert.equal(
    collectAllNodes(completedBase.replayCanvasData)
      .some((candidate) => String(candidate.id || '').startsWith('__babel_future_layout_')),
    false,
    'future copies cannot consume space in the current tree'
  );
});

test('relation substeps retain an authorized detached-workspace placeholder scaffold', () => {
  const left = node('tp_left_relation_scaffold', 'TP', [
    leaf('left_relation_scaffold', 'N', 'Mia')
  ]);
  const currentRight = node('cbar_relation_scaffold', "C'", [
    leaf('c_relation_scaffold', 'C', '∅', { silent: true }),
    node('tp_relation_scaffold', 'TP', [
      node('vp_relation_scaffold', 'VP', [
        node('adv_shared_relation_scaffold', 'AdvP', [
          leaf('why_relation_scaffold', 'Adv', 'why')
        ])
      ])
    ])
  ]);
  const silentRight = node('cbar_relation_scaffold', "C'", [
    leaf('c_relation_scaffold', 'C', '∅', { silent: true }),
    node('tp_relation_scaffold', 'TP', [
      node('vp_relation_scaffold', 'VP', [
        node('adv_shared_relation_scaffold', 'AdvP', [
          leaf('why_relation_scaffold', 'Adv', 'why', { silent: true })
        ], { silent: true })
      ], { silent: true })
    ], { silent: true })
  ]);
  const movedRight = node('cp_relation_scaffold', 'CP', [
    node('adv_shared_relation_scaffold', 'AdvP', [
      leaf('why_relation_scaffold', 'Adv', 'why')
    ]),
    node('cbar_relation_scaffold', "C'", [
      leaf('c_relation_scaffold', 'C', '∅', { silent: true }),
      node('tp_relation_scaffold', 'TP', [
        node('vp_relation_scaffold', 'VP', [
          node('adv_low_relation_scaffold', 'AdvP', [
            leaf('why_low_relation_scaffold', 'Adv', 'why', { silent: true })
          ], { silent: true })
        ], { silent: true })
      ], { silent: true })
    ])
  ]);
  const finalTree = node('coordp_relation_scaffold', 'CoordP', [
    left,
    node('coordbar_relation_scaffold', "Coord'", [
      leaf('coord_relation_scaffold', 'Coord', 'but'),
      movedRight
    ])
  ]);
  const stages = [
    {
      statement: 'The clauses are detached.',
      stageRecord: 'The landing is reserved without becoming visible.',
      relations: [],
      workspaceForest: [left, currentRight]
    },
    {
      statement: 'The right C bears E and its TP is silenced.',
      stageRecord: 'Both relation moments retain the reserved layout.',
      relations: [
        {
          relation: 'FeatureBundle',
          anchors: { licensor: 'c_relation_scaffold' },
          values: { feature: '[E]' }
        },
        {
          relation: 'Ellipsis',
          anchors: { domain: 'tp_relation_scaffold' }
        }
      ],
      workspaceForest: [left, silentRight]
    },
    {
      statement: 'Why moves inside the detached clause.',
      stageRecord: 'The pronounced copy occupies the reserved landing.',
      relations: [{
        relation: 'AbarMove',
        anchors: {
          lowerCopy: 'adv_low_relation_scaffold',
          pronouncedCopy: 'adv_shared_relation_scaffold',
          traceWitness: 'why_low_relation_scaffold'
        }
      }],
      workspaceForest: [left, movedRight]
    },
    {
      statement: 'The clauses are coordinated.',
      stageRecord: 'External Merge creates the final wrapper.',
      relations: [],
      workspaceForest: [finalTree]
    }
  ];

  const steps = compile(stages, 'Mia but why');
  const relationSteps = steps.filter((step) => (
    step.replayFrameIndex === 1 && step.replayKind === 'relation'
  ));
  assert.equal(relationSteps.length, 2);
  relationSteps.forEach((step) => {
    assert.equal(step.replayUsesFutureLayoutScaffold, true);
    assert.equal(step.replayVisibleNodeIds?.includes('cp_relation_scaffold'), false);
  });
});

test('a non-trajectory pronouncedCopy anchor cannot authorize a duplicate future occurrence', () => {
  const left = node('tp_left_nontrajectory', 'TP', [leaf('left_nontrajectory', 'N', 'Mia')]);
  const currentRight = node('cbar_nontrajectory', "C'", [
    node('adv_shared_nontrajectory', 'AdvP', [leaf('why_nontrajectory', 'Adv', 'why')])
  ]);
  const futureRight = node('cp_nontrajectory', 'CP', [
    node('adv_shared_nontrajectory', 'AdvP', [leaf('why_nontrajectory', 'Adv', 'why')]),
    node('cbar_nontrajectory', "C'", [
      node('adv_low_nontrajectory', 'AdvP', [
        leaf('why_low_nontrajectory', 'Adv', 'why', { silent: true })
      ], { silent: true })
    ])
  ]);
  const stages = [
    {
      statement: 'The clauses are detached.',
      stageRecord: 'The lower workspace contains one occurrence.',
      relations: [],
      workspaceForest: [left, currentRight]
    },
    {
      statement: 'A non-trajectory relation is authored.',
      stageRecord: 'It cannot authorize a duplicate layout occurrence.',
      relations: [{
        relation: 'Identity',
        anchors: { pronouncedCopy: 'adv_shared_nontrajectory' }
      }],
      workspaceForest: [left, futureRight]
    }
  ];

  const completedBase = compile(stages, 'Mia why').find((step) => (
    step.replayFrameIndex === 0 && step.replayKind === 'macro'
  ));
  assert.ok(completedBase);
  assert.equal(completedBase.replayUsesFutureLayoutScaffold, false);
  assert.equal(
    collectAllNodes(completedBase.replayCanvasData)
      .some((candidate) => String(candidate.id || '').startsWith('__babel_future_layout_')),
    false
  );
});

test('successive retained trees compile without mutating inputs or sharing mutable snapshots', () => {
  let tree;
  const stages = [];
  for (let i = 0; i < 24; i++) {
    const word = leaf(`w${i}`, 'N', `word${i}`, { tokenIndex: i, surfaceSpan: [i, i + 1] });
    tree = tree ? node(`p${i}`, 'XP', [tree, word]) : word;
    stages.push({ statement: `Add ${i}`, stageRecord: 'Structural test.', relations: [], workspaceForest: [tree] });
  }
  const freeze = object => {
    Object.values(object).filter(value => value && typeof value === 'object').forEach(freeze);
    return Object.freeze(object);
  };
  freeze(stages);
  const sentence = Array.from({ length: 24 }, (_, i) => `word${i}`).join(' ');
  const steps = compile(stages, sentence);
  assert.deepEqual(compile(stages, sentence), steps);
  const records = steps.filter(step => step.replayKind === 'macro');
  assert.equal(records.length, stages.length);
  for (const [i, step] of records.entries()) {
    assert.ok(step.replayVisibleNodeIds.includes(`w${i}`));
    if (i < 23) assert.equal(step.replayVisibleNodeIds.includes(`w${i + 1}`), false);
    assert.equal(findNode(step.replayCanvasData, 'w0').word, 'word0');
  }
  findNode(records[0].replayCanvasData, 'w0').word = 'edited snapshot';
  assert.equal(findNode(records.at(-1).replayCanvasData, 'w0').word, 'word0');
  assert.equal(stages[0].workspaceForest[0].word, 'word0');
});

test('a later invalid future scaffold retains the earlier valid reservation', () => {
  const word = leaf('nominal_word', 'N', 'Mia');
  const nominal = node('nominal', 'NP', [word]);
  const adjunct = leaf('adjunct', 'Adv', 'here');
  const attached = node('phrase', 'XP', [nominal, adjunct]);
  // The final forest retains both detached roots, but moves an existing child
  // outside its current parent without authorizing a future occurrence.
  const changed = node('outer', 'YP', [node('phrase', 'XP', [
    node('nominal', 'NP', []), adjunct, word
  ])]);
  const stage = workspaceForest => ({ statement: 'Current state', stageRecord: 'Structural control.', relations: [], workspaceForest });
  const stages = [stage([nominal, adjunct]), stage([attached]), stage([changed])];
  const original = structuredClone(stages);
  const steps = compile(stages, 'Mia here');
  const firstRecord = steps.find(step => step.replayFrameIndex === 0 && step.replayKind === 'macro');
  assert.equal(firstRecord.replayUsesFutureLayoutScaffold, true);
  assert.equal(findNode(firstRecord.replayCanvasData, 'outer'), null);
  assert.equal(findNode(firstRecord.replayCanvasData, 'phrase').replayLayoutOnly, true);
  assert.deepEqual(findNode(firstRecord.replayCanvasData, 'nominal').children.map(child => child.id), ['nominal_word']);
  assert.equal(firstRecord.replayVisibleNodeIds.includes('phrase'), false);
  assert.deepEqual(stages, original);
});

test('future silent parents do not mute selected words before their phrase exists', () => {
  const words = [leaf('det', 'D', 'which'), leaf('noun', 'N', 'book')];
  const phrase = node('phrase', 'DP', words, { lineageId: 'nominal' });
  const high = node('high', 'DP', [leaf('high_det', 'D', 'which'), leaf('high_noun', 'N', 'book')], { lineageId: 'nominal' });
  const stage = (workspaceForest, relations = []) => ({ statement: 'Authored state', stageRecord: '', workspaceForest, relations });
  const stages = [stage(words), stage([phrase]), stage([node('cp', 'CP', [high,
    node('phrase', 'DP', words, { lineageId: 'nominal', silent: true })])], [
    { relation: 'Internal Merge', anchors: { lowerCopy: 'phrase', higherOccurrence: 'high' }, priorAnchors: { source: 'phrase' } }
  ])];
  const original = structuredClone(stages);
  const steps = compile(stages, 'which book');
  let checked = 0;
  for (const step of steps.filter(step => step.replayFrameIndex === 0)) {
    const visible = new Set(step.replayVisibleNodeIds);
    for (const leaf of d3.hierarchy(step.replayCanvasData).leaves()) {
      if (!visible.has(leaf.data.id) || !['which', 'book'].includes(leaf.data.word)) continue;
      checked++;
      assert.ok(isPronouncedHierLeaf(leaf), `${leaf.data.word} must retain current pronunciation`);
    }
  }
  assert.ok(checked > 0);
  const lower = d3.hierarchy(steps.at(-1).replayCanvasData).descendants().find(n => n.data.id === 'phrase');
  assert.ok(lower.leaves().every(leaf => !isPronouncedHierLeaf(leaf)), 'authored phrase silence still applies');
  assert.deepEqual(stages, original);
});

test('a later wrapper around one selected head does not strand other heads in temporary workspace slots', () => {
  const select = (id, label) => node(id, label, [], { silent: true });
  const v = select('light', 'v'), t = select('tense', 'T'), c = select('clause', 'C');
  const verb = leaf('verb', 'V', 'read', { lineageId: 'read' });
  const object = leaf('object', 'D', 'it');
  const vp = node('vp', 'VP', [verb, object]);
  const voice = head => node('voice', 'vP', [head, vp]);
  const tense = head => node('tp', 'TP', [t, voice(head)]);
  const complex = node('complex', 'v', [leaf('raised', 'V', 'read', { lineageId: 'read' }), v]);
  const stage = workspaceForest => ({ statement: 'The workspace advances.', stageRecord: 'The selected heads join in order.',
    relations: [], workspaceForest });
  for (const reverse of [false, true]) {
    const forests = [[verb, object, v, t, c], [vp, v, t, c], [voice(v), t, c],
      [voice(complex), t, c], [tense(complex), c], [node('cp', 'CP', [c, tense(complex)])]];
    const stages = forests.map(f => stage(reverse ? [...f].reverse() : f));
    const original = structuredClone(stages);
    const steps = compile(stages, 'read it');
    const records = steps.filter(step => step.replayKind === 'macro');
    const reference = layoutPositions(records[2].replayCanvasData);
    for (const step of steps.filter(step => step.replayFrameIndex < 3)) {
      const layout = layoutPositions(step.replayCanvasData);
      for (const id of ['light', 'tense', 'clause', 'verb', 'object']) {
        if (step.replayVisibleNodeIds.includes(id)) assert.deepEqual(layout.get(id), reference.get(id), id);
      }
      for (const id of ['cp', 'tp', 'complex', 'raised']) {
        assert.ok(!step.replayVisibleNodeIds.includes(id), `${id} remains future-only`);
      }
      assert.equal(findNode(step.replayCanvasData, 'tp')?.children[0].id, 'tense',
        'T reserves its first merge slot, not an arbitrary detached position');
      assert.equal(findNode(step.replayCanvasData, 'cp')?.children[0].id, 'clause');
      assert.equal(findNode(step.replayCanvasData, 'light')?.children?.length || 0, 0,
        'a future complex cannot change the selected head before its own stage');
    }
    assert.deepEqual(stageTreeLayoutSize(steps, 0, 1600, 1000), stageTreeLayoutSize(steps, 2, 1600, 1000));
    assert.deepEqual(stages, original);
  }
});
