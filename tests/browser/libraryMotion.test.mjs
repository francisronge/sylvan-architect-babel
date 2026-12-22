import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from 'playwright';
import { library, launchArgs, bundle, sentence, server, paperPose, changedInputs, reflected, medianColour, paperClock, bookWithThetaGrid } from '../helpers/libraryBrowser.mjs';

test('the first reach uses linked materials and moves the page without restyling its tree', {timeout:45_000},async t=>{
  const {page,click,button}=await library(t);
  const {fromCatalogue}=await import('../../components/library/scene/route.ts');
  const {PICKUP,shelfView}=await import('../../components/library/scene/reading.ts');
  const {slotAt}=await import('../../components/library/scene/architecture.ts');
  const arrival=1000*fromCatalogue(shelfView(slotAt(0))).seconds;
  await click('Open catalogue');
  const paint=await paperClock(page);
  await page.locator('.lib-world').evaluate(canvas=>{
    const gl=canvas.getContext('webgl2');
    window.firstReach=[];
    for(const name of ['linkProgram','getProgramInfoLog','bufferData']){
      const call=gl[name];
      gl[name]=function(...args){
        if(name!=='bufferData'||args[1]?.byteLength>100_000)window.firstReach.push(name);
        return call.apply(this,args);
      };
    }
  });
  await button('Read '+sentence).dispatchEvent('click',{detail:1});
  for(const ms of [0,480,900,1060])await paint(ms);
  const pageInk=page.locator('.lib-impression [data-source-node-id]').first();
  for(let i=0;i<75&&!await pageInk.count();i++)await paint(1100+i*10);
  assert.equal(await pageInk.count(),1);
  // Compare the last frame on the shelf with the start of the reach.
  // The hand hasn't entered yet. The same green leather fills this patch.
  async function spineLight(ms){
    await page.evaluate(()=>requestAnimationFrame(()=>{
      const canvas=document.querySelector('.lib-world'),gl=canvas.getContext('webgl2');
      const pixels=new Uint8Array(20*60*4);
      gl.readPixels(Math.floor(canvas.width*.476)-10,Math.floor(canvas.height*.4)-30,
        20,60,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
      let green=0,red=0;
      for(let i=0;i<pixels.length;i+=4){red+=pixels[i];green+=pixels[i+1];}
      window.spineLight={green:green/1200,red:red/1200};
    }));
    await paint(arrival+ms);
    return page.evaluate(()=>window.spineLight);
  }
  const shelf=await spineLight(-1),reach=await spineLight(1);
  assert.ok(shelf.green>shelf.red+10,'the sample must cover the green binding');
  assert.ok(Math.abs(shelf.green-reach.green)<1,'spine brightness changed from '+shelf.green+' to '+reach.green);
  for(const ms of [80,345,780,1150,1950])await paint(arrival+ms);
  // The turn already carries the printed ink. Projecting the invisible
  // controls as well asks WebKit to composite a second copy of the tree.
  const covered=await page.locator('.lib-folio').evaluate(folio=>({
    ink:getComputedStyle(folio.querySelector('.lib-spread')).opacity,
    tabs:getComputedStyle(folio.querySelector('.lib-ribbons')).opacity,
    still:new DOMMatrix(getComputedStyle(folio).transform).isIdentity,
  }));
  assert.deepEqual(covered,{ink:'0',tabs:'0',still:true});
  for(const ms of [2600,3500])await paint(arrival+ms);
  async function sample(beforeEnd){
    await paint(arrival+1000*PICKUP-beforeEnd);
    return pageInk.evaluate(paperPose);
  }
  const early=await sample(178),late=await sample(48);
  assert.notEqual(early.transform,late.transform,'the binding should still be approaching the eye');
  assert.deepEqual(await page.evaluate(()=>window.firstReach),[],
    'do not link, query new programs or upload large meshes during the first trip');
  assert.deepEqual(changedInputs(early,late),[]);
  await paint(arrival+1000*PICKUP+10);
  assert.equal(await page.locator('.lib-folio').evaluate(f=>getComputedStyle(f).transform),'none');
  assert.equal(await page.locator('.lib-spread').evaluate(f=>getComputedStyle(f).opacity),'1');
});

test('ink and ribbon labels stay visible in the very frame a book settles or starts to close', {timeout:45_000},async t=>{
  const {page,button}=await library(t);
  const {fromCatalogue}=await import('../../components/library/scene/route.ts');
  const {CATALOGUE_TIME,PICKUP,shelfView}=await import('../../components/library/scene/reading.ts');
  const {slotAt}=await import('../../components/library/scene/architecture.ts');
  const paint=await paperClock(page);
  // React can enable the controls *after* the canvas has presented its
  // final frame. Inspect that same frame, before a second rAF can hide a gap.
  await page.evaluate(()=>{
    window.pageVisibilities=()=>['.lib-spread','.lib-ribbons'].map(s=>Number(getComputedStyle(document.querySelector(s)).opacity));
  });
  async function settle(end){
    await paint(end-6);
    await page.evaluate(()=>requestAnimationFrame(()=>{window.lastPage=window.pageVisibilities();}));
    await paint(end+4);
    await page.locator('.lib[data-mode=reading]').waitFor();
    return page.evaluate(()=>window.lastPage);
  }
  async function leave(label){
    await button(label).dispatchEvent('click',{detail:1});
    await page.locator('.lib-folio[inert]').waitFor();
    return page.evaluate(()=>window.pageVisibilities());
  }
  await button('Open catalogue').dispatchEvent('click');
  for(const ms of [0,370,800,1310,1600])await paint(ms);
  const catalogue=await settle(CATALOGUE_TIME*1000);
  const departure=await leave('Read '+sentence);
  const arrival=2000+1000*fromCatalogue(shelfView(slotAt(0))).seconds;
  for(const ms of [2000,2430,2930,3110,3610,4820])await paint(ms);
  for(let i=0;i<70&&!await page.locator('.lib-impression svg').count();i++)await paint(4900+i*10);
  assert.equal(await page.locator('.lib-impression svg').count(),1);
  for(const ms of [80,135,275,1150,2670,3340,3950])await paint(arrival+ms);
  // The long ribbons are out for the last tenth of a second. Their
  // names must travel with them, before React enables any actions.
  await paint(arrival+1000*PICKUP-100);
  const faint=await page.locator('.lib-ribbons button').evaluateAll(tabs=>tabs.filter(button=>
    Number(getComputedStyle(button).opacity)<.9).map(button=>button.textContent));
  assert.deepEqual(faint,[],'unlabelled bookmarks at the end of the page turn');
  const tree=await settle(arrival+1000*PICKUP);
  const closing=await leave('Put back');
  assert.deepEqual({catalogue,departure,tree,closing},{catalogue:[1,1],departure:[1,1],tree:[1,1],closing:[1,1]});
  // The edge of the page must never take just the first letters
  // of a word as a ribbon slips back between the leaves.
  const start=arrival+1000*PICKUP+100;
  for(const ms of [0,66,100,148,192,247,270]){
    await paint(start+ms);
    const cut=await page.evaluate(()=>{
      const page=document.querySelector('.lib-spread').getBoundingClientRect();
      const names=[];
      for(const button of document.querySelectorAll('.lib-ribbons button')){
        if(Number(getComputedStyle(button).opacity)<.1)continue;
        const range=document.createRange();
        range.selectNodeContents(button);
        const text=range.getBoundingClientRect();
        if(text.left<page.right-1&&text.right>page.right)names.push(button.textContent);
      }
      return names;
    });
    assert.deepEqual(cut,[],'the fore edge cuts into the ribbon text at '+ms+' ms');
  }
});

test('after the first page turn a neighbouring saved book opens straight to its tree within two seconds', {timeout:45_000},async t=>{
  const {page,click,button}=await library(t,3,{width:830,height:602});
  const {PerspectiveCamera,Vector3}=await import('three');
  const {fromCatalogue}=await import('../../components/library/scene/route.ts');
  const {shelfView,PICKUP}=await import('../../components/library/scene/reading.ts');
  const {slotAt,fieldOfView,spinePosition}=await import('../../components/library/scene/architecture.ts');
  const view=shelfView(slotAt(0));
  const arrival=1000*fromCatalogue(view).seconds;
  await click('Open catalogue');
  const paint=await paperClock(page);
  await button('Read '+sentence).dispatchEvent('click',{detail:1});
  const mode=()=>page.locator('.lib').getAttribute('data-mode');
  const printed=page.locator('.lib-impression svg');
  for(const ms of [0,850,1650,arrival,arrival+2000])await paint(ms);
  assert.equal(await mode(),'moving','the first reader should see the full page turn');
  const putBack=arrival+PICKUP*1000+100;
  await paint(putBack);
  assert.equal(await mode(),'reading');
  await button('Put back').dispatchEvent('click',{detail:1});
  const start=putBack+3100;
  await paint(putBack+20);
  await paint(start-100);
  assert.equal(await mode(),'gallery');
  const canvas=page.locator('canvas.lib-world');
  const box=await canvas.boundingBox();
  const eye=new PerspectiveCamera(fieldOfView(box.width/box.height),box.width/box.height);
  eye.position.copy(view);
  eye.rotation.set(view.pitch,view.yaw,0,'YXZ');
  eye.updateMatrixWorld();
  const {x,y}=new Vector3().copy(spinePosition(slotAt(2))).project(eye);
  await page.mouse.click(box.x+(1+x)*box.width/2,box.y+(1-y)*box.height/2);
  for(const elapsed of [0,180,420,680,990])await paint(start+elapsed);
  assert.equal(await mode(),'moving','the hand should still take the new book off the shelf');
  for(let i=0;i<70&&!await printed.count();i++)await paint(start+1000+10*i);
  await paint(start+2000);
  assert.equal(await mode(),'reading','a familiar shelf should open directly to the tree');
  assert.equal(await button('Edit title').innerText(),'Question 2');
  assert.ok(await printed.isVisible(),'the second book must already have its own ink');
});

test('the chosen tree goes to the moving page before the fingers pull the spine', {timeout:45_000},async t=>{
  const {page,click,button}=await library(t,1,{width:390,height:844});
  const {fromCatalogue}=await import('../../components/library/scene/route.ts');
  const {shelfView}=await import('../../components/library/scene/reading.ts');
  const {slotAt}=await import('../../components/library/scene/architecture.ts');
  const arrival=1000*fromCatalogue(shelfView(slotAt(0))).seconds;
  await click('Open catalogue');
  const paint=await paperClock(page);
  await page.evaluate(()=>{
    window.impressions=[];
    window.pressFrames=[];
    window.treeDecodes=[];
    function sample(){
      const svg=document.querySelector('.lib-press svg[data-babel-tree]');
      if(svg?.querySelector('.branch'))window.pressFrames.push({
        relations:!!svg.querySelector('.vr-overlay-layer'),
        fitted:!!svg.querySelector(':scope > g[transform]'),
        ready:svg.hasAttribute('data-babel-rendered-step'),
      });
      if(!window.impressions.length)requestAnimationFrame(sample);
    }
    requestAnimationFrame(sample);
    const serialize=XMLSerializer.prototype.serializeToString;
    let printing=false;
    XMLSerializer.prototype.serializeToString=function(node){
      if(node.querySelector?.('path[data-source-node-id]')){
        window.impressions.push(node.querySelectorAll('path[data-source-node-id]').length);
        printing=true;
        requestAnimationFrame(()=>{printing=false;});
      }
      return serialize.call(this,node);
    };
    const decode=HTMLImageElement.prototype.decode;
    HTMLImageElement.prototype.decode=function(){
      if(this.src.includes('data-source-node-id'))window.treeDecodes.push(printing?'same frame':'later');
      return decode.call(this);
    };
  });
  await button('Read '+sentence).dispatchEvent('click',{detail:1});
  for(const ms of [0,300,600,900,1000])await paint(ms);
  // Let the worker finish, even on a slow runner. Hold the walk just
  // short of the shelf until the actual SVG is ready for the paper.
  const ready=page.locator('.lib-impression svg');
  for(let i=0;i<75&&!await ready.count();i++)await paint(1000+i*10);
  assert.equal(await ready.count(),1);
  for(const ms of [arrival,arrival+40,arrival+90,arrival+150])await paint(ms);
  assert.deepEqual(await page.evaluate(()=>window.impressions),[16],'typesetting ran into the grip');
  assert.deepEqual(await page.evaluate(()=>window.treeDecodes),['later'],'packing and decoding a dense tree blocked the same frame');
  const frames=await page.evaluate(()=>window.pressFrames);
  assert.ok(frames.some(f=>!f.relations),'the press blocked the walk to paint branches and relations in one frame');
  assert.ok(frames.some(f=>f.relations&&!f.fitted),'the press blocked the walk to draw and refit relations in one frame');
  assert.ok(frames.every(f=>!f.ready||f.relations&&f.fitted),'a partial tree reached the moving leaf');
  for(const ms of [arrival+900,arrival+1500,arrival+2900])await paint(ms);
  assert.deepEqual(await page.evaluate(()=>window.impressions),[16],'the hand had to wait for a second impression');
});

test('turning a book at the end of the shelf does not fetch the traveller behind the woodwork', {timeout:45_000},async t=>{
  const {page,click,button}=await library(t,36);
  const {fromCatalogue}=await import('../../components/library/scene/route.ts');
  const {slotAt}=await import('../../components/library/scene/architecture.ts');
  const {shelfView,PICKUP}=await import('../../components/library/scene/reading.ts');
  const requests=[];
  page.on('request',request=>{
    if(request.url().includes('/library/librarian.glb.gz'))requests.push(request.url());
  });
  await click('Open catalogue');
  // Search and keyboard activation deliberately skip the walk. Turn
  // to the last spread and use a pointer so the whole turn is exercised.
  const pages=page.getByRole('slider',{name:'Catalogue page'});
  await pages.press('End');
  await button('Read Question 35').waitFor();
  const paint=await paperClock(page);
  await button('Read Question 35').dispatchEvent('click',{detail:1});
  const walkTime=fromCatalogue(shelfView(slotAt(35))).seconds;
  await paint(0);
  // From this grip the frustum grazes the recess through a solid wall.
  for(const fraction of [.2,.32,.4,.46,.6,.8]){
    await paint(1000*(walkTime+fraction*PICKUP));
    assert.equal(await page.locator('.lib').getAttribute('data-mode'),'moving');
  }
  await paint(1000*(walkTime+1.01*PICKUP));
  await page.locator('.lib[data-mode=reading]').waitFor();
  assert.deepEqual(requests,[]);
});

test('the solid lip of the high shelf hides the foot of the book until it clears the wood', {timeout:45_000},async t=>{
  const browser=await chromium.launch({headless:true,args:launchArgs});
  t.after(()=>browser.close());
  const page=await browser.newPage();
  await page.goto(server.url);
  const {empty,held,oblique,error}=await page.evaluate(async()=>{
    const {makeWorld,setView}=await import('/components/library/scene/world.ts');
    const {slotAt,HEIGHT,DEPTH,CASE,SIDE,slotY,slotX,wallPoint}=await import('/components/library/scene/architecture.ts');
    const {volume}=await import('/components/library/scene/volume.ts');
    const {atShelf,shelfView}=await import('/components/library/scene/reading.ts');
    const world=await makeWorld(document.createElement('canvas'));
    const {camera,stage,actors,materials,renderer,volumes}=world;
    const book=volume(materials,false);
    const slot={...slotAt(0),row:4};
    const width=408,height=684;
    world.resize(width,height,1);
    setView(camera,shelfView(slot));
    stage.fov=camera.fov;
    stage.aspect=camera.aspect;
    stage.updateProjectionMatrix();
    volumes.fill([slot]);
    volumes.reserve([slot]);
    let source=atShelf(camera,slot,volumes.at(slot));
    const gl=renderer.getContext();
    const sample=(x,y,z=0)=>{
      const p=book.group.position.clone().set(x,y,z).applyMatrix4(source).project(stage);
      const rgb=new Uint8Array(4);
      gl.readPixels(Math.floor((1+p.x)*width/2),Math.floor((1+p.y)*height/2),1,1,gl.RGBA,gl.UNSIGNED_BYTE,rgb);
      return [...rgb.slice(0,3)];
    };
    function capture(){
      world.paint(0,false,slot);
      return [sample(DEPTH/2,-HEIGHT/2),sample(0,0)];
    }
    try{
      const empty=capture();
      actors.add(book.group);
      source.decompose(book.group.position,book.group.quaternion,book.group.scale);
      book.paint.uniforms.edition.value.copy(volumes.appearance(slot));
      const held=capture();
      // The cover would be visible through the next binding if only
      // the wood took part in the foreground depth pass.
      const eye=wallPoint(slot.wall,slotX(slot.column)+.18,slotY(slot.row)-.1,CASE-.58);
      setView(camera,{...eye,yaw:-slot.wall*SIDE+.27,pitch:.178});
      source=atShelf(camera,slot,volumes.at(slot));
      source.decompose(book.group.position,book.group.quaternion,book.group.scale);
      const oblique=[false,true].map(visible=>{
        book.group.visible=visible;
        capture();
        return [sample(DEPTH*.60,0,.0415),sample(DEPTH*.54,.08,.0415)];
      });
      return {empty,held,oblique,error:gl.getError()};
    }finally{
      book.dispose();world.dispose();
    }
  });
  assert.equal(error,0);
  assert.deepEqual(oblique[1],oblique[0],'the neighbour should hide the side of a shelved book');
  assert.notDeepEqual(held[1],empty[1],'the spine should be visible');
  assert.deepEqual(held[0],empty[0],'the bottom of the page block should be hidden by the shelf');
});

test('the first reflection uses a prepared pane and figure without a shader or geometry stall', {timeout:45_000},async t=>{
  const browser=await chromium.launch({headless:true,args:launchArgs});
  t.after(()=>browser.close());
  const page=await browser.newPage();
  await page.goto(server.url);
  const paints=await page.evaluate(async()=>{
    const {makeWorld,setView}=await import('/components/library/scene/world.ts');
    const {glasswork}=await import('/components/library/scene/glass.ts');
    const {glass}=await import('/components/library/scene/route.ts');
    const canvas=document.createElement('canvas');
    document.body.append(canvas);
    const gl=canvas.getContext('webgl2',{antialias:true,powerPreference:'low-power',alpha:false});
    // Metal specializes on the sample count and the packed vertex format.
    // Observe real offscreen draws, not just linked programs.
    const draw=gl.drawElements;
    const warmed=[];
    gl.drawElements=function(...args){
      const program=this.getParameter(this.CURRENT_PROGRAM);
      for(const uniform of ['otherSide','galleryLamp']){
        if(this.getUniformLocation(program,uniform)){
          const [,,width,height]=this.getParameter(this.VIEWPORT);
          warmed.push([uniform,width,height,!!this.getParameter(this.DRAW_FRAMEBUFFER_BINDING)]);
        }
      }
      return draw.apply(this,args);
    };
    const world=await makeWorld(canvas);
    const {camera,renderer,scene,materials}=world;
    world.resize(410,320,1);
    const mirror=glasswork(renderer,scene,canvas,materials);
    try{
      world.paint();
      let step='prepare';
      const work={prepare:[],reflection:[]};
      const render=renderer.render;
      let priming=false,preparedPane,usedPane=false,figureSamples;
      renderer.render=function(...args){
        const target=this.getRenderTarget();
        const mesh=args[0];
        if(mesh.isSkinnedMesh&&mesh.material.uniforms?.galleryLamp&&mesh.geometry.drawRange.count>=3){
          figureSamples=target?.samples;
        }
        if(priming&&target)preparedPane={target,width:target.width,height:target.height};
        if(step==='reflection'&&target&&target===preparedPane?.target&&
          target.width===preparedPane.width&&target.height===preparedPane.height)usedPane=true;
        return render.apply(this,args);
      };
      const shaders=new Set(),programs=new Set();
      for(const name of ['shaderSource','attachShader','getProgramInfoLog','bufferData','getError']){
        const fn=gl[name];
        gl[name]=function(...args){
          if(name==='getError')work[step].push('GPU readback');
          if(name==='shaderSource'){
            if(args[1].includes('#define USE_SKINNING'))work[step].push('figure');
            if(args[1].includes('#define USE_SKINNING')||args[1].includes('otherSide'))shaders.add(args[0]);
          }
          if(name==='attachShader'&&shaders.has(args[1]))programs.add(args[0]);
          if(name==='getProgramInfoLog'&&programs.has(args[0]))work[step].push('shader query');
          if(name==='bufferData'&&args[1]?.byteLength>16384)work[step].push('mesh');
          return fn.apply(this,args);
        };
      }
      await mirror.resident();
      gl.drawElements=draw;
      priming=true;
      mirror.primeReflection();
      priming=false;
      step='reflection';
      const view=glass(-1);
      setView(camera,view);
      const shown=mirror.reflect(view,camera,1,false);
      world.paint();
      delete gl.getError;
      return {work,shown,error:gl.getError(),warmed,usedPane,figureSamples,samples:preparedPane?.target.samples};
    }finally{
      mirror.dispose();
      world.dispose();
      canvas.remove();
    }
  });
  assert.ok(paints.shown);
  assert.equal(paints.error,0);
  assert.deepEqual(paints.warmed.sort(),[['galleryLamp',1,1,true],['otherSide',1,1,true]]);
  assert.ok(paints.usedPane,'the full-size mirror was first drawn during the visible step');
  assert.equal(paints.figureSamples,paints.samples,'prepare the packed figure with the same sample count as the mirror');
  assert.deepEqual(paints.work.reflection,[],'no GPU readback, shader or geometry upload on first sight of the mirror');
  assert.ok(paints.work.prepare.includes('figure')&&paints.work.prepare.includes('mesh'));
});

test('the reader is already in the glass on the first frame and the idle gallery stays still', {timeout:35_000},async t=>{
  const requests=[];
  const {page,button,click}=await library(t,1,{width:960,height:640},{},bundle,{
    init:()=>{
      const gl=WebGL2RenderingContext.prototype;
      const instances=gl.drawElementsInstanced;
      window.galleryPaints=0;
      gl.drawElementsInstanced=function(...args){
        if(this.canvas.matches?.('.lib[data-engine=scene] .lib-world')&&
           this.getAttribLocation(this.getParameter(this.CURRENT_PROGRAM),'binding')>=0)window.galleryPaints++;
        return instances.apply(this,args);
      };
    },
    onRequest(request){
      const path=new URL(request.url()).pathname;
      if(path.endsWith('.glb.gz')||path.endsWith('/hair.webp'))requests.push(path);
    },
  });
  const canvas=page.locator('canvas.lib-world');
  const idle=()=>page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done(window.galleryPaints)))));
  assert.equal(await idle(),await idle(),'the reduced-motion gallery redrew its shelves while idle');
  for(let visit=0;visit<2;visit++){
    await click('Explore library');
    await click('Mirror & backups');
    await button('Save backup').waitFor();
    assert.ok(await reflected(canvas),'missing reader on visit '+(visit+1));
    await click('Step back');
    await page.locator('.lib[data-mode=gallery]').waitFor();
  }
  assert.deepEqual(requests,[],'a second model or map could arrive mid-walk');
});

test('both mirrors show one continuous reflection from the first draw through the step back', {timeout:45_000},async t=>{
  const browser=await chromium.launch({headless:true,args:launchArgs});
  t.after(()=>browser.close());
  const page=await browser.newPage();
  await page.goto(server.url);
  const result=await page.evaluate(async()=>{
    const {makeWorld,setView}=await import('/components/library/scene/world.ts');
    const {glasswork}=await import('/components/library/scene/glass.ts');
    const {ARRIVAL,glass,walk}=await import('/components/library/scene/route.ts');
    const canvas=document.createElement('canvas');
    document.body.append(canvas);
    const world=await makeWorld(canvas);
    const {camera,renderer,scene,materials}=world;
    world.resize(420,294,1);
    const gl=canvas.getContext('webgl2');
    const mirror=glasswork(renderer,scene,canvas,materials);
    function sample(view,seconds,stride){
      setView(camera,view);
      mirror.reflect(view,camera,seconds,false,stride);
      world.paint();
      const w=Math.floor(canvas.width*.25),h=Math.floor(canvas.height*.40);
      const pixels=new Uint8Array(w*h*4);
      gl.readPixels(Math.floor((canvas.width-w)/2),Math.floor(canvas.height*.32),w,h,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
      return pixels;
    }
    function difference(a,b){
      let delta=0;
      for(let i=0;i<a.length;i+=4){
        delta+=Math.max(Math.abs(a[i]-b[i]),Math.abs(a[i+1]-b[i+1]),Math.abs(a[i+2]-b[i+2]));
      }
      return 4*delta/a.length;
    }
    try{
      const views=[glass(-1),glass(1)];
      const empty=views.map(view=>sample(view,5));
      await mirror.resident();
      const sides=views.map((view,i)=>{
        sample(ARRIVAL,4);
        const first=sample(view,5);
        const arrival=difference(first,empty[i]);
        const next=difference(first,sample(view,5.001));
        const repeat=difference(first,sample(view,5));
        const breathing=difference(first,sample(view,6));
        const leaving=difference(sample(view,7),sample(view,7.001,walk(view,ARRIVAL).stride(.0001)));
        return {arrival,next,repeat,breathing,leaving};
      });
      return {sides,error:gl.getError()};
    }finally{
      mirror.dispose();
      world.dispose();
      canvas.remove();
    }
  });
  assert.equal(result.error,0);
  for(const sample of result.sides){
    const {arrival,next,repeat,breathing,leaving}=sample;
    assert.ok(arrival>10,'missing figure '+JSON.stringify(sample));
    assert.ok(next<.02*arrival&&repeat<.02*arrival,'the silhouette changed after the first frame '+JSON.stringify(sample));
    assert.ok(breathing>next,'the reflection is frozen '+JSON.stringify(sample));
    assert.ok(leaving<.02*arrival,'the reader jumped on departure '+JSON.stringify(sample));
  }
});

test('choosing a fallen book keeps the light steady until the catalogue starts to close', {timeout:45_000},async t=>{
  const {page,button,click}=await library(t,2,{width:1140,height:754});
  await page.evaluate(async()=>{await (await import('/services/treeBankStore.ts')).editBooks(['book-0'],{removed:true});});
  await click('Open catalogue');
  await page.getByRole('combobox',{name:'Gallery'}).selectOption({label:'Recently deleted'});
  await button('Read '+sentence).waitFor();
  const paint=await paperClock(page);
  // The strip to the left of the binding stays in view as the reader
  // chooses a title. Compare the colour of the room behind the page.
  const light=async()=>{
    const strip=await page.screenshot({clip:{x:0,y:120,width:100,height:550}});
    const [r,g]=await medianColour(page,strip);
    return r-g;
  };
  await paint(0);
  const before=await light();
  await button('Read '+sentence).dispatchEvent('click',{detail:1});
  await page.locator('.lib[data-mode=moving]').waitFor();
  await paint(16);
  const first=await light();
  assert.ok(Math.abs(first-before)<=1,'lighting jumped on the first frame from '+before+' to '+first);
});

test('one crimson catalogue rises from the next well after the reader passes the stair', {timeout:55_000},async t=>{
  const {ARRIVAL,throughGallery}=await import('../../components/library/scene/route.ts');
  const {ROOM,fieldOfView}=await import('../../components/library/scene/architecture.ts');
  const {page,button,click}=await library(t,1,{width:1040,height:740});
  const paint=await paperClock(page);
  const red=async ms=>{
    await page.evaluate(()=>requestAnimationFrame(()=>{
      const canvas=document.querySelector('.lib-world'),gl=canvas.getContext('webgl2');
      const {width,height}=canvas;
      const pixels=new Uint8Array(width*height*4);
      gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
      let crimson=0;
      for(let i=0;i<pixels.length;i+=4){
        // The red leather on the shelves stays below 2.8 to 1.
        if(pixels[i]>55&&pixels[i]>2.9*pixels[i+1]&&pixels[i]>2.2*pixels[i+2])crimson++;
      }
      window.crimson=crimson;
    }));
    await paint(ms);
    return page.evaluate(()=>window.crimson);
  };
  for(const side of [-1,1]){
    const trip=throughGallery(ARRIVAL,side);
    const start=side<0?0:10_000;
    if(side<0){
      await click('Explore library');
      await button('Next gallery').dispatchEvent('click');
      assert.ok(await red(start)>3000,'missing the original book');
    }else{
      // The guide goes forward. Turn to the other doorway and click it.
      const {x,y,width,height}=await page.locator('.lib-world').boundingBox();
      const dx=(-2.2-ARRIVAL.yaw)*height*180/(Math.PI*fieldOfView(width/height));
      await page.mouse.move(x+width-36,y+height/2);
      await page.mouse.down();
      await page.mouse.move(x+width-36+dx,y+height/2);
      await page.mouse.up();
      await paint(start-50);
      await page.mouse.click(x+width/2,y+height/2);
      await paint(start);
      assert.equal(await page.locator('.lib').getAttribute('data-mode'),'moving');
    }
    let step=0;
    while(step<1&&side*trip.sample(step).z<ROOM/2)step+=.002;
    const copies=await red(start+trip.seconds*step*1000);
    assert.ok(copies<10,'a second crimson volume is already in the doorway ('+copies+' red pixels)');
    const rail=await red(start+trip.seconds*step*1000+150);
    assert.ok(rail<10,'the catalogue materialized above the floor instead of rising from the shaft ('+rail+' red pixels)');
    // The far railing is in full view while the reader is still in
    // the passage. The book must remain below it until the room opens.
    while(step<1&&side*trip.sample(step).z<ROOM-3.1)step+=.002;
    const doorway=await red(start+trip.seconds*step*1000);
    assert.ok(doorway<10,'the catalogue rose in the corridor ('+doorway+' red pixels)');
    assert.ok(await red(start+trip.seconds*900)>500,'the book should be waiting above the rail before the reader stops');
    await paint(start+trip.seconds*1000+10);
  }
});

test('a phone keeps just one live list, then prints the preceding titles across the fold on closing', {timeout:45_000}, async t => {
  const { page, click, button } = await library(t, 21, { width: 390, height: 844 });
  await click('Open catalogue');
  const titles = () => page.locator('.lib-spread .lib-title:visible .lib-row-title').allTextContents();
  const previous = await titles();
  await click('Next page');
  const current = await titles();
  assert.ok(previous.length && current.length && !current.some(title => previous.includes(title)));
  const actions = await page.locator('.lib-spread .lib-title').count();
  const paint = await paperClock(page);
  await page.evaluate(() => {
    const fill = CanvasRenderingContext2D.prototype.fillText;
    window.letters = [];
    CanvasRenderingContext2D.prototype.fillText = function (text, ...args) {
      if (this.canvas.width === 1664) window.letters.push(text);
      return fill.call(this, text, ...args);
    };
  });
  await button('Close catalogue').dispatchEvent('click');
  for (const t of [0, 30, 80, 110, 155, 245]) await paint(t);
  const printed = await page.evaluate(() => window.letters);
  for (const title of [...previous, ...current]) {
    assert.equal(printed.filter(line => line === title).length, 1, 'print ' + title + ' once');
  }
  assert.equal(actions, current.length, 'only the titles on this page can open books');
});

test('the printed spread catches the hands and the turning leaves, then clears when the reader skips', {timeout:35_000},async t=>{
  const browser=await chromium.launch({headless:true,args:launchArgs});
  t.after(()=>browser.close());
  const page=await browser.newPage();
  await page.goto(server.url);
  const {frames,shades,drift}=await page.evaluate(async()=>{
    const {makeWorld}=await import('/components/library/scene/world.ts');
    const {volume,CANT}=await import('/components/library/scene/volume.ts');
    const world=await makeWorld(document.createElement('canvas'));
    const {stage,actors,renderer,materials}=world;
    const book=volume(materials,false);
    const gl=renderer.getContext();
    try{
      // Hold the eye and both boards still. Sample two small areas of
      // stationary paper in the intervals when neither is covered.
      world.resize(480,360,1);
      stage.aspect=480/360;
      stage.fov=26;
      stage.position.z=.9;
      stage.updateProjectionMatrix();
      actors.add(book.group);
      book.group.rotation.y=-CANT;
      const patch=(x,y=180)=>{
        const pixels=new Uint8Array(16*12*4);
        gl.readPixels(x-8,y-6,16,12,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
        let green=0;
        for(let i=1;i<pixels.length;i+=4)green+=pixels[i];
        return green/(16*12);
      };
      const frames=[1,.42,.5,.56,.7,.5,1].map(leaf=>{
        book.open(1,leaf);
        renderer.render(actors,stage);
        return {left:patch(144),right:patch(336),error:gl.getError()};
      });
      // Follow one pad up from the recto, then put it behind the sheet.
      // Skin on the reverse must not leave a dark dot on the printed face.
      const paper=book.edge(.5,.5,0);
      const x=Math.round(240*(1+paper.clone().project(stage).x));
      const fingers=book.paint.uniforms.fingers.value;
      const drift=[];
      const shades=[.2,.04,.014,.004,-.012].map(height=>{
        fingers[3].copy(paper);
        fingers[3].z+=height;
        fingers[2].copy(fingers[3]);
        fingers[2].x+=.04;
        renderer.render(actors,stage);
        // Light comes from the upper left. As the hand lifts, shade
        // travels down the leaf while the spot beneath the pad clears.
        drift.push({below:patch(x+23,161),above:patch(x+23,199)});
        return patch(x);
      });
      return {frames,shades,drift};
    }finally{book.dispose();world.dispose();}
  });
  const [flat,early,above,across,late,,skipped]=frames;
  assert.ok(frames.every(f=>!f.error),'WebGL error while turning the page');
  assert.ok(flat.left>190&&flat.right>190,'missing paper');
  assert.ok(late.right-above.right>15,'the revealed tree page stayed equally bright');
  assert.ok(early.left-across.left>5,'the shadow never reached the left page');
  assert.deepEqual(skipped,flat,'skipping the turn left a shadow on the reading surface');
  const [bare,high,near,pressed,behind]=shades;
  assert.ok(bare>190&&bare-high<9&&high-near>8&&near-pressed>12,'missing contact falloff '+shades);
  assert.ok(bare-behind<4,'a finger behind the page darkened the print '+shades);
  const [clear,lifted,,,reverse]=drift;
  assert.ok(clear.below-lifted.below>12,'the shadow vanished as the fingers lifted');
  assert.ok(clear.above-lifted.above<4&&clear.below-reverse.below<4,'shadow on the wrong side of the paper');
});

test('the first raster of a tree includes the labels inside the theta grids', {timeout:45_000},async t=>{
  const {tree}=await bookWithThetaGrid(t);
  const coverage=await tree.evaluate(async image=>{
    const {drawing,paint,raster,serialize}=await import('/components/library/printDrawing.ts');
    const {svg}=drawing({image},'',false);
    const labels=[...svg.querySelectorAll('tspan')].filter(el=>['Agent','Theme'].includes(el.textContent));
    for(const label of labels)label.style.fill='magenta';
    const {context}=raster(1920);
    const ink=()=>{
      const {data}=context.getImageData(0,0,1920,1080);
      let pixels=0;
      for(let i=0;i<data.length;i+=4)if(data[i]>100&&data[i+2]>100&&data[i+1]<60)pixels++;
      return pixels;
    };
    await paint(svg,context);
    const first=ink();
    const ready=new Image();
    const source=await serialize(svg);
    await new Promise((resolve,reject)=>{
      ready.onload=resolve;
      ready.onerror=reject;
      ready.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(source);
    });
    context.drawImage(ready,0,0);
    return {first,loaded:ink(),labels:labels.length};
  });
  assert.equal(coverage.labels,2);
  assert.ok(coverage.loaded>50,'the reference raster is missing both labels');
  assert.equal(coverage.first,coverage.loaded,'the preview or download lost the text of a relation');
});

test('the moving page keeps the printed weight of the words and the small theta grid', {timeout:45000},async t=>{
  const {page,tree}=await bookWithThetaGrid(t);
  // Compare both on white stock. The difference between magenta's
  // channels then measures coverage, including anti-aliased edges.
  const labels=await tree.evaluate(svg=>{
    svg.closest('.lib-spread').style.backgroundColor='white';
    const labels=[...svg.querySelectorAll('text')].filter(el=>!el.closest('defs,mask,clipPath'));
    return ['John','finished','Agent','Theme'].map(word=>{
      const label=labels.find(el=>el.textContent.startsWith(word)&&
        (word==='John'||word==='finished'?el.hasAttribute('data-node-id'):true));
      for(const el of [label,...label.querySelectorAll('tspan')])el.style.fill='#ff00ff';
      const {x,y,width,height}=label.getBoundingClientRect();
      return {word,x,y,width,height};
    });
  });
  const photo=await page.screenshot();
  const rows=await page.evaluate(async({labels,photo})=>{
    const {imprint}=await import('/components/library/scene/imprint.ts');
    const ink=imprint(document.querySelector('.lib-world'));
    const book={paint:{uniforms:{spread:{value:null},inkWeight:{value:null}}}};
    const image=new Image();
    image.src=photo;
    await image.decode();
    const rest=document.createElement('canvas');
    rest.width=image.width;rest.height=image.height;
    rest.getContext('2d').drawImage(image,0,0);
    const coverage=(canvas,label,area)=>{
      const k=canvas.width/area.width;
      const {data}=canvas.getContext('2d').getImageData(Math.floor((label.x-area.x)*k)-2,
        Math.floor((label.y-area.y)*k)-2,Math.ceil(label.width*k)+4,Math.ceil(label.height*k)+4);
      let ink=0;
      for(let i=0;i<data.length;i+=4)ink+=Math.max(0,Math.min(data[i],data[i+2])-data[i+1])*data[i+3]/65025;
      return ink/(k*k);
    };
    try {
      await ink.take(book);
      const sheet=book.paint.uniforms.spread.value.image;
      const area=document.querySelector('.lib-spread').getBoundingClientRect();
      return labels.map(label=>({word:label.word,printed:coverage(sheet,label,area),
        live:coverage(rest,label,{x:0,y:0,width:innerWidth})}));
    }finally{ink.release();}
  },{labels,photo:'data:image/png;base64,'+photo.toString('base64')});
  for(const {printed,live} of rows)assert.ok(live>1&&Math.abs(printed/live-1)<.12,JSON.stringify(rows));
});

test('branches keep their weight as the reader lowers the book', {timeout:45000},async t=>{
  // The compositor in full Chromium handles perspective SVG strokes
  // differently from the headless shell.
  const {page,click,button}=await library(t,1,{width:1198,height:880},{channel:'chromium'});
  await click('Open catalogue');
  await click('Read '+sentence);
  const tree=page.locator('.lib-tree .lib-impression svg').first();
  await tree.waitFor();
  const weight=async()=>{
    const shot=await page.screenshot({clip:await tree.boundingBox()});
    return page.evaluate(async source=>{
      const img=new Image();
      img.src=source;
      await img.decode();
      const paper=document.createElement('canvas');
      paper.width=img.width;
      paper.height=img.height;
      const ctx=paper.getContext('2d');
      ctx.drawImage(img,0,0);
      const {data}=ctx.getImageData(0,0,img.width,img.height);
      let density=0;
      for(let i=1;i<data.length;i+=4)density+=Math.max(0,164-data[i]);
      return density/(img.width*img.height);
    },'data:image/png;base64,'+shot.toString('base64'));
  };
  const rest=await weight();
  const paint=await paperClock(page);
  await button('Put back').dispatchEvent('click');
  for(const t of [0,12,22,27,33])await paint(t);
  const moving=await weight();
  assert.ok(moving>rest*.6&&moving<rest*1.4,'ink on the first moving page '+moving+' vs '+rest+' at rest');
});

test('shelving reuses an unchanged impression but reprints after an edit or resize', {timeout:40_000},async t=>{
  const {page,click}=await library(t);
  await click('Open catalogue');
  await click('Read '+sentence);
  await page.locator('.lib-tree .lib-impression svg').first().waitFor();
  const first=await page.evaluate(async()=>{
    const {imprint}=await import('/components/library/scene/imprint.ts');
    const ink=imprint(document.querySelector('.lib-world'));
    const book={paint:{uniforms:{spread:{value:null},inkWeight:{value:0}}}};
    window.photos=[];
    window.printLeaf=async()=>{
      await ink.take(book);
      const sheet=book.paint.uniforms.spread.value.image;
      ink.release();
      window.photos.push(sheet);
      return window.photos.indexOf(sheet);
    };
    const opening=await window.printLeaf();
    const closing=await window.printLeaf();
    const next=await window.printLeaf();
    // Another tab can replace a note in the same task as the click.
    document.querySelector('.lib-slip span').textContent='Revised note';
    const edited=await window.printLeaf();
    return {opening,closing,next,edited};
  });
  assert.equal(first.opening,first.closing,'the same page was typeset twice during one reach');
  assert.notEqual(first.edited,first.next,'the previous note survived on the moving page');
  await page.setViewportSize({width:390,height:844});
  await page.locator('.lib-folio.is-single').waitFor();
  const portrait=await page.evaluate(()=>window.printLeaf());
  assert.notEqual(portrait,first.edited,'the desktop spread was reused on a portrait leaf');
  const retry=await page.evaluate(async()=>{
    const {imprint}=await import('/components/library/scene/imprint.ts');
    const ink=imprint(document.querySelector('.lib-world'));
    const book={paint:{uniforms:{spread:{value:null},inkWeight:{value:0}}}};
    const decode=HTMLImageElement.prototype.decode;
    HTMLImageElement.prototype.decode=async()=>{throw new Error('interrupted');};
    try{await ink.take(book);}finally{ink.release();HTMLImageElement.prototype.decode=decode;}
    await ink.take(book);
    const printed=Boolean(book.paint.uniforms.spread.value);
    ink.release();
    return printed;
  });
  assert.ok(retry,'a failed opening impression must not leave the closing page blank');
});

test('the moving leaf prints the shared knockout under all the arrows once and leaves the live tree alone', {timeout:40_000},async t=>{
  const {page,click}=await library(t,1,{width:1280,height:920});
  await click('Open catalogue');
  await click('Read '+sentence);
  const svg=page.locator('.lib-tree .lib-impression svg').first();
  await svg.waitFor();
  const evidence=await svg.evaluate(async live=>{
    const {imprint}=await import('/components/library/scene/imprint.ts');
    const print=imprint(document.querySelector('.lib-world'));
    const book={paint:{uniforms:{spread:{value:null},inkWeight:{value:null}}}};
    const record=node=>({
      masks:node.querySelectorAll('[mask]').length,
      arrows:Array.from(node.querySelectorAll('path[data-trajectory-geometry]'),p=>[
        p.getAttribute('d'),p.closest('[mask]')?.getAttribute('mask'),p.getAttribute('marker-end'),
        p.closest('[data-vr-owner-refs]')?.getAttribute('data-vr-owner-refs')
      ]),
    });
    const before=record(live);
    const prints=[],sizes=[];
    const serialize=XMLSerializer.prototype.serializeToString;
    const original=serialize.call(new XMLSerializer(),live);
    XMLSerializer.prototype.serializeToString=function(node){
      const text=serialize.call(this,node);
      if(node.querySelector('path[data-trajectory-geometry]')){
        prints.push(record(node));
        sizes.push(text.length);
      }
      return text;
    };
    const extra=document.createElementNS('http://www.w3.org/2000/svg','circle');
    try{
      await print.take(book);
      print.release();
      const layer=live.querySelector('g > g > path[mask]').parentElement.parentElement;
      // A mixed layer must keep its unmasked geometry outside the cutout.
      layer.append(extra);
      await print.take(book);
    }finally{
      extra.remove();
      print.release();
      XMLSerializer.prototype.serializeToString=serialize;
    }
    return {before,after:record(live),prints,sizes,original:original.length,
      unchanged:serialize.call(new XMLSerializer(),live)===original};
  });
  assert.ok(evidence.before.masks>=4&&evidence.before.arrows.length>=4);
  assert.deepEqual(evidence.after,evidence.before);
  assert.equal(evidence.prints.length,2);
  assert.deepEqual(evidence.prints[0].arrows,evidence.before.arrows);
  assert.equal(evidence.prints[0].masks,1,'repeated full-size masks stalled the reach and return');
  assert.deepEqual(evidence.prints[1],evidence.before);
  assert.ok(evidence.unchanged,'packing the moving ink changed the live SVG');
  assert.ok(evidence.sizes.every(n=>n<evidence.original/2),
    'the moving leaf still copies every computed style onto every glyph ('+evidence.sizes+' of '+evidence.original+')');
});

test('the ink on a moving leaf keeps mixed-direction lines together and stops at the visible note', {timeout:45_000},async t=>{
  const {page,click}=await library(t,1,{width:1100,height:840});
  await click('Open catalogue');
  await click('Read '+sentence);
  const svg=page.locator('.lib-tree .lib-impression svg').first();
  await svg.waitFor();
  const ink=await svg.evaluate(async plate=>{
    const {imprint}=await import('/components/library/scene/imprint.ts');
    const {facsimile}=await import('/components/library/facsimile.ts');
    const title='قالت مريم إنّ المكتبة تضمّ ٤١٠ صفحات في كلّ مجلّد. '.repeat(4);
    const note='ملحوظة: راجع 7 (الصفحة ١) وكتاب ميّا. '+'They thought she smiled. كَتَبَ كِتابًا ؟ 中文 👩🏿‍🚀 '.repeat(185);
    const line=document.querySelector('.lib-slip span');
    line.textContent=note;
    document.querySelector('.lib-title-edit span').textContent=title;
    const ink=imprint(document.querySelector('.lib-world'));
    const book={paint:{uniforms:{spread:{value:null},inkWeight:{value:null}}}};
    const ctx=CanvasRenderingContext2D.prototype;
    const fill=ctx.fillText,measure=ctx.measureText,rects=Range.prototype.getClientRects;
    const lines=[],copies=[];
    let work=0,reads=0;
    try{
      ctx.fillText=function(text,...args){
        if(this.canvas.width===1664&&this.direction==='rtl')lines.push(text);
        if(this.canvas.width===1800&&args[1]===218)copies.push([text,this.direction]);
        return fill.call(this,text,...args);
      };
      ctx.measureText=function(text){
        if(this.canvas.width===1800)work++;
        return measure.call(this,text);
      };
      Range.prototype.getClientRects=function(){
        const rows=rects.call(this);
        if(this.startContainer===line.firstChild)reads+=rows.length;
        return rows;
      };
      await ink.take(book);
      for(const label of [title,'👩🏿‍🚀'.repeat(130)]){
        await facsimile({title:label,note,updatedAt:'2026-11-01',stageCount:4},plate);
      }
    }finally{
      ctx.fillText=fill;ctx.measureText=measure;Range.prototype.getClientRects=rects;ink.release();
    }
    return {lines,copies,work,reads};
  });
  assert.equal(ink.lines.length,4,JSON.stringify(ink.lines));
  assert.match(ink.lines[0],/^قالت مريم/);
  assert.match(ink.lines[1],/…$/);
  assert.match(ink.lines[2],/^ملحوظة: راجع 7/);
  assert.match(ink.lines[3],/…$/);
  assert.equal(ink.copies[0][1],'rtl');
  assert.match(ink.copies[1][0],/^(?:👩🏿‍🚀)+…$/u);
  assert.ok(ink.work<80,'measured '+ink.work+' strings for four short lines');
  assert.ok(ink.reads<350,'read '+ink.reads+' rectangles for two lines of notes');
});

test('a close reading starts at the current distance even after an idle minute', {timeout:45000},async t=>{
  const {page,click}=await library(t,1,{width:390,height:844});
  await click('Open catalogue');
  await click('Read '+sentence);
  const tree=page.locator('.lib-tree .lib-impression svg').first();
  await tree.waitFor();
  const paint=await paperClock(page);
  const scale=()=>tree.evaluate(el=>el.getScreenCTM().a);
  const base=await scale();
  await paint(60000);
  await page.locator('.lib-tree').evaluate(el=>{
    el.focus();
    el.dispatchEvent(new KeyboardEvent('keydown',{key:'+',bubbles:true,cancelable:true}));
  });
  assert.equal(await scale(),base,'no unpainted elapsed time belongs to a new gesture');
  await paint(60016);
  const early=await scale();
  for(let time=60032;time<=60480;time+=16)await paint(time);
  const end=await scale();
  assert.ok(end>2*base);
  assert.ok((early-base)/(end-base)<.18,'the first frame should ease in');
});
