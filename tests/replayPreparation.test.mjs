import assert from 'node:assert/strict';
import fs, { readFileSync } from 'node:fs';
import { once } from 'node:events';
import { Worker } from 'node:worker_threads';
import test from 'node:test';
import { prepareReplay } from '../replay/prepareReplay.ts';
import { startReplayPreparation } from '../replay/replayWorkerClient.ts';
import { adaptDerivationStagesForReplay } from '../replay/authoredFrames.ts';
import {
  buildAuthoredRelationLinksForFrames,
  buildMovementChainIndexCatalogueForFrames,
  createFrameRelationResolver
} from '../replay/frameRelations.ts';
import { buildPlaybackStepsFromDerivationFrames } from '../replay/replayCompiler.ts';
import { buildDerivationReplayPlan } from '../derivationReplayPlan.js';
import ts from 'typescript';
import { initialReplayStepIndex, replayStartState } from '../replay/initialReplayStep.ts';
import { selectReplayCanvas } from '../components/replayStepCanvas.ts';
import { buildRenderableCommittedCanvasData, buildRenderableDerivationCanvasData } from '../replay/replayCanvas.ts';
import { buildStageCameraBounds, buildStageCameraFit } from '../replay/stageCamera.ts';
import { normalizeParseBundle } from '../server/babelParser/parseNormalization.js';

const saved = JSON.parse(readFileSync(new URL('../fixtures/movement/saved-qualification.json', import.meta.url)));
const freeze = value => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(freeze);
  }
  return value;
};

test('preparation consumers share frozen relation recovery without mutating it', () => {
  for (const { derivationStages } of saved) {
    const frames = adaptDerivationStagesForReplay(derivationStages);
    const plan = buildDerivationReplayPlan({ derivationStages });
    const resolve = createFrameRelationResolver(frames, plan);
    const relations = frames.map((_, index) => freeze(resolve(index)));
    const snapshot = structuredClone(relations);
    const shared = index => relations[index];
    const final = frames.length - 1;
    assert.deepEqual(buildAuthoredRelationLinksForFrames({
      frames,
      replayPlan: plan,
      activeFrameIndex: final,
      forest: frames[final].workspaceForest,
      currentFrameRelationLimit: Infinity,
      frameRelations: shared
    }),
      buildAuthoredRelationLinksForFrames({
        frames,
        replayPlan: plan,
        activeFrameIndex: final,
        forest: frames[final].workspaceForest
      }));
    assert.deepEqual(buildMovementChainIndexCatalogueForFrames(frames, plan, shared),
      buildMovementChainIndexCatalogueForFrames(frames, plan));
    assert.deepEqual(buildPlaybackStepsFromDerivationFrames({
      frames,
      sentence: 'Which book did John buy?',
      replayPlan: plan,
      frameRelations: shared
    }),
      buildPlaybackStepsFromDerivationFrames({
        frames,
        sentence: 'Which book did John buy?',
        replayPlan: plan
      }));
    assert.deepEqual(relations, snapshot);
  }
});

test('worker preparation preserves all archived frames, decorations and render plans', async () => {
  const worker = new Worker(new URL('./support/replayWorkerBridge.mjs', import.meta.url));
  try {
    for (const { derivationStages } of saved) {
      const input = freeze({ derivationStages, sentence: 'Which book did John buy?', includePlayback: true });
      const prepared = prepareReplay(input);
      const reply = once(worker, 'message');
      worker.postMessage(input);
      const [message] = await reply;
      assert.deepEqual(message, { result: prepared }, 'worker transport must preserve the entire compiled result');
    }
  } finally {
    await worker.terminate();
  }
});

test('Canopy preparation keeps its plan without preparing playback, and empty input stays empty', () => {
  const input = { derivationStages: saved[0].derivationStages, sentence: 'Which book did John buy?' };
  const canopy = prepareReplay({ ...input, includePlayback: false });
  const replay = prepareReplay({ ...input, includePlayback: true });
  assert.deepEqual(canopy, { ...replay, playbackSteps: [] });
  assert.deepEqual(prepareReplay({ sentence: '', includePlayback: true }), {
    replayDerivationFrames: [], derivationReplayPlan: null, relationRenderPlan: null,
    committedDerivationVisualLinks: [],
    movementChainIndexCatalogue: { forest: [], links: [], authoredIndicesByNodeId: new Map() }, playbackSteps: []
  });
});

const fakeWorker = () => ({
  onmessage: null, onerror: null, onmessageerror: null, sent: [], terminated: 0,
  postMessage(input) { this.sent.push(structuredClone(input)); },
  terminate() { this.terminated++; }
});
const job = (worker = fakeWorker(), create = () => worker) => {
  const ready = [], errors = [];
  const input = { derivationStages: [], sentence: '', includePlayback: true };
  const cancel = startReplayPreparation(input, result => ready.push(result), error => errors.push(error), create);
  return { worker, ready, errors, input, cancel };
};

test('a preparation completes once and releases its worker', () => {
  const { worker, ready, errors, input, cancel } = job();
  assert.deepEqual(worker.sent, [input]);
  const handler = worker.onmessage;
  const result = prepareReplay(input);
  handler({ data: { result } });
  handler({ data: { result } });
  cancel();
  assert.deepEqual(ready, [result]);
  assert.deepEqual(errors, []);
  assert.equal(worker.terminated, 1);
  assert.equal(worker.onmessage, null);
});

test('cancelling a superseded preparation rejects late results and errors', () => {
  const old = job(), next = job();
  const message = old.worker.onmessage, failure = old.worker.onerror;
  old.cancel();
  message({ data: { result: prepareReplay(old.input) } });
  failure({ message: 'late', preventDefault() {} });
  next.worker.onmessage({ data: { result: prepareReplay(next.input) } });
  assert.equal(old.ready.length, 0);
  assert.equal(old.errors.length, 0);
  assert.equal(old.worker.terminated, 1);
  assert.equal(next.ready.length, 1);
  assert.equal(next.worker.terminated, 1);
});

for (const failure of ['startup', 'post', 'compile', 'runtime', 'decode', 'missing result']) {
  test(`worker ${failure} failure is reported once and can be retried`, () => {
    const worker = fakeWorker();
    if (failure === 'post') worker.postMessage = () => { throw new Error('cannot clone'); };
    const state = job(worker, () => {
      if (failure === 'startup') throw new Error('cannot start');
      return worker;
    });
    if (failure === 'compile') worker.onmessage({ data: { error: 'compile failed' } });
    if (failure === 'runtime') worker.onerror({ message: 'runtime failed', preventDefault() {} });
    if (failure === 'decode') worker.onmessageerror({});
    if (failure === 'missing result') worker.onmessage({ data: {} });
    state.cancel();
    assert.equal(state.errors.length, 1);
    assert.equal(state.ready.length, 0);
    assert.equal(worker.terminated, failure === 'startup' ? 0 : 1);
    const retry = job();
    retry.worker.onmessage({ data: { result: prepareReplay(retry.input) } });
    assert.equal(retry.ready.length, 1);
    assert.equal(retry.errors.length, 0);
  });
}

const source = readFileSync(new URL('../components/AsyncTreeVisualizer.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('AsyncTreeVisualizer.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const body = parsed.statements.filter(node => !ts.isImportDeclaration(node) && !ts.isExportAssignment(node) && !ts.isExportDeclaration(node))
  .map(node => node.getText(parsed)).join('\n');
const code = ts.transpile(body + '\nreturn PreparedTreeVisualizer;', { target: ts.ScriptTarget.ES2023, jsx: ts.JsxEmit.React });

// Deterministic hook scheduling lets a new input render before effect cleanup,
// and lets worker completions arrive in either order without browser timing.
const mount = () => {
  const slots = [], effects = [], jobs = [];
  let cursor = 0;
  const useState = initial => {
    const index = cursor++;
    if (!(index in slots)) slots[index] = typeof initial === 'function' ? initial() : initial;
    return [slots[index], value => { slots[index] = typeof value === 'function' ? value(slots[index]) : value; }];
  };
  const useRef = initial => useState(() => ({ current: initial }))[0];
  const changed = (previous, next) => !previous || next.some((value, index) => !Object.is(value, previous[index]));
  const useMemo = (create, deps) => {
    const index = cursor++;
    if (changed(slots[index]?.deps, deps)) slots[index] = { deps, value: create() };
    return slots[index].value;
  };
  const useEffect = (create, deps) => {
    const index = cursor++;
    if (changed(slots[index]?.deps, deps)) effects.push(() => {
      slots[index]?.cleanup?.();
      slots[index] = { deps, cleanup: create() };
    });
  };
  const start = (input, ready, error) => {
    const job = { input, ready, error, cancelled: false };
    jobs.push(job);
    return () => { job.cancelled = true; };
  };
  const React = { createElement: (type, props, ...children) => ({ type, props, children }) };
  const component = new Function('React', 'useEffect', 'useMemo', 'useRef', 'useState', 'TreeVisualizer', 'startReplayPreparation', 'shownDerivation', 'LoadingMark', 'ViewFailure', code)(
    React, useEffect, useMemo, useRef, useState, 'tree', start, analysis => analysis, 'loading-mark', 'view-failure'
  );
  return { jobs, render: props => { cursor = 0; return component(props); }, flush: () => { while (effects.length) effects.shift()(); } };
};

test('loading never exposes an old analysis, including before effect cleanup', () => {
  const app = mount(), first = { data: { id: 'a' }, derivationStages: [], animated: true, sentence: 'A' };
  assert.notEqual(app.render(first).type, 'tree');
  app.flush();
  const result = { playbackSteps: ['A'] };
  app.jobs[0].ready(result);
  assert.equal(app.render(first).props.preparedReplay, result);
  const second = { ...first, data: { id: 'b' }, derivationStages: [], sentence: 'B' };
  assert.notEqual(app.render(second).type, 'tree');
  app.flush();
  assert(app.jobs[0].cancelled);
  app.jobs[0].ready(result);
  assert.notEqual(app.render(second).type, 'tree');
  app.jobs[1].ready({ playbackSteps: ['B'] });
  assert.equal(app.render(second).props.data, second.data);
});

test('Canopy and Replay share the chosen camera across asynchronous preparation', () => {
  const app = mount(), canopy = { data: { id: 'a' }, derivationStages: [], animated: false };
  app.render(canopy); app.flush(); app.jobs[0].ready({ playbackSteps: [] });
  const camera = app.render(canopy).props.manualCameraState;
  camera.current = { transform: { x: 30, y: 40, k: 0.5 } };
  const replay = { ...canopy, animated: true };
  assert.notEqual(app.render(replay).type, 'tree');
  app.flush(); app.jobs[1].ready({ playbackSteps: ['frame'] });
  assert.equal(app.render(replay).props.manualCameraState, camera);
  const glyph = app.render({ ...replay, abstractionMode: true });
  app.flush();
  assert.equal(app.jobs.length, 2, 'display-only changes must not recompile Replay');
  assert.equal(glyph.props.manualCameraState, camera);
});

test('preparation failures expose retry and keep stale results hidden during retry', () => {
  const app = mount(), props = { derivationStages: [], animated: true };
  app.render(props); app.flush(); app.jobs[0].error(new Error('failed'));
  const failed = app.render(props);
  assert.equal(failed.type, 'view-failure');
  assert.equal(failed.props.error.message, 'failed');
  failed.props.onRetry();
  assert.notEqual(app.render(props).type, 'tree');
  app.flush(); assert(app.jobs[0].cancelled);
  app.jobs[1].ready({ playbackSteps: ['frame'] });
  assert.equal(app.render(props).type, 'tree');
});

const steps = [
  { replayKind: 'micro' },
  { replayKind: 'relation', replayRelationIdentity: { stageIndex: 0, relationIndex: 0 } },
  { replayKind: 'relation', replayRelationIdentity: { stageIndex: 1, relationIndex: 0 } },
  { replayKind: 'relation', replayRelationIdentity: { stageIndex: 1, relationIndex: 1 } },
  { replayKind: 'macro', replayRelationIdentity: { stageIndex: 1, relationIndex: 1 } }
];

test('ordinary Replay keeps its first frame when no initial relation is requested', () => {
  assert.equal(initialReplayStepIndex(steps), 0);
  assert.equal(initialReplayStepIndex([]), 0);
});

test('saved Replay position restores structural steps and clamps to the current schedule', () => {
  assert.equal(initialReplayStepIndex(steps, undefined, 3), 3);
  assert.equal(initialReplayStepIndex(steps, undefined, 999), 4);
  assert.equal(initialReplayStepIndex([], undefined, 3), 0);
  assert.equal(initialReplayStepIndex(steps, undefined, -1), 0);
  assert.equal(initialReplayStepIndex(steps, undefined, NaN), 0);
  assert.equal(initialReplayStepIndex(steps, undefined, 1.5), 0);
});

test('initial relation selection distinguishes authored stages and relation order', () => {
  assert.equal(initialReplayStepIndex(steps, { stageIndex: 0, relationIndex: 0 }), 1);
  assert.equal(initialReplayStepIndex(steps, { stageIndex: 1, relationIndex: 0 }), 2);
  assert.equal(initialReplayStepIndex(steps, { stageIndex: 1, relationIndex: 1 }), 3);
});

test('absent or invalid initial moments return to the first frame, never Stage Record', () => {
  assert.equal(initialReplayStepIndex(steps, { stageIndex: 2, relationIndex: 0 }), 0);
  assert.equal(initialReplayStepIndex(steps, { stageIndex: -1, relationIndex: 0 }), 0);
  assert.equal(initialReplayStepIndex(steps, { stageIndex: 1, relationIndex: NaN }), 0);
  assert.equal(initialReplayStepIndex([steps[4]], { stageIndex: 1, relationIndex: 1 }), 0);
  assert.equal(initialReplayStepIndex([], { stageIndex: 1, relationIndex: 0 }), 0);
});

test('playable review resets preserve the requested frame and explicit autoplay preference', () => {
  for (const initialStepIndex of [0, 2]) for (const autoPlay of [false, true]) {
    assert.deepEqual(replayStartState({ animated: true, autoPlay, stepCount: 4, initialStepIndex }),
      { stepIndex: initialStepIndex, isPlaying: autoPlay });
  }
});

test('static or empty review resets stay at frame zero and cannot start playback', () => {
  for (const [animated, stepCount] of [[false, 4], [true, 0], [false, 0]]) {
    for (const autoPlay of [false, true]) {
      assert.deepEqual(replayStartState({ animated, autoPlay, stepCount, initialStepIndex: 2 }),
        { stepIndex: 0, isPlaying: false });
    }
  }
});

const fixture = JSON.parse(fs.readFileSync(new URL('../fixtures/raw/mia-laughed.xbar.json', import.meta.url), 'utf8'));
const emptyStage = { statement: 'Nothing has entered the derivation.', stageRecord: 'The workspace is empty.',
  relations: [], workspaceForest: [] };

const replayWithEmptyFirstStage = () => {
  const payload = structuredClone(fixture.payload);
  payload.derivationStages = [emptyStage, ...payload.derivationStages];
  const bundle = normalizeParseBundle(payload, fixture.framework, fixture.sentence, fixture.modelRoute, true,
    { payloadIntegrityFlags: [] });
  const stages = bundle.analyses[0].derivationStages;
  return { stages, replay: prepareReplay({ derivationStages: stages, sentence: fixture.sentence,
    inputTokens: bundle.inputTokens, includePlayback: true }) };
};

const schedule = () => ({ stages: [], steps: new Map() });
const cameraInput = (replay, stageIndex) => ({ steps: replay.playbackSteps, stageIndex, stepIndex: undefined,
  plan: replay.relationRenderPlan, width: 1200, height: 800, includeOverlays: true, plaqueSchedule: schedule(), plaqueLayout: new Map() });
// The app's call: the shared stage camera fit, with every measure key present.
const fit = (replay, stageIndex, forest) => buildStageCameraFit({ steps: replay.playbackSteps, stageIndex, stepIndex: undefined,
  completedCanvas: buildRenderableDerivationCanvasData(forest), plan: replay.relationRenderPlan, width: 1200, height: 800,
  plaqueSchedule: schedule(), measurePlaqueText: undefined, measureCategoryText: undefined, measureTreeInk: undefined,
  treeLabelRuns: undefined, measureTreeLabel: undefined });

test('normalization accepts an empty workspace before the final stage, and Replay plays it', () => {
  const { stages, replay } = replayWithEmptyFirstStage();
  assert.deepEqual(stages[0].workspaceForest, []);
  assert.equal(replay.playbackSteps[0].replayFrameIndex, 0);
});

test('an empty active stage contributes no stage camera bounds instead of throwing', () => {
  const { replay } = replayWithEmptyFirstStage();
  const forest = replay.replayDerivationFrames[0].workspaceForest;
  // The historical call framed a null canvas.
  assert.throws(() => buildStageCameraBounds({ ...cameraInput(replay, 0),
    completedCanvas: buildRenderableDerivationCanvasData(forest) }), TypeError);
  assert.deepEqual(fit(replay, 0, forest), { bounds: null, containment: null, picture: null });
});

test('a stage with syntax keeps its existing camera bounds', () => {
  const { replay } = replayWithEmptyFirstStage();
  const forest = replay.replayDerivationFrames[1].workspaceForest;
  const expected = buildStageCameraBounds({ ...cameraInput(replay, 1),
    completedCanvas: buildRenderableDerivationCanvasData(forest) });
  assert.ok(expected);
  assert.deepEqual(fit(replay, 1, forest).bounds, expected);
});

const canvasFor = (replay, step, data) => selectReplayCanvas({ usesDerivationFrames: true, animated: true,
  stepCanvas: step.replayCanvasData, activeForest: replay.replayDerivationFrames[step.replayFrameIndex].workspaceForest,
  committedCanonicalCanvas: buildRenderableCommittedCanvasData(data),
  committedDerivationCanvas: buildRenderableDerivationCanvasData(replay.replayDerivationFrames.at(-1).workspaceForest), data });

test('an empty stage step paints an empty canvas, not the committed tree', () => {
  const { stages, replay } = replayWithEmptyFirstStage();
  const data = buildRenderableDerivationCanvasData(stages.at(-1).workspaceForest);
  const [emptyStep, ...laterSteps] = replay.playbackSteps;
  // Without its own canvas or visible ids, the old fallback painted the whole final tree here.
  assert.equal(emptyStep.replayCanvasData, null);
  assert.deepEqual(emptyStep.replayVisibleNodeIds, []);
  assert.equal(canvasFor(replay, emptyStep, data), null);
  for (const step of laterSteps) assert.equal(canvasFor(replay, step, data), step.replayCanvasData);
});
