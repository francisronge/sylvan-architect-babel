import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import type { Editable, RelationAddress, TreeNote } from '../../services/annotations.ts';
import { nodeAt, nodesOf } from '../../services/annotationEdits.ts';
import { endsOf, relationName } from '../../services/annotationRelations.ts';
import type { PlaybackStep } from '../../replay/types.ts';
import { markEnds } from './Pop';
import { nodeName, unspoken } from './names';
import type { Picked } from './scene';

const Shut=({off,name,act}:{off:boolean;name:string;act:()=>void})=>
  <button type="button" className="ann-eye" aria-label={(off?'Show ':'Hide ')+name} title={off?'Show':'Hide'} onClick={act}>
    {off?<EyeOff size={13}/>:<Eye size={13}/>}</button>;

/** An analysis often says in brackets which Agree or theta role it means, so that part has to be read too. */
function Named({name}:{name:string}) {
  const [,main,detail]=/^(.+?)\s*\((.+)\)$/.exec(name)??[null,name];
  return <span>{main}{detail&&<> <small>{detail}</small></>}</span>;
}

function Part({name,all,children}:{name:string;all?:ReactNode;children:ReactNode}) {
  return <section aria-label={name}><h3>{name}{all}</h3><ul>{children}</ul></section>;
}

/** What is on the tree, by name. Pointing at a line lights it on the tree;
 * a search also finds nodes. */
export function Index({reading,stage,visible,steps,editing,look,pick,open,hide,change}:{
  reading:Editable;stage:number;visible:Set<string>;steps:PlaybackStep[];editing:boolean;
  look:(target?:Picked)=>void;pick:(target:Picked)=>void;open:(note:TreeNote)=>void;
  hide:(relations:RelationAddress[],hidden:boolean)=>void;change:(notes:TreeNote[],hidden:boolean)=>void;
}) {
  const [query,search]=useState('');
  const list=useRef<HTMLDivElement>(null);
  // Its height is settled by where it hangs, which comes after it is written.
  useLayoutEffect(()=>{
    const size=new ResizeObserver(()=>markEnds(list.current));
    size.observe(list.current!);
    markEnds(list.current);
    return ()=>size.disconnect();
  });
  const wanted=query.trim().toLowerCase();
  const {hiddenRelations=[],notes,hideNotes}=reading.annotation;
  const isHidden=(r:RelationAddress)=>hiddenRelations.some(h=>h.stage===r.stage&&h.relation===r.relation);
  // A hidden relation has no step of its own to list it by.
  const claims=[...steps.flatMap(({replayRelationIdentity:r})=>r?[{stage:r.stageIndex,relation:r.relationIndex}]:[]).filter(r=>!isHidden(r)),
    ...hiddenRelations.filter(r=>r.stage<=stage)].sort((a,b)=>a.stage-b.stage||a.relation-b.relation).map(address=>{
    const claim=reading.derivationStages[address.stage].relations[address.relation];
    const ends=endsOf(claim).flatMap(id=>nodeAt(reading,address.stage,id)??nodeAt(reading,stage,id)??[]).slice(0,2);
    return {address,name:relationName(claim),ends:ends.map(n=>n.label).join(' · '),said:ends.map(nodeName).join(' ')};
  });
  const shown=claims.filter(c=>!isHidden(c.address));
  const relations=claims.filter(c=>(c.name+' '+c.said).toLowerCase().includes(wanted));
  const written=notes.map((note,i)=>({note,i,off:!!(hideNotes||note.hidden)})).filter(({note})=>note.text.toLowerCase().includes(wanted));
  const nodes=wanted?nodesOf(reading.derivationStages[stage]).filter(n=>n.id&&visible.has(n.id)&&nodeName(n).toLowerCase().includes(wanted)):[];
  const some=written.some(n=>!n.off);
  return <>
    <input type="search" aria-label="Find on the tree" placeholder="Find" value={query} autoComplete="off" spellCheck={false}
      onChange={event=>{look(undefined);search(event.target.value);}}/>
    <div ref={list} className="ann-list" onScroll={event=>markEnds(event.currentTarget)} onPointerLeave={()=>look(undefined)}>
      {!!nodes.length&&<Part name="Nodes">{nodes.map(node=>{
        const target:Picked={kind:'node',id:node.id!,word:false,stage};
        return <li key={node.id}><button type="button" data-row onPointerEnter={()=>look(target)} onFocus={()=>look(target)} onClick={()=>pick(target)}>
          <b>{node.label}</b><i dir="auto" data-silent={unspoken(node)||undefined}>{nodeName(node).split(' · ').slice(1).join(' ')}</i></button></li>;
      })}</Part>}
      {!!written.length&&<Part name="Notes" all={!wanted&&notes.length>1&&<Shut off={!some} name="all notes"
        act={()=>change(some?notes:notes.map(n=>({...n,hidden:false})),some)}/>}>{written.map(({note,i,off})=><li key={note.id} data-hidden={off||undefined}>
        <button type="button" data-row dir="auto" onClick={()=>open(note)}><span>{note.text}</span></button>
        <Shut off={off} name={'note '+(i+1)}
          act={()=>change(notes.map(other=>other.id===note.id?{...other,hidden:!off}:hideNotes?{...other,hidden:true}:other),false)}/></li>)}</Part>}
      {!!relations.length&&<Part name="Relations" all={editing&&!wanted&&<Shut off={!shown.length} name="all relations"
        act={()=>hide((shown.length?shown:claims).map(c=>c.address),!!shown.length)}/>}>{relations.map(({address,name,ends},i)=>{
        const off=isHidden(address),target:Picked={kind:'relation',stage:address.stage,index:address.relation};
        const first=relations[i-1]?.address.stage!==address.stage;
        return <li key={address.stage+':'+address.relation} data-hidden={off||undefined}>
          <em aria-label={first?'Stage '+(address.stage+1):undefined}>{first&&address.stage+1}</em>
          <button type="button" data-row title={name} onPointerEnter={()=>look(off?undefined:target)} onFocus={()=>look(off?undefined:target)}
            onClick={()=>pick(target)}><Named name={name}/><i>{ends}</i></button>
          {editing&&<Shut off={off} name={name+', stage '+(address.stage+1)} act={()=>hide([address],!off)}/>}</li>;
      })}</Part>}
      {!nodes.length&&!relations.length&&!written.length&&<p>{wanted?'Nothing by that name':'Nothing here yet'}</p>}
    </div>
  </>;
}
