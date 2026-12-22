import { useEffect, useId, useLayoutEffect, useRef, type KeyboardEvent } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { BoughArt } from './BoughArt';
import './parseBough.css';

const LEAVES_PER_BOUGH = 14;

interface ParseBoughProps {
  count: number;
  names?: (string | undefined)[];
  active: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onChoose: (index: number) => void;
}

export default function ParseBough({ count, active, names, open, onOpenChange, onChoose }: ParseBoughProps) {
  const counter = useRef<HTMLButtonElement>(null);
  const canopy = useRef<HTMLDivElement>(null);
  const focusOnOpen = useRef(false);
  const id = useId();
  const rows = Math.ceil(count / LEAVES_PER_BOUGH);
  const leaves = () => canopy.current!.querySelectorAll<HTMLButtonElement>('.bough-leaf');

  useLayoutEffect(() => {
    if (!open) return;
    const current = leaves()[active];
    current.scrollIntoView({ block: 'nearest' });
    if (focusOnOpen.current) current.focus({ preventScroll: true });
  }, [open, active]);

  useEffect(() => {
    if (!open) return;
    const dismiss = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      onOpenChange(false);
      counter.current?.focus({ preventScroll: true });
    };
    window.addEventListener('keydown', dismiss);
    return () => window.removeEventListener('keydown', dismiss);
  }, [open, onOpenChange]);

  const choose = (index: number, keyboard: boolean) => {
    if (keyboard) counter.current?.focus({ preventScroll: true });
    onChoose(index);
  };
  const navigate = (event: KeyboardEvent) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === 'ArrowDown' && !open) {
      event.preventDefault();
      focusOnOpen.current = true;
      onOpenChange(true);
      return;
    }
    const options = leaves();
    const focused = Array.from(options).indexOf(event.target as HTMLButtonElement);
    const index = focused < 0 ? active : focused;
    let next;
    switch (event.key) {
      case 'Home': next = 0; break;
      case 'End': next = count - 1; break;
      case 'ArrowLeft': next = Math.max(0, index - 1); break;
      case 'ArrowRight': next = Math.min(count - 1, index + 1); break;
      case 'ArrowUp': if (!open) return; next = Math.max(0, index - 1); break;
      case 'ArrowDown': next = Math.min(count - 1, index + 1); break;
      default: return;
    }
    event.preventDefault();
    if (open) options[next].focus();
    else choose(next, true);
  };

  return <div className="parse-bough" onKeyDown={navigate}
    onClick={event => {
      if (open && !(event.target as Element).closest('button')) onOpenChange(false);
    }}>
    <div className="bough-bar">
      <button type="button" aria-label="Previous parse" disabled={active === 0}
        onClick={event => choose(active - 1, event.detail === 0)}><ChevronLeft size={18} /></button>
      <button type="button" ref={counter} className="bough-counter" aria-expanded={open} aria-controls={id}
        aria-label={`${names?.[active] ? `${names[active]}, parse` : 'Parse'} ${active + 1} of ${count}, choose a parse`}
        onClick={event => { focusOnOpen.current = event.detail === 0; onOpenChange(!open); }}>
        {names?.[active] ? <span className="bough-name" title={names[active]}>{names[active]}</span> : 'Parse'} <span><strong>{active + 1}</strong><em>/</em>{count}</span><ChevronDown size={14} />
      </button>
      <button type="button" aria-label="Next parse" disabled={active === count - 1}
        onClick={event => choose(active + 1, event.detail === 0)}><ChevronRight size={18} /></button>
    </div>
    <div ref={canopy} className="bough-canopy" id={id} role="group" aria-label="Parses" inert={!open}>
      {Array.from({ length: rows }, (_, row) => {
        // Divide evenly so an extra parse never hangs alone on the next bough.
        const start = Math.ceil(row * count / rows);
        const end = Math.ceil((row + 1) * count / rows);
        return <BoughArt key={start} start={start} count={end - start}
          active={active} onChoose={choose} />;
      })}
    </div>
  </div>;
}
