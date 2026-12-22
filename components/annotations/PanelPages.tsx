import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, Eye, EyeOff, Search, X } from 'lucide-react';
import type { SyntaxNode } from '../../types.ts';
import type { Editable, RelationAddress, TreeNote } from '../../services/annotations.ts';
import { recipeGroups, recipes, relationName, type Recipe } from '../../services/annotationRelations.ts';
import type { PlaybackStep } from '../../replay/types.ts';
import { nodeName } from './names';
import { RelationPlate } from './RelationPlate';
import type { Picked } from './scene';

// Anything that needs room opens in the panel under the tree, in Replay's own
// type, so the tree above stays whole and in view.
export function Page({title,context,tools,close,children}:{
  title:string;context?:ReactNode;tools?:ReactNode;close:()=>void;children:ReactNode;
}) {
  return <section className="ann-page" aria-label={title}>
    <header>
      <h2>{title}{context&&<span dir="auto">{context}</span>}</h2>
      {tools}
      <button type="button" className="ann-icon" title="Close" aria-label="Close" onMouseDown={event=>event.preventDefault()} onClick={close}><X size={17}/></button>
    </header>
    {children}
  </section>;
}

export function Catalogue({target,choose,close}:{target:string;choose:(recipe:Recipe)=>void;close:()=>void}) {
  const [query,search]=useState('');
  const shelf=useRef<HTMLDivElement>(null);
  const wanted=query.trim().toLowerCase();
  const found=recipes.filter(r=>[r.title,r.relation,r.extra].join(' ').toLowerCase().includes(wanted));
  useEffect(()=>{
    // A plain wheel turns along the shelf.
    const el=shelf.current;
    if(!el)return;
    const turn=(event:WheelEvent)=>{
      if(Math.abs(event.deltaY)<=Math.abs(event.deltaX)||el.scrollWidth<=el.clientWidth)return;
      event.preventDefault();
      el.scrollLeft+=event.deltaMode===1?event.deltaY*24:event.deltaY;
    };
    el.addEventListener('wheel',turn,{passive:false});
    return ()=>el.removeEventListener('wheel',turn);
  },[]);
  return <Page title="Add a relation" context={target} close={close} tools={<label className="ann-find">
    <Search size={14}/><input type="search" aria-label="Find a relation" placeholder="Find" value={query} onChange={event=>search(event.target.value)}/>
  </label>}>
    <div className="ann-shelf" ref={shelf}>
      {recipeGroups.map(group=>{
        const list=found.filter(r=>r.group===group);
        return !!list.length&&<section key={group} aria-label={group}>
          <h3>{group}</h3>
          <div>{list.map(r=><button type="button" key={r.relation} onClick={()=>choose(r)}>
            <RelationPlate relation={r.relation}/><span>{r.title}</span>
          </button>)}</div>
        </section>;
      })}
      {!found.length&&<p>No relation by that name.</p>}
    </div>
  </Page>;
}

/** The relation as Replay will record it, filled in by tapping the tree. */
export function Participants({recipe,ids,flipped,flip,select,available,close}:{
  recipe:Recipe;ids:string[];flipped:boolean;flip:()=>void;select:(ids:string[])=>void;available:SyntaxNode[];close:()=>void;
}) {
  const nodes=new Map(available.map(node=>[node.id!,node]));
  const pair=recipe.roles.length===2;
  // The first tap can be either end of a pair.
  const at=(role:number)=>pair&&flipped?1-role:role;
  return <Page title={recipe.title} close={close}>
    <div className="ann-relation">
      <RelationPlate relation={recipe.relation}/>
      <div className="ann-roles">
        {recipe.roles.map((role,i)=>{
          const id=ids[at(i)],next=at(i)===ids.length;
          return <label key={role} data-next={next||undefined}>
            <span>{role}</span>
            <span dir="auto">{id?nodeName(nodes.get(id)??{id,label:id}):next?<>Tap it on the tree<ChevronDown size={14}/></>:''}
              {(id||next)&&<select aria-label={(id?'Change ':'Choose ')+role} value={id??''} onChange={event=>{
                if(event.target.value)select(id?ids.map(other=>other===id?event.target.value:other):[...ids,event.target.value]);
              }}>
                {!id&&<option value=""/>}
                {available.filter(n=>n.id===id||!ids.includes(n.id!)).map(n=><option key={n.id} value={n.id}>{nodeName(n)}</option>)}
              </select>}
            </span>
          </label>;
        })}
        {pair&&<button type="button" className="ann-icon" title="Swap" aria-label="Swap roles" onClick={flip}>
          <svg width="17" height="17" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M5.5 15V3.5M2.5 6.5l3-3 3 3M12.5 3v11.5M9.5 11.5l3 3 3-3"/>
          </svg></button>}
      </div>
    </div>
  </Page>;
}

function Bracketing({node,visible,silent=false,pick}:{node:SyntaxNode;visible:Set<string>;silent?:boolean;pick:(id:string,word:boolean)=>void}) {
  // A silent phrase is silent all the way down.
  silent||=!!node.silent;
  const inside=node.children?.map((child,i)=><Fragment key={child.id??i}>{' '}<Bracketing node={child} visible={visible} silent={silent} pick={pick}/></Fragment>);
  if(!node.id||!visible.has(node.id))return <>{inside}</>;
  const word=node.word&&<button type="button" className="ann-word" data-silent={silent||undefined} onClick={()=>pick(node.id!,true)}>{node.word}</button>;
  if(node.word&&node.label===node.word)return word;
  return <span className="ann-bracket">[<button type="button" aria-label={nodeName(node)} onClick={()=>pick(node.id!,false)}>{node.label}</button>
    {word}{inside}]</span>;
}

export function Contents({reading,stage,visible,steps,pick,hide,close}:{
  hide:(relations:RelationAddress[],hidden:boolean)=>void;close:()=>void;
  reading:Editable;stage:number;visible:Set<string>;steps:PlaybackStep[];pick:(target:Picked)=>void;
}) {
  const {hiddenRelations=[]}=reading.annotation;
  const isHidden=(r:RelationAddress)=>hiddenRelations.some(h=>h.stage===r.stage&&h.relation===r.relation);
  // A hidden relation has no step of its own to list it by.
  const claims=[...steps.flatMap(({replayRelationIdentity:r})=>r?[{stage:r.stageIndex,relation:r.relationIndex}]:[]).filter(r=>!isHidden(r)),
    ...hiddenRelations.filter(r=>r.stage<=stage)].sort((a,b)=>a.stage-b.stage||a.relation-b.relation);
  const shown=claims.filter(r=>!isHidden(r));
  return <Page title="Nodes and relations" close={close} tools={claims.length>1&&<>
    {!!shown.length&&<button type="button" onClick={()=>hide(shown,true)}>Hide all</button>}
    {shown.length<claims.length&&<button type="button" onClick={()=>hide(claims,false)}>Show all</button>}
  </>}>
    <div className="ann-contents">
      <p className="ann-brackets">{reading.derivationStages[stage].workspaceForest.map((node,i)=>
        <Bracketing key={node.id??i} node={node} visible={visible} pick={(id,word)=>pick({kind:'node',id,word,stage})}/>)}</p>
      {!!claims.length&&<dl className="ann-gloss">{[...new Set(claims.map(r=>r.stage))].map(i=><div key={i}>
        <dt>stage {i+1}</dt>
        <dd>{claims.filter(r=>r.stage===i).map(address=>{
          const off=isHidden(address),name=relationName(reading.derivationStages[i].relations[address.relation]);
          return <span key={address.relation} data-hidden={off||undefined}>
            <button type="button" onClick={()=>pick({kind:'relation',stage:i,index:address.relation})}>{name}</button>
            <button type="button" className="ann-eye" title={off?'Show':'Hide'} aria-label={(off?'Show ':'Hide ')+name+', stage '+(i+1)}
              onClick={()=>hide([address],!off)}>{off?<EyeOff size={14}/>:<Eye size={14}/>}</button>
          </span>;
        })}</dd>
      </div>)}</dl>}
    </div>
  </Page>;
}

export function Notes({reading,change,open,close}:{
  reading:Editable;change:(notes:TreeNote[],hidden:boolean)=>void;open:(note:TreeNote)=>void;close:()=>void;
}) {
  const {notes,hideNotes}=reading.annotation;
  const count=hideNotes?0:notes.filter(n=>!n.hidden).length;
  return <Page title="Notes" close={close} tools={<>
    {!!count&&<button type="button" onClick={()=>change(notes,true)}>Hide all</button>}
    {count!==notes.length&&<button type="button" onClick={()=>change(notes.map(n=>({...n,hidden:false})),false)}>Show all</button>}
  </>}>
    <ol className="ann-notes">{notes.map((n,i)=>{
      const off=hideNotes||n.hidden;
      return <li key={n.id} data-hidden={off||undefined}>
        <button type="button" dir="auto" onClick={()=>open(n)}>{n.text}</button>
        <button type="button" className="ann-eye" title={off?'Show':'Hide'} aria-label={(off?'Show note ':'Hide note ')+(i+1)}
          onClick={()=>change(notes.map(other=>other.id===n.id?{...other,hidden:!off}:hideNotes?{...other,hidden:true}:other),false)}>
          {off?<EyeOff size={15}/>:<Eye size={15}/>}</button>
      </li>;
    })}</ol>
  </Page>;
}

/** A line of the panel that is written where it is read. */
export function InPlace({label,text,save,start=false,limit,placeholder,className}:{
  label:string;text:string;save:(text:string)=>void;start?:boolean;limit:number;placeholder?:string;className?:string;
}) {
  const field=useRef<HTMLSpanElement>(null);
  useLayoutEffect(()=>{
    const el=field.current!;
    el.textContent=text;
    if(!start)return;
    el.focus({preventScroll:true});
    getSelection()?.selectAllChildren(el);
    getSelection()?.collapseToEnd();
  },[text,start]);
  return <span ref={field} contentEditable="plaintext-only" suppressContentEditableWarning role="textbox" aria-label={label} tabIndex={0}
    aria-multiline={limit>200} dir="auto" spellCheck={false} data-placeholder={placeholder} className={'ann-in-place '+(className??'')}
    onBeforeInput={event=>{
      const {data}=event as unknown as InputEvent;
      if(data&&field.current!.textContent!.length+data.length>limit)event.preventDefault();
    }}
    onBlur={event=>{
      const next=event.currentTarget.textContent!.trim().slice(0,limit);
      if(next===text.trim()||!next&&!placeholder)event.currentTarget.textContent=text;
      else save(next);
    }}
    onKeyDown={event=>{
      if(event.nativeEvent.isComposing)return;
      if(event.key==='Escape'){event.preventDefault();event.stopPropagation();event.currentTarget.textContent=text;event.currentTarget.blur();}
      else if(event.key==='Enter'&&(limit<=200||event.metaKey||event.ctrlKey)){event.preventDefault();event.currentTarget.blur();}
      // Arrow keys move through the words here, not through Replay.
      else if(event.key.startsWith('Arrow'))event.stopPropagation();
    }}/>;
}

