import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeParseBundle } from '../server/babelParser/parseNormalization.js';
import { inspectDerivationWorkspaces } from '../server/babelParser/derivationCompiler.js';
import { resolveSavedInputTokens } from '../server/babelParser/surfaceTokens.js';
import { convertSpelloutPayload } from '../server/babelParser/spellout.js';
import { expandPartsListAnalysis, workspaceFormOf } from '../server/babelParser/partsList.js';
import { restateAsSpellout } from './helpers/spelloutPayload.mjs';
import { fixtureRecords } from './helpers/fixtureRecords.mjs';

const normalize = (payload, sentence, framework = 'xbar', options = {}) =>
  normalizeParseBundle(structuredClone(payload), framework, sentence, 'gpt', true, { spellout: true, ...options });

/**
 * Restates a nested analysis as a parts list: each stage names its roots and
 * lists only the nodes whose own fields or child ids differ from their latest
 * earlier definition.
 */
const toPartsList = (analysis) => {
  const inspected = inspectDerivationWorkspaces(analysis.derivationStages);
  const latest = new Map();
  const derivationStages = analysis.derivationStages.map((stage, stageIndex) => {
    const forest = inspected[stageIndex].workspaceForest;
    assert.ok(forest, `stage ${stageIndex + 1} expands`);
    const nodes = [];
    const visit = (node) => {
      const { children, ...fields } = node;
      const entry = children.length ? { ...fields, children: children.map(child => child.id) } : fields;
      if (JSON.stringify(latest.get(node.id)) !== JSON.stringify(entry)) nodes.push(entry);
      latest.set(node.id, entry);
      children.forEach(visit);
    };
    forest.forEach(visit);
    const { workspaceForest: _forest, ...rest } = stage;
    const { realizations, ...fields } = rest;
    return { ...fields, workspace: forest.map(root => root.id), nodes, ...(realizations ? { realizations } : {}) };
  });
  return { ...analysis, derivationStages };
};

test('every fixture written as a parts list expands to the same workspaces and normalized Replay inputs', (t) => {
  let compared = 0;
  for (const record of fixtureRecords()) {
    const tokens = resolveSavedInputTokens(record.sentence, record.inputTokens);
    let nested;
    try {
      nested = restateAsSpellout(record.payload, record.sentence, tokens);
      if (!convertSpelloutPayload(nested, record.sentence).every(result => result.ok)) continue;
    } catch { continue; }
    let baseline;
    try { baseline = normalize(nested, record.sentence, record.framework); } catch { continue; }
    const analyses = nested.analyses || [nested];
    const partsList = analyses.map(toPartsList);
    partsList.forEach((analysis, index) => {
      assert.equal(workspaceFormOf(analysis), 'parts-list', record.label);
      const expanded = expandPartsListAnalysis(analysis);
      assert.equal(expanded.issue, undefined, `${record.label}: ${expanded.issue?.message}`);
      const forests = stages => inspectDerivationWorkspaces(stages).map(entry => entry.workspaceForest);
      assert.deepEqual(forests(expanded.analysis.derivationStages), forests(analyses[index].derivationStages), record.label);
    });
    const payload = nested.analyses ? { analyses: partsList } : partsList[0];
    const candidate = normalize(payload, record.sentence, record.framework);
    assert.deepEqual(candidate.inputTokens, baseline.inputTokens, record.label);
    const inputs = bundle => bundle.analyses.map(({ provenance, ...analysis }) => analysis);
    assert.deepEqual(inputs(candidate), inputs(baseline), record.label);
    compared += 1;
  }
  assert.ok(compared >= 80, `only ${compared} fixtures compared`);
  t.diagnostic(`${compared} fixtures compared`);
});

const stage = (workspace, nodes, extra = {}) => ({
  statement: 'A stage.', stageRecord: 'Something happens.', relations: [], workspace, nodes, ...extra
});
const laughed = [
  stage(['v'], [{ id: 'v', label: 'V', word: 'laughed' }]),
  stage(['vp'], [{ id: 'n', label: 'N', word: 'Mia' }, { id: 'vp', label: 'VP', children: ['n', 'v'] }])
];
const failureOf = (derivationStages, options = {}) => {
  let caught;
  try { normalize({ derivationStages }, 'Mia laughed.', 'xbar', options); } catch (error) { caught = error; }
  assert.ok(caught, 'the analysis is rejected');
  return caught;
};

test('a parts list carries unchanged nodes forward and replaces redefined ones', () => {
  const bundle = normalize({ derivationStages: laughed }, 'Mia laughed.');
  assert.deepEqual(bundle.inputTokens, ['Mia', 'laughed']);
  const [{ workspaceForest }] = inspectDerivationWorkspaces(laughed).slice(-1);
  assert.deepEqual(workspaceForest, [{ id: 'vp', label: 'VP', children: [
    { id: 'n', label: 'N', word: 'Mia', children: [] }, { id: 'v', label: 'V', word: 'laughed', children: [] }] }]);
  // A redefinition replaces the earlier node wherever it is reached.
  const silenced = [...laughed, stage(['vp'], [{ id: 'v', label: 'V', word: 'laughed', silent: true }])];
  const final = inspectDerivationWorkspaces(silenced).at(-1).workspaceForest;
  assert.equal(final[0].children[1].silent, true);
});

test('a child id that no stage defines is reported where it is written', () => {
  const error = failureOf([laughed[0], stage(['vp'], [{ id: 'vp', label: 'VP', children: ['n', 'v'] }])]);
  assert.equal(error.failure.ruleId, 'DERIVATION_PARTS_LIST_VALID');
  assert.equal(error.failure.fieldPath, '$.derivationStages[1].nodes[0].children[0]');
  assert.match(error.message, /Stage 2, \$\.derivationStages\[1\]\.nodes\[0\]\.children\[0\]: no node "n" is defined in this or an earlier stage\./);
});

test('a node may stand at only one position', () => {
  const twoParents = failureOf([laughed[0], stage(['vp', 'x'], [
    { id: 'n', label: 'N', word: 'Mia' }, { id: 'vp', label: 'VP', children: ['n', 'v'] }, { id: 'x', label: 'X', children: ['v'] }])]);
  assert.equal(twoParents.failure.fieldPath, '$.derivationStages[1].nodes[2].children[0]');
  assert.match(twoParents.message, /node "v" stands at two positions in this workspace: under "vp" \(\$\.derivationStages\[1\]\.nodes\[1\]\.children\[1\]\) and under "x"/);
  const rootAndChild = failureOf([laughed[0], stage(['vp', 'v'], laughed[1].nodes)]);
  assert.match(rootAndChild.message, /node "v" stands at two positions in this workspace: under "vp" .* and as a root/);
});

test('a node may not contain itself', () => {
  const error = failureOf([stage(['a'], [{ id: 'a', label: 'A', children: ['b'] }, { id: 'b', label: 'B', children: ['a'] }])]);
  assert.equal(error.failure.fieldPath, '$.derivationStages[0].nodes[1].children[0]');
  assert.match(error.message, /node "a" contains itself through its children/);
});

test('one analysis may not mix parts-list and nested stages', () => {
  const nestedStage = { statement: 'A stage.', stageRecord: 'Something happens.', relations: [],
    workspaceForest: [{ id: 'v', label: 'V', word: 'laughed', children: [] }] };
  const error = failureOf([nestedStage, laughed[1]]);
  assert.equal(error.failure.ruleId, 'DERIVATION_WORKSPACE_FORM_MIXED');
  assert.equal(error.failure.fieldPath, '$.derivationStages[0].workspaceForest');
  // Separate analyses of one response may each use either form.
  const mixedResponse = { analyses: [{ derivationStages: laughed }, { derivationStages: [{ ...nestedStage,
    workspaceForest: [{ id: 's', label: 'S', children: [{ id: 'm', label: 'N', word: 'Mia', children: [] }, nestedStage.workspaceForest[0]] }] }] }] };
  assert.equal(normalize(mixedResponse, 'Mia laughed.').analyses.length, 2);
});

test('parts-list entries are checked field by field', () => {
  const cases = [
    // A child written in place is checked where it was written.
    [[stage(['v'], [{ id: 'v', label: 'V', children: [{ id: 'w', label: '', word: 'laughed' }] }])],
      '$.derivationStages[0].nodes[0].children[0].label', /a nonblank string/],
    [[stage(['v'], [{ id: 'v', label: 'V', word: 'laughed' }, { id: 'v', label: 'V', word: 'laughed' }])],
      '$.derivationStages[0].nodes[1].id', /node "v" is listed more than once in this stage's nodes/],
    [[stage(['v'], [{ refId: 'v' }])], '$.derivationStages[0].nodes[0].refId', /no refId/],
    [[stage(['v'], [{ id: 'v', label: '', word: 'laughed' }])], '$.derivationStages[0].nodes[0].label', /a nonblank string/],
    [[stage(['v'], [{ id: 'v', label: 'V', silent: 'yes' }])], '$.derivationStages[0].nodes[0].silent', /a boolean/],
    [[{ ...stage(['v'], [{ id: 'v', label: 'V', word: 'laughed' }]), extra: 1 }], '$.derivationStages[0]', /workspace and nodes, with only realizations optional/],
    [[{ statement: 'A stage.', stageRecord: 'Something.', relations: [], workspace: ['v'] }], '$.derivationStages[0]', /received the fields statement, stageRecord, relations, workspace/]
  ];
  for (const [stages, fieldPath, message] of cases) {
    const error = failureOf(stages);
    assert.equal(error.failure.fieldPath, fieldPath, error.message);
    assert.match(error.message, message);
  }
});

test('a failing analysis of several is reported with its analysis path and outcome', () => {
  const outcomes = [];
  let caught;
  try {
    normalize({ analyses: [{ derivationStages: laughed }, { derivationStages: [laughed[0], stage(['vp'], [{ id: 'vp', label: 'VP', children: ['n', 'v'] }])] }] },
      'Mia laughed.', 'xbar', { analysisOutcomes: outcomes });
  } catch (error) { caught = error; }
  assert.equal(caught.failure.fieldPath, '$.analyses[1].derivationStages[1].nodes[0].children[0]');
  assert.match(caught.message, /^Analysis 2: Stage 2, \$\.analyses\[1\]\.derivationStages\[1\]/);
  assert.deepEqual(outcomes.map(outcome => [outcome.analysisIndex, outcome.status]), [[1, 'failed']]);
});

test('inspection shows the expanded stages before a parts-list defect and blocks the rest', () => {
  const stages = [laughed[0], stage(['vp'], [{ id: 'vp', label: 'VP', children: ['n', 'v'] }]), laughed[1]];
  const inspected = inspectDerivationWorkspaces(stages);
  assert.deepEqual(inspected[0].workspaceForest, [{ id: 'v', label: 'V', word: 'laughed', children: [] }]);
  assert.equal(inspected[1].workspaceForest, null);
  assert.equal(inspected[1].diagnostics[0].ruleId, 'DERIVATION_PARTS_LIST_VALID');
  assert.equal(inspected[1].authoredStage.nodes[0].id, 'vp');
  assert.equal(inspected[2].transitionUnavailableSinceStageIndex, 1);
  assert.deepEqual(inspected.map(entry => entry.diagnostics.length > 0), [false, true, false]);
});

test('nested analyses are read exactly as before', () => {
  const nested = { derivationStages: [{ statement: 'A stage.', stageRecord: 'Something happens.', relations: [],
    workspaceForest: [{ id: 'vp', label: 'VP', children: [{ id: 'n', label: 'N', word: 'Mia', children: [] }, { id: 'v', label: 'V', word: 'laughed', children: [] }] }] }] };
  const result = expandPartsListAnalysis(nested);
  assert.equal(result.form, 'nested');
  assert.equal(result.analysis, nested);
});

test('a stage written as trees expands exactly like the same stage written flat', () => {
  const sorted = value => JSON.parse(JSON.stringify(value, (key, item) => (item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : 1))) : item)));
  const flat = [stage(['vp'], [{ id: 'n', label: 'N', word: 'Mia' }, { id: 'v', label: 'V', word: 'laughed' }, { id: 'vp', label: 'VP', children: ['n', 'v'] }]),
    stage(['tp'], [{ id: 't', label: 'T' }, { id: 'tp', label: 'TP', children: ['t', 'vp'] }])];
  // Trees write each node's id last; an existing node is named by its id.
  const trees = [stage(['vp'], [{ label: 'VP', children: [{ label: 'N', word: 'Mia', id: 'n' }, { label: 'V', word: 'laughed', id: 'v' }], id: 'vp' }]),
    stage(['tp'], [{ label: 'TP', children: [{ label: 'T', id: 't' }, 'vp'], id: 'tp' }])];
  const forests = stages => sorted(expandPartsListAnalysis({ derivationStages: stages }).analysis.derivationStages.map(each => each.workspaceForest));
  assert.deepEqual(forests(trees), forests(flat));
});

test('a listed node that no root reaches still needs defined, acyclic children', () => {
  const stage = (nodes) => ({ statement: 's', stageRecord: 'r', relations: [], workspace: ['vp'], nodes });
  const base = [{ id: 'n', label: 'N', word: 'Mia' }, { id: 'v', label: 'V', word: 'laughed' }, { id: 'vp', label: 'VP', children: ['n', 'v'] }];
  const missing = expandPartsListAnalysis({ derivationStages: [stage([...base, { id: 'x', label: 'X', children: ['missing'] }])] });
  assert.equal(missing.issue?.fieldPath, '$.derivationStages[0].nodes[3].children[0]');
  const cycle = expandPartsListAnalysis({ derivationStages: [stage([...base, { id: 'y', label: 'Y', children: ['y'] }])] });
  assert.match(cycle.issue?.message ?? '', /contains itself/);
});

test('a mixed analysis keeps its parts-list stages before the first nested stage', () => {
  const partsStage = { statement: 's', stageRecord: 'r', relations: [], workspace: ['n'], nodes: [{ id: 'n', label: 'N', word: 'Mia' }] };
  const result = expandPartsListAnalysis({ derivationStages: [partsStage, { statement: 's', stageRecord: 'r', relations: [], workspaceForest: [] }] });
  assert.equal(result.issue.ruleId, 'DERIVATION_WORKSPACE_FORM_MIXED');
  assert.equal(result.issue.stageIndex, 1);
  assert.equal(result.stages.length, 1);
});

test('a very deep chain of listed nodes is rejected as too deep, not by a crash', () => {
  const nodes = Array.from({ length: 3000 }, (_, index) => index === 2999
    ? { id: `n${index}`, label: 'N', word: 'Mia' } : { id: `n${index}`, label: 'N', children: [`n${index + 1}`] });
  const result = expandPartsListAnalysis({ derivationStages: [{ statement: 's', stageRecord: 'r', relations: [], workspace: ['n0'], nodes }] });
  assert.match(result.issue?.message ?? '', /nests deeper than/);
});

test('an unknown field retained across many stages is shared, not copied per stage', () => {
  const extra = Array.from({ length: 1000 }, (_, index) => index);
  const stage = { statement: 's', stageRecord: 'r', relations: [], workspace: ['n'], nodes: [] };
  const first = { ...stage, nodes: [{ id: 'n', label: 'N', word: 'Mia', extra }] };
  const result = expandPartsListAnalysis({ derivationStages: [first, ...Array.from({ length: 50 }, () => stage)] });
  const stages = result.analysis.derivationStages;
  assert.equal(stages[0].workspaceForest[0].extra, stages[50].workspaceForest[0].extra, 'every stage shares the authored value');
});

describe('Parts list copies', () => {
  const stage = (workspace, nodes, extra = {}) => ({ statement: 's', stageRecord: 'r', relations: [], nodes, workspace, ...extra });
  const words = (node) => node.children?.length ? node.children.flatMap(words) : [node];

  // Copy theory without retyping: Opus chose traces because a full lower copy
  // needed new ids for every node inside it (thinking traces, n3-67, 27 Oct).
  test('a copy entry is a new occurrence with the copied structure', () => {
    const analysis = { derivationStages: [
      stage(['dp'], [
        { children: [], id: 'd', label: 'D', word: 'whose' },
        { children: [], id: 'n', label: 'N', word: 'car' },
        { children: ['d', 'n'], id: 'dp', label: 'D', lineageId: 'wc' }
      ]),
      stage(['vp'], [{ id: 'v', label: 'V', word: 'stolen' }, { children: ['v', 'dp'], id: 'vp', label: 'V' }]),
      stage(['tp'], [
        { id: 'low', copyOf: 'dp', silent: true },
        { children: ['v', 'low'], id: 'vp', label: 'V' },
        { id: 't', label: 'T', word: 'was' },
        { children: ['t', 'vp'], id: 'tbar', label: 'T' },
        { children: ['dp', 'tbar'], id: 'tp', label: 'T' }
      ])
    ] };
    const { analysis: expanded, issue } = expandPartsListAnalysis(analysis);
    assert.equal(issue, undefined);
    const [tp] = expanded.derivationStages[2].workspaceForest;
    const low = tp.children[1].children[1].children[1];
    assert.deepEqual([low.id, low.label, low.silent, low.lineageId], ['low', 'D', true, 'wc']);
    assert.deepEqual(words(low).map(leaf => [leaf.id, leaf.label, leaf.word]), [['low/d', 'D', 'whose'], ['low/n', 'N', 'car']]);
    assert.equal(Object.hasOwn(low, 'copyOf'), false);
    // The copied descendants keep their names in later stages.
    const later = expandPartsListAnalysis({ derivationStages: [...analysis.derivationStages,
      stage(['cp'], [{ id: 'c', label: 'C', silent: true }, { children: ['c', 'tp'], id: 'cp', label: 'C' }])] });
    const laterLow = later.analysis.derivationStages[3].workspaceForest[0].children[1].children[1].children[1].children[1];
    assert.deepEqual(words(laterLow).map(leaf => leaf.id), ['low/d', 'low/n']);
  });

  test('a copy entry takes no children, no other word, and copies a defined node other than itself', () => {
    const base = [{ id: 'n', label: 'N', word: 'car' }];
    const issueOf = (entry) => expandPartsListAnalysis({ derivationStages: [stage(['n'], base), stage(['n', 'k'], [entry])] }).issue;
    assert.match(issueOf({ id: 'k', copyOf: 'n', children: [] }).message, /no children/);
    // Sol restated the copied node's own word (n3-37, n4-17, sol-cfc 27 Oct): that changes nothing.
    assert.equal(issueOf({ id: 'k', copyOf: 'n', word: 'car' }), undefined);
    assert.match(issueOf({ id: 'k', copyOf: 'n', word: 'bus' }).message, /no word, or the copied node's own word "car"/);
    assert.match(issueOf({ id: 'k', copyOf: 'missing' }).message, /no node "missing"/);
    assert.match(issueOf({ id: 'k', copyOf: 'k' }).message, /copies itself/);
    assert.match(issueOf({ id: 'k', copyOf: '' }).message, /copyOf/);
  });

  test('a copy may copy a copy listed in the same stage', () => {
    const { analysis, issue } = expandPartsListAnalysis({ derivationStages: [
      stage(['dp'], [{ id: 'n', label: 'N', word: 'car' }, { children: ['n'], id: 'dp', label: 'D' }]),
      stage(['dp', 'b', 'a'], [{ id: 'b', copyOf: 'a', silent: true }, { id: 'a', copyOf: 'dp' }])
    ] });
    assert.equal(issue, undefined);
    const [, b] = analysis.derivationStages[1].workspaceForest;
    assert.deepEqual([b.silent, b.children[0].id, b.children[0].word], [true, 'b/a/n', 'car']);
  });

  test('copies that contain one another, or themselves through the copied node, fail', () => {
    const base = stage(['dp'], [{ id: 'n', label: 'N', word: 'car' }, { children: ['n'], id: 'dp', label: 'D' }]);
    const issueOf = (nodes, workspace = ['dp']) => expandPartsListAnalysis({ derivationStages: [base, stage(workspace, nodes)] }).issue;
    assert.match(issueOf([{ id: 'a', copyOf: 'b' }, { id: 'b', copyOf: 'a' }], ['dp', 'a', 'b']).message, /contains itself through the node it copies/);
    assert.match(issueOf([{ id: 'low', copyOf: 'dp' }, { children: ['n', 'low'], id: 'dp', label: 'D' }]).message,
      /contains itself through the node it copies/);
  });

  test('a copy whose descendant id this stage also lists fails', () => {
    const { issue } = expandPartsListAnalysis({ derivationStages: [
      stage(['dp'], [{ id: 'n', label: 'N', word: 'car' }, { children: ['n'], id: 'dp', label: 'D' }]),
      stage(['dp', 'low'], [{ id: 'low', copyOf: 'dp' }, { id: 'low/n', label: 'N', word: 'car' }])
    ] });
    assert.match(issue.message, /would name a descendant "low\/n", which this stage also lists/);
  });

  test('copyOf belongs to the parts list: a nested analysis is returned unchanged', () => {
    const nested = { derivationStages: [{ statement: 's', stageRecord: 'r', relations: [],
      workspaceForest: [{ id: 'n', label: 'N', word: 'car', copyOf: 'm', children: [] }] }] };
    const result = expandPartsListAnalysis(nested);
    assert.equal(result.form, 'nested');
    assert.equal(result.analysis, nested);
  });

  test('an analysis written with copyOf parses like one that writes the copy out', () => {
    const normalize = (derivationStages) => normalizeParseBundle({ derivationStages }, 'minimalism', 'Mia was seen.', 'gpt', true, { spellout: true });
    const first = [
      stage(['dp'], [{ id: 'n', label: 'N', word: 'Mia' }, { children: ['n'], id: 'dp', label: 'D', lineageId: 'mia' }]),
      stage(['vp'], [{ id: 'v', label: 'V', word: 'seen' }, { children: ['v', 'dp'], id: 'vp', label: 'V' }])
    ];
    const last = (low) => stage(['tp'], [
      ...low, { children: ['v', 'low'], id: 'vp', label: 'V' }, { id: 't', label: 'T', word: 'was' },
      { children: ['t', 'vp'], id: 'tbar', label: 'T' }, { children: ['dp', 'tbar'], id: 'tp', label: 'T' }
    ]);
    const copied = normalize([...first, last([{ id: 'low', copyOf: 'dp', silent: true }])]);
    const written = normalize([...first, last([
      { id: 'low/n', label: 'N', word: 'Mia' }, { children: ['low/n'], id: 'low', label: 'D', lineageId: 'mia', silent: true }
    ])]);
    assert.deepEqual(copied.inputTokens, ['Mia', 'was', 'seen']);
    const trees = bundle => bundle.analyses.map(analysis => analysis.derivationStages.map(entry => entry.workspaceForest));
    assert.deepEqual(trees(copied), trees(written));
  });

  // Codex review on #340: a source that lists one child several times made the
  // copy walk that subtree once per listing, so 21 nodes expanded to a million.
  test('a copy fails at once when its source lists one node twice, however deep', () => {
    const chain = Array.from({ length: 40 }, (_, index) => ({ id: `n${index}`, label: 'X', children: [`n${index + 1}`, `n${index + 1}`] }));
    const nodes = [...chain, { id: 'n40', label: 'N', word: 'car' }, { id: 'k', label: 'K' }];
    const started = Date.now();
    const { issue } = expandPartsListAnalysis({ derivationStages: [stage(['k'], nodes), stage(['k'], [{ id: 'low', copyOf: 'n0' }])] });
    assert.ok(Date.now() - started < 1000, 'the copy is rejected without walking every repetition');
    assert.match(issue.message, /lists "n40" more than once/);
  });

  // Codex review on #340: a copy reaching a node that another copy of its stage
  // names (c/n) read it before or after it existed, depending on entry order.
  // Now it fails the same way in both orders; copying the copy itself works.
  test('a copy may reach another copy of its stage only through that copy, in any entry order', () => {
    const run = (copies, p = ['c/n']) => expandPartsListAnalysis({ derivationStages: [
      stage(['q'], [{ id: 'n', label: 'N', word: 'car' }, { children: ['n'], id: 'q', label: 'Q' }]),
      stage(['q', 'z'], [...copies, { children: p, id: 'p', label: 'P' }])
    ] });
    const z = { id: 'z', copyOf: 'p' };
    const c = { id: 'c', copyOf: 'q' };
    for (const copies of [[z, c], [c, z]]) {
      assert.match(run(copies).issue?.message, /reaches "c\/n", which the copy "c" in this stage also names; copy "c" itself instead/);
      const { analysis, issue } = run(copies, ['c']);
      assert.equal(issue, undefined, issue?.message);
      const copied = analysis.derivationStages[1].workspaceForest[1];
      assert.deepEqual([copied.id, copied.children[0].id, copied.children[0].children[0].id], ['z', 'z/c', 'z/c/n']);
    }
  });

  // Codex review on #340 (758115a): an authored id that merely starts with a
  // copy's id is not that copy's descendant.
  test('a copy of an authored node whose id starts with the copy\'s id is an ordinary copy', () => {
    const { analysis, issue } = expandPartsListAnalysis({ derivationStages: [
      stage(['a/n'], [{ id: 'a/n', label: 'N', word: 'cat' }]),
      stage(['a/n', 'a'], [{ id: 'a', copyOf: 'a/n', silent: true }])
    ] });
    assert.equal(issue, undefined, issue?.message);
    assert.deepEqual(analysis.derivationStages[1].workspaceForest[1], { id: 'a', label: 'N', word: 'cat', silent: true, children: [] });
  });

  // Codex review on #340 (758115a): two copies naming the same descendant let
  // the later one overwrite the other's word, depending on entry order.
  test('two copies that would name the same descendant fail, in any entry order', () => {
    const run = (copies) => expandPartsListAnalysis({ derivationStages: [
      stage(['a', 'b'], [{ id: 'y', label: 'N', word: 'dog' }, { id: 'x/y', label: 'N', word: 'cat' },
        { children: ['x/y'], id: 'a', label: 'A' }, { children: ['y'], id: 'b', label: 'B' }]),
      stage(['c'], copies)
    ] });
    const c = { id: 'c', copyOf: 'a' };
    const cx = { id: 'c/x', copyOf: 'b' };
    assert.match(run([c, cx]).issue?.message, /the copies "c" and "c\/x" would both name a descendant "c\/x\/y"/);
    assert.match(run([cx, c]).issue?.message, /the copies "c\/x" and "c" would both name a descendant "c\/x\/y"/);
  });

  // Codex review on #340 (758115a): a 4,000-node source overflowed the stack
  // before the depth limit was checked.
  test('a copy of a very deep source is reported as too deep, not by a crash', () => {
    const chain = Array.from({ length: 4000 }, (_, index) => ({ id: `d${index}`, label: 'X', children: index < 3999 ? [`d${index + 1}`] : [] }));
    const { issue } = expandPartsListAnalysis({ derivationStages: [stage(['k'], [...chain, { id: 'k', copyOf: 'd0' }])] });
    assert.equal(issue?.stageIndex, 0);
    assert.match(issue?.message, /the subtree copied from "d0" nests deeper than 256 levels/);
  });

  // Sol review on #340 (284f669): a copy's generated descendant id replaced an
  // unrelated node of an earlier stage, so q's child silently became "cat".
  test('a copy may not rename a node an earlier stage defined for something else', () => {
    const earlier = stage(['q', 'p'], [{ id: 'low/n', label: 'N', word: 'dog' }, { children: ['low/n'], id: 'q', label: 'Q' },
      { id: 'n', label: 'N', word: 'cat' }, { children: ['n'], id: 'p', label: 'P' }]);
    const { issue } = expandPartsListAnalysis({ derivationStages: [earlier, stage(['q', 'p', 'low'], [{ id: 'low', copyOf: 'p' }])] });
    assert.match(issue?.message, /would name a descendant "low\/n", which already names another node, defined in stage 1/);
    // The same copy written again in a later stage keeps naming its own descendants.
    const recopied = expandPartsListAnalysis({ derivationStages: [
      stage(['p'], [{ id: 'n', label: 'N', word: 'cat' }, { children: ['n'], id: 'p', label: 'P' }]),
      stage(['p', 'low'], [{ id: 'low', copyOf: 'p' }]),
      stage(['p', 'low'], [{ id: 'n', label: 'N', word: 'cat', silent: true }, { id: 'low', copyOf: 'p' }])
    ] });
    assert.equal(recopied.issue, undefined, recopied.issue?.message);
    assert.equal(recopied.analysis.derivationStages[2].workspaceForest[1].children[0].silent, true);
  });

  // Sol review on #340 (284f669): a copy entry dropped fields such as
  // tokenIndex that an ordinary node would have had checked.
  test('a copy entry carries only id, copyOf, label, word, silent and lineageId', () => {
    const base = [{ id: 'n', label: 'N', word: 'car' }];
    for (const field of ['tokenIndex', 'surfaceSpan', 'mystery']) {
      const { issue } = expandPartsListAnalysis({ derivationStages: [stage(['n'], base), stage(['n', 'low'], [{ id: 'low', copyOf: 'n', [field]: 999 }])] });
      assert.match(issue?.message, new RegExp(`nodes\\[0\\]\\.${field}: expected no ${field}; a copy entry has only id, copyOf, label, word, silent and lineageId`));
    }
  });
});
