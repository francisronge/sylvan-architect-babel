import { COLUMNS, ROWS, WALLS, randomSource, type Slot } from './architecture.ts';

// The story specifies the number of letters, but doesn't name all of
// them. Use one consistent alphabet for the torrent, spines and pages.
export const LETTERS='abcdefghilmnopqrstuvxy';
export const SYMBOLS=LETTERS+' ,.';
export const PAGE_COUNT=410, LINE_COUNT=40, MEASURE=80;
const GLYPHS=MEASURE*LINE_COUNT;

// The address is independent of the saved sentences. Encoding it among
// the first page's letters keeps different books distinct even if their
// pseudo-random streams collide. Only the requested leaf is generated.
export function address(gallery: string,slot: Slot,section=0) {
  const n=(WALLS.indexOf(slot.wall)*ROWS+slot.row)*COLUMNS+slot.column;
  return gallery+'/'+section+'/'+n;
}

// The two examples in Borges's story. The locations are ours, on
// opposite ends of the second shelf facing the entrance. Like every
// other ordinary volume they yield their places to the reader's work.
const repetition = address('', { wall: 1, row: 1, column: 0 });
const pyramids = address('', { wall: 1, row: 1, column: COLUMNS - 1 });
const verse = 'oh time thy pyramids.';
// Both the flat type and the ink on the fold leave this short line
// at its natural width. The unprinted spaces still count in the book.
export const insetLine = verse.padStart(Math.floor((MEASURE + verse.length) / 2)).padEnd(MEASURE);

export function pageText(id: string,page: number) {
  if (!Number.isInteger(page) || page<1 || page>PAGE_COUNT) throw new RangeError('No such leaf.');
  if (id === repetition) {
    // The sequence continues across line and page boundaries.
    const sorts = 'mcv'.repeat(Math.ceil((MEASURE + 2) / 3));
    return Array.from({ length: LINE_COUNT }, (_, line) => {
      const offset = ((page - 1) * GLYPHS + line * MEASURE) % 3;
      return sorts.slice(offset, offset + MEASURE);
    }).join('\n');
  }
  let seed=2166136261;
  for(let i=0;i<id.length;i++)seed=Math.imul(seed^id.charCodeAt(i),16777619);
  const random=randomSource(Math.imul(page,1013904223)+seed);
  const text=Array.from({length:GLYPHS},()=>SYMBOLS[Math.floor(random()*SYMBOLS.length)]);
  if(page===1) {
    const bytes=new TextEncoder().encode(id);
    const prefix=[bytes.length>>>8,bytes.length&255,...bytes];
    let position=0;
    for(const value of prefix){
      text[position++]=SYMBOLS[Math.floor(value/25)];
      text[position++]=SYMBOLS[value%25];
    }
  }
  const lines = Array.from({length:LINE_COUNT},(_,i)=>text.slice(i*MEASURE,(i+1)*MEASURE).join(''));
  if (id === pyramids && page === PAGE_COUNT - 1) {
    lines[LINE_COUNT / 2 - 1] = insetLine;
  }
  return lines.join('\n');
}
