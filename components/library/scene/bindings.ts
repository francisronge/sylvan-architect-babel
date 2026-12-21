import {
  InstancedBufferAttribute, InstancedMesh, Matrix4, Object3D, Quaternion, Vector3, Vector4,
} from 'three';
import {
  BOARDS, CASE, COLUMNS, DEPTH, HEIGHT, ROWS, SIDE, SLOTS, WALLS, WIDTH,
  bindingSetback, inscription, randomSource, slotKey, slotX, slotY, spineDies, wallPoint, type Slot,
} from './architecture.ts';
import { Joinery, Surface, type XYZ } from './joinery.ts';
import { MAP_SIZE, type Chart } from './irradiance.ts';
import type { Materials } from './light';

const DYES = [0x74362a, 0x244e3d, 0x6e4b31, 0x65412c, 0x2d493b, 0x1b3933,
  0x4a2525, 0x3f3831, 0x885331, 0x4b3623, 0x193b32, 0x613325, 0x334840,
  0x4a2021, 0x202d30, 0x965833, 0x77502b, 0x5c3822, 0x4e4024];

export function bookBlock(g: Joinery, thickness: number, height: number, depth: number) {
  const w = thickness / 2, d = depth / 2;
  const p = w - BOARDS;
  g.box(0, 0, 0, 2*p, height - .013, depth - .023, 0xe0c798, Surface.paper);
  for (const s of [-1, 1]) {
    g.box(s * (w - BOARDS/2),0,-.004,BOARDS,height,depth-.008,0x165244,Surface.leather);
  }
  return g.box(0, 0, d-.013, w*1.91, height-.008, .012, 0x332318, Surface.leather);
}

export function curvedSpine(g: Joinery, thickness: number, height: number, depth: number, colour: number, detail: number) {
  const w = thickness / 2, h = height / 2, d = depth/2;
  const rings = detail === 0 ? [[0,0],[1,0]] : [[0,-.004],[.012,.001],[.025,0]];
  if (detail) {
    if (detail > 1) for (const band of [.13,.302,.608,.854]) {
      rings.push([band-.019,0],[band-.008,.0022],[band+.008,.0022],[band+.019,0]);
    }
    rings.push([.975,0],[.988,.001],[1,-.004]);
  }
  const n = [1,5,12][detail];
  function point(x: number, y: number): XYZ {
    const u = x/n * 2 - 1;
    return [w*u,-h + rings[y][0]*height, d + rings[y][1] - (detail ? .009*u*u : 0)];
  }
  for (let y=1; y<rings.length; y++) for (let x=0; x<n; x++) {
    const a = rings[y-1][0], b = rings[y][0];
    g.quad(point(x,y-1),point(x+1,y-1),point(x+1,y),point(x,y),colour,Surface.spine,
      [[x/n,a],[(x+1)/n,a],[(x+1)/n,b],[x/n,b]]);
  }
  if (detail) {
    for (const y of [0,rings.length-1]) for (let x=0; x<n; x++) {
      const a=point(x,y), b=point(x+1,y), c: XYZ=[b[0],b[1],d-.015], e: XYZ=[a[0],a[1],d-.015];
      if (y) g.quad(a,b,c,e,colour,Surface.leather);
      else g.quad(b,a,e,c,colour,Surface.leather);
    }
  }
}

function binding(detail: number) {
  const g = new Joinery();
  const w = WIDTH-.002;
  if (detail) bookBlock(g,w,HEIGHT,DEPTH);
  curvedSpine(g,w,HEIGHT,DEPTH,0x245044,detail);
  return g.bake();
}

function batch(materials:Materials, geometry:ReturnType<Joinery['bake']>) {
  const mesh = new InstancedMesh(geometry, materials.books, SLOTS);
  const style = new InstancedBufferAttribute(new Float32Array(SLOTS * 4), 4);
  geometry.setAttribute('binding', style);
  const chart = new InstancedBufferAttribute(new Float32Array(SLOTS * 4),4);
  geometry.setAttribute('chart',chart);
  return {mesh,style,chart};
}

export function shelve(materials: Materials, detail: number, charts?: Chart[], animate=false) {
  const rand = randomSource(410), stamp = spineDies();
  const {mesh,style,chart}=batch(materials,binding(detail));
  const slotIndices = new Map<number,number>();
  const impressions: number[] = [];
  const temp = new Object3D();
  let index = 0;
  for (const wall of WALLS) for (let row=0; row<ROWS; row++) {
    let dye=0;
    for (let column=0; column<COLUMNS; column++) {
      const change = rand();
      if (column === 0 || change > .54) dye = DYES[Math.floor(rand()*DYES.length)];
      // One format throughout the Library. Vary the dye and the depth
      // of shelving, keeping the same sequence of spine inscriptions.
      const factor = .82 + rand()*.39;
      const warmth = (rand()-.5)*.08;
      const setback = (rand()-.5)*.006 + (rand()-.34)*.012;
      const angle = (rand()-rand())*.008;
      const p = wallPoint(wall,slotX(column),slotY(row),CASE+DEPTH/2+setback);
      temp.position.set(p.x,p.y,p.z);
      temp.rotation.set(0,-wall*SIDE+angle,0,'YXZ');
      temp.updateMatrix();
      mesh.setMatrixAt(index,temp.matrix);
      const rect=charts?.[WALLS.indexOf(wall)*ROWS+row];
      if (rect) chart.setXYZW(index,(rect.x+rect.w*column/COLUMNS)/MAP_SIZE,rect.y/MAP_SIZE,
        rect.w/COLUMNS/MAP_SIZE,rect.h/MAP_SIZE);
      const die = stamp({ wall, row, column });
      impressions.push(die);
      style.setXYZW(index,(dye>>16)*(factor+warmth)/255,((dye>>8)&255)*factor/255,(dye&255)*(factor-warmth)/255,die);
      slotIndices.set(slotKey({ wall, row, column }),index++);
    }
  }
  // Close bookcases have curved bindings. Split the instance arrays by
  // wall so an unseen case costs no vertices. The four views still share
  // the original arrays used to pull a book and look up its inscription.
  const count=detail?COLUMNS*ROWS:SLOTS;
  const cases=detail?WALLS.map((_,i)=>{
    const slice=(a:InstancedBufferAttribute)=>{
      const n=count*a.itemSize;
      return new InstancedBufferAttribute(a.array.subarray(i*n,(i+1)*n),a.itemSize);
    };
    const g=mesh.geometry.clone();
    g.setAttribute('binding',slice(style));
    g.setAttribute('chart',slice(chart));
    const wall=new InstancedMesh(g,materials.books,count);
    wall.instanceMatrix=slice(mesh.instanceMatrix);
    wall.computeBoundingSphere();
    wall.boundingSphere!.radius+=.08;
    return wall;
  }):[mesh];
  const dirty=(i:number)=>{cases[Math.floor(i/count)].instanceMatrix.needsUpdate=true;};
  const originals=mesh.instanceMatrix.array.slice();
  const saved=new Map<number,Slot>();
  const colours=style.array.slice();
  const dies=impressions.slice();
  // At the entrance only the gilding on saved books needs a fresh
  // exposure. Keep the very same tooling, curvature and light map.
  function glints(){
    const g=new Joinery();
    curvedSpine(g,WIDTH-.002,HEIGHT,DEPTH,0x245044,detail);
    const active=batch(materials,g.bake());
    active.mesh.visible=false;
    active.mesh.frustumCulled=false;
    active.mesh.count=0;
    return active;
  }
  const moving=animate?glints():undefined;
  let pulled: Slot | undefined;
  const indexOf=(s: Slot)=>slotIndices.get(slotKey(s))!;
  const reset=(s:Slot)=>{
    const i=indexOf(s);
    mesh.setMatrixAt(i,saved.has(i)?standAt(s,dies[i]):new Matrix4().fromArray(originals,i*16));
    dirty(i);
  };
  function reserve(slots: Slot[]) {
    for (let i=0; i<SLOTS; i++) style.setW(i,dies[i]);
    for (const s of slots) style.setW(indexOf(s),-2);
    for(const wall of cases)wall.geometry.attributes.binding.needsUpdate=true;
  }
  return {
    cases,reserve,glints:moving?.mesh,
    appearance(s: Slot) {
      const i=indexOf(s);
      return new Vector4(style.getX(i),style.getY(i),style.getZ(i),dies[i]);
    },
    lightAt(s:Slot) {
      return new Vector4().fromBufferAttribute(chart,indexOf(s));
    },
    at(s:Slot) {
      const i=indexOf(s);
      return saved.has(i)?standAt(s,dies[i]):new Matrix4().fromArray(originals,i*16);
    },
    fill(slots: Slot[], ids?:string[]) {
      const prior=Array.from(saved.values());
      saved.clear();
      style.array.set(colours);
      for(let i=0;i<dies.length;i++)dies[i]=impressions[i];
      for(let k=0;k<slots.length;k++){
        const s=slots[k],i=indexOf(s);
        const die=inscription(ids?.[k]??String(i));
        const rand=randomSource(44441+die*357673);
        const green=.30+rand()*.152;
        saved.set(i,s);
        dies[i]=128+die;
        style.setXYZW(i,.034+.068*rand(),green,green*(.59+.28*rand()),dies[i]);
      }
      for(const s of [...prior,...slots])reset(s);
      if(moving){
        const active=moving.mesh;
        active.count=0;
        for(const i of saved.keys()){
          const n=active.count++;
          active.instanceMatrix.copyAt(n,mesh.instanceMatrix,i);
          moving.style.copyAt(n,style,i);
          moving.chart.copyAt(n,chart,i);
        }
        active.instanceMatrix.needsUpdate=moving.style.needsUpdate=moving.chart.needsUpdate=true;
      }
      reserve([]);
    },
    pull(s: Slot | undefined, extension: number) {
      if (pulled) reset(pulled);
      if (s) {
        const i=indexOf(s);
        mesh.getMatrixAt(i,temp.matrix);
        temp.matrix.multiply(new Matrix4().makeTranslation(0,0,extension));
        mesh.setMatrixAt(i,temp.matrix);
        dirty(i);
      }
      pulled=s;
    },
  };
}

export function standAt(s: Slot,die=128) {
  const setback=bindingSetback(die);
  const p = wallPoint(s.wall,slotX(s.column),slotY(s.row),CASE+DEPTH/2+setback);
  return new Matrix4().compose(new Vector3(p.x,p.y,p.z),
    new Quaternion().setFromAxisAngle(new Vector3(0,1,0),-s.wall*SIDE+.011*Math.sin(die)), new Vector3(1,1,1));
}
