import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Link2 } from 'lucide-react';
import { shareTree, shareFragment, type SharedTree } from '../../services/libraryShare.ts';
import { shareFile } from '../../services/libraryFiles.ts';
import { download } from './download.ts';
import type { Saved } from './Press';

export default function Share({saved}:{saved:Saved}){
  const tree=useMemo(()=>{
    try{return shareTree(saved,saved.entry.activeParseIndex);}
    catch{return null;}
  },[saved]);
  if(!tree)return <p role="alert">This analysis is incomplete. You can keep the original in a Tree Bank backup.</p>;
  return <ShareOptions tree={tree}/>;
}

function ShareOptions({tree}:{tree:SharedTree}){
  const [url,setUrl]=useState<string|null>();
  const [copied,setCopied]=useState(false);
  const [manual,showLink]=useState(false);
  const [problem,report]=useState('');
  const [saving,wait]=useState(false);
  const address=useRef<HTMLInputElement>(null);
  useEffect(()=>{
    let active=true;
    shareFragment(tree).then(fragment=>{
      if(active)setUrl(fragment?location.origin+location.pathname+fragment:null);
    },()=>{if(active)setUrl(null);});
    return ()=>{active=false;};
  },[tree]);
  useEffect(()=>{
    if(manual){address.current?.focus();address.current?.select();}
  },[manual]);
  async function copy(){
    if(!url)return;
    try{
      await navigator.clipboard.writeText(url);
      setCopied(true);
      showLink(false);
    }catch{setCopied(false);showLink(true);address.current?.select();}
  }
  async function file(){
    report('');
    wait(true);
    try{
      const data=await shareFile(tree);
      download(new Blob([data],{type:'application/json'}),'Shared tree.babel');
    }catch{report('This tree couldn’t be prepared for sharing.');}
    finally{wait(false);}
  }
  return <div className="lib-sharing">
    <blockquote dir="auto">{tree.sentence}</blockquote>
    <p>Anyone with {url===null?'the file':'the link or file'} can replay this analysis and save a copy. Your title, book note and gallery stay private.{tree.bundle.analyses[0].annotation&&' Visible tree notes are included. Hidden notes and version history stay private.'}</p>
    {url===null?<p>This tree needs a file to share.</p>:url&&url.length>2000?
      <p>Some apps cut long links short. Send the file if that happens.</p>:null}
    {manual&&url&&<label>Copy this link
      <input ref={address} type="text" readOnly value={url} onFocus={e=>e.currentTarget.select()}/>
    </label>}
    {problem&&<p role="alert">{problem}</p>}
    <footer>
      <button className={url===null?'lib-primary':undefined} disabled={saving} onClick={()=>void file()}>Save Babel file</button>
      {url!==null&&<button disabled={!url} onClick={()=>void copy()} className="lib-primary" aria-live="polite">
        {copied?<><Check size={16}/>Link copied</>:<><Link2 size={16}/>Copy link</>}
      </button>}
    </footer>
  </div>;
}
