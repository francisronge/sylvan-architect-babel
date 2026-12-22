import { useEffect, useState } from 'react';
import { Download, Upload } from 'lucide-react';
import { forgetfulBrowser } from '../../services/libraryStorage.ts';

type Props={busy:boolean;save:()=>void;choose:()=>void;gallery?:()=>void;visit?:()=>void};

export function Backups({busy,save,choose,gallery,visit}:Props){
  const [status,setStatus]=useState<'unknown'|'available'|'asking'|'granted'|'declined'>('unknown');
  useEffect(()=>{
    let live=true;
    const storage=navigator.storage;
    if (typeof storage?.persist === 'function' && typeof storage.persisted === 'function') storage.persisted().then(
      granted=>{if(live)setStatus(granted?'granted':'available');},
      ()=>{if(live)setStatus('declined');},
    );
    return ()=>{live=false;};
  },[]);
  async function request(){
    setStatus('asking');
    try{setStatus(await navigator.storage.persist()?'granted':'declined');}
    catch{setStatus('declined');}
  }
  return <>
    <p>Your trees live in this browser. A full backup includes all galleries, private notes and recently deleted trees.</p>
    {forgetfulBrowser()&&<p>This browser deletes them after seven days of use without visiting Babel. A backup file is safe.</p>}
    <div className="lib-options">
      <button disabled={busy} onClick={save}><Download size={15}/>Save the whole Library</button>
      {gallery&&<button disabled={busy} onClick={gallery}><Download size={15}/>Save this gallery</button>}
      <button disabled={busy} onClick={choose}><Upload size={15}/>Import a Babel file</button>
    </div>
    {status!=='unknown'&&<div className="lib-retention" role="status">
      {status==='granted'?<>Persistent storage granted.</>:status==='declined'?
        <>This browser couldn’t reserve storage. Keep a backup file.</>:<>
        <p>Ask the browser to keep your trees when space runs low.</p>
        <button disabled={busy||status==='asking'} onClick={()=>void request()}>Request persistent storage</button>
      </>}
    </div>}
    {visit&&<footer><button disabled={busy} onClick={visit}>Visit the mirror</button></footer>}
  </>;
}
