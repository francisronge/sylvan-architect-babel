import { memo, useLayoutEffect, useRef, type RefObject, type ReactNode } from 'react';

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

export function SourceText({input,plain,value,invalid,change,submit}:{
  input:RefObject<HTMLTextAreaElement|null>;plain:boolean;value:string;invalid:boolean;
  change:(next:string)=>void;submit:()=>void;
}) {
  const shell=useRef<HTMLDivElement>(null);
  function sync() {
    const area=input.current;
    const box=shell.current;
    if(!area||!box||plain)return;
    box.style.setProperty('--scroll-x',-area.scrollLeft+'px');
    box.style.setProperty('--scroll-y',-area.scrollTop+'px');
  }
  useLayoutEffect(sync);
  return <div ref={shell} className={plain?'ann-prose':'ann-code'}>
    {!plain&&<JsonInk value={value}/>}
    <textarea ref={input} aria-label={plain?'Stage text':'Source JSON'} dir={plain?'auto':'ltr'}
      value={value} onChange={e=>change(e.target.value)} onScroll={sync} wrap={plain?'soft':'off'}
      autoCapitalize="none" autoCorrect="off" spellCheck={false} aria-invalid={invalid}
      onKeyDown={e=>{
        if((e.metaKey||e.ctrlKey)&&e.key==='Enter'&&!e.nativeEvent.isComposing){e.preventDefault();submit();}
      }}/>
  </div>;
}
