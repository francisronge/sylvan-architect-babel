import { Vector3, type PerspectiveCamera } from 'three';
import { clamp, interval, mix, softMax } from './architecture.ts';

// Two links, in metres. The head can turn to look at the book, while
// the elbow stays alongside the ribs. A bent arm has a circle of
// possible elbows. Use the point on it nearest the line of the palm,
// favouring the outside and bottom of the circle.
// Keep the visible forearm a little shorter than the upper arm. The earlier
// near-equal split made a first-person reach read as one long straight tube,
// especially while the book closed. The total reach stays the same.
const FOREARM=.234, HUMERUS=.317;

export function arm() {
  const axis=new Vector3(), pole=new Vector3(), flex=new Vector3();
  const shoulder=new Vector3(), elbow=new Vector3(), line=new Vector3();
  const outside=new Vector3();
  // The shoulder and the full width of its sleeve lie beyond this
  // frustum plane. Rotate the reach without lengthening either bone.
  function clearFrame(origin:Vector3,d:number) {
    const want=clamp((.092-origin.dot(outside))/d,-1,1);
    const projection=axis.dot(outside);
    if(projection<want){
      axis.addScaledVector(outside,-projection).normalize()
        .multiplyScalar(Math.sqrt(1-want*want)).addScaledVector(outside,want);
    }
    shoulder.copy(origin).addScaledVector(axis,d);
  }
  function solve(wrist: Vector3, along: Vector3, side: number, eye:PerspectiveCamera, support=0, sweep=0, overhead=0, pinch=0) {
    // The lens changes to frame the open paper. Locate the shoulder
    // relative to the wrist in that frame, so the bones don't scale.
    const turn=interval(Math.abs(along.x),.31,.82);
    const reach=softMax(0,-wrist.z-.485,.04);
    shoulder.set(side*(.193+.041*turn),-.237-.041*turn,.062-reach-.023*turn);
    axis.subVectors(shoulder,wrist);
    // Near full extension a small change in distance swings the elbow
    // a long way. Let the shoulder follow before the arm straightens.
    const limit=FOREARM+HUMERUS-.007;
    const d=limit-softMax(0,limit-Math.max(.18,axis.length()),.10);
    axis.normalize();
    const lens=eye.projectionMatrix.elements;
    // The shoulder leaves a portrait frame at the side and a wide
    // frame at the bottom. Blend through the corner as the view resizes.
    // Closing the grip brings the elbow under the spine in either view.
    const wide=interval(eye.aspect,.82,1.18);
    const down=mix(pinch,1,wide);
    outside.set(side*(1-down),-down,(1-down)/lens[0]+down/lens[5]).normalize();
    clearFrame(wrist,d);
    const advance=(d*d+FOREARM**2-HUMERUS**2)/(2*d);
    const bend=Math.sqrt(Math.max(0,FOREARM**2-advance**2));
    line.copy(along).negate();
    pole.set(side*mix(.24,.78,turn),-1,.1).normalize();
    flex.lerpVectors(line,pole,.39).normalize();
    flex.addScaledVector(axis,-flex.dot(axis)).normalize();
    elbow.copy(wrist).addScaledVector(axis,advance).addScaledVector(flex,bend);
    if(support){
      // While the palm takes the fore edge, let the elbow swing out
      // behind the hand. The shoulder follows at a fixed upper arm length.
      flex.subVectors(elbow,wrist).normalize().lerp(line,.74*support).normalize();
      // With the thumb under a leaf, the palm turns in place. Keep the
      // elbow outside it and let the upper arm drop back towards the body.
      if(sweep&&side*flex.x<0){
        flex.x*=1-.41*sweep;
        flex.normalize();
      }
      // Aim through the relaxed elbow beside the rib cage. Let the
      // forearm come away with a wide reach, without swinging the
      // entire arm around the hand as the wrist turns the book.
      const out=softMax(.065,.24-side*wrist.x,.13);
      const drop=softMax(.18,.335+wrist.y,.09);
      pole.set(side*out,-drop,.205).normalize();
      // Allow less play if the wrist is already bent, and let the
      // elbow follow a wide reach without a hard angular limit.
      const play=softMax(.065,.25-line.distanceTo(flex),.08);
      const weight=.86*Math.min(1,support)*interval(wrist.y,-.36,-.175);
      flex.lerp(pole,weight*play/Math.hypot(play,pole.distanceTo(flex))).normalize();
      // Lead the turn from the elbow. As the grip changes, guide it
      // in from the ribs to support the weight under the binding.
      if(pinch){
        const lateral=mix(.174,.147,pinch)-.018*interval(-along.z,.43,.74);
        const target=(side*lateral-wrist.x)/FOREARM;
        flex.x=mix(flex.x,target,.78*pinch);
        // Let the elbow follow the palm. A tall view shows more of the
        // upper sleeve, so leave the elbow a little further out there.
        flex.normalize().lerp(line,mix(.16,.22,wide)*pinch).normalize();
      }
      // An overhead reach brings the elbow up and away from the
      // chest. The upper arm drops back to the shoulder, keeping
      // the sleeve below the sightline to the fingers.
      if(overhead)flex.addScaledVector(pole.set(side*.087,-.121,-.042),overhead).normalize();
      elbow.copy(wrist).addScaledVector(flex,FOREARM);
      axis.subVectors(shoulder,elbow).normalize();
      if(pinch){
        // Bring the upper arm towards the plane through the eye,
        // wrist and elbow. The reach reads as one diagonal even
        // when the high shelf exposes the bend above the elbow.
        pole.set(side*.224,-.275,.91);
        line.crossVectors(wrist,flex).normalize();
        pole.addScaledVector(line,-.82*pole.dot(line));
        axis.lerp(pole.normalize(),pinch*.87).normalize();
      }
      if(sweep)axis.lerp(pole.set(side*.225,-.266,.938),sweep).normalize();
      if(overhead)axis.addScaledVector(pole.set(side*.294,-.456,0),overhead).normalize();
      clearFrame(elbow,HUMERUS);
    }
    return {elbow,shoulder};
  }
  return solve;
}
