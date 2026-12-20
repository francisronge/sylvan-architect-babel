import { Euler, Matrix4, PerspectiveCamera, Quaternion, Vector3 } from 'three';
import { CRIMSON_FORMAT, DEPTH, HEIGHT, SIDE, CASE, clamp, interval, mix, slotX, slotY, softMax, spinePosition, wallPoint, type Slot } from './architecture.ts';
import { carryPose, release, tumble, type Carry } from './carry.ts';
import { CANT, type Volume } from './volume.ts';
import { claspSpine, coverGrip, keepPlace, turnLeaves, REACH, HOOK, CARRY, CRADLE, RELAXED, UNCLASP, OFFER, TURN, READ } from './grasps.ts';
import type { Grasp, Hand, Hands } from './hand.ts';

import { REST_DISTANCE, type ReadingLayout } from './layout.ts';
export { readingLayout } from './layout.ts';
const APPROACH=.148, GRIP_TIME=.085;
const HANDLING=2.52, FETCH=1.38, COVER_TIME=.225;
const FLIP=.86, RECOVER=1.64, LAND=.64, EASE=.047;
const UNROLL=.076, CATCH=.089;
const STROKE=2*EASE+LAND*FLIP+(1-LAND)*RECOVER;
const PAGE_TIME=UNROLL+STROKE+CATCH;
export const PICKUP=APPROACH+GRIP_TIME+HANDLING+COVER_TIME+PAGE_TIME;
export const DIRECT_PICKUP=1.97;
export const CATALOGUE_TIME=1.86;
export const PUT_BACK=1.86;
export const HANDOVER=.434;
export const CATALOGUE_LIFT=.012;
const RELEASE=.06;

// Give the reach and the change of grip time to read, without slowing
// the turn, the handover or the opening of the covers.
export const pickupAt=(t:number)=>t*(.48+t*(.62-.10*t));
const reachTime=(seconds:number)=>
  seconds-APPROACH*interval(seconds,0,.56)-GRIP_TIME*interval(seconds,.783,1.26);
export const FETCH_TIME=APPROACH+GRIP_TIME+FETCH;
const fractionFetched=FETCH/HANDLING;
export const fetchAt=(t:number)=>HANDOVER*pickupAt(reachTime(t*FETCH_TIME)/HANDLING)/pickupAt(fractionFetched);

// Once the reader knows the place, part the boards at the saved leaf.
// Keep the reach unhurried, then carry the volume straight into the
// opening arc and slow down as the thumbs take the weight of the pages.
export function directPickupAt(t:number){
  const draw=t-.043*interval(t,0,.23)*(1-interval(t,.31,.604));
  return pickupAt(draw+.33*draw*draw*(1-draw));
}

// The two grips come to rest on the open boards before the page turn.
// Shelving retraces the covers directly, without turning the page back.
export const LAID_OPEN=.874;
const openTime=(()=>{
  let t=.91;
  for(let i=0;i<4;i++)t-=(pickupAt(t)-LAID_OPEN)/(.48+1.24*t-.30*t*t);
  return t*HANDLING+COVER_TIME;
})();
// Let the thumb roll into the cut and out of its grip at rest. Keep
// the speed of the turn itself, then give the free hand time to return
// across both pages as the left thumb takes their weight.
function pageAt(time:number){
  // Allow the forearm to turn clear of the board, then take a little
  // longer to roll the index back around the edge. Between the two
  // grips the leaf still crosses the gutter at its original speed.
  const lift=UNROLL*interval(time,0,.25);
  const catchEdge=CATCH*interval(time,PAGE_TIME-.39,PAGE_TIME-.074);
  const t=clamp(time-lift-catchEdge,0,STROKE);
  if(t<2*EASE)return t*t/(4*EASE*FLIP);
  if(STROKE-t<2*EASE)return 1-(STROKE-t)**2/(4*EASE*RECOVER);
  const moving=t-EASE;
  const back=softMax(0,moving-LAND*FLIP,.111);
  return (moving-back)/FLIP+back/RECOVER;
}

export function readingAt(t:number) {
  const elapsed=reachTime(t*PICKUP);
  const leaf=pageAt(elapsed-openTime);
  // Once the left thumb holds the page, the reader can bring the book
  // closer while the right hand returns. Run that approach on its own
  // clock so slowing the fingertips to catch the edge never brakes it.
  const cover=COVER_TIME*interval(elapsed,openTime-.635,openTime);
  const fraction=elapsed<openTime?pickupAt((elapsed-cover)/HANDLING):
    mix(LAID_OPEN,1,interval(t*PICKUP,PICKUP-.59,PICKUP));
  return {fraction,leaf};
}

// Keep enough time for the cover and the push even on a quick
// change of books. A transfer starts with a closed volume. The last
// part is the empty hand withdrawing after the book is at rest.
export function shelving(seconds:number,from:number) {
  const pace=seconds/from;
  const tail=.468,press=.084,fold=from===1?.162:0;
  const pivot=Math.max(.062,.166-.05*pace);
  const duration=pace*(from-RELEASE)+tail+press+fold+pivot;
  return {seconds:duration,at(t:number){
    if(t===0)return from;
    const left=duration*(1-t);
    if(left<=tail)return RELEASE*left/tail;
    let at=left-tail+RELEASE*pace;
    // Spend the last part of the push easing into the shelf, so the
    // forearm is already slowing when the fingers let go.
    const glide=clamp((left-tail)/(.176*pace+press));
    at-=press*glide*(2-glide);
    // The palm rotates around the spine before the last push. Let
    // shorter transfers keep the time needed for the fingers to roll.
    at-=pivot*interval(at,.092*pace,.215*pace+pivot);
    at-=fold*interval(at,.617*pace,.914*pace+fold);
    return at/pace;
  }};
}

const rotation=(x: number,y: number,z: number)=>new Quaternion().setFromEuler(new Euler(x,y,z,'YXZ'));
const place=(pose: Grasp,left=false): Grasp=>{
  const position=pose.position.clone(),turn=pose.rotation.clone();
  if(left) { position.x*=-1;turn.y*=-1;turn.z*=-1; }
  return {position,rotation:turn,digits:pose.digits};
};
function blend(a: Grasp,b: Grasp,t: number) {
  return {position:a.position.clone().lerp(b.position,t),rotation:a.rotation.clone().slerp(b.rotation,t),
    digits:a.digits.map((v,i)=>mix(v,b.digits[i],t))};
}
function rotate(hand: Grasp, q: Quaternion) {
  hand.position.applyQuaternion(q);
  hand.rotation.premultiply(q);
  return hand;
}
const quarterTurn=rotation(0,-Math.PI/2,0);
const sideGrip=(pose:Grasp)=>rotate(place(pose,true),quarterTurn);

export function apply(h: Hand,pose: Grasp) {
  h.wrist.position.copy(pose.position);
  h.wrist.quaternion.copy(pose.rotation);
  h.articulate(pose.digits,pose.cup);
}

const CONTACT=.116, PURCHASE=.122, SLIP=.166, CLASP=.286;

// The fine binding takes over during the empty reach. The shelf
// instance must be gone before even the top of the book can move.
export const bindingDetail=(t:number,returning:boolean)=>
  interval(t,.009,returning?RELEASE:CONTACT);

// Looking down at the lowest shelf exposes more floor. Start and end
// the arm swing below the field of view even on a tall screen.
const extraDrop=(pitch:number)=>.09*interval(-pitch,.14,.26);

// The elbow leads the reach. Turn the palm up to the shelf while the
// last two fingers trail the index, then close over the headcap.
function hook(t:number,pitch:number){
  const hand=place(HOOK,true);
  if(t<CONTACT){
    // The elbow decelerates before the fingertips curl over the lip.
    const reach=clamp((t+.032)/.125);
    const rise=(1-reach)**3*(1+3*reach+6*reach**2);
    const extend=1-interval(t,-.016,.101);
    const straight=1-interval(t,.06,CONTACT);
    const turn=1-interval(t,.026,.093);
    hand.position.x-=.162*rise+.018*extend+.047*turn;
    hand.position.y-=(.639+extraDrop(pitch))*rise+.019*straight*(1+straight);
    hand.position.z+=.184*extend+(.052-.235*pitch)*rise+.019*turn;
    hand.rotation.premultiply(rotation(-.24*rise+.066*turn,-.237*turn,-.13*rise+.042*turn));
    // The index and middle fingers stay long until they clear the rim.
    // Let the other two curl in their wake, before the thumb seats.
    const gather=interval(t,.046,.086);
    const trail=interval(t,.051,.092);
    const digits=hand.digits.map((v,i)=>mix(REACH[i],v,i>=27?trail:gather));
    for(let i=0;i<2;i++){
      digits[9+9*i]+=(.074*straight-.265*rise)*gather;
      digits[12+9*i]+=((.471+.066*i)*straight-.48*rise)*gather;
    }
    hand.digits=digits;
  }
  return rotate(hand,quarterTurn);
}

// Once the shelf has taken the load, put the pads on the round of
// the spine for the last push. Let the fingers relax as they leave.
function withdraw(hand:Grasp,t:number,pitch:number){
  const away=1-interval(t,-.014,RELEASE);
  hand.position.x-=.203*(1-(1-away)**2*(1-.46*away));
  hand.position.y-=(.551+extraDrop(pitch)-.088*interval(pitch,0,.46))*away;
  hand.position.z-=.17*away;
  hand.rotation.premultiply(new Quaternion().setFromEuler(new Euler(-.18*away,.124*away,-.372*away,'YZX')));
  const relax=interval(away,.04,.52);
  hand.digits=hand.digits.map((v,i)=>mix(v,RELAXED[i],relax));
  return hand;
}

// Start with a hook on the headcap or a push on the spine. Both
// motions meet at the same pinch, thumb and fingers on opposite boards.
function spine(t:number,returning:boolean,pitch:number,roll:number) {
  if(roll===1)return sideGrip(CARRY);
  if(!returning&&t<=SLIP)return hook(t,pitch);
  const slide=returning?interval(t,.104,.208):interval(t,SLIP,CLASP);
  // On the way back, let the elbow start moving before the thumb
  // releases the board. The three pads still land at the same time.
  const u=returning?slide+(.25+.5*slide)*slide*(1-slide):slide;
  const grip=claspSpine(sideGrip(HOOK),u,returning,roll);
  // On the highest shelf take a lower grip, once both fingertips have
  // cleared the headcap. Slide vertically along the two boards together.
  if(pitch>.22)grip.position.y-=.034*(1-roll)*(returning?u:interval(t,.213,.293));
  if(returning&&t<RELEASE)return withdraw(grip,t,pitch);
  grip.cup=interval(u,.075,1)*(1-roll);
  return grip;
}

export const supportAtEdge=(t:number)=>1-interval(t,.868,.983);

function edgeGrip(settle:number,solo:boolean,approach=0,slide=.068) {
  // A reader slides the pinch down each fore edge to clear the type
  // and the tabs. Only the one-handed copy needs support from below.
  const palm=blend(TURN,solo?CRADLE:READ,settle);
  if(!solo){
    // Keep the supporting hand higher. The other thumb has to clear
    // the last ribbon as it catches the right-hand stack.
    palm.position.y-=slide*settle;
    settle=0;
  }
  const arc=Math.sin(settle*Math.PI);
  // Leave room between the thumb and fingers for the thickness of the
  // paper, first on the way in and again around the lower corner.
  const spread=interval(approach,0,.08);
  palm.digits[0]-=.108*spread+.15*arc;
  palm.digits[2]+=.063*spread+.026*arc;
  // Trace the outside of the lower corner. Keep the finger pads on the
  // underside as the thumb opens, then let the palm take the weight.
  palm.position.z+=.0315-.0076*arc;
  palm.position.x+=.071*arc;
  palm.position.y-=.057*arc;
  return palm;
}

const rightReach=(returning:boolean)=>returning?.31:.303;

export function holdRight(t:number,book:Volume,returning:boolean,solo=false,transfer?:number) {
  const approach=transfer??1-interval(t,rightReach(returning),.561);
  const settle=interval(t,solo?.851:LAID_OPEN,.992);
  const palm=edgeGrip(settle,solo,approach);
  palm.position.add(book.back.position);
  if(transfer===undefined&&!returning){
    // Come around the lower corner before closing on the fore edge.
    const around=interval(approach,.077,.58);
    palm.position.x+=.101*interval(approach,0,.444)+.038*approach+.041*around;
    palm.position.y-=(.36+.197*approach)*approach-.092*around;
  }else{
    // On release or handover, clear the fore edge sideways before
    // lowering the wrist to the hip.
    palm.position.x+=.128*interval(approach,0,.47)+.049*approach;
    palm.position.y-=(.366+.148*approach)*approach;
  }
  palm.position.z+=.129*interval(approach,.27,1)-.016*interval(approach,0,.21);
  palm.rotation.premultiply(rotation(-.36*approach,-.37*approach,.41*approach));
  if(transfer===undefined&&approach>.068){
    const relax=interval(approach,.068,returning?.48:.46);
    // The index searches for the fore edge. The outside fingers stay
    // tucked until they can slip behind it, and fold first on release.
    const gather=interval(approach,.072,returning?.39:.38);
    for(let i=0;i<palm.digits.length;i++){
      const open=i<18?relax:gather;
      palm.digits[i]=mix(palm.digits[i],OFFER[i],open);
    }
    palm.digits[2]+=.067*relax;
    palm.digits[0]-=.044*relax;
    if(returning){
      // Let the board slide off the index. The arm lowers first
      // while the hand keeps its old angle for a moment longer.
      palm.position.x-=.025*relax;
      palm.position.y+=.023*relax;
      palm.rotation.premultiply(rotation(0,0,.14*relax));
      palm.rotation.multiply(rotation(.04*relax,.558*relax,.11*relax));
    }else{
      palm.rotation.multiply(rotation(-.113*relax,.842*relax,-.073*relax));
    }
  }
  return palm;
}

function frontEdge(book:Volume,settle:number,solo:boolean){
  const grip=place(edgeGrip(settle,solo,0,.042),true);
  rotate(grip,rotation(0,2*CANT,0));
  grip.position.add(book.openFront);
  return grip;
}

export function holdLeft(t:number,book:Volume,open:number,returning:boolean,pitch:number,solo=false,roll=1) {
  if(!open)return spine(t,returning,pitch,roll);
  // Wait for the right fingers to close around the back board before
  // sliding the supporting thumb down the paper.
  if(open===1){
    const settle=solo?interval(t,LAID_OPEN,.992):interval(t,.91,.998);
    return frontEdge(book,settle,solo);
  }
  const start=sideGrip(CARRY);
  const palm=blend(start,frontEdge(book,0,solo),open);
  return coverGrip(palm,open);
}

// At the shelf the spine is always flush with the same world plane. The
// grip and the volume then share one moving frame until it has been put back.
export function shelfView(s: Slot, t=0, returning=false) {
  const release=interval(t,returning?.13:.177,returning?.338:.381);
  // Look past the thumb to see the fingers close over the head, then
  // lean back on the same line as the book turns towards the reader.
  const depth=mix(.565,.791,release);
  const height=slotY(s.row);
  // Above eye level, rise onto the toes and look up at the headcap.
  const high=interval(height,1.73,2)*(1-release);
  const eye=clamp(height+mix(.136,.083,release),.56,1.748)+.02*high;
  const lean=returning
    ?.098*interval(t,.075,.204)*(1-interval(t,.244,.399))
    :.132*interval(t,.101,.264)*(1-interval(t,.295,HANDOVER));
  const x=mix(.196,.034,release)+lean;
  const point=wallPoint(s.wall,slotX(s.column)+x,eye,CASE-depth);
  const yaw=Math.atan2(x-mix(.022,.008,release),depth)-s.wall*SIDE;
  const pitch=Math.atan2(height-eye+mix(.058,.047,release)+.047*high,Math.hypot(depth,x));
  return {...point,yaw,pitch};
}

export function atShelf(camera: PerspectiveCamera,s: Slot,binding?:Matrix4) {
  if(binding){
    return new Matrix4().copy(camera.matrixWorldInverse).multiply(binding)
      .multiply(new Matrix4().makeTranslation(0,0,DEPTH/2))
      .multiply(new Matrix4().makeRotationY(Math.PI/2));
  }
  const point=spinePosition(s);
  const m=new Matrix4().makeRotationY(Math.PI/2-s.wall*SIDE);
  m.setPosition(point.x,point.y,point.z);
  return m.premultiply(camera.matrixWorldInverse);
}

export function floating(camera: PerspectiveCamera, seconds=0, lift=0) {
  const height=clamp(.316*camera.aspect/.95,.218,.316);
  const depth=HEIGHT*CRIMSON_FORMAT/(2*height*Math.tan(camera.fov*Math.PI/360));
  const turn=.126*Math.sin(seconds*.93)+.028*Math.sin(seconds*1.51);
  const bob=.0158*Math.sin(seconds*1.49)+.0027*Math.sin(seconds*2.63);
  const q=rotation(-.013+Math.sin(seconds*.94)*.023,turn,.008*Math.sin(seconds*1.35));
  const pose=new Matrix4().makeRotationFromQuaternion(q);
  pose.setPosition(0,bob+.016*lift,.051*lift-depth);
  return pose.multiply(new Matrix4().makeTranslation(-.12,0,-.012));
}

export type Taking = {
  camera: PerspectiveCamera;
  stage: PerspectiveCamera;
  layout: ReadingLayout;
  width: number;
  height: number;
  source: Matrix4;
  book: Volume;
  hands: Hands;
  catalogue: boolean;
  returning?: boolean;
  carry?: Carry;
  leaf?: number;
};

export const coverAngle=(t:number)=>.047*interval(t,.458,.537)+.953*interval(t,.567,LAID_OPEN);

// A single page fills the phone only after the frontispiece has come
// into view. Borrow a little time from the approach for that last pan.
// Both ends meet the same hover and reading poses at the original rate.
const catalogueAt=(t:number,layout:ReadingLayout)=>layout.single?t+1.25*(t*(1-t))**2:t;

const unfold=(t:number)=>.16*interval(t,.23,.622)+.84*interval(t,.438,.879);

// The red book travels about its centre, then yields to the opening
// hinge. Work in projected height so the change in focal length never
// makes it retreat. A phone moves to the right leaf only at the end.
function floatOpen(input:Taking,t:number){
  const {camera,stage,source,layout,width,height,hands,book}=input;
  const {group}=book;
  hands.left.wrist.visible=hands.right.wrist.visible=false;
  const flight=interval(t,CATALOGUE_LIFT,.796);
  const settle=interval(t,layout.single?.708:.635,1);
  const focus=interval(t,.14,.728);
  const opening=unfold(t);
  const start=new Vector3(.12,0,.012).applyMatrix4(source);
  const format=HEIGHT*CRIMSON_FORMAT;
  const apparent=-format/(2*start.z*Math.tan(camera.fov*Math.PI/360));
  const distance=REST_DISTANCE*layout.unit;
  const endFov=360/Math.PI*Math.atan(height/(2*distance));
  stage.fov=mix(camera.fov,endFov,focus);
  stage.aspect=camera.aspect;
  stage.updateProjectionMatrix();
  const scale=mix(mix(apparent,Math.min(.691,.659*camera.aspect),flight),layout.leafHeight/height,settle);
  const depth=format/(2*scale*Math.tan(stage.fov*Math.PI/360));
  const arc=Math.sin(Math.PI*interval(t,CATALOGUE_LIFT,.936));
  const align=interval(t,CATALOGUE_LIFT,.873);
  const aim=rotation(-.126*arc,.174*arc-CANT*opening,.049*arc);
  group.quaternion.setFromRotationMatrix(source).slerp(aim,align);
  const hinge=new Vector3(.12*(1-interval(opening,.224,1)),0,.012*(1-opening)).applyQuaternion(group.quaternion);
  const reframe=settle*format/(height*scale);
  group.position.set(
    mix(start.x,0,flight)+(layout.centre-width/2)*reframe,
    mix(start.y,0,flight)+.014*arc+(height/2-layout.y)*reframe,
    -depth,
  ).sub(hinge);
  group.visible=true;
  book.paint.uniforms.inRoom.value.copy(camera.matrixWorld);
  book.illuminate(1);
  book.open(opening);
  if(opening>0)book.register(layout,width,height);
  group.updateWorldMatrix(true,true);
  return focus;
}

export function present(input: Taking,time: number) {
  const {camera,stage,layout,width,height,source,book,hands,catalogue,carry}=input;
  const {group}=book;
  const t=clamp(time);
  if(catalogue)return floatOpen(input,catalogueAt(t,layout));
  const returning=Boolean(input.returning);
  // On the return start reaching out as the spine turns towards us,
  // while the far corners are still clear of the neighbouring books.
  const lift=interval(t,returning?.20:.284,returning?.324:.372);
  const turn=interval(t,returning?.283:.332,carry?HANDOVER:.501);
  const roll=interval(t,returning?.283:.332,carry?HANDOVER:.458);
  const opening=coverAngle(t);
  const leaf=input.leaf??1;
  const turnPage=clamp((leaf-.04)/.66);
  const read=input.leaf===undefined?interval(t,.784,1):clamp((t-LAID_OPEN)/(1-LAID_OPEN));
  const focus=interval(t,.271,.709)*(1-(carry?.lowered??0));
  const short=layout.single;
  const focalLength=REST_DISTANCE*layout.unit;
  const endFov=360/Math.PI*Math.atan(height/(2*focalLength));
  const framing=mix(camera.fov,endFov,focus);
  stage.fov=framing;
  stage.aspect=camera.aspect;
  stage.updateProjectionMatrix();
  const pos=new Vector3().setFromMatrixPosition(source);
  const q=new Quaternion().setFromRotationMatrix(source).normalize();
  const target=new Vector3((layout.centre-width/2)/layout.unit,(height/2-layout.y)/layout.unit,-REST_DISTANCE);
  const rest=rotation(0,-CANT,0);
  const angle=Math.sin(Math.PI*opening);
  const ready=rotation(-.19+opening*.145,.174*(1-opening)-CANT*opening,.056*(1-opening));
  // A portrait screen needs both edges until the fingers let go.
  const breadth=short?.26+.055*interval(t,.675,LAID_OPEN)*(1-interval(leaf,.72,1)):.18;
  const fit=softMax(HEIGHT*.5/.60,breadth/stage.aspect,.03);
  const spread=softMax(.64,fit/Math.tan(framing*Math.PI/360),.26);
  const centred=new Vector3(-.117*(1-opening),-.023-.011*angle,-spread-.157*angle);
  // Rock the book slightly about its front foot. It stays on the wood
  // until the hand has slid down from the cap and can bear its weight.
  const tip=returning?0:.103*interval(t,PURCHASE,.18)*(1-interval(t,.255,.343));
  const draw=returning?.108*interval(t,RELEASE,.116)+.184*lift
    :.040*interval(t,.152,.198)+.252*interval(t,.249,.372);
  const pull=new Vector3(-draw-HEIGHT/2*Math.sin(tip),
    .009*lift+HEIGHT/2*(Math.cos(tip)-1),0).applyQuaternion(q);
  if(tip)q.multiply(rotation(0,0,tip));
  if(returning) {
    const guide=Math.sin(Math.PI*interval(t,.277,.434));
    pull.y+=.012*guide;
    pull.x-=.019*guide;
  }
  pos.add(pull);
  // Ease the size of the spread as seen by the reader. Equal steps in
  // depth alone accelerate the type just before it stops, especially
  // when the camera crosses to one leaf on a narrow screen.
  const closer=input.leaf===undefined?read:read*centred.z/mix(target.z,centred.z,read);
  pos.lerp(centred,turn).lerp(target,closer);
  // Pivot around the supporting hand as the book turns broadside.
  // Both hands and the cover share this arc once clear of the shelf.
  if(!carry)pos.x-=.04*turn*(1-turn);
  q.slerp(ready,roll).slerp(rest,read);
  group.position.copy(pos);
  group.quaternion.copy(q);
  if(carry)carryPose(group,stage,carry,camera.rotation.x);
  group.visible=true;
  book.paint.uniforms.inRoom.value.copy(camera.matrixWorld);
  const light=interval(t,returning?.072:PURCHASE,.474)*(1-.28*(carry?.lowered??0));
  book.illuminate(light);
  const drop=carry?.cast ? release(carry.cast) : undefined;
  if(!drop?.seconds)book.open(opening,turnPage);
  if(opening>0)book.register(layout,width,height);
  group.add(hands.left.wrist,hands.right.wrist);
  hands.left.wrist.visible=t>.002;
  hands.right.wrist.visible=t>(carry?HANDOVER:rightReach(returning));
  const left=holdLeft(t,book,opening,returning,camera.rotation.x,false,roll);
  if(drop?.slide){
    // Slide along the closed boards before opening the grip. Lower
    // the empty wrist past the rail and let the fingers gather.
    const rest=interval(drop.seconds,.097,.411);
    left.digits=left.digits.map((angle,i)=>{
      const extend=i<9?drop.thumb:i<18?drop.index:drop.open;
      return mix(mix(angle,UNCLASP[i],extend),RELAXED[i],rest);
    });
    left.position.x-=.107*drop.slide+.176*drop.drawBack;
    left.position.y-=.476*drop.drawBack;
    left.position.z+=.045*drop.drawBack;
    const turnAway=interval(drop.seconds,.051,.337);
    left.rotation.premultiply(rotation(-.163*drop.drawBack,.325*turnAway-.149*drop.open,-.086*drop.open));
    hands.left.wrist.visible=drop.drawBack<1;
  }
  const right=holdRight(t,book,returning,false,carry?1-interval(t,HANDOVER,.584):undefined);
  if(!carry&&turn<1&&hands.right.wrist.visible){
    // The free hand approaches and withdraws in the reader's frame.
    // Only the hand on the spine follows the book as it turns.
    const local=q.clone().invert();
    right.position.applyQuaternion(ready).add(centred);
    // Through a tall lens a fingertip can still be in the lower corner
    // with the wrist at the hip. Start and finish closer to the chest,
    // joining the usual reach before the fingers meet the fore edge.
    const near=interval(stage.aspect,.91,.59)*interval(t,.45,rightReach(returning));
    right.position.z+=.074*near;
    right.position.sub(pos).applyQuaternion(local);
    right.rotation.premultiply(local.multiply(ready));
  }
  turnLeaves(left,right,leaf);
  const hold=input.leaf===undefined?interval(t,LAID_OPEN,.96):1;
  keepPlace(left,hold*interval(leaf,.625,.696));
  keepPlace(right,hold*interval(leaf,.932,1));
  apply(hands.left,left);
  apply(hands.right,right);
  group.updateWorldMatrix(true,true);
  let fall=0;
  if(drop?.seconds){
    group.parent!.attach(hands.left.wrist);
    group.parent!.attach(hands.right.wrist);
    fall=tumble(group,drop.seconds,camera.rotation.x);
    // Air can catch the loose sheets only after the hand clears, and
    // only while the fore edge leads the spine into the wind.
    const edge=new Vector3(1,0,0).applyQuaternion(group.quaternion).applyQuaternion(camera.quaternion);
    const wind=interval(drop.seconds,.15,.486)*interval(drop.seconds,1.25,.862);
    book.open(.214*wind*interval(-edge.y,.04,.951),1,true);
    group.updateWorldMatrix(true,true);
  }
  const unfolding=interval(t,.446,.631);
  if (hands.left.wrist.visible) {
    const reach=mix(returning?.94:.9,1.08,interval(t,.14,.308));
    const overhead=interval(camera.rotation.x,.2,.46)*interval(t,.013,.085)*(1-interval(t,.172,.293));
    // Let the arm settle on the same clock as the wrist, including
    // the shorter turn that leads straight into carrying a closed book.
    const pinch=interval(t,returning?.112:.17,returning?.208:.264)*(1-roll);
    hands.left.reach(stage,reach,unfolding,overhead,pinch);
  }
  if (hands.right.wrist.visible) {
    hands.right.reach(stage,1,unfolding);
  }
  hands.contact(book,t<.36?source:undefined);
  // The reader stays in the light at the rail. Only the binding
  // dims as it descends into the well.
  if(drop?.seconds)book.illuminate(mix(light,.081,fall));
  return focus;
}

// Positions on paper are authored once at reading distance. Carry that
// same plane through the camera as the boards finish opening. At rest
// this reduces to the identity, so inputs and live type stay pixel sharp.
export function paperProjection(input: Taking,time:number) {
  const {stage,book,layout,width,height}=input;
  const opening=input.catalogue?unfold(catalogueAt(time,layout)):coverAngle(time);
  const angle=(1-opening)*(Math.PI/2-CANT);
  const frame=book.group.matrixWorld.clone().multiply(new Matrix4().makeRotationY(CANT+angle));
  const f=height*.5/Math.tan(stage.fov*Math.PI/360);
  const m=frame.elements;
  const x=width*.5-layout.centre,y=height*.5-layout.y;
  const depth=-m[14]-.097*Math.sin(angle);
  const across=Math.cos(angle)/layout.unit, below=-1/layout.unit;
  const matrix=[
    across*(f*m[0]-x*m[2]),across*(-f*m[1]-y*m[2]),0,-across*m[2],
    below*(f*m[4]-x*m[6]),below*(-f*m[5]-y*m[6]),0,-below*m[6],
    0,0,depth,0, f*m[12]+x*depth,-f*m[13]+y*depth,0,depth,
  ];
  // Once the boards lie open, only the final approach to the eye
  // remains. A perspective layer here makes some compositors rasterise
  // SVG strokes at their full, unscaled width for a couple of frames.
  const flat=opening===1;
  if(flat)matrix[3]=matrix[7]=0;
  // WebGL ribbon tips and native labels move about the same spine.
  // Keep the unrounded projection so neither needs to read the other.
  const projection=new Matrix4().fromArray(matrix).multiplyScalar(1/depth);
  const mtx=projection.elements;
  const values=flat?[mtx[0],mtx[1],mtx[4],mtx[5],mtx[12],mtx[13]]:mtx;
  return {projection,transform:(flat?'matrix(':'matrix3d(')+values.join(',')+')'};
}
