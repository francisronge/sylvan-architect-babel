import assert from 'node:assert/strict';
import test from 'node:test';
import { IDBFactory } from 'fake-indexeddb';

// useTreeBank runs in a React root that renders nothing, so it needs only the
// window events and timers the hook and store use, plus what React reads while
// committing. The store binds to this IndexedDB when it is first imported.
globalThis.indexedDB = new IDBFactory();
const window = Object.assign(new EventTarget(), {
  setTimeout, clearTimeout, HTMLIFrameElement: class {}, document: { activeElement: null, body: null }
});
globalThis.window = window;
const React = (await import('react')).default;
const { createRoot } = await import('react-dom/client');
const { useTreeBank } = await import('../hooks/useTreeBank.ts');
const { editBooks, library } = await import('../services/treeBankStore.ts');

const listeners = { addEventListener() {}, removeEventListener() {} };
const container = { nodeType: 1, nodeName: 'DIV', tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml',
  ownerDocument: { nodeType: 9, ...listeners }, ...listeners };

const renders = [];
let bank, saveFromSavingRender;
function Probe() {
  bank = useTreeBank();
  if (bank.saving) saveFromSavingRender = bank.save;
  renders.push({ loading: bank.loading, saving: bank.saving, ids: bank.entries.map(entry => entry.id) });
  return null;
}
const until = async (predicate, label) => {
  for (let turn = 0; turn < 2000; turn++) {
    if (predicate(renders.at(-1))) return;
    await new Promise(resolve => setTimeout(resolve, 1));
  }
  assert.fail(`Timed out waiting for ${label}: ${JSON.stringify(renders.at(-1))}`);
};
const entry = sentence => ({
  sentence, framework: 'xbar', activeParseIndex: 0, view: 'tree', replayStep: null, abstractionMode: false,
  bundle: { sentence, ambiguityDetected: false, analyses: [{ tree: { id: 'a', label: 'N', word: sentence }, derivationStages: [] }] }
});

test('only the first listing shows the loading state; later refreshes keep the saved cards', async t => {
  const root = createRoot(container);
  // Unmounting releases the store's focus listener and change channel.
  t.after(() => root.unmount());
  root.render(React.createElement(Probe));
  await until(state => state && !state.loading, 'the first listing');

  await bank.save(entry('Mia laughed.'));
  await until(state => state.ids.length === 1, 'the first save');
  const loaded = renders.length;
  await bank.save(entry('Nia smiled.'));
  await until(state => state.ids.length === 2, 'the second save');
  for (let focus = 0; focus < 3; focus++) window.dispatchEvent(new Event('focus'));
  await new Promise(resolve => setTimeout(resolve, 50));
  const [deleted, kept] = bank.entries;
  await editBooks([deleted.id], { removed: true });
  await until(state => state.ids.length === 1 && bank.removed[0]?.id === deleted.id, 'the deletion');
  // The confirmation is for the version shown in Recently deleted.
  // An id alone cannot authorize erasing a restored or replaced book.
  bank.setPendingDelete(bank.removed[0]);
  await until(() => bank.pendingDelete?.id === deleted.id, 'the pending erasure');
  await bank.deletePending();
  await until(() => !bank.pendingDelete && !bank.removed.length, 'the erasure');
  assert.equal(bank.deleteError, null);
  const shelves = await library();
  assert.deepEqual(shelves.entries.map(entry => entry.id), [kept.id]);
  assert.deepEqual(shelves.removed, []);
  await new Promise(resolve => setTimeout(resolve, 50));

  const later = renders.slice(loaded);
  assert.deepEqual(later.filter(state => state.loading), [], 'saves, focus and deletions refresh without the loading state');
  assert.ok(later.every(state => state.ids.length > 0), 'the library never empties while it refreshes');
  assert.equal(renders[0].loading, true, 'the library starts loading before its first listing');
});

test('a save made through a function captured while another save ran is still stored', async t => {
  renders.length = 0; // wait for this root's listing, not the last test's
  const root = createRoot(container);
  t.after(() => root.unmount());
  root.render(React.createElement(Probe));
  await until(state => state && !state.loading, 'the first listing');
  const before = renders.at(-1).ids.length;
  // Hold the first save in its hashing step so a render sees it running.
  const subtle = globalThis.crypto.subtle, digest = subtle.digest;
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  subtle.digest = async (...args) => { await gate; return digest.apply(subtle, args); };
  t.after(() => { subtle.digest = digest; });
  saveFromSavingRender = undefined;
  const first = bank.save(entry('Ola ran.'));
  await until(state => state.saving, 'the first save to run');
  // Public Babel's parse callback keeps the save function of the render that
  // started the parse, and that render may have been mid-save.
  const captured = saveFromSavingRender;
  release();
  await first;
  subtle.digest = digest;
  assert.ok(await captured(entry('Pia sang.')), 'the later save is stored, not dropped');
  await until(state => state.ids.length === before + 2, 'both saves');
});
