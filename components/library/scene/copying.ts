import { DoubleSide, Euler, Matrix4, MeshDepthMaterial, PerspectiveCamera, Quaternion, Vector3 } from 'three';
import { CLOSET_Z, DESK, HEIGHT, INKWELL, LEDGE, MIRROR_X, ROOM, SLOPE, clamp, interval, mix, type View } from './architecture.ts';
import { apply, coverAngle, HANDOVER, LAID_OPEN, holdLeft, holdRight, supportAtEdge } from './reading.ts';
import { PALM, PEN_GRIP, penGrip, RELAXED } from './grasps.ts';
import { carryPose } from './carry.ts';
import { CANT, FLAT, volume, type Volume } from './volume.ts';
import type { Grasp, Hands } from './hand.ts';
import { printCanvas } from './gilding.ts';
import { nib, quill, shaftAt, WRITING } from './quill.ts';
import type { World } from './world';
import type { Plates } from '../facsimile';

// The original goes up on the ledge, the left hand comes down to hold
// the blank page, and the right hand takes the quill from the inkwell.
// Past 1 the page is dry and the hand comes to rest beside it.
export const LIFT_PAIR=3.45, WRITE_COPY=2.4, WRITTEN=1.3;
export const SET_DOWN=1.62;
const OPEN=1.056, CLEAR=1.93, TAKEN=2.42;

// Starts gently and then turns at an even rate.
const ease=(t:number)=>{const x=clamp(t);return x<.2?x*x/.4:x-.1+.1*interval(x,.2,1);};
const AMBER=new Vector3(.054,-.014,-.123);
const turn=(x:number,y=0,z=0)=>new Quaternion().setFromEuler(new Euler(x,y,z,'YXZ'));
const rigid=(position:Vector3,rotation:Quaternion)=>new Matrix4().compose(position,rotation,new Vector3(1,1,1));

const pitch=Math.atan2(SLOPE.high-SLOPE.low,SLOPE.foot-SLOPE.head);
const LEAN=.29;
// How far the quill is rolled in the fingers, in the well and on the page.
const IN_WELL=-.35, ON_PAGE=-1.2;
// Both books in the frame of the desk. The binding lies along the slope
// or against the back of the recess, and its foot rests on the wood.
// An open binding reaches this far behind its own origin.
const THICK=.054;
const onSlope=rigid(new Vector3(0,DESK+SLOPE.low+.002,SLOPE.foot-.008)
  .add(new Vector3(0,Math.cos(pitch),Math.sin(pitch)).multiplyScalar(THICK))
  .add(new Vector3(0,Math.sin(pitch),-Math.cos(pitch)).multiplyScalar(HEIGHT/2)),turn(pitch-Math.PI/2));
const onLedge=rigid(new Vector3(0,DESK+LEDGE+Math.cos(LEAN)*HEIGHT/2+Math.sin(LEAN)*THICK,-.505-Math.sin(LEAN)*HEIGHT/2),turn(-LEAN).multiply(turn(0,-CANT)));
const inWell=new Matrix4().makeTranslation(INKWELL.x,DESK+LEDGE+.083,INKWELL.z);

export const deskAt=(side:number)=>new Matrix4().makeRotationY(Math.PI/2).setPosition(MIRROR_X,0,side*ROOM/2+CLOSET_Z);

const narrow=(aspect:number)=>1-interval(aspect,.5,.85);

// Lean in to set the original on the ledge and to reach the inkwell,
// then ease back to where both books are in view.
export function overDesk(view:View,aspect:number,seconds:number):View {
  const tall=narrow(aspect),wide=interval(aspect,1.6,2.6);
  const settled=interval(seconds,.52,2.9);
  const reach=interval(seconds,.62,1.55)*(1-interval(seconds,TAKEN-.2,LIFT_PAIR));
  // A short, wide window has to hold the two books one above the other.
  return {...view,x:view.x-mix(settled*(mix(.188,.123,tall)-.19*wide),mix(.366,.243,tall),reach),
    y:view.y+settled*(mix(.015,.06,tall)+.03*wide)*(1-reach),
    pitch:view.pitch-mix(settled*(mix(.062,.10,tall)-.115*wide),-.15,reach),
    yaw:view.yaw-.13*tall*interval(seconds,SET_DOWN,TAKEN-.1)*(1-interval(seconds,TAKEN+.05,LIFT_PAIR))};
}

export function copying(world:World,original:Volume,hands:Hands,plates:Plates,side:number) {
  const {actors,camera,stage,scene,materials}=world;
  const desk=deskAt(side);
  const twin=volume(materials,false);
  const pen=quill();
  actors.add(pen.mesh);
  const inks=[plates.page,plates.copy].map(printCanvas);
  const {left,right}=hands;
  const angle=new Quaternion(),target=new Vector3(),pose=new Euler(0,0,0,'YXZ'),one=new Vector3();
  const first=original.paint.uniforms, second=twin.paint.uniforms;
  const fromLamp=new PerspectiveCamera();
  fromLamp.matrixAutoUpdate=false;
  const depthOnly=new MeshDepthMaterial({side:DoubleSide,colorWrite:false});
  const clear=second.fingers.value;
  const toEye=new Matrix4(), book=new Matrix4(), page=new Matrix4(), held=new Matrix4();

  // The blank copy already lies open on the slope when the reader turns
  // into the recess. It belongs to the room until the hands reach it.
  function wait() {
    original.paint.uniforms.impression.value=null;
    pen.mesh.visible=false;
    materials.uniforms.quillTaken.value=false;
    scene.add(twin.group);
    // Half light there matches the reading light in the hands.
    twin.illuminate(.52);
    second.amber.value.set(0,0,0);
    desk.clone().multiply(onSlope).decompose(twin.group.position,twin.group.quaternion,twin.group.scale);
    second.inRoom.value.identity();
    second.written.value=0;
  }
  second.edition.value.copy(first.edition.value);
  second.impression.value=inks[1];
  twin.open(FLAT);
  wait();
  void world.ready(twin.group,pen.mesh);
  // The height of the open pages above the back of the binding, by the
  // distance from the fold. Both sides are alike.
  twin.group.updateMatrixWorld(true);
  const back=twin.group.matrixWorld.clone().invert();
  const profile=Array.from({length:23},(_,i)=>twin.edge(i/22,.5,0).applyMatrix4(back));
  function paper(x:number){
    const d=Math.abs(x);
    let i=1;
    while(i<profile.length-1&&Math.abs(profile[i].x)<d)i++;
    const a=profile[i-1],b=profile[i];
    return mix(a.z,b.z,clamp((d-Math.abs(a.x))/(Math.abs(b.x)-Math.abs(a.x))));
  }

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

  // A grasp in the frame of a book, carried into the frame of the eye.
  function seen(frame:Matrix4,grasp:Grasp):Grasp {
    return {position:grasp.position.clone().applyMatrix4(frame),
      rotation:new Quaternion().setFromRotationMatrix(frame).multiply(grasp.rotation),digits:grasp.digits,cup:grasp.cup};
  }
  const between=(a:Grasp,b:Grasp,t:number):Grasp=>({position:a.position.clone().lerp(b.position,t),
    rotation:a.rotation.clone().slerp(b.rotation,t),digits:a.digits.map((v,i)=>mix(v,b.digits[i],t)),cup:mix(a.cup??0,b.cup??0,t)});

  // The wrist that puts the shaft of a posed quill between the fingers.
  // `up` is how far above the nib they hold it.
  function hold(quillAt:Matrix4,up:number,roll:number):Grasp {
    const wrist=quillAt.clone().multiply(new Matrix4().makeTranslation(...shaftAt(up))).multiply(penGrip(roll));
    const grasp={position:new Vector3(),rotation:new Quaternion(),digits:PEN_GRIP};
    wrist.decompose(grasp.position,grasp.rotation,one);
    return grasp;
  }
  // The hand turned to the page, with the nib at a point on the paper.
  function penAt(x:number,y:number,above:number,sway:number):Matrix4 {
    const hand=turn(.04,.62,.48+sway);
    const shaft=rigid(new Vector3(),hand).multiply(penGrip(ON_PAGE).invert());
    const tip=new Vector3(...nib()).applyMatrix4(shaft);
    return shaft.setPosition(new Vector3().setFromMatrixPosition(shaft).add(new Vector3(x,y,paper(x)+above).sub(tip)));
  }

  function show(seconds:number,writing:number,time:number,ink=writing){
    const start=interval(seconds,0,.79);
    const tall=narrow(camera.aspect);
    stage.fov=camera.fov;
    stage.aspect=camera.aspect;
    stage.updateProjectionMatrix();
    toEye.multiplyMatrices(camera.matrixWorldInverse,desk);
    // The opposite hand must keep its pinch until the first hand has
    // rounded the corner. The hinge and grip each ease their own motion.
    const opening=seconds<OPEN?mix(HANDOVER,LAID_OPEN,ease((seconds-.2)/(OPEN-.2)))
      :mix(LAID_OPEN,1,clamp((seconds-OPEN)/(SET_DOWN-OPEN)));
    const open=coverAngle(opening);
    const breath=interval(seconds,TAKEN,LIFT_PAIR)*Math.sin(time*1.76);
    const group=original.group;

    first.impression.value=inks[0];
    first.written.value=WRITTEN;
    first.inRoom.value.copy(camera.matrixWorld);
    original.open(open);
    original.illuminate(mix(.72,1,start));
    group.visible=true;
    // Both hands open the book in front of the reader, then raise it over
    // the slope and set its foot on the ledge.
    carryPose(group,stage,{lowered:1});
    target.set(-.116*(1-open),1.362+.03*Math.sin(open*Math.PI),-.215-.03*tall).applyMatrix4(toEye);
    pose.set(-.29,mix(.183,-CANT,open),.044-.044*open);
    // Up first, then over the slope, so the foot never brushes the page.
    group.position.x=mix(group.position.x,target.x,start);
    group.position.y=mix(group.position.y,target.y,interval(seconds,0,.5));
    group.position.z=mix(group.position.z,target.z,interval(seconds,.12,.79));
    group.quaternion.slerp(angle.setFromEuler(pose),start);
    book.multiplyMatrices(toEye,onLedge);
    target.setFromMatrixPosition(book);
    // Up and over the blank page, then down onto the ledge from above, so
    // the foot of the original is never lost behind the head of the copy.
    const rise=interval(seconds,.52,1.2),over=interval(seconds,.62,1.24),down=interval(seconds,1.16,SET_DOWN);
    group.position.set(mix(group.position.x,target.x,over),
      mix(group.position.y,target.y+.05*(1-down),rise)+.045*Math.sin(Math.PI*over),mix(group.position.z,target.z,over));
    group.quaternion.slerp(angle.setFromRotationMatrix(book),over);
    group.updateMatrixWorld(true);

    page.multiplyMatrices(toEye,onSlope);
    actors.add(twin.group);
    twin.illuminate(1);
    // The room is printed warmer than the hands. Let the paper pass from
    // one to the other instead of turning white between two frames.
    second.amber.value.copy(AMBER).multiplyScalar(1-interval(seconds,0,.9));
    page.decompose(twin.group.position,twin.group.quaternion,twin.group.scale);
    twin.group.updateMatrixWorld(true);
    second.inRoom.value.copy(camera.matrixWorld);
    second.written.value=ink;

    // The left hand lets go of the original and comes down flat on the
    // near corner of the blank page.
    actors.add(left.wrist);
    left.wrist.visible=true;
    const parting=interval(seconds,SET_DOWN-.04,CLEAR);
    const l=seen(group.matrixWorld,holdLeft(opening,original,open,false,0));
    if(parting){
      const away=l.position.clone().add(new Vector3(-.075,-.05,.06));
      l.position.lerp(away,parting);
      l.digits=l.digits.map((v,i)=>mix(v,RELAXED[i],.5*parting));
    }
    const rest=interval(seconds,CLEAR-.25,TAKEN+.38);
    const palm=seen(page,{position:new Vector3(-.232,-.232,paper(.232)+PALM.height+.0012*breath),
      rotation:turn(PALM.pitch,-PALM.roll,-.40),digits:PALM.digits});
    const hover=Math.sin(Math.PI*rest);
    const lh=between(l,palm,rest);
    lh.position.z+=.045*hover;
    apply(left,lh);

    // The right hand crosses to the well, closes on the shaft, and
    // brings the quill to the page.
    actors.add(right.wrist);
    right.wrist.visible=seconds>0;
    let r=seen(group.matrixWorld,holdRight(opening,original,false,false));
    // It comes up from the reader's side to take the other cover.
    r.position.add(new Vector3(.06,-.24,.02).multiplyScalar(1-interval(seconds,0,.36)));
    const taking=seconds>=TAKEN;
    if(parting){
      r.position.add(new Vector3(.07,-.02,.06).multiplyScalar(parting));
      r.digits=r.digits.map((v,i)=>mix(v,RELAXED[i],.7*parting));
    }
    held.multiplyMatrices(toEye,inWell);
    let lip=-1;
    if(!taking){
      const reach=interval(seconds,CLEAR-.17,TAKEN);
      const grip=hold(held,.155,IN_WELL);
      const openHand={...grip,digits:grip.digits.map((v,i)=>mix(v,RELAXED[i],.6*(1-interval(reach,.6,1))))};
      r=between(r,openHand,reach);
      r.position.z+=.05*Math.sin(Math.PI*reach);
    }else{
      // Down the page with the ink, then a pause clear of the tree.
      const w=clamp(writing),done=interval(writing,.93,WRITTEN);
      const stroke=interval(w,0,.08)*(1-done);
      const sweep=stroke*Math.sin(w*37);
      const across=(i:number)=>mix(WRITING.from[i],WRITING.to[i],w)-.5;
      const x=mix(.444*across(0)+.027*sweep,mix(.158,.128,tall),done);
      const y=mix(.336*across(1)+.031*sweep,mix(-.128,-.142,tall),done);
      const lift=.012*(done+(1-interval(w,0,.05)))+.0016*breath;
      const writer=page.clone().multiply(penAt(x,y,lift,.05*sweep));
      const bring=interval(seconds,TAKEN,LIFT_PAIR);
      const a=new Vector3(),b=new Vector3(),qa=new Quaternion(),qb=new Quaternion();
      held.decompose(a,qa,one);
      writer.decompose(b,qb,one);
      // Clear the lip of the well before turning the hand.
      const swing=interval(bring,.16,1);
      a.lerp(b,swing);
      const raised=.085*Math.sin(Math.PI*Math.pow(bring,.62));
      if(!swing)lip=.012-raised;
      a.y+=raised;
      held.compose(a,qa.slerp(qb,swing),new Vector3(1,1,1));
      const roll=interval(bring,.1,.8);
      r=hold(held,mix(.155,.036,roll),mix(IN_WELL,ON_PAGE,roll));
    }
    apply(right,r);
    pen.mesh.visible=taking;
    materials.uniforms.quillTaken.value=taking;
    // The well hides the shaft until the nib has cleared its lip.
    pen.place(held,lip);
    left.reach(stage,1.08*supportAtEdge(opening)*(1-rest));
    right.reach(stage,supportAtEdge(opening)*(1-interval(seconds,CLEAR,TAKEN)));
    left.wrist.updateMatrixWorld(true);
    right.wrist.updateMatrixWorld(true);
    hands.contact(rest>.5?twin:original,undefined,rest>.5?twin:original);
    (rest>.5?first:second).fingers.value=clear;
  }
  // The reader can change the second impression at the desk. Both
  // canvases have the same size, so reuse the texture and the pose.
  function reprint(page=plates.copy) {
    if(inks[1].image===page)return;
    inks[1].image=page;
    inks[1].needsUpdate=true;
  }
  return {show,cast,book:plates.book,copy:twin,pen:pen.mesh,reprint,leave:wait,dispose(){
    materials.uniforms.quillTaken.value=false;
    first.impression.value=null;
    first.written.value=0;
    depthOnly.dispose();
    pen.dispose();
    for(const ink of inks)ink.dispose();
    twin.dispose();
  }};
}
