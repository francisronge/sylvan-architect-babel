import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { chromium } from 'playwright';
import { library, launchArgs, coverHeight, bundle, sentence, server, paperClock } from '../helpers/libraryBrowser.mjs';

test('both of Borges’s volumes can be taken from the far case and read on their own pages', { timeout: 45_000 }, async t => {
  const { page, click } = await library(t, 0, { width: 980, height: 780 });
  const { PerspectiveCamera, Vector3 } = await import('three');
  const { fieldOfView, spinePosition, slotX } = await import('../../components/library/scene/architecture.ts');
  const { ARRIVAL, shelf } = await import('../../components/library/scene/route.ts');
  const canvas = page.locator('canvas.lib-world');
  const { width, height } = await canvas.boundingBox();
  const camera = new PerspectiveCamera(fieldOfView(width / height), width / height);
  function point(eye, column, row) {
    camera.position.set(eye.x, eye.y, eye.z);
    camera.rotation.set(eye.pitch, eye.yaw, 0, 'YXZ');
    camera.updateMatrixWorld();
    const p = spinePosition({ wall: 1, column, row });
    const aim = new Vector3(p.x, p.y, p.z).project(camera);
    return canvas.click({ position: { x: (1 + aim.x) * width / 2, y: (1 - aim.y) * height / 2 } });
  }
  for (const column of [0, 31]) {
    await point(ARRIVAL, column, 3);
    await point(shelf(1, slotX(column)), column, 1);
    const pageNumber = page.getByRole('slider', { name: 'Page number' });
    await pageNumber.press('End', { timeout: 4500 });
    const leaf = page.getByRole('button', { name: 'Page 409', exact: true });
    const words = await leaf.textContent();
    if (column === 0) assert.match(words.replaceAll('\n', ''), /^(mcv)+mc$/);
    else assert.match(words, /oh time thy pyramids\./);
    await leaf.click();
    await page.locator('.lib-script[aria-pressed=true]').waitFor();
    if (process.env.BABEL_BROWSER_EVIDENCE) {
      const dir = join(process.env.BABEL_BROWSER_EVIDENCE, 'ordinary-books');
      await mkdir(dir, { recursive: true });
      await page.screenshot({ path: join(dir, column ? 'pyramids.png' : 'mcv.png') });
    }
    if (column) {
      const measure = await leaf.evaluate(button => {
        const line = [...button.querySelectorAll('text')].find(row => row.textContent.includes('pyramids'));
        const pen = document.createElement('canvas').getContext('2d');
        const style = getComputedStyle(line);
        pen.font = style.fontSize + ' ' + style.fontFamily;
        const words = line.textContent.trim();
        const start = line.textContent.indexOf(words);
        const left = line.getStartPositionOfChar(start).x;
        const right = line.getEndPositionOfChar(start + words.length - 1).x;
        return {
          centre: (left + right) / (2 * line.ownerSVGElement.viewBox.baseVal.width),
          stretch: (right - left) / pen.measureText(words).width
        };
      });
      assert.ok(Math.abs(measure.centre - .5) < .015 && Math.abs(measure.stretch - 1) < .04,
        'the short line should sit centred in its natural type ' + JSON.stringify(measure));
    }
    assert.equal(await leaf.evaluate(el => el.matches(':focus-visible')), false, 'no keyboard ring on a pointer tap');
    await page.keyboard.press('Escape');
    await click('Catalogue');
    await click('Close catalogue');
  }
});

test('the opening view already shows the well while scene assets are still arriving', {timeout:45_000},async t=>{
  const {page,button,click}=await library(t,0);
  let release;
  const latch=new Promise(done=>{release=done;});
  await page.route('**/library/hand.glb',async route=>{await latch;await route.continue();});
  await page.reload();
  await click('Tree Bank, 0 saved');
  try{
    await button('Open catalogue').waitFor();
    assert.equal(await page.locator('.library-loading svg').count(),0,'no animated loading symbol');
    const opening=page.locator('.library-shell .lib-arrival');
    await opening.locator('img').evaluate(img=>img.decode());
    for(const [width,height] of [[960,760],[390,844]]){
      await page.setViewportSize({width,height});
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      const {fieldOfView}=await import('../../components/library/scene/architecture.ts');
      const box=await opening.boundingBox(),area=await page.locator('.lib').boundingBox();
      const lens=fov=>Math.tan(fov*Math.PI/360);
      const projected=area.height*lens(83)/lens(fieldOfView(area.width/area.height));
      assert.ok(Math.abs(box.height-projected)<1&&Math.abs(box.x+box.width/2-width/2)<1,'match the opening camera');
    }
    assert.ok(await button('Explore library').isVisible(),'the guide is missing while the first room loads');
    await click('Explore library');
    await click('The well');
  }finally{release();}
  await page.locator('.lib[data-engine=scene]').waitFor();
  await click('Step back');
  assert.equal(await page.locator('.lib-arrival').count(),0);
  assert.ok(Number.isFinite(await coverHeight(page)()));
});

test('the entrance never shows an empty case while the first local listing is pending', {timeout:45_000},async t=>{
  const {page,click}=await library(t,2);
  await page.addInitScript(()=>{
    const open=IDBFactory.prototype.open;
    const listing=new Promise(resolve=>{window.releaseBooks=resolve;});
    IDBFactory.prototype.open=function(...args){
      const request=open.apply(this,args);
      request.addEventListener('success',event=>{
        event.stopImmediatePropagation();
        listing.then(()=>request.onsuccess?.(event));
      },{once:true});
      return request;
    };
  });
  await page.reload();
  await click('Tree Bank, 0 saved');
  try{
    // The renderer has its drawing buffer and can paint, even though
    // IndexedDB still hasn't said whether there are any books.
    await page.waitForFunction(()=>document.querySelector('.lib-world')?.width>300);
    await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
    assert.equal(await page.locator('.lib-world').isVisible(),false,'empty shelves before the saved books');
  }finally{await page.evaluate(()=>window.releaseBooks());}
  await page.locator('.lib[data-engine=scene]').waitFor();
  await click('Open catalogue');
  assert.ok(await page.getByRole('button',{name:'Read Question 1'}).isVisible());
});

test('the saved spines come into view without a cut or a wait for the controls', {timeout:45_000},async t=>{
  const {page,click}=await library(t,2);
  let release;
  const latch=new Promise(done=>{release=done;});
  await page.route('**/library/hand.glb',async route=>{await latch;await route.continue();});
  await page.emulateMedia({reducedMotion:'no-preference'});
  const portrait={width:390,height:844};
  const landscape=page.viewportSize();
  await page.setViewportSize(portrait);
  const plates=new Set();
  page.on('request',request=>{
    const url=new URL(request.url());
    if(url.pathname.startsWith('/library/arrival'))plates.add(url.pathname);
  });
  await page.reload();
  await click('Tree Bank, 2 saved');
  try{
    const opening=page.locator('.lib .lib-arrival');
    // Sample both exposures while the hand download is blocked.
    // The first two saves face the reader, with ordinary books in between.
    const {fieldOfView,slotAt,spinePosition}=await import('../../components/library/scene/architecture.ts');
    const {ARRIVAL}=await import('../../components/library/scene/route.ts');
    const {PerspectiveCamera,Vector3}=await import('three');
    for(const size of [portrait,landscape]){
      await page.setViewportSize(size);
      await page.waitForFunction(()=>{
        const image=document.querySelector('.lib .lib-arrival img');
        return image?.getBoundingClientRect().width>=image?.closest('.lib').clientWidth;
      });
      await opening.locator('img').evaluate(img=>img.decode());
      if(size===portrait)assert.deepEqual([...plates],['/library/arrival-portrait.webp'],'request only the visible part of the room');
      const box=await page.locator('.lib').boundingBox();
      const eye=new PerspectiveCamera(fieldOfView(box.width/box.height),box.width/box.height);
      eye.position.copy(ARRIVAL);
      eye.rotation.y=ARRIVAL.yaw;
      eye.updateMatrixWorld();
      const centres=[0,1,2,3].map(i=>{
        const {x,y}=new Vector3().copy(spinePosition(slotAt(i))).project(eye);
        return [Math.round((1+x)*box.width/2),Math.round((1-y)*box.height/2)];
      });
      async function greenInk(){
        const shot=await page.locator('.lib').screenshot();
        return page.evaluate(async({centres,src})=>{
          const image=new Image();
          image.src=src;
          await image.decode();
          const canvas=document.createElement('canvas');
          canvas.width=image.width;canvas.height=image.height;
          const ctx=canvas.getContext('2d');
          ctx.drawImage(image,0,0);
          return centres.map(([x,y])=>{
            const {data}=ctx.getImageData(x-2,y-12,5,24);
            let sum=0;
            for(let i=0;i<data.length;i+=4)sum+=data[i+1]-data[i];
            return sum/(data.length/4);
          });
        },{centres,src:'data:image/png;base64,'+shot.toString('base64')});
      }
      const greens=await greenInk();
      assert.deepEqual(greens.map(g=>g>25),[true,true,false,false],'wrong green spines before the first draw '+greens);
      if(size===landscape){
        // A different binding in the same slot must already have its
        // own leather and die. The book count and its neighbour stay put.
        await page.evaluate(async bundle=>{
          const {saveTreeBankEntry,removeTreeBankEntry}=await import('/services/treeBankStore.ts');
          await removeTreeBankEntry('book-1');
          const date=new Date(Date.UTC(2026,10,24)).toISOString();
          await saveTreeBankEntry({id:'second-1',bundle,sentence:bundle.sentence,framework:'minimalism',
            activeParseIndex:0,createdAt:date,updatedAt:date});
        },bundle);
        await page.reload();
        await click('Tree Bank, 2 saved');
        await opening.locator('img').evaluate(img=>img.decode());
        const next=await greenInk();
        assert.ok(Math.abs(next[0]-greens[0])<2&&next[1]>greens[1]+5,
          'first view substituted a sample binding '+JSON.stringify({greens,next}));
      }
    }
    await opening.evaluate(image=>{
      const room=image.closest('.lib');
      const watch=new MutationObserver(()=>{
        if(room.dataset.engine!=='scene')return;
        watch.disconnect();
        for(const animation of image.getAnimations())animation.pause();
      });
      watch.observe(room,{attributes:true,attributeFilter:['data-engine']});
    });
  }finally{release();}
  await page.locator('.lib[data-engine=scene]').waitFor();
  const result=await page.evaluate(()=>{
    const image=document.querySelector('.lib-arrival');
    const fade=image?.getAnimations()[0];
    if(!fade)return null;
    const duration=fade.effect.getTiming().duration;
    const opacity=[0,.5,1].map(t=>{
      fade.currentTime=t*duration;
      return Number(getComputedStyle(image).opacity);
    });
    fade.currentTime=duration/2;
    const box=image.closest('.lib').getBoundingClientRect();
    const target=document.elementFromPoint(box.left+box.width/2,box.top+box.height/2);
    return {duration,opacity,interactive:target.matches('.lib-world')};
  });
  assert.ok(result,'the opening picture cut straight to the live room');
  const {duration,opacity:[start,middle,end],interactive}=result;
  assert.ok(start===1&&middle>.15&&middle<.85&&end===0&&duration<=220,JSON.stringify(result));
  assert.ok(interactive,'the still blocked a click on the room');
  await page.keyboard.press('/');
  await page.keyboard.type('Question');
  assert.equal(await page.getByRole('searchbox').inputValue(),'Question');
  assert.equal(await page.locator('.lib-arrival').count(),0,'the still followed the reader into the catalogue');
});

test('leaving cancels the hand and textures, and a failed bitmap transfer still gives a readable gallery', {timeout:45_000},async t=>{
  const browser=await chromium.launch({headless:true,args:launchArgs});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:720,height:560},reducedMotion:'reduce'});
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto(server.url);
  await page.evaluate(()=>{
    const track=window.decodes={sent:0,stopped:0,hand:'idle'};
    // Keep the first hand download pending until this visit releases it.
    // A second visit must be able to use a fresh request.
    const fetch=window.fetch;
    window.fetch=function(input,init){
      const url=input instanceof Request?input.url:String(input);
      if(track.hand==='idle'&&url.endsWith('/library/hand.glb')){
        track.hand='waiting';
        return new Promise((_,reject)=>{
          const signal=init?.signal??input.signal;
          signal?.addEventListener('abort',()=>{
            track.hand='cancelled';
            reject(new DOMException('Cancelled','AbortError'));
          },{once:true});
        });
      }
      return fetch(input,init);
    };
    window.Worker=class extends Worker {
      postMessage(...args){
        if(!Array.isArray(args[0])||!args[0].includes('timber'))return super.postMessage(...args);
        this.tracked=true;
        if(++track.sent>1)throw new DOMException('Transfer not supported','DataCloneError');
      }
      terminate(){
        if(this.tracked)track.stopped++;
        super.terminate();
      }
    };
  });
  const enter=()=>page.getByRole('button',{name:'Tree Bank, 0 saved'}).click();
  await enter();
  await page.waitForFunction(()=>window.decodes.sent>0&&window.decodes.hand==='waiting');
  await page.getByRole('button',{name:'Babel, parse a new sentence'}).click();
  await page.locator('.lib').waitFor({state:'detached'});
  assert.deepEqual(await page.evaluate(()=>window.decodes),{sent:1,stopped:1,hand:'cancelled'});
  await enter();
  await page.locator('.lib[data-engine=scene]').waitFor();
  assert.ok(Number.isFinite(await coverHeight(page)()));
  assert.deepEqual(await page.evaluate(()=>window.decodes),{sent:2,stopped:2,hand:'cancelled'});
  assert.deepEqual(errors,[]);
});

test('search stays live while the first room is drawing, even after leaving and reopening it', {timeout:45_000},async t=>{
  const browser=await chromium.launch({headless:true,args:launchArgs});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:390,height:844},reducedMotion:'reduce'});
  await page.goto(server.url);
  await page.evaluate(()=>{
    // Hold the GPU completion signal after the first shelves, independently
    // of the speed of this machine. Keep all the real drawing calls.
    const gl=WebGL2RenderingContext.prototype;
    const draw=gl.drawElementsInstanced,wait=gl.clientWaitSync,release=gl.deleteSync;
    const rooms=new WeakSet(),held=new Set();
    const gate=window.firstRoom={ready:false,waiting:0,disposed:0};
    gl.drawElementsInstanced=function(...args){
      if(this.canvas.classList?.contains('lib-world'))rooms.add(this);
      return draw.apply(this,args);
    };
    gl.clientWaitSync=function(sync,flags,timeout){
      if(rooms.has(this)&&!gate.ready){
        if(!held.has(sync)){held.add(sync);gate.waiting++;}
        return this.TIMEOUT_EXPIRED;
      }
      return wait.call(this,sync,flags,timeout);
    };
    gl.deleteSync=function(sync){
      if(held.delete(sync))gate.disposed++;
      return release.call(this,sync);
    };
  });
  const click=name=>page.getByRole('button',{name,exact:true}).click();
  const search=page.getByRole('searchbox',{name:'Find a tree'});
  for(const visit of [1,2]){
    await click('Tree Bank, 0 saved');
    await page.waitForFunction(n=>window.firstRoom.waiting===n||document.querySelector('.lib[data-engine=scene]'),visit);
    assert.equal(await page.locator('.lib').getAttribute('data-engine'),'waiting','the room was revealed before the GPU finished');
    await page.keyboard.press('/');
    await page.keyboard.type('Mia');
    assert.equal(await search.inputValue(),'Mia');
    if(visit===1){
      await click('Babel, parse a new sentence');
      await page.locator('.lib').waitFor({state:'detached'});
    }else{
      // A suspended animation clock must not hold up the GPU completion
      // signal. The first frame back should already have a sized room.
      const paint=await paperClock(page);
      await paint(0);
      await page.evaluate(()=>{window.firstRoom.ready=true;});
      await page.waitForFunction(n=>window.firstRoom.disposed===n&&document.querySelector('.lib-world')?.width>300,
        visit,{polling:30,timeout:5000});
      await paint(17);
      await paint(34);
      await page.locator('.lib[data-engine=scene]').waitFor();
      await page.keyboard.type(' laughed');
      assert.equal(await search.inputValue(),'Mia laughed','the live book must keep the caret and query');
    }
    assert.equal(await page.evaluate(()=>window.firstRoom.disposed),visit);
  }
});

test('large texture uploads finish before the opening shot so the catalogue can rise without a stall', {timeout:45_000}, async t => {
  const browser=await chromium.launch({headless:true,args:launchArgs});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:720,height:560},reducedMotion:'no-preference'});
  await page.goto(server.url);
  await page.evaluate(()=>{
    const gl=WebGL2RenderingContext.prototype;
    const sample=window.paints={draws:0,early:[],late:[]};
    for(const name of ['drawElements','drawArrays','drawElementsInstanced','drawArraysInstanced','texImage2D','texSubImage2D']){
      const fn=gl[name];
      gl[name]=function(...args){
        if(this.canvas.classList?.contains('lib-world')){
          if(name.startsWith('draw'))sample.draws++;
          else {
            const source=args.at(-1);
            if(source?.width*source?.height>=512*1024)
              sample[sample.draws?'late':'early'].push([source.width,source.height]);
          }
        }
        return fn.apply(this,args);
      };
    }
  });
  await page.getByRole('button',{name:'Tree Bank, 0 saved'}).click();
  await page.locator('.lib[data-engine=scene]').waitFor();
  const height=coverHeight(page);
  await page.waitForFunction(()=>window.paints.draws>0);
  // Switch to the settled pose, which also draws every face of the catalogue.
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  assert.ok(Number.isFinite(await height()));
  const {early,late}=await page.evaluate(()=>window.paints);
  assert.ok(early.length>0);
  assert.deepEqual(late,[]);
});

test('a phone-sized gallery compiles only binding materials for instanced books', {timeout:45_000},async t=>{
  const browser=await chromium.launch({headless:true,args:launchArgs});
  t.after(()=>browser.close());
  const page=await browser.newPage();
  await page.goto(server.url);
  const result=await page.evaluate(async()=>{
    const {makeWorld}=await import('/components/library/scene/world.ts');
    const world=await makeWorld(document.createElement('canvas'));
    const gl=world.renderer.getContext();
    const draw=gl.drawElementsInstanced;
    const samplers=new Set();
    // The extra room and loose-paper paths stalled the first instanced
    // draw in Metal. Check the linked program, including driver elimination.
    gl.drawElementsInstanced=function(...args){
      const program=gl.getParameter(gl.CURRENT_PROGRAM);
      if(gl.getAttribLocation(program,'binding')>=0){
        const n=gl.getProgramParameter(program,gl.ACTIVE_UNIFORMS);
        for(let i=0;i<n;i++){
          const u=gl.getActiveUniform(program,i);
          if(u.type===gl.SAMPLER_2D)samplers.add(u.name);
        }
      }
      return draw.apply(this,args);
    };
    try{
      world.resize(393,634,2);
      world.paint();
      return {samplers:[...samplers].sort(),lost:gl.isContextLost(),error:gl.getError()};
    }finally{world.dispose();}
  });
  assert.deepEqual(result,{samplers:['bounce','dies','leather','spineGreen','stillRoom','timber'],lost:false,error:0});
});

test('the floating catalogue resumes when the reader turns off reduced motion without touching the scene', {timeout:45_000}, async t => {
  const {page} = await library(t,1,{width:720,height:560});
  const height = coverHeight(page);
  const still = await height();
  assert.equal(await height(),still);
  await page.emulateMedia({reducedMotion:'no-preference'});
  let moved = 0;
  const end = Date.now() + 4500;
  while (Date.now() < end && moved < 2) moved = Math.abs(await height() - still);
  assert.ok(moved >= 2, 'the cover never moved');
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await height(),await height());
});

test('a floating catalogue leaves the stationary shelves alone until the view changes', {timeout:45_000}, async t => {
  const {page}=await library(t,0,{width:720,height:560});
  const height=coverHeight(page);
  const paint=await paperClock(page);
  const calls=await page.evaluateHandle(()=>{
    const gl=document.querySelector('.lib-world').getContext('webgl2');
    const count={room:0,all:0};
    for(const method of ['drawElementsInstanced','drawElements','drawArraysInstanced','drawArrays']){
      const draw=gl[method].bind(gl);
      gl[method]=(...args)=>{
        if(method.endsWith('Instanced'))count.room++;
        count.all++;
        return draw(...args);
      };
    }
    return count;
  });
  const reset=()=>calls.evaluate(count=>{
    const result={...count};
    count.room=count.all=0;
    return result;
  });
  await paint(0);
  await paint(36);
  const start=await height();
  await reset();
  for(let i=2;i<=9;i++)await paint(i*40);
  assert.ok(Math.abs(await height()-start)>1,'the genuine leather still has to move');
  const idle=await reset();
  assert.ok(idle.all>0);
  assert.equal(idle.room,0,'the gallery was rendered again on every frame of drift');
  // At this angle the near lamp comes into view. Its glow must stay
  // behind the brass instead of washing over it when the drag ends.
  await page.mouse.move(252,163);
  await page.mouse.down();
  await page.mouse.move(414,343);
  await paint(370);
  const lamp=async()=>{
    const box=await page.locator('.lib-world').boundingBox();
    const png=await page.screenshot({clip:{x:box.x,y:box.y+164,width:164,height:175}});
    return page.evaluate(async src=>{
      const img=new Image();
      img.src=src;
      await img.decode();
      const canvas=document.createElement('canvas');
      canvas.width=img.width;canvas.height=img.height;
      const ctx=canvas.getContext('2d');
      ctx.drawImage(img,0,0);
      const {data}=ctx.getImageData(0,0,img.width,img.height);
      let gold=0,white=0;
      for(let i=0;i<data.length;i+=4){
        if(data[i]>245&&data[i+1]>211&&data[i+2]>108)gold++;
        if(data[i+2]>220)white++;
      }
      return {gold,white};
    },'data:image/png;base64,'+png.toString('base64'));
  };
  const before=await lamp();
  assert.ok(before.gold>6000,'the test must see the near lamp');
  await page.mouse.up();
  await paint(390);
  const after=await lamp();
  assert.ok(Math.abs(after.white-before.white)<100,'the near lamp flashed after the turn');
  await page.mouse.down();
  await page.mouse.move(252,163);
  await page.mouse.up();
  await page.setViewportSize({width:390,height:844});
  await paint(414);
  await paint(450);
  assert.ok((await reset()).room>0,'rotation needs a fresh view of the room');
  await paint(490);
  assert.equal((await reset()).room,0);
  await page.mouse.move(75,422);
  await page.mouse.down();
  await page.mouse.move(146,456);
  await paint(530);
  await page.mouse.up();
  assert.ok((await reset()).room>0,'looking around needs the real shelves');
  await paint(570);
  await paint(610);
  await reset();
  for(let i=0;i<6;i++)await paint(650+i*40);
  const turned=await reset();
  assert.ok(turned.all>0,'the catalogue stopped after a turn');
  assert.equal(turned.room,0,'the gallery kept redrawing after the reader stopped turning');
  await page.mouse.move(158,425);
  await page.mouse.down();
  await page.mouse.move(110,416);
  await paint(910);
  await page.mouse.up();
  assert.ok((await reset()).room>0,'a second turn needs new shelves');
});

test('the engraved plan assigns the hall no numeral and keeps named galleries in place as the list reorders', {timeout:45_000},async t=>{
  const {page,click,button}=await library(t,2,{width:390,height:844});
  const first=await page.evaluate(async()=>{
    const s=await import('/services/treeBankStore.ts');
    return (await s.saveGallery('Raising')).id;
  });
  await click('Open catalogue');
  await click('Galleries');
  const plan=page.getByRole('group',{name:'Map of the galleries'});
  const spot=name=>plan.getByRole('button',{name:'Browse '+name,exact:true});
  await spot('Raising').waitFor();
  assert.equal(await spot('Raising').textContent(),'I');
  assert.equal(await spot('All trees').textContent(),'All trees');
  const place=await spot('Raising').getAttribute('transform');
  await page.evaluate(async id=>{
    const s=await import('/services/treeBankStore.ts');
    for(const name of ['Agreement','Binding','Control','Islands','Clitics','Comparatives','Projection'])await s.saveGallery(name);
    await s.saveGallery('Wh movement',id);
  },first);
  await spot('Wh movement').waitFor();
  assert.equal(await spot('Wh movement').textContent(),'I');
  assert.equal(await spot('Wh movement').getAttribute('transform'),place);
  const list=page.locator('.lib-room-list');
  assert.deepEqual(await list.locator('strong').allTextContents(),
    ['All trees','Agreement','Binding','Clitics','Comparatives','Control','Islands','Projection','Wh movement']);
  assert.equal(await list.getByRole('button',{name:/Wh movement/}).first().locator('span').textContent(),'I');
  assert.ok(await button('Next set of galleries').isVisible());
  await click('Next set of galleries');
  assert.equal(await spot('Comparatives').textContent(),'VII');
  await list.getByRole('button',{name:'Agreement',exact:true}).hover();
  await spot('Agreement').waitFor();
  await page.mouse.move(2,2);
  await spot('Comparatives').waitFor();
  await spot('Projection').press('Enter');
  await page.getByRole('heading',{name:'Projection',exact:true}).waitFor({state:'attached'});
  await click('Galleries');
  assert.equal(await spot('Projection').getAttribute('aria-current'),'page');
  await click('Previous set of galleries');
  await spot('Wh movement').waitFor();
  await spot('All trees').click();
  await page.getByRole('heading',{name:'All trees',exact:true}).waitFor({state:'attached'});
});

test('the gallery directory keeps creation and recovery in view beside the scrolling list', {timeout:45_000},async t=>{
  const {page,click}=await library(t,2);
  await page.evaluate(async()=>{
    const {saveGallery}=await import('/services/treeBankStore.ts');
    for(let n=0;n<10;n++)await saveGallery('Readings '+n);
  });
  await click('Open catalogue');
  await click('Galleries');
  const dir=page.locator('.lib-directory');
  for(const [width,height] of [[1278,924],[390,844],[320,568],[844,390],[568,320]]){
    await page.setViewportSize({width,height});
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    for(const name of ['New gallery','Recently deleted']){
      const action=dir.getByRole('button',{name,exact:true}).last();
      const hit=await action.evaluate(el=>{
        const {x,y,width,height}=el.getBoundingClientRect();
        return [0.15,0.5,0.85].every(r=>el.contains(document.elementFromPoint(x+width*r,y+height*.5)));
      });
      assert.ok(hit,name+' obscured on '+width+'px');
    }
    assert.equal(await dir.evaluate(el=>el.scrollHeight-el.clientHeight>1),false,'page overflow '+width);
  }
  await dir.getByRole('button',{name:'Recently deleted',exact:true}).last().click();
  await page.getByRole('heading',{name:'Recently deleted',exact:true}).waitFor({state:'attached'});
});

test('a turning gallery map clips the printed edit marks to the scrolled list', {timeout:38_000},async t=>{
  const {page,click}=await library(t,3);
  await page.evaluate(async()=>{
    const {saveGallery}=await import('/services/treeBankStore.ts');
    for(let i=1;i<19;i++)await saveGallery('Seminar '+i);
  });
  await click('Open catalogue');
  await click('Galleries');
  await page.getByRole('button',{name:'Next set of galleries'}).waitFor();
  for(const [width,height] of [[1198,880],[390,844],[568,320]]){
    await page.setViewportSize({width,height});
    const proof=await page.evaluate(async()=>{
      const {imprint}=await import('/components/library/scene/imprint.ts');
      const list=document.querySelector('.lib-room-list');
      list.scrollTop=list.scrollHeight*.36;
      for(const icon of list.querySelectorAll('svg'))icon.style.color='#e300ed';
      const ink=imprint(document.querySelector('.lib-world'));
      const book={paint:{uniforms:{spread:{value:null},inkWeight:{value:null}}}};
      try{
        await ink.take(book);
        const canvas=book.paint.uniforms.spread.value.image;
        const box=list.getBoundingClientRect(),paper=document.querySelector('.lib-spread').getBoundingClientRect();
        const lo=Math.floor((box.top-paper.top)*canvas.height/paper.height);
        const hi=Math.ceil((box.bottom-paper.top)*canvas.height/paper.height);
        const {data}=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height);
        let inside=0,outside=0;
        for(let p=0;p<data.length;p+=4){
          if(data[p]<200||data[p+1]>100||data[p+2]<210)continue;
          const y=Math.floor(p/(4*canvas.width));
          if(y>=lo&&y<=hi)inside++;
          else outside++;
        }
        return {inside,outside};
      }finally{ink.release();}
    });
    assert.ok(proof.inside>50,'no printed marks on '+width);
    assert.equal(proof.outside,0,'ink outside the list on '+width);
  }
});

test('short landscape gallery plans leave space for six choices and the full names alongside', {timeout:35_000},async t=>{
  const {page,click}=await library(t,1,{width:568,height:320});
  await page.evaluate(async()=>{
    const {saveGallery}=await import('/services/treeBankStore.ts');
    for(const name of ['Agreement','Binding','Control','Islands','Clitics','Comparatives','Raising'])await saveGallery(name);
  });
  await click('Open catalogue');
  await click('Galleries');
  for(const [width,height] of [[568,320],[640,360],[844,390],[932,430]]){
    await page.setViewportSize({width,height});
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    const boxes=await page.locator('.lib-directory').evaluate(el=>{
      const left=el.querySelector('.lib-plan').getBoundingClientRect();
      const right=el.querySelector('.lib-room-list').getBoundingClientRect();
      const hits=Array.from(el.querySelectorAll('.lib-plan [role="button"]'),item=>item.getBoundingClientRect().height);
      return {size:Math.min(...hits),separate:left.right<right.left,rows:right.height};
    });
    assert.ok(boxes.size>=24&&boxes.separate&&boxes.rows>=130,width+'px gallery plan '+JSON.stringify(boxes));
  }
  await page.keyboard.press('/');
  await page.getByRole('searchbox',{name:'Find a tree'}).waitFor({timeout:2000});
  assert.equal(await page.evaluate(()=>document.activeElement.getAttribute('aria-label')),'Find a tree');
});

test('Next gallery follows catalogue order through the passage and wraps to the first room', {timeout:50_000}, async t=>{
  const {page,click}=await library(t);
  await click('Explore library');
  await click('Next gallery');
  await page.locator('.lib[data-mode=gallery]').waitFor();
  assert.equal(await page.getByRole('status').filter({hasText:'All trees'}).count(),0);
  await page.evaluate(async()=>{
    const {saveGallery}=await import('/services/treeBankStore.ts');
    await saveGallery('Clitics');
    await saveGallery('Agreement');
  });
  await click('Open catalogue');
  await click('Galleries');
  await page.getByRole('button',{name:'Browse Agreement',exact:true}).waitFor();
  await click('Close catalogue');
  for(const title of ['Agreement','Clitics','All trees']){
    await click('Explore library');
    const next=page.getByRole('button',{name:'Next gallery',description:title,exact:true});
    assert.equal(await next.count(),1,'the route should announce the room on the other side');
    const room=page.getByRole('dialog',{name:'The Library'}).getByText(title,{exact:true});
    assert.equal(await room.isVisible(),false);
    await click('About the next gallery');
    assert.ok(await room.isVisible(),'the open guide note should name the room on the other side');
    await click('Next gallery');
    const arrival=page.getByRole('status').filter({hasText:title});
    await arrival.waitFor({timeout:4000});
    await click('Open catalogue');
    assert.equal(await page.locator('.lib-list-heading h2').innerText(),title);
    assert.equal(await arrival.count(),0,'the room name appears twice on the open catalogue');
    await click('Close catalogue');
    assert.equal(await arrival.count(),0,'closing the book replayed the old arrival');
  }
});

test('the lower passage reaches deleted books beyond the first full hexagon and wraps downstairs', {timeout:50_000},async t=>{
  const {page,click}=await library(t);
  const {SLOTS,slotAt,spinePosition,fieldOfView}=await import('../../components/library/scene/architecture.ts');
  await page.evaluate(async count=>{
    // Import once so filling a room doesn't force 640 separate redraws.
    const {backup,restore,editBooks}=await import('/services/treeBankStore.ts');
    const {checksum}=await import('/services/libraryFiles.ts');
    const {contents}=JSON.parse(await backup());
    const {sha256,...original}=contents.works[0];
    contents.works=await Promise.all(Array.from({length:count},async (_,i)=>{
      const date=new Date(Date.UTC(2026,10,24-i)).toISOString();
      const work={...original,id:'copy-'+i,createdAt:date,updatedAt:date};
      return {...work,sha256:await checksum(work)};
    }));
    await restore(JSON.stringify({contents,sha256:await checksum(contents)}));
    await editBooks([original.id,...contents.works.map(w=>w.id)],{removed:true});
    await editBooks([contents.works.at(-1).id],{title:'The next hexagon'});
  },SLOTS);
  await click('Explore library');
  await click('Spiral stair');
  await click('Down to Recently deleted');
  const {ARRIVAL}=await import('../../components/library/scene/route.ts');
  const {PerspectiveCamera,Vector3}=await import('three');
  const canvas=page.locator('canvas.lib-world');
  const {width,height}=await canvas.boundingBox();
  const eye=new PerspectiveCamera(fieldOfView(width/height),width/height);
  eye.position.copy(ARRIVAL);
  eye.rotation.y=ARRIVAL.yaw;
  eye.updateMatrixWorld();
  const {x,y}=new Vector3().copy(spinePosition(slotAt(0))).project(eye);
  for(const title of ['The next hexagon',sentence]){
    await click('Explore library');
    await click('Next gallery');
    await canvas.click({position:{x:(1+x)*width/2,y:(1-y)*height/2}});
    await page.getByRole('button',{name:'Restore',exact:true}).waitFor({timeout:4000});
    assert.equal(await page.getByRole('button',{name:'Edit title'}).innerText(),title);
    await click('Put back');
  }
});

test('the guide keeps every route visible in landscape, and its landmarks work by touch and keyboard', {timeout:50_000}, async t=>{
  const {page,click,button}=await library(t,1,{width:568,height:320},{},bundle,{hasTouch:true});
  await page.evaluate(async()=>{
    const {editBooks,saveGallery}=await import('/services/treeBankStore.ts');
    await editBooks(['book-0'],{removed:true});
    await saveGallery('A-bar dependencies');
  });
  await click('Explore library');
  const guide=page.getByRole('dialog',{name:'The Library'});
  const destinations=guide.getByRole('button').filter({has:page.locator('.lib-landmark')});
  assert.equal(await destinations.count(),5);
  assert.match(await button('Spiral stair').innerText(),/Recently deleted/);
  const copyNote=button('About the copying closet');
  assert.equal(await copyNote.count(),1);
  // Keyboard first: for a moment after a tap, Chrome can drop a Space press.
  await copyNote.focus();
  await page.keyboard.press('Space');
  assert.ok(await guide.getByText(/blank note/).isVisible(),'Space should open the focused note');
  await page.keyboard.press('Escape');
  assert.ok(await guide.isVisible());
  assert.equal(await copyNote.getAttribute('aria-expanded'),'false');
  const nextNote=button('About the next gallery');
  const nextName=guide.getByText('A-bar dependencies',{exact:true});
  assert.equal(await nextName.isVisible(),false,'the next gallery name belongs in its note');
  await nextNote.tap();
  assert.ok(await nextName.isVisible());
  assert.equal(await nextNote.getAttribute('aria-expanded'),'true');
  await nextNote.tap();
  assert.equal(await nextName.isVisible(),false);
  for(const [width,height] of [[568,320],[320,560],[390,844],[960,760]]){
    await page.setViewportSize({width,height});
    for(const state of ['open','closed']){
      await copyNote.tap();
      assert.equal(await guide.getByText(/blank note/).isVisible(),state==='open');
      const overflow=await guide.evaluate(el=>[el.scrollWidth-el.clientWidth,el.scrollHeight-el.clientHeight]);
      assert.deepEqual(overflow,[0,0],`hidden routes at ${width} by ${height} with note ${state}`);
    }
  }
  await button('The well').focus();
  await page.keyboard.press('Enter');
  await click('Look up');
  await click('Look down');
  await click('Step back');
  await page.setViewportSize({width:320,height:560});
  await click('Explore library');
  await guide.locator('img').evaluate(img=>img.decode());
  await copyNote.tap();
  await button('About the spiral stair').tap();
  assert.equal(await copyNote.getAttribute('aria-expanded'),'false');
  assert.ok(await guide.getByText(/restore deleted/).isVisible());
  for(const name of ['The well','Copying closet','Mirror & backups','Spiral stair','Next gallery']){
    const covered=await button(name).evaluate(owner=>{
      return ['.lib-landmark','circle'].some(target=>{
        const r=owner.querySelector(target).getBoundingClientRect();
        return document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)?.closest('button')!==owner;
      });
    });
    assert.equal(covered,false,name);
  }
  const spot=await button('Spiral stair').locator('circle').boundingBox();
  await page.touchscreen.tap(spot.x+spot.width/2,spot.y+spot.height/2);
  await button('Down to Recently deleted').waitFor({timeout:6000});
  await click('Explore library');
  await page.keyboard.press('Escape');
  assert.equal(await button('Explore library').evaluate(el=>document.activeElement===el),true);
});

test('the same stair has the same light and railings when the reader crosses a floor', {timeout:45_000},async t=>{
  const browser=await chromium.launch({headless:true,args:launchArgs});
  t.after(()=>browser.close());
  const page=await browser.newPage();
  await page.goto(server.url);
  const comparisons=await page.evaluate(async()=>{
    const {makeWorld,setView}=await import('/components/library/scene/world.ts');
    const {LEVEL,ROOM}=await import('/components/library/scene/architecture.ts');
    const {spiral}=await import('/components/library/scene/route.ts');
    const world=await makeWorld(document.createElement('canvas'));
    const gl=world.renderer.getContext();
    const w=420,h=320;
    const paint=view=>{
      setView(world.camera,view);
      world.paint();
      const pixels=new Uint8Array(w*h*4);
      gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
      return pixels;
    };
    const results=[];
    try{
      world.resize(w,h,1);
      world.materials.uniforms.redRoom.value=.41;
      // Freeze the eye and the colour of the room. Only the origin of
      // the repeated architecture moves at the middle of the journey.
      for(const side of [-1,1])for(const direction of [-1,1]){
        const p=spiral(side,direction,'passage').sample(.5);
        const a=paint(p),b=paint({...p,y:p.y-direction*LEVEL,z:p.z+(direction-side)*ROOM/2});
        let changed=0,lit=0;
        for(let i=0;i<a.length;i+=4){
          if(a[i]>75)lit++;
          if(Math.abs(a[i]-b[i])+Math.abs(a[i+1]-b[i+1])+Math.abs(a[i+2]-b[i+2])>30)changed++;
        }
        results.push({side,direction,lit:lit/(w*h),changed:changed/(w*h),error:gl.getError()});
      }
      return results;
    }finally{world.dispose();}
  });
  for(const result of comparisons){
    assert.equal(result.error,0);
    assert.ok(result.lit>.02,'missing stair '+JSON.stringify(result));
  }
  // Allow isolated subpixel differences on distant balusters.
  assert.deepEqual(comparisons.filter(r=>r.changed>.001),[]);
});
