import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';

// Use the same keyboard path as a reader. It also works before the
// first gallery frame and on a device without a graphics context.
export async function catalogueTitles(page) {
  const field=page.getByRole('searchbox',{name:'Find a tree'});
  if(!await field.isVisible()){
    // From Replay the same shortcut opens the catalogue over the returned book.
    await page.locator('.lib').waitFor();
    await page.keyboard.press('/');
  }
  await field.waitFor();
  const titles=page.getByRole('button',{name:/^Read /});
  await titles.first().waitFor();
  return titles;
}

export async function replaySavedTitle(page,position=0) {
  const titles=await catalogueTitles(page);
  await titles.nth(position).press('Enter');
  await page.getByRole('button',{name:'Replay',exact:true}).click();
}

// Inspect committed storage directly; product load adapters must not hide orphans.
export function readTreeBankSnapshot(page) {
  return page.evaluate(() => new Promise((resolve, reject) => {
    const request = indexedDB.open('sylvan-architect-babel');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const names = ['records', 'savedWorks', 'previews', 'treeBank'];
      let transaction;
      try {
        transaction = db.transaction(names, 'readonly');
        const snapshot = {};
        transaction.oncomplete = () => { db.close(); resolve(snapshot); };
        transaction.onabort = () => { db.close(); reject(transaction.error || new Error('Snapshot transaction aborted.')); };
        for (const name of names) {
          const query = transaction.objectStore(name).getAll();
          query.onsuccess = () => { snapshot[name] = query.result; };
        }
      } catch (error) {
        db.close();
        reject(error);
      }
    };
  }));
}

// Deliver the second response only after the editor has focus and a draft.
// The reader can stay in the book, finish writing, then return to the result.
export async function finishParseWhileWriting(page, url, bundle, autoSave) {
  const button = name => page.getByRole('button', { name, exact: true });
  const requested = Promise.withResolvers();
  let requests = 0;
  await page.route('**/api/parse', route => {
    if (++requests === 2) { requested.resolve(route); return; }
    return route.fulfill({ status: 200, json: bundle });
  });
  await page.goto(url);
  if (!autoSave) await button('Minimalist Program').click();
  await page.getByRole('textbox', { name: 'Sentence to analyze' }).fill(bundle.sentence);
  await button('Analyze sentence').click();
  await page.locator('[data-babel-replay-panel]').waitFor();
  if (!autoSave) await button('Save to Tree Bank').click();
  const bank = button(autoSave ? 'Tree Bank, 1 saved' : 'Tree Bank (1)');
  await bank.waitFor();
  await button('Babel, parse a new sentence').click();
  await button('Analyze sentence').click();
  const route = await requested.promise;
  await bank.click();
  await button('Open catalogue').click();
  await button('Read ' + bundle.sentence).click();
  await button('Add a note').click();
  const note = page.getByRole('textbox', { name: 'Note', exact: true });
  const text = 'The subject has already moved.';
  await note.fill(text);
  await note.evaluate(el => el.setSelectionRange(4, 11));
  const capture = async phase => {
    if (!process.env.BABEL_BROWSER_EVIDENCE) return;
    const dir = path.join(process.env.BABEL_BROWSER_EVIDENCE, 'parse-while-writing');
    await mkdir(dir, { recursive: true });
    await page.screenshot({ path: path.join(dir, (autoSave ? 'public-' : 'internal-') + phase + '.png') });
  };
  await capture('waiting');
  await route.fulfill({ status: 200, json: bundle });
  const ready = page.locator('header button').filter({ hasText: 'Replay ready' });
  await ready.or(page.locator('[data-babel-replay-panel]')).first().waitFor({ timeout: 6000 });
  await capture('finished');
  assert.equal(await note.count(), 1, 'an incoming analysis must not close an open draft');
  assert.deepEqual(await note.evaluate(el => [el.value, el === document.activeElement, el.selectionStart, el.selectionEnd]),
    [text, true, 4, 11]);
  assert.ok(await ready.evaluate(el => {
    const bounds = el.getBoundingClientRect();
    return bounds.left >= 0 && bounds.right <= innerWidth && bounds.bottom <= el.closest('header').getBoundingClientRect().bottom;
  }));
  await ready.click();
  await button('Keep writing').click();
  await button('Save note').click();
  await button('Edit note').waitFor();
  await ready.click();
  await page.locator('[data-babel-replay-panel]').waitFor();
  const entries = await page.evaluate(async () => (await (await import('/services/treeBankStore.ts')).library()).entries);
  assert.deepEqual(entries.map(b => b.note), autoSave ? ['', text] : [text]);
  assert.equal(requests, 2);
}
