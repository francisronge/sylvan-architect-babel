import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium, webkit } from 'playwright';
import { normalizeParseBundle } from '../../server/babelParser/parseNormalization.js';
import { startBrowserTestServer } from '../helpers/browserTestServer.mjs';
import { finishParseWhileWriting, catalogueTitles, readTreeBankSnapshot, replaySavedTitle } from '../helpers/browserTreeBank.mjs';

// This file serves public Babel; node --test runs each file in its own process.
process.env.BABEL_APP = 'public';

const root = fileURLToPath(new URL('../../', import.meta.url));
// Share Vite's dependency cache within this file. Each case owns its browser and storage.
let server;
test.before(async () => { server = await startBrowserTestServer({ root }); });
test.after(() => server?.close());

const saved = JSON.parse(await readFile(new URL('../../fixtures/normalized/mia-laughed.xbar.json', import.meta.url), 'utf8'));
const bundle = { ...normalizeParseBundle({ analyses: [{ derivationStages: saved.analyses[0].derivationStages }] },
  'minimalism', 'Mia laughed.', 'gpt', true), sentence: 'Mia laughed.' };

const starButton = page => page.getByRole('button', { name: 'Star', exact: true });
const replayShown = page => page.locator('[data-babel-replay-panel]').waitFor();
const works = async page => (await readTreeBankSnapshot(page)).savedWorks;

test('an incoming public analysis saves alongside an unfinished note without taking focus', { timeout: 45_000 }, async t => {
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  await finishParseWhileWriting(page, server.url, bundle, true);
});

test('public Babel saves every finished parse and honours earlier stars without organising in Replay', { timeout: 180_000 }, async t => {
  for (const [name, engine, width] of [['chromium', chromium, 1440], ['webkit', webkit, 390]]) await t.test(`${name} ${width}px`, async () => {
    const browser = await engine.launch({ headless: true });
    let context;
    try {
      context = await browser.newContext({ viewport: { width, height: 900 } });
      const page = await context.newPage(), errors = [];
      let requests = 0;
      page.on('pageerror', error => errors.push(String(error)));
      await context.route('**/api/parse', route => { requests++; return route.fulfill({ status: 200, json: bundle }); });
      await page.goto(server.url);
      await page.getByRole('textbox', { name: 'Sentence to analyze' }).fill('Mia laughed.');
      await page.getByRole('button', { name: 'Analyze sentence', exact: true }).click();
      await replayShown(page);

      // Saved as it arrives, unstarred, with nothing pressed.
      await page.getByRole('button', { name: 'Tree Bank, 1 saved', exact: true }).waitFor();
      const [first] = await works(page);
      assert.equal(first.sentence, 'Mia laughed.');
      assert.equal(first.framework, 'minimalism');
      assert.equal('kept' in first, false);
      assert.equal(await starButton(page).count(), 0);
      assert.equal(await page.getByRole('button',{ name:/add to (folder|gallery)/i }).count(), 0);
      // A work marked by a previous Babel still carries that metadata.
      const mark = (id, kept) => page.evaluate(async ({id,kept}) => {
        await (await import('/services/treeBankStore.ts')).setTreeBankEntryKept(id,kept);
      }, {id,kept});
      await mark(first.id,true);
      const [starred] = await works(page);
      assert.equal(starred.kept, true);
      assert.equal(starred.updatedAt, first.updatedAt, 'starring keeps the order');

      // A second parse is a second entry, unstarred.
      await page.getByRole('button', { name: 'Babel, parse a new sentence' }).click();
      await page.getByRole('button', { name: 'Analyze sentence', exact: true }).click();
      await page.getByRole('button', { name: 'Tree Bank, 2 saved', exact: true }).waitFor();
      assert.equal(await starButton(page).count(),0);
      assert.deepEqual((await works(page)).map(work => work.kept === true).sort(), [false, true]);

      // Reading it after a reload preserves the stored flag and order.
      await page.reload();
      await page.getByRole('button', { name: 'Tree Bank, 2 saved', exact: true }).click();
      const starredIndex = (await works(page)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || 0)
        .findIndex(work => work.kept === true);
      await replaySavedTitle(page,starredIndex);
      await replayShown(page);
      assert.equal(await starButton(page).count(),0);
      assert.deepEqual((await works(page)).find(work=>work.id===first.id),starred);
      await mark(first.id,false);
      assert.ok((await works(page)).every(work => !('kept' in work)), 'unstarring removes the flag');
      assert.equal((await works(page)).length, 2, 'opening a saved entry saves nothing new');

      assert.equal(requests, 2);
      assert.deepEqual(errors, []);
    } finally { await context?.close(); await browser.close(); }
  });
});

test('retrying a failed automatic save keeps the existing analysis and starts no parse', {timeout:60_000},async t=>{
  const browser=await chromium.launch({headless:true});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:390,height:844},reducedMotion:'reduce'});
  let requests=0;
  await page.route('**/api/parse',route=>{requests++;return route.fulfill({status:200,json:bundle});});
  await page.goto(server.url);
  const form=page.getByRole('textbox',{name:'Sentence to analyze'});
  await form.fill(bundle.sentence);
  await page.evaluate(()=>{
    const add=IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add=function(...args){
      const request=add.apply(this,args);
      if(this.name==='savedWorks'){
        IDBObjectStore.prototype.add=add;
        this.transaction.abort();
      }
      return request;
    };
  });
  await page.getByRole('button',{name:'Analyze sentence',exact:true}).click();
  await replayShown(page);
  await page.getByRole('alert').waitFor({timeout:6000});
  assert.equal((await works(page)).length,0);
  const replay=await page.locator('[data-babel-replay-panel]').elementHandle();
  await page.getByRole('button',{name:'Retry save'}).click({timeout:3200});
  await page.getByRole('button',{name:'Tree Bank, 1 saved',exact:true}).waitFor({timeout:5000});
  assert.equal(await replay.evaluate(p=>p.isConnected),true);
  assert.equal(await page.getByRole('alert').count(),0);
  const [saved]=await works(page);
  assert.equal(saved.sentence,bundle.sentence);
  assert.equal('kept' in saved,false);
  assert.equal(requests,1);
});

test('retry keeps every failed save across focus and later results without duplicating successful saves', {timeout:45_000}, async t=>{
  const browser=await chromium.launch({headless:true});
  t.after(()=>browser.close());
  const page=await browser.newPage({reducedMotion:'reduce'});
  let requests=0;
  await page.route('**/api/parse',route=>route.fulfill({status:200,json:{...bundle,modelUsed:'Example '+(++requests)}}));
  await page.goto(server.url);
  const form=page.getByRole('textbox',{name:'Sentence to analyze'});
  await form.fill(bundle.sentence);
  await page.evaluate(()=>{
    const add=IDBObjectStore.prototype.add;
    let writes=0;
    IDBObjectStore.prototype.add=function(...args){
      const request=add.apply(this,args);
      if(this.name==='savedWorks'&&[1,2,5].includes(++writes))this.transaction.abort();
      return request;
    };
  });
  const button=name=>page.getByRole('button',{name,exact:true});
  const warn=()=>page.evaluate(()=>!window.dispatchEvent(new Event('beforeunload',{cancelable:true})));
  for(let i=1;i<=3;i++){
    if(i>1)await button('Babel, parse a new sentence').click();
    await button('Analyze sentence').click();
    await replayShown(page);
    if(i===3)await button('Tree Bank, 1 saved').waitFor({timeout:4000});
    await button(i===1?'Retry save':'Retry saves').waitFor({timeout:4000});
    await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
  }
  assert.ok(await warn());
  await button('Retry saves').click();
  await button('Tree Bank, 2 saved').waitFor({timeout:4000});
  await button('Retry save').click();
  await button('Tree Bank, 3 saved').waitFor({timeout:4000});
  await page.getByRole('alert').waitFor({state:'detached',timeout:3000});
  assert.equal(await warn(),false);
  const saved=await page.evaluate(async()=>{
    const {library,loadTreeBankEntry}=await import('/services/treeBankStore.ts');
    return Promise.all((await library()).entries.map(async e=>(await loadTreeBankEntry(e.id)).bundle.modelUsed));
  });
  assert.deepEqual(saved.sort(),['Example 1','Example 2','Example 3']);
  assert.equal(requests,3);
});

test('public Babel opens former Notes and Canopy books at the finished tree and a Replay save at its own step', {timeout:45_000},async t=>{
  const browser=await chromium.launch({headless:true});
  t.after(()=>browser.close());
  const page=await browser.newPage({reducedMotion:'reduce'});
  await page.goto(server.url);
  await page.evaluate(async bundle=>{
    const {saveTreeBankEntry}=await import('/services/treeBankStore.ts');
    for(const [i,view] of ['notes','tree','derivation'].entries()){
      const at=new Date(Date.UTC(2026,10,18-i)).toISOString();
      await saveTreeBankEntry({id:view,view,activeParseIndex:0,sentence:bundle.sentence,framework:'minimalism',
        bundle,replayStep:1,createdAt:at,updatedAt:at});
    }
  },JSON.parse(JSON.stringify(bundle)));
  for(let i=0;i<3;i++){
    await page.getByRole('button',{name:'Tree Bank, 3 saved'}).click();
    await replaySavedTitle(page,i);
    await replayShown(page);
    const slider=page.getByRole('slider',{name:'Replay frame'});
    const expected=i===2?'1':await slider.getAttribute('max');
    assert.equal(await slider.inputValue(),expected);
    assert.equal(await page.getByRole('button',{name:i===2?'Play':'Replay',exact:true}).count(),1);
    await page.locator('svg[data-babel-rendered-step="'+expected+'"]').waitFor({timeout:3500});
  }
});

test('Analyze on the empty box fills in its sentence and plays it at once, with no parse and nothing saved', { timeout: 60_000 }, async t => {
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  let requests = 0;
  await page.route('**/api/parse', route => { requests++; return route.abort(); });
  await page.goto(server.url);
  await page.getByRole('button', { name: 'Analyze sentence', exact: true }).click();
  await replayShown(page);
  await page.getByRole('button', { name: 'Tree Bank, 0 saved', exact: true }).waitFor();
  assert.deepEqual([requests, await works(page)], [0, []]);
});

test('a reload while the tree grows picks the same parse back up, with no second start', { timeout: 120_000 }, async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage(), errors = [], sent = [];
    page.on('pageerror', error => errors.push(String(error)));
    let checks = 0, finished = false;
    await context.route('**/api/parse', route => {
      const body = route.request().postDataJSON();
      sent.push(body);
      if (body.start) return route.fulfill({ status: 200, json: { status: 'pending', ticket: 'ticket-1' } });
      assert.deepEqual(body, { ticket: 'ticket-1' });
      checks++;
      return route.fulfill({ status: 200, json: finished ? bundle : { status: 'pending', ticket: 'ticket-1' } });
    });
    await page.goto(server.url);
    await page.getByRole('textbox', { name: 'Sentence to analyze' }).fill('Mia laughed.');
    await page.getByRole('button', { name: 'Analyze sentence', exact: true }).click();
    await page.locator('[data-babel-waiting-tree]').waitFor();
    await page.waitForFunction(() => Object.keys(localStorage).some(key => key.startsWith('babel.pendingParse.') && localStorage.getItem(key).includes('ticket-1')));
    while (checks < 1) await page.waitForTimeout(100);

    await page.reload();
    await page.locator('[data-babel-waiting-tree]').waitFor();
    assert.match(await page.locator('[data-babel-waiting-tree]').textContent(), /Mia laughed\./, 'the waiting screen names the resumed sentence');
    finished = true;
    await replayShown(page);
    await page.getByRole('button', { name: 'Tree Bank, 1 saved', exact: true }).waitFor();
    assert.equal(sent.filter(body => body.start).length, 1, 'one start across the reload');
    await page.waitForFunction(() => !Object.keys(localStorage).some(key => key.startsWith('babel.pendingParse.')));
    assert.deepEqual(errors, []);
    await context.close();
  } finally { await browser.close(); }
});

test('a tab closed while the tree grows leaves it for the next visit', { timeout: 120_000 }, async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    let starts = 0, finished = false;
    await context.route('**/api/parse', route => {
      if (route.request().postDataJSON().start) starts++;
      return route.fulfill({ status: 200, json: finished ? bundle : { status: 'pending', ticket: 'ticket-1' } });
    });
    const first = await context.newPage();
    await first.goto(server.url);
    await first.getByRole('textbox', { name: 'Sentence to analyze' }).fill('Mia laughed.');
    await first.getByRole('button', { name: 'Analyze sentence', exact: true }).click();
    await first.waitForFunction(() => Object.keys(localStorage).some(key => key.startsWith('babel.pendingParse.')));
    await first.close();
    finished = true;
    const next = await context.newPage();
    await next.goto(server.url);
    await replayShown(next);
    await next.getByRole('button', { name: 'Tree Bank, 1 saved', exact: true }).waitFor();
    assert.equal(starts, 1);
    await next.waitForFunction(() => !Object.keys(localStorage).some(key => key.startsWith('babel.pendingParse.')));
  } finally { await browser.close(); }
});

test('two tabs remember their own parses: one finishing never loses or replaces the other', { timeout: 120_000 }, async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const finished = new Set(), starts = [];
    await context.route('**/api/parse', route => {
      const body = route.request().postDataJSON();
      if (body.start) {
        const ticket = `ticket-${body.sentence.split(' ')[0]}`;
        starts.push(ticket);
        return route.fulfill({ status: 200, json: { status: 'pending', ticket } });
      }
      return route.fulfill({ status: 200, json: finished.has(body.ticket) ? bundle : { status: 'pending', ticket: body.ticket } });
    });
    const [first, second] = [await context.newPage(), await context.newPage()];
    for (const [page, sentence] of [[first, 'Mia laughed.'], [second, 'Nia laughed.']]) {
      await page.goto(server.url);
      await page.getByRole('textbox', { name: 'Sentence to analyze' }).fill(sentence);
      await page.getByRole('button', { name: 'Analyze sentence', exact: true }).click();
      await page.locator('[data-babel-waiting-tree]').waitFor();
    }
    while (starts.length < 2) await first.waitForTimeout(50);
    // The second tab's parse finishes; the first is still being written.
    finished.add('ticket-Nia');
    await replayShown(second);
    await first.reload();
    await first.locator('[data-babel-waiting-tree]').waitFor();
    assert.match(await first.locator('[data-babel-waiting-tree]').textContent(), /Mia laughed\./, 'the first tab resumes its own sentence');
    finished.add('ticket-Mia');
    await replayShown(first);
    assert.deepEqual(starts, ['ticket-Mia', 'ticket-Nia'], 'no tab started again');
    await context.close();
  } finally { await browser.close(); }
});

test('a failed parse shows its failure screen; Try again parses the same sentence and Edit returns to it', { timeout: 120_000 }, async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
    const page = await context.newPage(), errors = [], sent = [];
    page.on('pageerror', error => errors.push(String(error)));
    const replies = [
      { status: 502, json: { error: { code: 'BAD_MODEL_RESPONSE', message: 'scripted provider text',
        failure: { class: 'linguistic_failure', ruleId: 'SPELLOUT_MISMATCH', stageIndex: null, fieldPath: '$', offendingValue: null } } } },
      { status: 200, json: bundle },
      { status: 503, json: { error: { code: 'PROVIDER_UNAVAILABLE', message: 'scripted' } } },
      { status: 429, json: { error: { code: 'RATE_LIMITED_DAILY', message: 'scripted' } } },
      { status: 429, json: { error: { code: 'DAILY_CAPACITY_REACHED', message: 'scripted' } } }
    ];
    await context.route('**/api/parse', route => { sent.push(route.request().postDataJSON()); return route.fulfill(replies.shift()); });
    await page.goto(server.url);
    await page.getByRole('textbox', { name: 'Sentence to analyze' }).fill('Mia laughed.');
    await page.getByRole('button', { name: 'Analyze sentence', exact: true }).click();

    // The model's analysis was unusable: the broken tree, and another try.
    const screen = page.locator('[data-babel-failure-screen]');
    await page.locator('[data-babel-failure-screen="broken"]').waitFor();
    assert.match(await screen.innerText(), /This tree came out broken\.[\s\S]*didn't hold together/);
    assert.ok(!(await screen.innerText()).includes('scripted provider text'), 'the provider text never shows');
    assert.equal(await page.getByRole('textbox', { name: 'Sentence to analyze' }).count(), 0, 'the screen replaces the sentence bar');
    const retry = page.getByRole('button', { name: 'Try again', exact: true });
    assert.equal(await retry.evaluate(button => button === document.activeElement), true, 'focus moves to the first action');
    await retry.click();
    await replayShown(page);
    assert.equal(sent[1].sentence, 'Mia laughed.', 'Try again parses the same sentence');
    await page.getByRole('button', { name: 'Tree Bank, 1 saved', exact: true }).waitFor();

    // No answer: Edit returns to the sentence box with the sentence.
    await page.getByRole('button', { name: 'Babel, parse a new sentence' }).click();
    await page.getByRole('textbox', { name: 'Sentence to analyze' }).fill('Nia smiled.');
    await page.getByRole('button', { name: 'Analyze sentence', exact: true }).click();
    await page.locator('[data-babel-failure-screen="noAnswer"]').waitFor();
    await page.getByRole('button', { name: 'Edit sentence', exact: true }).click();
    assert.equal(await page.getByRole('textbox', { name: 'Sentence to analyze' }).inputValue(), 'Nia smiled.');
    assert.equal(await screen.count(), 0);

    // Today's parses are used: no retry, the Tree Bank instead.
    await page.getByRole('button', { name: 'Analyze sentence', exact: true }).click();
    await page.locator('[data-babel-failure-screen="visitorLimit"]').waitFor();
    assert.equal(await page.getByRole('button', { name: 'Try again', exact: true }).count(), 0);
    await page.getByRole('button', { name: 'Open Tree Bank', exact: true }).click();
    await catalogueTitles(page);
    assert.equal(await screen.count(), 0);

    // The sentence box stops a sentence the server would refuse.
    await page.getByRole('button', { name: 'Babel, parse a new sentence' }).click();
    await page.getByRole('textbox', { name: 'Sentence to analyze' }).fill('a'.repeat(700));
    assert.equal((await page.getByRole('textbox', { name: 'Sentence to analyze' }).inputValue()).length, 600);

    // The logo leaves any failure screen, even one without Edit sentence.
    await page.getByRole('textbox', { name: 'Sentence to analyze' }).fill('Ola ran.');
    await page.getByRole('button', { name: 'Analyze sentence', exact: true }).click();
    await page.locator('[data-babel-failure-screen="siteLimit"]').waitFor();
    await page.getByRole('button', { name: 'Babel, parse a new sentence' }).click();
    assert.equal(await page.getByRole('textbox', { name: 'Sentence to analyze' }).inputValue(), 'Ola ran.');
    assert.equal(await screen.count(), 0);
    assert.equal(sent.length, 5);
    assert.deepEqual(errors, []);
    await context.close();
  } finally { await browser.close(); }
});

test('the Library opens the catalogue immediately, and a saved book survives a trip back to Replay', { timeout: 120_000 }, async () => {
  const browser = await chromium.launch({ headless: true, args: ['--enable-unsafe-swiftshader'] });
  try {
    const context = await browser.newContext({ viewport: { width: 972, height: 790 } });
    const page = await context.newPage(), errors = [];
    page.on('pageerror', error => errors.push(String(error)));
    const portraits = [];
    page.on('request', request => {
      const path = new URL(request.url()).pathname;
      if (path === '/library/librarian.glb.gz' || path === '/library/hair.webp') portraits.push(path);
    });
    let requests = 0;
    await context.route('**/api/parse', route => { requests++; return route.fulfill({ status: 200, json: bundle }); });
    await page.goto(server.url);
    await page.getByRole('textbox', { name: 'Sentence to analyze' }).fill('Mia laughed.');
    await page.getByRole('button', { name: 'Analyze sentence', exact: true }).click();
    await replayShown(page);
    await page.getByRole('button', { name: 'Tree Bank, 1 saved', exact: true }).click();
    await page.getByRole('button', { name: 'Open catalogue', exact: true }).click({ timeout: 6500 });
    const search = page.getByRole('searchbox', { name: 'Find a tree' });
    await search.fill('Mia');
    await page.getByRole('button', { name: 'Read Mia laughed.', exact: true }).click();
    await page.getByRole('button', { name: 'Replay', exact: true }).click();
    await replayShown(page);
    assert.deepEqual(portraits, [], 'reading a book near the doorway should not fetch a portrait for an unseen mirror');
    assert.equal((await works(page)).length, 1);
    assert.equal(requests, 1);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});

test('each catalogue page shows every assigned title at desktop and phone sizes', { timeout: 120_000 }, async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 972, height: 790 }, reducedMotion: 'reduce' });
    const page = await context.newPage();
    const action = name => page.getByRole('button', { name, exact: true }).first().click();
    await page.goto(server.url);
    await page.evaluate(async bundle => {
      const { saveTreeBankEntry, editBooks } = await import('/services/treeBankStore.ts');
      for (let index = 0; index < 17; index++) {
        const id = 'library-' + index;
        const date = new Date(Date.UTC(2026, 9, index + 1)).toISOString();
        await saveTreeBankEntry({ id, bundle, sentence: bundle.sentence, framework: 'minimalism', activeParseIndex: 0, createdAt: date, updatedAt: date });
        await editBooks([id], { title: 'An entry longer than one line of this catalogue · ' + index });
      }
    }, JSON.parse(JSON.stringify(bundle)));
    await page.reload();
    await action('Tree Bank, 17 saved');
    await action('Open catalogue');
    await page.locator('.lib-title').first().waitFor();
    for (const [width, height] of [[972, 790], [390, 832], [1024, 680], [844, 390]]) {
      await page.setViewportSize({ width, height });
      const seen = new Set();
      for (let i = 0; i < 17; i++) {
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        const leaf = page.locator('.lib-contents');
        if (!i) {
          const tabs = await page.locator('.lib-ribbons').evaluate(nav => {
            const folio = nav.closest('.lib-folio');
            const {right, bottom} = folio.querySelector('.lib-spread').getBoundingClientRect();
            const bounds = folio.getBoundingClientRect();
            const narrow = folio.classList.contains('is-single');
            return [...nav.children].map(tab => {
              const box = tab.getBoundingClientRect();
              return { outside: narrow ? box.top >= bottom : box.left >= right,
                inside: box.bottom <= bounds.bottom + 1 && box.right <= bounds.right + 1 };
            });
          });
          assert.ok(tabs.every(tab => tab.outside && tab.inside), width + 'px, tabs project beyond the paper without leaving the viewport');
        }
        for (const overflow of await leaf.evaluateAll(nodes => nodes.map(node => node.scrollHeight - node.clientHeight))) {
          assert.ok(overflow <= 1, width + 'px, page ' + (i+1) + ' hides ' + overflow + 'px of the list');
        }
        if (i && width >= 840) {
          assert.equal(await page.locator('.lib-frontispiece').count(), 0, 'turning the first page leaves the engraving behind');
          assert.ok(await page.locator('.lib-leaf.verso .lib-title').count() > 0, 'the back of that sheet carries the next entries');
        }
        for (const title of await leaf.locator('.lib-row-title').allTextContents()) {
          assert.ok(!seen.has(title), title + ' appears twice');
          seen.add(title);
        }
        const next = page.getByRole('button', { name: 'Next page', exact: true });
        if (await next.isDisabled()) break;
        await next.click();
      }
      assert.equal(seen.size, 17, width + 'px, no omissions');
      await page.getByRole('searchbox').fill('longer');
      await page.getByRole('searchbox').fill('');
    }
    await page.locator('.lib-folio').click({ position: { x: 8, y: 8 } });
    await page.getByRole('button', { name: 'Open catalogue' }).waitFor({ timeout: 5000 });
  } finally { await browser.close(); }
});

test('touch WebKit dismisses a guide note with Escape and an enlarged tree with another tap', {timeout:45_000},async t=>{
  const browser=await webkit.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:393,height:695},isMobile:true,hasTouch:true,reducedMotion:'reduce'});
  await page.goto(server.url);
  await page.evaluate(async bundle=>{
    const {saveTreeBankEntry}=await import('/services/treeBankStore.ts');
    const date=new Date().toISOString();
    await saveTreeBankEntry({id:'touch',sentence:bundle.sentence,framework:'minimalism',bundle,
      activeParseIndex:0,createdAt:date,updatedAt:date});
  },JSON.parse(JSON.stringify(bundle)));
  await page.reload();
  const action=name=>page.getByRole('button',{name,exact:true}).first();
  await action('Tree Bank, 1 saved').tap();
  await page.locator('.lib:not([data-engine=waiting])').waitFor();
  await action('Explore library').tap();
  const note=action('About the next gallery');
  await note.tap();
  assert.equal(await note.getAttribute('aria-expanded'),'true');
  await page.keyboard.press('Escape');
  assert.ok(await note.isVisible(),'Escape should leave the guide open');
  assert.equal(await note.getAttribute('aria-expanded'),'false');
  await page.keyboard.press('Escape');
  assert.ok(!await note.isVisible());
  await action('Open catalogue').tap();
  // iOS VoiceOver includes the space between a transformed text button
  // and its layout position in the hit area. Keep both on the paper.
  const onPaper=async()=>assert.ok(await page.locator('.lib-spread').evaluate(spread=>{
    const paper=spread.getBoundingClientRect();
    const folio=spread.offsetParent.getBoundingClientRect();
    return Math.abs(paper.left-folio.left-spread.offsetLeft)<1&&Math.abs(paper.top-folio.top-spread.offsetTop)<1;
  }),'the layout and the visible page must agree for touch exploration');
  await onPaper();
  await action('Read Mia laughed.').tap();
  const tree=action('Enlarge tree');
  await tree.locator('.lib-impression svg').waitFor();
  await onPaper();
  const rect=await tree.boundingBox();
  const tap=()=>page.touchscreen.tap(rect.x+rect.width/2,rect.y+rect.height/2);
  await tap();
  assert.equal(await tree.getAttribute('aria-pressed'),'true');
  await tap();
  assert.equal(await tree.getAttribute('aria-pressed'),'false','the compatibility mouse click must not reopen the close-up');
  assert.equal(await tree.evaluate(el=>getComputedStyle(el).outlineStyle),'none','no keyboard frame after a touch');
  await tree.press('+');
  assert.equal(await tree.getAttribute('aria-pressed'),'true');
  assert.notEqual(await tree.evaluate(el=>getComputedStyle(el).outlineStyle),'none','keyboard focus stays visible');
  await tree.press('Escape');
  await action('Put back').tap();
  await action('Open catalogue').waitFor();
});

const assertRoomPaints = async room => {
  const error = await room.locator('canvas.lib-world').evaluate(canvas => {
    const context = canvas.getContext('webgl2');
    return context.isContextLost() ? 'context lost' : context.getError();
  });
  assert.equal(error, 0, 'the room must draw without missing meshes or invalid WebGL resources');
};

// CI draws the room without a graphics card, so these cases wait on its real
// states and leave the limit to each case's own timeout.
test('the catalogue stays over the well after closing, looking down and coming back upstairs', { timeout: 120_000 }, async () => {
  const browser = await chromium.launch({ headless: true, args: ['--enable-unsafe-swiftshader'] });
  try {
    const context = await browser.newContext({ viewport: { width: 980, height: 720 }, reducedMotion: 'reduce' });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const action = name => page.getByRole('button', { name, exact: true }).first().click();
    await page.goto(server.url);
    await page.getByRole('button', { name: /^Tree Bank/ }).first().click();
    const room = page.locator('.lib[data-engine="scene"]');
    const cover = async () => {
      const canvas = room.locator('canvas.lib-world');
      const { width, height } = await canvas.boundingBox();
      await canvas.click({ position: { x: width/2, y: height/2 } });
      await room.locator('.lib-folio:not([inert])').waitFor();
      await action('Close catalogue');
      await page.locator('.lib[data-mode="gallery"]').waitFor();
    };
    const checkPaint = () => assertRoomPaints(room);
    await room.waitFor();
    await checkPaint();
    await cover();
    await cover();
    await action('Explore library');
    await action('The well');
    await action('Step back');
    await cover();
    await action('Explore library');
    await action('Spiral stair');
    await action('Down to Recently deleted');
    await cover();
    await action('Explore library');
    await action('Spiral stair');
    await action('Up to the library');
    await cover();
    await checkPaint();
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test('the mirror imports a dropped file, and its inscriptions fit every screen', { timeout: 120_000 }, async () => {
  const browser = await chromium.launch({ headless: true, args: ['--enable-unsafe-swiftshader'] });
  try {
    const page = await browser.newPage({ viewport: { width: 980, height: 720 }, reducedMotion: 'reduce' });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const action = name => page.getByRole('button', { name, exact: true }).first().click();
    await page.goto(server.url);
    await page.getByRole('button', { name: /^Tree Bank/ }).first().click();
    const room = page.locator('.lib[data-engine="scene"]');
    await room.waitFor();
    await action('Explore library');
    await action('Mirror & backups');
    await room.locator('.lib-inscription button').first().waitFor();
    await assertRoomPaints(room);
    const transfer = await page.evaluateHandle(() => {
      const data = new DataTransfer();
      data.items.add(new File(['not a backup'], 'a damaged copy.babel', { type: 'application/json' }));
      return data;
    });
    await room.locator('canvas.lib-world').dispatchEvent('dragover', {dataTransfer:transfer});
    await page.getByRole('button',{name:'Drop to import',exact:true}).waitFor();
    await room.locator('canvas.lib-world').dispatchEvent('drop', {dataTransfer:transfer});
    const approval=page.getByRole('dialog', { name: 'Import a Babel file' });
    await approval.waitFor();
    assert.match(await approval.innerText(), /a damaged copy/);
    await approval.getByRole('button', { name: 'Import', exact: true }).click();
    await approval.getByRole('alert').waitFor();
    await action('Cancel');
    for (const [width, height] of [[980,720],[390,810],[844,390],[568,320],[320,520],[320,568],[800,600]]) {
      await page.setViewportSize({width,height});
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      for(const label of ['Save backup','Import a file']){
        const button = page.getByRole('button', {name:label,exact:true});
        const viewport=await room.boundingBox();
        const mark=await button.boundingBox();
        assert.ok(mark.y>=viewport.y&&mark.y+mark.height<=viewport.y+viewport.height,
          label+' has to fit the mirror at '+width+'px');
        const centre=viewport.x+viewport.width/2;
        assert.ok(mark.x>=viewport.x&&mark.x+mark.width<=viewport.x+viewport.width,
          label+' runs past the glass at '+width+'px');
        assert.ok(label==='Import a file'?mark.x>centre:mark.x+mark.width<centre,
          label+' covers the centre of the reflection at '+width+'px');
        assert.ok(mark.height>=42,'a fingertip needs room on the glass');
        // Chaining two blurs stalls WebKit when the inscriptions fade in.
        assert.ok(await button.evaluate(el=>getComputedStyle(el).filter.split('drop-shadow(').length<=2),
          'use at most one shadow pass on each inscription');
        for(const control of await room.locator('.lib-nav button,.lib-destination button').all()){
          const r=await control.boundingBox();
          assert.ok(r.x>=mark.x+mark.width||r.x+r.width<=mark.x||r.y>=mark.y+mark.height||r.y+r.height<=mark.y,
            (await control.innerText())+' covers the '+label+' action at '+width+' × '+height);
        }
        // A filtered element with a perspective divide can pass the hit
        // test in WebKit while the gold is painted elsewhere on screen.
        assert.ok(await button.evaluate(el=>[el,el.parentElement].every(node=>{
          const transform=getComputedStyle(node).transform;
          return transform==='none'||new DOMMatrix(transform).is2D;
        })),'the compositor must receive screen coordinates');
        assert.equal(await button.evaluate(el=>{
          const box=el.getBoundingClientRect(), x=box.left+box.width/2,y=box.top+box.height/2;
          return el.contains(document.elementFromPoint(x,y));
        }),true,'each physical label includes its own click target');
      }
    }
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});


test('an ordinary binding opens at page one, can be read up close and ends at 410 on either screen', {timeout:90_000}, async () => {
  const browser = await chromium.launch({headless:true, args:['--enable-unsafe-swiftshader']});
  try {
    const page=await browser.newPage({viewport:{width:980,height:780},reducedMotion:'reduce'});
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.goto(server.url);
    await page.getByRole('button',{name:/^Tree Bank/}).first().click();
    const surface=page.locator('.lib[data-engine="scene"] canvas.lib-world');
    await surface.waitFor();
    const {width,height}=await surface.boundingBox();
    // Point just to the right of the floating catalogue, then take a
    // book from the case at reading height.
    await surface.click({position:{x:width*.627,y:height*.5}});
    await surface.click({position:{x:width*.5,y:height*.5}});
    const pages=page.locator('.lib-script');
    await page.locator('.lib[data-mode="reading"] .lib-script').first().waitFor().catch(error=>{
      if(errors.length)assert.fail(errors.join(', '));
      throw error;
    });
    const read=async numbers=>{
      assert.equal(await pages.count(),numbers.length);
      for(const [index,number] of numbers.entries()){
        const pageText=pages.nth(index);
        assert.equal(await pageText.getAttribute('aria-label'),'Page '+number);
        const lines=(await pageText.textContent()).split('\n');
        assert.equal(lines.length,40);
        assert.ok(lines.every(line=>line.length===80));
        assert.ok(await pageText.evaluate(el=>el.scrollWidth<=el.clientWidth+1&&el.scrollHeight<=el.clientHeight+1),
          'all forty lines fit the paper');
      }
    };
    await read([1,2]);
    assert.equal(await page.getByRole('button',{name:'Magnify text'}).count(),0,
      'no added tool button next to the page numbers');
    const original=await pages.first().textContent();
    const scale=()=>pages.first().evaluate(el=>el.querySelector('svg').getScreenCTM().a);
    const near=()=>page.waitForFunction(()=>{
      const text=document.querySelector('.lib-script svg');
      return text.getScreenCTM().a * 46 >= 17;
    });
    const far=async initial=>page.waitForFunction(a=>
      Math.abs(document.querySelector('.lib-script svg').getScreenCTM().a-a)<1e-5,initial);
    const desk=await scale();
    await pages.first().click();
    const lens=page.locator('.lib-lens');
    await lens.waitFor();
    assert.equal(await lens.textContent(),original);
    await near();
    assert.equal(await page.locator('.lib-type svg').count(),2,'one impression on each original leaf');
    await page.keyboard.press('Escape');
    assert.equal(await lens.count(),0);
    await far(desk);
    await page.getByRole('button',{name:'Next page'}).click();
    await read([3,4]);
    const range=page.getByRole('slider',{name:'Page number'});
    await range.press('End');
    await read([409,410]);
    assert.ok(await page.getByRole('button',{name:'Next page'}).isDisabled());
    await page.setViewportSize({width:390,height:800});
    await page.locator('.is-single .lib-script').waitFor();
    await read([410]);
    await range.press('Home');
    await read([1]);
    assert.equal(await pages.first().textContent(),original);
    const phone=await scale();
    await pages.first().click();
    await near();
    const position=()=>pages.first().evaluate(el=>el.querySelector('svg').getScreenCTM().e);
    const x=await position();
    await page.mouse.move(238,380);
    await page.mouse.down();
    await page.mouse.move(138,380,{steps:4});
    await page.mouse.up();
    await page.waitForFunction(x=>document.querySelector('.lib-script svg').getScreenCTM().e<x-85,x);
    assert.equal(await pages.first().getAttribute('aria-pressed'),'true');
    await page.mouse.click(180,384);
    await far(phone);
    await pages.first().press('Enter');
    await near();
    await pages.first().press('ArrowLeft');
    await page.waitForFunction(x=>document.querySelector('.lib-script svg').getScreenCTM().e>x+10,x);
    await pages.first().press('ArrowDown');
    const underEye=()=>pages.first().evaluate(el=>{
      const frame=el.closest('.lib').getBoundingClientRect();
      const view=el.querySelector('svg').getScreenCTM();
      const point=new DOMPoint(frame.x+frame.width/2,frame.y+frame.height/2).matrixTransform(view.inverse());
      return {x:point.x,y:point.y,scale:view.a};
    });
    const word=await underEye();
    for(const key of ['+','-']){
      await pages.first().press(key);
      const now=await underEye();
      assert.ok(key==='+'?now.scale>word.scale:Math.abs(now.scale-word.scale)<1e-4);
      assert.ok(Math.hypot(now.x-word.x,now.y-word.y)<1,'changing the type size must keep the reader’s place');
    }
    await pages.first().press('Escape');
    await far(phone);
    await page.getByRole('button',{name:'Put back',exact:true}).click();
    assert.deepEqual(errors,[]);
  } finally {await browser.close();}
});


test('moving one volume ends at its new shelf, and a fall into the well is reversible', { timeout: 120_000 }, async () => {
  const browser = await chromium.launch({ headless:true,args:['--enable-unsafe-swiftshader'] });
  try {
    const page=await browser.newPage({ viewport:{ width:972,height:798 },reducedMotion:'reduce' });
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    const action=name=>page.getByRole('button',{name,exact:true}).first().click();
    await page.goto(server.url);
    await page.evaluate(async bundle=>{
      const {saveTreeBankEntry,saveGallery,editBooks}=await import('/services/treeBankStore.ts');
      const date='2026-10-09T18:17:00.000Z';
      await saveTreeBankEntry({ id:'one',bundle,sentence:bundle.sentence,framework:'minimalism',
        activeParseIndex:0,createdAt:date,updatedAt:date });
      await editBooks(['one'],{note:'Not a duplicate'});
      await saveGallery('Questions');
    },JSON.parse(JSON.stringify(bundle)));
    await page.reload();
    await action('Tree Bank, 1 saved');
    const scene=page.locator('.lib[data-engine="scene"]');
    await scene.waitFor();
    await action('Open catalogue');
    await action('Read Mia laughed.');
    await action('Move');
    await action('Questions');
    await scene.locator('nav[aria-label="Library"]').waitFor();
    const surface=scene.locator('canvas.lib-world');
    const {width,height}=await surface.boundingBox();
    await surface.click({ position:{ x:width/2,y:height/2 } });
    await scene.getByRole('button',{name:'Edit note'}).waitFor();
    await scene.getByRole('button',{name:'Delete',exact:true}).click();
    await page.locator('.lib[data-mode="well"]').waitFor();
    const inventory=()=>page.evaluate(async()=> (await import('/services/treeBankStore.ts')).library());
    const fallen=await inventory();
    assert.equal(fallen.entries.length,0);
    assert.equal(fallen.removed[0].id,'one');
    await action('Undo');
    await page.getByText('Restored to the library',{exact:false}).waitFor();
    const back=await inventory();
    assert.equal(back.removed.length,0);
    assert.equal(back.entries[0].gallery,back.galleries[0].id);
    assert.equal(back.entries[0].note,'Not a duplicate');
    await action('Open catalogue');
    await scene.getByRole('button',{name:'Read Mia laughed.'}).waitFor();
    assert.deepEqual(errors,[]);
  } finally {await browser.close();}
});


test('the reflected librarian loads under the public site’s content policy', {timeout:45_000}, async()=>{
  const vercel=JSON.parse(await readFile(new URL('../../vercel.json',import.meta.url),'utf8'));
  const headers=Object.fromEntries(vercel.headers.find(rule=>rule.source==='/(.*)').headers.map(h=>[h.key,h.value]));
  const browser=await chromium.launch({headless:true,args:['--enable-unsafe-swiftshader']});
  try {
    const study=async fallback=>{
      const page=await browser.newPage();
      if(fallback){
        await page.addInitScript(()=>{window.Worker=undefined;window.DecompressionStream=undefined;});
      }
      // Test the shipped asset path in isolation. Vite's dev-only inline boot
      // script would itself be refused by the production policy.
      await page.route(server.url,route=>route.fulfill({headers,contentType:'text/html',body:'<!doctype html><title>Mirror</title>'}));
      await page.goto(server.url);
      return page;
    };
    const drawPortrait=page=>page.evaluate(async()=>{
      const blocked=[];
      document.addEventListener('securitypolicyviolation',e=>blocked.push(e.effectiveDirective));
      const {librarian}=await import('/components/library/scene/librarian.ts');
      const {WebGLRenderer,WebGLRenderTarget,PerspectiveCamera,Scene}=await import('/node_modules/three/build/three.module.js');
      const renderer=new WebGLRenderer();
      const target=new WebGLRenderTarget(128,128,{samples:2});
      const visitor=await librarian();
      const {body}=visitor;
      let skinnedForSorting=0;
      const vertex=body.getVertexPosition;
      body.getVertexPosition=function(...args){
        skinnedForSorting++;
        return vertex.apply(this,args);
      };
      const disposed=[];
      for(const item of [body.geometry,body.material,visitor.shadow]){
        item.addEventListener('dispose',()=>disposed.push(item.type));
      }
      try {
        const eye=body.position.clone().set(0,1.53,1.3);
        const view={x:0,y:1.53,z:0,yaw:Math.PI,pitch:-.13};
        visitor.pose(view,.39);
        // Coverage on the outline lets the silver soften the boundary
        // without turning the reader into a hole in the stair.
        const scene=new Scene();
        scene.add(visitor.root);
        const camera=new PerspectiveCamera(24,1,.05,3);
        camera.position.copy(eye);
        renderer.setClearColor(0x052418,1);
        renderer.setRenderTarget(target);
        renderer.render(scene,camera);
        const pixels=new Uint8Array(target.width*target.height*4);
        renderer.readRenderTargetPixels(target,0,0,target.width,target.height,pixels);
        const coverage=pixels.filter((_,i)=>i%4===3);
        const portrait=coverage.filter(alpha=>alpha===0).length;
        const background=coverage.filter(alpha=>alpha===255).length;
        const partial=coverage.length-portrait-background;
        return {bones:body.skeleton.bones.length,blocked,disposed,portrait,background,partial,skinnedForSorting,
          glError:renderer.getContext().getError()};
      } finally {visitor.dispose();target.dispose();renderer.dispose();}
    });
    const page=await study(false);
    const assets=[];
    page.on('response',response=>{
      const path=new URL(response.url()).pathname;
      if(path.startsWith('/library/'))assets.push([path,response.status()]);
    });
    const result=await drawPortrait(page);
    assert.ok(result.bones>0);
    assert.equal(result.skinnedForSorting,0,'the first reflection must not pose every vertex again on the CPU for sorting');
    assert.deepEqual(result.blocked,[]);
    assert.deepEqual(assets,[],'the resident mesh is part of the lazy Library chunk');
    assert.equal(result.glError,0);
    assert.ok(result.portrait>1000&&result.background>1000,'distinguish the figure from the hall using coverage');
    assert.ok(result.partial>0,'resolve partial coverage along the silhouette');
    assert.deepEqual(result.disposed.sort(),['BufferGeometry','ShaderMaterial','ShaderMaterial']);
    // The production policy must also allow the JS gzip fallback without
    // a worker or native decompressor, with exactly the same coverage.
    const fallback=await drawPortrait(await study(true));
    assert.deepEqual(fallback.blocked,[]);
    assert.equal(fallback.glError,0);
    assert.equal(fallback.portrait,result.portrait);
    assert.equal(fallback.partial,result.partial);
    assert.deepEqual(fallback.disposed.sort(),result.disposed);
  } finally {await browser.close();}
});

test('visiting the mirror twice keeps backups available without another download', {timeout:60_000},async()=>{
  const browser=await chromium.launch({headless:true,args:['--enable-unsafe-swiftshader']});
  try {
    const page=await browser.newPage({viewport:{width:680,height:530},reducedMotion:'reduce'});
    const requests=[];
    page.context().on('request',req=>{
      const path=new URL(req.url()).pathname;
      if(/^\/library\/.*(?:\.glb\.gz|hair\.webp)$/.test(path))requests.push(path);
    });
    const action=name=>page.getByRole('button',{name,exact:true}).first().click();
    await page.goto(server.url);
    await page.getByRole('button',{name:/^Tree Bank/}).first().click();
    await page.locator('.lib[data-engine="scene"]').waitFor();
    for(let visit=0;visit<2;visit++){
      await action('Explore library');
      await action('Mirror & backups');
      await page.getByRole('button',{name:'Save backup'}).waitFor();
      await page.getByRole('button',{name:'Import a file',exact:true}).waitFor();
      await action('Step back');
      await page.locator('.lib[data-mode="gallery"]').waitFor();
    }
    assert.deepEqual(requests,[],'no second figure or texture can arrive during an approach');
  } finally {await browser.close();}
});
