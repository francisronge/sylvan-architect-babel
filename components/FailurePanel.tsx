import React, { Suspense, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, Download, Eye, X } from 'lucide-react';
import { GenerationRecord, ParseFailure, RawOutputArtifact } from '../types';
import { createFileDownloads, failureRecordBlob, rawOutputBlob } from '../services/fileDownload';
import ViewErrorBoundary from './ViewErrorBoundary';
import { lazyView } from './lazyView.ts';

const FailedOutputInspection = lazyView(() => import('./FailedOutputInspection'));

const DiagnosticDialog: React.FC<{ children: React.ReactNode; onClose: () => void }> = ({ children, onClose }) => {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const element = dialog.current;
    const previouslyFocused = document.activeElement;
    element?.showModal();
    return () => {
      element?.close();
      if (previouslyFocused instanceof HTMLElement && previouslyFocused.isConnected) previouslyFocused.focus();
    };
  }, []);
  return createPortal(<dialog ref={dialog} aria-labelledby={titleId} onCancel={onClose}
    className="fixed inset-0 m-auto max-h-[94dvh] w-[96vw] max-w-[1600px] overflow-auto rounded-2xl border border-emerald-500/30 bg-[#06130e] p-4 text-emerald-100 shadow-2xl backdrop:bg-black/70">
    <div className="mb-4 flex items-center justify-between gap-4">
      <h2 id={titleId} className="font-bold">Failed output inspection</h2>
      <button type="button" autoFocus onClick={onClose} className="rounded-lg border border-emerald-500/30 px-3 py-2 text-xs">Close inspection</button>
    </div>
    {children}
  </dialog>, document.body);
};


interface FailurePanelProps {
  message: string;
  failure?: ParseFailure;
  rawOutput?: RawOutputArtifact;
  generationRecord?: GenerationRecord;
  sentence?: string;
  inputTokens?: string[];
  /** Closes the failure display; the panel offers dismissal only when given. Its
   * diagnostics and downloads are not kept anywhere else once it closes. */
  onDismiss?: () => void;
  children?: React.ReactNode;
}

/** Escape dismisses a shown failure from anywhere in the console that holds it,
 * except inside the inspection dialog, whose own Escape closes only itself
 * (React delivers the dialog's key events to the panel through its portal),
 * and while an input method is composing text. */
export const dismissesFailure = (event: {
  key: string; defaultPrevented: boolean; isComposing: boolean; target: EventTarget | null;
}): boolean =>
  event.key === 'Escape' && !event.defaultPrevented && !event.isComposing
  && !(event.target as Partial<Element> | null)?.closest?.('dialog');

const formatOffendingValue = (value: unknown): string => {
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
};

const FailurePanel: React.FC<FailurePanelProps> = ({
  message,
  failure,
  rawOutput,
  generationRecord,
  sentence,
  inputTokens,
  onDismiss,
  children
}) => {
  const [inspecting, setInspecting] = useState(false);
  const [downloads] = useState(createFileDownloads);
  useEffect(() => downloads.release, [downloads]);
  return (
  <div className="mb-4 rounded-2xl border border-rose-500/20 bg-rose-500/10 px-4 py-3 text-xs text-rose-300 shadow-inner">
    <div className="flex items-start gap-3">
      <AlertTriangle size={14} className="mt-0.5 shrink-0" />
      <div className="min-w-0 flex-1 space-y-3">
        <p role="alert" className="serif italic text-rose-200">{message}</p>
        {failure && (
          <dl className="grid grid-cols-[auto,1fr] gap-x-3 gap-y-1 font-mono text-[10px]">
            <dt className="text-rose-400/80">Class</dt>
            <dd>{failure.class}</dd>
            <dt className="text-rose-400/80">Rule</dt>
            <dd>{failure.ruleId}</dd>
            <dt className="text-rose-400/80">Stage</dt>
            <dd>{failure.stageIndex === null ? 'pre-parse / not applicable' : failure.stageIndex + 1}</dd>
            <dt className="text-rose-400/80">Path</dt>
            <dd className="break-all">{failure.fieldPath}</dd>
          </dl>
        )}
        {failure && (
          <details className="rounded-xl border border-rose-500/15 bg-black/20 p-2">
            <summary className="cursor-pointer font-black uppercase tracking-widest text-[9px] text-rose-300">
              Offending value
            </summary>
            <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-words font-mono text-[10px] text-rose-100/80">
              {formatOffendingValue(failure.offendingValue)}
            </pre>
          </details>
        )}
        {rawOutput && (
          <button
            type="button"
            onClick={() => downloads.download(rawOutputBlob(rawOutput),
              `babel-model-output-${rawOutput.sha256.slice(0, 12)}.txt`)}
            className="flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/15 px-3 py-2 font-black uppercase tracking-widest text-[9px] text-rose-100 hover:bg-rose-500/25"
          >
            <Download size={12} />
            Download raw output ({rawOutput.retainedByteLength} bytes)
            {rawOutput.truncated ? ' — capped copy' : ''}
          </button>
        )}
        {rawOutput && <button type="button" onClick={() => setInspecting(value => !value)}
          aria-expanded={inspecting}
          className="flex items-center gap-2 rounded-xl border border-rose-500/30 px-3 py-2 text-[10px] font-bold text-rose-100 hover:bg-rose-500/25">
          <Eye size={12} /> {inspecting ? 'Close diagnostic inspection' : 'Inspect failed output'}
        </button>}
        {children}
        {generationRecord && (
          <button
            type="button"
            onClick={() => downloads.download(
              failureRecordBlob({ message, failure, rawOutput, generationRecord,
                ...(sentence !== undefined ? { input: { sentence, ...(inputTokens ? { inputTokens } : {}) } } : {})
              }),
              'babel-failed-generation.json'
            )}
            className="flex items-center gap-2 rounded-lg border border-rose-500/30 px-3 py-2 text-[10px] font-bold text-rose-100 hover:bg-rose-500/25"
          >
            <Download size={12} /> Download failure record
          </button>
        )}
        {inspecting && rawOutput && <DiagnosticDialog onClose={() => setInspecting(false)}><ViewErrorBoundary resetKey={rawOutput} title="This output could not be inspected."
          message="Close this inspection to return to the original failure and downloads.">
          <Suspense fallback={<p role="status">Loading diagnostic inspection…</p>}>
            <FailedOutputInspection key={rawOutput.sha256} rawOutput={rawOutput} failure={failure} sentence={sentence} inputTokens={inputTokens} />
          </Suspense>
        </ViewErrorBoundary></DiagnosticDialog>}
      </div>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss failure"
          title="Dismiss failure (Esc)"
          className="-mr-1.5 -mt-1.5 shrink-0 rounded-xl p-1.5 text-rose-300/70 transition-colors hover:bg-rose-500/20 hover:text-rose-100"
        >
          <X size={14} />
        </button>
      )}
    </div>
  </div>
);
};

export default FailurePanel;
