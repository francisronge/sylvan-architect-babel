import { Euler, Quaternion, Vector3, Vector4, type Bone, type Object3D } from 'three';
import { EYE, LEVEL, angleTo, clamp, interval, type View } from './architecture.ts';
import { TOE_OUT, footprint, type Stride } from './route.ts';

export function articulate(root:Object3D) {
  const bone=(name:string)=>root.getObjectByName(name) as Bone;
  const pelvis=bone('root'),socketAt=new Vector3();
  const untilt=new Quaternion();
  const head=bone('head'),neck=bone('neck02'),chest=bone('spine02'),waist=bone('spine04');
  root.updateMatrixWorld(true);
  const limbs=['L','R'].map((side,i)=>{
    const sign=i?-1:1;
    const joint=(name:string)=>bone(name+'_'+side);
    const hip=joint('upperleg01'),knee=joint('lowerleg01'),ankle=joint('foot');
    const thigh=knee.position.clone().add(joint('upperleg02').position);
    const shin=ankle.position.clone().add(joint('lowerleg02').position);
    const a=Math.hypot(thigh.y,thigh.z),b=Math.hypot(shin.y,shin.z);
    const h=Math.atan2(-thigh.z,-thigh.y),k=Math.atan2(-shin.z,-shin.y);
    const socket=new Vector3().setFromMatrixPosition(hip.matrixWorld);
    const neutral=new Vector3().setFromMatrixPosition(ankle.matrixWorld);
    const arm=joint('upperarm01'),elbow=joint('lowerarm01'),wrist=joint('wrist');
    // Rest angles from index to little finger, relative to the curled bind pose.
    const fingers=[
      [ .152, .087,-.311,-.238],
      [ .022,-.076,-.237,-.146],
      [-.049,-.177,-.217,-.117],
      [-.116,-.349,-.278,-.113],
    ].map(([pitch,yaw,bend,curl],index)=>({
      pitch,yaw,bend,curl,
      root:joint('finger'+(index+2)+'-1'),middle:joint('finger'+(index+2)+'-2'),
    }));
    return {
      socket,neutral,target:new Vector3(),twist:0,pitch:0,crossing:0,offset:thigh.x+shin.x,
      pupil:joint('eye'),sign,arm,elbow,wrist,fingers,
      radius:joint('lowerarm02'),forearmAxis:wrist.position.clone().normalize().negate(),
      thumb:joint('finger1-1'),thumbJoint:joint('finger1-2'),
      tail:joint('tail'),vent:joint('vent'),sole:new Vector4(),hip,knee,ankle,a,b,h,k,
    };
  });
  const centre=new Vector3(),other=new Vector3();
  const up=new Vector3(0,1,0),rotation=new Quaternion(),foot=new Euler();
  function pose(camera:View,time:number,stride?:Stride,standing=0) {
    const breath=Math.sin(time*1.61-.28)+.23*Math.sin(time*3.38);
    const shift=Math.sin(time*.734);
    const weight=stride?.weight??0, phase=stride?.phase??0;
    const rest=1-weight;
    const follow=weight*(2-weight);
    const ease=interval(standing,0,.78)*rest;
    const settle=interval(standing,.46,1.65)*(1-interval(standing,2.8,4.25))*rest;
    const strideYaw=Math.cos(phase)*.083*weight;
    // Let the shoulders turn towards the glass while the hips stay
    // angled over the planted feet. Keep the gaze on the reflection.
    const stance=(.26+.078*ease)*rest;
    const heading=(stride?.heading??camera.yaw)-stance-strideYaw;
    const hipTurn=stride?.course===undefined?0:angleTo(stride.heading,stride.course);
    const turn=angleTo(heading,camera.yaw);
    const align=.12*stance;
    const look=clamp(-camera.pitch-.124,-.51,.65);
    const nod=.014*Math.sin(time*1.78)+.017*breath+.04*settle+.021*(1-ease)+.054*rest;
    const floor=Math.round((camera.y-EYE)/LEVEL)*LEVEL;
    root.rotation.y=Math.PI+heading+hipTurn;
    // The left hip takes the weight. Counter the tilt through the back
    // so the shoulder above it can drop a little without dragging the hand.
    const balance=(.063+.015*ease+.007*shift)*rest;
    const lean=.054*rest+.012*ease+.006*shift*rest;
    pelvis.rotation.z=balance;
    untilt.copy(pelvis.quaternion).invert();
    waist.rotation.set(-.034*weight,.224*turn-.54*hipTurn+.019*rest+align,
      lean-balance-.034*weight*Math.sin(phase));
    chest.rotation.set(.012*breath+.092*weight+.059*rest+.012*settle,
      .146*turn-.46*hipTurn+.62*strideYaw+align+.129*rest+.016*shift,
      -lean-.053*rest+.008*shift+.008*settle);
    neck.rotation.set(look*.308-.009*breath,.26*turn-.23*strideYaw+.022*ease-align-.078*rest,-.021*shift);
    head.rotation.set(look*.493+nod-.023*weight,
      .363*turn-.39*strideYaw+.013*ease-align-.044+.016*rest+.026*shift-.054*settle,
      -.049*rest-.013*shift+.019*settle);
    // Swing opposite the stepping foot. The elbow, wrist and fingertips
    // reverse in sequence as the weight transfers to the next foot.
    const swing=Math.cos(phase-.15)*weight;
    const trail=Math.cos(phase-.46)*weight;
    const grip=.037*weight*Math.sin(phase-.55);
    // The last swing dies out after the foot lands. The wrists turn
    // independently so one hand can brush the thigh as the other hangs free.
    const release=interval(standing,.53,1.26)*rest;
    const drift=.004*(breath+shift)*rest;
    for(const limb of limbs){
      const {arm,elbow,wrist,radius,forearmAxis,thumb,thumbJoint,fingers,sign}=limb;
      const reach=(-.148+.015*sign)*rest+sign*(drift+.138*swing);
      arm.rotation.set(reach+.019*(release-ease),sign*.128-.032*swing,0);
      elbow.rotation.set((.039-.056*sign)*rest-.05*follow+.11*sign*trail+.015*breath,
        -sign*.04,-(sign*.121+.055)*rest);
      radius.quaternion.setFromAxisAngle(forearmAxis,sign*.174-.061*release+.103*trail);
      wrist.rotation.set(-.077+.056*release+sign*(.087*rest+.054*trail),-.104*sign,
        sign*(.023-.012*shift)+.009*release);
      const curl=-sign*grip+.017*breath-.024*settle+(.023*sign-.011)*release;
      thumb.rotation.set(.036,.018*sign,sign*(.217-.25*curl));
      thumbJoint.rotation.set(0,-.093*sign,sign*(.159-.24*curl));
      for(const f of fingers){
        f.root.rotation.set(f.pitch,-sign*f.yaw,-sign*(f.bend+curl));
        f.middle.rotation.z=-sign*(f.curl+.72*curl);
      }
    }
    root.position.set(0,0,0);
    root.updateMatrixWorld(true);
    centre.setFromMatrixPosition(limbs[0].pupil.matrixWorld);
    other.setFromMatrixPosition(limbs[1].pupil.matrixWorld);
    centre.lerp(other,.5);
    root.position.set(camera.x-centre.x,0,camera.z-centre.z);

    // Solve in the actor's local space. Let the pelvis settle when a long
    // step would otherwise pull the support foot off the floor.
    const wide=interval(stride?.span??0,.405,.694);
    const plant=Math.cos(2*phase);
    let height=clamp(camera.y-floor-EYE,-.037,.028)-weight*(.022+.009*plant+wide*(.033+.009*plant));
    // Once planted, straighten the supporting leg. Keep the walking
    // ease only on long steps, to avoid crouching on both knees at rest.
    height+=.013*rest;
    const flex=.008+.026*weight;
    for(const [i,limb] of limbs.entries()){
      const {target,neutral,socket,offset,a,b,sign:side}=limb;
      const mark=stride?.feet?.[i];
      if(mark || !weight){
        const planted=mark??footprint(camera,camera.yaw-.29,side);
        target.set(planted.x,neutral.y+.076*planted.lift,planted.z)
          .sub(root.position).applyAxisAngle(up,-root.rotation.y);
        limb.twist=angleTo(heading+hipTurn,planted.yaw);
        limb.pitch=planted.pitch;
      }else{
        // Free walking with the keyboard has no known destination.
        const swing=Math.max(0,-Math.sin(phase)*side)*weight;
        target.copy(neutral);
        target.z+=.242*Math.cos(phase)*weight*side;
        target.y+=.065*swing;
        limb.twist=0;
        limb.pitch=.16*swing;
      }
      socketAt.copy(socket).sub(pelvis.position).applyQuaternion(pelvis.quaternion).add(pelvis.position);
      target.sub(socketAt);
      // How far the foot travels past the centre line of the coat.
      limb.crossing=Math.max(0,-side*target.x-.103);
      const reach=(a+b)**2+offset*offset-target.x**2-target.z**2;
      const limit=target.y+Math.sqrt(Math.max(.32,reach))-.001;
      const overlap=Math.max(0,flex-Math.abs(limit-height));
      height=Math.min(height,limit)-overlap*overlap/(4*flex);
    }
    root.position.y=floor+height;
    for(const [i,limb] of limbs.entries()){
      const {target,twist,pitch,hip,knee,ankle,offset,a,b,h,k,sign:side}=limb;
      // A knee bends in its own plane. Turn that plane into the step,
      // solve the two links, then level the shoe independently of the shin.
      const steer=clamp(twist*.63,-.82,.82);
      // Measure the pivot from the foot's resting angle. Otherwise the
      // natural turn of the toes holds both elbows out at rest.
      const back=Math.max(0,side*Math.cos(phase-.48))*follow;
      const out=Math.max(0,side*target.x);
      const open=Math.hypot(.024+.051*weight+.021*back,.48*out,
        .21*Math.sin(twist-side*TOE_OUT*rest),.41*Math.max(0,side*hipTurn));
      target.applyAxisAngle(up,-steer);
      const down=height-target.y, z=target.z;
      const y=Math.sqrt(down*down+target.x**2-offset**2);
      const roll=Math.atan2(target.x,down)-Math.atan2(offset,y);
      // On a short pivot the thigh can sweep out before the arm swing
      // starts. Let the hand and coat clear the same moving thigh.
      const outward=Math.max(0,side*roll);
      const lift=stride?.feet?.[i].lift??0;
      const clearance=(.043+.048*follow+.051*lift+.55*outward+.005*ease)*rest;
      limb.arm.rotation.z=side*(open+clearance)+.034*rest;
      const bend=Math.acos(clamp((y*y+z*z-a*a-b*b)/(2*a*b),-1,1));
      const angle=Math.atan2(-z,y)-Math.atan2(b*Math.sin(bend),a+b*Math.cos(bend));
      hip.rotation.set(angle-h,steer,roll,'YZX');
      knee.rotation.x=bend-k+h;
      rotation.multiplyQuaternions(hip.quaternion,knee.quaternion).invert();
      ankle.quaternion.setFromEuler(foot.set(pitch,twist,0,'YXZ')).premultiply(rotation);
      // Let the outer panels swing clear of the moving thigh. At a
      // turn it pushes the hem sideways as well as forward.
      const outside=Math.max(0,side*steer);
      const spin=steer*.1+side*.55*outside;
      // A crossing step can push the opposite panel from the inside.
      const flare=side*(outward*.45+.02*weight+.34*outside+.76*limbs[1-i].crossing);
      const tail=hip.rotation.x*(hip.rotation.x<0?.985:.37)-.032*weight*Math.sin(phase)*side;
      const vent=hip.rotation.x*(hip.rotation.x>0?.84:.152)+.046*weight;
      limb.tail.rotation.set(tail,spin,flare,'YZX');
      limb.vent.rotation.set(vent,spin*.19,flare,'YZX');
      // The hip and both coat panels were solved in the level frame of the floor.
      hip.quaternion.premultiply(untilt);
      limb.tail.quaternion.premultiply(untilt);
      limb.vent.quaternion.premultiply(untilt);
    }
    root.updateMatrixWorld(true);
    for(const {ankle,sole} of limbs){
      centre.set(0,-.061,-.049).applyMatrix4(ankle.matrixWorld);
      other.set(0,-.061,.134).applyMatrix4(ankle.matrixWorld);
      sole.set(centre.x,centre.z,other.x,other.z);
    }
  }
  return {pose,left:limbs[0].sole,right:limbs[1].sole};
}
