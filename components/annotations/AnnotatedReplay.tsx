import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, Check, Ellipsis, Redo2, Undo2, X, ZoomIn } from 'lucide-react';
import type { CopyProps } from './CopyReplay';
import { saveAnnotation } from '../../services/treeBankStore.ts';
import { bookAnalysis } from '../../services/libraryShelf.ts';
import { recordEdit, stepHistory, type Editable, type Point, type RelationAddress, type TreeNote } from '../../services/annotations.ts';
import { addRelation, editRecord, foldPhrase, hideRelations, nodeAt, renameNode, replaceRelation } from '../../services/annotationEdits.ts';
import TreeVisualizer from '../TreeVisualizer';
import ViewErrorBoundary from '../ViewErrorBoundary';
import { scene, message, type Scene, type Picked } from './scene';
import { Floating, Handles, NoteActions, dragNote, highlight, noteAt, surface, targetAt, Selection, pickedBox, useEditorViewport, type DragMode } from './interaction';
import { atFrame, NOTE_WRAP_WIDTH, positionNote, treePoint } from './noteInk';
import { Compose, EditRelation, Gallery, nodeName, relationName, type Recipe } from './Relations';
import { Source, scopeFor, type Scope } from './Source';
import { History } from './History';
import { Browse, NoteList, TextField, WriteNote } from './EditorFields';
import './annotations.css';

type Props=CopyProps & {persist?:typeof saveAnnotation};
type Panel=
  | {kind:'more'|'record'|'notes'|'history'|'name'|'browse'|'place'}
  | {kind:'choose';choices:Picked[]}
  | {kind:'source';scope:Scope}
  | {kind:'note';note:TreeNote}
  | {kind:'selected'|'aim';id:string}
  | Picked
  | {kind:'rename'|'gallery';target:Extract<Picked,{kind:'node'}>}
  | {kind:'compose';recipe:Recipe;ids:string[];target:Extract<Picked,{kind:'node'}>};
type Show = (next:Panel|null,at?:Point)=>void;

function Tool({name,icon,action,disabled,label=false,primary=false,expanded,pressed}:{
  name:string;icon:ReactNode;action:()=>void;disabled?:boolean;label?:boolean;primary?:boolean;expanded?:boolean;pressed?:boolean;
}) {
  return <button type="button" className={primary?'ann-primary':label?'ann-text':'ann-icon'} title={name} aria-label={name}
    disabled={disabled} aria-expanded={expanded} aria-pressed={pressed} onClick={action}>{icon}{label&&<span>{name}</span>}</button>;
}

function Pen() {
  return <svg className="ann-pen" width="23" height="23" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M9 10.3C12 6.8 18 2 20.6 1.6Q22 1.4 21.7 2.8C21 5.3 16.7 10.7 12.7 14Z" fill="currentColor" fillOpacity=".2"/>
    <path d="M11 10L18 4.7M7.8 11.6l3.8 3.8M8.2 12.2l-3.5 1.3L2 21.2l7.8-2.6 1.2-3.7"/>
    <path d="M2 21.2l4.6-4.6"/><circle cx="7" cy="16.2" r=".7"/>
    <path d="M2 21.5C9.7 20.2 12 23 21 20.1" stroke="var(--leaf)" strokeWidth="1.25"/>
  </svg>;
}

function composeNote(at:Point,target:string|undefined,view:Scene,frame:number):TreeNote {
  const step=view.replay.playbackSteps[frame];
  return {...at,id:crypto.randomUUID(),text:'',fitText:true,width:NOTE_WRAP_WIDTH,
    stage:step.replayFrameIndex!,step:step.replayStageStepIndex??0,
    tip:target?{...at,node:target}:at};
}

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
  const [edited,markDirty]=useState(false);
  // The first participant opens the picker. Each further choice is part of the draft.
  const dirty=edited || (panel?.kind==='compose' && panel.ids.length>1);
  const [exit,confirm]=useState<()=>void>();
  const host=useRef<HTMLDivElement>(null);
  useEditorViewport(host,!!panel&&!paused);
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
  const annotation=draft?{...a,notes:a.notes.map(n=>n.id===draft.id?draft:n)}:view.reading.annotation;
  const show:Show=(next,at)=>{
    setPanel(next);anchor(at);report('');markDirty(false);
    if(preview){previewScene(undefined);setBase({...base,start:frame});}
  };
  const pickTarget=panel ? ('target' in panel ? panel.target : panel.kind==='node'||panel.kind==='relation' ? panel : undefined) : undefined;
  useLayoutEffect(()=>highlight(host,pickTarget),[pickTarget]);
  function zoomIn(event:React.MouseEvent) {
    const root=surface(host);
    const rect=root && pickedBox(root);
    if(!root || !rect)return;
    const center=treePoint(root,rect.left+rect.width/2,rect.top+rect.height/2);
    const factor=pickTarget?.kind==='node'?25/rect.height:Math.min(3,180/rect.width);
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
  function write(next:Editable,description:string,where:number=frame,chosen?:TreeNote,versionName?:string) {
    if(busy)return;
    try {
      const updated=description?recordEdit(reading,next,description,versionName):next;
      if(updated===reading){drag(undefined);show(null);return;}
      const compiled=scene(updated,where,base);
      wait(true);report('');
      void persist(visit.saved,index,updated,compiled.start).then(saved=>{
        if(!mounted.current)return;
        setBase(compiled);drag(undefined);setFrame(compiled.start);remember(compiled.start);
        previewScene(undefined);markDirty(false);setPanel(chosen?{kind:'selected',id:chosen.id}:null);anchor(undefined);
        onChange({saved,bookmark:{...visit.bookmark,editing,analysisIndex:index,workHash:saved.entry.workHash}});
        wait(false);
        const leave=deferred.current;deferred.current=undefined;
        leave?.();
      },error=>{
        wait(false);drag(undefined);deferred.current=undefined;
        report('Could not save this edit. '+message(error));
      });
    } catch (e) {drag(undefined);report(message(e));}
  }
  function attempt(build:()=>Editable,description:string,at?:number) {
    try {write(build(),description,at);}
    catch(e){
      report(message(e));
    }
  }
  function undo(direction:'past'|'future') {
    if(!a[direction].length)return;
    go(()=>attempt(()=>stepHistory(reading,direction),'',frame===steps.length-1 ? Number.MAX_SAFE_INTEGER : frame));
  }
  function storeNote(note:TreeNote) {
    const exists=a.notes.some(n=>n.id===note.id);
    const root=surface(host);
    if(!exists&&root)note=fitNote(root,note);
    const notes=exists?a.notes.map(n=>n.id===note.id?note:n):[...a.notes,note];
    // Leave a newly written note at rest. The first click selects the
    // whole note instead of sending Delete to its text field.
    write({...reading,annotation:{...a,notes,hideNotes:false}},exists?'Edit note':'Add note',frame,exists?note:undefined);
  }
  const isHidden=(stage:number,relation:number)=>!!a.hiddenRelations?.some(r=>r.stage===stage&&r.relation===relation);
  function hide(relations:RelationAddress[],hidden:boolean) {
    attempt(()=>hideRelations(reading,relations,hidden,steps),(hidden?'Hide ':'Show ')+(relations.length===1?
      relationName(reading.derivationStages[relations[0].stage].relations[relations[0].relation]):'relations'),
      frame===steps.length-1?Number.MAX_SAFE_INTEGER:frame);
  }
  function removeNote(note:TreeNote){
    write({...reading,annotation:{...a,notes:a.notes.filter(n=>n.id!==note.id)}},'Delete note');
  }
  function changeNotes(notes:TreeNote[],hidden:boolean) {
    write({...reading,annotation:{...a,notes,hideNotes:hidden}},'Change visible notes');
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
    release.current=dragNote(host,note,mode,event,drag,storeNote,()=>{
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
      show({kind:'note',note:composeNote(at,label,base,frame)},at);
      return;
    }
    if(panel?.kind==='aim'&&selected){
      storeNote({...selected,tip:{...at,...(label?{node:label}:{})}});
      return;
    }
    if(panel?.kind==='compose' && panel.ids.length<panel.recipe.roles.length){
      if(first?.kind==='node' && visible.has(first.id) && !panel.ids.includes(first.id)){
        setPanel({...panel,ids:[...panel.ids,first.id]});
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
  const browse=()=>show({kind:'browse'});
  const more=()=>show({kind:'more'});
  const newNote=()=>show(panel?.kind==='place'?null:{kind:'place'});
  const source=(scope:Scope={stage,field:'all'})=>show({kind:'source',scope});
  const visibleCount=a.hideNotes?0:a.notes.filter(n=>!n.hidden).length;
  const notesButton=a.notes.length>0&&<button type="button" className="ann-notes-toggle" aria-label="Notes"
    aria-description={visibleCount+' of '+a.notes.length+' visible'}
    onClick={()=>go(()=>show(panel?.kind==='notes'?null:{kind:'notes'}))}>Notes <span>{visibleCount}/{a.notes.length}</span></button>;
  const editButton=<Tool name="Edit copy" label action={toggle} icon={<Pen/>}/>;
  const controls=<div className="ann-tools" role="group" aria-label="Annotation tools">
    <Tool name="Undo" icon={<Undo2 size={17}/>} disabled={!a.past.length} action={()=>undo('past')}/>
    <Tool name="Redo" icon={<Redo2 size={17}/>} disabled={!a.future.length} action={()=>undo('future')}/>
    <i aria-hidden="true"/>
    <Tool name="Add note" label pressed={panel?.kind==='place'} icon={<Pen/>} action={()=>go(newNote)}/>
    <Tool name="More edits" expanded={panel?.kind==='more'} icon={<Ellipsis size={20}/>} action={()=>go(()=>panel?.kind==='more'?show(null):more())}/>
    <Tool name="Done" label primary icon={<Check size={17}/>} action={toggle}/>
  </div>;
  let title='',context='',body:ReactNode=null,back:Show|undefined;
  const wide=panel?.kind==='source';
  const zoomButton=<button type="button" className="ann-zoom ann-icon" onClick={zoomIn}
    title="Zoom to selection" aria-label="Zoom to selection"><ZoomIn size={16}/></button>;
  function targetTitle(t:Picked) {
    if(t.kind==='relation')return relationName(reading.derivationStages[t.stage].relations[t.index]);
    const n=nodeAt(reading,t.stage,t.id);
    return n?t.word&&n.word?n.word:nodeName(n):t.id;
  }
  switch(panel?.kind) {
    case 'more':
      title='Edit copy';
      body=<div className="ann-menu">
        <h3>Stage {stage+1}</h3>
        <div>
          <button onClick={browse}>Nodes and relations</button>
          <button onClick={()=>show({kind:'record'})}>Edit Stage record</button>
        </div>
        <h3>{multiple?'Analysis '+(index+1):'Analysis'}</h3>
        <div>
          <button onClick={()=>show({kind:'name'})}>Name analysis</button>
          <button onClick={()=>show({kind:'history'})}>Version history</button>
          <button onClick={()=>source()}>Edit source <span aria-hidden="true">JSON</span></button>
        </div>
      </div>;break;
    case 'browse':
      title='Nodes and relations';back=more;
      body=<Browse reading={reading} stage={stage} visible={visible} steps={steps.slice(0,frame+1)} pick={show} hide={hide}/>;
      break;
    case 'choose':title='Select a relation';body=<div className="ann-list">{panel.choices.map((t,i)=>
      <button key={i} onClick={()=>show(t,point)}>{targetTitle(t)} · Stage {t.stage+1}</button>)}</div>;break;
    case 'node': {
      const t=panel;
      title=targetTitle(t);
      const folded=!!a.folded?.includes(t.id);
      const phrase=!t.word&&!!nodeAt(reading,t.stage,t.id)?.children?.length;
      const act=folded?'Unfold':'Fold';
      // The answer grows from the label in place of the choices.
      if(problem){
        body=<div className="ann-node-actions">
          <svg className="ann-branches" aria-hidden="true"><path/><circle r="2"/></svg>
          <p role="alert">{problem}</p>
        </div>;break;
      }
      body=<div className="ann-node-actions">
        <svg className="ann-branches" aria-hidden="true">
          <path/><circle r="2"/><circle r="2"/><circle r="2"/>{phrase&&<circle r="2"/>}
        </svg>
        <button type="button" onClick={()=>show({kind:'rename',target:t},point)}>{t.word?'Replace word':'Rename'}</button>
        <button type="button" aria-label="Add a relation" onClick={()=>show({kind:'gallery',target:t},point)}>Add relation</button>
        {phrase&&<button type="button" aria-description={folded?'Show the branches inside':'Draw this phrase as a triangle'}
          onClick={()=>attempt(()=>foldPhrase(reading,t.id,steps),act+' '+title,frame===steps.length-1?Number.MAX_SAFE_INTEGER:frame)}>{act}</button>}
        <button type="button" onClick={()=>source(scopeFor(t))}>Edit source</button>
      </div>;break;
    }
    case 'rename': {
      const t=panel.target, field=t.word?'word':'label';
      const n=nodeAt(reading,t.stage,t.id)!;
      title=t.word?'Replace word':'Rename';
      back=()=>show(t,point);
      body=<TextField markDirty={markDirty} label={t.word?'Word':'Label'} initial={n[field]??''}
        apply={text=>attempt(()=>renameNode(reading,t.stage,t.id,field,text,steps),title)}/>;break;
    }
    case 'gallery': {
      const t=panel.target;
      title='Add a relation';back=()=>show(t,point);
      body=<Gallery target={targetTitle(t)} choose={recipe=>show({kind:'compose',recipe,target:t,ids:[t.id]},point)}/>;break;
    }
    case 'compose': {
      const p=panel;
      title=p.recipe.title;
      back=()=>show({kind:'gallery',target:p.target},point);
      body=<Compose reading={reading} stage={stage} visible={visible} recipe={p.recipe} ids={p.ids} changed={()=>markDirty(true)}
        select={ids=>{
          report('');
          const target=ids[0]===p.target.id?p.target:{...p.target,id:ids[0],word:false};
          setPanel({...p,ids,target});
        }} submit={claim=>{
          try {
            const next=addRelation(reading,steps,frame,claim);
            const inserted=next.derivationStages[stage].relations.length-1;
            const compiled=scene(next,frame);
            // Stay on a completed stage. Otherwise show the new moment.
            const at=compiled.replay.playbackSteps.findIndex(s=>active.operation==='StageRecord' ?
              s.operation==='StageRecord' && s.replayFrameIndex===stage :
              s.replayRelationIdentity?.stageIndex===stage && s.replayRelationIdentity.relationIndex===inserted);
            write(next,'Add '+title,at>=0?at:frame);
          } catch(error){report(message(error));}
        }}/>;
      break;
    }
    case 'relation': {
      const {stage:i,index:j}=panel;
      const claim=reading.derivationStages[i]?.relations[j];
      if(!claim)break;
      title=relationName(claim);
      body=<EditRelation claim={claim} changed={()=>markDirty(true)} source={()=>go(()=>source(scopeFor(panel)))}
        hidden={isHidden(i,j)} hide={()=>hide([{stage:i,relation:j}],!isHidden(i,j))}
        save={edited=>attempt(()=>replaceRelation(reading,i,j,edited),'Edit '+title)}
        remove={()=>attempt(()=>replaceRelation(reading,i,j),'Remove '+title,
          steps.findIndex(s=>s.replayRelationIdentity?.stageIndex===i && s.replayRelationIdentity.relationIndex===j)<=frame?
          Math.max(0,frame-1):frame)}/>;
      break;
    }
    case 'note': {
      const note=panel.note, exists=a.notes.some(n=>n.id===note.id);
      title=exists?'Edit note':'Add note';
      body=<WriteNote markDirty={markDirty} note={note} save={storeNote} remove={exists?()=>removeNote(note):undefined}/>;break;
    }
    case 'notes':title='Notes';body=<NoteList reading={reading} change={changeNotes}/>;break;
    case 'record':
      title='Stage record';context='Stage '+(stage+1);back=more;
      body=<TextField markDirty={markDirty} long label={context} limit={16000} caption={reading.derivationStages[stage].statement}
      initial={reading.derivationStages[stage].stageRecord} apply={value=>attempt(()=>editRecord(reading,stage,value),'Edit Stage record')}/>;break;
    case 'name':
      title='Name analysis';context=multiple?'Analysis '+(index+1):'';back=more;
      body=<TextField markDirty={markDirty} label={context||'Analysis name'} initial={a.name??''} limit={80} allowEmpty caption={base.sentence}
      apply={name=>{
        const {name:_prior,...fields}=a;
        write({...reading,annotation:name?{...fields,name}:fields},'Name analysis');
      }}/>;break;
    case 'source':title='Edit source';body=<Source base={base} initial={panel.scope} preview={previewScene} pick={pick}
      markDirty={markDirty} apply={candidate=>write(candidate.reading,'Edit source',candidate.start)}/>;break;
    case 'history':title='Version history';back=more;body=<History markDirty={markDirty} base={base} preview={previewScene}
      name={name=>write(reading,'Name version',frame,undefined,name)}
      restore={candidate=>write(candidate.reading,'Restore version',candidate.start)}/>;break;
  }
  const placement=panel?.kind==='place'||panel?.kind==='aim';
  // Multiple analyses have their own picker above Replay. At narrow
  // widths the editing tools share the existing playback row instead.
  const insetTools=crowded&&!wide;
  const cancel=()=>show(null);
  // Keep the draft's rows and swap state when correcting either participant.
  const selectionKey=panel?.kind==='compose'?'':pickTarget?.kind==='node'?pickTarget.id:
    pickTarget?.kind==='relation'?pickTarget.stage+'-'+pickTarget.index:'';
  const panelBody=body&&<section aria-label={title} className={'ann-card ann-'+panel!.kind} key={panel!.kind+'-'+title+'-'+selectionKey}>
    {panel?.kind!=='node'&&<header>
      {back&&<Tool name="Back" icon={<ArrowLeft size={16}/>} action={()=>go(()=>back!(null))}/>}
      {!wide&&panel?.kind!=='gallery'&&panel?.kind!=='note'&&<h2 title={title}>{title}</h2>}
      {context&&<small className="ann-context">{context}</small>}
      {pickTarget&&panel?.kind!=='gallery'&&zoomButton}
      <Tool name="Close" action={()=>go(()=>show(null))} icon={<X size={17}/>}/>
    </header>}
    {body}
    {problem&&panel?.kind!=='node'&&<p role="alert">{problem}</p>}
  </section>;
  const tools=editing?controls:<div className="ann-tools">{editButton}</div>;
  return <div ref={host} className="ann" data-editing={editing||undefined} data-aside={wide||undefined}
    data-compact={insetTools||undefined} data-placing={placement||undefined} data-pending={busy||undefined}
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
          editControls={insetTools?<>{!editing&&notesButton}{tools}</>:panel?.kind==='node'?zoomButton:undefined}/>
      </ViewErrorBoundary>
    </div>
    {!paused&&<>
      {pickTarget&&<Selection host={host}/>}
      {panel?.kind==='compose'&&panel.ids.slice(1).map(id=><Selection key={id} host={host} participant={id}/>)}
      {!wide&&(!insetTools||editing)&&<div className="ann-bar">
        {notesButton}{insetTools?panel?.kind==='node'&&zoomButton:tools}
      </div>}
      {wide&&<aside className="ann-aside">{panelBody}</aside>}
      {!wide&&panelBody&&<Floating host={host} point={point}>{panelBody}</Floating>}
      {placement&&<div className="ann-prompt" role="status">{panel?.kind==='aim'?'Choose where the tip points':'Tap the tree to place a note'}
        <Tool name="Cancel" action={cancel} icon={<X size={16}/>}/></div>}
      {editing&&visibleNote&&atFrame(visibleNote,active)&&!placement&&<>
        <Handles host={host} note={visibleNote} begin={(event,mode)=>begin(event,visibleNote,mode)}
          aim={()=>show({kind:'aim',id:visibleNote.id})}/>
        {!draft&&selected&&<NoteActions host={host} note={selected}
          edit={()=>show({kind:'note',note:selected},selected)}
          hide={()=>changeNotes(a.notes.map(n=>n.id===selected.id?{...n,hidden:true}:n),false)}
          remove={()=>removeNote(selected)}/>}
      </>}
      {!panelBody&&problem&&<div className="ann-problem" role="alert"><p>{problem}</p>
        <Tool name="Dismiss" action={()=>report('')} icon={<X size={16}/>}/></div>}
      {exit&&<Leaving stay={()=>confirm(undefined)}>
        <h2>Discard unsaved changes?</h2>
        <footer><button autoFocus onClick={()=>confirm(undefined)}>Keep editing</button>
          <button className="ann-delete" onClick={()=>{confirm(undefined);show(null);exit();}}>Discard</button></footer>
      </Leaving>}
    </>}
  </div>;
}
