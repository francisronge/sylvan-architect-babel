import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const leaf = () => ({ id: 'mia', label: 'N', word: 'Mia', children: [] });
const stage = (changes = {}) => ({
  statement: 'Introduce Mia.',
  stageRecord: 'The proper name supplies the nominal expression.',
  relations: [],
  workspaceForest: [leaf()],
  ...changes
});
const analysis = changes => ({ derivationStages: [stage(changes)] });
const bundle = changes => ({ inputTokens: ['Mia'], analyses: [analysis(changes)] });
const realized = (...tokenIndices) => analysis({ realizations: [{ nodeIds: ['mia'], tokenIndices }] });

// The CLI accepts a batch. Check every file's own report so one correct error
// cannot mask an invalid input the verifier silently accepted.
function verify(t, cases, status) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'babel-contract-verifier-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const files = cases.map(([name, input]) => {
    const file = path.join(dir, name + '.json');
    fs.writeFileSync(file, JSON.stringify(input));
    return file;
  });
  const result = spawnSync(process.execPath, ['scripts/verifyParseContract.mjs', ...files], {
    cwd: path.resolve(import.meta.dirname, '..'), encoding: 'utf8', timeout: 10_000
  });
  assert.ifError(result.error);
  assert.equal(result.status, status, result.stderr || result.stdout);
  const reports = result.stdout.trim().split(/\r?\n\r?\n/);
  assert.equal(reports.length, cases.length);
  for (const [index, [name, input, diagnostic]] of cases.entries()) {
    const file = files[index], report = reports[index];
    assert.equal(fs.readFileSync(file, 'utf8'), JSON.stringify(input), name);
    assert.equal(report.split(/\r?\n/)[0], file);
    if (diagnostic) assert.match(report, diagnostic, name);
    else assert.doesNotMatch(report, /warning:/, name);
    if (status === 0) assert.match(report, /Parse contract verification passed/, name);
    else assert.match(report, /error:/, name);
  }
}

const wrappers = {
  direct: value => ({ sentence: 'Mia', analyses: [value] }),
  response: value => ({ request: { sentence: 'Mia' }, response: { analyses: [value] } }),
  bundle: value => ({ request: { sentence: 'Mia' }, bundle: { analyses: [value] } })
};

test('the CLI accepts short analyses, carried anchors and explicit token boundaries without warnings', t => {
  const split = ['Mi', 'a'], analyses = [realized(0, 1)];
  const carried = { derivationStages: [
    stage({ workspaceForest: [{ id: 'np', label: 'NP', children: [leaf()] }] }),
    stage({ workspaceForest: [{ refId: 'np' }], relations: [{
      relation: 'An open relation name', anchors: { 'a bespoke role': 'mia' },
      priorAnchors: { 'earlier bespoke role': 'mia' }, values: { 'a literal notation': ['anything', ''] }
    }] })
  ] };
  verify(t, [
    ['single', analysis()],
    ['carried', { analyses: [carried] }],
    ['tokens-only', { inputTokens: ['Mia'], analyses: [realized(0)] }],
    ...Object.entries(wrappers).map(([name, wrap]) => [name, wrap(realized(0))]),
    ['direct-tokens', { sentence: 'Mia', inputTokens: split, analyses }],
    ['response-tokens', { request: { sentence: 'Mia' }, response: { inputTokens: split, analyses } }],
    ['bundle-tokens', { request: { sentence: 'Mia' }, inputTokens: split, bundle: { analyses } }],
    ['request-tokens', { request: { sentence: 'Mia', inputTokens: split }, response: { analyses } }]
  ], 0);
});

test('the CLI warns about retained relation failures and still accepts the analysis', t => {
  const claim = { relation: 'Open claim', anchors: { witness: 'mia' } };
  verify(t, [
    ['malformed', bundle({ relations: [{ ...claim, values: ['not a values block'] }] }),
      /warning:.*DERIVATION_STAGE_RELATION_EXACT.*retained relation diagnostic/],
    ['unresolved', bundle({ relations: [{ ...claim, anchors: { witness: 'missing' } }] }),
      /warning:.*DERIVATION_RELATION_ANCHOR_RESOLUTION.*missing/]
  ], 0);
});

test('the CLI rejects broken workspaces, invalid realizations and missing input context', t => {
  const workspace = /DERIVATION_WORKSPACE_VALID/;
  const noContext = /realizations require the original sentence or inputTokens/;
  const missing = realized(999);
  verify(t, [
    ...[undefined, [], 'not stages'].map((derivationStages, i) =>
      ['stages-' + i, { analyses: [{ derivationStages }] }, /derivationStages.*nonempty array/]),
    ['statement', bundle({ statement: 7 }), /DERIVATION_STAGE_STATEMENT_NONEMPTY/],
    ['relations', bundle({ relations: 'not relations' }), /DERIVATION_STAGE_RELATIONS_ARRAY/],
    ['unknown-field', bundle({ legacy: true }), /DERIVATION_STAGE_FIELDS_EXACT/],
    ['forest', bundle({ workspaceForest: 'not a forest' }), workspace],
    ['children', bundle({ workspaceForest: [{ ...leaf(), children: null }] }), workspace],
    ['duplicate', bundle({ workspaceForest: [leaf(), leaf()] }), workspace],
    ['unfinished', bundle({ workspaceForest: [] }), /final workspaceForest.*nonempty/],
    ['groups', bundle({ realizations: 'not groups' }), /DERIVATION_REALIZATION_SHAPE/],
    ['membership', bundle({ realizations: [{ nodeIds: ['missing'], tokenIndices: [0] }] }), /DERIVATION_REALIZATION_SOURCE/],
    ...Object.entries(wrappers).map(([name, wrap]) => [name, wrap(realized(99)), /DERIVATION_REALIZATION_TOKEN.*below 1/]),
    ['single-no-context', missing, noContext],
    ['direct-no-context', { analyses: [missing] }, noContext],
    ['response-no-context', { response: { analyses: [missing] } }, noContext],
    ['bundle-no-context', { bundle: { analyses: [missing] } }, noContext]
  ], 1);
});
