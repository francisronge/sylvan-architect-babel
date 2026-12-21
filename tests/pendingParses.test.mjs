import assert from 'node:assert/strict';
import test from 'node:test';
import { claimParse, rememberParse } from '../services/pendingParses.ts';

const storage = () => {
  const kept = {};
  const methods = { getItem: key => kept[key] ?? null, setItem: (key, value) => { kept[key] = value; }, removeItem: key => { delete kept[key]; } };
  return new Proxy(methods, { ownKeys: () => Object.keys(kept), getOwnPropertyDescriptor: (_, key) => key in kept ? { enumerable: true, configurable: true, value: kept[key] } : undefined });
};
/** The browser's locks across tabs; closing a tab drops the ones it holds. */
const lockTable = () => {
  const held = new Map();
  return () => {
    const mine = new Set();
    return {
      request: async (name, _options, use) => {
        if (held.has(name)) return use(null);
        held.set(name, mine); mine.add(name);
        try { return await use({ name }); } finally { if (held.get(name) === mine) held.delete(name); }
      },
      close: () => { for (const name of mine) if (held.get(name) === mine) held.delete(name); }
    };
  };
};
const parse = (name, startedAt = Date.now()) => ({ ticket: `body.${name.padEnd(43, '_')}`, sentence: `${name} laughed.`, startedAt });

test('a parse outlives its tab, and no two tabs collect the same tree', async () => {
  const shared = storage(), tab = lockTable();
  const first = tab(), second = tab();
  await rememberParse(parse('Mia'), shared, first);
  assert.equal(await claimParse(shared, second), null, 'the first tab is still waiting for it');
  first.close();
  const held = await claimParse(shared, second);
  assert.equal(held.pending.sentence, 'Mia laughed.');
  assert.equal(await claimParse(shared, tab()), null);
  held.forget();
  assert.deepEqual(Object.keys(shared), []);
});

test('a parse left for later stays, the oldest comes first, and one past a day is dropped', async () => {
  const shared = storage(), tab = lockTable(), gone = tab();
  await rememberParse(parse('Ada', Date.now() - 1000), shared, gone);
  await rememberParse(parse('Mia', Date.now() - 9000), shared, gone);
  await rememberParse(parse('Old', Date.now() - 25 * 3_600_000), shared, gone);
  gone.close();
  const held = await claimParse(shared, tab());
  assert.equal(held.pending.sentence, 'Mia laughed.');
  assert.equal(Object.keys(shared).length, 2);
  held.release();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal((await claimParse(shared, tab())).pending.sentence, 'Mia laughed.');
});

test('blocked storage never stops a parse', async () => {
  const blocked = new Proxy({}, { get() { throw new Error('blocked'); }, ownKeys() { throw new Error('blocked'); } });
  (await rememberParse(parse('Mia'), blocked, undefined)).forget();
  assert.equal(await claimParse(blocked, undefined), null);
});
