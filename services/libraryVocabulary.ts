import type { Transaction } from './libraryShelf.ts';
import { treeBankDigest } from './treeBankRecords.ts';

export const SYNTAX = 'syntaxTerms';
export type Term = ['Node'|'Relation', string];
type Vocabulary = Map<string,Term[]>;
const version = 1;

// Each key is the content address of a verified analysis. Copies share it,
// including copies in different galleries. This is disposable search data,
// never a source for opening a tree, exporting a file or making a copy.
export function syntaxCache(transaction: Transaction) {
  async function readSyntax(keys: Iterable<string>): Promise<Vocabulary> {
    const words: Vocabulary = new Map();
    const ids = new Set(keys);
    if (!ids.size) return words;
    try {
      const rows = await transaction<unknown[]>([SYNTAX], 'readonly', (tx,set) => {
        const store = tx.objectStore(SYNTAX);
        const found: unknown[] = [];
        set(found);
        for (const id of ids) {
          const request = store.get(id);
          request.onsuccess = () => { if (request.result) found.push(request.result); };
        }
      });
      await Promise.all(rows.map(async (row: any) => {
        const {id,terms,sha256} = row;
        if (row.version !== version || !ids.has(id) || !Array.isArray(terms) ||
          !terms.every(pair => Array.isArray(pair) && pair.length === 2 &&
            (pair[0] === 'Node' || pair[0] === 'Relation') && typeof pair[1] === 'string')) return;
        if (sha256 === await treeBankDigest({version,id,terms})) words.set(id,terms);
      }));
    } catch {
      // A failed cache read falls back to the verified saved work.
    }
    return words;
  }
  async function rememberSyntax(words: Vocabulary) {
    if (!words.size) return;
    try {
      const rows = await Promise.all(Array.from(words,async ([id,terms]) => {
        const row = {version,id,terms};
        return {...row,sha256:await treeBankDigest(row)};
      }));
      await transaction<void>([SYNTAX,'records'], 'readwrite', (tx,_,fail) => {
        const store = tx.objectStore(SYNTAX);
        const records = tx.objectStore('records');
        for (const row of rows) {
          // An erase may have committed since the search read this book.
          const exists = records.getKey(row.id);
          exists.onsuccess = () => {
            try {
              if (exists.result === row.id) store.put(row);
            } catch (error) {
              fail(error);
            }
          };
        }
      });
    } catch {
      // Even a full disk must not turn a successful search into a failure.
    }
  }
  return {readSyntax,rememberSyntax};
}
