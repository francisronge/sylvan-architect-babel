import {
  ARRIVAL_DISTANCE, CASE, CLOSET_Z, EYE, LEVEL, PASSAGE_START, ROOM, SIDE, STAIR_R, STAIR_STEPS, STAIR_X, TAU, WELL, angleTo, clamp,
  hexDistance, interval, mix, smooth, wallPoint, type View,
} from './architecture.ts';

type Foot = { x: number; z: number };
export const ARRIVAL: View={
  x:-Math.sin(SIDE)*ARRIVAL_DISTANCE,y:EYE,z:Math.cos(SIDE)*ARRIVAL_DISTANCE,pitch:0,yaw:-SIDE,
};
const CLEAR=1.856;
const LANE=-.242;
const HALL=ROOM/2;
const dist=(a: Foot,b: Foot)=>Math.hypot(a.x-b.x,a.z-b.z);
const between=(a: Foot,b: Foot,t: number)=>({x:mix(a.x,b.x,t),z:mix(a.z,b.z,t)});

export function shelf(wall: number, along=0): View {
  return {...wallPoint(wall,clamp(along,-1.12,1.12),EYE,CASE-.851),yaw:-wall*SIDE,pitch:-.291};
}
export function landing(side: number): View {
  return {x:-.136,y:EYE,z:side*HALL,yaw:-Math.PI/2,pitch:-.372};
}
export function glass(side: number): View {
  return {x:-.406,y:EYE,z:side*HALL,yaw:Math.PI/2,pitch:-.129};
}
export function recess(side: number,copy: boolean): View {
  return {x:copy?-.683:.792,y:EYE,z:side*HALL+CLOSET_Z,yaw:copy?Math.PI/2:-Math.PI/2,pitch:copy?-.406:-.172};
}
export function well(from: View,above=false): View {
  const facing=Math.atan2(from.x,from.z);
  // At the entrance, take a half-step beside the hovering catalogue.
  // Keep the eye just over the rail in either direction. The near edge
  // stays in the lower part of the frame as the reader looks down.
  const offset=angleTo(ARRIVAL.yaw,facing);
  const shift=(offset<0?-1:1)*.32*(1-interval(Math.abs(offset),.012,.55));
  const side=facing+shift;
  const radius=(WELL-.102)/hexDistance(Math.sin(side),Math.cos(side));
  return {x:radius*Math.sin(side),z:radius*Math.cos(side),y:above?EYE+.043:EYE-.12,
    yaw:side,pitch:above?1.336:-1.306};
}
export const face=(view: View,dx: number,dy: number)=>({
  ...view,yaw:view.yaw+dx,pitch:clamp(view.pitch+dy,-1.47,1.45),
});

export function walkable({x,z}: Foot,margin=.155) {
  const localZ=z-Math.round(z/ROOM)*ROOM;
  const hallZ=Math.abs(localZ);
  if(hallZ>PASSAGE_START) {
    if(x<-.95+margin || x>.93-margin)return false;
    return Math.hypot(x-STAIR_X,HALL-hallZ)>STAIR_R+margin;
  }
  const radial=hexDistance(x,localZ);
  return radial>=WELL+margin && radial<=CASE-margin;
}

export function step(from: View,forward: number,right: number): View {
  const dx=right*Math.cos(from.yaw)-forward*Math.sin(from.yaw);
  const dz=-forward*Math.cos(from.yaw)-right*Math.sin(from.yaw);
  const count=Math.ceil(Math.hypot(dx,dz)/.045);
  const p={...from};
  for(let i=0;i<count;i++) {
    const q={x:p.x+dx/count,z:p.z+dz/count};
    if(walkable(q,.211))Object.assign(p,q);
    else if(walkable({x:q.x,z:p.z},.211))p.x=q.x;
    else if(walkable({x:p.x,z:q.z},.211))p.z=q.z;
    else break;
  }
  return p;
}

// Within a gallery a straight walk either clears the well or touches
// two tangents joined by a circular arc. Enter and leave the passage
// through the same open strip, on the mirror side of the stair.
function around(a: Foot,b: Foot) {
  const len=dist(a,b);
  if (len<.001) return [a,b];
  const closest=clamp(((a.x-b.x)*a.x+(a.z-b.z)*a.z)/(len*len));
  const mid=between(a,b,closest);
  if (Math.hypot(mid.x,mid.z)>=CLEAR) return [a,b];
  const start=Math.atan2(a.x,a.z),end=Math.atan2(b.x,b.z);
  const sweep=angleTo(start,end), sign=Math.sign(sweep);
  const tangent=(p: Foot)=>Math.acos(Math.min(1,CLEAR/Math.hypot(p.x,p.z)));
  const first=start+tangent(a)*sign,last=start+sweep-tangent(b)*sign;
  const segments=Math.ceil(Math.abs(first-last)*21)+1;
  const points: Foot[]=[a];
  for(let j=0;j<=segments;j++){
    const angle=mix(first,last,j/segments);
    points.push({x:Math.sin(angle)*CLEAR,z:Math.cos(angle)*CLEAR});
  }
  points.push(b);
  return points;
}

function floorPath(a: Foot,b: Foot) {
  const corridor=(p: Foot)=> Math.abs(p.z)>2.36 ? Math.sign(p.z) : 0;
  const door=(s: number)=>({x:LANE,z:s*2.19});
  const lane=(p: Foot)=>({x:LANE,z:p.z});
  const s=corridor(a),t=corridor(b);
  const from=s?[a,lane(a),door(s)]:[a], to=t?[door(t),lane(b),b]:[b];
  if(s && t && s===t) {
    // Even two points on the same side of the hall may straddle the
    // curved edge of the stair. Test the closest point along the chord.
    const dx=b.x-a.x, dz=b.z-a.z;
    const u=clamp(((STAIR_X-a.x)*dx+(s*HALL-a.z)*dz)/(dx*dx+dz*dz||1));
    const near=between(a,b,u);
    if (Math.hypot(STAIR_X-near.x,s*HALL-near.z)>=STAIR_R+.154) return [a,b];
    return [a,lane(a),lane(b),b];
  }
  return [...from.slice(0,-1),...around(from.at(-1)!,to[0]),...to.slice(1)];
}

function spline(points: Foot[]) {
  let path=points.filter((point,i)=>!i||dist(points[i-1],point)>.00001);
  // Repeated corner cutting preserves the convex hull at the doors.
  for(let k=0;k<4;k++){
    const rounded=[path[0]];
    for (let i=1;i<path.length;i++) {
      const a=path[i-1],b=path[i],u=Math.min(.25,.32/dist(a,b));
      rounded.push(between(a,b,u),between(a,b,1-u));
    }
    rounded.push(path.at(-1)!);
    path=rounded;
  }
  const lengths=[0];
  for(let i=1;i<path.length;i++) lengths.push(lengths.at(-1)!+dist(path[i-1],path[i]));
  const length=lengths.at(-1)!;
  function at(t: number) {
    let lo=0,hi=path.length-1;
    const s=clamp(t)*length;
    while(lo+1<hi) {
      const mid=(lo+hi)>>1;
      if (lengths[mid]<s) lo=mid;
      else hi=mid;
    }
    return between(path[lo],path[hi],(s-lengths[lo])/(lengths[hi]-lengths[lo]||1));
  }
  return {at,length};
}

export interface Footfall extends Foot {
  yaw:number;
  lift:number;
  pitch:number;
}
export interface Stride {
  // The shoulders can turn to follow the gaze before the hips.
  // Both directions use the camera's yaw convention.
  heading:number;
  course?:number;
  phase:number;
  span?:number;
  weight:number;
  feet?:readonly [Footfall,Footfall];
}

// Each resting foot points this far out from the direction of the hips.
export const TOE_OUT=.17;

// Distances from the eyes to the heels in the librarian's relaxed stance.
// Land in the final stance on the last half-step so neither foot drifts.
export function footprint(eye:Foot,yaw:number,side:number,look=.29,rest=1):Footfall {
  // Measure from the neck pivot as the head turns. At rest the left
  // leg takes the weight and the other foot lands a little forward.
  const across=.0246+side*.092-.122*Math.sin(look)-(.044+.021*side)*rest;
  const back=.033+side*(.024+.026*rest)+.122*Math.cos(look);
  const s=Math.sin(yaw), c=Math.cos(yaw);
  return {x:eye.x-c*across+s*back,z:eye.z+s*across+c*back,yaw:yaw+side*TOE_OUT*rest,lift:0,pitch:0};
}

// Sweep the heel, ball and tapered toe around the planted foot. Plan
// the arc once, before playback, with both ends fixed on the floor.
// [forward distance from the ankle, radius] in metres.
const sole=[[0,.073],[.124,.058],[.196,.041]] as const;
const arcHeight=(f:number)=>4*f*(1-f);
function swing(from:Footfall,still:Footfall,to:Footfall,side:number){
  const dir=angleTo(from.yaw,to.yaw);
  const point=(p:Footfall,z:number)=>({x:p.x-z*Math.sin(p.yaw),z:p.z-z*Math.cos(p.yaw)});
  const a=point(from,.072),b=point(to,.072);
  const length=dist(a,b);
  if(!length)return {x:0,z:0};
  let x=(b.z-a.z)/length,z=(a.x-b.x)/length;
  if(side*(-Math.cos(still.yaw)*x+Math.sin(still.yaw)*z)<0){x=-x;z=-z}
  const planted=sole.map(([d,r])=>({...point(still,d),r}));
  let outer=0,inner=0;
  for(let i=1;i<20;i++){
    const f=i/20,arc=arcHeight(f);
    const angle=from.yaw+dir*f,s=Math.sin(angle),c=Math.cos(angle);
    const base=between(from,to,f);
    for(const [d,r] of sole)for(const support of planted){
      const dx=base.x-d*s-support.x,dz=base.z-d*c-support.z;
      // At this instant the two discs overlap inside a chord.
      // Project its two ends onto the swing normal and solve for the
      // smallest arc that clears every sample on the chosen side.
      const w=(r+support.r)**2-(dz*x-dx*z)**2;
      if(w<=0)continue;
      const across=dx*x+dz*z,half=Math.sqrt(w);
      outer=Math.max(outer,(half-across)/arc);
      inner=Math.max(inner,(half+across)/arc);
    }
  }
  // Prefer a step to the outside. On a crossing step that would
  // force the near leg to swing all the way around the far one.
  const offset=clamp(outer>inner+.09?-inner:outer,-.28,.28);
  return {x:x*offset,z:z*offset};
}

type Place=(t:number,side:number)=>Footfall;

// Footprints 0 and 1 are the standing pose at departure. The last two
// are the pose at rest. Between them, place each foot under the hips at
// the midpoint of the time it will support the traveller.
function placeSteps(times:number[],place:Place,lead:number) {
  const count=times.length-1;
  const side=(i:number)=>(i+lead)%2?-1:1;
  const prints=Array.from({length:count+2},(_,index)=>{
    const i=index-1;
    if(i<1)return place(0,side(i));
    if(i>=count-1)return place(1,side(i));
    const a=place(times[i],side(i)),b=place(times[i+1],side(i));
    // Open the stance during a pivot to leave room for the turning toe.
    const turn=angleTo(a.yaw,b.yaw),yaw=a.yaw+.5*turn;
    const spread=.054*side(i)*interval(Math.abs(turn),.55,1.21);
    const mid=between(a,b,.5);
    return {x:mid.x-Math.cos(yaw)*spread,z:mid.z+Math.sin(yaw)*spread,yaw,lift:0,pitch:0};
  });
  // Shorten an over-wide sidestep at the bend. Share the correction
  // between neighbours, keeping the standing poses at both ends fixed.
  for(let i=2;i<=count;i++){
    const a=prints[i-1],b=prints[i];
    const yaw=a.yaw+.5*angleTo(a.yaw,b.yaw);
    const x=-side(i)*Math.cos(yaw),z=side(i)*Math.sin(yaw);
    const width=(a.x-b.x)*x+(a.z-b.z)*z;
    const excess=clamp(width-.465,0,.186)*(i>2&&i<count?.5:1);
    if(i>2){a.x-=x*excess;a.z-=z*excess;}
    if(i<count){b.x+=x*excess;b.z+=z*excess;}
  }
  const arcs=Array.from({length:count},(_,i)=>swing(prints[i],prints[i+1],prints[i+2],-side(i)));
  // Prefer the lead foot that needs the least sideways travel. Penalise
  // crossed legs and tight landings more than a slightly wide step.
  let cost=0;
  for(const {x,z} of arcs)cost+=x*x+z*z;
  for(let i=1;i<prints.length;i++){
    const a=prints[i-1],b=prints[i];
    const yaw=a.yaw+.5*angleTo(a.yaw,b.yaw);
    const width=side(i)*(-(a.x-b.x)*Math.cos(yaw)+(a.z-b.z)*Math.sin(yaw));
    cost+=Math.min(0,width-.068)**2+8*Math.min(0,dist(a,b)-.153)**2+.47*Math.max(0,width-.47)**2;
  }
  return {prints,lead,arcs,cost};
}

function stepPattern(count:number,length:number,distance:(t:number)=>number,place:Place){
  // Space steps by time as well as distance. As the walk slows, the
  // retiring foot can still catch up without hanging in midair.
  const phase=(t:number)=>count*mix(t,distance(t)/length,.23);
  const times=Array.from({length:count+1},(_,i)=>{
    if(i===0)return 0;
    if(i===count)return 1;
    let lo=0,hi=1;
    for(let j=0;j<14;j++){
      const mid=(lo+hi)/2;
      if(phase(mid)>i)hi=mid;else lo=mid;
    }
    return (lo+hi)/2;
  });
  const right=placeSteps(times,place,1),left=placeSteps(times,place,0);
  return {...(left.cost<right.cost?left:right),phase,last:count-1};
}

function footfalls(seconds:number,length:number,distance:(t:number)=>number,place:Place){
  // A crowded turn can need the opposite foot at the finish. Compare
  // one fewer step only when the first plan needs a large correction.
  const count=Math.max(2,Math.ceil(Math.max(seconds/.43,length/.6+1.12)));
  let plan=stepPattern(count,length,distance,place);
  if(count>3&&plan.cost>.025){
    const alternate=stepPattern(count-1,length,distance,place);
    if(alternate.cost<plan.cost*.86)plan=alternate;
  }
  const {prints,lead,arcs,phase,last}=plan;
  return (t:number)=>{
    const step=phase(clamp(t)),i=Math.min(last,Math.floor(step));
    // Both soles are on the floor briefly at the transfer of weight.
    const progress=clamp((step-i-.012)/.976);
    const f=smooth(progress);
    const still=prints[i+1],from=prints[i],to=prints[i+2];
    const scale=interval(dist(from,to),.02,.72);
    const lift=Math.sin(Math.PI*progress)**1.32*scale;
    const free={...between(from,to,f),yaw:from.yaw+angleTo(from.yaw,to.yaw)*f,
      lift,pitch:lift*(.279-.413*f)};
    const arc=arcHeight(f);
    free.x+=arcs[i].x*arc;
    free.z+=arcs[i].z*arc;
    const feet:[Footfall,Footfall]=(i+lead)%2?[free,still]:[still,free];
    // At double support each ankle is half a step from the hips.
    // Anticipate the next plant instead of dropping when a knee locks.
    const span=mix(dist(from,still),dist(still,to),f);
    return {feet,phase:Math.PI*(step+lead),span};
  };
}
export type Journey={seconds:number;sample:(t:number)=>View;distance?:(t:number)=>number;stride?:(t:number)=>Stride};
export function lean(a: View,b: View): Journey {
  const first=hexDistance(a.x,a.z),last=hexDistance(b.x,b.z);
  const atRailing=first<WELL&&last<WELL;
  const back=atRailing?a.y>b.y:first<last;
  const [start,end]=back?[b,a]:[a,b];
  const yaw=angleTo(start.yaw,end.yaw);
  const angle=Math.atan2(start.x,start.z);
  const x=Math.cos(angle), z=-Math.sin(angle);
  const across=(end.x-start.x)*x+(end.z-start.z)*z;
  const close=1-interval(Math.hypot(start.x,start.z),1.58,1.91);
  // Shift the shoulders before leaning beyond the rail. Look first on
  // the way out, then rise only after clearing the floating boards.
  const seconds=Math.max(1.12,.32+dist(a,b)/1.42,Math.hypot(yaw,b.pitch-a.pitch)*.51);
  return {seconds,sample(time) {
    if(time<=0)return a;
    if(time>=1)return b;
    const t=back?1-time:time;
    const advance=atRailing?interval(t,0,.66):interval(t,.151+.145*close,1), look=interval(t,0,.919);
    // Looking from the shaft to the ceiling, clear the fore-edge sideways
    // before straightening. Returning reverses the shoulder movement.
    const rise=atRailing?interval(t,.355,1):interval(t,0,.622-.062*close);
    const shift=across*(interval(t,0,.619)-advance);
    return {x:mix(start.x,end.x,advance)+shift*x,z:mix(start.z,end.z,advance)+shift*z,
      y:mix(start.y,end.y,rise),
      pitch:mix(start.pitch,end.pitch,look),yaw:start.yaw+yaw*look};
  }};
}

function ease(t: number,ramp: number) {
  const s=clamp(t);
  if(s<ramp)return s*s/(2*ramp*(1-ramp));
  if(s>1-ramp)return 1-(1-s)**2/(2*ramp*(1-ramp));
  return (s-ramp/2)/(1-ramp);
}
// A stop facing across the passage needs floor space for the turn. Keep
// the last part of the approach perpendicular to the mirror or jamb.
function across(p:View){
  if(Math.abs(p.z)<2.36)return false;
  const side=Math.sign(p.z);
  return [glass(side),recess(side,true),recess(side,false)].some(mark=>dist(p,mark)<.025);
}
function passagePath(from:Foot,to:Foot,side:number) {
  // Meet in the open lane, in a single coordinate system. From a
  // recess the first step may already be beyond the middle of the hall.
  const z=side*Math.max(HALL,side*from.z);
  const first=floorPath(from,{x:LANE,z});
  const last=floorPath({x:LANE,z:z-side*ROOM},to);
  return [...first,...last.slice(1).map(p=>({x:p.x,z:p.z+side*ROOM}))];
}
export function throughGallery(from:View,side:number):Journey {
  return hallWalk(from,{...ARRIVAL,z:ARRIVAL.z+side*ROOM},side);
}
function hallWalk(a:View,b:View,crossing=0):Journey {
  const dir=Math.sign(b.z-a.z);
  const through=dir>0?Math.PI:0;
  const long=Math.abs(a.z-b.z)>.84;
  const turnOut=long&&across(a),turnIn=long&&across(b);
  const destination=crossing?ARRIVAL:b;
  const galleryA=Math.abs(a.z)<2.36, galleryB=Math.abs(destination.z)<2.36;
  const x=(p:Foot)=>p.x<-.6?-.113:.06;
  const start=turnOut?{x:x(a)-.084,z:a.z+dir*.231}:a;
  const bend=turnIn?{x:x(b),z:b.z-dir*.56}:b;
  const path=crossing?passagePath(start,destination,crossing):floorPath(start,bend);
  if(turnIn){
    // A small cross-corridor correction belongs at the threshold,
    // before the turn. The stairs stay outside the curve.
    if(path.length>2&&path.at(-2)!.z===bend.z)path.splice(-2,1);
    path.push({x:bend.x,z:b.z},b);
  }
  if(turnOut)path.unshift(a);
  const {at,length}=spline(path);
  const betweenStops=turnOut&&turnIn&&Math.abs(a.z-b.z)<2.1;
  const approach=crossing?1.21:turnIn?1.17:.641;
  const depart=turnOut?.772:.519;
  const look=(p:Foot,q:Foot)=>Math.atan2(p.x-q.x,p.z-q.z);
  // Two continuous sight lines, meeting along the axis of the hall.
  // Budget the time for each turn before deciding the walking speed.
  const along=betweenStops?through+angleTo(through,b.yaw)*.298:through;
  const first=long?angleTo(a.yaw,along):angleTo(a.yaw,b.yaw);
  const last=long?angleTo(along,b.yaw):0;
  const minFirst=.432*Math.abs(first),minLast=.432*Math.abs(last);
  const seconds=Math.max(minFirst+minLast+.107,betweenStops?1.78:.7, .5*(depart+approach)+length/(1.68+.606*interval(length,2,6)),
    Math.abs(angleTo(a.yaw,b.yaw))*.436);
  // Constant speed between two half strides of different lengths.
  const begin=Math.min(.42,depart/seconds),end=Math.min(.479,approach/seconds);
  const duration=1-(begin+end)/2;
  function distance(t:number){
    if(t<=0)return 0;
    if(t>=1)return length;
    const v=t;
    const u=v<begin?v*v/(2*begin):v>1-end?duration-(1-v)*(1-v)/(2*end):v-begin/2;
    return length*u/duration;
  }
  const enter=galleryA?Math.min(2.33,.63+dist(a,{x:LANE,z:2.25*dir})*.423):.815;
  const leave=galleryB?Math.min(2.39,.71+dist(destination,{x:LANE,z:-2.25*dir})*.471):1.087;
  const headStart=Math.max(minFirst,Math.min(enter,seconds-minLast-.077,seconds*(galleryA?.721:.494)));
  const arrive=turnIn?Math.min(betweenStops?.225:.246,seconds-headStart-minLast-.024):.043;
  const headEnd=Math.max(minLast,Math.min(leave,seconds-headStart-arrive-.019));
  function yaw(t:number){
    if(!long)return a.yaw+first*smooth(t);
    const exit=a.yaw+first*interval(t*seconds,0,headStart);
    const enter=interval(t*seconds,seconds-headEnd-arrive,seconds-arrive);
    if(!crossing)return exit+last*enter;
    // Find the book before drawing level with it. Look a little further
    // into the well than the boards to soften the final turn of the head.
    const centre={x:ARRIVAL.x*.459,z:crossing*ROOM+ARRIVAL.z*.459};
    const aim=look(at(distance(t)/length),centre);
    return exit+angleTo(along,aim)*interval(t*seconds,headStart,Math.max(headStart+.3,seconds-headEnd*.63));
  }
  function stance(t:number){
    const d=distance(t);
    const weight=interval(d,0,.486)*interval(length-d,0,.602);
    // The head looks into the turn a fraction before the chest follows.
    const ahead=at((d+.61)/length),behind=at((d-.51)/length);
    const facing=yaw(t);
    const offset=angleTo(facing,look(behind,ahead));
    // Back away from the glass before committing to the new direction.
    // Allow the hips to follow a bend while the chest stays within
    // about 36 degrees of the gaze.
    const turn=weight*(.43+.57*interval(d,.22,.92));
    const hips=Math.atan2(Math.sin(offset),Math.max(.224,Math.cos(offset)))*turn;
    return {heading:facing+.637*Math.tanh(1.572*hips),course:facing+hips,weight};
  }
  const steps=footfalls(seconds,length,distance,(t,side)=>{
    const {course,weight}=stance(t);
    const hips=course-.29*(1-weight);
    return footprint(at(distance(t)/length),hips,side,yaw(t)-hips,1-weight);
  });
  function stride(t:number):Stride{
    return {...stance(t),...steps(t)};
  }
  return {seconds,distance,stride,sample(t){
    if(t<=0)return a;
    if(t>=1)return b;
    const p=at(distance(t)/length);
    const {phase,weight}=stride(t);
    const tilt=interval(t,0,Math.min(.48,1.23/seconds));
    const settle=interval(t,1-Math.min(.52,1.06/seconds),1);
    return {...p,y:mix(mix(a.y,EYE,tilt),b.y,settle)-.0093*weight*Math.cos(2*phase),
      yaw:yaw(t),pitch:mix(mix(a.pitch,-.112,tilt),b.pitch,settle)+.0021*weight*Math.sin(2*phase-.36)};
  }};
}

const STRIDE_IN=.49;
export function walk(a: View,b: View): Journey {
  if(Math.max(Math.abs(a.z),Math.abs(b.z))>2.36 && dist(a,b)>.056)return hallWalk(a,b);
  const {at,length}=spline(floorPath(a,b));
  const turn=angleTo(a.yaw,b.yaw);
  const spread=Math.hypot(turn,b.pitch-a.pitch);
  const pace=1.53+.28*interval(length,1,4);
  const seconds=Math.max(.18,spread*.46,Math.abs(b.y-a.y)*1.12,
    length<.01?0:STRIDE_IN+length/pace);
  const ramp=Math.min(.46,STRIDE_IN/seconds);
  // The integral of smoothstep eases both acceleration and speed into
  // the first and last stride. The middle covers real metres per second.
  const push=(u:number)=>ramp*u*u*u*(1-.5*u)/(1-ramp);
  function progress(t:number){
    if(t<ramp)return push(clamp(t/ramp));
    if(t>1-ramp)return 1-push(clamp((1-t)/ramp));
    return (t-ramp/2)/(1-ramp);
  }
  const rise=Math.min(1,(.67+.57*Math.abs(a.y-EYE))/seconds);
  const settle=Math.min(1,(.7+.59*Math.abs(b.y-EYE))/seconds);
  const upright=interval(length,.58,2.18);
  return {seconds,distance:t=>progress(t)*length,sample(t) {
    if(t<=0)return a;
    if(t>=1)return b;
    const u=progress(t),p=at(u),s=smooth(t);
    const leave=interval(t,0,rise),arrive=interval(t,1-settle,1);
    const y=mix(mix(a.y,b.y,s),mix(mix(a.y,EYE,leave),b.y,arrive),upright);
    // Transfer weight from foot to foot along the tangent. The eyes
    // rise once per step, but swing from side to side only once per pair.
    const d=u*length,phase=Math.PI*d/.764;
    const weight=interval(d,0,.51)*interval(length-d,0,.69)*interval(length,.38,1.25);
    if(weight){
      const before=at((d-.12)/length),after=at((d+.12)/length);
      const x=after.x-before.x,z=after.z-before.z;
      const scale=weight/(Math.hypot(x,z)||1);
      const sway=.016*Math.sin(phase),advance=-.0042*Math.sin(2*phase);
      p.x+=scale*(z*sway+x*advance);
      p.z+=scale*(z*advance-x*sway);
    }
    return {...p,y:y-.012*weight*Math.cos(2*phase),yaw:a.yaw+turn*s,
      pitch:mix(a.pitch,b.pitch,s)+.0021*weight*Math.sin(2*phase-.36)};
  }};
}

// A catalogue choice is one continuous move. Start walking once the
// boards meet, as the closed volume recedes to its place above the well.
// Leave time for a near half-turn even at a shelf only one step away.
export const CATALOGUE_RETURN=.92;
export function fromCatalogue(target:View):Journey {
  const route=walk(ARRIVAL,target);
  const turn=Math.abs(angleTo(ARRIVAL.yaw,target.yaw));
  const start=CATALOGUE_RETURN-.37+.119*interval(turn,.31,.746);
  // Let the cover settle and the first foot plant at ordinary speed.
  // On a long crossing ease into a brisker stride over the next half
  // step. Integrating smoothstep adds half the boost during that ramp.
  const duration=Math.max(.93,route.seconds);
  const boost=.05*interval(duration,1.7,3);
  const ramp=.29;
  const travel=(duration+boost*(STRIDE_IN+ramp/2))/(1+boost);
  const seconds=start+travel;
  // Look through the selected spine to the back of the shelf. Tracking
  // that slightly deeper point softens the final turn as we draw level.
  const depth=.8;
  const aim={x:target.x-depth*Math.sin(target.yaw),z:target.z-depth*Math.cos(target.yaw),
    y:target.y+depth*Math.tan(target.pitch)};
  const follow=.94*(1-interval(turn,1.08,2.3));
  return {seconds,sample(t){
    if(t>=1)return target;
    const elapsed=t*seconds-start;
    const moving=elapsed-STRIDE_IN;
    const v0=clamp(moving/ramp);
    const brisk=moving>=ramp ? moving-ramp/2 : ramp*v0*v0*v0*(1-.5*v0);
    const u=clamp((elapsed+boost*brisk)/duration);
    const v=route.sample(u);
    const weight=follow*interval(u,.014,.41);
    if(!weight)return v;
    const yaw=Math.atan2(v.x-aim.x,v.z-aim.z);
    const pitch=Math.atan2(aim.y-v.y,dist(aim,v));
    return {...v,yaw:v.yaw+angleTo(v.yaw,yaw)*weight,pitch:mix(v.pitch,pitch,weight)};
  }};
}

export function spiral(side: number, direction: number, exit:'stair'|'passage'='stair'): Journey {
  const approach=landing(side), ascent=direction>0;
  const angle=ascent ? 0 : -Math.PI;
  const through=exit==='passage';
  const depart=through?angle-direction*TAU:approach.yaw-direction*TAU;
  const start=.077, duration=.83, middle=start+duration/2;
  const intoShaft=1.429, exitTurn=.729;
  return {seconds:4.08,sample(time) {
    const t=clamp(time), stride=ease((t-start)/duration,.138);
    const a=stride*direction*TAU;
    const look=interval(t,ascent?.139:.239,ascent?.458:.43)*(1-interval(t,.57,ascent?.859:.812));
    const lean=interval(t,ascent?.135:.25,ascent?.38:.445)*(1-interval(t,.555,.746));
    const entry=interval(t,0,.179),leave=interval(t,.803,1);
    const pace=interval(stride,0,.094)*interval(1-stride,0,.094)*(1-lean);
    const step=Math.PI*stride*STAIR_STEPS;
    const r=.605-.492*lean+.008*pace*Math.sin(step);
    // Look along a chord several treads ahead, then lean across the
    // inner rail. On the way out, pick up the doorway before stepping off.
    const lead=ascent?mix(.931,intoShaft,interval(t,.137,.391)):mix(.843,intoShaft,interval(t,.305,.477));
    const toward=angle-a-direction*lead;
    const entryYaw=mix(approach.yaw,toward,entry);
    const door=depart+direction*.67;
    const midpoint=angle-direction*(Math.PI+intoShaft);
    const turn=mix(midpoint,door,1-(1-clamp((t-middle)/(exitTurn-middle)))**2);
    const yaw=t<middle?entryYaw:through?mix(turn,depart,interval(t,exitTurn,1))
      :mix(entryYaw,depart,interval(t,.706,1));
    const treads=mix(approach.pitch,ascent?-.734:-1.008,interval(t,0,.177));
    const pitch=mix(treads,ascent?1.432:-1.491,look);
    return {x:mix(mix(approach.x,STAIR_X-r*Math.cos(a),entry),through?LANE:approach.x,leave),
      z:approach.z-Math.sin(a)*r*entry*(1-leave)-(through?direction*.354*interval(t,.858,1):0),
      y:EYE+LEVEL*direction*stride-.008*pace*Math.cos(step),
      yaw,pitch:mix(pitch,through?-.149:approach.pitch,interval(t,.792,1))};
  }};
}

// Carry a volume through a real passage. Work in one continuous coordinate
// system until the eye is past the mirror, then the director can centre the
// world on the receiving gallery without a pause or a change in scale.
export function delivery(from:View,to:View,side:number):Journey {
  const {at,length}=spline(passagePath(from,to,side));
  const target={...to,z:to.z+side*ROOM};
  const seconds=.38+length/2.77;
  const passage=side>0?Math.PI:0;
  const turn=angleTo(from.yaw,passage),arrive=angleTo(passage,to.yaw);
  const distance=(t:number)=>ease(t,.39/seconds)*length;
  return {seconds,distance,sample(t){
    if(t<=0)return from;
    if(t>=1)return target;
    const d=distance(t),p=at(d/length);
    const a=interval(t,0,Math.min(.43,1.34/seconds));
    const b=interval(t,1-Math.min(.43,1.34/seconds),1);
    const pace=Math.sin(TAU*d/.776)*.0068*a*(1-b);
    return {...p,y:mix(mix(from.y,EYE,a),to.y,b)+pace,
      yaw:from.yaw+turn*a+arrive*b,pitch:mix(mix(from.pitch,-.107,a),to.pitch,b)};
  }};
}

export function atRail(from:View): View {
  const yaw=Math.atan2(from.x,from.z);
  return {x:1.961*Math.sin(yaw),y:EYE,z:1.961*Math.cos(yaw),yaw,pitch:-.394};
}
