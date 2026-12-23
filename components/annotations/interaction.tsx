import { useLayoutEffect, useRef, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import { camera, clamp, noteBox, noteFontSize, tipPosition, treePoint, world } from './noteInk';
import type { Point, TreeNote } from '../../services/annotations.ts';
import type { Picked } from './scene';

export type Host = RefObject<HTMLDivElement|null>;
const tree = (host:Host) => host.current?.querySelector<SVGSVGElement>('svg[data-babel-tree]');
export const surface = (host:Host) => {
  const svg=tree(host);
  return svg && world(svg);
};

// A phone keyboard can cover the lower half of the editor without resizing
// the page. Fit the active form above it and leave Replay's camera alone.
export function useEditorViewport(host:Host,open:boolean) {
  useLayoutEffect(()=>{
    const el=host.current,view=window.visualViewport;
    if(!open||!el||!view)return;
    const restore=()=>{
      delete el.dataset.keyboard;
      el.style.removeProperty('--visible-top');
      el.style.removeProperty('--visible-height');
    };
    const fit=()=>{
      // Pinching narrows the visual viewport as well as shortening it.
      if(Math.abs(view.width-innerWidth)>1||view.height>=innerHeight-1)return restore();
      const box=el.getBoundingClientRect();
      const origin=view.pageTop-window.scrollY;
      const top=Math.max(box.top,origin);
      const height=Math.min(box.bottom,origin+view.height)-top;
      if(height<120||height>=box.height-1)return restore();
      el.dataset.keyboard='open';
      el.style.setProperty('--visible-top',top-box.top+'px');
      el.style.setProperty('--visible-height',height+'px');
    };
    fit();
    view.addEventListener('resize',fit);
    view.addEventListener('scroll',fit);
    return ()=>{
      view.removeEventListener('resize',fit);
      view.removeEventListener('scroll',fit);
      restore();
    };
  },[host,open]);
}

function nearText(root:SVGElement, selector:string, x:number,y:number,distance:number) {
  let nearest:Element|undefined;
  for (const label of root.querySelectorAll(selector)) {
    if (label.closest('defs,[opacity="0"],[visibility="hidden"]')) continue;
    const b=label.getBoundingClientRect();
    const d=Math.hypot(Math.max(0,b.left-x,x-b.right),Math.max(0,b.top-y,y-b.bottom));
    if (b.width && d <= distance) {distance=d;nearest=label;}
  }
  return nearest;
}

function nearLabel(root:SVGGElement, x:number,y:number,distance:number) {
  return nearText(root,'.node-group .terminal-label,.node-group .category-label',x,y,distance);
}
const nodeOf=(label?:Element|null)=>label?.closest<SVGElement>('[data-node-group-id]')?.dataset.nodeGroupId?.replace(/::__leaf$|__silent$/u,'');
/** The node whose label or word is within reach of a point on the screen. */
export const nodeNear=(root:SVGGElement,x:number,y:number,distance:number)=>nodeOf(nearLabel(root,x,y,distance));

// Extend a small note's touch target into empty space, never over syntax.
export function noteAt(target:Element, touch?:{clientX:number;clientY:number}) {
  const direct=target.closest<SVGElement>('[data-tree-note]');
  if(direct || !touch || target.closest('.node-group,.vr-item'))return direct?.dataset.treeNote;
  const notes=target.closest('svg[data-babel-tree]')?.querySelector<SVGGElement>('[data-tree-notes]');
  if(!notes)return;
  return nearText(notes,'[data-note-text]',touch.clientX,touch.clientY,9)
    ?.closest<SVGElement>('[data-tree-note]')?.dataset.treeNote;
}

/** The arrow within a fingertip of a point on the screen. */
function nearMark(root:SVGGElement,x:number,y:number) {
  let nearest:SVGElement|null=null,distance=14;
  for(const path of root.querySelectorAll<SVGPathElement>('.vr-relation-hit-target')) {
    const length=path.getTotalLength(),matrix=path.getScreenCTM()!;
    for(let i=0;i<=40;i++){
      const at=path.getPointAtLength(length*i/40).matrixTransform(matrix),d=Math.hypot(at.x-x,at.y-y);
      if(d<distance){distance=d;nearest=path.closest<SVGElement>('.vr-item[data-vr-stage-index][data-vr-relation-index]');}
    }
  }
  return nearest;
}

export function targetAt(root:SVGGElement, event:React.MouseEvent, stage:number): {choices:Picked[]; label?:string} {
  const element=event.target as Element;
  let relation=element.closest<SVGElement>('.vr-item[data-vr-stage-index][data-vr-relation-index]');
  const label=element.closest('.category-label,.terminal-label')??nearLabel(root,event.clientX,event.clientY,
    relation&&!element.closest('.vr-relation-hit-target')?2:8);
  const id=label?.closest<SVGElement>('[data-node-group-id]')?.dataset.nodeGroupId;
  if (id) return {choices:[{kind:'node',id:nodeOf(label)!,word:!!label?.matches('.terminal-label'),stage}],label:id};
  relation??=matchMedia('(pointer:coarse)').matches?nearMark(root,event.clientX,event.clientY):null;
  if (relation) {
    const {vrOwnerRefs,vrStageIndex,vrRelationIndex}=relation.dataset;
    const refs=(vrOwnerRefs||vrStageIndex+':'+vrRelationIndex).split(' ');
    return {choices:refs.map(ref=>{
      const [stage,index]=ref.split(':').map(Number);
      return {kind:'relation',stage,index};
    })};
  }
  return {choices:[]};
}

export function highlight(host: Host, target?: Picked) {
  const svg=tree(host);
  if (!svg || !target) return;
  const paint=()=>{
    if(target.kind==='node'){
      const id=CSS.escape(target.id);
      for(const row of svg.querySelectorAll('[data-node-group-id="'+id+'"],[data-node-group-id="'+id+'::__leaf"]')) {
        if (!!row.querySelector('.terminal-label')===target.word)row.setAttribute('data-edit-selected','');
      }
    } else {
      for(const mark of svg.querySelectorAll('[data-vr-owner-refs~="'+target.stage+':'+target.index+'"]'))
        mark.setAttribute('data-edit-selected','');
    }
  };
  const observer=new MutationObserver(paint);
  observer.observe(svg,{attributeFilter:['data-babel-rendered-step']});
  paint();
  return ()=>{observer.disconnect();svg.querySelectorAll('[data-edit-selected]').forEach(n=>n.removeAttribute('data-edit-selected'));};
}

// Stay attached to the same point during D3 pan, wheel zoom and phone rotation.
export function useFollow(host:Host, position:(root:SVGGElement,box:DOMRect)=>void, extra?:RefObject<HTMLElement|null>) {
  useLayoutEffect(()=>{
    const svg=tree(host), parent=host.current;
    if (!svg||!parent)return;
    const sync=()=>{const root=world(svg);if(root)position(root,parent.getBoundingClientRect());};
    const observer=new MutationObserver(records=>{
      if(records.some(r=>r.target===svg || r.target===world(svg) || r.attributeName==='data-edit-selected'))sync();
    });
    observer.observe(svg,{subtree:true,attributes:true,attributeFilter:['transform','data-babel-rendered-step','data-edit-selected']});
    const size=new ResizeObserver(sync);
    size.observe(parent);
    if(extra?.current)size.observe(extra.current);
    sync();
    return ()=>{observer.disconnect();size.disconnect();};
  });
}
type Spot={x:number;y:number;width:number;height:number};
// Frame the SVG text in place so indices, italics and zoom always match the tree.
function framed(text:Element|null):Spot|undefined {
  if(!text)return;
  const b=text.getBoundingClientRect();
  if(!b.width||!b.height)return;
  const height=Math.max(12,b.height+6);
  return {x:b.x+b.width/2,y:b.y+b.height/2,width:Math.max(height,b.width+8),height};
}
export const labelBox=(root:SVGGElement,id:string)=>framed(root.querySelector('[data-node-group-id="'+CSS.escape(id)+'"] text'));
const selectedLabel=(root:SVGGElement)=>framed(root.querySelector('.node-group[data-edit-selected] text'));

const PLAQUES='.babel-feature-plaque-shell,.babel-theta-grid-shell,.babel-pf-plate-shell,.babel-pf-morphology-shell,.babel-pf-correspondence-shell,.vr-plaque';

/** Every word, plaque and note a control should leave in view. */
export function treeInk(root:SVGGElement,except?:string) {
  return Array.from(root.querySelectorAll('.node-group text,'+PLAQUES+',[data-note-text]'))
    .filter(el=>!el.closest('defs,[opacity="0"],[data-edit-selected]') && (!except||el.closest<SVGElement>('[data-tree-note]')?.dataset.treeNote!==except))
    .map(el=>el.getBoundingClientRect());
}

/** The part of the desk the page still shows, above a phone's keyboard. */
export function clearArea(host:Host,outer:DOMRect) {
  const view=window.visualViewport;
  const box=(selector:string)=>host.current!.querySelector(selector)?.getBoundingClientRect();
  const seen=view?view.offsetTop+view.height:innerHeight;
  const top=Math.max(box('.ann-bar')?.bottom??outer.top,view?.offsetTop??0)-outer.top+4;
  const bottom=Math.min(box('[data-babel-replay-panel]')?.top??outer.bottom,seen,outer.bottom)-outer.top-8;
  return {top,bottom:Math.max(bottom,top+60),left:10,right:outer.width-10};
}

/** Where something can open beside its node and leave the most ink in view. */
export function clearSpot({width:w,height:h}:{width:number;height:number},from:Spot,area:ReturnType<typeof clearArea>,outer:DOMRect,ink:DOMRect[]) {
  const start={x:from.x-outer.left,y:from.y-outer.top};
  let best=Infinity,x=0,y=0;
  for(const gap of [12,30,56,96,140])for(const [dx,dy] of [[1,0],[-1,0],[1,-1],[-1,-1],[1,1],[-1,1],[0,-1],[0,1]]){
    const left=clamp(start.x-w/2+dx*(from.width/2+w/2+gap),area.left,area.right-w);
    const top=clamp(start.y-h/2+dy*(from.height/2+h/2+gap),area.top,Math.max(area.top,area.bottom-h));
    const covered=ink.filter(b=>b.right-outer.left>left-4&&b.left-outer.left<left+w+4&&b.bottom-outer.top>top-4&&b.top-outer.top<top+h+4).length;
    const own=Math.abs(left+w/2-start.x)<w/2+from.width/2&&Math.abs(top+h/2-start.y)<h/2+from.height/2;
    const score=covered*40+(own?1000:0)+gap;
    if(score<best){best=score;x=left;y=top;}
  }
  return {x,y};
}

/** The place a strip or an open plaque belongs to. */
export function anchorOf(root:SVGGElement,note?:TreeNote,point?:Point):Spot|undefined {
  if(note){
    const box=noteBox(note),at=camera(root,box),scale=root.getScreenCTM()!.a;
    const width=box.width*scale,height=box.height*scale;
    return {x:at.x+width/2,y:at.y+height/2,width,height};
  }
  const label=selectedLabel(root);
  if(label)return label;
  const plaque=selectedPlaque(root);
  if(plaque)return {x:plaque.x+plaque.width/2,y:plaque.y+plaque.height/2,width:plaque.width,height:plaque.height};
  if(point){
    const at=camera(root,point);
    return {x:at.x,y:at.y,width:12,height:12};
  }
}
export function selectedPlaque(root:SVGGElement) {
  const shells=Array.from(root.querySelectorAll('[data-edit-selected]'),el=>el.matches(PLAQUES)?el:el.querySelector(PLAQUES)??el.closest('g')?.querySelector(PLAQUES));
  return shells.map(el=>el?.getBoundingClientRect()).find(b=>b?.width&&b.height);
}

export type DragMode='body'|'left'|'right'|'tip';
export function dragNote(host:Host, note:TreeNote, mode:DragMode, start:ReactPointerEvent,
  show:(n?:TreeNote)=>void, commit:(n:TreeNote)=>void, tap:()=>void) {
  const root=surface(host);
  if (!root || start.button!==0) return;
  start.stopPropagation();
  start.preventDefault();
  const origin=treePoint(root,start.clientX,start.clientY);
  const initial=noteBox(note);
  const font=noteFontSize(note);
  const pointer=start.pointerId;
  // Painting the draft replaces the SVG text under the finger. Capture on a
  // stable ancestor so the browser still delivers the drag and its final lift.
  const owner=host.current!;
  owner.setPointerCapture(pointer);
  let draft:TreeNote|undefined;
  function move(event:PointerEvent) {
    if (pointer!==event.pointerId) return;
    if (!draft && Math.hypot(start.clientX-event.clientX,start.clientY-event.clientY)<4)return;
    const point=treePoint(root!,event.clientX,event.clientY);
    const dx=point.x-origin.x,dy=point.y-origin.y;
    const {tip:_old,...body}=note;
    if (mode==='body') draft={...note,x:note.x+dx,y:note.y+dy};
    else if (mode==='tip') {
      const target=nearLabel(root!,event.clientX,event.clientY,8)?.closest<SVGElement>('[data-node-group-id]')?.dataset.nodeGroupId;
      draft=point.x>=initial.x && point.x<=initial.x+initial.width && point.y>=initial.y && point.y<=initial.y+initial.height?
        body : {...body,tip:target?{...point,node:target}:point};
    } else {
      const sign=mode==='left'?-1:1;
      const width=clamp(initial.width+dx*sign,font*3,font*30);
      const {fitText:_fitText,...fixed}=note;
      draft={...fixed,width,x:note.x+sign*(width-initial.width)/2};
    }
    show(draft);
  }
  function stop(event:PointerEvent) {
    if (event.pointerId!==pointer) return;
    if (event.type==='pointercancel')return cancel();
    clear();
    // Keep the drop visible until the saved note replaces the draft.
    if (draft) commit(draft);
    else tap();
  }
  function clear(){
    if(owner.hasPointerCapture(pointer))owner.releasePointerCapture(pointer);
    window.removeEventListener('pointermove',move,true);
    window.removeEventListener('pointerup',stop,true);
    window.removeEventListener('pointercancel',stop,true);
    window.removeEventListener('blur',cancel);
  }
  function cancel(){clear();show(undefined);}
  window.addEventListener('pointermove',move,true);
  window.addEventListener('pointerup',stop,true);
  window.addEventListener('pointercancel',stop,true);
  window.addEventListener('blur',cancel);
  return clear;
}
function noteControls(root:SVGGElement,note:TreeNote) {
  const box=noteBox(note);
  // A free note's tail is pulled out from below, or from above when its strip stands there (see .ann-tip).
  const tip=tipPosition(root,note)??{x:note.x,y:box.y+box.height};
  const left=camera(root,{x:box.x,y:note.y});
  const right=camera(root,{x:box.x+box.width,y:note.y});
  const pointer=camera(root,tip);
  left.x-=8;
  right.x+=8;
  if(!note.tip)pointer.y+=9;
  // A short pointer can land directly on a side grip at overview scale.
  for(const grip of [left,right]){
    if(Math.hypot(grip.x-pointer.x,grip.y-pointer.y)<18)grip.y+=tip.y<note.y?18:-18;
  }
  const side=!note.tip?'bottom':tip.y<=box.y?'top':tip.y>=box.y+box.height?'bottom':tip.x<note.x?'left':'right';
  return {box,side,left,right,pointer};
}

export function Handles({host,note,begin,aim}:{host:Host;note:TreeNote;begin:(event:ReactPointerEvent,mode:DragMode)=>void;aim:()=>void}) {
  const controls=useRef<HTMLDivElement>(null);
  useFollow(host,(root,outer)=>{
    const {box,side,left,right,pointer}=noteControls(root,note);
    controls.current?.style.setProperty('--across',box.height*root.getScreenCTM()!.a+18+'px');
    const points=[left,right,pointer];
    const buttons=controls.current?.querySelectorAll('button');
    buttons?.forEach((el,i)=>{
      const p=points[i];
      el.style.left=p.x-outer.left+'px';
      el.style.top=p.y-outer.top+'px';
      if(i===2)el.dataset.side=side;
    });
  });
  return <div ref={controls} className="ann-handles" data-free={!note.tip||undefined}>
    {(['left','right','tip'] as const).map(mode=><button type="button" className={'ann-handle ann-'+mode}
      key={mode} onPointerDown={event=>begin(event,mode)} onClick={e=>{if(e.detail===0 && mode==='tip')aim();}}
      aria-label={mode==='tip'?'Move note tip':'Resize from '+mode}/>)}
  </div>;
}

// A ring marks a chosen label or plaque. It sits outside the SVG so an export
// never includes an editing control. An arrow is lit instead: a box around a
// long curve would frame everything beneath it.
export function Selection({host,participant,role}:{host:Host;participant?:string;role?:string}) {
  const ring=useRef<HTMLDivElement>(null);
  useFollow(host,(root,outer)=>{
    const el=ring.current;
    if(!el)return;
    const label=participant?labelBox(root,participant):selectedLabel(root);
    const b=label??(participant?undefined:selectedPlaque(root));
    el.hidden=!b;
    if(!b)return;
    const w=label?.width??b.width+8,h=label?.height??b.height+8;
    el.dataset.shape=label?'label':'plaque';
    const x=label?label.x:b.x+b.width/2,y=label?label.y:b.y+b.height/2;
    el.style.cssText='left:'+(x-outer.left-w/2)+'px;top:'+(y-outer.top-h/2)
      +'px;width:'+w+'px;height:'+h+'px';
  });
  return <div ref={ring} className="ann-selection" data-role={role} aria-hidden="true"/>;
}

/** The line being drawn from a node. It follows the pointer and takes hold of
 * a node within reach; letting go there joins the two. */
export function Thread({host,ids,role,held,onKeyDown}:{
  host:Host;ids:string[];role?:string;
  /** The node the arrow keys have reached. */
  held?:string;onKeyDown?:(event:KeyboardEvent)=>void;
}) {
  const box=useRef<HTMLDivElement>(null),pointer=useRef<{x:number;y:number}>(undefined);
  const draw=useRef<()=>void>(()=>{});
  useFollow(host,(root,outer)=>{
    draw.current=()=>{
      const el=box.current;
      if(!el)return;
      const p=pointer.current,near=held??(p&&nodeNear(root,p.x,p.y,14));
      const over=near&&!ids.includes(near)?labelBox(root,near):undefined;
      const from=labelBox(root,ids.at(-1)!),to=over??(p&&{...p,width:0,height:0});
      const path=el.querySelector('path')!,ring=el.querySelector('rect')!,tag=el.querySelector('span')!;
      el.dataset.over=over?'node':'';
      path.style.display=from&&to?'':'none';
      ring.style.display=over?'':'none';
      tag.style.display=from&&to?'':'none';
      if(!from||!to)return;
      const x1=from.x-outer.left,y1=from.y-outer.top,x2=to.x-outer.left,y2=to.y-outer.top;
      const length=Math.hypot(x2-x1,y2-y1)||1,sag=Math.min(46,length*.2);
      // Hang below, as Babel's own arrows do, and stop at the two labels.
      const mx=(x1+x2)/2,my=(y1+y2)/2+sag;
      const edge=(x:number,y:number,w:number,h:number)=>{
        const dx=mx-x,dy=my-y,f=Math.min(1,1/Math.max(Math.abs(dx)/(w/2+2),Math.abs(dy)/(h/2+2),1e-6));
        return (x+dx*f)+' '+(y+dy*f);
      };
      path.setAttribute('d','M'+edge(x1,y1,from.width,from.height)+'Q'+mx+' '+my+' '+edge(x2,y2,to.width||1,to.height||1));
      if(over)for(const [key,value] of Object.entries({x:x2-over.width/2,y:y2-over.height/2,width:over.width,height:over.height,rx:over.height/2}))ring.setAttribute(key,String(value));
      Object.assign(tag.style,{left:x2+'px',top:y2+(over?over.height/2:10)+'px'});
    };
    draw.current();
  });
  useLayoutEffect(()=>{
    box.current?.focus({preventScroll:true});
    const move=(event:PointerEvent)=>{
      if(event.pointerType==='touch'&&!event.buttons)return;
      pointer.current={x:event.clientX,y:event.clientY};
      draw.current();
    };
    window.addEventListener('pointermove',move);
    return ()=>window.removeEventListener('pointermove',move);
  },[]);
  return <div ref={box} className="ann-thread" tabIndex={-1} role="group" aria-label={role?'Choose the '+role:'Draw a relation'} onKeyDown={onKeyDown}>
    <svg aria-hidden="true"><path/><rect/></svg><span>{role}</span>
  </div>;
}
