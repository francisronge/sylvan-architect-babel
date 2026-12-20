import { useEffect, useMemo, useState } from 'react';
import { ALL, FALLEN, workOf, type Book } from '../../services/libraryShelf.ts';
import type { Term } from '../../services/libraryVocabulary.ts';
import { analysisKeys, loadTreeBankBatch, readSyntax, rememberSyntax } from '../../services/treeBankStore.ts';
import { syntaxTerms, matchBook, searchQuery, searchWords } from './search.ts';

type Terms=ReturnType<typeof searchWords>;
const vocabulary=new WeakMap<ReturnType<typeof workOf>,Terms>();

type Search={books:Book[];terms:string[];pool:Book[];unread:Book[]};
type Results={search:Search;pool:Book[];failed:number;pending:boolean};

// Finish only the in-flight batch of a superseded query. This also
// bounds concurrent reads across rapid typing and catalogue remounts.
let scans=Promise.resolve();

export function useBookSearch(list:Book[],room:string,query:string){
  const books=useMemo(()=>room===ALL||room===FALLEN?list:list.filter(b=>b.gallery===room),[list,room]);
  const [result,setResult]=useState<Results>();
  // Resolve warm matches on the first paint so the reader returns directly
  // to the bookmarked spread. Open only what the listing cannot answer.
  const search=useMemo(()=>{
    const terms=searchQuery(query);
    const unread:Book[]=[];
    const pool=!terms.length?books:books.filter(book=>{
      const words=vocabulary.get(workOf(book));
      if(matchBook(book,terms,words)!==undefined)return true;
      if(!words)unread.push(book);
      return false;
    });
    return {books,terms,pool,unread};
  },[books,query]);
  useEffect(()=>{
    if(!search.unread.length)return;
    let live=true;
    async function scan(){
      if(!live)return;
      const found=new Set(search.pool);
      let failed=0;
      const publish=(pending:boolean)=>setResult({search,pool:search.books.filter(book=>found.has(book)),failed,pending});
      const needed=search.unread.filter(book=>!vocabulary.has(workOf(book)));
      const raw=await readSyntax(needed.flatMap(book=>analysisKeys(workOf(book))));
      if(!live)return;
      const cached=new Map<string,Terms>();
      for(const [id,terms] of raw)cached.set(id,searchWords(terms));
      const missing:Book[]=[];
      for(const book of search.unread){
        const work=workOf(book), ids=analysisKeys(work);
        if(ids.length&&ids.every(id=>cached.has(id)))vocabulary.set(work,ids.flatMap(id=>cached.get(id)!));
        const words=vocabulary.get(work);
        if(!words)missing.push(book);
        else if(matchBook(book,search.terms,words)!==undefined)found.add(book);
      }
      if(found.size>search.pool.length&&missing.length)publish(true);
      const fresh=new Map<string,Term[]>();
      for(let i=0;live&&i<missing.length;i+=4){
        const group=missing.slice(i,i+4);
        const rows=await loadTreeBankBatch(group.map(book=>book.id)).catch(()=>[]);
        group.forEach((book,j)=>{
          const row=rows[j],work=workOf(book);
          // A restore in another tab can replace a book while searching.
          if(row?.status!=='fulfilled'||row.value.entry.workHash!==work.workHash){failed++;return;}
          const ids=analysisKeys(work);
          try{
            const words=syntaxTerms(row.value.bundle,(k,terms)=>{if(ids[k])fresh.set(ids[k],terms);});
            vocabulary.set(work,words);
            if(matchBook(book,search.terms,words)!==undefined)found.add(book);
          }catch{failed++;}
        });
        if(live&&i+4<missing.length&&(i+4)%24===0)publish(true);
      }
      if(live)publish(false);
      await rememberSyntax(fresh);
    }
    scans=scans.then(scan,scan);
    return ()=>{live=false;};
  },[search]);
  const current=result?.search===search?result:null;
  return {pool:current?.pool??search.pool,term:search.terms.length>0,pending:current?.pending??search.unread.length>0,
    failed:current?.failed??0,reason:(book:Book)=>matchBook(book,search.terms,vocabulary.get(workOf(book)))};
}
