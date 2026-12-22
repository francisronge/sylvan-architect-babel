import {
  Box3, DepthTexture, Frustum, LessEqualCompare, LinearFilter,
  Matrix4, Mesh, PerspectiveCamera, PlaneGeometry, Scene, ShaderMaterial,
  Vector2, Vector3, Vector4, WebGLRenderTarget, type WebGLRenderer,
} from 'three';
import { CLOSET_Z, EYE, GLASS_X, LEVEL, MIRROR_H, MIRROR_W, MIRROR_Y, PASSAGE_START, ROOM, interval, type View } from './architecture.ts';
import { librarian, type Librarian } from './librarian.ts';
import type { Stride } from './route';
import type { Materials } from './light';

interface VisiblePane { frustum: Frustum; crop: Vector4 }

// Bound the visible part of the pane in its own coordinates. For each
// frustum plane, keep every column that clears it at either end, and
// likewise for rows. This also works when a screen ray misses the wall.
function cropPane({frustum,crop}:VisiblePane,hall:number,floor:number) {
  let left=0,right=1,bottom=0,top=1;
  for(const plane of frustum.planes){
    const n=plane.normal;
    const centre=plane.constant+n.x*GLASS_X+n.y*(floor+MIRROR_Y)+n.z*hall;
    const u=n.z*MIRROR_W,v=n.y*MIRROR_H;
    // Leave room for the bevel's inward sample and the blur kernel.
    const margin=.025;
    if(Math.abs(u)>1e-6){
      const edge=.5-(centre+.5*Math.abs(v))/u;
      if(u>0)left=Math.max(left,edge-margin);
      else right=Math.min(right,edge+margin);
    }
    if(Math.abs(v)>1e-6){
      const edge=.5-(centre+.5*Math.abs(u))/v;
      if(v>0)bottom=Math.max(bottom,edge-margin);
      else top=Math.min(top,edge+margin);
    }
  }
  if(left>=right||bottom>=top)return crop.set(0,0,1,1);
  return crop.set(left,bottom,right-left,top-bottom);
}

export function mirrorCamera(camera:PerspectiveCamera,view:View,hall:number,floor:number,visible?:VisiblePane){
  // The physical glass remains the near plane even when the reflected
  // eye only needs a small window in it.
  const y=floor+MIRROR_Y-view.y, z=hall-view.z;
  const crop=visible&&cropPane(visible,hall,floor);
  const left=z+((crop?.x??0)-.5)*MIRROR_W;
  const bottom=y+((crop?.y??0)-.5)*MIRROR_H;
  camera.position.set(2*GLASS_X-view.x,view.y,view.z);
  camera.rotation.set(0,-Math.PI/2,0);
  camera.near=view.x-GLASS_X;
  camera.far=40;
  camera.projectionMatrix.makePerspective(left,left+(crop?.z??1)*MIRROR_W,
    bottom+(crop?.w??1)*MIRROR_H,bottom,camera.near,camera.far);
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
  camera.updateMatrixWorld();
}

const silver=/* glsl */ `
  uniform sampler2D otherSide,grain;
  uniform vec4 crop, windowUV;
  uniform float silvering;
  varying vec2 screen;
  vec2 through(vec2 uv){
    return clamp((uv-crop.xy)/crop.zw*windowUV.xy,windowUV.zw,windowUV.xy-windowUV.zw);
  }
  void main(){
    vec2 paper=vec2(1.-screen.x,screen.y);
    vec2 edge=min(screen,1.-screen)*vec2(1.,2.);
    float border=min(edge.x,edge.y);
    vec3 fleck=texture2D(grain,screen*vec2(.85,1.72)).rgb-.5;
    // The silver scatters a little light across both edges of an
    // outline. Zero alpha on the reader records how much of each
    // softened pixel came from the reflected passage.
    vec2 uv=paper+fleck.gb*.00086;
    vec4 reflected=texture2D(otherSide,through(uv));
    vec4 diffused=vec4(0.);
    vec2 outward=vec2(0.);
    for(int i=0;i<10;i++){
      float t=float(i)*2.399963;
      vec2 delta=vec2(cos(t),sin(t))*sqrt((float(i)+.5)*.1);
      vec4 nearby=texture2D(otherSide,through(uv+vec2(.00276,.00142)*delta));
      diffused+=nearby;
      outward+=delta*nearby.a;
    }
    diffused*=.1;
    vec4 scene=mix(reflected,diffused,mix(.36,.79,min(reflected.a,diffused.a)));
    float remote=scene.a;
    vec3 reflection=scene.rgb*mix(vec3(1.,.98,.94),vec3(.76,.87,.82),remote);
    // The lamps behind the reader draw one thin line around the outline,
    // brightest on the shoulders and the side towards the gallery.
    float glow=0.;
    for(int i=0;i<8;i++){
      float t=float(i)*2.399963+.7;
      glow+=texture2D(otherSide,through(uv+vec2(.0069,.00355)*vec2(cos(t),sin(t)))).a;
    }
    float inside=1.-reflected.a;
    float rim=inside*(.85*diffused.a+.055*glow);
    vec2 away=outward/max(length(outward),1e-4);
    reflection+=rim*(vec3(1.05,.68,.30)*(.20+.80*max(0.,dot(away,vec2(.62,.78))))
      +vec3(.38,.34,.19)*max(0.,dot(away,vec2(-.80,.60))));
    float bevel=smoothstep(.013,.019,border)-smoothstep(.019,.029,border);
    vec2 cut=uv+(.5-uv)*.042;
    reflection=mix(reflection,texture2D(otherSide,through(cut)).rgb,bevel*.63);
    float corners=dot(paper-.5,paper-.5);
    float bloom=pow(max(0.,1.-abs(.79-uv.x*.44-uv.y)*1.46),3.);
    float patina=1.-smoothstep(.009,.071,border+.055*fleck.g+.06*fleck.r);
    vec3 pane=reflection*vec3(.957,.984,.969);
    vec2 pool=(paper-vec2(.57,.646))*vec2(4.5,6.1);
    float backlight=exp(-dot(pool,pool));
    pane+=vec3(.011,.022,.021)+vec3(.036,.054,.041)*bloom;
    pane+=vec3(.086,.068,.038)*backlight*remote;
    float haze=1.-smoothstep(.25,.55,paper.y+.04*paper.x+.013*fleck.g);
    pane=mix(pane,vec3(.128,.182,.145),.46*haze);
    pane*=1.-.39*corners;
    pane+=.032*fleck.r;
    pane=mix(pane,vec3(.13,.166,.117)+.22*fleck.r,patina*.65);
    pane*=.49+.51*smoothstep(.002,.03,border);
    float aa=max(.00057,fwidth(border)*.62);
    float gilding=1.-smoothstep(.00085-aa,.00085+aa,abs(border-.03));
    gilding+=.71*(1.-smoothstep(.00061-aa,.00061+aa,abs(border-.035)));
    gilding*=min(1.,.00157/aa);
    float shine=.506+.428*sin(uv.x*3.+uv.y*11.)+.064*fleck.g;
    pane=mix(pane,vec3(.63,.481,.237)*(.61+shine),.92*gilding);
    gl_FragColor=vec4(pane,silvering);
  }
`;

// WebKit can paint filtered text in clip space while hit-testing it in
// screen space. Project the line of type above the reflection once for
// both buttons, so the gilding and its targets stay together.
function lettering(plane:Mesh, camera:PerspectiveCamera, width:number, height:number) {
  const screen=new Matrix4().set(width/2,0,0,width/2,0,-height/2,0,height/2,0,0,1,0,0,0,0,1);
  const m=screen.multiply(camera.projectionMatrix).multiply(camera.matrixWorldInverse)
    .multiply(plane.matrixWorld).elements;
  const up=MIRROR_H*(.241-.018*interval(65-camera.fov,0,11));
  const w=m[7]*up+m[15];
  if(w<=camera.near)return 'scale(0)';
  const x=(m[4]*up+m[12])/w, y=(m[5]*up+m[13])/w;
  const a=m[0]-x*m[3], b=m[1]-y*m[3], c=x*m[7]-m[4], d=y*m[7]-m[5];
  // Portrait phones can see only the centre of the glass. Keep the
  // entire 800-unit inscription inside the visible part of the mirror.
  const unit=Math.min(MIRROR_W/1536/w,width*.92/(800*Math.abs(a)));
  return 'matrix('+[a*unit,b*unit,c*unit,d*unit,x,y].join(',')+')';
}

const surface={
  transparent:true,
  vertexShader:`varying vec2 screen;
    void main(){screen=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
  fragmentShader:silver,
};

// Start linking the glass while the room textures decode, then give
// Metal the real sample count on one offscreen pixel.
export function prepareGlass(renderer:WebGLRenderer){
  const camera=new PerspectiveCamera(),scene=new Scene();
  const tile=new PlaneGeometry(2,2);
  const pane=new Mesh(tile,new ShaderMaterial({
    ...surface,
    uniforms:{otherSide:{value:null},grain:{value:null},crop:{value:new Vector4(0,0,1,1)},
      windowUV:{value:new Vector4(1,1,.5,.5)},silvering:{value:1}},
  }));
  camera.position.z=2;
  scene.add(pane);
  const main=new WebGLRenderTarget(1,1,{samples:4});
  return {
    link(){
      const previous=renderer.getRenderTarget();
      try{
        renderer.setRenderTarget(main);
        renderer.compile(scene,camera);
      }finally{renderer.setRenderTarget(previous);}
    },
    draw(){
      const previous=renderer.getRenderTarget();
      try{
        renderer.setRenderTarget(main);
        renderer.render(scene,camera);
      }finally{renderer.setRenderTarget(previous);}
    },
    dispose(){
      main.dispose();
      pane.material.dispose();
      tile.dispose();
    },
  };
}

export function glasswork(renderer:WebGLRenderer,scene:Scene,canvas:HTMLCanvasElement,materials:Materials) {
  // Coverage comes from colour alpha. Only the closet needs a readable
  // depth map, so the large mirror never resolves multisampled depth.
  const target=new WebGLRenderTarget(1,1,{samples:2,resolveDepthBuffer:false});
  const virtual=new PerspectiveCamera();
  const sun=new PerspectiveCamera(61,1,.13,6);
  const silhouettes=new Scene();
  const shadowMap=new DepthTexture(768,768);
  shadowMap.compareFunction=LessEqualCompare;
  shadowMap.magFilter=shadowMap.minFilter=LinearFilter;
  const shadow=new WebGLRenderTarget(768,768,{depthTexture:shadowMap});
  const {shaftShadow,shaftProjection,shaftSource,footsteps,leftSole,rightSole}=materials.uniforms;
  // sampler2DShadow requires an allocated comparison texture even in
  // the first gallery, before the first shadow has been cast.
  renderer.initRenderTarget(shadow);
  shaftShadow.value=shadowMap;
  const visible={frustum:new Frustum(),crop:new Vector4()};
  const windowUV=new Vector4();
  const material=new ShaderMaterial({
    ...surface,
    uniforms:{otherSide:{value:target.texture},
      crop:{value:visible.crop},grain:materials.uniforms.leather,windowUV:{value:windowUV},
      silvering:{value:1}},
  });
  const pane=new Mesh(new PlaneGeometry(MIRROR_W,MIRROR_H),material);
  pane.visible=false;
  pane.rotation.y=Math.PI/2;
  scene.add(pane);
  const {frustum}=visible;
  const matrix=new Matrix4(), box=new Box3();
  const size=new Vector3(.004,MIRROR_H,MIRROR_W);
  const style=canvas.parentElement!.style;
  const lifetime=new AbortController();
  let visitor:Librarian|undefined;
  let approaching=false,used=false;
  let placed:ReturnType<typeof lettering>|undefined,resting=0;
  function fitReflection(ratio:number){
    const aspect=Math.min(1.28,Math.max(.55,ratio));
    const budget=Math.min(3_740_000,canvas.width*canvas.height*2.14);
    const width=Math.max(1,Math.round(Math.sqrt(budget*aspect)));
    const height=Math.max(1,Math.floor(budget/width));
    target.setSize(width,height);
    return budget;
  }
  function primeReflection(){
    // Storage alone defers the first colour resolve on WebKit. Run it
    // once with an empty scene, while the glass is still out of view.
    if(target.width>1||!canvas.width||!canvas.height)return;
    const previous=renderer.getRenderTarget();
    const {x,y}=renderer.getSize(new Vector2());
    fitReflection(x/y);
    try{
      renderer.setRenderTarget(target);
      renderer.render(new Scene(),virtual);
    }finally{renderer.setRenderTarget(previous);}
  }
  // Let the shadow program finish linking without blocking the step
  // that decoded the model. No renderer state spans the async boundary.
  function link(visitor:Librarian){
    const previous=renderer.getRenderTarget(),original=visitor.body.material;
    try{
      renderer.setRenderTarget(shadow);
      renderer.compile(pane,virtual,silhouettes);
      renderer.compile(visitor.body,virtual,silhouettes);
      visitor.body.material=visitor.shadow;
      return renderer.compileAsync(visitor.body,sun,silhouettes);
    }finally{
      visitor.body.material=original;
      renderer.setRenderTarget(previous);
    }
  }
  function prepare(visitor:Librarian){
    const previous=renderer.getRenderTarget(),original=visitor.body.material;
    const {geometry}=visitor.body;
    const {start,count}=geometry.drawRange;
    // Metal specializes on the packed vertex format as well as the
    // sample count. Exercise one real triangle before the first walk.
    const pixel=new WebGLRenderTarget(1,1,{samples:target.samples});
    try{
      geometry.setDrawRange(0,3);
      renderer.setRenderTarget(pixel);
      renderer.render(visitor.body,virtual);
      renderer.setRenderTarget(shadow);
      visitor.body.material=visitor.shadow;
      renderer.render(visitor.body,sun);
    }finally{
      geometry.setDrawRange(start,count);
      visitor.body.material=original;
      renderer.setRenderTarget(previous);
      pixel.dispose();
    }
  }
  async function resident(){
    const {signal}=lifetime;
    let candidate:Librarian|undefined;
    try{
      candidate=await librarian(signal);
      if(signal.aborted)return;
      await link(candidate);
      if(signal.aborted)return;
      prepare(candidate);
      silhouettes.add(candidate.root);
      visitor=candidate;
    }catch(error){
      // A damaged inline model must not disable the mirror's file actions.
      if(!signal.aborted)console.warn('Unable to draw the reader in the mirror.',error);
    }finally{
      if(candidate!==visitor)candidate?.dispose();
    }
  }
  function clearLettering() {
    if(!placed)return;
    style.removeProperty('--on-glass');
    placed=undefined;
  }
  function reflect(view:View,camera:PerspectiveCamera,time:number,reading:boolean,stride?:Stride,
      cast?:(lamp:PerspectiveCamera)=>void) {
    pane.visible=false;
    const hall=(view.z<0?-1:1)*ROOM/2;
    const floor=Math.round((view.y-EYE)/LEVEL)*LEVEL;
    const near=Math.abs(view.z-hall);
    const limit=3.27;
    if(near>limit){
      approaching=false;
      // Release the multisampled colour and depth buffers after the
      // walk back, but keep a freshly primed pane on the way in.
      if(used){
        target.setSize(1,1);
        target.scissorTest=false;
        used=false;
      }
    }else if(target.width>1)used=true;
    shaftSource.value.w=0;
    footsteps.value.set(view.x,floor,view.z,0);
    // The standing pose fades with the stride. Reset its clock only
    // once it's fully faded or the traveller is outside the reflection.
    if(stride?.weight===1||near>limit)resting=time;
    const closet=hall+CLOSET_Z;
    if(reading||near>limit||view.x<GLASS_X+.046){
      clearLettering();
      return false;
    }
    frustum.setFromProjectionMatrix(matrix.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
    // Only cast the figure when the recess or the floor at its foot
    // is actually in view. A reflection faces away from this wall.
    box.min.set(-1.86,floor,closet-.61);
    box.max.set(-.74,floor+2.12,closet+.61);
    const inLight=Math.abs(view.y-floor-EYE)<.71&&frustum.intersectsBox(box);
    pane.position.set(GLASS_X,floor+MIRROR_Y,hall);
    const reflected=frustum.intersectsBox(box.setFromCenterAndSize(pane.position,size));
    // Walking freely can bring the glass into view without a route.
    if(!approaching&&near<ROOM/2-PASSAGE_START&&(inLight||reflected)){
      approaching=true;
      primeReflection();
    }
    if(reflected)mirrorCamera(virtual,view,hall,floor,visible);
    // Both passes see precisely the same skeleton and moment in the stride.
    if(visitor&&(inLight||reflected)){
      visitor.pose(view,time,stride,time-resting);
      leftSole.value.copy(visitor.left);
      rightSole.value.copy(visitor.right);
      footsteps.value.w=1-interval(Math.abs(view.y-floor-EYE),.035,.15);
    }
    if(inLight) {
      sun.position.set(1.947,floor+2.276,closet-.226);
      sun.lookAt(-1.31,floor+.965,closet);
      sun.updateMatrixWorld();
      const amount=(1-interval(near,2.02,2.96))*(1-interval(Math.abs(view.y-floor-EYE),.43,.71));
      shaftSource.value.set(sun.position.x,sun.position.y,sun.position.z,amount);
      shaftProjection.value.multiplyMatrices(sun.projectionMatrix,sun.matrixWorldInverse);
      if(visitor||cast){
        silhouettes.overrideMaterial=visitor?.shadow??null;
        renderer.setRenderTarget(shadow);
        try{
          renderer.render(silhouettes,sun);
          cast?.(sun);
        }finally{
          renderer.setRenderTarget(null);
          silhouettes.overrideMaterial=null;
        }
      }
    }
    const animate=Boolean(visitor)&&inLight&&Math.abs(view.z-closet)<.91;
    if(!reflected){
      clearLettering();
      return animate;
    }
    pane.updateMatrixWorld();
    // At a grazing angle the lit backing shows through the silver.
    // Let the first sliver of reflection build as the eye clears the door.
    material.uniforms.silvering.value=(1-interval(near,2.65,limit))*interval(view.x-GLASS_X,.046,.224);
    // A small distant reflection used to jump to a second, sharper
    // image partway down the hall. Grow the viewport continuously inside
    // one allocation. Only sample the pixels rendered on this frame.
    const budget=fitReflection(camera.aspect);
    used=true;
    const {width,height}=target;
    const scale=1-interval(near,1.02,2.16)*(1-Math.min(1,Math.sqrt(264_000/budget)));
    const w=Math.round(width*scale),h=Math.round(height*scale);
    target.viewport.set(0,0,w,h);
    target.scissor.copy(target.viewport);
    target.scissorTest=scale<1;
    windowUV.set(w/width,h/height,.5/width,.5/height);

    renderer.setRenderTarget(target);
    renderer.render(scene,virtual);
    if(visitor) {
      renderer.autoClear=false;
      renderer.render(silhouettes,virtual);
      renderer.autoClear=true;
    }
    renderer.setRenderTarget(null);
    pane.visible=true;
    const projection=lettering(pane,camera,canvas.clientWidth,canvas.clientHeight);
    if(projection!==placed)style.setProperty('--on-glass',projection);
    placed=projection;
    return animate||Boolean(visitor)&&near<1.32;
  }
  return {resident,reflect,primeReflection,dispose(){
    lifetime.abort();
    clearLettering();
    visitor?.dispose();
    shadow.dispose();
    pane.removeFromParent();
    pane.geometry.dispose();
    target.dispose();
    material.dispose();
  }};
}
