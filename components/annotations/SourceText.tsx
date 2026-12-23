import { memo, useLayoutEffect, useRef, type CSSProperties, type RefObject, type ReactNode } from 'react';
import type { Place } from './json.ts';

// Only the paint is synthetic. The editable value, IME, selection, caret,
// clipboard and undo stack all belong to one ordinary textarea.
function highlight(value:string) {
  const tokens:ReactNode[]=[];
  let end=0;
  for(const match of value.matchAll(/"(?:\\[^\n]|[^"\\\n])*"?|\b(?:true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g)){
    const start=match.index;
    const token=match[0];
    if(start>end)tokens.push(value.slice(end,start));
    end=start+token.length;
    const kind=token[0]!=='"'?'literal':/^\s*:/.test(value.slice(end))?'key':'value';
    tokens.push(<span key={start} className={'ann-json-'+kind}>{token}</span>);
  }
  tokens.push(value.slice(end));
  return tokens;
}

const JsonInk=memo(function JsonInk({value}:{value:string}) {
  const count=value.split('\n').length;
  return <div className="ann-ink" aria-hidden="true">
    <pre className="ann-numbers">{Array.from({length:count},(_,i)=>i+1).join('\n')}</pre>
    <div><pre>{highlight(value)}</pre></div>
  </div>;
});

export function SourceText({input,value,invalid,here,fault,change,move,submit}:{
  input:RefObject<HTMLTextAreaElement|null>;value:string;invalid:boolean;here?:Place;fault?:number;
  change:(next:string,caret:number)=>void;move:(caret:number)=>void;submit:()=>void;
}) {
  const shell=useRef<HTMLDivElement>(null);
  function sync() {
    const area=input.current,box=shell.current;
    if(!area||!box)return;
    box.style.setProperty('--scroll-x',-area.scrollLeft+'px');
    box.style.setProperty('--scroll-y',-area.scrollTop+'px');
    // The text fades on whichever sides it goes on.
    const {scrollLeft:x,scrollTop:y}=area,on=(more:boolean)=>more?'1':'0';
    box.style.setProperty('--on-left',on(x>1));
    box.style.setProperty('--on-right',on(x+area.clientWidth<area.scrollWidth-1));
    box.style.setProperty('--on-top',on(y>1));
    box.style.setProperty('--on-bottom',on(y+area.clientHeight<area.scrollHeight-1));
  }
  useLayoutEffect(sync);
  const lines=(end:number)=>value.slice(0,end).split('\n').length;
  const from=here&&lines(here.start);
  return <div ref={shell} className="ann-code">
    {here&&<div className="ann-here" style={{'--from':from!-1,'--lines':lines(here.end)-from!+1} as CSSProperties}/>}
    {fault&&<div className="ann-here ann-fault" style={{'--from':fault-1,'--lines':1} as CSSProperties}/>}
    <JsonInk value={value}/>
    <textarea ref={input} aria-label="Stage JSON" dir="ltr"
      value={value} onChange={e=>change(e.target.value,e.target.selectionStart)} onScroll={sync} wrap="off"
      onSelect={e=>{if(document.activeElement===e.currentTarget)move(e.currentTarget.selectionStart);}}
      autoCapitalize="none" autoCorrect="off" spellCheck={false} aria-invalid={invalid}
      onKeyDown={e=>{
        if((e.metaKey||e.ctrlKey)&&e.key==='Enter'&&!e.nativeEvent.isComposing){e.preventDefault();submit();}
      }}/>
  </div>;
}
