import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadTsx } from './helpers/loadTsx.mjs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { importClosure } from '../scripts/importGraph.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('public Babel never reaches the research controls or the internal app', () => {
  const reached = importClosure(['publicApp/main.tsx'], root);
  for (const file of ['App.tsx', 'index.tsx', 'components/ModelControls.tsx', 'hooks/useModelSelection.ts',
    'server/babelParser/researchModelCatalog.js']) {
    assert.ok(!reached.has(file), `public Babel must not import ${file}`);
  }
  assert.ok(reached.has('components/LazyTreeVisualizer.tsx'), 'public Babel shows Replay');
});

const loadComponent = async (file) => (await loadTsx(file)).default;

test('the public first screen is the sentence box and Analyze, without the internal controls', async () => {
  const PublicApp = await loadComponent('publicApp/PublicApp.tsx');
  const html = renderToStaticMarkup(React.createElement(PublicApp));
  assert.match(html, /aria-label="Sentence to analyse"/);
  assert.match(html.match(/<textarea\b[^>]*>.*?<\/textarea>/s)?.[0] ?? '',
    /placeholder="The farmer ate the pig\."[^>]*><\/textarea>/, 'the example belongs in the empty field');
  assert.match(html, /aria-label="Analyse sentence"/);
  assert.match(html, /aria-label="Tree Bank, 0 saved"/);
  assert.match(html, /aria-label="Babel, parse a new sentence"/, 'the logo returns to the sentence box');
  assert.match(html, /href="https:\/\/github\.com\/francisronge\/sylvan-architect-babel\/blob\/main\/PRIVACY\.md"/, 'the public input links its privacy notice');
  assert.ok((await readFile(path.join(root, 'PRIVACY.md'), 'utf8')).length > 0, 'and the notice exists');
  for (const absent of ['Arboretum Link', 'Constituent Glyphing', 'Minimalist Program', 'X-Bar Theory',
    'Save to Tree Bank', 'Reasoning', 'Hide Control Panel', 'Canopy', 'Notes', 'API Key',
    'Fullscreen']) {
    assert.ok(!html.includes(absent), `the public first screen shows no "${absent}"`);
  }
});

test('the sentence in the empty box has a finished tree', async t => {
  const { loadFarmerTree } = await import('../publicApp/farmerTree.ts');
  t.mock.method(globalThis, 'fetch', async url => new Response(await readFile(path.join(root, 'public', url))));
  const { analyses: [analysis] } = await loadFarmerTree();
  assert.equal(analysis.sentenceCheck, undefined, 'its words are in order');
});

test('the Tree Bank announces the saved count and open state', async () => {
  const TreeBankBranch = await loadComponent('components/workspace/TreeBankBranch.tsx');
  const render = (count, open = false) => renderToStaticMarkup(React.createElement(TreeBankBranch, { count, open, onToggle() {} }));
  assert.match(render(12), /aria-label="Tree Bank, 12 saved"/);
  assert.match(render(12, true), /aria-label="Tree Bank, open"/);
  for (const count of [0, 1, 12]) assert.ok(!/\btrees?\b/.test(render(count).replace(/<[^>]*>/g, ' ')), 'no count is printed');
});

test('the waiting tree grows on the measured wait, bottom-up, and never completes before the analysis', async () => {
  const { waitingTreeProgress, branchDrawn, WAITING_TREE_BRANCHES } = await loadTsx('components/workspace/WaitingTree.tsx');
  assert.equal(waitingTreeProgress(0), 0);
  assert.equal(waitingTreeProgress(-500), 0, 'a clock behind the start shows no growth');
  assert.ok(waitingTreeProgress(71_000) > 0.9);
  assert.ok(waitingTreeProgress(3_600_000) < 1, 'an hour on, the tree is still short of complete');
  const lastBranch = WAITING_TREE_BRANCHES.length - 1;
  assert.ok(branchDrawn(waitingTreeProgress(3_600_000), lastBranch) > 0.99);
  assert.ok(branchDrawn(waitingTreeProgress(44_000), lastBranch) === 0, 'at the median wait the root is not yet joined');
  // Merge builds upward: each branch starts at its daughter, and a mother joins only after her daughters' phrases.
  for (const branch of WAITING_TREE_BRANCHES) {
    const motherOfDaughter = WAITING_TREE_BRANCHES.findIndex(other => other.mother === branch.daughter);
    if (motherOfDaughter !== -1) assert.ok(motherOfDaughter < WAITING_TREE_BRANCHES.indexOf(branch), `${branch.daughter} is built before it joins ${branch.mother}`);
  }
});

test('the waiting screen escapes the sentence and announces where to find the result without a countdown', async () => {
  const WaitingTree = await loadComponent('components/workspace/WaitingTree.tsx');
  const html = renderToStaticMarkup(React.createElement(WaitingTree, { sentence: 'Mia <laughed>.', startedAt: Date.now() }));
  assert.match(html, /“Mia &lt;laughed&gt;\.”/);
  assert.match(html, /role="status"[^>]*>[^<]*Tree Bank/);
  assert.ok(!/\d:\d\d/.test(html.replace(/<[^>]*>/g, ' ')), 'no timer');
});

test('Vercel builds public Babel, never the internal app with its research controls', async () => {
  const vercel = JSON.parse(await readFile(path.join(root, 'vercel.json'), 'utf8'));
  assert.equal(vercel.buildCommand, 'npm run build:public');
});
