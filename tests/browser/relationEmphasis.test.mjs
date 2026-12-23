import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from 'playwright';
import { buildQualificationReviewRuntime } from '../../scripts/buildContractQualificationReviewRuntime.mjs';
import { prepareReplay } from '../../replay/prepareReplay.ts';
import { bundleTsxEntry } from '../helpers/browserBundle.mjs';

// Run explicitly with Node's test runner; the offline gate needs no browser install.
test('relation emphasis survives a redraw, and hovering quiet ink preserves its geometry', async () => {
  const tree = { id: 'vp', label: 'VP', children: [
    { id: 'v', label: 'V', word: 'read' }, { id: 'dp', label: 'DP', word: 'books' }
  ] };
  const stages = [{ statement: 'Build a phrase.', stageRecord: 'Two independent authored claims.', workspaceForest: [tree], relations: [
    { relation: 'ThetaAssignment', anchors: { predicate: 'v', Theme: 'dp' } },
    { relation: 'An open Case claim', anchors: { source: 'v', recipient: 'dp' }, values: { case: 'accusative' } }
  ] }];
  const steps = prepareReplay({ sentence: 'read books', derivationStages: stages, includePlayback: true }).playbackSteps;
  const moment = steps.findIndex(step => step.replayRelationIdentity?.relationIndex === 1);
  assert(moment >= 0);
  const runtime = await buildQualificationReviewRuntime();
  const script = await bundleTsxEntry(`import React from 'react'; import {createRoot} from 'react-dom/client';
      import TreeVisualizer from './components/TreeVisualizer';
      createRoot(document.getElementById('root')).render(<TreeVisualizer data={${JSON.stringify(tree)}}
        derivationStages={${JSON.stringify(stages)}} sentence="read books" animated />);`);
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
    const errors = [];
    page.on('pageerror', error => errors.push(String(error)));
    await page.setContent(`<style>${runtime.css}</style><div id="root" style="height:900px"></div><script>${script}</script>`);
    const svg = page.locator('svg[data-babel-rendered-step]');
    await svg.waitFor();
    if (await page.getByRole('button', { name: 'Pause', exact: true }).count()) await page.getByRole('button', { name: 'Pause', exact: true }).click();
    await page.evaluate(() => document.fonts.ready);
    await page.locator('input[type=range]').fill(String(moment));
    await page.waitForFunction(i => document.querySelector('svg[data-babel-rendered-step]')?.getAttribute('data-babel-rendered-step') === String(i), moment);
    const quiet = page.locator('svg .vr-item[data-vr-stage-index="0"][data-vr-relation-index="0"]').first();
    await quiet.waitFor();
    const old = await svg.locator(':scope > g').elementHandle();
    await page.setViewportSize({ width: 1000, height: 900 });
    await page.waitForFunction(old => !old.isConnected && document.querySelector('svg[data-babel-rendered-step]'), old);
    await page.waitForFunction(() => document.querySelector('svg .vr-relation-quiet'));
    const measure = element => {
      const { x, y, width, height } = element.getBBox();
      return { opacity: getComputedStyle(element).opacity, filter: getComputedStyle(element).filter,
        box: [x, y, width, height], paths: [...element.querySelectorAll('path')].map(path => [path.getAttribute('d'), getComputedStyle(path).strokeWidth]) };
    };
    assert.equal(await page.locator('svg .vr-relation-active').first().evaluate(element => getComputedStyle(element).opacity), '1');
    const before = await quiet.evaluate(measure);
    assert.equal(before.opacity, '0.3');
    await quiet.dispatchEvent('mousemove', { clientX: 200, clientY: 250 });
    await page.waitForFunction(() => document.querySelector('svg .vr-relation-hovered'));
    const after = await quiet.evaluate(measure);
    assert.match(after.filter, /drop-shadow/);
    assert.deepEqual({ ...after, filter: before.filter }, before);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test('an agreement restatement shares one plaque and keeps both Replay moments and quiet hover', async () => {
  const tree = { id: 'tp', label: 'TP', children: [{ id: 't', label: 'T' }, { id: 'dp', label: 'DP', word: 'Mia' }] };
  const values = { case: 'nominative', phiFeatures: 'third-person singular' };
  const stages = [
    { statement: 'Agreement.', stageRecord: 'First claim.', workspaceForest: [tree], relations: [
      { relation: 'Agree', anchors: { probe: 't', goal: 'dp' }, values }
    ] },
    { statement: 'Restate agreement.', stageRecord: 'The same assignment remains.', workspaceForest: [tree], relations: [
      { relation: 'Agree', anchors: { probe: 't', goalAtAgreement: 'dp' }, values },
      { relation: 'An independent description', anchors: { participant: 'dp' } }
    ] }
  ];
  const steps = prepareReplay({ sentence: 'Mia', derivationStages: stages, includePlayback: true }).playbackSteps;
  const runtime = await buildQualificationReviewRuntime();
  const script = await bundleTsxEntry(`import React from 'react'; import {createRoot} from 'react-dom/client';
      import TreeVisualizer from './components/TreeVisualizer';
      createRoot(document.getElementById('root')).render(<TreeVisualizer data={${JSON.stringify(tree)}}
        derivationStages={${JSON.stringify(stages)}} sentence="Mia" animated />);`);
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
    const errors = []; page.on('pageerror', error => errors.push(String(error)));
    await page.setContent(`<style>${runtime.css}</style><div id="root" style="height:900px"></div><script>${script}</script>`);
    await page.locator('svg[data-babel-rendered-step]').waitFor();
    if (await page.getByRole('button', { name: 'Pause', exact: true }).count()) await page.getByRole('button', { name: 'Pause', exact: true }).click();
    for (const [si, ri] of [[0, 0], [1, 0], [1, 1]]) {
      const index = steps.findIndex(step => step.replayRelationIdentity?.stageIndex === si && step.replayRelationIdentity.relationIndex === ri);
      assert(index >= 0);
      await page.locator('input[type=range]').fill(String(index));
      await page.waitForFunction(i => document.querySelector('svg[data-babel-rendered-step]')?.getAttribute('data-babel-rendered-step') === String(i), index);
      // The Agree values its goal's Case, so its plaque is the Case/agreement composition
      // (Francis, 30 Oct 2026): it carries its owners on its frame, as in featureComposition.test.mjs.
      const plaque = page.locator('svg .babel-feature-plaque');
      await plaque.waitFor({ state: 'attached' });
      assert.equal(await plaque.count(), 1);
      assert.equal(await plaque.evaluate(e => e.classList.contains('babel-case-feature-plaque')), true);
      const frame = plaque.locator('.babel-feature-plaque-frame');
      const owner = await frame.evaluate(e => e.closest('.vr-item').getAttribute('data-vr-owner-refs'));
      assert.equal(owner, si === 0 ? '0:0' : '0:0 1:0');
      await page.locator('svg[data-babel-rendered-step]').evaluate(svg =>
        Promise.all(svg.getAnimations({ subtree: true }).map(animation => animation.finished.catch(() => {}))));
      assert.equal(await frame.evaluate(e => getComputedStyle(e.closest('.vr-item')).opacity), ri === 0 ? '1' : '0.3');
      if (ri === 1) {
        const measure = e => ({ rect: e.querySelector('rect').outerHTML, text: e.textContent, transform: e.getAttribute('transform') });
        const before = await plaque.evaluate(measure);
        await frame.dispatchEvent('mousemove', { clientX: 200, clientY: 250 });
        await page.waitForFunction(() => document.querySelector('svg .vr-relation-hovered'));
        assert.deepEqual(await plaque.evaluate(measure), before);
      }
    }
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test('Next eases new syntax and a quieted relation in, and leaves everything already on screen alone', async t => {
  const build = [
    { id: 'v', label: 'V', word: 'read' }, { id: 'dp', label: 'DP', word: 'books' }
  ];
  const tree = { id: 'vp', label: 'VP', children: build };
  const stages = [{ statement: 'Build a phrase.', stageRecord: 'Two independent authored claims.', workspaceForest: [tree], relations: [
    { relation: 'ThetaAssignment', anchors: { predicate: 'v', Theme: 'dp' } },
    { relation: 'An open Case claim', anchors: { source: 'v', recipient: 'dp' }, values: { case: 'accusative' } }
  ] }];
  const steps = prepareReplay({ sentence: 'read books', derivationStages: stages, includePlayback: true }).playbackSteps;
  const runtime = await buildQualificationReviewRuntime();
  const script = await bundleTsxEntry(`import React from 'react'; import {createRoot} from 'react-dom/client';
      import TreeVisualizer from './components/TreeVisualizer';
      createRoot(document.getElementById('root')).render(<TreeVisualizer data={${JSON.stringify(tree)}}
        derivationStages={${JSON.stringify(stages)}} sentence="read books" animated autoPlay={false} />);`);
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  for (const reducedMotion of ['no-preference', 'reduce']) {
    const page = await browser.newPage({ viewport: { width: 1200, height: 900 }, reducedMotion });
    await page.setContent(`<style>${runtime.css}</style><div id="root" style="height:900px"></div><script>${script}</script>`);
    await page.locator('svg[data-babel-rendered-step="0"]').waitFor();
    await page.evaluate(() => document.fonts.ready);
    // Read every mark in the frame that first shows a step, before it is painted.
    const next = index => page.evaluate(index => new Promise(resolve => {
      const svg = document.querySelector('svg[data-babel-rendered-step]');
      const read = () => [...svg.querySelectorAll('.node-group,path.branch,.vr-item:not(.vr-relation-hit-target)')]
        .filter(mark => !mark.parentElement.closest('.vr-item')).map(mark => [
          mark.dataset.nodeGroupId ?? `${mark.getAttribute('class')} ${mark.dataset.vrOwnerRefs ?? mark.dataset.targetNodeId}`,
          Number(getComputedStyle(mark).opacity), mark.hasAttribute('mask')]);
      const observer = new MutationObserver(() => {
        if (svg.getAttribute('data-babel-rendered-step') !== String(index)) return;
        observer.disconnect();
        const first = read();
        Promise.all(svg.getAnimations({ subtree: true }).map(animation => animation.finished.catch(() => {}))).then(() => resolve({ first, last: read() }));
      });
      observer.observe(svg, { attributes: true });
      document.querySelector('button[title="Next step"]').click();
    }), index);
    let quieted = 0;
    // The first step has its own opening, so begin from the second.
    let known = new Set((await next(1)).last.filter(([, ink]) => ink).map(([key]) => key));
    for (let index = 2; index < steps.length; index++) {
      const { first, last } = await next(index);
      const settled = new Map(last.map(([key, ink]) => [key, ink]));
      quieted += last.filter(([, ink], mark) => ink === 0.3 && first[mark][1] > 0.35).length;
      assert.ok(last.every(([, , masked]) => !masked), 'no mask should outlive the step');
      for (const [key, ink, masked] of first) {
        if (key.includes('vr-item') || !settled.get(key)) continue;
        if (reducedMotion === 'reduce' || known.has(key)) assert.equal(ink, settled.get(key), `${key} changed at step ${index}`);
        else assert.ok(ink < settled.get(key) || masked, `${key} snapped in at step ${index}`);
      }
      known = new Set([...settled].filter(([, ink]) => ink).map(([key]) => key));
    }
    assert.equal(quieted > 0, reducedMotion !== 'reduce', 'an earlier relation should ease to its quiet ink');
    await page.close();
  }
});
