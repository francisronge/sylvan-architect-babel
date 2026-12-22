import { useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { hangBranches, placeBranches } from './branchMenu';
import { anchorOf, treeInk, useFollow, type Host } from './interaction';
import type { Point, TreeNote } from '../../services/annotations.ts';

export type Choice = {name:string;act:()=>void;label?:string;hint?:string;detail?:string;keys?:string};

/** What can be done with something grows out of it, as branches grow out of a
 * node. A message takes the place of the choices. */
export function Branches({host,label,point,note,trigger,choices,message,onKeyDown}:{
  host:Host;label:string;point?:Point;note?:TreeNote;
  /** A toolbar button to hang from, instead of something on the tree. */
  trigger?:string;
  choices:Choice[];message?:ReactNode;onKeyDown?:(event:KeyboardEvent)=>void;
}) {
  const menu=useRef<HTMLDivElement>(null);
  const box=useRef<HTMLDivElement>(null);
  const count=message?1:choices.length;
  useLayoutEffect(()=>{menu.current?.focus({preventScroll:true});},[label]);
  useFollow(host,(root,outer)=>{
    const el=box.current,branches=el?.querySelector<SVGSVGElement>('.ann-branches');
    if(!el||!branches)return;
    const button=trigger&&host.current!.querySelector(trigger);
    if(button){
      const {x,y}=hangBranches(branches,button.getBoundingClientRect(),outer);
      el.style.translate=x+'px '+y+'px';
      return;
    }
    const from=anchorOf(root,note,point);
    el.style.visibility=from?'':'hidden';
    if(!from)return;
    const controls=Array.from(host.current!.querySelectorAll('.ann-bar,[data-babel-replay-header]>*,[data-babel-replay-panel],.ann-handle'),
      other=>other.getBoundingClientRect());
    const at=placeBranches(branches,from,outer,treeInk(root,note?.id),controls)
      // Nowhere is clear, so stay within reach of the label.
      ??{x:Math.min(outer.width-el.offsetWidth-12,from.x-outer.left+from.width/2+16),
        y:Math.min(outer.height-el.offsetHeight-12,from.y-outer.top+from.height/2+12)};
    el.style.translate=at.x+'px '+at.y+'px';
  },box);
  return <div ref={box} className="ann-float">
    <div ref={menu} className="ann-grown" role="group" aria-label={label} tabIndex={-1} onKeyDown={event=>{
      // From a node the arrow keys walk the tree; elsewhere they move along the choices.
      const step=!onKeyDown&&{ArrowDown:1,ArrowUp:-1}[event.key];
      if(step){
        const rows=[...event.currentTarget.querySelectorAll('button')];
        const at=rows.indexOf(document.activeElement as HTMLButtonElement);
        rows[(at<0?(step>0?0:rows.length-1):at+step+rows.length)%rows.length]?.focus();
        event.preventDefault();event.stopPropagation();
        return;
      }
      const chosen=!event.metaKey&&!event.ctrlKey&&!event.altKey&&!event.nativeEvent.isComposing
        &&choices.find(({keys})=>keys?.split(' ').includes(event.key.length===1?event.key.toLowerCase():event.key));
      if(chosen&&!event.repeat){event.preventDefault();event.stopPropagation();chosen.act();return;}
      onKeyDown?.(event);
    }}>
      <svg className="ann-branches" aria-hidden="true"><path pathLength={1}/>{Array.from({length:count},(_,i)=><circle key={i} r="2"/>)}</svg>
      {message?<p role="alert">{message}</p>:choices.map(({name,act,label,hint,detail,keys})=>
        <button type="button" key={name} aria-label={label??(detail&&name+' '+detail)} aria-description={hint} aria-keyshortcuts={keys} onClick={act}>
          {name}{detail&&<small>{detail}</small>}</button>)}
    </div>
  </div>;
}
