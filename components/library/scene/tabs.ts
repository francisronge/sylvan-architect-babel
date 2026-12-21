import {
  Box3, BufferAttribute, BufferGeometry, DoubleSide, Mesh, ShaderMaterial, Vector3, type Matrix4, type PerspectiveCamera,
} from 'three';
import { clamp, interval, mix } from './architecture.ts';
import type { Volume } from './volume';
import type { ReadingLayout } from './layout';

// Keep the hit areas and the type native. The bookmark starts inside
// the leaves, along the foot of a single page or the edge of a spread.
type Label={button:HTMLButtonElement; paper:Box3; start:number; end:number; low:number; high:number; cloth:number; nameEnd:number};
const sections=20;
const pairs=4, maxTabs=2*pairs;

export function indexTabs(canvas:HTMLCanvasElement) {
  const tips=Array.from({length:pairs},()=>new Vector3());
  const pigment=new ShaderMaterial({
    uniforms:{tails:{value:false},tips:{value:tips}},
    side:DoubleSide,
    vertexShader:`
      attribute vec4 cut;
      attribute vec2 overlap;
      varying vec2 at;
      varying vec4 tab;
      void main(){
        tab=cut;
        at=overlap;
        gl_Position=projectionMatrix*vec4(position,1.);
      }
    `,
    fragmentShader:`
      varying vec4 tab;
      varying vec2 at;
      uniform bool tails;
      uniform vec3 tips[4];
      const float notch=6.5;
      float sat(float a){return clamp(a,0.,1.);}
      float line(float x, float size){return 1.-smoothstep(size,size+1.,abs(x));}
      void main(){
        float x=tab.x, y=tab.y, length=tab.z;
        float border=min(y,1.-y);
        float grain=fract(52.98*fract(dot(gl_FragCoord.xy,vec2(.06711,.00584))));
        float fibre=sin(y*133.+grain*.9)*.011+sin(x*3.6+y*27.)*.008;
        float bite=sat(x*.099);
        float edge=length-x;
        bool behind=at.y>0.;
        if(tails){
          // A shallow V follows the double stitched hem.
          edge-=notch*2.*border;
          if(edge<0.)discard;
        }
        vec3 stock=mix(vec3(.948,.881,.74),vec3(.841,.765,.604),y*y*.88);
        float rule=tails ? line(edge-3.4,.08)+.48*line(edge-5.2,.06) : line(edge-5.,.25)+line(edge-7.,.12);
        if(tab.w>.5){
          stock=tab.w<1.5?vec3(.027,.268,.209):vec3(.485,.135,.071);
          stock*=.94+.085*sin(x*3.7+y*89.)+.064*cos(y*126.-x*.88);
          stock+=vec3(.72,.52,.24)*(.36*rule+.38*line(border*35.-2.,.04));
        }else{
          stock*=1.-.19*rule-.041*cos(x*.09);
          if(tails){
            if(behind)stock*=vec3(.99,.977,.941);
            stock*=1.-.16*line(border*35.-1.55,.08);
          }
        }
        stock+=fibre+.039*(grain-.5);
        if(tails){
          stock*=.39+.61*smoothstep(10.,27.,x);
          stock*=1.-.024*cos(12.7*y+.032*x);
          stock+=.04*exp(-pow(abs(x-29.)*.149,2.));
        }else{
          stock*=.29+.71*smoothstep(3.,17.,x);
          stock+=.062*exp(-(x-19.)*(x-19.)*.0222);
        }
        stock*=.88+.12*sin(1.19+3.1*x/length);
        stock+=.043*smoothstep(.85,1.,bite);
        stock*=1.-.26*line(35.*(1.-y),.5)-.25*line(edge,.28);
        stock+=.14*line(35.*y,.34);
        if(behind){
          // A long strip peeks out between two shorter ones. Each lip casts
          // its own soft shadow, leaving the gap between them in light.
          float nearest=1000.;
          for(int i=0;i<4;i++){
            float dx=abs(at.x-tips[i].x-1.5)-tips[i].y;
            float dy=at.y-tips[i].z-2.1+notch*sat(-dx/max(1.,tips[i].y));
            vec2 d=max(vec2(dx,dy),vec2(0.));
            nearest=min(nearest,dot(d,d));
          }
          stock*=1.-.48*exp(-sqrt(nearest)*.38);
        }
        gl_FragColor=vec4(stock,1.);
      }`,
  });
  const geometry=new BufferGeometry();
  const count=(sections+1)*2*maxTabs;
  const position=new BufferAttribute(new Float32Array(count*3),3);
  const cut=new BufferAttribute(new Float32Array(count*4),4);
  geometry.setAttribute('position',position);
  geometry.setAttribute('cut',cut);
  const overlap=new BufferAttribute(new Float32Array(count*2),2);
  geometry.setAttribute('overlap',overlap);
  const indices:number[]=[];
  for(let i=0;i<count;i+=2) {
    if((i/2)%(sections+1)===sections)continue;
    indices.push(i,i+1,i+2,i+1,i+3,i+2);
  }
  geometry.setIndex(indices);
  const mesh=new Mesh(geometry,pigment);
  mesh.frustumCulled=false;
  mesh.visible=false;
  const labels:Label[]=[];
  const screen=new Box3();
  let dirty=true;
  function measure(layout:ReadingLayout,projecting:boolean) {
    labels.length=0;
    const folio=canvas.parentElement!.querySelector<HTMLElement>('.lib-folio');
    if(!folio)return;
    const buttons=folio.querySelectorAll<HTMLButtonElement>('.lib-ribbons button');
    // Read once in the open book's coordinates, also on a mid-turn
    // resize. The director applies this frame's transform after placement.
    if(projecting){
      folio.style.transform='';
      for(const button of buttons)button.style.removeProperty('--tab-scale');
    }
    const box=canvas.getBoundingClientRect();
    // The camera applies a close-up after placing the stock. Measure
    // unscaled label coordinates if the user is inspecting a saved page.
    const turning=folio.hasAttribute('inert');
    const frame=turning?box:folio.getBoundingClientRect();
    const scale=turning?1:box.width/frame.width;
    const name=canvas.ownerDocument.createRange();
    for(const button of buttons) {
      const b=button.getBoundingClientRect();
      name.selectNodeContents(button);
      const ink=name.getBoundingClientRect();
      const length=layout.single?b.height:b.width;
      const nameEnd=length?clamp((layout.single?ink.bottom-b.top:ink.right-b.left)/length):1;
      const paper=new Box3();
      paper.min.set((b.left-frame.left)*scale-layout.centre,(b.top-frame.top)*scale-layout.y,0);
      paper.max.set((b.right-frame.left)*scale-layout.centre,(b.bottom-frame.top)*scale-layout.y,0);
      const cloth=button.classList.contains('lib-negative')?2:button.classList.contains('lib-positive')?1:0;
      labels.push({button,paper,start:0,end:0,low:0,high:0,cloth,nameEnd});
    }
    dirty=false;
  }
  function place(book:Volume,eye:PerspectiveCamera,layout:ReadingLayout,width:number,height:number,opening:number,catalogue:boolean,projection?:Matrix4) {
    const moving=opening<1;
    const phone=layout.single;
    if(dirty)measure(layout,!!projection);
    // The label can tilt in perspective while the catalogue unfolds.
    // Use its projected bounds just as getBoundingClientRect would.
    for(const label of labels){
      screen.copy(label.paper);
      if(projection)screen.applyMatrix4(projection);
      const {min,max}=screen;
      label.start=phone?min.y+layout.y:min.x+layout.centre;
      label.end=phone?max.y+layout.y:max.x+layout.centre;
      label.low=phone?min.x+layout.centre:min.y+layout.y;
      label.high=phone?max.x+layout.centre:max.y+layout.y;
    }
    const focal=.5*height*eye.projectionMatrix.elements[5];
    let i=0;
    const ratio=canvas.width/width;
    const ink=book.paint.uniforms;
    const heldEdge=!phone&&!catalogue;
    const stagger=layout.paired&&labels.length===maxTabs;
    pigment.uniforms.tails.value=stagger;
    const screenX=(p:Vector3)=>width*.5-focal*p.x/p.z;
    // The book is still coming closer when the first ribbons appear.
    // Use its projected corners so the ends sewn in never leave the book.
    const inner=phone?screenX(book.edge(.024,0,0)):0;
    const outer=phone?screenX(book.edge(.99,0,0)):0;
    const atFoot=(x:number)=>mix(.024,.99,clamp((x-inner)/Math.max(1,outer-inner)));
    // On a very short spread the touch targets are taller than the
    // distance between the top corner and the supporting thumb.
    const pairedRows=stagger&&!phone;
    const first=pairedRows?labels[0].low:0;
    const last=pairedRows?labels[maxTabs-1].high:0;
    const insetTop=pairedRows?Math.max(0,layout.y-layout.leafHeight*.44-first):0;
    const insetFoot=pairedRows?Math.max(0,last-layout.y-layout.leafHeight*.305):0;
    const gather=(y:number)=>last>first?y+mix(insetTop,-insetFoot,(y-first)/(last-first)):y;
    let shown=0;
    for(const [number,label] of labels.entries()){
      const {button,start,end,low,high,cloth}=label;
      // The right hand slides down the fore edge. On a short spread
      // the fifth ribbon shares the first one's row. Time the pair by
      // height so both tips clear the fingers before the ink appears.
      const rowEnd=pairedRows?Math.max(high,labels[pairs+number%pairs].high):high;
      const lower=(rowEnd-layout.y)/layout.leafHeight;
      const delay=catalogue?0:phone?.096*interval(number/Math.max(1,labels.length-1),.18,.93)
        :.18*interval(lower,-.11,.4);
      const startAt=.79+delay;
      const phase=(opening-startAt)/Math.min(.111,1-startAt);
      const slide=interval(phase,0,.847);
      if(!slide){
        button.style.setProperty('--tab-ink','0');
        continue;
      }
      const centre=(low+high)*.5;
      const v=phone?0:clamp(.5-(gather(centre)-layout.y)/layout.leafHeight);
      const long=stagger&&number>=pairs;
      const neck=(high-low)*(long?.408:stagger?.467:.5);
      const thread=phone?clamp(centre-(long?7:1),inner+neck,outer-neck):centre;
      // Thread the ribbons through separate leaves, leaving the back
      // of the page block free for the reader's supporting fingers.
      const layer=(number+.7)/(labels.length+.4);
      const depth=phone?.17+.75*layer:layer*(heldEdge?.6:1);
      const flex=heldEdge?.032*interval(lower,.24,.38):0;
      const root=book.edge(phone?atFoot(thread):1,v,depth);
      const edge=phone?height*.5+focal*root.y/root.z:screenX(root);
      const buried=phone?Math.max(10,layout.leafHeight*.023):stagger?11:5;
      const inset=Math.min(edge-buried,start-2);
      const span=end-inset;
      const chamfer=stagger?1.2:Math.min((high-low)*.215,8);
      // Along the foot of the book even a single strip can span the
      // curve of the gutter. Seat both corners in the chosen leaf.
      const corners=phone?[thread-neck,thread+neck].map(x=>
        Math.min(root.z,book.edge(atFoot(x),0,depth).z)):null;
      const lip=inset+span*slide;
      // The visible part starts at a different depth for every leaf.
      // Fit the whole inscription to that part as it unfolds, including
      // the second row of bookmarks peeking out below the first.
      if(moving){
        const extent=Math.max(1,end-start);
        const exposed=clamp((lip-start)/Math.min(extent,extent*label.nameEnd+9));
        button.style.setProperty('--tab-scale',String(exposed));
        button.style.setProperty('--tab-ink',String(interval(exposed,.14,.56)));
      }else{
        button.style.removeProperty('--tab-scale');
        button.style.removeProperty('--tab-ink');
      }
      const thickness=(high-low)*.499;
      if(stagger&&!long)tips[number].set(centre,thickness,lip);
      // The buried end casts no shadow on the exposed paper.
      const reach=Math.max(0,lip-edge)*.5;
      const centreLine=edge+reach;
      const shadow=ink.tabShadow.value[shown++];
      if(reach)shadow.set(phone?thread:centreLine,
        height-(phone?centreLine:centre)-2.3,phone?neck:reach,phone?reach:thickness).multiplyScalar(ratio);
      else shadow.set(-100,-100,0,0);
      for(let j=0;j<=sections;j++){
        const x=j===sections?span:(span-chamfer)*j/(sections-1);
        const along=inset+x*slide;
        const fraction=clamp((along-edge)/Math.max(1,end-edge));
        // Only the exposed tip flexes. The hidden end stays pinched under
        // the leaves, which occlude it with the same depth test as the hand.
        const lift=phone?.041*fraction*fraction*(3-2*fraction)
          :.0024*Math.sin(fraction*3.84)-.0036*fraction*fraction;
        // Curl the lowest tips over the knuckle in the first 5 cm.
        const out=(along-edge)*(-root.z/focal);
        const widen=phone?interval(along,edge-3,start+7):interval(out,0,.071);
        for(let k=0;k<2;k++){
          const cutback=j===sections?chamfer:0;
          const tip=mix(low+.65+cutback,high-.65-cutback,k);
          const across=mix(phone?thread+(2*k-1)*neck:gather(tip),tip,widen);
          const z=mix(corners?.[k]??root.z,root.z,widen)+lift+flex*interval(out,0,.05);
          const pixel=-z/focal;
          const X=phone?across:along,Y=phone?along:across;
          position.setXYZ(i,(X-width*.5)*pixel,(height*.5-Y)*pixel,z);
          overlap.setXY(i,across,long?along:0);
          cut.setXYZW(i++,x,k,span,cloth);
        }
      }
    }
    ink.tabCount.value=shown;
    geometry.setDrawRange(0,sections*6*shown);
    position.needsUpdate=cut.needsUpdate=overlap.needsUpdate=true;
    mesh.visible=i>0;
  }
  return {mesh,place,invalidate(){dirty=true;},dispose(){
    geometry.dispose(); pigment.dispose(); mesh.removeFromParent();
  }};
}
