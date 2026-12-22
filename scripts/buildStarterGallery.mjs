#!/usr/bin/env node
// Bind the finished trees every reader finds in the Library's Crimson Hexagon.
// The result is an ordinary Babel file: the browser imports it as it would a
// reader's own backup, with the same checks.
//
//   node scripts/buildStarterGallery.mjs --runs DIR
//
// DIR holds <run>/attempts/parse/bundle.json and <run>/run-receipt.json, as
// qualification batches do. The farmer's tree is public/farmer-tree.json.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { canonicalJson } from '../derivationalDatabase/jsonData.js';
import { checksum } from '../services/libraryFiles.ts';
import { prepareTreeBankSave } from '../services/treeBankRecords.ts';
import { STARTER_BOOK, STARTER_FILE } from '../services/starterGallery.ts';

const root = new URL('../', import.meta.url);
const gallery = { id: 'gallery-crimson-hexagon', name: 'Crimson Hexagon' };
const MODEL = 'Claude Opus 5.6';
// In shelf order. Gemini 4 Neon worded the notes.
const shelf = [
  ['farmer', 'The farmer ate the pig.', 'V-to-v head movement'],
  ['031', 'I saw the man with the telescope.', 'PP attachment, two readings'],
  ['020', 'The book was written by Chomsky.', 'Passive: object raised to subject'],
  ['023', 'John seems to be sick.', 'Subject raising across clauses'],
  ['010', 'Every student read some book.', 'Quantifier raising, two scopes'],
  ['052', 'John saw himself in the mirror.', 'Condition A: reflexive binding'],
  ['074', 'John ate an apple, and Mary did too.', 'VP ellipsis'],
  ['040', 'Which book did Mary say that John read?', 'Successive-cyclic wh-movement'],
  ['127', 'Chonaic Seán an madra.', 'Irish: VSO via verb raising. “Seán saw the dog.”'],
  ['132', '誰が本を読みましたか。', 'Japanese: wh-in-situ. “Who read the book?”'],
  ['138', 'राम ने किताब पढ़ी।', 'Hindi: ergative subject, object agreement. “Ram read the book.”'],
  ['121', 'Ko je šta kupio?', 'Serbo-Croatian: multiple wh-fronting. “Who bought what?”'],
];

const { values } = parseArgs({ options: { runs: { type: 'string' } } });
if (!values.runs) throw new Error('Name the directory of runs with --runs.');
const json = path => JSON.parse(readFileSync(path, 'utf8'));
const works = [], records = new Map(), details = [];
for (const [place, [run, sentence, note]] of shelf.entries()) {
  const farmer = run === 'farmer';
  const { request, response } = farmer
    ? { request: { sentence }, response: json(new URL('public/farmer-tree.json', root)) }
    : json(join(values.runs, run, 'attempts/parse/bundle.json'));
  if (request.sentence !== sentence) throw new Error(`Run ${run} is another sentence: ${request.sentence}`);
  const written = farmer ? '2026-12-22T00:00:00.000Z' : json(join(values.runs, run, 'run-receipt.json')).startedAt;
  const { analyses, inputTokens, ambiguityDetected } = response;
  // Date the generation itself. Shelve the books in the order above, which
  // the Library sorts newest first.
  const bundle = {
    sentence, inputTokens, ambiguityDetected, modelUsed: MODEL,
    analyses: analyses.map(analysis => ({ ...analysis, provenance: { ...analysis.provenance, timestamp: written } })),
  };
  const shelved = new Date(Date.UTC(2026, 11, 22, 12, shelf.length - place)).toISOString();
  const id = STARTER_BOOK + run;
  const saved = await prepareTreeBankSave({
    id, sentence, framework: 'minimalism', activeParseIndex: 0, bundle, createdAt: shelved, updatedAt: shelved,
  });
  works.push(saved.work);
  for (const record of saved.records) records.set(record.id, record);
  details.push({ id, title: '', note, gallery: gallery.id, removedAt: null });
}
const contents = {
  format: 'babel-tree-bank', version: 1, works, records: [...records.values()], previews: [], legacy: [],
  galleries: [gallery], details,
};
writeFileSync(new URL('public' + STARTER_FILE, root), canonicalJson({ contents, sha256: await checksum(contents) }));
console.log(`${works.length} books in public${STARTER_FILE}`);
