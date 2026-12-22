import {
  LinearFilter, Matrix4, Mesh, NoBlending, OrthographicCamera, PlaneGeometry, Scene,
  ShaderMaterial, Vector2, WebGLRenderTarget, type Camera, type Object3D, type WebGLRenderer,
} from 'three';

// A small, separable diffusion kernel on the bright parts of the image
// softens the frosted glass and the foil. The same low resolution buffer
// pulls the room out of focus when the reader looks down at a book.
export function optics(renderer: WebGLRenderer) {
  const full=new WebGLRenderTarget(1,1,{ samples: 4 });
  const small=()=>new WebGLRenderTarget(1,1,{minFilter:LinearFilter,depthBuffer:false});
  const reduced=small(),blurred=small();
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
  const finish=new ShaderMaterial({
    ...common,
    uniforms:{
      clearImage:{value:full.texture},halo:{value:blurred.texture},
      focus:{value:0},aspect:{value:1},
    },
    fragmentShader:`
      varying vec2 v;
      uniform sampler2D clearImage, halo;
      uniform float focus, aspect;
      void main(){
        vec3 source=texture2D(clearImage,v).rgb;
        vec3 bloom=texture2D(halo,v).rgb;
        vec2 offset=v-.5;
        float rim=dot(offset,offset);
        float light=dot(bloom,vec3(.35,.52,.13));
        vec3 colour=mix(source,bloom,focus*.985);
        colour+=bloom*smoothstep(.29,.86,light)*.206;
        colour*=1.-.155*rim-.91*rim*rim;
        colour=mix(colour,colour*vec3(.39,.43,.47),focus);
        // Print the room like film. Deepen the shadows towards green, keep
        // the brass warm, and let a bright spine near a lamp lose its colour
        // to the light instead of filling with flat orange.
        float room=1.-focus;
        float luma=dot(colour,vec3(.28,.62,.10));
        vec3 film=mix(colour,colour*colour*(3.-2.*colour),.40);
        film=mix(vec3(dot(film,vec3(.28,.62,.10))),film,1.-.40*smoothstep(.30,.84,luma));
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
    compile(world: Scene,camera: Camera){
      const before=renderer.getRenderTarget();
      try{
        renderer.setRenderTarget(full);
        return renderer.compileAsync(world,camera);
      }finally{renderer.setRenderTarget(before);}
    },
    resize(w: number,h: number){
      release();
      full.setSize(w,h);
      reduced.setSize(Math.max(1,w>>2),Math.max(1,h>>2));
      blurred.setSize(reduced.width,reduced.height);
      finish.uniforms.aspect.value=w/h;
    },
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
      strip.material=blur;
      blur.uniforms.source.value=full.texture;
      blur.uniforms.radius.value.set((3.7+focus)/full.width,0);
      renderer.setRenderTarget(reduced);
      renderer.render(scene,eye);
      blur.uniforms.source.value=reduced.texture;
      blur.uniforms.radius.value.set(0,(3.7+focus)/full.height);
      renderer.setRenderTarget(blurred);
      renderer.render(scene,eye);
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
      blur.dispose();
      finish.dispose();
      strip.geometry.dispose();
    },
  };
}
