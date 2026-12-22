import { Euler, Quaternion, Vector3, type Group, type PerspectiveCamera } from 'three';
import { DEPTH, HEIGHT, interval, mix, type View } from './architecture.ts';

// Lowering and raising a book take place in the reader's frame. Distance
// is in metres travelled along the route, so neither the sway nor the fall
// depends on the refresh rate or the length of the previous frame.
export type Carry = {
  lowered:number;
  distance?:number;
  walking?:number;
  cast?:number;
};
const xAxis=new Vector3(1,0,0);
const rollAxis=new Vector3(.59,1,.11).normalize();
const twistAxis=new Vector3(0,0,1);
const centre=new Vector3(DEPTH*.5,0,0);
export const LET_GO=.557;
export const CAST_TIME=LET_GO+2.41;

// Only the gaze follows the book. Keep the stance and the point of
// release fixed while the eye catches up with the first passing floor.
const dip=.116;
const follow=(seconds:number)=>dip*interval(seconds,.067,1.14);
export function castView(rest:View,cast=0):View {
  return {...rest,pitch:rest.pitch+(dip-follow(cast-LET_GO))};
}

export function carryPose(group:Group,stage:PerspectiveCamera,carry:Carry,pitch=0) {
  const {lowered, distance=0, walking=0, cast=0}=carry;
  const phase=distance/.776 * Math.PI;
  const stride=walking*Math.sin(phase);
  const lift=walking*Math.sin(2*phase-.5);
  const tangent=Math.tan(stage.fov*Math.PI/360);
  const length=Math.max(.497,.208/tangent);
  const left=Math.min(.243,.519*length*tangent*stage.aspect);
  const forearm=new Vector3(-left+.012*stride,-.182+.008*lift,-length-.013*stride);
  const swing=new Euler(-.39-.032*lift,.72-.041*stride,-.19-.029*stride,'YXZ');
  // Ease the spine up from the hip, with the wrist leading the fore edge.
  const reach=interval(cast,0,LET_GO);
  const push=Math.sin(Math.PI*reach);
  forearm.lerp(new Vector3(-.122,.045,-.636),reach);
  forearm.y+=push*.023;
  swing.x=mix(swing.x,-.255,reach)+.092*push;
  swing.y=mix(swing.y,.261,reach);
  swing.z=mix(swing.z,-.064,reach)-.056*push;
  group.position.lerp(forearm,lowered);
  group.quaternion.slerp(new Quaternion().setFromEuler(swing),lowered);
  // Run the last part of the wrist arc up to the very same linear
  // and angular velocity that the free binding carries into the shaft.
  const t=cast-LET_GO;
  if(t<0&&t>-.183)tumble(group,t*interval(t,-.183,0),pitch);
}

// The pads slide towards the spine under load. The thumb and index
// clear its edges first. The middle and ring fingers support the book until LET_GO.
export function release(cast:number) {
  const when=cast-LET_GO;
  return {
    slide:interval(when,-.106,.106),
    open:interval(when,0,.14),
    thumb:interval(when,-.054,.102),
    index:interval(when,-.029,.121),
    drawBack:interval(when,0,.525),
    seconds:Math.max(0,when),
  };
}

// The centre of mass follows a parabola in the world, independent of the
// rotation of the boards. The local origin is on the spine, not the centre.
export function tumble(group:Group,seconds:number,pitch:number) {
  const t=seconds;
  const start=centre.clone().applyQuaternion(group.quaternion);
  const path=new Vector3(.122*t,-.62*t-4.905*Math.max(t,0)**2,-.474*t).applyAxisAngle(xAxis,-pitch);
  // The heavier spine rolls, while the lighter fore edge sweeps out
  // of the fingers. Resolve both rotations around the centre of mass.
  group.quaternion.premultiply(new Quaternion().setFromAxisAngle(rollAxis,3.71*t));
  group.quaternion.premultiply(new Quaternion().setFromAxisAngle(twistAxis,1.58*t));
  group.position.add(start).applyAxisAngle(xAxis,follow(t));
  group.quaternion.premultiply(new Quaternion().setFromAxisAngle(xAxis,follow(t)));
  const end=centre.clone().applyQuaternion(group.quaternion);
  group.position.add(path).sub(end);
  return interval(path.length(),.02,HEIGHT*10);
}
