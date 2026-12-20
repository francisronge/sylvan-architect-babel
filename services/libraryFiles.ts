import { canonicalJson, copyJsonData, requireExactFields, requireNonemptyString } from '../derivationalDatabase/jsonData.js';
import { assertBundleDisplayable } from './analysisDisplay.ts';
import { loadTreeBankBundleSnapshot } from './treeBankSnapshot.js';
import {
  prepareTreeBankSave, restoreTreeBankBundle, setTreeBankWorkKept, validateTreeBankPreview, validateTreeBankWork,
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
    const entry=legacy(item);
    const bundle=loadTreeBankBundleSnapshot(item.bundle) as ParseBundle;
    assertBundleDisplayable(bundle,entry.sentence);
  }
  for(const raw of works.values()){
    const work=await validateTreeBankWork(raw);
    const ids=new Set([...work.analysisIds,work.contextId]);
    const sources=Array.from(ids,id=>{
      const record=records.get(id);
      if(!record)throw new Error('Missing syntax record.');
      used.add(id);
      return record;
    });
    const bundle=await restoreTreeBankBundle(work,sources);
    assertBundleDisplayable(bundle,work.sentence);
    if(work.previewId&&!pictures.has(work.previewId)) {
      await validateTreeBankPreview(previews.get(work.previewId));
      pictures.add(work.previewId);
    }
  }
  if(used.size!==records.size||pictures.size!==previews.size)throw new Error('Unreferenced content in this file.');
}

// The catalogue and the chosen content are read in the same transaction.
// A single-book download never includes another book's records or notes.
export async function backup(transaction:Transaction, legacy:ReadLegacy, scope?:Scope) {
  const contents=await transaction<Contents>(stores,'readonly',(tx,set,fail)=>{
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
  await verify(contents,legacy);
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

// Hashing is deliberately complete before opening the write transaction.
// Never overwrite a local note, or mix records from colliding works.
export async function restore(transaction:Transaction, legacy:ReadLegacy, text:string) {
  const file=await readBackup(text,legacy);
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
          if(clash?.result!==undefined||(different&&!sameWork))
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
