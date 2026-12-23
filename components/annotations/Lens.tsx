import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { Check, X } from 'lucide-react';
import type { Point, TreeNote } from '../../services/annotations.ts';
import type { Row } from '../../services/annotationRelations.ts';
import { WritingPen } from '../library/WritingPen';
import { anchorOf, clearArea, clearSpot, labelBox, selectedPlaque, treeInk, useFollow, type Host } from './interaction';
import { camera, clamp, layoutNote, noteOutline, tipPosition } from './noteInk';

// You write on the thing itself, where it stands, in its own type and at its
// own size. Only lettering too small to read is brought up to a legible one.
// Enter or a tap elsewhere keeps the change; Escape leaves it as it was.
// Under 16px a phone would zoom the page to the field.
const legible=()=>matchMedia('(pointer:coarse)').matches?16:12;

type Finish={keep:()=>void;leave:()=>void};

/** Keeps the change when the writing loses the focus, once. */
function useFinish(ref:RefObject<HTMLElement|null>,{keep,leave}:Finish) {
  const done=useRef(false);
  const finish=(act:()=>void)=>{if(!done.current){done.current=true;act();}};
  const latest=useRef(()=>{});
  useEffect(()=>{latest.current=()=>finish(keep);});
  // Closed from outside, it leaves; a field taken off the page also loses its focus.
  useLayoutEffect(()=>{done.current=false;return ()=>{done.current=true;};},[]);
  useEffect(()=>{
    const el=ref.current;
    if(!el)return;
    const out=(event:FocusEvent)=>{
      // Leaving the window is not leaving the note.
      if(!el.contains(event.relatedTarget as Node|null)&&document.hasFocus())latest.current();
    };
    el.addEventListener('focusout',out);
    return ()=>el.removeEventListener('focusout',out);
  },[ref]);
  return {
    keep:()=>finish(keep),leave:()=>finish(leave),
    /** The change was refused, so the writing goes on. */
    again:()=>{done.current=false;},
  };
}

function useLens(host:Host,ref:RefObject<HTMLElement|null>,place:(root:SVGGElement,outer:DOMRect)=>void) {
  useFollow(host,place,ref);
  const latest=useRef(place);
  useEffect(()=>{latest.current=place;});
  useEffect(()=>{
    const view=window.visualViewport;
    const sync=()=>{
      const svg=host.current?.querySelector<SVGSVGElement>('svg[data-babel-tree]');
      const root=svg?.querySelector<SVGGElement>(':scope > g');
      if(root)latest.current(root,host.current!.getBoundingClientRect());
    };
    view?.addEventListener('resize',sync);
    view?.addEventListener('scroll',sync);
    return ()=>{view?.removeEventListener('resize',sync);view?.removeEventListener('scroll',sync);};
  },[host]);
}

export function LabelLens({host,name,initial,keep,leave}:{
  host:Host;name:string;initial:string;keep:(text:string)=>void;leave:()=>void;
}) {
  const [text,write]=useState(initial);
  const box=useRef<HTMLDivElement>(null),field=useRef<HTMLInputElement>(null);
  const finish=useFinish(box,{leave,keep:()=>text.trim()&&text.trim()!==initial?keep(text.trim()):leave()});
  useLayoutEffect(()=>{field.current!.focus({preventScroll:true});field.current!.select();},[]);
  useLens(host,box,(root,outer)=>{
    const el=box.current,ink=root.querySelector('.node-group[data-edit-selected] text');
    if(!el||!ink)return;
    const type=getComputedStyle(ink),at=ink.getBoundingClientRect(),area=clearArea(host,outer);
    const size=parseFloat(type.fontSize)*root.getScreenCTM()!.a;
    Object.assign(el.style,{fontFamily:type.fontFamily,fontStyle:type.fontStyle,fontWeight:type.fontWeight,
      fontSize:Math.max(legible(),size)+'px',color:type.fill});
    const {offsetWidth:w,offsetHeight:h}=el;
    el.style.left=clamp(at.x+at.width/2-outer.left,area.left+w/2,area.right-w/2)+'px';
    el.style.top=clamp(at.y+at.height/2-outer.top,area.top+h/2,area.bottom-h/2)+'px';
  });
  return <div ref={box} className="ann-lens ann-label-lens">
    <span aria-hidden="true">{text||' '}</span>
    <input ref={field} aria-label={name} value={text} maxLength={160} dir="auto" autoComplete="off" autoCapitalize="off" spellCheck={false}
      enterKeyHint="done" onChange={event=>write(event.target.value)} onKeyDown={event=>{
        if(event.nativeEvent.isComposing)return;
        if(event.key==='Enter'){event.preventDefault();finish.keep();}
        if(event.key==='Escape'){event.preventDefault();event.stopPropagation();finish.leave();}
      }}/>
  </div>;
}

const PROMPT='Note';

/** Where a new note was put down. Its first line stays there, and it grows to this side and up or down. */
export type Pin=Point & {side:-1|1;down:-1|1};
export const pinned=(note:TreeNote,{x,y,side,down}:Pin,{width,height}:{width:number;height:number},line:number):TreeNote=>
  ({...note,x:x+side*width/2,y:y+down*(height-line)/2});

export function NoteLens({host,note,pin,keep,leave}:{host:Host;note:TreeNote;pin?:Pin;keep:(text:string)=>void;leave:()=>void}) {
  const [text,write]=useState(note.text);
  const box=useRef<HTMLDivElement>(null),field=useRef<HTMLTextAreaElement>(null),outline=useRef<SVGPathElement>(null);
  const finish=useFinish(box,{leave,keep:()=>text.trim()&&text.trim()!==note.text?keep(text.trim()):leave()});
  useLayoutEffect(()=>{
    const el=field.current!;
    el.focus({preventScroll:true});
    el.setSelectionRange(el.value.length,el.value.length);
  },[]);
  useLens(host,box,(root,outer)=>{
    const el=box.current,area=clearArea(host,outer);
    if(!el||!field.current)return;
    // The drawn note's own line breaks, at reading size.
    const {font,inset,line,box:drawn}=layoutNote({...note,text:text||PROMPT});
    const real=root.getScreenCTM()!.a*font,size=Math.min(Math.max(legible(),real),(area.right-area.left)/(drawn.width/font));
    const scale=size/font,w=drawn.width*scale+1,h=drawn.height*scale;
    const at=camera(root,pin?pinned(note,pin,{width:w/real*font,height:h/real*font},line*size/real):note);
    const target=tipPosition(root,note),tip=target&&camera(root,target);
    // It grows away from what it points at, so the words stay in sight.
    const grow=(side:'x'|'y',length:number)=>{
      const now=length*real/size,away=tip?at[side]-tip[side]:0;
      return at[side]+(!pin&&Math.abs(away)>now/2?Math.sign(away)*(length-now)/2:0);
    };
    const x=clamp(grow('x',w)-outer.left,area.left+w/2,area.right-w/2);
    const y=clamp(grow('y',h)-outer.top,area.top+h/2,Math.max(area.top+h/2,area.bottom-h/2));
    Object.assign(el.style,{left:x+'px',top:y+'px'});
    outline.current!.setAttribute('d',noteOutline({x:-w/2,y:-h/2,width:w,height:h},size,
      tip&&{x:tip.x-outer.left-x,y:tip.y-outer.top-y}));
    outline.current!.style.strokeWidth=String(Math.max(1,size*.067));
    Object.assign(field.current.style,{width:w+'px',height:h+'px',fontSize:size+'px',padding:`${size*.4}px ${inset*scale-1}px 0 ${inset*scale}px`});
  });
  return <div ref={box} className="ann-lens ann-note-lens">
    <svg aria-hidden="true"><path ref={outline}/></svg>
    <textarea ref={field} aria-label="Note text" placeholder={PROMPT} rows={1} maxLength={2000} dir="auto" value={text} enterKeyHint="done"
      onChange={event=>write(event.target.value)} onKeyDown={event=>{
        if(event.nativeEvent.isComposing)return;
        if(event.key==='Enter'&&!event.shiftKey){event.preventDefault();finish.keep();}
        if(event.key==='Escape'){event.preventDefault();event.stopPropagation();finish.leave();}
      }}/>
    <WritingPen field={field} empty={!text}/>
  </div>;
}

/** A plaque's own rows, written where they are read. Clearing a row takes it out. */
export function PlaqueLens({host,title,rows:initial,examples=[],fixed=false,drawing=false,about=[],point,keep,leave}:{
  host:Host;title:string;rows:Row[];examples?:string[];
  /** The names belong to the relation; only what they are set to changes. */
  fixed?:boolean;
  /** Its plaque is on its way to the tree. */
  drawing?:boolean;
  /** The nodes it is about, which it leaves in view. */
  about?:string[];point?:Point;
  keep:(rows:Row[])=>string|void;leave:()=>void;
}) {
  const [rows,set]=useState(()=>initial.length?initial:[{key:'',value:''}]);
  const [problem,warn]=useState('');
  const box=useRef<HTMLDivElement>(null);
  const blank=(row:Row)=>!row.value.trim()&&(fixed||!row.key.trim());
  const finish=useFinish(box,{leave,keep:()=>{
    const clean=rows.filter(row=>!blank(row)).map(({key,value})=>({key:key.trim(),value:value.trim()}));
    if(!clean.length&&!initial.some(row=>row.value)||JSON.stringify(clean)===JSON.stringify(initial))return leave();
    const wrong=clean.some(row=>!row.key||!row.value)||fixed&&clean.length<rows.length?'Fill in both sides.':keep(clean);
    if(wrong){warn(wrong);finish.again();}
  }});
  useLayoutEffect(()=>{
    const fields=[...box.current!.querySelectorAll('input')];
    // What a plaque already says is what gets corrected; an empty one starts at its first blank.
    const first=initial[0]?.value?fields[1]:fields.find(el=>!el.value);
    first?.focus({preventScroll:true});
    first?.select();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- where the writing starts, once
  },[]);
  useLens(host,box,(root,outer)=>{
    const el=box.current;
    if(!el)return;
    const area=clearArea(host,outer),shell=selectedPlaque(root),from=anchorOf(root,undefined,point);
    const {offsetWidth:w,offsetHeight:h}=el;
    let x=(shell?shell.x+shell.width/2:from?.x??outer.left+outer.width/2)-outer.left-w/2;
    let y=(shell?shell.y+shell.height/2:from?.y??outer.top+outer.height/2)-outer.top-h/2;
    // A plaque drawn before the relation is kept stands where it will stand.
    if(!shell&&from)({x,y}=clearSpot({width:w,height:h},from,area,outer,treeInk(root)));
    // It is larger than its plaque, so it grows from whichever side of it leaves those nodes in view.
    else if(shell){
      const nodes=about.flatMap(id=>labelBox(root,id)??[]),half=shell.width/2,tall=shell.height/2;
      const covers=(left:number,top:number)=>nodes.reduce((sum,n)=>{
        const across=Math.min(left+w,n.x-outer.left+n.width/2)-Math.max(left,n.x-outer.left-n.width/2);
        const down=Math.min(top+h,n.y-outer.top+n.height/2)-Math.max(top,n.y-outer.top-n.height/2);
        return sum+(across>0&&down>0?across*down:0);
      },0);
      const cx=x+w/2,cy=y+h/2;
      [x,y]=[[x,y],[cx+half-w,y],[cx-half,y],[x,cy-tall],[x,cy+tall-h],[cx+half-w,cy-tall],[cx-half,cy-tall],[cx+half-w,cy+tall-h],[cx-half,cy+tall-h]]
        .map(([left,top])=>[clamp(left,area.left,area.right-w),clamp(top,area.top,area.bottom-h)])
        .reduce((best,spot)=>covers(spot[0],spot[1])<covers(best[0],best[1])?spot:best);
    }
    el.style.left=clamp(x,area.left,area.right-w)+w/2+'px';
    el.style.top=clamp(y,area.top,area.bottom-h)+h/2+'px';
  });
  // A new relation is still being laid out. Give its plaque a moment to stand somewhere, then open and drift over to it.
  const [ready,open]=useState(!drawing);
  const [settled,settle]=useState(!drawing);
  useEffect(()=>{
    if(settled)return;
    const started=performance.now();
    let id=requestAnimationFrame(function look(){
      const root=host.current?.querySelector<SVGGElement>('svg[data-babel-tree]>g');
      const waited=performance.now()-started,drawn=!!root&&!!selectedPlaque(root);
      if(drawn||waited>160)open(true);
      if(drawn&&waited<=160||waited>1200)settle(true);
      else id=requestAnimationFrame(look);
    });
    return ()=>cancelAnimationFrame(id);
  },[host,settled]);
  const change=(i:number,field:keyof Row,value:string)=>{
    warn('');
    set(rows.map((row,j)=>i===j?{...row,[field]:value}:row));
  };
  return <div ref={box} className="ann-lens ann-plaque-lens" data-drawing={!ready||undefined} data-settling={ready&&!settled||undefined} role="group" aria-label={title} onKeyDown={event=>{
    if(event.nativeEvent.isComposing)return;
    if(event.key==='Enter'){
      event.preventDefault();
      // A new plaque with nothing on it would draw nothing.
      if([...initial,...rows].some(row=>row.value.trim()))finish.keep();
      else warn('Fill in both sides.');
    }
    if(event.key==='Escape'){event.preventDefault();event.stopPropagation();finish.leave();}
  }}>
    <h2>{title}<span><button type="button" aria-label="Cancel" onClick={finish.leave}><X size={15}/></button>
      <button type="button" aria-label="Keep" onClick={finish.keep}><Check size={15}/></button></span></h2>
    {rows.map((row,i)=>{
      const field=(side:keyof Row,label:string,example:string)=>
        <input aria-label={label+' '+(i+1)} placeholder={example} value={row[side]} maxLength={side==='key'?70:160}
          readOnly={fixed&&side==='key'} tabIndex={fixed&&side==='key'?-1:undefined} spellCheck={false} autoCapitalize="off" autoComplete="off" enterKeyHint="done"
          style={{width:Math.max(1,(row[side]||example).length)+.15+'ch'}} onChange={event=>change(i,side,event.target.value)}/>;
      return <div key={i}>[{field('key','Feature','feature')}: {field('value','Value',examples[i]??'value')}]</div>;
    })}
    {!fixed&&!blank(rows.at(-1)!)&&<button type="button" onClick={event=>{
      const lines=event.currentTarget.parentElement!;
      set([...rows,{key:'',value:''}]);
      requestAnimationFrame(()=>[...lines.querySelectorAll<HTMLInputElement>('[aria-label^=Feature]')].at(-1)?.focus());
    }}>+ feature</button>}
    {problem&&<p role="alert">{problem}</p>}
  </div>;
}
