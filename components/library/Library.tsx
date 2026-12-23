import {
  Suspense, useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, type DragEvent,
} from 'react';
import {
  BookOpen, CheckCheck, Compass, Copy, Download, FolderInput, Map as MapIcon, PenLine,
  Play, RotateCcw, Share2, Trash2, Undo2, X,
} from 'lucide-react';
import type { TreeBankViewProps } from '../TreeBankView';
import type { LibraryLookup } from '../../hooks/useTreeBank';
import { lazyView } from '../lazyView.ts';
import {
  backup, copyAndEdit, copyTreeBankEntry, editBooks, moveToNewGallery, removeGallery, restore, saveGallery,
} from '../../services/treeBankStore.ts';
import { ALL, FALLEN, bookAnalysis, titleOf, type Book, type Gallery } from '../../services/libraryShelf.ts';
import { slotAt, slotKey, SLOTS } from './scene/architecture.ts';
import { readingLayout } from './scene/layout.ts';
import { address } from './scene/libraryText.ts';
import type { Director, Focus, VolumeRef } from './scene/director';
import type { Destination } from './scene/pick';
import { Arrival } from './Arrival';
import { Catalogue } from './Catalogue';
import { CatalogueTab, Folio } from './Folio';
import { FIRST_ROOM, type Illustration } from './Engraving';
import { Guide } from './Guide';
import { LookingGlass } from './LookingGlass';
import { Ordinary } from './Ordinary';
import { PagePress, cachedReading, prepareReading, SavedBook, type Field, type PrintedPage } from './SavedBook';
import { Press, type Saved } from './Press';
import { Dialog, MoveBooks, NameGallery, type Panel } from './Desk';
import { download } from './download';
import { facsimile, type Plates } from './facsimile';
import { paperTransform, type CloseUp, type Inspect } from './closeUp';
import { Edition } from './Edition';
import { CopyBook } from './CopyBook';
import { Backups } from './Backups';
import { backupDue, requestedFullBackup, sawBackups } from '../../services/libraryStorage.ts';

const Share=lazyView(()=>import('./Share'));
const Export=lazyView(()=>import('./Export'));

const EMPTY:Book[]=[];
const NO_ROOMS:Gallery[]=[];
const GALLERY:Focus={mode:'gallery'};
const RED:VolumeRef={kind:'catalogue'};
const names:Record<Panel['kind'],string>={
  gallery:'New gallery',move:'Move to gallery',copy:'Edit a copy',
  places:'The Library',backup:'Backups',import:'Import a Babel file',export:'Export',share:'Share tree',
};
const heading=(panel:Panel)=>panel.kind==='gallery'&&panel.gallery?'Edit gallery':names[panel.kind];
const shortcuts=['gallery','well','mirror','stair','copy'];
const nameOf:Partial<Record<Destination['kind'],string>>={mirror:'Mirror',
  copy:'Annotations',passage:'Next gallery',well:'The well'};

type Message={text:string;undo?:string[];arrival?:boolean};
type Plate={id:string;workHash?:string;page:PrintedPage;resumed:boolean;next?:Saved};

// Only the bookmark carried into Replay can bring a print back to a
// new Library. Its binding contains no ink and lasts until the first 3D paint.
type ReturnPage={page:PrintedPage;binding:ReturnType<Director['binding']>};
const impressions=new WeakMap<LibraryLookup,ReturnPage>();

export default function Library(props:TreeBankViewProps & {initialSearch?:string;illustration?:Illustration}) {
  const {entries,removed=EMPTY,galleries=NO_ROOMS,onOpen,onDelete,error}=props;
  const opening=props.opening||!!props.generating;
  const rooms=useMemo(()=>[FIRST_ROOM,...galleries],[galleries]);
  const viewport=useRef<HTMLDivElement>(null);
  const canvas=useRef<HTMLCanvasElement>(null);
  const browse=useRef<HTMLButtonElement>(null);
  const hint=useRef<HTMLSpanElement>(null);
  const rested=useRef<{timer?:number;kind?:Destination['kind'];x:number;y:number}>({x:0,y:0});
  const file=useRef<HTMLInputElement>(null);
  const control=useRef<Director|null>(null);
  const firstStop=useRef<Destination|null>(null);
  // The reader can already be studying the paper when the room finishes
  // loading. Both the binding and the printed ink need the same framing.
  const closeUp=useRef<CloseUp|undefined>(undefined);
  const inspect=useCallback<Inspect>(frame=>{
    closeUp.current=frame;
    if(control.current)control.current.inspect(frame);
    else if(viewport.current)paperTransform(viewport.current,frame);
  },[]);
  const measurable=typeof ResizeObserver!=='undefined';
  const previous=props.lookup?.bookmark;
  const shelf=useCallback((id:string)=>id===FALLEN?removed:id===ALL?entries:entries.filter(b=>b.gallery===id),[entries,removed]);
  const [start]=useState(()=>{
    if(props.initialSearch!==undefined)return {volume:RED,room:ALL,section:0};
    const mark=previous;
    const room=mark?.room===FALLEN||rooms.some(r=>r.id===mark?.room)?mark!.room:ALL;
    const index=mark?shelf(room).findIndex(b=>b.id===mark.id&&(!mark.workHash||b.workHash===mark.workHash)):-1;
    const volume:VolumeRef|undefined=index>=0?{kind:'book',slot:slotAt(index%SLOTS),id:mark!.id}:
      !measurable||mark?RED:undefined;
    return {volume,room,section:Math.max(0,Math.floor(index/SLOTS))};
  });
  const [focus,setFocus]=useState<Focus>(start.volume?{mode:'reading',volume:start.volume}:GALLERY);
  // The room can finish loading after a choice and before React draws it.
  // It must open on the volume just chosen, not the one still on screen.
  const chosenFocus=useRef(focus);
  const focusOn=(next:Focus)=>{chosenFocus.current=next;setFocus(next);};
  const [ready,setReady]=useState<'waiting'|'scene'|'flat'>(measurable?'waiting':'flat');
  const [size,setSize]=useState(()=>({w:globalThis.innerWidth||960,h:globalThis.innerHeight||760}));
  const [location,setLocation]=useState({id:start.room,section:start.section});
  const [browseId,setBrowsing]=useState(start.room);
  const [bookmark,mark]=useState<LibraryLookup|string|undefined>(props.initialSearch??previous);
  const finding=useRef<'resume'|'select'|'tree'|'browse'|null>(props.initialSearch===undefined?null:'resume');
  const [map,showMap]=useState(false);
  const [selection,select]=useState<Set<string>|null>(null);
  const [panel,setPanel]=useState<Panel|null>(null);
  const [writing,setWriting]=useState<{field:Field;book:Book}|null>(null);
  const edit=writing?.field??null;
  const [problem,setProblem]=useState('');
  const [message,setMessage]=useState<Message|null>(null);
  const [busy,setBusy]=useState(false);
  const [drag,setDrag]=useState(false);
  const [reminded,setReminded]=useState(false);
  const due=useMemo(()=>!reminded&&backupDue(entries),[entries,reminded]);
  const [plate,setPlate]=useState<Plate|null>(()=>{
    if(start.volume?.kind!=='book'||!previous)return null;
    const page=impressions.get(previous)?.page;
    return page?{id:previous.id,workHash:previous.workHash,page,resumed:true}:null;
  });
  const [printFailure,setPrintFailure]=useState<{book:Book;message:string}>();
  const [binding,setBinding]=useState(()=>plate&&previous?impressions.get(previous)?.binding:undefined);
  useEffect(()=>{if(previous)impressions.delete(previous);},[previous]);
  const [choice,choose]=useState<{source?:Book}|null>(null);
  const {volume,mode,copying}=focus;
  const reading=mode==='reading';
  const inCatalogue=volume?.kind==='catalogue';
  const layout=readingLayout(size.w,size.h,inCatalogue);
  const available=(id:string)=>id===FALLEN||rooms.some(room=>room.id===id)?id:ALL;
  const current=available(location.id);
  const browsing=available(browseId);
  const row=Math.max(0,Math.min(location.section,Math.ceil(shelf(current).length/SLOTS)-1));
  const placed=useMemo(()=>shelf(current).slice(row*SLOTS,(row+1)*SLOTS),[current,shelf,row]);
  const positions=useMemo(()=>new Map(placed.map((book,i)=>[slotKey(slotAt(i)),book])),[placed]);
  const fallen=browsing===FALLEN;
  const records=fallen?removed:entries;
  const findBook=(id:string)=>entries.find(b=>b.id===id)??removed.find(b=>b.id===id);
  const listed=volume?.kind==='book'&&volume.id?findBook(volume.id):undefined;
  // Keep the editor mounted if another tab erases or replaces the book.
  // Once the reader has taken the draft, return to the live shelves.
  const lostBook=writing&&(!listed||listed.id!==writing.book.id||listed.workHash!==writing.book.workHash);
  const book=lostBook?writing.book:listed;
  // The press belongs to the trip, not the visible leaf. A single print
  // continues while the red book shuts and the green one comes into view.
  const edition=book??(focus.printing?findBook(focus.printing):undefined);
  const print=plate&&edition&&plate.id===edition.id&&plate.workHash===edition.workHash?plate:undefined;
  const analysisIndex=print?.page.current.index;
  const next=print?.next;
  function chooseReading(index:number){
    if(!print)return;
    setProblem('');
    const current=cachedReading(print.page,index);
    if(current)setPlate({...print,page:{...print.page,current},next:undefined});
    else setPlate({...print,next:bookAnalysis(print.page.saved,index)});
  }
  const printError=printFailure&&edition?.id===printFailure.book.id&&edition.workHash===printFailure.book.workHash?
    printFailure.message:undefined;
  useLayoutEffect(()=>{
    if(focus.printing&&(!edition||print||printError))control.current?.printed(focus.printing);
  },[focus.printing,edition,print,printError]);
  const sheet=ready==='waiting'&&print?.resumed&&binding?.width===size.w&&binding.height===size.h?binding.sheet:undefined;
  function replay(item:Book,keyboard:boolean){
    const origin=typeof bookmark==='object'&&bookmark.id===item.id?bookmark:{id:item.id,room:current,query:'',index:shelf(current).indexOf(item)};
    const lookup={...origin,workHash:item.workHash,analysisIndex,keyboard};
    if(print)impressions.set(lookup,{page:print.page,binding:control.current?.binding()??binding});
    void onOpen(item,lookup);
  }
  function write(field:Field|null){setWriting(field&&book?{field,book}:null);}
  const marked=selection?shelf(browsing).filter(b=>selection.has(b.id)):[];
  const chosen=book?[book]:marked;
  const galleryName=(id:string)=>id===FALLEN?'Recently deleted':rooms.find(room=>room.id===id)?.name??FIRST_ROOM.name;
  const notify=(text:string,undo?:string[])=>setMessage({text,undo});
  // A confirmation belongs to the place where it appeared. Undo travels
  // with the reader so leaving the well never costs them their last book.
  const clearNotice=()=>setMessage(previous=>previous?.undo?previous:null);
  const dialog=(value:Panel|null)=>{setProblem('');setPanel(value);};
  const dismiss=()=>dialog(null);

  function focusSearch(){
    const input=viewport.current?.querySelector<HTMLInputElement>('.lib-search input');
    if(!input)return;
    input.focus({preventScroll:true});
    if(finding.current==='resume')input.setSelectionRange(input.value.length,input.value.length);
    else input.select();
    finding.current=null;
  }
  useLayoutEffect(()=>{
    // Follow the input used to return, which can differ from the one
    // that opened Replay. The header keeps focus across the screen change.
    if(previous&&start.volume?.kind==='book'&&document.activeElement?.matches('button:focus-visible')){
      finding.current='tree';
    }
  },[previous,start]);
  useLayoutEffect(()=>{
    if(finding.current==='browse'&&mode==='gallery'&&browse.current){
      finding.current=null;
      browse.current.focus({preventScroll:true});
      return;
    }
    if(!reading||!finding.current)return;
    if(finding.current==='tree'){
      // The selected result has left the document. Keep keyboard and
      // assistive input on its replacement, next to the spoken outline.
      const tree=viewport.current?.querySelector<HTMLButtonElement>('.lib-tree:enabled');
      if(!tree)return;
      finding.current=null;
      tree.dataset.direct='';
      tree.focus({preventScroll:true});
    }else if(inCatalogue&&!map)focusSearch();
  },[ready,mode,reading,inCatalogue,map,print]);
  useLayoutEffect(()=>{if(volume)control.current?.labels();});
  useEffect(()=>{
    if(!message||mode==='moving')return;
    const id=window.setTimeout(()=>setMessage(null),message.undo?8500:4200);
    return ()=>clearTimeout(id);
  },[message,mode]);
  const change=(id:string,section=0)=>{
    setLocation({id,section});
    setBrowsing(id);
  };
  const neighbours=useMemo(()=>{
    // Passages wrap on one floor. Recently deleted can fill several
    // hexagons too, but only the stair leads back to the main galleries.
    const floor=current===FALLEN?[{id:FALLEN}]:rooms;
    const index=floor.findIndex(room=>room.id===current);
    const passages=(side:number)=>{
      const next=row+side;
      if(next>=0&&next*SLOTS<shelf(current).length)return {id:current,section:next};
      const room=floor[(index+side+floor.length)%floor.length];
      const section=side<0?Math.max(0,Math.ceil(shelf(room.id).length/SLOTS)-1):0;
      return {id:room.id,section};
    };
    return {next:passages(1),previous:passages(-1)};
  },[rooms,current,row,shelf]);
  const inventory=useMemo(()=>{
    const ids=({id,section}:typeof location)=>shelf(id).slice(section*SLOTS,(section+1)*SLOTS).map(book=>book.id);
    return {ids:placed.map(book=>book.id),below:current===FALLEN,
      next:ids(neighbours.next),previous:ids(neighbours.previous)};
  },[neighbours,placed,current,shelf]);
  function cross(passage:number) {
    // The corridor visible on arrival runs along negative world Z.
    const room=passage<0?neighbours.next:neighbours.previous;
    change(room.id,room.section);
    if(room.id!==current){
      const title=galleryName(room.id);
      setMessage(previous=>previous?.undo?previous:{text:title,arrival:true});
    }
  }
  function read(ref:VolumeRef,arrive?:()=>void) {
    firstStop.current=null;
    clearNotice();
    // Keep one finished page through the catalogue and the walk back.
    // A restored edition must also match the work hash in `print` above.
    // Unversioned books have no such guarantee and go back to the press.
    if(ref.kind==='book'){
      setPrintFailure(undefined);
      setPlate(last=>last?.workHash&&last.id===ref.id?{...last,resumed:true,next:undefined}:null);
    }
    dismiss();
    select(null);
    showMap(false);
    if(ref.kind==='catalogue')setBrowsing(current);
    if(control.current)control.current.read(ref,arrive);
    else {
      arrive?.();
      focusOn({mode:'reading',volume:ref});
    }
  }
  function catalogue(event?:{detail:number}){
    if(event?.detail===0)finding.current='select';
    read(RED);
  }
  function findTree(){
    finding.current='select';
    if(control.current?.openingCatalogue()){
      control.current.settle();
    }else if(reading&&inCatalogue){
      if(map)showMap(false);
      else focusSearch();
    }else{
      catalogue();
      control.current?.settle();
    }
  }
  function readBook(item:Book,room=item.removedAt?FALLEN:browsing) {
    const index=shelf(room).findIndex(b=>b.id===item.id);
    if(index<0){setProblem('This book has moved. Choose it again.');return;}
    read({kind:'book',id:item.id,slot:slotAt(index%SLOTS)},()=>change(room,Math.floor(index/SLOTS)));
  }
  function close() {
    clearNotice();
    write(null);
    finding.current=ready==='flat'?'browse':null;
    mark(undefined);
    choose(null);
    dismiss();select(null);
    if(control.current)control.current.close();else focusOn(GALLERY);
    if(ready==='scene')canvas.current?.focus({preventScroll:true});
  }
  const missing=reading&&volume?.kind==='book'&&!!volume.id&&!book;
  const returnEmpty=useEffectEvent(close);
  useEffect(()=>{if(missing)returnEmpty();},[missing]);
  function visit(id:string) {
    if((id===FALLEN)!==(current===FALLEN)&&control.current) {
      clearNotice();
      const stage=control.current;
      select(null);showMap(false);
      stage.stairs(id===FALLEN?-1:1,()=>change(id));
    } else {change(id);close();}
  }
  const stairName=current===FALLEN?'Up to the library':'Down to Recently deleted';
  function takeStair(){visit(current===FALLEN?ALL:FALLEN);}
  function travel(hit:Destination) {
    dismiss();
    const scene=control.current;
    if(!scene){
      // The guide works as soon as the room is visible. Honour the
      // latest choice once the walking controls finish loading.
      if(ready==='waiting')firstStop.current=hit;
      return;
    }
    if(hit.kind==='catalogue'){
      if(canvas.current?.matches(':focus-visible'))finding.current='select';
      catalogue();return;
    }
    if(hit.kind==='stair'&&mode==='stair'){takeStair();return;}
    if(hit.kind==='copy'&&mode==='copy'){chooseOriginal();return;}
    if(hit.kind==='book'){
      const item=positions.get(slotKey(hit.slot));
      if(item){readBook(item,current);return;}
      if(hit.distance<1.78){
        read({kind:'book',slot:hit.slot});
        return;
      }
    }
    clearNotice();
    scene.go(hit);
  }
  // A title names the spine under the pointer at once. A place waits for the
  // pointer to rest and stays where it rested, so no label rides along with it.
  function hover(hit?:Destination,x=0,y=0,touch=false) {
    const el=hint.current,last=rested.current;
    if(!el)return;
    window.clearTimeout(last.timer);
    if(touch||!hit||hit.kind==='book'){last.kind=undefined;showHint(hit,x,y,touch);return;}
    if(!el.hidden&&last.kind===hit.kind&&Math.hypot(x-last.x,y-last.y)<24)return;
    el.hidden=true;
    last.timer=window.setTimeout(()=>{
      rested.current={kind:hit.kind,x,y};
      showHint(hit,x,y);
    },320);
  }
  function showHint(hit?:Destination,x=0,y=0,touch=false) {
    const el=hint.current;
    if(!el)return;
    const item=hit?.kind==='book'?positions.get(slotKey(hit.slot)):undefined;
    const text=item?titleOf(item):hit?.kind==='well'&&hit.above?'Look up':
      hit?.kind==='stair'?stairName:
      hit?.kind==='copy'&&mode==='copy'?'Choose a book':
      hit?.kind==='passage'&&hit.side>0?'Previous gallery':hit&&nameOf[hit.kind];
    el.hidden=!text;
    if(!text)return;
    el.textContent=text;
    const left=touch?x-el.offsetWidth/2:x+15;
    let top=y+18;
    if(touch){
      const frame=canvas.current?.getBoundingClientRect();
      const above=y-el.offsetHeight-Math.max(48,(frame?.height??0)*.17);
      top=above>=(frame?.top??0)?above:y+54;
    }
    el.style.left=Math.max(9,Math.min(left,innerWidth-el.offsetWidth-9))+'px';
    el.style.top=Math.max(0,Math.min(top,innerHeight-el.offsetHeight-9))+'px';
  }

  const onSelect=useEffectEvent(travel);
  const onHover=useEffectEvent(hover);
  const onCross=useEffectEvent(cross);
  const onReady=useEffectEvent((stage:Director)=>{
    control.current=stage;
    if(!props.loading)stage.setBooks(inventory);
    const {mode,volume}=chosenFocus.current;
    if(mode==='reading'&&volume) {
      stage.read(volume);
      stage.settle();
      if(closeUp.current){
        // Settling clears the turning page's transform. Restore the paper
        // synchronously, before the first scheduled paint of the binding.
        paperTransform(viewport.current!,closeUp.current);
        stage.inspect(closeUp.current);
      }
    }else {
      stage.introduction();
      if(firstStop.current)stage.go(firstStop.current);
    }
    firstStop.current=null;
  });
  useLayoutEffect(()=>{
    if(!measurable)return;
    const holder=viewport.current!, surface=canvas.current!;
    const size=()=>setSize({w:holder.clientWidth,h:holder.clientHeight});
    const observer=new ResizeObserver(size);
    size();
    observer.observe(holder);
    const life=new AbortController();
    const lost=()=>{
      if(life.signal.aborted)return;
      life.abort();
      control.current=null;
      if(document.activeElement===surface)finding.current='browse';
      setPanel(open=>open?.kind==='places'?null:open);
      paperTransform(holder,closeUp.current);
      choose(null);
      setBinding(undefined);
      setReady('flat');
      setFocus(now=>now.mode==='reading'?now:GALLERY);
    };
    async function mount() {
      try {
        const [{enterLibrary}]=await Promise.all([import('./scene/director'),document.fonts.ready]);
        if(life.signal.aborted)return;
        if(!surface.getContext('webgl2',{antialias:true,powerPreference:'low-power',alpha:false})){lost();return;}
        const stage=await enterLibrary(surface,{
          state:setFocus,hover:onHover,select:onSelect,cross:onCross,lost,
          painted(){setReady('scene');setBinding(undefined);},
        },life.signal);
        if(stage&&!life.signal.aborted)onReady(stage);
      } catch {lost();}
    }
    void mount();
    return ()=>{observer.disconnect();life.abort();control.current=null;};
  },[measurable]);
  useLayoutEffect(()=>{
    if(!props.loading)control.current?.setBooks(inventory);
  },[inventory,props.loading]);
  const keyboard=useEffectEvent((e:KeyboardEvent)=>{
    if(panel||edit||e.defaultPrevented||e.isComposing||e.altKey||e.metaKey||e.ctrlKey)return;
    if(e.target instanceof Element&&e.target.closest('dialog'))return;
    if(copying&&busy)return;
    if(e.key==='Escape'){
      if(selection)select(null);
      else if(mode==='moving')control.current?.skipJourney();
      else if(reading||mode!=='gallery')close();
      else catalogue();
      e.preventDefault();
    } else if(e.key==='/'&&!copying&&(mode!=='moving'||control.current?.openingCatalogue())){
      if(e.target instanceof Element&&e.target.closest('input:not([type=range]),textarea,[contenteditable]'))return;
      e.preventDefault();
      findTree();
    }
  });
  useEffect(()=>{
    const listen=(event:KeyboardEvent)=>keyboard(event);
    window.addEventListener('keydown',listen);
    return ()=>window.removeEventListener('keydown',listen);
  },[]);

  async function run(task:()=>Promise<void>) {
    if(busy)return;
    setBusy(true);setProblem('');
    try{await task();}
    catch(err){setProblem(err instanceof Error?err.message:'The change could not be saved.');}
    finally{setBusy(false);}
  }
  async function saveFile(scope?:Parameters<typeof backup>[0]) {
    const started=Date.now();
    let missing=0;
    const contents=await backup(scope,books=>{missing=books;});
    download(new Blob([contents],{type:'application/json'}),'Babel – '+new Date().toISOString().slice(0,10)+'.babel');
    if(!scope){requestedFullBackup(started);setReminded(true);}
    dismiss();notify('Download started'+(missing?`. ${missing} damaged ${missing===1?'tree was':'trees were'} left out.`:''));
  }
  function backups(){sawBackups();setReminded(true);dialog({kind:'backup'});}
  function makeCopy(item:Book){
    if(ready!=='scene'||!control.current){dialog({kind:'copy'});return;}
    if(!print)return;
    void run(async()=>{
      const {image,stageCount}=print.page.current;
      const sheets=await facsimile({...item,stageCount},image);
      control.current?.makeCopy(sheets);
    });
  }
  function chooseOriginal(){
    catalogue();
    setBrowsing(ALL);
    choose({});
  }
  function bringOriginal(plates:Plates,page:PrintedPage) {
    const item=plates.book;
    const index=entries.findIndex(e=>e.id===item.id);
    const section=Math.floor(index/SLOTS);
    if(index>=0&&control.current?.makeCopy(plates,{
      slot:slotAt(index%SLOTS),ids:entries.slice(section*SLOTS,(section+1)*SLOTS).map(e=>e.id),
      arrive:()=>change(ALL,section),
    })){
      setPlate({id:item.id,workHash:item.workHash,page,resumed:true});
      choose({});
    }else {choose({});setProblem('This book has moved. Choose it again.');}
  }
  function keepCopy(original:string|Saved,index:number|undefined,editable:boolean) {
    if(editable&&opening)return;
    void run(async()=>{
      if(!editable){
        await copyTreeBankEntry(original,index);
        close();
        notify('Copy saved with a blank note');
        return;
      }
      const copied=await copyAndEdit(original,index);
      await onOpen(copied,{room:current,query:'',index:0,id:copied.id,workHash:copied.workHash,
        analysisIndex:copied.activeParseIndex,editing:true});
    });
  }
  function remove(books:Book[],restore=false) {
    const ids=books.map(b=>b.id);
    void run(async()=>{
      await editBooks(ids,{removed:!restore});
      if(book&&!restore){
        if(!control.current?.deliver())close();
      }else if(book&&book.removedAt&&ids.includes(book.id))close();
      select(null);
      notify(restore?'Restored to the library':'Moved to Recently deleted',restore?undefined:ids);
    });
  }
  function undoDeletion(ids:string[]) {
    void run(async()=>{
      await editBooks(ids,{removed:false});
      if(book?.removedAt&&ids.includes(book.id))close();
      notify('Restored to the library');
    });
  }
  const tabs=inCatalogue?choice?<CatalogueTab onClick={()=>{choose(null);setProblem('');}}/>:selection?<>
    <button disabled={!chosen.length} onClick={()=>void run(()=>saveFile({ids:chosen.map(b=>b.id)}))}><Download size={15}/>Save file</button>
    {!fallen&&<button disabled={!chosen.length} onClick={()=>dialog({kind:'move',books:chosen})}><FolderInput size={15}/>Move</button>}
    <button disabled={!chosen.length} className={fallen?'lib-positive':'lib-negative'} onClick={()=>remove(chosen,fallen)}>{fallen?<RotateCcw size={15}/>:<Trash2 size={15}/>}{fallen?'Restore':'Delete'}</button>
    <button onClick={()=>select(null)}><X size={15}/>Cancel</button>
  </>:<>
    <button className="lib-positive" onClick={()=>showMap(!map)}><MapIcon size={15}/>{map?'Catalogue':'Galleries'}</button>
    <button onClick={()=>{select(new Set());showMap(false);}} disabled={!records.length}><CheckCheck size={15}/>Select</button>
    <button onClick={backups}><Download size={15}/>Backups</button>
  </>:<>
    {book&&<button className="lib-positive" disabled={opening||!!next} onClick={event=>replay(book,event.detail===0)}><Play size={15} fill="currentColor"/>Replay</button>}
    <CatalogueTab onClick={catalogue}/>
    {book&&<>
      {book.removedAt?<><button className="lib-positive" onClick={()=>remove([book],true)}><RotateCcw size={15}/>Restore</button>
        <button className="lib-negative" onClick={()=>onDelete(book)}><Trash2 size={15}/>Erase</button></>:<>
        <button disabled={!!next} onClick={()=>dialog({kind:'export'})}><Download size={15}/>Export</button>
        <button disabled={!!next} onClick={()=>dialog({kind:'share'})}><Share2 size={15}/>Share</button>
        <button onClick={()=>makeCopy(book)} disabled={busy||!!next||ready==='scene'&&!print}>
          {book.stageCount?<><PenLine size={15}/>Edit</>:<><Copy size={15}/>Copy</>}</button>
        <button onClick={()=>dialog({kind:'move',books:[book]})}><FolderInput size={15}/>Move</button>
        <button className="lib-negative" onClick={()=>remove([book])}><Trash2 size={15}/>Delete</button>
      </>}
    </>}
  </>;

  // The glass is painted on the canvas. Its lettering only receives
  // clicks over the two inscriptions, so catch files on their common parent.
  const acceptsFiles=mode==='mirror'&&!panel;
  function overGlass(event:DragEvent) {
    if(!acceptsFiles||!event.dataTransfer.types.includes('Files'))return;
    event.preventDefault();
    event.dataTransfer.dropEffect='copy';
    setDrag(true);
  }
  return <div className="lib" ref={viewport} data-mode={mode} data-engine={ready}
    onDragEnter={overGlass} onDragOver={overGlass} onDragLeave={event=>{
      if(!event.currentTarget.contains(event.relatedTarget as Node|null))setDrag(false);
    }} onDrop={event=>{
      if(!acceptsFiles)return;
      event.preventDefault();
      setDrag(false);
      const dropped=event.dataTransfer.files[0];
      if(dropped)dialog({kind:'import',file:dropped});
    }}>
    <canvas ref={canvas} hidden={ready==='flat'} tabIndex={reading||ready!=='scene'?-1:0} className="lib-world" aria-label="Library of Babel"
      aria-description="Enter opens the catalogue. Press slash to search. Use arrow keys to look and W A S D to walk."/>
    {sheet&&<div className="lib-binding" aria-hidden="true" ref={node=>{node?.replaceChildren(sheet);}}/>}
    <span className="lib-hint" hidden ref={hint}/>
    {ready!=='flat'&&mode==='gallery'&&<Arrival entries={props.loading?undefined:placed} live={ready==='scene'}/>}
    {ready==='flat'&&!reading&&<div className="library-loading">
      <h2>The Library of Babel</h2><button ref={browse} onClick={catalogue}>Browse the catalogue</button>
    </div>}
    {shortcuts.includes(mode)&&!copying&&<nav className="lib-nav" aria-label="Library">
      <button aria-label="Open catalogue" aria-keyshortcuts="/" onClick={catalogue}><BookOpen size={18}/> <span>Catalogue</span></button>
      {ready!=='flat'&&<button aria-label="Explore library" onClick={()=>dialog({kind:'places'})}><Compass size={17}/> Explore</button>}
    </nav>}
    {mode==='moving'&&<button className="lib-skip" onClick={()=>control.current?.skipJourney()}>Skip</button>}
    {copying&&<CopyBook {...copying} page={plate?.page} busy={busy} opening={opening} cancel={close} keep={keepCopy}/>}
    {mode!=='gallery'&&mode!=='moving'&&!reading&&!copying&&<div className="lib-destination">
      {mode==='stair'&&<button onClick={takeStair}>{stairName}</button>}

      {mode==='copy'&&<button onClick={chooseOriginal}>Choose a book</button>}
      {mode==='well'&&<button onClick={()=>travel({kind:'well',above:!focus.above})}>{focus.above?'Look down':'Look up'}</button>}
      <button disabled={busy} onClick={close}>Step back</button>
    </div>}
    {mode==='mirror'&&<LookingGlass save={()=>void run(()=>saveFile())}
      choose={()=>file.current?.click()} drag={drag&&acceptsFiles}/>}
    {edition&&!print&&!printError&&<PagePress key={edition.workHash??edition.id} book={edition}
      initial={volume===start.volume&&props.lookup?.saved?.entry.workHash===edition.workHash?props.lookup?.saved:undefined}
      ready={page=>setPlate({id:edition.id,workHash:edition.workHash,page,resumed:!!focus.printing})}
      failed={message=>setPrintFailure({book:edition,message})}/>}
    {print&&next&&<Press key={next.entry.activeParseIndex} saved={next} paper
      ready={({image})=>{
        const current=prepareReading(image,next);
        setPlate({...print,next:undefined,page:{...print.page,alternate:current,current}});
      }}
      failed={message=>{setPlate({...print,next:undefined});setProblem(message);}}/>}
    {volume&&<Folio moving={!reading} close={close} catalogue={inCatalogue} label={inCatalogue?'Catalogue of catalogues':book?titleOf(book):'Volume'}
      layout={layout} flat={ready!=='scene'&&!sheet} tabs={tabs} fullIndex={!!book&&!book.removedAt} writing={!!edit}>
      {volume.kind==='catalogue'?<Catalogue illustration={props.illustration} books={records} rooms={rooms} room={browsing} choose={setBrowsing}
        bookmark={bookmark} readingNow={reading&&!panel} loading={props.loading} emptyHint={props.emptyHint} backups={due?backups:undefined}
        walk={ready==='scene'} printed={plate??undefined}
        create={gallery=>dialog({kind:'gallery',gallery})} read={(item,position,via,page)=>{
          if(choice){setProblem('');choose({source:item});}
          else {
            mark(position);
            finding.current=via==='keyboard'?'tree':null;
            readBook(item);
            if(page)setPlate({id:item.id,workHash:item.workHash,page,resumed:true});
            if(via!=='walk')control.current?.settle();
          }
        }}
        choosing={!!choice} preparing={choice?.source?.id} layout={layout} visit={visit}
        selected={selection?new Set(marked.map(item=>item.id)):null} select={select} map={map} showMap={showMap}/>:
        volume.id?book?<SavedBook key={book.workHash??book.id} book={book} unavailable={!!lostBook} exitGuard={props.exitGuard}
          page={print?.page} resumed={print?.resumed} error={printError}
          single={layout.single} pending={next?.entry.activeParseIndex} choose={chooseReading} busy={opening||busy}
          edit={edit} write={write} group={galleryName(book.gallery??ALL)} inspect={inspect}/>:<p className="lib-missing">This book has moved.</p>:
          <Ordinary id={address(current,volume.slot,row)} single={layout.single} inspect={inspect}/>}
    </Folio>}
    {choice?.source&&<PrepareCopy key={choice.source.id} book={choice.source} ready={bringOriginal}
      failed={error=>{choose({});setProblem(error);}}/>}
    <input hidden ref={file} type="file" accept=".babel,application/json" aria-label="Babel file" onChange={e=>{
      const next=e.target.files?.[0];
      if(next)dialog({kind:'import',file:next});
      e.target.value='';
    }}/>
    {panel&&<Dialog kind={panel.kind} heading={heading(panel)} close={dismiss} busy={busy}>
      {panel.kind==='gallery'&&<NameGallery room={panel.gallery} save={name=>void run(async()=>{
        const item=await saveGallery(name,panel.gallery?.id);
        setBrowsing(item.id);showMap(false);dismiss();
      })} remove={()=>void run(async()=>{
        if(panel.gallery)await removeGallery(panel.gallery.id);
        setBrowsing(ALL);dismiss();
      })}/>}
      {panel.kind==='move'&&<MoveBooks rooms={rooms} books={panel.books} move={target=>void run(async()=>{
        const books=panel.books.map(item=>item.id);
        const gallery='id' in target?target.id:(await moveToNewGallery(target.name,books)).id;
        if('id' in target)await editBooks(books,{gallery:gallery||null});
        showMap(false);select(null);dismiss();
        const label=target.name;
        if(book){
          const destination=entries.filter(entry=>!gallery||entry.id===book.id||entry.gallery===gallery);
          const index=destination.findIndex(item=>item.id===book.id);
          const section=Math.floor(index/SLOTS);
          const ids=destination.slice(section*SLOTS,(section+1)*SLOTS).map(b=>b.id);
          if(index>=0&&control.current?.deliver({
            slot:slotAt(index%SLOTS),ids,
            arrive(){change(gallery,section);notify('Moved to '+label);},
          }))return;
          change(gallery,Math.max(0,section));
          close();
        }else setBrowsing(gallery);
        notify('Moved to '+label);
      })}/>}
      {panel.kind==='places'&&<Guide travel={travel} below={current===FALLEN}
        stair={removed.length||current===FALLEN?stairName:undefined}
        next={neighbours.next.id===current&&neighbours.next.section!==row?
          'Hexagon '+(neighbours.next.section+1):galleryName(neighbours.next.id)}/>}
      {panel.kind==='backup'&&<Backups busy={busy} save={()=>void run(()=>saveFile())}
        gallery={browsing&&browsing!==FALLEN?()=>void run(()=>saveFile({gallery:browsing})):undefined}
        choose={()=>file.current?.click()} visit={ready==='scene'?()=>travel({kind:'mirror',side:-1}):undefined}/>}
      {panel.kind==='backup'&&props.footer}
      {panel.kind==='copy'&&book&&<CopyBook book={book} page={print?.page} busy={busy} opening={opening} cancel={dismiss} keep={keepCopy}/>}
      {panel.kind==='import'&&<>
        <p>{panel.file.name}</p><p>Existing copies keep their notes and titles. A tree edited here since the file was saved is added as a separate book. A damaged file stops the import.</p>
        <footer><button onClick={dismiss} disabled={busy}>Cancel</button><button className="lib-primary" disabled={busy}
          onClick={()=>void run(async()=>{
            const {added,skipped}=await restore(await panel.file.text());
            dismiss();notify(`${added} imported · ${skipped} already here`);
          })}>{busy?'Importing…':'Import'}</button></footer>
      </>}
      {panel.kind==='share'&&book&&<Suspense fallback={<p role="status">Preparing the link…</p>}>
        <Edition id={book.id} initial={print?.page.saved} start={analysisIndex}>{saved=><Share saved={saved}/>}</Edition>
      </Suspense>}
      {panel.kind==='export'&&book&&<Suspense fallback={<p role="status">Preparing the tree…</p>}>
        <Edition id={book.id} initial={print?.page.saved} start={analysisIndex}>{saved=><Export saved={saved} backup={()=>void run(()=>saveFile({ids:[book.id]}))}/>}</Edition>
      </Suspense>}
      {problem&&<p role="alert">{problem}</p>}
    </Dialog>}
    {(problem&&!panel||error)&&<div role="alert" className="lib-message">{problem||error}</div>}
    {message&&<div className="lib-message" role="status"><span>{message.text}</span>
      {message.undo&&<button className="lib-undo" disabled={busy} onClick={()=>undoDeletion(message.undo!)}><Undo2 size={15}/>Undo</button>}
      {!message.arrival&&<button className="lib-dismiss" onClick={()=>setMessage(null)} aria-label="Dismiss"><X size={14}/></button>}</div>}
  </div>;
}

function PrepareCopy({book,ready,failed}:{
  book:Book;ready:(plates:Plates,page:PrintedPage)=>void;failed:(reason:string)=>void;
}){
  const [page,setPage]=useState<PrintedPage>();
  const deliver=useEffectEvent(ready),fail=useEffectEvent(failed);
  useEffect(()=>{
    if(!page)return;
    let live=true;
    facsimile(book,page.current.image).then(sheets=>{if(live)deliver(sheets,page);},()=>{
      if(live)fail('Could not print this tree. Try opening the book again.');
    });
    return ()=>{live=false;};
  },[page,book]);
  return page?null:<PagePress book={book} ready={setPage} failed={failed}/>;
}
