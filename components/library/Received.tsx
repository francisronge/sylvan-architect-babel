import { useEffect, useMemo, useState } from 'react';
import { BookOpen, BookPlus } from 'lucide-react';
import LazyTreeVisualizer from '../LazyTreeVisualizer';
import BabelTitle from '../workspace/BabelTitle';
import ForestBackdrop from '../ForestBackdrop';
import { deriveAnalysisDisplay } from '../../services/analysisDisplay.ts';
import { saveTreeBankEntry } from '../../services/treeBankStore.ts';
import { attribution } from './credit.ts';
import { openFragment, type SharedTree } from '../../services/libraryShare.ts';

type Leave=(library:boolean)=>void;

export default function Received({hash,leave}:{hash:string;leave:Leave}){
  const [tree,accept]=useState<SharedTree>();
  const [problem,report]=useState('');
  useEffect(()=>{
    let active=true;
    openFragment(hash).then(value=>{if(active)accept(value);},error=>{if(active)report(error.message);});
    return ()=>{active=false;};
  },[hash]);
  if(tree)return <Replay tree={tree} leave={leave}/>;
  return <main className="lib-receiving">{problem?
    <><p role="alert">{problem}</p><button onClick={()=>leave(false)}>Open Babel</button></>:
    <p role="status">Opening shared tree…</p>}</main>;
}

function Replay({tree,leave}:{tree:SharedTree;leave:Leave}){
  const [state,setState]=useState<'open'|'saving'|'saved'>('open');
  const [problem,report]=useState('');
  const {bundle,sentence}=tree;
  const parse=bundle.analyses[0];
  const {displayTree,inputTokens}=useMemo(()=>deriveAnalysisDisplay(bundle,parse,sentence),[bundle,parse,sentence]);
  const {model,byline,date}=attribution({entry:{activeParseIndex:0,createdAt:''},bundle});
  const credit=[model||parse.annotation?byline:'',date].filter(Boolean).join(' · ');
  async function save(){
    if(state==='saved'){leave(true);return;}
    if(state==='saving')return;
    setState('saving');
    report('');
    try{
      const now=new Date().toISOString();
      await saveTreeBankEntry({...tree,id:crypto.randomUUID(),createdAt:now,updatedAt:now});
      setState('saved');
    }catch{
      setState('open');
      report('Your browser could not save this tree. Keep the link and try again when storage is available.');
    }
  }
  return <div className="app-shell flex flex-col overflow-hidden lib-received">
    <ForestBackdrop paused={false}/>
    <header>
      <button onClick={()=>leave(false)} aria-label="Open Babel"><BabelTitle/></button>
      <button onClick={()=>void save()} disabled={state==='saving'}>
        {state==='saved'?<><BookOpen size={16}/>Open Tree Bank</>:<><BookPlus size={16}/>{state==='saving'?'Saving…':'Save to Tree Bank'}</>}
      </button>
      {credit&&<p>{credit}</p>}
    </header>
    {problem&&<p role="alert">{problem}</p>}
    <main data-babel-workspace="true" aria-label="Shared tree" className="flex-1 relative flex flex-col overflow-hidden">
      <LazyTreeVisualizer data={displayTree!} sentence={parse.sentenceCheck?.treeReading??sentence} inputTokens={inputTokens}
        annotation={parse.annotation} sentenceCheck={parse.sentenceCheck} derivationStages={parse.derivationStages}
        animated={Boolean(parse.derivationStages?.length)} initialReplayStep={Number.MAX_SAFE_INTEGER} autoPlay={false}/>
    </main>
  </div>;
}
