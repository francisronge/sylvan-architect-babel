import {
  AdditiveBlending, BufferGeometry, Color, Group, InstancedMesh, Mesh, Object3D, PerspectiveCamera,
  BackSide, MeshBasicMaterial, PlaneGeometry, Scene, SphereGeometry, ShaderMaterial, Vector3, Vector4, WebGLRenderer,
} from 'three';
import { LEVEL, ROOM, LAMP_X, LAMP_Y, SIDE, TAN, WALL, WELL, COLUMNS, fieldOfView, renderDensity, type Slot, type View } from './architecture';
import { prepareGlass } from './glass';
import { optics } from './optics';
import { polish } from './polish';
import { motes } from './motes';
import { sightLines } from './sight';
import { mapSurfaces } from './irradiance';
import { DOOR, gallery, shelfDepth } from './gallery';
import { stair, passage } from './passage';
import { shelve } from './bindings';
import { lampHalo, loadMaterials, wellLight, type Materials } from './light';
import { checkCancelled } from '../cancellation.ts';

const mist = () => new ShaderMaterial({
  transparent: true, depthWrite: false, blending: AdditiveBlending,
  vertexShader: `
    varying vec2 coord;
    varying float depth;
    void main(){
      vec4 center=modelViewMatrix*vec4(0.,0.,0.,1.);
      depth=-center.z;
      center.xy+=position.xy*2.6;
      coord=uv-.5;
      gl_Position=projectionMatrix*center;
    }
  `,
  fragmentShader: `
    varying vec2 coord;
    varying float depth;
    ${lampHalo}
    void main(){
      gl_FragColor=lampHalo(coord,depth);
    }
  `,
});

import { ARRIVAL } from './route';
export { ARRIVAL };
export function setView(camera: PerspectiveCamera, v: View) {
  camera.position.set(v.x,v.y,v.z);
  camera.rotation.set(v.pitch,v.yaw,0,'YXZ');
  camera.updateMatrixWorld();
}

function architecture(scene: Object3D, materials: Materials) {
  const sight=sightLines();
  const distance = new ShaderMaterial({
    side: BackSide, depthWrite: false,
    vertexShader: `
      varying vec3 direction;
      void main(){
        direction=position;
        gl_Position=projectionMatrix*vec4(mat3(viewMatrix)*position,1.);
      }
    `,
    fragmentShader: `
      varying vec3 direction;
      ${wellLight}
      // Gallery after gallery goes on past the last doorway that is built.
      // Step from one to the next until the sight line meets a wall or a floor.
      vec3 galleries(vec3 ray){
        float ahead=max(abs(ray.z),.02);
        vec3 eye=vec3(cameraPosition.x,mod(cameraPosition.y+.105,${LEVEL})-.105,
          (mod(cameraPosition.z+${ROOM/2},${ROOM})-${ROOM/2})*sign(ray.z));
        vec3 seen=vec3(0.);
        float left=1.,reach=0.;
        for(int i=3;i<19;i++){
          float middle=float(i)*${ROOM}-eye.z;
          for(int side=-1;side<=1;side+=2){
            float rail=(middle+float(side)*${WELL})/ahead,wall=(middle+float(side)*${WALL})/ahead;
            vec2 q=eye.xy+ray.xy*rail;
            float soft=rail*.0016;
            float metal=(1.-smoothstep(.022,.022+soft,abs(q.y-.52)))*step(abs(q.x),${WELL*TAN});
            vec2 w=eye.xy+ray.xy*wall;
            // How far the sight line passes outside the doorway.
            float past=max(abs(w.x)-${DOOR},w.y-2.18);
            float shut=smoothstep(-.5*soft,.5*soft,past);
            float gilt=1.-smoothstep(.011,.011+.55*soft,abs(past-.018));
            float boards=1.-smoothstep(-soft,soft,w.y);
            reach=wall;
            vec3 surface=mix(vec3(.040,.075,.056),vec3(.62,.41,.17),gilt);
            // Lamplit books stand on either side of the farther doorway.
            if(side>0)surface=mix(surface,vec3(.34,.17,.065),smoothstep(1.55,1.75,abs(w.x)));
            surface=mix(surface,vec3(.17,.105,.055),boards);
            float veil=1.-exp(-.0125*reach);
            float hit=max(shut,boards);
            seen+=left*metal*mix(vec3(.62,.41,.17),hallLight(rail),veil);
            left*=1.-metal;
            seen+=left*hit*mix(surface,hallLight(wall),veil);
            left*=1.-hit;
          }
          float lamps=middle/ahead;
          vec2 q=eye.xy+ray.xy*lamps;
          float globe=length(vec2(abs(q.x)-${LAMP_X},q.y-${LAMP_Y}));
          seen+=left*vec3(1.4,.98,.50)*(1.-smoothstep(.10,.12+lamps*.0016,globe));
          if(left<.01)break;
        }
        return seen+left*hallLight(200.);
      }
      void main(){
        vec3 ray=normalize(direction);
        vec3 farEnd=galleries(ray);
        float steep=smoothstep(.56,.95,abs(ray.y));
        // The shaft goes on past the last storey that is built. Follow the ray
        // to the side it meets, and find the railing or the open floor there.
        vec2 p=vec2(cameraPosition.x,mod(cameraPosition.z+${ROOM/2},${ROOM})-${ROOM/2});
        float reach=1e4;
        for(int i=0;i<3;i++){
          float a=float(i)*${SIDE};
          vec2 side=vec2(sin(a),cos(a));
          float m=dot(ray.xz,side);
          if(abs(m)>1e-5)reach=min(reach,(sign(m)*${WELL}-dot(p,side))/m);
        }
        float y=cameraPosition.y+ray.y*max(reach,0.);
        float storey=mod(y+.21,${LEVEL});
        float soft=clamp(fwidth(y),.001,4.);
        float wood=1.-smoothstep(.045,.045+soft,abs(storey-.745));
        float brass=1.-smoothstep(.022,.022+soft,abs(storey-.700));
        brass+=1.-smoothstep(.02,.02+soft,abs(storey-.29));
        float boards=1.-smoothstep(.21,.21+soft,storey);
        vec3 seen=mix(vec3(.30,.215,.095),vec3(.045,.085,.062),boards)+vec3(.62,.41,.17)*brass;
        seen=mix(seen,vec3(.17,.078,.036),wood);
        seen=mix(seen,vec3(.36,.275,.125),smoothstep(.25,1.6,soft));
        float height=abs(y-cameraPosition.y);
        vec3 shaft=mix(seen,wellLight(height),1.-exp(-.034*height));
        gl_FragColor=vec4(mix(farEnd,shaft,steep),1.);
      }
    `,
  });
  const voidMesh=new Mesh(new SphereGeometry(42,32,24),distance);
  voidMesh.frustumCulled=false;
  voidMesh.renderOrder=-1;
  scene.add(voidMesh);
  const galleryNear = gallery(true), galleryFar = gallery(false);
  const hall = passage(true), flight = stair(true);
  const { shelves }=mapSurfaces([galleryNear,hall,flight]);
  const volumes = shelve(materials,1,shelves,true), farVolumes = shelve(materials,0,shelves);
  const next=shelve(materials,1,shelves), previous=shelve(materials,1,shelves);
  const adjacent=(side:number)=>side<0?next:previous;
  const light = mist(), plane = new PlaneGeometry();
  const add = (obj: Object3D, y: number, z: number,lamps=false) => {
    obj.position.set(0,y,z);
    scene.add(obj);
    // The halo grows to 2.6 metres in its vertex shader.
    sight.track(obj,lamps?y+LAMP_Y+1.3:undefined);
    return obj;
  };
  const section = (level: number, row: number) => {
    const main = level===0 && row===0;
    const near = Math.abs(level)<=1 && Math.abs(row)<=2;
    const room = new Group();
    room.add(new Mesh(near?galleryNear:galleryFar,materials.solid));
    const cases=main?volumes.cases:level===0&&Math.abs(row)===1?adjacent(row).cases:undefined;
    if(cases)room.add(...cases);
    else room.add(farVolumes.cases[0].clone());
    if (near) for (const sign of [-1,1]) {
      const halo = new Mesh(plane,light);
      halo.position.set(sign*LAMP_X,LAMP_Y,.0);
      room.add(halo);
    }
    add(room,level*LEVEL,row*ROOM,near);
    if(cases)for(const wall of cases)sight.track(wall);
  };
  // From the middle of a vestibule one can see through the well in the
  // next room, into the halls on the floors above and below it.
  for (let row=-3; row<=3; row++) {
    const floors=row===0?12:Math.abs(row)<=2?2:0;
    for (let level=-floors; level<=floors; level++) section(level,row);
    if (row===3) continue;
    const z=(row+.5)*ROOM;
    const reach=Math.abs(z)<ROOM ? 10 : Math.abs(z)<2*ROOM ? 2 : 0;
    for (let level=-reach; level<=reach; level++) {
      add(new Mesh(flight,materials.solid),level*LEVEL,z);
      if (Math.abs(level)<=2) add(new Mesh(hall,materials.solid),level*LEVEL,z);
    }
  }
  return { volumes, adjacent, light, distance, sight };
}

export function releaseGeometry(root: Object3D) {
  const geometry = new Set<BufferGeometry>();
  root.traverse(child => {
    if (child instanceof Mesh) geometry.add(child.geometry);
    if (child instanceof InstancedMesh) child.dispose();
  });
  for (const item of geometry) item.dispose();
}

// A submitted draw can leave seconds of work in the driver. Let the native
// catalogue take input while that work completes. Check the fence independently
// of animation frames, which can be suspended while a book is being restored.
async function waitForDraws(renderer:WebGLRenderer,signal?:AbortSignal) {
  checkCancelled(signal);
  const gl=renderer.getContext();
  if(!('fenceSync' in gl))return;
  const fence=gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0);
  if(!fence)return;
  gl.flush();
  try{
    await new Promise<void>(resolve=>{
      let timer:number|undefined;
      function done(){
        window.clearTimeout(timer);
        signal?.removeEventListener('abort',done);
        resolve();
      }
      const poll=()=>{
        if(gl.clientWaitSync(fence,0,0)===gl.TIMEOUT_EXPIRED)timer=window.setTimeout(poll,8);
        else done();
      };
      signal?.addEventListener('abort',done,{once:true});
      poll();
    });
  }finally{gl.deleteSync(fence);}
  checkCancelled(signal);
  if(gl.isContextLost())throw new Error('The graphics context was lost.');
}

export async function makeWorld(canvas: HTMLCanvasElement, signal?:AbortSignal) {
  const renderer = new WebGLRenderer({
    canvas, antialias: true, powerPreference: 'low-power', alpha: false,
  });
  const scene = new Scene();
  scene.background = new Color(0x03090a);
  const camera = new PerspectiveCamera(62,1,.013,44);
  scene.add(camera);
  setView(camera,ARRIVAL);
  // Keep the single-pixel draw alive until the glass takes over its program.
  const mirror=prepareGlass(renderer);
  let materials:Materials|undefined;
  try {
    mirror.link();
    materials=await loadMaterials(signal);
    const anisotropy=Math.min(8,renderer.capabilities.getMaxAnisotropy());
    for(const texture of materials.textures)texture.anisotropy=anisotropy;
    // Upload even the hidden edges before the entrance clock starts.
    // Leave time for the Catalogue to respond between uploads.
    let start=performance.now();
    for(const texture of materials.textures){
      checkCancelled(signal);
      renderer.initTexture(texture);
      if(performance.now()-start>10){
        await new Promise<void>(resume=>setTimeout(resume,0));
        start=performance.now();
      }
    }
    // A quick round trip through Replay can leave draws from the previous
    // room ahead of the uploads. Do not make a blocking driver query yet.
    await waitForDraws(renderer,signal);
    mirror.draw();
  } catch(error) {
    mirror.dispose();
    materials?.dispose();
    renderer.dispose();
    throw error;
  }
  const room=new Scene();
  scene.add(room);
  const { volumes, adjacent, light, distance, sight } = architecture(room,materials);
  // The reflected eye sees different openings from the reader. The
  // still exposure also renders the room as a scene of its own.
  scene.onBeforeRender=room.onBeforeRender=(_renderer,_scene,eye)=>{
    if(room.visible)sight.prepare(eye.userData.sight??eye,eye!==camera);
  };
  const glints=volumes.glints!;
  scene.add(glints);
  const {freezeSpines,stillRoom,overStill,screenSize}=materials.uniforms;
  const dust=motes(materials.uniforms.sparkle,screenSize);
  scene.add(dust.dust);
  const lens = optics(renderer), wax = polish(renderer,materials);
  const stage=new PerspectiveCamera(62,1,.008,44), actors=new Scene();
  const shelves=new Mesh(shelfDepth(),new MeshBasicMaterial({colorWrite:false}));
  // Reading uses its own depth buffer. Keep the neighbouring spines
  // and shelf lip in it until the moving book has cleared its slot.
  const occluders=new Group();
  const neighbours=[-1,1].map(offset=>{
    const mesh=new Mesh(volumes.cases[0].geometry,shelves.material);
    return {mesh,offset};
  });
  for(const mesh of [shelves,...neighbours.map(n=>n.mesh)]){
    mesh.matrixAutoUpdate=false;
    mesh.renderOrder=-1;
    occluders.add(mesh);
  }
  occluders.visible=false;
  actors.add(occluders);
  const size = new Vector3();
  function resize(width: number, height: number, dpr: number) {
    const ratio = renderDensity(width,height,dpr);
    if (size.x===width && size.y===height && size.z===ratio) return false;
    size.set(width,height,ratio);
    camera.aspect=width/height;
    camera.fov=fieldOfView(camera.aspect);
    camera.updateProjectionMatrix();
    renderer.setDrawingBufferSize(width,height,ratio);
    lens.resize(canvas.width,canvas.height);
    wax.resize(canvas.width,canvas.height);
    screenSize.value.set(canvas.width,canvas.height);
    return true;
  }
  return {
    camera, scene, renderer, materials, volumes, adjacent, resize, actors, stage,
    invalidate:lens.release,
    // A book lying in the room and one in the hands use two pipelines.
    // Link both ahead of the walk that brings them into view.
    ready:(still:Object3D,held:Object3D)=>Promise.all([lens.compile(still,camera,scene),renderer.compileAsync(held,stage,actors)]),
    async prepare(wrist:Object3D,catalogue:Object3D) {
      await Promise.all([
        lens.compile(scene,camera),
        renderer.compileAsync(actors,stage),
        renderer.compileAsync(wrist,stage,actors),
      ]);
      checkCancelled(signal);
      // The binding uses a different pipeline in the hand and in the room.
      // Exercise both before the canvas is shown or the entrance clock runs.
      const prior=renderer.getViewport(new Vector4());
      const z=stage.position.z;
      try{
        stage.position.z=.45;
        renderer.setViewport(0,0,1,1);
        occluders.visible=true;
        renderer.render(actors,stage);
        renderer.render(catalogue,stage);
        // Leave a cancellation point between the covers and the rest
        // of the room. Otherwise a quick return can queue two complete
        // openings on the same graphics driver.
        await waitForDraws(renderer,signal);
        renderer.render(wrist,stage);
        lens.expose(scene,camera,0);
        lens.compose();
      }finally{
        occluders.visible=false;
        stage.position.z=z;
        renderer.setViewport(prior);
      }
      await waitForDraws(renderer,signal);
    },
    paint(focus = 0, still=false, slot?:Slot) {
      occluders.visible=slot!==undefined;
      if(slot){
        shelves.matrix.makeRotationY(-slot.wall*SIDE).premultiply(camera.matrixWorldInverse);
        shelves.matrixWorldNeedsUpdate=true;
        for(const {mesh,offset} of neighbours){
          const column=slot.column+offset;
          mesh.visible=column>=0&&column<COLUMNS;
          if(!mesh.visible)continue;
          mesh.matrix.multiplyMatrices(camera.matrixWorldInverse,volumes.at({...slot,column}));
          mesh.matrixWorldNeedsUpdate=true;
        }
      }
      dust.follow(camera.position);
      const backdrop=scene.background;
      try {
        if(!still||!lens.exposed(camera))wax.reflect(room,camera);
        if(still){
          freezeSpines.value=true;
          stillRoom.value=scene.background=lens.still(room,camera);
          freezeSpines.value=false;
          room.visible=false;
          overStill.value=true;
          glints.visible=glints.count>0;
        }else lens.release();
        lens.expose(scene,camera,focus);
      }finally{
        wax.release();
        freezeSpines.value=false;
        stillRoom.value=null;
        glints.visible=overStill.value=false;
        room.visible=true;
        scene.background=backdrop;
      }
      this.foreground();
    },
    foreground(){
      lens.compose();
      if (actors.children.length>1) {
        renderer.autoClear=false;
        renderer.clearDepth();
        materials.uniforms.headroom.value=false;
        renderer.render(actors,stage);
        materials.uniforms.headroom.value=true;
        renderer.autoClear=true;
      }
    },
    dispose() {
      shelves.geometry.dispose();
      shelves.material.dispose();
      releaseGeometry(scene);
      lens.dispose();
      wax.dispose();
      dust.dispose();
      mirror.dispose();
      materials.dispose();
      light.dispose();
      distance.dispose();
      renderer.dispose();
    },
  };
}
export type World = Awaited<ReturnType<typeof makeWorld>>;
