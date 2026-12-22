import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Check, X, ZoomIn } from 'lucide-react';
import type { CopyProps } from './CopyReplay';
import { saveAnnotation } from '../../services/treeBankStore.ts';
import { bookAnalysis } from '../../services/libraryShelf.ts';
import { recordEdit, stepHistory, type Editable, type Point, type RelationAddress, type TreeNote } from '../../services/annotations.ts';
import { addRelation, editRecord, foldPhrase, hideRelations, nodeAt, nodesOf, renameNode, replaceRelation } from '../../services/annotationEdits.ts';
import TreeVisualizer from '../TreeVisualizer';
import ViewErrorBoundary from '../ViewErrorBoundary';
import { scene, message, type Scene, type Picked } from './scene';
import { Handles, Selection, anchorOf, dragNote, highlight, noteAt, surface, targetAt, useEditorViewport, type DragMode } from './interaction';
import { atFrame, layoutNote, NOTE_WRAP_WIDTH, positionNote, treePoint } from './noteInk';
import { composeRelation, plaqueRows, relationName, withRows, type Recipe, type Row } from '../../services/annotationRelations.ts';
import { Branches, type Choice } from './Branches';
import { LabelLens, NoteLens, PlaqueLens } from './Lens';
import { nodeName } from './names';
import { Catalogue, Contents, InPlace, Notes, Page, Participants } from './PanelPages';
import { MoreIcon, PenIcon, PenInHand, RedoIcon, UndoIcon } from './tools';
import { Source, type Scope } from './Source';
import { History } from './History';

type Props=CopyProps & {persist?:typeof saveAnnotation};
type NodeTarget=Extract<Picked,{kind:'node'}>;
type Panel=
  | {kind:'more'|'record'|'notes'|'history'|'name'|'browse'|'place'}
  | {kind:'choose';choices:Picked[]}
  | {kind:'source';scope:Scope}
  | {kind:'note';note:TreeNote}
  | {kind:'selected'|'aim';id:string}
  | Picked
  | {kind:'rename'|'gallery';target:NodeTarget}
  | {kind:'values';target:Extract<Picked,{kind:'relation'}>}
  | {kind:'compose';recipe:Recipe;ids:string[];flipped?:boolean;target:NodeTarget};
type Show = (next:Panel|null,at?:Point)=>void;

function Tool({name,icon,action,disabled,text,primary=false,expanded,pressed}:{
  name:string;icon:ReactNode;action:()=>void;disabled?:boolean;text?:string;primary?:boolean;expanded?:boolean;pressed?:boolean;
}) {
  return <button type="button" className={primary?'ann-primary':text?'ann-text':'ann-icon'} title={name} aria-label={name}
    disabled={disabled} aria-expanded={expanded} aria-pressed={pressed} onClick={action}>{icon}{text&&<span>{text}</span>}</button>;
}

function composeNote(at:Point,target:string|undefined,view:Scene,frame:number):TreeNote {
  const step=view.replay.playbackSteps[frame];
  return {...at,id:crypto.randomUUID(),text:'',fitText:true,width:NOTE_WRAP_WIDTH,
    stage:step.replayFrameIndex!,step:step.replayStageStepIndex??0,
    tip:target?{...at,node:target}:at};
}

// Leave room for a line or two before there is anything to measure.
const BEFORE_WRITING='What this node is doing here in the tree';

function fitNote(root:SVGGElement,note:TreeNote) {
  const scale=root.getScreenCTM()!.a;
  const svg=root.ownerSVGElement!;
  const bounds=svg.getBoundingClientRect();
  const header=svg.parentElement!.querySelector('[data-babel-replay-header]')!.getBoundingClientRect();
  const panel=svg.parentElement!.querySelector('[data-babel-replay-panel]')!.getBoundingClientRect();
  const top=header.bottom+8;
  const start=treePoint(root,bounds.left+24,top);
  return positionNote(root,note,{...start,width:(bounds.width-48)/scale,height:(panel.top-top-12)/scale});
}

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
  const show:Show=(next,at)=>{
    setPanel(next);anchor(at);report('');markDirty(false);
    if(preview){previewScene(undefined);setBase({...base,start:frame});}
  };
  const pickTarget=panel ? ('target' in panel ? panel.target : panel.kind==='node'||panel.kind==='relation' ? panel : undefined) : undefined;
  useLayoutEffect(()=>highlight(host,pickTarget),[pickTarget]);
  function zoomIn(event:React.MouseEvent) {
    const root=surface(host);
    const box=root && anchorOf(root,undefined,point);
    if(!root || !box)return;
    const center=treePoint(root,box.x,box.y);
    const factor=pickTarget?.kind==='node'?25/box.height:Math.min(3,180/box.width);
    inspect.current?.(center,root.getScreenCTM()!.a*Math.max(1.2,factor),event.nativeEvent);
    anchor(center);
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
  function startNote(at:Point,target?:string) {
    const root=surface(host),note=composeNote(at,target,base,frame);
    show({kind:'note',note:root?{...fitNote(root,{...note,text:BEFORE_WRITING}),text:''}:note},at);
  }
  function finishNote(note:TreeNote,text:string) {
    const root=surface(host);
    const written={...note,text};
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
  function changeNotes(notes:TreeNote[],hidden:boolean,then:Panel|null=null) {
    say(write({...reading,annotation:{...a,notes,hideNotes:hidden}},'Change visible notes',{then}));
  }
  function relate(recipe:Recipe,ids:string[],rows:Row[]) {
    try {
      const next=addRelation(reading,steps,frame,composeRelation(recipe,ids,rows));
      const inserted=next.derivationStages[stage].relations.length-1;
      // Stay on a completed stage. Otherwise show the new moment.
      const at=scene(next,frame).replay.playbackSteps.findIndex(s=>active.operation==='StageRecord' ?
        s.operation==='StageRecord' && s.replayFrameIndex===stage :
        s.replayRelationIdentity?.stageIndex===stage && s.replayRelationIdentity.relationIndex===inserted);
      return write(next,'Add '+recipe.title,{where:at>=0?at:frame});
    } catch(error) {return message(error);}
  }
  function participants(panel:Extract<Panel,{kind:'compose'}>,ids:string[]) {
    report('');
    const {recipe}=panel;
    if(ids.length===recipe.roles.length&&!recipe.fields)return say(relate(recipe,panel.flipped?[...ids].reverse():ids,[]));
    setPanel({...panel,ids,target:ids[0]===panel.target.id?panel.target:{...panel.target,id:ids[0],word:false}});
  }

  useEffect(()=>{
    const keys=(event:KeyboardEvent)=>{
      if(paused||event.defaultPrevented||event.isComposing)return;
      if(event.key==='Escape'){
        if(exit){confirm(undefined);return;}
        if(panel){event.preventDefault();go(()=>show(null));}
        return;
      }
      if(!editing||!(event.ctrlKey||event.metaKey)||event.key.toLowerCase()!=='z')return;
      if((event.target as Element)?.closest('textarea,input,select,[contenteditable]'))return;
      event.preventDefault();undo(event.shiftKey?'future':'past');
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
      else show({kind:'selected',id:note.id});
    });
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
    }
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
      startNote(at,label);
      return;
    }
    if(panel?.kind==='aim'&&selected){
      moveNote({...selected,tip:{...at,...(label?{node:label}:{})}});
      return;
    }
    if(panel?.kind==='compose' && panel.ids.length<panel.recipe.roles.length){
      if(first?.kind==='node' && visible.has(first.id) && !panel.ids.includes(first.id)){
        participants(panel,[...panel.ids,first.id]);
      }
      return;
    }
    if(first?.kind==='node'){
      const node=nodeAt(reading,stage,first.id);
      if(!node)return;
      // A triangle's words belong to the phrase, not to one node.
      if(node.children?.length)first.word=false;
    }
    if(panel?.kind==='node'&&first?.kind==='node'&&first.id===panel.id&&first.word===panel.word){
      show(null);
      return;
    }
    go(()=>show(choices.length>1?{kind:'choose',choices}:first??null,at));
  }
  const page=(kind:'browse'|'record'|'name'|'history')=>()=>show({kind});
  const visibleCount=a.hideNotes?0:a.notes.filter(n=>!n.hidden).length;
  const notesButton=a.notes.length>0&&<button type="button" className="ann-notes-toggle" aria-label="Notes" aria-expanded={panel?.kind==='notes'}
    aria-description={visibleCount+' of '+a.notes.length+' visible'}
    onClick={()=>go(()=>show(panel?.kind==='notes'?null:{kind:'notes'}))}>Notes <span>{visibleCount<a.notes.length&&visibleCount+'/'}{a.notes.length}</span></button>;
  const placing=panel?.kind==='place',aiming=panel?.kind==='aim';
  const controls=<div className="ann-tools" role="group" aria-label="Annotation tools">
    <Tool {...press('Undo',()=>undo('past'))} icon={<UndoIcon/>} disabled={!a.past.length}/>
    <Tool {...press('Redo',()=>undo('future'))} icon={<RedoIcon/>} disabled={!a.future.length}/>
    <Tool {...press('Add note',()=>go(()=>show(placing||aiming?null:{kind:'place'})))}
      text={placing?'Tap the tree':aiming?'Tap its new end':'Add note'} pressed={placing||aiming} icon={<PenIcon/>}/>
    <Tool {...press('More edits',()=>go(()=>show(panel?.kind==='more'?null:{kind:'more'})))} expanded={panel?.kind==='more'} icon={<MoreIcon/>}/>
    <Tool {...press('Done',toggle)} text="Done" primary icon={<Check size={16}/>}/>
  </div>;
  const title=(t:Picked)=>{
    if(t.kind==='relation')return relationName(reading.derivationStages[t.stage].relations[t.index]);
    const n=nodeAt(reading,t.stage,t.id);
    return n?t.word&&n.word?n.word:nodeName(n):t.id;
  };
  const close=()=>go(()=>show(null));
  const wide=panel?.kind==='source';
  // Choices grow from what was tapped, writing happens on the thing itself,
  // and anything that needs room opens in the panel under the tree.
  let grown:ReactNode=null,lens:ReactNode=null,sheet:ReactNode=null;
  const branches=(label:string,choices:Choice[],more:Partial<Parameters<typeof Branches>[0]>={})=>
    <Branches key={label} host={host} label={label} point={point} choices={choices} message={problem} {...more}/>;
  /** The arrow keys walk the tree from the chosen node. */
  function walk(event:React.KeyboardEvent,t:NodeTarget) {
    if(!event.key.startsWith('Arrow'))return;
    const nodes=nodesOf(reading.derivationStages[stage]).filter(n=>visible.has(n.id!));
    const parent=nodes.find(n=>n.children?.some(c=>c.id===t.id)),node=nodes.find(n=>n.id===t.id);
    const sisters=parent?.children??reading.derivationStages[stage].workspaceForest;
    const at=sisters.findIndex(n=>n.id===t.id);
    const next=event.key==='ArrowUp'?parent:event.key==='ArrowDown'?node?.children?.[0]:sisters[at+(event.key==='ArrowRight'?1:-1)];
    event.preventDefault();event.stopPropagation();
    if(next?.id&&visible.has(next.id))show({kind:'node',id:next.id,word:false,stage});
  }
  switch(panel?.kind) {
    case 'more':
      grown=branches('More edits',[
        {name:'Nodes and relations',act:page('browse')},
        {name:'Stage record',act:page('record')},
        {name:'Name analysis',act:page('name')},
        {name:'Version history',act:page('history')},
        {name:'Edit source',detail:'JSON',act:()=>show({kind:'source',scope:{stage,field:'all'}})},
      ],{trigger:'.ann-tools [aria-expanded=true]',message:undefined});break;
    case 'choose':
      grown=branches('Select a relation',panel.choices.map(t=>({name:title(t),act:()=>show(t,point)})));break;
    case 'node': {
      const t=panel,folded=!!a.folded?.includes(t.id);
      const phrase=!t.word&&!!nodeAt(reading,t.stage,t.id)?.children?.length;
      const act=folded?'Remove triangle':'Triangle';
      grown=branches(title(t),[
        {name:t.word?'Replace word':'Rename',keys:'Enter',act:()=>show({kind:'rename',target:t},point)},
        {name:'Add note',label:'Add a note here',keys:'n',act:()=>{
          const root=surface(host),box=root&&anchorOf(root,undefined,point);
          if(root&&box)startNote(treePoint(root,box.x,box.y),t.id);
        }},
        {name:'Add relation',label:'Add a relation',keys:'r',act:()=>show({kind:'gallery',target:t},point)},
        ...(phrase?[{name:act,keys:'t',hint:folded?'Show the branches inside':'Draw this phrase as a triangle',
          act:()=>say(attempt(()=>foldPhrase(reading,t.id,steps),act+' '+title(t),{where:here}))}]:[]),
      ],{onKeyDown:event=>walk(event,t)});break;
    }
    case 'relation': {
      const t=panel,claim=reading.derivationStages[t.stage]?.relations[t.index];
      if(!claim)break;
      const off=isHidden(t.stage,t.index),name=relationName(claim);
      const played=steps.findIndex(s=>s.replayRelationIdentity?.stageIndex===t.stage && s.replayRelationIdentity.relationIndex===t.index)<=frame;
      grown=branches(name,[
        ...(plaqueRows(claim)?[{name:'Edit',label:'Edit '+name,keys:'Enter',act:()=>show({kind:'values',target:t},point)}]:[]),
        {name:off?'Show':'Hide',label:(off?'Show ':'Hide ')+name,keys:'h',act:()=>hide([{stage:t.stage,relation:t.index}],!off)},
        {name:'Remove',label:'Remove '+name,keys:'Delete Backspace',act:()=>say(attempt(()=>replaceRelation(reading,t.stage,t.index),'Remove '+name,
          {where:played?Math.max(0,frame-1):frame}))},
      ]);break;
    }
    case 'values': {
      const t=panel.target,claim=reading.derivationStages[t.stage].relations[t.index],name=relationName(claim);
      const rows=plaqueRows(claim)??[];
      lens=<PlaqueLens key={t.stage+':'+t.index} host={host} title={name} rows={rows} point={point} fixed={claim.relation==='ThetaAssignment'&&!claim.values}
        leave={()=>show(null)} keep={edited=>attempt(()=>replaceRelation(reading,t.stage,t.index,withRows(claim,edited)),'Edit '+name)}/>;break;
    }
    case 'rename': {
      const t=panel.target,field=t.word?'word':'label',name=t.word?'Replace word':'Rename';
      lens=<LabelLens key={t.id+field} host={host} name={t.word?'Word':'Label'} initial={nodeAt(reading,t.stage,t.id)![field]??''}
        leave={()=>show(null)} keep={text=>say(attempt(()=>renameNode(reading,t.stage,t.id,field,text,steps),name),t)}/>;break;
    }
    case 'note':
      lens=<NoteLens key={panel.note.id} host={host} note={panel.note} leave={()=>show(null)} keep={text=>finishNote(panel.note,text)}/>;break;
    case 'gallery':
      sheet=<Catalogue target={title(panel.target)} close={close} choose={recipe=>
        participants({kind:'compose',recipe,target:panel.target,ids:[]},[panel.target.id])}/>;break;
    case 'compose': {
      const {recipe,ids,flipped}=panel;
      sheet=<Participants recipe={recipe} ids={ids} flipped={!!flipped} close={close} flip={()=>setPanel({...panel,flipped:!flipped})}
        available={nodesOf(reading.derivationStages[stage]).filter(n=>n.id&&visible.has(n.id))} select={next=>participants(panel,next)}/>;
      if(recipe.fields&&ids.length===recipe.roles.length)
        lens=<PlaqueLens key={recipe.relation} host={host} title={recipe.title} point={point} examples={recipe.examples}
          rows={recipe.fields.map(key=>({key,value:recipe.initial?.[key]??''}))} fixed={recipe.relation==='ThetaAssignment'}
          leave={()=>show(null)} keep={rows=>relate(recipe,flipped?[...ids].reverse():ids,rows)}/>;
      break;
    }
    case 'browse':
      sheet=<Contents reading={reading} stage={stage} visible={visible} steps={steps.slice(0,frame+1)} pick={target=>show(target)}
        hide={(relations,hidden)=>hide(relations,hidden,{kind:'browse'})} close={close}/>;break;
    case 'notes':
      sheet=<Notes reading={reading} close={close} change={(notes,hidden)=>changeNotes(notes,hidden,{kind:'notes'})}
        open={note=>show({kind:'selected',id:note.id})}/>;break;
    case 'name':
      sheet=<Page title="Name analysis" context={multiple?'Analysis '+(index+1):undefined} close={close}>
        <p className="ann-name"><InPlace label={multiple?'Analysis '+(index+1):'Analysis name'} text={a.name??''} placeholder="Untitled" start limit={80} save={name=>{
          const {name:_prior,...fields}=a;
          say(write({...reading,annotation:name?{...fields,name}:fields},'Name analysis'));
        }}/><small dir="auto">{base.sentence}</small></p>
      </Page>;break;
    case 'history':
      sheet=<History base={base} preview={previewScene} close={close}
        name={version=>say(write(reading,'Name version',{version,then:{kind:'history'}}))}
        restore={candidate=>say(write(candidate.reading,'Restore version',{where:candidate.start}))}/>;break;
  }
  // The statement heads the Stage record, which is written where it is read.
  const shownStage=preview?.replay.playbackSteps[preview.start]?.replayFrameIndex??stage;
  const record=(start=false)=><InPlace key={shownStage} label="Stage record" text={reading.derivationStages[shownStage].stageRecord} start={start} limit={16000}
    save={value=>say(attempt(()=>editRecord(reading,shownStage,value),'Edit Stage record'))}/>;
  // Multiple analyses have their own picker above Replay. At narrow
  // widths the editing tools share the existing playback row instead.
  const insetTools=crowded&&!wide;
  const tools=editing?controls:<div className="ann-tools"><Tool name="Edit copy" text="Edit copy" action={toggle} icon={<PenIcon/>}/></div>;
  const zoomButton=<button type="button" className="ann-zoom ann-icon" onClick={zoomIn}
    title="Zoom to selection" aria-label="Zoom to selection"><ZoomIn size={16}/></button>;
  const alone=!grown&&!lens&&problem;
  return <div ref={host} className="ann" data-editing={editing||undefined} data-aside={wide||undefined} data-writing={panel?.kind==='rename'?'label':panel?.kind==='values'?'plaque':undefined}
    data-compact={insetTools||undefined} data-placing={placing||aiming||panel?.kind==='compose'||undefined} data-pen={placing||aiming||undefined} data-pending={busy||undefined}
    onPointerDownCapture={start} onClickCapture={clickTree}
    onTouchStartCapture={event=>{
      if(editing && noteAt(event.target as Element,event.changedTouches[0]))event.stopPropagation();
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
            controls:insetTools?<>{!editing&&notesButton}{tools}</>:panel?.kind==='node'?zoomButton:undefined,
            sheet,
            record:editing&&!preview?record():undefined,
            details:panel?.kind==='record'?<>
              <p className="serif italic text-[14px] sm:text-[18px] leading-snug sm:leading-tight text-emerald-300/90">{reading.derivationStages[stage].statement}</p>
              <p className="text-[13px] leading-[1.5] text-white/85 whitespace-pre-line">
                <span className="font-semibold text-emerald-300 mr-1.5">Stage record</span>{record(true)}</p>
            </>:undefined,
          }}/>
      </ViewErrorBoundary>
    </div>
    {!paused&&<>
      {pickTarget&&!lens&&<Selection host={host}/>}
      {panel?.kind==='compose'&&panel.ids.slice(1).map(id=><Selection key={id} host={host} participant={id}/>)}
      {!wide&&(!insetTools||editing)&&<div className="ann-bar">
        {notesButton}{insetTools?panel?.kind==='node'&&zoomButton:tools}
      </div>}
      {wide&&<aside className="ann-aside"><section aria-label="Edit source" className="ann-card">
        <header><Tool name="Close" action={close} icon={<X size={17}/>}/></header>
        <Source base={base} initial={panel.scope} preview={previewScene} pick={pick}
          markDirty={markDirty} apply={candidate=>say(write(candidate.reading,'Edit source',{where:candidate.start}))}/>
        {problem&&<p role="alert">{problem}</p>}
      </section></aside>}
      {grown}{lens}
      {(placing||aiming)&&<PenInHand host={host}/>}
      {(placing||aiming)&&<p role="status" className="sr-only">{aiming?'Choose where the note points.':'Tap the tree to place a note.'}</p>}
      {editing&&visibleNote&&atFrame(visibleNote,active)&&!aiming&&<>
        <Handles host={host} note={visibleNote} begin={(event,mode)=>begin(event,visibleNote,mode)}
          aim={()=>show({kind:'aim',id:visibleNote.id})}/>
        {!draft&&selected&&branches('Note',[
          {name:'Edit',label:'Edit note',keys:'Enter',act:()=>show({kind:'note',note:selected},selected)},
          {name:selected.single?'Keep on':'This frame only',hint:selected.single?'Show it on the frames that follow as well':undefined,keys:'f',act:()=>{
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
