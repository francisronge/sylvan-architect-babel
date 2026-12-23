import { useLayoutEffect, useRef } from 'react';

/** A line that is written where it is read. */
export function InPlace({label,text,save,start=false,limit,placeholder,className}:{
  label:string;text:string;save:(text:string)=>void;start?:boolean;limit:number;placeholder?:string;className?:string;
}) {
  const field=useRef<HTMLSpanElement>(null);
  useLayoutEffect(()=>{
    const el=field.current!;
    el.textContent=text;
    if(!start)return;
    el.focus({preventScroll:true});
    getSelection()?.selectAllChildren(el);
    getSelection()?.collapseToEnd();
  },[text,start]);
  return <span ref={field} contentEditable="plaintext-only" suppressContentEditableWarning role="textbox" aria-label={label} tabIndex={0}
    aria-multiline={limit>200} dir="auto" spellCheck={false} data-placeholder={placeholder} className={'ann-in-place '+(className??'')}
    onBeforeInput={event=>{
      const {data}=event as unknown as InputEvent;
      if(data&&field.current!.textContent!.length+data.length>limit)event.preventDefault();
    }}
    onBlur={event=>{
      const next=event.currentTarget.textContent!.trim().slice(0,limit);
      if(next===text.trim()||!next&&!placeholder)event.currentTarget.textContent=text;
      else save(next);
    }}
    onKeyDown={event=>{
      if(event.nativeEvent.isComposing)return;
      if(event.key==='Escape'){event.preventDefault();event.stopPropagation();event.currentTarget.textContent=text;event.currentTarget.blur();}
      else if(event.key==='Enter'&&(limit<=200||event.metaKey||event.ctrlKey)){event.preventDefault();event.currentTarget.blur();}
      // Arrow keys move through the words here, not through Replay.
      else if(event.key.startsWith('Arrow'))event.stopPropagation();
    }}/>;
}

