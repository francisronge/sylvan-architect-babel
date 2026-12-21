import assert from 'node:assert/strict';
import test from 'node:test';

import { buildDerivationReplayPlan } from '../derivationReplayPlan.js';
import { prepareReplay } from '../replay/prepareReplay.ts';
import { displayTreeForAnalysis } from '../replay/finalForest.ts';
import { normalizeParseBundle } from '../server/babelParser/parseNormalization.js';
import { parseModelJson } from '../server/babelParser/modelJson.js';
import { buildSystemInstruction, buildDerivationStagesInstruction } from '../server/babelParser/systemInstruction.js';
import { buildParseContentsPrompt } from '../server/babelParser/prompts.js';

const buildCurrentContractPayload = () => ({
  derivationStages: [
    {
      statement: 'The noun Mia enters the derivation.',
      stageRecord: 'Lexical selection introduces the proper noun Mia, which projects a noun phrase that will serve as the external argument of the predicate.',
      relations: [],
      workspaceForest: [
        {
          id: 'np_mia',
          label: 'NP',
          children: [
            {
              id: 'n_mia',
              label: 'N',
              children: [
                { id: 'leaf_mia', label: 'Mia', word: 'Mia', tokenIndex: 0, children: [] }
              ]
            }
          ]
        }
      ]
    },
    {
      statement: 'The intransitive verb laughed projects a verb phrase.',
      stageRecord: 'The unergative verb laughed is selected and projects a verb phrase; its single theta role is assigned to the external argument position, which the noun phrase Mia will occupy.',
      relations: [],
      workspaceForest: [
        { refId: 'np_mia' },
        {
          id: 'vp_laughed',
          label: 'VP',
          children: [
            {
              id: 'vbar_laughed',
              label: "V'",
              children: [
                {
                  id: 'v_laughed',
                  label: 'V',
                  children: [
                    { id: 'leaf_laughed', label: 'laughed', word: 'laughed', tokenIndex: 1, children: [] }
                  ]
                }
              ]
            }
          ]
        }
      ]
    },
    {
      statement: 'Tense combines with the verb phrase.',
      stageRecord: 'A finite past tense head selects the verb phrase as its complement, projecting the inflectional layer that licenses the subject position of the clause.',
      relations: [],
      workspaceForest: [
        { refId: 'np_mia' },
        {
          id: 'tbar_1',
          label: "T'",
          children: [
            { id: 't_past', label: 'T', children: [{ id: 'leaf_t', label: '∅', children: [] }] },
            { refId: 'vp_laughed' }
          ]
        }
      ]
    },
    {
      statement: 'The subject occupies the specifier of TP and the clause converges.',
      stageRecord: 'The noun phrase Mia merges as the specifier of the tense projection, and the tense head bears an open agreement relation to that subject; the derivation converges with the surface order Mia laughed.',
      relations: [
        {
          relation: 'bespoke-open-agreement',
          anchors: {
            'unbounded-probe-role': 't_past',
            'bespoke-goal-role': 'np_mia'
          },
          priorAnchors: {
            'earlier-probe-role': 't_past',
            'earlier-goal-role': 'np_mia'
          },
          values: {
            notation: '[uφ]',
            outcome: ['valued', 'NOM']
          }
        }
      ],
      workspaceForest: [
        {
          id: 'tp_root',
          label: 'TP',
          children: [{ refId: 'np_mia' }, { refId: 'tbar_1' }]
        }
      ]
    }
  ]
});

test('both frameworks select the theory and share the open derivation contract without theoretical coaching', () => {
  for (const framework of ['xbar', 'minimalism']) {
    const instruction = buildSystemInstruction(framework);
    const frameworkInstruction = instruction.slice(0, instruction.indexOf('\n\n'));
    assert.match(frameworkInstruction, framework === 'xbar'
      ? /X-bar Theory and Government and Binding Theory/
      : /^Analyze the exact input within the Minimalist Program\.$/);
    assert.doesNotMatch(frameworkInstruction, /endocentric|binary|one or two children|Attach overt words|bar-level prime|X-bar shells/);
    assert.equal(instruction.slice(frameworkInstruction.length + 2), buildDerivationStagesInstruction(framework));
    assert.doesNotMatch(instruction, /\b(?:examples?|walked|went|rootGo|Replay)\b|the display's/i);
  }
});

test('Minimalism is the default framework, only X-bar names a projection among the construction events, only Minimalism names its label notation, and the frameworks differ in the stage-record focus sentence', () => {
  assert.equal(buildSystemInstruction(), buildSystemInstruction('minimalism'));
  // Bare Phrase Structure has no bar levels; a label comes from Merge.
  assert.doesNotMatch(buildSystemInstruction('minimalism'), /projection/i);
  assert.match(buildSystemInstruction('xbar'), /adding a projection/);
  // Bare Phrase Structure is named once, in the label field, never in the task line.
  assert.equal(buildSystemInstruction('minimalism').match(/Bare Phrase Structure/g).length, 1);
  assert.doesNotMatch(buildSystemInstruction('xbar'), /Bare Phrase Structure/);
  // Only X-bar names the copy-or-trace choice; either stays open in both.
  assert.match(buildSystemInstruction('xbar'), /including its choice of copy or trace representation\./);
  assert.doesNotMatch(buildSystemInstruction('minimalism'), /\btrace\b/);
  // Only X-bar may record a level of representation such as D-structure as one stage.
  assert.match(buildSystemInstruction('xbar'), /A stage may establish a complete structure at once, such as a level of representation the analysis distinguishes\./);
  assert.doesNotMatch(buildSystemInstruction('minimalism'), /complete structure at once|level of representation/);
  const [xbarRest, minimalismRest] = ['xbar', 'minimalism'].map(framework => buildDerivationStagesInstruction(framework)
    .replace(/from the workspace states: [^.]+\./, 'from the workspace states: EVENTS.')
    .replace(/Label each node [^,]+, preserving/, 'Label each node NOTATION, preserving')
    .replace(/Explain the choices [^.]+\./, 'FOCUS.')
    .replace(/according to the analysis(, including its choice of copy or trace representation)?\./, 'according to the analysis REPRESENTATION.')
    .replace(/described in stageRecord\.( A stage may establish a complete structure at once, such as a level of representation the analysis distinguishes\.)? The last/, 'described in stageRecord. LEVELS The last'));
  assert.equal(minimalismRest, xbarRest, 'the frameworks share every other sentence of the contract');
});

test('the model-facing contract specifies the framework and exact input without prompting for verdicts', () => {
  for (const framework of ['xbar', 'minimalism']) {
    const instruction = buildSystemInstruction(framework);
    assert.match(instruction, /^Analyze the exact input within /);
    assert.equal(instruction.split('Analyze').length - 1, 1);
    assert.match(instruction, /The last stage contains the completed analysis of the input\./);
    assert.match(instruction, /statement: a nonblank, concise stage caption naming what the stage establishes\. It is the short heading for this stage, so do not use it as the full explanation\./);
    assert.match(instruction, /stageRecord: a nonblank prose string giving the fuller explanation .* It is the stage detail shown beneath the caption\./);
    const relationsInstruction = instruction.split('\nRelations\n')[1].split('\nInput words\n')[0];
    assert.match(relationsInstruction, /Relation names, anchor roles, and value-entry names are open; choose them to describe this analysis\./);
    assert.doesNotMatch(instruction, /\b(?:ungrammatical|illicit|grammaticality|judgment|convergence)\b/i);
    assert.match(instruction, /In the final stage, read the pronounced terminals in tree order: they spell out the input sentence exactly once, in order, ignoring letter case, whitespace and punctuation\. Where a realization group covers terminals, its text is read in their place, starting where the first of them stands\./);
    assert.doesNotMatch(instruction, /Without groups|claims its own stretches|remaining pronounced terminals/);
    assert.match(instruction, /You decide where words begin and end; Babel checks the spelling character by character\./);
    assert.doesNotMatch(instruction, /tokenIndex|tokenIndices|input token/i);
  }
});

test('sentence requests carry only the sentence, preserving quoted, multiline and multilingual input as data', () => {
  for (const sentence of ['Which book did John buy?', 'She said "yes".\nThen left.', 'איזה ספר קנתה נועה?']) {
    const request = buildParseContentsPrompt(sentence, 'xbar', 'gpt');
    assert.ok(request.startsWith('Sentence: '));
    assert.equal(JSON.parse(request.slice('Sentence: '.length)), sentence);
    assert.equal(request.split('\n').length, 1, 'no token list follows the sentence');
    assert.equal(buildParseContentsPrompt(sentence, 'minimalism', 'claude'), request);
  }
});

test('normalizes ordinary derivations without adding optional realization groups', () => {
  const bundle = normalizeParseBundle(
    buildCurrentContractPayload(),
    'xbar',
    'Mia laughed.',
    'gemini',
    true,
    { payloadIntegrityFlags: [] }
  );

  assert.equal(bundle.analyses.length, 1);
  const analysis = bundle.analyses[0];

  assert.equal(analysis.derivationStages.length, 4);
  analysis.derivationStages.forEach((stage) => {
    assert.deepEqual(Object.keys(stage), [
      'statement',
      'stageRecord',
      'relations',
      'workspaceForest'
    ]);
    assert.equal(typeof stage.statement, 'string');
    assert.equal(typeof stage.stageRecord, 'string');
    assert.ok(Array.isArray(stage.relations));
    assert.ok(Array.isArray(stage.workspaceForest));
  });

  assert.equal(analysis.derivationStages[3].relations[0].relation, 'bespoke-open-agreement');
  assert.deepEqual(analysis.derivationStages[3].relations[0].anchors, {
    'unbounded-probe-role': 't_past',
    'bespoke-goal-role': 'np_mia'
  });
  assert.deepEqual(analysis.derivationStages[3].relations[0].priorAnchors, {
    'earlier-probe-role': 't_past',
    'earlier-goal-role': 'np_mia'
  });
  assert.deepEqual(analysis.derivationStages[3].relations[0].values, {
    notation: '[uφ]',
    outcome: ['valued', 'NOM']
  });
  assert.deepEqual(
    analysis.derivationStages.map((stage) => stage.stageRecord),
    buildCurrentContractPayload().derivationStages.map((stage) => stage.stageRecord)
  );
  assert.equal(analysis.provenance.treeSource, 'derivationStages');
  const replayPlan = buildDerivationReplayPlan({ derivationStages: analysis.derivationStages });
  assert.equal(replayPlan.stages.length, 4);
  assert.equal(replayPlan.stages[0].stepId, 'stage-1');
  assert.equal(
    replayPlan.stages[3].relationSteps[0].relation,
    'bespoke-open-agreement'
  );
  assert.deepEqual(
    replayPlan.stages[3].macroStep.workspaceForest,
    analysis.derivationStages[3].workspaceForest
  );
  assert.deepEqual(Object.keys(analysis).sort(), [
    'derivationStages',
    'finalForest',
    'provenance',
    'tree'
  ]);
});

test('rejects derivation stages that add an unsupported authored field', () => {
  const payload = buildCurrentContractPayload();
  payload.derivationStages = payload.derivationStages.map((stage, index) => ({
    ...stage,
    compilerHint: `stage-${index + 1}`
  }));

  assert.throws(
    () => normalizeParseBundle(
      payload,
      'xbar',
      'Mia laughed.',
      'gemini',
      true,
      { payloadIntegrityFlags: [] }
    ),
    (error) => error?.code === 'BAD_MODEL_RESPONSE'
  );
});

test('rejects a top-level array at JSON ingress', () => {
  assert.throws(
    () => parseModelJson(JSON.stringify([buildCurrentContractPayload()])),
    (error) => error?.code === 'BAD_MODEL_RESPONSE'
  );
});

test('preserves every distinct analysis in the strict ambiguity envelope', () => {
  const payload = buildCurrentContractPayload();
  const bundle = normalizeParseBundle(
    { analyses: [payload, payload, payload] },
    'xbar',
    'Mia laughed.',
    'gemini',
    true,
    { payloadIntegrityFlags: [] }
  );

  assert.equal(bundle.analyses.length, 3);
  assert.equal(bundle.ambiguityDetected, true);
});

test('keeps the complete final forest instead of substituting an earlier tree', () => {
  const payload = buildCurrentContractPayload();
  payload.derivationStages.push({
    statement: 'The final authored state is split and has not converged.',
    stageRecord: 'The final state still contains separate nominal and verbal workspaces.',
    relations: [],
    workspaceForest: [
      { refId: 'np_mia' },
      { refId: 'vp_laughed' }
    ]
  });

  const analysis = normalizeParseBundle(
    payload, 'xbar', 'Mia laughed.', 'gemini', true, { payloadIntegrityFlags: [] }
  ).analyses[0];
  assert.deepEqual(analysis.finalForest.map((root) => root.id), ['np_mia', 'vp_laughed']);
  assert.equal(analysis.tree, undefined);
});

test('keeps the existing surface-mismatch result for a split final stage with different words', () => {
  const payload = buildCurrentContractPayload();
  payload.derivationStages.push({
    statement: 'The final authored state is split and changes the input words.',
    stageRecord: 'The final state contains Noa and the earlier verbal workspace as separate objects.',
    relations: [],
    workspaceForest: [
      {
        id: 'np_noa',
        label: 'NP',
        children: [{ id: 'n_noa', label: 'N', word: 'Noa', tokenIndex: 0, children: [] }]
      },
      { refId: 'vp_laughed' }
    ]
  });

  assert.throws(
    () => normalizeParseBundle(
      payload,
      'xbar',
      'Mia laughed.',
      'gemini',
      true,
      { payloadIntegrityFlags: [] }
    ),
    (error) => {
      assert.equal(error.code, 'BAD_MODEL_RESPONSE');
      assert.equal(error.failure.ruleId, 'SURFACE_ORDER_EXACT');
      return true;
    }
  );
});

test('a spoken repair can retain the abandoned word beside the complete clause', () => {
  const first = { id: 'first_the', label: 'D', word: 'The', tokenIndex: 0, children: [] };
  const clause = { id: 'ip', label: 'IP', children: [
    { id: 'subject', label: 'DP', children: [
      { id: 'second_the', label: 'D', word: 'the', tokenIndex: 1, children: [] },
      { id: 'dog', label: 'N', word: 'dog', tokenIndex: 2, children: [] }
    ] },
    { id: 'slept', label: 'V', word: 'slept', tokenIndex: 3, children: [] }
  ] };
  const payload = { derivationStages: [
    { statement: 'The first word is uttered.', stageRecord: 'The initial determiner is present.',
      relations: [], workspaceForest: [first] },
    { statement: 'A restart forms a clause.', stageRecord: 'The first determiner remains outside the completed clause.',
      relations: [{ relation: 'speech-repair replacement', anchors: { abandoned: 'first_the', restart: 'second_the' } }],
      workspaceForest: [{ refId: 'first_the' }, clause] }
  ] };
  const analysis = normalizeParseBundle(payload, 'xbar', 'The the dog slept.', 'gemini', true).analyses[0];
  assert.deepEqual(analysis.finalForest.map(root => root.id), ['first_the', 'ip']);
  assert.equal(analysis.tree, undefined);
  assert.equal(displayTreeForAnalysis(analysis).children.length, 2);
  const replay = prepareReplay({ derivationStages: analysis.derivationStages,
    sentence: 'The the dog slept.', includePlayback: true });
  assert.equal(replay.playbackSteps.filter(step => step.replayKind === 'relation').length, 1);
  assert.equal(replay.playbackSteps.at(-1).workspaceAfter.length, 2);

  const missingWord = structuredClone(payload);
  missingWord.derivationStages[1].workspaceForest[1].children[0].children.pop();
  assert.throws(() => normalizeParseBundle(missingWord, 'xbar', 'The the dog slept.', 'gemini', true),
    error => error.failure.ruleId === 'SURFACE_ORDER_EXACT');
  const brokenReference = structuredClone(payload);
  brokenReference.derivationStages[1].workspaceForest[0].refId = 'unknown';
  assert.throws(() => normalizeParseBundle(brokenReference, 'xbar', 'The the dog slept.', 'gemini', true),
    error => error.failure.ruleId === 'DERIVATION_WORKSPACE_VALID');
});
