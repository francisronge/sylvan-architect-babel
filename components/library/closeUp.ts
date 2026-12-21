import { clamp, mix } from './scene/architecture.ts';

export type CloseUp={scale:number;x:number;y:number};
export type Inspect=(frame?:CloseUp)=>void;
const full:CloseUp={scale:1,x:0,y:0};
const maxZoom=16;
type Point={x:number;y:number};

export function paperTransform(viewport:HTMLElement,frame?:CloseUp) {
  const folio=viewport.querySelector<HTMLElement>('.lib-folio');
  if(folio)folio.style.transform=frame?`translate(${frame.x}px,${frame.y}px) scale(${frame.scale})`:'';
}

// Mobile Safari enlarges the original raster along with the paper. Paint
// at reading resolution inside a screen-sized clip instead. The drawing's
// viewBox, type and the area used to fit it never change during a gesture.
function detailWindow(image:SVGSVGElement,view:DOMRect) {
  if(!CSS.supports('-webkit-touch-callout','none')||!image.closest('.is-single'))return;
  const ink=image.parentElement!;
  const sheet=ink.parentElement!.getBoundingClientRect();
  const left=sheet.left-view.left,top=sheet.top-view.top;
  let tile:{x:number;y:number;right:number;bottom:number;density:number}|undefined;
  return ({x,y,scale}:CloseUp=full)=>{
    if(scale===1){
      if(tile){
        delete ink.dataset.crop;
        ink.removeAttribute('style');
        for(const key of ['left','top','width','height'])image.style.removeProperty(key);
        tile=undefined;
      }
      return;
    }
    // Keep a little extra ink around the visible rectangle. Panning
    // within it moves only the camera, without a new SVG layout.
    const density=Math.ceil(scale);
    const u=clamp(-x/scale-left,0,sheet.width),v=clamp(-y/scale-top,0,sheet.height);
    const right=clamp((view.width-x)/scale-left,0,sheet.width);
    const bottom=clamp((view.height-y)/scale-top,0,sheet.height);
    if(tile?.density===density&&u>=tile.x&&v>=tile.y&&right<=tile.right&&bottom<=tile.bottom)return;
    const pad=64/density;
    tile={x:Math.max(0,u-pad),y:Math.max(0,v-pad),right:Math.min(sheet.width,right+pad),
      bottom:Math.min(sheet.height,bottom+pad),density};
    ink.dataset.crop='';
    ink.style.width=(tile.right-tile.x)*density+'px';
    ink.style.height=(tile.bottom-tile.y)*density+'px';
    ink.style.transform=`translate3d(${tile.x}px,${tile.y}px,0) scale(${1/density})`;
    image.style.left=-tile.x*density+'px';
    image.style.top=-tile.y*density+'px';
    image.style.width=sheet.width*density+'px';
    image.style.height=sheet.height*density+'px';
  };
}

// Work in the book's unzoomed coordinates throughout the gesture. The
// actual ink may occupy only part of its SVG, especially on one leaf.
function bounds(image:SVGSVGElement,prose:boolean) {
  const frame=image.closest('.lib')!.getBoundingClientRect();
  const box=image.viewBox.baseVal;
  // A reader can go straight from one leaf to the other, including
  // while the previous one is still settling back into the spread.
  const paper=getComputedStyle(image.closest('.lib-folio')!).transform;
  const local=new DOMMatrix().translate(-frame.left,-frame.top).multiply(image.getScreenCTM()!);
  const inverse=paper==='none'?new DOMMatrix():new DOMMatrix(paper).inverse();
  const matrix=inverse.multiply(local);
  const {x:left,y:top}=new DOMPoint(box.x,box.y).matrixTransform(matrix);
  const width=box.width*matrix.a,height=box.height*matrix.d;
  // The same viewBox can contain a wide, airy tree or a tight column
  // of type. Measure the actual lettering once at the start of a gesture.
  const em=(el:SVGTextElement)=>parseFloat(getComputedStyle(el).fontSize)*el.getScreenCTM()!.d*inverse.d;
  const labels=image.querySelectorAll<SVGTextElement>('g[data-node-group-id]>text');
  const type=Array.from(labels,em)
    .filter(n=>n>0).sort((a,b)=>a-b);
  const body=type[Math.floor(type.length/2)]??em(image.querySelector('text')!);
  const fit=prose?clamp(19/body,1.35,10):clamp(20/body,1.54,maxZoom);
  const axis=(content:number,viewport:number,offset:number,ratio:number,scale:number)=>{
    const room=Math.max(0,content*scale-viewport*.931);
    return viewport*.5-(offset+content*.5)*scale+room*(.5-ratio);
  };
  function at({x,y}:Point,scale=fit):CloseUp {
    const across=clamp((x-frame.left-left)/width),down=clamp((y-frame.top-top)/height);
    return {
      scale,
      x:axis(width,frame.width,left,across,scale),
      y:axis(height,frame.height,top,down,scale),
    };
  }
  const middle={x:frame.left+left+width/2,y:frame.top+top+height/2};
  const eye={x:frame.left+frame.width/2,y:frame.top+frame.height/2};
  // A grid can be six pixels tall. Give touch a 32px target centred
  // on the ink, but leave the nearest word and other grids their space.
  function plaqueAt({x,y}:Point,touch:boolean){
    const distance=(r:DOMRect)=>Math.hypot(Math.max(r.left-x,x-r.right,0),Math.max(r.top-y,y-r.bottom,0));
    let best:{grid:SVGGElement;r:DOMRect}|undefined;
    let nearest=Infinity;
    for(const grid of image.querySelectorAll<SVGGElement>('g[data-paper-plaque]')){
      const r=grid.getBoundingClientRect();
      if(!r.width||!r.height)continue;
      const d=distance(r);
      if(d===0)return {grid,r};
      if(!touch||d>=nearest)continue;
      best={grid,r};
      nearest=d;
    }
    if(!best)return;
    const {r}=best;
    if(Math.abs(x-r.left-r.width/2)>Math.max(16,r.width/2)||
       Math.abs(y-r.top-r.height/2)>Math.max(16,r.height/2))return;
    for(const label of labels)if(distance(label.getBoundingClientRect())<=nearest)return;
    return best;
  }
  // Give a compact figure and its heading the whole frame. On a dense
  // page keep the tapped word and enough of its neighbours to orient by.
  function overview(tap?:Point,touch=false){
    const p=tap??middle;
    const title=image.closest('.lib-record')?.querySelector('.lib-title-edit span');
    if(prose||!title)return at(p);
    const caption=title.getBoundingClientRect();
    const point=(x:number,y:number)=>new DOMPoint(x-frame.x,y-frame.y).matrixTransform(inverse);
    const first=point(caption.left,caption.top),last=point(caption.right,caption.bottom);
    let x=Math.min(first.x,left),y=Math.min(first.y,top);
    let w=Math.max(last.x,left+width)-x,h=Math.max(last.y,top+height)-y;
    let scale=Math.min(.95*frame.width/w,.94*frame.height/h,3);
    const smallest=type[0]??body;
    // Frame the whole plaque even when the reader taps its last column.
    // Only the camera moves. Its relation to the branch stays intact.
    const plaque=tap&&plaqueAt(tap,touch);
    const text=plaque?.grid.querySelector('text');
    const size=text&&em(text);
    if(plaque&&size&&size*scale<10){
      const {r}=plaque;
      const a=point(r.left,r.top),b=point(r.right,r.bottom);
      // On a narrow leaf leave room for the adjoining branch.
      const across=frame.width/(b.x-a.x),down=frame.height/(b.y-a.y);
      const target=clamp(across*2/3,11.5/size,12/size);
      const zoom=clamp(Math.min(target,.92*across,.92*down),1,maxZoom);
      const centre={x:(a.x+b.x)/2,y:(a.y+b.y)/2};
      // Notes often sit at the edge of a branch. Pan towards the text
      // until the edge of the tree is in view, keeping its words in frame.
      const view=plaque.grid.hasAttribute('data-note-body')
        ? pan(at(middle,zoom),(left+width/2-centre.x)*zoom,(top+height/2-centre.y)*zoom)
        : at({x:frame.left+centre.x,y:frame.top+centre.y},zoom);
      view.x=clamp(view.x,frame.width*.04-zoom*a.x,frame.width*.96-zoom*b.x);
      view.y=clamp(view.y,frame.height*.04-zoom*a.y,frame.height*.96-zoom*b.y);
      return view;
    }
    const focus=point(p.x,p.y);
    // A long diagonal branch leaves bare paper inside the SVG too.
    // Only zoom into a fragment if there is print under the fingertip.
    const targeted=tap&&focus.x>=left&&focus.x<=left+width&&focus.y>=top&&focus.y<=top+height&&
      (!touch||plaque||Array.from(labels).some(label=>{
        const r=label.getBoundingClientRect();
        return p.x>=r.left-16&&p.x<=r.right+16&&p.y>=r.top-16&&p.y<=r.bottom+16;
      }));
    // On a short landscape screen the whole drawing can reach reading
    // size without the heading, even when opened from the margin.
    const drawing=Math.min(.96*frame.width/width,(frame.height-4)/height,fit);
    if(scale<=1||(scale*body<11&&(targeted||drawing*body>=11))){
      scale=drawing;
      if(scale<=1||(scale*body<10.5&&targeted)){
        // Centre on the chosen branch until the end of the drawing comes
        // into view. Keep the wider category above a short word in frame.
        const zoom=clamp(Math.max(13/body,11.1/smallest),1.25,fit);
        return pan(at(middle,zoom),
          width*zoom>frame.width?(left+width/2-focus.x)*zoom:0,
          height*zoom>frame.height?(top+height/2-focus.y)*zoom:0);
      }
      x=left;y=top;w=width;h=height;
    }
    let dx=frame.width*.5-(x+w*.5)*scale,dy=frame.height*.5-(y+h*.5)*scale;
    // Put the edge of the frame between the book and its ribbons
    // or keep the whole row of labels in sight.
    const tabs=image.closest('.lib-folio')?.querySelector('.lib-ribbons');
    if(tabs?.closest('.is-single')){
      const r=tabs.getBoundingClientRect();
      const slip=image.closest('.lib-record')?.querySelector('.lib-slip')?.getBoundingClientRect();
      const cut=slip&&dy+point(slip.x,slip.bottom).y*scale>frame.height;
      const hide=frame.height-point(r.left,cut?slip.top:r.top).y*scale+2;
      dy=Math.max(dy,Math.min(hide,.97*frame.height-(y+h)*scale));
    }else if(tabs){
      const r=tabs.getBoundingClientRect();
      const start=dx+point(r.left,r.top).x*scale,end=dx+point(r.right,r.top).x*scale;
      if(start<frame.width&&end>frame.width){
        const hide=frame.width-start+1,show=frame.width-end-3;
        dx+=clamp(hide<-show?hide:show,.02*frame.width-x*scale-dx,.98*frame.width-(x+w)*scale-dx);
      }
    }
    return {scale,x:dx,y:dy};
  }
  function pan(current:CloseUp,dx:number,dy:number,scale=current.scale,centre=eye){
    const low=at({x:middle.x+width/2,y:middle.y+height/2},scale);
    const high=at({x:middle.x-width/2,y:middle.y-height/2},scale);
    const ratio=scale/current.scale;
    // A spread which already fits may still be nudged within its margins.
    const roomX=Math.max(0,(frame.width-width*scale)/2);
    const roomY=Math.max(0,(frame.height-height*scale)/2);
    return {
      scale,
      x:clamp(current.x*ratio+(centre.x-frame.left)*(1-ratio)+dx,low.x-roomX,high.x+roomX),
      y:clamp(current.y*ratio+(centre.y-frame.top)*(1-ratio)+dy,low.y-roomY,high.y+roomY),
    };
  }
  function scroll(current:CloseUp,dx:number,dy:number){
    const x=Math.min(width*current.scale*.07,frame.width*.25);
    const y=Math.min(height*current.scale*(prose?.025:.07),frame.height*.25);
    return pan(current,-x*dx,-y*dy);
  }
  return {middle,at,overview,pan,scroll,body,detail:prose?undefined:detailWindow(image,frame)};
}

// Tapping either kind of page leaves it near enough to pan. A drag
// starting on a small tree is a quick inspection until the finger lifts.
export function study(button:HTMLButtonElement,image:SVGSVGElement,inspect:Inspect,reading:(near:boolean)=>void,prose=false) {
  const motion=matchMedia('(prefers-reduced-motion: reduce)');
  const pressed=new Map<number,Point>();
  let area:ReturnType<typeof bounds>|undefined;
  let origin:Point|undefined;
  let frame=full,target=full,raf=0,last=0,elapsed=0;
  let delay=0,distance=0,consume=false,panning=false;
  let start=full,keep=false,touch=false;
  let tapped:CloseUp|undefined;
  const gap=()=>{
    const [a,b]=pressed.values();
    return Math.max(1,Math.hypot(a.x-b.x,a.y-b.y));
  };
  const midpoint=()=>{
    const [a,b]=pressed.values();
    return {x:(a.x+b.x)/2,y:(a.y+b.y)/2};
  };
  function position(now:number){
    raf=0;
    // Start at rest. The time spent reading before this gesture cannot
    // advance it. Integrating the ease over each frame keeps a continuous
    // velocity when a second finger or a pan changes the destination.
    const dt=clamp(now-last,1,elapsed===0?16:40);
    const rate=target===full?41:32;
    const step=motion.matches?1:1-Math.exp(-dt/rate)*(1+dt/(rate+elapsed));
    elapsed+=dt;
    last=now;
    frame={scale:mix(frame.scale,target.scale,step),x:mix(frame.x,target.x,step),y:mix(frame.y,target.y,step)};
    if(Math.abs(frame.x-target.x)+Math.abs(frame.y-target.y)<.2&&Math.abs(frame.scale-target.scale)<.0005){
      frame=target;
    }else raf=requestAnimationFrame(position);
    area?.detail?.(frame);
    if(frame===full&&!pressed.size)area=undefined;
    inspect(frame===full?undefined:frame);
  }
  function moveTo(next:CloseUp){
    if((next===full)!==(target===full))reading(next!==full);
    target=next;
    if(raf)return;
    if(motion.matches){position(performance.now());return;}
    last=performance.now();
    elapsed=next.scale===frame.scale?Number.POSITIVE_INFINITY:0;
    raf=requestAnimationFrame(position);
  }
  function release(){
    clearTimeout(delay);
    pressed.clear();
    distance=0;
    origin=undefined;
    panning=false;
  }
  function reset(){
    release();
    if(target!==full)moveTo(full);
    else if(frame===full)area=undefined;
  }
  function leave(){
    release();
    area?.detail?.();
    area=undefined;
    if(frame===full&&target===full)return;
    cancelAnimationFrame(raf);
    raf=0;
    frame=target=full;
    reading(false);
    inspect();
  }
  function measure(){return bounds(image,prose);}
  function closer(p:Point){
    if(!area)return;
    consume=true;
    moveTo(area.at(p));
  }
  function down(e:PointerEvent){
    if(e.button!==0||pressed.size>=2)return;
    area??=measure();
    touch=e.pointerType==='touch';
    button.setPointerCapture(e.pointerId);
    const p={x:e.clientX,y:e.clientY};
    pressed.set(e.pointerId,p);
    if(pressed.size===2){
      clearTimeout(delay);
      distance=gap();
      origin=midpoint();
      start=frame;
      consume=true;
    }else{
      start=target;
      panning=start!==full;
      keep=prose||panning;
      consume=false;
      origin=p;
      if(!panning)delay=window.setTimeout(()=>closer(p),340);
    }
  }
  function move(e:PointerEvent){
    if(!pressed.has(e.pointerId)||!origin||!area)return;
    const point={x:e.clientX,y:e.clientY};
    pressed.set(e.pointerId,point);
    if(pressed.size===2){
      const centre=midpoint();
      const scale=clamp(start.scale*gap()/distance,1,maxZoom);
      if(scale<=1.035)moveTo(full);
      else moveTo(area.pan(start,centre.x-origin.x,centre.y-origin.y,scale,origin));
    }else if(consume||Math.hypot(point.x-origin.x,point.y-origin.y)>6){
      clearTimeout(delay);
      if(panning){
        consume=true;
        moveTo(area.pan(start,point.x-origin.x,point.y-origin.y));
      }else closer(point);
    }
  }
  function up(e:PointerEvent){
    if(!pressed.delete(e.pointerId))return;
    if(pressed.size){
      // Continue a pinch with the finger still on the paper.
      origin=pressed.values().next().value;
      start=target;
      panning=true;
      return;
    }
    if (keep||!consume) {
      release();
      // A drag may have no click. For a tap, wait for Safari to switch
      // input modality before focusing the page or it draws a keyboard ring.
      if (consume&&document.activeElement!==button) button.focus({preventScroll:true});
    } else reset();
  }
  function key(e:KeyboardEvent){
    if(e.metaKey||e.altKey||e.ctrlKey)return;
    const increase=e.key==='+'||e.key==='=';
    if(!increase&&target===full)return;
    if(e.key==='Escape'||e.key==='0'){e.preventDefault();reset();return;}
    if(!increase&&e.key!=='-'&&!e.key.startsWith('Arrow'))return;
    e.preventDefault();
    // A reader can switch from touch to keyboard zoom without moving focus.
    delete button.dataset.direct;
    area??=measure();
    if(target===full){closer(area.middle);return;}
    if(increase||e.key==='-'){
      // Zoom about the reader's gaze, just like a pinch at the centre.
      // The leaf's original centre may now be several lines away.
      const scale=increase?Math.min(maxZoom,target.scale*1.35):target.scale/1.35;
      if(scale<1.16)reset();
      else moveTo(area.pan(target,0,0,scale));
    }else{
      const dx=Number(e.key==='ArrowRight')-Number(e.key==='ArrowLeft');
      const dy=Number(e.key==='ArrowDown')-Number(e.key==='ArrowUp');
      moveTo(area.scroll(target,dx,dy));
    }
  }
  function magnify(centre:Point|undefined,scale:number){
    if(!Number.isFinite(scale)||scale<=0)return;
    if(scale<=1.001){reset();return;}
    area??=measure();
    button.dataset.direct='';
    if(document.activeElement!==button)button.focus({preventScroll:true});
    moveTo(area.pan(target,0,0,Math.min(scale,maxZoom),centre));
  }
  function wheel(e:WheelEvent){
    if(button.disabled||pressed.size||e.altKey||e.defaultPrevented)return;
    const unit=e.deltaMode===WheelEvent.DOM_DELTA_LINE?16:e.deltaMode===WheelEvent.DOM_DELTA_PAGE?button.clientHeight:1;
    const dx=e.deltaX*unit,dy=e.deltaY*unit;
    const pinch=e.ctrlKey||e.metaKey;
    if(!pinch&&(dx||e.shiftKey)){
      if(!area||target===full)return;
      e.preventDefault();
      moveTo(area.pan(target,-(dx||dy),dx?-dy:0));
    }else if(dy){
      e.preventDefault();
      const factor=Math.exp(clamp(-dy*(pinch ? .01 : .0025),-.7,.7));
      magnify({x:e.clientX,y:e.clientY},target.scale*factor);
    }
  }
  const abort=new AbortController();
  const options={signal:abort.signal};
  if(!prose){
    const active={...options,passive:false};
    button.addEventListener('wheel',wheel,active);
    // Safari on Mac sends cumulative gesture scales instead of Ctrl+wheel.
    // A touchscreen pinch already belongs to the two captured pointers.
    let gesture:{scale:number;centre?:Point}|undefined;
    button.addEventListener('gesturestart',event=>{
      if(pressed.size||button.disabled)return;
      event.preventDefault();
      const {clientX:x,clientY:y}=event as MouseEvent;
      gesture={scale:target.scale,centre:Number.isFinite(x)&&Number.isFinite(y)?{x,y}:undefined};
    },active);
    button.addEventListener('gesturechange',event=>{
      if(!gesture||pressed.size||button.disabled)return;
      event.preventDefault();
      magnify(gesture.centre,gesture.scale*(event as Event&{scale:number}).scale);
    },active);
    button.addEventListener('gestureend',event=>{
      if(gesture)event.preventDefault();
      gesture=undefined;
    },active);
  }
  button.addEventListener('pointerdown',down,options);
  button.addEventListener('pointermove',move,options);
  button.addEventListener('pointerup',up,options);
  // Safari sends a mouse press after a touch has focused the page.
  // Its default blur would lower the book just before click raises it again.
  button.addEventListener('mousedown',e=>{
    if(e.button===0&&document.activeElement===button)e.preventDefault();
  },options);
  const interrupt=(e:PointerEvent)=>{
    if(pressed.has(e.pointerId)){consume=true;reset();}
  };
  button.addEventListener('pointercancel',interrupt,options);
  button.addEventListener('lostpointercapture',interrupt,options);
  button.addEventListener('contextmenu',e=>{if(pressed.size)e.preventDefault();},options);
  button.addEventListener('click',e=>{
    if(consume&&e.detail){e.preventDefault();e.stopPropagation();return;}
    if(e.detail&&document.activeElement!==button)button.focus({preventScroll:true});
    const tap=e.detail?{x:e.clientX,y:e.clientY}:undefined;
    if(target!==full){
      // From the whole figure, a tap on small print can go directly
      // to that detail. Tapping the same view again lowers the book.
      if(target===tapped&&tap&&area){
        const detail=measure().overview(tap,touch&&area.body*target.scale<11);
        if(detail.scale>target.scale*1.35){moveTo(detail);return;}
      }
      reset();return;
    }
    area??=measure();
    const view=area.overview(tap,touch);
    if(!prose)tapped=view;
    moveTo(view);
  },options);
  button.addEventListener('keydown',key,options);
  button.addEventListener('blur',leave,options);
  window.addEventListener('resize',leave,options);
  return ()=>{
    abort.abort();
    clearTimeout(delay);
    cancelAnimationFrame(raf);
    area?.detail?.();
    if(frame!==full)inspect();
  };
}
