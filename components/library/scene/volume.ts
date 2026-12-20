import {
  BufferAttribute, BufferGeometry, CustomBlending, DynamicDrawUsage, Group, Matrix4, Mesh,
  ShaderMaterial, Vector3, Vector4,
} from 'three';
import { CRIMSON_FORMAT, BOARDS, DEPTH, HEIGHT, clamp, smooth } from './architecture.ts';
import { Joinery, Surface, type Finish, type XYZ } from './joinery.ts';
import { surfaceNormals } from './surfaceNormals.ts';
import type { Materials } from './light.ts';
import { CANT, LEAVES, REST_DISTANCE, SHOULDER, sewingHeight, type ReadingLayout } from './layout.ts';
export { CANT, HALF, LEAVES } from './layout.ts';

// The origin of the book is the point on the back of the binding nearest
// the reader at the shelf. X runs from spine to fore edge, Y up the spine.
// The recto board opens about Y. Neither board changes size as the book opens.
export const END = DEPTH - SHOULDER;
const FOOT = HEIGHT / 2;
const PAPER = FOOT - .006;
const CUT = END - .007;
const ANGLE = Math.PI / 2 - CANT;
const EDGE = .002;
const CLEARANCE = .014;

function board(front: boolean, catalogue: boolean) {
  const g = new Joinery();
  const h = FOOT, z = BOARDS, w = END, k = catalogue ? .002 : .0016;
  const leather = catalogue ? 0x651110 : 0x0a5947;
  const { foil, brass } = Surface;
  g.box(w*.5,0,z*.5,w-2*k,HEIGHT-2*k,z-.0003,leather,Surface.leather);
  const rim = (x: number, y: number, v: number) => [
    [x,-h+y,v],[w-x,-h+y,v],[w-x,h-y,v],[x,h-y,v],
  ] as XYZ[];
  const outline = [rim(k,k,0),rim(0,0,k),rim(0,0,z-k),rim(k,k,z)];
  for (let n=1;n<outline.length;n++) {
    const a=outline[n-1], b=outline[n];
    for (let i=0;i<4;i++) {
      const j=(i+1)%4;
      g.quad(a[i],a[j],b[j],b[i],leather,Surface.leather);
    }
  }
  // The blue channel selects the title die, the red channel the blind
  // tooling on the back, without carrying the title across to that board.
  g.quad(...outline[3] as [XYZ,XYZ,XYZ,XYZ], front?(catalogue?0x0000ff:0x000000):0xff0000,foil,
    [[0,0],[1,0],[1,1],[0,1]]);
  const inlay = .0046;
  for (const s of [-1,1]) {
    g.box(w/2,s*(h-inlay),.00002,w-.009,.00074,.00055,0xebba6b,brass);
    g.box(w/2+s*(w/2-inlay),0,.00002,.00074,HEIGHT-.009,.00055,0xebba6b,brass);
  }
  // The joint and a pair of blind rules mark where the cover flexes.
  for (const x of [.004,.007]) g.box(x,0,z,.00086,HEIGHT-.003,.00069,catalogue?0x4b100c:0x08342d,Surface.leather);
  const geometry=g.bake();
  // The boards and flexible sheets share a vertex layout.
  const chart=new BufferAttribute(new Float32Array(geometry.attributes.position.count*3),3);
  geometry.setAttribute('illumination',chart);
  if(!front){
    // Bake the reflection into the rear board. With identical winding,
    // both covers and the paper share a single graphics pipeline.
    geometry.scale(1,1,-1);
    const faces=geometry.index!.array;
    for(let i=0;i<faces.length;i+=3){
      const last=faces[i+2];
      faces[i+2]=faces[i+1];
      faces[i+1]=last;
    }
    // Keep the hide in its original coordinates on the mirrored board.
    for(let i=0;i<chart.count;i++)chart.setZ(i,-1);
  }
  return geometry;
}

type At = (u: number, v: number, out: Float32Array, i: number) => void;
type SurfacePatch = { first: number; w: number; h: number; at: At };

// Only the cloth hinge and leaves bend. Store the topology once and rewrite
// their vertex positions in place, without creating meshes between frames.
function sheets() {
  const patches: SurfacePatch[]=[];
  const indices: number[]=[], ink: number[]=[], uvs: number[]=[];
  function patch(w: number,h: number,colour: number,surface: Finish,at: At, vAt?: number[]) {
    const first=ink.length/4;
    patches.push({first,w,h,at});
    for (let j=0;j<=h;j++) for (let i=0;i<=w;i++) {
      ink.push((colour>>16)/255,((colour>>8)&255)/255,(colour&255)/255,surface);
      uvs.push(i/w,vAt?.[j] ?? j/h);
      if (i && j) {
        const a=first+(j-1)*(w+1)+i-1;
        indices.push(a,a+1,a+w+2,a,a+w+2,a+w+1);
      }
    }
    return first;
  }
  function bake(leading:number,trailing:number) {
    const loose=patches.filter(patch=>patch.first>=leading&&patch.first<=trailing);
    const p=new Float32Array(ink.length/4*3);
    const geometry=new BufferGeometry();
    const position=new BufferAttribute(p,3).setUsage(DynamicDrawUsage);
    geometry.setAttribute('position',position);
    geometry.setAttribute('pigment',new BufferAttribute(new Float32Array(ink),4));
    geometry.setAttribute('uv',new BufferAttribute(new Float32Array(uvs),2));
    geometry.setAttribute('illumination',new BufferAttribute(new Float32Array(p.length),3).setUsage(DynamicDrawUsage));
    geometry.setIndex(indices);
    const normals=surfaceNormals(geometry);
    return {
      geometry,
      update(turnOnly:boolean){
        for (const {first,w,h,at} of turnOnly?loose:patches) {
          let i=first*3;
          for (let y=0;y<=h;y++) for (let x=0;x<=w;x++,i+=3) at(x/w,y/h,p,i);
        }
        position.needsUpdate=true;
        normals();
        geometry.computeBoundingSphere();
      },
    };
  }
  return {patch,bake};
}

export function volume(materials: Materials, catalogue: boolean) {
  const group=new Group();
  const paint = new ShaderMaterial({
    vertexShader:materials.reading.vertexShader,fragmentShader:materials.reading.fragmentShader,
    defines:{READING:1,CATALOGUE:catalogue},side:materials.reading.side,
    uniforms:{...materials.uniforms,bindingWeight:{value:1},impression:{value:null},written:{value:0},
      spread:{value:null},inkWeight:{value:0},fan:{value:0},falling:{value:false},tabView:{value:new Vector3(0,0,1)},
      tabShadow:{value:Array.from({length:8},()=>new Vector4())},tabCount:{value:0},inRoom:{value:new Matrix4()},lightChart:{value:new Vector4()},edition:{value:new Vector4(0,0,0,-1)},printed:{value:1},fingers:{value:Array.from({length:24},()=>new Vector3(0,20,0))},bookLight:{value:1}},
  });
  // Cross the two levels of detail while the binding is seated. Keep
  // the ordinary depth test and write so the hand and the shelf lip
  // can still obscure the boards. Both hands have their own materials.
  if(!catalogue)paint.blending=CustomBlending;
  const front=new Mesh(board(true,catalogue),paint), rear=new Mesh(board(false,catalogue),paint);
  // The grip measures outwards from either board. Only the contact
  // frame reverses Z, since the mesh already faces out of the book.
  const back=new Group();
  back.scale.z=rear.scale.z=-1;
  back.add(rear);
  const {patch,bake}=sheets();
  let t=-1, turning=1, a=0, c=1, s=0, offset=0, ox=0, oz=0;
  const write=(out: Float32Array,i: number,x: number,y: number,z: number)=>{
    out[i]=ox+c*x-s*z;
    out[i+1]=y;
    out[i+2]=oz+s*x+c*z;
  };

  const dye=catalogue ? 0x631110 : 0x135c48;
  const ribs=[0,.012,.026,.097,.106,.11,.117,.13,.269,.28,.284,.293,.301,
    .596,.607,.612,.62,.628,.851,.862,.866,.874,.883,.974,.988,1];
  function binding(u: number, v: number,out: Float32Array,i: number,fold=0) {
    const f=u*2-1;
    const n=Math.round(v*(ribs.length-1));
    const welt=n===0 || n===ribs.length-1 ? -.003 : n===1 || n===ribs.length-2 ? .001
      : [5,10,15,20].includes(n) ? .0028 : [4,6,9,11,14,16,19,21].includes(n) ? .0016 : 0;
    const round=(.0115+welt*(catalogue?1.8:1))*(1-f*f*.8);
    // The leather continues over the shoulder and into the bevel of
    // each moving board. Use the same section to close the head and tail.
    const inset=fold*.0006, depth=BOARDS-.0025*fold;
    const x=-(1-fold)*round+inset*c-depth*s;
    const y=(ribs[n]-.5)*(HEIGHT-.0016*fold);
    write(out,i,x,y,f*(offset+inset*s+depth*c));
  }
  patch(24,ribs.length-1,dye,Surface.spine,binding,ribs);
  for (const end of [0,1]) {
    patch(1,ribs.length-1,dye,Surface.leather,(u,v,out,i)=>binding(end,v,out,i,u),ribs);
    patch(24,1,dye,Surface.leather,(u,v,out,i)=>binding(u,end,out,i,v));
  }

  // A held book opens a few leaves short of the marked spread. Bend
  // each row along a circular arc, led by the thumb at the lower corner.
  // The gutter keeps its steep arch while the outer paper straightens.
  // Straightening it at the fold would cut through the leaf underneath.
  function turnRow(u:number,v:number,j:number,layer:number,out:Float32Array,i:number){
    const x=out[i]-ox,z=out[i+2]-oz;
    const distance=z*c-x*s, rise=x*c+z*s;
    const lag=Math.sin(Math.PI*turning)*((.3-v)*.139+(2-j)*.009);
    const angle=Math.PI*smooth(clamp(turning+lag));
    const bend=Math.sin(angle*2)*.973;
    const arc=.5*bend*u;
    const chord=distance*(arc?Math.sin(arc)/arc:1);
    const direction=angle+arc-.5*bend;
    const root=(1-layer)*sewingHeight(s);
    const height=rise+(root-rise)*Math.sin(angle)**2*smooth(clamp(u/.5));
    // The packet rests on the right board. Separate the mirrored sheets
    // along its normal (+Z). The moving bisector would reverse their order
    // while the front cover is upright.
    const thickness=(.00034+2*layer*LEAVES)*(1-turning);
    write(out,i,height+chord*Math.sin(direction),out[i+1],-chord*Math.cos(direction));
    out[i+2]+=thickness;
  }

  const sheet=.00034/LEAVES;
  const segments=44, rows=8;
  let verso=0, recto=0, leading=0, trailing=0;
  let leafPoint: (u:number,v:number,depth:number,out:Float32Array,i:number)=>void;
  // The compressed edge of each signature stays stitched at the gutter.
  // Further out it can arch, slip and flare as the heavy boards separate.
  for (const side of [1,-1]) {
    const leaf=(u: number,v: number,thickness: number,out: Float32Array,i: number)=>{
      // Every loose sheet shares the exact same sewn vertices, even
      // in depth. A subpixel slit here catches the gold on the binding.
      if(!u&&!catalogue&&thickness<=3*sheet){
        write(out,i,sewingHeight(s),(v*2-1)*(PAPER-.0013-.010*s),0);
        return;
      }
      const arch=(.0093 * Math.sin(Math.PI * Math.pow(u,.63)) +
        .0013 * Math.sin(3*Math.PI*u) - .016 * Math.exp(-29*u)) * s;
      const roll = .0018*s*Math.sin(thickness*Math.PI*2+v)*Math.pow(u,7);
      // Rounding the spine leaves a shallow hollow on the opposite
      // edge. It relaxes as the two heavy halves settle onto the boards.
      const hollow=.0055*c*c*(1-thickness*thickness);
      const along = u*(CUT-s*(1-thickness)*.018-hollow) + roll;
      const z = (1-thickness)*(LEAVES+arch)+EDGE*s*(1-thickness)*Math.sin(v*Math.PI)*u;
      const fold = (1-thickness)*(CLEARANCE+.016*c)*s;
      const seam = catalogue?0:thickness*offset*s;
      const root = offset - (fold+seam)*Math.exp(-u*19);
      const y = (v*2-1)*(PAPER-(.0013+.010*s)*(1-thickness) + roll*.46);
      write(out,i,along*c+z*s,y,side*(root+along*s-z*c));
    };
    if(side===-1)leafPoint=leaf;
    // Three loose leaves rest on the compressed block. The exposed sheet
    // is always outermost, including when it catches up with the others.
    // Red encodes the side. Matching red and green identify the page that
    // carries the current spread. Blue distinguishes the underlying leaves.
    const page=side===1?0xffff00:0;
    const stack=side===1?0xff0000:0x00ff00;
    // Adjacent layers must bend at the same stations. Mismatched
    // subdivisions cut through one another at the steep inner fold.
    const base=patch(segments,rows,stack,Surface.vellum,(u,v,p,i)=>leaf(u,v,sheet*3,p,i));
    if(side>0)verso=base;
    for (let j=0;j<3;j++) {
      const depth=(2-j)*sheet;
      const lag=side>0 ? .222+.244*j : .082+.118*j;
      const hinge=new Float32Array(3);
      const face=patch(segments,rows,j===2?page:stack+85*(j+1),Surface.vellum,(u,v,p,i)=>{
        if(!u&&!v)leaf(0,0,depth,hinge,0);
        leaf(u,v,depth,p,i);
        if(!catalogue&&!paint.uniforms.falling.value){
          if(u&&side>0&&turning<1)turnRow(u,v,j,depth,p,i);
          return;
        }
        const curl=paint.uniforms.fan.value*lag;
        if(!curl)return;
        const angle=-side*curl*(.45+.49*u+.083*v+.079*Math.sin((u+.23*v)*Math.PI));
        const dx=p[i]-hinge[0],dz=p[i+2]-hinge[2];
        const cos=Math.cos(angle),sin=Math.sin(angle);
        p[i]+=dx*(cos-1)-dz*sin;
        p[i+2]+=dx*sin+dz*(cos-1);
        p[i+1]+=.0028*curl*u*u*(v-.55);
      });
      if(side>0&&j===0)leading=face;
      if(side>0&&j===2)trailing=face;
      if(side<0&&j===2)recto=face;
    }
    const cut=Array.from({length:15},(_,i)=>.5+side*i/28);
    patch(20,14,0xd8ba89,Surface.paper,(u,v,p,i)=>leaf(1,u,v,p,i),cut);
    for (const edge of [0,1]) patch(36,14,0xe0c391,Surface.paper,(u,v,p,i)=>leaf(u,edge,v,p,i),cut);
  }
  const leaves=bake(leading,trailing);
  const paper=new Mesh(leaves.geometry,paint);
  group.add(front,back,paper);
  if(catalogue) front.scale.y=back.scale.y=paper.scale.y=CRIMSON_FORMAT;

  // At each row the outer cuts of the turning packet block part of the
  // light above the two resting sheets. Project in the plane of the open
  // book. A high edge casts a broad penumbra, a low edge a narrow one.
  const light=leaves.geometry.getAttribute('illumination');
  const lifted=(f:number)=>f>0&&f<1;
  function shadow(page:number,edge:number,side:number) {
    if(!lifted(turning)){
      // A skipped turn can land directly on either end pose.
      const end=page+(rows+1)*(segments+1);
      for(let i=page;i<end;i++)light.setZ(i,0);
      return;
    }
    const p=leaves.geometry.getAttribute('position');
    for(let j=0;j<=rows;j++){
      const start=page+j*(segments+1),tip=edge+j*(segments+1)+segments;
      const tipX=p.getX(tip),tipZ=p.getZ(tip);
      const lift=c*(tipX-p.getX(start+segments))+s*(tipZ-p.getZ(start+segments));
      const weight=smooth(clamp(lift/.024));
      const margin=PAPER-Math.abs(p.getY(start));
      for(let i=start;i<=start+segments;i++){
        const dx=tipX-p.getX(i),dz=tipZ-p.getZ(i);
        const h=Math.max(.002,c*dx+s*dz);
        const distance=side*(c*dz-s*dx-.32*h);
        const blocked=.5+.5*distance/Math.sqrt(distance*distance+h*h*.59);
        const spill=.35*h/(h+margin+.005);
        light.setZ(i,weight*(1-spill)*blocked);
      }
    }
  }

  function open(fraction: number,leaf=1,falling=false) {
    const next=clamp(fraction);
    const changed=falling!==paint.uniforms.falling.value;
    if (next===t&&leaf===turning&&!changed) return;
    paint.uniforms.falling.value=falling;
    // The binding and both stacks are at rest while the fingers move
    // just the loose leaves. In free air both stacks can fan out.
    const turnOnly=!catalogue&&!changed&&next===t;
    t=next;
    const shade=!catalogue&&(lifted(leaf)||lifted(turning));
    turning=leaf;
    a=ANGLE*t;
    c=Math.cos(a); s=Math.sin(a);
    paint.uniforms.fan.value=falling?.88*Math.sin(t*Math.PI)
      :turning<1?smooth(clamp(t*4))*(1-smooth(clamp((turning-.9)*10))):t===1?0:Math.sin(t*Math.PI)**2;
    offset=LEAVES*c+CLEARANCE*s;
    ox=SHOULDER*c;
    oz=-LEAVES*s;
    front.position.set(ox-s*offset,0,oz+c*offset);
    back.position.set(ox+s*offset,0,oz-c*offset);
    front.rotation.y=-2*a;
    leaves.update(turnOnly);
    if(shade){
      shadow(verso,leading,1);
      shadow(recto,trailing,-1);
      light.needsUpdate=true;
    }
  }
  // Project the fully laid paper once per layout. That fixes the ink
  // in the fibres as they bend and registers it with the live type at rest.
  open(1);
  const openFront=front.position.clone();
  const flat=leaves.geometry.attributes.position.array.slice();
  let lastX=NaN,lastY=NaN,lastFold=NaN;
  function register(layout:ReadingLayout,width:number,height:number){
    const dx=(layout.centre-width/2)/layout.unit,dy=(height/2-layout.y)/layout.unit;
    const fold=(layout.fold-width/2)/layout.unit;
    if(dx===lastX&&dy===lastY&&fold===lastFold)return;
    lastX=dx;lastY=dy;lastFold=fold;
    const h=HEIGHT*(catalogue?CRIMSON_FORMAT:1);
    const ca=Math.cos(CANT),sa=Math.sin(CANT);
    for(let i=0;i<flat.length;i+=3){
      const x=ca*flat[i]-sa*flat[i+2],z=sa*flat[i]+ca*flat[i+2];
      const y=flat[i+1]*paper.scale.y;
      const k=REST_DISTANCE/(REST_DISTANCE-z);
      light.setXY(i/3,.5+((x+dx)*k-fold)/(2*.604*HEIGHT),.5+((y+dy)*k-dy)/(.905*h));
    }
    light.needsUpdate=true;
  }
  open(0);
  return {
    group,front,back,openFront,paint,open,register,
    edge(u:number,v:number,depth:number){
      const p=new Float32Array(3);
      leafPoint(u,v,depth,p,0);
      return new Vector3().fromArray(p).applyMatrix4(paper.matrixWorld);
    },
    illuminate(value: number) { paint.uniforms.bookLight.value=value; },
    dispose() {
      group.removeFromParent();
      for (const g of [front.geometry,rear.geometry,paper.geometry]) g.dispose();
      paint.dispose();
    },
  };
}
export type Volume=ReturnType<typeof volume>;
