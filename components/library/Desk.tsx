import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { X } from 'lucide-react';
import { ALL, titleOf, type Book, type Gallery } from '../../services/libraryShelf.ts';

export function Dialog({kind,heading,children,close,busy,returnTo}:{
  kind?:Panel['kind']|'draft';heading:string;children:ReactNode;close:()=>void;busy?:boolean;returnTo?:RefObject<HTMLElement|null>;
}) {
  const ref=useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    const element=ref.current;
    const was=returnTo?.current??document.activeElement;
    element?.showModal();
    element?.querySelector<HTMLElement>('textarea,input:not([type=hidden])')?.focus();
    return ()=>{
      element?.close();
      if(was instanceof HTMLElement&&was.isConnected)was.focus({preventScroll:true});
    };
  },[returnTo]);
  return <dialog ref={ref} data-kind={kind} aria-label={heading} className="lib-dialog" aria-busy={busy} onCancel={e=>{e.preventDefault();if(!busy)close();}}
    onClick={e=>{if(!busy&&e.target===ref.current)close();}}>
    <section><header><h2>{heading}</h2><button onClick={close} disabled={busy} aria-label="Close"><X size={18}/></button></header>{children}</section>
  </dialog>;
}

export type Panel =
  | { kind:'gallery'; gallery?:Gallery }
  | { kind:'move'; books:Book[] }
  | { kind:'import'; file:File }
  | { kind:'backup' | 'places' | 'export' | 'share' | 'copy' };
export function NameGallery({room,save,remove}:{room?:Gallery;save:(name:string)=>void;remove:()=>void}) {
  const [name,setName]=useState(room?.name??'');
  const [confirm,setConfirm]=useState(false);
  return confirm ? <><p>The books in {room?.name} will stay in All trees.</p>
    <footer><button onClick={()=>setConfirm(false)}>Cancel</button><button className="lib-red" onClick={remove}>Remove gallery</button></footer></>
    :<form onSubmit={e=>{e.preventDefault();save(name);}}>
      <input required maxLength={80} aria-label="Gallery name" placeholder="Gallery name" value={name} onChange={e=>setName(e.target.value)}/>
      <footer>
        {room&&<button type="button" onClick={()=>setConfirm(true)}>Remove gallery</button>}
        <button type="submit" disabled={!name.trim()} className="lib-primary">{room?'Rename':'Create gallery'}</button>
      </footer>
    </form>;
}
export function MoveBooks({books,rooms,move}:{books:Book[];rooms:Gallery[];move:(target:Gallery|{name:string})=>void}) {
  const [name,setName]=useState('');
  return <>
    <p>{books.length===1?titleOf(books[0]):books.length+' selected trees'}</p>
    <div className="lib-options">{rooms.map(room=><button key={room.id} disabled={books.every(book=>(book.gallery??ALL)===room.id)}
      onClick={()=>move(room)}>{room.name}</button>)}</div>
    <form onSubmit={e=>{e.preventDefault();move({name:name.trim()});}}>
      <input maxLength={80} aria-label="New gallery name" placeholder="New gallery" value={name} onChange={e=>setName(e.target.value)}/>
      <footer><button disabled={!name.trim()} className="lib-primary">Create and move</button></footer>
    </form>
  </>;
}
