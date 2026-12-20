import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { insetLine, pageText, PAGE_COUNT } from './scene/libraryText.ts';
import { Leaf } from './Folio';
import { turnPage } from './turnPage';
import { study, type Inspect } from './closeUp';

// The varying widths of the serif sorts are justified to a common
// measure, including repeated spaces. Keep a single impression per leaf.
function Printed({id,number,left,inspect}:{id:string;number:number;left?:boolean;inspect:Inspect}) {
  const page=useRef<HTMLButtonElement>(null);
  const [near,setNear]=useState(false);
  const lines=useMemo(()=>pageText(id,number).split('\n'),[id,number]);
  useEffect(()=>{
    const button=page.current!;
    return study(button,button.querySelector('svg')!,inspect,setNear,true);
  },[inspect]);
  return <Leaf heading="The Library of Babel" numero={number} left={left}>
    <div className="lib-type" data-address={id} data-leaf={number}>
      <button ref={page} type="button" className={'lib-script'+(near?' lib-lens':'')}
        aria-label={'Page '+number} aria-pressed={near}
        aria-description="Tap the type to look closer. Drag or use the arrow keys to read. Tap again or press Escape to lower the page.">
        <svg viewBox="0 0 1600 2100" focusable="false" aria-hidden="true">
          {lines.map((line,i)=><Fragment key={i}>{i>0&&'\n'}
            {line === insetLine
              ? <text x="800" y={40+i*52.5} textAnchor="middle">{line}</text>
              : <text x="0" y={40+i*52.5} textLength="1600" lengthAdjust="spacingAndGlyphs">{line}</text>}
          </Fragment>)}
        </svg>
      </button>
    </div>
  </Leaf>;
}

export function Ordinary({id,single,inspect}:{id:string;single:boolean;inspect:Inspect}) {
  const [page,set]=useState(1);
  const jump=single?1:2;
  const first=single?page:page-(page%2===0?1:0);
  return <>
    <Printed key={first} id={id} number={first} left={!single} inspect={inspect}/>
    {!single&&<Printed key={first+1} id={id} number={first+1} inspect={inspect}/>}
    <div className="lib-turn">
      <button aria-label="Previous page" onClick={e=>turnPage(e.currentTarget,false,()=>set(first-jump))} disabled={first<=1}><ChevronLeft size={18}/></button>
      <input type="range" aria-label="Page number" value={page} min={1} max={PAGE_COUNT} step={1} onChange={e=>set(e.target.valueAsNumber)}/>
      <output>{single?first:first+'–'+(first+1)} / {PAGE_COUNT}</output>
      <button aria-label="Next page" onClick={e=>turnPage(e.currentTarget,true,()=>set(first+jump))} disabled={first+jump>PAGE_COUNT}><ChevronRight size={18}/></button>
    </div>
  </>;
}
