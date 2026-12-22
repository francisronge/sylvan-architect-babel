import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { Point, TreeNote } from '../../services/annotations.ts';
import type { Row } from '../../services/annotationRelations.ts';
import { WritingPen } from '../library/WritingPen';
import { anchorOf, selectedPlaque, treeInk, useFollow, type Host } from './interaction';
import { camera, clamp, layoutNote, noteOutline, tipPosition } from './noteInk';

// You write on the thing itself. It comes up to reading size in its own type,
// where it stands, and settles back into the tree when you are done. Enter or
// a tap elsewhere keeps the change; Escape leaves it as it was.
const READING=17;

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

/** The part of the desk the page still shows, above a phone's keyboard. */
function clearArea(host:Host,outer:DOMRect) {
  const view=window.visualViewport;
  const box=(selector:string)=>host.current!.querySelector(selector)?.getBoundingClientRect();
  const seen=view?view.offsetTop+view.height:innerHeight;
  const top=Math.max(box('.ann-bar')?.bottom??outer.top,view?.offsetTop??0)-outer.top+6;
  const bottom=Math.min(box('[data-babel-replay-panel]')?.top??outer.bottom,seen,outer.bottom)-outer.top-8;
  return {top,bottom:Math.max(bottom,top+60),left:12,right:outer.width-12};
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
      fontSize:Math.max(READING,size)+'px',color:type.fill});
    el.style.setProperty('--from',String(size/Math.max(READING,size)));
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

const PROMPT='Write a note…';

export function NoteLens({host,note,keep,leave}:{host:Host;note:TreeNote;keep:(text:string)=>void;leave:()=>void}) {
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
    const {font,inset,box:drawn}=layoutNote({...note,text:text||PROMPT});
    const real=root.getScreenCTM()!.a*font,size=Math.min(Math.max(READING,real),(area.right-area.left)/(drawn.width/font));
    const scale=size/font,w=drawn.width*scale+1,h=drawn.height*scale;
    const at=camera(root,note);
    const target=tipPosition(root,note),tip=target&&camera(root,target);
    // It grows away from what it points at, so the words stay in sight.
    const grow=(side:'x'|'y',length:number)=>{
      const now=length*real/size,away=tip?at[side]-tip[side]:0;
      return at[side]+(Math.abs(away)>now/2?Math.sign(away)*(length-now)/2:0);
    };
    const x=clamp(grow('x',w)-outer.left,area.left+w/2,area.right-w/2);
    const y=clamp(grow('y',h)-outer.top,area.top+h/2,Math.max(area.top+h/2,area.bottom-h/2));
    Object.assign(el.style,{left:x+'px',top:y+'px'});
    el.style.setProperty('--from',String(real/size));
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

/** A plaque's own rows, written where they are read. Clearing a row takes it
 * out, and the faint row beneath is the next one. */
export function PlaqueLens({host,title,rows:initial,examples=[],fixed=false,one=false,point,keep,leave}:{
  host:Host;title:string;rows:Row[];examples?:string[];
  /** The names belong to the relation; only what they are set to changes. */
  fixed?:boolean;one?:boolean;point?:Point;
  keep:(rows:Row[])=>string|void;leave:()=>void;
}) {
  const [rows,set]=useState(initial);
  const [problem,warn]=useState('');
  const box=useRef<HTMLDivElement>(null);
  const blank=(row:Row)=>!row.value.trim()&&(fixed||!row.key.trim());
  const shown=fixed||one||rows.length>0&&blank(rows.at(-1)!)?rows:[...rows,{key:'',value:''}];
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
    el.style.setProperty('--from',String(shell?clamp(shell.height/h,.35,1):.7));
    if(!shell&&from){
      // A new plaque opens in a clear spot beside its host.
      const ink=treeInk(root);
      const start={x:from.x-outer.left,y:from.y-outer.top};
      let best=Infinity;
      for(const gap of [14,34,60,96])for(const [dx,dy] of [[1,0],[-1,0],[1,-1],[-1,-1],[1,1],[-1,1],[0,-1],[0,1]]){
        const left=clamp(start.x-w/2+dx*(from.width/2+w/2+gap),area.left,area.right-w);
        const top=clamp(start.y-h/2+dy*(from.height/2+h/2+gap),area.top,area.bottom-h);
        const covered=ink.filter(b=>b.right-outer.left>left-4&&b.left-outer.left<left+w+4&&b.bottom-outer.top>top-4&&b.top-outer.top<top+h+4).length;
        const own=Math.abs(left+w/2-start.x)<w/2+from.width/2&&Math.abs(top+h/2-start.y)<h/2+from.height/2;
        const score=covered*100+(own?1000:0)+gap;
        if(score<best){best=score;x=left;y=top;}
      }
    }
    el.style.left=clamp(x,area.left,area.right-w)+w/2+'px';
    el.style.top=clamp(y,area.top,area.bottom-h)+h/2+'px';
  });
  const change=(i:number,field:keyof Row,value:string)=>{
    warn('');
    set(shown.map((row,j)=>i===j?{...row,[field]:value}:row));
  };
  return <div ref={box} className="ann-lens ann-plaque-lens" role="group" aria-label={title} onKeyDown={event=>{
    if(event.nativeEvent.isComposing)return;
    if(event.key==='Enter'){
      event.preventDefault();
      // A new plaque with nothing on it would draw nothing.
      if([...initial,...rows].some(row=>row.value.trim()))finish.keep();
      else warn('Fill in both sides.');
    }
    if(event.key==='Escape'){event.preventDefault();event.stopPropagation();finish.leave();}
  }}>
    <h2>{title}</h2>
    {shown.map((row,i)=>{
      const next=i>=initial.length&&blank(row);
      const field=(side:keyof Row,label:string,example:string)=>
        <input aria-label={label+' '+(i+1)} placeholder={example} value={row[side]} maxLength={side==='key'?70:160}
          readOnly={fixed&&side==='key'} tabIndex={fixed&&side==='key'?-1:undefined} spellCheck={false} autoCapitalize="off" autoComplete="off" enterKeyHint="done"
          style={{width:Math.max(1,(row[side]||example).length)+.15+'ch'}} onChange={event=>change(i,side,event.target.value)}/>;
      return <div key={i} data-next={next||undefined}>[{field('key','Feature','feature')}: {field('value','Value',examples[i]??'value')}]</div>;
    })}
    {problem&&<p role="alert">{problem}</p>}
  </div>;
}
