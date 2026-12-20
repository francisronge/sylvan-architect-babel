import {
  AdditiveBlending, BufferAttribute, BufferGeometry, Group, Matrix4, Mesh, PlaneGeometry,
  ShaderMaterial, Vector3, type PerspectiveCamera,
} from 'three';
import { CRIMSON_FORMAT, HEIGHT, PASSAGE_START, TAU, WELL, clamp, interval, randomSource, smooth } from './architecture';
import { print, textureCanvas, titleLines } from './gilding';
import { SYMBOLS } from './libraryText';
import { CATALOGUE_LIFT, floating } from './reading';
import type { Volume } from './volume';
import type { Materials } from './light';

const BURST=.5, RISE=1.9, FIRST_LETTER=RISE+.45, BEAT=.062;
export const ENTRANCE=FIRST_LETTER+BEAT*21+.545;

type Cell={x:number;y:number;order:number;letter:number;tx:number;ty:number};
function field(pen: CanvasRenderingContext2D) {
  const cells:Cell[]=[];
  for (let i=0;i<11;i++) for (let j=0;j<15;j++){
    const x=(i-5)*.016,y=(j-7)*.0198*CRIMSON_FORMAT;
    if(Math.hypot(x,y)<.074 || (Math.abs(x)>.053&&Math.abs(y)>.113))continue;
    cells.push({x:x+.127,y,tx:x+.127,ty:y,letter:0,order:-1});
  }
  let order=0;
  for(const {font,text,max,y} of titleLines) {
    pen.font=font;
    const length=pen.measureText(text).width;
    const factor=.229/1024*Math.min(1,max/length);
    for(let i=0;i<text.length;i++) {
      if (text[i]===' ')continue;
      const before=pen.measureText(text.slice(0,i)).width;
      const tx=.1265+(before+.5*pen.measureText(text[i]).width-length/2)*factor;
      const ty=(y<0?30-y:22-y)*HEIGHT*CRIMSON_FORMAT/1536;
      const distance=(c:Cell)=>c.order<0?Math.hypot(c.x-tx,c.y-ty):Infinity;
      const cell=cells.reduce((a,b)=>distance(a)<distance(b)?a:b);
      Object.assign(cell,{order:order++,tx,ty,letter:SYMBOLS.indexOf(text[i].toLowerCase())});
    }
  }
  return cells;
}

// The torrent is the original 340-letter spiral. Each symbol travels
// from a point in the shaft to a cell on the actual moving front board.
// Twenty-one of them settle into the two lines of the catalogue's title.
export function torrent(book: Volume, materials: Materials) {
  const group=new Group();
  const c=textureCanvas(640,640);
  c.textAlign='center';c.textBaseline='alphabetic';
  c.font='italic 500 100px "Crimson Pro", Georgia, serif';
  c.fillStyle='#fff';
  for (let i=0;i<SYMBOLS.length;i++) c.fillText(SYMBOLS[i],64+i%5*128,89+Math.floor(i/5)*128);
  const letters=print(c);
  const cells=field(c);
  const random=randomSource(2525);
  const pattern=new BufferGeometry();
  const corners:number[]=[],seeds:number[]=[],indices:number[]=[],targets:number[]=[],marks:number[]=[];
  for(let i=0;i<340;i++){
    const n=Math.floor(random()*SYMBOLS.length);
    const phase=random(),angle=random()*TAU,scale=random(),speed=random();
    const cell=cells[i];
    for(const [u,v] of [[0,0],[1,0],[1,1],[0,1]]){
      corners.push(u-.5,v-.5,n);
      seeds.push(phase,angle,scale,speed);
      if(cell)targets.push(cell.x,cell.y,cell.tx,cell.ty);
      else targets.push(.124,0,.124,0);
      marks.push(cell?.order??-2,cell?.letter??0);
    }
    const j=i*4;
    indices.push(j,j+1,j+2,j,j+2,j+3);
  }
  pattern.setAttribute('position',new BufferAttribute(new Float32Array(corners),3));
  pattern.setAttribute('seed',new BufferAttribute(new Float32Array(seeds),4));
  pattern.setAttribute('target',new BufferAttribute(new Float32Array(targets),4));
  pattern.setAttribute('mark',new BufferAttribute(new Float32Array(marks),2));
  pattern.setIndex(indices);
  const time={value:0},light={value:0},burst={value:0},cover={value:new Matrix4()};
  const plume=new ShaderMaterial({
    transparent:true,depthWrite:false,
    uniforms:{letters:{value:letters},time,cover},
    vertexShader:`
      attribute vec4 seed,target;
      attribute vec2 mark;
      uniform float time;
      uniform mat4 cover;
      varying vec2 v;
      varying float alpha,heat,y;
      void main(){
        float ft=max(0.,time-.25*seed.x)*(.8+.4*seed.w)*3.1;
        float start=2600.+1800.*fract(seed.y*123.481);
        float top=-170.+250.*pow(fract(seed.x*417.7),.8);
        float level=top+(start-top)*exp(-ft);
        float r=6.+86.*pow(seed.z,1.9);
        float angle=seed.y+ft*.55*(1.+40./(r+20.));
        float rad=r*(1.+.35*(1.-exp(-ft*.4)))*.007;
        vec3 source=vec3(cos(angle)*rad,(230.-level)*.007,sin(angle)*rad);
        float core=1.-min(1.,r/95.);
        float sz=(15.+13.*core*core+6.*(1.-seed.x))*.007;
        float delay=mark.x < -1. ? .44*seed.x : .16*seed.w;
        float k=smoothstep(1.+delay,1.65+delay,time);
        float e=k*k*(3.-2.*k);
        float strike=time-${FIRST_LETTER}-mark.x*${BEAT};
        float settle=smoothstep(.0,.5,strike);
        vec2 cell=mix(target.xy,target.zw,settle);
        vec3 world=(cover*vec4(cell,.04245,1.)).xyz;
        vec4 moving=viewMatrix*vec4(mix(source,world,e),1.);
        moving.z+=.149*sin(e*3.14159265);
        vec2 offset=position.xy*vec2(.73,1.);
        vec3 paper=mat3(viewMatrix)*mat3(cover)*vec3(offset,0.);
        moving.xyz+=mix(vec3(offset,0.),paper,e)*mix(sz,mix(.019,.023,settle),e);
        float letter=position.z;
        if(k>.4) {
          float tick=floor((time+seed.x)*(5.+seed.z*4.));
          letter=floor(fract(sin(seed.y*31.+tick*91.)*3187.47)*25.);
        }
        if(mark.x>=0.&&strike>0.)letter=mark.y;
        v=(position.xy+.5+vec2(mod(letter,5.),4.-floor(letter/5.)))/5.;
        y=position.y+.5;
        float fade=mark.x < -1. ? 1.-k : (mark.x<0. ? 1.-smoothstep(2.77+seed.z*.86,3.27+seed.z*.86,time) : 1.-smoothstep(.34,.51,strike));
        alpha=(1.-smoothstep(610.,2060.,level))*(.78+.22*core)*fade*mix(1.,.8+.2*sin(seed.y+time*7.),e*(1.-settle));
        heat=mix(1.15+.3*core,1.09,e);
        if(mark.x>=0.&&strike>0.)heat+=1.-settle;
        gl_Position=projectionMatrix*moving;
      }`,
    fragmentShader:`
      uniform sampler2D letters;
      varying vec2 v;
      varying float alpha,heat,y;
      void main(){
        float ink=texture2D(letters,v).r;
        vec3 gold=mix(vec3(.78,.55,.2),vec3(1.,.9,.6),smoothstep(.2,.85,y));
        gl_FragColor=vec4(gold*heat,alpha*ink);
      }`,
  });
  const storm=new Mesh(pattern,plume);
  storm.frustumCulled=false;
  const veil=new ShaderMaterial({
    transparent:true,depthWrite:false,blending:AdditiveBlending,
    uniforms:{light,burst,cover},
    vertexShader:`
      varying vec2 v;
      varying float forward;
      uniform mat4 cover;
      void main(){
        v=uv-.5;
        mat4 board=modelViewMatrix*cover;
        vec4 point=board*vec4(.126,0.,-.071,1.);
        forward=smoothstep(.03,.49,-point.z)*(1.-smoothstep(5.,18.,-point.z));
        // Even when seen edge-on or from behind, the halo is beyond
        // the farthest corner. It cannot slice diagonally through a board.
        float farEdge=.119*abs(board[0].z)+.174*abs(board[1].z)+.047*abs(board[2].z);
        point.z=min(point.z,(board*vec4(.126,0.,0.,1.)).z-farEdge-.002);
        point.xy+=position.xy*vec2(1.28,1.47);
        gl_Position=projectionMatrix*point;
      }`,
    fragmentShader:`
      varying vec2 v;
      varying float forward;
      uniform float light,burst;
      void main(){
        vec2 d=max(abs(v)-vec2(.065,.09),vec2(0.));
        float r=length(d);
        gl_FragColor=vec4(1.,.094+.077*burst,.021,light*forward*(.37*exp(-r*34.)+.71*exp(-r*14.)));
      }`,
  });
  const beam=new ShaderMaterial({
    transparent:true,depthWrite:false,blending:AdditiveBlending,
    uniforms:{burst},
    vertexShader:`
      varying vec2 v;
      void main(){
        v=uv-.5;
        vec4 point=viewMatrix*vec4(0.,.364,0.,1.);
        point.xy+=position.xy*vec2(2.58,4.94);
        gl_Position=projectionMatrix*point;
      }`,
    fragmentShader:`
      varying vec2 v;
      uniform float burst;
      void main(){
        float centre=exp(-v.x*v.x*33.-v.y*v.y*11.);
        float mist=exp(-v.x*v.x*13.-v.y*v.y*8.);
        gl_FragColor=vec4(1.,.082+.14*centre,.016,burst*(.66*centre+.24*mist));
      }`,
  });
  const quad=new PlaneGeometry();
  const shaft=new Mesh(quad,beam);
  for (const plate of [new Mesh(quad,veil),shaft]) {
    plate.frustumCulled=false;
    plate.renderOrder=1;
    group.add(plate);
  }
  storm.renderOrder=2;
  group.add(storm);
  const point=new Vector3();
  const centre=new Vector3(), hinge=new Vector3();
  // Lower the book on leaving the room. Summon it only on the walk
  // up to the rail. Crossing either threshold starts a flight that
  // finishes even if the reader stops walking or looks away.
  let distance=0,flight=1,destination=1;
  function follow(z:number,seconds:number,instant:boolean) {
    const next=Math.abs(z);
    const rail=WELL+.69;
    const goal=next>=PASSAGE_START?0:next<=rail?1:destination;
    if(goal!==destination){
      // Only count the part of a long frame spent past the threshold.
      seconds*=(next-(goal?rail:PASSAGE_START))/(next-distance);
      destination=goal;
    }
    distance=next;
    flight=instant?goal:clamp(flight+(goal?seconds/.9:-seconds/.55));
    return flight!==goal;
  }
  function show(eye: PerspectiveCamera,t: number,lift=0,taking=0) {
    const rise=smooth(flight);
    // The light gathers over the rail and fades as the reader takes
    // the catalogue or leaves it behind.
    const strength=(1-interval(taking,CATALOGUE_LIFT,.526))*interval(rise,.04,.78);
    group.visible=strength>.001;
    const clock=Math.min(ENTRANCE,t), elapsed=Math.max(0,clock-BURST);
    const u=clamp(elapsed/(RISE-BURST)), e=1-(1-u)**3;
    const delta=Math.sin(Math.PI*Math.min(1,u*1.15))*.047*(1-u);
    const flash=Math.exp(-elapsed/.26)*clamp(elapsed/.04);
    const after=Math.exp(-elapsed/1.1);
    const {group:binding}=book;
    const drift=Math.max(0,t-RISE);
    const source=floating(eye,drift,lift);
    cover.value.multiplyMatrices(eye.matrixWorld,source);
    if(!taking){
      cover.value.decompose(binding.position,binding.quaternion,binding.scale);
      // The book turns around its own centre, directly above the well.
      // Its origin is the hinge, which would describe a lopsided arc.
      if(u<1||rise<1){
        centre.set(.12,0,.012).applyMatrix4(cover.value);
        const reach=u<1?e**1.6:rise;
        centre.x*=reach;
        centre.z*=reach;
        centre.y=u<1?-1.4+(centre.y+1.4)*e+delta:centre.y-(centre.y+1.55)*(1-rise)**1.73;
        binding.rotateY(u<1?2.6*(1-u)**2.65:.89*(1-rise));
        hinge.set(.12,0,.012).applyQuaternion(binding.quaternion);
        binding.position.copy(centre).sub(hinge);
      }
      binding.updateMatrixWorld(true);
      cover.value.copy(binding.matrixWorld);
    }
    time.value=clock;
    const onset=interval(clock,0,BURST);
    burst.value=(.64*onset*after+1.14*flash)*(1-interval(clock,1.14,2.56))*strength;
    shaft.visible=burst.value>0;
    light.value=(.278+.26*after+flash+.074*Math.sin(drift*2.08)+.14*lift)*strength;
    binding.visible=clock>=BURST&&rise>0;
    storm.visible=clock<ENTRANCE;
    book.paint.uniforms.printed.value=clamp((t-FIRST_LETTER-.348)/1.284,-1,1);
    point.set(.124,0,.03).applyMatrix4(cover.value);
    materials.uniforms.litBook.value.copy(point);
    materials.uniforms.candle.value=(.56+.98*onset*after+3.1*flash+.14*Math.sin(drift*2.08)+.16*lift)*strength;
    return source;
  }
  return {group,follow,show,dispose(){
    group.removeFromParent();letters.dispose();pattern.dispose();plume.dispose();quad.dispose();veil.dispose();beam.dispose();
  }};
}
