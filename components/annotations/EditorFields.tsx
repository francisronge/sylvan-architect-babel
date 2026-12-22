import { useState } from 'react';
import { Check, Eye, EyeOff } from 'lucide-react';
import type { Editable, TreeNote } from '../../services/annotations.ts';
import { nodesOf } from '../../services/annotationEdits.ts';
import type { PlaybackStep } from '../../replay/types.ts';
import { nodeName, nodeWords, relationName } from './Relations';
import type { Picked } from './scene';

export function TextField({label,initial,apply,markDirty,long=false,allowEmpty=false,caption,limit=160}:{
  markDirty:(value:boolean)=>void;
  label:string; initial:string;apply:(v:string)=>void;long?:boolean;allowEmpty?:boolean;caption?:string;limit?:number;
}) {
  const [text,write]=useState(initial);
  const changed=(value:string)=>value.trim()!==initial.trim();
  const canApply=changed(text)&&(allowEmpty||!!text.trim());
  const props={autoFocus:true,value:text,maxLength:limit,dir:'auto','aria-label':label,
    onChange:(e:React.ChangeEvent<HTMLInputElement|HTMLTextAreaElement>)=>{
      write(e.target.value);markDirty(changed(e.target.value));
    }};
  return <form className="ann-writing" onSubmit={e=>{e.preventDefault();if(canApply)apply(text.trim());}}>
    {caption&&<p dir="auto">{caption}</p>}
    {long?<textarea rows={11} {...props} onKeyDown={e=>{
      if((e.metaKey||e.ctrlKey)&&e.key==='Enter'&&!e.nativeEvent.isComposing)e.currentTarget.form?.requestSubmit();
    }}/>:
      <input {...props} placeholder={allowEmpty?'Untitled':label} onFocus={e=>e.currentTarget.select()}/>}
    <footer><button disabled={!canApply} className="ann-primary"><Check size={15}/>Apply</button></footer>
  </form>;
}

export function Browse({reading,stage,visible,steps,pick}:{
  reading:Editable;stage:number;visible:Set<string>;steps:PlaybackStep[];pick:(target:Picked)=>void;
}) {
  const [relations,select]=useState(false);
  const claims=steps.map(s=>s.replayRelationIdentity).filter((claim): claim is {stageIndex:number;relationIndex:number} => !!claim);
  return <>
    <div className="ann-switch">
      <button aria-pressed={!relations} onClick={()=>select(false)}>Nodes</button>
      <button aria-pressed={relations} onClick={()=>select(true)}>Relations</button>
    </div>
    <div className="ann-list" key={String(relations)}>
      {relations ? claims.map(({stageIndex:i,relationIndex:j})=>{
        const claim=reading.derivationStages[i].relations[j];
        return claim&&<button key={i+':'+j} onClick={()=>pick({kind:'relation',stage:i,index:j})}>
          {relationName(claim)}<small>Stage {i+1}</small>
        </button>;
      }) : nodesOf(reading.derivationStages[stage]).filter(n=>visible.has(n.id!)).map(n=>
        <div key={n.id}>
          <button aria-label={nodeName(n)} onClick={()=>pick({kind:'node',id:n.id!,word:false,stage})}>
            <strong>{n.label}</strong>{!n.word&&<span>{nodeWords(n)}</span>}
          </button>
          {n.word&&<button onClick={()=>pick({kind:'node',id:n.id!,word:true,stage})}>{n.word}</button>}
        </div>)}
      {relations&&!claims.length&&<p>No relations yet in this frame.</p>}
    </div>
  </>;
}

export function WriteNote({note,save,remove,markDirty}:{
  note:TreeNote;save:(note:TreeNote)=>void;remove?:()=>void;markDirty:(value:boolean)=>void;
}) {
  const [text,write]=useState(note.text);
  const [single,only]=useState(!!note.single);
  const changed=(value:string,frameOnly:boolean)=>value.trim()!==note.text.trim()||frameOnly!==!!note.single;
  const canSave=!!text.trim()&&changed(text,single);
  return <form className="ann-writing" onSubmit={e=>{
    e.preventDefault();
    const {single:_single,...rest}=note;
    if(canSave)save({...rest,text:text.trim(),...(single?{single:true}:{})});
  }}>
    <textarea autoFocus aria-label="Note text" rows={1} maxLength={2000} dir="auto" placeholder="Write a note…" value={text}
      onChange={e=>{write(e.target.value);markDirty(changed(e.target.value,single));}} onKeyDown={e=>{
        if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();e.currentTarget.form?.requestSubmit();}
      }}/>
    <footer>
      <label className="ann-check"><input type="checkbox" checked={single}
        onChange={e=>{only(e.target.checked);markDirty(changed(text,e.target.checked));}}/>This frame only</label>
      {remove&&<button type="button" className="ann-delete" aria-label="Delete note" onClick={remove}>Delete</button>}
      <button className="ann-primary" disabled={!canSave}>{remove?'Apply':'Add note'}</button>
    </footer>
  </form>;
}
export function NoteList({reading,change}:{reading: Editable;change:(notes:TreeNote[],hidden:boolean)=>void}) {
  const {notes,hideNotes}=reading.annotation;
  const count=hideNotes?0:notes.filter(n=>!n.hidden).length;
  return <>
    <div className="ann-list">{notes.map((n,i)=>{
      const hide=hideNotes||n.hidden;
      return <button key={n.id} aria-pressed={!hide} aria-label={(hide?'Show note ':'Hide note ')+(i+1)}
        onClick={()=>change(notes.map(other=>other.id===n.id?{...other,hidden:!hide}:hideNotes?{...other,hidden:true}:other),false)}>
        {hide?<EyeOff size={16}/>:<Eye size={16}/>}<span>{hide?'Note '+(i+1):n.text}</span>
      </button>;
    })}</div>
    <footer>{!!count&&<button onClick={()=>change(notes,true)}>Hide all</button>}
      {hideNotes&&notes.some(n=>n.hidden)&&notes.some(n=>!n.hidden)&&<button onClick={()=>change(notes,false)}>Restore visible</button>}
      {count!==notes.length&&<button onClick={()=>change(notes.map(n=>({...n,hidden:false})),false)}>Show all</button>}
    </footer>
  </>;
}
