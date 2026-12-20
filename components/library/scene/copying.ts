import { DoubleSide, Euler, MeshDepthMaterial, PerspectiveCamera, Quaternion, Vector3 } from 'three';
import { clamp, interval, mix } from './architecture.ts';
import { apply, coverAngle, HANDOVER, LAID_OPEN, holdLeft, holdRight, supportAtEdge } from './reading.ts';
import { carryPose } from './carry.ts';
import { CANT, volume, type Volume } from './volume.ts';
import type { Hands } from './hand.ts';
import { printCanvas } from './gilding.ts';
import type { World } from './world';
import type { Plates } from '../facsimile';

export const LIFT_PAIR=2.605, WRITE_COPY=1.07;
const OPEN=1.056, SUPPORTED=1.486, EXCHANGE=1.958;

// Each wrist changes ownership below the field of view. The left starts
// at the spine of the closed book and follows the opening cover
// to its outer edge. The free hand then raises a second volume by its own binding.
export function copying(world:World,original:Volume,hands:Hands,plates:Plates) {
  const {actors,camera,stage}=world;
  const twin=volume(world.materials,false);
  twin.group.visible=false;
  actors.add(twin.group);
  const inks=[plates.page,plates.copy].map(printCanvas);
  const {left,right}=hands;
  const target=new Vector3(),angle=new Quaternion(),pose=new Euler(0,0,0,'YXZ');
  const first=original.paint.uniforms, second=twin.paint.uniforms;
  const fromLamp=new PerspectiveCamera();
  fromLamp.matrixAutoUpdate=false;
  const depthOnly=new MeshDepthMaterial({side:DoubleSide,colorWrite:false});

  // The hands are posed in eye space. Bring the lamp into the same
  // frame, retaining the traveller's depth already in the shadow map.
  function cast(lamp:PerspectiveCamera){
    const {renderer}=world;
    fromLamp.projectionMatrix.copy(lamp.projectionMatrix);
    fromLamp.matrix.multiplyMatrices(camera.matrixWorldInverse,lamp.matrixWorld);
    fromLamp.updateMatrixWorld(true);
    const auto=renderer.autoClear,material=actors.overrideMaterial;
    try{
      actors.overrideMaterial=depthOnly;
      renderer.autoClear=false;
      renderer.render(actors,fromLamp);
    }finally{
      actors.overrideMaterial=material;
      renderer.autoClear=auto;
    }
  }
  function show(seconds:number,written:number,time:number){
    const start=interval(seconds,0,.79);
    // A portrait frame uses a high left hand and a low right hand. Keep
    // both books at arm's length and widen the lens as they rise.
    const tall=camera.aspect<.92?1:0;
    const eye=Math.tan(camera.fov*Math.PI/360);
    const span=tall?.606:.92;
    const tan=mix(eye,Math.max(eye,span/camera.aspect),start);
    stage.fov=Math.atan(tan)*360/Math.PI;
    stage.aspect=camera.aspect;
    stage.updateProjectionMatrix();
    const depth=Math.max(.702,.398/tan);
    const centre=mix(.252,.097,tall);
    const y=-depth*Math.min(tan,.89)*mix(.203,.062,tall);
    // The opposite hand must keep its pinch until the first hand has
    // rounded the corner. The hinge and grip each ease their own motion.
    const opening=seconds<OPEN?mix(HANDOVER,LAID_OPEN,clamp((seconds-.22)/(OPEN-.22)))
      :mix(LAID_OPEN,1,clamp((seconds-OPEN)/(SUPPORTED-OPEN)));
    const open=coverAngle(opening);
    const shift=interval(seconds,.97,1.79);
    const rise=interval(seconds,EXCHANGE,LIFT_PAIR);
    const lift=Math.sin(Math.PI*rise);
    const group=original.group;
    const breath=shift*Math.sin(time*1.76);
    const balance=shift*Math.sin(time*1.24+.97);

    first.impression.value=inks[0];
    first.written.value=1.04;
    second.edition.value.copy(first.edition.value);
    second.impression.value=inks[1];
    second.written.value=written;
    original.open(open);
    original.illuminate(mix(.72,1,start));
    group.visible=true;
    carryPose(group,stage,{lowered:1});
    target.set(-.116*(1-open)-centre*shift,y-.017*Math.sin(shift*Math.PI)+tall*shift*.208,-depth-.051*Math.sin(open*Math.PI)-.052*tall*shift);
    pose.set(-.29-.089*shift+.083*tall*shift,.183-.252*open+(.432-.24*tall)*shift,.044-.12*shift);
    target.y+=.0042*breath+.002*balance;
    pose.x+=.009*breath;
    pose.z+=.007*balance;
    group.position.lerp(target,start);
    group.quaternion.slerp(angle.setFromEuler(pose),start);
    group.add(left.wrist);
    left.wrist.visible=true;
    const l=holdLeft(opening,original,open,false,0,true);
    const outside=.061*tall*interval(opening,LAID_OPEN,.992);
    l.position.x-=outside;
    l.position.z+=outside*Math.tan(2*CANT);
    apply(left,l);

    const separating=interval(seconds,SUPPORTED,EXCHANGE);
    if(seconds<EXCHANGE){
      twin.group.visible=false;
      group.add(right.wrist);
      right.wrist.visible=seconds>0;
      const r=holdRight(Math.min(opening,LAID_OPEN),original,true,false,1-interval(seconds,.028,.498)+separating);
      // The second book waits at the right hip. Clear the fore edge
      // sideways on a narrow screen instead of reaching towards the floor.
      const aside=interval(separating,.18,1);
      r.position.x+=.171*tall*aside;
      r.position.y+=.217*tall*aside;
      r.position.z+=.137*tall*aside;
      apply(right,r);
    }else{
      twin.group.visible=true;
      twin.open(1);
      twin.illuminate(1);
      // Include the tipped upper corner, even with a very wide phone lens.
      const bottom=-depth*tan-.24;
      const raised=y+.017-.195*tall;
      twin.group.position.set(centre+.036*(1-rise),mix(bottom,raised,rise)+.021*lift,-depth+.029-.022*tall+.113*(1-rise));
      twin.group.rotation.set(-.361-.11*lift-.074*tall,-.348+.23*tall+.183*(1-rise),.043+.072*lift,'YXZ');
      twin.group.position.y+=.004*breath-.0027*balance;
      twin.group.rotation.x+=.008*Math.sin(time*1.76-.35);
      twin.group.rotation.z-=.009*balance;
      twin.group.add(right.wrist);
      right.wrist.visible=true;
      const r=holdRight(1,twin,true,true);
      apply(right,r);
      twin.group.updateMatrixWorld(true);
    }
    group.updateMatrixWorld(true);
    left.reach(stage,1.08*supportAtEdge(opening));
    if(right.wrist.visible)right.reach(stage,Math.max(supportAtEdge(opening),.83*(1-rise)));
    hands.contact(original,undefined,twin.group.visible?twin:original);
  }
  // The reader can change the second impression at the desk. Both
  // canvases have the same size, so reuse the texture and the pose.
  function reprint(page=plates.copy) {
    if(inks[1].image===page)return;
    inks[1].image=page;
    inks[1].needsUpdate=true;
  }
  return {show,cast,book:plates.book,reprint,dispose(){
    first.impression.value=null;
    first.written.value=0;
    depthOnly.dispose();
    for(const ink of inks)ink.dispose();
    twin.dispose();
  }};
}
