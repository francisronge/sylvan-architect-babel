import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react';
import { loadTreeBankEntry } from '../../services/treeBankStore.ts';
import { bookAnalysis } from '../../services/libraryShelf.ts';
import { finalForestForAnalysis } from '../../replay/finalForest.ts';
import type { Saved } from './Press';

type Choice = {
  start?:number;
  copying?:boolean;
  busy?:boolean;
  description?:string;
  children:(current:Saved,original:Saved,index:number|undefined)=>ReactNode;
};

export function readingSummary({entry,bundle}:Saved){
  const analysis=bundle.analyses[entry.activeParseIndex];
  const stages=analysis.derivationStages;
  if(!stages?.length)return 'Tree rooted at '+finalForestForAnalysis(analysis).map(node=>node.label).join(', ')+'.';
  return stages.length+(stages.length===1?' stage. ':' stages. ')+stages[stages.length-1].statement;
}

export function ParseOptions({saved,total}:{saved:Saved;total?:boolean}){
  return saved.bundle.analyses.map((parse,i)=><option key={i} value={i}>
    {parse.annotation?.name||'Parse '+(i+1)}{total?' of '+saved.bundle.analyses.length:''}{parse.sentenceCheck?' · Invalid analysis':''}
  </option>);
}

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
  return <Choose key={id} saved={saved} {...choice}/>;
}

function Choose({saved,start,copying,busy,description,children}:Choice & {saved:Saved}){
  const [index,select]=useState<number|undefined>(start??saved.entry.activeParseIndex);
  const current=useMemo(()=>bookAnalysis(saved,index),[saved,index]);
  const count=saved.bundle.analyses.length;
  return <>
    {count>1&&<label className="lib-alternative"><span>Analysis</span>
      <select aria-describedby={description} disabled={busy} value={index??'all'} onChange={e=>select(e.target.value==='all'?undefined:Number(e.target.value))}>
        <ParseOptions saved={saved} total={copying}/>
        {copying&&<option value="all">All analyses</option>}
      </select>
    </label>}
    <Fragment key={index??'all'}>{children(current,saved,index)}</Fragment>
  </>;
}
