import assert from 'node:assert/strict';
import test from 'node:test';
import {
  SLOTS, COLUMNS, ROWS, WALLS, WELL, CASE, ROOM, LEVEL, SIDE, STAIR_X,
  slotAt, slotKey, slotX, slotY, spinePosition, wallPoint, hexDistance, angleTo,
} from '../components/library/scene/architecture.ts';
import { address, pageText, LETTERS, SYMBOLS, LINE_COUNT, MEASURE, PAGE_COUNT } from '../components/library/scene/libraryText.ts';
import { ARRIVAL, glass, landing, recess, shelf, spiral, step, walk, walkable } from '../components/library/scene/route.ts';
import { destination } from '../components/library/scene/pick.ts';
import { readingLayout } from '../components/library/scene/layout.ts';

test('the first saved spines are visible on both sides of the closed catalogue', () => {
  const early = Array.from({ length: 6 }, (_, i) => slotAt(i));
  const centred = early.map(({ column }) => slotX(column));
  assert.ok(early.every(s => s.wall===1 && s.row===2));
  assert.deepEqual(centred.map(Math.sign),[-1,1,-1,1,-1,1]);
  assert.ok(centred.every(x => Math.abs(x)>.94), 'the centre of the wall is behind the crimson cover');
});

test('the four bookcases have exactly five shelves of thirty-two different addresses', () => {
  assert.deepEqual([WALLS.length, ROWS, COLUMNS, SLOTS], [4,5,32,640]);
  const slots = Array.from({length:SLOTS}, (_, i) => slotAt(i));
  for(const {wall,row,column} of slots) {
    assert.ok(WALLS.includes(wall) && row>=0 && row<ROWS && column>=0 && column<COLUMNS);
    const target=spinePosition({wall,row,column});
    const eye={...wallPoint(wall,slotX(column),slotY(row),CASE-.62),yaw:-SIDE*wall,pitch:0};
    const hit=destination(eye,{x:(target.x-eye.x)/.62,y:0,z:(target.z-eye.z)/.62});
    assert.deepEqual(hit?.slot,{wall,row,column});
  }
  assert.equal(new Set(slots.map(slotKey)).size,640);
  assert.equal(new Set(slots.map(s => address('A',s))).size,640);
});

test('the Catalogue sets off as it closes and reaches all 640 books at walking pace',async()=>{
  const {fromCatalogue}=await import('../components/library/scene/route.ts');
  const {shelfView}=await import('../components/library/scene/reading.ts');
  for(let i=0;i<SLOTS;i++){
    const target=shelfView(slotAt(i));
    const trip=fromCatalogue(target);
    assert.deepEqual(trip.sample(0),ARRIVAL);
    assert.deepEqual(trip.sample(.47/trip.seconds),ARRIVAL,'the open book must hold steady');
    assert.notDeepEqual(trip.sample(.88/trip.seconds),ARRIVAL,'take the first step before the cover settles');
    assert.deepEqual(trip.sample(1),target);
    let prev=ARRIVAL,metres=0;
    const frames=Math.ceil(120*trip.seconds);
    for(let j=1;j<=frames;j++){
      const v=trip.sample(j/frames),speed=frames/trip.seconds;
      const step=Math.hypot(v.x-prev.x,v.z-prev.z);
      metres+=step;
      assert.ok(step*speed<2.02,'speed past the well at '+i+': '+step*speed+' m/s');
      assert.ok(Math.abs(v.y-prev.y)*speed<1.45,'rushed crouch at '+i);
      assert.ok(Math.abs(angleTo(prev.yaw,v.yaw))*speed<3.95,'angular speed on the turn at '+i);
      assert.ok(hexDistance(v.x,v.z)>WELL+.18,'the reader crossed the rail at '+i);
      prev=v;
    }
    // A short reach still takes at most two seconds and a fraction.
    // The far side needs the time to walk the actual arc around the well.
    assert.ok(trip.seconds<=Math.max(2.16,1.25+metres/1.62),'time before pickup for slot '+i+': '+trip.seconds);
    const last=trip.sample(1-.01/trip.seconds);
    assert.ok(Math.hypot(target.x-last.x,target.z-last.z)<.0017,'come to rest at the spine');
  }
});

test('the traveller walks through the mirror turn without a burst of running steps',()=>{
  for(const side of [-1,1]){
    const m=glass(side),r=recess(side,true);
    for(const [from,to] of [[ARRIVAL,m],[m,ARRIVAL],[m,r],[r,m]]){
      const trip=walk(from,to),frames=Math.ceil(trip.seconds*120);
      let last=trip.stride(0).phase,peak=0;
      for(let i=1;i<=frames;i++){
        const {phase}=trip.stride(i/frames);
        peak=Math.max(peak,(phase-last)*frames/(Math.PI*trip.seconds));
        last=phase;
      }
      assert.ok(peak<3.9,'mirror turn reached '+peak.toFixed(2)+' steps per second');
    }
  }
});

test('the chosen spine stays in sight across the well as the reader approaches the opposite case',async()=>{
  const {fromCatalogue}=await import('../components/library/scene/route.ts');
  const {shelfView}=await import('../components/library/scene/reading.ts');
  for(let i=0;i<SLOTS;i++){
    const slot=slotAt(i);
    if(slot.wall!==1)continue;
    const target=spinePosition(slot),trip=fromCatalogue(shelfView(slot));
    for(let j=0;j<=48;j++){
      const eye=trip.sample(.55+.45*j/48);
      const aim=Math.atan2(eye.x-target.x,eye.z-target.z);
      const offset=Math.abs(angleTo(eye.yaw,aim));
      assert.ok(offset<.193,'lost the chosen spine on approach to '+i+' by '+offset+' radians');
    }
  }
});

test('the retreating Catalogue clears the camera even while turning around a near corner',async()=>{
  const {PerspectiveCamera,Vector3}=await import('three');
  const {fieldOfView}=await import('../components/library/scene/architecture.ts');
  const {fromCatalogue,CATALOGUE_RETURN}=await import('../components/library/scene/route.ts');
  const {shelfView,floating,CATALOGUE_LIFT}=await import('../components/library/scene/reading.ts');
  for(const aspect of [.51,1.43,2.38]){
    const eye=new PerspectiveCamera(fieldOfView(aspect),aspect,.01,100);
    const aim=v=>{
      eye.position.set(v.x,v.y,v.z);
      eye.rotation.set(v.pitch,v.yaw,0,'YXZ');
      eye.updateMatrixWorld();
    };
    aim(ARRIVAL);
    const point=new Vector3(.12,0,.012).applyMatrix4(floating(eye)).applyMatrix4(eye.matrixWorld);
    for(let i=0;i<SLOTS;i++){
      const trip=fromCatalogue(shelfView(slotAt(i)));
      aim(trip.sample((1-CATALOGUE_LIFT)*CATALOGUE_RETURN/trip.seconds));
      const centre=point.clone().applyMatrix4(eye.matrixWorldInverse);
      assert.ok(centre.z<-.2,'the closing book grazes the near plane on the way to '+i+' at '+centre.z);
    }
  }
});

test('ordinary and saved books keep the same format from the shelf into the hand',async t=>{
  const {MeshBasicMaterial, Vector3}=await import('three');
  const {shelve}=await import('../components/library/scene/bindings.ts');
  const books=new MeshBasicMaterial();
  const shelf=shelve({books},1);
  t.after(()=>{
    books.dispose();
    for(const wall of shelf.cases)wall.geometry.dispose();
  });
  const slots=Array.from({length:SLOTS},(_,i)=>slotAt(i));
  shelf.fill(slots.slice(0,8));
  for(const [index,s] of slots.entries()){
    const scale=new Vector3().setFromMatrixScale(shelf.at(s));
    assert.ok(scale.distanceTo(new Vector3(1,1,1))<1e-6,'book '+index+' changes size at pickup');
  }
});

test('a bookcase can leave the frame without losing a saved binding or a pulled book',async()=>{
  const {MeshBasicMaterial,Matrix4}=await import('three');
  const {shelve}=await import('../components/library/scene/bindings.ts');
  const {inscription}=await import('../components/library/scene/architecture.ts');
  const shelf=shelve({books:new MeshBasicMaterial()},1);
  const slots=Array.from({length:SLOTS},(_,i)=>slotAt(i));
  const ids=slots.map((_x,i)=>String(i));
  shelf.fill(slots,ids);
  assert.equal(shelf.cases?.length,WALLS.length);
  for(const [i,s] of slots.entries()){
    const wall=shelf.cases[WALLS.indexOf(s.wall)];
    const at=s.row*COLUMNS+s.column;
    const die=()=>wall.geometry.attributes.binding.getW(at);
    assert.equal(die(),128+inscription(ids[i]));
    shelf.reserve([s]);
    assert.equal(die(),-2);
    shelf.reserve([]);
    assert.equal(die(),128+inscription(ids[i]));
    const matrix=new Matrix4();
    wall.getMatrixAt(at,matrix);
    const start=matrix.clone();
    shelf.pull(s,.046);
    wall.getMatrixAt(at,matrix);
    assert.ok(Math.abs(Math.hypot(...[12,14].map(k=>matrix.elements[k]-start.elements[k]))-.046)<1e-5);
    shelf.pull(undefined,0);
    wall.getMatrixAt(at,matrix);
    assert.ok(matrix.equals(start));
  }
});

test('ordinary volumes reproducibly print 410 pages of 40 lines and 80 places in the 25-symbol alphabet', () => {
  assert.deepEqual([PAGE_COUNT, LINE_COUNT, MEASURE, LETTERS.length,new Set(SYMBOLS).size],[410,40,80,22,25]);
  const id=address('A',slotAt(1));
  const pages=new Set();
  for(let page=1;page<=PAGE_COUNT;page++){
    const text=pageText(id,page);
    const lines=text.split('\n');
    assert.equal(lines.length,40);
    assert.ok(lines.every(line=>line.length===80));
    assert.ok([...new Set(lines.join(''))].every(ch=>SYMBOLS.includes(ch)));
    pages.add(text);
  }
  assert.equal(pages.size,410);
  assert.equal(pages.has(pageText(id,151)),true);
  assert.equal(pages.has(pageText(address('B',slotAt(1)),1)),false);
  for(const page of [0,411,3.5,NaN])assert.throws(()=>pageText(id,page),RangeError);
});

test('the two volumes Borges describes have fixed places and keep their contents across page breaks', () => {
  const left = { wall: 1, row: 1, column: 0 };
  const right = { ...left, column: 31 };
  const repetition = address('', left);
  const verse = address('', right);
  const length = MEASURE * LINE_COUNT;
  const sequence = 'mcv'.repeat(Math.ceil(length * PAGE_COUNT / 3));
  for (let page = 1; page <= PAGE_COUNT; page++) {
    const lines = pageText(repetition, page).split('\n');
    assert.equal(lines.length, LINE_COUNT);
    assert.ok(lines.every(line => line.length === MEASURE));
    assert.ok(lines.join('') === sequence.slice((page - 1) * length, page * length), 'MCV on page ' + page);
    const poem = pageText(verse, page).split('\n');
    assert.equal(poem.length, LINE_COUNT);
    assert.ok(poem.every(line => line.length === MEASURE));
    assert.equal(poem.filter(line => line.trim() === 'oh time thy pyramids.').length, page === 409 ? 1 : 0);
  }
  for (const slot of [left, right]) {
    const leaf = pageText(address('', slot), 409);
    assert.notEqual(leaf, pageText(address('', slot, 1), 409));
    assert.notEqual(leaf, pageText(address('gallery-2', slot), 409));
  }
});

test('walks between opposite shelves and both passages clear the railing and end at their exact stops', () => {
  const poses=[ARRIVAL];
  for(const side of [-1,1])poses.push(glass(side),landing(side),recess(side,true),recess(side,false));
  for(const wall of WALLS)for(const x of [-1.3,0,1.3])poses.push(shelf(wall,x));
  for (const a of poses)for(const b of poses){
    const path=walk(a,b);
    assert.deepEqual(path.sample(0),a);
    assert.deepEqual(path.sample(1),b);
    for(let i=0;i<=80;i++){
      const p=path.sample(i/80);
      assert.ok(walkable(p,.11),JSON.stringify({a,b,p}));
      assert.ok(Number.isFinite(p.pitch+p.yaw+p.y));
    }
  }
  const tunnel = step({ ...ARRIVAL,x:-.24,z:2.19,yaw:Math.PI },ROOM-4.38,0);
  assert.ok(Math.abs(tunnel.z-(ROOM-2.19))<.001);
  assert.ok(hexDistance(step(ARRIVAL,20,0).x,step(ARRIVAL,20,0).z)>WELL+.2);
});

test('only the ceiling opening offers a view up the well',()=>{
  const direction={x:-ARRIVAL.x,y:1.49,z:-ARRIVAL.z};
  assert.deepEqual(destination(ARRIVAL,direction),{kind:'well',above:true});
  assert.equal(destination(ARRIVAL,{x:0,y:1,z:0}),undefined);
  assert.deepEqual(destination(ARRIVAL,{...direction,y:-1.53}),{kind:'well'});
});

test('looking down keeps the near handrail in the foreground and the shaft open below',async()=>{
  const {well,atRail}=await import('../components/library/scene/route.ts');
  const {fieldOfView}=await import('../components/library/scene/architecture.ts');
  const {PerspectiveCamera,Vector3}=await import('three');
  for(const aspect of [.46,1.37,1.75,2.5]){
    const camera=new PerspectiveCamera(fieldOfView(aspect),aspect,.013,44);
    for(const from of [ARRIVAL,atRail(shelf(1,1)),atRail(shelf(2)),atRail(shelf(5,-1))]){
      const eye=well(from);
      camera.position.copy(eye);
      camera.rotation.set(eye.pitch,eye.yaw,0,'YXZ');
      camera.updateMatrixWorld();
      const reach=WELL/hexDistance(eye.x,eye.z);
      const rim=new Vector3(eye.x*reach,.536,eye.z*reach).project(camera);
      const shaft=new Vector3(0,-LEVEL*5,0).project(camera);
      assert.ok(rim.y>-.98&&rim.y<-.4,'reader lost sight of the near rail at aspect '+aspect);
      assert.ok(shaft.y>rim.y+.15&&shaft.y<.65,'no view into the shaft');
    }
  }
});

test('leaning in either direction and stepping back clear the floating catalogue',async()=>{
  const {lean,well}=await import('../components/library/scene/route.ts');
  const {floating}=await import('../components/library/scene/reading.ts');
  const {fieldOfView,HEIGHT,CRIMSON_FORMAT}=await import('../components/library/scene/architecture.ts');
  const {Box3,PerspectiveCamera,Vector3}=await import('three');
  const half=HEIGHT*CRIMSON_FORMAT/2;
  const cover=new Box3(new Vector3(-.012,-half,-.042),new Vector3(.244,half,.042));
  for(const aspect of [.46,.95,1.37,1.75,2.5]){
    const camera=new PerspectiveCamera(fieldOfView(aspect),aspect,.013,44);
    camera.position.copy(ARRIVAL);
    camera.rotation.set(0,ARRIVAL.yaw,0,'YXZ');
    camera.updateMatrixWorld();
    for(const above of [false,true])for(const distance of [2.077,1.58]){
      const from={...ARRIVAL,x:distance*Math.sin(ARRIVAL.yaw),z:distance*Math.cos(ARRIVAL.yaw)};
      const pose=well(from,above);
      for(const origin of [from,well(from,!above)]){
        const enter=lean(origin,pose),back=lean(pose,origin);
        const eye=new Vector3();
        for(let i=0;i<=80;i++){
          const t=i/80,p=enter.sample(t),q=back.sample(1-t);
          assert.ok(eye.copy(p).distanceTo(q)<.0001,'the return follows the same path');
          for(const start of [0,1.9,3.6,5.5]){
            const local=floating(camera,start+t*enter.seconds).premultiply(camera.matrixWorld).invert();
            const clearance=cover.distanceToPoint(eye.copy(p).applyMatrix4(local));
            assert.ok(clearance>.1,`eye came within ${Math.round(clearance*100)} cm of the cover at aspect ${aspect}`);
          }
        }
      }
      assert.ok(pose.pitch*(above?1:-1)>1.25,'see beyond the nearest storeys');
    }
  }
});

test('one continuous turn of either stair descends or ascends exactly one floor', () => {
  for(const side of [-1,1])for(const direction of [-1,1]){
    const path=spiral(side,direction);
    const start=path.sample(0),end=path.sample(1);
    assert.equal(start.x,end.x);
    assert.equal(start.z,end.z);
    assert.ok(Math.abs(end.y-start.y-direction*LEVEL)<1e-6);
    assert.ok(Math.abs(Math.cos(end.yaw-start.yaw)-1)<1e-6);
    for(let i=1;i<=300;i++){
      const p=path.sample(i/300),q=path.sample((i-1)/300);
      assert.ok((p.y-q.y)*direction>=0 && Math.hypot(p.x-q.x,p.y-q.y,p.z-q.z)<.087);
    }
  }
});

test('the stair keeps the steps in sight, looks into the shaft and walks out towards the next room',()=>{
  for(const side of [-1,1])for(const direction of [-1,1]){
    const path=spiral(side,direction,'passage');
    const at=path.sample(0);
    assert.ok(path.sample(.18).pitch<-.60,'look at the first treads instead of the wall');
    let previous=at;
    for(let i=1;i<=400;i++){
      const t=i/400;
      const v=path.sample(t);
      if(t>=.43&&t<=.57){
        assert.ok(v.pitch*direction>1.31,'leave time to see successive turns of the spiral');
        assert.ok(Math.hypot(v.x-STAIR_X,v.z-at.z)<.197,'the rail must clear the view into the shaft');
      }
      const yaw=2*Math.sin((v.yaw-previous.yaw)*.5);
      const speed=Math.hypot(yaw*Math.cos(v.pitch),v.pitch-previous.pitch)*400/path.seconds;
      assert.ok(speed<3.8,'a turn on the stair should be as gentle as one in the passage');
      previous=v;
    }
    const end=path.sample(1);
    assert.ok((at.z-end.z)*direction>.25,'step off into the passage');
    assert.ok(Math.cos(end.yaw)*direction>.98,'no turn back towards the stair on leaving');
    assert.ok(Math.abs(end.y-at.y-direction*LEVEL)<1e-6);
  }
});

test('the inner rail leads the eye from the first steps to the opening above, even in portrait',async()=>{
  const {STAIR_INNER}=await import('../components/library/scene/passage.ts');
  const path=spiral(1,1,'passage');
  const rail=Array.from({length:181},(_,i)=>{
    const angle=i*Math.PI/90;
    const r=STAIR_INNER+.018;
    return {x:STAIR_X-r*Math.cos(angle),y:.699+i*LEVEL/180,z:ROOM/2-r*Math.sin(angle)};
  });
  for(let i=17;i<=36;i++){
    const eye=path.sample(i/100);
    const cos=Math.cos(eye.pitch);
    const nearest=rail.some(p=>{
      const x=p.x-eye.x,y=p.y-eye.y,z=p.z-eye.z;
      const forward=y*Math.sin(eye.pitch)-cos*(x*Math.sin(eye.yaw)+z*Math.cos(eye.yaw));
      return forward>Math.cos(.34)*Math.hypot(x,y,z);
    });
    assert.ok(nearest,`lost the rail to a blank wall at ${i}% of the climb`);
  }
});

test('a narrow window presents one readable leaf and a wide window presents the full spread', () => {
  for(const [w,h,single] of [[375,745,true],[440,615,true],[972,718,false],[1440,800,false]]){
    for(const red of [false,true]){
      const page=readingLayout(w,h,red);
      assert.equal(page.single,single);
      assert.ok(page.h*.604+page.centre < w);
      assert.ok(page.y>page.leafHeight/2);
    }
  }
});

test('a view down either passage reaches the next gallery and never a shelf behind its walls', () => {
  for (const side of [-1,1]) {
    const at={...ARRIVAL, x:-.242,z:side*2.1};
    for (const x of [-.068,0,.05]) {
      assert.deepEqual(destination(at,{x,y:0,z:side}),{kind:'passage',side});
    }
    // A shallow diagonal from a stair to the other recess must not
    // cut across the hole left by the steps.
    const a={...landing(side),x:.172,z:side*ROOM/2+.34};
    const b={...landing(side),x:.73,z:side*ROOM/2+.965};
    const route = walk(a,b);
    for (let i=0;i<=100;i++) assert.ok(walkable(route.sample(i/100),.108));
  }
});

test('the walk to either next catalogue curves around both wells and finishes facing the boards',async()=>{
  const {throughGallery}=await import('../components/library/scene/route.ts');
  for(const side of [-1,1]){
    for(const start of [ARRIVAL,glass(side),landing(side),recess(side,true),glass(-side),shelf(1),shelf(4)]){
      const path=throughGallery(start,side);
      assert.deepEqual(path.sample(0),start);
      assert.deepEqual(path.sample(1),{...ARRIVAL,z:ARRIVAL.z+side*ROOM});
      let last=start;
      for(let j=1;j<=280;j++){
        const p=path.sample(j/280);
        assert.ok(walkable(p,.11),'walked through the rail or the stair');
        assert.ok(Math.abs(angleTo(last.yaw,p.yaw))*280/path.seconds<3.8);
        if(start===ARRIVAL&&Math.abs(p.z-side*ROOM)<4.65){
          const cover=Math.atan2(p.x+1.09,p.z-side*ROOM-.642);
          assert.ok(Math.abs(angleTo(p.yaw,cover))<.32,'lost sight of the next catalogue on a phone');
        }
        last=p;
      }
    }
  }
});

test('only the copying closet calls the reader over, the opposite recess remains open',()=>{
  for(const side of [-1,1]){
    const reader={...recess(side,true),x:0};
    assert.deepEqual(destination(reader,{x:-1,y:0,z:0}),{kind:'copy',side});
    assert.equal(destination(reader,{x:1,y:0,z:0}),undefined);
  }
});

test('the visible floor at a threshold survives both the jamb and the near clipping plane',async()=>{
  const {Mesh,BoxGeometry,PerspectiveCamera}=await import('three');
  const {sightLines}=await import('../components/library/scene/sight.ts');
  const {WALL}=await import('../components/library/scene/architecture.ts');
  const camera=new PerspectiveCamera(72,1.4,.013,44);
  const sight=sightLines();
  const floor=new Mesh(new BoxGeometry(.5,.01,.5));
  sight.track(floor);
  for(const side of [-1,1]){
    camera.rotation.set(-.48,side>0?0:Math.PI,0,'YXZ');
    for(let i=-30;i<=30;i++){
      camera.position.set(.57,1.52,side*(WALL-.06+i*.001));
      camera.updateMatrixWorld();
      sight.prepare(camera,false);
      assert.equal(floor.visible,true,'lost the centre behind a near doorway');
    }
  }
});

test('the copying closet has a standing work surface inside the niche and the other recess stays clear',async t=>{
  const {Mesh,MeshBasicMaterial,DoubleSide,Raycaster,Vector3}=await import('three');
  const {passage}=await import('../components/library/scene/passage.ts');
  const {CLOSET_Z,DESK,LEDGE}=await import('../components/library/scene/architecture.ts');
  const hall=new Mesh(passage(true),new MeshBasicMaterial({side:DoubleSide}));
  t.after(()=>{hall.material.dispose();hall.geometry.dispose();});
  const ray=new Raycaster(new Vector3(),new Vector3(0,-1,0),0,1.58);
  for(const depth of [1.31,1.43,1.58])for(const side of [-.27,0,.27]){
    ray.ray.origin.set(-depth,1.58,CLOSET_Z+side);
    const top=ray.intersectObject(hall)[0]?.point.y;
    // The slope runs up to the ledge at the back, where the original stands.
    assert.ok(top>.94 && top<DESK+LEDGE+.01,'no writing surface at '+ray.ray.origin.toArray());
    ray.ray.origin.x=depth;
    assert.ok(ray.intersectObject(hall)[0]?.point.y<.04,'the opposite recess is for standing');
  }
});

test('the underflight follows a smooth helix with a continuous normal and its original light maps',async t=>{
  const {stair,STAIR_INNER}=await import('../components/library/scene/passage.ts');
  const {STAIR_R,STAIR_STEPS,TAU}=await import('../components/library/scene/architecture.ts');
  const {Surface}=await import('../components/library/scene/joinery.ts');
  const {mapSurfaces}=await import('../components/library/scene/irradiance.ts');
  const flight=stair(true);
  t.after(()=>flight.dispose());
  const faces=mapSurfaces([flight]).charts.filter(c=>c.group===0);
  // The existing light texture has one chart per tread, riser, underside
  // and pair of edges, independent of the subdivision of the surface.
  assert.equal(faces.length,5*STAIR_STEPS);
  for(const [w,h] of [[8,45],[24,15],[8,15],[45,13],[45,11]]){
    assert.equal(faces.filter(c=>c.w===w&&c.h===h).length,STAIR_STEPS);
  }
  const {position,normal,pigment,illumination}=flight.attributes;
  const rise=LEVEL/TAU;
  let count=0,inner=0,outer=0;
  for(let i=0;i<position.count;i++){
    if(pigment.getW(i)!==Surface.soffit)continue;
    const x=position.getX(i)-STAIR_X,z=position.getZ(i);
    const r=Math.hypot(x,z);
    const l=Math.hypot(r,rise);
    const alignment=normal.getX(i)*(-z*rise/r)-normal.getY(i)*r+normal.getZ(i)*(x*rise/r);
    assert.ok(alignment/l>.9999,'flat patch across the helix at vertex '+i);
    assert.ok(illumination.getX(i)>0&&illumination.getY(i)>0,'unlit part of a curved board');
    if(Math.abs(r-STAIR_INNER)<.0001)inner++;
    if(Math.abs(r-STAIR_R)<.0001)outer++;
    count++;
  }
  assert.ok(Math.min(inner,outer)>=5*STAIR_STEPS,'a straight chord cuts across the rail');
  assert.ok(count>inner+outer,'sample the twist between both edges of the tread');
});

test('every brass post stands fully on its tread, clear of the nosing and the open shaft',async t=>{
  const {stair,STAIR_INNER}=await import('../components/library/scene/passage.ts');
  const {STAIR_R,STAIR_STEPS,TAU}=await import('../components/library/scene/architecture.ts');
  const {Surface}=await import('../components/library/scene/joinery.ts');
  const flight=stair(true);
  t.after(()=>flight.dispose());
  const {position,pigment}=flight.attributes;
  const feet=new Set();
  let clearance=Infinity;
  for(let i=0;i<position.count-1;i++){
    // The first two vertices of each profile strip run up the post.
    if(pigment.getW(i)!==Surface.brass)continue;
    const y=position.getY(i), level=Math.round(y*STAIR_STEPS/LEVEL);
    if(Math.abs(y-level*LEVEL/STAIR_STEPS)>.00001||position.getY(i+1)-y<.006)continue;
    const x=STAIR_X-position.getX(i),z=-position.getZ(i);
    if(Math.hypot(x+position.getX(i+1)-STAIR_X,z+position.getZ(i+1))>.01)continue;
    const r=Math.hypot(x,z), angle=level*TAU/STAIR_STEPS;
    feet.add(level+'-'+(r>.5?'outer':'inner'));
    const fromEdge=Math.sin(Math.atan2(z,x)-angle)*r;
    clearance=Math.min(clearance,r-STAIR_INNER,STAIR_R-r,fromEdge);
  }
  assert.equal(feet.size,2*STAIR_STEPS-1);
  assert.ok(clearance>.001,'unsupported brass at the step edge, clearance '+clearance);
});

test('upright panelling follows the two walls at the stair without clipping the walking surface',async t=>{
  const {Mesh,MeshBasicMaterial,DoubleSide,Raycaster,Vector3}=await import('three');
  const {passage}=await import('../components/library/scene/passage.ts');
  const {STAIR_R}=await import('../components/library/scene/architecture.ts');
  const hall=new Mesh(passage(true),new MeshBasicMaterial({side:DoubleSide}));
  t.after(()=>{hall.geometry.dispose();hall.material.dispose();});
  for(const direction of [new Vector3(1,0,0),new Vector3(0,0,1)]){
    const ray=new Raycaster(new Vector3(STAIR_X,1.17,0),direction,0,1.1);
    const distances=[];
    for(let i=0;i<=160;i++){
      ray.ray.origin.set(STAIR_X+direction.z*i*.0048,1.17,-direction.x*i*.0048);
      const hit=ray.intersectObject(hall)[0];
      assert.ok(hit&&hit.distance>=STAIR_R,'timber in the spiral path');
      distances.push(hit.distance);
    }
    assert.ok(Math.max(...distances)-Math.min(...distances)>.004,'an unbroken stretch of flat wall');
  }
});

test('the floor joints at the threshold and beside the stair have a continuous backing',async()=>{
  const {Mesh,MeshBasicMaterial,DoubleSide,Raycaster,Vector3}=await import('three');
  const {passage}=await import('../components/library/scene/passage.ts');
  const {WALL,STAIR_R}=await import('../components/library/scene/architecture.ts');
  const hall=new Mesh(passage(true),new MeshBasicMaterial({side:DoubleSide}));
  // Adjacent long faces can round to opposite subpixels in the depth
  // buffer. A seam must never expose a different storey through that gap.
  const under=new Raycaster(new Vector3(),new Vector3(0,-1,0),0,.019);
  for (const side of [-1,1]){
    for(const [x,z] of [[.91,side*(ROOM/2-WALL)],[STAIR_X-STAIR_R-.06,side*1.4]]){
      under.ray.origin.set(x,-.0001,z);
      assert.ok(under.intersectObject(hall).length,'open floor joint at '+x+', '+z);
    }
  }
});

test('a close reflection spends its pixels on the visible pane without moving the bevel or the horizon',async()=>{
  const {Frustum,Matrix4,PerspectiveCamera,Vector3,Vector4}=await import('three');
  const {mirrorCamera}=await import('../components/library/scene/glass.ts');
  const {GLASS_X,MIRROR_Y,MIRROR_W,MIRROR_H}=await import('../components/library/scene/architecture.ts');
  const crop=new Vector4(),reflected=new PerspectiveCamera(),frustum=new Frustum();
  for(const [fov,aspect] of [[68,1.35],[83,.51],[54,2.16]]){
    const camera=new PerspectiveCamera(fov,aspect,.013,44);
    for(const side of [-1,1])for(const angle of [0,-.57,.79,1.34]){
      const viewer=glass(side),hall=side*ROOM/2;
      camera.position.copy(viewer);
      camera.rotation.set(viewer.pitch+.37*angle,viewer.yaw+angle,0,'YXZ');
      camera.updateMatrixWorld();
      frustum.setFromProjectionMatrix(new Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
      crop.set(0,0,1,1);
      mirrorCamera(reflected,viewer,hall,0,{frustum,crop});
      if(!angle)assert.ok(crop.z*crop.w<.58,'most of the tall mirror was outside the frame');
      for(let i=0;i<=30;i++)for(let j=0;j<=50;j++){
        const u=i/30,v=j/50;
        const point=new Vector3(GLASS_X,MIRROR_Y+(v-.5)*MIRROR_H,hall+(u-.5)*MIRROR_W);
        if(!frustum.containsPoint(point))continue;
        const ndc=point.project(reflected);
        assert.ok(Math.max(Math.abs(ndc.x),Math.abs(ndc.y))<=1.00001,'visible glass cropped away');
        assert.ok(Math.abs((ndc.x+1)*.5*crop.z+crop.x-u)<1e-6);
        assert.ok(Math.abs((ndc.y+1)*.5*crop.w+crop.y-v)<1e-6);
        assert.ok(Math.abs(ndc.z+1)<1e-6,'crop never moves the clipping plane');
      }
    }
  }
});

test('the mirror returns rays through the same point on the glass from every eye height and angle', async () => {
  const { PerspectiveCamera, Vector3 } = await import('three');
  const { mirrorCamera } = await import('../components/library/scene/glass.ts');
  const { GLASS_X, MIRROR_Y, MIRROR_W, MIRROR_H } = await import('../components/library/scene/architecture.ts');
  const eye=new PerspectiveCamera();
  for (const side of [-1,1]) for (const viewer of [glass(side),landing(side),recess(side,true)]) {
    const hall=side*ROOM/2;
    mirrorCamera(eye,viewer,hall,0);
    for (const u of [.03,.24,.5,.86,.98]) for (const v of [.04,.56,.91]) {
      const pane=new Vector3(GLASS_X,MIRROR_Y+MIRROR_H*(v-.5),hall+(u-.5)*MIRROR_W);
      const projected=pane.clone().project(eye);
      assert.ok(Math.abs(projected.x-(2*u-1))<1e-6);
      assert.ok(Math.abs(projected.y-(2*v-1))<1e-6);
      assert.ok(Math.abs(projected.z+1)<1e-6,'the glass is the clipping plane');
      const back=pane.clone().add(new Vector3(-.01,0,0)).project(eye);
      assert.ok(back.z< -1, 'a panel behind the glass never covers its reflection');
    }
    const level=new Vector3(viewer.x,viewer.y,viewer.z).project(eye);
    assert.ok(Math.abs(level.y-(viewer.y-MIRROR_Y)*2/MIRROR_H)<1e-6);
  }
});

test('a courier crosses a passage once without entering a shaft, shelf or stair on either side',async()=>{
  const {delivery}=await import('../components/library/scene/route.ts');
  for(const side of [-1,1])for(const w of WALLS)for(const v of WALLS){
    const from=shelf(w,-1.12), to=shelf(v,1.12);
    const route=delivery(from,to,side);
    const next={...to,z:to.z+side*ROOM};
    assert.deepEqual(route.sample(0),from);
    assert.deepEqual(route.sample(1),next);
    let crossings=0;
    for(let j=1;j<=640;j++){
      const a=route.sample((j-1)/640),p=route.sample(j/640);
      if((a.z*side<=ROOM/2)!==(p.z*side<=ROOM/2))crossings++;
      assert.ok(walkable(p,.084),JSON.stringify({w,v,p}));
      assert.ok(Math.hypot(p.x-a.x,p.y-a.y,p.z-a.z)<.043);
      assert.ok(Math.abs(Math.sin((p.yaw-a.yaw)/2))<.025);
    }
    assert.equal(crossings,1);
  }
});

test('leather joins both boards along the full spine throughout opening and closing',async()=>{
  const {DoubleSide,Raycaster,ShaderMaterial,Vector3}=await import('three');
  const {volume,CANT}=await import('../components/library/scene/volume.ts');
  const {BOARDS,HEIGHT,CRIMSON_FORMAT}=await import('../components/library/scene/architecture.ts');
  const material=new ShaderMaterial({side:DoubleSide});
  for(const catalogue of [true,false]){
    const book=volume({reading:material,uniforms:{}},catalogue);
    const height=HEIGHT*(catalogue?CRIMSON_FORMAT:1);
    try{
      for(const f of [0,.2,.55,.78,1,.9,.4,0]){
        book.open(f);
        book.group.updateMatrixWorld(true);
        const a=f*(Math.PI/2-CANT);
        for(const side of [-1,1]){
          const board=side>0?book.front:book.back;
          const base=board.localToWorld(new Vector3(0,0,BOARDS));
          const across=new Vector3(Math.sin(a),0,-Math.cos(a)).multiplyScalar(side);
          const ray=new Raycaster(new Vector3(),across,0,.009);
          // Sight straight into the joint, outside the bevel. A ray must
          // meet leather on this side, not a sheet or the opposite cover.
          for(let i=1;i<87;i++){
            ray.ray.origin.copy(base).addScaledVector(across,-.004);
            ray.ray.origin.x-=.001*Math.cos(a);
            ray.ray.origin.z-=.001*Math.sin(a);
            ray.ray.origin.y=height*(i/87-.5);
            assert.ok(ray.intersectObject(book.group).length,
              `${catalogue?'red':'green'} board ${side} at ${f} has a hole at ${i}/87`);
          }
        }
      }
    }finally{book.dispose();}
  }
  material.dispose();
});

test('the rounded text block shares one continuous cut across both halves of the closed volume',async()=>{
  const {ShaderMaterial}=await import('three');
  const {volume}=await import('../components/library/scene/volume.ts');
  const {Surface}=await import('../components/library/scene/joinery.ts');
  for(const red of [true,false]){
    const book=volume({reading:new ShaderMaterial(),uniforms:{}},red);
    try {
      const {pigment,uv,position}=book.group.children[2].geometry.attributes;
      const middle=book.edge(1,.5,0),outer=book.edge(1,.5,1);
      assert.ok(outer.x-middle.x>.003,'the fore edge should be concave');
      const cut=new Set();
      for(let i=0;i<position.count;i++)if(pigment.getW(i)===Surface.paper){
        if(Math.abs(position.getZ(i))<.00001)assert.equal(uv.getY(i),.5);
        if(Math.abs(uv.getX(i)-.5)<.00001)cut.add(uv.getY(i));
      }
      assert.ok(cut.has(0)&&cut.has(.5)&&cut.has(1));
      book.open(1);
      book.open(0);
      assert.deepEqual(book.edge(1,.5,0),middle);
    }finally{book.dispose();}
  }
});

test('only the released volume falls, around its centre of mass, leaving both wrists behind', async()=>{
  const { Group, Matrix4, PerspectiveCamera, ShaderMaterial, Vector3 } = await import('three');
  const { CAST_TIME, LET_GO, castView }=await import('../components/library/scene/carry.ts');
  const { HANDOVER, present }=await import('../components/library/scene/reading.ts');
  const { volume }=await import('../components/library/scene/volume.ts');
  const { DEPTH }=await import('../components/library/scene/architecture.ts');
  const camera=new PerspectiveCamera(68,1.4,.01,44),stage=camera.clone();
  const {well}=await import('../components/library/scene/route.ts');
  const eye=well({...ARRIVAL,x:0,z:2});
  camera.position.copy(eye);
  const book=volume({reading:new ShaderMaterial(),uniforms:{}},false);
  const layer=new Group();
  layer.add(book.group);
  const arm=()=>({wrist:new Group(),articulate(){},reach(){}});
  const hands={left:arm(),right:arm(),contact(){}};
  const input={camera,stage,source:new Matrix4(),book,hands,layout:readingLayout(980,700),
    width:980,height:700,catalogue:false,returning:true};
  const frame=cast=>{
    camera.rotation.x=castView(eye,cast).pitch;
    camera.updateMatrixWorld();
    present({...input,carry:{lowered:1,cast}},HANDOVER);
    return new Vector3(DEPTH/2,0,0).applyMatrix4(book.group.matrixWorld).applyMatrix4(camera.matrixWorld);
  };
  const release=frame(LET_GO);
  // A throw must start in the moving hand. At the instant of release
  // neither the trajectory nor the turn of the book can jump in speed.
  const edge=()=>new Vector3(DEPTH,.17,0).applyMatrix4(book.group.matrixWorld).applyMatrix4(camera.matrixWorld);
  const corner=edge();
  const dt=.0001;
  const before=frame(LET_GO-dt),rimBefore=edge();
  const after=frame(LET_GO+dt),rimAfter=edge();
  const jump=(a,b,c)=>b.clone().sub(a).sub(c.clone().sub(b)).length()/dt;
  assert.ok(jump(before,release,after)<.01,'a stationary book took off by itself');
  assert.ok(jump(rimBefore,corner,rimAfter)<.01,'the cover started turning after the hand let go');
  for(let j=1;j<=90;j++){
    const t=(CAST_TIME-LET_GO)*j/90;
    const p=frame(LET_GO+t);
    assert.notEqual(hands.right.wrist.parent,book.group);
    assert.equal(hands.right.wrist.visible,false,'free arm cannot be pulled into the shaft');
    assert.notEqual(hands.left.wrist.parent,book.group,'the supporting wrist lets go of the spine');
    assert.ok(Math.abs(p.y-release.y+.62*t+4.905*t*t)<1e-5,'gravity acts on the centre of the block');
    assert.ok(Math.hypot(p.x,p.z)<WELL-.2);
  }
  book.dispose();
});

test('entering the mirror hall faces the doorway first and walks the final step towards the glass', () => {
  for(const side of [-1,1]){
    const route=walk(ARRIVAL,glass(side));
    let sideways=0;
    for(let i=1;i<=240;i++) {
      const a=route.sample((i-1)/240), b=route.sample(i/240);
      const dx=b.x-a.x,dz=b.z-a.z;
      if(side*b.z>2.84 && side*b.z<3.54){
        assert.ok(-side*Math.cos(b.yaw)>.91, 'look through the passage before turning to the glass');
      }
      if(Math.abs(b.z-side*ROOM/2)<.44){
        const forward=-Math.sin(b.yaw)*dx-Math.cos(b.yaw)*dz;
        if(forward<.7*Math.hypot(dx,dz))sideways+=Math.hypot(dx,dz);
      }
    }
    assert.ok(sideways<.08, 'no sideways slide in front of the mirror');
    const p=route.sample(.96);
    assert.ok(p.x>glass(side).x && Math.abs(p.z-glass(side).z)<.004);
  }
});

test('the turn between the mirror and the copying closet leads with the gaze, then the feet',()=>{
  for(const side of [-1,1]){
    const mirror=glass(side),closet=recess(side,true);
    for(const [from,to] of [[mirror,closet],[closet,mirror]]){
      const route=walk(from,to);
      const exit=route.sample(.22),mid=route.sample(.5),end=route.sample(.965);
      assert.ok(exit.x>from.x+.03,'step away from the wall to turn');
      const direction=Math.sign(to.z-from.z);
      assert.ok(-Math.cos(mid.yaw)*direction>.76,'look along the passage');
      assert.ok(Math.abs(end.z-to.z)<.008 && end.x>to.x,'walk into the opening');
      for(let i=1;i<=120;i++){
        const a=route.sample((i-1)/120), b=route.sample(i/120);
        assert.ok(Math.abs(Math.sin((b.yaw-a.yaw)/2))*240/route.seconds<3.8,'avoid a whip pan');
      }
    }
  }
});

test('a walk begun near a doorway has a continuous sight line in both directions',()=>{
  for(const side of [-1,1]){
    const door={...ARRIVAL,x:-.2,z:side*2.27};
    for(const stop of [glass(side),recess(side,true),recess(side,false),landing(side)]){
      for(const [a,b] of [[door,stop],[stop,door]]){
        const route=walk(a,b);
        let previous=a;
        for(let i=1;i<=180;i++){
          const p=route.sample(i/180);
          assert.ok(Math.abs(Math.sin((p.yaw-previous.yaw)/2))*360/route.seconds<3.8);
          previous=p;
        }
      }
    }
  }
});

test('the turning body follows the head and its stride eases to rest at every stop',()=>{
  for(const side of [-1,1]){
    const m=glass(side),r=recess(side,true);
    for(const [a,b] of [[ARRIVAL,m],[r,m],[m,r],[m,landing(side)],[m,ARRIVAL]]){
      const route=walk(a,b);
      let last=route.stride(0);
      assert.equal(last.weight,0);
      for(let i=1;i<=300;i++){
        const progress=i/300;
        const gait=route.stride(progress),camera=route.sample(progress);
        assert.ok(gait.phase>=last.phase);
        assert.ok(Math.abs(Math.sin((gait.heading-last.heading)/2))*600/route.seconds<5.4);
        assert.ok(Math.cos(gait.heading-camera.yaw)>.79);
        last=gait;
      }
      assert.equal(last.weight,0);
      assert.ok(Math.cos(last.heading-b.yaw)>.999);
    }
  }
});

test('the tall hall faces never share a patch of wall with a second finish',async()=>{
  const {passage}=await import('../components/library/scene/passage.ts');
  const hall=passage(true);
  try {
    const {position,pigment}=hall.attributes;
    const walls=[];
    for(let i=0;i<position.count;i+=4){
      const extents=[0,1,2].map(k=>{
        const v=Array.from({length:4},(_,j)=>position.getComponent(i+j,k));
        return [Math.min(...v),Math.max(...v)];
      });
      const [x,y,z]=extents;
      if(y[1]-y[0]<.4)continue;
      const axis=x[0]===x[1]?0:z[0]===z[1]?2:null;
      if(axis===null)continue;
      const finish=pigment.array.slice(4*i,4*i+4).join();
      for(const other of walls){
        if(other.axis!==axis||other.finish===finish)continue;
        if(Math.abs(extents[axis][0]-other.extents[axis][0])>.00001)continue;
        const overlaps=k=>Math.min(other.extents[k][1],extents[k][1])-Math.max(other.extents[k][0],extents[k][0]);
        assert.ok(overlaps(1)<.00001||overlaps(2-axis)<.00001,
          'competing wall faces at '+JSON.stringify(extents));
      }
      walls.push({axis,extents,finish});
    }
    assert.ok(walls.length>0);
  } finally {hall.dispose();}
});

test('no two ordinary spines in a gallery carry the same lettering, and neighbours share none of it', async () => {
  const {WALLS,ROWS,COLUMNS,ORDINARY_DIES,spineDies}=await import('../components/library/scene/architecture.ts');
  const deal=spineDies(),shelves=new Map();
  for(const wall of WALLS)for(let row=0;row<ROWS;row++)for(let column=0;column<COLUMNS;column++){
    shelves.set([wall,row,column].join(),deal({wall,row,column}));
  }
  const dies=[...shelves.values()];
  assert.equal(new Set(dies).size,dies.length);
  // From 127.5 the shader reads a die as one of the reader's own books.
  assert.ok(Math.max(...dies)<127.5);
  assert.equal(dies.filter(die=>die>=ORDINARY_DIES).length,3,'each named volume stands on one shelf');
  for(const [key,die] of shelves){
    const [wall,row,column]=key.split(',').map(Number);
    for(const [down,along] of [[0,1],[0,2],[0,3],[1,-1],[1,0],[1,1]]){
      const other=shelves.get([wall,row+down,column+along].join());
      if(other===undefined)continue;
      assert.notEqual(Math.floor(other),Math.floor(die));
      assert.notEqual(other%1,die%1);
    }
  }
});

test('the polished floor shows a point as far below the boards as it stands above them, and nothing under them', async () => {
  const { PerspectiveCamera, Vector3 } = await import('three');
  const { floorCamera } = await import('../components/library/scene/polish.ts');
  const eye = new PerspectiveCamera(70, 1.5, .013, 44), below = new PerspectiveCamera();
  for (const [floor, yaw, pitch] of [[0, .4, -.3], [2.61, -1.9, .1], [-2.61, 3, -.7]]) {
    eye.position.set(.6, floor + 1.53, 1.8);
    eye.rotation.set(pitch, yaw, 0, 'YXZ');
    eye.updateMatrixWorld();
    floorCamera(eye, below, floor);
    const ahead = new Vector3(-Math.sin(yaw), 0, -Math.cos(yaw));
    for (const height of [.02, .5, 1.88]) {
      const point = eye.position.clone().addScaledVector(ahead, 2.4).setY(floor + height);
      const seen = point.clone().project(below);
      const mirrored = point.clone().setY(floor - height).project(eye);
      assert.ok(Math.abs(seen.x - mirrored.x) < 1e-6 && Math.abs(seen.y + mirrored.y) < 1e-6, 'the picture is out of register');
      assert.ok(seen.z > -1, 'a point above the boards was cut away');
      assert.ok(point.setY(floor - height).project(below).z < -1, 'a point under the boards showed through');
    }
  }
});
