import { Box3, Frustum, Matrix4, type Camera, type Object3D } from 'three';
import { GLASS_X, LEVEL, ROOM, STAIR_R, STAIR_X, WALL, WELL } from './architecture.ts';

// Each tower is open vertically at the well or the stair. Between towers
// the view is limited to the width of a doorway. Project a box back to
// those openings before submitting all the joinery behind it to WebGL.
// Rectangles enclosing the holes are conservative at oblique angles.
export function sightLines() {
  const sections:{root:Object3D;bounds:Box3}[]=[];
  const frustum=new Frustum(), projection=new Matrix4(), window=new Box3();
  function track(root:Object3D,top?:number) {
    const bounds=new Box3().setFromObject(root).expandByScalar(.05);
    if(top!==undefined)bounds.max.y=Math.max(top,bounds.max.y);
    sections.push({root,bounds});
  }
  function inSight(camera:Camera,box:Box3,reflection:boolean) {
    if(!frustum.intersectsBox(box))return false;
    const a=box.min,b=box.max,eye=camera.position;
    const nearZ=eye.z<a.z?a.z:b.z,farZ=eye.z<a.z?b.z:a.z;
    const side=eye.z<a.z?1:-1;
    // Both ends of each passage constrain the view.
    const first=Math.floor((side*eye.z+ROOM/2)/ROOM);
    for(let k=first;k*ROOM-WALL<side*nearZ;k++)for(const offset of [-WALL+.06,WALL-.06]){
      const door=side*(k*ROOM+offset);
      // Inside the moulding a projected opening can be closer than
      // the near clipping plane, even when the whole room is visible.
      if(side*(door-eye.z)<=.10||side*(nearZ-door)<=0)continue;
      const t=(door-eye.z)/(nearZ-eye.z),u=(door-eye.z)/(farZ-eye.z);
      const left=eye.x+Math.min(t*(a.x-eye.x),u*(a.x-eye.x));
      // The virtual camera can be behind the wall. Only openings
      // beyond the clipping plane of the mirror can occlude its view.
      if(reflection&&left<=GLASS_X)continue;
      window.min.set(Math.max(-1.05,left),
        eye.y+Math.min(t*(a.y-eye.y),u*(a.y-eye.y)),door);
      window.max.set(Math.min(1.05,eye.x+Math.max(t*(b.x-eye.x),u*(b.x-eye.x))),
        eye.y+Math.max(t*(b.y-eye.y),u*(b.y-eye.y)),door);
      if(window.isEmpty()||!frustum.intersectsBox(window))return false;
    }
    const up=eye.y<a.y?1:-1;
    const near=up>0?a.y:b.y,far=up>0?b.y:a.y;
    const plane=Math.ceil(up*eye.y/LEVEL)*LEVEL*up;
    if(up*(near-plane)<=0||Math.abs(eye.y-plane)<.10||reflection)return true;
    const t=(plane-eye.y)/(near-eye.y),u=(plane-eye.y)/(far-eye.y);
    const left=eye.x+Math.min(t*(a.x-eye.x),u*(a.x-eye.x));
    const right=eye.x+Math.max(t*(b.x-eye.x),u*(b.x-eye.x));
    const back=eye.z+Math.min(t*(a.z-eye.z),u*(a.z-eye.z));
    const front=eye.z+Math.max(t*(b.z-eye.z),u*(b.z-eye.z));
    for(let k=Math.ceil((back-WELL-.05)*2/ROOM);k*ROOM/2<=front+WELL+.05;k++){
      const x=k%2?STAIR_X:0,z=k*ROOM/2;
      const w=k%2?STAIR_R+.05:1.66,d=k%2?STAIR_R+.05:WELL+.05;
      window.min.set(Math.max(x-w,left),plane,Math.max(z-d,back));
      window.max.set(Math.min(x+w,right),plane,Math.min(z+d,front));
      if(!window.isEmpty()&&frustum.intersectsBox(window))return true;
    }
    return false;
  }
  function prepare(camera:Camera,reflection:boolean){
    frustum.setFromProjectionMatrix(projection.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
    for(const {root,bounds} of sections)root.visible=inSight(camera,bounds,reflection);
  }
  return {track,prepare};
}
