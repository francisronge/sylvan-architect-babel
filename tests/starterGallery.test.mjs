import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { readBackup } from '../services/libraryFiles.ts';
import { STARTER_BOOK, STARTER_FILE } from '../services/starterGallery.ts';
import { prepareReplay } from '../replay/prepareReplay.ts';
import * as invariants from './helpers/replayInvariants.mjs';

const rules = Object.entries(invariants)
  .filter(([name, check]) => /^check/.test(name) && !['checkInputUnchanged', 'checkOneLetterPerLabel'].includes(name))
  .map(([, check]) => check);

test('the starter gallery is a valid Babel file of twelve signed trees that Replay draws without a fault', async () => {
  const text = readFileSync(new URL('../public' + STARTER_FILE, import.meta.url), 'utf8');
  const file = await readBackup(text, () => assert.fail('No legacy books here.'));
  assert.equal(file.works.length, 12);
  assert.deepEqual(file.galleries.map(gallery => gallery.name), ['Crimson Hexagon']);
  const records = new Map(file.records.map(record => [record.id, record.payload]));
  for (const work of file.works) {
    assert.ok(work.id.startsWith(STARTER_BOOK), work.id);
    assert.equal(records.get(work.contextId).modelUsed, 'Claude Opus 5.6');
    assert.equal(work.invalidAnalyses, undefined, work.sentence);
    assert.ok(file.details.find(book => book.id === work.id).note);
    const { inputTokens } = records.get(work.contextId);
    for (const id of work.analysisIds) {
      const record = { sentence: work.sentence, inputTokens, derivationStages: structuredClone(records.get(id).derivationStages) };
      const replay = prepareReplay({ ...record, includePlayback: true });
      assert.deepEqual([...rules.flatMap(check => check(replay, record)), ...invariants.checkOneLetterPerLabel(replay)], [], work.sentence);
    }
  }
});
