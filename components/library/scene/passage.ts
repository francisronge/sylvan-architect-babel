import {
  CEILING, LEVEL, ROOM, STAIR_R, STAIR_STEPS, STAIR_X, TAU, WALL,
  MIRROR_X, MIRROR_Y, MIRROR_W, MIRROR_H, CLOSET_Z,
  STAIR_INNER, STAIR_THICKNESS, STAIR_POST_ANGLE, INNER_RAIL, OUTER_RAIL,
  DESK, SLOPE, LEDGE, INKWELL, mix,
} from './architecture.ts';
import { Joinery, Surface, type Finish, type XYZ } from './joinery.ts';
import { feather } from './quill.ts';

export { MIRROR_X, MIRROR_W, CLOSET_Z };
export const EAST = 1.098;
export { STAIR_INNER };
const green=0x184b40, deep=0x0c2924, ceiling=0x174339, walnut=0x633923, gilt=0xad7538;
const { brass, floor }=Surface;
const step = LEVEL / STAIR_STEPS;
const delta = TAU / STAIR_STEPS;
const postRise = STAIR_POST_ANGLE * LEVEL / TAU;

function tread(a: number, r: number, y: number): XYZ {
  return [STAIR_X-r*Math.cos(a),y,-Math.sin(a)*r];
}

export function stair(detail: boolean) {
  const g = new Joinery();
  for (let i=0; i<STAIR_STEPS; i++) {
    const a=i*delta, y=i*step, r=STAIR_R, s=STAIR_INNER;
    const segments=detail?4:1;
    const radius=(u:number)=>s+u*(r-s);
    g.grid(segments,1,0x946041,Surface.tread,(u,v)=>[tread(a+delta*u,radius(v),y),[0,1,0]]);
    g.quad(tread(a,s,y),tread(a,r,y),tread(a,r,y-step),tread(a,s,y-step),green);
    // A helicoid rises one storey per turn. Both the angle and the
    // distance from the centre affect its normal, even on a single step.
    const lower=(v:number)=>y-step*(1-v)-STAIR_THICKNESS;
    g.grid(detail?3:1,segments,0x724a33,Surface.soffit,(u,v)=>{
      const t=a+v*delta, rise=LEVEL/TAU;
      return [tread(t,radius(u),lower(v)),[rise*Math.sin(t),-radius(u),-rise*Math.cos(t)]];
    });
    for (const edge of [s,r]) {
      g.grid(segments,1,green,Surface.wood,(u,v)=>{
        const t=a+u*delta, h=y+(lower(u)-y)*v;
        return [tread(t,edge,h),[-Math.cos(t),0,-Math.sin(t)],[t*edge,h]];
      });
      if(detail)g.grid(segments,1,gilt,brass,(u,v)=>{
        const t=a+u*delta, h=lower(u)+.016*(1-v);
        return [tread(t,edge+(edge===s?-.0015:.0015),h),[-Math.cos(t),0,-Math.sin(t)],[t*edge,h]];
      });
    }
    if (detail) {
      g.quad(tread(a,s,y+.001),tread(a,r,y+.001),tread(a+.019,r,y+.001),tread(a+.019,s,y+.001),gilt,brass);
      g.quad(tread(a-.001,s,y),tread(a-.001,s,y-.018),tread(a-.001,r,y-.018),tread(a-.001,r,y),gilt,brass);
    }
    // Set the whole foot behind the brass nosing. At the new angle
    // the rail is higher by exactly the rise along this part of the turn.
    for (const radius of [INNER_RAIL,OUTER_RAIL]) {
      const outer=radius===OUTER_RAIL;
      if (outer && i===0) continue;
      const [x,,z]=tread(a+STAIR_POST_ANGLE,radius,y);
      const high=y+postRise;
      if (!detail) {
        g.box(x,y+.35+postRise/2,z,.022,.7+postRise,.022,gilt,brass);
      } else if (outer && (i===1 || i===STAIR_STEPS-1)) {
        g.lathe(x,high,z,[[-postRise,.051],[.009-postRise,.051],[.018-postRise,.046],[.049,.043],[.079,.032],[.142,.03],[.192,.024],[.561,.024],[.608,.036],[.632,.03],[.709,.026],[.738,.04],[.766,.023]],gilt,brass,18);
        g.lathe(x,high,z,[[.18,.025],[.202,.028],[.529,.028],[.574,.025]],green,Surface.wood);
        g.orb(x,high+.78,z,.043,0x1b7559,Surface.glass,8);
      } else {
        const foot=outer?.026:.016;
        g.lathe(x,high,z,[[-postRise,foot],[.009-postRise,foot],[.017-postRise,foot*.82],[.052,.016],[.091,.013],[.24,.01],[.372,.0115],[.386,.011],[.394,.018],[.408,.0232],[.42,.0245],[.432,.0232],[.446,.018],[.454,.011],[.47,.0125],[.669,.011],[.693,.025]],gilt,brass,12,true);
      }
    }
  }
  for (const r of [INNER_RAIL,OUTER_RAIL]) {
    const opening = r===OUTER_RAIL ? delta : 0;
    const phase = opening ? STAIR_POST_ANGLE : 0;
    g.handrail(STAIR_X,.699,r,LEVEL,.023,opening,STAIR_STEPS*(detail?5:2),detail?12:4,0xc38843,phase);
    if (detail) g.handrail(STAIR_X,.634,r,LEVEL,.008,opening,STAIR_STEPS*3,6,0x9e6637,phase);
  }
  return g.bake();
}

function trim(g: Joinery,x: number,y: number,w: number,h: number,z: number) {
  for (const s of [-1,1]) {
    g.box(x+s*(w/2+.04),y,z,.08,h+.16,.084,walnut);
    g.box(x,y+s*(h/2+.04),z,w,.08,.084,walnut);
    g.box(x+s*(w/2+.01),y,z+.05,.019,h+.052,.026,gilt,brass);
    g.box(x,y+s*(h/2+.01),z+.05,w,.019,.026,gilt,brass);
    g.box(x+s*(w/2+.073),y,z+.044,.009,h+.151,.013,gilt,brass);
    g.box(x,y+s*(h/2+.073),z+.044,w,.009,.013,gilt,brass);
  }
}

// The hall has a real opening through all the floors for the spiral. Each
// storey ends at the same angle its neighbour starts on.
export function passage(detail: boolean) {
  const g = new Joinery();
  const half=ROOM/2-WALL, outer=STAIR_X+STAIR_R+.066;
  const left=MIRROR_X-.09, right=1.055;
  const boundary=half-.002;
  // Back the butt joints where long and short planks meet so that
  // subpixel rounding never exposes the next floor. Recess the metal
  // slightly to keep it clear of the wood in the depth buffer.
  const seam=STAIR_X-STAIR_R-.06;
  const bed=(l:number,r:number,b:number,t:number)=>
    g.quad([l,-.003,t],[r,-.003,t],[r,-.003,b],[l,-.003,b],0x50341c,brass);
  bed(seam-.023,seam+.023,-half,half);
  // Keep the landing strip outside the central floor's edge. The old strip
  // straddled the same two triangles by 5 cm, which made the floor grain
  // shimmer when a camera crossed the doorway.
  for(const side of [-1,1]){
    const edge=side*boundary, outside=side*(half+.025);
    bed(left,outer,Math.min(edge,outside),Math.max(edge,outside));
  }
  for (const y of [0,CEILING]) {
    const r=STAIR_R+.01;
    for (let i=0; i<48; i++) {
      const a=i*TAU/48, b=(i+1)*TAU/48;
      const edge=(t: number) => (STAIR_R+.06)/Math.max(Math.abs(Math.cos(t)), Math.abs(Math.sin(t)));
      g.quad(tread(a,r,y),tread(b,r,y),tread(b,edge(b),y),tread(a,edge(a),y),y?ceiling:0x876448,y?Surface.wood:floor);
      if (!y) g.quad(tread(a,r,.002),tread(b,r,.002),tread(b,r+.018,.002),tread(a,r+.018,.002),gilt,brass);
      if (!y) g.quad(tread(a,r,0),tread(b,r,0),tread(b,r,CEILING-LEVEL),tread(a,r,CEILING-LEVEL),green);
    }
    const x=seam;
    const mat=y?Surface.wood:floor, col=y?ceiling:0x876448;
    g.quad([left,y,boundary],[x,y,boundary],[x,y,-boundary],[left,y,-boundary],col,mat);
    for (const s of [-1,1]) {
      const z=(STAIR_R+.06)*s;
      const u = s < 0 ? z : boundary*s, v = s < 0 ? boundary*s : z;
      g.quad([x,y,u],[outer,y,u],[outer,y,v],[x,y,v],col,mat);
    }
  }
  g.box(outer,CEILING/2,0,.09,CEILING,2*half,0x13463d,Surface.panelling);
  // Two standing recesses, opposite one another in the narrowest
  // part of the hall. The eastern one stops short of the stair opening.
  const halfDoor=.407, north=CLOSET_Z+halfDoor, south=CLOSET_Z-halfDoor;
  for (const s of [-1,1]) {
    g.box((outer+right)/2,CEILING/2,s*half,outer-right,CEILING,.089,green,Surface.panelling);
    g.box((MIRROR_X-.021-1.56)/2,CEILING/2,s*half,1.56+MIRROR_X-.021,CEILING,.083,deep);
    if (detail) {
      g.box(outer-.05,.122,s*(half/2),.06,.24,half,walnut);
      g.box(outer-.05,.246,s*(half/2),.05,.014,half,gilt,brass);
      g.box(right+.018,1.08,s*(half-.057),.04,2.16,.034,gilt,brass);
    }
  }
  g.box(MIRROR_X-.054,CEILING/2,(south-half)/2,.108,CEILING,half+south,green,Surface.panelling);
  g.box((EAST+outer)/2,CEILING/2,south-.043,outer-EAST+.052,CEILING,.086,green,Surface.panelling);
  g.box(EAST+.055,CEILING/2,south-.035,.11,CEILING,.118,green);
  for (const s of [-1,1]) {
    const x=s<0 ? MIRROR_X : EAST;
    g.box(x+s*.051,CEILING/2,(north+half)/2,.101,CEILING,half-north,green);
    g.box(x+s*.051,2.239,CLOSET_Z,.101,.322,2*halfDoor,green);
    g.box(x+s*.724,1.053,CLOSET_Z,.072,2.135,.874,s<0?0x755235:deep);
    // The reveal stands proud of the wall by 8 mm. Flush, overlapping
    // finishes at the jamb and sill shimmer at oblique viewing angles.
    g.box(x+s*.364,-.025,CLOSET_Z,.736,.066,.885,walnut);
    g.box(x+s*.364,2.102,CLOSET_Z,.736,.062,.885,deep);
    for (const t of [-1,1]) g.box(x+s*.362,1.04,CLOSET_Z+t*(halfDoor+.022),.754,2.08,.06,deep);
    if (detail) {
      g.place(x,0,CLOSET_Z,-s*Math.PI/2);
      trim(g,0,1.028,.806,2.04,.04);
      for (const t of [-1,1]) {
        g.box(.399*t,.059,-.33,.021,.12,.65,walnut);
        g.box(.396*t,.125,-.33,.026,.009,.65,gilt,brass);
        g.box(.361*t,1.02,-.671,.014,2.04,.015,walnut);
      }
      g.place();
    }
  }
  g.place(MIRROR_X,0,0,Math.PI/2);
  if (detail) {
    trim(g,0,MIRROR_Y,MIRROR_W,MIRROR_H,.05);
    const w=MIRROR_W/2, b=MIRROR_Y-MIRROR_H/2,t=b+MIRROR_H;
    g.quad([-w,b,.048],[w,b,.048],[w,t,.048],[-w,t,.048],0x25504d,Surface.glass);
  }
  return g.bake(detail?details=>{
    stairPanels(details,outer-.045,-half+.0445,south-.086);
    mirrorPanels(details,half-.0415,south-.086);
    writingDesk(details);
  }:undefined);
}

// Shallow mouldings leave the turning clearance at the back of the
// spiral. The return walls meet the same uprights at the two corners.
function panels(g:Joinery,start:number,end:number,count:number) {
  const width=(end-start)/count;
  for(let i=0;i<count;i++){
    const centre=start+width*(i+.5);
    for(const [low,high] of [[.295,.875],[.928,2.249]]){
      const ring=(inset:number,z:number):XYZ[]=>{
        const half=width/2-.035-inset, b=low+inset, t=high-inset;
        return [[centre-half,b,z],[centre+half,b,z],[centre+half,t,z],[centre-half,t,z]];
      };
      const outside=ring(0,.0003), raised=ring(.012,.009), edge=ring(.017,.009), inside=ring(.031,.0003);
      for(let j=0;j<4;j++){
        const k=(j+1)%4;
        g.quad(outside[j],outside[k],raised[k],raised[j],0x154137);
        g.quad(raised[j],raised[k],edge[k],edge[j],0x655230,brass);
        g.quad(edge[j],edge[k],inside[k],inside[j],0x0c2e27);
      }
    }
  }
  const mid=(start+end)/2;
  g.box(mid,.901,.005,end-start,.024,.010,0x1a4136);
  g.box(mid,2.331,.006,end-start,.09,.012,walnut);
  g.box(mid,2.28,.006,end-start,.011,.011,0x957040,brass);
}

// The wall of the mirror answers the one behind the stair.
function mirrorPanels(g:Joinery,far:number,near:number) {
  const frame=MIRROR_W/2+.081;
  g.place(MIRROR_X,0,0,Math.PI/2);
  panels(g,frame,far,3);
  panels(g,-near,-frame,1);
  for(const [start,end] of [[frame,far],[-near,-frame]]){
    const mid=(start+end)/2;
    g.box(mid,.122,.007,end-start,.24,.018,walnut);
    g.box(mid,.246,.005,end-start,.014,.018,gilt,brass);
  }
  g.place();
}

function stairPanels(g:Joinery,back:number,left:number,right:number) {
  g.place(back,0,0,-Math.PI/2); panels(g,left+.019,right-.019,5);
  g.place(0,0,left); panels(g,1.13,back-.014,2);
  g.place(0,0,right,Math.PI); panels(g,-back+.014,-1.211,2);
}

// A standing desk fits entirely behind the west jamb. The eastern
// recess opposite it must remain clear from floor to lintel.
function writingDesk(g: Joinery) {
  const top=DESK, brassEdge=0xc29251;
  g.place(MIRROR_X,0,CLOSET_Z,Math.PI/2);
  g.box(0,top-.032,-.399,.812,.064,.576,0x704425);
  g.box(0,top-.021,-.111,.807,.007,.009,brassEdge,brass);
  g.box(0,top-.056,-.113,.801,.012,.012,walnut);
  g.box(0,top-.112,-.167,.757,.094,.054,0x512f1a);
  g.box(0,top-.152,-.137,.723,.004,.006,gilt,brass);
  for(const s of [-1,1]){
    g.box(.343*s,top-.156,-.37,.055,.202,.451,walnut);
    g.box(.335*s,1.538,-.677,.031,1.033,.03,walnut);
    g.box(.311*s,1.538,-.678,.005,1.034,.028,gilt,brass);
    g.box(.395*s,1.039,-.395,.011,.039,.555,walnut);
    g.box(.393*s,1.06,-.393,.015,.004,.557,gilt,brass);
  }
  g.box(0,1.119,-.68,.658,.018,.024,walnut);
  g.box(0,1.137,-.679,.63,.004,.022,gilt,brass);

  // The copyist writes on a slope. The original stands open on the
  // ledge behind it, under the lamp.
  const {foot,head,low,high,half}=SLOPE;
  const at=(x:number,t:number,lift=0):XYZ=>[x,top+mix(low,high,t)+lift,mix(foot,head,t)];
  const leaf=(l:number,r:number,b:number,t:number,lift:number,colour:number,finish:Finish)=>
    g.quad(at(l,b,lift),at(r,b,lift),at(r,t,lift),at(l,t,lift),colour,finish);
  leaf(-half,half,0,1,0,0x704425,Surface.wood);
  leaf(-half+.03,half-.03,.055,.945,.0012,0x0f523e,Surface.leather);
  for(const inset of [.012,.018]){
    const l=half-.03-inset,b=.055+inset/.4,t=.945-inset/.4;
    for(const s of [-1,1])leaf(s*l-.0009,s*l+.0009,b,t,.0019,brassEdge,brass);
    leaf(-l,l,b,b+.0045,.0019,brassEdge,brass);
    leaf(-l,l,t-.0045,t,.0019,brassEdge,brass);
  }
  g.quad([-half,top,foot],[half,top,foot],at(half,0),at(-half,0),walnut);
  g.quad([half,top,head],[-half,top,head],at(-half,1),at(half,1),walnut);
  for(const s of [-1,1]){
    const side:[XYZ,XYZ,XYZ,XYZ]=[[s*half,top,head],[s*half,top,foot],at(s*half,0),at(s*half,1)];
    if(s>0)side.reverse();
    g.quad(...side,walnut);
  }
  // A narrow strip keeps the foot of the book from sliding off.
  g.box(0,top+low+.006,foot+.003,2*half,.026,.011,walnut);
  g.box(0,top+low+.0195,foot+.003,2*half-.004,.0015,.007,gilt,brass);
  const pad=top+LEDGE;
  g.box(0,top+LEDGE/2,(head-.687)/2,.79,LEDGE,head+.687,0x5c3820);
  g.box(0,pad-.004,head+.002,.79,.004,.003,gilt,brass);
  // The inkwell and the two vanes of a split quill.
  const jar=INKWELL;
  g.lathe(jar.x,pad,jar.z,[[0,.047],[.006,.05],[.012,.048],[.015,.036]],gilt,brass,16);
  g.lathe(jar.x,pad,jar.z,[[.014,.035],[.019,.042],[.025,.044],[.063,.041],[.067,.038],[.081,.024]],0x0b2927,Surface.glass,10);
  g.lathe(jar.x,pad,jar.z,[[.025,.045],[.027,.045],[.028,.044]],gilt,brass,10);
  g.lathe(jar.x,pad,jar.z,[[.062,.042],[.065,.042],[.066,.04]],gilt,brass,10);
  g.lathe(jar.x,pad,jar.z,[[.086,.019],[.086,0]],0x081819,Surface.shade,16);
  g.lathe(jar.x,pad,jar.z,[[.08,.025],[.086,.024],[.088,.029],[.096,.029],[.096,.018],[.074,.016]],brassEdge,brass,16);
  g.place(MIRROR_X+jar.z,pad+.083,CLOSET_Z-jar.x,Math.PI/2);
  feather(g);
}
