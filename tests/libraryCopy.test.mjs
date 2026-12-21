import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { assertClear } from './helpers/libraryContact.mjs';
import { Box3, Frustum, Matrix4, PerspectiveCamera, Raycaster, Scene, ShaderMaterial, Triangle, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { BOARDS, DEPTH, fieldOfView, HEIGHT, PITCH, slotAt, WIDTH } from '../components/library/scene/architecture.ts';
import {
  atShelf, CATALOGUE_TIME, fetchAt, floating, HANDOVER, PICKUP, pickupAt, readingAt, PUT_BACK, present, readingLayout, shelfView, shelving,
} from '../components/library/scene/reading.ts';
import { CANT, END, LEAVES, volume } from '../components/library/scene/volume.ts';
import { indexTabs } from '../components/library/scene/tabs.ts';
import { Surface } from '../components/library/scene/joinery.ts';
import { bindHands } from '../components/library/scene/hand.ts';
import { LET_GO, castView } from '../components/library/scene/carry.ts';
import { copying, LIFT_PAIR } from '../components/library/scene/copying.ts';
import { CATALOGUE_RETURN, ARRIVAL, well } from '../components/library/scene/route.ts';

const screens=[[320,478],[390,762],[360,780],[768,950],[820,948],[896,948],[920,920],[960,668],[1280,808],[844,318]];

async function rig(t) {
  const bytes=await readFile(new URL('../public/library/hand.glb',import.meta.url));
  const model=await new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.length),'');
  const materials={reading:new ShaderMaterial(),uniforms:{leather:{value:null},skin:{value:null},twill:{value:null}}};
  const camera=new PerspectiveCamera(62,1,.013,44),stage=new PerspectiveCamera(62,1,.008,44);
  const actors=new Scene();
  const original=volume(materials,false);
  actors.add(original.group);
  const hands=bindHands(model,materials);
  t.after(()=>{
    hands.dispose();
    original.dispose();
    materials.reading.dispose();
  });
  return {camera,stage,actors,materials,original,hands};
}

async function closet(t) {
  const world=await rig(t);
  const {camera,stage,original,hands}=world;
  const pair=copying(world,original,hands,{page:{},copy:{}});
  t.after(()=>pair.dispose());
  return (width,height,seconds=LIFT_PAIR,time=0)=>{
    camera.aspect=width/height;
    camera.fov=fieldOfView(camera.aspect);
    pair.show(seconds,1.04,time);
    return {stage,hands,book:original,original:original.group,copy:hands.right.wrist.parent};
  };
}

// Project the actual skinned rig's cuffs and the two sets of boards and
// leaves. The wrist groups are children of the books, not part of the page.
function onScreen(meshes,camera,lastRing=false) {
  const box=new Box3(),point=new Vector3();
  for(const mesh of meshes){
    if(!mesh.isMesh)continue;
    const {position,seam}=mesh.geometry.attributes;
    for(let i=position.count-1;i>=0;i--){
      if(lastRing&&seam.getY(i)!==seam.getY(position.count-1))break;
      point.fromBufferAttribute(position,i).applyMatrix4(mesh.matrixWorld);
      if(point.z<=-camera.near)box.expandByPoint(point.project(camera));
    }
  }
  return box;
}

test('the original and the newly written book both fit, with a gap and room for the choice above them',async t=>{
  const pose=await closet(t);
  for(const [w,h] of screens) {
    const {stage,original,copy}=pose(w,h);
    const a=onScreen(original.children,stage),b=onScreen(copy.children,stage);
    const id=w+'×'+h;
    assert.notEqual(copy,original);
    for(const box of [a,b]){
      assert.ok(box.min.x>-.99&&box.max.x<.99&&box.min.y>-.99&&box.max.y<1-96/h,id+' cropped a page or covered it with a button');
    }
    assert.ok(a.max.x<b.min.x||b.max.y<a.min.y,id+' placed one book on top of the other');
  }
});

test('the sleeves reach past the edge of the picture while holding both books',async t=>{
  const pose=await closet(t);
  for(const [w,h] of screens) {
    for(let i=0;i<=30;i++){
      const {stage,hands}=pose(w,h,LIFT_PAIR*i/30);
      checkSleeves(stage,hands,w+'×'+h+' at '+i+'/30');
    }
  }
});

function checkSleeves(stage,hands,frame) {
  for(const side of ['left','right']){
    const hand=hands[side];
    if(!hand.wrist.visible)continue;
    const end=onScreen([hand.cuff.mesh],stage,true);
    assert.ok(end.isEmpty()||end.max.y<-1||end.min.x>1||end.max.x<-1,frame+' exposed the inside of the '+side+' sleeve');
  }
}

// Measure the skinned finger pads in each board's own frame. The tip
// bones alone can sit above the leather with the thumb buried in it.
function grip(hand,book,inset=.009) {
  const {mesh}=hand;
  const {position,skinIndex,skinWeight}=mesh.geometry.attributes;
  const front=book.front.matrixWorld.clone().invert().multiply(mesh.matrixWorld);
  const back=book.back.matrixWorld.clone().invert().multiply(mesh.matrixWorld);
  const contact=[Infinity,Infinity,Infinity,Infinity,Infinity];
  const nearest=contact.slice();
  const digits=hand.digit.map(b=>mesh.skeleton.bones.indexOf(b));
  const point=new Vector3(),local=new Vector3();
  let clearance=Infinity;
  for(let i=0;i<position.count;i++){
    mesh.applyBoneTransform(i,point.fromBufferAttribute(position,i));
    for(const board of [front,back]){
      const {x,y,z}=local.copy(point).applyMatrix4(board);
      const dist=Math.max(-x,x-END,Math.abs(y)-HEIGHT/2,z-BOARDS,-LEAVES-z);
      clearance=Math.min(clearance,dist);
      for(let j=0;j<4;j++){
        if(skinWeight.getComponent(i,j)<.5)continue;
        const bone=digits.indexOf(skinIndex.getComponent(i,j));
        if(bone<0)continue;
        const digit=Math.floor(bone/3);
        nearest[digit]=Math.min(nearest[digit],dist);
        if(bone%3!==2||x<inset||Math.abs(y)>HEIGHT/2||z<0)continue;
        if((digit===0)===(board===front))contact[digit]=Math.min(contact[digit],Math.abs(z-BOARDS));
      }
    }
  }
  return {contact,nearest,clearance};
}

async function take(t,width=1280,height=808){
  const {camera,stage,original:book,hands}=await rig(t);
  const layout=readingLayout(width,height);
  camera.aspect=width/height;
  camera.fov=fieldOfView(camera.aspect);
  return (fraction,row,returning,carry,leaf)=>{
    const slot={...slotAt(0),row};
    const view=shelfView(slot,fraction,returning);
    camera.position.set(view.x,view.y,view.z);
    camera.rotation.set(view.pitch,view.yaw,0,'YXZ');
    camera.updateMatrixWorld();
    const source=atShelf(camera,slot);
    present({camera,stage,hands,source,book,catalogue:false,carry,returning,leaf,width,height,layout},fraction);
    book.group.updateMatrixWorld(true);
    return {book,hands,stage,source};
  };
}

test('the hands and paper shade the same moving fingers, including the mirrored hand',async t=>{
  const frame=await take(t);
  for(const [f,leaf] of [[.24,1],[.52,1],[.874,.48],[1,1],[.12,1]]){
    const {book,hands}=frame(f,2,false,undefined,leaf);
    const shared=book.paint.uniforms.fingers.value;
    for(const [hand,start] of [[hands.left,0],[hands.right,12]]){
      const {mesh,digit,wrist}=hand;
      assert.ok(mesh.material.uniforms.fingers,'the hand has no moving finger shadows');
      assert.equal(mesh.material.uniforms.fingers.value,shared);
      assert.equal(mesh.matrixWorld.determinant()<0,start===0);
      if(!wrist.visible){
        assert.ok(shared.slice(start,start+12).every(v=>v.length()>10),'a hidden hand still casts a shadow');
        continue;
      }
      for(let k=0;k<5;k++){
        const knuckle=digit[k?3*k:1].getWorldPosition(new Vector3());
        assert.ok(knuckle.distanceTo(shared[start+2*k])<1e-6,'shadow detached from finger '+k);
      }
    }
  }
});

test('shadows between curled fingers follow the bends in both hands',async t=>{
  const frame=await take(t);
  for(const [fraction,leaf] of [[.116,1],[.264,1],[.55,1],[.874,.46],[1,1],[.14,1]]){
    const {hands}=frame(fraction,2,false,undefined,leaf);
    for(const [hand,start] of [[hands.left,0],[hands.right,5]]){
      const {mesh,digit,wrist}=hand;
      const joints=mesh.material.uniforms.knuckles?.value;
      assert.ok(joints,'straight lines from fingertip to palm miss bent knuckles');
      for(let f=0;f<5;f++){
        const point=joints[start+f];
        if(!wrist.visible){
          assert.ok(point.length()>10,'a hidden finger still shades the hand');
          continue;
        }
        // The thumb has just one joint between its knuckle and pad.
        const joint=digit[3*f+(f?1:2)].getWorldPosition(new Vector3());
        assert.ok(point.distanceTo(joint)<1e-6,'misplaced joint on finger '+f+' at '+fraction);
      }
    }
  }
});

test('the hand, cuff, buttons and signet emerge from the shelf shadow with the binding',async t=>{
  const frame=await take(t);
  for(const [f,back] of [[.11,false],[.27,false],[.44,false],[.87,false],[.28,true],[.11,true]]){
    const {hands,book}=frame(f,2,back);
    const light=book.paint.uniforms.bookLight.value;
    for(const hand of [hands.left,hands.right]){
      hand.wrist.traverse(part=>{
        if(part.isMesh)assert.equal(part.material.uniforms.bookLight?.value,light,'separate light on '+part.type+' at '+f);
      });
    }
  }
});

test('the five nail planes belong to the last joints of the loaded hand',async t=>{
  const {hands}=await rig(t);
  const {mesh,digit}=hands.right;
  const {skinIndex,skinWeight}=mesh.geometry.attributes;
  // The shader locates the decorated tips by the leading bone influence.
  for(let joint=3;joint<=15;joint+=3){
    assert.equal(mesh.skeleton.bones[joint],digit[joint-1]);
    let tip=0;
    for(let v=0;v<skinIndex.count;v++)for(let j=0;j<4;j++){
      if(skinIndex.getComponent(v,j)===joint&&skinWeight.getComponent(v,j)>.5){
        assert.equal(j,0,'a fingertip no longer has its last joint first');
        tip++;
      }
    }
    assert.ok(tip>0,'no surface for nail '+joint/3);
  }
});

test('both palms have bounds before their first draw, including curled fingertips',async t=>{
  const pose=await take(t);
  const point=new Vector3();
  for(const f of [.04,.116,.22,.34,.386,.541,.742,.874,1]){
    const {hands}=pose(f,2,false,undefined,f===.874?.5:1);
    for(const {mesh,wrist} of [hands.left,hands.right]){
      if(!wrist.visible)continue;
      assert.ok(mesh.boundingSphere,'avoid skinning the whole hand on the CPU at first contact');
      const {position}=mesh.geometry.attributes;
      for(let i=0;i<position.count;i++){
        mesh.applyBoneTransform(i,point.fromBufferAttribute(position,i));
        assert.ok(mesh.boundingSphere.containsPoint(point),'finger outside hand bounds at '+f);
      }
    }
  }
});

// Measure motion in the shelf's frame, independently of the reader moving
// their head. Test the skinned surface, including the curved leather at the
// cap, rather than the knuckles or an axis-aligned screen rectangle.
function shelfContact({book,hands,source}){
  const {mesh,digit}=hands.left;
  const toBook=book.group.matrixWorld.clone().invert().multiply(mesh.matrixWorld);
  const toShelf=source.clone().invert().multiply(mesh.matrixWorld);
  const {position,skinIndex,skinWeight}=mesh.geometry.attributes;
  const fingers=digit.map(b=>mesh.skeleton.bones.indexOf(b));
  const point=new Vector3(),shelf=new Vector3();
  const touches=Array(5).fill(Infinity);
  const half=(WIDTH-.002)/2;
  let clearance=Infinity,wood=Infinity;
  for(let i=0;i<position.count;i++){
    mesh.applyBoneTransform(i,point.fromBufferAttribute(position,i));
    // The lip of the shelf projects beyond the row of bindings.
    shelf.copy(point).applyMatrix4(toShelf);
    wood=Math.min(wood,Math.max(HEIGHT/2+shelf.y,-shelf.x-.054),
      Math.max(PITCH-HEIGHT/2-.044-shelf.y,-shelf.x-.0375),
      Math.max(PITCH-HEIGHT/2-.036-shelf.y,-shelf.x-.054));
    point.applyMatrix4(toBook);
    const {x,y,z}=point;
    const spine=.0005+.0092*(z/half)**2;
    const d=Math.max(Math.abs(z)-half,Math.abs(y)-HEIGHT/2,x-DEPTH,spine-x);
    clearance=Math.min(clearance,d);
    for(let j=0;j<4;j++){
      if(skinWeight.getComponent(i,j)<.5)continue;
      const bone=fingers.indexOf(skinIndex.getComponent(i,j));
      if(bone<0)continue;
      const finger=Math.floor(bone/3);
      touches[finger]=Math.min(touches[finger],d);
    }
  }
  const moved=source.clone().invert().multiply(book.group.matrixWorld);
  const draw=-moved.elements[12];
  return {draw,touches,clearance,wood};
}

test('the reaching hand opens toward the headcap with the two shorter fingers trailing',async t=>{
  const frame=await take(t);
  for(const row of [0,2,4]){
    for(const at of [.041,.052,.065,.079,.098,.116,.146]){
      const {book,source}=frame(at,row,false);
      const local=source.clone().invert();
      const tip=i=>book.paint.uniforms.fingers.value[i].clone().applyMatrix4(local);
      const thumb=tip(1),index=tip(3),middle=tip(5),ring=tip(7),little=tip(9);
      const label=' at '+at+' on row '+row;
      assert.ok(little.y<ring.y,'little finger points up over the ring finger'+label);
      assert.ok(ring.y<Math.min(index.y,middle.y),'trailing fingers reach ahead of the hook'+label);
      assert.ok(thumb.y>tip(0).y,'thumb hangs out sideways instead of opposing the fingers'+label);
    }
  }
});

test('the two fingers curl over a stationary headcap before the first pull',async t=>{
  const frame=await take(t);
  const hooks=f=>frame(f,2,false).hands.left.digit.filter((_,i)=>i===4||i===7).map(joint=>joint.rotation.x);
  for(let i=65;i<=118;i++){
    const {clearance}=shelfContact(frame(i/1000,2,false));
    assert.ok(clearance>-.001,'fingertip entered the headcap at '+i/1000);
  }
  const reach=hooks(.065),caught=hooks(.118);
  for(let i=0;i<2;i++)assert.ok(reach[i]-caught[i]>.4,'finger '+i+' reached without closing');
  const {draw,touches}=shelfContact(frame(.118,2,false));
  assert.ok(Math.abs(draw)<.0001,'book moved before the grip closed');
  for(const d of touches.slice(0,3))assert.ok(d<.0025,'missing thumb or fingertip contact');
});

test('the head rocks out first and the foot waits for a grip before sliding free',async t=>{
  const frame=await take(t);
  const motion=f=>{
    const {book,source}=frame(f,2,false);
    const relative=source.clone().invert().multiply(book.group.matrixWorld);
    const at=y=>-new Vector3(0,y,0).applyMatrix4(relative).x;
    return {head:at(HEIGHT/2),foot:at(-HEIGHT/2)};
  };
  const rock=motion(.142);
  assert.ok(rock.head>.005&&rock.foot<.001,'the book slid out flat at the first touch');
  const hook=motion(.157);
  assert.ok(hook.head>.021&&hook.foot<.002,'the hand must tip the book before it slides on the shelf');
  const catchAt=motion(.228);
  assert.ok(catchAt.foot<.042,'the foot slid away before the hand rounded the spine');
  assert.ok(catchAt.head-catchAt.foot>.032,'the spine lost its tilt as the fingers rounded it');
  // The back of a tipped volume rises under the shelf above.
  for(let i=122;i<=324;i+=2){
    const {book,source}=frame(i/1000,2,false);
    const relative=source.clone().invert().multiply(book.group.matrixWorld);
    const corner=new Vector3(DEPTH,HEIGHT/2,0).applyMatrix4(relative);
    if(corner.x>-.054)assert.ok(corner.y<PITCH-HEIGHT/2-.036,'top corner hit the shelf at '+i/1000);
  }
  assert.ok(motion(.324).foot>.14,'book was still against its neighbours after the pull');
  // Once the grip is secure, draw the book clear in one uninterrupted pull.
  const travel=f=>motion(f+.005).foot-motion(f-.005).foot;
  for(let i=270;i<=310;i+=2)assert.ok(travel(i/1000)>.015,'book stalled mid-pull at '+i/1000);
});

test('the hand clears the wooden trim on both the reach and the withdrawal',async t=>{
  const frame=await take(t);
  for(const row of [0,2,4])for(const back of [false,true]){
    for(let i=1;i<=80;i++){
      const f=i/400;
      const {wood}=shelfContact(frame(f,row,back));
      assert.ok(wood>=-.001,'fingers '+(-wood*1000).toFixed(1)+' mm inside the wood on row '+row+' at '+f+' returning='+back);
    }
  }
});

function checkHandEdge({mesh,wrist},stage,label){
  assert.ok(wrist.visible,label);
  const {position}=mesh.geometry.attributes;
  const p=new Vector3();
  for(let i=0;i<position.count;i++){
    mesh.applyBoneTransform(i,p.fromBufferAttribute(position,i)).applyMatrix4(mesh.matrixWorld);
    if(p.z>=-stage.near)continue;
    p.project(stage);
    assert.ok(p.y< -1||Math.abs(p.x)>1,'a finger appeared inside the frame at '+label);
  }
}

test('the left hand enters and leaves through the frame edge even when looking down at the lowest shelf',async t=>{
  for(const [w,h] of [[390,783],[320,504],[744,951],[1198,808]]){
    const frame=await take(t,w,h);
    for(const row of [0,2,4])for(const returning of [false,true]){
      const {hands,stage}=frame(.0021,row,returning);
      checkHandEdge(hands.left,stage,w+'px, row '+row+', returning='+returning);
    }
  }
});

test('the free hand enters and leaves outside the corner, including the skin beyond the finger pads',async t=>{
  for(const [w,h] of [[430,688],[390,762],[320,478],[768,1024],[360,844],[1198,808]]){
    const frame=await take(t,w,h);
    for(const returning of [false,true]){
      const edge=returning?.31:.303;
      assert.equal(frame(edge,2,returning).hands.right.wrist.visible,false);
      const {hands,stage}=frame(edge+.0001,2,returning);
      checkHandEdge(hands.right,stage,w+'×'+h+', returning='+returning);
    }
  }
});

test('the empty hand withdraws smoothly after shelving, including quick returns and transfers',async t=>{
  const frame=await take(t);
  for(const [seconds,from] of [[PUT_BACK,1],[1.27,1],[.87,HANDOVER]]){
    const shot=shelving(seconds,from);
    assert.equal(shot.at(0),from);
    assert.equal(shot.at(1),0);
    let last;
    for(let i=0;i<=18;i++){
      const f=shot.at(1-i/(60*shot.seconds));
      const {hands,book,source}=frame(f,2,true);
      const wrist=hands.left.wrist.getWorldPosition(new Vector3()).applyMatrix4(source.clone().invert());
      if(last)assert.ok(wrist.distanceTo(last)<.06,'hand jumped more than 6 cm in one frame');
      assert.ok(Math.abs(source.clone().invert().multiply(book.group.matrixWorld).elements[12])<1e-6,'book moved during release');
      last=wrist;
    }
  }
  for(const [at,end] of [[pickupAt,1],[fetchAt,HANDOVER]]){
    assert.equal(at(0),0);
    assert.ok(Math.abs(at(1)-end)<1e-12);
    for(let i=1;i<=90;i++)assert.ok(at(i/90)>at((i-1)/90));
  }
});

test('the approaching and departing fingers ease past the edge of the picture at every shelf height',async t=>{
  for(const [w,h] of [[393,779],[1198,808],[844,320]]){
    const frame=await take(t,w,h);
    const pixels=new Vector3(w*.5,h*.5,0);
    const visible=p=>Math.abs(p.x)<w*.5+4&&Math.abs(p.y)<h*.5+4;
    for(const row of [0,2,4])for(const shot of [null,shelving(PUT_BACK,1),shelving(1.27,1),shelving(.87,HANDOVER)]){
      const last=[],steps=[];
      let count=0;
      // Measure from the frame edge towards the shelf in both directions.
      for(let i=0;i<48;i++){
        const f=shot?shot.at(1-i/(60*shot.seconds)):readingAt(i/(60*PICKUP)).fraction;
        if(f>(shot?.06:.116))break;
        const {book,hands,stage}=frame(f,row,!!shot);
        if(!hands.left.wrist.visible)continue;
        const pads=book.paint.uniforms.fingers.value;
        for(const j of [1,3,5,7,9,10,11]){
          const p=pads[j].clone().project(stage).multiply(pixels);
          const delta=last[j]&&p.clone().sub(last[j]);
          if(delta&&(visible(p)||visible(last[j]))){
            const label=w+'px, row '+row+', '+(shot?'leaving':'reaching')+' at '+f.toFixed(4);
            assert.ok(delta.length()<h*.075,'finger or wrist crossed '+(100*delta.length()/h).toFixed(1)+'% of the frame at '+label);
            if(steps[j])assert.ok(delta.distanceTo(steps[j])<h*.02,'sudden change of direction at '+label);
            if(j===10){
              const {bend}=wristAngle(hands.left,stage,w,h);
              assert.ok(bend<27,'wrist bent '+bend.toFixed(1)+'° at '+label);
            }
            count++;
          }
          last[j]=p;
          steps[j]=delta;
        }
      }
      assert.ok(count>0,'left hand should be in view');
    }
  }
});

test('the left hand rolls onto the spine for the final push without pulling away',async t=>{
  const frame=await take(t);
  for(const row of [2,4]){
    for(let i=60;i<=207;i+=2){
      const {touches,clearance}=shelfContact(frame(i/1000,row,true));
      const gap=Math.min(...touches);
      const label=' at '+i/1000+' on row '+row;
      assert.ok(gap<.0025,'hand pulled '+(gap*1000).toFixed(1)+' mm away from the spine'+label);
      if(i<=104)assert.ok(touches.slice(1,4).every(d=>Math.abs(d)<.001),
        'the index, middle and ring fingers must press the spine together'+label);
      assert.ok(clearance>-.001,'fingers went through the binding'+label);
    }
  }
});

test('the left hand makes contact before a book moves and stays with it until it clears the shelf',async t=>{
  const frame=await take(t);
  for(const row of [0,2,4]){
    let touched=false,pulled=false;
    for(let i=0;i<=36;i++){
      const {draw,touches,clearance}=shelfContact(frame(i/100,row,false));
      const contact=touches.some(d=>d<.0025);
      if(draw>.0005){
        assert.ok(touched,'row '+row+' moved before a finger touched the binding at '+i+'%');
        pulled=true;
      }
      if(contact)touched=true;
      if(!pulled)continue;
      assert.ok(contact,'lost hold at '+i+'% on row '+row);
      assert.ok(clearance>-.002,'fingers sank '+(-clearance*1000).toFixed(1)+' mm into the binding at '+i+'%');
      if(draw>DEPTH)break;
    }
    assert.ok(pulled,'the book must come free');
  }
});

// Touching the rounded spine can tip a book, but cannot hold it up.
// At the shelf only the first few millimetres of each board are exposed.
for(const returning of [false,true]){
  test('the thumb and at least two fingertips pinch opposite boards during the '+(returning?'return':'pull'),async t=>{
    const frame=await take(t);
    for(const row of [2,4])for(const carry of [undefined,{lowered:0}]){
      for(let i=returning?210:250;i<=434;i+=4){
        const {book,hands}=frame(i/1000,row,returning,carry);
        const {contact,clearance}=grip(hands.left,book,.001);
        const label=' on row '+row+' at '+i/1000;
        assert.ok(contact[0]<.0015,'thumb missed the front board'+label);
        assert.ok(contact.slice(1).filter(d=>d<.0015).length>=2,'fingers missed the back board'+label);
        assert.ok(clearance>-.001,'hand entered the binding'+label);
      }
    }
  });
}

async function atWell(t,width=1540,height=742){
  const {actors,camera,stage,hands,original:book}=await rig(t);
  camera.aspect=width/height;
  camera.fov=fieldOfView(camera.aspect);
  const rest=well(ARRIVAL);
  const source=new Matrix4();
  const input={camera,stage,hands,book,width,height,source,layout:readingLayout(width,height),catalogue:false,returning:true};
  return seconds=>{
    camera.rotation.x=castView(rest,LET_GO+seconds).pitch;
    camera.updateMatrixWorld();
    present({...input,carry:{lowered:1,cast:LET_GO+seconds}},HANDOVER);
    // Both wrists leave the book's group when gravity takes over.
    actors.updateMatrixWorld(true);
    return input;
  };
}

test('at the well the supporting fingers stay on the book until it falls and then clear both boards',async t=>{
  const frame=await atWell(t);
  // A fingertip can cross a board and come back between painted frames.
  for(let ms=-160;ms<=100;ms+=2){
    const {clearance,touches}=shelfContact(frame(ms/1000));
    const label=' at '+ms+' ms from release';
    assert.ok(clearance>-.0007,'hand went '+(-clearance*1e3).toFixed(1)+' mm into the book'+label);
    if(ms<=0)assert.ok(Math.min(...touches.slice(1))<.0015,'fingers let go too early'+label);
    if(ms>=40)assert.ok(clearance>.01,'caught the falling book'+label);
  }
});

test('the empty hand drops out of view at the well without rushing toward the eye',async t=>{
  for(const [w,h] of [[390,762],[960,1000],[1540,742],[844,318]]){
    const frame=await atWell(t,w,h);
    const pixels=new Vector3(w*.5,h*.5,0);
    const visible=p=>Math.abs(p.x)<w*.5+4&&Math.abs(p.y)<h*.5+4;
    const last=[];
    let withdrawn=false;
    for(let i=0;i<=36;i++){
      const {hands,stage,book}=frame(i/60);
      if(!hands.left.wrist.visible){
        withdrawn=true;
        assert.ok(i>0,'missing hand at release');
        frame((i-1)/60);
        checkHandEdge(hands.left,stage,w+'px at the well');
        break;
      }
      const pads=book.paint.uniforms.fingers.value;
      for(const j of [1,3,5,7,9,10,11]){
        const p=pads[j].clone().project(stage).multiply(pixels);
        if(last[j]&&(visible(p)||visible(last[j]))){
          assert.ok(p.distanceTo(last[j])<h*.075,'hand jumped at '+w+'px, frame '+i);
        }
        last[j]=p;
      }
    }
    assert.ok(withdrawn,'hand still visible 600 ms after release at '+w+'px');
  }
});

test('the light at the rail stays on the hand as the book falls into shadow',async t=>{
  const frame=await atWell(t);
  const {book,hands}=frame(0);
  const light=book.paint.uniforms.bookLight.value;
  frame(.2);
  assert.ok(hands.left.wrist.visible);
  assert.ok(book.paint.uniforms.bookLight.value<light);
  assert.equal(hands.uniforms.bookLight.value,light);
});

test('the left thumb rests on the front cover opposite the fingertips when carrying a book',async t=>{
  const frame=await take(t);
  for(const row of [2,4]){
    for(const returning of [true,false])for(const lowered of [0,.5,1]){
      const {book,hands}=frame(HANDOVER,row,returning,{lowered});
      const {contact,clearance}=grip(hands.left,book);
      assert.ok(contact[0]<.0015,'thumb pad must touch the front board beyond the hinge');
      assert.ok(contact.slice(1).every(d=>d<.0015),'fingers miss the back board '+contact);
      assert.ok(clearance>-.001,'hand cut through a board by '+(-clearance)*1000+' mm');
      const pad=book.front.worldToLocal(book.paint.uniforms.fingers.value[1].clone());
      assert.ok(pad.x>.009&&Math.abs(pad.z-BOARDS)<.012,'thumb shadow is detached from the cover');
    }
  }
});

// Good normals alone do not prevent two fingers passing through each
// other. Assign each triangle to the rigid part of its digit, leaving out
// the shared web, then test the posed edges against the other surface.
function digitSurfaces(hand,selected,label){
  const {mesh,wrist,digit}=hand;
  assert.ok(wrist.visible,label);
  const {position,skinIndex,skinWeight}=mesh.geometry.attributes;
  const owner=mesh.skeleton.bones.map(b=>Math.floor(digit.indexOf(b)/3));
  const parts=Array.from({length:position.count},(_,i)=>{
    for(let j=0;j<4;j++)if(skinWeight.getComponent(i,j)>.5)return owner[skinIndex.getComponent(i,j)];
  });
  const points=parts.map((part,i)=>selected.includes(part)
    ?mesh.applyBoneTransform(i,new Vector3().fromBufferAttribute(position,i)):null);
  const surfaces=new Map(selected.map(id=>[id,[]])),index=mesh.geometry.index.array;
  for(let i=0;i<index.length;i+=3){
    const a=index[i],b=index[i+1],c=index[i+2],part=parts[a];
    if(part!==parts[b]||part!==parts[c])continue;
    surfaces.get(part)?.push([points[a],points[b],points[c]]);
  }
  return selected.map(id=>surfaces.get(id));
}

function edgesOf(faces){
  return faces.flatMap(([a,b,c])=>[[a,b],[b,c],[c,a]]);
}

function separate(hand,first,second,label){
  const [one,two]=digitSurfaces(hand,[first,second],label);
  assertClear(edgesOf(one),two,label);
}

test('the signet clears the ring finger through the pinch and release',async t=>{
  const frame=await take(t);
  for(const returning of [false,true])for(const f of [.116,.206,.246,.29,.42,.87]){
    const hand=frame(f,2,returning).hands.left;
    const {mesh,digit}=hand;
    const label='signet through ring finger at '+f+' returning='+returning;
    const [finger]=digitSurfaces(hand,[3],label);
    const metal=[];
    digit[12].traverse(part=>{
      if(!part.isMesh)return;
      const local=mesh.matrixWorld.clone().invert().multiply(part.matrixWorld);
      const {position}=part.geometry.attributes;
      const points=Array.from({length:position.count},(_,i)=>new Vector3().fromBufferAttribute(position,i).applyMatrix4(local));
      const index=part.geometry.index.array;
      for(let i=0;i<index.length;i+=3){
        metal.push([points[index[i]],points[index[i+1]],points[index[i+2]]]);
      }
    });
    assert.ok(metal.length&&finger.length,'missing signet or ring finger');
    const bounds=new Box3().setFromPoints(metal.flat());
    const near=finger.filter(face=>bounds.intersectsTriangle(new Triangle(...face)));
    if(near.length){
      assertClear(edgesOf(metal),near,label);
      assertClear(edgesOf(near),metal,label);
    }
  }
});

test('the left thumb clears the palm during the pull and the push',async t=>{
  const frame=await take(t);
  for(const row of [2,4])for(const returning of [false,true]){
    for(const f of returning?[.09,.12,.19,.205,.28]:[.23,.248,.26,.288,.34]){
      separate(frame(f,row,returning).hands.left,0,-1,'thumb through palm at '+f+' on row '+row);
    }
  }
});

test('the index and middle fingers stay apart while sliding off the headcap',async t=>{
  const frame=await take(t);
  for(const row of [2,4])for(const f of [.221,.227,.232,.238,.244,.25]){
    separate(frame(f,row,false).hands.left,1,2,'index through middle at '+f+' on row '+row);
  }
});

test('the ring and little fingers stay apart during the approach to the fore edge',async t=>{
  const frame=await take(t);
  for(const f of [.33,.38,.42,.45]){
    separate(frame(f,2,false).hands.right,3,4,'ring through little finger at '+f);
  }
});

test('the thumb stays on the rounded binding until the cover takes the weight',async t=>{
  const frame=await take(t);
  for(const row of [2,4])for(const returning of [false,true]){
    for(let i=returning?145:116;i<=458;i+=4){
      const {touches}=shelfContact(frame(i/1000,row,returning));
      assert.ok(touches[0]>-.0007&&touches[0]<.0015,
        'thumb '+(touches[0]*1000).toFixed(2)+' mm from the binding on row '+row+' at '+i/1000+' returning='+returning);
    }
  }
});

test('the thumb takes the front board without stretching the web into a point',async t=>{
  const frame=await take(t);
  const {geometry}=frame(0,2,false).hands.left.mesh;
  const {position}=geometry.attributes;
  const rest=Array.from({length:position.count},(_,i)=>new Vector3().fromBufferAttribute(position,i));
  const skin=rest.map(()=>new Vector3());
  const indices=geometry.index.array;
  for(const back of [false,true]){
    for(const f of back?[.208,.235,.28]:[.25,.27,.286,.301,.332]){
      const {hands:{left:{mesh,digit}},book}=frame(f,2,back);
      const label=' at '+f+' returning='+back;
      // Contact and winding alone still allow a long, thin wedge of skin.
      for(let i=0;i<rest.length;i++)mesh.applyBoneTransform(i,skin[i].copy(rest[i]));
      let stretch=0;
      for(let i=0;i<indices.length;i++){
        const a=indices[i],b=indices[i%3===2?i-2:i+1];
        const length=rest[a].distanceTo(rest[b]);
        if(length>0)stretch=Math.max(stretch,skin[a].distanceTo(skin[b])/length);
      }
      assert.ok(stretch<2.5,'skin stretched to '+stretch.toFixed(2)+' times its length'+label);
      const base=digit[1].getWorldPosition(new Vector3()),joint=digit[2].getWorldPosition(new Vector3());
      const tip=book.paint.uniforms.fingers.value[1];
      const bend=joint.clone().sub(base).angleTo(tip.clone().sub(joint));
      assert.ok(bend<Math.PI/4,'thumb folded back on the board'+label);
    }
  }
});

test('the skin between the fingers stays right side out as the grip closes and lets go',async t=>{
  const frame=await take(t);
  const {geometry}=frame(0,2,false).hands.left.mesh;
  const {position,normal}=geometry.attributes;
  const at=Array.from({length:position.count},()=>new Vector3());
  const normals=at.map(()=>new Vector3());
  const edge=new Vector3(),face=new Vector3(),outward=new Vector3();
  const index=geometry.index.array;
  assert.ok(index.length>0);
  function check(hands,label){
    for(const side of ['left','right']){
      const {mesh,wrist}=hands[side];
      if(!wrist.visible)continue;
      // Apply identical skin weights to a vertex and to a point just
      // outside it. Their difference gives the posed normal in mesh space.
      for(let i=0;i<position.count;i++){
        const p=at[i].fromBufferAttribute(position,i);
        const tip=normals[i].fromBufferAttribute(normal,i).multiplyScalar(.001).add(p);
        mesh.applyBoneTransform(i,p);
        mesh.applyBoneTransform(i,tip).sub(p).normalize();
      }
      let reversed=0;
      for(let i=0;i<index.length;i+=3){
        const a=index[i],b=index[i+1],c=index[i+2];
        face.subVectors(at[b],at[a]).cross(edge.subVectors(at[c],at[a]));
        outward.addVectors(normals[a],normals[b]).add(normals[c]);
        if(face.dot(outward)<=0)reversed++;
      }
      assert.equal(reversed,0,reversed+' inverted triangles on the '+side+' hand at '+label);
    }
  }
  for(const f of [.116,.20,.248,.26,.285,.385,.46,.61,.78,.874,1])check(frame(f,2,false).hands,'pickup '+f);
  check(frame(.26,4,false).hands,'upper shelf');
  // Include the finger curl at the lift and the catch behind the board.
  for(const leaf of [.1,.15,.18,.2,.23,.5,.78,.8,.86,.9])check(frame(.874,2,false,undefined,leaf).hands,'turn '+leaf);
  for(const f of [.367,.116,.09])check(frame(f,2,true).hands,'return '+f);
  const copy=await closet(t);
  for(const f of [.4,.7,1])check(copy(1280,808,f*LIFT_PAIR).hands,'copy '+f);
});

test('both thumbs round the edges of the book without cutting into the paper',async t=>{
  const frame=await take(t);
  for(let i=28;i<=100;i++){
    const {book,hands}=frame(i/100,2,false);
    for(const side of ['left','right']){
      if(!hands[side].wrist.visible)continue;
      const {clearance}=grip(hands[side],book);
      assert.ok(clearance>-.0015,side+' hand sank '+(-clearance*1000).toFixed(1)+' mm into the book at '+i+'%');
    }
  }
});

// For a few frames the fingers cross the curved binding between the
// boards. Check the actual moving spine triangles as it flattens.
function fingersOnSpine(hand,book){
  const {mesh,digit}=hand;
  const toBook=book.group.matrixWorld.clone().invert().multiply(mesh.matrixWorld);
  const fingers=digit.slice(3).map(b=>mesh.skeleton.bones.indexOf(b));
  const {position,skinIndex,skinWeight}=mesh.geometry.attributes;
  const paper=book.group.children.find(o=>o.isMesh&&o!==book.front&&o!==book.back);
  const {index,attributes}=paper.geometry;
  const points=[],point=new Vector3(),closest=new Vector3(),triangle=new Triangle(),box=new Box3();
  for(let i=0;i<position.count;i++){
    for(let j=0;j<4;j++){
      if(skinWeight.getComponent(i,j)<.5||!fingers.includes(skinIndex.getComponent(i,j)))continue;
      mesh.applyBoneTransform(i,point.fromBufferAttribute(position,i)).applyMatrix4(toBook);
      if(Math.abs(point.x)<.05&&Math.abs(point.z)<.084)points.push(point.clone());
    }
  }
  for(let i=0;i<index.count;i+=3){
    if(attributes.pigment.getW(index.getX(i))!==Surface.spine)continue;
    triangle.setFromAttributeAndIndices(attributes.position,index.getX(i),index.getX(i+1),index.getX(i+2));
    box.setFromPoints([triangle.a,triangle.b,triangle.c]).expandByScalar(.003);
    if(points.some(p=>box.containsPoint(p)&&triangle.closestPointToPoint(p,closest).distanceTo(p)<.003))return true;
  }
  return false;
}

test('the left thumb guides the moving cover with fingers behind the book, never a palm under it',async t=>{
  const frame=await take(t);
  for(let i=560;i<=874;i+=2){
    const {book,hands}=frame(i/1000,2,false);
    const {nearest,clearance}=grip(hands.left,book);
    const label=' at '+i/1000;
    assert.ok(hands.left.wrist.position.y>-.15,'hand dropped below the cover'+label);
    assert.ok(nearest[0]<.003,'left thumb left the board'+label);
    assert.ok(Math.min(...nearest.slice(1))<.003||fingersOnSpine(hands.left,book),'fingers let go'+label);
    assert.ok(clearance>-.001,'hand entered the board'+label);
  }
});

function wristAngle({digit,wrist,cuff},stage,w,h){
  // Use the centre of the sleeve a hand's breadth beyond the cuff.
  // The first rings alone can hide a kink just above the wrist.
  const {seam,position}=cuff.mesh.geometry.attributes;
  const v=new Vector3(),forearm=new Vector3();
  let count=0;
  for(let i=0;i<position.count;i++)if(seam.getY(i)>.112&&seam.getY(i)<.15){
    forearm.add(v.fromBufferAttribute(position,i));
    count++;
  }
  assert.ok(count>0);
  forearm.divideScalar(count).applyMatrix4(cuff.mesh.matrixWorld);
  const hand=digit[6].getWorldPosition(new Vector3());
  const centre=wrist.getWorldPosition(new Vector3());
  const slope=(a,b,c)=>a.clone().sub(b).angleTo(b.clone().sub(c))*180/Math.PI;
  const bend=slope(forearm,centre,hand);
  const screen=p=>p.project(stage).multiply(new Vector3(w,h,0));
  const apparent=slope(screen(forearm),screen(centre),screen(hand));
  return {bend,apparent};
}

test('the hands slide down the sides without dropping the open book between grips',async t=>{
  const frame=await take(t);
  for(let i=874;i<=1000;i+=3){
    const {book,hands,stage}=frame(i/1000,2,false);
    for(const hand of [hands.left,hands.right]){
      const {nearest}=grip(hand,book);
      const hold=nearest[0]<.003&&Math.min(...nearest.slice(1))<.003;
      assert.ok(hold,'lost the pinch at '+i/1000);
      const {bend,apparent}=wristAngle(hand,stage,1280,808);
      assert.ok(bend<26&&apparent<19,'wrist bent while settling at '+i/1000);
    }
  }
});

// Vellum patches are built from the compressed stack outwards, then
// repeated on the other board. Measure each crease on both meshes, since
// a coarser row can pass under a finer one between its own vertices.
function paperRows(book){
  const {position,uv,pigment}=book.group.children[2].geometry.attributes;
  const rows=[];
  for(let i=0;i<position.count;i++){
    if(pigment.getW(i)!==Surface.vellum)continue;
    if(!uv.getX(i)){
      if(!uv.getY(i))rows.push([]);
      rows.at(-1).push([]);
    }
    rows.at(-1).at(-1).push(new Vector3().fromBufferAttribute(position,i));
  }
  return rows;
}

function checkLayers(upper,lower,side,label,minimum=-.00005){
  for(let j=0;j<upper.length;j++){
    function check(a,b,sign){
      for(const p of a){
        const k=b.findIndex(q=>(q.x-p.x)*side>0);
        if(k<1)continue;
        const v=b[k-1],w=b[k];
        const z=v.z+(w.z-v.z)*(p.x-v.x)/(w.x-v.x);
        const gap=(p.z-z)*sign;
        const required=p===a[0]?Math.min(0,minimum):minimum;
        assert.ok(gap>=required,label+' has '+(gap*1000).toFixed(3)+' mm clearance');
      }
    }
    check(upper[j],lower[j],1);
    check(lower[j],upper[j],-1);
  }
}

test('air catches the loose sheets after release without tearing the sewing or crossing pages',async t=>{
  const frame=await atWell(t);
  const axis=new Vector3(0,1,0);
  let widest=0;
  for(let i=0;i<=72;i++){
    const {book}=frame(i/60);
    const sheets=paperRows(book);
    const pages=[...sheets.slice(0,4),...sheets.slice(4).reverse()];
    const angle=-book.front.rotation.y*.5;
    for(const sheet of pages)for(const row of sheet)for(const p of row)p.applyAxisAngle(axis,angle);
    for(let j=1;j<pages.length;j++){
      const a=pages[j-1],b=pages[j];
      for(const [row,line] of a.entries())assert.ok(line[0].distanceTo(b[row][0])<1e-7,'seam opened in flight');
      checkLayers(a,b,1,'sheet '+j+' at '+i+'/60 seconds');
    }
    const gap=pages[2][4].at(-1).distanceTo(pages[3][4].at(-1));
    if(i<=6||i===72)assert.ok(gap<.001,'wind reached the leaves through the closed boards');
    widest=Math.max(widest,gap);
  }
  assert.ok(widest>.005,'the leaves stayed glued to the boards');
});

test('the three loose sheets stay in order on the right throughout the cover swing',async t=>{
  const {original:book}=await rig(t);
  // In the book frame the right board stays fixed. Its inward normal
  // is +Z, even when the left board is still upright.
  for(let i=0;i<=100;i++){
    book.open(i/100,0);
    const [,first,middle,last,,,,right]=paperRows(book);
    for(const [top,bottom,name] of [[last,right,'printed page'],[middle,last,'middle sheet'],[first,middle,'top sheet']]){
      for(const [row,line] of top.entries())assert.ok(line[0].distanceTo(bottom[row][0])<1e-7,'open seam at '+i);
      checkLayers(top,bottom,1,name+' at '+i+'% open',.00015);
    }
  }
});

test('the turning sheets stay sewn at the gutter and above the printed page',async t=>{
  const frame=await take(t);
  const axis=new Vector3(0,1,0);
  for(let i=0;i<=70;i++){
    const {book}=frame(.874,2,false,undefined,i/100);
    const pages=paperRows(book);
    for(const page of pages)for(const row of page)for(const p of row)p.applyAxisAngle(axis,-CANT);
    const [stack,first,middle,last,,,,right]=pages;
    const label=' at '+i+'%';
    for(const page of [stack,first,middle,last])for(const [j,row] of page.entries()){
      assert.ok(row[0].distanceTo(right[j][0])<1e-7,'seam opened'+label);
    }
    if(i<=30){
      checkLayers(last,right,1,'printed page'+label);
      checkLayers(middle,last,1,'inner sheet'+label);
      checkLayers(first,middle,1,'upper sheet'+label);
    }
    if(i>=53){
      checkLayers(first,stack,-1,'left stack'+label);
      checkLayers(middle,first,-1,'second sheet'+label);
      checkLayers(last,middle,-1,'printed leaf'+label);
    }
  }
});

test('the printed spread meets the actual stitching of the open book',async t=>{
  const {original:book}=await rig(t);
  const {illumination,uv,pigment}=book.group.children[2].geometry.attributes;
  book.open(1);
  for(const [width,height] of [[1280,807],[844,318]]){
    book.register(readingLayout(width,height),width,height);
    const seam=[];
    for(let i=0;i<uv.count;i++){
      if(pigment.getW(i)===Surface.vellum&&uv.getX(i)===0)seam.push(illumination.getX(i));
    }
    assert.ok(seam.length&&seam.every(u=>Math.abs(u-.5)*width<.5),
      'the middle of the printed image misses the sewing at '+width+'px (u = '+seam[0]+')');
  }
});

test('the resting paper catches the turning leaves’ shadow, then clears it without moving the ink',async t=>{
  const {original:book,materials}=await rig(t);
  const catalogue=volume(materials,true);
  t.after(()=>catalogue.dispose());
  const paper=b=>b.group.children[2].geometry.attributes;
  const {illumination:light,pigment,uv}=paper(book);
  const bare=b=>{
    const map=paper(b).illumination;
    for(let i=0;i<map.count;i++)assert.equal(map.getZ(i),0,'lingering shade at vertex '+i);
  };
  book.register(readingLayout(1198,808),1198,808);
  const flat=light.array.slice();
  function sample(leaf){
    book.open(1,leaf);
    const sheets=[];
    for(let i=0;i<light.count;i++){
      if(pigment.getW(i)!==Surface.vellum)continue;
      if(!uv.getX(i)&&!uv.getY(i))sheets.push([]);
      const shade=light.itemSize<3?0:light.getZ(i);
      if(sheets.length!==1&&sheets.length!==8)assert.equal(shade,0,'shadow on the loose sheets');
      if(uv.getX(i)===.5)sheets.at(-1).push(shade);
    }
    return [sheets[0],sheets.at(-1)];
  }
  const [left,right]=sample(.3);
  const [laterLeft,laterRight]=sample(.72);
  const mid=Math.floor(left.length/2);
  assert.ok(right[mid]>left[mid]+.4,'the right page never darkened');
  assert.ok(laterLeft[mid]>laterRight[mid]+.35,'the shadow did not cross the fold');
  assert.ok(right.at(-2)>right[1]&&laterLeft.at(-2)<laterLeft[1],'shadow ignored the twist in the paper');
  book.open(1);
  assert.deepEqual(light.array,flat,'a completed turn changed the settled page');
  book.open(1,.48);
  book.register(readingLayout(390,782),390,782);
  book.open(0);
  bare(book);
  book.open(1,.65);
  book.open(1,0);
  bare(book);
  catalogue.open(.62,.45);
  bare(catalogue);
});

test('a held book opens to a stack on the right, then the fingers carry the printed leaf to the left',async t=>{
  const frame=await take(t);
  let last;
  for(let i=0;i<=50;i++){
    const {book,hands}=frame(.874,2,false,undefined,i/50);
    const rows=paperRows(book)[3],row=rows[Math.floor(rows.length/2)];
    const edge=row.at(-1);
    if(i===0)assert.ok(edge.x>.19,'the page has already turned before it was picked up');
    if(i===50)assert.ok(edge.x<-.19,'the page never reached the left hand');
    if(last)assert.ok(edge.distanceTo(last)<.056,'page jumped at '+i);
    const length=row.slice(1).reduce((d,p,j)=>d+p.distanceTo(row[j]),0);
    assert.ok(length>.201&&length<.239,'the turning page stretched or collapsed at '+i);
    if(Math.abs(edge.x)<.14){
      assert.ok(edge.z>.121,'the sheet passed through the spine');
      const tips=hands.right.digit.map(b=>book.group.worldToLocal(b.getWorldPosition(new Vector3())));
      assert.ok(tips.some(p=>rows.some(line=>line.some(q=>q.distanceTo(p)<.033))),'no finger near the moving page at '+i);
    }
    last=edge;
  }
});

// Pose checks use the skinned distal phalanges and the same triangles
// as the renderer. A joint may miss a sheet that its pad goes through.
function fingerGap(hand,book,rows){
  const {mesh,digit}=hand;
  const bones=digit.filter((_,i)=>i%3===2).map(b=>mesh.skeleton.bones.indexOf(b));
  const points=bones.map(()=>[]);
  const {position,skinIndex,skinWeight}=mesh.geometry.attributes;
  const local=book.group.matrixWorld.clone().invert().multiply(mesh.matrixWorld);
  for(let i=0;i<position.count;i++){
    for(let j=0;j<4;j++){
      if(skinWeight.getComponent(i,j)<.5)continue;
      const index=bones.indexOf(skinIndex.getComponent(i,j));
      if(index<0)continue;
      points[index].push(mesh.applyBoneTransform(i,new Vector3().fromBufferAttribute(position,i)).applyMatrix4(local));
    }
  }
  const normal=new Vector3(),delta=new Vector3();
  const triangle=new Triangle(),closest=new Vector3(),box=new Box3(),gap=bones.map(()=>.05);
  let through=0;
  const bounds=points.map(ps=>new Box3().setFromPoints(ps));
  for(let i=1;i<rows.length;i++)for(let j=1;j<rows[i].length;j++){
    const a=rows[i-1][j-1],b=rows[i-1][j],c=rows[i][j],d=rows[i][j-1];
    box.setFromPoints([a,b,c,d]).expandByScalar(.014);
    points.forEach((ps,n)=>{
      if(!box.intersectsBox(bounds[n]))return;
      for(const p of ps){
        if(!box.containsPoint(p))continue;
        for(const corner of [b,d]){
          if(corner===b)triangle.set(a,b,c);
          else triangle.set(a,c,d);
          triangle.closestPointToPoint(p,closest);
          const distance=closest.distanceTo(p);
          gap[n]=Math.min(gap[n],distance);
          const depth=delta.subVectors(p,closest).dot(triangle.getNormal(normal));
          if(depth>.997*distance)through=Math.max(through,depth);
        }
      }
    });
  }
  return {gap:gap.slice(0,3),through};
}

test('the right thumb meets the paper cut before lifting the leaves',async t=>{
  const frame=await take(t);
  for(let i=4;i<=9;i++){
    const {book,hands}=frame(.874,2,false,undefined,i/100);
    const {gap}=fingerGap(hands.right,book,paperRows(book)[3]);
    assert.ok(gap[0]<.0015,'thumb missed the paper by '+(gap[0]*1000).toFixed(2)+' mm at '+i+'%');
    assert.ok(grip(hands.right,book).clearance>-.0015,'hand cut through the book at '+i+'%');
  }
});

test('the index joins the thumb on the rising leaf before taking its weight',async t=>{
  const frame=await take(t);
  for(let i=14;i<=28;i++){
    const {book,hands}=frame(.874,2,false,undefined,i/100);
    const pads=book.paint.uniforms.fingers.value;
    if(i<=19)assert.ok(pads[13].distanceTo(pads[15])<.04,'open grip at '+i+'%');
    if(i<20)continue;
    const {gap}=fingerGap(hands.right,book,paperRows(book)[3]);
    assert.ok(gap[0]<.0015&&gap[1]<.0015,'no shared contact at '+i+'%');
  }
});

test('the fingers curl around the edge instead of fanning open as the thumb lifts the paper',async t=>{
  const frame=await take(t);
  for(let i=4;i<=24;i++){
    const {book,hands}=frame(.874,2,false,undefined,i/100);
    const pads=book.paint.uniforms.fingers.value;
    const label=' at '+i+'% of the page turn';
    assert.ok(pads[13].distanceTo(pads[15])<.086,'stretched the thumb away from the index'+label);
    const {clearance}=grip(hands.right,book);
    assert.ok(clearance>-.001,'knuckles caught the cover'+label);
    if(i>=9&&i<=20){
      for(const j of [15,17,19])assert.ok(pads[j].distanceTo(pads[j+2])<.033,'fingers spread apart'+label);
    }
  }
});

test('the right fingertips follow the actual sheet without poking through it',async t=>{
  const frame=await take(t);
  for(let i=9;i<=69;i++){
    const {hands,book}=frame(.874,2,false,undefined,i/100);
    const {gap,through}=fingerGap(hands.right,book,paperRows(book)[3]);
    assert.ok(through<.0007,'skin pierced the leaf by '+(through*1000).toFixed(2)+' mm at '+i+'%');
    assert.ok(Math.min(...gap)<.0016,'fingers lost the page at '+i+'%');
    if(i<26)assert.ok(gap[0]<.0015,'thumb missed the lift');
    if(i>=32&&i<64)assert.ok(gap[1]<.0015,'index left the sheet');
  }
});

test('the returning hand stays relaxed until the thumb and index catch opposite sides of the cover',async t=>{
  const frame=await take(t);
  for(let i=76;i<=100;i++){
    const {book,hands}=frame(.874,2,false,undefined,i/100);
    const pads=book.paint.uniforms.fingers.value;
    const label=' at '+i+'% of the page turn';
    if(i<=89)assert.ok(pads[13].distanceTo(pads[15])<.072,'thumb spread for a full grip in midair'+label);
    if(i<89)continue;
    const {nearest,contact}=grip(hands.right,book);
    assert.ok(nearest[0]<.0015,'thumb floated off the edge'+label);
    if(i>=92)assert.ok(contact[1]<.0015,'index missed the back of the cover'+label);
  }
});

test('the returning fingertips clear one another as they curl round the cover',async t=>{
  const frame=await take(t);
  for(const phase of [.76,.8,.83,.85,.87,.89,.91,.93]){
    const {hands}=frame(.874,2,false,undefined,phase);
    for(const j of [1,2,3])separate(hands.right,j,j+1,'crossed fingers '+j+' and '+(j+1)+' at '+phase);
  }
});

test('neither palm cuts into the boards as the fingers catch the leaves',async t=>{
  const frame=await take(t);
  for(let i=60;i<=100;i++){
    const {book,hands}=frame(.874,2,false,undefined,i/100);
    for(const side of ['left','right']){
      const {clearance}=grip(hands[side],book);
      assert.ok(clearance>-.0015,side+' hand sank '+(-clearance*1000).toFixed(2)+' mm at page turn '+i+'%');
    }
  }
});

test('the left thumb presses the page flat and keeps the place as the hands settle',async t=>{
  const frame=await take(t);
  for(let i=680;i<=715;i+=2){
    const {hands,book}=frame(.874,2,false,undefined,i/1000);
    const rows=paperRows(book)[3];
    const {gap:[thumb],through}=fingerGap(hands.left,book,rows);
    const other=fingerGap(hands.right,book,rows);
    assert.ok(through<.0007,'left thumb cut through the arriving leaf at '+i);
    assert.ok(Math.min(thumb,...other.gap)<.0015,'both hands let go of the sheet at '+i/1000);
  }
  for(const f of [.874,.89,.924,.96,1]){
    const {hands,book}=frame(f,2,false,undefined,f===.874?.72:1);
    const {gap}=fingerGap(hands.left,book,paperRows(book)[3]);
    assert.ok(gap[0]<.0015,'thumb hovered '+(gap[0]*1000).toFixed(2)+' mm from the leaf at '+f);
  }
});

test('both thumb pads rest on paper inside the margin, with fingers supporting the opposite boards',async t=>{
  const frame=await take(t);
  const {hands,book}=frame(1,2,false,undefined,1);
  const sheets=paperRows(book);
  for(const [hand,page] of [[hands.left,sheets[3]],[hands.right,sheets[7]]]){
    // Touching the sloped cut of the block cannot pin the top sheet.
    // Exclude the outer three millimetres when looking for contact.
    const inside=page.map(row=>row.filter(p=>p.distanceTo(row.at(-1))>.003));
    const {gap}=fingerGap(hand,book,inside);
    assert.ok(gap[0]<.001,'only the tip of the thumb reached the paper');
    const {nearest}=grip(hand,book);
    assert.ok(nearest.slice(1).filter(d=>d<.0015).length>=2,'fingers lifted off the back');
  }
});

function localSleeveCentre(hand,mm){
  const {mesh}=hand.cuff;
  const {position,seam}=mesh.geometry.attributes;
  const centre=new Vector3(),v=new Vector3();
  let n=0;
  for(let j=0;j<position.count;j++)if(Math.abs(seam.getY(j)*1000-mm)<4){
    centre.add(v.fromBufferAttribute(position,j));
    n++;
  }
  assert.ok(n>0);
  return centre.divideScalar(n);
}

function sleeveCentre(hand,stage,mm){
  return localSleeveCentre(hand,mm).applyMatrix4(hand.cuff.mesh.matrixWorld).project(stage);
}

test('resizing across a square view keeps both sleeves with their wrists',async t=>{
  const height=1000;
  const narrow=await take(t,height-1,height);
  const wide=await take(t,height,height);
  // The same pose in a viewport just one pixel wider. Both layouts
  // show the two-page spread, so only the lens should change slightly.
  for(const row of [0,2,4])for(const back of [false,true])for(const f of [.105,.155,.185,.21,.29,.41,.705]){
    const a=narrow(f,row,back),b=wide(f,row,back);
    for(const side of ['left','right']){
      if(!a.hands[side].wrist.visible)continue;
      for(const mm of [48,131,191,257,303]){
        const p=sleeveCentre(a.hands[side],a.stage,mm);
        const q=sleeveCentre(b.hands[side],b.stage,mm);
        if(Math.abs(p.x)>1||Math.abs(p.y)>1)continue;
        const shift=Math.hypot(p.x-q.x,p.y-q.y)*height/2;
        assert.ok(shift<2,side+' sleeve shifted '+shift.toFixed(1)+' px at '+[row,back,f,mm]);
      }
    }
  }
});

test('the index curls around the board without pointing across the neighbouring spine',async t=>{
  for(const [w,h,row] of [[1540,742,2],[390,762,4]]){
    const frame=await take(t,w,h);
    for(const back of [false,true]){
      for(const f of back?[.218,.244,.28]:[.286,.301,.332]){
        const {hands:{left},stage}=frame(f,row,back);
        const screen=i=>left.digit[i].getWorldPosition(new Vector3()).project(stage);
        // A fingertip can touch the leather with the whole first
        // phalanx pointing sideways. Check its visible direction too.
        const finger=screen(4).sub(screen(3));
        assert.ok(Math.abs(finger.x)*w<finger.y*h,'index splayed sideways at '+[row,back,f]);
        // With the middle joint hidden behind the index, both fingers
        // read as a single stump. Leave half a finger's width in view.
        const depth=-left.digit[4].getWorldPosition(new Vector3()).applyMatrix4(stage.matrixWorldInverse).z;
        const separation=(screen(4).x-screen(7).x)*depth/stage.projectionMatrix.elements[0];
        assert.ok(separation>.009,'middle finger hidden behind the index at '+[row,back,f]);
      }
    }
  }
});

test('the high reach runs diagonally from the shoulder through the cuff',async t=>{
  const w=390,h=762;
  const frame=await take(t,w,h);
  const pixels=new Vector3(w/2,h/2,0);
  for(const back of [false,true]){
    for(const f of back?[.218,.244,.28]:[.286,.301,.332]){
      const {hands:{left},stage}=frame(f,4,back);
      const point=mm=>sleeveCentre(left,stage,mm).multiply(pixels);
      const forearm=point(27).sub(point(257));
      const upper=point(257).sub(point(381));
      assert.ok(forearm.x>forearm.y/4,'forearm stood upright at '+[back,f]);
      assert.ok(forearm.angleTo(upper)<Math.PI/14,'upper sleeve kinked at '+[back,f]);
    }
  }
});

test('the left elbow stays on the left of the wrist while the fingers bear the spine',async t=>{
  for(const [w,h] of [[390,762],[1280,808]]){
    const frame=await take(t,w,h);
    for(const row of [0,1,2,3,4])for(const returning of [false,true]){
      for(let i=returning?200:255;i<=(returning?330:370);i+=5){
        const {hands:{left},stage}=frame(i/1000,row,returning);
        const elbow=sleeveCentre(left,stage,257);
        const wrist=left.wrist.getWorldPosition(new Vector3()).project(stage);
        assert.ok(elbow.x<wrist.x,'elbow crossed under the thumb at '+[w,row,returning,i]);
      }
    }
  }
});

test('a loaded wrist stays aligned with the forearm through the turn away from the shelf',async t=>{
  for(const [w,h] of [[390,762],[1540,742]]){
    const frame=await take(t,w,h);
    for(const row of [0,2,4])for(const back of [false,true]){
      for(let i=back?210:250;i<=(back?350:400);i+=5){
        const {hands,stage}=frame(i/1000,row,back);
        const {bend,apparent}=wristAngle(hands.left,stage,w,h);
        assert.ok(bend<23&&apparent<22,'wrist bent '+bend.toFixed(1)+'°, projected '+apparent.toFixed(1)+'° at '+[w,row,back,i]);
      }
    }
  }
});

test('the wrist rolls out of the pinch smoothly even on a quick return',async t=>{
  const frame=await take(t,390,762);
  const shot=shelving(1.27,1);
  // Sample both sides of the thumb coming off the board. A steady
  // turn can be fast, but it should not reverse over a single frame.
  for(const phase of [0,.25,.5,.75]){
    let last,previous;
    for(let i=phase;i<60*shot.seconds;i++){
      const f=shot.at(i/(60*shot.seconds));
      if(f>.23||f<.104)continue;
      const {hands}=frame(f,2,true);
      const orientation=hands.left.wrist.quaternion.clone();
      const step=last&&orientation.clone().multiply(last.invert());
      if(previous){
        const change=step.angleTo(previous)*180/Math.PI;
        assert.ok(change<4,'wrist changed turn by '+change.toFixed(1)+'° per frame at '+f);
      }
      last=orientation;
      previous=step;
    }
  }
});

test('the shirt opening stays square to the forearm as the wrist bends',async t=>{
  const frame=await take(t);
  const v=new Vector3();
  for(const [f,row,back,leaf] of [[.12,2,false],[.26,4,false],[.31,2,false],[.18,4,true],[.874,2,false,.52]]){
    const {hands}=frame(f,row,back,undefined,leaf);
    for(const hand of [hands.left,hands.right]){
      if(!hand.wrist.visible)continue;
      const axis=localSleeveCentre(hand,131).normalize();
      const {position,seam}=hand.cuff.mesh.geometry.attributes;
      let lip=Infinity,low=Infinity,high=-Infinity;
      for(let i=0;i<seam.count;i++)lip=Math.min(lip,seam.getY(i));
      for(let i=0;i<seam.count;i++)if(seam.getY(i)===lip){
        const d=v.fromBufferAttribute(position,i).dot(axis);
        low=Math.min(low,d);
        high=Math.max(high,d);
      }
      assert.ok(high-low<.010,'shirt skewed '+((high-low)*1000).toFixed(1)+' mm at '+f);
    }
  }
});

test('the end of the skinned wrist follows the forearm inside both cuffs',async t=>{
  const frame=await take(t);
  const v=new Vector3();
  for(const [f,leaf] of [[.12,0],[.26,0],[.4,0],[.58,0],[.874,.37],[.874,.78],[1,1]]){
    const {hands}=frame(f,2,false,undefined,leaf);
    for(const hand of [hands.left,hands.right]){
      const {mesh,cuff,wrist}=hand;
      if(!wrist.visible)continue;
      const axis=localSleeveCentre(hand,131).normalize();
      const toCuff=cuff.mesh.matrixWorld.clone().invert().multiply(mesh.matrixWorld);
      const {position}=mesh.geometry.attributes;
      // At the cut end, the skin should turn with the sleeve. A rigid
      // extension of the hand pushes one side up through the shirt.
      let samples=0;
      for(let i=0;i<position.count;i++){
        const depth=-position.getY(i);
        if(depth<.021)continue;
        mesh.applyBoneTransform(i,v.fromBufferAttribute(position,i)).applyMatrix4(toCuff);
        const shift=Math.abs(v.dot(axis)-depth);
        assert.ok(shift<.002,'wrist sheared '+(shift*1000).toFixed(1)+' mm at '+[f,leaf]);
        samples++;
      }
      assert.ok(samples>0);
    }
  }
});

test('the bent sleeve lights as one continuous surface, including its UV seam',async t=>{
  const frame=await take(t);
  const actual=new Vector3(),expected=new Vector3();
  for(const [f,turn] of [[.32,0],[.874,.55]]){
    const {hands}=frame(f,2,false,undefined,turn);
    for(const {cuff,wrist} of [hands.left,hands.right]){
      if(!wrist.visible)continue;
      const geometry=cuff.mesh.geometry;
      const {seam,normal}=geometry.attributes;
      // Weld each duplicated seam vertex before asking Three for
      // the area-weighted reference normal on the deformed triangles.
      const welded=geometry.clone();
      let first;
      const indices=Array.from({length:seam.count},(_,i)=>{
        if(seam.getX(i)===0)first=i;
        return seam.getX(i)===1?first:i;
      });
      welded.setIndex(Array.from(geometry.index.array,i=>indices[i]));
      welded.computeVertexNormals();
      for(let i=0;i<normal.count;i++){
        actual.fromBufferAttribute(normal,i);
        expected.fromBufferAttribute(welded.attributes.normal,indices[i]);
        assert.ok(actual.distanceTo(expected)<1e-5,'sleeve normal at vertex '+i+' on frame '+f);
      }
      welded.dispose();
    }
  }
});

test('the cloth inside the left elbow never folds through itself on the return',async t=>{
  const frame=await take(t);
  for(const row of [0,2,4])for(const fraction of [.02,.04,.08]){
    const {hands}=frame(fraction,row,true);
    const {index,attributes:{position,seam}}=hands.left.cuff.mesh.geometry;
    const points=Array.from({length:position.count},(_,i)=>new Vector3().fromBufferAttribute(position,i));
    const centres=[];
    // The last vertex of each ring repeats the first at the UV seam.
    for(let i=0;i<points.length;){
      const start=i,centre=new Vector3();
      while(i<points.length&&seam.getX(i)<1)centre.add(points[i++]);
      assert.ok(i>start&&i<points.length);
      centre.divideScalar(i-start);
      while(centres.length<=i)centres.push(centre);
      i++;
    }
    const normal=new Vector3(),outward=new Vector3();
    let tested=0;
    for(let i=0;i<index.count;i+=3){
      const j=index.getX(i);
      if(seam.getY(j)<.18||seam.getY(j)>.34)continue;
      const a=points[j],b=points[index.getX(i+1)],c=points[index.getX(i+2)];
      Triangle.getNormal(a,b,c,normal);
      // The sleeve's triangles wind towards the lining.
      assert.ok(normal.dot(outward.subVectors(a,centres[j]))<0,'inverted fold on shelf '+row+' at '+fraction);
      tested++;
    }
    assert.ok(tested>0);
  }
});

test('a book transfer keeps the entire sleeve in place at the handover',async t=>{
  for(const [w,h] of [[390,762],[1280,808]]){
    const frame=await take(t,w,h);
    const sleeve=(row,back)=>{
      const {hands}=frame(HANDOVER,row,back,{lowered:0});
      const {mesh}=hands.left.cuff;
      const pos=mesh.geometry.attributes.position;
      return Array.from({length:pos.count},(_,i)=>new Vector3().fromBufferAttribute(pos,i).applyMatrix4(mesh.matrixWorld));
    };
    for(const row of [0,2,4]){
      const before=sleeve(row,false),after=sleeve(row,true);
      assert.ok(before.every((p,i)=>p.distanceTo(after[i])<1e-6),'sleeve jumped on row '+row+' at '+w+'px');
    }
  }
});

test('on a phone the upper sleeve follows the forearm under the book',async t=>{
  const w=390,h=762;
  const frame=await take(t,w,h);
  const screen=new Vector3(w*.5,h*.5,0);
  for(const row of [0,2,4])for(const back of [false,true]){
    let seen=0;
    for(let i=back?210:250;i<=375;i+=5){
      const {hands:{left},stage}=frame(i/1000,row,back);
      const elbow=sleeveCentre(left,stage,257).multiply(screen);
      if(Math.abs(elbow.y)>h*.5+8||Math.abs(elbow.x)>w*.5)continue;
      const upper=sleeveCentre(left,stage,381).multiply(screen);
      const wrist=left.wrist.getWorldPosition(new Vector3()).project(stage).multiply(screen);
      const turn=elbow.clone().sub(wrist).angleTo(upper.sub(elbow));
      assert.ok(turn<Math.PI/6,'elbow bowed across the picture on row '+row+' at '+i/1000);
      seen++;
    }
    assert.ok(seen>0,'no visible elbow samples on row '+row);
  }
});

test('reaching above eye level keeps the wrist aligned as the thumb comes around the spine',async t=>{
  for(const [w,h] of [[390,762],[1280,808]]){
    const frame=await take(t,w,h);
    for(const back of [false,true])for(let i=back?170:210;i<=380;i+=5){
      const {hands,stage}=frame(i/1000,4,back);
      const {bend,apparent}=wristAngle(hands.left,stage,w,h);
      assert.ok(bend<25&&apparent<31,'wrist folded on the high shelf at '+i/1000+' returning='+back);
    }
  }
});

test('the elbow stays steady as the left fingers transfer from the head to the side of the binding',async t=>{
  for(const [w,h] of [[1198,808],[390,783]]){
    const frame=await take(t,w,h);
    const pixels=new Vector3(w*.5,h*.5,0);
    for(const row of [0,2,4]){
      let last,step;
      for(let n=0;n<60*PICKUP;n++){
        const {fraction}=readingAt(n/(60*PICKUP));
        if(fraction<.155||fraction>.28)continue;
        const {hands,stage}=frame(fraction,row,false);
        const pos=sleeveCentre(hands.left,stage,257).multiply(pixels);
        const delta=last&&pos.clone().sub(last);
        if(step&&Math.abs(pos.x)<w*.5+90&&Math.abs(pos.y)<h*.5+85){
          const message=w+'px, row '+row+', at '+fraction.toFixed(3);
          assert.ok(delta.distanceTo(step)<h*.014,'elbow changed direction abruptly at '+message);
        }
        last=pos;
        step=delta;
      }
    }
  }
});

// Track the same rings of the skinned sleeve at 60 Hz. Include the
// sleeve radius at the edge, where the elbow first comes into view.
function trackLeftSleeve(w,h){
  const pixels=new Vector3(w*.5,h*.5,0);
  const last=[],step=[];
  return ({hands,stage},limit,label)=>{
    for(const [j,mm] of [11,131,257].entries()){
      const p=sleeveCentre(hands.left,stage,mm).multiply(pixels);
      const delta=last[j]&&p.clone().sub(last[j]);
      if(step[j]&&Math.abs(p.x)<w*.5+20&&Math.abs(p.y)<h*.5+25){
        assert.ok(delta.distanceTo(step[j])<h*limit,'sudden turn of the sleeve at '+label+', '+mm+' mm from wrist');
      }
      last[j]=p;
      step[j]=delta;
    }
  };
}

test('the elbow eases into the high reach as the left arm straightens',async t=>{
  for(const [w,h] of [[1198,808],[320,504],[844,320]]){
    const frame=await take(t,w,h);
    const track=trackLeftSleeve(w,h);
    for(let i=0;i<60*PICKUP;i++){
      const {fraction}=readingAt(i/(60*PICKUP));
      if(fraction>.10)break;
      const pose=frame(fraction,4,false);
      if(pose.hands.left.wrist.visible)track(pose,.035,w+'px, top shelf at '+fraction.toFixed(3));
    }
  }
});

test('the left sleeve eases through the change of framing as the spine turns towards the reader',async t=>{
  for(const [w,h] of [[1198,808],[744,951],[390,783]]){
    const frame=await take(t,w,h);
    for(const row of [2,4])for(const back of [false,true]){
      const shot=shelving(1.27,1);
      const frames=60*(back?shot.seconds:PICKUP);
      const track=trackLeftSleeve(w,h);
      for(let i=0;i<=frames;i++){
        const f=back?shot.at(i/frames):readingAt(i/frames).fraction;
        if(f<.37||f>.54)continue;
        const label=w+'px, row '+row+', returning='+back+' at '+f.toFixed(3);
        track(frame(f,row,back,undefined,back?undefined:0),back?.022:.012,label);
      }
    }
  }
});

test('the left arm opens the cover in one smooth sweep without snapping back at the edge',async t=>{
  for(const [w,h] of [[1198,808],[390,783]]){
    const frame=await take(t,w,h);
    const pixels=new Vector3(w*.5,h*.5,0);
    const last=[],step=[];
    for(let n=0;n<60*PICKUP;n++){
      const {fraction,leaf}=readingAt(n/(60*PICKUP));
      if(fraction<.55||leaf>.12)continue;
      const {hands,stage}=frame(fraction,2,false,undefined,leaf);
      for(const [j,mm] of [11,131,257].entries()){
        const pos=sleeveCentre(hands.left,stage,mm).multiply(pixels);
        const delta=last[j]&&pos.clone().sub(last[j]);
        if(delta&&step[j]&&Math.abs(pos.x)<w*.5+100&&Math.abs(pos.y)<h*.5+92){
          const label=w+'px, '+mm+' mm from wrist at '+fraction.toFixed(3);
          assert.ok(delta.length()<h*.043,'sleeve jumped at '+label);
          assert.ok(delta.distanceTo(step[j])<h*.016,'sleeve snapped at '+label);
        }
        last[j]=pos;
        step[j]=delta;
      }
    }
  }
});

test('a quick return still gives the elbow time to follow the closing cover',async t=>{
  for(const [w,h] of [[1198,808],[390,783]]){
    const frame=await take(t,w,h);
    const pixels=new Vector3(w*.5,h*.5,0);
    for(const seconds of [PUT_BACK,1.27]){
      const shot=shelving(seconds,1);
      let last,prior=1;
      for(let i=1;i<=Math.ceil(shot.seconds*60);i++){
        const f=shot.at(Math.min(1,i/(shot.seconds*60)));
        assert.ok(f<prior&&f>=0,'the book went backwards on the way to the shelf');
        prior=f;
        if(f<.56||f>.87)continue;
        const {hands,stage}=frame(f,2,true);
        const elbow=sleeveCentre(hands.left,stage,257).multiply(pixels);
        if(last&&Math.abs(elbow.x)<w*.5+95&&Math.abs(elbow.y)<h*.5+90){
          assert.ok(elbow.distanceTo(last)<h*.053,'elbow rushed through closing at '+f.toFixed(3));
        }
        last=elbow;
      }
    }
  }
});

test('the sleeve follows the fingers across the spread without folding back into the picture',async t=>{
  for(const [w,h] of [[1440,820],[390,784],[320,700],[844,320]]){
    const frame=await take(t,w,h);
    for(let i=0;i<=100;i++){
      const {hands,stage}=frame(.874,2,false,undefined,i/100);
      const label=w+'×'+h+' leaf '+i+'%';
      checkSleeves(stage,hands,label);
      for(const hand of [hands.left,hands.right]){
        const {bend,apparent}=wristAngle(hand,stage,w,h);
        assert.ok(bend<26&&apparent<19,'wrist bent at '+label);
      }
      const ring=mm=>sleeveCentre(hands.right,stage,mm);
      const elbow=ring(257);
      // On a narrow screen the elbow can appear. The upper arm should
      // continue towards the reader, without doubling back towards the text.
      if(Math.abs(elbow.x)<1.12&&Math.abs(elbow.y)<1.14){
        const scale=new Vector3(w,h,0);
        const lower=elbow.clone().sub(ring(131)).multiply(scale);
        const upper=ring(381).sub(elbow).multiply(scale);
        assert.ok(lower.angleTo(upper)<Math.PI/3,'sleeve folded back at '+label);
      }
    }
  }
});

// Measure the native button and its text separately as the browser does.
function ribbonButton(left,top,width,height) {
  const box={left,top,width,height,right:left+width,bottom:top+height};
  return {
    getBoundingClientRect:()=>box,
    textBounds:()=>({...box,left:left+6,top:top+5,right:box.right-6,bottom:box.bottom-5}),
    style:{setProperty(){},removeProperty(){}},classList:{contains:()=>false},
  };
}
function ribbonTabs(width,height,folio) {
  const ownerDocument={createRange(){
    let selected;
    return {selectNodeContents(button){selected=button;},getBoundingClientRect:()=>selected.textBounds()};
  }};
  return indexTabs({width,ownerDocument,getBoundingClientRect:()=>({left:0,top:0,width,height}),
    parentElement:{querySelector:()=>folio}});
}

test('a ribbon stays between the sheets until its tip crosses the paper edge',async t=>{
  const w=390,h=782,frame=await take(t,w,h),layout=readingLayout(w,h);
  const button=ribbonButton(40,640,36,42);
  const folio={hasAttribute:()=>true,querySelectorAll:()=>[button]};
  const tabs=ribbonTabs(w,h,folio);
  t.after(()=>tabs.dispose());
  const {stage,book}=frame(.874,2,false,undefined,.74);
  tabs.place(book,stage,layout,w,h,.797,false);
  const {position}=tabs.mesh.geometry.attributes;
  const sections=tabs.mesh.geometry.drawRange.count/6;
  assert.ok(sections>0);
  const root=book.edge((58-layout.centre)/(.224*layout.unit),0,.7/1.4);
  const edge=(1-root.clone().project(stage).y)*h*.5;
  for(let i=0;i<(sections+1)*2;i++){
    const p=new Vector3().fromBufferAttribute(position,i);
    const y=(1-p.clone().project(stage).y)*h*.5;
    if(y<edge)assert.ok(p.z<=root.z+.0001,'ribbon came up through the page');
  }
});

test('the ribbon follows the page without measuring its label on each moving frame',async t=>{
  for(const [w,h] of [[390,782],[1440,820]]){
    const frame=await take(t,w,h),layout=readingLayout(w,h);
    const button=layout.single?ribbonButton(40,640,66,44):ribbonButton(1200,120,120,44);
    const bounds=t.mock.method(button,'getBoundingClientRect');
    const text=t.mock.method(button,'textBounds');
    const folio={hasAttribute:()=>true,style:{},querySelectorAll:()=>[button]};
    const tabs=ribbonTabs(w,h,folio);
    t.after(()=>tabs.dispose());
    const {stage,book}=frame(.97,2,false,undefined,1);
    const draw=scale=>{
      const projection=new Matrix4().makeScale(scale,scale,1).setPosition(4,7,0);
      tabs.place(book,stage,layout,w,h,.97,false,projection);
      const geometry=tabs.mesh.geometry;
      const last=geometry.drawRange.count/6*2;
      const p=new Vector3().fromBufferAttribute(geometry.attributes.position,last).project(stage);
      return layout.single?(1-p.y)*h/2:(1+p.x)*w/2;
    };
    const ends=[.9,.94,.98].map(draw);
    assert.equal(bounds.mock.callCount(),1,'reading through the folio transform forces layout during the turn');
    assert.equal(text.mock.callCount(),1,'moving frames reuse the text measurement');
    for(const [i,scale] of [.9,.94,.98].entries()){
      const expected=layout.single?layout.y+(684-layout.y)*scale+7:layout.centre+(1320-layout.centre)*scale+4;
      assert.ok(Math.abs(ends[i]-expected)<.01,'the tip lost its label at '+w+'px');
    }
    tabs.invalidate();
    draw(1);
    assert.equal(bounds.mock.callCount(),2,'new labels need a new measurement');
    assert.equal(text.mock.callCount(),2,'new labels need new text measurements');
  }
});

test('the whole ribbon starts under the paper, including the curve at the foot of the fold',async t=>{
  const w=390,h=783,frame=await take(t,w,h),layout=readingLayout(w,h);
  const {stage,book}=frame(1,2,false,undefined,1);
  const rect={left:0,top:0,width:w,height:h};
  const buttons=Array.from({length:8},(_,i)=>{
    const left=38+77*(i%4),top=616+47*Math.floor(i/4);
    return ribbonButton(left,top,74,46);
  });
  const folio={getBoundingClientRect:()=>rect,hasAttribute:()=>false,querySelectorAll:()=>buttons};
  const tabs=ribbonTabs(w,h,folio);
  t.after(()=>tabs.dispose());
  tabs.place(book,stage,layout,w,h,1,false);
  const {position}=tabs.mesh.geometry.attributes;
  const stride=(tabs.mesh.geometry.drawRange.count/6/buttons.length+1)*2;
  // Find the point on the curved recto over each side of the hidden end.
  // Reusing the depth at the centre can cut a square hole beside the fold.
  for(let i=0;i<buttons.length;i++)for(const side of [0,1]){
    const p=new Vector3().fromBufferAttribute(position,i*stride+side);
    const x=p.clone().project(stage).x;
    let low=0,high=1;
    for(let k=0;k<14;k++){
      const u=(low+high)/2;
      if(book.edge(u,0,0).project(stage).x<x)low=u;
      else high=u;
    }
    const sheet=book.edge(high,0,0);
    assert.ok(p.z<sheet.z,'ribbon '+i+' broke through the sheet at side '+side);
    assert.ok(p.clone().project(stage).y>sheet.project(stage).y,'ribbon '+i+' starts outside the paper');
  }
});

test('lower ribbons slide clear of the supporting hand on a spread and in paired rows',async t=>{
  // Native button rectangles from the desktop and the short landscape
  // spread. Both ribbons on the last row pass above the same knuckle.
  for(const [w,h,x,y,step,bw,bh] of [[1540,863,1232,146,56.3,117,44],[568,273,391.5,24.3,46,80,44]]){
    const frame=await take(t,w,h),layout=readingLayout(w,h);
    const buttons=Array.from({length:8},(_,i)=>{
      const deep=layout.paired&&i>=4;
      const left=deep?x+bw+2:x,top=y+step*(deep?i-4:i);
      return ribbonButton(left,top,deep?76:bw,bh);
    });
    const folio={hasAttribute:()=>true,querySelectorAll:()=>buttons};
    const tabs=ribbonTabs(w,h,folio);
    t.after(()=>tabs.dispose());
    const {mesh}=frame(1,2,false,undefined,1).hands.right;
    const {position}=mesh.geometry.attributes,index=mesh.geometry.index;
    const points=Array.from({length:position.count},()=>new Vector3());
    const edges=[];
    for(let i=0;i<index.count;i+=3){
      const a=points[index.getX(i)],b=points[index.getX(i+1)],c=points[index.getX(i+2)];
      edges.push([a,b],[b,c],[c,a]);
    }
    for(const f of [.88,.908,.925,.938,.952,.97,.985,1]){
      const {stage,book}=frame(f,2,false,undefined,1);
      tabs.place(book,stage,layout,w,h,f,false);
      const {attributes,index,drawRange}=tabs.mesh.geometry;
      const at=i=>new Vector3().fromBufferAttribute(attributes.position,index.getX(i));
      const stock=[];
      for(let i=0;i<drawRange.count;i+=3)stock.push([at(i),at(i+1),at(i+2)]);
      if(f===1)assert.equal(book.paint.uniforms.tabCount.value,buttons.length);
      for(let i=0;i<points.length;i++){
        mesh.applyBoneTransform(i,points[i].fromBufferAttribute(position,i)).applyMatrix4(mesh.matrixWorld);
      }
      assertClear(edges,stock,'ribbon through hand at '+w+'px, opening '+f);
    }
  }
});

test('the right hand releases the cover and clears the picture without snapping down',async t=>{
  for(const [w,h] of [[1198,808],[390,783],[844,320]]){
    const frame=await take(t,w,h);
    const pixels=new Vector3(w*.5,h*.5,0);
    const onScreen=p=>Math.abs(p.x)<w*.5&&Math.abs(p.y)<h*.5;
    for(const row of [0,2,4])for(const seconds of [PUT_BACK,1.27]){
      const shot=shelving(seconds,1);
      const pads=[13,15,17,19,21,22];
      const last=[],delta=[];
      let exited=false;
      for(let i=0;i<shot.seconds*60;i++){
        const f=shot.at(i/(shot.seconds*60));
        if(f>.58)continue;
        const {book,hands,stage}=frame(f,row,true);
        const label=w+'px, shelf '+row+', '+seconds+' s at '+f.toFixed(3);
        if(!hands.right.wrist.visible){
          assert.ok(last.length&&!last.some(onScreen),'hand vanished in view at '+label);
          exited=true;
          break;
        }
        // The shadow samples follow the actual finger pads and wrist.
        const points=book.paint.uniforms.fingers.value;
        for(const [j,pad] of pads.entries()){
          const p=points[pad].clone().project(stage).multiply(pixels);
          const step=last[j]&&p.clone().sub(last[j]);
          if(step&&(onScreen(p)||onScreen(last[j]))){
            assert.ok(step.length()<.1*h,'hand crossed '+(100*step.length()/h).toFixed(1)+'% of the picture in one frame at '+label);
            if(delta[j])assert.ok(step.distanceTo(delta[j])<.03*h,'sudden change of direction at '+label);
          }
          last[j]=p;
          delta[j]=step;
        }
      }
      assert.ok(exited);
    }
  }
});

test('the free fingers gather after the thumb clears the fore edge',async t=>{
  const frame=await take(t);
  let held;
  for(let i=57;i>=44;i--){
    const {hands,book}=frame(i/100,2,true);
    const pads=book.paint.uniforms.fingers.value;
    const span=pads[15].distanceTo(pads[21]);
    const {clearance}=grip(hands.right,book);
    assert.ok(clearance>-.0015,'hand cut through the closing book at '+i+'%');
    if(i===57)held=span;
    if(clearance<.0015)assert.ok(span>=held-.002,'grip shifted before release');
    if(i===44)assert.ok(hands.right.wrist.visible&&span<held-.01,'fingers still spread as if pinching the cover');
  }
});

test('the free hand comes around the side of the closed book before taking its weight',async t=>{
  for(const [w,h] of [[1540,742],[390,762],[844,320]]){
    const pose=await take(t,w,h);
    for(const row of [0,2,4]){
      let beside=false;
      for(let i=450;i<=525;i+=2){
        const {book}=pose(i/1000,row,false,undefined,0);
        const pads=book.paint.uniforms.fingers.value;
        const local=book.back.matrixWorld.clone().invert();
        const pad=j=>pads[j].clone().applyMatrix4(local);
        const index=pad(15);
        // By the last palm-width of travel the little finger has
        // cleared the foot and the thumb faces the side of the book.
        if(index.x>END+.06||index.x<END)continue;
        beside=true;
        const at=' at '+i/1000+' on shelf '+row+' ('+w+'px)';
        assert.ok(pad(13).y>-HEIGHT/2+.035,'thumb still aiming at the bottom corner'+at);
        assert.ok(pad(21).y>-HEIGHT/2,'little finger still under the book'+at);
      }
      assert.ok(beside,'the free hand never approached the fore edge');
    }
  }
});

test('the free hand comes up loosely curled and opens the fingers as it takes the fore edge',async t=>{
  const pose=await take(t);
  const span=f=>{
    const {book,hands}=pose(f,2,false,undefined,0);
    assert.ok(hands.right.wrist.visible);
    const pads=book.paint.uniforms.fingers.value;
    const contact=grip(hands.right,book);
    assert.ok(contact.clearance>-.0015,'fingers cut into the book at '+f);
    return pads[15].distanceTo(pads[21]);
  };
  const held=span(.565);
  assert.ok(span(.443)<held-.014,'the pinky and index are spread for the grip before the hand arrives');
  for(let i=45;i<=56;i++)span(i/100);
});

test('the book eases into reading distance without stopping and surging as the fingers land',async t=>{
  for(const [w,h] of [[1540,742],[390,762],[844,320],[760,960]]){
    const frame=await take(t,w,h);
    const pixels=new Vector3(w/2,h/2,0);
    const previous=[],steps=[];
    // Track the spine and the two upper corners at 60 Hz. The binding
    // can look steady even while the far corner jumps on a narrow screen.
    for(let i=Math.floor(60*(PICKUP-.6));i<=Math.ceil(60*PICKUP);i++){
      const {fraction,leaf}=readingAt(Math.min(1,i/(60*PICKUP)));
      const {book,stage}=frame(fraction,2,false,undefined,leaf);
      for(const [j,x] of [-END,0,END].entries()){
        const p=book.group.localToWorld(new Vector3(x,HEIGHT/2,0)).project(stage).multiply(pixels);
        const step=previous[j]&&p.clone().sub(previous[j]);
        if(steps[j]){
          const label=w+'px at '+(i/60).toFixed(3)+'s';
          assert.ok(step.distanceTo(steps[j])<h*.0035,'book lurched at '+label);
          assert.ok(step.length()<h*.024,'book rushed forward at '+label);
        }
        previous[j]=p;
        steps[j]=step;
      }
    }
  }
});

test('the right hand arrives at the cover and returns from the page without snapping',async t=>{
  for(const [w,h] of [[1540,863],[390,783],[744,951],[844,320]]){
    const frame=await take(t,w,h);
    const pixels=new Vector3(w*.5,h*.5,0);
    const visible=p=>Math.abs(p.x)<w*.5+4&&Math.abs(p.y)<h*.5+4;
    const last=[],steps=[];
    let reach=0,recover=0;
    for(let i=0;i<=PICKUP*60;i++){
      const {fraction,leaf}=readingAt(i/(60*PICKUP));
      if(fraction<.29)continue;
      const {book,hands,stage}=frame(fraction,2,false,undefined,leaf);
      if(!hands.right.wrist.visible)continue;
      const pads=book.paint.uniforms.fingers.value;
      for(const j of [13,15,17,19,21,22]){
        const p=pads[j].clone().project(stage).multiply(pixels);
        const delta=last[j]&&p.clone().sub(last[j]);
        if(delta&&(visible(p)||visible(last[j]))){
          const label=' on '+w+'px at '+(i/60).toFixed(3)+'s';
          if(fraction<.561)reach++;
          if(leaf>.7&&leaf<1)recover++;
          assert.ok(delta.length()<h*.07,'hand crossed '+(delta.length()*100/h).toFixed(1)+'% of the picture in one frame'+label);
          if(steps[j])assert.ok(delta.distanceTo(steps[j])<h*.024,'fingers changed direction abruptly'+label);
        }
        last[j]=p;
        steps[j]=delta;
      }
    }
    assert.ok(reach>0&&recover>0,'both the reach and return should be visible');
  }
});

test('the wrist stays inside the shirt as the forearm turns',async t=>{
  const frame=await take(t);
  const ray=new Raycaster(),v=new Vector3(),out=new Vector3();
  for(const f of [.06,.18,.36,.41,.51,.6,.7,.88,1]){
    const {hands}=frame(f,2,true);
    for(const {wrist,cuff,mesh} of [hands.left,hands.right]){
      if(!wrist.visible)continue;
      cuff.mesh.geometry.computeBoundingSphere();
      const {position}=mesh.geometry.attributes;
      for(let i=0;i<position.count;i++){
        if(position.getY(i)>-.021)continue;
        mesh.applyBoneTransform(i,v.fromBufferAttribute(position,i));
        out.set(v.x,0,v.z).transformDirection(mesh.matrixWorld);
        ray.set(v.applyMatrix4(mesh.matrixWorld),out);
        assert.ok(ray.intersectObject(cuff.mesh,false).length,'exposed wrist at '+f);
      }
    }
  }
});

test('the crimson volume flies free of hands and contact shadows in both directions',async t=>{
  const {camera,stage,actors,materials,hands}=await rig(t);
  const book=volume(materials,true);
  actors.add(book.group);
  t.after(()=>book.dispose());
  for(const [width,height] of screens){
    camera.aspect=width/height;
    camera.fov=fieldOfView(camera.aspect);
    const layout=readingLayout(width,height,true);
    let prior,velocity;
    for(let i=0;i<=120;i++){
      const f=1-Math.abs(i/60-1);
      const source=floating(camera,2+i/60*CATALOGUE_TIME);
      present({camera,stage,hands,source,book,catalogue:true,returning:i>60,width,height,layout},f);
      for(const hand of [hands.left,hands.right])assert.equal(hand.wrist.visible,false,'wrist at '+f);
      assert.ok(book.paint.uniforms.fingers.value.every(point=>point.length()>10),'a fingertip casts a shadow at '+f);
      const base=book.group.position.clone().project(stage);
      const label=width+'×'+height+' at '+f;
      if(prior){
        const delta=base.clone().sub(prior);
        assert.ok(delta.length()<.085,'jump at '+label);
        if(velocity)assert.ok(delta.distanceTo(velocity)<.02,'abrupt change of direction at '+label);
        velocity=delta;
      }
      prior=base;
      if(i===60){
        assert.ok(Math.abs(base.x-2*layout.centre/width+1)<.0001);
        assert.ok(Math.abs(base.y+2*layout.y/height-1)<.0001);
      }
    }
  }
});

test('the Catalogue eases out of a single page even on the quick return to the shelves',async t=>{
  const {camera,stage,actors,materials,hands}=await rig(t);
  const book=volume(materials,true);
  actors.add(book.group);
  t.after(()=>book.dispose());
  for(const [width,height] of [[320,478],[390,762],[430,850],[768,950]]){
    camera.aspect=width/height;
    camera.fov=fieldOfView(camera.aspect);
    const layout=readingLayout(width,height,true);
    assert.equal(layout.single,true);
    let prior;
    // Measure the actual frame interval of the fastest return, up to
    // the point where the room starts turning to face the selected shelf.
    for(let i=0;i<=30;i++){
      const source=floating(camera,2+i/60);
      const f=1-i/(60*CATALOGUE_RETURN);
      present({camera,stage,hands,source,book,catalogue:true,width,height,layout},f);
      const base=book.group.position.clone().project(stage);
      if(prior)assert.ok(base.distanceTo(prior)<.085,width+'px phone jumped at frame '+i);
      prior=base;
    }
  }
});

test('the shoulder end of each sleeve stays outside the frame throughout pickup and return',async t=>{
  const {camera,stage,actors,materials,original,hands}=await rig(t);
  const red=volume(materials,true);
  actors.add(red.group);
  t.after(()=>red.dispose());
  for(const [width,height] of screens){
    camera.aspect=width/height;
    camera.fov=fieldOfView(camera.aspect);
    camera.updateProjectionMatrix();
    for(const [catalogue,returning,row] of [[true,false,2],[false,false,4],[false,true,0]]){
      const slot={...slotAt(0),row};
      const book=catalogue?red:original;
      const layout=readingLayout(width,height,catalogue);
      for(let i=0;i<=40;i++){
        const fraction=i/40;
        const view=shelfView(slot,fraction,returning);
        camera.position.set(view.x,view.y,view.z);
        camera.rotation.set(view.pitch,view.yaw,0,'YXZ');
        camera.updateMatrixWorld();
        const source=catalogue?floating(camera,fraction*CATALOGUE_TIME):atShelf(camera,slot);
        present({camera,stage,hands,source,book,catalogue,returning,width,height,layout},fraction);
        checkSleeves(stage,hands,width+'×'+height+' '+(catalogue?'catalogue':'row '+row)+' at '+i+'/40');
      }
    }
  }
});

test('the free wrist reaches the fore edge without leaping a palm length between frames',async t=>{
  const pose=await closet(t);
  const wrist=new Vector3(),previous=new Vector3();
  for(const [w,h] of [[390,762],[1280,808]]) {
    let visible=0;
    for(let frame=0;frame<=14;frame++){
      const {hands,stage}=pose(w,h,frame/24);
      const right=hands.right;
      right.wrist.getWorldPosition(wrist);
      const p=wrist.clone().project(stage);
      if(right.wrist.visible&&Math.abs(p.x)<1&&Math.abs(p.y)<1){
        assert.ok(wrist.distanceTo(previous)<.105,w+'×'+h+' jumped '+wrist.distanceTo(previous).toFixed(3)+' m');
        visible++;
      }
      previous.copy(wrist);
    }
    assert.ok(visible>=5,'the reach should stay visible long enough to follow');
  }
});

test('the original stays supported while the free hand reaches for a copy',async t=>{
  const pose=await closet(t);
  for(const [width,height] of [[1280,808],[390,762]]){
    let last;
    for(let i=30;i<=126;i++){
      const {original,hands,book}=pose(width,height,i/60);
      const left=grip(hands.left,book);
      const both=hands.right.wrist.parent===original;
      const right=both?grip(hands.right,book):null;
      const pinched=hand=>hand && hand.nearest[0]<.003 && Math.min(...hand.nearest.slice(1))<.003;
      const at=width+' px, frame '+i;
      assert.ok(pinched(left)||pinched(right),'neither hand supported the original at '+at);
      for(const side of [left,right])if(side){
        assert.ok(side.clearance>-.001,'the hand passed '+(-side.clearance*1000).toFixed(1)+' mm through the volume at '+at);
      }
      const pt=hands.left.wrist.getWorldPosition(new Vector3());
      if(last)assert.ok(pt.distanceTo(last)<.025,'the wrist jumped at '+at);
      last=pt;
    }
  }
});

test('on a phone the free wrist clears the original without diving the height of the screen',async t=>{
  const pose=await closet(t);
  for(const [width,height] of [[390,762],[320,830]]){
    let last;
    for(let i=60;i<=Math.floor(LIFT_PAIR*60);i++){
      const {original,hands,stage}=pose(width,height,i/60);
      const hand=hands.right;
      if(hand.wrist.parent!==original)break;
      const pt=hand.wrist.getWorldPosition(new Vector3()),screen=pt.clone().project(stage);
      if(Math.max(Math.abs(screen.x),Math.abs(screen.y))<1){
        const {bend}=wristAngle(hand,stage,width,height);
        if(last)assert.ok(pt.distanceTo(last)<.045,'free hand jumped '+(pt.distanceTo(last)*1000).toFixed(0)+' mm at '+i);
        assert.ok(bend<40,'wrist folded back by '+bend.toFixed(0)+' degrees at '+i);
      }
      last=pt;
    }
  }
});

test('the blank copy rises into the picture from completely below it',async t=>{
  const pose=await closet(t);
  let lo=0,hi=LIFT_PAIR;
  for(let i=0;i<18;i++){
    const mid=(lo+hi)/2;
    const {copy,original}=pose(390,762,mid);
    if(copy===original)lo=mid;
    else hi=mid;
  }
  for(const [width,height] of [...screens,[320,830]]){
    const {stage,copy}=pose(width,height,hi);
    const top=onScreen(copy.children,stage).max.y;
    assert.ok(top<=-1,width+'×'+height+' showed '+Math.ceil((top+1)*height/2)+' px before the lift');
  }
});

test('the vent turns with the back of the hand as the palm takes the book',async t=>{
  const frame=await take(t);
  // Measure the vent in the wrist frame. A camera-facing vent can
  // turn all the way from the back of the hand to the palm.
  const dorsal=new Vector3(0,0,1);
  function vent(hand){
    const {position,seam}=hand.cuff.mesh.geometry.attributes;
    const p=new Vector3(),centre=new Vector3(),panel=new Vector3();
    let n=0;
    for(let i=0;i<position.count;i++){
      if(Math.abs(seam.getY(i)-.056)>.001||seam.getX(i)===1)continue;
      centre.add(p.fromBufferAttribute(position,i));
      n++;
      if(Math.abs(seam.getX(i)-.25)<.001)panel.copy(p);
    }
    assert.ok(n&&panel.lengthSq());
    return panel.sub(centre.divideScalar(n)).normalize();
  }
  for(const back of [false,true]){
    for(let i=31;i<=59;i++){
      const {hands}=frame(i/100,2,back);
      for(const hand of [hands.left,hands.right]){
        if(!hand.wrist.visible)continue;
        assert.ok(vent(hand).dot(dorsal)>.5,'vent twisted around to the palm at '+i+'%');
      }
    }
  }
});

test('the wrist rolls gradually out of the grip and back around the page',async t=>{
  const frame=await take(t);
  let last,count=0;
  for(let i=0;i<=Math.ceil(60*PICKUP);i++){
    const {fraction,leaf}=readingAt(Math.min(1,i/(60*PICKUP)));
    if(fraction<.85)continue;
    const {hands}=frame(fraction,2,false,undefined,leaf);
    const q=hands.right.wrist.quaternion;
    if(last){
      const degrees=last.angleTo(q)*180/Math.PI;
      assert.ok(degrees<10,'wrist turned '+degrees.toFixed(1)+' degrees in one frame at leaf '+leaf.toFixed(3));
      count++;
    }
    last=q.clone();
  }
  assert.ok(count>50);
});

test('the little finger curls in behind the index as the free hand approaches and withdraws',async t=>{
  const frame=await take(t);
  for(const back of [false,true]){
    const {hands,book}=frame(.435,2,back,undefined,back?undefined:0);
    const {wrist,digit}=hands.right;
    const pads=book.paint.uniforms.fingers.value;
    const palm=wrist.getWorldPosition(new Vector3());
    const bend=i=>{
      const joint=digit[i*3].getWorldPosition(new Vector3());
      return joint.clone().sub(palm).angleTo(pads[13+2*i].clone().sub(joint));
    };
    assert.ok(bend(4)>bend(1)+.31,'outside fingers fanned out flat');
  }
});

test('the supporting thumb keeps its place until the other hand takes the weight',async t=>{
  const frame=await take(t);
  const heights=(fraction,leaf,back=false)=>{
    const {book}=frame(fraction,2,back,undefined,leaf);
    const pads=book.paint.uniforms.fingers.value;
    return [1,13].map(i=>book.group.worldToLocal(pads[i].clone()).y);
  };
  const [caught]=heights(.874,.72);
  const [held]=heights(.922,.942);
  const [left,right]=heights(1,1);
  assert.ok(Math.abs(held-caught)<.006,'supporting hand slid down before the other fingers closed');
  assert.ok(left<held-.02&&left>right+.016,'hands settled into identical low grips');
  assert.deepEqual(heights(1,undefined,true),[left,right]);
});

test('looking up at the headcap keeps the upper arm clear of the lens',async t=>{
  for(const [w,h] of [[1540,742],[1198,808],[390,762]]){
    const frame=await take(t,w,h);
    for(const f of [.085,.116,.148,.177]){
      const {hands,stage,book}=frame(f,4,false);
      const {cuff}=hands.left;
      const {position,seam}=cuff.mesh.geometry.attributes;
      const p=new Vector3();
      // The shoulder half of the upper arm should never fill the
      // foreground, even on a tall screen with the reader looking up.
      for(let i=0;i<position.count;i++){
        if(seam.getY(i)<.411)continue;
        p.fromBufferAttribute(position,i).applyMatrix4(cuff.mesh.matrixWorld);
        if(p.z>=-stage.near)continue;
        p.project(stage);
        assert.ok(p.y< -1||Math.abs(p.x)>1,'upper arm across frame at '+f+' on '+w+'px');
      }
      for(const y of [-HEIGHT/2,HEIGHT/2]){
        p.set(0,y,0).applyMatrix4(book.group.matrixWorld).project(stage);
        assert.ok(Math.abs(p.y)<.98,'end of the selected spine out of shot');
      }
    }
  }
});

test('the left hand eases up to the shelf and rolls into a push at every return speed',async t=>{
  const frame=await take(t,1540,742);
  const pixels=new Vector3(1540/2,742/2,0);
  for(const row of [0,2,4]){
    let prev,step;
    for(let i=0;i<60*PICKUP;i++){
      const {fraction}=readingAt(i/(60*PICKUP));
      if(fraction>.116)break;
      const {hands,stage}=frame(fraction,row,false);
      const p=hands.left.wrist.getWorldPosition(new Vector3()).project(stage).multiply(pixels);
      if(prev&&p.y>-371){
        const delta=p.clone().sub(prev);
        if(step)assert.ok(step.distanceTo(delta)<7,'arm braked abruptly at '+fraction+' on shelf '+row);
        step=delta;
      }
      prev=p;
    }
    for(const [seconds,from] of [[1.27,1],[PUT_BACK,1],[.87,HANDOVER]]){
      const shot=shelving(seconds,from);
      let last;
      for(let i=0;i<shot.seconds*60;i++){
        const f=shot.at(1-i/(shot.seconds*60));
        if(f>.23)break;
        if(f<.09)continue;
        const {hands}=frame(f,row,true,from===1?undefined:{lowered:0});
        const q=hands.left.wrist.quaternion;
        if(last)assert.ok(last.angleTo(q)<Math.PI/18,'wrist spun around the spine at '+f+' on shelf '+row);
        last=q.clone();
      }
    }
  }
});

test('reading a tree skips offscreen cloth and buttons without losing them on the way back',async t=>{
  const frame=await take(t,390,770);
  const eye=new Frustum(),point=new Vector3(),matrix=new Matrix4();
  const shown=part=>!part.frustumCulled||part.intersectsFrustum(eye);
  for(const returning of [false,true])for(const at of [.116,.29,.44,.61,.874,1]){
    const {stage,hands}=frame(at,2,returning,undefined,at===.874?.46:1);
    eye.setFromProjectionMatrix(stage.projectionMatrix);
    for(const {wrist,cuff} of [hands.left,hands.right]){
      if(!wrist.visible)continue;
      const cloth=cuff.mesh,buttons=cloth.children.find(part=>part.isInstancedMesh);
      for(const part of [cloth,buttons]){
        const visible=shown(part);
        if(at===1)assert.ok(!visible,'drawing the hidden '+(part===cloth?'sleeve':'buttons'));
        if(visible)continue;
        const {position}=part.geometry.attributes;
        for(let i=0;i<(part.count??1);i++){
          if(part===buttons)buttons.getMatrixAt(i,matrix);
          else matrix.identity();
          matrix.premultiply(part.matrixWorld);
          for(let v=0;v<position.count;v++){
            point.fromBufferAttribute(position,v).applyMatrix4(matrix);
            assert.ok(!eye.containsPoint(point),'lost a visible part of the cuff at '+at);
          }
        }
      }
    }
  }
});

test('the raised button panel narrows at each clipped end on both cuffs',async t=>{
  const frame=await take(t);
  const {hands}=frame(.874,2,false,undefined,.47);
  for(const hand of [hands.left,hands.right]){
    const axis=localSleeveCentre(hand,131).normalize();
    const {position,seam}=hand.cuff.mesh.geometry.attributes;
    // Measure the middle of the panel against the cloth 14–15 mm
    // either side, within its full width but outside its clipped ends.
    const relief=mm=>{
      const point=new Vector3();
      let centre=0,edges=0,count=0;
      for(let i=0;i<seam.count;i++){
        if(Math.abs(seam.getY(i)*1000-mm)>.1)continue;
        const across=Math.abs(seam.getX(i)-.25)*251;
        const radius=point.fromBufferAttribute(position,i).projectOnPlane(axis).length();
        if(across<.1)centre=radius;
        if(across>=14&&across<=15){edges+=radius;count++;}
      }
      assert.ok(centre&&count>=2);
      return centre-edges/count;
    };
    const middle=relief(64);
    for(const end of [33,95]){
      assert.ok(relief(end)>middle+.001,'unclipped panel at '+end+' mm');
    }
  }
});

test('the cuff buttons sit on the vent as each forearm rolls over',async t=>{
  const frame=await take(t);
  const transform=new Matrix4(),origin=new Vector3(),axis=new Vector3();
  const ray=new Raycaster();
  for(const [fraction,leaf] of [[.116,0],[.223,0],[.433,0],[.597,0],[.874,.43],[1,1]]){
    const {hands}=frame(fraction,2,false,undefined,leaf);
    for(const {cuff,wrist} of [hands.left,hands.right]){
      if(!wrist.visible)continue;
      const {mesh}=cuff;
      const buttons=mesh.children.find(child=>child.isInstancedMesh);
      assert.equal(buttons?.count,3,'the three raised fastenings should turn with the cuff');
      mesh.geometry.computeBoundingSphere();
      for(let i=0;i<buttons.count;i++){
        buttons.getMatrixAt(i,transform);
        transform.premultiply(buttons.matrixWorld);
        axis.setFromMatrixColumn(transform,1).normalize();
        origin.setFromMatrixPosition(transform).addScaledVector(axis,.01);
        ray.set(origin,axis.negate());
        const [hit]=ray.intersectObject(mesh,false);
        assert.ok(hit&&Math.abs(hit.distance-.01)<.0005,'button separated from its seat at '+fraction);
        assert.ok(hit.face.normal.transformDirection(mesh.matrixWorld).dot(axis)>.88,'button turned into the cloth');
      }
    }
  }
});
