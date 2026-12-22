import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, MousePointer2 } from 'lucide-react';
import type { DerivationStage } from '../../types.ts';
import { editSource, nodesOf } from '../../services/annotationEdits.ts';
import { message, scene, stageEnd, type Picked, type Scene } from './scene';
import { relationName } from '../../services/annotationRelations.ts';
import { nodeName } from './names';

import { SourceText } from './SourceText';

export type Scope = {stage:number; field:string};
export function scopeFor(target:Picked):Scope {
  return {stage:target.stage,field:target.kind==='relation'?'r:'+target.index:'n:'+target.id};
}

function part(stage:DerivationStage, field:string, value?:unknown) {
  if (field==='all') return value===undefined?stage:value;
  if (field==='record') {
    if(value!==undefined)stage.stageRecord=String(value);
    return stage.stageRecord;
  }
  if (field==='statement') {
    if(value!==undefined)stage.statement=String(value);
    return stage.statement;
  }
  if(field.startsWith('r:')) {
    const i=Number(field.slice(2));
    if (value!==undefined)stage.relations[i]=value as DerivationStage['relations'][number];
    return stage.relations[i];
  }
  const node=nodesOf(stage).find(n=>n.id===field.slice(2));
  if (!node) throw new Error('Choose a node in the selected stage.');
  if(value!==undefined) {
    if (!value || typeof value!=='object' || Array.isArray(value)) throw new Error('Enter one node object.');
    for (const key of Object.keys(node)) delete node[key];
    Object.defineProperties(node,Object.getOwnPropertyDescriptors(value));
  }
  return node;
}
function code(view:Scene,scope:Scope) {
  const value=part(view.reading.derivationStages[scope.stage],scope.field);
  return typeof value==='string'?value:JSON.stringify(value,null,2);
}

export function Source({base,initial,preview,apply,pick,markDirty}:{
  base:Scene;initial:Scope;preview:(scene:Scene)=>void;apply:(scene:Scene)=>void;
  pick:React.RefObject<((target:Picked)=>void)|null>;markDirty:(value:boolean)=>void;
}) {
  const [scope,select]=useState(initial);
  const [buffer,write]=useState(()=>code(base,initial));
  const [status,describe]=useState('');
  const [candidate,ready]=useState<Scene>();
  const [picking,aim]=useState(false);
  const [discard,ask]=useState<Scope>();
  const input=useRef<HTMLTextAreaElement>(null);
  const {stage,field}=scope;
  const source=base.reading.derivationStages[stage];
  const plain=field==='record'||field==='statement';
  const dirty=code(base,scope)!==buffer;
  function show(next:Scope) {
    ask(undefined);aim(false);select(next);write(code(base,next));
    ready(undefined);describe('');
    preview({...base,start:stageEnd(base,next.stage)});
  }
  function change(next:Scope) {
    if(next.stage===stage && next.field===field)return;
    if(dirty)ask(next);
    else show(next);
  }
  useEffect(()=>{
    markDirty(dirty);
    if (!dirty) {
      preview({...base,start:stageEnd(base,stage)});
      return;
    }
    const timer=window.setTimeout(()=>{
      try {
        const value=plain ? buffer : JSON.parse(buffer);
        const newStage=field==='all'?value:structuredClone(source);
        if (field!=='all')part(newStage,field,value);
        const reading=editSource(base.reading,stage,newStage);
        const view=scene(reading,base.start);
        view.start=stageEnd(view,stage);
        preview(view);ready(view);describe('');
      } catch(error) {
        ready(undefined);
        describe(error instanceof SyntaxError ? 'Check the JSON. '+error.message : message(error));
      }
    },180);
    return ()=>window.clearTimeout(timer);
  },[base,stage,source,buffer,dirty,field,plain,preview,markDirty]);
  function type(value:string) { write(value);describe('');ready(undefined);ask(undefined); }
  useEffect(()=>{
    pick.current=target=>{
      if(!picking){change(scopeFor(target));return;}
      if(target.kind!=='node'||!input.current)return;
      const el=input.current;
      const a=el.selectionStart,b=el.selectionEnd;
      const quoted=buffer[a-1]==='"' && buffer[b]==='"';
      const token=JSON.stringify(target.id);
      const value=quoted?token.slice(1,-1):token;
      type(buffer.slice(0,a)+value+buffer.slice(b));
      aim(false);el.focus();
      requestAnimationFrame(()=>el.setSelectionRange(a,a+value.length));
    };
    return ()=>{pick.current=null;};
  });
  const fields={all:'Whole stage',statement:'Statement',record:'Stage record'};
  const nodes=nodesOf(source);
  const title=field.startsWith('n:')?nodeName(nodes.find(n=>n.id===field.slice(2))!):
    field.startsWith('r:')?relationName(source.relations[Number(field.slice(2))]):fields[field];
  return <div className="ann-source-editor">
    <div className="ann-source-pickers">
      <label>
        <span aria-hidden="true">Stage {stage+1}</span><ChevronDown size={14}/>
        <select aria-label="Source stage" value={stage} onChange={e=>change({stage:Number(e.target.value),field:'all'})}>
          {base.reading.derivationStages.map((s,i)=><option key={i} value={i}>Stage {i+1} · {s.statement}</option>)}
        </select>
      </label>
      <i aria-hidden="true">/</i>
      <label>
        <span aria-hidden="true">{title}</span><ChevronDown size={14}/>
        <select aria-label="Edit part" value={field} onChange={e=>change({stage,field:e.target.value})}>
          {Object.entries(fields).map(([id,name])=><option value={id} key={id}>{name}</option>)}
          <optgroup label="Relations">{source.relations.map((r,i)=><option key={i} value={'r:'+i}>{relationName(r)}</option>)}</optgroup>
          <optgroup label="Nodes">{nodes.map(n=><option key={n.id} value={'n:'+n.id}>{nodeName(n)}</option>)}</optgroup>
        </select>
      </label>
    </div>
    <SourceText key={stage+':'+field} input={input} plain={plain} value={buffer} invalid={!!status} change={type}
      submit={()=>candidate&&apply(candidate)}/>
    {status&&<p role="alert">{status}</p>}
    {discard?<div className="ann-confirm"><p>Discard your source changes?</p><footer>
        <button onClick={()=>ask(undefined)}>Keep editing</button><button onClick={()=>show(discard)}>Discard</button>
      </footer></div>:<footer>
      {!plain&&<button aria-pressed={picking} onClick={()=>{input.current?.blur();aim(!picking);}}><MousePointer2 size={14}/>{picking?'Select a node':'Pick node ID'}</button>}
      <button className="ann-primary" disabled={!candidate} onClick={()=>candidate&&apply(candidate)}><Check size={15}/>Apply</button>
    </footer>}
  </div>;
}
