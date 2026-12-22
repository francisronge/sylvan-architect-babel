import { useLayoutEffect, useRef, useState } from 'react';
import {
  ARRIVAL_DISTANCE, CASE, EYE, HEIGHT, SIDE, SLOTS, WIDTH, bindingSetback, fieldOfView,
  inscription, renderDensity, slotAt, slotX, slotY,
} from './scene/architecture.ts';

// The sheet holds the room, then a quarter-height strip with the light
// field and foreground, then all 128 bindings in four rows. Only the local
// listing supplies their order. Neither titles nor IDs enter the cache.
const wide='/library/arrival.webp?bindings=3';
const narrow='/library/arrival-portrait.webp?bindings=3';
const cellWidth=32,cellHeight=112,columns=32;
const portraitAspect=.8;
const halfAngle=Math.PI/360;
const lens=Math.tan(83*halfAngle);
type Entry={id:string};

// Draw at the live camera's pixel density, in one paint, so even a slow
// decode cannot show an empty shelf behind the saved bindings.
function expose(sheet:HTMLImageElement,layer:HTMLCanvasElement,entries:Entry[],w:number,h:number,height:number) {
  const width=sheet.naturalWidth,room=(sheet.naturalHeight-4*cellHeight)/1.25;
  sheet.style.width=50*width/room+'%';
  const density=renderDensity(w,h,devicePixelRatio||1);
  layer.width=Math.floor(w*density);
  layer.height=Math.floor(h*density);
  const pen=layer.getContext('2d');
  if(!pen)return;
  const sx=layer.width/w,sy=layer.height/h;
  pen.setTransform(sx,0,0,sy,layer.width/2,layer.height/2);
  const span=height*width/room;
  pen.drawImage(sheet,0,0,width,room,-span/2,-height/2,span,height);
  pen.beginPath();
  for(let i=0;i<Math.min(entries.length,SLOTS);i++){
    const {wall,row,column}=slotAt(i);
    const die=inscription(entries[i].id);
    const angle=(wall-1)*SIDE,c=Math.cos(angle),s=Math.sin(angle);
    const z=CASE+bindingSetback(128+die);
    const edge=(x:number)=>{
      const depth=ARRIVAL_DISTANCE+z*c-x*s;
      const scale=height/(2*lens*depth);
      return {depth,u:(x*c+z*s)*scale,y:(EYE-slotY(row))*scale,size:HEIGHT*scale};
    };
    const l=edge(slotX(column)-WIDTH/2),r=edge(slotX(column)+WIDTH/2);
    if(l.depth<=0||r.depth<=0||r.u<=-w/2||l.u>=w/2)continue;
    const tall=(l.size+r.size)/2;
    pen.save();
    pen.transform(r.u-l.u,r.y-l.y,0,tall,l.u,l.y-tall/2);
    const x=die%columns*cellWidth,y=room*1.25+Math.floor(die/columns)*cellHeight;
    pen.drawImage(sheet,x+3,y+2,cellWidth-6,cellHeight-4,0,0,1,1);
    pen.rect(0,0,1,1);
    pen.restore();
  }
  if(entries.length){
    pen.clip();
    pen.globalCompositeOperation='overlay';
    pen.drawImage(sheet,0,room,width/4,room/4,-span/2,-height/2,span,height);
    // Lamps and rail finials sit in front of the highest and lowest rows.
    // The transparent foreground strip covers the middle 9/16 of the view.
    pen.globalCompositeOperation='source-over';
    pen.drawImage(sheet,width/4,room,3*width/4,room/4,-span/2,-9*height/32,span,9*height/16);
  }
  layer.style.left=(height-w/2)+'px';
  layer.style.top=((height-h)/2)+'px';
  layer.style.width=w+'px';
  layer.style.height=h+'px';
  layer.hidden=false;
}

export function Arrival({entries,live=false}:{entries:Entry[]|undefined;live?:boolean}) {
  const picture=useRef<HTMLDivElement>(null);
  const image=useRef<HTMLImageElement>(null);
  const layer=useRef<HTMLCanvasElement>(null);
  const [visible,setVisible]=useState(!live);
  const [plate,setPlate]=useState<string>();
  useLayoutEffect(()=>{
    if(!visible)return;
    const view=picture.current!,frame=view.parentElement!,cover=layer.current!,sheet=image.current;
    let drawnWidth=0,drawnHeight=0,source='';
    const fit=()=>{
      const {clientWidth:w,clientHeight:h}=frame;
      if(!w||!h||(w===drawnWidth&&h===drawnHeight&&source===sheet?.currentSrc))return;
      const height=Math.max(w/2,h*lens/Math.tan(fieldOfView(w/h)*halfAngle));
      view.style.left=(w/2-height)+'px';
      view.style.top=((h-height)/2)+'px';
      view.style.height=height+'px';
      view.style.width=2*height+'px';
      // On rotation expand once. Keep the narrow exposure centred at
      // the correct scale until a wider one has finished decoding.
      setPlate(current=>w<height*portraitAspect?current??narrow:wide);
      if(entries&&sheet?.complete&&sheet.naturalWidth){
        expose(sheet,cover,entries,w,h,height);
        drawnWidth=w;
        drawnHeight=h;
        source=sheet.currentSrc;
      }
    };
    fit();
    sheet?.addEventListener('load',fit);
    const observer=typeof ResizeObserver==='undefined'?null:new ResizeObserver(fit);
    observer?.observe(frame);
    return ()=>{observer?.disconnect();sheet?.removeEventListener('load',fit);};
  },[visible,entries,plate]);
  useLayoutEffect(()=>{
    if(!live||!visible)return;
    // Only dissolve an exposure the reader has already seen.
    const view=picture.current!;
    if(layer.current?.hidden||!view.animate||matchMedia('(prefers-reduced-motion: reduce)').matches){
      setVisible(false);
      return;
    }
    const fade=view.animate({opacity:[1,0]},{duration:165,easing:'ease-in-out',fill:'forwards'});
    fade.onfinish=()=>setVisible(false);
    return ()=>fade.cancel();
  },[live,visible]);
  if(!visible)return null;
  return <>
    <div className="lib-arrival" ref={picture} aria-hidden="true" hidden={!entries}>
      {plate&&<img ref={image} src={plate} alt="" draggable={false} fetchPriority="high" onError={()=>setPlate(wide)}/>}
      <canvas ref={layer} hidden/>
    </div>
    {!live&&<span className="sr-only" role="status">Opening the library…</span>}
  </>;
}
