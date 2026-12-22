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
      await page.getByRole('textbox', { name: 'Sentence to analyse' }).fill('Mia laughed.');
      await page.getByRole('button', { name: 'Analyse sentence', exact: true }).click();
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
      await page.getByRole('button', { name: 'Analyse sentence', exact: true }).click();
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
  const form=page.getByRole('textbox',{name:'Sentence to analyse'});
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
  await page.getByRole('button',{name:'Analyse sentence',exact:true}).click();
  await replayShown(page);
  await page.getByRole('alert').waitFor();
  assert.equal((await works(page)).length,0);
  const replay=await page.locator('[data-babel-replay-panel]').elementHandle();
  await page.getByRole('button',{name:'Retry save'}).click();
  await page.getByRole('button',{name:'Tree Bank, 1 saved',exact:true}).waitFor();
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
  const form=page.getByRole('textbox',{name:'Sentence to analyse'});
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
    await button('Analyse sentence').click();
    await replayShown(page);
    if(i===3)await button('Tree Bank, 1 saved').waitFor();
    await button(i===1?'Retry save':'Retry saves').waitFor();
    await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
  }
  assert.ok(await warn());
  await button('Retry saves').click();
  await button('Tree Bank, 2 saved').waitFor();
  await button('Retry save').click();
  await button('Tree Bank, 3 saved').waitFor();
  await page.getByRole('alert').waitFor({state:'detached'});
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
    await page.locator('svg[data-babel-rendered-step="'+expected+'"]').waitFor();
  }
});

test('Analyze on the empty box fills in its sentence and plays it at once, with no parse and nothing saved', { timeout: 60_000 }, async t => {
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  let requests = 0;
  await page.route('**/api/parse', route => { requests++; return route.abort(); });
  await page.goto(server.url);
  // Too long a sentence stays whole in the box, and goes nowhere.
  const box = page.getByRole('textbox', { name: 'Sentence to analyse' }), analyse = page.getByRole('button', { name: 'Analyse sentence', exact: true });
  await box.fill('long '.repeat(121));
  for (const send of [() => box.press('Enter'), () => analyse.click()]) {
    await send();
    assert.deepEqual(await box.evaluate(el => [el.value.length, el.validationMessage]), [605, 'Babel takes up to 600 characters. This is 605.']);
  }
  await box.fill('');
  await analyse.click();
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
    await page.getByRole('textbox', { name: 'Sentence to analyse' }).fill('Mia laughed.');
    await page.getByRole('button', { name: 'Analyse sentence', exact: true }).click();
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
    await first.getByRole('textbox', { name: 'Sentence to analyse' }).fill('Mia laughed.');
    await first.getByRole('button', { name: 'Analyse sentence', exact: true }).click();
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
      await page.getByRole('textbox', { name: 'Sentence to analyse' }).fill(sentence);
      await page.getByRole('button', { name: 'Analyse sentence', exact: true }).click();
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
    await page.getByRole('textbox', { name: 'Sentence to analyse' }).fill('Mia laughed.');
    await page.getByRole('button', { name: 'Analyse sentence', exact: true }).click();

    // The model's analysis was unusable: the broken tree, and another try.
    const screen = page.locator('[data-babel-failure-screen]');
    await page.locator('[data-babel-failure-screen="broken"]').waitFor();
    assert.match(await screen.innerText(), /This tree came out broken\.[\s\S]*didn't hold together/);
    assert.ok(!(await screen.innerText()).includes('scripted provider text'), 'the provider text never shows');
    assert.equal(await page.getByRole('textbox', { name: 'Sentence to analyse' }).count(), 0, 'the screen replaces the sentence bar');
    const retry = page.getByRole('button', { name: 'Try again', exact: true });
    assert.equal(await retry.evaluate(button => button === document.activeElement), true, 'focus moves to the first action');
    await retry.click();
    await replayShown(page);
    assert.equal(sent[1].sentence, 'Mia laughed.', 'Try again parses the same sentence');
    await page.getByRole('button', { name: 'Tree Bank, 1 saved', exact: true }).waitFor();

    // No answer: Edit returns to the sentence box with the sentence.
    await page.getByRole('button', { name: 'Babel, parse a new sentence' }).click();
    await page.getByRole('textbox', { name: 'Sentence to analyse' }).fill('Nia smiled.');
    await page.getByRole('button', { name: 'Analyse sentence', exact: true }).click();
    await page.locator('[data-babel-failure-screen="noAnswer"]').waitFor();
    await page.getByRole('button', { name: 'Edit sentence', exact: true }).click();
    assert.equal(await page.getByRole('textbox', { name: 'Sentence to analyse' }).inputValue(), 'Nia smiled.');
    assert.equal(await screen.count(), 0);

    // Today's parses are used: no retry, the Tree Bank instead.
    await page.getByRole('button', { name: 'Analyse sentence', exact: true }).click();
    await page.locator('[data-babel-failure-screen="visitorLimit"]').waitFor();
    assert.equal(await page.getByRole('button', { name: 'Try again', exact: true }).count(), 0);
    await page.getByRole('button', { name: 'Open Tree Bank', exact: true }).click();
    await catalogueTitles(page);
    assert.equal(await screen.count(), 0);

    // The sentence box stops a sentence the server would refuse.
    await page.getByRole('button', { name: 'Babel, parse a new sentence' }).click();
    await page.getByRole('textbox', { name: 'Sentence to analyse' }).fill('a'.repeat(700));
    assert.equal((await page.getByRole('textbox', { name: 'Sentence to analyse' }).inputValue()).length, 600);

    // The logo leaves any failure screen, even one without Edit sentence.
    await page.getByRole('textbox', { name: 'Sentence to analyse' }).fill('Ola ran.');
    await page.getByRole('button', { name: 'Analyse sentence', exact: true }).click();
    await page.locator('[data-babel-failure-screen="siteLimit"]').waitFor();
    await page.getByRole('button', { name: 'Babel, parse a new sentence' }).click();
    assert.equal(await page.getByRole('textbox', { name: 'Sentence to analyse' }).inputValue(), 'Ola ran.');
    assert.equal(await screen.count(), 0);
    assert.equal(sent.length, 5);
    assert.deepEqual(errors, []);
    await context.close();
  } finally { await browser.close(); }
});
