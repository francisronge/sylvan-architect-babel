import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Download } from 'lucide-react';
import { Press, type Print, type Saved } from './Press';
import { creditFor } from './credit.ts';
import { drawing, paint, raster } from './printDrawing.ts';
import { sequence, single, still, type Format } from './encodeReplay.ts';
import { download } from './download.ts';
import { checkCancelled } from './cancellation.ts';

const FINISHED=Number.MAX_SAFE_INTEGER;
const sizes:Record<Format,string>={PNG:'4K image',SVG:'Vector',GIF:'Animation',MP4:'Video',ZIP:'PNG frames'};
type Request={index:number;resolve:(value:Print)=>void;reject:(error:Error)=>void};
type Props={saved:Saved;backup:()=>void};

function Preview({image}:{image:SVGSVGElement}){
  const holder=useRef<HTMLDivElement>(null);
  const [error,fail]=useState(false);
  useEffect(()=>{
    const frame=holder.current!;
    let width=0;
    // Draw at the screen's own pixels. Scaling a finished picture softens
    // its fine lines and small labels.
    const draw=()=>{
      const pixels=Math.round(frame.clientWidth*devicePixelRatio);
      if(!pixels||pixels===width)return;
      width=pixels;
      const {canvas,context}=raster(pixels);
      paint(image,context).then(()=>{
        if(width===pixels){frame.replaceChildren(canvas);fail(false);}
      },()=>{if(width===pixels)fail(true);});
    };
    const resize=new ResizeObserver(draw);
    resize.observe(frame);
    return ()=>{width=0;resize.disconnect();};
  },[image]);
  return <div className="lib-proof">
    <div ref={holder} role="img" aria-label="Export preview"/>
    {error&&<span role="alert">Preview unavailable</span>}
  </div>;
}

export default function Export({saved,backup}:Props){
  const [format,setFormat]=useState<Format>('PNG');
  const [credit,include]=useState(false);
  const [sheet,setSheet]=useState<Print>();
  const [step,seek]=useState(FINISHED);
  const [pressStep,request]=useState(FINISHED);
  const [progress,count]=useState<number|null>(null);
  const [error,fail]=useState('');
  // A failed drawing stays failed, so another try needs a new press.
  const [press,renew]=useState(0);
  const [undrawn,spoil]=useState(false);
  const [downloaded,done]=useState(false);
  const pending=useRef<Request>(null);
  const controller=useRef<AbortController>(null);
  const last=useRef<Print>(null);
  const invalid=!!saved.bundle.analyses[saved.entry.activeParseIndex].sentenceCheck;
  const caption=creditFor(saved);
  const total=sheet?.total??1;
  const selected=Math.min(total-1,step);
  const busy=progress!==null;
  const preview=useMemo(()=>sheet&&drawing(sheet,credit?caption:'',invalid,single(format)),[sheet,credit,caption,invalid,format]);

  function receive(print:Print){
    last.current=print;
    if(pending.current?.index===print.step){
      pending.current.resolve(print);
      pending.current=null;
    }else if(!controller.current)setSheet(print);
  }
  function failed(message:string){
    if(pending.current){
      pending.current.reject(new Error(message));
      pending.current=null;
      renew(n=>n+1);
    }else{spoil(true);fail(message);}
  }
  function retry(){
    spoil(false);fail('');
    renew(n=>n+1);
  }
  function cancel(){
    controller.current?.abort();
    pending.current?.reject(new DOMException('Cancelled','AbortError'));
    controller.current=null;
    pending.current=null;
  }
  useEffect(()=>()=>cancel(),[]);

  function choose(index:number){
    done(false);fail('');
    if(undrawn)retry();
    seek(index);
    request(index);
  }
  function stop(){
    cancel();
    count(null);
    request(step);
  }
  async function save(){
    if(!sheet||!preview||controller.current)return;
    const job=new AbortController();
    const {signal}=job;
    controller.current=job;
    done(false);
    fail('');
    count(0);
    async function next(index:number){
      checkCancelled(signal);
      if(last.current?.step!==index){
        const printed=await new Promise<Print>((resolve,reject)=>{
          pending.current={index,resolve,reject};
          request(index);
        });
        return drawing(printed,credit?caption:'',invalid);
      }
      return drawing(last.current,credit?caption:'',invalid);
    }
    try{
      const result=single(format)?await still(preview.svg,format):await sequence(format,total,next,signal,count);
      if(signal.aborted)return;
      const stem=Array.from(saved.entry.sentence.trim()).slice(0,58).join('').replace(/[.?!\s]+$/u,'')||'Tree';
      const suffix=single(format)?' – '+(selected+1):'';
      download(result,'Babel – '+stem+suffix+'.'+format.toLowerCase());
      done(true);
    }catch(error){
      if(!signal.aborted)fail(error instanceof Error?error.message:'Could not prepare this download.');
    }finally{
      if(controller.current===job){
        controller.current=null;
        pending.current=null;
        request(step);
        count(null);
      }
    }
  }

  const option=(kind:Format)=><label key={kind}>
    <input type="radio" name="format" aria-label={kind} checked={format===kind} disabled={busy}
      onChange={()=>{done(false);fail('');setFormat(kind);}}/>
    {kind}<span>{sizes[kind]}</span>
  </label>;
  return <div className="lib-export">
    <Press key={press} saved={saved} step={pressStep} ready={receive} failed={failed}/>
    <div className="lib-format">
      <fieldset><legend>{total>1?'This step':'Image'}</legend>{option('PNG')}{option('SVG')}</fieldset>
      {total>1&&<fieldset><legend>Whole Replay</legend>{option('MP4')}{option('GIF')}{option('ZIP')}</fieldset>}
    </div>
    <div className="lib-sample">
      {preview?<Preview image={preview.svg}/>:<div className="lib-proof" role="status">{!undrawn&&'Drawing the tree…'}</div>}
      {total>1&&<div className="lib-proof-turn">
        <button aria-label="Previous step" disabled={busy||!selected} onClick={()=>choose(selected-1)}><ChevronLeft size={18}/></button>
        <input type="range" value={selected} aria-label="Replay step" min={0} max={total-1} disabled={busy}
          aria-valuetext={'Step '+(selected+1)+' of '+total} onChange={e=>choose(e.currentTarget.valueAsNumber)}/>
        <button aria-label="Next step" disabled={busy||selected===total-1} onClick={()=>choose(selected+1)}><ChevronRight size={18}/></button>
        <output>{selected+1} / {total}</output>
      </div>}
      <div className="lib-imprint">
        <label><input type="checkbox" checked={credit} disabled={busy} onChange={e=>{include(e.target.checked);done(false);}}/>Include credit</label>
        <details><summary>How to cite Babel</summary>
          <p>Ronge, F. Sylvan Architect {caption}. https://sylvanarchitectbabel.com/</p>
        </details>
      </div>
    </div>
    {error&&<p role="alert">{error}{undrawn&&<> <button onClick={retry}>Try again</button></>}</p>}
    <footer>
      {busy?<>
        <span role="status">{single(format)?'Preparing '+format+'…':'Preparing frame '+Math.min(total,progress+1)+' of '+total}</span>
        <button onClick={stop}>Cancel export</button>
      </>:<>
        <button onClick={backup} title="Save all analyses, the title and the note in a private Babel file">Back up book</button>
        {downloaded&&<span role="status">Download started</span>}
        <button className="lib-primary" disabled={!sheet||selected!==sheet.step} onClick={()=>void save()}>
          <Download size={16}/>Download {format}
        </button>
      </>}
    </footer>
  </div>;
}
