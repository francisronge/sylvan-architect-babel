import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Check, Eye, EyeOff, PenLine, X } from 'lucide-react';
import type { CopyProps } from './CopyReplay';
import { saveAnnotation } from '../../services/treeBankStore.ts';
import { bookAnalysis } from '../../services/libraryShelf.ts';
import { recordEdit, stepHistory, type Editable, type Point, type RelationAddress, type TreeNote } from '../../services/annotations.ts';
import { addRelation, editRecord, foldPhrase, hideRelations, mustStayOpen, nodeAt, nodesOf, renameNode, replaceRelation } from '../../services/annotationEdits.ts';
import TreeVisualizer from '../TreeVisualizer';
import ViewErrorBoundary from '../ViewErrorBoundary';
import { scene, message, type Scene, type Picked } from './scene';
import { Handles, Selection, Thread, anchorOf, clearArea, dragNote, highlight, labelBox, nodeNear, noteAt, surface, targetAt, useEditorViewport, type DragMode } from './interaction';
import { atFrame, camera, clamp, layoutNote, NOTE_WRAP_WIDTH, positionNote, treePoint } from './noteInk';
import { composeRelation, endsOf, plaqueRows, relationName, reversed, withRows, type Recipe, type Row } from '../../services/annotationRelations.ts';
import { Strip, type Choice } from './Strip';
import { LabelLens, NoteLens, PlaqueLens, pinned, type Pin } from './Lens';
import { nodeName } from './names';
import { InPlace } from './InPlace';
import { Pop } from './Pop';
import { RelationPicker } from './RelationPicker';
import { MoreIcon, PenIcon, RedoIcon, UndoIcon } from './tools';
import { Source } from './Source';
import { History } from './History';

type Props=CopyProps & {persist?:typeof saveAnnotation};
type NodeTarget=Extract<Picked,{kind:'node'}>;
type Panel=
  | {kind:'more'|'history'|'name'|'place'}
  | {kind:'choose';choices:Picked[]}
  | {kind:'source';stage:number}
  | {kind:'note';note:TreeNote;pin?:Pin}
  | {kind:'selected'|'aim';id:string}
  | Picked
  | {kind:'rename';target:NodeTarget}
  | {kind:'values';target:Extract<Picked,{kind:'relation'}>}
  /** A relation being drawn. With no name yet the list is open; with a name it asks for the next node. */
  | {kind:'relate';ids:string[];recipe?:Recipe;held?:string};
type Show = (next:Panel|null,at?:Point)=>void;

function Tool({name,keys,icon,action,disabled,text,primary=false,expanded,pressed}:{
  name:string;keys?:string;icon:ReactNode;action:()=>void;disabled?:boolean;text?:string;primary?:boolean;expanded?:boolean;pressed?:boolean;
}) {
  return <button type="button" className={primary?'ann-primary':text?'ann-text':'ann-icon'} title={keys?name+'  '+keys:name} aria-label={name}
    disabled={disabled} aria-expanded={expanded} aria-pressed={pressed} onClick={action}>{icon}{text&&<span>{text}</span>}</button>;
}

/** Pointing at something gives a note a tail. On empty ground it stands free. */
function composeNote(at:Point,tip:TreeNote['tip'],view:Scene,frame:number):TreeNote {
  const step=view.replay.playbackSteps[frame];
  return {...at,id:crypto.randomUUID(),text:'',fitText:true,width:NOTE_WRAP_WIDTH,
    stage:step.replayFrameIndex!,step:step.replayStageStepIndex??0,
    ...(tip?{tip}:{})};
}

const touch=()=>matchMedia('(pointer:coarse)').matches;
/** Tree units to pixels at which a phone's labels read as text. */
const READABLE=.38;
/** Far enough back for a phone to show most of a clause with its labels still legible. */
const OVERLOOK=.22;

// Leave room for a line or two before there is anything to measure.
const BEFORE_WRITING='What this node is doing here in the tree';

/** The part of the tree in view, between the tools and the panel. */
function inView(root:SVGGElement) {
  const scale=root.getScreenCTM()!.a;
  const svg=root.ownerSVGElement!;
  const bounds=svg.getBoundingClientRect();
  const header=svg.parentElement!.querySelector('[data-babel-replay-header]')!.getBoundingClientRect();
  const panel=svg.parentElement!.querySelector('[data-babel-replay-panel]')!.getBoundingClientRect();
  const top=header.bottom+8;
  const start=treePoint(root,bounds.left+24,top);
  return {...start,width:(bounds.width-48)/scale,height:(panel.top-top-12)/scale};
}
const fitNote=(root:SVGGElement,note:TreeNote)=>positionNote(root,note,inView(root));

/** Asks over everything else; the browser keeps Tab inside and gives the focus back. */
function Leaving({stay,children}:{stay:()=>void;children:ReactNode}) {
  const dialog=useRef<HTMLDialogElement>(null);
  useLayoutEffect(()=>{
    const element=dialog.current!;
    element.showModal();
    return ()=>element.close();
  },[]);
  return <dialog ref={dialog} className="ann-shade" role="alertdialog" aria-label="Unsaved changes" onCancel={event=>{event.preventDefault();stay();}}>
    <section className="ann-card">{children}</section>
  </dialog>;
}

export default function AnnotatedReplay({visit,index,step,paused,exitGuard,onStep,onChange,persist=saveAnnotation}:Props) {
  const [base,setBase]=useState(()=>scene(visit.saved.bundle.analyses[index] as Editable,step??Number.MAX_SAFE_INTEGER));
  const [preview,previewScene]=useState<Scene>();
  const [frame,setFrame]=useState(base.start);
  const [editing,edit]=useState(!!visit.bookmark.editing);
  const [crowded,setCrowded]=useState(false);
  const [panel,setPanel]=useState<Panel|null>(null);
  const [point,anchor]=useState<Point>();
  const [draft,drag]=useState<TreeNote>();
  const [problem,report]=useState('');
  const [busy,wait]=useState(false);
  const [dirty,markDirty]=useState(false);
  const [exit,confirm]=useState<()=>void>();
  const host=useRef<HTMLDivElement>(null);
  useEditorViewport(host,editing&&!paused);
  const inspect=useRef<((point:Point,scale:number,event:Event)=>void)|null>(null);
  const multiple=visit.saved.bundle.analyses.length>1;
  useLayoutEffect(()=>{
    const el=host.current;
    if(!el || !multiple)return;
    const measure=()=>setCrowded(el.clientWidth<1280);
    const resize=new ResizeObserver(measure);
    resize.observe(el);
    measure();
    return ()=>resize.disconnect();
  },[multiple]);
  // A tree brought close on a phone ends at the panel instead of running on behind it.
  useLayoutEffect(()=>{
    const el=host.current,ground=el?.querySelector('.ann-stage'),floor=ground?.querySelector('[data-babel-replay-panel]');
    if(!el||!ground||!floor||!editing)return;
    const resize=new ResizeObserver(()=>el.style.setProperty('--floor',ground.getBoundingClientRect().bottom-floor.getBoundingClientRect().top-18+'px'));
    resize.observe(floor);resize.observe(ground);
    return ()=>{resize.disconnect();el.style.removeProperty('--floor');};
  },[editing]);
  const pick=useRef<((target:Picked)=>void)|null>(null);
  const release=useRef<(()=>void)|undefined>(undefined);
  const deferred=useRef<(()=>void)|undefined>(undefined);
  const waiting=useRef<string>(undefined);
  const pointer=useRef<(Point & {note?:string})|undefined>(undefined);
  const mounted=useRef(true);
  const view=preview??base;
  const reading=base.reading;
  const a=reading.annotation;
  const steps=base.replay.playbackSteps;
  const active=steps[Math.min(frame,steps.length-1)];
  const stage=active.replayFrameIndex??0;
  const visible=new Set(active.replayVisibleNodeIds??[]);
  const selected=panel?.kind==='selected'||panel?.kind==='aim'?a.notes.find(n=>n.id===panel.id):undefined;
  const visibleNote=draft??selected;
  // A note being written stands in the lens instead of on the tree.
  const writing=panel?.kind==='note'?panel.note.id:undefined;
  const annotation=draft?{...a,notes:a.notes.map(n=>n.id===draft.id?draft:n)}:
    writing?{...a,notes:a.notes.filter(n=>n.id!==writing)}:view.reading.annotation;
  function unpreview() {
    if(preview){previewScene(undefined);setBase({...base,start:frame});}
  }
  const show:Show=(next,at)=>{
    setPanel(next);anchor(at);report('');markDirty(false);lookAt(undefined);
    unpreview();
  };
  const [looked,lookAt]=useState<Picked>();
  const [pull,drawFrom]=useState<string>();
  const drawn=preview&&panel?.kind==='relate'?{kind:'relation',stage,index:reading.derivationStages[stage].relations.length} as const:undefined;
  const pickTarget:Picked|undefined=looked??drawn??(panel ? ('target' in panel ? panel.target : panel.kind==='node'||panel.kind==='relation' ? panel : undefined) : undefined);
  const marked=JSON.stringify(pickTarget);
  useLayoutEffect(()=>highlight(host,marked?JSON.parse(marked) as Picked:undefined),[marked]);
  /** A finger cannot work on lettering it cannot read, so a tap brings that part of the tree close,
   * and choosing a relation's other node steps back to look for it. Anything out of view comes into it. */
  function approach(what:string|Point,{side,back=false,beside}:{side?:Pin['side'];back?:boolean;beside?:string}={}) {
    if(!touch())return;
    const root=surface(host),owner=host.current;
    const near=root&&(typeof what==='string'?labelBox(root,what):camera(root,what));
    if(!near||!owner)return;
    const outer=owner.getBoundingClientRect(),area=clearArea(host,outer),scale=root.getScreenCTM()!.a;
    // Away from the tree, it comes only as close as keeps the nearest part of the tree in sight.
    const other=beside&&labelBox(root,beside),room=area.bottom-area.top;
    const close=other?clamp(scale*room*(other.y>near.y?.5:.15)/Math.max(1,Math.abs(other.y-near.y)),OVERLOOK,READABLE):READABLE;
    let to=back?Math.min(scale,OVERLOOK):Math.max(scale,close);
    const x=near.x-outer.left,y=near.y-outer.top,wide=area.right-area.left;
    // A free note opens to one side of the tap. It leaves that much room, and the label on its other side in view.
    const gap=side&&other?Math.max(0,side*(near.x-other.x)+other.width/2)/scale:0;
    const behind=gap&&gap+NOTE_WRAP_WIDTH<wide/OVERLOOK?gap:0;
    if(behind)to=Math.min(to,wide/(behind+NOTE_WRAP_WIDTH));
    const left=side&&(side>0?area.left+Math.max(behind*to,12):area.right-Math.max(behind*to,12));
    if(to===scale&&(!left||side*(left-x)>=0)&&x>=area.left&&x<=area.right&&y>=area.top&&y<=area.bottom)return;
    const at=treePoint(root,near.x,near.y);
    // It comes to rest above the middle, which leaves room for a list below it.
    inspect.current?.({x:at.x+(left===undefined?0:(outer.width/2-left)/to),y:at.y+room*.25/to},to,new Event('approach'));
  }
  /** On a phone, shows the whole tree again. */
  function overlook() {
    if(touch())host.current?.querySelector<HTMLButtonElement>('.babel-replay-controls [aria-label="Fit tree"]')?.click();
  }
  useEffect(()=>{
    mounted.current=true;
    return ()=>{mounted.current=false;release.current?.();};
  },[]);
  useLayoutEffect(()=>{
    if(!busy&&!dirty)return;
    const warn=(e:BeforeUnloadEvent)=>e.preventDefault();
    window.addEventListener('beforeunload',warn);
    exitGuard.current=proceed=>{
      if(busy)deferred.current=proceed;
      else confirm(()=>proceed);
    };
    return ()=>{exitGuard.current=null;window.removeEventListener('beforeunload',warn);};
  },[exitGuard,busy,dirty]);

  // A text field belongs to the stage it was opened on. Never apply a
  // half-written Stage Record to the next stage because a thumb scrubbed.
  useLayoutEffect(()=>{
    if(!dirty && !busy)return;
    const elements=host.current?.querySelectorAll<HTMLElement>('.babel-replay-controls>button:not([aria-label="Fit tree"]),.derivation-slider');
    for(const element of elements??[])element.inert=true;
    return ()=>{for(const element of elements??[])element.inert=false;};
  },[dirty,busy]);

  // On switching readings, return to that reading in the same binding.
  useEffect(()=>{
    if(visit.bookmark.analysisIndex===index)return;
    onChange({bookmark:{...visit.bookmark,analysisIndex:index},saved:bookAnalysis(visit.saved,index)});
  },[index,onChange,visit]);

  const onFrame=useCallback((now:number)=>{
    if(!preview) {setFrame(now);onStep(now);}
  },[preview,onStep]);
  const [lastFrame,remember]=useState(frame);
  if(lastFrame!==frame){
    remember(frame);
    if(!preview && !dirty && panel?.kind!=='source' && panel?.kind!=='history')setPanel(null);
  }

  function go(close:()=>void) {
    if(busy) return;
    if(dirty)confirm(()=>close);
    else close();
  }
  function toggle() {
    go(()=>{
      show(null);
      edit(!editing);
      // Finished, it is read whole.
      if(editing)overlook();
      onChange({...visit,bookmark:{...visit.bookmark,editing:!editing}});
    });
  }
  useEffect(()=>{
    if(busy||!waiting.current)return;
    host.current!.querySelector<HTMLButtonElement>(`.ann-tools [aria-label="${waiting.current}"]`)?.click();
    waiting.current=undefined;
  },[busy]);
  /** A press on a tool also ends any writing. It takes effect once that is saved. */
  const press=(name:string,action:()=>void)=>({name,action:()=>{if(busy)waiting.current=name;else action();}});
  /** Saves the edit. What stops it comes back as a message. */
  function write(next:Editable,description:string,{where=frame,then=null,version}:{where?:number;then?:Panel|null;version?:string}={}):string|undefined {
    if(busy)return;
    try {
      const updated=description?recordEdit(reading,next,description,version):next;
      if(updated===reading){drag(undefined);show(then);return;}
      const compiled=scene(updated,where,base);
      wait(true);report('');
      void persist(visit.saved,index,updated,compiled.start).then(saved=>{
        if(!mounted.current)return;
        setBase(compiled);drag(undefined);setFrame(compiled.start);remember(compiled.start);
        previewScene(undefined);markDirty(false);setPanel(then);anchor(undefined);
        onChange({saved,bookmark:{...visit.bookmark,editing,analysisIndex:index,workHash:saved.entry.workHash}});
        wait(false);
        const leave=deferred.current;deferred.current=undefined;
        leave?.();
      },error=>{
        wait(false);drag(undefined);deferred.current=undefined;waiting.current=undefined;
        report('Could not save this edit. '+message(error));
      });
    } catch (e) {drag(undefined);return message(e);}
  }
  function attempt(build:()=>Editable,description:string,options?:Parameters<typeof write>[2]) {
    try {return write(build(),description,options);}
    catch(e){return message(e);}
  }
  /** Says why beside the thing itself. */
  function say(problem:string|undefined,at?:Panel) {
    if(!problem)return;
    if(at)setPanel(at);
    report(problem);
  }
  // On the finished tree, stay at the end even if an edit changes the steps.
  const here=frame===steps.length-1?Number.MAX_SAFE_INTEGER:frame;
  function undo(direction:'past'|'future') {
    if(!a[direction].length)return;
    go(()=>say(attempt(()=>stepHistory(reading,direction),'',{where:here})));
  }
  function storeNote(note:TreeNote) {
    const exists=a.notes.some(n=>n.id===note.id);
    const notes=exists?a.notes.map(n=>n.id===note.id?note:n):[...a.notes,note];
    say(write({...reading,annotation:{...a,notes,hideNotes:false}},exists?'Edit note':'Add note'));
  }
  function moveNote(note:TreeNote) {
    say(write({...reading,annotation:{...a,notes:a.notes.map(n=>n.id===note.id?note:n)}},'Edit note',{then:{kind:'selected',id:note.id}}));
  }
  function startNote(at:Point,tip?:TreeNote['tip'],pin?:Pin) {
    const root=surface(host),note=composeNote(at,tip,base,frame);
    show({kind:'note',pin,note:root&&tip&&!pin?{...fitNote(root,{...note,text:BEFORE_WRITING}),text:''}:note},at);
  }
  /** A note on empty ground grows away from a label it would otherwise run into. */
  function freeNote(root:SVGGElement,{clientX:x,clientY:y}:{clientX:number;clientY:number}) {
    const beside=nodeNear(root,x,y,Infinity),near=beside?labelBox(root,beside):undefined;
    const scale=root.getScreenCTM()!.a,ahead=near?near.x-x:0;
    const side=near&&ahead>0&&ahead-near.width/2<NOTE_WRAP_WIDTH*scale&&Math.abs(near.y-y)<near.height*2?-1:1;
    const at=treePoint(root,x,y);
    startNote(at,undefined,{...at,side,down:near&&near.y>y&&near.y-y<160?-1:1});
    approach(at,{side,beside});
  }
  function finishNote(note:TreeNote,text:string,pin?:Pin) {
    const root=surface(host);
    const written={...note,text};
    if(pin) {
      // It stays where it was written, which is never past the edge of the view.
      const {box:{width,height},line}=layoutNote(written),at=pinned(written,pin,{width,height},line);
      if(!root)return storeNote(at);
      const area=inView(root),within=(n:number,from:number,size:number,own:number)=>clamp(n,from+own/2,Math.max(from+own/2,from+size-own/2));
      return storeNote({...at,x:within(at.x,area.x,area.width,width),y:within(at.y,area.y,area.height,height)});
    }
    // A long new note can need another spot than the one it was begun in.
    storeNote(root&&note.tip&&!note.text&&layoutNote(written).lines.length>2?
      fitNote(root,{...written,x:note.tip.x,y:note.tip.y}):written);
  }
  const isHidden=(stage:number,relation:number)=>!!a.hiddenRelations?.some(r=>r.stage===stage&&r.relation===relation);
  function hide(relations:RelationAddress[],hidden:boolean,then:Panel|null=null) {
    say(attempt(()=>hideRelations(reading,relations,hidden,steps),(hidden?'Hide ':'Show ')+(relations.length===1?
      relationName(reading.derivationStages[relations[0].stage].relations[relations[0].relation]):'relations'),{where:here,then}));
  }
  function removeNote(note:TreeNote){
    say(write({...reading,annotation:{...a,notes:a.notes.filter(n=>n.id!==note.id)}},'Delete note'));
  }
  function changeNotes(notes:TreeNote[],hidden:boolean) {
    say(write({...reading,annotation:{...a,notes,hideNotes:hidden}},hidden?'Hide notes':'Change visible notes'));
  }
  // Everything on the tree is chosen there. Only what is hidden has to be brought back from somewhere else.
  const {hiddenRelations=[]}=a,someNotes=!a.hideNotes&&a.notes.some(n=>!n.hidden),lostNotes=!!a.hideNotes||a.notes.some(n=>n.hidden);
  const shownRelations=steps.flatMap(({replayRelationIdentity:r})=>r?[{stage:r.stageIndex,relation:r.relationIndex}]:[]);
  const hideNotes=()=>changeNotes(a.notes,true),showNotes=()=>changeNotes(a.notes.map(({hidden:_hidden,...n})=>n),false);
  /** The reading with this relation on it, and the frame that shows it. */
  function joined(recipe:Recipe,ids:string[],rows:Row[]) {
    const next=addRelation(reading,steps,frame,composeRelation(recipe,ids,rows));
    const inserted=next.derivationStages[stage].relations.length-1;
    const view=scene(next,frame);
    // Stay on a completed stage. Otherwise show the new moment.
    const at=view.replay.playbackSteps.findIndex(s=>active.operation==='StageRecord' ?
      s.operation==='StageRecord' && s.replayFrameIndex===stage :
      s.replayRelationIdentity?.stageIndex===stage && s.replayRelationIdentity.relationIndex===inserted);
    return {...view,start:at>=0?at:frame};
  }
  function relate(recipe:Recipe,ids:string[],rows:Row[]) {
    try {
      const next=joined(recipe,ids,rows);
      return write(next.reading,'Add '+recipe.title,{where:next.start});
    } catch(error) {return message(error);}
  }
  /** Draws a relation on the tree before it is kept. */
  function sketch(recipe:Recipe|undefined,ids:string[]) {
    if(!recipe||ids.length<recipe.roles.length)return unpreview();
    try {previewScene(joined(recipe,ids,recipe.fields?.map(key=>({key:key||'feature',value:recipe.initial?.[key]??'…'}))??[]));}
    catch {unpreview();}
  }
  function draw(ids:string[],recipe?:Recipe) {
    report('');
    if(recipe&&ids.length===recipe.roles.length&&!recipe.fields)return say(relate(recipe,ids,[]));
    setPanel({kind:'relate',ids,recipe});lookAt(undefined);
    if(recipe&&ids.length<recipe.roles.length)approach(ids.at(-1)!,{back:true});
    sketch(recipe,ids);
  }

  useEffect(()=>{
    const keys=(event:KeyboardEvent)=>{
      if(paused||event.defaultPrevented||event.isComposing)return;
      if(event.key==='Escape'){
        if(exit){confirm(undefined);return;}
        if(panel){event.preventDefault();go(()=>show(null));}
        return;
      }
      if(!editing||(event.target as Element)?.closest?.('textarea,input,select,[contenteditable]'))return;
      const key=event.key.toLowerCase(),command=event.ctrlKey||event.metaKey;
      if(command&&key==='z'){event.preventDefault();undo(event.shiftKey?'future':'past');}
      else if(!command&&!event.altKey&&!panel&&key==='n'){event.preventDefault();show({kind:'place'});}
      // From here the arrow keys walk the tree.
      else if(!command&&!panel&&(key==='arrowdown'||key==='arrowup')){
        const top=reading.derivationStages[stage].workspaceForest.find(n=>n.id&&visible.has(n.id));
        if(top){event.preventDefault();show({kind:'node',id:top.id!,word:false,stage});}
      }
    };
    window.addEventListener('keydown',keys);
    return ()=>window.removeEventListener('keydown',keys);
  });

  function begin(event:React.PointerEvent,note:TreeNote,mode:DragMode) {
    if(busy)return;
    release.current?.();
    release.current=dragNote(host,note,mode,event,drag,moveNote,()=>{
      if(mode==='tip')show({kind:'aim',id:note.id});
      else if(mode==='body'&&selected?.id===note.id)show({kind:'note',note},note);
      else {show({kind:'selected',id:note.id});approach(note);}
    });
  }
  /** Pull a line out of a node: let go on another to join the two, or on
   * empty ground to write a note there. */
  function pullFrom(event:React.PointerEvent,id:string) {
    const root=surface(host)!,owner=host.current!,pointerId=event.pointerId;
    const from={x:event.clientX,y:event.clientY};
    event.preventDefault();
    let pulling=false;
    const move=(next:PointerEvent)=>{
      if(next.pointerId!==pointerId||pulling||Math.hypot(next.clientX-from.x,next.clientY-from.y)<7)return;
      pulling=true;
      owner.setPointerCapture(pointerId);
      show(null);drawFrom(id);
    };
    const clear=()=>{
      if(owner.hasPointerCapture(pointerId))owner.releasePointerCapture(pointerId);
      window.removeEventListener('pointermove',move);
      window.removeEventListener('pointerup',stop);
      window.removeEventListener('pointercancel',stop);
      drawFrom(undefined);
    };
    const stop=(last:PointerEvent)=>{
      if(last.pointerId!==pointerId)return;
      clear();
      if(!pulling||last.type==='pointercancel')return;
      pointer.current=undefined;
      const {clientX:x,clientY:y}=last,over=nodeNear(root,x,y,14);
      if(over&&over!==id&&visible.has(over))return draw([id,over]);
      const label=labelBox(root,id),svg=root.ownerSVGElement!.getBoundingClientRect();
      const panel=owner.querySelector('[data-babel-replay-panel]')!.getBoundingClientRect();
      if(over||!label||Math.hypot(x-label.x,y-label.y)<34||y<svg.top||y>panel.top||x<svg.left||x>svg.right)return;
      const at=treePoint(root,x,y);
      startNote(at,{...treePoint(root,label.x,label.y),node:id},{...at,side:x<label.x?-1:1,down:y<label.y?-1:1});
    };
    window.addEventListener('pointermove',move);
    window.addEventListener('pointerup',stop);
    window.addEventListener('pointercancel',stop);
    release.current=clear;
  }
  function start(event:React.PointerEvent) {
    if(paused||busy||!(event.target as Element).closest('svg[data-babel-tree]'))return;
    if(!event.isPrimary){pointer.current=undefined;return;}
    const id=noteAt(event.target as Element,event.pointerType==='touch'?event:undefined);
    pointer.current={x:event.clientX,y:event.clientY,note:id};
    if(!editing)return;
    // A tap on the tree puts down whatever is being written.
    if(host.current!.contains(document.activeElement))(document.activeElement as HTMLElement).blur();
    const note=id && a.notes.find(n=>n.id===id);
    if (note && !dirty && !preview && panel?.kind!=='place' && panel?.kind!=='aim'){
      pointer.current=undefined;
      begin(event,note,'body');
      return;
    }
    // A finger pans from anywhere, so it pulls only from the node it has chosen.
    const held=!dirty&&!preview&&event.button===0&&(!panel||panel.kind==='node'||panel.kind==='place')&&heldNode(event);
    if(held&&(event.pointerType!=='touch'||panel?.kind==='node'&&panel.id===held))pullFrom(event,held);
  }
  function heldNode(at:{clientX:number;clientY:number}) {
    const root=surface(host),id=root&&nodeNear(root,at.clientX,at.clientY,2);
    return id&&visible.has(id)?id:undefined;
  }
  function clickTree(event:React.MouseEvent) {
    if(paused||busy||!pointer.current || !(event.target as Element).closest('svg[data-babel-tree]'))return;
    const root=surface(host);
    const {x,y,note:id}=pointer.current;
    pointer.current=undefined;
    if (!root || Math.hypot(event.clientX-x,event.clientY-y)>6)return;
    if(!editing){
      // Only a personal copy mounts this editor. An ordinary pan in Replay
      // still belongs to the camera, including a drag that began on a note.
      if(id && a.notes.some(n=>n.id===id)){
        toggle();
        show({kind:'selected',id});
      }
      return;
    }
    const at=treePoint(root,event.clientX,event.clientY);
    const {choices,label}=targetAt(root,event,preview?.replay.playbackSteps[preview.start]?.replayFrameIndex??stage);
    const first=choices[0];
    if(panel?.kind==='source'){if(first)pick.current?.(first);return;}
    if(panel?.kind==='history')return;
    if(panel?.kind==='place'){
      if(label||first)startNote(at,{...at,...(label?{node:label}:{})});
      else return freeNote(root,event);
      approach(at);
      return;
    }
    if(panel?.kind==='aim'&&selected){
      moveNote({...selected,tip:{...at,...(label?{node:label}:{})}});
      return;
    }
    if(panel?.kind==='relate' && !(panel.recipe?panel.ids.length===panel.recipe.roles.length:panel.ids.length>1)){
      if(first?.kind==='node' && visible.has(first.id) && !panel.ids.includes(first.id)){
        draw([...panel.ids,first.id],panel.recipe);
        return;
      }
      if(panel.recipe)return;
    }
    if(event.detail===2&&!first&&!panel){
      freeNote(root,event);
      return;
    }
    if(first?.kind==='node'){
      const node=nodeAt(reading,stage,first.id);
      if(!node)return;
      // A triangle's words belong to the phrase, not to one node.
      if(node.children?.length)first.word=false;
    }
    // Once chooses it. Again writes on it, as with a note.
    if(panel?.kind==='node'&&first?.kind==='node'&&first.id===panel.id&&first.word===panel.word){
      show({kind:'rename',target:panel},point);
      return;
    }
    go(()=>{
      show(choices.length>1?{kind:'choose',choices}:first??null,at);
      if(first)approach(first.kind==='node'?first.id:at);
    });
  }
  const placing=panel?.kind==='place',aiming=panel?.kind==='aim';
  const asking=panel?.kind==='relate'&&panel.recipe&&panel.ids.length<panel.recipe.roles.length?panel.recipe.roles[panel.ids.length]:undefined;
  const hanging=panel?.kind==='more'||panel?.kind==='history'||panel?.kind==='name';
  const controls=<div className="ann-tools" role="group" aria-label="Annotation tools">
    <Tool {...press('Undo',()=>undo('past'))} icon={<UndoIcon/>} disabled={!a.past.length}/>
    <Tool {...press('Redo',()=>undo('future'))} icon={<RedoIcon/>} disabled={!a.future.length}/>
    <Tool {...press('Add note',()=>go(()=>show(placing||aiming?null:{kind:'place'})))} keys="N"
      text="Note" pressed={placing||aiming} icon={<PenIcon/>}/>
    <Tool {...press('More edits',()=>go(()=>show(panel?.kind==='more'?null:{kind:'more'})))} expanded={hanging} icon={<MoreIcon/>}/>
    <Tool {...press('Done',toggle)} text="Done" primary icon={<Check size={15}/>}/>
  </div>;
  const title=(t:Picked)=>{
    if(t.kind==='relation')return relationName(reading.derivationStages[t.stage].relations[t.index]);
    const n=nodeAt(reading,t.stage,t.id);
    return n?t.word&&n.word?n.word:nodeName(n):t.id;
  };
  const close=()=>go(()=>show(null));
  const wide=panel?.kind==='source';
  // Choices stand beside what was chosen, writing happens on the thing itself,
  // and a list hangs from its button. Nothing takes the tree's place.
  let strip:ReactNode=null,lens:ReactNode=null,pop:ReactNode=null;
  const actions=(label:string,choices:Choice[],more:Partial<Parameters<typeof Strip>[0]>={})=>
    <Strip key={label} host={host} label={label} point={point} choices={choices} message={problem} {...more}/>;
  /** The arrow keys walk the tree from the chosen node. */
  function walk(event:React.KeyboardEvent,id:string,to:(id:string)=>void) {
    if(!event.key.startsWith('Arrow'))return;
    const nodes=nodesOf(reading.derivationStages[stage]).filter(n=>visible.has(n.id!));
    const parent=nodes.find(n=>n.children?.some(c=>c.id===id)),node=nodes.find(n=>n.id===id);
    const sisters=parent?.children??reading.derivationStages[stage].workspaceForest;
    const at=sisters.findIndex(n=>n.id===id);
    const next=event.key==='ArrowUp'?parent:event.key==='ArrowDown'?node?.children?.[0]:sisters[at+(event.key==='ArrowRight'?1:-1)];
    event.preventDefault();event.stopPropagation();
    if(next?.id&&visible.has(next.id))to(next.id);
  }
  const more='.ann-tools [aria-label="More edits"]';
  switch(panel?.kind) {
    case 'more':
      pop=<Pop key="more" host={host} trigger={more} label="More edits" className="ann-menu"><ul className="ann-list">{([
        ...(someNotes?[['Hide notes',hideNotes] as const]:[]),
        ...(lostNotes&&a.notes.length?[['Show notes',showNotes] as const]:[]),
        ...(shownRelations.length?[['Hide relations',()=>hide(shownRelations,true)] as const]:[]),
        ...(hiddenRelations.length?[['Show relations',()=>hide(hiddenRelations,false)] as const]:[]),
        ['Name analysis',()=>show({kind:'name'})],
        ['Version history',()=>{show({kind:'history'});overlook();}],
        ['Edit JSON',()=>show({kind:'source',stage})],
      ] as const).map(([name,act])=><li key={name}><button type="button" data-row onClick={act}>{name}</button></li>)}</ul></Pop>;break;
    case 'choose':
      strip=actions('Select a relation',panel.choices.map(t=>({name:title(t),act:()=>show(t,point)})));break;
    case 'node': {
      const t=panel,folded=!!a.folded?.includes(t.id);
      const phrase=!t.word&&!!nodeAt(reading,t.stage,t.id)?.children?.length;
      const act=folded?'Remove triangle':'Triangle',open=phrase&&!folded&&mustStayOpen(reading,t.id,steps);
      strip=actions(title(t),[
        {name:t.word?'Replace':'Rename',label:t.word?'Replace word':'Rename',keys:'Enter',act:()=>show({kind:'rename',target:t},point)},
        {name:'Relation',label:'Add a relation',keys:'r',act:()=>{anchor(point);draw([t.id]);}},
        ...(phrase?[{name:folded?'Open':act,label:act,keys:'t',off:open,hint:open?'Can’t draw a triangle over a movement.':undefined,
          act:()=>say(attempt(()=>foldPhrase(reading,t.id,steps),act+' '+title(t),{where:here}))}]:[]),
        {name:'Note',label:'Add a note here',keys:'n',act:()=>{
          const root=surface(host),box=root&&anchorOf(root,undefined,point);
          if(!root||!box)return;
          const at=treePoint(root,box.x,box.y);
          startNote(at,{...at,node:t.id});
        }},
      ],{onKeyDown:event=>walk(event,t.id,id=>show({kind:'node',id,word:false,stage}))});break;
    }
    case 'relation': {
      const t=panel,claim=reading.derivationStages[t.stage]?.relations[t.index];
      if(!claim)break;
      const off=isHidden(t.stage,t.index),name=relationName(claim),turned=reversed(claim);
      const played=steps.findIndex(s=>s.replayRelationIdentity?.stageIndex===t.stage && s.replayRelationIdentity.relationIndex===t.index)<=frame;
      strip=actions(name,[
        ...(plaqueRows(claim)?[{name:'Edit',label:'Edit '+name,keys:'Enter',act:()=>show({kind:'values',target:t},point)}]:[]),
        ...(turned?[{name:'Reverse',label:'Reverse '+name,keys:'x',act:()=>say(attempt(()=>replaceRelation(reading,t.stage,t.index,turned),'Reverse '+name,{where:here,then:t}))}]:[]),
        {name:off?'Show':'Hide',label:(off?'Show ':'Hide ')+name,keys:'h',act:()=>hide([{stage:t.stage,relation:t.index}],!off)},
        {name:'Remove',label:'Remove '+name,keys:'Delete Backspace',act:()=>say(attempt(()=>replaceRelation(reading,t.stage,t.index),'Remove '+name,
          {where:played?Math.max(0,frame-1):frame}))},
      ]);break;
    }
    case 'values': {
      const t=panel.target,claim=reading.derivationStages[t.stage].relations[t.index],name=relationName(claim);
      lens=<PlaqueLens key={t.stage+':'+t.index} host={host} title={name} rows={plaqueRows(claim)??[]} point={point} about={endsOf(claim)} fixed={claim.relation==='ThetaAssignment'&&!claim.values}
        leave={()=>show(null)} keep={edited=>attempt(()=>replaceRelation(reading,t.stage,t.index,withRows(claim,edited)),'Edit '+name)}/>;break;
    }
    case 'rename': {
      const t=panel.target,field=t.word?'word':'label',name=t.word?'Replace word':'Rename';
      lens=<LabelLens key={t.id+field} host={host} name={t.word?'Word':'Label'} initial={nodeAt(reading,t.stage,t.id)![field]??''}
        leave={()=>show(null)} keep={text=>say(attempt(()=>renameNode(reading,t.stage,t.id,field,text,steps),name),t)}/>;break;
    }
    case 'note': {
      const {note,pin}=panel;
      lens=<NoteLens key={note.id} host={host} note={note} pin={pin} leave={()=>show(null)} keep={text=>finishNote(note,text,pin)}/>;break;
    }
    case 'relate': {
      const {ids,recipe,held}=panel;
      if(!recipe)pop=<RelationPicker host={host} ids={ids} point={point} leave={close} look={next=>sketch(next,ids)} choose={next=>draw(ids,next)}/>;
      else if(asking)pop=<Thread key={ids.length} host={host} ids={ids} role={asking} held={held} onKeyDown={event=>{
        if(event.key==='Enter'&&held&&!ids.includes(held)){event.preventDefault();event.stopPropagation();draw([...ids,held],recipe);}
        else walk(event,held??ids.at(-1)!,id=>setPanel({...panel,held:id}));
      }}/>;
      else lens=<PlaqueLens key={recipe.relation} drawing about={ids} host={host} title={recipe.title} point={point} examples={recipe.examples}
        rows={recipe.fields!.map(key=>({key,value:recipe.initial?.[key]??''}))} fixed={recipe.relation==='ThetaAssignment'}
        leave={()=>show(null)} keep={rows=>relate(recipe,ids,rows)}/>;
      break;
    }
    case 'name':
      pop=<Pop key="name" host={host} trigger={more} label="Name analysis" className="ann-naming">
        <InPlace label={multiple?'Analysis '+(index+1):'Analysis name'} text={a.name??''} placeholder="Name this analysis" start limit={80} save={name=>{
          const {name:_prior,...fields}=a;
          say(write({...reading,annotation:name?{...fields,name}:fields},'Name analysis'));
        }}/></Pop>;break;
    case 'history':
      pop=<Pop key="history" host={host} trigger={more} label="Version history" className="ann-history">
        <History base={base} preview={next=>next?previewScene(next):unpreview()}
          name={version=>say(write(reading,'Name version',{version,then:{kind:'history'}}))}
          restore={candidate=>say(write(candidate.reading,'Restore version',{where:candidate.start}))}/></Pop>;break;
  }
  // The statement heads the Stage record, which is written where it is read.
  const shownStage=preview?.replay.playbackSteps[preview.start]?.replayFrameIndex??stage;
  const record=<><PenLine className="ann-nib" size={11} aria-hidden="true"/><InPlace key={shownStage} label="Stage record" text={reading.derivationStages[shownStage].stageRecord} limit={16000}
    save={value=>say(attempt(()=>editRecord(reading,shownStage,value),'Edit Stage record'))}/></>;
  // Multiple analyses have their own picker above Replay. At narrow
  // widths the editing tools share the existing playback row instead.
  const insetTools=crowded&&!wide;
  const tools=editing?controls:<div className="ann-tools">{!!a.notes.length&&<Tool name={someNotes?'Hide notes':'Show notes'} text="Notes" action={someNotes?hideNotes:showNotes} icon={someNotes?<Eye size={16}/>:<EyeOff size={16}/>}/>}
    <Tool name="Edit copy" text="Edit copy" action={toggle} icon={<PenIcon/>}/></div>;
  const alone=!strip&&!lens&&problem;
  return <div ref={host} className="ann" data-editing={editing||undefined} data-aside={wide||undefined} data-writing={panel?.kind==='rename'?'label':undefined}
    data-compact={insetTools||undefined} data-placing={placing||aiming||!!asking||!!pull||undefined} data-pending={busy||undefined}
    onPointerDownCapture={start} onClickCapture={clickTree}
    onTouchStartCapture={event=>{
      const touch=event.changedTouches[0];
      if(editing && (noteAt(event.target as Element,touch) || panel?.kind==='node'&&heldNode(touch)===panel.id))event.stopPropagation();
    }}
    onKeyDownCapture={event=>{
      if((dirty||busy) && (event.key==='ArrowRight'||event.key==='ArrowLeft') &&
        !(event.target as Element).closest('textarea,input,select,[contenteditable]'))event.stopPropagation();
    }}>
    <div className="ann-stage">
      <ViewErrorBoundary resetKey={view.reading}>
        <TreeVisualizer animated autoPlay={false} pausePlayback={paused||!!panel}
          initialReplayStep={view.start} onReplayStepChange={onFrame} preparedReplay={view.replay} data={view.data}
          sentence={view.sentence} inputTokens={view.inputTokens} sentenceCheck={view.reading.sentenceCheck}
          annotation={annotation} editingCopy={editing} inspectRef={inspect} derivationStages={view.stages}
          desk={{
            controls:insetTools?tools:undefined,
            record:editing&&!preview?record:undefined,
          }}/>
      </ViewErrorBoundary>
    </div>
    {!paused&&<>
      {pickTarget&&!lens&&!drawn&&<Selection host={host}/>}
      {panel?.kind==='relate'&&!lens&&panel.ids.map((id,i)=><Selection key={id} host={host} participant={id} role={panel.recipe?.roles[i]}/>)}
      {pull&&<><Selection host={host} participant={pull}/><Thread host={host} ids={[pull]}/></>}
      {!wide&&<div className="ann-bar">
        {(placing||aiming||asking)?<p role="status">{asking?'Choose the '+asking:(touch()?'Tap ':'Click ')+(aiming?'its new end':'anywhere')}</p>:
          editing&&!panel&&!a.past.length&&!a.future.length&&<p className="ann-start">Tap any part of the tree</p>}
        {!insetTools&&tools}
      </div>}
      {wide&&<aside className="ann-aside" aria-label="Edit JSON">
        <Source base={base} initial={panel.stage} preview={previewScene} pick={pick} look={lookAt} close={close}
          markDirty={markDirty} apply={candidate=>say(write(candidate.reading,'Edit source',{where:candidate.start}))}/>
        {problem&&<p role="alert">{problem}</p>}
      </aside>}
      {strip}{lens}{pop}
      {editing&&visibleNote&&atFrame(visibleNote,active)&&!aiming&&<>
        <Handles host={host} note={visibleNote} begin={(event,mode)=>begin(event,visibleNote,mode)}
          aim={()=>show({kind:'aim',id:visibleNote.id})}/>
        {!draft&&selected&&actions('Note',[
          {name:'Edit',label:'Edit note',keys:'Enter',act:()=>show({kind:'note',note:selected},selected)},
          {name:selected.single?'Keep on':'This frame',label:selected.single?'Keep on':'This frame only',hint:selected.single?'Show it on the frames that follow as well':'Show it on this frame only',keys:'f',act:()=>{
            const {single,...rest}=selected;
            moveNote(single?rest:{...rest,single:true});
          }},
          {name:'Hide',label:'Hide note',keys:'h',act:()=>changeNotes(a.notes.map(n=>n.id===selected.id?{...n,hidden:true}:n),false)},
          {name:'Delete',label:'Delete note',keys:'Delete Backspace',act:()=>removeNote(selected)},
        ],{note:selected})}
      </>}
      {alone&&!wide&&<div className="ann-problem" role="alert"><p>{problem}</p>
        <Tool name="Dismiss" action={()=>report('')} icon={<X size={15}/>}/></div>}
      {exit&&<Leaving stay={()=>confirm(undefined)}>
        <h2>Discard unsaved changes?</h2>
        <footer><button autoFocus onClick={()=>confirm(undefined)}>Keep editing</button>
          <button className="ann-delete" onClick={()=>{confirm(undefined);show(null);exit();}}>Discard</button></footer>
      </Leaving>}
    </>}
  </div>;
}
