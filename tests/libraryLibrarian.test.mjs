import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import test from 'node:test';
import { assertClear } from './helpers/libraryContact.mjs';
import {Bone,Group,Matrix4,PerspectiveCamera,Ray,Vector3} from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {fieldOfView,GLASS_X} from '../components/library/scene/architecture.ts';
import {articulate} from '../components/library/scene/articulate.ts';
import {ARRIVAL,glass,landing,recess,shelf,walk} from '../components/library/scene/route.ts';

const packed=readFileSync(new URL('../components/library/scene/visitor.glb.gz',import.meta.url));
const bytes=gunzipSync(packed);
const model=()=>new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.length),'');

test('every reflected surface has a direction for the light from the passage',async()=>{
  const {scene}=await model();
  const {normal}=scene.getObjectByName('scholar').geometry.attributes;
  const n=new Vector3();
  for(let i=0;i<normal.count;i++){
    const length=n.fromBufferAttribute(normal,i).length();
    assert.ok(length>0&&Number.isFinite(length),'invalid lighting normal at vertex '+i);
  }
});

test('the resident reader needs no network and an interrupted load stops before posing',async t=>{
  const {librarian}=await import('../components/library/scene/librarian.ts');
  const fetch=t.mock.method(globalThis,'fetch',async()=>assert.fail('unexpected download'));
  const compressed=packed.buffer.slice(packed.byteOffset,packed.byteOffset+packed.length);
  const leaving=new AbortController();
  const departing=librarian(leaving.signal,compressed);
  leaving.abort();
  await assert.rejects(departing,{name:'AbortError'});
  const actor=await librarian(undefined,compressed);
  try{
    assert.equal(fetch.mock.callCount(),0);
    assert.ok(actor.body.skeleton.bones.some(bone=>bone.name==='head'));
    assert.ok(actor.body.boundingSphere.radius>0);
  }finally{actor.dispose();}
});

// Read the shipped bind pose without decoding material maps or needing WebGL.
function player() {
  const {nodes,scenes}=JSON.parse(bytes.subarray(20,20+bytes.readUInt32LE(12)).toString());
  const root=new Group();
  function load(id) {
    const node=nodes[id];
    assert.ok(!node.matrix&&!node.rotation&&!node.scale);
    const bone=new Bone();
    bone.name=node.name;
    if(node.translation)bone.position.fromArray(node.translation);
    for(const child of node.children??[])bone.add(load(child));
    return bone;
  }
  for(const id of scenes[0].nodes)root.add(load(id));
  const actor=articulate(root);
  const ankles=['foot_L','foot_R'].map(name=>root.getObjectByName(name));
  return (...args)=>{
    actor.pose(...args);
    return ankles.map(bone=>new Vector3().setFromMatrixPosition(bone.matrixWorld));
  };
}

test('both wrists follow the hands inside their cuffs through the turn and stop',async()=>{
  const {scene}=await model(),actor=articulate(scene);
  const mesh=scene.getObjectByName('scholar');
  const {position,color}=mesh.geometry.attributes;
  const trip=walk(ARRIVAL,glass(-1));
  const point=new Vector3(),joint=new Vector3();
  for(const side of ['L','R']){
    const wrist=scene.getObjectByName('wrist_'+side);
    const hand=[];
    for(let i=0;i<position.count;i++){
      if(Math.round(color.getY(i)*255)===29&&(position.getX(i)>0)===(side==='L'))hand.push(i);
    }
    // Measure against the moving skin. A perfectly connected chain of
    // bones can still end a hand's breadth away from the visible hand.
    for(let i=0;i<=36;i++){
      const t=Math.min(1,i/32),time=trip.seconds*i/32;
      actor.pose(trip.sample(t),time,i<32?trip.stride(t):undefined,time-trip.seconds*t);
      mesh.worldToLocal(joint.setFromMatrixPosition(wrist.matrixWorld));
      let nearest=Infinity;
      for(const index of hand){
        mesh.applyBoneTransform(index,point.fromBufferAttribute(position,index));
        nearest=Math.min(nearest,point.distanceTo(joint));
      }
      assert.ok(nearest<.035,side+' wrist is '+Math.round(nearest*1000)+' mm from the hand at '+t);
    }
  }
});

test('both hands stay half-closed with the wrists centred inside the sleeves',async()=>{
  const {scene}=await model(),actor=articulate(scene);
  const trip=walk(ARRIVAL,glass(1));
  for(const side of ['L','R']){
    const bone=name=>scene.getObjectByName(name+'_'+side);
    const elbow=bone('lowerarm01');
    // The cuff follows the elbow. Rolling the forearm around world Y
    // instead of the slanted bone would displace the wrist inside it.
    const centre=bone('lowerarm02').position.clone().add(bone('wrist').position);
    const joint=name=>new Vector3().setFromMatrixPosition(bone(name).matrixWorld);
    for(let i=0;i<=48;i++){
      const t=i/48;
      actor.pose(trip.sample(t),trip.seconds*t,trip.stride(t));
      const miss=centre.clone().applyMatrix4(elbow.matrixWorld).distanceTo(joint('wrist'));
      assert.ok(miss<.001,side+' wrist displaced from the cuff by '+miss*1000+' mm');
      const spread=joint('finger2-3').distanceTo(joint('finger5-3'));
      const knuckles=joint('finger2-1').distanceTo(joint('finger5-1'));
      assert.ok(spread<knuckles+.006,side+' index and little finger splay apart at '+t);
    }
  }
});

test('each arm swings opposite its foot and relaxes on the last step',async()=>{
  const {scene}=await model(),actor=articulate(scene);
  const trip=walk(ARRIVAL,glass(-1));
  for(const side of ['L','R']){
    const joint=name=>scene.worldToLocal(new Vector3().setFromMatrixPosition(
      scene.getObjectByName(name+'_'+side).matrixWorld));
    const angles=[],swings=[];
    for(let i=0;i<=64;i++){
      const t=i/64,stride=trip.stride(t);
      actor.pose(trip.sample(t),trip.seconds*t,stride);
      const elbow=joint('lowerarm01'),shoulder=joint('upperarm01'),wrist=joint('wrist');
      angles.push(elbow.clone().sub(shoulder).angleTo(wrist.clone().sub(elbow)));
      // Check the ends of a full stride. The wrist follows the foot
      // with a delay as they pass the body between steps.
      if(stride.weight>.93&&Math.abs(Math.cos(stride.phase))>.92){
        const leg=joint('foot').z-joint('upperleg01').z;
        const arm=wrist.z-shoulder.z;
        assert.ok(leg*arm<0,side+' arm leads with its own foot at '+t);
        swings.push(arm);
      }
    }
    assert.ok(Math.max(...swings)>0&&Math.min(...swings)<0,side+' hand never swings past the hip');
    assert.ok(Math.max(...angles)-Math.min(...angles)>.18,side+' arm swings with a fixed bend');
    assert.ok(angles.at(-1)<.53,side+' elbow stays tucked after the last step');
  }
});

test('the last step settles onto the left leg without locking either knee',async()=>{
  const {scene}=await model(),actor=articulate(scene);
  const joint=name=>new Vector3().setFromMatrixPosition(scene.getObjectByName(name).matrixWorld);
  function flex(side){
    const hip=joint('upperleg01_'+side),knee=joint('lowerleg01_'+side),heel=joint('foot_'+side);
    return knee.clone().sub(hip).angleTo(heel.sub(knee));
  }
  for(const side of [-1,1]){
    const mirror=glass(side),trip=walk(ARRIVAL,mirror);
    for(let i=0;i<=32;i++){
      const t=i/4;
      actor.pose(mirror,trip.seconds+t,undefined,t);
      const support=flex('L'),free=flex('R');
      assert.ok(support>.03&&support<.23,'support knee at '+support+' radians');
      assert.ok(free>support+.09&&free<.49,'the other knee relaxes over the forward foot');
    }
  }
});

test('the reflected head follows the reader through the turn on either side of the gallery',async()=>{
  const {scene}=await model(),actor=articulate(scene);
  const head=scene.getObjectByName('head');
  const eye=side=>new Vector3().setFromMatrixPosition(scene.getObjectByName('eye_'+side).matrixWorld);
  for(const side of [-1,1]){
    const trip=walk(ARRIVAL,glass(side));
    for(const t of [.84,.86,.9,1]){
      const view=trip.sample(t);
      actor.pose(view,t*trip.seconds,trip.stride(t));
      const centre=eye('L').lerp(eye('R'),.5);
      assert.ok(Math.hypot(view.x-centre.x,view.z-centre.z)<.001,'the viewer and reflection drifted apart');
      const facing=new Vector3(0,0,1).transformDirection(head.matrixWorld);
      assert.ok(facing.x<-.9,'the head is still facing down the hall at '+t);
    }
  }
});

test('the librarian keeps a foot planted through the turn, last step and stop at either mirror',()=>{
  const pose=player();
  for(const side of [-1,1]){
    const mirror=glass(side);
    for(const [from,to] of [[ARRIVAL,mirror],[mirror,recess(side,true)],[recess(side,true),mirror]]) {
      const route=walk(from,to);
      const peak=[0,0],ground=pose(from,0);
      let last=ground;
      let slip=0;
      for(let i=1;i<=480;i++){
        const t=i/480;
        const feet=pose(route.sample(t),route.seconds*t,route.stride(t));
        slip+=Math.min(...feet.map((foot,j)=>foot.distanceTo(last[j])));
        last=feet;
        for(const [j,foot] of feet.entries()){
          peak[j]=Math.max(peak[j],foot.y-ground[j].y);
        }
      }
      assert.ok(slip<.012,'cumulative slip at the supporting ankle was '+slip.toFixed(3)+' m');
      assert.ok(peak.every(rise=>rise>.02),'each shoe leaves the floor');
      for(const t of [0,.2,.47,.87,1.4,2.4]){
        const rest=pose(to,route.seconds+t,undefined,t);
        for(const [i,foot] of rest.entries()){
          assert.ok(foot.distanceTo(last[i])<.003,'breathing must not move a planted foot');
        }
      }
    }
  }
});


test('turning into the hall leaves room for both shoes, including the step back from the glass',()=>{
  const pose=player();
  for(const side of [-1,1]){
    const mirror=glass(side),closet=recess(side,true);
    for(const [from,to] of [[ARRIVAL,mirror],[mirror,ARRIVAL],[mirror,closet],[closet,mirror]]){
      const trip=walk(from,to);
      for(let i=0;i<=420;i++){
        const t=i/420, view=trip.sample(t);
        if(Math.abs(view.z)<2.36)continue;
        const [a,b]=pose(view,t*trip.seconds,trip.stride(t));
        const span=Math.hypot(a.x-b.x,a.z-b.z);
        assert.ok(span>.118,'the boots overlap at '+span.toFixed(3)+' m between ankles');
      }
    }
  }
});

test('the turn at the mirror keeps the step under the hips',async()=>{
  const {scene}=await model(),actor=articulate(scene);
  const pelvis=scene.getObjectByName('root');
  const point=new Vector3();
  const across=bone=>pelvis.worldToLocal(point.setFromMatrixPosition(bone.matrixWorld)).x;
  const width=across(scene.getObjectByName('upperleg01_L'))-across(scene.getObjectByName('upperleg01_R'));
  const left=scene.getObjectByName('foot_L'),right=scene.getObjectByName('foot_R');
  for(const side of [-1,1]){
    const mirror=glass(side),closet=recess(side,true);
    for(const [a,b] of [[ARRIVAL,mirror],[mirror,ARRIVAL],[mirror,closet],[closet,mirror]]){
      const trip=walk(a,b);
      for(let i=0;i<=320;i++){
        const t=i/320;
        actor.pose(trip.sample(t),trip.seconds*t,trip.stride(t));
        // Measure across the pelvis. A long forward stride is fine,
        // but the old last step spread the legs over four hip widths.
        const spread=across(left)-across(right);
        assert.ok(spread<3*width,'wide sidestep of '+spread.toFixed(3)+' m at '+t);
        assert.ok(spread>-width,'crossed ankles by '+(-spread).toFixed(3)+' m at '+t);
      }
    }
  }
});

test('the upper thigh stays behind the front of the coat as the librarian pivots',async()=>{
  const {scene}=await model();
  const mesh=scene.getObjectByName('scholar');
  const {position,color,skinIndex,skinWeight}=mesh.geometry.attributes;
  const actor=articulate(scene);
  // Use the fabric IDs from the mesh and the same weights as the vertex
  // pass. Include the whole turning panel below the welt, excluding sleeves.
  const trousers=[],panel=new Map(),triangles=[];
  for(let i=0;i<position.count;i++){
    const y=position.getY(i);
    if(y<.45||y>.89)continue;
    const id=Math.round(color.getY(i)*255);
    if(id===3)trousers.push(i);
    if(id===1&&[0,1,2,3].some(k=>skinWeight.getComponent(i,k)>0&&
      mesh.skeleton.bones[skinIndex.getComponent(i,k)].name.startsWith('tail_')))panel.set(i,new Vector3());
  }
  const index=mesh.geometry.index.array;
  for(let i=0;i<index.length;i+=3){
    const a=panel.get(index[i]),b=panel.get(index[i+1]),c=panel.get(index[i+2]);
    if(a&&b&&c)triangles.push([a,b,c]);
  }
  assert.ok(trousers.length&&triangles.length);
  const point=new Vector3(),hit=new Vector3();
  const skin=(i,v)=>mesh.applyBoneTransform(i,v.fromBufferAttribute(position,i));
  const ray=new Ray(new Vector3(),new Vector3(0,0,-1));
  const route=walk(glass(-1),recess(-1,true));
  let seen=0;
  for(let frame=0;frame<=64;frame++){
    const time=frame/96,t=time/route.seconds;
    actor.pose(route.sample(t),time,route.stride(t));
    for(const [i,v] of panel)skin(i,v);
    // Bin the panel by height so this also runs in the offline suite.
    const bands=new Map();
    for(const face of triangles){
      const [a,b,c]=face;
      const top=Math.floor(80*Math.max(a.y,b.y,c.y));
      for(let j=Math.floor(80*Math.min(a.y,b.y,c.y));j<=top;j++){
        if(!bands.has(j))bands.set(j,[]);
        bands.get(j).push(face);
      }
    }
    for(const i of trousers){
      skin(i,point);
      if(point.z<-.14||point.y<.56||point.y>.83)continue;
      ray.origin.copy(point).z=1;
      let front=-Infinity;
      for(const [a,b,c] of bands.get(Math.floor(point.y*80))??[]){
        // The lining shows through the open front, behind the knees.
        if(ray.intersectTriangle(a,b,c,true,hit))front=Math.max(front,hit.z);
      }
      if(!Number.isFinite(front))continue;
      seen++;
      assert.ok(point.z<front,'trousers through wool at '+time.toFixed(3)+' s');
    }
  }
  assert.ok(seen>1000);
});

async function visibleSurface(groups=[0,17],pitch,wrist) {
  const {scene}=await model();
  const mesh=scene.getObjectByName('scholar');
  const {index,attributes:{position,color}}=mesh.geometry;
  const vertices=new Map(), bands=new Map();
  const toLocal=new Matrix4();
  if(pitch!==undefined){
    // Measure the cuff around its moving wrist. Elsewhere use the
    // frame of the chest as the head turns.
    articulate(scene).pose({...glass(1),pitch},.39,undefined,1.1);
    const frame=scene.getObjectByName(wrist?'wrist_'+wrist:'spine01');
    toLocal.copy(frame.matrixWorld);
    if(!wrist)toLocal.multiply(mesh.skeleton.boneInverses[mesh.skeleton.bones.indexOf(frame)]);
    toLocal.invert().multiply(mesh.matrixWorld);
  }
  function vertex(i){
    if(!vertices.has(i)){
      const p=new Vector3().fromBufferAttribute(position,i);
      if(pitch!==undefined)mesh.applyBoneTransform(i,p).applyMatrix4(toLocal);
      vertices.set(i,p);
    }
    return vertices.get(i);
  }
  const band=y=>Math.floor(y*250);
  for(let i=0;i<index.count;i+=3){
    const a=index.getX(i),b=index.getX(i+1),c=index.getX(i+2);
    const group=Math.round(color.getY(a)*255);
    if(!groups.includes(group))continue;
    const points=[vertex(a),vertex(b),vertex(c)];
    const [p,q,r]=points;
    const top=band(Math.max(p.y,q.y,r.y));
    const triangle={group,points};
    for(let row=band(Math.min(p.y,q.y,r.y));row<=top;row++){
      if(!bands.has(row))bands.set(row,[]);
      bands.get(row).push(triangle);
    }
  }
  const hit=new Vector3();
  return (origin,direction,limit=Infinity,point)=>{
    assert.equal(direction.y,0,'the height index assumes horizontal rays');
    const ray=new Ray(origin,direction);
    let first,distance=limit*limit;
    for(const face of bands.get(band(origin.y))??[]){
      if(!ray.intersectTriangle(...face.points,false,hit))continue;
      const depth=origin.distanceToSquared(hit);
      if(depth<distance){first=face.group;distance=depth;point?.copy(hit);}
    }
    return first;
  };
}

// Check intersections on the posed mesh. A silhouette test can miss a
// hand buried in the coat, or a boot poking through the back of a crease.
async function checkClothing(part){
  const {scene}=await model();
  const mesh=scene.getObjectByName('scholar'),actor=articulate(scene);
  const {index,attributes:{position,color,skinIndex,skinWeight}}=mesh.geometry;
  const sleeve=i=>[0,1,2,3].some(k=>skinWeight.getComponent(i,k)>0&&
    mesh.skeleton.bones[skinIndex.getComponent(i,k)].name.includes('arm'));
  const belongsTo=(triangle,side)=>triangle.some(i=>[0,1,2,3].some(k=>skinWeight.getComponent(i,k)>0&&
    mesh.skeleton.bones[skinIndex.getComponent(i,k)].name.endsWith(side)));
  const vertices=new Map(),edges=[],panels=[];
  function vertex(i){
    if(!vertices.has(i))vertices.set(i,new Vector3());
    return vertices.get(i);
  }
  for(let i=0;i<index.count;i+=3){
    const a=index.getX(i),b=index.getX(i+1),c=index.getX(i+2);
    const id=Math.round(color.getY(a)*255);
    const y=(position.getY(a)+position.getY(b)+position.getY(c))/3;
    if(part==='shoes'||part==='inseam'){
      if(part==='shoes'?id===4:id===3&&y<.68){
        // The inside of one leg crosses x=0 even in the bind pose. The
        // pelvis can carry most of the weight close to the fork.
        const right=belongsTo([a,b,c],'_R');
        assert.notEqual(right,belongsTo([a,b,c],'_L'));
        if(right)edges.push([vertex(a),vertex(b)],[vertex(b),vertex(c)],[vertex(c),vertex(a)]);
        else panels.push([vertex(a),vertex(b),vertex(c)]);
      }
      continue;
    }
    const boot=part==='boot',leg=part==='shin';
    const arm=[a,b,c].some(sleeve);
    const inside=boot?id===4:leg?id===3&&y>.285&&y<.52:
      id===29||arm&&(id===11||id===1)&&y<1.13;
    const outside=boot?id===3&&y<.21:leg?id===1&&!arm&&y>.26&&y<.89:
      (id===1||id===3)&&!arm&&y>.28&&y<1.28;
    if(inside)edges.push([vertex(a),vertex(b)],[vertex(b),vertex(c)],[vertex(c),vertex(a)]);
    if(outside)panels.push([vertex(a),vertex(b),vertex(c)]);
  }
  function check(trip,t,label,standing){
    actor.pose(trip.sample(t),trip.seconds*t+(standing??0),standing===undefined?trip.stride(t):undefined,standing);
    for(const [i,v] of vertices)mesh.applyBoneTransform(i,v.fromBufferAttribute(position,i));
    assertClear(edges,panels,part+' crossed '+label+' at '+t);
  }
  for(const side of [-1,1]){
    const mirror=glass(side);
    if(part==='inseam'){
      check(walk(mirror,ARRIVAL),105/128,'leaving the mirror '+side);
      check(walk(landing(-side),mirror),12/80,'entering from the far landing '+side);
      continue;
    }
    if(part==='hand'){
      // On the last backswing the spreading panel passes the fingertips.
      const approach=walk(shelf(-2),mirror);
      for(const i of [63,64,65,66])check(approach,i/80,'approaching from the shelf '+side);
      const walkIn=walk(ARRIVAL,mirror);
      for(const seconds of [0,1.5,4])check(walkIn,1,'standing at mirror '+side,seconds);
      check(walk(landing(side),mirror),.84,'turning from the stair '+side);
      check(walk(mirror,recess(side,true)),.94,'stepping into the closet '+side);
    }
    if(part==='shoes'||part==='boot'){
      // The short step from the stairs turns the traveller a full half-turn.
      const stairs=landing(side);
      check(walk(stairs,mirror),.5,'turning from landing '+side);
      check(walk(mirror,stairs),.5,'turning toward landing '+side);
    }
    if(part==='shoes'){
      // A turn out of the copying closet sweeps one toe across the
      // opposite heel even while the ankle centres stay well apart.
      const turn=walk(recess(side,true),mirror);
      for(let i=10;i<=21;i++)check(turn,i/128,'leaving the closet '+side);
      continue;
    }
    // On the way back the shin crosses under the opposite panel.
    const poses=part==='shin'?[.57,.73,.735,.74,.745,.915,.92].map(t=>[ARRIVAL,t]):
      [[recess(side,true),.25],[ARRIVAL,.125],[ARRIVAL,.63],[ARRIVAL,.92]];
    if(part==='boot'){
      // The toe of the other shoe can catch a hem on a crossing step.
      for(const i of [78,97,100,101])poses.push([ARRIVAL,i/128]);
    }
    for(const [to,t] of poses)check(walk(mirror,to),t,'the cloth from mirror '+side);
  }
}

test('both hands and sleeves clear the coat and trousers through the turn and stop',()=>checkClothing('hand'));
test('the toe clears the opposite heel at the landing and copying closet',()=>checkClothing('shoes'));
test('the boots clear both trouser legs during the turn',()=>checkClothing('boot'));
test('the trouser legs stay separate on a crossing stride',()=>checkClothing('inseam'));
test('the trailing panel clears the opposite shin on a crossing step',()=>checkClothing('shin'));

test('both hands hang beside the thighs as the reader comes to rest',async()=>{
  const {scene}=await model(),actor=articulate(scene);
  for(const time of [0,1,2.5,4,8]){
    actor.pose(glass(1),time,undefined,time);
    for(const side of ['L','R']){
      const joint=name=>scene.worldToLocal(new Vector3().setFromMatrixPosition(
        scene.getObjectByName(name+'_'+side).matrixWorld));
      const hip=joint('upperleg01'),knee=joint('lowerleg01'),wrist=joint('wrist');
      const fingers=joint('finger3-3');
      assert.ok(wrist.y<hip.y&&wrist.y>(hip.y+knee.y)/2,side+' wrist should rest by the upper thigh');
      assert.ok(fingers.y<wrist.y&&fingers.y>knee.y,side+' fingers should hang down above the knee');
      assert.ok(side==='L'?wrist.x>hip.x:wrist.x<hip.x,side+' hand crosses the body');
    }
  }
});

test('both arms keep a similar reach in the glass through the last weight shift',async()=>{
  const {scene}=await model(),actor=articulate(scene);
  const view=glass(-1),arrival=walk(ARRIVAL,view).seconds;
  const aspect=1360/776;
  const camera=new PerspectiveCamera(fieldOfView(aspect),aspect);
  camera.position.set(view.x,view.y,view.z);
  camera.rotation.set(view.pitch,view.yaw,0,'YXZ');
  camera.updateMatrixWorld();
  // Equal bones can give very different apparent lengths when one
  // hand hangs closer to the glass. Measure the reflected image.
  const point=new Vector3();
  function height(name,side){
    point.setFromMatrixPosition(scene.getObjectByName(name+'_'+side).matrixWorld);
    point.x=2*GLASS_X-point.x;
    return point.project(camera).y;
  }
  for(const time of [0,.5,1,1.5,2,3,4,6,8]){
    actor.pose(view,arrival+time,undefined,time);
    const [left,right]=['L','R'].map(side=>{
      const shoulder=height('upperarm01',side),wrist=height('wrist',side);
      return {length:shoulder-wrist,tip:height('finger3-3',side)};
    });
    const reach=(left.length+right.length)/2;
    assert.ok(Math.abs(left.length-right.length)<.04*reach,'uneven sleeves at '+time+' s');
    assert.ok(Math.abs(left.tip-right.tip)<.055*reach,'one hand hangs too low at '+time+' s');
  }
});

test('no light from the stair leaks through the head or the centre of the coat',async()=>{
  const visible=await visibleSurface([0,1,7,11,12,14,17,19]);
  for(const yaw of [-.35,0,.35]){
    const direction=new Vector3(Math.sin(yaw),0,-Math.cos(yaw));
    for(let mm=945;mm<=1630;mm+=3){
      const offset=mm<1330?.012:.004;
      for(const x of [-.025,0,.025]){
        const source=new Vector3(offset+x,mm/1000,-.076).addScaledVector(direction,-.6);
        assert.notEqual(visible(source,direction),undefined,'gap at '+[mm,x,yaw]);
      }
    }
  }
});

test('the bare neck meets the shoulders without a raised rim or gaps as the reader looks down',async()=>{
  for(const pitch of [glass(1).pitch,recess(1,true).pitch,-.77]){
    const visible=await visibleSurface([0,1,11],pitch);
    for(const x of [-.025,-.015,-.005,.005,.015,.025]){
      for(let mm=1380;mm<=1422;mm++){
        const surface=visible(new Vector3(x,mm/1000,-.4),new Vector3(0,0,1));
        assert.ok(surface===0||(surface===1&&mm<1411),
          'unexpected surface at the nape '+[x,mm,pitch,surface]);
      }
    }
  }
});

test('the coat runs smoothly from the chest onto both shoulders in the mirror',async()=>{
  const wool=await visibleSurface([1],glass(1).pitch);
  const front=new Vector3(0,0,-1),hit=new Vector3();
  // Follow the front of the coat in one-millimetre steps. A separate
  // sleeve cap can leave a ledge even when the outline looks continuous.
  for(const side of [-1,1]){
    for(let y=1210;y<=1290;y+=10){
      let previous;
      for(let x=120;x<=202;x++){
        const from=new Vector3(.012+side*x/1000,y/1000,.36);
        assert.equal(wool(from,front,1,hit),1,'open shoulder at '+[side*x,y]+' mm');
        if(previous!==undefined){
          const ledge=Math.abs(hit.z-previous)*1000;
          assert.ok(ledge<5,ledge.toFixed(1)+' mm ledge at '+[side*x,y]+' mm');
        }
        previous=hit.z;
      }
    }
  }
});

test('the nearer sleeve clears the waist',async()=>{
  // Cast across the front of the coat in the frame of the chest.
  // The inside of the elbow should read between two pieces of wool.
  const visible=await visibleSurface([1,11,14,19,29],glass(1).pitch);
  const direction=new Vector3(0,0,-1);
  for(const y of [1100,1110,1120]){
    const at=x=>visible(new Vector3(x/1000,y/1000,.36),direction);
    assert.ok(at(124),'missing coat at '+y+' mm');
    assert.equal(at(240),1,'missing the sleeve at '+y+' mm');
    let gap=0;
    for(let x=124;x<240;x+=2)if(at(x)===undefined)gap+=2;
    assert.ok(gap>=20,'only '+gap+' mm of space inside the elbow at '+y+' mm');
  }
});

test('each hand emerges once from its linen cuff, without skin through the sleeve',async()=>{
  const direction=new Vector3(0,0,-1);
  for(const side of ['L','R']){
    const visible=await visibleSurface([1,11,19,29],glass(1).pitch,side);
    for(let x=-10;x<=10;x+=2){
      let last,openings=0,linen=0;
      for(let y=40;y>=-40;y--){
        const id=visible(new Vector3(x/1000,y/1000,.12),direction);
        if(id===11||id===19)linen++;
        if(id===29&&last!==29){
          assert.ok(linen>=4,side+' skin above the cuff at '+[x,y]+' mm');
          openings++;
        }
        last=id;
      }
      assert.equal(openings,1,side+' wrist should emerge once at '+x+' mm');
    }
  }
});
