import { useState } from 'react';
import { historyLimit, previousVersion } from '../../services/annotations.ts';
import { InPlace } from './InPlace';
import { message, scene, type Scene } from './scene';

const when=(at:string)=>new Date(at).toLocaleString('en-GB',{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});

/** Every kept state of the copy, newest first, named by the edit that made it. */
export function History({base,preview,restore,name}:{
  base:Scene;preview:(value?:Scene)=>void;restore:(value:Scene)=>void;name:(text:string)=>void;
}) {
  const [selected,select]=useState(-1);
  const [target,setTarget]=useState(base);
  const [problem,warn]=useState('');
  const {past}=base.reading.annotation;
  // The finished tree is compared with a finished tree.
  const atEnd=base.start===base.replay.playbackSteps.length-1;
  function choose(i:number) {
    try {
      const shown=i<0?base:scene(previousVersion(base.reading,i),atEnd?Number.MAX_SAFE_INTEGER:base.start);
      preview(i<0?undefined:shown);select(i);setTarget(shown);warn('');
    } catch (e) { warn(message(e)); }
  }
  // Naming a version records the state again. The two are one line.
  const states=[-1,...past.keys()].filter(i=>i<0||!past[i].name).map(i=>{
    const made=past[i+1];
    return {i,named:!!made?.name,at:made?.at,label:made?made.name||made.description:past.length<historyLimit?'Original copy':'Earliest version'};
  });
  return <>
    <ol className="ann-list ann-versions">{states.map(({i,named,at,label})=><li key={i} data-named={named||undefined}>
      <button type="button" data-row aria-pressed={selected===i} onClick={()=>choose(i)}><span>{label}</span>
        {i<0?<i>Now</i>:at&&selected!==i&&<i><time dateTime={at}>{when(at)}</time></i>}</button>
      {selected===i&&i>=0&&<button type="button" className="ann-gold" onClick={()=>restore(target)}>Restore</button>}
      {i<0&&selected<0&&!named&&past.length>0&&<InPlace label="Name this version" text="" placeholder="Name this version" limit={90} save={text=>text&&name(text)}/>}
    </li>)}</ol>
    {problem&&<p role="alert">{problem}</p>}
  </>;
}
