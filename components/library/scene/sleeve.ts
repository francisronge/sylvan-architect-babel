import {
  Box3, BufferAttribute, BufferGeometry, DoubleSide, DynamicDrawUsage, InstancedMesh, LatheGeometry, Matrix4,
  Mesh, Quaternion, ShaderMaterial, Sphere, Vector2, Vector3,
} from 'three';
import { angleTo, interval, mix, TAU } from './architecture.ts';
import { surfaceNormals } from './surfaceNormals.ts';
import type { Materials } from './light';

// A two-piece coat sleeve, cut from the cuff up to the shoulder.
// Distance, two radii (mm), finish. Turn the first few rings back up
// inside the linen before running them over the lip and out to the coat.
const profile=[
  [21,16,12,-1],[19,29,23,-1],[13,30,25,-1],[12.3,30.5,25.5,-.85],
  [12,31,26,0],[12.4,32,27,0],[14,32,27,0],[17,32.5,27.5,0],[21,33,28,0],
  [26,33.5,28.5,0],[27,34,29,0],[27,37.3,33.3,1],[28,38.5,34.5,1],[29,39,35,1],
  [33,39.5,35.5,1],[40,39.3,35.3,1],[48,38.9,34.9,1],[56,38.7,34.7,1],[64,38.8,34.8,1],
  [72,39.2,35.2,1],[80,39.7,35.7,1],[88,40.3,36.3,1],[95,40.9,36.9,1],[102,41.5,37.5,2],
  [109,42.1,38.1,2],[116,42.7,38.7,2],[123,43.3,39.3,2],[131,44,40,2],[138,44.6,40.6,2],
  [146,45.2,41.2,2],[155,45.9,41.9,2],[164,46.5,42.5,2],[173,47,43,2],[182,47.4,43.4,2],
  [191,47.8,43.8,2],[199,48.1,44.1,2],[207,48.4,44.4,2],[215,48.6,44.6,2],[222,48.8,44.8,2],
  [229,49,45,2],[235,49.1,45.1,2],[241,49.2,45.2,2],[246,49.4,45.4,2],[252,49.6,45.6,2],
  [257,49.8,45.8,2],[263,50,46,2],[269,50.2,46.2,2],[277,50.5,46.5,2],[285,50.9,46.9,2],
  [294,51.3,47.3,2],[303,51.8,47.8,2],[317,52.7,48.7,2],[334,54,50,2],[353,55.5,51.5,2],
  [381,57.5,53.5,2],[411,60,56,2],[448,63,59,2],[489,67,63,2],[544,73,69,2],
];

// A crease is narrower than a finger. Subdivide where the cloth folds,
// keeping the long outside panels and the upper arm inexpensive.
// A coat sleeve widens from the cuff over the muscle of the forearm and
// closes again at the elbow. Cut to one width it looks like a pipe.
const tapered=profile.map(([mm,w,d,finish])=>{
  const muscle=interval(mm,34,158)*(1-.42*interval(mm,190,262));
  const ease=finish<=0?0:1.2+12*muscle+5*interval(mm,262,411);
  return [mm,w+ease,d+.86*ease,finish];
});
// Creases in the forearm: where each crosses the front of the sleeve (mm),
// its slant, the middle of its arc, its width around the arm and its depth.
const creases=[
  [57,15,-1.5,1.25,3.4],[73,-22,2.3,1.35,4.4],[88,25,-.35,1.2,4.6],[104,-30,-2,1.5,5.8],
  [122,27,1.5,1.35,6],[141,-28,-.6,1.4,6.6],[163,33,2.7,1.45,6.6],[184,-29,.7,1.4,7],
  [208,28,-1.4,1.45,7.4],[233,-24,1.9,1.4,7.6],[259,23,.2,1.45,7.4],[289,-24,-2.2,1.5,6.6],
];
const rings=tapered.flatMap((row,i)=>{
  const next=tapered[i+1];
  return row[0]>=88&&row[0]<317&&next[0]-row[0]>6
    ? [row,row.map((v,k)=>(v+next[k])*.5)] : [row];
});

const sides=52;
const buttonRows=[48,64,80];
// The cut and the piping use the same pattern in millimetres.
// Measure around the vent on a flat piece, before shaping the sleeve.
const vent={around:251,centre:65,halfWidth:19,halfLength:33,corner:8};
const lapOffset=.21,lapSlope=.008;
const maxCrease=.152;
const ridge=(distance:number,span:number)=>Math.exp(-((distance/span)**2));

// Mirror the cut as well as the buttons. The long grain runs from the
// vent to the crook. Two shorter tucks only close on the inside of a bend.
function tailor(side:number){
  return rings.map(([mm,w,d,finish])=>{
    const pattern=new Float32Array((sides+1)*5);
    const width=mm*.001;
    let radius=0;
    const ease=interval(mm,51,112)*(1-interval(mm,297,451));
    const seam=interval(mm,92,109);
    for(let i=0;i<=sides;i++){
      const t=i*TAU/sides,u=Math.cos(t),z=Math.sin(t),x=-side*u;
      const across=Math.abs(t-Math.PI/2);
      // Lift the cloth inside the same clipped corners as the piping.
      const horizontal=across*vent.around/TAU-vent.halfWidth;
      const vertical=Math.abs(mm-vent.centre)-vent.halfLength;
      const edge=Math.max(horizontal,vertical,Math.SQRT1_2*(horizontal+vertical+vent.corner));
      const flap=interval(mm,28,34)*(2.87*interval(edge,3.8,-3.8)-.87*ridge(edge-2.5,2.9));
      const join=seam*(.47*ridge(across-.13,.09)-.56*ridge(across,.071));
      // At the end of the vent a little surplus catches in the
      // seam, then draws up towards the elbow on the bias.
      const face=.62*x+.785*z,along=.62*z-.785*x;
      const bias=along+.41-.0031*(mm-83);
      const pull=1.45*ease*interval(face,.26,.93)*ridge(mm-145,72);
      const grain=pull*(2.69*ridge(bias-.22,.293)-2.34*ridge(bias,.176));
      const gather=mm-115+25*x+9*z*x;
      const looseness=interval(z,.48,.934)*(.76-.98*x);
      const pleat=looseness*(2.44*ridge(gather-13,13)-3.17*ridge(gather,9.1));
      // A ridge has a soft lip on one side and a deep crease on the other.
      const near=interval(face,.07,.77);
      const first=mm-189-45*along+11*along*along;
      const second=mm-236+30*along+15*along*along;
      const third=mm-268-37*along;
      const a=near*interval(along,-.67,.35);
      const b=near*interval(along,.62,-.37);
      const pinch=a*(ridge(first,9.78)-.74*ridge(first+16,15))
        +.92*b*(ridge(second,9.7)-.74*ridge(second-14,15))
        +.59*a*(ridge(third,11.5)-.66*ridge(third+17,16));
      const outer=interval(-z,.21,.84);
      const back=mm-168-34*x+17*x*x;
      const dart=outer*(2.84*ridge(back+15,16)-3.51*ridge(back,9.2));
      // The inside fold comes into view as the palm turns up under the book.
      const facing=interval(x,.36,.89)*interval(z,.49,-.21);
      const line=mm-126+36*z+14*z*z;
      const under=facing*(2.65*ridge(line-14,15)-2.67*ridge(line,9.1));
      const plane=ease*(1.53*x*(1-4*z*z)+.86*z*(1-4*x*x)-.75*x*z);
      // Turn the linen under at the little-finger side. Its overlap
      // starts lower on the wrist than the other end of the cuff.
      const overlap=side*(t-Math.PI/2)+lapOffset-lapSlope*(mm-12);
      const tuck=1.46*ridge(overlap-.17,.19)-1.08*ridge(overlap+.05,.11);
      const linen=.8*Math.sin(t*3)+tuck*(1-interval(mm,19,27));
      // Each crease is a soft roll of cloth over a narrow valley.
      let fold=0,valley=0;
      for(const [at,slant,middle,span,depth] of creases){
        const turn=angleTo(middle,side*(t-Math.PI/2));
        const reach=interval(Math.abs(turn),span,span*.3);
        if(!reach)continue;
        const d=mm-at-slant*turn;
        const clear=mm<102?interval(edge,2,15):1;
        fold+=clear*reach*depth*(.74*ridge(d-11,10.5)-.86*ridge(d,7.6));
        valley+=clear*reach*depth*ridge(d,8.2);
      }
      const relief=finish>0 ? join+flap+grain+plane+pleat+dart+under+fold : linen;
      pattern[i*5]=.001*(w+relief)*u;
      const turn=finish<=0 ? (.0021*x-.001+.0023*ridge(overlap-.29,.32))*(1-interval(mm,12,26))
        : (1-interval(mm,47,112))*(.0039*z+.0016*x);
      pattern[i*5+1]=(.0008+.0009*ease)*Math.sin(-side*t*2+width*18)+turn;
      pattern[i*5+2]=.001*(d+relief)*z-.001;
      pattern[i*5+3]=pinch;
      const reach=Math.hypot(pattern[i*5],pattern[i*5+1],pattern[i*5+2]);
      radius=Math.max(radius,reach*(1-maxCrease*Math.min(0,pinch)));
      pattern[i*5+4]=.093*pull*ridge(bias,.143)+.11*looseness*ridge(gather,9.3)
        +.146*outer*ridge(back,8.8)+.127*facing*ridge(line,8.5)+.052*valley;
    }
    // Anchor the shirt at the wrist and the coat above the elbow.
    const ride=interval(mm,21,27)*(1-interval(mm,69,131));
    const slip=mix(.26,.94,interval(mm,29,256));
    const draw=1-interval(mm,67,131);
    // Loose cloth hangs under the arm. The cuff stays round the wrist.
    const hang=finish>0?.010*interval(mm,38,190)*(1-.5*interval(mm,300,448)):0;
    return {mm,width,pattern,ride,draw,slip,hang,radius:radius+hang};
  });
}
const leftCut=tailor(-1),rightCut=tailor(1);

// The turned horn and the domed brass centre have different glints.
// All three studs share one lathe. Seat them in the deformed vent after
// the cloth normals are known, so they stay raised in a grazing view.
function buttons(seats:number[],cloth:BufferGeometry,bookLight:{value:number}) {
  const positions=cloth.getAttribute('position'),normals=cloth.getAttribute('normal');
  const profile=[
    [4.6,-1.4],[5.1,.56],[4.91,1.48],[4.53,1.79],[4.12,1.73],
    [3.38,1.4],[2.85,1.28],[2.43,2.02],[1.72,2.45],[.89,2.79],[0,2.86],
  ];
  const geometry=new LatheGeometry(profile.map(([r,h])=>new Vector2(r*.001,h*.001)),18);
  const material=new ShaderMaterial({
    uniforms:{bookLight},
    vertexShader:`
      varying vec3 outward,view;
      varying float radius;
      void main(){
        radius=length(position.xz)*1000.;
        outward=normalMatrix*mat3(instanceMatrix)*normal;
        vec4 p=modelViewMatrix*instanceMatrix*vec4(position,1.);
        view=-p.xyz;
        gl_Position=projectionMatrix*p;
      }`,
    fragmentShader:`
      uniform float bookLight;
      varying vec3 outward,view;
      varying float radius;
      void main(){
        vec3 n=normalize(outward),eye=normalize(view);
        vec3 key=normalize(vec3(-.61,.74,.59));
        float incidence=dot(n,key);
        float wrap=smoothstep(-.7,.94,incidence);
        float highlight=max(0.,dot(n,normalize(eye+key)));
        float rim=1.-max(0.,dot(n,eye));
        float aa=max(.14,.45*fwidth(radius));
        vec3 horn=mix(vec3(.024,.019,.031),vec3(.092,.065,.056),wrap);
        vec3 gilt=mix(vec3(.154,.075,.033),vec3(.832,.597,.26),wrap);
        float cap=1.-smoothstep(2.49-aa,2.49+aa,radius);
        float band=1.-smoothstep(.23-aa,.23+aa,abs(radius-4.43));
        vec3 colour=mix(horn,gilt,cap+.52*band);
        colour+=vec3(.135,.165,.154)*rim*rim;
        colour+=vec3(.78,.75,.65)*pow(highlight,40.)*(.19+.58*cap);
        colour*=1.-vec3(.147,.190,.216)*(1.-bookLight);
        gl_FragColor=vec4(colour,1.);
      }`,
  });
  const studs=new InstancedMesh(geometry,material,seats.length);
  studs.instanceMatrix.setUsage(DynamicDrawUsage);
  const centre=new Vector3(),axis=new Vector3(),across=new Vector3(),along=new Vector3();
  const mount=new Matrix4();
  function fasten(){
    for(let i=0;i<seats.length;i++){
      const v=seats[i];
      centre.fromBufferAttribute(positions,v);
      axis.fromBufferAttribute(normals,v).negate();
      along.fromBufferAttribute(positions,v+sides+1).sub(centre);
      across.crossVectors(axis,along).normalize();
      along.crossVectors(across,axis);
      studs.setMatrixAt(i,mount.makeBasis(across,axis,along).setPosition(centre));
    }
    studs.instanceMatrix.needsUpdate=true;
    studs.computeBoundingSphere();
  }
  return {studs,fasten,dispose(){studs.dispose();geometry.dispose();material.dispose();}};
}

export function sleeve(materials: Materials,side: number,bookLight:{value:number}) {
  const cut=side<0 ? leftCut : rightCut;
  const index:number[]=[],coords:number[]=[],seats:number[]=[];
  const positions=new Float32Array((sides+1)*rings.length*3);
  for (let r=0;r<rings.length;r++) for(let i=0;i<=sides;i++) {
    coords.push(i/sides,rings[r][0]*.001,rings[r][3]);
    if(i===sides/4+side && buttonRows.includes(rings[r][0]))seats.push(r*(sides+1)+i);
    if(i && r) {
      const n=(r-1)*(sides+1)+i-1;
      index.push(n,n+sides+1,n+1,n+1,n+sides+1,n+sides+2);
    }
  }
  const geometry=new BufferGeometry();
  const attr=new BufferAttribute(positions,3).setUsage(DynamicDrawUsage);
  geometry.setAttribute('position',attr);
  const foldShade=new BufferAttribute(new Float32Array(positions.length/3),1).setUsage(DynamicDrawUsage);
  geometry.setAttribute('occlusion',foldShade);
  geometry.setAttribute('seam',new BufferAttribute(new Float32Array(coords),3));
  geometry.setIndex(index);
  const normals=surfaceNormals(geometry,sides+1);
  const cloth=new ShaderMaterial({
    side:DoubleSide,uniforms:{bookLight,grain:materials.uniforms.twill,direction:{value:side}},
    vertexShader:`
      varying vec3 outward,uvs,view;
      varying float shadow;
      attribute vec3 seam;
      attribute float occlusion;
      uniform float direction;
      void main(){
        shadow=occlusion;
        uvs=seam;
        uvs.x=.25+direction*(seam.x-.25);
        outward=normalMatrix*normal;
        vec4 p=modelViewMatrix*vec4(position,1.);
        view=-p.xyz;
        gl_Position=projectionMatrix*p;
      }`,
    fragmentShader:`
      uniform float bookLight;
      varying vec3 outward,uvs,view;
      varying float shadow;
      uniform sampler2D grain;
      void main(){
        vec3 n=normalize(outward);
        if(!gl_FrontFacing)n=-n;
        float shirt=1.-smoothstep(.03,.97,uvs.z);
        vec2 uv=vec2(uvs.x,uvs.y*3.46);
        float fleece=texture2D(grain,uv).r-.5;
        float plain=texture2D(grain,uv*2.).r-.5;
        // On each wrist the vent and its buttons are on the outside.
        float edge=abs(uvs.x-.25);
        float split=1.-smoothstep(.092,.128,uvs.y);
        float seam=exp(-pow(edge*201.,2.))*(1.-split);
        float light=dot(n,normalize(vec3(-.61,.74,.59)));
        float fill=max(0.,dot(n,normalize(vec3(.76,.4,-.41))));
        float incidence=clamp(abs(dot(n,normalize(view))),0.,1.);
        float rim=pow(1.-incidence,3.);
        float key=.56*smoothstep(-.49,1.05,light)+.44*smoothstep(.02,.69,light);
        vec3 wool=mix(vec3(.022,.029,.049),vec3(.146,.166,.219),key);
        wool+=vec3(.025,.042,.05)*fill+vec3(.084,.071,.058)*pow(max(light,0.),3.);
        wool*=1.+.358*fleece+.068*plain;
        float sheen=pow(max(0.,dot(n,normalize(normalize(view)+vec3(-.61,.74,.59)))),9.);
        wool+=vec3(.06,.063,.074)*sheen+vec3(.086,.091,.111)*rim;
        wool*=1.-.52*smoothstep(.48,.86,rim);
        // The two edges of the pressed seam catch different light.
        float edgeWidth=max(.00065,.5*fwidth(uvs.x));
        float ridge=exp(-pow(abs(uvs.x-.244)/(.0034+edgeWidth),2.))*(1.-split);
        wool+=vec3(.023,.023,.026)*ridge;
        wool*=1.-.29*seam;
        float finish=1.-smoothstep(.003,.009,edgeWidth);
        float stitch=cos(uvs.y*1378.)*(1.-smoothstep(.0006,.00174,fwidth(uvs.y)));
        wool+=vec3(.009,.012,.017)*ridge*stitch*finish;
        wool*=1.-shadow;
        float stitchWidth=max(.00024,.5*fwidth(uvs.y));
        // Only the cuff reaches deep under the shelf. Let the shadow
        // fall away along the arm before it gets to the elbow.
        float shade=(1.-bookLight)*(1.-smoothstep(.06,.29,uvs.y));
        vec3 lightOnCloth=1.-vec3(.136,.186,.216)*shade;
        if(uvs.y>.16){
          gl_FragColor=vec4(wool*lightOnCloth,1.);
          return;
        }
        // Save the plain panel before laying the braid underneath it.
        vec3 panelCloth=wool+vec3(.003,.009,.012);
        float hem=exp(-pow(abs(uvs.y-.030)*850.,2.));
        wool*=1.-.27*hem;
        float roll=exp(-pow(abs(uvs.y-.0285)*1100.,2.));
        wool+=vec3(.044,.045,.046)*roll;
        float turn=exp(-pow(abs(uvs.y-.0355)*615.,2.));
        wool+=vec3(.019,.024,.028)*turn;
        // The emerald welt and narrow gilt thread continue the trim
        // on the traveller's mantle. Filter the edges as the wrist tips.
        float facing=1.-smoothstep(.00158-stitchWidth,.00158+stitchWidth,abs(uvs.y-.0326));
        wool=mix(wool,vec3(.027,.247,.186)*(.62+.60*key),facing*.88);
        float braid=1.-smoothstep(.0009-stitchWidth,.0009+stitchWidth,abs(uvs.y-.0377));
        float fade=1.-smoothstep(.0014,.0038,stitchWidth);
        vec3 gilt=mix(vec3(.224,.143,.084),vec3(.613,.449,.262),key);
        wool=mix(wool,gilt+vec3(.116,.108,.074)*sheen,braid*.84*fade);
        // On the turn, keep the clipped corners and the fine edge
        // inside the sleeve silhouette, just like the pocket cuff.
        float around=(uvs.x-.25)*${vent.around/1000};
        vec2 panel=vec2(around,uvs.y-${vent.centre/1000});
        vec2 end=abs(panel)-vec2(${vent.halfWidth/1000},${vent.halfLength/1000});
        float edgeDistance=max(max(end.x,end.y),${Math.SQRT1_2}*(end.x+end.y+${vent.corner/1000}));
        float border=max(.00024,.5*fwidth(edgeDistance));
        float cover=1.-smoothstep(-border,border,edgeDistance);
        float lip=exp(-abs(edgeDistance)*306.);
        wool*=1.-.68*lip;
        wool=mix(wool,panelCloth*(1.-.19*lip),cover);
        float trim=1.-smoothstep(.00055-border,.00055+border,abs(edgeDistance+.0022));
        wool=mix(wool,vec3(.026,.203,.149)*(.79+.64*key),trim*.79*fade);
        wool*=1.-.38*(1.-smoothstep(.00053-border,.00053+border,abs(edgeDistance)));
        // The shirt turns back against the wrist. The overhanging
        // coat casts a narrow, warm shadow across the linen.
        float turnUnder=exp(-pow(abs(uvs.y-.016)*1350.,2.));
        vec3 linen=mix(vec3(.087,.111,.149),vec3(.276,.299,.355),key);
        linen+=vec3(.042,.046,.059)*fill+vec3(.049,.047,.044)*rim;
        float lap=uvs.x-.25+${lapOffset/TAU}-${lapSlope*1000/TAU}*(uvs.y-.012);
        float under=exp(-abs(lap)*86.);
        linen*=1.+.225*plain-.148*turnUnder-.39*under;
        linen+=vec3(.042,.044,.046)*exp(-abs(lap-.007)*148.);
        linen+=vec3(.053,.046,.047)*exp(-pow(abs(uvs.y-.013)*1030.,2.));
        linen*=1.-.66*smoothstep(.04,.77,-uvs.z);
        linen*=1.-vec3(.29,.36,.39)*exp(-max(0.,.027-uvs.y)*221.);
        vec3 colour=mix(wool,linen,shirt);
        // The fastenings sit a stitch to the outside of the seam.
        vec2 stud=vec2(around-${vent.around/(sides*1000)},uvs.y-${buttonRows[0]/1000});
        const float spacing=${(buttonRows[1]-buttonRows[0])/1000};
        stud.y-=spacing*clamp(floor(stud.y/spacing+.5),0.,2.);
        colour*=lightOnCloth;
        colour*=1.-.72*exp(-pow(length(stud+vec2(.0006,-.0013))*157.,2.));
        gl_FragColor=vec4(colour,1.);
      }`,
  });
  const mesh=new Mesh(geometry,cloth);
  // The reading camera can pan a whole sleeve out of sight. Bound
  // the swept sections as they turn, before the camera crops the page.
  const bounds=new Box3(),section=new Sphere(),box=new Box3();
  mesh.intersectsFrustum=eye=>bounds.isEmpty()||eye.intersectsBox(bounds);
  const trim=buttons(seats,geometry,bookLight);
  mesh.add(trim.studs);
  const axis=new Vector3(0,-1,0),along=axis.clone();
  const previous=new Vector3(),wristAxis=new Vector3(),armAxis=new Vector3();
  const bend=new Quaternion(),basis=new Matrix4();
  const jacket=new Quaternion(),swing=new Quaternion(),toElbow=new Quaternion();
  const round=new Quaternion(),tangent=new Vector3(),mid=new Vector3(),inside=new Vector3();
  const down=new Vector3(),upright=new Quaternion();
  function drape(elbow: Vector3,shoulder: Vector3,hand:Quaternion,lift:number) {
    wristAxis.copy(elbow).normalize();
    armAxis.copy(shoulder).normalize();
    // Decompose the palm into swing and twist. Skin can slide inside
    // the cuff. The vent follows only part of the turn at the wrist
    // and barely moves at the elbow, where the coat hangs from the arm.
    swing.setFromUnitVectors(axis,wristAxis).premultiply(hand);
    // Unwrap about the thumb-up pose, halfway between reaching palm
    // down and catching the book palm up. The outside seam stays on
    // the little-finger side of the cuff through both extremes.
    const neutral=side*Math.PI/2;
    const roll=neutral+angleTo(neutral,2*Math.atan2(swing.y,swing.w));
    const straight=wristAxis.dot(armAxis);
    const fold=interval(straight,.93,.06);
    // The inside shortens as the elbow bends. The outside is held
    // taut, even when pronation has moved the sleeve seam across it.
    inside.subVectors(armAxis,wristAxis);
    down.set(0,-1,0).applyQuaternion(mesh.getWorldQuaternion(upright).invert());
    const crease=mix(.078,maxCrease,fold);
    // The coat rides up a little as the elbow bends, exposing more
    // shirt. Untouched linen stays attached to the wrist below.
    const travel=mix(-.0042,.0028,interval(straight,.995,.42));
    // Spread a deeper bend over more cloth. The cross-sections sweep a
    // circular arc so that the inside of a bent sleeve cannot fold through itself.
    const extent=.072+.044*fold;
    const hinge=.257;
    toElbow.setFromUnitVectors(axis,wristAxis);
    swing.setFromUnitVectors(wristAxis,armAxis);
    tangent.copy(wristAxis);
    previous.set(0,0,0);
    let n=0,prior=0;
    bounds.makeEmpty();
    for (const {mm,width,pattern,slip,ride,draw,hang,radius} of cut) {
      // Both garments sit on the forearm. The wrist flexes inside
      // the shirt, leaving the coat vent flat and the band square.
      if(width<=hinge-extent){
        previous.copy(wristAxis).multiplyScalar(width+travel*ride+lift*draw);
        bend.copy(toElbow);
      }else{
        const turn=Math.min(1,(width-hinge+extent)/(2*extent));
        round.identity().slerp(swing,turn);
        along.copy(wristAxis).applyQuaternion(round);
        previous.addScaledVector(mid.addVectors(tangent,along).normalize(),width-prior);
        tangent.copy(along);
        bend.multiplyQuaternions(round,toElbow);
      }
      prior=width;
      section.set(previous,radius).applyMatrix4(mesh.matrixWorld).getBoundingBox(box);
      bounds.union(box);
      jacket.setFromAxisAngle(axis,mix(-side*.17,roll-side*.58,slip));
      // Reuse one rotation for every point on this cross-section.
      basis.makeRotationFromQuaternion(bend.multiply(jacket));
      const m=basis.elements;
      for (let i=0;i<=sides;i++) {
        const a=pattern[i*5],b=pattern[i*5+1],c=pattern[i*5+2];
        const x=m[0]*a+m[4]*b+m[8]*c;
        const y=m[1]*a+m[5]*b+m[9]*c;
        const z=m[2]*a+m[6]*b+m[10]*c;
        let size=1;
        let shade=pattern[i*5+4];
        if(mm>116&&mm<353){
          const compression=interval(x*inside.x+y*inside.y+z*inside.z,-.041,.039);
          const tuck=crease*(.28+.72*compression);
          const depth=tuck*pattern[i*5+3];
          size-=depth;
          shade+=depth*2.6;
        }
        foldShade.array[n/3]=shade;
        const sag=hang&&hang*interval(x*down.x+y*down.y+z*down.z,-.006,.05);
        positions[n++]=previous.x+size*x+sag*down.x;
        positions[n++]=previous.y+size*y+sag*down.y;
        positions[n++]=previous.z+size*z+sag*down.z;
      }
    }
    attr.needsUpdate=foldShade.needsUpdate=true;
    normals();
    trim.fasten();
  }
  return {mesh,drape,dispose(){ trim.dispose();geometry.dispose();cloth.dispose(); }};
}
