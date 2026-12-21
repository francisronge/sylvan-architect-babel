import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import fs from 'node:fs';
import { build } from 'esbuild';
import {
  inspectFailedOutput,
  inspectFailedPayload,
  drawableInspectionForest
} from '../services/failedOutputInspection.ts';
import { inspectDerivationWorkspaces } from '../server/babelParser/derivationCompiler.js';
import { createRawOutputArtifact, createFailure } from '../server/babelParser/validationErrors.js';
import { createFailureRecord } from '../server/babelParser/failureRecord.js';
import { prepareReplay } from '../replay/prepareReplay.ts';
import { visiblePlanFrameItems } from '../replay/relations/relationFrame.ts';
import {
  diagnosticFinalStage,
  diagnosticReplayStages,
  diagnosticReplayProjection,
  duplicateStageNodeIds,
  inspectionStageDisplay
} from '../contractQualification/diagnosticReplay.ts';
import { createTreeBankBundleSnapshot } from '../services/treeBankSnapshot.js';
import { adaptDerivationStagesForReplay } from '../replay/authoredFrames.ts';
import { buildRenderableDerivationCanvasData } from '../replay/replayCanvas.ts';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const node = (id, children = [], extra = {}) => ({ id, label: 'X', children, ...extra });
const stage = (forest, relations = []) => ({ statement: 'Authored state', stageRecord: 'An unchanged explanation.', relations, workspaceForest: forest });
const raw = payload => createRawOutputArtifact(JSON.stringify(payload));

for (const [label, stages] of [
  ['references', [stage([node('a')]), stage([node('parent', [{ refId: 'a' }])])]],
  ['duplicate IDs and ambiguous anchors', [stage([node('same'), node('same')], [{ relation: 'Agree', anchors: { goal: 'same' } }])]],
  ['invalid node field and unavailable reference', [stage([node('bad', [], { word: 4 })]), stage([{ refId: 'missing' }])]],
  ['invalid relation and realization fields', [stage([node('a')], [null, { relation: 'Agree', anchors: { goal: 9 } }]), { ...stage([node('b')]), realizations: [{ nodeIds: ['b'], tokenIndices: 'wrong' }] }]],
  ['invalid stage shape', [null, {}, stage([node('ok')])]],
  ['conflicting duplicate reference bodies', [stage([node('same'), node('same', [], { label: 'Y' })]), stage([{ refId: 'same' }])]]
]) {
  test(`browser inspection matches canonical server diagnostics: ${label}`, async () => {
    const payload = { analyses: [{ derivationStages: stages }] };
    const original = structuredClone(payload);
    const inspected = await inspectFailedOutput(raw(payload));
    const expected = inspectDerivationWorkspaces(stages, { analysisIndex: 0, sentence: '', fieldPath: '$.analyses[0]' });
    const actual = inspected.analyses[0].stages.map(({ drawingIssue, ...entry }) => entry);
    assert.deepEqual(actual, expected);
    assert.deepEqual(payload, original);
  });
}

test('inspection preserves the exact raw text and every analysis, including unreadable alternatives', async () => {
  const text = '  {"analyses":[{"derivationStages":[]},null,{"unexpected":"unchanged"}]} \n';
  const result = await inspectFailedOutput(createRawOutputArtifact(text));
  assert.equal(result.rawText, text);
  assert.equal(result.analyses.length, 3);
  assert.equal(result.analyses[1].authoredAnalysis, null);
  assert.equal(result.analyses[1].replayStages, null);
  assert.deepEqual(result.payload, JSON.parse(text));
});

test('retained incomplete, corrupted, invalid UTF-8, and malformed bytes are never repaired or drawn', async () => {
  const artifact = raw({ analyses: [] });
  await assert.rejects(inspectFailedOutput({ ...artifact, truncated: true }), /capped copy/);
  await assert.rejects(inspectFailedOutput({ ...artifact, retainedByteLength: 2 }), /length/);
  await assert.rejects(inspectFailedOutput({ ...artifact, sha256: '0'.repeat(64) }), /hash/);
  await assert.rejects(inspectFailedOutput({ ...artifact, data: '%%' }), /decoded/);
  await assert.rejects(inspectFailedOutput(createRawOutputArtifact(Buffer.from([0xc3, 0x28]))), /UTF-8/);
  await assert.rejects(inspectFailedOutput(createRawOutputArtifact('{"analyses":[')), /No text was repaired/);
  await assert.rejects(inspectFailedOutput(raw([])), /JSON object/);
});

test('drawable projection ignores renderer-only injected fields while preserving original node fields', () => {
  const forest = [node('one', [], { word: 'book', tokenIndex: 0, aliasIds: ['other'], replayOrigin: { displayId: 'other' }, unrelated: 'unchanged' })];
  const original = structuredClone(forest);
  const drawable = drawableInspectionForest(forest);
  assert.equal(drawable[0].word, 'book');
  assert.equal(drawable[0].tokenIndex, 0);
  assert.equal(drawable[0].aliasIds, undefined);
  assert.equal(drawable[0].replayOrigin, undefined);
  assert.deepEqual(forest, original);
  assert.equal(drawableInspectionForest([node('bad', [], { silent: 'false' })]), null);
});

test('duplicate occurrences are shown separately and ambiguous relation claims stay neutral', async () => {
  const payload = { derivationStages: [stage([node('same', [], { word: 'one' }), node('same', [], { word: 'two' }), node('probe')], [
    { relation: 'Agree', anchors: { probe: 'probe', goal: 'same' }, values: { features: 'plural' } }
  ])] };
  const analysis = (await inspectFailedOutput(raw(payload), 'one two')).analyses[0];
  assert.equal(analysis.stages[0].workspaceForest[0].id, 'same');
  assert.equal(analysis.ambiguousRelationCount, 1);
  assert.notEqual(analysis.replayStages[0].workspaceForest[0].id, analysis.replayStages[0].workspaceForest[1].id);
  assert.equal(analysis.replayStages[0].relations[0].anchors.goal, 'same');
  assert.ok(analysis.replayStages[0].relations[0].relationContractFailure);
  const replay = prepareReplay({ derivationStages: analysis.replayStages, sentence: 'one two', includePlayback: true });
  assert.equal(replay.playbackSteps.filter(step => step.replayKind === 'relation').length, 1);
});

test('an output the spelling check cannot read keeps its diagnostic and withholds Replay when it has groups', async () => {
  const payload = { derivationStages: [{ ...stage([node('one', [], { word: 'one' })]), realizations: [{ nodeIds: ['missing'], text: 'one' }] }] };
  const analysis = (await inspectFailedOutput(raw(payload), 'one')).analyses[0];
  assert.match(analysis.replayIssue, /could not read this analysis \(Stage 1 group 0 names missing/);
  assert.equal(analysis.replayStages, null);
  assert.equal(analysis.stages[0].workspaceForest[0].id, 'one');
});

test('malformed relation fields stay in raw evidence and receive a neutral diagnostic Replay moment', async () => {
  const claim = { relation: 'Agree', anchors: { goal: 4 }, values: { feature: ['plural'] } };
  const payload = { derivationStages: [stage([node('one')], [claim])] };
  const analysis = (await inspectFailedOutput(raw(payload))).analyses[0];
  assert.deepEqual(analysis.authoredAnalysis.derivationStages[0].relations[0], claim);
  assert.deepEqual(analysis.replayStages[0].relations[0].relationContractFailure.raw, claim);
  assert.deepEqual(analysis.replayStages[0].relations[0].anchors, {});
});

test('missing original sentence blocks realization Replay without hiding readable stages', async () => {
  const payload = { derivationStages: [{ ...stage([node('one', [], { word: 'book' })]), realizations: [{ nodeIds: ['one'], tokenIndices: [0] }] }] };
  const analysis = (await inspectFailedOutput(raw(payload))).analyses[0];
  assert.equal(analysis.replayStages, null);
  assert.match(analysis.replayIssue, /original input sentence/);
  assert.equal(analysis.stages[0].workspaceForest[0].word, 'book');
});

test('server failure envelopes keep their exact byte caps and value hashes after pure extraction', () => {
  const small = { failureClass: 'contract_misunderstanding', ruleId: 'R', stageIndex: 2, fieldPath: '$.x', offendingValue: 'hello' };
  assert.deepEqual(createFailure(small), createFailureRecord(small));
  const large = createFailure({ ...small, offendingValue: 'x'.repeat(70_000) });
  assert.equal(large.offendingValue.kind, 'value_too_large_for_inline_error');
  assert.equal(large.offendingValue.byteLength, 70_000);
  assert.match(large.offendingValue.sha256, /^[a-f0-9]{64}$/);
  assert.deepEqual(createFailure({ offendingValue: undefined }).offendingValue, { kind: 'missing' });
});

test('browser inspection dependency graph contains no Node or provider runtime', async () => {
  const result = await build({ entryPoints: ['services/failedOutputInspection.ts'], bundle: true, platform: 'browser', format: 'esm', write: false, metafile: true, logLevel: 'silent' });
  const paths = Object.keys(result.metafile.inputs);
  assert.ok(!paths.some(path => /contractQualification|parseRoutes|modelRuntime|routeConfig|validationErrors\.js/.test(path)));
  assert.ok(paths.includes('server/babelParser/authoredWorkspace.js'));
});

test('existing malformed Hindi output keeps all authored copies in app inspection', async () => {
  const fixture = JSON.parse(fs.readFileSync(new URL('../fixtures/replay-regressions/hindi-duplicate-workspace.json', import.meta.url), 'utf8'));
  const payload = { derivationStages: fixture.stages.map(entry => entry.authoredStage) };
  const result = inspectFailedPayload(payload, JSON.stringify(payload), fixture.sentence, fixture.inputTokens);
  assert.equal(result.analyses[0].stages.length, 6);
  assert.equal(result.analyses[0].replayStages.length, 6);
  const replay = prepareReplay({ derivationStages: result.analyses[0].replayStages, sentence: fixture.sentence, inputTokens: fixture.inputTokens, includePlayback: true });
  assert.ok(replay.playbackSteps.length > 6);
});

test('tiny repeated references cannot allocate an unbounded diagnostic forest', async () => {
  const stages = [stage([node('n0')])];
  for (let index = 1; index < 30; index++) stages.push(stage([node(`n${index}`, [{ refId: `n${index - 1}` }, { refId: `n${index - 1}` }])]));
  const payload = { analyses: [{ derivationStages: stages }, { derivationStages: stages }] };
  const artifact = raw(payload);
  assert.ok(artifact.byteLength < 20_000, 'a small source can imply over a billion expanded occurrences');
  const original = JSON.stringify(payload);
  const result = await inspectFailedOutput(artifact);
  let totalDrawn = 0;
  const count = forest => { const pending = [...forest]; while (pending.length) { const current = pending.pop(); totalDrawn++; pending.push(...current.children); } };
  for (const analysis of result.analyses) {
    assert.equal(analysis.replayStages, null);
    analysis.stages.forEach(entry => { if (entry.workspaceForest) count(entry.workspaceForest); });
    assert.ok(analysis.stages.some(entry => entry.diagnostics.some(issue => issue.ruleId === 'INSPECTION_WORKSPACE_LIMIT')));
    assert.deepEqual(analysis.authoredAnalysis.derivationStages, stages);
  }
  assert.ok(totalDrawn <= 10_000, 'one expanded occurrence budget covers every analysis');
  assert.equal(JSON.stringify(payload), original);
  assert.equal(result.rawText, original);
});

test('a shallow raw reference chain stops before expanded depth becomes unsafe', async () => {
  const stages = [stage([node('n0')])];
  for (let index = 1; index < 150; index++) stages.push(stage([node(`n${index}`, [{ refId: `n${index - 1}` }])]));
  const payload = { derivationStages: stages };
  const result = await inspectFailedOutput(raw(payload));
  const analysis = result.analyses[0];
  const limited = analysis.stages.find(entry => entry.diagnostics.some(issue => issue.ruleId === 'INSPECTION_WORKSPACE_LIMIT' && /depth/.test(issue.message)));
  assert.ok(limited);
  assert.equal(limited.stageIndex, 128);
  assert.equal(limited.workspaceForest, null);
  assert.equal(analysis.replayStages, null);
  assert.deepEqual(analysis.authoredAnalysis, payload);
  assert.ok(analysis.stages[127].workspaceForest, 'preceding bounded authored states remain inspectable');
  const serverInspection = inspectDerivationWorkspaces(stages.slice(0, 130));
  assert.ok(serverInspection[129].workspaceForest, 'ordinary server inspection remains uncapped by browser limits');
  assert.ok(serverInspection.every(entry => !entry.diagnostics.some(issue => issue.ruleId === 'INSPECTION_WORKSPACE_LIMIT')));
});

test('raw deeply nested data is refused before recursive inspection starts', async () => {
  let root = node('leaf');
  for (let index = 0; index < 200; index++) root = node(`p${index}`, [root]);
  await assert.rejects(inspectFailedOutput(raw({ derivationStages: [stage([root])] })), /deeply nested/);
});

test('reference reuse cannot multiply large extra fields beyond the inspection budget', async () => {
  const metadata = 'abcdefghij';
  const first = node('source', [], { extra: Array(30_000).fill(metadata) });
  const stages = [stage([first]), stage(Array.from({ length: 30 }, () => ({ refId: 'source' })))];
  const analysis = (await inspectFailedOutput(raw({ derivationStages: stages }))).analyses[0];
  assert.equal(analysis.stages[0].workspaceForest[0].extra.length, 30_000);
  assert.equal(analysis.stages[1].workspaceForest, null);
  assert.ok(analysis.stages[1].diagnostics.some(issue => issue.ruleId === 'INSPECTION_WORKSPACE_LIMIT' && /node fields/.test(issue.message)));
  assert.deepEqual(analysis.authoredAnalysis.derivationStages, stages);
});

test('unknown original input does not invent realization index errors', async () => {
  const payload = { derivationStages: [{ ...stage([node('one', [], { word: 'book' })]), realizations: [{ nodeIds: ['one'], tokenIndices: [3] }] }] };
  const withoutInput = (await inspectFailedOutput(raw(payload))).analyses[0];
  assert.equal(withoutInput.replayStages, null);
  assert.match(withoutInput.replayIssue, /original input sentence/);
  assert.deepEqual(withoutInput.stages[0].diagnostics, []);
  const withTokens = (await inspectFailedOutput(raw(payload), '', ['one', 'two', 'three', 'book'])).analyses[0];
  assert.ok(!withTokens.stages[0].diagnostics.some(issue => /outside|out of range/.test(issue.message)));
  const withShortTokens = (await inspectFailedOutput(raw(payload), 'book', ['book'])).analyses[0];
  assert.ok(withShortTokens.stages[0].diagnostics.length > 0, 'the tokens the model was sent still check token positions');
  const sentenceOnly = (await inspectFailedOutput(raw(payload), 'book')).analyses[0];
  assert.deepEqual(sentenceOnly.stages[0].diagnostics, [], 'a sentence alone is never segmented again in the browser');
});

const leaf = (id, word) => node(id, [], { word });
const japanese = '花子が読んだ。';
const spelledAnalysis = (text = '読んだ') => ({ derivationStages: [{
  ...stage([node('tp', [leaf('subj', '花子'), leaf('ga', 'が'), node('vp', [leaf('v', '読む'), leaf('t', 'た')])])]),
  realizations: [{ nodeIds: ['v', 't'], text }]
}] });

test('a spell-out output that spells the sentence is inspected in converted form over its derived word list', async () => {
  const payload = { analyses: [spelledAnalysis()] };
  const original = structuredClone(payload);
  const result = await inspectFailedOutput(raw(payload), japanese);
  assert.deepEqual(result.inputTokens, ['花子', 'が', '読んだ']);
  const [analysis] = result.analyses;
  assert.equal(analysis.replayIssue, undefined);
  assert.deepEqual(analysis.replayStages[0].realizations, [{ nodeIds: ['v', 't'], tokenIndices: [2] }]);
  assert.ok(!analysis.stages[0].diagnostics.some(issue => issue.ruleId === 'DERIVATION_REALIZATION_SHAPE'));
  // The stage view shows what the model wrote, with its text group.
  assert.deepEqual(analysis.stages[0].authoredStage, original.analyses[0].derivationStages[0]);
  assert.deepEqual(analysis.authoredAnalysis, original.analyses[0]);
  const replay = prepareReplay({ derivationStages: analysis.replayStages, sentence: japanese, inputTokens: result.inputTokens, includePlayback: true });
  assert.ok(replay.playbackSteps.length > 1);
  assert.deepEqual(payload, original);
});

test('an analysis that fails the spelling check keeps its stages but has no word list or diagnostic Replay', async () => {
  const payload = { analyses: [spelledAnalysis(), spelledAnalysis('読んだX')] };
  const original = structuredClone(payload);
  const result = await inspectFailedOutput(raw(payload), japanese);
  // The word list comes from the analysis that spells the sentence.
  assert.deepEqual(result.inputTokens, ['花子', 'が', '読んだ']);
  const failed = result.analyses[1];
  assert.equal(failed.replayStages, null);
  assert.match(failed.replayIssue, /does not spell the sentence .* no word list for diagnostic Replay/);
  // Inspected without its realization groups: their text is not an index error.
  assert.ok(!failed.stages[0].diagnostics.some(issue => /realization/i.test(issue.ruleId ?? '')));
  assert.deepEqual(failed.stages[0].workspaceForest[0].children[0].word, '花子');
  assert.deepEqual(failed.stages[0].authoredStage, original.analyses[1].derivationStages[0]);
  assert.deepEqual(result.analyses[0].replayStages[0].realizations, [{ nodeIds: ['v', 't'], tokenIndices: [2] }]);
  const none = await inspectFailedOutput(raw({ analyses: [spelledAnalysis('読んだX')] }), japanese);
  assert.equal(none.inputTokens, undefined);
  assert.deepEqual(payload, original);
});

test('one analysis with a stray token address does not make its spelled siblings legacy', async () => {
  const stray = spelledAnalysis();
  stray.derivationStages[0].workspaceForest[0].children[0].tokenIndex = 0;
  const payload = { analyses: [spelledAnalysis(), stray] };
  const original = structuredClone(payload);
  const result = await inspectFailedOutput(raw(payload), japanese);
  assert.deepEqual(result.inputTokens, ['花子', 'が', '読んだ']);
  const [valid, malformed] = result.analyses;
  assert.equal(valid.replayIssue, undefined);
  assert.deepEqual(valid.replayStages[0].realizations, [{ nodeIds: ['v', 't'], tokenIndices: [2] }]);
  assert.equal(malformed.replayStages, null);
  assert.match(malformed.replayIssue, /tokenIndex/);
  assert.deepEqual(payload, original);
});

test('an older output with token addresses keeps the supplied word list', async () => {
  const payload = { derivationStages: [{ ...stage([node('np', [node('one', [], { word: 'book', tokenIndex: 0 })])]),
    realizations: [{ nodeIds: ['one'], tokenIndices: [0] }] }] };
  const original = structuredClone(payload);
  const result = await inspectFailedOutput(raw(payload), 'book', ['book']);
  assert.deepEqual(result.inputTokens, ['book']);
  const [analysis] = result.analyses;
  assert.deepEqual(analysis.replayStages[0].realizations, [{ nodeIds: ['one'], tokenIndices: [0] }]);
  assert.deepEqual(analysis.stages[0].authoredStage, original.derivationStages[0]);
  // Without a supplied list, an older output still never gets one segmented in the browser.
  assert.equal((await inspectFailedOutput(raw(payload), 'book')).inputTokens, undefined);
  assert.deepEqual(payload, original);
});

describe('Diagnostic stage inspection', () => {
  const node = (id, children = []) => ({ id, label: 'X', children });
  const inspectedStage = (workspaceForest) => ({
    authoredStage: {
      statement: 'An authored state.',
      stageRecord: 'Its original explanation.',
      relations: [],
      workspaceForest
    },
    workspaceForest
  });

  test('duplicate stage IDs include nested and separate-root collisions without changing syntax', () => {
    const forest = [
      node('first-root', [node('repeated')]),
      node('other-root', [node('first-root'), node('repeated')]),
      node('repeated'),
      node(''),
      node('')
    ];
    const original = structuredClone(forest);
    const originalNodes = [forest[0], forest[0].children[0], forest[1].children[0]];

    assert.deepEqual(duplicateStageNodeIds(forest).sort(), ['first-root', 'repeated']);
    assert.deepEqual(forest, original);
    assert.strictEqual(forest[0], originalNodes[0]);
    assert.strictEqual(forest[0].children[0], originalNodes[1]);
    assert.strictEqual(forest[1].children[0], originalNodes[2]);
    assert.deepEqual(duplicateStageNodeIds(null), []);
    assert.deepEqual(duplicateStageNodeIds([]), []);
  });

  test('occurrence IDs may persist across valid stages in diagnostic Replay', () => {
    const stages = [
      inspectedStage([node('persistent')]),
      inspectedStage([node('new-parent', [node('persistent')])])
    ];
    const original = structuredClone(stages);
    const replay = diagnosticReplayStages(stages);

    assert.equal(replay.length, 2);
    assert.strictEqual(replay[0].workspaceForest, stages[0].workspaceForest);
    assert.strictEqual(replay[1].workspaceForest, stages[1].workspaceForest);
    assert.strictEqual(diagnosticFinalStage(stages), stages[1]);
    assert.deepEqual(stages, original);
  });

  test('a duplicate middle stage remains replayable without collapsing its authored occurrences', () => {
    const duplicateFirst = node('duplicate');
    const duplicateSecond = node('duplicate');
    const stages = [
      inspectedStage([node('initial')]),
      inspectedStage([node('parent', [duplicateFirst]), duplicateSecond]),
      inspectedStage([node('final')])
    ];
    const original = structuredClone(stages);

    const replay = diagnosticReplayStages(stages);
    assert.equal(replay.length, 3);
    assert.equal(replay[1].workspaceForest.length, 2);
    assert.deepEqual(duplicateStageNodeIds(replay[1].workspaceForest), []);
    assert.strictEqual(diagnosticFinalStage(stages), stages[2]);
    assert.deepEqual(stages, original);
    assert.strictEqual(stages[1].workspaceForest[0].children[0], duplicateFirst);
    assert.strictEqual(stages[1].workspaceForest[1], duplicateSecond);
    assert.equal(duplicateFirst.id, 'duplicate');
    assert.equal(duplicateSecond.id, 'duplicate');
  });

  test('final-stage inspection never substitutes an earlier drawable stage', () => {
    const earlier = inspectedStage([node('earlier')]);
    for (const finalForest of [null, [], [node('duplicate'), node('duplicate')]]) {
      const stages = [earlier, inspectedStage(finalForest)];
      const original = structuredClone(stages);
      assert.equal(diagnosticFinalStage(stages), null);
      assert.deepEqual(stages, original);
    }
    assert.equal(diagnosticFinalStage([]), null);
  });

  test('duplicate authored occurrences receive unique display positions without repairing the record', () => {
    const subtree = { ...node('shared', [{ ...node('word'), word: 'book', tokenIndex: 0 }]), lineageId: 'books' };
    const forest = [node('parent', [subtree]), structuredClone(subtree), node('inspection:1')];
    const original = structuredClone(forest);
    const display = inspectionStageDisplay(forest);
    assert.deepEqual(display.duplicateIds, ['shared', 'word']);
    assert.deepEqual(duplicateStageNodeIds(display.forest), []);
    assert.equal(display.forest.length, 3);
    assert.equal(display.forest[0].children[0].children[0].word, 'book');
    assert.equal(display.forest[1].children[0].tokenIndex, 0, 'the repeated pronunciation remains visible');
    assert.deepEqual(display.identities.filter(item => item.authoredId === 'shared').map(item => item.position), ['1.1', '2']);
    assert.deepEqual(inspectionStageDisplay(forest), display, 'display identities are deterministic');
    assert.deepEqual(duplicateStageNodeIds(diagnosticReplayStages([inspectedStage(forest)])[0].workspaceForest), [], 'Replay uses distinct display occurrences without repairing the raw IDs');
    display.forest[1].children[0].word = 'changed by painter';
    assert.deepEqual(forest, original);
  });

  test('unambiguous inspection retains authored IDs and is detached from the source', () => {
    const forest = [node('one', [{ ...node('two'), silent: true, word: 'book' }])];
    const display = inspectionStageDisplay(forest);
    assert.deepEqual(display.forest, forest);
    assert.notStrictEqual(display.forest[0], forest[0]);
    assert.deepEqual(display.identities, []);
    assert.deepEqual(inspectionStageDisplay(null).forest, []);
  });

  test('saved Hindi gets ordinary Replay through all six authored states, including both Stage 4 copies', () => {
    const record = JSON.parse(fs.readFileSync(new URL('../fixtures/replay-regressions/hindi-duplicate-workspace.json', import.meta.url), 'utf8'));
    const original = structuredClone(record);
    const projection = diagnosticReplayProjection(record.stages);
    assert.equal(projection.stages.length, 6);
    assert.equal(projection.ambiguousRelations.length, 0, 'the actual Hindi relations occur after the duplicated state');
    const [standalone, inside] = [projection.stages[3].workspaceForest[1], projection.stages[3].workspaceForest[2].children[0]];
    assert.notEqual(standalone.id, inside.id);
    assert.equal(projection.stages[4].workspaceForest[0].children[1].children[0].id, inside.id,
      'the copy already inside lowerV keeps its drawing identity when upperV is added');
    for (const [stageIndex, stage] of projection.stages.entries()) {
      assert.deepEqual(duplicateStageNodeIds(stage.workspaceForest), []);
      const authoredByDisplay = new Map(projection.identities.filter(item => item.stageIndex === stageIndex).map(item => [item.displayId, item.authoredId]));
      const authored = node => ({ ...node, id: authoredByDisplay.get(node.id) ?? node.id,
        ...(node.children ? { children: node.children.map(authored) } : {}) });
      assert.deepEqual(stage.workspaceForest.map(authored), record.stages[stageIndex].workspaceForest,
        'the projection changes drawing IDs only, never syntax, order, words, or pronunciation');
    }
    const replay = prepareReplay({ derivationStages: projection.stages, sentence: record.sentence,
      inputTokens: record.inputTokens, includePlayback: true });
    assert.ok(replay.playbackSteps.length > 6);
    assert.deepEqual([...new Set(replay.playbackSteps.map(step => step.sourceFrameIndex))], [0, 1, 2, 3, 4, 5]);
    const fourth = replay.playbackSteps.findLast(step => step.sourceFrameIndex === 3);
    const ids = new Set();
    const visit = node => { if (node.id) ids.add(node.id); node.children?.forEach(visit); };
    visit(fourth.replayCanvasData);
    assert.ok(ids.has(standalone.id) && ids.has(inside.id), 'both completed copies reach the real Replay canvas');
    assert.deepEqual(replay.playbackSteps.filter(step => step.replayKind === 'relation').map(step => step.replayRelationIdentity), [
      { stageIndex: 4, relationIndex: 0 }, { stageIndex: 4, relationIndex: 1 }, { stageIndex: 5, relationIndex: 0 }
    ]);
    assert.ok(!replay.playbackSteps.some(step => /movement/i.test(step.operation)), 'duplicate display IDs must not invent a movement');
    assert.deepEqual(record, original);
  });

  test('ambiguous current and prior targets get neutral relation moments without choosing a duplicate', () => {
    const duplicated = [{ ...node('same'), word: 'one' }, { ...node('same'), word: 'two' }, node('probe')];
    const first = inspectedStage(duplicated);
    first.authoredStage.relations = [{ relation: 'Agree', anchors: { probe: 'probe', goal: 'same' }, values: { features: 'plural' } }];
    const second = inspectedStage([node('same'), node('probe')]);
    second.authoredStage.relations = [{ relation: 'Unfamiliar continuity', anchors: { current: 'same' }, priorAnchors: { earlier: 'same' } }];
    const original = structuredClone([first, second]);
    const projection = diagnosticReplayProjection([first, second]);
    assert.equal(projection.ambiguousRelations.length, 2);
    assert.equal(projection.stages[0].relations[0].anchors.goal, 'same');
    assert.ok(projection.stages[0].workspaceForest.every(item => item.id !== 'same'));
    assert.equal(projection.stages[1].relations[0].priorAnchors.earlier, 'same');
    assert.deepEqual(projection.stages[0].relations[0].relationContractFailure.raw, first.authoredStage.relations[0]);
    const replay = prepareReplay({ derivationStages: projection.stages, sentence: 'one two', includePlayback: true });
    assert.equal(replay.playbackSteps.filter(step => step.replayKind === 'relation').length, 2);
    for (let stageIndex = 0; stageIndex < 2; stageIndex++) {
      const marks = visiblePlanFrameItems(replay.relationRenderPlan, stageIndex, new Set([0]), 0);
      assert.ok(marks.some(item => item.kind === 'fallback' && item.relationRef.stageIndex === stageIndex));
      assert.ok(marks.every(item => item.kind === 'fallback'), 'no specialized claim is drawn from an ambiguous reference');
    }
    assert.deepEqual([first, second], original);
  });

  test('display identity allocation reserves authored identifiers and stays deterministic', () => {
    const stages = [inspectedStage([node('shared'), node('shared'), node('inspection-replay:shared:1')])];
    const projection = diagnosticReplayProjection(stages);
    assert.deepEqual(duplicateStageNodeIds(projection.stages[0].workspaceForest), []);
    assert.deepEqual(diagnosticReplayProjection(stages), projection);
    assert.equal(projection.stages[0].workspaceForest[2].id, 'inspection-replay:shared:1');
  });
});

test('an explicitly empty workspace is not replaced by the previous stage', () => {
  const stages = [
    { statement: 'First', stageRecord: 'One object.', relations: [], workspaceForest: [{ id: 'a', label: 'X', children: [] }] },
    { statement: 'Second', stageRecord: 'No objects.', relations: [], workspaceForest: [] }
  ];
  const original = structuredClone(stages);
  const frames = adaptDerivationStagesForReplay(stages);
  assert.deepEqual(frames[1].workspaceForest, []);
  assert.deepEqual(stages, original);
});

test('authored node IDs are not collapsed by a stage-suffix spelling convention', () => {
  const forest = ['dp_stage1', 'dp_stage3'].map(id => ({ id, label: 'DP', children: [] }));
  const canvas = buildRenderableDerivationCanvasData(forest);
  assert.deepEqual(canvas.children.map(node => node.id), forest.map(node => node.id));
});

test('Tree Bank snapshots keep only current parse artifacts without mutating the source bundle', () => {
  const bundle = {
    transientBundleField: 'not persisted',
    analyses: [
      {
        tree: { id: 'root', label: 'TP', children: [] },
        derivationStages: [],
        transientAnalysisField: 'not persisted',
        provenance: {
          treeSource: 'derivationStages',
          hasDerivationStages: false,
          transientProvenanceField: 'not persisted'
        }
      }
    ],
    ambiguityDetected: false
  };

  const snapshot = createTreeBankBundleSnapshot(bundle);
  const analysis = snapshot.analyses[0];

  assert.equal('transientBundleField' in snapshot, false);
  assert.equal('transientAnalysisField' in analysis, false);
  assert.equal('transientProvenanceField' in analysis.provenance, false);
  assert.equal(analysis.provenance.treeSource, 'derivationStages');
  assert.deepEqual(analysis.derivationStages, []);
  analysis.tree.label = 'Changed snapshot';
  assert.equal(bundle.analyses[0].tree.label, 'TP');
});

test('diagnostic Replay expands references and plays a relation from an uncommitted final forest', () => {
  const first = { id: 'first', label: 'D', word: 'The', tokenIndex: 0, children: [] };
  const second = { id: 'second', label: 'D', word: 'the', tokenIndex: 1, children: [] };
  const verb = { id: 'verb', label: 'V', word: 'slept', tokenIndex: 2, children: [] };
  const authored = [
    { statement: 'First word', stageRecord: 'The first determiner remains separate.', relations: [], workspaceForest: [first] },
    { statement: 'Two roots', stageRecord: 'The second determiner begins a clause.',
      relations: [{ relation: 'speech-repair replacement', anchors: { abandoned: 'first', replacement: 'second' } }],
      workspaceForest: [{ refId: 'first' }, { id: 'ip', label: 'IP', children: [second, verb] }] }
  ];
  const inspected = [
    { authoredStage: authored[0], workspaceForest: [first] },
    { authoredStage: authored[1], workspaceForest: [first, authored[1].workspaceForest[1]] }
  ];
  const replayStages = diagnosticReplayStages(inspected);
  assert.deepEqual(replayStages[1].workspaceForest, inspected[1].workspaceForest);
  assert.equal(replayStages[1].workspaceForest[0].id, 'first');
  const replay = prepareReplay({ derivationStages: replayStages, sentence: 'The the slept.',
    inputTokens: ['The', 'the', 'slept'], includePlayback: true });
  assert.ok(replay.playbackSteps.length > authored.length);
  assert.ok(replay.playbackSteps.some((step) => step.replayRelationIdentity?.stageIndex === 1
    && step.replayRelationIdentity.relationIndex === 0));
  assert.equal(replay.playbackSteps.at(-1).replayCanvasData.children.length, 2);
});

test('self-contained workspaces restart inspection after a break without resurrecting stale references or Replay', () => {
  const node = (id, word) => ({ id, label: 'N', word, children: [] });
  const stage = (workspaceForest, relations = []) => ({
    statement: 'Authored state', stageRecord: 'Preserved explanation', relations, workspaceForest
  });
  const stages = [
    stage([node('n', 'Old'), node('only-before-break', 'Before')]),
    stage([node('n', 'Partial update'), { refId: 'missing' }]),
    stage([{ refId: 'n' }]),
    stage([node('n', 'New')], [{ relation: 'Open', anchors: { current: 'n' }, priorAnchors: { prior: 'n' } }]),
    stage([{ refId: 'n' }]),
    stage([{ refId: 'only-before-break' }]),
    stage([node('last', 'Last')])
  ];
  const original = structuredClone(stages);
  const inspected = inspectDerivationWorkspaces(stages, { analysisIndex: 2, fieldPath: '$.analyses[2]' });
  assert.deepEqual(inspected.map(({ workspaceForest }) => workspaceForest?.[0]?.word ?? null), [
    'Old', null, null, 'New', 'New', null, 'Last'
  ]);
  assert.equal(inspected[2].blockedByStageIndex, 1);
  assert.match(inspected[2].diagnostic.message, /history.*failed at stage 2/);
  assert.equal(inspected[2].diagnostic.fieldPath, '$.analyses[2].derivationStages[2].workspaceForest[0].refId');
  assert.equal(inspected[2].diagnostic.analysisIndex, 2);
  assert.deepEqual(inspected[3].anchorChecks.map(({ status }) => status), ['resolved', 'unavailable']);
  assert.equal(inspected[4].transitionUnavailableSinceStageIndex, 1);
  assert.ok(inspected.every(({ replayStatus }) => replayStatus === 'not-compiled'));
  assert.deepEqual(inspected.map(({ authoredStage }) => authoredStage), original);
  assert.deepEqual(stages, original);
});

test('workspace inspection builds a self-contained page without altering authored content', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'babel-inspection-test-'));
  try {
    const input = path.join(directory, 'saved.json');
    const output = path.join(directory, 'index.html');
    const record = {
      kind: 'authored-workspace-inspection', rawOutput: { sha256: 'test' }, repairDiagnostics: [],
      input: { sentence: 'Mia laughed.', tokens: ['Mia', 'laughed'] },
      payload: { text: '</script><script>untrusted()</script>' },
      analyses: [{ analysisIndex: 0, stages: [{ stageIndex: 0,
        authoredStage: { statement: 'Authored stage', relations: [{ values: ['unwrapped'] }] },
        workspaceForest: [{ id: 'n', label: 'N', word: 'Mia', children: [] }]
      }] }]
    };
    const original = JSON.stringify(record);
    fs.writeFileSync(input, original);
    const result = spawnSync(process.execPath, ['scripts/buildWorkspaceInspection.mjs', output, input], {
      encoding: 'utf8', cwd: path.resolve(import.meta.dirname, '..')
    });
    assert.equal(result.status, 0, result.stderr);
    const html = fs.readFileSync(output, 'utf8');
    const embedded = html.match(/<script id="inspection-data" type="application\/json">([\s\S]*?)<\/script>/);
    assert.deepEqual(JSON.parse(embedded[1])[0].record, record);
    assert.equal(JSON.parse(embedded[1])[0].title, 'Mia laughed.');
    assert.equal(fs.readFileSync(input, 'utf8'), original);
    assert.ok(!html.includes('<script>untrusted()'));
    assert.ok(!/<script[^>]+src=/.test(html));
    assert.match(html, /connect-src 'none'/);
    assert.match(html, /data:font\//);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
