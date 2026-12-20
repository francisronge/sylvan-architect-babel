import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { loadTreeBankEntry } from '../../services/treeBankStore.ts';
import type { Saved } from './Press';

export function Edition({id,children}:{id:string;children:(saved:Saved)=>ReactNode}){
  const [saved,load]=useState<Saved>();
  const [error,fail]=useState('');
  useEffect(()=>{
    let current=true;
    loadTreeBankEntry(id).then(value=>{if(current)load(value);},error=>{if(current)fail(error.message);});
    return ()=>{current=false;};
  },[id]);
  if(error)return <p role="alert">{error}</p>;
  if(!saved||saved.entry.id!==id)return <p role="status">Opening the tree…</p>;
  return <Choose saved={saved}>{children}</Choose>;
}

function Choose({saved,children}:{saved:Saved;children:(saved:Saved)=>ReactNode}){
  const [index,select]=useState(saved.entry.activeParseIndex);
  const current=useMemo(()=>({...saved,entry:{...saved.entry,activeParseIndex:index}}),[saved,index]);
  return <>
    {saved.bundle.analyses.length>1&&<label className="lib-alternative">Analysis
      <select value={index} onChange={e=>select(Number(e.target.value))}>
        {saved.bundle.analyses.map((parse,i)=><option key={i} value={i}>
          Parse {i+1}{parse.sentenceCheck?' · Invalid analysis':''}
        </option>)}
      </select>
    </label>}
    <div key={index}>{children(current)}</div>
  </>;
}
