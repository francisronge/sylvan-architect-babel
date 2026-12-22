import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { deriveAnalysisDisplay } from '../../services/analysisDisplay.ts';
import { copyTreeFrame } from '../../services/treeSnapshot.ts';
import { loadTreeBankEntry } from '../../services/treeBankStore.ts';
import LazyTreeVisualizer from '../LazyTreeVisualizer';
import { bookTypeScale, sizeOnPaper } from './paperType.ts';
import { bookFace } from './printFonts.ts';

export type Saved = Awaited<ReturnType<typeof loadTreeBankEntry>>;
export type View = {left:number;top:number;width:number;height:number};
export type Print = { image:SVGSVGElement; step:number; total:number; view?:View; opening?:View };
type PressProps = {
  saved:Saved;
  step?:number;
  paper?:boolean;
  ready:(print:Print)=>void;
  failed:(message:string)=>void;
};

// Crimson Pro has no subscript characters. Georgia, next in line, prints ₂
// as large as the label, so DP₂ would read as DP2. Set each index in the
// book's own type, small and below the line.
const lowered=/([₀-₉ₐ-ₜᵢ-ᵥⱼ]+)/u;
function setIndices(label:SVGElement){
  for(const words of [...label.childNodes]){
    if(words.nodeType!==Node.TEXT_NODE||!lowered.test(words.textContent!))continue;
    let below=false;
    words.replaceWith(...words.textContent!.split(lowered).flatMap((run,at):(string|Node)[]=>{
      if(!run)return [];
      const index=at%2===1;
      if(!index&&!below)return [run];
      const span=document.createElementNS('http://www.w3.org/2000/svg','tspan');
      span.textContent=index?run.normalize('NFKC'):run;
      if(index)span.style.fontSize='.68em';
      span.setAttribute('dy',index?'.27em':'-.1836em');
      below=index;
      return [span];
    }));
  }
}

// Typeset the book's copy, leaving Replay and exports alone. Keep the
// renderer's anchors, indices and masks under the movement lines.
function onPaper(image: SVGSVGElement) {
  image.removeAttribute('class');
  image.removeAttribute('data-babel-tree');
  image.setAttribute('width','100%');
  image.setAttribute('height','100%');
  // Hinting rounds descenders to whole pixels on the miniature, then
  // rounds differently when the same ink is brought up to the eye.
  image.style.textRendering='geometricPrecision';
  image.querySelectorAll('.vr-relation-hit-target').forEach(element=>element.remove());
  for (const element of image.querySelectorAll<SVGElement>('*')) {
    const paint=element.style;
    const type=element.matches('text,tspan');
    if(element.matches('.babel-feature-plaque,.babel-theta-grid-plate,[data-note-body]'))element.dataset.paperPlaque='';
    if (type&&paint.fontFamily.includes('Quicksand')) {
      // A printer's serif has a smaller x-height. Apply its optical size
      // to the masks too, so trajectories still pass under every letter.
      const size=parseFloat(paint.fontSize);
      paint.fontSize=(size*(size>=40?bookTypeScale:1.08))+'px';
      paint.fontFamily=bookFace;
      paint.fontWeight=paint.fontStyle==='italic'?'400':'600';
      setIndices(element);
    }
    if(element.closest('mask,clipPath')){
      if(type){
        paint.stroke='black';
        paint.strokeWidth='13px';
        paint.strokeLinejoin='round';
      }
      continue;
    }
    const branch=element.matches('[data-source-node-id]');
    const terminal=element.closest('.terminal-label');
    const syntax=element.closest('.category-label');
    const smallPrint=type&&element.closest('[data-paper-plaque]');
    for(const kind of ['fill','stroke'] as const){
      const colour=paint[kind];
      if(!colour.startsWith('rgb'))continue;
      const [r,g,b,alpha=1]=colour.match(/[\d.]+/g)!.map(Number);
      const deep=Math.max(r,g,b)<80;
      // As in Replay, a silent copy or null is greyer than a spoken word, and
      // a word out of order is warm.
      const silent=(terminal||syntax)&&g>=r&&g-r<=25&&g-b>10;
      const ink=deep?'none':silent?'#58634f':terminal?r>g?'#822e17':'#01533e':syntax?'#29190f':
        branch?'#714426':r>g?'#822e17':g-r>25?'#105c46':smallPrint?'#482910':'#603617';
      paint[kind]=ink;
      if(alpha!==1)paint.setProperty(kind+'-opacity',String(alpha));
    }
    // Keep fine type on a constant paper tone across the shadow of
    // the binding. Leave the space outside each frame transparent.
    if(element.matches('.babel-feature-plaque-shell,.babel-theta-grid-shell,[data-note-outline]')){
      paint.fill='#f2ead5';
      paint.fillOpacity='1';
    }else if(smallPrint)paint.fillOpacity='1';
    if((syntax||terminal)&&paint.fill!=='none'){
      paint.paintOrder='stroke fill';
      paint.stroke='#e9dfc7';
      // Category branches already stop at the type. Only the words
      // need the wider knockout where movement lines pass underneath.
      paint.strokeWidth=terminal?'12px':'6px';
      paint.strokeLinejoin='round';
    }else if (paint.stroke!=='none') {
      paint.strokeWidth=Math.max(4.7,parseFloat(paint.strokeWidth)*1.44)+'px';
      if (branch)paint.opacity='.9';
    }
    paint.filter='none';
    paint.vectorEffect='none';
  }
  image.querySelectorAll('[class]').forEach(element=>element.removeAttribute('class'));
}

// Keep the area of syntax held by Replay's camera. Fitting each new
// word to the entire picture makes the first few frames jump in size.
function paintedView(holder:HTMLElement,svg:SVGSVGElement):View|undefined {
  const matrix=svg.querySelector<SVGGElement>(':scope > g')?.getCTM();
  if(!matrix||matrix.a<=0)return;
  const box=svg.getBoundingClientRect();
  const top=holder.querySelector('[data-babel-replay-header]')?.getBoundingClientRect().bottom??box.top;
  const bottom=holder.querySelector('[data-babel-replay-panel]')?.getBoundingClientRect().top??box.bottom;
  return {left:-matrix.e/matrix.a,top:(top-box.top-matrix.f)/matrix.a,width:box.width/matrix.a,height:(bottom-top)/matrix.a};
}

// Use one fixed workspace regardless of the size of a printed page or a
// download preview. The worker and the renderer signal completion through
// the painted step, after relation geometry and masks have been installed.
export function Press({saved,step=Number.MAX_SAFE_INTEGER,paper=false,ready,failed}:PressProps) {
  const host=useRef<HTMLDivElement>(null);
  const {entry,bundle}=saved;
  const parse=bundle.analyses[entry.activeParseIndex];
  const {displayTree,inputTokens}=useMemo(()=>deriveAnalysisDisplay(bundle,parse,entry.sentence),
    [entry,bundle,parse]);
  const deliver=useEffectEvent(ready);
  const fail=useEffectEvent(failed);
  useLayoutEffect(()=>{
    const holder=host.current!;
    if (!displayTree) {fail('No tree in this analysis.');return;}
    // Start the book faces alongside Replay's fonts. The catalogue only
    // needs upright titles, but the turning leaf freezes italic words too.
    if(paper&&/[\p{Script=Greek}\p{Script=Devanagari}]/u.test(entry.sentence)){
      void Promise.allSettled(['500','italic 400'].map(style=>document.fonts.load(style+' 16px '+bookFace,entry.sentence)));
    }
    let frame=0,done=false,opening:View|undefined,painted:SVGSVGElement|undefined;
    function check(){
      frame=0;
      if(done)return;
      const error=holder.querySelector('[role="alert"]');
      if(error){done=true;fail(error.querySelector('p')?.textContent||error.textContent||'Could not draw this tree.');return;}
      const svg=holder.querySelector<SVGSVGElement>('svg[data-babel-tree][data-babel-rendered-step]');
      if(!svg||svg.hasAttribute('data-babel-viewport-pending'))return;
      const total=Number(holder.querySelector<HTMLInputElement>('.derivation-slider')?.max??0)+1;
      const index=Math.min(total-1,step);
      if(Number(svg.dataset.babelRenderedStep)!==index)return;
      if(!paper&&svg.querySelector(':scope > g')&&svg.dataset.babelCameraSettledStep!==String(index))return;
      // Give the moving hand a frame between drawing the tree for the
      // first time and copying its computed ink onto the two pages.
      if(paper&&painted!==svg&&!matchMedia('(prefers-reduced-motion: reduce)').matches){
        painted=svg;
        frame=requestAnimationFrame(check);
        return;
      }
      // Freeze finite reveal effects on their last frame before making
      // standalone ink. Leave unrelated page motion alone.
      for(const animation of svg.getAnimations({subtree:true})) {
        if(animation.playState==='running'&&Number.isFinite(animation.effect?.getComputedTiming().endTime))animation.finish();
      }
      done=true;
      let image:SVGSVGElement;
      const report=()=>fail('Could not print this frame.');
      try {
        image=copyTreeFrame(svg,document,1600,980,64,true);
        if(paper)onPaper(image);
      } catch {report();return;}
      // Mounting the printed SVG forces its first layout. During a
      // walk, let the room paint between copying and fitting the type.
      const display=()=>{
        try {deliver({image,step:index,total,view:paper?undefined:paintedView(holder,svg),opening});}
        catch {report();}
      };
      if(paper&&painted===svg)frame=requestAnimationFrame(display);
      else display();
    }
    const update=()=>{
      if(done)return;
      // The renderer may carry the camera across a stage boundary to
      // follow shared syntax. Read that first pose before the next frame.
      if(!paper&&!opening){
        const svg=holder.querySelector<SVGSVGElement>('svg[data-babel-tree][data-babel-rendered-step]');
        if(svg&&Number(svg.dataset.babelRenderedStep)===step&&!svg.hasAttribute('data-babel-camera-settled-step')
          &&!svg.hasAttribute('data-babel-viewport-pending'))opening=paintedView(holder,svg);
      }
      if(!frame)frame=requestAnimationFrame(check);
    };
    const watch=new MutationObserver(update);
    watch.observe(holder,{childList:true,subtree:true,attributeFilter:['data-babel-rendered-step','data-babel-camera-settled-step','data-babel-viewport-pending']});
    update();
    return ()=>{watch.disconnect();cancelAnimationFrame(frame);};
  },[step,paper,displayTree,entry.sentence]);
  return createPortal(<div className={'lib-press'+(paper?'':' lib-press-export')} inert aria-hidden="true" ref={host}>
    {displayTree&&<LazyTreeVisualizer data={displayTree} sentence={parse.sentenceCheck?.treeReading??entry.sentence} animated={Boolean(parse.derivationStages?.length)}
      annotation={parse.annotation} derivationStages={parse.derivationStages} inputTokens={inputTokens} sentenceCheck={parse.sentenceCheck}
      initialReplayStep={step} autoPlay={false} printTarget={paper?'paper':'export'} abstractionMode={saved.abstractionMode}/>}
  </div>,document.body);
}

export function BookPlate({id,initial,ready,failed}:{id:string;initial?:Saved;ready:(print:Print,saved:Saved)=>void;failed:PressProps['failed']}) {
  // Replay can be opened before the first impression is finished. Use
  // the analysis it just loaded when printing that same edition on return.
  const [saved,setSaved]=useState<Saved|null>(initial??null);
  const fail=useEffectEvent(failed);
  useEffect(()=>{
    if(saved?.entry.id===id)return;
    let live=true;
    loadTreeBankEntry(id).then(value=>{if(live)setSaved(value);},err=>{if(live)fail(err.message);});
    return ()=>{live=false;};
  },[id,saved]);
  return saved?.entry.id===id?<Press saved={saved} paper ready={print=>ready(print,saved)} failed={failed}/>:null;
}

export function Impression({image}:{image:SVGSVGElement}) {
  const target=useRef<HTMLSpanElement>(null);
  useLayoutEffect(()=>{
    const node=target.current!;
    node.replaceChildren(image);
    const release=sizeOnPaper(image);
    return ()=>{release();node.replaceChildren();};
  },[image]);
  return <span className="lib-print-area" aria-hidden="true"><span className="lib-impression" ref={target}/></span>;
}
