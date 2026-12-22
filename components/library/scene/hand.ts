import {
  Bone, Group, Matrix4, Quaternion, ShaderMaterial, SkinnedMesh, Vector3, type PerspectiveCamera,
} from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { sleeve } from './sleeve.ts';
import { arm } from './arm.ts';
import { signet } from './signet.ts';
import type { Materials } from './light';
import type { Volume } from './volume';

// Blender rest frame, relative to the wrist. Local +Y runs along the palm,
// +X toward the little finger, +Z out of the back of the hand. The left
// hand mirrors the same joint limits, poses and skin weights.
export type Digits = readonly number[];
export type Grasp = { position: Vector3; rotation: Quaternion; digits: Digits; cup?: number };

// Centres of the pads in the local frame of each last phalanx, measured
// on the rest mesh. They turn with the tips when the fingers curl.
const pads=[
  new Vector3(-.00548,.01836,-.01320),new Vector3(-.00166,.01734,-.01413),
  new Vector3(.00241,.01870,-.01257),new Vector3(.00644,.01792,-.01197),
  new Vector3(.00623,.01276,-.00904),
];

// The bound half of the volume, in the local frame of each board.
const lighting=`
  uniform mat4 front, back;
  const vec3 centre=vec3(.1145,0.,-.01575);
  const vec3 extent=vec3(.1145,.176,.02075);
  const vec3 key=normalize(vec3(-.61,.74,.59));
  varying vec3 base, local, normalAt, point, bed;
  varying float dorsal, occlusion, shadow;
`;

const vertexShader=`
  #include <common>
  #include <skinning_pars_vertex>
  attribute vec3 color;
  ${lighting}
  uniform float cuffLift;
  uniform vec3 fingers[24], knuckles[10], towardElbow[2];
  // Follow the cone from the skin to the warm light above the shelf.
  // As it broadens past the fore edge the shadow softens on the palm.
  float blocked(mat4 board,vec3 origin,vec3 ray){
    vec3 p=(board*vec4(origin,1.)).xyz-centre;
    vec3 stepToLamp=mat3(board)*ray;
    float cover=0.;
    float t=.005;
    for(int j=0;j<6;j++){
      vec3 d=abs(p+t*stepToLamp)-extent;
      float edge=max(d.x,max(d.y,d.z));
      float penumbra=.002+.35*t;
      cover=max(cover,1.-smoothstep(-penumbra,penumbra,edge));
      t*=2.;
    }
    return cover;
  }
  // The middle joint can sit two centimetres outside a straight
  // line through a bent finger. Follow both sides of the bend.
  float shadeFrom(vec3 a,vec3 b,vec3 n,float nearWidth,float farWidth){
    vec3 along=b-a;
    float t=clamp(-dot(a,along)/max(.000001,dot(along,along)),0.,1.);
    vec3 v=a+t*along;
    float d=max(.0001,length(v));
    float facing=smoothstep(-.24,.76,dot(v,n)/d);
    float width=mix(nearWidth,farWidth,t);
    return facing*(1.-smoothstep(.76*width,3.29*width,d));
  }
  // Measure the nail in its own rest plane. The third coordinate
  // distinguishes the face of the nail from the fleshy pad behind it.
  vec3 nail(vec3 origin,vec3 across,vec3 along){
    vec3 offset=position*1000.-origin;
    return vec3(dot(offset,across),dot(offset,along),dot(normal,normalize(cross(across,along))));
  }
  void main(){
    #include <skinbase_vertex>
    #include <beginnormal_vertex>
    #include <skinnormal_vertex>
    #include <begin_vertex>
    #include <skinning_vertex>
    dorsal=smoothstep(-.46,.57,normal.z);
    base=color;
    // Distance above the shirt in the bent skeleton. The wrist turns
    // inside the cuff, which shades only the last few millimetres.
    int hand=determinant(mat3(modelMatrix))<0.?0:1;
    float gap=.012+(hand==0?cuffLift:0.)-dot(transformed,towardElbow[hand]);
    base*=1.-vec3(.71,.82,1.06)*exp(-max(0.,gap)*127.);
    local=position;
    // The first skin influence identifies each last phalanx.
    int tip=int(skinIndex.x);
    if(tip==3)bed=nail(vec3(-73.1372,88.2251,-55.6732),vec3(.0200,.1036,.0802),vec3(-.0161,.0798,-.0737));
    else if(tip==6)bed=nail(vec3(-33.2392,163.8833,-33.1938),vec3(.1694,.0376,-.0091),vec3(-.0073,.0896,-.0828));
    else if(tip==9)bed=nail(vec3(9.2275,173.1664,-31.2689),vec3(.1701,-.0099,-.0115),vec3(.0103,.1037,-.0690));
    else if(tip==12)bed=nail(vec3(41.6288,160.8548,-26.2738),vec3(.1864,-.0254,-.0221),vec3(.0231,.0860,-.0884));
    else if(tip==15)bed=nail(vec3(59.8620,127.9095,-26.6585),vec3(.2074,-.0768,-.0274),vec3(.0479,.1108,-.0985));
    else bed=vec3(0.,-3.,-1.);
    point=(modelMatrix*vec4(transformed,1.)).xyz;
    normalAt=mat3(modelMatrix)*objectNormal;
    // Contact darkens the web and the sides of the curled fingers.
    // The mirrored rig owns the first five pad segments on the book.
    int offset=hand*12;
    vec3 outwards=normalize(normalAt);
    vec3 lamp=key*mat3(viewMatrix);
    vec3 origin=point+.0015*outwards;
    shadow=max(blocked(front,origin,lamp),blocked(back,origin,lamp));
    occlusion=0.;
    for(int f=0;f<5;f++){
      // A finger only receives shadows from the other digits.
      if(tip>0 && (tip-1)/3==f)continue;
      int i=offset+f*2;
      vec3 a=fingers[i]-point;
      vec3 k=knuckles[hand*5+f]-point;
      vec3 b=fingers[i+1]-point;
      float hinge=f==0?.0122:.0104;
      float cover=max(shadeFrom(a,k,outwards,f==0?.0168:.0132,hinge),
                      shadeFrom(k,b,outwards,hinge,f==0?.0096:.0087));
      occlusion+=cover*(1.-occlusion);
    }
    gl_Position=projectionMatrix*viewMatrix*vec4(point,1.);
  }
`;

const fragmentShader=`
  uniform sampler2D detail;
  ${lighting}
  uniform mat4 toShelf;
  uniform float nearBook, bookLight;
  float box(vec3 p){
    vec3 d=abs(p-centre)-extent;
    return length(max(d,0.));
  }
  void main(){
    vec3 n=normalize(mat3(viewMatrix)*normalAt);
    vec3 eye=normalize(mat3(viewMatrix)*(cameraPosition-point));
    vec3 soft=normalize(vec3(.76,.4,-.41));
    // A warm key at the knuckles and a cool edge from the well, as on
    // the face. Let the paper throw a little light back under the thumb.
    float incidence=dot(n,key);
    float steep=smoothstep(.102,.467,incidence);
    float wrap=smoothstep(-.72,1.14,incidence);
    float bounce=smoothstep(.15,.95,dot(n,soft));
    float facing=abs(dot(n,eye));
    float rim=pow(max(0.,1.-facing),3.);
    vec2 chart=(local.xy+vec2(.078,.029))/vec2(.152,.218);
    vec3 mark=texture2D(detail,chart).rgb-.5;
    vec3 tint=(base-vec3(.788,.494,.349))*vec3(.448,.576,.555);
    // The two sides share a chart in the rest pose. The palm folds
    // into the grip. The extensor ridges stay on the back of the hand.
    tint+=mix(mark.b,mark.r,dorsal)*vec3(.306,.345,.313);
    tint+=mark.g*vec3(.045,-.020,-.023)*dorsal;
    // Use the same paper white as the portrait. A firmer plane of
    // colour at the turn of the thumb keeps its silhouette legible.
    vec3 paper=vec3(.993,.852,.788);
    float plane=.578*wrap+.422*steep;
    // Diffuse light under the thumb reaches the whole hollow of the
    // palm. Keep the darker accents at contact and between the digits.
    float hollow=(1.-dorsal)*(1.-smoothstep(.062,.112,local.y));
    vec3 umber=vec3(.663,.399,.365)+vec3(.071,.105,.091)*hollow;
    vec3 lit=mix(umber,paper,plane);
    lit*=mix(vec3(.996,.952,.913),vec3(.99,.917,.87),dorsal);
    float light=pow(max(0.,dot(n,normalize(eye+key))),19.);
    vec3 skin=lit+tint+vec3(.063,.102,.13)*bounce*(.45+.55*rim);
    skin+=light*vec3(.034,.036,.046)*(.41+.59*dorsal);
    // A soft cuticle and the sliver of light along the trimmed tip.
    vec2 uv=bed.xy;
    uv.x*=1.+.071*uv.y;
    vec2 dist=abs(uv);
    dist.y*=1.-.047*uv.y;
    float radius2=dot(dist,dist);
    float arc=sqrt(radius2-.966*dist.x*dist.x*dist.y*dist.y/max(.00001,radius2));
    float aa=clamp(fwidth(arc)*.69,.015,.194);
    if(bed.z>.172&&arc<1.56){
      float side=smoothstep(.172,.696,bed.z);
      float nail=side*(1.-smoothstep(.94-aa,1.+aa,arc));
      float tip=smoothstep(.56,.98,uv.y+.26*uv.x*uv.x);
      float cut=exp(-abs(arc-.988)/(aa+.026))*side*(1.-smoothstep(.17,.83,uv.y));
      skin*=1.-cut*vec3(.078,.139,.121);
      vec2 glint=(uv-vec2(-.27+.42*n.x,.17+.25*n.y))*vec2(5.96,2.75);
      float spark=exp(-dot(glint,glint))*(.21+.79*wrap);
      skin+=nail*(vec3(.008,-.007,-.004)+vec3(.042,.079,.091)*tip+vec3(.086,.111,.124)*spark);
    }
    skin+=vec3(.075,.083,.084)*rim*smoothstep(-.08,.79,n.y);
    skin*=1.-vec3(.184,.243,.266)*nearBook*shadow*(.52+.48*wrap);
    skin*=1.-vec3(.241,.317,.304)*occlusion;
    float edge=min(box((front*vec4(point,1.)).xyz),box((back*vec4(point,1.)).xyz));
    skin+=nearBook*vec3(.124,.134,.115)*exp(-17.*edge)*(1.-wrap);
    skin*=1.-nearBook*vec3(.242,.329,.312)*exp(-93.*edge);
    // Light from above is cut off where the fingers curl into the
    // narrow gap under the rail. The hand brightens as it comes free.
    vec3 shelf=(toShelf*vec4(point,1.)).xyz;
    float shade=smoothstep(-.106,-.012,shelf.x)*smoothstep(.075,.188,shelf.y);
    skin*=1.-vec3(.47,.51,.49)*shade;
    skin*=.875+.125*smoothstep(-.006,.025,local.y);
    // The binding and the fingertips leave the recess together.
    skin*=.89*(1.-vec3(.147,.190,.216)*(1.-bookLight));
    // A fine ink line around convex silhouettes. A crease inside the
    // hand can face away just as sharply, so soften the line there.
    vec3 dx=dFdx(point),dy=dFdy(point);
    float bend=dot(dFdx(normalAt),dx)+dot(dFdy(normalAt),dy);
    float shape=bend/max(.000000001,dot(dx,dx)+dot(dy,dy));
    float silhouette=smoothstep(-6.,39.,shape);
    float line=1.-smoothstep(.036,.169+.4*min(.35,fwidth(facing)),facing);
    skin=mix(skin,vec3(.172,.086,.124),(.095+.391*silhouette)*line);
    gl_FragColor=vec4(skin,1.);
  }
`;

// FileLoader shares a pending URL across loads. Give each visit its
// own request so a cancelled opening cannot hold up the next one.
export async function loadHand(signal:AbortSignal) {
  const response=await fetch('/library/hand.glb',{signal});
  if(!response.ok)throw new Error('The hand model could not be loaded.');
  return new GLTFLoader().parseAsync(await response.arrayBuffer(),'/library/');
}

export function bindHands(model:{scene:Group},materials:Materials) {
  const shade=Array.from({length:24},()=>new Vector3(0,20,0));
  const knuckles=Array.from({length:10},()=>new Vector3(0,20,0));
  const uniforms={
    detail:materials.uniforms.skin,front:{value:new Matrix4()},back:{value:new Matrix4()},nearBook:{value:0},
    toShelf:{value:new Matrix4()},fingers:{value:shade},knuckles:{value:knuckles},
    bookLight:{value:1},cuffLift:{value:0},towardElbow:{value:[new Vector3(),new Vector3()]},
  };
  const skin=new ShaderMaterial({uniforms,vertexShader,fragmentShader});
  function rig(left: boolean) {
    const root=left ? clone(model.scene) : model.scene;
    const mesh=root.getObjectByName('palm') as SkinnedMesh;
    const digit: Bone[]=[];
    for (let f=1;f<=5;f++) for (let k=1;k<=3;k++) digit.push(root.getObjectByName('digit'+f+'_'+k) as Bone);
    mesh.material=skin;
    // The glTF bounds enclose the moving fingers. Use them for culling
    // and sorting without skinning the whole mesh on the first reach.
    mesh.boundingSphere=mesh.geometry.boundingSphere!.clone();
    const wrist=new Group();
    if (left) root.scale.x=-1;
    const side=left?-1:1;
    const cuff=sleeve(materials,side,uniforms.bookLight);
    wrist.add(root,cuff.mesh);
    // Millimetres in the hand's rest frame, from the thumb to the
    // little finger. Cup the palm by turning the metacarpals around
    // the wrist, keeping each one at its original length.
    const arch=left?[
      [-4.052, -4.402, -5.368],
      [3.435, .979, 6.792],
      [-3.41, -.072, -1.783],
      [2.778, -.643, 2.385],
      [1.709, -1.036, -2.773],
    ].map((delta,finger)=>{
      const base=digit[finger*3];
      const rest=base.position.clone();
      const closed=rest.clone().addScaledVector(new Vector3().fromArray(delta),.001);
      return {base,rest,closed,length:rest.length()};
    }):[];
    function articulate(digits: Digits,cup=0) {
      for(const {base,rest,closed,length} of arch){
        if(cup)base.position.lerpVectors(rest,closed,cup).setLength(length);
        else base.position.copy(rest);
      }
      digit.forEach((joint,i)=>joint.rotation.set(digits[i*3] || 0,digits[i*3+1] || 0,digits[i*3+2] || 0,'XYZ'));
    }
    const solve=arm();
    const forearm=mesh.skeleton.getBoneByName('forearm')!;
    const towardElbow=uniforms.towardElbow.value[left?0:1];
    const rest=new Vector3(0,-1,0);
    const axis=new Vector3(), orientation=new Quaternion(), inverse=new Quaternion(), point=new Vector3();
    function reach(eye:PerspectiveCamera,support=0,sweep=0,overhead=0,pinch=0) {
      wrist.getWorldPosition(point);
      wrist.getWorldQuaternion(orientation);
      axis.set(0,1,0).applyQuaternion(orientation);
      const {elbow,shoulder}=solve(point,axis,side,eye,support,sweep,overhead,pinch);
      inverse.copy(orientation).invert();
      shoulder.sub(elbow).applyQuaternion(inverse);
      elbow.sub(point).applyQuaternion(inverse);
      // The last span of skin turns with the forearm inside the
      // shirt. The left skeleton is reflected under the wrist group.
      towardElbow.copy(elbow).normalize();
      towardElbow.x*=side;
      forearm.quaternion.setFromUnitVectors(rest,towardElbow);
      forearm.updateMatrixWorld();
      // The linen slips back on the reach. Move its shadow with it.
      const lift=.006*pinch;
      if(left)uniforms.cuffLift.value=lift;
      cuff.drape(elbow,shoulder,orientation,lift);
    }
    // The same bone transforms used to skin the fingers cast short,
    // soft contact shadows on the two leaves and on the leather.
    function shadow() {
      const start=left?0:12,bend=left?0:5;
      if (!wrist.visible) {
        for (let i=start;i<start+12;i++) shade[i].set(0,20,0);
        for (let i=bend;i<bend+5;i++) knuckles[i].set(0,20,0);
        return;
      }
      for (let i=0;i<5;i++) {
        const a=shade[start+i*2], b=shade[start+i*2+1];
        a.setFromMatrixPosition(digit[i*3+(i?0:1)].matrixWorld);
        b.copy(pads[i]).applyMatrix4(digit[i*3+2].matrixWorld);
        knuckles[bend+i].setFromMatrixPosition(digit[i*3+(i?1:2)].matrixWorld);
      }
      shade[start+10].setFromMatrixPosition(wrist.matrixWorld);
      shade[start+11].lerpVectors(shade[start+2],shade[start+8],.5);
    }
    return {wrist,root,mesh,digit,articulate,cuff,reach,shadow};
  }
  const left=rig(true);
  const right=rig(false);
  const ring=signet(left.digit[12],uniforms.bookLight);
  return {
    left,right,uniforms,
    contact(book:Volume,shelf?:Matrix4,second=book){
      left.shadow();
      right.shadow();
      const binding=book.paint.uniforms;
      binding.fingers.value=shade;
      uniforms.bookLight.value=binding.bookLight.value;
      second.paint.uniforms.fingers.value=shade;
      uniforms.front.value.copy(book.front.matrixWorld).invert();
      uniforms.back.value.copy(second.back.matrixWorld).invert();
      uniforms.nearBook.value=1;
      if(shelf)uniforms.toShelf.value.copy(shelf).invert();
      else uniforms.toShelf.value.makeTranslation(-2,0,0);
    },
    dispose(){
      for(const h of [left,right]){
        h.wrist.removeFromParent();
        h.cuff.dispose();
        h.mesh.skeleton.dispose();
      }
      ring.dispose();
      skin.dispose();
      right.mesh.geometry.dispose();
    },
  };
}
export type Hands = ReturnType<typeof bindHands>;
export type Hand = Hands['right'];
