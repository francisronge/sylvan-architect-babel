import { useEffect, useRef } from 'react';
import type { Host } from './interaction';

// The desk's marks are drawn as its trees are: a bark stem, a leaf at the end.
const stem={fill:'none',stroke:'currentColor',strokeWidth:1.5,strokeLinecap:'round',strokeLinejoin:'round'} as const;
const Shoot=({flip=false}:{flip?:boolean})=>
  <svg width="21" height="21" viewBox="0 0 24 24" aria-hidden="true" className="ann-shoot">
    <g transform={flip?'matrix(-1 0 0 1 24 0)':undefined}>
      <path {...stem} d="M19.6 18.6C20.4 11.6 15.6 8.9 6.2 9"/>
      <path className="ann-leaf" d="M3.6 9C5 5.4 8 4 10.8 4.2 9.8 7.2 7.2 9 3.6 9Z"/>
      <path className="ann-leaf" d="M3.6 9C5.2 12.5 8 13.6 10.8 13.1 9.7 10.5 7.2 9 3.6 9Z"/>
    </g>
  </svg>;
export const UndoIcon=()=><Shoot/>;
export const RedoIcon=()=><Shoot flip/>;
export const MoreIcon=()=><svg width="21" height="21" viewBox="0 0 24 24" aria-hidden="true">
  <circle className="ann-bud" cx="5" cy="12" r="1.9"/><circle className="ann-bud" cx="12" cy="12" r="1.9"/><circle className="ann-bud" cx="19" cy="12" r="1.9"/>
</svg>;

/** The Library's own pen, a tower with a nib, lying in the toolbar. */
export const PenIcon=()=><i className="ann-pen" aria-hidden="true"/>;

/** Taken up, the pen leaves the toolbar and follows the pointer until it
 * touches the tree. A finger needs no pen beneath it. */
export function PenInHand({host}:{host:Host}) {
  const pen=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    const el=pen.current,desk=host.current;
    if(!el||!desk||!matchMedia('(pointer:fine)').matches)return;
    const slot=desk.querySelector('.ann-tools .ann-pen')?.getBoundingClientRect();
    const put=(x:number,y:number)=>{el.style.translate=x+'px '+y+'px';};
    if(slot)put(slot.left+3,slot.bottom);
    const move=(event:PointerEvent)=>{
      const onTree=(event.target as Element|null)?.closest?.('svg[data-babel-tree]');
      el.dataset.held='';
      el.toggleAttribute('data-off',!onTree);
      put(event.clientX,event.clientY);
    };
    window.addEventListener('pointermove',move);
    return ()=>window.removeEventListener('pointermove',move);
  },[host]);
  return <div ref={pen} className="ann-pen-in-hand" aria-hidden="true"/>;
}
