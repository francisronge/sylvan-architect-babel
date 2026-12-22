import { canonicalJson, copyJsonData, requireExactFields, requireNonemptyString } from '../derivationalDatabase/jsonData.js';
import { assertBundleDisplayable } from './analysisDisplay.ts';
import { loadTreeBankBundleSnapshot } from './treeBankSnapshot.js';
import {
  moveTreeBankWork, prepareTreeBankSave, restoreTreeBankBundle, setTreeBankWorkKept, validateTreeBankPreview, validateTreeBankWork,
  type TreeBankPreview, type TreeBankRecord, type TreeBankWork,
} from './treeBankRecords.ts';
import {
  BOOKS, ROOMS, checkDetails, checkGallery, orderedGalleries, type Details, type GalleryName, type Transaction,
} from './libraryShelf.ts';
import type { TreeBankEntrySummary } from './treeBankStore.ts';
import type { ParseBundle } from '../types.ts';
import { shareTree, type SharedTree } from './libraryShare.ts';

export type Scope = {ids:string[]} | {gallery:string};
type Legacy = {id:string;bundle:unknown};
type Contents = {
  format: 'babel-tree-bank';
  version: 1;
  works: TreeBankWork[];
  records: TreeBankRecord[];
  previews: TreeBankPreview[];
  legacy: Legacy[];
  galleries: GalleryName[];
  details: Details[];
};
type ReadLegacy = (value: unknown)=>TreeBankEntrySummary;
const stores=['savedWorks','records','previews','treeBank',BOOKS,ROOMS];

export async function checksum(value:unknown) {
  const data=new TextEncoder().encode(canonicalJson(value));
  const digest=await crypto.subtle.digest('SHA-256',data);
  return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
}

// The share file is a new work with the same limited content as the
// link. A private backup, in contrast, retains its original addresses.
export async function shareFile(tree:SharedTree){
  const now=new Date().toISOString();
  const selected=shareTree({entry:tree,bundle:tree.bundle},tree.activeParseIndex);
  const {work,records}=await prepareTreeBankSave({...selected,id:crypto.randomUUID(),createdAt:now,updatedAt:now});
  const contents:Contents={format:'babel-tree-bank',version:1,works:[work],records,previews:[],legacy:[],galleries:[],details:[]};
  return canonicalJson({contents,sha256:await checksum(contents)});
}

function byId<T extends {id:string}>(items:T[],label:string) {
  if(!Array.isArray(items))throw new Error('Missing '+label+' list.');
  const byId=new Map<string,T>();
  for(const item of items) {
    requireNonemptyString(item?.id,label);
    if(byId.has(item.id))throw new Error('Repeated '+label+' address.');
    byId.set(item.id,item);
  }
  return byId;
}

const sourcesOf=(work:TreeBankWork)=>new Set([...work.analysisIds,work.contextId]);

function verifyLegacy(item:Legacy,legacy:ReadLegacy) {
  const entry=legacy(item);
  assertBundleDisplayable(loadTreeBankBundleSnapshot(item.bundle) as ParseBundle,entry.sentence);
}

async function verifyWork(raw:unknown,records:Map<string,TreeBankRecord>) {
  const work=await validateTreeBankWork(raw);
  const sources=Array.from(sourcesOf(work),id=>{
    const record=records.get(id);
    if(!record)throw new Error('Missing syntax record.');
    return record;
  });
  assertBundleDisplayable(await restoreTreeBankBundle(work,sources),work.sentence);
  return work;
}

// One damaged book must not keep every other book out of a backup. The
// file holds only what verifies, and the reader is told how many it lacks.
async function readable(contents:Contents,legacy:ReadLegacy):Promise<Contents> {
  const records=new Map(contents.records.filter(Boolean).map(record=>[record.id,record]));
  const previews=new Map(contents.previews.filter(Boolean).map(preview=>[preview.id,preview]));
  const works:TreeBankWork[]=[];
  for(const raw of contents.works)try{
    const work=await verifyWork(raw,records);
    if(work.previewId)await validateTreeBankPreview(previews.get(work.previewId));
    works.push(work);
  }catch{/* Left out. The damaged save stays in this browser. */}
  const old=contents.legacy.filter(item=>{try{verifyLegacy(item,legacy);return true;}catch{return false;}});
  const books=new Set([...works,...old].map(item=>item.id));
  const used=new Set(works.flatMap(work=>[...sourcesOf(work)])), pictures=new Set(works.map(work=>work.previewId));
  return {...contents,works,legacy:old,details:contents.details.filter(item=>books.has(item.id)),
    records:[...records.values()].filter(record=>used.has(record.id)),
    previews:[...previews.values()].filter(preview=>pictures.has(preview.id))};
}

async function verify(contents: Contents, legacy:ReadLegacy) {
  requireExactFields(contents,['format','version','works','legacy','records','previews','galleries','details'],'Babel file');
  if(contents.format!=='babel-tree-bank'||contents.version!==1)throw new Error('Unsupported Babel file.');
  const works=byId(contents.works,'saved work');
  const records=byId(contents.records,'record'), previews=byId(contents.previews,'preview');
  const old=byId(contents.legacy,'earlier work'), galleries=byId(contents.galleries,'gallery');
  const details=byId(contents.details,'book');
  const names=new Set<string>(), used=new Set<string>(), pictures=new Set<string>();
  for(const room of galleries.values()) {
    const name=checkGallery(room).name.toLowerCase();
    if(names.has(name))throw new Error('Duplicate gallery name.');
    names.add(name);
  }
  for(const item of details.values()){
    checkDetails(item);
    if(!works.has(item.id)&&!old.has(item.id))throw new Error('Details for a missing book.');
    if(item.gallery!==null&&!galleries.has(item.gallery))throw new Error('Missing gallery.');
  }
  for(const item of old.values()){
    if(works.has(item.id))throw new Error('Duplicate saved work.');
    verifyLegacy(item,legacy);
  }
  for(const raw of works.values()){
    const work=await verifyWork(raw,records);
    for(const id of sourcesOf(work))used.add(id);
    if(work.previewId&&!pictures.has(work.previewId)) {
      await validateTreeBankPreview(previews.get(work.previewId));
      pictures.add(work.previewId);
    }
  }
  if(used.size!==records.size||pictures.size!==previews.size)throw new Error('Unreferenced content in this file.');
}

// The catalogue and the chosen content are read in the same transaction.
// A single-book download never includes another book's records or notes.
export async function backup(transaction:Transaction, legacy:ReadLegacy, scope?:Scope, leftOut?:(books:number)=>void) {
  let contents=await transaction<Contents>(stores,'readonly',(tx,set,fail)=>{
    const rooms=tx.objectStore(ROOMS).getAll();
    const details=tx.objectStore(BOOKS).getAll();
    const keys=tx.objectStore('savedWorks').getAllKeys();
    const previous=tx.objectStore('treeBank').getAllKeys();
    previous.onsuccess=()=>{
      try {
        const notes=byId<Details>(details.result,'book');
        const ids=[...keys.result,...previous.result] as string[];
        const chosen=scope&&'ids' in scope?new Set(scope.ids):undefined;
        const included=(id:string)=>{
          if(!scope)return true;
          if('gallery' in scope) {
            const note=notes.get(id);
            return note?.gallery===scope.gallery&&!note.removedAt;
          }
          return chosen!.has(id);
        };
        if(scope&&'gallery' in scope&&!rooms.result.some(room=>room.id===scope.gallery))
          throw new Error('That gallery no longer exists.');
        if(chosen&&ids.filter(included).length!==chosen.size)throw new Error('A selected book was not found.');
        const selected=details.result.filter(item=>included(item.id));
        const related=new Set(selected.map(item=>item.gallery));
        if(scope&&'gallery' in scope)related.add(scope.gallery);
        const file:Contents={format:'babel-tree-bank',version:1,works:[],records:[],previews:[],legacy:[],
          details:selected,galleries:orderedGalleries(rooms.result.filter(room=>!scope||related.has(room.id)))
            .map(({id,name})=>({id,name}))};
        const requested=new Set<string>();
        function request(store:string,id:IDBValidKey,items:unknown[]) {
          const r=tx.objectStore(store).get(id);
          r.onsuccess=()=>items.push(r.result);
          return r;
        }
        for(const id of previous.result)if(included(id as string))request('treeBank',id,file.legacy);
        for(const id of keys.result)if(included(id as string)){
          const work=tx.objectStore('savedWorks').get(id);
          work.onsuccess=()=>{
            try {
              const item: TreeBankWork=work.result;
              file.works.push(item);
              if(!Array.isArray(item?.analysisIds))return;
              const sources=[...item.analysisIds,item.contextId];
              if(item.previewId)sources.push(item.previewId);
              for(const source of sources)if(!requested.has(source)){
                requested.add(source);
                if(source===item.previewId)request('previews',source,file.previews);
                else request('records',source,file.records);
              }
            }catch(error){fail(error);}
          };
        }
        set(file);
      }catch(error){fail(error);}
    };
  });
  try{await verify(contents,legacy);}
  catch(error){
    const whole=contents.works.length+contents.legacy.length;
    contents=await readable(contents,legacy);
    const kept=contents.works.length+contents.legacy.length;
    if(!kept||kept===whole)throw error;
    await verify(contents,legacy);
    leftOut?.(whole-kept);
  }
  return canonicalJson({contents,sha256:await checksum(contents)});
}

export async function readBackup(text:string, legacy:ReadLegacy) {
  let data:{contents:Contents;sha256:string};
  try{data=copyJsonData(JSON.parse(text)) as typeof data;}
  catch{throw new Error('This file is damaged or isn’t a Babel file. Nothing was imported.');}
  requireExactFields(data,['contents','sha256'],'Babel file');
  if(await checksum(data.contents)!==data.sha256)throw new Error('Babel file integrity mismatch.');
  await verify(data.contents,legacy);
  return data.contents;
}

// An edited copy keeps its address, so an earlier or later backup of it meets
// a different book there. Both are the reader's work: the file's version comes
// in as a book of its own, at an address its content decides, so importing the
// same file again adds nothing.
async function besideEdits(transaction:Transaction, file:Contents):Promise<{file:Contents;moved:Set<string>}> {
  const here=await transaction<Map<string,TreeBankWork>>(['savedWorks'],'readonly',(tx,set)=>{
    const found=new Map<string,TreeBankWork>();
    for(const {id} of file.works){
      const saved=tx.objectStore('savedWorks').get(id);
      saved.onsuccess=()=>{if(saved.result)found.set(id,saved.result);};
    }
    set(found);
  });
  const moved=new Map<string,string>();
  const works=await Promise.all(file.works.map(async work=>{
    const local=here.get(work.id);
    if(!local||canonicalJson(local)===canonicalJson(work))return work;
    const plain=await setTreeBankWorkKept(work,false);
    if(canonicalJson(await setTreeBankWorkKept(local,false))===canonicalJson(plain))return work;
    const next=await moveTreeBankWork(work,work.id+'-'+plain.sha256.slice(0,12));
    moved.set(work.id,next.id);
    return next;
  }));
  return {file:{...file,works,details:file.details.map(item=>({...item,id:moved.get(item.id)??item.id}))},
    moved:new Set(moved.values())};
}

// Hashing is deliberately complete before opening the write transaction.
// Never overwrite a local note, or mix records from colliding works.
export async function restore(transaction:Transaction, legacy:ReadLegacy, text:string) {
  const {file,moved}=await besideEdits(transaction,await readBackup(text,legacy));
  const notes=byId(file.details,'book');
  // A local star changes both the wrapper and its hash. Only the two
  // fully verified versions of this exact work count as the same save.
  const alternatives=byId(await Promise.all(file.works.map(work=>setTreeBankWorkKept(work,!work.kept))),'work');
  return transaction<{added:number;skipped:number}>(stores,'readwrite',(tx,set,fail)=>{
    const result={added:0,skipped:0};
    set(result);
    const addresses=new Map<string,string>();
    const rooms=tx.objectStore(ROOMS);
    const current=rooms.getAll();
    current.onsuccess=()=>{
      try {
        const local=orderedGalleries(current.result);
        const byId=new Map(local.map(r=>[r.id,r]));
        const byName=new Map(local.map(r=>[r.name.toLowerCase(),r]));
        let number=local.at(-1)?.number??0;
        for(const gallery of file.galleries) {
          const match=byId.get(gallery.id)??byName.get(gallery.name.toLowerCase());
          if(!match){
            number++;
            if(!Number.isSafeInteger(number))throw new Error('Invalid gallery number.');
            rooms.add({...gallery,number});
          }
          addresses.set(gallery.id,match?.id??gallery.id);
        }
      } catch(error){fail(error);}
    };
    function add(store:string,value:{id:string},other?:string) {
      const table=tx.objectStore(store);
      const clash=other?tx.objectStore(other).getKey(value.id):undefined;
      const find=table.get(value.id);
      find.onsuccess=()=>{
        try {
          const different=find.result&&canonicalJson(find.result)!==canonicalJson(value);
          const sameWork=different&&store==='savedWorks'&&canonicalJson(find.result)===canonicalJson(alternatives.get(value.id));
          // A version brought in earlier may have been edited since. It is already here.
          const arrived=find.result&&store==='savedWorks'&&moved.has(value.id);
          if(clash?.result!==undefined||(different&&!sameWork&&!arrived))
            throw new Error('Address collision. A different record already exists. Nothing was imported.');
          if(find.result) {
            if(other)result.skipped++;
            return;
          }
          table.add(value);
          if(other){
            result.added++;
            const note=notes.get(value.id);
            if(note)tx.objectStore(BOOKS).add({...note,gallery:note.gallery?addresses.get(note.gallery):null});
          }
        }catch(error){fail(error);}
      };
    }
    for(const record of file.records)add('records',record);
    for(const preview of file.previews)add('previews',preview);
    for(const work of file.works)add('savedWorks',work,'treeBank');
    for(const item of file.legacy)add('treeBank',item,'savedWorks');
  });
}
