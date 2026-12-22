import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { Check, ChevronDown, ChevronLeft, ChevronRight, Feather, Search, X } from 'lucide-react';
import { ALL, FALLEN, titleOf, type Book, type Gallery } from '../../services/libraryShelf.ts';
import { Directory, Fleuron, Plate, type Illustration } from './Engraving';
import { Leaf } from './Folio';
import { WritingPen } from './WritingPen';
import { PagePress, type PrintedPage } from './SavedBook';
import { turnPage } from './turnPage';
import { useBookSearch } from './useBookSearch';
import type { ReadingLayout } from './scene/layout';
import type { LibraryLookup } from '../../hooks/useTreeBank';

type Bookmark=Pick<LibraryLookup,'id'|'index'|'room'|'query'>;
type Opening='keyboard'|'direct'|'walk';
export interface CatalogueProps {
  books: Book[];
  illustration?:Illustration;
  rooms: Gallery[];
  room: string;
  choose: (id:string)=>void;
  create: (room?:Gallery)=>void;
  read: (book:Book,position:Bookmark,via:Opening,page?:PrintedPage)=>void;
  printed?:{id:string;workHash?:string};
  walk:boolean;
  loading: boolean;
  readingNow: boolean;
  emptyHint?: string;
  // A query typed during loading has no selected volume yet.
  bookmark?:Bookmark|string;
  visit: (room:string)=>void;
  layout: ReadingLayout;
  selected: Set<string> | null;
  select: (items:Set<string>|null)=>void;
  map: boolean;
  showMap: (show:boolean)=>void;
  choosing?: boolean;
  preparing?: string;
  backups?:()=>void;
}
const INTRO='babel.library.bindingGuide';
function firstCatalogue(){
  try{return !localStorage.getItem(INTRO);}catch{return true;}
}
// Every date in the Library reads the same way, as in the printed books (credit.ts).
const date=new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short'});
const month=new Intl.DateTimeFormat('en-GB',{month:'short',year:'numeric'});
function period(first:Book,last:Book) {
  const a=Date.parse(first.removedAt??first.updatedAt), b=Date.parse(last.removedAt??last.updatedAt);
  if(!Number.isFinite(a)||!Number.isFinite(b))return '';
  return month.formatRange(new Date(Math.min(a,b)),new Date(Math.max(a,b)));
}
const clock=new Intl.DateTimeFormat('en-GB',{hour:'numeric',minute:'2-digit',second:'2-digit'});
const stamp=(s:string)=>Number.isFinite(Date.parse(s))?date.format(new Date(s)):'';

// In the single-page view the previous list belongs only to the impression
// made as the book closes. Keep its type out of the live catalogue.
function Register({ single, children }: { single: boolean; children: ReactNode }) {
  const [sheet, setSheet] = useState<HTMLTemplateElement | null>(null);
  const page = <div className="lib-register">{children}</div>;
  if (!single) return page;
  return <>
    <template ref={setSheet} data-facing-page="" />
    {sheet && createPortal(page, sheet.content)}
  </>;
}

export function Catalogue({books,illustration,rooms,room,choose,create,read,printed,walk,visit,selected,select,map,showMap,layout,choosing,preparing,bookmark,backups,readingNow,loading,emptyHint}:CatalogueProps) {
  const field=useRef<HTMLInputElement>(null);
  const instructions=useId();
  const [firstVisit]=useState(firstCatalogue);
  const [cursor,point]=useState<string>();
  const here=typeof bookmark==='object'&&bookmark.room===room?bookmark:undefined;
  const [query,setQuery]=useState(typeof bookmark==='string'?bookmark:here?.query??'');
  const [position,setPage]=useState<Bookmark|number>(here??0);
  const {pool,term,pending,failed,reason}=useBookSearch(books,room,query);
  // A normal visit prints during the walk. For a shortcut, leave the
  // catalogue usable until the selected edition has ink on its first page.
  const [request,order]=useState<{book:Book;via:Opening}>();
  const opening=request&&readingNow&&!map&&!selected&&!choosing?
    pool.find(b=>b.id===request.book.id&&b.workHash===request.book.workHash):undefined;
  useEffect(()=>{if(request&&!opening)order(undefined);},[request,opening]);
  const repeated=useMemo(()=>{
    const seen=new Set<string>(),duplicates=new Set<string>();
    for(const book of books){
      const title=titleOf(book);
      if(seen.has(title))duplicates.add(title);
      seen.add(title);
    }
    return duplicates;
  },[books]);
  function detail(book:Book){
    const why=reason(book);
    if(why)return why;
    if(!repeated.has(titleOf(book)))return;
    const time=Number.isFinite(Date.parse(book.updatedAt))?clock.format(new Date(book.updatedAt)):null;
    const place=book.gallery&&rooms.find(r=>r.id===book.gallery)?.name;
    return [time,place,book.stageCount+(book.stageCount===1?' stage':' stages')].filter(Boolean).join(' · ');
  }
  const active=cursor?pool.findIndex(b=>b.id===cursor):-1;
  const index=active>=0?active:typeof position==='number'?position:pool.findIndex(b=>b.id===position.id);
  const page=index<0&&typeof position!=='number'?position.index:index;
  const reading=room===FALLEN?{name:'Recently deleted',id:FALLEN}:rooms.find(item=>item.id===room)??rooms[0];
  const sheet=useRef<HTMLDivElement>(null);
  const [count,setCount]=useState(5);
  // Two lines plus half a line of leading on a spread. Keep the compact
  // register and its finger targets when there is only one leaf in view.
  useLayoutEffect(()=>{
    if(typeof ResizeObserver==='undefined')return;
    const node=sheet.current!;
    const capacity=(height:number)=>{
      const body=parseFloat(getComputedStyle(node).fontSize);
      const row=layout.single?Math.max(40,2.5*body):Math.max(36,(body>14?2.72:2.5)*body);
      return height>0?Math.max(1,Math.floor(height/row)):0;
    };
    // A shortcut can expose this page before the first resize delivery.
    // Measure in paper coordinates, independent of the cover's transform.
    let rows=capacity(parseFloat(getComputedStyle(node).height));
    if(rows)setCount(rows);
    const observer=new ResizeObserver(([{contentRect}])=>{
      const next=capacity(contentRect.height);
      if(!next||next===rows)return;
      rows=next;
      // ResizeObserver runs just before paint. A deferred render would
      // squeeze the old list into the new space for one frame.
      flushSync(()=>setCount(next));
    });
    observer.observe(node);
    return ()=>observer.disconnect();
  },[layout.single]);
  // The engraved frontispiece faces the first recto. Subsequent turns
  // reveal two new leaves except when reading one leaf at a time.
  const {single}=layout;
  const leaves=Math.ceil(pool.length/count);
  const last=Math.max(0,single?leaves-1:Math.floor(leaves/2));
  const spread=map?0:Math.min(single?Math.floor(page/count):Math.ceil(Math.floor(page/count)/2),last);
  const first=(n:number)=>Math.max(0,single?n:n*2-1)*count;
  const verso=spread>0;
  const left=first(single?spread-1:spread);
  const right=first(spread)+(verso&&!single?count:0);
  // The footer counts turns. Each leaf identifies its own entries, even
  // on the last spread when the right leaf may be empty.
  const numbers=(start:number)=>{
    const end=Math.min(start+count,pool.length);
    if(start>=end)return;
    return start+1===end?end:(start+1)+'–'+end;
  };
  const dates=last>=2?period(pool[first(spread)],pool[Math.min(pool.length,first(spread+1))-1]):'';
  const allTrees=books.length>0&&reading.id===ALL&&!choosing&&!selected;
  const offerBackup=backups&&allTrees&&!term;
  const introduction=firstVisit&&allTrees&&!term&&!spread&&!map&&!loading;
  const spare=count-pool.length;
  const illustrated=introduction&&spare>=2;
  useEffect(()=>{
    if(!introduction||!readingNow)return;
    try{localStorage.setItem(INTRO,'1');}catch{ /* No preferences in some private windows. */ }
  },[introduction,readingNow]);
  const find=(text:string)=>{order(undefined);setQuery(text);setPage(0);point(undefined);};
  const change=(id:string,keepQuery=false)=>{
    choose(id);showMap(false);find(keepQuery?query:'');select(null);
  };
  function open(book:Book,via:Opening,page?:PrintedPage){
    order(undefined);
    read(book,{id:book.id,query,room,index:pool.indexOf(book)},via,page);
  }
  function take(book:Book,keyboard=false) {
    if(preparing)return;
    if(!selected) {
      const via=keyboard?'keyboard':term||!walk||matchMedia('(prefers-reduced-motion: reduce)').matches?'direct':'walk';
      const cached=book.workHash&&book.id===printed?.id&&book.workHash===printed.workHash;
      if(via!=='walk'&&!choosing&&!cached)order({book,via});
      else open(book,via);
      return;
    }
    const next=new Set(selected);
    if(next.has(book.id))next.delete(book.id);else next.add(book.id);
    select(next);
  }
  function navigate(e:KeyboardEvent<HTMLInputElement>){
    if(e.nativeEvent.isComposing||e.altKey||e.metaKey||e.ctrlKey||e.shiftKey)return;
    if(e.key==='Escape'&&query){e.preventDefault();find('');return;}
    if(!pool.length||preparing)return;
    const start=first(spread);
    let next=active;
    switch(e.key){
      case 'Enter':take(pool[active>=0?active:start],true);break;
      case 'ArrowDown':next=active<0?start:Math.min(pool.length-1,active+1);break;
      case 'ArrowUp':next=(active<0?start:active)-1;if(next<0)next=pool.length-1;break;
      case 'PageDown':next=first(Math.min(last,spread+1));break;
      case 'PageUp':next=first(Math.max(0,spread-1));break;
      default:return;
    }
    e.preventDefault();
    if(e.key!=='Enter'){
      order(undefined);
      showMap(false);
      point(pool[next].id);
      setPage(next);
    }
  }
  const feedback=opening?'Opening '+titleOf(opening):loading?'Opening the Library':pending?'Searching…':active>=0?
    [titleOf(pool[active]),detail(pool[active]),(active+1)+' of '+pool.length].filter(Boolean).join(', '):pool.length+(pool.length===1?' tree':' trees');
  const entries=(start:number)=><ol key={spread+'-'+room} start={start+1} style={{gridTemplateRows:`repeat(${count}, 1fr)`}}>
          {pool.slice(start,start+count).map((book,i)=>{
            const info=detail(book);
            return <li key={book.id}>
            <button className="lib-title" onClick={event=>take(book,event.detail===0)}
              data-cursor={(opening?opening===book:active===start+i)||undefined} aria-busy={opening===book||undefined}
              disabled={!!preparing} aria-label={(choosing?'Edit ':selected?'Select ':'Read ')+titleOf(book)}
              aria-current={typeof position!=='number'&&position.id===book.id?'location':undefined}
              aria-description={info} aria-pressed={selected?selected.has(book.id):undefined} title={titleOf(book)}>
              {selected?<span className="lib-check">{selected.has(book.id)&&<Check size={14}/>}</span>:<em>{start+i+1}.</em>}
              <span className="lib-entry">
                <span dir="auto" className="lib-row-title">{titleOf(book)}</span>
                {info&&<span className="lib-match" dir="auto">{info}</span>}
              </span>
              <span className="lib-leader"/>
              {book.id===preparing?<i role="status">Preparing…</i>:<time dateTime={book.removedAt??book.updatedAt}>{stamp(book.removedAt??book.updatedAt)}</time>}
            </button>
          </li>;})}
        </ol>;
  const jump=(n:number)=>{order(undefined);showMap(false);point(undefined);setPage(first(n));};
  // Blurring search hides the keyboard and repaginates the catalogue,
  // sometimes putting the next result straight back on the first page.
  function keepSearch(e:MouseEvent<HTMLButtonElement>){
    if(document.activeElement===field.current&&e.currentTarget.closest('[data-keyboard]'))e.preventDefault();
  }
  const turn=(button:HTMLButtonElement,n:number)=>{
    turnPage(button,n>spread,()=>jump(n));
  };
  // On short pages the link moves out of the running header and
  // becomes a back arrow beside the gallery picker.
  const back=reading.id!==ALL&&<button className="lib-inklink" title="All trees" onClick={()=>change(ALL)}>
    <ChevronLeft size={14} aria-hidden="true"/>All trees
  </button>;
  return <>
    {opening&&request&&<PagePress key={opening.id} book={opening} ready={page=>open(opening,request.via,page)}
      failed={()=>open(opening,request.via)}/>}
    <Leaf left heading={verso?reading.name:"The Library of Babel"} numero={verso?numbers(left):"i"} show={map}>
      {map?<Directory rooms={rooms} room={reading.id} choose={change} create={create}/>:verso?<Register single={single}>
        <Fleuron/>
        <div className="lib-contents">{entries(left)}</div>
        <button className="lib-inklink" onClick={()=>find(query)}>Frontispiece</button>
      </Register>:<div className="lib-frontispiece">
        <Fleuron/>
        <h2>Catalogue <em>of catalogues</em></h2>
        <Plate illustration={illustration} single={single}/>
        {choosing?<em>Annotations</em>:<button onClick={()=>showMap(true)}>The galleries <ChevronRight size={15}/></button>}
        <Fleuron/>
      </div>}
    </Leaf>
    <Leaf back={back} heading={dates||(back?'':'Syntax Trees')} numero={last?numbers(right):1} show={!map}>
      <div className="lib-list-heading">
        {back}
        {choosing?<h2>Choose an original</h2>:<div className="lib-scope">
          <h2 title={reading.name}>{reading.name}</h2><ChevronDown size={16} aria-hidden="true"/>
          <select aria-label="Gallery" value={room} onChange={event=>change(event.target.value,true)}>
            {rooms.map(r=><option key={r.id} value={r.id}>{r.name}</option>)}
            <option value={FALLEN}>Recently deleted</option>
          </select>
        </div>}
        <span>{pool.length}</span>
      </div>
      <div className="lib-search">
        <Search strokeWidth={1.6} size={16} aria-hidden="true"/>
        <input ref={field} aria-label="Find a tree" aria-describedby={instructions} aria-keyshortcuts="/"
          value={query} onChange={e=>find(e.target.value)} onKeyDown={navigate} dir="auto"
          placeholder={layout.h<402?'Find a tree':'Search trees, notes or syntax'} type="search" autoComplete="off" spellCheck="false"/>
        {query?<button aria-label="Clear search" onMouseDown={keepSearch} onClick={()=>{find('');field.current?.focus();}}><X size={14}/></button>:
          <kbd aria-hidden="true">/</kbd>}
      </div>
      <div className="sr-only" id={instructions}>Search titles, sentences, notes, nodes and relations. Combine words or quote a phrase. Capitals distinguish node labels like vP and VP. Use up and down to choose a book and Enter to read it.</div>
      <div className="sr-only" role="status">{feedback}</div>
      {typeof ResizeObserver!=='undefined'&&<WritingPen field={field} empty={!query}/>}
      {selected&&<div className="lib-select-all">
        <button disabled={!pool.length||pending} onClick={()=>select(new Set([...selected,...pool.map(b=>b.id)]))}>Select all</button>
        <span>{selected.size} selected</span><button onClick={()=>select(null)}>Cancel</button>
      </div>}
      <div className="lib-contents" ref={sheet} aria-busy={pending||loading}>
        {loading?<div className="lib-none">Opening the Library…</div>:right<pool.length?entries(right):pool.length?<div className="lib-fin"><Fleuron/></div>:<div className="lib-none">
          <Feather size={24} strokeWidth={1.2}/>
          <p>{term?pending?'Searching…':'No matching trees':room===FALLEN?'Nothing has fallen here.':room?'This gallery is empty.':'Your first tree will appear here.'}</p>
          {!term&&room===ALL&&emptyHint&&<p>{emptyHint}</p>}
          {!term&&room!==FALLEN&&room!==ALL&&<button className="lib-inklink" onClick={()=>change(ALL)}>Browse all trees</button>}
        </div>}
        {illustrated&&<aside className="lib-first-visit" style={{height:100*spare/count+'%'}}>
          {spare>=4&&<img src="/library/binding.webp" width={352} height={272} alt="" draggable={false}/>}
          <p>Your trees are bound in green.</p>
        </aside>}
      </div>
      {term&&failed>0&&<small role="status">Couldn’t search the syntax of {failed} saved {failed===1?'tree':'trees'}.</small>}
      <div className={'lib-foot'+(offerBackup?' has-backup':last>0&&reading.id!==ALL?' has-pages':'')}>
        {last>0&&<><button disabled={!spread} onMouseDown={keepSearch} onClick={e=>turn(e.currentTarget,spread-1)} aria-label="Previous page"><ChevronLeft size={18}/></button>
          {last>=2?<label className="lib-page-range">
            <span>{spread+1} / {last+1}</span>
            <input type="range" aria-label="Catalogue page" min={1} max={last+1} value={spread+1}
              aria-valuetext={spread+1+' of '+(last+1)+(dates?', '+dates:'')}
              onChange={e=>jump(e.currentTarget.valueAsNumber-1)}/>
          </label>:<span>{spread+1} / {last+1}</span>}
          <button disabled={spread===last} onMouseDown={keepSearch} onClick={e=>turn(e.currentTarget,spread+1)} aria-label="Next page"><ChevronRight size={18}/></button></>}
          {reading.id!==ALL?<button className="lib-inklink" aria-label="Visit gallery" onClick={()=>visit(reading.id)}>
            {layout.h<402?'Visit':'Visit gallery'} <ChevronRight size={14}/></button>:
            last===0&&!choosing&&<button className="lib-inklink" onClick={()=>change(FALLEN)}>Recently deleted</button>}
          {offerBackup&&
            <button className="lib-inklink lib-back-up" onClick={backups} aria-label="Back up trees">
              {layout.h<402?'Back up':'Back up trees'}
            </button>}
      </div>
    </Leaf>
  </>;
}
