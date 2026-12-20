import { useEffect, useLayoutEffect, useState, type ReactNode } from 'react';
import { Copy } from 'lucide-react';
import type { Book } from '../../services/libraryShelf.ts';
import { Edition } from './Edition';
import { facsimile } from './facsimile';
import { Impression, Press, type Saved } from './Press';

type Props = {
  book:Book;
  source?:Saved;
  busy:boolean;
  cancel:()=>void;
  keep:(original:string|Saved,index?:number)=>void;
  reprint?:(page?:HTMLCanvasElement)=>void;
};

// A single reading already has its impression and needs no selector.
export function CopyBook({book,source,busy,cancel,keep,reprint}:Props) {
  const back=<button disabled={busy} onClick={cancel}>{reprint?'Put it back':'Cancel'}</button>;
  function actions(save:()=>void,pending=false){
    const button=<button className="lib-primary" disabled={busy||pending} onClick={save}>
      {reprint&&<Copy size={16}/>}Keep the copy
    </button>;
    return reprint?button:<footer>{back}{button}</footer>;
  }
  return <div className={reprint?'lib-copy-actions':'lib-copy-dialog'}>
    {reprint&&back}
    {book.analysisCount>1?
      <Edition id={book.id} initial={source} copying busy={busy}>{(current,original,index)=>
        original.entry.workHash!==book.workHash?<p role="alert">This book has changed. Open it again.</p>:
        <CopyPreview book={book} current={current} reprint={reprint}>
          {pending=>actions(()=>keep(original,index),pending)}
        </CopyPreview>}
      </Edition>:
      <>
        {!reprint&&<p>Keep the same analysis and Replay with a blank note of your own.</p>}
        {actions(()=>keep(source??book.id))}
      </>}
  </div>;
}

// Edition remounts this preview on each choice. A slow print from an
// earlier choice must never reach the right hand or enable the save.
function CopyPreview({book,current,reprint,children}:Pick<Props,'book'|'reprint'> & {
  current:Saved;children:(pending:boolean)=>ReactNode;
}) {
  const original=current.entry.activeParseIndex===book.activeParseIndex;
  const [image,show]=useState<SVGSVGElement>();
  const [printed,finish]=useState(false);
  const [problem,fail]=useState('');
  useLayoutEffect(()=>{
    if(original)reprint?.();
  },[original,reprint]);
  useEffect(()=>{
    if(!image||!reprint)return;
    let active=true;
    facsimile({...book,note:'',stageCount:current.entry.stageCount},image).then(({copy})=>{
      if(active){reprint(copy);finish(true);}
    },()=>{if(active)fail('Could not print this analysis. Try again.');});
    return ()=>{active=false;};
  },[image,book,current,reprint]);
  const pending=reprint?!original&&!printed:!image;
  return <>
    {pending&&!image&&!problem&&<Press saved={current} paper ready={page=>show(page.image)} failed={fail}/>}
    {!reprint&&<div className="lib-copy-proof">{image&&<Impression image={image}/>}</div>}
    {problem?<p role="alert">{problem}</p>:pending&&<span role="status">Printing…</span>}
    {children(pending)}
  </>;
}
