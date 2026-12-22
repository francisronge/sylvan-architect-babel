import assert from 'node:assert/strict';
import test from 'node:test';
import { auditBatches, reviewBatches, reviewIndexHtml, reviewNotes } from '../scripts/buildReplayReview.mjs';
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import vm from 'node:vm';
import { runRecords } from '../scripts/buildCorpusArchiveManifest.mjs';
import { fixtureRecord } from './helpers/replayInvariantCorpus.mjs';
import { assertReplayCapturePayload } from '../scripts/replayCapturePayload.mjs';
import { comparisonImageFits } from '../scripts/reviewComparisonPage.mjs';

// Francis found by eye what the checks already knew: Sol n4-34's unresolved
// V-to-I group (27 Oct) carried MOVEMENT_ENDPOINTS_UNRESOLVED, but the review page
// hid it. The tool writes these notes itself.
test('review notes print movement diagnostics and Replay violations before visual findings', () => {
  const notes = reviewNotes({
    movementDiagnostics: [{ step: 78, detail: 'MOVEMENT_ENDPOINTS_UNRESOLVED: lists' }, { step: 78, detail: 'MOVEMENT_ENDPOINTS_UNRESOLVED: lists' }],
    violations: [{ rule: 'movement-shown-as-movement', frame: 34, detail: 'dp_subj arrives at construction ExternalMerge' }],
    visual: [{ rule: 'mark-distance', measure: 1.1, viewport: 'desktop', frame: 3 }, { rule: 'glyph-overlap', subtype: 'text', measure: 20.4, viewport: 'desktop', frame: '21>22' }]
  });
  assert.deepEqual(notes, [
    'Babel could not draw a movement at step 78: MOVEMENT_ENDPOINTS_UNRESOLVED: lists',
    'Replay check movement-shown-as-movement at step 34: dp_subj arrives at construction ExternalMerge',
    'glyph-overlap (text) 20.4 at desktop, step 21',
    'mark-distance 1.1 at desktop, step 3'
  ]);
  assert.deepEqual(reviewNotes({}), []);
});

test('review notes keep every distinct visual and camera fault, grouped by rule', () => {
  const at = (rule, subtype, measure, subject) => ({ rule, subtype, measure, subject, viewport: 'desktop', frame: '4>5' });
  const notes = reviewNotes({ visual: [at('clipping', 'panel', 3, 'a'), at('branch-geometry', 'row', 40, 'b'), at('parent-centring', null, 12, 'c'),
    at('glyph-overlap', 'text', 2, 'd'), at('glyph-overlap', 'text', 9, 'e'), at('glyph-overlap', 'text', 1, 'e')] });
  assert.deepEqual(notes, [
    'branch-geometry (row) 40 at desktop, step 4',
    'clipping (panel) 3 at desktop, step 4',
    'glyph-overlap (text) 9 at desktop, step 4',
    'glyph-overlap (text) 2 at desktop, step 4',
    'parent-centring 12 at desktop, step 4'
  ]);
});

test('two batches sharing a directory name keep their own audit results', () => {
  const batches = [{ dir: '/archive/sol/batch', label: 'Sol' }, { dir: '/archive/opus/batch', label: 'Opus' }];
  const audits = auditBatches(batches, {
    auditInvariants: (_batch, index) => ({ records: index ? [] : [{ id: 'sol/batch/n4-34 a1', violations: [{ rule: 'whole-parent', frame: 3, detail: 'sol' }] }] }),
    auditVisual: (_batch, index) => index ? [{ record: 'run:opus/batch/n4-34/parse#0', rule: 'clipping', measure: 2 }] : []
  });
  assert.deepEqual(audits.map(({ violations }) => violations.get('n4-34 a1')?.map(v => v.detail)), [['sol'], undefined]);
  assert.deepEqual(audits.map(({ visual }) => visual.get('n4-34 a1')?.map(f => f.rule)), [undefined, ['clipping']]);
  // An audit result naming the other batch is refused, never filed under this one.
  assert.throws(() => auditBatches(batches.slice(0, 1), { auditInvariants: () => ({ records: [{ id: 'opus/batch/n4-34 a1', violations: [] }] }) }),
    /The audit of \/archive\/sol\/batch returned opus\/batch\/n4-34 a1, which names another batch/);
  // A --root checkout older than archive-qualified ids still names the batch folder alone.
  const legacy = auditBatches(batches.slice(1), { auditInvariants: () => ({ records: [] }),
    auditVisual: () => [{ record: 'run:batch/n4-34/parse#0', rule: 'clipping', measure: 2 }] });
  assert.deepEqual(legacy[0].visual.get('n4-34 a1')?.map(f => f.rule), ['clipping']);
});

test('review batches are labelled by archive and batch, and none may repeat a folder or label', () => {
  assert.deepEqual(reviewBatches(['/a/codex-qualification/heldout-20261029', '/a/anthropic-qualification/heldout-20261029=Opus']).map(b => b.label),
    ['codex-qualification/heldout-20261029', 'Opus']);
  assert.throws(() => reviewBatches(['/a/sol/batch', '/a/sol/batch=Sol']), /share the folder \/a\/sol\/batch/);
  assert.throws(() => reviewBatches(['/a/sol/batch=Sol', '/a/opus/batch=Sol']), /share the label Sol/);
});

// Runs the page's own script on just enough of a document to follow the frame.
function openReviewPage(cases, hash = '') {
  const [, script] = /<script>([\s\S]*)<\/script>/.exec(reviewIndexHtml(cases));
  const byId = new Map(), listeners = { page: {}, frame: {}, pane: {} };
  const listen = target => (type, handler, capture) => { listeners[target][type] = { handler, capture }; };
  const element = () => {
    const own = {}, node = { classList: { toggle() {} }, append() {}, scrollIntoView() {}, focus() {},
      querySelector: selector => own[selector] ??= element() };
    Object.defineProperty(node, 'id', { set: id => byId.set(id, node) });
    Object.defineProperty(node, 'innerHTML', { set: html => { for (const [, id] of html.matchAll(/id="(\w+)"/g)) byId.set(id, element()); } });
    return node;
  };
  const pressed = [];
  const frame = Object.assign(element(), { addEventListener: listen('frame'),
    contentWindow: { focus() {}, addEventListener: listen('pane') },
    contentDocument: { querySelectorAll: () => ['Prev', 'Next'].map(textContent => ({ textContent, click: () => pressed.push(textContent) })) } });
  byId.set('f', frame).set('list', element()).set('bar', element());
  vm.runInNewContext(script, { location: { pathname: '/', hash }, localStorage: { getItem: () => null, setItem() {} },
    addEventListener: listen('page'), document: { getElementById: id => byId.get(id), createElement: element } });
  listeners.frame.load.handler();
  const press = key => {
    let stopped = false;
    listeners.pane.keydown.handler({ key, preventDefault() {}, stopPropagation: () => { stopped = true; } });
    return stopped;
  };
  return { frame, pressed, press, click: id => byId.get(id).onclick(), heardFirst: () => listeners.pane.keydown.capture };
}

test('the review page opens every tree at step 1 and keeps the arrow keys on Replay', () => {
  const tree = title => ({ group: 'Sol', title, sentence: 's', notes: ['x'], steps: [78, 87], total: 87 });
  const page = openReviewPage([tree('n4-34'), tree('n4-35')]);
  assert.equal(page.frame.src, 'pane.html?case=0&step=1');
  page.click('c1');
  assert.equal(page.frame.src, 'pane.html?case=1&step=1');
  page.press('k');
  assert.equal(page.frame.src, 'pane.html?case=0&step=1');
  assert.ok(page.heardFirst(), 'the page hears a key before Replay does');
  assert.ok(page.press('ArrowRight') && page.press('ArrowLeft'), 'and keeps it from moving the slider too');
  assert.deepEqual(page.pressed, ['Next', 'Prev']);
  assert.equal(openReviewPage([tree('n4-34'), tree('n4-35')], '#1').frame.src, 'pane.html?case=1&step=1');
});

// On 29 Oct the Sol and Opus held-out batches were both saved as heldout-20261029,
// one under codex-qualification and one under anthropic-qualification. Record ids
// named a batch by its folder alone, so the two batches' analyses shared ids and
// the combined visual and camera audit silently checked 133 of 227 analyses.
const run = promisify(execFile);
const script = name => fileURLToPath(new URL(`../scripts/${name}`, import.meta.url));
const ARCHIVES = ['codex-qualification', 'anthropic-qualification'];
// One analysis with one Replay invariant finding, so the sweep reports its id.
const WITH_FINDING = 'movement/shared-landing.json#/analyses/0';

function sameNamedBatches(t) {
  const scratch = mkdtempSync(path.join(tmpdir(), 'babel-batch-identity-'));
  t.after(() => rmSync(scratch, { recursive: true, force: true }));
  const record = fixtureRecord(WITH_FINDING);
  const batches = ARCHIVES.map(archive => path.join(scratch, archive, 'heldout-20261029'));
  for (const batch of batches) {
    const attempt = path.join(batch, 'runs', 'n4-34', 'attempts', 'parse');
    mkdirSync(attempt, { recursive: true });
    writeFileSync(path.join(attempt, 'bundle.json'), JSON.stringify({ request: { sentence: record.sentence },
      response: { sentence: record.sentence, inputTokens: record.inputTokens, analyses: [{ derivationStages: record.derivationStages }] } }));
  }
  return batches;
}

test('run records name the archive as well as the batch', t => {
  const records = sameNamedBatches(t).flatMap(batch => runRecords(path.join(batch, 'runs')));
  assert.deepEqual(records.map(record => record.id), [
    'run:codex-qualification/heldout-20261029/n4-34/parse#0', 'run:anthropic-qualification/heldout-20261029/n4-34/parse#0']);
});

test('the visual audit checks every analysis of two same-named batches and refuses a repeated source', async t => {
  const batches = sameNamedBatches(t), out = path.join(path.dirname(path.dirname(batches[0])), 'visual.json');
  const audit = (...runs) => run(process.execPath, [script('auditReplayVisuals.mjs'), ...runs.flatMap(batch => ['--runs', path.join(batch, 'runs')]),
    '--viewports', 'desktop', '--no-canopy', '--jobs', '1', '--out', out]);
  const { stdout } = await audit(...batches);
  assert.match(stdout, /Loaded 2 analyses; auditing 2 of them\./);
  assert.equal(JSON.parse(readFileSync(out, 'utf8')).records, 2);
  await assert.rejects(audit(batches[0], batches[0]), error => /1 of 2 analyses repeat another's id, such as run:codex-qualification\/heldout-20261029\/n4-34\/parse#0/.test(error.stderr));
});

test('the invariant sweep names each batch by its archive, refuses a repeated batch and can fail on findings', async t => {
  const batches = sameNamedBatches(t), out = path.join(path.dirname(path.dirname(batches[0])), 'invariants.json');
  const sweep = (args, ...given) => run(process.execPath, [script('auditReplayInvariants.mjs'), ...given.flatMap(batch => ['--batch', batch]),
    '--out', out, ...args]);
  const { stdout } = await sweep([], ...batches);
  assert.match(stdout, /^2 of 2 loaded analyses/);
  assert.deepEqual(JSON.parse(readFileSync(out, 'utf8')).records.map(record => record.id),
    ['codex-qualification/heldout-20261029/n4-34 a1', 'anthropic-qualification/heldout-20261029/n4-34 a1']);
  await assert.rejects(sweep([], batches[0], batches[0]), error => /1 of 2 analyses repeat another's id/.test(error.stderr));
  await assert.rejects(sweep(['--fail-on-findings'], batches[0]), error => error.code === 1 && /--fail-on-findings: 1 analyses with findings/.test(error.stdout));
});

const payload = () => ({ operation: 'Project', replayVisibleNodeIds: ['n'],
  replayCanvasData: { id: 'n', label: 'N', word: 'Mia' } });

test('capture validates exact payloads without modifying their evidence', () => {
  const input = payload(), original = structuredClone(input);
  assert.doesNotThrow(() => assertReplayCapturePayload(input, 0));
  assert.deepEqual(input, original);
  for (const corrupt of [
    p => { p.replayVisibleNodeIds.push('n'); },
    p => { p.replayVisibleNodeIds = ['missing']; },
    p => { p.replayCanvasData.replayLayoutOnly = true; },
    p => { p.replayCanvasData = { id: 'root', children: [p.replayCanvasData, { id: 'n', label: 'N' }] }; }
  ]) {
    const bad = payload(); corrupt(bad); const before = structuredClone(bad);
    assert.throws(() => assertReplayCapturePayload(bad, 3), /Frame 4:/);
    assert.deepEqual(bad, before, 'invalid data is retained rather than repaired by the verifier');
  }
});

test('comparison evidence rejects a decoded but overflowing or offscreen capture', () => {
  const healthy = { decoded: true, viewport: { x: 0, y: 0, width: 1063, height: 898 },
    figure: { x: 0, y: 48, width: 1063, height: 850 }, image: { x: 0, y: 48, width: 1063, height: 850 } };
  assert.equal(comparisonImageFits(healthy), true);
  assert.equal(comparisonImageFits({ ...healthy, image: { ...healthy.image, height: 2300.4375 } }), false);
  assert.equal(comparisonImageFits({ ...healthy, image: { ...healthy.image, y: 900 } }), false);
  assert.equal(comparisonImageFits({ ...healthy, decoded: false }), false);
});
