import React from 'react';
import { submitsSentence } from '../sentenceSubmitKey';
import AnalyzeGlyph from './AnalyzeGlyph';
import { PLACEHOLDER_SENTENCE } from './placeholderSentence';

// The parse route refuses longer sentences (MAX_SENTENCE_LENGTH in server/parseApi.js).
const LONGEST = 600;

/** Whether the box's sentence can go; if not, the browser says why beside the box. A silent cut would grow a tree for different words. */
const fits = (box: HTMLTextAreaElement) => {
  const { length } = box.value;
  box.setCustomValidity(length > LONGEST ? `Babel takes up to ${LONGEST} characters. This is ${length}.` : '');
  return box.reportValidity();
};

interface SentenceFormProps {
  inputRef?: React.Ref<HTMLTextAreaElement>;
  value: string;
  onChange: (value: string) => void;
  /** Receives the text the box shows, which is always what Babel analyzes. */
  onSubmit: (sentence: string) => void;
  loading: boolean;
}

/** The sentence box and its Analyze button. Enter submits; Shift+Enter starts a new line. */
const SentenceForm: React.FC<SentenceFormProps> = ({ inputRef, value, onChange, onSubmit, loading }) => (
  <form noValidate onSubmit={(event) => {
    event.preventDefault();
    const box = event.currentTarget.querySelector('textarea')!;
    if (fits(box)) onSubmit(box.value);
  }} className="flex gap-3 md:gap-4 items-end">
    <div className="flex-1 relative">
      <textarea
        ref={inputRef}
        dir="auto"
        aria-label="Sentence to analyse"
        className="block w-full bg-black/40 border border-white/10 rounded-2xl p-3 md:p-4 text-emerald-50 serif italic placeholder:text-emerald-500/75 focus:outline-none focus:ring-2 focus:ring-emerald-500/10 transition-all resize-none h-16 md:h-20 text-base md:text-lg shadow-inner leading-relaxed"
        placeholder={PLACEHOLDER_SENTENCE}
        value={value}
        onChange={(e) => { e.target.setCustomValidity(''); onChange(e.target.value); }}
        onKeyDown={(e) => {
          if (submitsSentence(e)) {
            e.preventDefault();
            if (fits(e.currentTarget)) onSubmit(e.currentTarget.value);
          }
        }}
        disabled={loading}
      />
    </div>
    <button
      type="submit"
      aria-label={loading ? 'Analysing sentence' : 'Analyse sentence'}
      disabled={loading}
      className="moss-gradient hover:brightness-110 disabled:opacity-60 text-white font-black w-16 h-16 md:w-20 md:h-20 rounded-2xl flex items-center justify-center shadow-[0_10px_20px_rgba(0,0,0,0.4)] active:scale-90 transition-all group shrink-0"
    >
      <AnalyzeGlyph drawing={loading} />
    </button>
  </form>
);

export default SentenceForm;
