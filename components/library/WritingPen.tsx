import { useLayoutEffect, useRef, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { minPenLength, penLength, penStroke, placePen, pose, restPen, shadow, type Nib, type WritingLine } from './penStroke.ts';
import { measureWritingLine, type WritingField } from './penCaret.ts';

// Local coordinates on pen.webp. The copper cup above the nib is the
// last light after the five arcades of the brass tower.
function Tower(){
  return <svg className="lib-tower" viewBox="0 0 84 838" preserveAspectRatio="none">
    <path d="M22.5 551v7 M42 550v7 M61.4 551v7"/>
    <path d="M26.8 583v6 M47.3 582v6 M57.1 583v6"/>
    <path d="M31.5 613v5.6 M42 612v6 M60.9 613v6"/>
    <path d="M27.7 641v5.5 M47.3 640v5.5 M56.4 641v5.5"/>
    <path d="M31.5 667v5 M42 666.7v5 M52.5 667v5"/>
    <path d="M30.2 691v9 M42 690v9 M53.7 691v9"/>
  </svg>;
}

// The eye and the centre of the chased scales, measured on the first
// 84 units of the artwork. Keep the hole in the ring open to the paper.
function Serpent(){
  return <svg className="lib-serpent" viewBox="0 0 84 84">
    <path className="lib-scales" pathLength={1} d="M39.4 20.6A21.8 21.8 0 1 0 51.6 22.5"/>
    <g transform="translate(47.8 18.8)">
      <circle r="6.6" fill="#004238" stroke="#e5ac50" strokeWidth="1.3"/>
      <path fill="#00bc84" d="M-5 0 -2-5 3-4 5 1 1 5 -4 3Z"/>
      <path fill="#81ffcd" d="M-5 0 -2-5 3-4 1-1Z"/>
      <path fill="#006651" d="M-4 3 1-1 5 1 1 5Z"/>
      <circle r="1.65" cx="-2" cy="-2.4" fill="#fffedf"/>
      <g className="lib-glint">
        <path fill="#27e7a0" d="M0-39C2-9 4-2 24 0C4 2 2 7 0 28C-2 7-4 2-24 0C-4-2-2-9 0-39Z"/>
        <path fill="#fffef1" d="M0-38C1-5 2-1 25 0C2 1 1 5 0 28C-1 5-2 1-25 0C-2-1-1-5 0-38Z"/>
        <path stroke="#a8ffe2" strokeWidth="1.2" d="M-9-11 9 11M-8 8 8-8"/>
      </g>
    </g>
  </svg>;
}

// Six leaves around the serpent echo the hexagon engraved on the book.
function Seal(){
  const circle='M0 19a19 19 0 1 1 .01 0';
  return <svg className="lib-seal" viewBox="-30 -30 60 60">
    <path className="lib-circle lib-etched" pathLength={1} d={circle}/>
    <path className="lib-circle" pathLength={1} d={circle}/>
    {[0,60,120,180,240,300].map(a=><g key={a} transform={`rotate(${a})`}>
      <path d="M-6 10.4Q-1 11 0 18Q1 11 6 10.4"/>
      <path className="lib-leaflet" d="M0 17q-4 3 0 9q4-6 0-9"/>
      <circle r="1.45" cx="10.5" cy="18.2"/>
    </g>)}
  </svg>;
}

// Let just the newly written letter darken to the paper's ink. Lighten
// affects only dark pixels. Native text, ligatures and selection stay intact.
function wetInk(sheet:HTMLElement,from:WritingLine,to:WritingLine){
  const width=Math.abs(to.x-from.x);
  if(width<1||width>to.size*1.8||Math.abs(to.y-from.y)>1)return;
  const ink=document.createElement('span');
  ink.className='lib-wet-ink';
  Object.assign(ink.style,{left:to.left+Math.min(from.x,to.x)+'px',top:to.top+to.y-.75*to.size+'px',
    width:width+'px',height:to.size+'px'});
  sheet.appendChild(ink);
  const dry=ink.animate([{opacity:0},{opacity:1,offset:.13},{opacity:.8,offset:.34},{opacity:0}],
    {duration:860,fill:'both'});
  dry.onfinish=()=>ink.remove();
}

function illuminate(el:HTMLElement,level:number){
  const pane=el.querySelectorAll('.lib-tower path')[level];
  pane.getAnimations().forEach(a=>a.cancel());
  pane.animate([{opacity:0},{opacity:1,offset:.12},{opacity:.8,offset:.37},{opacity:0}],{duration:720});
}

function spark(el:HTMLElement,close:boolean){
  const eye=el.querySelector('.lib-glint')!;
  // A fast run of letters shares a glint. Restarting it on each key
  // leaves a bright spot attached to the pen for the whole word.
  if(!eye.getAnimations().length)eye.animate([
    {opacity:0,transform:'rotate(-24deg) scale(.18)'},
    {opacity:1,transform:'rotate(-11deg) scale(1)',offset:.25},
    {opacity:.74,transform:'rotate(5deg) scale(.66)',offset:.49},
    {opacity:0,transform:'rotate(21deg) scale(.1)'},
  ],{duration:520});
  const scales=el.querySelector('.lib-scales')!;
  if(!scales.getAnimations().length)scales.animate([
    {opacity:0,strokeDashoffset:.16},{opacity:1,offset:.18},{opacity:.92,offset:.74},
    {opacity:0,strokeDashoffset:-1},
  ],{duration:610,easing:'ease-in-out'});
  if(!close)return;
  const thread=el.querySelector('.lib-inlay')!;
  thread.getAnimations().forEach(a=>a.cancel());
  thread.animate([
    {transform:'translateY(0)',opacity:0},{opacity:1,offset:.2},
    {transform:'translateY(-720%)',opacity:0},
  ],{duration:430,easing:'ease-in-out'});
  const seal=el.querySelector('.lib-seal')!;
  seal.getAnimations().forEach(a=>a.cancel());
  seal.animate([
    {opacity:0,transform:'scale(.52) rotate(-24deg)',strokeDashoffset:1},
    {opacity:1,offset:.22},{strokeDashoffset:0,transform:'scale(1) rotate(0)',offset:.42},
    {opacity:.92,offset:.58},{opacity:0,transform:'scale(1.12) rotate(8deg)',strokeDashoffset:0},
  ],{duration:1050,delay:190});
}

export function WritingPen({field,empty}:{field:RefObject<WritingField|null>;empty:boolean}) {
  const nib=useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{
    const input=field.current,el=nib.current;
    if(!input||!el)return;
    const shade=el.querySelector<HTMLElement>('.lib-pen-shadow')!;
    const motion=matchMedia('(prefers-reduced-motion: reduce)');
    const line=document.createElement('div'),sheet=document.createElement('div');
    line.style.cssText='position:fixed;top:0;left:0;height:0;overflow:hidden;visibility:hidden;pointer-events:none';
    line.setAttribute('aria-hidden','true');
    sheet.setAttribute('aria-hidden','true');
    sheet.style.display='contents';
    document.body.append(line,sheet);
    const life=new AbortController();
    const opts={signal:life.signal};
    let frame=0,level=0,pause=0,resting=false,writing=false;
    let letters:string[]=[];
    let previous:{line:WritingLine;tip:Nib}|undefined;
    let flight:Animation[]=[];
    const update=()=>{
      frame=0;
      // Establish the first stroke's starting point while the pen is
      // hidden. A focused search or a reopened note is still for reading.
      if(!input.value)writing=false;
      const mark=document.activeElement===input&&!motion.matches ? measureWritingLine(input,line) : undefined;
      const reach=penLength(window.visualViewport?.width??innerWidth,innerHeight);
      const to=mark&&(resting
        ? restPen(input.clientWidth,input.clientHeight,line.scrollHeight-input.scrollTop,reach,mark.rtl)
        : placePen(mark,reach));
      const typed=letters;
      const stroke=typed.at(-1)??'';
      letters=[];
      el.classList.toggle('is-writing',writing&&!!to&&to.length>=minPenLength);
      el.classList.toggle('is-resting',writing&&!!mark&&resting);
      if(!mark||!to||to.length<minPenLength){
        flight.forEach(a=>a.cancel());
        previous=undefined;
        sheet.replaceChildren();
        if(motion.matches)el.getAnimations({subtree:true}).forEach(a=>a.cancel());
        return;
      }
      const current=previous?.line;
      const last=previous?.tip;
      previous={line:mark,tip:to};
      const paperMoved=!current||current.top!==mark.top||current.left!==mark.left;
      const moved=last&&(last.x!==to.x||last.y!==to.y||last.angle!==to.angle||last.length!==to.length);
      if(!stroke&&!moved&&!paperMoved)return;
      if(paperMoved||Math.abs(current.y-mark.y)>.6*mark.size)sheet.replaceChildren();

      if(writing&&last&&(moved||stroke)){
        const style=getComputedStyle(el);
        const matrix=new DOMMatrix(style.transform);
        const from={x:matrix.e,y:matrix.f,angle:Math.atan2(matrix.b,matrix.a),
          length:parseFloat(style.height)*Math.hypot(matrix.a,matrix.b)};
        const {frames,duration}=penStroke(from,last,to,mark.size,stroke,resting);
        const start=getComputedStyle(shade).transform;
        flight.forEach(a=>a.cancel());
        flight=[
          el.animate(frames.map(({offset,transform})=>({offset,transform})),{duration}),
          shade.animate(frames.map(({offset,shadow})=>({offset,transform:offset ? shadow : start})),{duration}),
        ];
      }
      el.style.left=mark.left+'px';
      el.style.top=mark.top+'px';
      el.style.height=to.length+'px';
      // The steepest poses shorten the pen more than they narrow it.
      el.style.setProperty('--barrel',String(Math.min(1.32,Math.max(1,.65*reach/to.length))));
      el.style.transform=pose(to);
      shade.style.transform=shadow(to.angle,0,resting ? 1 : 0);
      const ink=typed.filter(key=>key.trim());
      if(ink.length){
        if(current)wetInk(sheet,current,mark);
        for(const _key of ink){
          illuminate(el,level);
          level=(level+1)%6;
        }
        spark(el,ink.some(key=>/[.!?。！？؟]$/u.test(key)));
      }
    };
    function move(){if(!frame)frame=requestAnimationFrame(update);}
    const write=()=>{
      clearTimeout(pause);
      resting=false;
      if(writing&&input.value&&!motion.matches){
        if(input instanceof HTMLInputElement){
          // A search has no spare rule to rest on. Leave the query
          // and the results clear until the next edit.
          pause=window.setTimeout(()=>{writing=false;move();},1350);
        }else if(input.rows>1){
          pause=window.setTimeout(()=>{resting=true;move();},1800);
        }
      }
      move();
    };
    input.addEventListener('input',event=>{
      const {data,isComposing}=event as InputEvent;
      writing=!!input.value;
      if(!isComposing&&data&&data.length<=3)letters.push(data);
      else {letters=[];sheet.replaceChildren();}
      write();
    },opts);
    for(const name of ['focus','select','keyup','pointerup'])input.addEventListener(name,write,opts);
    input.addEventListener('blur',()=>{clearTimeout(pause);writing=false;resting=false;move();},opts);
    input.addEventListener('scroll',move,opts);
    document.addEventListener('selectionchange',move,opts);
    window.addEventListener('resize',move,opts);
    window.addEventListener('scroll',move,{...opts,capture:true});
    window.visualViewport?.addEventListener('resize',move,opts);
    window.visualViewport?.addEventListener('scroll',move,opts);
    const size=typeof ResizeObserver==='undefined'?null:new ResizeObserver(move);
    size?.observe(input);
    document.fonts.addEventListener('loadingdone',move,opts);
    motion.addEventListener('change',move,opts);
    update();
    return ()=>{life.abort();size?.disconnect();line.remove();sheet.remove();cancelAnimationFrame(frame);clearTimeout(pause);};
  },[field]);
  // The prompt returns in the same commit that clears the value.
  // Keep the invisible nib positioned for the next stroke.
  return createPortal(<div aria-hidden="true" data-empty={empty||undefined} className="lib-pen" ref={nib}>
    <span className="lib-pen-shadow"/>
    <i>
      <Tower/>
      <span className="lib-inlay"/>
      <Serpent/>
      <Seal/>
    </i>
  </div>,document.body);
}
