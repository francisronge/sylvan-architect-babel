import { useLayoutEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import type { ReadingLayout } from './scene/layout.ts';
import { BookOpen, X } from 'lucide-react';

interface FolioProps {
  label: string;
  moving:boolean;
  close: ()=>void;
  layout: ReadingLayout;
  flat: boolean;
  children: ReactNode;
  tabs: ReactNode;
  fullIndex?: boolean;
  catalogue?: boolean;
  writing?:boolean;
}
type Units=CSSProperties & Record<`--${string}`,string>;
// Keep every original control mounted during a turn or an edit. Older
// engines apply the inert styles but still let Tab into hidden controls.
function Guard({disabled,children}:{disabled:boolean;children:ReactNode}) {
  if(typeof HTMLElement==='undefined'||'inert' in HTMLElement.prototype)return children;
  return <fieldset disabled={disabled} aria-hidden={disabled||undefined} style={{display:'contents'}}>{children}</fieldset>;
}

export function Folio({label,moving,close,layout,flat,children,tabs,fullIndex,catalogue,writing}:FolioProps) {
  const {h,leafHeight,centre,y,tabs:width,single}=layout;
  const spread=useRef<HTMLDivElement>(null);
  // A software keyboard can cover the lower leaf without resizing the
  // camera. Reflow only its ink. Pinch zoom must preserve the reader's place.
  useLayoutEffect(()=>{
    const paper=spread.current,view=window.visualViewport;
    if(!paper||!view||moving||(!catalogue&&!writing))return;
    const restore=()=>{
      delete paper.dataset.keyboard;
      paper.style.removeProperty('--visible-top');
      paper.style.removeProperty('--visible-height');
    };
    // Page zoom in Safari changes both widths together. A pinch narrows
    // just the visual viewport and can report its new scale before its size.
    let pageScale=view.scale;
    const fit=()=>{
      if(Math.abs(view.width-innerWidth)>1)return restore();
      if(view.height>=innerHeight-1){pageScale=view.scale;return restore();}
      if(view.scale!==pageScale)return restore();
      const box=paper.getBoundingClientRect();
      // Safari can report a keyboard pan in both offsetTop and scrollY.
      // Compare the visible page and the paper in the same coordinates.
      const origin=view.pageTop-window.scrollY;
      const top=Math.max(box.top,origin);
      const bottom=Math.min(box.bottom,origin+view.height-10);
      if(bottom===box.bottom&&top===box.top)return restore();
      const height=bottom-top;
      // With the landscape tab bar open there may be less than a line
      // left. Let the browser pan to the caret on the intact page.
      if(height<(catalogue?120:82))return restore();
      paper.dataset.keyboard=height<195?'short':'open';
      paper.style.setProperty('--visible-top',top-box.top+'px');
      paper.style.setProperty('--visible-height',height+'px');
    };
    fit();
    view.addEventListener('resize',fit);
    view.addEventListener('scroll',fit);
    return ()=>{
      view.removeEventListener('resize',fit);
      view.removeEventListener('scroll',fit);
      restore();
    };
  },[catalogue,writing,moving,leafHeight,y]);
  const body=single&&catalogue?Math.min(20,Math.max(15,h*.026)):Math.max(14,Math.min(23,h*.0305));
  const sizing:Units={
    '--height':leafHeight+'px','--page':h*.604+'px','--spine':centre+'px','--fold':(flat?centre:layout.fold)+'px',
    '--axis':y+'px','--tag':Math.max(83,width)+'px','--body':body+'px',
  };
  return <section aria-label={label} inert={moving} onClick={event=>{
    if(event.target!==event.currentTarget)return;
    if(writing){event.currentTarget.querySelector('textarea')?.focus({preventScroll:true});return;}
    const box=event.currentTarget.getBoundingClientRect();
    const outside=Math.abs(event.clientX-box.left-centre)>h*.662 ||
      Math.abs(event.clientY-box.top-y)>leafHeight*.511;
    if(outside)close();
  }} className={'lib-folio'+(single?' is-single':'')+(catalogue?' is-catalogue':'')+(flat?' is-flat':'')} style={sizing}>
    <Guard disabled={moving}><div ref={spread} className="lib-spread">{children}</div></Guard>
    <Guard disabled={moving||!!writing}>
      <nav className={'lib-ribbons'+(fullIndex?' is-full':'')+(fullIndex&&layout.paired?' is-paired':'')} aria-label="Book actions" inert={writing} aria-hidden={writing||undefined}>
        <button onClick={close} aria-label={catalogue?'Close catalogue':'Put back'}><X size={15}/>{catalogue?'Close':'Put back'}</button>
        {tabs}
      </nav>
    </Guard>
  </section>;
}

export function Leaf({left=false,children,heading,numero,show=true,back}:{left?:boolean;children:ReactNode;heading:string;numero?:string|number;show?:boolean;back?:ReactNode}) {
  return <div className={'lib-leaf '+(left?'verso':'recto')+(show?'':' lib-folded')}>
    <header className="lib-running">{back}{heading&&<span>{heading}</span>}<i/>{numero}</header>
    {children}
  </div>;
}
export function CatalogueTab({onClick}:{onClick:()=>void}) {
  return <button onClick={onClick}><BookOpen size={15}/>Catalogue</button>;
}
