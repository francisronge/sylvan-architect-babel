import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, X } from 'lucide-react';
import { editSource } from '../../services/annotationEdits.ts';
import { message, scene, stageEnd, type Picked, type Scene } from './scene';
import { flaw, layout, placeAt, places, restore, type Place } from './json.ts';
import { SourceText } from './SourceText';

/** A stage's own JSON beside the tree it draws. Whatever the caret is on is lit
 * on the tree, and choosing something on the tree goes to where it is written. */
export function Source({base,initial,preview,apply,pick,look,markDirty,close}:{
  base:Scene;initial:number;preview:(scene:Scene)=>void;apply:(scene:Scene)=>void;
  pick:React.RefObject<((target:Picked)=>void)|null>;look:(target?:Picked)=>void;markDirty:(value:boolean)=>void;close:()=>void;
}) {
  const [stage,select]=useState(initial);
  const source=base.reading.derivationStages[stage];
  const [buffer,write]=useState(()=>layout(source));
  const [status,describe]=useState('');
  const [fault,point]=useState<number>();
  const [candidate,ready]=useState<Scene>();
  /** Where to go once the changes here are given up. */
  const [next,ask]=useState<{stage:number;target?:Picked}>();
  const [here,stand]=useState<Place>();
  const input=useRef<HTMLTextAreaElement>(null);
  const dirty=layout(source)!==buffer;
  function show(to:number) {
    ask(undefined);select(to);write(layout(base.reading.derivationStages[to]));
    ready(undefined);describe('');stand(undefined);look(undefined);
  }
  useEffect(()=>{
    markDirty(dirty);
    if (!dirty) {
      preview({...base,start:stageEnd(base,stage)});
      return;
    }
    const timer=window.setTimeout(()=>{
      try {
        const view=scene(editSource(base.reading,stage,restore(JSON.parse(buffer))),base.start);
        view.start=stageEnd(view,stage);
        preview(view);ready(view);describe('');
      } catch(error) {
        ready(undefined);
        point(undefined);
        if(!(error instanceof SyntaxError))return describe(message(error));
        const found=flaw(buffer),line=found&&buffer.slice(0,found.at).split('\n').length;
        point(line);
        describe(found?'Line '+line+': '+found.says+'.':'Check the JSON.');
      }
    },180);
    return ()=>window.clearTimeout(timer);
  },[base,stage,source,buffer,dirty,preview,markDirty]);
  function stop(place?:Place) {
    stand(place);
    look(place&&(place.node!==undefined?{kind:'node',id:place.node,word:false,stage}:{kind:'relation',stage,index:place.relation!}));
  }
  /** Goes to where something is written: in its own stage, for a relation the one that made it. */
  function visit(target:Picked,text:string) {
    const place=places(text).find(p=>target.kind==='node'?p.node===target.id:p.relation===target.index);
    if(!place)return;
    stand(place);look(target);
    requestAnimationFrame(()=>{
      const el=input.current;
      if(!el)return;
      const {start}=place,before=text.slice(0,start).split('\n'),style=getComputedStyle(el);
      el.setSelectionRange(start,start);
      // Deep in the tree the indentation is wider than a phone, so the line starts at its first word.
      const letter=(el.scrollWidth-2*parseFloat(style.paddingLeft))/Math.max(1,...text.split('\n').map(l=>l.length));
      const indent=before.at(-1)!.length*letter;
      el.scrollTo({left:indent>el.clientWidth*.2?indent-letter:0,top:(before.length-1)*parseFloat(style.lineHeight)-el.clientHeight*.3});
    });
  }
  function leave({stage:to,target}:{stage:number;target?:Picked}) {
    show(to);
    if(target)visit(target,layout(base.reading.derivationStages[to]));
  }
  useEffect(()=>{
    pick.current=target=>{
      if(target.stage===stage)visit(target,buffer);
      else if(dirty)ask({stage:target.stage,target});
      else leave({stage:target.stage,target});
    };
    return ()=>{pick.current=null;};
  });
  return <div className="ann-source">
    <header>
      <label>
        <span aria-hidden="true">Stage {stage+1}</span><ChevronDown size={12}/>
        <select aria-label="Stage" value={stage} onChange={e=>{const to=Number(e.target.value);if(dirty)ask({stage:to});else show(to);}}>
          {base.reading.derivationStages.map((s,i)=><option key={i} value={i}>Stage {i+1} · {s.statement}</option>)}
        </select>
      </label>
      {dirty&&<button type="button" className="ann-primary" disabled={!candidate} title="Apply  ⌘↵" onClick={()=>candidate&&apply(candidate)}><Check size={14}/>Apply</button>}
      <button type="button" aria-label="Close" title="Close" onClick={close}><X size={15}/></button>
    </header>
    <SourceText key={stage} input={input} value={buffer} invalid={!!status} here={here} fault={status?fault:undefined}
      change={(value,at)=>{write(value);describe('');ready(undefined);ask(undefined);stop(placeAt(value,at));}}
      move={at=>stop(placeAt(buffer,at))} submit={()=>candidate&&apply(candidate)}/>
    {next?<p role="alert">Discard these changes?
        <button type="button" onClick={()=>leave(next)}>Discard</button><button type="button" onClick={()=>ask(undefined)}>Keep</button></p>:
      status&&<p role="alert">{status}</p>}
  </div>;
}
