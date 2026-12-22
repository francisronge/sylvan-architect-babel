import { Suspense, useEffect, useState, type ReactNode } from 'react';
import { lazyView } from '../lazyView.ts';

const Receipt=lazyView(()=>import('./Received'));
const incoming=()=>location.hash.startsWith('#tree=')?location.hash:'';

// Mount the shared Replay by itself. Opening a link must not resume a
// pending generation in this tab or even open the recipient's database.
export function Entry({children}:{children:(library:boolean)=>ReactNode}){
  const [hash,setHash]=useState(incoming);
  const [library,open]=useState(false);
  useEffect(()=>{
    const change=()=>{
      // A link opened over the app reloads the page, so the browser asks
      // before a note or edit that is not saved yet is lost.
      if(!hash&&incoming())location.reload();
      else setHash(incoming());
    };
    window.addEventListener('hashchange',change);
    return ()=>window.removeEventListener('hashchange',change);
  },[hash]);
  function leave(bank:boolean){
    history.replaceState(history.state,'',location.pathname+location.search);
    open(bank);
    setHash('');
  }
  if(!hash)return children(library);
  return <Suspense fallback={<div className="lib-receiving" role="status">Opening shared tree…</div>}>
    <Receipt key={hash} hash={hash} leave={leave}/>
  </Suspense>;
}
