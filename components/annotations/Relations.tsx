import { useState } from 'react';
import { ArrowLeftRight, Check, ChevronDown, Minus, Plus, Search } from 'lucide-react';
import type { DerivationStageRelation, SyntaxNode } from '../../types.ts';
import { nodesOf } from '../../services/annotationEdits.ts';
import type { Editable } from '../../services/annotations.ts';
import { RelationIllustration } from './RelationIllustration';
import { composeRelation, recipes, values, type Recipe, type Row } from '../../services/annotationRelations.ts';
export { relationName, type Recipe } from '../../services/annotationRelations.ts';

export function Gallery({target,choose}:{target:string;choose:(recipe:Recipe)=>void}) {
  const [query,search]=useState('');
  const list=recipes.filter(r=>[r.title,r.relation,r.symbol,r.extra].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  return <>
    <label className="ann-search">
      <Search size={15}/><input type="search" aria-label="Find a relation" placeholder="Search" value={query} onChange={event=>search(event.target.value)}/>
      <span title={target} dir="auto">{target}</span>
    </label>
    <div className="ann-tiles">{list.map(r=><button type="button" key={r.relation} onClick={()=>choose(r)}>
      <RelationIllustration relation={r.relation}/><span>{r.title}</span>
    </button>)}</div>
    {!list.length&&<p>No matching relation.</p>}
  </>;
}

function Values({initial,submit,children,changed,canRemove=true,features=false,agree=false}:{
  changed:()=>void;
  initial:Row[]; submit:(rows:Row[])=>void; children:React.ReactNode; canRemove?:boolean; features?:boolean; agree?:boolean;
}) {
  const [rows,setRows]=useState(initial);
  const [error,warn]=useState('');
  function write(next:Row[]){
    setRows(next);
    changed();
    warn('');
  }
  function update(i:number,field:keyof Row,value:string){
    write(rows.map((row,j)=>i===j?{...row,[field]:value}:row));
  }
  return <form className="ann-values" onSubmit={event=>{
    event.preventDefault();
    const clean=rows.map(({key,value})=>({key:key.trim(),value:value.trim()}));
    if (features && !clean.length) {warn('Add at least one feature.');return;}
    if (clean.some(row=>!row.key || !row.value)) {warn('Fill in both sides of each row.');return;}
    try {submit(clean);} catch(e){warn(e instanceof Error?e.message:'Check these values.');}
  }}>
    {rows.length>0&&<div className="ann-rows">
      {rows.map(({key,value},i)=><div className="ann-row" key={i}>
        <input aria-label={'Feature '+(i+1)} autoFocus={!i && !key} placeholder="Feature" maxLength={70} value={key} onChange={e=>update(i,'key',e.currentTarget.value)}/>
        <span aria-hidden="true">:</span>
        <input aria-label={'Value '+(i+1)} autoFocus={!i && !!key} placeholder="Value" maxLength={160} value={value} onChange={e=>update(i,'value',e.currentTarget.value)}/>
        {canRemove&&<button type="button" className="ann-icon" aria-label={'Remove row '+(i+1)} onClick={()=>write(rows.filter((_,j)=>i!==j))}><Minus size={16}/></button>}
      </div>)}
    </div>}
    {agree&&<div className="ann-suggest">{[['person','uφ','3sg'],['number','uNum','singular'],['gender','uGen','feminine']].map(([key,probe,goal])=>
      <button type="button" key={key} onClick={()=>write([{key:'probe',value:probe},{key:'goal',value:goal},...rows.slice(2)])}>
        {key}
      </button>)}</div>}
    {canRemove&&<button type="button" className="ann-add" onClick={()=>write([...rows,{key:'',value:''}])}><Plus size={14}/>Add row</button>}
    {error&&<p role="alert">{error}</p>}
    {children}
  </form>;
}
export function nodeWords(n:SyntaxNode):string {
  return n.word||n.children?.filter(c=>!c.silent).map(nodeWords).filter(Boolean).join(' ')||'';
}

export function nodeName(node:SyntaxNode):string {
  // A word can be a node of its own, labelled with itself.
  return [...new Set([node.label,nodeWords(node)].filter(Boolean))].join(' · ');
}

export function Compose({reading,stage,recipe,ids,select,submit,visible,changed}:{
  reading:Editable; stage:number; recipe:Recipe; ids:string[]; select:(ids:string[])=>void;
  submit:(claim:DerivationStageRelation)=>void; visible:Set<string>; changed:()=>void;
}) {
  const available=nodesOf(reading.derivationStages[stage]).filter(n=>n.id && visible.has(n.id));
  const next=recipe.roles[ids.length];
  const [swap,flip]=useState(false);
  const ordered=swap?[...ids].reverse():ids;
  return <>
    <div className="ann-roles">
      {ordered.map((id,i)=>{
        const label=nodeName(available.find(n=>n.id===id)??{id,label:id});
        const role=recipe.roles[i];
        return <label key={role} title={label}>
          <small>{role} <ChevronDown size={12}/></small>
          <span dir="auto">{label}</span>
          <select aria-label={'Change '+role} value={id} onChange={event=>{
            select(ids.map(current=>current===id?event.target.value:current));
            changed();
          }}>
            {available.filter(n=>n.id===id||!ids.includes(n.id!)).map(n=>
              <option key={n.id} value={n.id}>{nodeName(n)}</option>)}
          </select>
        </label>;
      })}
      {!next&&ids.length===2&&<button type="button" onClick={()=>{flip(!swap);changed();}} title="Swap roles" aria-label="Swap roles" className="ann-icon"><ArrowLeftRight size={16}/></button>}
    </div>
    {next ? <label className="ann-choose">Select the {next} on the tree
      <span>
        <select value="" aria-label={'Choose '+next} onChange={e=>{if(e.target.value)select([...ids,e.target.value]);}}>
          <option value="">Or choose from the list</option>
          {available.filter(n=>!ids.includes(n.id!)).map(n=><option key={n.id} value={n.id}>{nodeName(n)}</option>)}
        </select>
        <ChevronDown size={16}/>
      </span>
    </label> :
      <Values changed={changed} initial={(recipe.fields??[]).map(key=>({key,value:recipe.initial?.[key]??''}))} canRemove={!!recipe.fields && recipe.symbol!=='theta'}
        features={recipe.symbol==='rows'||recipe.symbol==='theta'} agree={recipe.relation==='Agree'} submit={rows=>submit(composeRelation(recipe,ordered,rows))}>
        <footer><button className="ann-primary"><Check size={15}/>Add relation</button></footer>
      </Values>}
  </>;
}

export function EditRelation({claim,save,remove,source,changed,hidden,hide}:{
  hidden:boolean;hide:()=>void;
  claim:DerivationStageRelation;save:(next:DerivationStageRelation)=>void;remove:()=>void;source:()=>void;changed:()=>void;
}) {
  const rows=Object.entries(claim.values??{}).flatMap(([key,val])=>[val].flat().map(value=>({key,value})));
  return <Values changed={changed} initial={rows} features={claim.relation==='FeatureBundle'} submit={updated=>{
    const {values:_before,...rest}=claim;
    save({...rest,...(updated.length?{values:values(updated)}:{})});
  }}>
    <div className="ann-actions">
      <button type="button" className="ann-action" onClick={hide}>{hidden?'Show relation':'Hide relation'}</button>
      <button type="button" className="ann-action" onClick={source}>Edit source</button>
    </div>
    <footer><button className="ann-delete" type="button" onClick={remove}>Remove relation</button>
      <button className="ann-primary"><Check size={15}/>Apply</button></footer>
  </Values>;
}
