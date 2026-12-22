import { useState } from 'react';
import { Check, RotateCcw } from 'lucide-react';
import { previousVersion } from '../../services/annotations.ts';
import { message, scene, type Scene } from './scene';

export function History({base,preview,restore,name,markDirty}:{
  base:Scene;preview:(value:Scene)=>void;restore:(value:Scene)=>void;name:(text:string)=>void;
  markDirty:(value:boolean)=>void;
}) {
  const [selected,select]=useState(-1);
  const [target,setTarget]=useState(base);
  const [label,write]=useState('');
  const [problem,warn]=useState('');
  function choose(i:number) {
    try {
      const shown=i<0?base:scene(previousVersion(base.reading,i),base.start);
      preview(shown);select(i);setTarget(shown);warn('');
    } catch (e) { warn(message(e)); }
  }
  const history=base.reading.annotation.past;
  return <>
    <div className="ann-list ann-versions">
      <button aria-pressed={selected<0} onClick={()=>choose(-1)}>Current version</button>
      {history.map((item,i)=><button key={i} data-named={!!item.name||undefined} aria-pressed={selected===i} onClick={()=>choose(i)}>
        <span>{item.name||'Before “'+item.description+'”'}
          <time dateTime={item.at}>{new Date(item.at).toLocaleString(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})}</time>
        </span>
      </button>)}
    </div>
    {problem&&<p role="alert">{problem}</p>}
    {selected>=0?<footer>
      <small role="status" className="ann-context">Preview</small>
      <button className="ann-primary" onClick={()=>restore(target)}><RotateCcw size={14}/>Restore this version</button>
    </footer>:
      <form onSubmit={e=>{e.preventDefault();if(label.trim())name(label.trim());}}>
        <input aria-label="Name this version" maxLength={90} value={label}
          onChange={e=>{write(e.target.value);markDirty(!!e.target.value.trim());}} placeholder="Name this version…" dir="auto"/>
        <footer><button className="ann-primary" disabled={!label.trim()}><Check size={15}/>Save version</button></footer>
      </form>}
  </>;
}
