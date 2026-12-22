import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { SyntaxNode } from '../../types.ts';
import { finalForestForAnalysis } from '../../replay/finalForest.ts';
import type { LibraryExitGuard } from '../../hooks/useTreeBank';
import { Check, ChevronDown, Ellipsis, Feather, Pencil, X } from 'lucide-react';
import { editBooks } from '../../services/treeBankStore.ts';
import { titleOf, WritingConflict, type Book } from '../../services/libraryShelf.ts';
import { Dialog } from './Desk';
import { ParseOptions, readingSummary } from './Edition';
import { Leaf } from './Folio';
import { Fleuron } from './Engraving';
import { BookPlate, Impression, type Saved } from './Press';
import { study, type Inspect } from './closeUp';
import { WritingPen } from './WritingPen';
import { attribution } from './credit.ts';
import { download } from './download';

export type Field='title'|'note';
type EditorProps={book:Book;field:Field;finish:()=>void;exitGuard?:LibraryExitGuard;unavailable:boolean};

function Editor({book,field,finish,exitGuard,unavailable}:EditorProps) {
  const input=useRef<HTMLTextAreaElement>(null);
  const [draft,setDraft]=useState<{original:string;text:string}>();
  const [conflict,compare]=useState<WritingConflict>();
  const value=draft?.text??book[field];
  const [failure,fail]=useState('');
  const [saving,wait]=useState(false);
  const note=field==='note';
  const name=note?'note':'title';
  const dirty=value!==book[field];
  const [exit,askToLeave]=useState<()=>void>();
  const [draftHidden,hideDraft]=useState(false);
  function cancel(){
    if(unavailable&&dirty)askToLeave(()=>finish);
    else finish();
  }
  useLayoutEffect(()=>{
    if(!exitGuard||(!dirty&&!saving))return;
    exitGuard.current=proceed=>{if(!saving)askToLeave(()=>proceed);};
    return ()=>{exitGuard.current=null;};
  },[dirty,saving,exitGuard]);
  useEffect(()=>{
    if(!dirty)return;
    const warn=(event:BeforeUnloadEvent)=>event.preventDefault();
    window.addEventListener('beforeunload',warn);
    return ()=>window.removeEventListener('beforeunload',warn);
  },[dirty]);
  useEffect(()=>{
    const page=input.current;
    if(!page)return;
    page.focus({preventScroll:true});
    page.setSelectionRange(page.value.length,page.value.length);
    page.scrollTop=page.scrollHeight;
    // Safari raises the keyboard after focus. Keep the last line in view
    // through that resize only if the reader was still at the end.
    if(typeof ResizeObserver==='undefined')return;
    let height=page.clientHeight;
    const size=new ResizeObserver(()=>{
      const follow=page.selectionStart===page.value.length&&page.scrollTop+height>=page.scrollHeight-1;
      height=page.clientHeight;
      if(follow)page.scrollTop=page.scrollHeight;
    });
    size.observe(page);
    return ()=>size.disconnect();
  },[]);
  async function commit(original=draft?.original){
    if(saving)return;
    if(unavailable){hideDraft(false);return;}
    if(original===undefined){finish();return;}
    wait(true);
    try{
      await editBooks([book.id],{[field]:note?value:value.trim()},{field,value:original,book});
      finish();
    }catch(err){
      if(err instanceof WritingConflict)compare(err);
      else {compare(undefined);fail(err instanceof Error?err.message:'Unable to save.');}
      wait(false);
    }
  }
  return <><form className={'lib-write lib-write-'+field} onSubmit={e=>{e.preventDefault();void commit();}} onKeyDown={e=>{
    if(e.key==='Escape'&&!e.nativeEvent.isComposing){
      e.preventDefault();e.stopPropagation();if(!saving)cancel();
    }
  }}>
    <textarea ref={input} value={value} aria-label={note?'Note':'Title'} rows={note?9:1}
      placeholder={note?'Add a note…':book.sentence} maxLength={note?undefined:240}
      readOnly={saving} onChange={e=>setDraft({original:draft?.original??book[field],text:e.target.value})} dir="auto" onKeyDown={e=>{
        if(e.key==='Enter'&&(!note||e.ctrlKey||e.metaKey)&&!e.nativeEvent.isComposing){
          e.preventDefault();void commit();
        }
      }}/>
    <WritingPen field={input} empty={!value}/>
    {failure&&<p role="alert">{failure}</p>}
    <footer>
      <button type="button" disabled={saving} onClick={cancel}><X size={14}/>Cancel</button>
      <button type="submit" disabled={saving}><Check size={14}/>{unavailable?'Keep draft':'Save '+name}</button>
    </footer>
  </form>
  {exit&&<Dialog heading="Discard changes?" close={()=>askToLeave(undefined)} returnTo={input}>
    <p>Your {name} has unsaved changes.</p>
    <footer>
      <button onClick={()=>askToLeave(undefined)}>Keep writing</button>
      <button className="lib-red" onClick={exit}>Discard changes</button>
    </footer>
  </Dialog>}
  {unavailable&&!draftHidden&&!exit&&<Dialog kind="draft" heading="Keep your draft" close={()=>hideDraft(true)} returnTo={input}>
    <p>This book is no longer available. You can still copy your {name} or download it as text.</p>
    <textarea readOnly rows={note?5:2} value={value} dir="auto" aria-label="Draft"/>
    <footer>
      <button onClick={finish}>Discard draft</button>
      <button className="lib-primary" onClick={()=>download(new Blob([value],{type:'text/plain;charset=utf-8'}),'Babel '+name+'.txt')}>Download text</button>
    </footer>
  </Dialog>}
  {!unavailable&&conflict&&<Dialog heading={note?'Note changed elsewhere':'Title changed elsewhere'} busy={saving} close={()=>compare(undefined)}>
    <dl className="lib-versions">
      <dt>Saved version</dt><dd dir="auto">{conflict.current||'Empty'}</dd>
      <dt>My draft</dt><dd dir="auto">{value||'Empty'}</dd>
    </dl>
    <footer>
      <button disabled={saving} onClick={finish}>Use saved version</button>
      <button disabled={saving} className="lib-primary" onClick={()=>void commit(conflict.current)}>Save my version</button>
    </footer>
  </Dialog>}</>;
}

// The printed SVG contains masks, repeated ink and invisible layout
// space. A nested list gives screen readers the authored hierarchy once.
function branches(nodes:SyntaxNode[]):ReactNode {
  return <ol role="list">{nodes.map(({label,word,silent,children},i)=>
    <li key={i}>
      <span dir="auto">{[label,word!==label&&word,silent&&'silent'].filter(Boolean).join(', ')}</span>
      {children?.length?branches(children):null}
    </li>)}
  </ol>;
}

export function prepareReading(image:SVGSVGElement,saved:Saved){
  const {activeParseIndex:index,stageCount}=saved.entry;
  const analysis=saved.bundle.analyses[index];
  return {image,index,stageCount,credit:attribution(saved),summary:readingSummary(saved),
    invalid:!!analysis.sentenceCheck,outline:branches(finalForestForAnalysis(analysis))};
}
type Reading=ReturnType<typeof prepareReading>;
export type PrintedPage={saved:Saved;original:Reading;current:Reading;alternate?:Reading};

// Keep the saved reading and one alternative. Comparing them again or
// previewing either in Copy needs no new render, even in a book with many parses.
export function cachedReading(page:PrintedPage,index:number){
  if(page.original.index===index)return page.original;
  if(page.alternate?.index===index)return page.alternate;
}

export function PagePress({book,initial,ready,failed}:{
  book:Book;initial?:Saved;ready:(page:PrintedPage)=>void;failed:(message:string)=>void;
}) {
  return <BookPlate id={book.id} initial={initial} failed={failed} ready={({image},saved)=>{
    if(saved.entry.workHash!==book.workHash){failed('This book has changed. Open it again.');return;}
    const original=prepareReading(image,saved);
    ready({saved,original,current:original});
  }}/>;
}

export function SavedBook({book,group,page,resumed,error,inspect,edit,write,exitGuard,unavailable,single,pending,choose,busy}:{
  book:Book; group:string;page?:PrintedPage;resumed?:boolean;error?:string;
  single:boolean;pending?:number;choose:(index:number)=>void;busy:boolean;
  inspect:Inspect;edit:Field|null;write:(field:Field|null)=>void;exitGuard?:LibraryExitGuard;unavailable:boolean;
}) {
  const details=useId();
  const description=useId();
  const {image,credit,outline}=page?.current??{};
  const invalid=page?.current.invalid??(book.analysisCount===1&&book.invalidAnalyses>0);
  const annotation=page?.saved.bundle.analyses[page.current.index]?.annotation;
  const sentence=annotation?.sentence??book.sentence;
  const stages=page?.current.stageCount??book.stageCount;
  const count=stages+(stages===1?' stage':' stages');
  // The text on the paper identifies the visible tree until the new ink
  // is ready. The native picker already follows the requested reading.
  const picker=page&&book.analysisCount>1&&!edit&&<label className="lib-book-analysis">
    <span aria-hidden="true">{annotation?.name||'Parse '+(page.current.index+1)+' of '+book.analysisCount}
      {pending===undefined?<ChevronDown size={14}/>:<Ellipsis size={14}/>}
    </span>
    <select aria-label="Book analysis" aria-describedby={description} value={pending??page.current.index} disabled={busy}
      onChange={event=>choose(Number(event.target.value))}>
      <ParseOptions saved={page.saved} total/>
    </select>
  </label>;
  const [near,setNear]=useState(false);
  const diagram=useRef<HTMLButtonElement>(null);
  const byline=credit?.copy?['Annotated copy',credit.model,credit.short].filter(Boolean).join(' · '):
    credit?.generated&&!credit.model?'Generated '+credit.short:[credit?.model,credit?.short].filter(Boolean).join(' · ');
  const editing=edit==='note';
  useEffect(()=>{
    if(image&&diagram.current&&!edit)return study(diagram.current,image,inspect,setNear);
  },[image,inspect,edit]);
  return <div className={'lib-record'+(editing?' is-writing-note':'')+(edit==='title'?' is-writing-title':'')}>
    <Leaf left heading={group} numero={single&&picker?picker:1} show={!editing}>
      <div className="lib-title-page">
        {edit==='title'?<Editor field="title" book={book} exitGuard={exitGuard} finish={()=>write(null)} unavailable={unavailable}/>:
        <button aria-label="Edit title" disabled={editing} title={titleOf(book)} onClick={()=>write('title')} className="lib-title-edit">
          <span dir="auto">{titleOf(book)}</span><Pencil size={14} strokeWidth={1.45}/>
        </button>}
        {book.title&&edit!=='title'&&<p dir="auto" title={sentence}>{sentence}</p>}
        {!edit&&(byline||picker)&&<div className="lib-credit lib-compact-credit" title={byline}>
          {invalid&&<strong>Invalid analysis · </strong>}{picker&&count}{picker&&byline&&' · '}{byline}
        </div>}
      </div>
      <footer className="lib-colophon">
        <Fleuron/>
        {invalid&&<strong>Invalid analysis</strong>}
        <span>{!single&&picker?picker:annotation?.name||book.analysisCount+(book.analysisCount===1?' analysis':' analyses')} · {count}</span>
        {credit?.date&&<time>{credit.generated?(credit.copy?'Original generated ':'Generated '):''}<span className="lib-long-date">{credit.date}</span><span className="lib-short-date">{credit.short}</span></time>}
      </footer>
    </Leaf>
    <Leaf heading="Syntax Trees" numero={2} show={editing}>
      {editing?<div className="lib-note">
        <header><h2>Notes</h2><Feather size={21} strokeWidth={1.25}/></header>
        <Editor field="note" book={book} exitGuard={exitGuard} finish={()=>write(null)} unavailable={unavailable}/>
      </div>:<div className="lib-edition">
        <Fleuron/>
        {credit&&(credit.model||credit.copy)&&<div className="lib-credit" title={credit.byline}>{credit.byline}</div>}
      </div>}
    </Leaf>
    {!editing&&<button onClick={()=>write('note')} className="lib-slip" disabled={!!edit}
      aria-label={book.note?'Edit note':'Add a note'}>
      <Feather size={17} strokeWidth={1.5}/>
      <span dir="auto">{book.note||'Add a note'}</span>
    </button>}
    {error?<p className="lib-plate-error" role="alert">{error}</p>:
      <button className="lib-tree" data-resumed={resumed||undefined} ref={diagram} aria-label="Enlarge tree" aria-details={outline&&!edit?details:undefined}
        aria-pressed={near} aria-busy={pending!==undefined} disabled={!image||!!edit||pending!==undefined}
        onPointerDown={event=>{event.currentTarget.dataset.direct='';}}
        onBlur={event=>{delete event.currentTarget.dataset.direct;}}
        aria-description="Use plus and minus to zoom, arrow keys to pan and Escape to lower the book.">
        {image?<Impression image={image}/>:<span role="status" aria-label="Drawing the tree"><Fleuron/></span>}
      </button>}
    {picker&&<span className="sr-only" role="status" id={description}>
      {pending===undefined?page.current.summary:'Preparing parse '+(pending+1)+'.'}
    </span>}
    {!edit&&outline&&<section className="sr-only" id={details} aria-label="Tree structure">{outline}</section>}
  </div>;
}
