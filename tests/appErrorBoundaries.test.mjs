import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import 'fake-indexeddb/auto';
import { findButton, findElement, installMinimalDom, invoke } from './helpers/minimalDom.mjs';
import { saveTreeBankEntry } from '../services/treeBankStore.ts';

// The real App and root boundary run in React's client renderer. The lazily
// loaded Replay renderer is replaced by a marker, which a test can make throw
// while rendering, so no Replay worker starts.
const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL('..', import.meta.url));
const entry = `
  import React from 'react';
  export { default as App } from './App.tsx';
  export { default as RootErrorBoundary } from './components/RootErrorBoundary.tsx';
`;
const stub = `
  import React from 'react';
  export default function Replay({ animated, initialReplayStep, autoPlay, printTarget, sentence }) {
    if (globalThis.__failReplay) throw new Error('Simulated Replay render failure');
    if (printTarget) return React.createElement('p', { 'data-print': printTarget, role: 'alert' }, sentence);
    return React.createElement('p', { 'data-view': animated ? 'replay' : 'static',
      'data-initial-step': String(initialReplayStep), 'data-autoplay': String(autoPlay) }, sentence);
  }
  export const preloadTreeVisualizer = () => Promise.resolve(Replay);`;
const compiled = await build({
  stdin: { contents: entry, resolveDir: root, loader: 'tsx' },
  bundle: true, write: false, platform: 'node', format: 'esm', jsx: 'automatic', loader: { '.css': 'empty' },
  define: { 'import.meta.env': '{"DEV":true}' },
  plugins: [{ name: 'app-boundary-test', setup(builder) {
    builder.onResolve({ filter: /\/LazyTreeVisualizer$/ }, ({ importer }) =>
      (importer.endsWith('App.tsx') || importer.endsWith('Press.tsx')) ? { path: 'replay', namespace: 'stub' } : undefined);
    builder.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: stub, loader: 'tsx', resolveDir: root }));
    builder.onResolve({ filter: /^[^./]/ }, ({ path: specifier }) => ({
      path: import.meta.resolve(specifier), external: true
    }));
  } }]
});
const container = installMinimalDom();
const React = require('react');
const { createRoot } = require('react-dom/client');
const { App, RootErrorBoundary } = await import(
  `data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString('base64')}`
);
const bundle = JSON.parse(readFileSync(new URL('../fixtures/normalized/mia-laughed.xbar.json', import.meta.url), 'utf8'));

const act = callback => React.act(async () => { await callback(); });
const alert = () => findElement(container, element => element.getAttribute('role') === 'alert');
const view = name => findElement(container, element => element.getAttribute('data-view') === name);
const sentenceBox = () => findElement(container, element => element.getAttribute('aria-label') === 'Sentence to analyze');
const home = () => findElement(container, element => element.getAttribute('aria-label') === 'Babel, parse a new sentence');
// Each call is a new analysis, so the view boundary renders it afresh.
const showAnalysis = () => globalThis.__BABEL_DEV_SET_ANALYSIS__(structuredClone(bundle), { sentence: 'Mia laughed' });

test('a view that fails to render shows a retryable notice and keeps the analysis and header', async t => {
  const errors = [];
  t.mock.method(console, 'error', (...args) => errors.push(args.map(String).join(' ')));
  t.after(() => { delete globalThis.__failReplay; });
  const reactRoot = createRoot(container);
  await act(() => reactRoot.render(React.createElement(RootErrorBoundary, null, React.createElement(App))));
  await act(showAnalysis);
  assert.equal(view('replay')?.textContent, 'Mia laughed', 'an analysis opens in Replay');
  assert.equal(sentenceBox(), null, 'the tree screen gives the sentence bar\'s room to the tree');

  globalThis.__failReplay = true;
  await act(showAnalysis);
  assert.equal(alert()?.textContent, 'Could not display this view.');
  assert.match(container.textContent, /Your analysis is unchanged\./);
  assert.match(container.textContent, /Simulated Replay render failure/, 'the notice keeps the error details');
  assert.equal(view('replay'), null);
  assert(errors.some(message => message.includes('Babel view failed:')), 'the boundary reports the failure');
  assert(findElement(container, element => element.tagName === 'H1' && element.textContent === 'Sylvan Architect Babel'), 'the header stays');
  const save = findButton(container, 'Save to Tree Bank');
  assert.equal(save?.hasAttribute('disabled'), false, 'the analysis is still held, so it can still be saved');
  assert(home(), 'the logo still leads back to the sentence box');

  globalThis.__failReplay = false;
  await act(() => invoke(findButton(container, 'Retry view'), 'onClick'));
  assert.equal(alert(), null);
  assert.equal(view('replay')?.textContent, 'Mia laughed', 'retry shows the same analysis again');

  globalThis.__failReplay = true;
  await act(showAnalysis);
  assert.equal(alert()?.textContent, 'Could not display this view.');
  await act(() => invoke(home(), 'onClick'));
  assert.equal(alert(), null, 'leaving for the input screen clears the notice');
  assert(sentenceBox(), 'and shows the sentence bar');
  globalThis.__failReplay = false;
  await act(() => invoke(findButton(container, 'Tree Bank ('), 'onClick'));
  await act(() => invoke(findButton(container, 'Back to Arboretum'), 'onClick'));
  assert.equal(view('replay')?.textContent, 'Mia laughed', 'returning from the Tree Bank shows the analysis the app kept');

  await act(() => reactRoot.unmount());
});

test('a failure above every view replaces the page with a restart notice instead of a blank page', async t => {
  t.mock.method(console, 'error', () => {});
  let fail = true;
  const Workspace = () => {
    if (fail) throw new Error('Simulated app failure');
    return React.createElement('p', { 'data-view': 'restarted' }, 'Babel');
  };
  const reactRoot = createRoot(container);
  await act(() => reactRoot.render(React.createElement(RootErrorBoundary, null, React.createElement(Workspace))));
  assert.equal(alert()?.textContent, 'Babel stopped displaying.');
  assert.match(container.textContent, /Your Tree Bank is saved in this browser and is unchanged\./);
  assert.match(container.textContent, /Simulated app failure/);

  fail = false;
  await act(() => invoke(findButton(container, 'Restart Babel'), 'onClick'));
  assert.equal(alert(), null);
  assert(view('restarted'));
  await act(() => reactRoot.unmount());
});

const settle = async (ready) => {
  for (let tries = 0; tries < 50 && !ready(); tries++) await act(() => new Promise(resolve => setTimeout(resolve, 10)));
  assert.ok(ready(), 'the awaited state arrives');
};

test('the internal app opens every save in Replay: older Canopy and Notes saves paused on the finished tree', async t => {
  // A shortcut waits for the catalogue's first print before opening the
  // book. Let the real press see the marker's error on its next frame.
  // The book itself can still open Replay and retry the print on return.
  const paper = () => findElement(document.body, element => element.getAttribute('data-print') === 'paper');
  const frames = new Map();
  let nextFrame = 0;
  t.mock.method(globalThis, 'requestAnimationFrame', callback => {
    frames.set(++nextFrame, callback);
    return nextFrame;
  });
  t.mock.method(globalThis, 'cancelAnimationFrame', id => frames.delete(id));
  HTMLElement.prototype.querySelector = function (selector) {
    return selector === '[role="alert"]' ? findElement(this, element => element.getAttribute('role') === 'alert') : null;
  };
  t.after(() => { delete HTMLElement.prototype.querySelector; });
  globalThis.MutationObserver = class {
    observe() {}
    disconnect() {}
  };
  t.after(() => { delete globalThis.MutationObserver; });
  const saves = [['notes', null], ['tree', 2], ['derivation', 3], ['derivation', null]];
  for (const [index, [view, replayStep]] of saves.entries()) {
    const at = new Date(Date.UTC(2026, 9, 1 + index)).toISOString();
    await saveTreeBankEntry({ id: `save-${index}`, sentence: 'Mia laughed.', framework: 'xbar', activeParseIndex: 0,
      bundle, view, replayStep, createdAt: at, updatedAt: at });
  }
  const reactRoot = createRoot(container);
  await act(() => reactRoot.render(React.createElement(App)));
  try {
    // Newest first: the Replay saves, then the Canopy save, then the Notes save.
    const expected = [['null', 'true'], ['3', 'false'], [String(Number.MAX_SAFE_INTEGER), 'false'], [String(Number.MAX_SAFE_INTEGER), 'false']];
    for (const [position, [initialStep, autoPlay]] of expected.entries()) {
      await act(() => invoke(findButton(container, 'Tree Bank ('), 'onClick'));
      if (position) {
        await settle(() => findButton(container, 'Put back'));
        assert.equal(paper()?.textContent, 'Mia laughed.', 'the restored book requests its printed tree');
        await act(() => invoke(findButton(container, 'Catalogue'), 'onClick'));
      }
      await settle(() => (container.textContent.match(/Mia laughed\./g) || []).length === saves.length);
      const openButtons = [];
      const visit = node => { for (const child of node.childNodes) if (child.nodeType === 1) {
        if (child.tagName === 'BUTTON' && child.getAttribute('aria-label') === 'Read Mia laughed.') openButtons.push(child);
        visit(child);
      } };
      visit(container);
      assert.equal(openButtons.length,saves.length);
      await act(() => invoke(openButtons[position], 'onClick', {detail:0}));
      await settle(paper);
      assert.equal(openButtons[position].getAttribute('aria-busy'), 'true', 'the selected title awaits its print');
      await act(() => {
        for (const [id, run] of [...frames]) {
          if (frames.delete(id)) run(performance.now());
        }
      });
      const replay = findButton(container, 'Replay');
      assert.ok(replay, 'a failed print still leaves Replay available');
      await act(() => invoke(replay, 'onClick'));
      await settle(() => view('replay'));
      assert.equal(view('replay').getAttribute('data-initial-step'), initialStep === 'null' ? 'undefined' : initialStep,
        `save ${position + 1} starts on its frame`);
      assert.equal(view('replay').getAttribute('data-autoplay'), autoPlay, `save ${position + 1} ${autoPlay === 'true' ? 'plays' : 'is paused'}`);
      assert.equal(findElement(container, element => element.getAttribute('aria-label') === 'Sentence to analyze'), null,
        'a reopened save gives the whole workspace to its tree');
    }
  } finally {
    await act(() => reactRoot.unmount());
  }
});
