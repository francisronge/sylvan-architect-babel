import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { clamp } from './noteInk';
import { useFollow, type Host } from './interaction';

/** Says at which ends a list goes on, so that it fades there. */
export function markEnds(list:HTMLElement|null) {
  if(!list)return;
  const {scrollTop,scrollHeight,clientHeight}=list;
  list.toggleAttribute('data-above',scrollTop>1);
  list.toggleAttribute('data-below',scrollTop+clientHeight<scrollHeight-1);
}

/** A slim list hung from its button in the toolbar. */
export function Pop({host,trigger,label,className,edge=false,children}:{
  host:Host;trigger:string;label:string;className?:string;
  /** It stands at the desk's edge, clear of the tree, instead of under its button. */
  edge?:boolean;children:ReactNode;
}) {
  const box=useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{
    const el=box.current!;
    if(!el.contains(document.activeElement))el.focus({preventScroll:true});
  },[]);
  useFollow(host,(_root,outer)=>{
    const el=box.current,button=host.current!.querySelector(trigger)?.getBoundingClientRect();
    if(!el||!button)return;
    const panel=host.current!.querySelector('[data-babel-replay-panel]')?.getBoundingClientRect();
    el.style.right=edge?'10px':clamp(outer.right-button.right-6,10,Math.max(10,outer.width-el.offsetWidth-10))+'px';
    // On a phone with two readings the tools stand in the panel, so it opens upwards.
    if(button.top-outer.top>outer.height/2)
      Object.assign(el.style,{top:'',bottom:outer.bottom-button.top+8+'px',maxHeight:button.top-outer.top-64+'px'});
    else {
      const top=button.bottom-outer.top+5;
      Object.assign(el.style,{top:top+'px',bottom:'',maxHeight:(panel?.top??outer.bottom)-outer.top-top-10+'px'});
    }
  },box);
  return <div ref={box} className={'ann-pop '+(className??'')} role="group" aria-label={label} tabIndex={-1} onKeyDown={event=>{
    const step={ArrowDown:1,ArrowUp:-1}[event.key];
    if(!step||event.nativeEvent.isComposing)return;
    const rows=[...event.currentTarget.querySelectorAll<HTMLElement>('[data-row]')];
    const at=rows.indexOf(document.activeElement as HTMLElement);
    rows[at<0?(step>0?0:rows.length-1):clamp(at+step,0,rows.length-1)]?.focus();
    event.preventDefault();event.stopPropagation();
  }}>{children}</div>;
}
