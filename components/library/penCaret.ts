import type { WritingLine } from './penStroke.ts';

export type WritingField = HTMLInputElement | HTMLTextAreaElement;

// Use the browser's own line wrapping and bidirectional text shaping.
// A hidden ink line measures only the active field. Repainting a list
// of results never moves the nib.
function mirror(field: WritingField, line: HTMLElement, style: CSSStyleDeclaration) {
  const area = field instanceof HTMLTextAreaElement;
  Object.assign(line.style, {
    font: style.font, fontKerning: style.fontKerning, letterSpacing: style.letterSpacing,
    lineHeight: style.lineHeight, wordSpacing: style.wordSpacing,
    direction: style.direction, unicodeBidi: style.unicodeBidi,
    tabSize: style.tabSize, textAlign: style.textAlign, padding: style.padding,
    whiteSpace: area ? 'pre-wrap' : 'pre', overflowWrap: style.overflowWrap,
    width: field.clientWidth + 'px', boxSizing: 'border-box',
  });
  const at = (field.selectionDirection === 'backward' ? field.selectionStart : field.selectionEnd) ?? 0;
  // Let the browser choose the writing direction for this paragraph,
  // even when the first line of the note runs the other way.
  const text = field.value;
  const before = text.slice(0, at);
  const start = before.lastIndexOf('\n') + 1;
  const next = text.indexOf('\n', at);
  const end = next < 0 ? text.length : next;
  const paragraph = document.createElement('span');
  paragraph.dir = 'auto';
  paragraph.style.unicodeBidi = 'normal';
  const tip = document.createElement('span');
  tip.textContent = text.slice(at, end) || ' ';
  // An ordinary space keeps the correct edge in WebKit. Take up its
  // advance so the marker can fit at the very end of the writing line.
  if (at === end) tip.style.letterSpacing = '-.18em';
  paragraph.append(before.slice(start), tip);
  line.replaceChildren(before.slice(0, start), paragraph);
  if (end < text.length) {
    // A separate block keeps the next line out of the caret's bidi run.
    const remainder = document.createElement('div');
    remainder.textContent = text.slice(end + 1) + '\u200b';
    line.append(remainder);
  }
  const rtl = getComputedStyle(paragraph).direction === 'rtl';
  // A run inside a sentence can read in either direction. A collapsed
  // range gives the caret itself instead of the edge of that whole run.
  const caret = document.createRange();
  caret.setStart(tip.firstChild!, 0);
  caret.collapse(true);
  const glyph = caret.getClientRects()[0] ?? tip.getClientRects()[0];
  return { glyph, rtl, tip, at, start, end };
}

export function measureWritingLine(field: WritingField, line: HTMLElement): WritingLine | undefined {
  const box = field.getBoundingClientRect();
  if (!box.width || !box.height) return;
  const style = getComputedStyle(field);
  const { glyph, rtl, tip, at, start, end } = mirror(field, line, style);
  if (!glyph) return;
  const page = line.getBoundingClientRect();
  const inField = (u: number) => Math.max(0, Math.min(field.clientWidth, u - page.left - field.scrollLeft));
  let x = inField(glyph.left);
  const y = glyph.top - page.top + .82 * glyph.height - field.scrollTop;
  if (y < 0 || y > box.height + 2) return;
  // At a change of direction both ends of a run can be valid insertion
  // points. Ask the field which one corresponds to the actual selection.
  if (at < end && typeof document.caretPositionFromPoint === 'function') {
    const hits = (offset: number) => {
      const px = Math.max(1, Math.min(field.clientWidth - 1, offset));
      const point = document.caretPositionFromPoint(
        box.left + field.clientLeft + px, box.top + field.clientTop + y - .3 * glyph.height,
      );
      // WebKit can report the offset within this paragraph after a paste.
      return point?.offsetNode === field && (point.offset === at || point.offset === at - start);
    };
    if (!hits(x)) {
      const run = tip.getClientRects()[0];
      if (run) {
        const other = inField(glyph.left > run.left + run.width / 2 ? run.left : run.right);
        if (hits(other)) x = other;
      }
    }
  }
  const view = window.visualViewport;
  const tipX = box.left + field.clientLeft + x;
  const tipY = box.top + field.clientTop + y;
  const px = tipX - ((view?.pageLeft ?? scrollX) - scrollX);
  const py = tipY - ((view?.pageTop ?? scrollY) - scrollY);
  if (view && (py < 0 || py > view.height || px < 0 || px > view.width)) return;
  // A book's spread, or the tree a note is written on.
  const paper = field.closest('.lib-spread,.ann')?.getBoundingClientRect();
  if (!paper) return;
  const left = field.closest('.is-single') ? paper.left + paper.width / 2 : paper.left;
  const room = rtl ? Math.min(px, tipX-left) : Math.min((view?.width ?? innerWidth)-px, paper.right-tipX);
  const rise = Math.min(py, tipY - (field.closest('.lib,.ann')?.getBoundingClientRect().top ?? 0));
  const below = field instanceof HTMLTextAreaElement && field.rows > 1 ? Math.min(box.bottom-tipY, (view?.height ?? innerHeight)-py) : undefined;
  // On iOS even a fixed element can move when Safari pans to the caret.
  // Measure the field from the pen's own fixed origin and move the paper
  // separately from the eased strokes within it.
  return {
    left: box.left - page.left + field.clientLeft, top: box.top - page.top + field.clientTop,
    x, y, rtl, room, rise, below, size:parseFloat(style.fontSize), after:field.value.length-at,
    untilButton:field instanceof HTMLInputElement ? (rtl ? x : field.clientWidth-x) : undefined,
  };
}
