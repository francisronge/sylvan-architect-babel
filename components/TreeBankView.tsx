import { Suspense, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { lazyView } from './lazyView.ts';
import { Arrival } from './library/Arrival';
import { Trash2 } from 'lucide-react';
import type { TreeBankEntrySummary } from '../services/treeBankStore.ts';
import type { Book, Gallery } from '../services/libraryShelf.ts';
import type { LibraryExitGuard, LibraryLookup, LibraryVisit } from '../hooks/useTreeBank';

const Library = lazyView(async () => {
  // On a phone the illustration is only in view as the far leaf turns.
  // Bring the right print in with the code, before even a slash search
  // can expose the page. Neither print travels with the sentence box.
  const folded = window.innerWidth <= 550 && window.innerWidth < window.innerHeight;
  const full = () => import('./library/frontispiece');
  const small = () => import('./library/foldedFrontispiece');
  // A corrupt or unavailable illustration must not lock anyone out of their saves.
  const art = folded ? small().catch(full) : full().catch(small);
  const [{ default: Room }, illustration] = await Promise.all([
    import('./library/Library'), art.catch(() => undefined),
  ]);
  return { default: (props: TreeBankViewProps & { initialSearch?: string }) =>
    <Room {...props} illustration={illustration}/> };
});

export interface TreeBankViewProps {
  exitGuard?: LibraryExitGuard;
  lookup?: LibraryVisit;
  entries: Book[];
  removed?: Book[];
  galleries?: Gallery[];
  loading: boolean;
  error: string | null;
  opening: boolean;
  generating?: boolean;
  onOpen: (entry: TreeBankEntrySummary, from?: LibraryLookup) => Promise<void>;
  onDelete: (entry: Book) => void;
  emptyHint?: string;
  footer?: ReactNode;
}

// While the library chunk is in flight, accept the same shortcut and
// let the browser edit real text (including paste and composition).
function OpeningLibrary({query,change,entries}:{entries:Book[]|undefined;query?:string;change:(value?:string)=>void}) {
  useEffect(()=>{
    function key(event:KeyboardEvent) {
      if(event.key!=='/'||event.defaultPrevented||event.isComposing||event.ctrlKey||event.altKey||event.metaKey)return;
      if(event.target instanceof Element&&event.target.closest('dialog,input,textarea,[contenteditable]'))return;
      event.preventDefault();
      change('');
    }
    window.addEventListener('keydown',key);
    return ()=>window.removeEventListener('keydown',key);
  },[change]);
  return <div className="library-loading">
    <Arrival entries={entries}/>
    {query!==undefined&&<input type="search" aria-label="Find a tree" autoFocus dir="auto" autoComplete="off"
      placeholder="Find a tree" spellCheck="false" value={query} onChange={e=>change(e.target.value)}
      onKeyDown={e=>{
        if(e.key==='Escape'&&!e.nativeEvent.isComposing){e.preventDefault();change(query?'':undefined);}
      }}/>}
  </div>;
}

export function TreeBankView(props: TreeBankViewProps) {
  // The bookmark belongs to this visit, even if the library chunk is
  // still arriving when the Replay screen hands it back.
  const [lookup]=useState(props.lookup);
  const [query,setQuery]=useState<string>();
  return <div className="library-shell">
    <Suspense fallback={<OpeningLibrary query={query} change={setQuery} entries={props.loading?undefined:props.entries}/>}>
      <Library {...props} lookup={lookup} initialSearch={query}/>
    </Suspense>
  </div>;
}

interface TreeBankDeleteDialogProps {
  error?: string | null;
  entry: Book;
  onConfirm: () => Promise<void>;
  onCancel: () => void;
}

// A modal dialog: the rest of the page is inert while it is open, Escape
// cancels, and focus starts on Cancel and returns to the control that opened it.
// The transparent dialog only hosts the overlay, which keeps its own look.
export function TreeBankDeleteDialog({ entry, error, onConfirm, onCancel }: TreeBankDeleteDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState(false);
  const titleId = useId();
  const descriptionId = useId();
  useEffect(() => {
    const element = dialog.current;
    const previouslyFocused = document.activeElement;
    element?.showModal();
    cancel.current?.focus();
    return () => {
      element?.close();
      if (previouslyFocused instanceof HTMLElement && previouslyFocused.isConnected) previouslyFocused.focus();
    };
  }, []);
  async function erase() {
    if (busy) return;
    setBusy(true);
    try { await onConfirm(); }
    finally { setBusy(false); }
  }
  return (
  <dialog ref={dialog} aria-busy={busy} aria-labelledby={titleId} aria-describedby={descriptionId}
    onCancel={event => { event.preventDefault(); if (!busy) onCancel(); }}
    className="fixed inset-0 m-0 h-full max-h-none w-full max-w-none overflow-visible border-0 bg-transparent p-0 backdrop:bg-transparent">
  <div className="absolute inset-0 z-[60] bg-black/80 backdrop-blur-sm flex items-center justify-center px-6">
    <section className="library-confirm">
      <h3 id={titleId}>Permanently erase this tree?</h3>
      <div className="library-confirm-text">
        {entry.title&&<strong dir="auto">{entry.title}</strong>}
        <p id={descriptionId}>
          This will permanently remove <span className="italic">"{entry.sentence}"</span> from the Library. This cannot be undone.
        </p>
        {entry.note&&<blockquote dir="auto">{entry.note}</blockquote>}
      </div>
      {error&&<p role="alert">{error}</p>}
      <footer>
        <button ref={cancel} onClick={onCancel} disabled={busy}>Cancel</button>
        <button onClick={erase} disabled={busy}><Trash2 size={15}/>Erase permanently</button>
      </footer>
    </section>
  </div>
  </dialog>
  );
}
