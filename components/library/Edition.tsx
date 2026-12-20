import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react';
import { loadTreeBankEntry } from '../../services/treeBankStore.ts';
import type { Saved } from './Press';

type Choice = {
  copying?:boolean;
  busy?:boolean;
  children:(current:Saved,original:Saved,index:number|undefined)=>ReactNode;
};

export function Edition({id,initial,...choice}:Choice & {id:string;initial?:Saved}){
  const [saved,load]=useState(initial);
  const [error,fail]=useState('');
  useEffect(()=>{
    if(saved?.entry.id===id)return;
    let current=true;
    loadTreeBankEntry(id).then(value=>{if(current)load(value);},error=>{if(current)fail(error.message);});
    return ()=>{current=false;};
  },[id,saved]);
  if(error)return <p role="alert">{error}</p>;
  if(!saved||saved.entry.id!==id)return <p role="status">Opening the tree…</p>;
  return <Choose saved={saved} {...choice}/>;
}

function Choose({saved,copying,busy,children}:Choice & {saved:Saved}){
  const [index,select]=useState<number|undefined>(saved.entry.activeParseIndex);
  const current=useMemo(()=>{
    if(index===undefined||index===saved.entry.activeParseIndex)return saved;
    const stageCount=saved.bundle.analyses[index].derivationStages?.length??0;
    return {...saved,entry:{...saved.entry,activeParseIndex:index,stageCount}};
  },[saved,index]);
  const count=saved.bundle.analyses.length;
  return <>
    {count>1&&<label className="lib-alternative"><span>Analysis</span>
      <select disabled={busy} value={index??'all'} onChange={e=>select(e.target.value==='all'?undefined:Number(e.target.value))}>
        {saved.bundle.analyses.map((parse,i)=><option key={i} value={i}>
          Parse {i+1}{copying?' of '+count:''}{parse.sentenceCheck?' · Invalid analysis':''}
        </option>)}
        {copying&&<option value="all">All analyses</option>}
      </select>
    </label>}
    <Fragment key={index??'all'}>{children(current,saved,index)}</Fragment>
  </>;
}
