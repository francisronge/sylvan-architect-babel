import { Box3, Frustum, Matrix4, Ray, Sphere, Vector3 } from 'three';
import {
  CRIMSON_FORMAT, EYE, HEIGHT, LEVEL, ROOM, SLOTS, WIDTH, clamp, interval, mix, slotAt,
  slotKey, slotX, smooth, spinePosition, type Slot, type View,
} from './architecture';
import { makeWorld, setView } from './world';
import { glasswork } from './glass';
import { bindHands, loadHand } from './hand';
import { volume } from './volume';
import { imprint } from './imprint';
import { indexTabs } from './tabs';
import { CAST_TIME, castView, type Carry } from './carry';
import { copying, LIFT_PAIR, overDesk, WRITE_COPY, WRITTEN } from './copying';
import type { Plates } from '../facsimile';
import { paperTransform, type CloseUp } from '../closeUp';
import { ENTRANCE, torrent } from './torrent';
import {
  atShelf, bindingDetail, present, paperProjection, readingLayout, shelfView, readingAt, fetchAt, shelving,
  PICKUP, FAMILIAR_PICKUP, PUT_BACK, HANDOVER, FETCH_TIME, CATALOGUE_LIFT, CATALOGUE_TIME,
} from './reading';
import { destination, pointerLook, type Destination } from './pick';
import {
  ARRIVAL, CATALOGUE_RETURN, atRail, delivery, face, fromCatalogue, glass, landing, lean, recess, shelf, spiral, step, throughGallery, walk, well, type Journey, type Stride,
} from './route';

export type Place = 'gallery' | 'well' | 'stair' | 'mirror' | 'copy';
export type VolumeRef = { kind: 'catalogue' } | { kind: 'book'; slot: Slot; id?: string };
export type Mode = Place | 'moving' | 'reading';
export interface Focus {
  mode: Mode;
  volume?: VolumeRef;
  printing?: string;
  copying?:{book:Plates['book'];reprint:(page?:HTMLCanvasElement)=>void};
  above?:boolean;
}
export interface Visitors {
  state: (focus: Focus) => void;
  hover: (hit?: Destination, x?: number, y?: number, touch?:boolean) => void;
  select: (hit: Destination) => void;
  cross: (side: number) => void;
  lost: () => void;
  painted: () => void;
}

type Shot = { seconds: number; draw: (t: number) => void; end?: () => void; opensCatalogue?:boolean };
type Pose = { ref: VolumeRef; fraction: number; returning: boolean; carry?:Carry };
type Bound = Extract<VolumeRef,{kind:'book'}>;
type Shelving = {slot:Slot; ids:string[]; arrive:()=>void};
type Shelves = {ids:string[];below?:boolean;next?:string[];previous?:string[]};
const LOWER_LIGHT=.82;
const slotsFor=(ids:string[])=>ids.slice(0,SLOTS).map((_id,i)=>slotAt(i));
const cover = new Box3(new Vector3(-.012,-HEIGHT*CRIMSON_FORMAT/2,-.042),
  new Vector3(.244,HEIGHT*CRIMSON_FORMAT/2,.042));

// A trip into Replay remounts the scene. Remember the first
// opening of this visit and quicken the next, without persisting any history.
let openedTree=false;
const familiar=(ref:VolumeRef)=>openedTree&&ref.kind==='book'&&!!ref.id;

// Each shot owns the same camera, two volumes and pair of hands. A click
// during a journey finishes at its real endpoint, including shelving the
// previous book. No timers remain when the gallery is at rest.
export async function enterLibrary(canvas: HTMLCanvasElement, events: Visitors, signal: AbortSignal) {
  const [room,model]=await Promise.allSettled([makeWorld(canvas,signal),loadHand(signal)]);
  if(room.status==='rejected')throw room.reason;
  const world=room.value;
  if(model.status==='rejected'){world.dispose();throw model.reason;}
  const pair=bindHands(model.value,world.materials);
  if(signal.aborted) { pair.dispose();world.dispose();return; }
  const {camera,stage,scene,actors,volumes}=world;
  world.renderer.debug.onShaderError=(context,program,vertex,fragment)=>{
    console.error('Library shader',context.getProgramInfoLog(program),
      context.getShaderInfoLog(vertex),context.getShaderInfoLog(fragment));
    throw new Error('Unable to draw the gallery.');
  };
  const bounds=new Sphere(new Vector3(),.278), visible=new Frustum();
  const red=volume(world.materials,true), green=volume(world.materials,false);
  const storm=torrent(red,world.materials);
  const silver=glasswork(world.renderer,scene,canvas,world.materials);
  let reflecting=false;
  let stride:Stride|undefined;
  let footfall=0, walking=0;
  const fixed=camera.clone();
  scene.add(storm.group,red.group);
  const tabs=indexTabs(canvas);
  const ink=imprint(canvas);
  actors.add(green.group,tabs.mesh);
  function release(){
    ink.release();
    silver.dispose();
    tabs.dispose();
    storm.dispose();
    pair.dispose();
    red.dispose();
    green.dispose();
    world.dispose();
  }
  try{
    tabs.mesh.visible=true;
    await Promise.all([world.prepare(pair.left.wrist,red.group),silver.resident()]);
    tabs.mesh.visible=false;
    if(signal.aborted){release();return;}
  }catch(error){
    release();
    throw error;
  }
  const media=matchMedia('(prefers-reduced-motion: reduce)');
  const ray=new Ray(),inverse=new Matrix4(),point=new Vector3();
  const keys=new Set<string>();
  const saved=new Set<number>();
  const frames: Shot[]=[];
  let width=1,height=1;
  let view=ARRIVAL, beforeWell=ARRIVAL;
  const viewport=canvas.parentElement!;
  let crop:CloseUp|undefined;
  function inspect(frame?:CloseUp) {
    crop=frame;
    // Gesture easing already runs on the frame clock. A second scheduled
    // frame puts the ink and the hand one input event behind the reader.
    if(!disposed&&onScreen&&active?.fraction===1&&!running&&!token)paint(true);
    else wake();
  }
  let inView:VolumeRef|undefined;
  let place: Place='gallery', active: Pose | undefined;
  let inFrame=true, time=ENTRANCE, lift=0, hovering=false, onScreen=true;
  let firstFrame=true;
  let held:Pose|undefined;
  let disposed=false, token=0, last=0, start=-1, entering=false;
  let lit: Slot | undefined, target: Slot | undefined, amount=0;
  let grab: { id:number; x:number; y:number; start: View; dragged:boolean; skip:boolean; preview?:boolean } | undefined;
  let previewTimer:number|undefined;
  let running=false;
  let printing:string|undefined,skipOnPrint=false;
  let carrying=false;
  let scribe:ReturnType<typeof copying>|undefined;
  // A blank book left on the desk until its reader has walked away.
  let blank:ReturnType<typeof copying>|undefined;
  let pairTime:number|undefined, written=0, wet=0;
  let inventory:Shelves|undefined,queued:Shelves|undefined;
  const clearHover=()=>{
    window.clearTimeout(previewTimer);
    previewTimer=undefined;
    target=undefined;
    hovering=false;
    canvas.style.cursor='grab';
    events.hover();
  };

  function resize() {
    width=Math.max(1,canvas.clientWidth);
    height=Math.max(1,canvas.clientHeight);
    // Observers report an initial size and visibility even when the
    // first exposure already used those exact bounds.
    if(!world.resize(width,height,devicePixelRatio || 1))return;
    held=undefined;
    tabs.invalidate();
    fixed.fov=camera.fov;
    fixed.aspect=camera.aspect;
    fixed.updateProjectionMatrix();
    setView(fixed,ARRIVAL);
    wake();
  }

  function draw(reframe:boolean) {
    if(stage.view?.enabled)stage.clearViewOffset();
    // A gesture only moves the reading camera. Reuse the existing
    // exposure and blur buffers, along with the pose and skinned sleeves.
    // Resizes, inventory changes and new shots still draw the whole room.
    if(reframe){
      framePaper();
      world.foreground();
      return;
    }
    // The canvas can present the open boards a frame before React enables
    // their controls, and keep them on screen after a click disables them.
    // Paint the type for the binding we actually draw in both directions.
    viewport.toggleAttribute('data-page-open',active?.fraction===1);
    const eye=scribe&&pairTime!==undefined?overDesk(view,camera.aspect,pairTime):view;
    setView(camera,eye);
    let focus=0;
    green.group.visible=false;
    tabs.mesh.visible=false;
    if(scribe&&pairTime!==undefined){
      storm.show(fixed,time);
      scribe.show(pairTime,written,time,wet);
    }else if (active && (active.ref.kind==='book'||active.fraction>CATALOGUE_LIFT)) {
      const {ref,fraction,returning}=active;
      const catalogue=ref.kind==='catalogue';
      const book=catalogue?red:green;
      if(catalogue){
        if(red.group.parent!==actors)actors.add(red.group);
      }else{
        if(red.group.parent!==scene)scene.add(red.group);
        red.open(0);
        storm.show(fixed,time);
      }
      const source=ref.kind==='catalogue'?storm.show(fixed,time,lift,fraction)
        : atShelf(camera,ref.slot,volumes.at(ref.slot));
      // On departure the cover is returning to the well while the
      // reader is already moving. Project its fixed pose into this view.
      if(catalogue&&view!==ARRIVAL)source.premultiply(fixed.matrixWorld).premultiply(camera.matrixWorldInverse);
      const taking={camera,stage,source,book,hands:pair,layout:readingLayout(width,height,catalogue),
        width,height,catalogue,returning,carry:active.carry};
      focus=present(taking,fraction);
      book.paint.uniforms.tabCount.value=0;
      // A saved tree is already being drawn during the walk. Give the
      // shelf a frame to settle before transferring ink, ahead of the grip.
      const ordinaryAt=.27;
      const printAt=ref.kind==='catalogue' ? .154 : ref.id ? .009 : ordinaryAt;
      if(inView===ref&&fraction>printAt&&fraction<1&&!media.matches){
        const early=!returning&&!catalogue&&fraction<ordinaryAt;
        void ink.take(book,early);
      }
      if(fraction>(catalogue?.403:.57)) {
        const {spread,inkWeight}=book.paint.uniforms;
        const live=spread.value?interval(fraction,.931,.992):interval(fraction,.757,.865);
        inkWeight.value=spread.value?1-live:0;
        // The turning sheet already carries the ink. A second perspective
        // layer for the hidden controls stalls WebKit as the cover opens.
        const showing=fraction>.79;
        const page=running&&(live>0||showing)?paperProjection(taking,fraction):undefined;
        if(showing)tabs.place(book,stage,taking.layout,width,height,fraction,catalogue,page?.projection);
        if(running)ink.project(page?.transform,live,showing);
      }
    } else {
      if(red.group.parent!==scene)scene.add(red.group);
      pair.left.wrist.visible=pair.right.wrist.visible=false;
      red.paint.uniforms.tabCount.value=0;
      red.open(0);
      red.illuminate(1);
      // Leave the catalogue suspended at its original world pose. Leaning
      // over the well carries the eye underneath it.
      storm.show(fixed,time,lift);
      bounds.center.set(.12,0,.012).applyMatrix4(red.group.matrixWorld);
    }
    visible.setFromProjectionMatrix(inverse.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
    inFrame=red.group.visible&&visible.intersectsSphere(bounds);
    framePaper();
    const uniform=world.materials.uniforms;
    uniform.highlight.value.w=0;
    const {palmShadow,tipShadow}=uniform;
    palmShadow.value.w=0;
    if(active?.ref.kind==='book'&&active.fraction<.27&&pair.left.wrist.visible){
      const pads=green.paint.uniforms.fingers.value;
      const palm=pads[11];
      palmShadow.value.set(palm.x,palm.y,palm.z,1-interval(active.fraction,.15,.27));
      tipShadow.value.lerpVectors(pads[3],pads[7],.5);
    }
    uniform.sparkle.value=time;
    if(lit){
      const p=spinePosition(lit);
      uniform.highlight.value.set(p.x,p.y,p.z,amount);
    }
    reflecting=silver.reflect(eye,camera,time,focus>.75,stride,scribe?.cast);
    // Turning in place preserves the sight line from the eye to the
    // floating book. After a step the railing or the sides of the hall
    // can hide the book, so we still need the depth of the room.
    const atEntry=view.x===ARRIVAL.x&&view.y===ARRIVAL.y&&view.z===ARRIVAL.z;
    // The well, shelves and camera stand still for the entire flight.
    // The cover, its halo and the glints remain live above the exposure.
    const still=atEntry&&inFrame&&!media.matches&&!entering
      &&(active?.ref.kind==='catalogue'||!running&&!active)&&!lit&&!grab?.dragged&&!keys.size;
    const slot=active?.ref.kind==='book'&&active.fraction<.36?active.ref.slot:undefined;
    // A new set of ribbons can change the foreground without moving
    // the reading camera. Keep its exposure until the next pose, size
    // or inventory change.
    const rest=!running&&!scribe&&active?.fraction===1?active:undefined;
    if(rest&&held===rest)world.foreground();
    else world.paint(focus,still,slot);
    held=rest;
  }

  function framePaper() {
    const zoom=crop&&active?.fraction===1&&!running?crop:undefined;
    const shadow=green.paint.uniforms.tabView.value;
    if(zoom){
      const {x,y,scale}=zoom;
      stage.setViewOffset(width,height,-x/scale,-y/scale,width/scale,height/scale);
      const ratio=canvas.width/width;
      shadow.set(x*ratio,(height*(1-scale)-y)*ratio,scale);
    }else shadow.set(0,0,1);
    if(!running&&active?.fraction===1)paperTransform(viewport,zoom);
  }
  function paint(reframe=false){
    try { draw(reframe);return true; }
    catch (error) { console.error(error); events.lost();return false; }
  }

  // Keep only the bare binding for the return from Replay. The browser
  // discards a WebGL canvas after presentation, so compose it once more
  // from the existing exposure before handing back the graphics resources.
  function binding(){
    if(disposed||firstFrame||running||active?.fraction!==1||crop)return;
    const sheet=document.createElement('canvas');
    sheet.width=canvas.width;
    sheet.height=canvas.height;
    const pen=sheet.getContext('2d',{alpha:false});
    if(!pen||!paint(true))return;
    pen.drawImage(canvas,0,0);
    return {sheet,width,height};
  }

  function wake() {
    // Resize and shader preparation can finish ahead of IndexedDB.
    // The first listing (including a real empty one) starts the clock.
    if (inventory && !token && !disposed && onScreen) token=requestAnimationFrame(tick);
  }
  function finish() {
    if(!running)return;
    printing=undefined;
    skipOnPrint=false;
    ink.release();
    running=false;
    start=-1;
    if(scribe&&active?.ref.kind==='book'){
      inView=undefined;
      const desk=scribe;
      events.state({mode:'copy',copying:{book:desk.book,reprint(page){
        if(scribe!==desk||running)return;
        desk.reprint(page);
        wake();
      }}});
      return;
    }
    inView=active?.ref;
    // Skip and reduced motion can reveal the landing controls before
    // the next draw. Their hit rays must already use the arrival view.
    if(!active)setView(camera,view);
    events.state(active ? {mode:'reading',volume:active.ref} : {mode:place,above:place==='well'&&view.y>EYE});
  }
  function advance(now: number, skip: boolean) {
    while (frames.length) {
      const shot=frames[0];
      if(start<0) start=now;
      const t=skip || shot.seconds===0?1:clamp((now-start)/(1000*shot.seconds));
      shot.draw(t);
      if(t<1) break;
      frames.shift();
      start+=shot.seconds*1000;
      shot.end?.();
    }
    if(!frames.length) {
      if(running&&!skip&&active?.ref.kind==='book'&&active.ref.id&&active.fraction===1&&!active.returning)openedTree=true;
      finish();
    }
  }
  function settle() {
    if(entering) { time=ENTRANCE; entering=false;start=-1; }
    const skipped=running;
    advance(performance.now(),true);
    if(skipped)storm.follow(view.z,0,true);
    wake();
  }
  // Keep the last complete frame while the press finishes. Drawing the
  // rest of a skipped walk can starve the printer on a software GPU.
  function skipJourney() {
    if(printing)skipOnPrint=true;
    else settle();
  }
  function printed(id:string) {
    if(id!==printing)return;
    printing=undefined;
    if(skipOnPrint)settle();
  }
  function cross(side:number){
    if(!inventory)return;
    // React will supply the new neighbours after this draw. The gallery
    // ahead and the one behind us must already agree in this very frame.
    const {ids,next=ids,previous=ids,below}=inventory;
    setBooks(side<0?{ids:next,below,previous:ids}:{ids:previous,below,next:ids});
    events.cross(side);
  }
  function crossIfNeeded() {
    if(Math.abs(view.z)<ROOM/2+.92)return;
    const side=Math.sign(view.z);
    view={...view,z:view.z-side*ROOM};
    cross(side);
  }
  function tick(now: number) {
    token=0;
    if(disposed||skipOnPrint)return;
    const elapsed=Math.max(0,(now-last)/1000);
    const dt=clamp(elapsed,.001,.047);
    last=now;
    if(entering) {
      if(start<0)start=now;
      time=(now-start)/1000;
      if(time>=ENTRANCE || media.matches) { entering=false; time=ENTRANCE;start=-1; }
    }
    if(frames.length) advance(now,media.matches);
    if(!entering&&(!active||running||scribe)&&!media.matches) {
      time+=dt;
      // Keep the exact hover pose until the flight has left its origin.
      if(active?.ref.kind==='catalogue'){
        if(active.fraction>=.8)lift=0;
      }else if(!grab||grab.dragged) lift+=(Number(hovering)-lift)*(1-Math.exp(-dt*7.9));
    }
    let travel=0;
    if(keys.size&&!active&&!running) {
      const axis=(a:string,b:string)=>Number(keys.has(a))-Number(keys.has(b));
      const forward=axis('w','s'), right=axis('d','a');
      const speed=dt*1.72/Math.max(1,Math.hypot(forward,right));
      view=face(view,axis('arrowleft','arrowright')*dt*1.75,axis('arrowup','arrowdown')*dt*1.29);
      const previous=view;
      view=step(view,forward*speed,right*speed);
      travel=Math.hypot(view.x-previous.x,view.z-previous.z)*Math.sign(forward||right);
      crossIfNeeded();
      if(forward||right){
        view.y=mix(view.y,EYE,Math.min(1,dt*5));
        if(place!=='gallery'){ place='gallery'; events.state({mode:place}); }
      }
    }
    if(!running&&!active&&!media.matches){
      walking=clamp(walking+dt*(travel?4.8:-4.8));
      footfall+=travel*Math.PI/.742;
      stride=walking?{heading:view.yaw,phase:footfall,weight:smooth(walking)}:undefined;
    }
    // Catch the gold in the light. Every book stays seated until touched.
    if(!lit)lit=target;
    const end=lit&&target&&slotKey(lit)===slotKey(target)?1:0;
    if(lit){
      amount=media.matches?end:amount+clamp(end-amount,-dt*9,dt*6.3);
      if (Math.abs(end-amount)<.0001)amount=end;
      if(!amount)lit=undefined;
    }
    const flying=storm.follow(view.z,elapsed,media.matches);
    if(!paint())return;
    if(firstFrame){firstFrame=false;events.painted();}
    const animate=!media.matches&&(scribe||(!active&&(inFrame||reflecting)));
    if(animate||entering||flying||running||keys.size||walking||amount!==end||(!lit&&target))wake();
  }

  function startShots(shots: Shot[], destination: Place='gallery',order?:string) {
    crop=undefined;
    settle();
    // Closing should carry the reader's current page, search and notes.
    if(inView&&active?.fraction===1&&!media.matches)void ink.take(inView.kind==='catalogue'?red:green);
    clearHover();
    grab=undefined;
    lit=undefined;amount=0;
    keys.clear();
    stride=undefined;
    walking=0;
    running=true;
    printing=order;
    place=destination;
    events.state({mode:'moving',volume:inView,printing});
    frames.push(...shots);
    if(media.matches)settle();
    else wake();
  }
  function journey(trip: Journey): Shot {
    return {seconds:trip.seconds,draw(t){
      view=trip.sample(t);
      stride=t<1?trip.stride?.(t):undefined;
    }};
  }
  function setPages(ref?:VolumeRef) {
    if(ref===inView)return;
    ink.release();
    inView=ref;
    events.state({mode:'moving',volume:ref,printing});
  }
  function hold(ref: VolumeRef, back=false, seconds=ref.kind==='book'?PICKUP:CATALOGUE_TIME, transfer?:'depart'|'shelve'|'fetch'): Shot {
    const known=!back&&!transfer&&familiar(ref);
    const put=back&&ref.kind==='book'&&transfer!=='depart'?shelving(seconds,transfer==='shelve'?HANDOVER:1):undefined;
    return {seconds:known?FAMILIAR_PICKUP:put?.seconds??seconds,opensCatalogue:!back&&ref.kind==='catalogue',draw(t){
      let fraction:number;
      if(ref.kind==='catalogue')fraction=back?1-t:t;
      else if(put)fraction=put.at(t);
      else if(transfer==='depart')fraction=mix(1,HANDOVER,t+.41*t*t*(1-t));
      else if(transfer==='fetch')fraction=fetchAt(t);
      else fraction=readingAt(t);
      if(ref.kind==='book'){
        view=shelfView(ref.slot,fraction,back);
        const detail=bindingDetail(fraction,back);
        const {bindingWeight}=green.paint.uniforms;
        if(active?.ref!==ref||(bindingWeight.value===1)!==(detail===1)){
          volumes.reserve(detail===1?[ref.slot]:[]);
        }
        bindingWeight.value=detail;
        if(active?.ref!==ref) {
          green.paint.uniforms.edition.value.copy(volumes.appearance(ref.slot));
          green.paint.uniforms.lightChart.value.copy(volumes.lightAt(ref.slot));
        }
      }
      const opening=!back&&!transfer&&(inView===ref||fraction>.04);
      setPages(opening||fraction>(ref.kind==='catalogue'?.407:.58)?ref:undefined);
      active={ref,fraction,returning:back&&ref.kind==='book',carry:transfer?{lowered:0}:undefined};
    },end(){
      if(!back||transfer==='depart')return;
      active=undefined;
      volumes.reserve([]);
      if(transfer==='shelve')releaseInventory();
    }};
  }
  // Keep the slot empty until the book physically leaves its gallery.
  // Storage notifications may arrive while the last leaf is still closing.
  function releaseInventory(){
    carrying=false;
    if(queued)setBooks(queued);
    queued=undefined;
  }
  function inHand(ref:Bound,carry:Carry) {
    active={ref,fraction:HANDOVER,returning:true,carry};
  }
  function carryThroughHall(ref:Bound,trip:Journey,returning:boolean):Shot {
    return {seconds:trip.seconds,draw(t){
      view=trip.sample(t);
      stride=t<1?trip.stride?.(t):undefined;
      inHand(ref,{
        lowered:returning?1-interval(t,.78,1):interval(t,0,.22),
        distance:trip.distance?.(t),
        walking:interval(t,.06,.24)*(1-interval(t,.74,.95)),
      });
    }};
  }
  function leaveCatalogue(red:VolumeRef,slot:Slot,arrive?:()=>void):Shot {
    const closing=hold(red,true,CATALOGUE_RETURN);
    const trip=fromCatalogue(shelfView(slot));
    // A search can lead to a book on another floor. Change the shelves
    // behind the spread, then ease into their light as the cover closes.
    const light=world.materials.uniforms.redRoom;
    const from=light.value;
    let closed=false;
    return {seconds:trip.seconds,draw(t){
      view=trip.sample(t);
      if(closed)return;
      const cover=clamp(t*trip.seconds/closing.seconds);
      light.value=mix(from,inventory?.below?LOWER_LIGHT:0,smooth(cover));
      closing.draw(cover);
      if(cover===1){
        closed=true;
        closing.end?.();
        arrive?.();
      }
    }};
  }
  function makeCopy(plates:Plates,fetch?:Shelving){
    if(running||scribe||!active)return false;
    const {id}=plates.book;
    let ref:Bound;
    const shots:Shot[]=[];
    if(fetch){
      if(active.ref.kind!=='catalogue')return false;
      // A choice in the closet needs just the closed book. Go straight
      // from the shelf to the passage, without opening it to put it down.
      ref={kind:'book',slot:fetch.slot,id};
      shots.push(leaveCatalogue(active.ref,ref.slot),hold(ref,false,FETCH_TIME,'fetch'));
      setBooks({ids:fetch.ids});
      fetch.arrive();
    }else{
      if(active.ref.kind!=='book'||active.ref.id!==id)return false;
      ref=active.ref;
      shots.push(hold(ref,true,1.01,'depart'));
    }
    const from=shelfView(ref.slot,HANDOVER,true);
    const to=recess(from.z>0?1:-1,true);
    silver.primeReflection();
    scribe=copying(world,green,pair,plates,from.z>0?1:-1);
    carrying=true;
    written=wet=0;
    startShots([...shots,carryThroughHall(ref,walk(from,to),false),{
      seconds:LIFT_PAIR+WRITE_COPY,draw(t){
        const now=t*(LIFT_PAIR+WRITE_COPY);
        pairTime=Math.min(now,LIFT_PAIR);
        written=wet=WRITTEN*clamp((now-LIFT_PAIR+.1)/(WRITE_COPY+.1));
      },
    }],'copy');
    return true;
  }
  function clearDesk(){
    blank?.dispose();
    blank=undefined;
  }
  function returnOriginal(ref:Bound){
    const to=shelfView(ref.slot,HANDOVER,true);
    // Nothing was kept, so the ink leaves the page as the pen goes back.
    startShots([{seconds:LIFT_PAIR*.79,draw(t){
      pairTime=(1-interval(t,.05,1.07)/interval(1,.05,1.07))*LIFT_PAIR;
      wet=WRITTEN*(1-interval(t,0,.19));
    },end(){
      pairTime=undefined;
      scribe?.leave();
      blank=scribe;
      scribe=undefined;
    }},carryThroughHall(ref,walk(view,to),true),hold(ref,true,.87,'shelve'),{seconds:0,draw(){},end:clearDesk}]);
  }
  function deliver(target?:Shelving) {
    settle();
    const ref=active?.ref;
    if(!ref||ref.kind!=='book'||!ref.id) return false;
    const from=shelfView(ref.slot,HANDOVER,true);
    const shots=[hold(ref,true,1.01,'depart')];
    carrying=true;
    if(target){
      const next={...ref,slot:target.slot};
      const to=shelfView(next.slot,HANDOVER,true);
      const side=from.z>to.z?1:-1;
      const route=delivery(from,to,side);
      const receiving=world.adjacent(side);
      receiving.fill(slotsFor(target.ids),target.ids);
      receiving.reserve([next.slot]);
      let crossed=false;
      const traverse:Shot={seconds:route.seconds,draw(t){
        const p=route.sample(t);
        if(!crossed&&p.z*side>=ROOM/2){
          crossed=true;
          // The two halls are identical. Change the shelves here, out of
          // sight of both rooms, keeping the same binding in the hand.
          queued=undefined;
          carrying=false;
          setBooks({ids:target.ids});
          volumes.reserve([next.slot]);
          target.arrive();
        }
        view=crossed?{...p,z:p.z-side*ROOM}:p;
        inHand(crossed?next:ref,{
          lowered:interval(t,0,.19)*(1-interval(t,.81,1)),
          distance:route.distance?.(t),
          walking:interval(t,.09,.25)*(1-interval(t,.75,.91)),
        });
      }};
      shots.push(traverse,hold(next,true,.87,'shelve'));
      startShots(shots);
    } else {
      const rail=atRail(from),approach=walk(from,rail);
      beforeWell=rail;
      const rest=well(rail);
      const look=lean(rail,castView(rest));
      shots.push({seconds:Math.max(.67,approach.seconds),draw(t){
        view=approach.sample(t);
        inHand(ref,{lowered:interval(t,0,.88)});
      }},{seconds:look.seconds,draw(t){
        view=look.sample(t);
        inHand(ref,{lowered:1});
      }},{seconds:CAST_TIME,draw(t){
        const cast=CAST_TIME*t;
        view=castView(rest,cast);
        inHand(ref,{lowered:1,cast});
      },end(){
        active=undefined;
        volumes.reserve([]);
        releaseInventory();
      }});
      startShots(shots,'well');
    }
    return true;
  }

  function closeShots(quick=false): Shot[] {
    if(!active)return [];
    const {ref}=active;
    if (ref.kind==='book')return [hold(ref,true,quick?1.27:PUT_BACK)];
    return [hold(ref,true,quick?CATALOGUE_RETURN:1.42)];
  }
  function read(ref: VolumeRef, change?: ()=>void) {
    settle();
    const previous=active?.ref;
    const printTree=()=>{
      if(ref.kind==='book'&&ref.id)setPages(ref);
    };
    if(previous?.kind==='catalogue'&&ref.kind==='book'){
      const departure=leaveCatalogue(previous,ref.slot,printTree);
      change?.();
      startShots([departure,hold(ref)],'gallery',ref.id);
      return;
    }
    const route=closeShots(true);
    let from=previous?.kind==='book'?shelfView(previous.slot):view;
    if (place==='well') { route.push(journey(lean(view,beforeWell)));from=beforeWell; }
    if (change||ref.kind==='book'&&ref.id)route.push({seconds:0,draw(){
      change?.();
      printTree();
    }});
    const pickup=hold(ref);
    if(ref.kind==='book') {
      const to=shelfView(ref.slot);
      const approach=walk(from,to);
      // Reach along the row while leaning towards the next spine.
      // Finish the lean before the fingers touch the headcap.
      if(familiar(ref)&&Math.hypot(from.x-to.x,from.z-to.z)<2.1*WIDTH&&
          Math.abs(from.y-to.y)<.04&&Math.abs(from.yaw-to.yaw)<.18&&Math.abs(from.pitch-to.pitch)<.18){
        route.push({...pickup,draw(t){
          pickup.draw(t);
          if(t<.174)view=approach.sample(t/.174);
        }});
        startShots(route,'gallery',ref.id);
        return;
      }
      route.push(journey(approach));
    } else if(from!==ARRIVAL) route.push(journey(walk(from,ARRIVAL)));
    route.push(pickup);
    startShots(route,'gallery',ref.kind==='book'?ref.id:undefined);
  }
  function close() {
    settle();
    if(scribe&&active?.ref.kind==='book')returnOriginal(active.ref);
    else if(active) startShots(closeShots());
    else if(place==='well')startShots([journey(lean(view,beforeWell))]);
    else startShots([journey(walk(view,ARRIVAL))]);
  }
  function go(goal: Destination) {
    settle();
    if(goal.kind==='catalogue') {read(goal);return;}
    const shots=closeShots(true);
    const previous=active?.ref;
    let from=previous?.kind==='book'?shelfView(previous.slot):view;
    if(place==='well') {
      if(goal.kind==='well'){
        if(!!goal.above===(view.y>EYE)){close();return;}
        startShots([journey(lean(view,well(beforeWell,goal.above)))],'well');
        return;
      }
      shots.push(journey(lean(view,beforeWell)));
      from=beforeWell;
    }
    if(goal.kind==='well') {
      beforeWell=Math.abs(from.z)>2.36 ? { ...ARRIVAL,x:0,z:Math.sign(from.z)*2.11,yaw:from.z>0?0:Math.PI } : from;
      if(from!==beforeWell)shots.push(journey(walk(from,beforeWell)));
      shots.push(journey(lean(beforeWell,well(beforeWell,goal.above))));
      startShots(shots,'well');
      return;
    }
    if(goal.kind==='book')shots.push(journey(walk(from,shelf(goal.slot.wall,slotX(goal.slot.column)))));
    else if(goal.kind==='case')shots.push(journey(walk(from,shelf(goal.wall,goal.along))));
    else if(goal.kind==='floor')shots.push(journey(walk(from,{...goal.point,y:EYE})));
    else if(goal.kind==='passage') {
      const {side}=goal;
      silver.primeReflection();
      const trip=throughGallery(from,side);
      let crossed=false;
      shots.push({seconds:trip.seconds,draw(t){
        const p=trip.sample(t);
        stride=t<1?trip.stride?.(t):undefined;
        // Re-centre beside the stair, before the next shaft opens out.
        // Both planted feet and the reflected body share the translation.
        if(!crossed&&p.z*side>=ROOM/2){crossed=true;cross(side);}
        view=t===1?ARRIVAL:crossed?{...p,z:p.z-side*ROOM}:p;
        if(crossed&&stride?.feet){
          const [l,r]=stride.feet;
          stride.feet=[{...l,z:l.z-side*ROOM},{...r,z:r.z-side*ROOM}];
        }
      }});
    } else if('side' in goal){
      const {side,kind}=goal;
      silver.primeReflection();
      const to=kind==='mirror'?glass(side):kind==='stair'?landing(side):recess(side,true);
      shots.push(journey(walk(from,to)));
      startShots(shots,kind);
      return;
    }
    startShots(shots);
  }
  function stairs(direction: number, change: ()=>void) {
    settle();
    silver.primeReflection();
    const side=view.z>=0?1:-1, at=landing(side);
    const shots=closeShots(true);
    const previous=active?.ref;
    const from=previous?.kind==='book'?shelfView(previous.slot):view;
    if(from.x!==at.x||from.z!==at.z||from.yaw!==at.yaw||from.pitch!==at.pitch)shots.push(journey(walk(from,at)));
    const trip=spiral(side,direction,'passage');
    // Both sides of the passage lead into identical galleries. Continue
    // in the direction of the treads, changing floors while the reader
    // looks along the shaft, before the new shelves come into sight.
    const arrive=(p:View)=>({...p,y:p.y-direction*LEVEL,z:p.z+(direction-side)*ROOM/2});
    let crossed=false;
    const light=world.materials.uniforms.redRoom;
    const was=light.value;
    startShots([...shots,{seconds:trip.seconds,draw(t){
      if(!crossed&&t>=.5){crossed=true;change();}
      const p=trip.sample(t);
      view=crossed?arrive(p):p;
      light.value=mix(was,direction<0?LOWER_LIGHT:0,interval(t,.26,.74));
    }},journey(walk(arrive(trip.sample(1)),ARRIVAL))]);
  }
  function setBooks(shelves:Shelves) {
    if(carrying){queued=shelves;return;}
    inventory=shelves;
    const {ids,next=ids,previous=ids,below}=shelves;
    held=undefined;
    world.invalidate();
    const slots=slotsFor(ids);
    saved.clear();
    for(const s of slots)saved.add(slotKey(s));
    volumes.fill(slots,ids);
    world.adjacent(-1).fill(slotsFor(next),next);
    world.adjacent(1).fill(slotsFor(previous),previous);
    if(active?.ref.kind==='book'&&green.paint.uniforms.bindingWeight.value===1)volumes.reserve([active.ref.slot]);
    world.materials.uniforms.redRoom.value=below?LOWER_LIGHT:0;
    wake();
  }
  function introduction() {
    settle();
    active=undefined;
    volumes.reserve([]);
    view=ARRIVAL;place='gallery';
    events.state({mode:place});
    entering=!media.matches;
    time=entering?0:ENTRANCE;
    start=-1;
    wake();
  }

  function pick(e: PointerEvent) {
    const box=canvas.getBoundingClientRect();
    const u=(e.clientX-box.left)/box.width, v=(e.clientY-box.top)/box.height;
    ray.origin.copy(camera.position);
    ray.direction.set(u*2-1,1-v*2,.5).unproject(camera).sub(ray.origin).normalize();
    if(inFrame||entering) {
      if(entering&&Math.abs(u-.5)<.146&&Math.abs(v-.5)<.21)return {kind:'catalogue'} as const;
      inverse.copy(red.group.matrixWorld).invert();
      if(ray.clone().applyMatrix4(inverse).intersectBox(cover,point))return {kind:'catalogue'} as const;
    }
    return destination(view,ray.direction);
  }

  function hover(e: PointerEvent) {
    if(running||active||grab||e.pointerType==='touch')return;
    const hit=pick(e);
    canvas.style.cursor=hit?'pointer':'grab';
    hovering=hit?.kind==='catalogue';
    target=hit?.kind==='book'&&(hit.distance<1.82||saved.has(slotKey(hit.slot)))?hit.slot:undefined;
    events.hover(hit,e.clientX,e.clientY);
    wake();
  }

  function preview(e:PointerEvent) {
    const hit=pick(e);
    target=hit?.kind==='book'&&saved.has(slotKey(hit.slot))?hit.slot:undefined;
    events.hover(target?hit:undefined,e.clientX,e.clientY,true);
    wake();
  }
  function cancelGrab(){
    grab=undefined;
    clearHover();
    wake();
  }
  function down(e: PointerEvent) {
    if(!e.isPrimary||e.button!==0||active&&!running)return;
    canvas.focus({preventScroll:true});
    canvas.setPointerCapture(e.pointerId);
    grab={id:e.pointerId,x:e.clientX,y:e.clientY,start:view,dragged:false,skip:running};
    clearHover();
    if(e.pointerType==='touch'&&!running&&!entering){
      const hit=pick(e);
      if(hit?.kind==='book'&&saved.has(slotKey(hit.slot))){
        // Catch the gilt on contact. Only the title waits for a hold.
        target=hit.slot;
        previewTimer=window.setTimeout(()=>{
          previewTimer=undefined;
          if(!grab||grab.id!==e.pointerId||grab.dragged||running||active)return;
          grab.preview=true;
          preview(e);
        },360);
      }
    }
    wake();
  }
  function move(e:PointerEvent) {
    if(!grab) {hover(e);return;}
    if(grab.skip||grab.id!==e.pointerId)return;
    if(grab.preview){preview(e);return;}
    const dx=e.clientX-grab.x,dy=e.clientY-grab.y;
    if(Math.hypot(dx,dy)<(previewTimer===undefined?5:9)&&!grab.dragged)return;
    if(previewTimer!==undefined)clearHover();
    grab.dragged=true;
    if(entering)settle();
    canvas.style.cursor='grabbing';
    view=pointerLook(grab.start,dx,dy,width,height,camera.fov);
    wake();
  }
  function up(e:PointerEvent) {
    if(grab?.id!==e.pointerId)return;
    if(grab.preview){cancelGrab();return;}
    const {skip,dragged}=grab;
    if(previewTimer!==undefined){clearHover();wake();}
    grab=undefined;
    if(skip)skipJourney();
    else if(!dragged) {
      const hit=pick(e);
      if(hit)events.select(hit);
    }
    canvas.style.cursor='grab';
  }
  function key(e:KeyboardEvent) {
    if(e.altKey||e.ctrlKey||e.metaKey)return;
    if(scribe&&!running)return;
    if(e.key==='Enter'||e.key===' ') {
      e.preventDefault();
      if(!e.repeat) {if(running)skipJourney();else events.select({kind:'catalogue'});}
      return;
    }
    const k=e.key.toLowerCase();
    if(!['arrowleft','arrowright','arrowup','arrowdown','a','s','d','w'].includes(k))return;
    e.preventDefault();
    if(active||running)return;
    if(place==='well'&&k.length===1){close();return;}
    if(entering)settle();
    keys.add(k);
    clearHover();
    wake();
  }
  const options={signal};
  media.addEventListener('change',()=>{
    if(media.matches){walking=0;stride=undefined;lift=0;settle();}
    wake();
  },options);
  canvas.addEventListener('pointerdown',down,options);
  canvas.addEventListener('pointermove',move,options);
  canvas.addEventListener('pointerup',up,options);
  canvas.addEventListener('pointercancel',cancelGrab,options);
  canvas.addEventListener('lostpointercapture',e=>{if(e.pointerId===grab?.id)cancelGrab();},options);
  canvas.addEventListener('contextmenu',e=>{if(previewTimer!==undefined||grab?.preview)e.preventDefault();},options);
  canvas.addEventListener('pointerleave',()=>{clearHover();wake();},options);
  canvas.addEventListener('keydown',key,options);
  canvas.addEventListener('keyup',e=>keys.delete(e.key.toLowerCase()),options);
  canvas.addEventListener('blur',()=>{keys.clear();if(grab)cancelGrab();},options);
  canvas.addEventListener('webglcontextlost',events.lost,options);
  const observer=new ResizeObserver(resize);
  const visibility = new IntersectionObserver(entries=>{
    if(onScreen===entries[0].isIntersecting)return;
    onScreen=entries[0].isIntersecting;
    if(onScreen)wake();
  });
  visibility.observe(canvas);
  observer.observe(canvas);
  resize();
  signal.addEventListener('abort',()=>{
    disposed=true;
    window.clearTimeout(previewTimer);
    cancelAnimationFrame(token);
    observer.disconnect();
    visibility.disconnect();
    viewport.removeAttribute('data-page-open');
    scribe?.dispose();
    clearDesk();
    release();
  },{once:true});
  return { read,close,go,stairs,setBooks,introduction,settle,skipJourney,printed,deliver,makeCopy,inspect,binding,
    openingCatalogue:()=>frames.at(-1)?.opensCatalogue===true,
    labels(){tabs.invalidate();wake();} };
}
export type Director=NonNullable<Awaited<ReturnType<typeof enterLibrary>>>;
