import { DoubleSide, Matrix4, Mesh, ShaderMaterial } from 'three';
import { Joinery, Surface, type XYZ } from './joinery.ts';

// The split quill, measured from the lip of the inkwell. It stands in
// the well until the copyist takes it. Below the lip the bare shaft
// runs down to the nib.
// Where the copyist starts and stops, across the open spread and up from
// its foot, and how far the ink has come at any point beside that line.
export const WRITING={from:[.06,.85],to:[.76,.40],across:.95,down:.7444};
export const NIB=-.205;
const LENGTH=.321;
const along=(t:number,w=0):XYZ=>[.036*t+.058*t*Math.abs(t)+w,LENGTH*t-w*.4,-.058*t+Math.abs(w)*.64];

export function feather(g:Joinery,tip=0){
  const steps=12;
  for(let j=0;j<steps;j++){
    const a=j/steps,b=(j+1)/steps;
    const shaft=(t:number,side:number):XYZ=>{
      const [x,y,z]=along(t,side*(.0031-.00262*t));
      return [x,y,z+.0009];
    };
    g.quad(shaft(a,-1),shaft(a,1),shaft(b,1),shaft(b,-1),0xe6cc98,Surface.feather,[[0,.5],[0,.5],[0,.5],[0,.5]]);
  }
  for(const sign of [-1,1]){
    const vane=(t:number,cut=false)=>along(t+.128*(1-t)*Math.min(1,(t-.202)*31),
      (sign<0?-.034:.025)*Math.pow(Math.max(0,Math.sin(Math.PI*(t-.202)/.798)),.64)*(cut?.49:1));
    for(let i=0;i<32;i++){
      const a=.202+.798*i/32, b=.202+.798*(i+1)/32;
      g.quad(along(a),vane(a),vane(b,(i+sign*3)%9===1),along(b),sign<0?0xd3bd86:0xf1e6d3,
        Surface.feather,[[0,a],[1,a],[1,b],[0,b]]);
    }
  }
  if(tip)barrel(g,tip);
}

// In the hand the shaft is round, and its cut end shows the ink.
function barrel(g:Joinery,tip:number){
  const sides=8;
  const ring=(t:number,i:number):XYZ=>{
    const a=i/sides*Math.PI*2,[x,y,z]=along(t);
    const cut=Math.min(1,Math.max(.12,(t-tip)/.055)),r=(.0033-.0024*Math.max(0,t))*cut;
    return [x+r*Math.cos(a),y,z+r*Math.sin(a)];
  };
  const stations=[tip,tip+.012,tip+.03,tip+.055,-.06,0,.1,.2,.32,.5];
  for(let k=1;k<stations.length;k++)for(let i=0;i<sides;i++){
    const a=stations[k-1],b=stations[k];
    g.quad(ring(a,i+1),ring(a,i),ring(b,i),ring(b,i+1),k<3?0x24160f:0xe6cc98,Surface.feather,[[0,.5],[0,.5],[0,.5],[0,.5]]);
  }
}

// The point of the nib in the frame of the quill, and the direction of
// the shaft where the fingers hold it.
export const nib=()=>along(NIB);
export const shaftAt=(up:number)=>along(NIB+up/LENGTH);

export function quill(){
  const g=new Joinery();
  feather(g,NIB);
  const lip={value:-1};
  const material=new ShaderMaterial({side:DoubleSide,uniforms:{lip},
    vertexShader:`
      attribute vec4 pigment;
      varying vec3 ink, norm;
      varying vec2 coords;
      varying float height;
      void main(){
        height=position.y;
        ink=pigment.rgb;
        coords=uv;
        norm=normalMatrix*normal;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }
    `,
    fragmentShader:`
      varying vec3 ink, norm;
      varying vec2 coords;
      varying float height;
      uniform float lip;
      void main(){
        if(height<lip)discard;
        vec3 n=normalize(norm);
        if(!gl_FrontFacing)n=-n;
        // The same barbs as on the quill in the well, under the lamp
        // that lights the hand.
        float vane=coords.y*.91+coords.x*(.058-.035*coords.y);
        float barbs=sin(vane*1460.)*(1.-smoothstep(.0009,.0028,fwidth(vane)));
        vec3 base=ink*(.97+.03*barbs+.022*sin(vane*61.+4.*coords.x)-.16*coords.x);
        float key=.5+.5*dot(n,normalize(vec3(-.61,.74,.59)));
        gl_FragColor=vec4(base*mix(vec3(.72,.58,.41),vec3(1.09,1.01,.86),smoothstep(.15,.8,key)),1.);
      }
    `,
  });
  const mesh=new Mesh(g.bake(),material);
  mesh.matrixAutoUpdate=false;
  mesh.visible=false;
  return {mesh,place(m:Matrix4,below:number){lip.value=below;mesh.matrix.copy(m);mesh.matrixWorldNeedsUpdate=true;},
    dispose(){mesh.removeFromParent();mesh.geometry.dispose();material.dispose();}};
}
