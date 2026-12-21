import type { loadTreeBankEntry, TreeBankEntrySummary, TreeBankIssue, TreeBankTransaction } from './treeBankStore.ts';
import { requireExactFields, requireNonemptyString } from '../derivationalDatabase/jsonData.js';

export const BOOKS = 'bookDetails';
export const ROOMS = 'galleries';
export const ALL = '';
export const FALLEN = 'fallen';
export interface GalleryName { id: string; name: string }
export interface Gallery extends GalleryName { number: number }
export interface Details {
  id: string;
  title: string;
  note: string;
  gallery: string | null;
  removedAt: string | null;
}
export type Book = TreeBankEntrySummary & Details;
// The store reuses each validated summary while its saved bytes match.
// A new title, note or location can change the wrapper without changing
// that identity. A restored work at the same address gets its own key.
const sources=new WeakMap<Book,TreeBankEntrySummary>();
export const workOf=(book:Book)=>sources.get(book)??book;
export type Changes = Partial<Pick<Details,'title'|'note'|'gallery'>> & { removed?: boolean };
type Original = {field:'title'|'note';value:string;book?:Pick<Book,'id'|'legacy'|'workHash'>};
export class WritingConflict extends Error {
  readonly current:string;
  constructor(field:Original['field'],current:string){
    super('This '+field+' changed in another tab.');
    this.current=current;
  }
}
export type Library = { entries: Book[]; removed: Book[]; galleries: Gallery[]; issues: TreeBankIssue[] };
export type Transaction = <T>(stores: string[], mode: IDBTransactionMode, run: TreeBankTransaction<T>) => Promise<T>;
export const blankDetails = (id: string): Details => ({id,title:'',note:'',gallery:null,removedAt:null});
export const titleOf = (item: Pick<Book,'title'|'sentence'>) => item.title || item.sentence;

// A different reading is a view of the same book. Its Replay must never
// inherit a frame or a thumbnail belonging to the saved analysis.
export function bookAnalysis(saved:Awaited<ReturnType<typeof loadTreeBankEntry>>,index=saved.entry.activeParseIndex){
  if(index===saved.entry.activeParseIndex)return saved;
  const analysis=saved.bundle.analyses[index];
  if(!analysis)throw new Error('This analysis is no longer in the book.');
  const entry={...saved.entry,sentence:analysis.annotation?.sentence??saved.entry.sentence,activeParseIndex:index,stageCount:analysis.derivationStages?.length??0,previewId:undefined};
  return {...saved,entry,replayStep:null};
}

export function checkGallery(value: GalleryName) {
  requireExactFields(value,['id','name'],'gallery');
  if(typeof value.id!=='string'||!value.id.startsWith('gallery-'))throw new Error('Invalid gallery address.');
  if(typeof value.name!=='string'||value.name!==value.name.trim()||!value.name||value.name.length>80)
    throw new Error('Use a gallery name of 1 to 80 characters.');
  if(['all','all trees','recently deleted'].includes(value.name.toLowerCase()))throw new Error('That gallery already exists.');
  return value;
}

function checkRoom(value: Gallery, numbers: Set<number>) {
  requireExactFields(value,['id','name','number'],'gallery');
  checkGallery({id:value.id,name:value.name});
  if(!Number.isSafeInteger(value.number)||value.number<1||numbers.has(value.number))
    throw new Error('Invalid or duplicate gallery number.');
  numbers.add(value.number);
  return value;
}

// A gallery has a permanent place on this browser's plan. Backups keep
// the original id and name format, ordered by position for a fresh restore.
export function orderedGalleries(rooms: Gallery[]) {
  const numbers=new Set<number>();
  return rooms.map(room=>checkRoom(room,numbers)).sort((a,b)=>a.number-b.number);
}

// Earlier databases only knew alphabetical order. Number them once under
// the upgrade lock. Leave damaged records intact for the library to report.
export function numberGalleries(store:IDBObjectStore) {
  const read=store.getAll();
  read.onsuccess=()=>{
    const rooms:GalleryName[]=[];
    for(const value of read.result) {
      try { rooms.push(checkGallery(value)); }
      catch { continue; }
    }
    rooms.sort((a,b)=>a.name.localeCompare(b.name));
    rooms.forEach((room,i)=>store.put({...room,number:i+1}));
  };
}

export function checkDetails(details: Details) {
  requireExactFields(details,['id','title','note','gallery','removedAt'],'book');
  requireNonemptyString(details.id,'Book address');
  if(typeof details.title!=='string'||details.title.length>240||typeof details.note!=='string')
    throw new Error('Invalid title or note.');
  if(details.gallery!==null)requireNonemptyString(details.gallery,'Gallery');
  if(details.removedAt!==null && (typeof details.removedAt!=='string'||!Number.isFinite(Date.parse(details.removedAt))))
    throw new Error('Invalid removal date.');
  return details;
}

// A librarian's notes never modify the hashed work or its content records.
// Each change reads and merges the latest fields under a single write lock.
export function libraryShelf(transaction: Transaction, changed: ()=>void,
  list: ()=>Promise<{entries:TreeBankEntrySummary[];issues:TreeBankIssue[]}>) {
  async function library():Promise<Library> {
    const [catalogue,data]=await Promise.all([list(),transaction<{notes:Details[];rooms:Gallery[]}>(
      [BOOKS,ROOMS],'readonly',(tx,set)=>{
        const notes=tx.objectStore(BOOKS).getAll(), rooms=tx.objectStore(ROOMS).getAll();
        rooms.onsuccess=()=>set({notes:notes.result,rooms:rooms.result});
      })]);
    const issues=catalogue.issues.slice();
    const notes=new Map<string,Details>();
    const galleries:Gallery[]=[], numbers=new Set<number>();
    for(const room of data.rooms) {
      try { galleries.push(checkRoom(room,numbers)); }
      catch(e) { issues.push({id:room.id,message:(e as Error).message}); }
    }
    for(const note of data.notes) {
      try {notes.set(note.id,checkDetails(note));}
      catch(e) { issues.push({id:note.id,message:(e as Error).message}); }
    }
    const entries:Book[]=[],removed:Book[]=[];
    for(const work of catalogue.entries) {
      const details=notes.get(work.id)??blankDetails(work.id);
      const book={...work,...details};
      if(work.workHash)sources.set(book,work);
      (details.removedAt?removed:entries).push(book);
    }
    removed.sort((a,b)=>b.removedAt!.localeCompare(a.removedAt!));
    galleries.sort((a,b)=>a.name.localeCompare(b.name));
    return {entries,removed,galleries,issues};
  }
  const stores=[BOOKS,ROOMS,'savedWorks','treeBank'];
  function writeBooks(tx:IDBTransaction,fail:(error:unknown)=>void,ids:string[],{removed,...fields}:Changes,original?:Original) {
    const details=tx.objectStore(BOOKS);
    // A selection falls together. Equal timestamps let the stable sort
    // preserve catalogue order regardless of when each IDB read completes.
    const changes:Partial<Details>=fields;
    if(removed!==undefined)changes.removedAt=removed?new Date().toISOString():null;
    for(const id of new Set(ids)) {
      const works=tx.objectStore('savedWorks');
      const entry=original?.book?works.get(id):works.getKey(id);
      const old=tx.objectStore('treeBank').getKey(id);
      const note=details.get(id);
      note.onsuccess=()=>{
        try {
          if(entry.result===undefined&&old.result===undefined)throw new Error('That book was not found.');
          if(changes.gallery!==undefined&&note.result?.removedAt)throw new Error('That book was removed. Select the books again.');
          const previous:Details=note.result??blankDetails(id);
          if(original){
            // A backup may have reused the erased book's address while
            // this editor was open. Check under the writing lock.
            const expected=original.book;
            if(expected&&(expected.id!==id||(expected.legacy?old.result===undefined:entry.result?.sha256!==expected.workHash)))
              throw new Error('This book was replaced. Keep your draft and open the new book separately.');
            const saved=previous[original.field];
            if(saved!==original.value&&saved!==changes[original.field])throw new WritingConflict(original.field,saved);
          }
          details.put(checkDetails({...previous,...changes}));
        } catch(error) {fail(error);}
      };
    }
  }
  async function editBooks(ids: string[],changes: Changes,original?:Original) {
    await transaction<void>(stores,'readwrite',(tx,_set,fail)=>{
      if(changes.gallery!=null) {
        const room=tx.objectStore(ROOMS).getKey(changes.gallery);
        room.onsuccess=()=>{if(room.result===undefined)fail(new Error('That gallery no longer exists.'));};
      }
      writeBooks(tx,fail,ids,changes,original);
    });
    changed();
  }
  async function writeGallery(name:string,id?:string,move?:string[]) {
    const label=checkGallery({name:name.trim(),id:id??'gallery-'+crypto.randomUUID()});
    const room=await transaction<Gallery>(move?stores:[ROOMS],'readwrite',(tx,set,fail)=>{
      const rooms=tx.objectStore(ROOMS);
      const all=rooms.getAll();
      all.onsuccess=()=>{
        try {
          const current=orderedGalleries(all.result);
          const previous=current.find(r=>r.id===id);
          if(id&&!previous)throw new Error('That gallery no longer exists.');
          if(current.some(r=>r.id!==label.id&&r.name.toLowerCase()===label.name.toLowerCase()))
            throw new Error('A gallery with that name already exists.');
          const next={...label,number:previous?.number??(current.at(-1)?.number??0)+1};
          if(!Number.isSafeInteger(next.number))throw new Error('Invalid gallery number.');
          if(previous)rooms.put(next);
          else rooms.add(next);
          if(move)writeBooks(tx,fail,move,{gallery:next.id});
          set(next);
        } catch(error){fail(error);}
      };
    });
    changed();
    return room;
  }
  const saveGallery=(name:string,id?:string)=>writeGallery(name,id);
  async function moveToNewGallery(name:string,ids:string[]) {
    if(!ids.length)throw new Error('Select a book to move.');
    return writeGallery(name,undefined,ids);
  }
  async function removeGallery(id: string) {
    await transaction<void>([ROOMS,BOOKS],'readwrite',(tx,_set,fail)=>{
      tx.objectStore(ROOMS).delete(id);
      const details=tx.objectStore(BOOKS);
      const contents=details.index('gallery').getAll(id);
      contents.onsuccess=()=>{
        try { for(const note of contents.result)details.put(checkDetails({...note,gallery:null})); }
        catch(error){fail(error);}
      };
    });
    changed();
  }
  return {library,editBooks,saveGallery,moveToNewGallery,removeGallery};
}
