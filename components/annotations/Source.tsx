import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, X } from 'lucide-react';
import { editSource } from '../../services/annotationEdits.ts';
import { message, scene, stageEnd, type Picked, type Scene } from './scene';
import { layout, placeAt, places, restore, type Place } from './json.ts';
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
  const [next,ask]=useState<number>();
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
        // Browsers say where in their own ways. The line is what one looks for.
        const at=/position (\d+)/.exec(error.message)?.[1];
        const line=/line (\d+)/.exec(error.message)?.[1]??(at&&buffer.slice(0,Number(at)).split('\n').length);
        point(line?Number(line):undefined);
        describe('Check the JSON'+(line?' at line '+line:'')+'.');
      }
    },180);
    return ()=>window.clearTimeout(timer);
  },[base,stage,source,buffer,dirty,preview,markDirty]);
  function stop(place?:Place) {
    stand(place);
    look(place&&(place.node!==undefined?{kind:'node',id:place.node,word:false,stage}:{kind:'relation',stage,index:place.relation!}));
  }
  useEffect(()=>{
    pick.current=target=>{
      const all=places(buffer);
      let place=target.stage===stage?all.find(p=>target.kind==='node'?p.node===target.id:p.relation===target.index):undefined;
      if(!place) {
        // A relation is written in the stage that made it.
        if(target.stage===stage)return;
        if(dirty)return ask(target.stage);
        show(target.stage);
        place=places(layout(base.reading.derivationStages[target.stage])).find(p=>target.kind==='node'?p.node===target.id:p.relation===target.index);
      }
      stand(place);look(target);
      const el=input.current;
      if(!el||!place)return;
      const {start}=place;
      requestAnimationFrame(()=>{
        el.setSelectionRange(start,start);
        const line=parseFloat(getComputedStyle(el).lineHeight);
        el.scrollTo({left:0,top:(el.value.slice(0,start).split('\n').length-1)*line-el.clientHeight*.3});
      });
    };
    return ()=>{pick.current=null;};
  });
  return <div className="ann-source">
    <header>
      <label>
        <span aria-hidden="true">Stage {stage+1}</span><ChevronDown size={12}/>
        <select aria-label="Stage" value={stage} onChange={e=>{const to=Number(e.target.value);if(dirty)ask(to);else show(to);}}>
          {base.reading.derivationStages.map((s,i)=><option key={i} value={i}>Stage {i+1} · {s.statement}</option>)}
        </select>
      </label>
      {dirty&&<button type="button" className="ann-primary" disabled={!candidate} title="Apply  ⌘↵" onClick={()=>candidate&&apply(candidate)}><Check size={14}/>Apply</button>}
      <button type="button" aria-label="Close" title="Close" onClick={close}><X size={15}/></button>
    </header>
    <SourceText key={stage} input={input} value={buffer} invalid={!!status} here={here} fault={status?fault:undefined}
      change={(value,at)=>{write(value);describe('');ready(undefined);ask(undefined);stop(placeAt(value,at));}}
      move={at=>stop(placeAt(buffer,at))} submit={()=>candidate&&apply(candidate)}/>
    {next!==undefined?<p role="alert">Discard these changes?
        <button type="button" onClick={()=>show(next)}>Discard</button><button type="button" onClick={()=>ask(undefined)}>Keep</button></p>:
      status&&<p role="alert">{status}</p>}
  </div>;
}
