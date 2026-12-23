import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { recipes, type Recipe } from '../../services/annotationRelations.ts';
import { anchorOf, clearArea, clearSpot, labelBox, treeInk, useFollow, type Host } from './interaction';
import { RelationInk } from './relationInk';
import type { Point } from '../../services/annotations.ts';

/** Says at which ends a list goes on, so that it fades there. */
function markEnds(list:HTMLElement|null) {
  if(!list)return;
  const {scrollTop,scrollHeight,clientHeight}=list;
  list.toggleAttribute('data-above',scrollTop>1);
  list.toggleAttribute('data-below',scrollTop+clientHeight<scrollHeight-1);
}

/** Names a relation beside the nodes it joins. Whatever name is under the
 * pointer is drawn on the tree itself, in Replay's own ink. */
export function RelationPicker({host,ids,point,look,choose,leave}:{
  host:Host;ids:string[];point?:Point;look:(recipe?:Recipe)=>void;choose:(recipe:Recipe)=>void;leave:()=>void;
}) {
  const [query,search]=useState('');
  const [at,move]=useState(-1);
  const box=useRef<HTMLDivElement>(null),list=useRef<HTMLUListElement>(null);
  const wanted=query.trim().toLowerCase();
  // Two nodes are already joined, so a mark on one node is no answer.
  const found=recipes.filter(r=>r.roles.length>=ids.length&&(!wanted||[r.title,r.relation,r.extra].join(' ').toLowerCase().includes(wanted)));
  const current=found[wanted&&at<0?0:at];
  useLayoutEffect(()=>{
    // A phone's keyboard would cover the tree; its list is short enough to read.
    const el=box.current!;
    (matchMedia('(pointer:coarse)').matches?el:el.querySelector('input')!).focus({preventScroll:true});
  },[]);
  const latest=useRef(look);
  useEffect(()=>{latest.current=look;});
  useEffect(()=>{
    const timer=setTimeout(()=>latest.current(current),60);
    return ()=>clearTimeout(timer);
  },[current]);
  useFollow(host,(root,outer)=>{
    const el=box.current;
    if(!el||'placed' in el.dataset)return;
    // Stay put once open: the previewed marks change what is clear.
    const from=labelBox(root,ids.at(-1)!)??anchorOf(root,undefined,point);
    if(!from)return;
    const {x,y}=clearSpot({width:el.offsetWidth,height:el.offsetHeight},from,clearArea(host,outer),outer,
      // The nodes it is about count for more than what stands around them.
      [...treeInk(root),...ids.flatMap(id=>{
        const b=labelBox(root,id);
        return b?Array<DOMRect>(4).fill(new DOMRect(b.x-b.width/2,b.y-b.height/2,b.width,b.height)):[];
      })]);
    Object.assign(el.style,{left:x+'px',top:y+'px'});
    el.dataset.placed='';
  });
  useLayoutEffect(()=>markEnds(list.current));
  const go=(next:number)=>{
    move(next);
    list.current!.children[next]?.scrollIntoView({block:'nearest'});
  };
  return <div ref={box} className="ann-pop ann-picker" role="group" aria-label="Relation" tabIndex={-1} onKeyDown={event=>{
    if(event.nativeEvent.isComposing)return;
    if(event.key==='ArrowDown'||event.key==='ArrowUp'){
      event.preventDefault();event.stopPropagation();
      if(found.length)go((Math.max(at,wanted?0:-1)+(event.key==='ArrowDown'?1:-1)+found.length)%found.length);
    }
    if(event.key==='Enter'&&current){event.preventDefault();event.stopPropagation();choose(current);}
    if(event.key==='Escape'){event.preventDefault();event.stopPropagation();leave();}
  }}>
    <input type="text" role="combobox" aria-label="Find a relation" aria-expanded="true" aria-controls="ann-relations" aria-autocomplete="list"
      aria-activedescendant={current?'ann-relation-'+current.relation:undefined} placeholder="Relation" value={query}
      spellCheck={false} autoComplete="off" autoCapitalize="off" enterKeyHint="done"
      onChange={event=>{search(event.target.value);move(-1);if(list.current)list.current.scrollTop=0;}}/>
    <ul ref={list} onScroll={event=>markEnds(event.currentTarget)} id="ann-relations" role="listbox" aria-label="Relations">
      {found.map((recipe,i)=><li key={recipe.relation} id={'ann-relation-'+recipe.relation} role="option" aria-selected={recipe===current}
        data-apart={!wanted&&i>0&&!!found[i-1].common!==!!recipe.common||undefined}
        onPointerMove={event=>{if(event.pointerType==='mouse'&&at!==i)move(i);}} onClick={()=>choose(recipe)}>
        <RelationInk relation={recipe.relation}/>{recipe.title}</li>)}
    </ul>
    {!found.length&&<p>No relation by that name</p>}
  </div>;
}
