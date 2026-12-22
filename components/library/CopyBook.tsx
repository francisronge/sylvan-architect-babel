import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Copy, PenLine } from 'lucide-react';
import type { Book } from '../../services/libraryShelf.ts';
import { Edition, readingSummary } from './Edition';
import { facsimile } from './facsimile';
import { Impression, Press, type Saved } from './Press';
import { cachedReading, type PrintedPage } from './SavedBook';

type Props = {
  book:Book;
  page?:PrintedPage;
  busy:boolean;
  opening:boolean;
  cancel:()=>void;
  keep:(original:string|Saved,index:number|undefined,editable:boolean)=>void;
  reprint?:(page?:HTMLCanvasElement)=>void;
};

// A single reading already has its impression and needs no selector.
export function CopyBook({book,page,busy,opening,cancel,keep,reprint}:Props) {
  const description=useId();
  const [summary,announce]=useState('');
  const back=<button disabled={busy} onClick={cancel}>{reprint?'Put it back':'Cancel'}</button>;
  function actions(original:string|Saved,index?:number,pending=false){
    // Early Tree Bank files could contain a still with no Replay stages.
    const editable=typeof original==='string' ? book.stageCount>0 : (index===undefined
      ? original.bundle.analyses.every(parse=>parse.derivationStages?.length)
      : !!original.bundle.analyses[index].derivationStages?.length);
    const wait=editable&&opening?'Wait for the current analysis to finish.':undefined;
    const button=<button className="lib-primary" disabled={busy||pending||(editable&&opening)}
      title={wait} aria-description={wait} onClick={()=>keep(original,index,editable)}>
      {reprint&&(editable?<PenLine size={16}/>:<Copy size={16}/>)}{editable?'Copy and edit':'Keep the copy'}
    </button>;
    return reprint?button:<footer>{back}{button}</footer>;
  }
  return <div className={reprint?'lib-copy-actions':'lib-copy-dialog'}>
    {reprint&&back}
    {book.analysisCount>1&&<span className="sr-only" id={description} role="status">{summary}</span>}
    {book.analysisCount>1?
      <Edition id={book.id} initial={page?.saved} start={page?.current.index}
        description={description} copying busy={busy}>{(current,original,index)=>
        original.entry.workHash!==book.workHash?<p role="alert">This book has changed. Open it again.</p>:
        <CopyPreview book={book} page={page} current={current} all={index===undefined} reprint={reprint} announce={announce}>
          {pending=>actions(original,index,pending)}
        </CopyPreview>}
      </Edition>:
      <>
        {!reprint&&<p>{book.stageCount?'Opens':'Makes'} a separate copy. The original stays on its shelf.</p>}
        {actions(page?.saved??book.id)}
      </>}
  </div>;
}

// Edition remounts this preview on each choice. A slow print from an
// earlier choice must never reach the right hand or enable the save.
function CopyPreview({book,page,current,all,reprint,announce,children}:Pick<Props,'book'|'page'|'reprint'> & {
  current:Saved;all:boolean;announce:(text:string)=>void;children:(pending:boolean)=>ReactNode;
}) {
  const index=current.entry.activeParseIndex;
  const held=index===(page?.current.index??book.activeParseIndex);
  const cached=page&&cachedReading(page,index)?.image;
  const [image,show]=useState<SVGSVGElement>();
  const [printed,finish]=useState(false);
  const [problem,fail]=useState('');
  useLayoutEffect(()=>{
    if(held)reprint?.();
  },[held,reprint]);
  useEffect(()=>{
    const drawing=cached??image;
    if(!drawing||!reprint||held)return;
    let active=true;
    facsimile({...book,note:'',stageCount:current.entry.stageCount},drawing).then(({copy})=>{
      if(active){reprint(copy);finish(true);}
    },()=>{if(active)fail('Could not print this analysis. Try again.');});
    return ()=>{active=false;};
  },[image,cached,held,book,current,reprint]);
  const pending=reprint?!held&&!printed:!cached&&!image;
  useEffect(()=>{
    const scope=all?'All analyses. Opens at parse '+(index+1)+'. ':'';
    announce(problem||pending?'':scope+readingSummary(current));
  },[announce,all,index,current,problem,pending]);
  return <>
    {pending&&!cached&&!image&&!problem&&<Press saved={current} paper ready={page=>show(page.image)} failed={fail}/>}
    {!reprint&&<div className="lib-copy-proof">{cached?<Proof image={cached}/>:image&&<Impression image={image}/>}</div>}
    {problem?<p role="alert">{problem}</p>:pending&&<span role="status">Printing…</span>}
    {children(pending)}
  </>;
}

// The open book still owns the original SVG. Its labels have already
// been fitted to paper. Isolate the duplicate mask IDs in their own tree.
function Proof({image}:{image:SVGSVGElement}){
  const target=useRef<HTMLSpanElement>(null);
  useLayoutEffect(()=>{
    const host=target.current!;
    const root=host.shadowRoot??host.attachShadow({mode:'open'});
    root.replaceChildren(image.cloneNode(true));
  },[image]);
  return <span className="lib-impression" aria-hidden="true" ref={target}/>;
}
