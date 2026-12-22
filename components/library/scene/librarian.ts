import { DoubleSide, ShaderMaterial, type MeshStandardMaterial, type SkinnedMesh } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { View } from './architecture.ts';
import { articulate } from './articulate.ts';
import type { Stride } from './route';
import { checkCancelled } from '../cancellation.ts';

// Keep the one walking figure in the lazy Library chunk. The first step,
// the standing reflection and the shadow all use the very same geometry.
function embeddedFigure() {
  const url=new URL('./visitor.glb.gz?inline',import.meta.url).href;
  const raw=atob(url.slice(url.indexOf(',')+1));
  return Uint8Array.from(raw,c=>c.charCodeAt(0)).buffer;
}

// One dark shape and nothing inside it. Zero alpha marks the figure for the
// glass, which lights the outline.
const vertexShader=/* glsl */ `
  #include <common>
  #include <skinning_pars_vertex>
  void main(){
    #include <skinbase_vertex>
    #include <begin_vertex>
    #include <skinning_vertex>
    gl_Position=projectionMatrix*modelViewMatrix*vec4(transformed,1.);
  }
`;

async function unpack(bytes:ArrayBuffer) {
  if(typeof DecompressionStream==='undefined'){
    const {gunzipSync}=await import('fflate');
    return gunzipSync(new Uint8Array(bytes)).slice().buffer;
  }
  const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).arrayBuffer();
}

export async function librarian(signal?:AbortSignal,bytes?:ArrayBuffer) {
  checkCancelled(signal);
  const figure=await unpack(bytes??embeddedFigure());
  checkCancelled(signal);
  const {scene:root}=await new GLTFLoader().parseAsync(figure,'');
  const body=root.getObjectByName('scholar') as SkinnedMesh;
  (body.material as MeshStandardMaterial).dispose();
  const player=articulate(root);
  const material=new ShaderMaterial({
    side:DoubleSide,vertexShader,
    fragmentShader:'void main(){gl_FragColor=vec4(.0045,.0085,.0075,0.);}',
  });
  const shadow=new ShaderMaterial({
    side:DoubleSide,vertexShader,colorWrite:false,
    fragmentShader:'void main(){gl_FragColor=vec4(1.);}',
  });
  body.material=material;
  body.frustumCulled=false;
  // Three still asks for a sort centre with culling disabled. Keep it
  // from skinning every vertex on the CPU for the first reflection.
  if(body.geometry.boundingSphere)body.boundingSphere=body.geometry.boundingSphere.clone();
  function pose(camera:View,time:number,stride?:Stride,standing=0) {
    player.pose(camera,time,stride,standing);
  }
  function dispose() {
    root.removeFromParent();
    body.geometry.dispose();
    body.skeleton.dispose();
    material.dispose();
    shadow.dispose();
  }
  if(signal?.aborted){dispose();checkCancelled(signal);}
  return {root,body,shadow,pose,left:player.left,right:player.right,dispose};
}
export type Librarian=Awaited<ReturnType<typeof librarian>>;
