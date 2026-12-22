import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { blankDetails, bookAnalysis, type Book, type Gallery } from '../services/libraryShelf.ts';
import {
  library, saveTreeBankEntry, loadTreeBankEntry, removeTreeBankEntry,
  subscribeTreeBankChanges, type TreeBankEntrySummary, type TreeBankSaveInput
} from '../services/treeBankStore.ts';
import { shelveStarter, starterShelved } from '../services/starterGallery.ts';

const compareTreeBankEntries = (a: TreeBankEntrySummary, b: TreeBankEntrySummary): number =>
  b.updatedAt.localeCompare(a.updatedAt);

const treeBankFailureMessage = (error: unknown, fallback: string): string => {
  if (error instanceof DOMException && error.name === 'QuotaExceededError') {
    return 'Browser storage is full. This save did not complete; your analysis is still open.';
  }
  return error instanceof Error ? `${fallback} ${error.message}` : fallback;
};

const createTreeBankId = (): string => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `tree-${Date.now()}-${Math.random().toString(16).slice(2)}`;
};

type SavedTreeBankEntry = Awaited<ReturnType<typeof loadTreeBankEntry>>;
type CurrentTreeBankSave = Omit<TreeBankSaveInput, 'id' | 'createdAt' | 'updatedAt'>;
export type LibraryExitGuard = RefObject<((leave: () => void) => void) | null>;
export type LibraryLookup = {
  workHash?: string;
  analysisIndex?: number;
  keyboard?: boolean;
  editing?: boolean;
  room: string;
  query: string;
  id: string;
  index: number;
};
export type LibraryVisit = { bookmark: LibraryLookup; saved: SavedTreeBankEntry };

// Only an uninterrupted visit during a parse needs a route back to
// its result. Leaving clears the notice even if that result stays open.
export function useLibraryProgress(visible: boolean, loading: boolean, failed: boolean) {
  const [waiting, setWaiting] = useState(false);
  useEffect(() => {
    if (!visible || loading) setWaiting(visible && loading);
  }, [visible, loading]);
  if (!visible || (!waiting && !loading)) return;
  return loading ? 'Analysing…' : failed ? 'View error' : 'Replay ready';
}

/** Own the browser-local save lifecycle; accepting a loaded workspace stays with App. */
export function useTreeBank(screen?: 'input' | 'tree' | 'treeBank') {
  // Retain a bookmark only for the trip into Replay. The next library
  // mount takes its own copy. Going home drops the query as well.
  const [lookup, setLookup] = useState<LibraryVisit>();
  // The Library takes its bookmark on mount. A copy can also be resumed
  // with the header toggle, without opening a different book first.
  const [copy, setCopy] = useState<LibraryVisit>();
  const updateCopy = (visit: LibraryVisit) => {
    setCopy(visit);
    setLookup(visit);
  };
  // The Replay ribbon disappears on activation. Give its keyboard
  // reader a named destination while the first frame is being prepared.
  const workspace = useRef<HTMLElement>(null);
  const replay = screen === 'tree' ? lookup : undefined;
  useLayoutEffect(() => {
    if (replay?.bookmark.keyboard && document.activeElement === document.body) {
      workspace.current?.focus({preventScroll:true});
    }
  }, [replay]);
  useEffect(() => {
    if (screen !== 'tree') setLookup(undefined);
  }, [screen]);
  // The editor owns its draft. Header navigation in both apps consults it
  // before unmounting the library, just as a tab close does.
  const exitGuard: LibraryExitGuard = useRef(null);
  const leave = (proceed: () => void) => {
    if (exitGuard.current) exitGuard.current(proceed);
    else proceed();
  };
  const treeBankSaveSuccessTimeoutRef = useRef<number | null>(null);
  const [treeBankEntries, setTreeBankEntries] = useState<Book[]>([]);
  const [removed, setRemoved] = useState<Book[]>([]);
  const [galleries, setGalleries] = useState<Gallery[]>([]);
  // Only the first listing replaces the library with a loading state. Later
  // refreshes (focus, saves, deletions, other tabs) update the shelves in place.
  const [treeBankLoaded, setTreeBankLoaded] = useState(false);
  // A first visit waits for the starter gallery, so its shelves are never
  // seen empty. Without it the Library opens as it is and asks again later.
  const [stocked, setStocked] = useState(starterShelved);
  const listing = useRef<Promise<void>>(undefined);
  const [treeBankError, setTreeBankError] = useState<string | null>(null);
  const [treeBankSaveSuccess, setTreeBankSaveSuccess] = useState(false);
  const [treeBankSaving, setTreeBankSaving] = useState(false);
  const [treeBankOpening, setTreeBankOpening] = useState(false);
  const [entryPendingDelete, setEntryPendingDelete] = useState<Book | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    let revision = 0;
    const refresh = async () => {
      const currentRevision = ++revision;
      try {
        const { entries, removed, galleries, issues } = await library();
        if (!cancelled && currentRevision === revision) {
          setTreeBankEntries(entries);
          setRemoved(removed);
          setGalleries(galleries);
          setTreeBankError(issues.length
            ? `${issues.length} saved ${issues.length === 1 ? 'entry could' : 'entries could'} not be read. Their data is preserved; other saves remain available.`
            : null);
        }
      } catch (error) {
        if (!cancelled && currentRevision === revision) {
          setTreeBankError(treeBankFailureMessage(error, 'The Library could not be loaded.'));
        }
      } finally {
        if (!cancelled && currentRevision === revision) setTreeBankLoaded(true);
      }
    };
    listing.current = refresh();
    const unsubscribe = subscribeTreeBankChanges(() => { listing.current = refresh(); });
    return () => { cancelled = true; unsubscribe(); };
  }, []);
  const stocking = screen === 'treeBank' && !stocked;
  useEffect(() => {
    if (!stocking) return;
    let left = false;
    void shelveStarter()
      .catch(error => console.warn('The Crimson Hexagon will be shelved on a later visit.', error))
      .then(() => listing.current)
      .then(() => { if (!left) setStocked(true); });
    return () => { left = true; };
  }, [stocking]);

  useEffect(() => () => {
    if (treeBankSaveSuccessTimeoutRef.current !== null) window.clearTimeout(treeBankSaveSuccessTimeoutRef.current);
  }, []);

  // Saves run one after another. A save is never dropped for one already
  // running: public Babel saves through the function of the render that
  // started a parse, whose saving state is minutes old when the parse ends.
  const saveQueue = useRef<Promise<unknown>>(Promise.resolve());
  const saveNow = async (input: CurrentTreeBankSave): Promise<TreeBankEntrySummary | null> => {
    const now = new Date().toISOString();
    const entry = { ...input, id: createTreeBankId(), createdAt: now, updatedAt: now };
    setTreeBankSaveSuccess(false);
    setTreeBankError(null);
    setTreeBankSaving(true);
    try {
      const saved = await saveTreeBankEntry(entry);
      setTreeBankEntries(current => [{ ...saved, ...blankDetails(saved.id) }, ...current.filter(item => item.id !== saved.id)].sort(compareTreeBankEntries));
      setTreeBankSaveSuccess(true);
      setTreeBankError(null);
      if (treeBankSaveSuccessTimeoutRef.current !== null) {
        window.clearTimeout(treeBankSaveSuccessTimeoutRef.current);
      }
      treeBankSaveSuccessTimeoutRef.current = window.setTimeout(() => {
        setTreeBankSaveSuccess(false);
        treeBankSaveSuccessTimeoutRef.current = null;
      }, 2200);
      return saved;
    } catch (err) {
      console.error('Library save failed', err);
      setTreeBankError(treeBankFailureMessage(err, 'Unable to save this tree to the Library.'));
      return null;
    } finally {
      setTreeBankSaving(false);
    }
  };
  /** Save a new entry; resolves to its summary, or null when the save failed. */
  const save = (input: CurrentTreeBankSave): Promise<TreeBankEntrySummary | null> => {
    const run = saveQueue.current.then(() => saveNow(input));
    saveQueue.current = run.catch(() => undefined);
    return run;
  };

  const open = async (id: string, accept: (saved: SavedTreeBankEntry) => void, from?: LibraryLookup) => {
    if (treeBankOpening) return;
    setTreeBankOpening(true);
    try {
      const saved = await loadTreeBankEntry(id);
      if (from?.workHash && from.workHash !== saved.entry.workHash) throw new Error('This book has changed. Open it again.');
      accept(bookAnalysis(saved, from?.analysisIndex));
      const visit = from && { bookmark: from, saved };
      setLookup(visit);
      setCopy(saved.bundle.analyses[from?.analysisIndex ?? saved.entry.activeParseIndex].annotation ? visit : undefined);
      setTreeBankError(null);
    } catch (error) {
      setTreeBankError(treeBankFailureMessage(error, 'This saved entry could not be opened. Its data has been preserved.'));
    } finally {
      setTreeBankOpening(false);
    }
  };

  const setPendingDelete = (entry: Book | null) => {
    setDeleteError(null);
    setEntryPendingDelete(entry);
  };
  const deletePending = async () => {
    if (!entryPendingDelete) return;
    try {
      await removeTreeBankEntry(entryPendingDelete.id, entryPendingDelete);
      setTreeBankEntries((current) => current.filter((entry) => entry.id !== entryPendingDelete.id));
      setRemoved(current=>current.filter(entry=>entry.id!==entryPendingDelete.id));
      setPendingDelete(null);
    } catch (err) {
      setDeleteError(treeBankFailureMessage(err, 'Unable to erase this saved tree.'));
    }
  };

  return {
    workspace: replay && {
      ref: workspace, tabIndex: replay.bookmark.keyboard ? -1 : undefined,
      'aria-label': 'Replay of ' + replay.saved.entry.sentence
    },
    entries: treeBankEntries, removed, galleries, loading: !treeBankLoaded || stocking, error: treeBankError,
    saveSuccess: treeBankSaveSuccess, saving: treeBankSaving, opening: treeBankOpening,
    pendingDelete: entryPendingDelete, setPendingDelete, deleteError,
    save, open, deletePending, exitGuard, leave, lookup, copy, updateCopy
  };
}
