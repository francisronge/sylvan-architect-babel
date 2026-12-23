import { useLayoutEffect, useRef, type KeyboardEvent } from 'react';
import { anchorOf, clearArea, treeInk, useFollow, type Host } from './interaction';
import { clamp } from './noteInk';
import type { Point, TreeNote } from '../../services/annotations.ts';

export type Choice = {name:string;act:()=>void;label?:string;hint?:string;keys?:string;off?:boolean};
const spoken:Record<string,string>={Enter:'Enter',Delete:'Delete'};

/** What can be done with something, on one line beside it, held by a short
 * stem. A message takes the same place. */
export function Strip({host,label,point,note,choices,message,onKeyDown}:{
  host:Host;label:string;point?:Point;note?:TreeNote;choices:Choice[];message?:string;onKeyDown?:(event:KeyboardEvent)=>void;
}) {
  const box=useRef<HTMLDivElement>(null);
  const place=useRef<{key:string;above:boolean;shift:number}>(undefined);
  useLayoutEffect(()=>{box.current?.focus({preventScroll:true});},[label]);
  useFollow(host,(root,outer)=>{
    const el=box.current,from=anchorOf(root,note,point);
    if(!el)return;
    el.style.visibility=from?'':'hidden';
    if(!from)return;
    const {offsetWidth:w,offsetHeight:h}=el,gap=9,area=clearArea(host,outer);
    const x=from.x-outer.left,y=from.y-outer.top;
    const at=(above:boolean,shift:number)=>({
      left:clamp(x-w/2+shift,area.left,Math.max(area.left,area.right-w)),
      top:above?y-from.height/2-gap-h:y+from.height/2+gap});
    // Settle once on the clearer side, then move with the tree.
    // It settles again once the tree has come much closer.
    const key=label+(message??'')+w+Math.round(2*Math.log2(root.getScreenCTM()!.a));
    if(place.current?.key!==key){
      const ink=treeInk(root,note?.id);
      let best=Infinity;
      for(const above of [true,false])for(const shift of [0,-w*.3,w*.3,-w*.45,w*.45]){
        const {left,top}=at(above,shift);
        const covered=ink.filter(b=>b.right-outer.left>left-2&&b.left-outer.left<left+w+2&&b.bottom-outer.top>top-1&&b.top-outer.top<top+h+1).length;
        const score=covered*40+Math.abs(shift)*.12+(above?0:6)+(top<area.top||top+h>area.bottom?1000:0);
        if(score<best){best=score;place.current={key,above,shift};}
      }
    }
    const {above,shift}=place.current!,{left,top}=at(above,shift);
    el.dataset.side=above?'above':'below';
    el.style.translate=left+'px '+top+'px';
    el.style.setProperty('--stem',clamp(x-left,10,w-10)+'px');
  },box);
  return <div ref={box} className="ann-strip" role="group" aria-label={label} tabIndex={-1} onKeyDown={event=>{
    const plain=!event.metaKey&&!event.ctrlKey&&!event.altKey&&!event.nativeEvent.isComposing;
    const chosen=plain&&choices.find(({keys})=>keys?.split(' ').includes(event.key.length===1?event.key.toLowerCase():event.key));
    // Enter on a focused choice is that choice.
    if(chosen&&!event.repeat&&!(event.key==='Enter'&&event.target!==event.currentTarget)){event.preventDefault();event.stopPropagation();chosen.act();return;}
    onKeyDown?.(event);
  }}>
    {message?<p role="alert">{message}</p>:choices.map(({name,act,label:full,hint,keys,off})=>{
      const key=keys?.split(' ')[0];
      return <button type="button" key={name} aria-label={full??name} aria-description={hint} aria-keyshortcuts={keys} data-off={off||undefined}
        title={hint??(key?name+'  '+(spoken[key]??key.toUpperCase()):undefined)} onClick={act}>{name}</button>;
    })}
  </div>;
}
