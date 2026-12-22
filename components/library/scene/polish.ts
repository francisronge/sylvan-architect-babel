import {
  HalfFloatType, LinearFilter, LinearMipmapLinearFilter, PerspectiveCamera, Plane, UnsignedByteType,
  Vector3, Vector4, WebGLRenderTarget, type Scene, type WebGLRenderer,
} from 'three';
import { LEVEL, clamp } from './architecture.ts';
import type { Materials } from './light';

// How far a waxed board still shows a recognisable reflection.
const REACH=9.4;

// The eye mirrored in the floor it stands on. The picture it sees is upside
// down, so the boards read it with the vertical coordinate reversed. The near
// plane is tilted into the floor itself, so that nothing under the boards
// can appear above them.
export function floorCamera(eye:PerspectiveCamera,target:PerspectiveCamera,floor:number) {
  target.position.copy(eye.position);
  target.position.y=2*floor-eye.position.y;
  target.rotation.set(-eye.rotation.x,eye.rotation.y,-eye.rotation.z,'YXZ');
  target.updateMatrixWorld(true);
  target.projectionMatrix.copy(eye.projectionMatrix);
  const {elements:m}=target.projectionMatrix;
  // Lengyel's oblique frustum. The far plane is given up for it.
  const plane=new Plane(new Vector3(0,1,0),-floor-.004).applyMatrix4(target.matrixWorldInverse);
  const clip=new Vector4(plane.normal.x,plane.normal.y,plane.normal.z,plane.constant);
  const corner=new Vector4((Math.sign(clip.x)+m[8])/m[0],(Math.sign(clip.y)+m[9])/m[5],-1,(1+m[10])/m[14]);
  clip.multiplyScalar(2/clip.dot(corner));
  m[2]=clip.x; m[6]=clip.y; m[10]=clip.z+1; m[14]=clip.w;
  target.projectionMatrixInverse.copy(target.projectionMatrix).invert();
  return target;
}

// The waxed parquet mirrors its own storey. A picture at a third of the size
// is enough, since the grain of the boards breaks it up again.
export function polish(renderer:WebGLRenderer,materials:Materials) {
  const type=renderer.extensions.has('EXT_color_buffer_float')?HalfFloatType:UnsignedByteType;
  const target=new WebGLRenderTarget(1,1,{type,magFilter:LinearFilter,minFilter:LinearMipmapLinearFilter,generateMipmaps:true});
  const below=new PerspectiveCamera(), sight=new PerspectiveCamera();
  // Which rooms the reflection can contain is decided with an ordinary
  // frustum. The tilted one has no far plane to test against.
  below.userData.sight=sight;
  const {polish:picture,polished}=materials.uniforms;
  return {
    resize(width:number,height:number){
      target.setSize(Math.max(1,Math.round(width/2.6)),Math.max(1,Math.round(height/2.6)));
    },
    reflect(room:Scene,eye:PerspectiveCamera){
      const floor=Math.floor((eye.position.y+.105)/LEVEL)*LEVEL;
      const height=eye.position.y-floor;
      // Between two storeys the eye passes through the boards.
      const strength=clamp((height-.12)/.3)*clamp((2.33-height)/.12);
      picture.value=null;
      polished.value.set(floor,0,1,1);
      if(!strength)return;
      floorCamera(eye,below,floor);
      sight.position.copy(below.position);
      sight.quaternion.copy(below.quaternion);
      sight.fov=eye.fov;sight.aspect=eye.aspect;sight.near=eye.near;sight.far=REACH;
      sight.updateProjectionMatrix();
      sight.updateMatrixWorld(true);
      const before=renderer.getRenderTarget();
      try{
        renderer.setRenderTarget(target);
        renderer.render(room,below);
      }finally{renderer.setRenderTarget(before);}
      picture.value=target.texture;
      polished.value.set(floor,strength,target.width,target.height);
    },
    // Other pictures of the room, such as the one in the looking glass, look
    // at the boards from elsewhere.
    release(){picture.value=null;polished.value.y=0;},
    dispose(){target.dispose();},
  };
}
