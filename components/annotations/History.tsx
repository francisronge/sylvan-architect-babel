import { useLayoutEffect, useRef, useState } from 'react';
import { previousVersion } from '../../services/annotations.ts';
import { InPlace, Page } from './PanelPages';
import { message, scene, type Scene } from './scene';

const when=(at:string)=>new Date(at).toLocaleString('en-GB',{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});

/** The copy's life as one branch, oldest first, as Replay's rail runs. */
export function History({base,preview,restore,name,close}:{
  base:Scene;preview:(value:Scene)=>void;restore:(value:Scene)=>void;name:(text:string)=>void;close:()=>void;
}) {
  const [selected,select]=useState(-1);
  const [target,setTarget]=useState(base);
  const [problem,warn]=useState('');
  const rail=useRef<HTMLOListElement>(null);
  useLayoutEffect(()=>{rail.current!.scrollLeft=rail.current!.scrollWidth;},[]);
  function choose(i:number) {
    try {
      const shown=i<0?base:scene(previousVersion(base.reading,i),base.start);
      preview(shown);select(i);setTarget(shown);warn('');
    } catch (e) { warn(message(e)); }
  }
  const past=base.reading.annotation.past;
  return <Page title="Version history" close={close} tools={selected>=0&&
    <button type="button" className="ann-gold" onClick={()=>restore(target)}>Restore this version</button>}>
    <ol className="ann-versions" ref={rail}>
      {past.map((item,i)=><li key={i} data-named={!!item.name||undefined}>
        <button type="button" aria-pressed={selected===i} onClick={()=>choose(i)}>
          {item.name||'Before “'+item.description+'”'}<time dateTime={item.at}>{when(item.at)}</time>
        </button>
      </li>).reverse()}
      <li><button type="button" aria-pressed={selected<0} onClick={()=>choose(-1)}>Now</button>
        {selected<0&&<InPlace label="Name this version" text="" placeholder="Name this version" limit={90} save={text=>text&&name(text)}/>}</li>
    </ol>
    {problem&&<p role="alert">{problem}</p>}
  </Page>;
}
