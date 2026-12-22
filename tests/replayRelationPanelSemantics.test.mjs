import assert from 'node:assert/strict';
import test from 'node:test';
import { adaptDerivationStagesForReplay } from '../replay/authoredFrames.ts';
import { buildPlaybackStepsFromDerivationFrames } from '../replay/replayCompiler.ts';
import { buildReplaySupportLines } from '../replay/replayPanel.ts';
import { getActiveReplayRelationLinks, stepRepresentsMovement } from '../replay/movementLinks.ts';
import { buildDerivationReplayPlan } from '../derivationReplayPlan.js';
import { loadTsx } from './helpers/loadTsx.mjs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const leaf = (id, label, word) => ({ id, label, word, children: [] });
const node = (id, label, children = []) => ({ id, label, children });

const canvas = node('cp', 'CP', [
  node('dp_high', 'DP', [leaf('d_high', 'D', 'Which'), leaf('n_high', 'N', 'book')]),
  node('tp', 'TP', [
    leaf('t_probe', 'T', '[uφ]'),
    node('vp', 'VP', [
      node('dp_goal', 'DP', [leaf('d_goal', 'D', 'the'), leaf('n_goal', 'N', 'girls')]),
      node('dp_low', 'DP', [leaf('d_low', 'D', 't₁')])
    ])
  ])
]);

const relationLink = ({ relation, relationIndex, anchors, renderFamily, trajectoryKind, values }) => ({
  relation,
  authoredRelationKey: `0:${relationIndex}`,
  anchors,
  renderFamily,
  trajectoryKind,
  values,
  operation: 'Relation'
});

const relationStep = ({ relation, relationIndex, links }) => ({
  operation: relation,
  replayKind: 'relation',
  replayRelationIdentity: { stageIndex: 0, relationIndex },
  targetNodeId: '',
  targetLabel: relation,
  sourceLabels: [],
  replayCanvasData: canvas,
  replayRelationLinks: links
});

test('movement relation moments alone receive Source and Landing support lines', () => {
  const step = relationStep({
    relation: 'AbarMove',
    relationIndex: 0,
    links: [relationLink({
      relation: 'AbarMove',
      relationIndex: 0,
      anchors: [
        { role: 'lowerCopy', nodeId: 'dp_low' },
        { role: 'pronouncedCopy', nodeId: 'dp_high' }
      ],
      renderFamily: 'trajectory',
      trajectoryKind: 'phrasal'
    })]
  });
  step.sourceNodeIds = ['dp_low'];
  step.sourceLabels = ['t₁'];
  step.targetNodeId = 'dp_high';
  step.targetLabel = 'Which book';

  assert.equal(stepRepresentsMovement(step), true);
  assert.deepEqual(
    buildReplaySupportLines(step).map(({ label }) => label),
    ['Source', 'Landing']
  );
});

test('a moment without links of its own does not borrow an earlier same-named relation\'s link', () => {
  // A later stage restates the movement with an anchor that resolves to
  // nothing; the persisting earlier link is that stage's, not this moment's.
  const earlier = relationLink({
    relation: 'AbarMove',
    relationIndex: 0,
    anchors: [{ role: 'lowerCopy', nodeId: 'dp_low' }, { role: 'pronouncedCopy', nodeId: 'dp_high' }],
    renderFamily: 'trajectory',
    trajectoryKind: 'phrasal'
  });
  const step = { ...relationStep({ relation: 'AbarMove', relationIndex: 0, links: [earlier] }),
    replayRelationIdentity: { stageIndex: 1, relationIndex: 0 } };
  assert.deepEqual(getActiveReplayRelationLinks(step), []);
  assert.ok(!buildReplaySupportLines(step).some(({ label }) => ['Source', 'Landing'].includes(label)));
  // A link without an owner still matches the moment by name.
  const { authoredRelationKey, ...unowned } = earlier;
  assert.deepEqual(getActiveReplayRelationLinks({ ...step, replayRelationLinks: [unowned] }), [unowned]);
});

test('BoundingNodeCrossing uses its registered authored roles, not movement labels', () => {
  const earlierMovement = relationLink({
    relation: 'AbarMove',
    relationIndex: 0,
    anchors: [
      { role: 'lowerCopy', nodeId: 'dp_low' },
      { role: 'pronouncedCopy', nodeId: 'dp_high' }
    ],
    renderFamily: 'trajectory',
    trajectoryKind: 'phrasal'
  });
  const step = relationStep({
    relation: 'BoundingNodeCrossing',
    relationIndex: 1,
    links: [
      earlierMovement,
      relationLink({
        relation: 'BoundingNodeCrossing',
        relationIndex: 1,
        anchors: [
          { role: 'boundary', nodeId: 'tp' },
          { role: 'boundary', nodeId: 'vp' },
          { role: 'domain', nodeId: 'cp' }
        ],
        renderFamily: 'authored-anchor-link'
      })
    ]
  });

  assert.equal(stepRepresentsMovement(step), false);
  assert.deepEqual(buildReplaySupportLines(step), [
    { label: 'Domain', value: 'CP' },
    { label: 'Boundary', value: 'TP, VP' }
  ]);
});

test('compiled OperatorVariableBinding Replay preserves authored participant roles', () => {
  const tree = {
    id: 'cp_operator_variable',
    label: 'CP',
    children: [
      {
        id: 'dp_operator',
        label: 'DP',
        children: [{ id: 'd_operator', label: 'D', word: 'Which book', lineageId: 'wh-chain' }]
      },
      {
        id: 'dp_variable',
        label: 'DP',
        silent: true,
        children: [{ id: 'd_variable', label: 'D', word: 't₁', silent: true, lineageId: 'wh-chain' }]
      }
    ]
  };
  const stages = [{
    statement: 'The operator binds the object variable.',
    stageRecord: 'OperatorVariableBinding relates the operator to its variable.',
    relations: [{
      relation: 'OperatorVariableBinding',
      anchors: {
        operator: 'dp_operator',
        variable: 'dp_variable',
        traceWitness: 'd_variable',
        scopeDomain: 'cp_operator_variable'
      }
    }],
    workspaceForest: [tree]
  }];
  const frames = adaptDerivationStagesForReplay(stages);
  const plan = buildDerivationReplayPlan({ derivationStages: stages });
  const steps = buildPlaybackStepsFromDerivationFrames({
    frames,
    replayPlan: plan
  });
  const relation = steps.find((step) => (
    step.replayKind === 'relation' && step.operation === 'OperatorVariableBinding'
  ));

  assert.ok(relation);
  assert.deepEqual(
    relation.replayRelationLinks.find((link) => link.authoredRelationKey === '0:0')?.anchors,
    [
      { role: 'operator', nodeId: 'dp_operator' },
      { role: 'variable', nodeId: 'dp_variable' },
      { role: 'traceWitness', nodeId: 'd_variable' },
      { role: 'scopeDomain', nodeId: 'cp_operator_variable' }
    ]
  );
  assert.deepEqual(buildReplaySupportLines(relation), [
    { label: 'Operator', value: 'Which book' },
    { label: 'Variable', value: 't₁' },
    { label: 'Trace Witness', value: 't₁' },
    { label: 'Scope Domain', value: 'CP' }
  ]);
});

test('representative nonmovement relations retain role-faithful participants and values', () => {
  const agree = relationStep({
    relation: 'Agree',
    relationIndex: 0,
    links: [relationLink({
      relation: 'Agree',
      relationIndex: 0,
      anchors: [
        { role: 'goal', nodeId: 'dp_goal' },
        { role: 'probe', nodeId: 't_probe' }
      ],
      renderFamily: 'authored-anchor-link',
      values: { valuation: '3PL' }
    })]
  });
  assert.equal(stepRepresentsMovement(agree), false);
  assert.deepEqual(buildReplaySupportLines(agree), [
    { label: 'Probe', value: '[uφ]' },
    { label: 'Goal', value: 'the girls' },
    { label: 'valuation', value: '3PL' }
  ]);

  const phase = relationStep({
    relation: 'Phase',
    relationIndex: 0,
    links: [relationLink({
      relation: 'Phase',
      relationIndex: 0,
      anchors: [
        { role: 'edge', nodeId: 'dp_high' },
        { role: 'phase', nodeId: 'cp' }
      ],
      renderFamily: 'authored-anchor-link'
    })]
  });
  assert.deepEqual(
    buildReplaySupportLines(phase),
    [
      { label: 'Phase', value: 'CP' },
      { label: 'Edge', value: 'Which book' }
    ]
  );
});

test('an open unregistered relation keeps authored role order without semantic guessing', () => {
  const step = relationStep({
    relation: 'OpenRelationName',
    relationIndex: 0,
    links: [relationLink({
      relation: 'OpenRelationName',
      relationIndex: 0,
      anchors: [
        { role: 'firstWitness', nodeId: 'dp_high' },
        { role: 'secondWitness', nodeId: 'dp_goal' }
      ],
      renderFamily: 'authored-anchor-link'
    })]
  });

  assert.equal(step.operation, 'OpenRelationName');
  assert.equal(stepRepresentsMovement(step), false);
  assert.deepEqual(buildReplaySupportLines(step), [
    { label: 'First Witness', value: 'Which book' },
    { label: 'Second Witness', value: 'the girls' }
  ]);
});

test('one-anchor deletion evidence survives alongside an earlier movement relation', () => {
  const tree = node('tp_deletion', 'TP', [
    node('dp_high_deletion', 'DP', [leaf('d_high_deletion', 'D', 'Jane')]),
    node('vp_deletion', 'VP', [
      leaf('v_deletion', 'V', 'invite'),
      node('dp_low_deletion', 'DP', [leaf('d_low_deletion', 'D', 't₁')])
    ])
  ]);
  const stages = [
    {
      statement: 'The object remnant moves out of VP.',
      stageRecord: 'AMove introduces the remnant chain.',
      relations: [{
        relation: 'AMove',
        anchors: {
          lowerCopy: 'dp_low_deletion',
          pronouncedCopy: 'dp_high_deletion'
        }
      }],
      workspaceForest: [tree]
    },
    {
      statement: 'PF deletes VP after the remnant escapes.',
      stageRecord: 'EllipsisDeletion names VP as the silent domain.',
      relations: [{
        relation: 'EllipsisDeletion',
        anchors: { domain: 'vp_deletion' }
      }],
      workspaceForest: [tree]
    }
  ];
  const frames = adaptDerivationStagesForReplay(stages);
  const plan = buildDerivationReplayPlan({ derivationStages: stages });
  const steps = buildPlaybackStepsFromDerivationFrames({
    frames,
    replayPlan: plan
  });
  const deletion = steps.find((step) => (
    step.replayKind === 'relation' && step.operation === 'EllipsisDeletion'
  ));

  assert.ok(deletion);
  assert.ok(deletion.replayRelationLinks.some((link) => (
    link.authoredRelationKey === '1:0'
    && link.anchors?.some((anchor) => anchor.role === 'domain' && anchor.nodeId === 'vp_deletion')
  )));
  assert.deepEqual(buildReplaySupportLines(deletion), [
    { label: 'Domain', value: 'VP' }
  ]);
});

const { default: ReplayPanel } = await loadTsx('components/ReplayPanel.tsx');
const noop = () => {};
const panelCanvas = { id: 'n', label: 'N', word: 'word', children: [] };
const steps = [
  { operation: 'LexicalSelect', replayKind: 'micro', targetNodeId: 'n', targetLabel: 'word', sourceLabels: [] },
  { operation: 'Relation', replayKind: 'relation', targetNodeId: 'n', targetLabel: 'N', sourceLabels: [],
    replayCanvasData: panelCanvas, replayFrameIndex: 0, replayRelationIdentity: { stageIndex: 0, relationIndex: 0 } },
  { operation: 'Derivation', replayKind: 'macro', targetNodeId: 'n', targetLabel: 'N', sourceLabels: [],
    replayFrameIndex: 0, stageRecord: 'An authored explanation.',
    detailBlocks: [{ title: 'Stage Record', lines: ['An authored explanation.'] }] }
];
const stages = [{ statement: 'An authored statement.', stageRecord: 'An authored explanation.',
  workspaceForest: [panelCanvas],
  relations: [{ relation: 'Open relation', anchors: { bearer: 'n' }, values: { bearer: '', note: '<original>' } }] }];
const properties = (index, overrides = {}) => ({
  panelRef: { current: null }, bottom: 24, right: 32,
  currentReplayKind: steps[index].replayKind,
  activeRelationMoment: index === 1 ? { stageIndex: 0, relationIndex: 0 } : null,
  playedRelationIndicesAttribute: index > 0 ? '0' : '',
  activeStep: steps[index], playbackSteps: steps, derivationStages: stages, sentence: 'word', inputTokens: ['word'],
  activeStepIndex: index,
  canStepBackward: index > 0, canStepForward: index < 2,
  isAutoPlaying: false, isScrubbing: false,
  handlePrevStep: noop, handleNextStep: noop, handleTogglePlayback: noop,
  onFit: noop, onPause: noop, onScrubbingChange: noop, onStepChange: noop,
  ...overrides
});
const render = props => renderToStaticMarkup(React.createElement(ReplayPanel, props));
// The playback buttons are icons; each keeps its name as hidden text.
const button = (html, name) => html.match(new RegExp(`<button(?:(?!</button>).)*<span class="sr-only">${name}</span></button>`))?.[0] ?? '';

test('Replay panel retains one measured root, ownership attributes and frame controls', () => {
  const html = render(properties(1, { isAutoPlaying: true }));
  assert.equal((html.match(/data-babel-replay-panel=/g) || []).length, 1);
  assert.match(html, /data-babel-active-relation-stage-index="0"/);
  assert.match(html, /data-babel-active-relation-index="0"/);
  assert.match(html, /data-babel-played-relation-indices="0"/);
  assert.ok(button(html, 'Pause'));
  assert.match(html, /aria-label="Replay frame" min="0" max="2"/);
  assert.match(html, /value="1"/);
  assert.match(html, /<input type="range"[^>]*aria-valuetext="Replay 2\/3"/, 'the slider announces the visible Replay position');
  assert.match(html, /aria-label="Fit tree"/);
});

test('Replay start and end keep their navigation limits and scrubbing presentation', () => {
  const first = render(properties(0));
  const last = render(properties(2, { isScrubbing: true }));
  assert.match(button(first, 'Prev'), /disabled=""/);
  assert.doesNotMatch(button(first, 'Next'), /disabled=""/);
  assert.ok(button(first, 'Play'));
  assert.doesNotMatch(button(last, 'Prev'), /disabled=""/);
  assert.match(button(last, 'Next'), /disabled=""/);
  assert.ok(button(last, 'Replay'));
  assert.doesNotMatch(last, /data-babel-active-relation-index=/);
});

test('authored literals and stage explanations survive panel extraction unchanged', () => {
  const before = structuredClone({ steps, stages });
  const relation = render(properties(1));
  assert.match(relation, />Open relation<\/div>/);
  assert.match(relation, /word.*· &quot;&quot;/);
  assert.match(relation, /&lt;original&gt;/);
  assert.doesNotMatch(relation, /<original>/);
  const macro = render(properties(2));
  assert.equal((macro.match(/An authored explanation\./g) || []).length, 1);
  assert.deepEqual({ steps, stages }, before);
});

test('the stage rail has one segment per stage, sized by its steps, filled up to the current step', async () => {
  const { buildReplayStageRuns } = await import('../replay/replayPanel.ts');
  const staged = [0, 0, 0, 1, undefined, 2, 2].map((replayFrameIndex, index) => ({ ...steps[0], replayFrameIndex, replayKind: 'micro', replayRelationIdentity: undefined, targetNodeId: `n${index}` }));
  assert.deepEqual(buildReplayStageRuns(staged), [{ start: 0, count: 3 }, { start: 3, count: 2 }, { start: 5, count: 2 }],
    'a step with no stage joins the run before it');
  const html = render(properties(0, { playbackSteps: staged, activeStep: staged[4], activeStepIndex: 4, canStepForward: true }));
  const segments = [...html.matchAll(/data-babel-replay-stage-segment="(\w+)"[^>]*style="left:calc\(([\d.]+)%[^"]*"><div[^>]*style="right:(-?[\d.]+)%"/g)]
    .map(([, state, left, right]) => [state, Math.round(Number(left)), Math.min(100, Math.max(0, Math.round(100 - Number(right))))]);
  // Stage edges sit halfway between neighbouring stages' steps: (3 - 0.5) / 6 and (5 - 0.5) / 6.
  assert.deepEqual(segments, [['played', 0, 100], ['active', 42, 75], ['ahead', 75, 0]]);
  assert.match(html, /aria-valuetext="Replay 5\/7"/);
});

test('the knob is painted where the range input puts that step, so pressing it keeps the step', () => {
  const staged = [0, 0, 1, 2, 2].map(replayFrameIndex => ({ ...steps[0], replayFrameIndex, replayKind: 'micro', replayRelationIdentity: undefined }));
  staged.forEach((step, index) => {
    const html = render(properties(0, { playbackSteps: staged, activeStep: step, activeStepIndex: index }));
    const knob = html.match(/pointer-events-none[^"]*" style="left:([\d.]+)%/)?.[1];
    assert.equal(Number(knob), (index / (staged.length - 1)) * 100, `step ${index + 1}`);
  });
});

test('relation labels lowercase ordinary words and preserve syntactic abbreviations', async () => {
  const { relationLineLabel } = await import('../replay/replayPanel.ts');
  const html = render(properties(1));
  assert.match(html, />bearer<\/span>/);
  assert.deepEqual(['Theta Role', 'EPP Feature', 'vP', 'PRO Controller', 'Goal (previous stage)', 'Ποιος'].map(relationLineLabel),
    ['theta role', 'EPP feature', 'vP', 'PRO controller', 'goal (previous stage)', 'Ποιος']);
});

test('the star appears only where analyses save automatically and announces its state', () => {
  assert.equal(button(render(properties(0)), 'Star'), '', 'the internal app passes no star');
  const unkept = button(render(properties(0, { keep: { kept: false, onToggle: noop } })), 'Star');
  assert.match(unkept, /aria-pressed="false"/);
  const kept = button(render(properties(0, { keep: { kept: true, onToggle: noop } })), 'Star');
  assert.match(kept, /aria-pressed="true"/);
});
