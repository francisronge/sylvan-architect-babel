import { developed } from './exposure.ts';
import {
  HalfFloatType, LinearFilter, Matrix4, Mesh, NoBlending, OrthographicCamera, PlaneGeometry, Scene,
  ShaderMaterial, UnsignedByteType, Vector2, WebGLRenderTarget, type Camera, type Object3D, type WebGLRenderer,
} from 'three';

// The room is exposed with light brighter than the screen can show. A chain
// of ever smaller copies spreads that light the way a lens does, close and
// strong around a lamp and faint across the room, and the last step develops
// the picture. A quarter-size blur also pulls the room out of focus when the
// reader looks down at a book.
const SPREAD=5;
export function optics(renderer: WebGLRenderer) {
  // Without float targets the lamps clip at white, as they do on paper.
  const type=renderer.extensions.has('EXT_color_buffer_float')?HalfFloatType:UnsignedByteType;
  const full=new WebGLRenderTarget(1,1,{ samples: 4, type });
  const small=()=>new WebGLRenderTarget(1,1,{minFilter:LinearFilter,depthBuffer:false,type});
  const reduced=small(),blurred=small();
  const falling=Array.from({length:SPREAD},small), rising=falling.slice(1).map(small);
  const still=small();
  const viewpoint=new Matrix4();
  let ready=false;
  function release(){
    if(!ready)return;
    still.dispose();
    ready=false;
  }
  const scene=new Scene(), eye=new OrthographicCamera(-1,1,1,-1,0,1);
  // Three builds the textured backdrop program inside render(). Exercise
  // it while the blur buffers are still one pixel, before the first walk.
  const previous=renderer.getRenderTarget();
  renderer.initRenderTarget(reduced);
  scene.background=reduced.texture;
  try {
    renderer.setRenderTarget(blurred);
    renderer.render(scene,eye);
  } finally {
    scene.background=null;
    renderer.setRenderTarget(previous);
  }
  const common={
    depthTest:false,depthWrite:false,blending:NoBlending,
    vertexShader:`
      varying vec2 v;
      void main(){v=uv;gl_Position=vec4(position.xy,0.,1.);}
    `,
  };
  const blur=new ShaderMaterial({
    ...common,
    uniforms:{source:{value:full.texture},radius:{value:new Vector2()}},
    fragmentShader:`
      uniform sampler2D source;
      varying vec2 v;
      uniform vec2 radius;
      void main(){
        vec3 sum=texture2D(source,v).rgb*.2;
        for(int i=1;i<=4;i++){
          vec2 u=radius*float(i);
          float w=(5.-float(i))*.04;
          sum+=w*(texture2D(source,v-u).rgb+texture2D(source,v+u).rgb);
        }
        gl_FragColor=vec4(sum,1.);
      }
    `,
  });
  const gather=new ShaderMaterial({
    ...common,
    uniforms:{source:{value:full.texture},texel:{value:new Vector2()},first:{value:true}},
    fragmentShader:`
      uniform sampler2D source;
      uniform vec2 texel;
      uniform bool first;
      varying vec2 v;
      // Weigh the first copy by brightness, so that one bright pixel on a
      // rail cannot flash a whole tile of the picture as the reader walks.
      vec3 at(float x,float y){
        vec3 c=texture2D(source,v+texel*vec2(x,y)).rgb;
        if(first){
          float peak=max(c.r,max(c.g,c.b));
          c*=smoothstep(.42,1.25,peak)/(1.+.16*peak);
        }
        return c;
      }
      void main(){
        vec3 sum=at(0.,0.)*.125;
        sum+=(at(-1.,-1.)+at(1.,-1.)+at(-1.,1.)+at(1.,1.))*.125;
        sum+=(at(-2.,0.)+at(2.,0.)+at(0.,-2.)+at(0.,2.))*.0625;
        sum+=(at(-2.,-2.)+at(2.,-2.)+at(-2.,2.)+at(2.,2.))*.03125;
        gl_FragColor=vec4(sum,1.);
      }
    `,
  });
  const spread=new ShaderMaterial({
    ...common,
    uniforms:{near:{value:full.texture},far:{value:full.texture},texel:{value:new Vector2()}},
    fragmentShader:`
      uniform sampler2D near,far;
      uniform vec2 texel;
      varying vec2 v;
      void main(){
        vec3 sum=texture2D(far,v).rgb*4.;
        for(int i=-1;i<=1;i+=2){
          float a=float(i);
          sum+=2.*(texture2D(far,v+texel*vec2(a,0.)).rgb+texture2D(far,v+texel*vec2(0.,a)).rgb);
          sum+=texture2D(far,v+texel*vec2(a,a)).rgb+texture2D(far,v+texel*vec2(a,-a)).rgb;
        }
        gl_FragColor=vec4(texture2D(near,v).rgb+sum*.0625*.86,1.);
      }
    `,
  });
  const finish=new ShaderMaterial({
    ...common,
    uniforms:{
      clearImage:{value:full.texture},soft:{value:blurred.texture},glare:{value:rising[0].texture},
      focus:{value:0},
    },
    fragmentShader:`
      varying vec2 v;
      uniform sampler2D clearImage, soft, glare;
      uniform float focus;
      ${developed}
      void main(){
        vec3 colour=texture2D(clearImage,v).rgb;
        if(focus>0.)colour=mix(colour,texture2D(soft,v).rgb,focus*.985);
        colour+=texture2D(glare,v).rgb*.115;
        vec2 offset=v-.5;
        float rim=dot(offset,offset);
        colour*=1.-.155*rim-.91*rim*rim;
        colour=mix(colour,colour*vec3(.39,.43,.47),focus);
        colour=developed(colour);
        // Print the room like film. Deepen the shadows towards green, keep
        // the brass warm, and let a bright spine near a lamp lose its colour
        // to the light instead of filling with flat orange.
        float room=1.-focus;
        float luma=dot(colour,vec3(.28,.62,.10));
        vec3 film=mix(colour,colour*colour*(3.-2.*colour),.40);
        film=mix(vec3(dot(film,vec3(.28,.62,.10))),film,1.-.30*smoothstep(.36,.92,luma));
        film*=mix(vec3(.90,1.03,1.01),vec3(1.025,1.005,.972),smoothstep(.03,.46,luma));
        colour=mix(colour,film*1.16,room);
        colour+=vec3(.004,.008,.007);
        // Half a step of noise hides the bands in the dark of the well.
        float grain=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
        colour+=(grain-.5)/255.;
        gl_FragColor=vec4(colour,1.);
      }
    `,
  });
  const strip=new Mesh(new PlaneGeometry(2,2),finish);
  strip.frustumCulled=false;
  scene.add(strip);
  return {
    compile(world: Object3D,camera: Camera,within?: Scene){
      const before=renderer.getRenderTarget();
      try{
        renderer.setRenderTarget(full);
        return renderer.compileAsync(world,camera,within);
      }finally{renderer.setRenderTarget(before);}
    },
    resize(w: number,h: number){
      release();
      full.setSize(w,h);
      reduced.setSize(Math.max(1,w>>2),Math.max(1,h>>2));
      blurred.setSize(reduced.width,reduced.height);
      let x=w,y=h;
      for(const [i,target] of falling.entries()){
        x=Math.max(1,x>>1);y=Math.max(1,y>>1);
        target.setSize(x,y);
        rising[i]?.setSize(x,y);
      }
    },
    // Whether the room is already on the plate from where the reader stands.
    exposed:(camera:Camera)=>ready&&viewpoint.equals(camera.matrixWorld),
    // Resolve the room through the same multisample target as a walk.
    // Keep only its colour, with no second depth or multisample buffer.
    still(room:Object3D,camera:Camera){
      // A whole drag can land between two paints, particularly on touch.
      if(ready&&!viewpoint.equals(camera.matrixWorld))release();
      if(!ready){
        viewpoint.copy(camera.matrixWorld);
        renderer.setRenderTarget(full);
        renderer.render(room,camera);
        renderer.setRenderTarget(null);
        still.setSize(full.width,full.height);
        renderer.initRenderTarget(still);
        renderer.copyTextureToTexture(full.texture,still.texture);
        ready=true;
      }
      return still.texture;
    },
    release,
    expose(world: Scene,camera: Camera,focus: number){
      renderer.setRenderTarget(full);
      renderer.render(world,camera);
      if(focus>0){
        strip.material=blur;
        blur.uniforms.source.value=full.texture;
        blur.uniforms.radius.value.set((3.7+focus)/full.width,0);
        renderer.setRenderTarget(reduced);
        renderer.render(scene,eye);
        blur.uniforms.source.value=reduced.texture;
        blur.uniforms.radius.value.set(0,(3.7+focus)/full.height);
        renderer.setRenderTarget(blurred);
        renderer.render(scene,eye);
      }
      strip.material=gather;
      let source=full;
      for(const target of falling){
        gather.uniforms.first.value=source===full;
        gather.uniforms.source.value=source.texture;
        gather.uniforms.texel.value.set(1/source.width,1/source.height);
        renderer.setRenderTarget(target);
        renderer.render(scene,eye);
        source=target;
      }
      strip.material=spread;
      for(let i=SPREAD-2;i>=0;i--){
        spread.uniforms.near.value=falling[i].texture;
        spread.uniforms.far.value=source.texture;
        spread.uniforms.texel.value.set(1/source.width,1/source.height);
        renderer.setRenderTarget(rising[i]);
        renderer.render(scene,eye);
        source=rising[i];
      }
      strip.material=finish;
      finish.uniforms.focus.value=focus;
      renderer.setRenderTarget(null);
    },
    compose(){
      renderer.render(scene,eye);
    },
    dispose(){
      release();
      full.dispose();
      reduced.dispose();
      blurred.dispose();
      for(const target of [...falling,...rising])target.dispose();
      blur.dispose();
      gather.dispose();
      spread.dispose();
      finish.dispose();
      strip.geometry.dispose();
    },
  };
}
