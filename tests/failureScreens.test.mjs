import assert from 'node:assert/strict';
import test from 'node:test';
import { loadTsx } from './helpers/loadTsx.mjs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describeFailure } from '../components/workspace/failureKinds.ts';
import { describeViewError, guardViewCallback, rethrowViewError } from '../components/viewErrorHandling.ts';
import { build } from 'esbuild';
import {
  createFileDownloads,
  DOWNLOAD_URL_LIFETIME_MS,
  failureRecordBlob,
  rawOutputBlob
} from '../services/fileDownload.ts';

const { default: FailurePanel, dismissesFailure } = await loadTsx('components/FailurePanel.tsx');

const evidence = {
  message: 'The response was rejected.',
  failure: { class: 'contract', ruleId: 'STAGE_FIELDS', stageIndex: 1, fieldPath: 'derivationStages[1]', offendingValue: { extra: true } },
  rawOutput: { data: 'e30=', mediaType: 'text/plain', sha256: 'a'.repeat(64), retainedByteLength: 2, truncated: false },
  generationRecord: { runId: 'controlled' },
  sentence: 'Nia laughed.'
};
const render = props => renderToStaticMarkup(React.createElement(FailurePanel, props));
const dismissControl = /<button type="button" aria-label="Dismiss failure" title="Dismiss failure \(Esc\)"[^>]*>.*?<\/button>/;

test('a dismissible failure offers one named button and keeps its diagnostics and downloads', () => {
  const markup = render({ ...evidence, onDismiss: () => {} });
  assert.match(markup, dismissControl);
  assert.equal(markup.match(/aria-label="Dismiss failure"/g).length, 1);
  assert.match(markup, /role="alert"[^>]*>The response was rejected\.</);
  for (const retained of ['STAGE_FIELDS', 'derivationStages[1]', 'Offending value', 'Download raw output (2 bytes)',
    'Inspect failed output', 'Download failure record'])
    assert.ok(markup.includes(retained), `the panel still offers ${retained}`);
});

test('without a dismiss handler the panel is otherwise identical and offers no dismissal', () => {
  const plain = render(evidence);
  assert.doesNotMatch(plain, /Dismiss failure/);
  assert.equal(plain, render({ ...evidence, onDismiss: () => {} }).replace(dismissControl, ''));
});

test('Escape dismisses from the console, but not inside the inspection dialog or while composing', () => {
  const inside = selector => ({ closest: wanted => (wanted === selector ? {} : null) });
  const key = (overrides = {}) => ({ key: 'Escape', defaultPrevented: false, isComposing: false, target: inside(null), ...overrides });
  assert.equal(dismissesFailure(key()), true, 'Escape in the sentence input or panel');
  assert.equal(dismissesFailure(key({ target: null })), true);
  assert.equal(dismissesFailure(key({ target: inside('dialog') })), false, 'the dialog closes itself only');
  assert.equal(dismissesFailure(key({ isComposing: true })), false, 'Escape cancels a composition first');
  assert.equal(dismissesFailure(key({ defaultPrevented: true })), false, 'a handled Escape is left alone');
  assert.equal(dismissesFailure(key({ key: 'Enter' })), false);
});

const failure = (cls, ruleId) => ({ class: cls, ruleId, stageIndex: null, fieldPath: '$', offendingValue: null });

test('each failure Babel can send shows the screen for what happened, with the action that can help', () => {
  const cases = [
    // The model wrote an analysis Babel cannot use: another try usually works.
    [{ code: 'BAD_MODEL_RESPONSE', failure: failure('linguistic_failure', 'SPELLOUT_MISMATCH') }, 'broken', /didn't hold together/, ['retry', 'edit']],
    [{ code: 'BAD_MODEL_RESPONSE', failure: failure('linguistic_failure', 'SPELLOUT_WORD_ORDER') }, 'broken', /didn't hold together/, ['retry', 'edit']],
    [{ code: 'BAD_MODEL_RESPONSE', failure: failure('linguistic_failure', 'SPELLOUT_GROUP_SPLIT') }, 'broken', /didn't hold together/, ['retry', 'edit']],
    [{ code: 'INCOMPLETE_GENERATION', failure: failure('incomplete_generation', 'GENERATION_COMPLETED_STOP_FAILURE') }, 'broken', /didn't hold together/, ['retry', 'edit']],
    [{ code: 'BAD_MODEL_RESPONSE', failure: failure('transport_serialization', 'TRANSPORT_JSON_DELIMITERS_BALANCED') }, 'broken', /didn't hold together/, ['retry', 'edit']],
    [{ code: 'BAD_MODEL_RESPONSE', failure: failure('contract_misunderstanding', 'STAGE_WORKSPACE_ROOTS') }, 'broken', /didn't hold together/, ['retry', 'edit']],
    // No answer: another try usually works.
    [{ code: 'PROVIDER_TIMEOUT' }, 'noAnswer', /took too long/, ['retry', 'edit']],
    [{ code: 'PROVIDER_UNAVAILABLE' }, 'noAnswer', /busy, or the connection dropped/, ['retry', 'edit']],
    [{ code: 'LIMITS_UNAVAILABLE' }, 'noAnswer', /busy/, ['retry', 'edit']],
    [{ code: 'HTTP_ERROR' }, 'noAnswer', /busy/, ['retry', 'edit']],
    [{}, 'noAnswer', /busy/, ['retry', 'edit']],
    // A provider refusing Babel's request is not the visitor's sentence.
    [{ code: 'INVALID_REQUEST', failure: failure('transport_serialization', 'PROVIDER_REQUEST') }, 'noAnswer', /busy/, ['retry', 'edit']],
    // Today's parses are used up: only tomorrow helps.
    [{ code: 'RATE_LIMITED_DAILY' }, 'visitorLimit', /Tree Bank/, ['treeBank']],
    [{ code: 'NETWORK_CAPACITY_REACHED' }, 'siteLimit', /Tree Bank/, ['treeBank']],
    [{ code: 'DAILY_CAPACITY_REACHED' }, 'siteLimit', /Come back tomorrow/, ['treeBank']],
    [{ code: 'MONTHLY_CAPACITY_REACHED' }, 'siteLimit', /Come back on the first/, ['treeBank']],
    // A provider's 429 is usually throttling a short wait clears, not Babel's daily limit.
    [{ code: 'PROVIDER_QUOTA' }, 'noAnswer', /Wait a minute and try again/, ['retry', 'edit']],
    // Babel would not send the sentence.
    [{ code: 'INVALID_REQUEST', failure: failure('transport_serialization', 'REQUEST_SENTENCE_LENGTH') }, 'sentence', /600 characters/, ['edit']]
  ];
  for (const [error, kind, explanation, actions] of cases) {
    const copy = describeFailure({ message: 'provider text that is never shown', ...error });
    assert.equal(copy.kind, kind, JSON.stringify(error));
    assert.match(copy.explanation, explanation, JSON.stringify(error));
    assert.deepEqual(copy.actions, actions, JSON.stringify(error));
    assert.ok(!`${copy.headline} ${copy.explanation}`.includes('provider text'), 'the provider message never shows');
    assert.doesNotMatch(`${copy.headline} ${copy.explanation}`, /\b(model|AI)\b/i);
  }
});

test('failure screens escape the sentence, hide provider details and offer only applicable actions', async () => {
  const { default: FailureScreen } = await loadTsx('components/workspace/FailureScreen.tsx');
  const render = (error) => renderToStaticMarkup(React.createElement(FailureScreen, {
    error: { message: 'OpenAI org-secret said no', ...error }, sentence: 'Mia <laughed>.', onRetry() {}, onEdit() {}, onOpenTreeBank() {}
  }));
  const broken = render({ code: 'BAD_MODEL_RESPONSE', failure: failure('linguistic_failure', 'SPELLOUT_MISMATCH') });
  assert.match(broken, /data-babel-failure-screen="broken"/);
  assert.match(broken, /“Mia &lt;laughed&gt;\.”/);
  assert.match(broken, /role="alert"[^>]*><h2[^>]*>This tree came out broken\./);
  assert.match(broken, />Try again</);
  assert.match(broken, />Edit sentence</);
  assert.ok(!broken.includes('org-secret'));

  const rained = render({ code: 'PROVIDER_UNAVAILABLE' });
  assert.match(rained, /data-babel-failure-screen="noAnswer"/);

  const yours = render({ code: 'RATE_LIMITED_DAILY' });
  const babels = render({ code: 'DAILY_CAPACITY_REACHED' });
  for (const resting of [yours, babels]) {
    assert.match(resting, />Open Tree Bank</);
    assert.ok(!resting.includes('Try again'), 'no retry that cannot work until tomorrow');
  }
});

test('owned callback guards preserve arguments, receiver and successful return values', () => {
  const receiver = { base: 3 };
  const guarded = guardViewCallback(function (extra) { return this.base + extra; }, () => assert.fail('Unexpected failure'));
  assert.equal(guarded.call(receiver, 4), 7);
});

test('a failed scheduled draw reports its original error and stops that draw', () => {
  const error = new Error('Failed SVG measurement');
  const events = [];
  const draw = guardViewCallback(() => {
    events.push('start');
    throw error;
  }, failure => events.push(failure));
  assert.equal(draw(), undefined);
  assert.deepEqual(events, ['start', error]);
});

test('callbacks without an owning boundary do not swallow errors', () => {
  const error = new Error('Unowned callback');
  const draw = guardViewCallback(() => { throw error; }, rethrowViewError);
  assert.throws(draw, failure => failure === error);
});

test('an error while reporting is not converted into apparent success', () => {
  const reportingFailure = new Error('No boundary');
  const draw = guardViewCallback(() => { throw new Error('Draw failed'); }, () => { throw reportingFailure; });
  assert.throws(draw, failure => failure === reportingFailure);
});

test('error details describe Error and string throws without trusting object coercion', () => {
  assert.equal(describeViewError(new Error('Missing node')), 'Missing node');
  assert.equal(describeViewError('Worker did not return'), 'Worker did not return');
  assert.equal(describeViewError({ toString() { throw new Error('Unsafe coercion'); } }), 'Unexpected rendering error.');
  assert.equal(describeViewError(null), 'Unexpected rendering error.');
});

const browser = (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const events = [];
  let serial = 0;
  const body = { appendChild: anchor => { anchor.attached = true; } };
  const createElement = tag => ({ tag, click() { events.push(['click', this.href, this.download, this.attached]); },
    remove() { this.attached = false; } });
  const saved = { URL: globalThis.URL, document: globalThis.document };
  globalThis.URL = { createObjectURL: () => `blob:download-${++serial}`, revokeObjectURL: url => events.push(['revoke', url]) };
  globalThis.document = { body, createElement };
  t.after(() => Object.assign(globalThis, saved));
  return events;
};

test('a download keeps its URL readable for the lifetime, then releases it once', t => {
  const events = browser(t);
  const downloads = createFileDownloads();
  downloads.download(new Blob(['{}']), 'babel-failed-generation.json');
  assert.deepEqual(events, [['click', 'blob:download-1', 'babel-failed-generation.json', true]]);
  t.mock.timers.tick(DOWNLOAD_URL_LIFETIME_MS - 1);
  assert.equal(events.length, 1, 'Safari may still be reading the Blob');
  t.mock.timers.tick(1);
  assert.deepEqual(events.at(-1), ['revoke', 'blob:download-1']);
  downloads.release();
  assert.equal(events.filter(([kind]) => kind === 'revoke').length, 1);
});

test('unmounting releases each live download URL once, and later downloads still work', t => {
  const events = browser(t);
  const downloads = createFileDownloads();
  downloads.download(new Blob(['a']), 'a.txt');
  t.mock.timers.tick(DOWNLOAD_URL_LIFETIME_MS / 2);
  downloads.download(new Blob(['b']), 'b.txt');
  downloads.release();
  assert.deepEqual(events.filter(([kind]) => kind === 'revoke'),
    [['revoke', 'blob:download-1'], ['revoke', 'blob:download-2']]);
  t.mock.timers.tick(DOWNLOAD_URL_LIFETIME_MS);
  downloads.release();
  assert.equal(events.filter(([kind]) => kind === 'revoke').length, 2, 'no URL is released twice');
  downloads.download(new Blob(['c']), 'c.txt');
  t.mock.timers.tick(DOWNLOAD_URL_LIFETIME_MS);
  assert.deepEqual(events.at(-1), ['revoke', 'blob:download-3']);
});

test('raw model output downloads as plain text whatever media type the response names', async () => {
  const text = 'not <b>html</b> — ü';
  const data = Buffer.from(text, 'utf8').toString('base64');
  for (const mediaType of ['text/html', 'image/svg+xml', 'text/plain']) {
    const blob = rawOutputBlob({ mediaType, encoding: 'base64', data });
    assert.equal(blob.type, 'text/plain;charset=utf-8');
    assert.equal(await blob.text(), text);
  }
});

test('the failure record names the build that produced it, and loads in Node without one', async () => {
  const record = { message: 'Parse failed.', generationRecord: { runId: 'run-1' } };
  const unbuilt = failureRecordBlob(record);
  assert.equal(unbuilt.type, 'application/json');
  assert.deepEqual(JSON.parse(await unbuilt.text()), record);

  // Vite replaces __BABEL_BUILD__ with the stamp scripts/buildVersionPlugin.mjs reads.
  const bundled = await build({
    entryPoints: [new URL('../services/fileDownload.ts', import.meta.url).pathname],
    bundle: true, write: false, platform: 'node', format: 'esm',
    define: { __BABEL_BUILD__: JSON.stringify('0.1.0-beta+abc1234') }
  });
  const built = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString('base64')}`);
  const text = await built.failureRecordBlob(record).text();
  assert.deepEqual(JSON.parse(text), { build: '0.1.0-beta+abc1234', ...record });
  assert.match(text, /^\{\n  "build": "0\.1\.0-beta\+abc1234",/, 'the build leads the record');
});
