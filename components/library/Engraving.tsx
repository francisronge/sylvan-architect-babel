import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, ChevronLeft, ChevronRight, Pencil, Plus } from 'lucide-react';
import type { Gallery } from '../../services/libraryShelf.ts';
import { ALL, FALLEN } from '../../services/libraryShelf.ts';

export function Fleuron() {
  return <svg className="lib-fleuron" aria-hidden="true" viewBox="-100 -10 200 20" fill="none" stroke="currentColor">
    {[-1,1].map(s=><g key={s} transform={`scale(${s},1)`}>
      <path d="M6 0H100M12 3H67M14 -3H67" strokeWidth=".65"/>
      <path d="M0 0 Q11 -11 19 -6 Q14 -2 0 0 M0 0 Q10 11 18 6 Q14 2 0 0" fill="currentColor"/>
    </g>)}
    <path d="M0 -8L4 0L0 8L-4 0Z" fill="currentColor"/>
  </svg>;
}

const n=(count:number)=>Array.from({length:count},(_,i)=>i);
const pt=(r:number,a:number,z=0)=>[r*Math.sin(a*Math.PI/3),r*.484*Math.cos(a*Math.PI/3)+z].join(',');
const hex=(r:number,z=0)=>n(6).map(i=>pt(r,i,z)).join(' ');

export type Illustration={src:string;folded:boolean};
export function Plate({illustration,single}:{illustration?:Illustration;single:boolean}) {
  const [print,setPrint]=useState(illustration);
  useEffect(()=>{
    // A turn to landscape can expose both pages. Keep the ink visible
    // while the full-size engraving arrives.
    if(!single&&print?.folded)void import('./frontispiece').then(setPrint).catch(()=>{});
  },[single,print]);
  return <img className="lib-plate" src={print?.src} decoding="sync" alt="" width={866} height={671} draggable={false}/>;
}

interface DirectoryProps {
  rooms:Gallery[];
  room:string;
  choose:(room:string)=>void;
  create:(room?:Gallery)=>void;
}

function numeral(number:number) {
  if(number>3999)return String(number);
  let result='';
  for(const [step,letter] of [[1000,'M'],[900,'CM'],[500,'D'],[400,'CD'],[100,'C'],[90,'XC'],[50,'L'],[40,'XL'],[10,'X'],[9,'IX'],[5,'V'],[4,'IV'],[1,'I']] as const){
    result+=letter.repeat(Math.floor(number/step));
    number%=step;
  }
  return result;
}

function Tower() {
  return <g fill="none" stroke="currentColor" strokeWidth=".68" strokeLinejoin="round">
    <polygon points={hex(34,12)} fill="#c8a876" />
    <polygon points={hex(34,10)} fill="#e6d8bb" />
    {[-1,1].map(sign=><g key={sign} transform={`scale(${sign} 1)`}>
      <path fill={sign===-1?'#decda5':'#c4ae82'} d="M0 15L29 -1V18L0 27Z"/>
      {n(3).map(k=><path key={k} d={`M0 ${k*4+17}l29 -8`}/>)}
      {n(10).map(k=><path key={k} d={`M${k*3+1} ${14-k*.84}v${11+k%2}`} strokeWidth={k%3===0?1.5:.64}/>)}
      {n(4).map(k=><path key={k} d={`M0 ${k*1.2+14}l30 -8.4M0 ${k*.9+25}l30 -8.4`}/>)}
    </g>)}
    <polygon points={hex(35,3)} fill="#eee3c8" />
    <polygon points={hex(35)} className="lib-roof" fill="#f1e3c8" strokeWidth="1.25"/>
    <polygon points={hex(30)} className="lib-trim" />
  </g>;
}
function Hall({active}:{active:boolean}) {
  return <g stroke="currentColor" fill="none" strokeWidth=".86" strokeLinejoin="round">
    {[-1,1].map(sign=><g key={sign} transform={`scale(${sign} 1)`}>
      <path d="M0 12Q10 7 31 9V-17Q12 -19 0 -13Z" fill={active?'#155244':'#94653a'}/>
      <path d="M0 8Q10 4 29 6V-18Q11 -19 0 -15Z" fill="#d8c397"/>
      <path d="M0 6Q10 1 29 4M0 4Q10 -1 29 2"/>
      <path d="M0 5Q9 -2 27 0L28 -23Q9 -26 0 -17Z" fill="#f8eed5"/>
      <path d="M0 4Q9 -2 26 -1M2 -16Q8 -21 14 -21"/>
      {n(8).map(i=><path key={i} d={`M5 ${-13+i*2}q8 -4 ${(i%3===1?13:17)} -3`} strokeWidth=".64"/>)}
    </g>)}
    <path d="M11 -22l4 -.8L14 8l-2 -2 -3 4z" fill="#9e301e" strokeWidth=".55"/>
  </g>;
}

// Six permanent places per plan. A deletion leaves an empty tower and
// an entirely empty plan is skipped. The list below always stays A–Z.
const planOf=(number:number)=>Math.floor((number-1)/6);
const towers=n(6).map(i=>{
  const a=i*Math.PI/3;
  return `translate(${Math.sin(a)*105},${-Math.cos(a)*74})`;
});

export function Directory({rooms,room,choose,create}:DirectoryProps) {
  const {plans,places,next}=useMemo(()=>{
    const places=new Map(rooms.map(r=>[r.number,r]));
    const plans=[...new Set(rooms.filter(r=>r.id!==ALL).map(r=>planOf(r.number)))].sort((a,b)=>a-b);
    if(!plans.length)plans.push(0);
    return {plans,places,next:rooms.reduce((max,r)=>Math.max(max,r.number),0)+1};
  },[rooms]);
  const [turned,turn]=useState<number>();
  const [indicated,indicate]=useState<string>();
  const hover=rooms.find(r=>r.id===indicated);
  const current=rooms.find(r=>r.id===room);
  const opened=turned!==undefined&&plans.includes(turned)?turned:current?.number?planOf(current.number):plans[0];
  // Pointing at an entry previews its plan without losing the reader's place.
  const at=hover?.number?planOf(hover.number):opened;
  const index=plans.indexOf(at);
  const multiple=plans.length>1;
  const list=useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{
    const el=list.current!;
    const shadow=()=>{
      el.toggleAttribute('data-above',el.scrollTop>1);
      el.toggleAttribute('data-below',el.scrollHeight-el.clientHeight-el.scrollTop>1);
    };
    shadow();
    el.addEventListener('scroll',shadow);
    const size=typeof ResizeObserver==='function'?new ResizeObserver(shadow):null;
    size?.observe(el);
    size?.observe(el.firstElementChild!);
    return ()=>{size?.disconnect();el.removeEventListener('scroll',shadow);};
  },[]);
  const id=useId();
  return <div className="lib-directory">
    <h2>The galleries</h2>
    <svg className="lib-plan" role="group" aria-label="Map of the galleries" viewBox="-138 -105 276 217">
      <defs>
        <g id={id}><Tower/></g>
        <mask id={id+'-ring'} maskUnits="userSpaceOnUse" x="-138" y="-105" width="276" height="217">
          <rect x="-138" y="-105" width="276" height="217" fill="white"/>
          {towers.map(location=><polygon key={location} transform={location} points={hex(35)} fill="black"/>)}
        </mask>
      </defs>
      <g stroke="currentColor" strokeWidth=".55" fill="none" mask={'url(#'+id+'-ring)'}>
        {[100,106,109,114].map(r=><polygon key={r} points={hex(r)} transform="scale(1 1.46)" strokeDasharray={r===114?'1 3':undefined}/>)}
        {n(60).map(i=>{
          const a=(i+.5)*Math.PI/30;
          return <path key={i} d={`M${Math.cos(a)*42} ${Math.sin(a)*35}L${Math.cos(a)*(i%5?46:52)} ${Math.sin(a)*(i%5?38:41)}`}/>;
        })}
        <ellipse rx="42" ry="35"/>
        <ellipse rx="50" ry="41" strokeDasharray="1 2" opacity=".84"/>
      </g>
      {towers.map((location,i)=>{
        const number=at*6+i+1;
        const g=places.get(number),active=g&&g.id===room,add=number===next;
        const action=()=>g?choose(g.id):create();
        const label=g?numeral(number):add?'+':'';
        return <g key={i} transform={location} role={g||add?'button':undefined}
          aria-label={g?'Browse '+g.name:add?'Name a gallery':undefined}
          aria-current={active?'page':undefined} tabIndex={g||add?0:undefined}
          data-indicated={g&&hover?.id===g.id||undefined}
          onPointerEnter={()=>indicate(g?.id)} onPointerLeave={()=>indicate(undefined)}
          onFocus={()=>indicate(g?.id)} onBlur={()=>indicate(undefined)}
          className={g||add?'lib-chamber':''}
          onClick={g||add?action:undefined} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();action();}}}>
          <use href={'#'+id} opacity={g||add?1:.29}/>
          {active&&<>
            <polygon points={hex(34)} fill="#155244"/>
            <polygon points={hex(30)} stroke="#ffdda0" strokeWidth=".84" fill="none"/>
            <path d="M13 -17h7l-1 24 -3 -4 -4 4z" fill="#a32d23" stroke="#762817" strokeWidth=".7"/>
          </>}
          <text x={active&&label.length>2?-4:0} y={label.length<5?5.4:3.4} textAnchor="middle"
            fontSize={Math.min(17,(active?43:56)/Math.max(1,label.length))} fill={active?'#ffe4a4':'currentColor'}>{label}</text>
          <circle r="30" fill="transparent"/>
        </g>;
      })}
      <g role="button" aria-label="Browse All trees" tabIndex={0} className="lib-chamber"
        aria-current={room===ALL?'page':undefined} color={room===ALL?'#155244':'currentColor'}
        onClick={()=>choose(ALL)} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();choose(ALL);}}}>
        <ellipse rx="42" ry="35" fill="transparent"/>
        <Hall active={room===ALL}/>
        <text y="27" textAnchor="middle" fontSize="14" fill="currentColor" fontStyle="italic">All trees</text>
      </g>
    </svg>
    {multiple&&<div className="lib-plan-turn">
      <button aria-label="Previous set of galleries" disabled={!index} onClick={()=>turn(plans[index-1])}><ChevronLeft size={18}/></button>
      <span aria-live="polite">{hover?.name??'Plan '+(index+1)+' of '+plans.length}</span>
      <button aria-label="Next set of galleries" disabled={index===plans.length-1} onClick={()=>turn(plans[index+1])}><ChevronRight size={18}/></button>
    </div>}
    <div className="lib-room-list" ref={list}><div className="lib-room-rows">
      {rooms.map(item=><div key={item.id} data-indicated={item.id===hover?.id||undefined}
        onPointerEnter={e=>{if(e.pointerType==='mouse')indicate(item.id);}} onPointerLeave={()=>indicate(undefined)}
        onFocus={()=>indicate(item.id)} onBlur={()=>indicate(undefined)}>
        <button aria-current={room===item.id?'page':undefined} onClick={()=>choose(item.id)}>
          <span aria-hidden="true">{item.id?numeral(item.number):<BookOpen size={16}/>}</span>
          <strong dir="auto">{item.name}</strong>
        </button>
        {item.id&&<button aria-label={'Edit '+item.name} onClick={()=>create(item)}><Pencil size={14}/></button>}
      </div>)}
    </div></div>
    <div className="lib-directory-actions">
      <button className="lib-inklink" onClick={()=>create()}><Plus size={15}/> New gallery</button>
      <button className="lib-fallen" onClick={()=>choose(FALLEN)}>Recently deleted</button>
    </div>
  </div>;
}

export const FIRST_ROOM={id:ALL,name:'All trees',number:0};
