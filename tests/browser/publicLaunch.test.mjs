import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { chromium, webkit } from 'playwright';
import { build } from 'vite';
import { normalizeParseBundle } from '../../server/babelParser/parseNormalization.js';
import { catalogueTitles, readTreeBankSnapshot } from '../helpers/browserTreeBank.mjs';

// Exercise the actual split production bundle. A dev-server import has no hashed URL.
process.env.BABEL_APP = 'public';
const root = path.resolve(import.meta.dirname, '../..');
const saved = JSON.parse(await readFile(path.join(root, 'fixtures/normalized/mia-laughed.xbar.json'), 'utf8'));
const sentence = 'Mia laughed.';
const bundle = { ...normalizeParseBundle({ derivationStages: saved.analyses[0].derivationStages },
  'minimalism', sentence, 'gpt', true), sentence };

const detective = JSON.parse(await readFile(path.join(root, 'fixtures/showcase/scope-ellipsis-coordination.json'), 'utf8')).cases[2];
const detectiveBundle = { ...normalizeParseBundle({ analyses: detective.analyses }, 'minimalism',
  detective.sentence, 'gpt', true, { inputTokens: detective.inputTokens }), sentence: detective.sentence };

describe('public launch screens', () => {
  let outDir, rendererURL;
  before(async () => {
    outDir = await mkdtemp(path.join(tmpdir(), 'babel-public-'));
    const { output } = await build({ root, logLevel: 'silent', build: { outDir } });
    // Drop the actual drawing code, even when Rollup splits off a small loader.
    const renderer = path.join(root, 'components/TreeVisualizer.tsx');
    rendererURL = '/' + output.find(chunk => chunk.type === 'chunk' && chunk.modules[renderer]).fileName;
  });
  after(async () => {
    if (outDir) await rm(outDir, { recursive: true, force: true });
  });

  for (const engine of [chromium, webkit]) {
    describe(engine.name(), () => {
      let browser;
      after(() => browser?.close());
      const check = (name, run, options = {}) => test(name, { timeout: 45_000 }, async () => {
        browser ??= await engine.launch();
        const page = await browser.newPage({ viewport: { width: 375, height: 667 }, reducedMotion: 'reduce', hasTouch: true, ...options });
        page.setDefaultTimeout(20_000);
        const state = { requests: 0, offline: false, downloads: 0 };
        try {
          await page.context().route('**/*', route => {
            const { pathname } = new URL(route.request().url());
            if (pathname === '/api/parse') {
              state.requests++;
              if (state.hold) return state.hold.resolve(route);
              return state.error ? route.fulfill({ status: 429, json: { error: { code: state.error } } })
                : route.fulfill({ json: state.bundle ?? bundle });
            }
            if (pathname === rendererURL) {
              state.downloads++;
              if (state.offline) return route.abort();
            }
            const file = path.join(outDir, pathname === '/' ? 'index.html' : pathname);
            return existsSync(file) ? route.fulfill({ path: file }) : route.fulfill({ status: 404 });
          });
          const submit = async (text = sentence) => {
            const box = page.getByRole('textbox', { name: 'Sentence to analyze' });
            // In WebKit, Playwright can drop the text before the page receives it.
            // Send it again only then: a box that received it must keep it.
            await box.evaluate(node => {
              delete node.dataset.received;
              node.addEventListener('input', () => { node.dataset.received = 'true'; }, { once: true });
            });
            await box.fill(text);
            if (!await box.getAttribute('data-received')) await box.fill(text);
            assert.equal(await box.inputValue(), text, 'the box keeps the typed sentence');
            await page.getByRole('button', { name: 'Analyze sentence', exact: true }).click();
          };
          await run(page, state, submit);
        } finally { await page.close(); }
      });

      check('the loading mark stays until the tree is laid out', async (page, state, submit) => {
        await page.addInitScript(() => {
          const laidOut = new Promise(resolve => { window.finishLayout = resolve; });
          window.Worker = class extends Worker {
            constructor(url, options) { super(url, options); this.lays = String(url).includes('plaqueLayout'); }
            set onmessage(handle) { super.onmessage = this.lays ? event => laidOut.then(() => handle(event)) : handle; }
          };
        });
        await page.goto('https://babel.test/');
        await submit();
        await page.getByRole('slider').waitFor();
        const mark = page.getByRole('status', { name: 'Loading' });
        await mark.waitFor();
        await page.evaluate(() => window.finishLayout());
        await page.locator('.node-group').first().waitFor();
        assert.equal(await mark.count(), 0);
      });

      check('a hidden result saves immediately and starts playing on return', async (page, state, submit) => {
        await page.clock.install();
        await page.goto('https://babel.test/');
        await page.evaluate(() => {
          Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
          Object.defineProperty(document, 'hidden', { configurable: true, value: true });
          document.dispatchEvent(new Event('visibilitychange'));
        });
        await submit();
        await page.getByRole('button', { name: 'Tree Bank, 1 saved' }).waitFor();
        await page.locator('.node-group').first().waitFor();
        await page.clock.runFor(2300);
        assert.equal(await page.getByRole('slider').inputValue(), '0');
        await page.evaluate(() => {
          delete document.visibilityState;
          delete document.hidden;
          document.dispatchEvent(new Event('visibilitychange'));
        });
        await page.waitForFunction(() => document.querySelector('input[type=range]').valueAsNumber > 0);
        assert.equal(state.requests, 1);
      });

      check('the public input screen gives a transient privacy link without cluttering the sentence card', async page => {
        await page.clock.install();
        await page.goto('https://babel.test/');
        const link = page.getByRole('link', { name: 'Privacy policy', exact: true });
        await link.waitFor();
        assert.equal(await link.getAttribute('href'), 'https://github.com/francisronge/sylvan-architect-babel/blob/main/PRIVACY.md');
        assert.equal(await link.getAttribute('target'), '_blank');
        assert.equal(await page.locator('[data-babel-tree-controls="bottom"] .glass-dark a').count(), 0);
        assert.equal(await page.locator('[data-babel-privacy-peek]').count(), 1);
        assert.equal(await page.locator('.privacy-peek-label').textContent(), 'Privacy');
        assert.equal(await page.locator('.privacy-peek').locator('span').count(), 1, 'the welcome notice is only one word');
        await page.clock.runFor(7100);
        assert.equal(await page.locator('[data-babel-privacy-peek]').count(), 0, 'the welcome link disappears after its brief introduction');
      });

      check('the welcome words and the privacy link stay clear of the sentence box in a short window', async page => {
        await page.goto('https://babel.test/');
        const words = page.getByText('Cast a thought into the generative soil to begin its derivation.');
        const link = page.getByRole('link', { name: 'Privacy policy', exact: true });
        const card = page.locator('[data-babel-tree-controls="bottom"] .glass-dark');
        for (const [width, height] of [[1200, 630], [844, 390], [375, 667]]) {
          await page.setViewportSize({ width, height });
          const [text, privacy, box] = await Promise.all([words, link, card].map(item => item.boundingBox()));
          assert.ok(box.y - text.y - text.height >= 40, `the words crowd the box at ${width} x ${height}`);
          assert.ok(privacy.y + privacy.height < box.y || privacy.x > box.x + box.width, `Privacy touches the box at ${width} x ${height}`);
        }
      });

      check('the bough pauses Replay in place and restores each parse', async (page, state, submit) => {
        state.bundle = detectiveBundle;
        await page.goto('https://babel.test/');
        await submit(detective.sentence);
        const header = page.locator('[data-babel-replay-header]');
        const panel = page.locator('[data-babel-replay-panel]');
        const slider = page.locator('input[type=range]');
        const tree = page.locator('svg[data-babel-tree]');
        const counter = page.getByRole('button', { name: /choose a parse/i });
        const leaf = n => page.getByRole('button', { name: 'Parse ' + n, exact: true });
        await page.locator('button[title="Pause"]').waitFor({ state: 'attached' });
        assert.equal(await counter.count(), 1);
        const top = (await page.locator('main').boundingBox()).y + 26;
        assert.equal((await header.boundingBox()).y, top);
        await counter.tap();
        await leaf(14).waitFor();
        const paused = await slider.inputValue();
        assert.equal((await header.boundingBox()).y, top);
        assert.equal(await tree.isVisible(), false);
        assert.equal(await panel.isVisible(), false);
        // A transitioning range track can still paint above its hidden panel.
        const layer = locator => locator.evaluate(el => Number(getComputedStyle(el).zIndex));
        const forest = await layer(page.locator('.parse-bough'));
        assert.ok(await layer(panel) < forest && forest < await layer(header));
        await page.keyboard.press('Escape');
        await page.locator('button[title="Play"]').waitFor();
        assert.equal(await slider.inputValue(), paused);
        assert.ok(await counter.evaluate(el => el === document.activeElement));
        await slider.press('Home');
        await slider.press('ArrowRight');
        await counter.press('ArrowDown');
        await page.keyboard.press('End');
        assert.ok(await leaf(14).evaluate(el => el === document.activeElement));
        await page.keyboard.press('Enter');
        await page.locator('button[title="Replay"]').waitFor();
        assert.equal(await slider.inputValue(), await slider.getAttribute('max'));
        assert.ok(await tree.isVisible());
        assert.ok(await page.getByRole('button', { name: 'Next parse' }).isDisabled());
        await page.setViewportSize({ width: 1280, height: 760 });
        await counter.click();
        assert.equal((await header.boundingBox()).y, (await page.locator('main').boundingBox()).y + 26);
        assert.equal(await leaf(14).getAttribute('aria-pressed'), 'true');
        await leaf(1).click();
        await page.locator('button[title="Play"]').waitFor();
        assert.equal(await slider.inputValue(), '1');
        assert.ok(await page.getByRole('button', { name: 'Previous parse' }).isDisabled());
        await page.getByRole('button', { name: 'Next parse' }).click();
        await page.locator('button[title="Replay"]').waitFor();
        await page.getByRole('button', { name: 'Previous parse' }).click();
        await page.locator('button[title="Play"]').waitFor();
        assert.equal(await slider.inputValue(), '1');
        assert.equal(state.requests, 1);
      });

      check('the bough lights the hovered leaf and branch without changing the parse', async (page, state, submit) => {
        state.bundle = detectiveBundle;
        await page.goto('https://babel.test/');
        await submit(detective.sentence);
        await page.getByRole('slider').press('End');
        const counter = page.getByRole('button', { name: /choose a parse/i });
        await counter.click();
        const leaf = n => page.getByRole('button', { name: 'Parse ' + n, exact: true });
        const color = n => page.locator('.bough-bud').nth(n - 1).locator('g > path').first()
          .evaluate(path => getComputedStyle(path).fill);
        const branches = () => page.locator('.bough-twigs path').evaluateAll(paths =>
          paths.map(path => getComputedStyle(path).stroke));
        const selected = await color(1);
        const idle = await color(9);
        const original = await branches();
        const position = await leaf(9).boundingBox();
        await leaf(9).hover();
        assert.notEqual(await color(9), idle);
        assert.notEqual(await color(9), selected);
        assert.notDeepEqual(await branches(), original);
        assert.equal(await color(1), selected);
        assert.equal(await leaf(1).getAttribute('aria-pressed'), 'true');
        assert.deepEqual(await leaf(9).boundingBox(), position);
        await counter.hover();
        assert.equal(await color(9), idle);
        assert.deepEqual(await branches(), original);
        await page.keyboard.press('Escape');
        await page.locator('button[title="Replay"]').waitFor();
        assert.equal(state.requests, 1);
      }, { hasTouch: false, viewport: { width: 1280, height: 760 } });

      check('touch can select every fork size and dismiss without losing the frame', async (page, state, submit) => {
        await page.setViewportSize({ width: 667, height: 375 });
        for (const count of [1, 2, 3, 5, 15]) {
          state.bundle = { ...detectiveBundle, analyses: Array.from({ length: count },
            (_, i) => detectiveBundle.analyses[i % detectiveBundle.analyses.length]) };
          await page.goto('https://babel.test/');
          await submit(detective.sentence);
          await page.locator('[data-babel-rendered-step]').waitFor();
          const counter = page.getByRole('button', { name: /choose a parse/i });
          if (count === 1) {
            assert.equal(await counter.count(), 0);
            continue;
          }
          await counter.tap();
          const options = page.getByRole('group', { name: 'Parses' }).getByRole('button');
          assert.equal(await options.count(), count);
          await options.last().tap();
          await page.locator('button[title="Replay"]').waitFor();
          assert.match(await counter.getAttribute('aria-label'), new RegExp('Parse ' + count + ' of ' + count + ','));
          await counter.tap();
          assert.equal(await options.last().getAttribute('aria-pressed'), 'true');
          await page.touchscreen.tap(70, 200);
          await page.locator('button[title="Replay"]').waitFor();
        }
        assert.equal(state.requests, 5);
      });

      check('Retry view recovers a dropped download without regenerating', async (page, state, submit) => {
        state.offline = true;
        await page.goto('https://babel.test/');
        await submit();
        const retry = page.getByRole('button', { name: 'Retry view' });
        await retry.waitFor();
        const failed = state.downloads;
        assert.ok(failed > 0);
        state.offline = false;
        await retry.click();
        await page.getByRole('slider').waitFor();
        assert.ok(state.downloads > failed);
        const button = name => page.getByRole('button', { name, exact: true });
        await button('Tree Bank, 1 saved').click();
        await (await catalogueTitles(page)).first().press('Enter');
        await button('Make a copy').click();
        await button('Copy and edit').click();
        await button('Done').waitFor();
        assert.equal(state.requests, 1);
      }, { viewport: { width: 1280, height: 800 } });

      check('a daily limit replaces the entire empty workspace', async (page, state, submit) => {
        state.error = 'RATE_LIMITED_DAILY';
        await page.goto('https://babel.test/');
        await submit();
        const illustration = page.locator('[data-babel-failure-screen="visitorLimit"] svg').first();
        await illustration.waitFor();
        assert.equal(await illustration.evaluate(svg => svg.getAnimations({ subtree: true }).length), 0,
          'reduced motion keeps the failure illustration still');
        assert.equal(await page.getByText('Awaiting Structural Genesis').count(), 0);
      });

      check('a pending analysis cannot create stranded copies and finishing it enables one edit', async (page, state, submit) => {
        await page.goto('https://babel.test/');
        const button = name => page.getByRole('button', { name, exact: true });
        await submit();
        await button('Tree Bank, 1 saved').waitFor();
        await button('Babel, parse a new sentence').click();
        state.hold = Promise.withResolvers();
        await submit();
        const second = await state.hold.promise;
        await button('Tree Bank, 1 saved').click();
        await (await catalogueTitles(page)).first().press('Enter');
        await button('Make a copy').click();
        const edit = button('Copy and edit');
        await edit.waitFor();
        assert.ok(await edit.isDisabled());
        // A first visit also shelves the starter gallery.
        const own = async () => (await readTreeBankSnapshot(page)).savedWorks.filter(work => !work.id.startsWith('hexagon-')).length;
        assert.equal(await own(), 1);
        await second.fulfill({ json: bundle });
        await edit.click();
        await button('Done').waitFor();
        assert.equal(await own(), 3, 'two originals and a single copy');
        assert.equal(state.requests, 2);
      }, { viewport: { width: 1280, height: 800 } });

      check('waiting keeps the quotation and the entire status in reach on a small phone', async (page, state, submit) => {
        await page.goto('https://babel.test/');
        for (const text of [sentence, 'word '.repeat(119) + 'ends.']) {
          state.hold = Promise.withResolvers();
          await submit(text);
          const route = await state.hold.promise;
          const screen = page.locator('[data-babel-waiting-tree]');
          await screen.waitFor();
          await page.evaluate(() => document.fonts.ready);
          for (const [width, height] of [[844, 390], [375, 667], [390, 844]]) {
            await page.setViewportSize({ width, height });
            const visible = await screen.evaluate(el => [...el.querySelectorAll('p')].every(line => {
              const { top, bottom, left, right } = line.getBoundingClientRect();
              return [top + 2, bottom - 2].every(y => line.contains(document.elementFromPoint((left + right) / 2, y)));
            }));
            assert.ok(visible, text.length + ' characters at ' + width + ' × ' + height);
          }
          await route.fulfill({status: 429, json: {error: {code: 'PROVIDER_QUOTA'}}});
          await page.getByRole('button', { name: 'Edit sentence' }).click();
        }
      });

      check('Arabic input keeps its base direction while waiting and after failure', async (page, state) => {
        await page.goto('https://babel.test/');
        const direction = loc => loc.evaluate(el => getComputedStyle(el).direction);
        const field = page.getByRole('textbox', { name: 'Sentence to analyze' });
        await field.fill('أكل المزارع التفاحة. هل أكلت ميا 3 تفاحات؟');
        assert.equal(await direction(field), 'rtl');
        state.hold = Promise.withResolvers();
        await page.getByRole('button', { name: 'Analyze sentence' }).click();
        const route = await state.hold.promise;
        assert.equal(await direction(page.locator('[data-babel-waiting-tree] p').first()), 'rtl');
        await route.fulfill({status: 429, json: {error: {code: 'NETWORK_CAPACITY_REACHED'}}});
        assert.equal(await direction(page.locator('[data-babel-failure-screen] p').first()), 'rtl');
        await page.getByRole('heading', { name: /network has reached/ }).waitFor();
      });

      check('failure actions fit in landscape and below long input', async (page, state, submit) => {
        state.error = 'BAD_MODEL_RESPONSE';
        await page.goto('https://babel.test/');
        for (const [width, height, text] of [[844, 390, sentence], [375, 667, 'word '.repeat(119) + 'ends.'],
          [1366, 768, 'word '.repeat(119) + 'ends.']]) {
          await page.setViewportSize({ width, height });
          await submit(text);
          const screen = page.locator('[data-babel-failure-screen]');
          await screen.waitFor();
          await page.evaluate(() => document.fonts.ready);
          for (const action of ['Try again', 'Edit sentence']) {
            const bounds = await screen.getByRole('button', { name: action }).boundingBox();
            assert.ok(bounds.y >= 0 && bounds.y + bounds.height <= height, action + ' at ' + width + ' × ' + height);
          }
          await screen.getByRole('button', { name: 'Edit sentence' }).tap();
          assert.equal(await page.getByRole('textbox').inputValue(), text);
        }
      });
    });
  }
});
