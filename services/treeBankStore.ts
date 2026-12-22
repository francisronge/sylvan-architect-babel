import { editableCopy, type Editable } from "./annotations.ts";
import { syntaxCache, SYNTAX } from "./libraryVocabulary.ts";
import { BOOKS, ROOMS, blankDetails, checkDetails, libraryShelf, numberGalleries, type Book, type Details } from "./libraryShelf.ts";
import {
  prepareTreeBankSave,
  setTreeBankWorkKept,
  validateTreeBankWork,
  validateTreeBankPreview,
  restoreTreeBankBundle,
} from "./treeBankRecords.ts";
import type {
  TreeBankSaveInput,
  TreeBankWork,
  TreeBankRecord,
} from "./treeBankRecords.ts";
import type { ParseBundle } from "../types.ts";
import { canonicalJson, copyJsonData } from "../derivationalDatabase/jsonData.js";
import { loadTreeBankBundleSnapshot } from "./treeBankSnapshot.js";
import { assertBundleDisplayable } from "./analysisDisplay.ts";
import { changedLibrary } from "./libraryStorage.ts";
export type { TreeBankSaveInput } from "./treeBankRecords.ts";
export interface TreeBankEntrySummary {
  id: string;
  sentence: string;
  framework: "xbar" | "minimalism";
  activeParseIndex: number;
  createdAt: string;
  updatedAt: string;
  analysisCount: number;
  stageCount: number;
  /** Analyses kept by the sentence check as invalid. */
  invalidAnalyses: number;
  /** Starred to keep. */
  kept: boolean;
  previewId?: string;
  /** Identifies the validated work behind an open editor. Absent on version 1. */
  workHash?: string;
  legacy: boolean;
}
export interface TreeBankIssue {
  id: string;
  message: string;
}
// Keep record addresses off the public summary and out of exported metadata.
const references = new WeakMap<TreeBankEntrySummary, readonly string[]>();
export const analysisKeys = (entry: TreeBankEntrySummary) => references.get(entry) ?? [];
function writeRecords(tx: IDBTransaction, records: TreeBankRecord[], fail: (error: unknown) => void) {
  const s = tx.objectStore("records");
  for (const record of records) {
    const r = s.get(record.id);
    r.onsuccess = () => {
      try {
        if (r.result) {
          if (canonicalJson(r.result) !== canonicalJson(record))
            fail(new Error("Immutable content collision."));
        } else s.add(record);
      } catch (e) {
        fail(e);
      }
    };
  }
}

// Erasing a book or replacing its binding can leave an immutable record
// unreferenced. Check every other binding while still holding the write lock.
function pruneUnused(tx: IDBTransaction, work: TreeBankWork, remaining: TreeBankWork[]) {
  if (
    typeof work.previewId === "string" &&
    !remaining.some((w) => w.previewId === work.previewId)
  )
    tx.objectStore("previews").delete(work.previewId);
  // Malformed wrappers cannot prove that a content record is unreferenced.
  if (
    remaining.every(
      (w) =>
        Array.isArray(w.analysisIds) &&
        w.analysisIds.every(
          (key: unknown) => typeof key === "string",
        ) &&
        typeof w.contextId === "string",
    ) &&
    Array.isArray(work.analysisIds) &&
    work.analysisIds.every(
      (key: unknown) => typeof key === "string",
    ) &&
    typeof work.contextId === "string"
  ) {
    const used = new Set(
      remaining.flatMap((w) => [...w.analysisIds, w.contextId]),
    );
    for (const key of [...work.analysisIds, work.contextId])
      if (!used.has(key)) {
        tx.objectStore("records").delete(key);
        tx.objectStore(SYNTAX).delete(key);
      }
  }
}

const DATABASE = "sylvan-architect-babel";
const STORE = "treeBank";
const summary = (w: TreeBankWork): TreeBankEntrySummary => ({
  id: w.id,
  sentence: w.sentence,
  framework: w.framework,
  activeParseIndex: w.activeParseIndex,
  createdAt: w.createdAt,
  updatedAt: w.updatedAt,
  analysisCount: w.analysisIds.length,
  stageCount: w.stageCounts[w.activeParseIndex] ?? 0,
  invalidAnalyses: w.invalidAnalyses ?? 0,
  kept: w.kept === true,
  previewId: w.previewId,
  workHash: w.sha256,
  legacy: false,
});
const isObject = (value: unknown) =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);
function legacySummary(v: any): TreeBankEntrySummary {
  if (
    !v ||
    typeof v.id !== "string" ||
    typeof v.sentence !== "string" ||
    !["xbar", "minimalism"].includes(v.framework) ||
    !Array.isArray(v.bundle?.analyses) ||
    !v.bundle.analyses.length
  )
    throw new Error("Invalid legacy Tree Bank entry.");
  // Version-1 bundles predate record validation; any analysis can be selected.
  for (const analysis of v.bundle.analyses) {
    if (!isObject(analysis))
      throw new Error("Invalid legacy Tree Bank analysis.");
    const stages = analysis.derivationStages;
    if (
      stages !== undefined &&
      (!Array.isArray(stages) || !stages.every(isObject))
    )
      throw new Error("Invalid legacy Tree Bank derivation stages.");
  }
  const i =
    Number.isInteger(v.activeParseIndex) &&
    v.activeParseIndex >= 0 &&
    v.activeParseIndex < v.bundle.analyses.length
      ? v.activeParseIndex
      : 0;
  for (const field of ["createdAt", "updatedAt"]) {
    if (
      v[field] !== undefined &&
      (typeof v[field] !== "string" || !Number.isFinite(Date.parse(v[field])))
    ) {
      throw new Error(`Invalid legacy Tree Bank ${field}.`);
    }
  }
  const stages = v.bundle.analyses[i].derivationStages;
  return {
    id: v.id,
    sentence: v.sentence,
    framework: v.framework,
    activeParseIndex: i,
    createdAt: v.createdAt || v.updatedAt || "",
    updatedAt: v.updatedAt || v.createdAt || "",
    analysisCount: v.bundle.analyses.length,
    stageCount: stages?.length ?? 0,
    invalidAnalyses: 0,
    kept: false,
    previewId: v.treeSnapshotDataUrl ? v.id : undefined,
    legacy: true,
  };
}
type ListedEntry = { entry: TreeBankEntrySummary } | { issue: TreeBankIssue };
/** Exact JSON bytes of a stored wrapper; undefined when it is not JSON data. */
const jsonBytes = (value: unknown): string | undefined => {
  try {
    return canonicalJson(copyJsonData(value));
  } catch {
    return undefined;
  }
};
export type TreeBankTransaction<T> = (
  tx: IDBTransaction,
  set: (value: T) => void,
  fail: (error: unknown) => void,
) => void;

/** Request success is provisional until the transaction commits. */
export function completeTreeBankTransaction<T>(
  db: IDBDatabase,
  names: string[],
  mode: IDBTransactionMode,
  run: TreeBankTransaction<T>,
): Promise<T> {
  return new Promise((resolve, reject) => {
    let value: T;
    let failure: unknown;
    let tx: IDBTransaction | undefined;
    try {
      const transaction = db.transaction(
        names,
        mode,
        mode === "readwrite" ? { durability: "strict" } : undefined,
      );
      tx = transaction;
      transaction.oncomplete = () => {
        db.close();
        resolve(value);
      };
      transaction.onabort = () => {
        db.close();
        reject(
          failure || transaction.error || new Error("Tree Bank transaction aborted."),
        );
      };
      transaction.onerror = () => {
        failure ||= transaction.error;
      };
      run(
        transaction,
        (v) => {
          value = v;
        },
        (e) => {
          failure ||= e;
          try {
            transaction.abort();
          } catch {}
        },
      );
    } catch (e) {
      failure = e;
      if (tx) {
        try {
          tx.abort();
          return;
        } catch {}
      }
      db.close();
      reject(e);
    }
  });
}
export function createTreeBankStore(
  factory: IDBFactory | undefined = globalThis.indexedDB,
  databaseName = DATABASE,
) {
  const listeners = new Set<() => void>();
  let channel: BroadcastChannel | undefined;
  const notificationError = (error: unknown) => {
    console.error("Tree Bank change notification failed.", error);
  };
  const emit = () => {
    for (const fn of listeners) {
      try {
        fn();
      } catch (error) {
        notificationError(error);
      }
    }
  };
  const changed = (byReader = true) => {
    if (byReader) changedLibrary();
    emit();
    let sender: BroadcastChannel | undefined;
    try {
      if (channel) channel.postMessage("changed");
      else if (
        typeof window !== "undefined" &&
        typeof BroadcastChannel !== "undefined"
      ) {
        sender = new BroadcastChannel(databaseName);
        sender.postMessage("changed");
      }
    } catch (error) {
      notificationError(error);
    } finally {
      try {
        sender?.close();
      } catch (error) {
        notificationError(error);
      }
    }
  };
  const open = (): Promise<IDBDatabase> =>
    new Promise((resolve, reject) => {
      if (!factory) {
        reject(new Error("IndexedDB is unavailable."));
        return;
      }
      const r = factory.open(databaseName, 5);
      let blocked = false;
      r.onblocked = () => {
        blocked = true;
        reject(
          new Error(
            "Tree Bank upgrade is blocked by another tab. Close older Babel tabs and retry.",
          ),
        );
      };
      r.onerror = () =>
        reject(r.error || new Error("Failed to open Tree Bank."));
      r.onupgradeneeded = (event) => {
        const db = r.result;
        if (!db.objectStoreNames.contains(STORE))
          db.createObjectStore(STORE, { keyPath: "id" });
        if (event.oldVersion < 5 && db.objectStoreNames.contains(ROOMS))
          numberGalleries(r.transaction!.objectStore(ROOMS));
        for (const name of ["records", "savedWorks", "previews", BOOKS, ROOMS, SYNTAX])
          if (!db.objectStoreNames.contains(name)) {
            const s = db.createObjectStore(name, { keyPath: "id" });
            if (name === "savedWorks") s.createIndex("updatedAt", "updatedAt");
            if (name === BOOKS) s.createIndex("gallery", "gallery");
          }
      };
      r.onsuccess = () => {
        if (blocked) {
          r.result.close();
          return;
        }
        r.result.onversionchange = () => r.result.close();
        resolve(r.result);
      };
    });
  const transaction = async <T>(
    names: string[],
    mode: IDBTransactionMode,
    run: TreeBankTransaction<T>,
  ): Promise<T> => completeTreeBankTransaction(await open(), names, mode, run);
  const all = (name: string) =>
    transaction<any[]>([name], "readonly", (tx, set) => {
      const r = tx.objectStore(name).getAll();
      r.onsuccess = () => set(r.result);
    });
  const get = (name: string, id: string) =>
    transaction<any>([name], "readonly", (tx, set) => {
      const r = tx.objectStore(name).get(id);
      r.onsuccess = () => set(r.result);
    });
  // Listing reruns on every focus and change notification. Wrappers are
  // added, deleted or rewritten by the star, and version-1 entries only
  // deleted, so a refresh validates only wrapper bytes it has not already
  // checked and reads only version-1 entries it has not already summarized.
  let listedWorks = new Map<string, ListedEntry>();
  let listedLegacy = new Map<IDBValidKey, ListedEntry>();
  const listWork = async (w: any): Promise<ListedEntry> => {
    try {
      const work = await validateTreeBankWork(w);
      const entry = summary(work);
      references.set(entry, work.analysisIds);
      return { entry };
    } catch (e) {
      return {
        issue: {
          id: String(w?.id || "unknown"),
          message: String((e as Error).message),
        },
      };
    }
  };
  const listLegacy = (key: IDBValidKey, value: unknown): ListedEntry => {
    try {
      return { entry: legacySummary(value) };
    } catch (error) {
      return {
        issue: { id: String(key), message: (error as Error).message },
      };
    }
  };
  const listTreeBankEntries = async () => {
    const knownWorks = listedWorks;
    const knownLegacy = listedLegacy;
    const [works, old] = await Promise.all([
      all("savedWorks"),
      transaction<{ keys: IDBValidKey[]; unread: Map<IDBValidKey, unknown> }>(
        [STORE],
        "readonly",
        (tx, set) => {
          const store = tx.objectStore(STORE);
          const request = store.getAllKeys();
          request.onsuccess = () => {
            const unread = new Map<IDBValidKey, unknown>();
            set({ keys: request.result, unread });
            for (const key of request.result) {
              if (knownLegacy.has(key)) continue;
              const value = store.get(key);
              value.onsuccess = () => unread.set(key, value.result);
            }
          };
        },
      ),
    ]);
    const nextWorks = new Map<string, ListedEntry>();
    const listed = await Promise.all(
      works.map(async (w) => {
        const bytes = jsonBytes(w);
        const result =
          (bytes !== undefined && knownWorks.get(bytes)) || (await listWork(w));
        if (bytes !== undefined) nextWorks.set(bytes, result);
        return result;
      }),
    );
    const nextLegacy = new Map<IDBValidKey, ListedEntry>();
    for (const key of old.keys) {
      const result =
        knownLegacy.get(key) ?? listLegacy(key, old.unread.get(key));
      nextLegacy.set(key, result);
      listed.push(result);
    }
    listedWorks = nextWorks;
    listedLegacy = nextLegacy;
    const entries: TreeBankEntrySummary[] = [];
    const issues: TreeBankIssue[] = [];
    for (const result of listed)
      if ("entry" in result) entries.push(result.entry);
      else issues.push(result.issue);
    entries.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return { entries, issues };
  };
  const save = async (input: TreeBankSaveInput, source?: {
    entry: TreeBankEntrySummary; bundle: ParseBundle; analysisIndex?: number;
  }) => {
    const prepared = await prepareTreeBankSave(input);
    await transaction<void>(
      ["records", "savedWorks", "previews", STORE, ...(source ? [BOOKS] : [])],
      "readwrite",
      (tx, set, fail) => {
        const old = tx.objectStore(STORE).get(prepared.work.id);
        old.onsuccess = () => {
          if (old.result) fail(new Error("Saved work ID already exists."));
        };
        writeRecords(tx, prepared.records, fail);
        tx.objectStore("savedWorks").add(prepared.work);
        if (source) {
          // Read the location under the same lock as the new binding. If
          // the reader put the original away elsewhere, follow it there.
          const books = tx.objectStore(BOOKS);
          const { entry, analysisIndex } = source;
          const original = tx.objectStore(entry.legacy ? STORE : "savedWorks").get(entry.id);
          const note = books.get(entry.id);
          note.onsuccess = () => {
            try {
              const details = checkDetails(note.result ?? blankDetails(entry.id));
              const work = original.result;
              if (!work || details.removedAt)
                throw new Error("The original is no longer in the library.");
              // Compare the book the reader chose from, even when the new
              // binding contains only one of its analyses.
              if (entry.legacy ? canonicalJson(work.bundle) !== canonicalJson(source.bundle)
                : work.sha256 !== entry.workHash)
                throw new Error("The original changed. Open it again to make a copy.");
              // Keep the reading visible even when the Catalogue shortens a long title.
              const reading = analysisIndex === undefined ? "" : "Parse " + (analysisIndex + 1) + " · ";
              const name = "Copy of " + reading + (details.title || input.sentence);
              const title = name.length <= 240 ? name : name.slice(0,239).replace(/[\uD800-\uDBFF]$/, "") + "…";
              books.add({...blankDetails(input.id), title, gallery: details.gallery});
            } catch (error) {
              fail(error);
            }
          };
        }
        if (prepared.preview) {
          const previews = tx.objectStore("previews");
          const q = previews.get(prepared.preview.id);
          q.onsuccess = () => {
            try {
              if (q.result) {
                if (canonicalJson(q.result) !== canonicalJson(prepared.preview))
                  fail(new Error("Immutable preview collision."));
              } else previews.add(prepared.preview);
            } catch (e) {
              fail(e);
            }
          };
        }
        set(undefined);
      },
    );
    changed();
    return summary(prepared.work);
  };
  const saveTreeBankEntry = (input: TreeBankSaveInput) => save(input);
  type Saved = { old?: any; work?: TreeBankWork; records: IDBRequest<TreeBankRecord>[] };
  // Several books can point at the very same records. Read those bytes
  // once per group, then validate each book independently after commit.
  const readEntries = (ids: string[]) =>
    transaction<Saved[]>(["records", "savedWorks", STORE], "readonly", (tx, set) => {
      const reads = new Map<string, IDBRequest<TreeBankRecord>>();
      set(ids.map(id => {
        const row: Saved = { records: [] };
        const request = tx.objectStore("savedWorks").get(id);
        request.onsuccess = () => {
          if (!request.result) {
            const old = tx.objectStore(STORE).get(id);
            old.onsuccess = () => { row.old = old.result; };
            return;
          }
          const work: TreeBankWork = request.result;
          row.work = work;
          if (
            !Array.isArray(work.analysisIds) ||
            work.analysisIds.some(key => typeof key !== "string") ||
            typeof work.contextId !== "string"
          ) return;
          for (const key of new Set([...work.analysisIds, work.contextId])) {
            let record = reads.get(key);
            if (!record) {
              record = tx.objectStore("records").get(key);
              reads.set(key, record);
            }
            row.records.push(record);
          }
        };
        return row;
      }));
    });
  const openEntry = async (data: Saved) => {
    if (data.old) {
      const entry = legacySummary(data.old);
      const bundle = loadTreeBankBundleSnapshot(data.old.bundle) as ParseBundle;
      assertBundleDisplayable(bundle, entry.sentence);
      return {
        entry,
        bundle,
        view: "tree" as const,
        replayStep: null,
        abstractionMode: false,
      };
    }
    if (!data.work) throw new Error("Saved Tree Bank entry was not found.");
    const bundle = await restoreTreeBankBundle(data.work, data.records.map(r => r.result));
    assertBundleDisplayable(bundle, data.work.sentence);
    return {
      entry: summary(data.work),
      bundle,
      view: data.work.view,
      replayStep: data.work.replayStep,
      abstractionMode: data.work.abstractionMode,
    };
  };
  const loadTreeBankEntry = async (id: string) => openEntry((await readEntries([id]))[0]);
  const loadTreeBankBatch = async (ids: string[]) =>
    Promise.allSettled((await readEntries(ids)).map(openEntry));
  const removeTreeBankEntry = async (id: string, confirmed?: Book) => {
    await transaction<void>(
      ["records", "savedWorks", "previews", STORE, BOOKS, SYNTAX],
      "readwrite",
      (tx, set, fail) => {
        const books = tx.objectStore(BOOKS);
        // Confirmation belongs to this removal and this copy's writing.
        // A restore or a new note in another tab invalidates the old prompt.
        if (confirmed?.removedAt !== undefined) {
          const note = books.get(id);
          note.onsuccess = () => {
            const now: Details | undefined = note.result;
            if (confirmed.id !== id || !now?.removedAt || now.removedAt !== confirmed.removedAt ||
                now.title !== confirmed.title || now.note !== confirmed.note) {
              fail(new Error("This book was restored or changed. Close this window and check the book again."));
            }
          };
        }
        books.delete(id);
        const s = tx.objectStore("savedWorks");
        const r = s.get(id);
        r.onsuccess = () => {
          const work = r.result;
          // Restoring a backup can reuse both the address and removal
          // timestamp. The prompt belongs to the work the reader saw.
          if (confirmed && (confirmed.legacy ? !!work : !work || work.sha256 !== confirmed.workHash)) {
            fail(new Error("This book changed. Close this window and check the book again."));
            return;
          }
          if (!work) {
            tx.objectStore(STORE).delete(id);
            return;
          }
          const others = s.getAll();
          others.onsuccess = () => {
            const remaining = others.result.filter((w) => w.id !== id);
            s.delete(id);
            pruneUnused(tx, work, remaining);
          };
        };
        set(undefined);
      },
    );
    changed();
  };
  // Validation is asynchronous and an IndexedDB transaction commits once it
  // waits on anything else, so the new wrapper is built from a first read and
  // written only if the stored bytes are still the ones it was built from.
  const setTreeBankEntryKept = async (id: string, kept: boolean) => {
    const stored = await get("savedWorks", id);
    if (!stored) throw new Error("Saved Tree Bank entry was not found.");
    const next = await setTreeBankWorkKept(stored, kept);
    const bytes = jsonBytes(stored);
    await transaction<void>(["savedWorks"], "readwrite", (tx, set, fail) => {
      const works = tx.objectStore("savedWorks");
      const current = works.get(id);
      current.onsuccess = () => {
        if (bytes === undefined || jsonBytes(current.result) !== bytes) {
          fail(new Error("This saved entry changed in another tab. Try again."));
          return;
        }
        works.put(next);
      };
      set(undefined);
    });
    changed();
    return summary(next);
  };
  const readTreeBankPreview = async (id: string) => {
    const p = await get("previews", id);
    if (p) {
      await validateTreeBankPreview(p);
      return p.dataUrl as string;
    }
    const old = await get(STORE, id);
    return typeof old?.treeSnapshotDataUrl === "string" &&
      old.treeSnapshotDataUrl.startsWith("data:image/")
      ? old.treeSnapshotDataUrl
      : undefined;
  };
  const subscribeTreeBankChanges = (fn: () => void) => {
    listeners.add(fn);
    if (listeners.size === 1) {
      if (
        typeof window !== "undefined" &&
        typeof BroadcastChannel !== "undefined"
      ) {
        try {
          channel = new BroadcastChannel(databaseName);
          channel.onmessage = emit;
        } catch (error) {
          notificationError(error);
        }
      }
      globalThis.window?.addEventListener("focus", emit);
    }
    return () => {
      listeners.delete(fn);
      if (!listeners.size) {
        channel?.close();
        channel = undefined;
        globalThis.window?.removeEventListener("focus", emit);
      }
    };
  };
  const copy = async (
    edit: boolean,
    original: string | Awaited<ReturnType<typeof loadTreeBankEntry>>, analysisIndex?: number,
  ) => {
    const {entry, bundle, view, replayStep, abstractionMode} =
      typeof original === "string" ? await loadTreeBankEntry(original) : original;
    const same = analysisIndex === undefined || analysisIndex === entry.activeParseIndex;
    let contents = bundle;
    if (analysisIndex !== undefined) {
      if (!Number.isInteger(analysisIndex) || !bundle.analyses[analysisIndex])
        throw new Error("This analysis is not in the original book.");
      // Retain the selected derivation and its generation credit verbatim.
      // The ambiguity note describes alternatives that aren't in this copy.
      const { ambiguityNote, ...context } = bundle;
      contents = { ...context, analyses: [bundle.analyses[analysisIndex]], ambiguityDetected: false };
    }
    const activeParseIndex = analysisIndex === undefined ? entry.activeParseIndex : 0;
    let sentence = entry.sentence;
    if (edit) {
      const analyses = contents.analyses.map(parse => editableCopy(parse, sentence, contents.inputTokens));
      const active = analyses[activeParseIndex].annotation;
      sentence = active.sentence;
      contents = { ...contents, analyses, sentence, ...(active.tokens ? {inputTokens: active.tokens} : {}) };
    }
    const now = new Date().toISOString();
    return save({
      id: crypto.randomUUID(), sentence, framework: entry.framework,
      activeParseIndex, bundle: contents, view: edit ? "derivation" : view,
      replayStep: edit ? Number.MAX_SAFE_INTEGER : same ? replayStep : null, abstractionMode: edit ? false : abstractionMode,
      createdAt: now, updatedAt: now,
      treeSnapshotDataUrl: !edit && same && entry.previewId ? await readTreeBankPreview(entry.previewId) : undefined,
    }, { entry, bundle, analysisIndex });
  };
  type SavedBook = Awaited<ReturnType<typeof loadTreeBankEntry>>;
  const copyTreeBankEntry = (original: string | SavedBook, index?: number) => copy(false, original, index);
  const copyAndEdit = (original: string | SavedBook, index?: number) => copy(true, original, index);
  const saveAnnotation = async (saved: SavedBook, index: number, edited: Editable, step: number): Promise<SavedBook> => {
    const { entry, bundle } = saved;
    if (!entry.workHash || !bundle.analyses[index]?.annotation || !edited.annotation)
      throw new Error("Only annotated copies can be edited.");
    const { sentence, tokens } = edited.annotation;
    const { inputTokens: _old, ...context } = bundle;
    const next = { ...context, sentence, ...(tokens ? {inputTokens: tokens} : {}),
      analyses: bundle.analyses.map((parse, i) => i === index ? edited : parse) };
    const prepared = await prepareTreeBankSave({
      id: entry.id, createdAt: entry.createdAt, updatedAt: new Date(Math.max(Date.now(), Date.parse(entry.updatedAt))).toISOString(),
      sentence, framework: entry.framework, activeParseIndex: index, bundle: next,
      view: "derivation", replayStep: step, kept: entry.kept
    });
    await transaction<void>(["savedWorks", "records", "previews", BOOKS, SYNTAX], "readwrite", (tx, set, fail) => {
      const works = tx.objectStore("savedWorks");
      const books = tx.objectStore(BOOKS);
      const old = works.get(entry.id);
      const details = books.get(entry.id);
      details.onsuccess = () => {
        try {
          const previous = old.result;
          if (!previous || details.result?.removedAt) throw new Error("This copy is no longer on the shelf.");
          if (previous.sha256 !== entry.workHash) throw new Error("This copy changed in another tab. Reopen it before editing.");
          writeRecords(tx, prepared.records, fail);
          works.put(prepared.work);
          const title = details.result?.title;
          const prefix = title?.match(/^Copy of (?:Parse [0-9]+ · )?/u)?.[0];
          if (prefix && title === prefix + previous.sentence && previous.sentence !== sentence)
            books.put({ ...details.result, title: (prefix + sentence).slice(0,240).replace(/[\uD800-\uDBFF]$/, "") });
          const all = works.getAll();
          all.onsuccess = () => pruneUnused(tx, previous, all.result);
          set(undefined);
        } catch (error) { fail(error); }
      };
    });
    changed();
    return {entry: summary(prepared.work), bundle: next, view: "derivation", replayStep: step, abstractionMode: false};
  };
  const backup = async (scope?: import('./libraryFiles.ts').Scope, leftOut?: (books: number) => void) =>
    (await import('./libraryFiles.ts')).backup(transaction, legacySummary, scope, leftOut);
  // Babel's own starter gallery is nothing a reader needs to back up.
  const restore = async (text: string, byReader = true) => {
    const result = await (await import('./libraryFiles.ts')).restore(transaction, legacySummary, text);
    changed(byReader);
    return result;
  };
  return {
    ...syntaxCache(transaction),
    ...libraryShelf(transaction, changed, listTreeBankEntries),
    backup, restore, copyTreeBankEntry, copyAndEdit, saveAnnotation,
    listTreeBankEntries,
    saveTreeBankEntry,
    loadTreeBankEntry,
    loadTreeBankBatch,
    removeTreeBankEntry,
    setTreeBankEntryKept,
    readTreeBankPreview,
    subscribeTreeBankChanges,
  };
}
const store = createTreeBankStore();
export const {
  readSyntax, rememberSyntax,
  library, editBooks, saveGallery, moveToNewGallery, removeGallery, backup, restore, copyTreeBankEntry, copyAndEdit, saveAnnotation,
  listTreeBankEntries,
  saveTreeBankEntry,
  loadTreeBankEntry,
  loadTreeBankBatch,
  removeTreeBankEntry,
  setTreeBankEntryKept,
  readTreeBankPreview,
  subscribeTreeBankChanges,
} = store;
