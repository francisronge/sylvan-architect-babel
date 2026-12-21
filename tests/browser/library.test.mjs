import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { normalizeParseBundle } from '../../server/babelParser/parseNormalization.js';
import { startBrowserTestServer } from '../helpers/browserTestServer.mjs';
import { contrast } from '../helpers/contrast.mjs';

process.env.BABEL_APP = 'public';
const root = fileURLToPath(new URL('../../', import.meta.url));
const saved = JSON.parse(await readFile(new URL('../../fixtures/normalized/what-did-mia-see.xbar.json', import.meta.url), 'utf8'));
const sentence = 'What did Mia see?';
function exampleBundle(sentence,derivationStages,framework='minimalism'){
  return JSON.parse(JSON.stringify({
    ...normalizeParseBundle({analyses:[{derivationStages}]},framework,sentence,'gpt',true),sentence,
  }));
}
const bundle = exampleBundle(sentence,saved.analyses[0].derivationStages);

async function readExport(file) {
  if (process.env.BABEL_BROWSER_EVIDENCE) {
    const dir = join(process.env.BABEL_BROWSER_EVIDENCE, 'library-exports');
    await mkdir(dir, { recursive: true });
    await file.saveAs(join(dir, file.suggestedFilename()));
  }
  return readFile(await file.path());
}

// All cases exercise the same public app. Reuse Vite's compilation cache
// while keeping each browser, IndexedDB and WebGL context independent.
let server;
test.before(async()=>{server=await startBrowserTestServer({root});});
test.after(async()=>{await server?.close();});

async function library(t, count = 1, viewport = {width: 960, height: 760}, launch = {}, example = bundle, {onRequest, init, ...context} = {}) {
  const browser = await chromium.launch({headless:true,args:['--enable-unsafe-swiftshader'],...launch});
  t.after(() => browser.close());
  const profile = await browser.newContext({viewport,reducedMotion:'reduce',...context});
  if(onRequest)profile.on('request',onRequest);
  if(init)await profile.addInitScript(init);
  const page = await profile.newPage();
  const errors = [];
  profile.on('weberror', e => errors.push(e.error().message));
  await profile.route('**/api/**', route => { errors.push(route.request().url()); return route.abort(); });
  t.after(() => assert.deepEqual(errors, []));
  const button = name => page.getByRole('button', {name,exact:true}).first();
  const click = name => button(name).click({timeout:6000});
  await page.goto(server.url);
  await page.evaluate(async ({bundle,count}) => {
    const {saveTreeBankEntry,editBooks} = await import('/services/treeBankStore.ts');
    for (let i = 0; i < count; i++) {
      const date = new Date(Date.UTC(2026,10,25-i)).toISOString();
      const id = 'book-' + i;
      await saveTreeBankEntry({id,bundle,sentence:bundle.sentence,framework:bundle.analyses[0].provenance?.framework??'minimalism',activeParseIndex:0,createdAt:date,updatedAt:date});
      if(i) await editBooks([id], {title:'Question ' + i});
    }
  }, {bundle:example,count});
  await page.reload();
  await click('Tree Bank, ' + count + ' saved');
  await page.locator('.lib[data-engine=scene]').waitFor();
  return {page,button,click,browser};
}

function coverHeight(page) {
  const canvas = page.locator('canvas.lib-world');
  // Read the actual crimson leather. A repainted lamp or header cannot
  // count as motion of the book.
  return async () => page.evaluate(async src => {
    const image = new Image();
    image.src = src;
    await image.decode();
    const strip = document.createElement('canvas');
    strip.width = 60;
    strip.height = image.height;
    const ctx = strip.getContext('2d');
    ctx.drawImage(image, 30 - image.width / 2, 0);
    const {data} = ctx.getImageData(0,0,strip.width,strip.height);
    let total = 0, sum = 0;
    for(let i = 0; i < data.length; i += 4) {
      if (data[i] > 66 && data[i] > 2.8 * data[i+1] && data[i] > 2.25 * data[i+2]) {
        sum += Math.floor(i / (4 * strip.width));
        total++;
      }
    }
    if (total < 1000) throw new Error('Missing catalogue cover.');
    return sum / total;
  }, 'data:image/png;base64,'+(await canvas.screenshot()).toString('base64'));
}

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
  const browser=await chromium.launch({headless:true,args:['--enable-unsafe-swiftshader']});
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
  const browser=await chromium.launch({headless:true,args:['--enable-unsafe-swiftshader']});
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
  const browser=await chromium.launch({headless:true,args:['--enable-unsafe-swiftshader']});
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
  const browser=await chromium.launch({headless:true,args:['--enable-unsafe-swiftshader']});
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

test('hold a green spine to preview its title, slide to a neighbour, and release without taking a book', {timeout:45_000},async t=>{
  const {page}=await library(t,6,{width:390,height:844},{},bundle,{hasTouch:true,isMobile:true});
  const world=page.locator('.lib-world');
  const box=await world.boundingBox();
  const hint=page.locator('.lib-hint');
  const client=await page.context().newCDPSession(page);
  const point=u=>({x:Math.round(box.x+u*box.width),y:Math.round(box.y+.54*box.height)});
  const touch=(type,p)=>client.send('Input.dispatchTouchEvent',{type,touchPoints:p?[p]:[]});
  const left=point(.237),right=point(.762);
  // A touch should catch the gilt before there is a title. Freeze the
  // clock so taking a screenshot on a slow GPU cannot trigger a hold.
  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now()+1500));
  const binding=()=>page.screenshot({clip:{x:left.x-3,y:left.y-12,width:6,height:20}});
  const idle=await binding();
  await touch('touchStart',left);
  await page.clock.runFor(110);
  assert.equal(await hint.isVisible(),false);
  assert.ok(!idle.equals(await binding()),'the touched spine gave no feedback before the title');
  await page.clock.resume();
  await hint.waitFor({state:'visible',timeout:2500});
  assert.equal(await hint.innerText(),sentence);
  const label=await hint.boundingBox();
  assert.ok(label.y+label.height<left.y-20&&label.x>=0&&label.x+label.width<=390,'keep the name clear of the finger');
  await touch('touchMove',right);
  await hint.filter({hasText:'Question 1'}).waitFor({timeout:2200});
  await touch('touchEnd');
  await hint.waitFor({state:'hidden'});
  assert.equal(await world.evaluate(c=>c.closest('.lib').dataset.mode),'gallery');
  await touch('touchStart',left);
  await hint.waitFor({state:'visible',timeout:2500});
  await touch('touchCancel');
  await hint.waitFor({state:'hidden'});
  await page.touchscreen.tap(left.x,left.y);
  await page.getByRole('region',{name:sentence,exact:true}).waitFor({timeout:4500});
});

async function selectCopyLabel(page,label,touch=false){
  const original=await label.boundingBox();
  if(touch)await label.tap();
  else await label.click();
  await page.getByRole('button',{name:'Rename',exact:true}).waitFor();
  const overlayHeight=await page.locator('.ann-selection').evaluate(ring=>{
    const text=document.createRange();
    text.selectNodeContents(ring);
    return text.getBoundingClientRect().height;
  });
  const selected=await label.boundingBox();
  assert.ok(selected.height===original.height && selected.width===original.width && overlayHeight<=original.height,
    'selecting a label must not enlarge its text over nearby syntax');
}

test('a reader can carry a saved book to the copying closet, return it untouched or keep a separate copy', {timeout:80_000}, async t => {
  const {page,click,button} = await library(t);
  const read = async () => {
    await click('Open catalogue');
    await click('Read ' + sentence);
    await page.locator('.lib-tree .lib-impression svg').waitFor();
  };
  await read();
  await click('Add a note');
  await page.getByRole('textbox',{name:'Note'}).fill('Private margin');
  await click('Save note');
  await button('Edit note').waitFor();
  await click('Make a copy');
  const keep=button('Copy and edit');
  await keep.waitFor({timeout:8000});
  assert.equal(await page.getByRole('combobox',{name:'Analysis'}).count(),0);
  assert.equal(await button('Put it back').isVisible(),true);
  assert.equal(await page.locator('.lib').getAttribute('data-mode'),'copy');
  assert.equal(await page.locator('.lib-folio').count(),0);
  assert.equal(await page.locator('.lib-world').evaluate(el=>el.getContext('webgl2').getError()),0);
  await page.keyboard.press('Escape');
  await button('Open catalogue').waitFor({timeout:5000});
  assert.equal(await page.evaluate(async()=> (await (await import('/services/treeBankStore.ts')).library()).entries.length),1);
  await read();
  await click('Make a copy');
  await click('Copy and edit');
  await button('Done').waitFor();
  const graphic=page.locator('svg[data-babel-tree][data-babel-rendered-step]');
  await graphic.waitFor();
  const slider=page.getByRole('slider',{name:'Replay frame'});
  assert.equal(await slider.inputValue(),await slider.getAttribute('max'));
  assert.ok(await button('Replay').isVisible(),'the finished tree opens paused');
  const top=graphic.locator('.node-group .category-label').first();
  const before=await top.innerText().catch(()=>top.textContent());
  await selectCopyLabel(page,top);
  await click('Rename');
  assert.ok(await button('Apply').isDisabled(),'an unchanged label should not add a version');
  await page.getByRole('textbox',{name:'Label',exact:true}).fill('My CP');
  await click('Apply');
  await top.filter({hasText:'My CP'}).waitFor();
  await click('Undo');
  await top.filter({hasText:before}).waitFor();
  await click('Redo');
  await top.filter({hasText:'My CP'}).waitFor();
  await top.click();
  await click('Add a relation');
  await click('Agree');
  const [goal]=await page.getByRole('combobox',{name:'Choose goal'}).selectOption({index:1});
  await click('Done');
  await click('Keep editing');
  assert.equal(await page.getByRole('combobox',{name:'Change goal'}).inputValue(),goal,
    'a participant choice is already an edit before any features are typed');
  await click('Done');
  await click('Discard');
  await button('Edit copy').waitFor();
  assert.equal(await page.evaluate(async()=> (await (await import('/services/treeBankStore.ts')).library()).entries.length),2);
  await click('Tree Bank, 2 saved');
  await page.locator('.lib-tree .category-label,.lib-tree text').filter({hasText:'My CP'}).first().waitFor();
  await button('Add a note').waitFor({timeout:5000});
  await click('Replay');
  await button('Edit copy').waitFor();
  await top.filter({hasText:'My CP'}).waitFor();
  await click('Tree Bank, 2 saved');
  await button('Catalogue').waitFor();
  await click('Catalogue');
  await click('Read ' + sentence);
  assert.equal(await button('Edit note').innerText(),'Private margin');
});

async function scopeReadings(){
  const example=JSON.parse(await readFile(new URL('../../fixtures/showcase/scope-ellipsis-coordination.json',import.meta.url),'utf8')).cases[0];
  return JSON.parse(JSON.stringify({...normalizeParseBundle({analyses:example.analyses},'minimalism',
    example.sentence,'gpt',true,{inputTokens:example.inputTokens}),sentence:example.sentence}));
}

test('a phone copy keeps editing controls reachable alongside the analysis picker and isolates each reading', {timeout:55_000},async t=>{
  const readings=await scopeReadings();
  const {page,button,click}=await library(t,1,{width:390,height:844},{},readings,{isMobile:true,hasTouch:true});
  await click('Open catalogue');
  await click('Read '+readings.sentence);
  await page.locator('.lib-tree .lib-impression svg').waitFor();
  await click('Make a copy');
  await page.getByRole('combobox',{name:'Analysis',exact:true}).selectOption({label:'All analyses'});
  await click('Copy and edit');
  const tap=name=>button(name).tap({timeout:6000});
  const label=page.locator('svg[data-babel-tree] .node-group .category-label').first();
  await selectCopyLabel(page,label,true);
  await label.tap();
  await button('Rename').waitFor({state:'hidden',timeout:1600});
  await tap('More edits');
  await page.getByRole('heading',{name:'Edit copy',exact:true}).waitFor();
  await tap('Name analysis');
  await page.getByRole('textbox',{name:'Analysis 1'}).fill('My first reading');
  await tap('Apply');
  await button('Parse 1 of 2, choose a parse').filter({hasText:'My first reading'}).waitFor();
  await tap('Next parse');
  await tap('More edits');
  await tap('Edit source');
  const source=page.getByRole('textbox',{name:'Source JSON'});
  const whole=JSON.parse(await source.inputValue());
  assert.deepEqual(whole.workspaceForest,readings.analyses[1].derivationStages.at(-1).workspaceForest);
  await source.focus();
  await keyboardViewport(page,425,1,80);
  for(const field of [source,button('Apply')]){
    const b=await field.boundingBox();
    assert.ok(b.y>=80 && b.y+b.height<=505,'source controls must stay above the keyboard');
  }
  await keyboardViewport(page,0);
  await source.fill('{');
  await page.getByRole('alert').filter({hasText:'Check the JSON'}).waitFor();
  assert.ok(await button('Apply').isDisabled());
  await tap('Previous parse');
  await tap('Keep editing');
  assert.equal(await source.inputValue(),'{');
  await tap('Previous parse');
  await tap('Discard');
  await button('Parse 1 of 2, choose a parse').filter({hasText:'My first reading'}).waitFor();
  await tap('More edits');
  await tap('Name analysis');
  await page.getByRole('textbox',{name:'Analysis 1'}).fill('');
  await tap('Apply');
  await button('Parse 1 of 2, choose a parse').filter({hasNotText:'My first reading'}).waitFor();
  await tap('Undo');
  await button('Parse 1 of 2, choose a parse').filter({hasText:'My first reading'}).waitFor();
  await tap('Done');
  await tap('Edit copy');
  await tap('Next parse');
  const saved=await page.evaluate(async()=>{
    const bank=await import('/services/treeBankStore.ts');
    const {entries}=await bank.library();
    return (await bank.loadTreeBankEntry(entries.find(e=>e.id!=='book-0').id)).bundle.analyses;
  });
  assert.equal(saved[0].annotation.name,'My first reading');
  assert.deepEqual(saved[1].derivationStages,readings.analyses[1].derivationStages);
  assert.equal(saved[1].annotation.name,undefined);
});

async function copyWithNote(t,phone){
  const {page,button,click}=await library(t,1,phone?{width:390,height:844}:{width:1210,height:840},{},bundle,
    {isMobile:phone,hasTouch:phone});
  const activate=el=>phone?el.tap():el.click();
  await click('Open catalogue');
  await click('Read '+sentence);
  await page.locator('.lib-tree .lib-impression svg').waitFor();
  await click('Make a copy');
  await click('Copy and edit');
  const graphic=page.locator('svg[data-babel-tree][data-babel-rendered-step]');
  const root=graphic.locator('.node-group .category-label').first();
  await root.waitFor();
  await activate(button('Add note'));
  await activate(root);
  const editor=page.getByRole('region',{name:'Add note'});
  const field=editor.getByRole('textbox');
  const empty=await field.boundingBox();
  if(phone){
    const card=await editor.boundingBox();
    assert.ok(card.width<=page.viewportSize().width*.6,'leave room beside the note to see the tree on a phone');
  }
  await field.fill('Why here?\nCompare the two readings.');
  const expanded=await field.boundingBox();
  assert.ok(expanded.height>empty.height,'a note starts with one line and grows with its text');
  assert.equal(expanded.x,empty.x,'wrapping should not move the note editor across the tree');
  await field.fill('Why here?');
  assert.equal((await field.boundingBox()).height,empty.height,'removing a line returns the space to the tree');
  await activate(editor.getByRole('button',{name:'Add note'}));
  const note=graphic.getByRole('img',{name:'Why here?'}).locator('text').first();
  await note.waitFor();
  const typeSize=label=>label.evaluate(text=>parseFloat(getComputedStyle(text).fontSize)*text.getScreenCTM().a);
  const word=graphic.locator('.terminal-label').first();
  const [noteSize,wordSize]=await Promise.all([typeSize(note),typeSize(word)]);
  const ratio=noteSize/wordSize;
  assert.ok(ratio>=1.05 && ratio<=1.1,`a note should read slightly larger than its tree’s words (got ${ratio}×)`);
  return {page,button,root,note};
}

test('one click selects a note for Delete or Backspace without intercepting text edits', {timeout:45_000},async t=>{
  const {page,button,note}=await copyWithNote(t,false);
  for(const key of ['Delete','Backspace']){
    await note.click();
    await page.keyboard.press(key);
    await note.waitFor({state:'detached',timeout:3000});
    await button('Undo').click();
    await note.waitFor();
  }
  await note.click();
  const left=await button('Resize from left').boundingBox();
  const right=await button('Resize from right').boundingBox();
  const ink=await note.boundingBox();
  assert.ok(right.x-left.x<ink.width+3*ink.height,'a short note should hug its text');
  await note.click();
  const text=page.getByRole('textbox',{name:'Note text'});
  await text.fill('Why here?');
  await text.press('!');
  assert.equal(await text.inputValue(),'Why here?!');
  await text.press('Backspace');
  assert.equal(await text.inputValue(),'Why here?');
  assert.ok(await button('Apply').isDisabled());
  await button('Close').click();
  assert.equal(await page.getByRole('alertdialog').count(),0,'returning to the original text leaves no unsaved draft');
  assert.ok(await note.isVisible());
});

test('two tree notes remain individually readable and can be hidden separately', {timeout:45_000},async t=>{
  const {page,button,note}=await copyWithNote(t,false);
  const question='Which word is pronounced here?';
  await button('Add note').click();
  const word=await page.locator('svg[data-babel-tree] .terminal-label').last().boundingBox();
  await page.mouse.click(word.x+word.width/2,word.y+word.height/2);
  await page.getByRole('textbox',{name:'Note text'}).fill(question);
  await page.getByRole('region',{name:'Add note'}).getByRole('button',{name:'Add note'}).click();
  const second=page.getByRole('img',{name:question});
  await second.waitFor();
  await button('Notes').click();
  const list=page.getByRole('region',{name:'Notes'});
  const first=list.getByText('Why here?',{exact:true}),next=list.getByText(question,{exact:true});
  await first.waitFor();
  for(const entry of [first,next]) {
    assert.ok(await entry.evaluate(el=>el.scrollWidth<=el.clientWidth && el.scrollHeight<=el.clientHeight),
      'each short question fits in the Notes menu');
  }
  await button('Hide note 2').click();
  await second.waitFor({state:'detached'});
  assert.ok(await note.isVisible());
  await button('Notes').click();
  await button('Show note 2').click();
  await second.waitFor();
});

test('dragging a note across a phone moves it the full distance and tapping it after Done lets you delete it', {timeout:45_000},async t=>{
  const {page,button,root,note}=await copyWithNote(t,true);
  const start=await note.boundingBox(),tree=await root.boundingBox();
  const x=start.x+start.width/2,y=start.y+start.height/2;
  const dy=y<280?68:-68;
  const client=await page.context().newCDPSession(page);
  const touch=(type,p)=>client.send('Input.dispatchTouchEvent',{type,touchPoints:p?[p]:[]});
  await touch('touchStart',{x,y});
  for(let i=1;i<=8;i++)await touch('touchMove',{x,y:y+dy*i/8});
  const endY=start.y+dy;
  await page.waitForFunction(y=>Math.abs(document.querySelector('[data-note-text]')?.getBoundingClientRect().y-y)<2,endY);
  const released=await note.evaluateHandle(text=>{
    const svg=text.ownerSVGElement;
    const positions=[];
    const observer=new MutationObserver(()=>{
      positions.push(svg.querySelector('[data-note-text]')?.getBoundingClientRect().y);
    });
    observer.observe(svg,{subtree:true,childList:true});
    return ()=>{observer.disconnect();return positions;};
  });
  await touch('touchEnd');
  await client.detach();
  await button('Delete note').waitFor();
  const positions=await released.evaluate(read=>read());
  assert.ok(positions.every(y=>Math.abs(y-endY)<2),'the note snapped back while saving');
  assert.ok(Math.abs((await note.boundingBox()).y-endY)<2);
  assert.ok(Math.abs((await root.boundingBox()).y-tree.y)<2);
  await button('Undo').tap();
  await page.waitForFunction(y=>Math.abs(document.querySelector('[data-note-text]')?.getBoundingClientRect().y-y)<2,start.y);
  await button('Done').tap();
  await note.tap({timeout:3000});
  const remove=button('Delete note');
  await remove.waitFor({timeout:3000});
  assert.match(await remove.innerText(),/Delete/);
  const action=await remove.boundingBox();
  assert.ok(Math.abs(action.y+action.height/2-y)<95,'Delete should sit beside the note');
  // The pointer grip must leave the small note itself available for a second tap.
  await note.tap({timeout:3000});
  await page.getByRole('textbox',{name:'Note text'}).waitFor({timeout:3000});
  await button('Close').tap();
  await note.tap({timeout:3000});
  await remove.tap();
  await note.waitFor({state:'detached'});
  await button('Undo').tap();
  await note.waitFor();
  await button('Done').tap();
  await button('Tree Bank, 2 saved').tap();
  const printed=page.locator('.lib-tree .lib-impression [data-note-text]').first();
  await printed.waitFor();
  const box=await printed.evaluate(el=>el.getBoundingClientRect().toJSON());
  await page.touchscreen.tap(box.x+box.width/2,box.y+box.height/2);
  const {size,visible}=await printed.evaluate(el=>{
    const r=el.getBoundingClientRect();
    const view=el.closest('.lib').getBoundingClientRect();
    return {size:parseFloat(getComputedStyle(el).fontSize)*el.getScreenCTM().d,
      visible:r.left>=view.left && r.right<=view.right && r.top>=view.top && r.bottom<=view.bottom};
  });
  assert.ok(visible,'the magnified note should stay in view');
  assert.ok(size>=11,`tapping the printed note should bring its text into reading range (got ${size}px)`);
});

test('the copying closet changes the second book and saves just the selected reading', {timeout:70_000},async t=>{
  const readings=await scopeReadings();
  const {page,click,button}=await library(t,1,{width:1100,height:800},{},readings);
  await click('Open catalogue');
  await click('Read '+readings.sentence);
  await page.locator('.lib-tree .lib-impression svg').waitFor();
  await click('Make a copy');
  const keep=button('Copy and edit');
  await keep.waitFor();
  const choose=page.getByRole('combobox',{name:'Analysis'});
  await choose.waitFor({timeout:4000});
  const pages=async()=>{
    const canvas=page.locator('.lib-world');
    const {x,y,width,height}=await canvas.boundingBox();
    const clip={x,y:y+height*.4,width:width/2,height:height*.43};
    return [await page.screenshot({clip}),await page.screenshot({clip:{...clip,x:x+width/2}})];
  };
  const [original,initial]=await pages();
  await choose.selectOption('1');
  await keep.click({trial:true});
  const [left,right]=await pages();
  assert.ok(original.equals(left),'the original book changed');
  assert.ok(!initial.equals(right),'the new book still shows the first reading');
  const description=page.getByRole('status').filter({hasText:readings.analyses[1].derivationStages.at(-1).statement});
  assert.equal(await description.count(),1,'the completed second reading should be announced');
  assert.match(await description.ariaSnapshot(),/4 stages/);
  await choose.selectOption({label:'All analyses'});
  await keep.click({trial:true});
  assert.equal(await description.count(),0,'the individual reading is no longer selected');
  assert.ok(initial.equals((await pages())[1]),'the full copy should open at the original reading');
  await choose.selectOption('1');
  await click('Copy and edit');
  await button('Done').waitFor();
  await click('Tree Bank, 2 saved');
  await page.getByRole('region',{name:/Copy of .*Parse 2/}).waitFor();
  await page.locator('.lib-tree .lib-impression svg').waitFor();
  const books=await page.evaluate(async()=>{
    const bank=await import('/services/treeBankStore.ts');
    const {entries}=await bank.library();
    const copy=entries.find(e=>e.id!=='book-0');
    return Promise.all([copy.id,'book-0'].map(async id=>(await bank.loadTreeBankEntry(id)).bundle.analyses));
  });
  const {annotation,...copied}=books[0][0];
  assert.ok(annotation);
  assert.deepEqual([[copied,...books[0].slice(1)],books[1]],[[readings.analyses[1]],readings.analyses]);
  await click('Replay');
  await page.locator('svg[data-babel-tree][data-babel-rendered-step]').waitFor();
});

test('a failed copy leaves the selector and both ways out clear on a phone', {timeout:45_000},async t=>{
  const readings=await scopeReadings();
  const {page,click,button}=await library(t,1,{width:390,height:695},{},readings,{isMobile:true,hasTouch:true});
  await click('Open catalogue');
  await click('Read '+readings.sentence);
  await page.locator('.lib-tree .lib-impression svg').waitFor();
  await click('Make a copy');
  const keep=button('Copy and edit');
  await keep.waitFor();
  await page.evaluate(async()=>{await (await import('/services/treeBankStore.ts')).editBooks(['book-0'],{removed:true});});
  await keep.click();
  const alert=page.getByRole('alert').filter({hasText:/original is no longer/});
  await alert.waitFor({timeout:4000});
  for(const [width,height] of [[390,695],[667,375]]){
    await page.setViewportSize({width,height});
    const box=await alert.boundingBox();
    assert.ok(box.y>=0&&box.y+box.height<=height);
    for(const control of [page.getByRole('combobox',{name:'Analysis'}),button('Put it back'),keep]){
      const r=await control.boundingBox();
      assert.ok(r.y+r.height<=box.y||r.y>=box.y+box.height,'the alert covered a copy control at '+width);
    }
  }
  await button('Put it back').tap();
  await button('Open catalogue').waitFor();
});

test('a close-up stays on the same ink when the 3D room arrives or loses its context', {timeout:45_000},async t=>{
  const {page,click}=await library(t,1,{width:390,height:844},{},bundle,{isMobile:true,hasTouch:true});
  const loading=Promise.withResolvers();
  await page.route('**/library/hand.glb',async route=>{await loading.promise;await route.continue();});
  const word=page.locator('.lib-tree .lib-impression g[data-node-group-id]>text').filter({hasText:'Mia'}).first();
  const measure=()=>word.evaluate(el=>{
    const r=el.getBoundingClientRect();
    return {x:r.x+r.width/2,y:r.y+r.height/2,height:r.height};
  });
  let original,zoomed,stop;
  try{
    await page.reload();
    await click('Tree Bank, 1 saved');
    await click('Open catalogue');
    await click('Read '+sentence);
    await word.waitFor();
    original=await measure();
    await page.touchscreen.tap(original.x,original.y);
    zoomed=await measure();
    assert.ok(zoomed.height>original.height,'the book can be studied before the room loads');
    assert.equal(await page.locator('.lib').getAttribute('data-engine'),'waiting');
    stop=await word.evaluateHandle(el=>{
      // The first 3D paint can restore a transform lost on the preceding frame.
      const frames=[];
      let id;
      function record(){
        const r=el.getBoundingClientRect();
        frames.push({x:r.x+r.width/2,y:r.y+r.height/2,height:r.height});
        id=requestAnimationFrame(record);
      }
      record();
      return ()=>{cancelAnimationFrame(id);return frames;};
    });
  }finally{loading.resolve();}
  await page.locator('.lib[data-engine=scene]').waitFor();
  const scene=await measure();
  await page.locator('.lib-world').evaluate(canvas=>canvas.getContext('webgl2').getExtension('WEBGL_lose_context').loseContext());
  await page.locator('.lib[data-engine=flat]').waitFor();
  const frames=await stop.evaluate(end=>end());
  for(const frame of [...frames,scene,await measure()]){
    assert.ok(Math.abs(frame.height-zoomed.height)<.5 && Math.hypot(frame.x-zoomed.x,frame.y-zoomed.y)<2,
      'the book jumped during the handoff '+JSON.stringify({zoomed,frame}));
  }
  await page.touchscreen.tap(zoomed.x,zoomed.y);
  assert.ok(Math.abs((await measure()).height-original.height)<.5,'a second tap lowers the book');
});

test('without WebGL a saved book has a green binding and the printed copy is ready immediately', {timeout:45_000},async t=>{
  const readings=await scopeReadings();
  const {page,click}=await library(t,1,undefined,{},readings);
  await page.locator('.lib-world').evaluate(canvas=>canvas.getContext('webgl2').getExtension('WEBGL_lose_context').loseContext());
  await click('Browse the catalogue');
  const binding=async()=>{
    const {x,y,width}=await page.locator('.lib-spread').boundingBox();
    return medianColour(page,await page.screenshot({clip:{x:x+width/2,y:y-13,width:20,height:3}}));
  };
  const [red,green]=await binding();
  assert.ok(red>green,'the Catalogue stays crimson');
  await click('Read '+readings.sentence);
  const tree=page.locator('.lib-tree .lib-impression svg');
  await tree.waitFor();
  const [r,g]=await binding();
  // Observe the first render, even on a machine that can print in a frame.
  await page.evaluate(()=>{
    window.blankProof=false;
    new MutationObserver(()=>{
      const panel=document.querySelector('dialog[open]');
      if(panel?.textContent.includes('Printing…'))window.blankProof=true;
    }).observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['open']});
  });
  await click('Make a copy');
  const panel=page.getByRole('dialog',{name:'Make a copy'});
  const keep=panel.getByRole('button',{name:'Copy and edit'});
  await keep.click({trial:true});
  const choose=panel.getByRole('combobox',{name:'Analysis'});
  await choose.selectOption({label:'All analyses'});
  await keep.click({trial:true});
  assert.equal(await page.evaluate(()=>window.blankProof),false,'a ready tree went back to the press');
  assert.ok(g>r,'a saved tree should be bound in green');
  const first=readings.analyses[0].finalForest[0].id;
  assert.ok(await panel.locator('[data-node-group-id="'+first+'"]').isVisible(),'show the ready proof');
  const place=await choose.boundingBox();
  await choose.selectOption('1');
  assert.deepEqual(await choose.boundingBox(),place,'the picker should not move as a new proof prints');
  await keep.click({trial:true});
  assert.match(await panel.ariaSnapshot(),/existential-wide-scope/);
  await click('Cancel');
  assert.ok(await tree.isVisible(),'cancel must leave the open book intact');
});

test('choosing a reading in the book carries its tree through the ribbons and back from Replay', {timeout:65_000},async t=>{
  const readings=await scopeReadings();
  readings.analyses[1].provenance.timestamp='2026-03-16T12:00:00Z';
  const {page,click,button}=await library(t,1,{width:390,height:844},{},readings,{isMobile:true,hasTouch:true});
  await click('Open catalogue');
  await click('Read '+readings.sentence);
  const ink=page.locator('.lib-tree .lib-impression svg');
  await ink.waitFor();
  const picker=page.getByRole('combobox',{name:'Book analysis',exact:true});
  assert.ok(await picker.isVisible(),'the phone page must show the available analyses');
  assert.match(await picker.locator('option:checked').innerText(),/1 of 2/);
  const outline=page.getByRole('region',{name:'Tree structure'});
  const first=await outline.ariaSnapshot();
  const second=readings.analyses[1].finalForest[0].id;
  await picker.evaluate(el=>{
    const record=el.closest('.lib-record');
    window.printedLabels=new Set();
    const inspect=()=>window.printedLabels.add(record.querySelector('.lib-book-analysis span').textContent+' '+
      record.querySelector('.lib-tree [data-node-group-id]')?.getAttribute('data-node-group-id'));
    inspect();
    window.watchPage=new MutationObserver(inspect);
    window.watchPage.observe(record,{childList:true,subtree:true,characterData:true});
  });
  await picker.selectOption('1');
  await ink.locator('[data-node-group-id="'+second+'"]').waitFor({timeout:6000});
  const labels=await page.evaluate(()=>{window.watchPage.disconnect();return [...window.printedLabels];});
  assert.deepEqual(labels,['Parse 1 of 2 '+readings.analyses[0].finalForest[0].id,'Parse 2 of 2 '+second],
    'a printed tree and its parse number should change together');
  assert.notEqual(await outline.ariaSnapshot(),first);
  assert.match(await page.locator('.lib-credit:visible').innerText(),/4 stages.*16 Mar 2026/);
  await picker.selectOption('0');
  assert.equal(await outline.ariaSnapshot(),first);
  await picker.selectOption('1');
  assert.ok(await ink.locator('[data-node-group-id="'+second+'"]').isVisible(),'return to the last comparison immediately');
  await page.setViewportSize({width:1100,height:800});
  await page.locator('.lib-folio:not(.is-single)').waitFor();
  assert.equal(await picker.inputValue(),'1');
  for(const action of ['Share','Export']){
    await click(action);
    const panel=page.getByRole('dialog');
    assert.equal(await panel.getByRole('combobox',{name:'Analysis'}).inputValue(),'1',action);
    await panel.getByRole('button',{name:'Close',exact:true}).click();
  }
  await click('Replay');
  await page.locator('svg[data-babel-tree][data-babel-rendered-step] [data-node-group-id]').first().waitFor();
  await page.getByRole('slider',{name:'Replay frame'}).press('End');
  await page.locator('svg[data-babel-tree] [data-node-group-id="'+second+'"]').waitFor({timeout:6500});
  await click('Tree Bank, 1 saved');
  await ink.locator('[data-node-group-id="'+second+'"]').waitFor();
  assert.equal(await picker.inputValue(),'1');
  await click('Make a copy');
  await button('Copy and edit').waitFor();
  assert.equal(await page.getByRole('combobox',{name:'Analysis',exact:true}).inputValue(),'1');
  await click('Copy and edit');
  await button('Done').waitFor();
  const result=await page.evaluate(async()=>{
    const bank=await import('/services/treeBankStore.ts');
    const {entries}=await bank.library();
    const original=await bank.loadTreeBankEntry('book-0');
    const copy=await bank.loadTreeBankEntry(entries.find(e=>e.id!=='book-0').id);
    return [original.entry.activeParseIndex,original.bundle.analyses,copy.bundle.analyses];
  });
  assert.ok(result[2][0].annotation);
  delete result[2][0].annotation;
  assert.deepEqual(result,[0,readings.analyses,[readings.analyses[1]]]);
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
  await spot('Agreement').waitFor({timeout:1800});
  await page.mouse.move(2,2);
  await spot('Comparatives').waitFor({timeout:1800});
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
  const nextNote=button('About the next gallery');
  const nextName=guide.getByText('A-bar dependencies',{exact:true});
  assert.equal(await nextName.isVisible(),false,'the next gallery name belongs in its note');
  await nextNote.tap();
  assert.ok(await nextName.isVisible());
  assert.equal(await nextNote.getAttribute('aria-expanded'),'true');
  await nextNote.tap();
  assert.equal(await nextName.isVisible(),false);
  const copyNote=button('About the copying closet');
  assert.equal(await copyNote.count(),1);
  for(const [width,height] of [[568,320],[320,560],[390,844],[960,760]]){
    await page.setViewportSize({width,height});
    for(const state of ['open','closed']){
      await copyNote.tap();
      assert.equal(await guide.getByText(/blank note/).isVisible(),state==='open');
      const overflow=await guide.evaluate(el=>[el.scrollWidth-el.clientWidth,el.scrollHeight-el.clientHeight]);
      assert.deepEqual(overflow,[0,0],`hidden routes at ${width} by ${height} with note ${state}`);
    }
  }
  await copyNote.focus();
  await page.keyboard.press('Space');
  assert.ok(await guide.getByText(/blank note/).isVisible(),'Space should open the focused note');
  await page.keyboard.press('Escape');
  assert.ok(await guide.isVisible());
  assert.equal(await copyNote.getAttribute('aria-expanded'),'false');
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
  const browser=await chromium.launch({headless:true,args:['--enable-unsafe-swiftshader']});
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

test('the writing desk itself opens the choice of an original on touch', {timeout:32_000}, async t=>{
  const {page,click,button}=await library(t,2,{width:390,height:822},{},bundle,{hasTouch:true});
  await click('Explore library');
  await click('Copying closet');
  await button('Choose a book').waitFor();
  const area=await page.locator('canvas.lib-world').boundingBox();
  await page.touchscreen.tap(area.x+.5*area.width,area.y+.65*area.height);
  await button('Copy '+sentence).waitFor({timeout:4500});
  await click('Close catalogue');
  assert.equal(await page.evaluate(async()=> (await (await import('/services/treeBankStore.ts')).library()).entries.length),2);
});

test('the empty copying closet brings the selected original straight back, and leaving the choice cancels it', {timeout:65_000}, async t => {
  const {page,button,click}=await library(t,2,{width:390,height:822});
  await click('Explore library');
  await click('Copying closet');
  await click('Choose a book');
  await click('Close catalogue');
  await click('Open catalogue');
  await click('Read Question 1');
  await button('Make a copy').waitFor({state:'visible',timeout:5000});
  await click('Put back');
  await click('Explore library');
  await click('Copying closet');
  await click('Choose a book');
  await click('Copy Question 1');
  await button('Copy and edit').waitFor({timeout:6500});
  assert.equal(await page.locator('.lib').getAttribute('data-mode'),'copy');
  assert.equal(await page.locator('.lib-folio').count(),0);
  await click('Copy and edit');
  await button('Done').waitFor();
  await click('Tree Bank, 3 saved');
  await click('Catalogue');
  await button('Read Copy of Question 1').waitFor({timeout:6000});
  assert.equal(await page.locator('.lib-title').count(),3);
  assert.deepEqual(await page.evaluate(async()=> (await (await import('/services/treeBankStore.ts')).library()).entries.map(e=>e.title).sort()),['','Copy of Question 1','Question 1']);
});

test('the eight saved book ribbons have readable names and separate finger targets in both phone orientations', {timeout:50_000},async t=>{
  const {page,click,button}=await library(t,1,{width:390,height:844},{},bundle,{isMobile:true,hasTouch:true});
  await click('Open catalogue');
  await click('Read '+sentence);
  await page.locator('.lib-impression svg').first().waitFor();
  const tabs=page.locator('.lib-ribbons button');
  const sizes=[[390,844],[320,560],[390,650],[428,926],[440,549],[768,1024],[844,390],[568,320],[667,375]];
  for(const [width,height] of sizes){
    await page.setViewportSize({width,height});
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    const issues=await tabs.evaluateAll(buttons=>buttons.flatMap(b=>{
      const box=b.getBoundingClientRect(),ink=parseFloat(getComputedStyle(b).fontSize);
      const labels=b.textContent;
      const order=[.16,.5,.84];
      const covered=order.some(x=>order.some(y=>document.elementFromPoint(box.x+x*box.width,box.y+y*box.height)?.closest('button')!==b));
      const spill=b.scrollWidth>b.clientWidth+1||b.scrollHeight>b.clientHeight+1;
      const outside=box.left<0||box.right>innerWidth+.5||box.bottom>innerHeight+.5;
      return !labels||ink<13||box.width<44||box.height<44||spill||covered||outside?
        [{labels,ink,width:box.width,height:box.height,covered,spill,outside}]:[];
    }));
    assert.equal(await tabs.count(),8);
    assert.deepEqual(issues,[],width+'×'+height+' '+JSON.stringify(issues));
    if(await page.locator('.lib-folio.is-single').count()){
      const gaps=await tabs.evaluateAll(buttons=>{
        const boxes=buttons.map(b=>b.getBoundingClientRect());
        return boxes.slice(4).map((long,i)=>{
          const short=boxes[i];
          return {space:long.top-short.bottom,offset:Math.abs(long.left+long.width/2-short.left-short.width/2)};
        });
      });
      for(const {space,offset} of gaps){
        assert.ok(space>=6&&offset>=12,'stacked ribbon ends at '+width+'×'+height+' '+JSON.stringify(gaps));
      }
    }
  }
  // A tap on the exposed end of a longer ribbon reaches only its own action.
  const move=await button('Move').boundingBox();
  await page.touchscreen.tap(move.x+move.width*.81,move.y+move.height*.55);
  await page.getByRole('dialog').getByRole('textbox',{name:'New gallery name'}).waitFor();
});

test('at 200% phone zoom the header, catalogue and book actions stay within reach', {timeout:40_000},async t=>{
  // The 393-point simulator lays out 196 CSS pixels at Safari's 200% setting.
  const {page,click,button}=await library(t,4,{width:196,height:356},{},bundle,{isMobile:true,hasTouch:true});
  async function check(){
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    const lost=await page.locator('.tree-bank-branch,.lib-ribbons button,.lib-foot button,.lib-nav button').evaluateAll(list=>list.flatMap(b=>{
      const r=b.getBoundingClientRect();
      if(!r.width)return [];
      const hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
      return r.left<-.5||r.top<-.5||r.right>innerWidth+.5||r.bottom>innerHeight+.5||!b.contains(hit)||b.scrollWidth>b.clientWidth+1
        ?[b.getAttribute('aria-label')||b.textContent]:[];
    }));
    assert.deepEqual(lost,[]);
  }
  await keyboardViewport(page,356,2);
  await check();
  await click('Open catalogue');
  await check();
  const search=page.getByRole('searchbox',{name:'Find a tree'});
  await search.tap();
  await keyboardViewport(page,179,2,35);
  const pager=await button('Next page').boundingBox();
  assert.ok(pager.y+pager.height<=214,'search pager covered by Safari keyboard');
  await search.fill('Mia');
  await keyboardViewport(page,356,2);
  await click('Read '+sentence);
  await page.locator('.lib-tree .lib-impression svg').waitFor();
  await check();
  await button('Add a note').tap();
  await keyboardViewport(page,179,2);
  const save=await button('Save note').boundingBox();
  assert.ok(save.y+save.height<=179,'Save note covered by Safari keyboard');
  await page.getByRole('textbox',{name:'Note'}).fill('Compare the lower occurrence with the matrix subject.');
  await button('Save note').tap();
  await keyboardViewport(page,356,2);
  await button('Edit title').tap();
  await page.getByRole('textbox',{name:'Title'}).fill('A long question about Mia');
  await button('Save title').tap();
  await page.setViewportSize({width:160,height:284});
  await keyboardViewport(page,284,2);
  await check();
  const tree=await button('Enlarge tree').boundingBox();
  assert.ok(tree?.height>=32,'the title and note squeezed the tree out of the book '+JSON.stringify(tree));
  await button('Put back').tap();
  await button('Open catalogue').waitFor();
});

test('a saved title, its pencil, the tree and all eight tabs stay usable on a short spread or a single leaf', {timeout:60_000}, async t=>{
  const {page,click,button}=await library(t,1,{width:844,height:390});
  await click('Open catalogue');
  await click('Read ' + sentence);
  await page.locator('.lib-tree .lib-impression svg').waitFor();
  const check=async (width,height)=>{
    await page.setViewportSize({width,height});
    await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
    const metrics=await page.evaluate(()=>{
      const $=selector=>document.querySelector(selector);
      const box=selector=>$(selector).getBoundingClientRect();
      const frame=box('.lib-world'),paper=box('.lib-spread'),heading=box('.lib-title-edit'),tree=box('.lib-tree');
      const hidden=heading.bottom-box('.lib-title-page').bottom;
      const tabs=[...document.querySelectorAll('.lib-ribbons button')].map(node=>node.getBoundingClientRect());
      const single=$('.lib-folio').classList.contains('is-single');
      const inside=tabs.every(b=>b.left>=frame.left&&b.top>=frame.top&&b.bottom<=frame.bottom+1&&b.right<=frame.right+1);
      const aligned=single?tabs.every(b=>b.top>=paper.bottom):tabs.every(b=>b.left>=paper.right&&b.top>=paper.top-4&&b.bottom<=paper.bottom+4);
      return {hidden,inside,aligned,count:tabs.length,overlap:heading.bottom-tree.top};
    });
    assert.ok(metrics.hidden<=1&&metrics.overlap<=1&&metrics.inside&&metrics.aligned&&metrics.count===8,width+'×'+height+' '+JSON.stringify(metrics));
  };
  const sizes=[[844,390],[568,320],[390,844],[320,560],[768,1024],[932,430],[1024,690],[1280,880]];
  for(const size of sizes)await check(...size);
  await click('Edit title');
  const value='Interpreting long-distance extraction across the boundaries of embedded questions '.repeat(2).trim();
  await page.getByRole('textbox',{name:'Title',exact:true}).fill(value);
  await click('Save title');
  await button('Edit title').waitFor();
  for(const size of sizes.toReversed())await check(...size);
  await click('Edit title');
  assert.equal(await page.getByRole('textbox',{name:'Title',exact:true}).inputValue(),value);
  await click('Cancel');
  await click('Add a note');
  await page.getByRole('textbox',{name:'Note',exact:true}).fill('The higher occurrence');
  await click('Save note');
  assert.equal(await button('Edit note').innerText(),'The higher occurrence');
});

test('the book, guide and press still fit without subgrid, :has or dynamic viewport units', {timeout:45_000},async t=>{
  const {page,click}=await library(t,1,{width:390,height:844});
  await page.evaluate(()=>{
    // The feature floor for the app predates all three. Drop unsupported
    // selectors and declarations before parsing so earlier fallbacks win.
    const style=[...document.querySelectorAll('style')].find(el=>el.textContent.includes('.lib-spread'));
    if(!style)throw new Error('Missing library styles.');
    style.textContent=style.textContent
      .replace(/@supports\s*\(height:\s*1dvh\)/g,'@supports (height:unsupported)')
      .replace(/[^{}]*:has\([^{}]*\)[^{}]*\{[^{}]*\}/g,'')
      .replace(/[-\w]+\s*:[^{};]*(?:subgrid|\ddvh)[^{};]*/g,'');
  });
  await click('Open catalogue');
  await click('Read '+sentence);
  await page.locator('.lib-tree .lib-impression svg').waitFor();
  const verify=async()=>{
    const issues=await page.evaluate(()=>{
      const box=selector=>document.querySelector(selector).getBoundingClientRect();
      const title=box('.lib-title-edit'),tree=box('.lib-tree'),paper=box('.lib-spread');
      const tabs=[...document.querySelectorAll('.lib-ribbons button')];
      const single=document.querySelector('.lib-folio').classList.contains('is-single');
      const errors=[];
      if(title.bottom>tree.top+1||tree.height<70)errors.push('title over the tree');
      if(tabs.length!==8||tabs.some(el=>el.scrollWidth>el.clientWidth+1))errors.push('tab text spills out');
      if(!single&&tabs.some(el=>el.getBoundingClientRect().bottom>paper.bottom+4))errors.push('tab below the book');
      return errors;
    });
    assert.deepEqual(issues,[]);
  };
  await verify();
  await page.setViewportSize({width:568,height:320});
  await page.locator('.lib-folio:not(.is-single)').waitFor();
  await verify();
  const checkPaper=async selector=>{
    await page.locator(selector).waitFor();
    assert.ok(await page.locator('dialog').evaluate(d=>d.scrollHeight<=d.clientHeight+1&&d.scrollWidth<=d.clientWidth+1),selector);
    await click('Close');
  };
  await click('Export');
  await checkPaper('.lib-export .lib-proof');
  await click('Put back');
  await click('Explore library');
  await checkPaper('.lib-atlas');
});

// Inherited motion variables make WebKit resolve the style of every path
// and letter again. Read the actual inputs in two different paper poses.
function paperPose(path){
  const ink=getComputedStyle(path);
  const inputs=Object.fromEntries([...ink].filter(k=>k.startsWith('--')).map(k=>[k,ink.getPropertyValue(k)]));
  return {inputs,transform:getComputedStyle(path.closest('.lib-folio')).transform};
}
function changedInputs(a,b){
  const inputs=new Set([...Object.keys(a.inputs),...Object.keys(b.inputs)]);
  return [...inputs].filter(name=>a.inputs[name]!==b.inputs[name]);
}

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
  const browser=await chromium.launch({headless:true,args:['--enable-unsafe-swiftshader']});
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
  const browser=await chromium.launch({headless:true,args:['--enable-unsafe-swiftshader']});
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

// Sample the shaded head against the two lit edges of the stair. A dark
// loading canvas, empty glass and the old brightly lit face all fail.
async function reflected(canvas){
  const shot=await canvas.screenshot();
  return canvas.evaluate(async (_,src)=>{
    const image=new Image();
    image.src=src;
    await image.decode();
    const tile=document.createElement('canvas');
    tile.width=90;tile.height=20;
    const ctx=tile.getContext('2d');
    ctx.drawImage(image,image.width/2-image.height*.13,image.height*.36,image.height*.26,image.height*.064,0,0,90,20);
    const light=x=>{
      const {data}=ctx.getImageData(x,0,16,20);
      let sum=0;
      for(let i=0;i<data.length;i+=4)sum+=data[i+1];
      return sum*4/data.length;
    };
    return light(37)+12<Math.min(light(0),light(74));
  },'data:image/png;base64,'+shot.toString('base64'));
}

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
  const browser=await chromium.launch({headless:true,args:['--enable-unsafe-swiftshader']});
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

test('a browser without throwIfAborted can visit the traveller and download a whole Replay', {timeout:65_000},async t=>{
  const {page,click}=await library(t);
  await page.evaluate(()=>{delete AbortSignal.prototype.throwIfAborted;});
  await click('Explore library');
  await click('Mirror & backups');
  await page.getByRole('button',{name:'Save backup'}).waitFor();
  assert.ok(await reflected(page.locator('canvas.lib-world')));
  await click('Step back');
  await click('Open catalogue');
  await click('Read '+sentence);
  await click('Export');
  const panel=page.getByRole('dialog',{name:'Export'});
  await panel.getByRole('radio',{name:'ZIP',exact:true}).check();
  const download=page.waitForEvent('download',{timeout:30000}).catch(()=>null);
  await click('Download ZIP');
  await panel.locator('[role=alert],footer .lib-primary').first().waitFor({timeout:30000});
  assert.deepEqual(await panel.getByRole('alert').allTextContents(),[]);
  await panel.getByText('Download started').waitFor();
  assert.match((await download)?.suggestedFilename()??'',/\.zip$/);
});

test('without native inert a keyboard cannot activate a ribbon behind an unfinished note', {timeout:45_000},async t=>{
  const {page,click}=await library(t);
  await page.evaluate(()=>{delete HTMLElement.prototype.inert;});
  await click('Open catalogue');
  await click('Read '+sentence);
  await click('Add a note');
  const editor=page.getByRole('textbox',{name:'Note',exact:true});
  await editor.fill('Keep this draft');
  // Chrome 98 keeps the unknown inert attribute for CSS, but lets
  // Tab through. Removing it here disables the newer engine's guard.
  await page.locator('.lib-ribbons').evaluate(node=>node.removeAttribute('inert'));
  for(let i=0;i<4;i++)await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(()=>document.activeElement.closest('.lib-ribbons')?.className),undefined);
  assert.equal(await editor.inputValue(),'Keep this draft');
});

test('the printed tree has a screen reader outline with its branches, words and silent occurrences', {timeout:40_000},async t=>{
  const {page,click,button}=await library(t,1,{width:390,height:844});
  await click('Open catalogue');
  await click('Read '+sentence);
  await page.locator('.lib-tree .lib-impression svg').first().waitFor();
  const outline=page.getByRole('region',{name:'Tree structure'});
  assert.equal(await outline.count(),1,'the tree has no accessible alternative to the drawing');
  assert.equal(await button('Enlarge tree').getAttribute('aria-details'),await outline.getAttribute('id'));
  assert.equal(await button('Enlarge tree').evaluate(el=>el.matches(':focus-visible')),false,
    'a pointer selection should leave the paper clear');
  const expected=nodes=>nodes.map(n=>({
    text:[n.label,n.word!==n.label?n.word:null,n.silent?'silent':null].filter(Boolean).join(', '),
    children:expected(n.children??[]),
  }));
  const tree=await outline.evaluate(el=>{
    const read=item=>Array.from(item.querySelectorAll(':scope > ol > li'),li=>({
      text:li.firstElementChild.textContent,children:read(li),
    }));
    return read(el);
  });
  assert.deepEqual(tree,expected(bundle.analyses[0].finalForest));
  const spoken=await outline.ariaSnapshot();
  assert.match(spoken,/listitem/);
  assert.match(spoken,/did, silent/);
  assert.equal(spoken.match(/Mia/g)?.length,1);
  assert.ok((await outline.boundingBox()).width<=1,'the outline has taken space from the book');
  // Switching input on the same button need not change :focus-visible.
  // Compare the paper after lowering the tree with each input.
  const diagram=button('Enlarge tree');
  const {x,y,height}=await diagram.boundingBox();
  const margin=()=>page.screenshot({clip:{x:x-10,y:y-5,width:11,height:height+10}});
  const paper=await margin();
  await diagram.focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  assert.ok(await diagram.evaluate(el=>el===document.activeElement));
  assert.ok(!(await margin()).equals(paper),'tabbing to the diagram needs a visible focus indicator');
  await diagram.press('Space');
  assert.equal(await diagram.getAttribute('aria-pressed'),'true');
  await page.keyboard.press('Escape');
  assert.ok(!(await margin()).equals(paper),'lowering a diagram reached with Tab keeps focus visible');
  await diagram.click();
  await diagram.click();
  assert.ok((await margin()).equals(paper),'a click should leave the paper clear again');
  await click('Add a note');
  assert.equal(await outline.count(),0,'the tree is behind the note');
});

test('a book credits the original model and generation date on the spread and on one leaf', {timeout:45_000},async t=>{
  const example=structuredClone(bundle);
  example.modelUsed='Example model';
  example.analyses[0].provenance={...example.analyses[0].provenance,timestamp:'2026-10-12T12:00:00Z'};
  const {page,click}=await library(t,1,{width:1280,height:880},{},example);
  await click('Open catalogue');
  await click('Read '+sentence);
  await page.locator('.lib-tree .lib-impression svg').waitFor();
  for(const [width,height] of [[1280,880],[390,844],[320,568]]){
    await page.setViewportSize({width,height});
    await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
    const record=await page.locator('.lib-record').innerText();
    assert.match(record,/Example model/);
    assert.match(record,/12 Oct(?:ober)? 2026/);
    assert.doesNotMatch(record,/25 Nov/,'the save date is not the date of the analysis');
    const summary=await page.locator('.lib-credit:visible').evaluate(el=>{
      const r=el.getBoundingClientRect();
      const b=document.querySelector('.lib-tree').getBoundingClientRect();
      return {fits:r.left>=0&&r.right<=innerWidth&&r.bottom<=innerHeight,clear:r.bottom<=b.top+.5||r.top>=b.bottom-.5};
    });
    assert.deepEqual(summary,{fits:true,clear:true});
  }
});

test('a missing generation record can identify a save without inventing an author or generation date', {timeout:45_000},async t=>{
  const example=structuredClone(bundle);
  delete example.modelUsed;
  delete example.generationRecord;
  delete example.analyses[0].provenance;
  const {page,click}=await library(t,1,{width:1280,height:880},{},example);
  await click('Open catalogue');
  await click('Read '+sentence);
  await page.locator('.lib-tree .lib-impression svg').waitFor();
  const record=await page.locator('.lib-record').innerText();
  assert.match(record,/Saved 25 Nov(?:ember)? 2026/);
  assert.doesNotMatch(record,/Generated by/);
});

test('the printed labels use the space on a phone and return to their original size on a wide spread', {timeout:45000},async t=>{
  const {page,click}=await library(t,1,{width:1280,height:880});
  await click('Open catalogue');
  await click('Read '+sentence);
  const tree=page.locator('.lib-tree .lib-impression svg').first();
  await tree.waitFor();
  const ink=()=>tree.evaluate(svg=>{
    const nodes=[...svg.querySelectorAll('g[data-node-group-id]>text')];
    const labels=nodes.map(t=>t.getBoundingClientRect());
    const frame=svg.getBoundingClientRect();
    const lines=[...svg.querySelectorAll('path[data-source-node-id]')];
    const curves=lines.filter(line=>line.getBBox().width>0);
    return {
      em:Math.min(...nodes.map(t=>parseFloat(getComputedStyle(t).fontSize)*t.getCTM().a)),
      pen:Math.min(...lines.map(line=>parseFloat(getComputedStyle(line).strokeWidth)*line.getCTM().a)),
      // A shortened curve can look like a hairline across the paper
      // even though the vertical stroke at its tip is still full width.
      cross:Math.min(...curves.map(line=>parseFloat(getComputedStyle(line).strokeWidth)*line.getCTM().d)),
      tip:Math.max(...curves.map(line=>parseFloat(getComputedStyle(line).strokeWidth)*line.getCTM().a)),
      crop:labels.some(r=>r.left<frame.left||r.right>frame.right||r.top<frame.top||r.bottom>frame.bottom),
      overlap:labels.some((r,i)=>labels.slice(i+1).some(b=>r.right>b.left&&r.left<b.right&&r.bottom>b.top&&r.top<b.bottom)),
      paths:lines.map(line=>line.getAttribute('d')),words:nodes.map(t=>t.textContent),
    };
  });
  const desk=await ink();
  const resize=async w=>{
    await page.setViewportSize({width:w,height:w===390?844:880});
    await page.locator(w===390?'.lib-folio.is-single':'.lib-folio:not(.is-single)').waitFor();
    await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
  };
  await resize(390);
  const phone=await ink();
  assert.deepEqual(phone.paths,desk.paths);
  assert.deepEqual(phone.words,desk.words);
  assert.equal(phone.crop||phone.overlap,false);
  assert.ok(phone.em>=9,'smallest node '+phone.em+' px');
  assert.ok(phone.pen>=.8,'faintest branch '+phone.pen+' px');
  assert.ok(phone.cross>=.6&&phone.tip<1.3,'branch weight varies from '+phone.cross+' to '+phone.tip+' px');
  await resize(1280);
  assert.deepEqual(await ink(),desk);
});

test('the printer uses spare margin to keep the entire inscription off the central fold', {timeout:60_000},async t=>{
  const names=[['movement','Has John finished his work?'],['movement','Mary persuaded John to leave.'],
    ['agreement-and-case','There are three books on the table.']];
  for(const [fixture,text] of names){
    const collection=JSON.parse(await readFile(new URL('../../fixtures/showcase/'+fixture+'.json',import.meta.url),'utf8'));
    const {sentence,derivationStages,framework}=collection.cases.find(c=>c.sentence===text);
    const example=exampleBundle(sentence,derivationStages,framework);
    const {page,click,browser}=await library(t,1,{width:1280,height:880},{},example);
    await click('Open catalogue');
    await click('Read '+sentence);
    const tree=page.locator('.lib-tree .lib-impression svg');
    await tree.waitFor();
    for(const width of [1280,1024,390,1280]){
      await page.setViewportSize({width,height:width===1024?720:880});
      await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
      const metrics=await tree.evaluate(svg=>{
        const spread=svg.closest('.lib-spread').getBoundingClientRect();
        const frame=svg.closest('.lib-tree').getBoundingClientRect();
        const fold=spread.left+spread.width/2;
        const labels=[...svg.querySelectorAll('g[data-node-group-id]>text')];
        const distance=labels.map(n=>{
          const b=n.getBoundingClientRect();
          return {word:n.textContent,margin:Math.max(b.left-fold,fold-b.right),inside:b.left>=frame.left-1&&b.right<=frame.right+1};
        });
        const bisected=[...svg.querySelectorAll('rect')].filter(n=>!n.closest('defs,mask,clipPath')).filter(n=>{
          const b=n.getBoundingClientRect();
          return b.left<fold&&b.right>fold;
        }).map(n=>n.parentElement.textContent);
        return {edge:distance.filter(d=>!d.inside),gutter:distance.filter(d=>d.margin<spread.width*.009),bisected};
      });
      assert.deepEqual(metrics.edge,[],width+'px printed past the margin');
      if(width!==390)assert.deepEqual(metrics.gutter,[],width+'px at the fold in '+sentence);
      if(width!==390)assert.deepEqual(metrics.bisected,[],width+'px split a plaque in '+sentence);
    }
    await browser.close();
  }
});

test('the printed knockout keeps the bend and both ends of a curve, and skips distant type', {timeout:30_000},async t=>{
  const browser=await chromium.launch({headless:true});
  t.after(()=>browser.close());
  const page=await browser.newPage();
  await page.goto(server.url);
  const result=await page.evaluate(async()=>{
    const {sizeOnPaper}=await import('/components/library/paperType.ts');
    const labels=`
      <g transform="translate(260 500)"><text>left</text></g>
      <g transform="translate(800 100)"><text>bend</text></g>
      <g transform="translate(1480 500)"><text>tip</text></g>
      <g transform="translate(800 490)"><text>far</text></g>`;
    const mask=id=>`<mask id="${id}" maskUnits="userSpaceOnUse">
      <rect width="1600" height="600" fill="white"/>${labels}</mask>`;
    document.body.innerHTML=`<svg width="800" height="300" viewBox="0 0 1600 600"><g>
      <defs>${mask('move')}${mask('mixed')}</defs>
      <path data-trajectory-geometry="babel" mask="url(#move)"
        style="stroke-width:6px;stroke:black;fill:none" d="M260 500 Q800 -300 1340 500"/>
      <path data-trajectory-geometry="babel" mask="url(#mixed)"
        style="stroke-width:6px;stroke:black;fill:none" d="M260 500 Q800 -300 1340 500"/>
      <path mask="url(#mixed)" d="M650 490 L1100 490" stroke="black"/>
      ${labels}</g></svg>`;
    const svg=document.querySelector('svg');
    const words=q=>Array.from(svg.querySelectorAll(q),el=>el.textContent);
    const release=sizeOnPaper(svg);
    release();
    return {curve:words('#move text'),mixed:words('#mixed text'),visible:words('svg > g > g > text')};
  });
  assert.deepEqual(result.curve,['left','bend','tip']);
  assert.deepEqual(result.mixed,['left','bend','tip','far']);
  assert.deepEqual(result.visible,result.mixed);
});

test('the opening gives the canvas a frame to paint before upload, while an edit can close immediately', {timeout:30_000},async t=>{
  const {page,click}=await library(t);
  await click('Open catalogue');
  await click('Read '+sentence);
  await page.locator('.lib-impression svg').waitFor();
  const timing=await page.evaluate(async()=>{
    const {imprint}=await import('/components/library/scene/imprint.ts');
    const source=document.querySelector('.lib-world');
    const draw=CanvasRenderingContext2D.prototype.drawImage;
    let frame=0,last,token;
    function advance(){frame++;token=requestAnimationFrame(advance);}
    advance();
    CanvasRenderingContext2D.prototype.drawImage=function(...args){
      if(args[0] instanceof HTMLImageElement&&args[0].src.startsWith('data:image/svg+xml'))last=frame;
      return draw.apply(this,args);
    };
    async function stamp(early){
      last=undefined;
      const ink=imprint(source);
      const book={paint:{uniforms:{spread:{value:null},inkWeight:{value:0}}}};
      try{
        await ink.take(book,early);
        if(!book.paint.uniforms.spread.value||last===undefined)throw Error('missing page');
        return frame-last;
      }finally{ink.release();}
    }
    try{return {opening:await stamp(true),closing:await stamp(false)};}
    finally{
      cancelAnimationFrame(token);
      CanvasRenderingContext2D.prototype.drawImage=draw;
    }
  });
  assert.ok(timing.opening>=2,'no complete display interval between drawing the tree and uploading it');
  assert.equal(timing.closing,0);
});

test('the printer measures a dense set of branches in one pass', {timeout:30_000},async t=>{
  const browser=await chromium.launch({headless:true});
  t.after(()=>browser.close());
  const page=await browser.newPage();
  await page.goto(server.url);
  await page.evaluate(async()=>{
    const {sizeOnPaper}=await import('/components/library/paperType.ts');
    const paths=Array.from({length:32},(_,i)=>
      `<path data-source-node-id="root" data-target-node-id="${i}" d="M160,25L${i*10+5},145"/>`).join('');
    document.body.innerHTML=`<svg width="320" height="160" viewBox="0 0 320 160"><g>${paths}
      <g data-node-group-id="root"><text x="150" y="20" data-category-node-id="root">TP</text></g></g></svg>`;
    const svg=document.querySelector('svg');
    svg.getBoundingClientRect();
    window.printPlate=()=>{
      sizeOnPaper(svg)();
      return svg.querySelectorAll('path[transform]').length;
    };
  });
  const client=await page.context().newCDPSession(page);
  await client.send('Performance.enable');
  const layouts=async()=>(await client.send('Performance.getMetrics')).metrics.find(m=>m.name==='LayoutCount').value;
  const before=await layouts();
  assert.equal(await page.evaluate(()=>window.printPlate()),32);
  const count=await layouts()-before;
  await client.detach();
  assert.ok(count<=4,'measuring 32 branches forced '+count+' page layouts');
});

test('the press reuses the plaque widths measured before drawing the branches', {timeout:45_000},async t=>{
  const specimens=JSON.parse(await readFile(new URL('../../fixtures/showcase/relatives-and-clitics.json',import.meta.url),'utf8'));
  const {sentence,derivationStages,framework}=specimens.cases.find(c=>c.sentence==='Okuduğum kitap güzeldi.');
  const {page,click}=await library(t,1,{width:390,height:844},{},exampleBundle(sentence,derivationStages,framework));
  await click('Open catalogue');
  await page.evaluate(()=>{
    const measure=SVGGraphicsElement.prototype.getBBox;
    const layout=new Set();
    window.plateReads={runs:0,repeated:0};
    SVGGraphicsElement.prototype.getBBox=function(...args){
      const svg=this.parentElement;
      if(this.matches('text[visibility="hidden"]')&&svg?.matches('.lib-press svg[data-babel-tree]')){
        const key=[this.textContent,this.style.cssText].join('/');
        if(!svg.querySelector('.branch')){
          layout.add(key);
          window.plateReads.runs=layout.size;
        }else if(!svg.querySelector('.vr-overlay-layer')&&layout.has(key)){
          window.plateReads.repeated++;
        }
      }
      return measure.apply(this,args);
    };
  });
  await click('Read '+sentence);
  const print=page.locator('.lib-impression svg');
  await print.waitFor();
  if(process.env.BABEL_BROWSER_EVIDENCE){
    await print.screenshot({path:join(process.env.BABEL_BROWSER_EVIDENCE,'library-plaque-text.png')});
  }
  const {runs,repeated}=await page.evaluate(()=>window.plateReads);
  assert.ok(runs>0,'the sample must measure a plaque');
  assert.equal(repeated,0,'repeated SVG measurements while binding labels to the printed branches');
});

test('the identity lighting canvas belongs to visible Replay and never to the printing press', {timeout:45_000},async t=>{
  const specimens=JSON.parse(await readFile(new URL('../../fixtures/showcase/movement.json',import.meta.url),'utf8'));
  const {sentence,derivationStages,framework}=specimens.cases.find(c=>c.sentence.startsWith('The letter seems'));
  const example=exampleBundle(sentence,derivationStages,framework);
  const {page,click}=await library(t,1,{width:960,height:760},{},example);
  await click('Open catalogue');
  await page.evaluate(()=>{
    window.lamps=0;
    window.hitTargets=0;
    const append=Node.prototype.appendChild;
    Node.prototype.appendChild=function(node){
      if(node.classList?.contains('vr-relation-hit-target')&&this.closest?.('.lib-press'))window.hitTargets++;
      return append.call(this,node);
    };
    const get=HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext=function(...args){
      if(this.matches('.babel-forest-light-canvas'))window.lamps++;
      return get.apply(this,args);
    };
  });
  await click('Read '+sentence);
  await page.locator('.lib-impression svg [data-category-node-id]').first().waitFor();
  const hidden=await page.evaluate(()=>window.lamps);
  await click('Replay');
  const slider=page.locator('.derivation-slider');
  await slider.press('End');
  await page.locator('.babel-forest-light-canvas').waitFor({timeout:6500});
  assert.equal(hidden,0,'the press only copies SVG, so a lighting canvas here is discarded');
  await page.locator('svg[data-babel-tree] .vr-relation-hit-target').first().waitFor({state:'attached',timeout:6500});
  assert.equal(await page.evaluate(()=>window.hitTargets),0,'the press built invisible pointer targets');
});

test('a dense printed tree keeps adjacent words and two-line categories apart, including after taking notes', {timeout:45000},async t=>{
  const specimens=JSON.parse(await readFile(new URL('../../fixtures/showcase/movement.json',import.meta.url),'utf8'));
  const {sentence,derivationStages,framework}=specimens.cases.find(c=>c.sentence.startsWith('The letter seems'));
  const example=exampleBundle(sentence,derivationStages,framework);
  const {page,click}=await library(t,1,{width:390,height:844},{},example);
  await click('Open catalogue');
  await click('Read '+sentence);
  const tree=page.locator('.lib-tree .lib-impression svg').first();
  await tree.waitFor();
  const collisions=()=>tree.evaluate(svg=>{
    const labels=[...svg.querySelectorAll('g[data-node-group-id]>text')];
    const frames=[...svg.querySelectorAll('rect')].filter(r=>!r.closest('defs,mask,clipPath'));
    const ink=[...labels,...frames];
    const rects=ink.map(t=>t.getBoundingClientRect());
    const pairs=[];
    for(const [i,r] of rects.slice(0,labels.length).entries())for(let j=i+1;j<rects.length;j++){
      const b=rects[j];
      if(r.right>b.left&&r.left<b.right&&r.bottom>b.top&&r.top<b.bottom)
        pairs.push([labels[i].textContent,ink[j].textContent||'plaque']);
    }
    // A branch pulled up to meet a larger label can cut through the
    // grid immediately above it even with no text overlap.
    const grids=rects.slice(labels.length);
    for(const line of svg.querySelectorAll('path[data-source-node-id]')){
      const length=line.getTotalLength(),matrix=line.getScreenCTM();
      for(let s=0;s<=length;s+=5){
        const {x,y}=line.getPointAtLength(s).matrixTransform(matrix);
        if(grids.some(r=>x>r.left&&x<r.right&&y>r.top&&y<r.bottom)){
          pairs.push([line.dataset.targetNodeId,'branch crosses plaque']);
          break;
        }
      }
    }
    return pairs;
  });
  assert.deepEqual(await collisions(),[]);
  await click('Enlarge tree');
  const visible=await tree.evaluate(svg=>{
    const area=svg.closest('.lib').getBoundingClientRect();
    return [...svg.querySelectorAll('g[data-node-group-id]>text')].filter(el=>{
      const r=el.getBoundingClientRect();
      return r.left>=area.left&&r.right<=area.right&&r.top>=area.top&&r.bottom<=area.bottom;
    }).map(el=>({text:el.textContent,em:parseFloat(getComputedStyle(el).fontSize)*el.getScreenCTM().d}));
  });
  assert.ok(visible.length&&visible.every(t=>t.em>=11&&t.em<=26),
    'a dense first close-up needs readable type and neighbouring branches: '+JSON.stringify(visible));
  await page.keyboard.press('Escape');
  await click('Add a note');
  await tree.waitFor({state:'hidden'});
  await page.setViewportSize({width:320,height:560});
  await click('Cancel');
  await tree.waitFor();
  assert.deepEqual(await collisions(),[]);
  await page.setViewportSize({width:1440,height:900});
  await page.locator('.lib-folio:not(.is-single)').waitFor();
  await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
  assert.deepEqual(await collisions(),[]);
  const {smallest,split}=await tree.evaluate(svg=>{
    const spread=svg.closest('.lib-spread').getBoundingClientRect();
    const fold=spread.left+spread.width/2;
    const labels=[...svg.querySelectorAll('g[data-node-group-id]>text')];
    const ink=[...svg.querySelectorAll('text,rect')].filter(n=>!n.closest('defs,mask,clipPath'));
    const split=ink.filter(n=>{
      const box=n.getBoundingClientRect();
      return box.left<fold&&box.right>fold;
    }).map(n=>n.textContent||'plaque');
    return {smallest:Math.min(...labels.map(el=>parseFloat(getComputedStyle(el).fontSize)*el.getScreenCTM().d)),split};
  });
  assert.deepEqual(split,[],'the binding split a printed label');
  assert.ok(smallest>=10,'the two-line category under the auxiliary shrank to '+smallest+'px');
});

async function checkPrintedBranches({page,click}){
  await click('Open catalogue');
  await click('Read '+sentence);
  const plate=page.locator('.lib-tree .lib-impression svg').first();
  await plate.waitFor();
  const misses=[];
  for(const [width,height] of [[1280,880],[390,844]]){
    await page.setViewportSize({width,height});
    await page.locator(width===390?'.lib-folio.is-single':'.lib-folio:not(.is-single)').waitFor();
    await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
    const ends=await plate.evaluate(svg=>{
      const labels=new Map([...svg.querySelectorAll('g[data-node-group-id]>text[data-category-node-id]')]
        .map(el=>[el.dataset.categoryNodeId,el]));
      return [...svg.querySelectorAll('path[data-target-node-id]')].flatMap(path=>{
        const label=labels.get(path.dataset.targetNodeId);
        if(!label)return [];
        const box=label.getBoundingClientRect();
        const end=path.getPointAtLength(path.getTotalLength()).matrixTransform(path.getScreenCTM());
        return [{label:label.textContent,x:(end.x-box.left)/box.width,y:(end.y-box.top)/box.height}];
      });
    });
    assert.equal(ends.filter(e=>e.label==='DP₁').length,2);
    for(const e of ends){
      if(Math.abs(e.x-.5)>.05||e.y<-.12||e.y>.15)misses.push({width,...e});
    }
  }
  assert.deepEqual(misses,[]);
}

test('a printed branch reaches the centre above its category, including the indexed DP', {timeout:45_000},async t=>{
  await checkPrintedBranches(await library(t,1,{width:1280,height:880},{},bundle,{deviceScaleFactor:2}));
});

test('printed branches stay attached when the outer SVG reports an identity matrix', {timeout:45_000},async t=>{
  const room=await library(t);
  // Firefox applies the viewBox to descendants but returns identity for
  // the outer SVG itself. Keep the browser's real text and path geometry.
  await room.page.evaluate(()=>{
    const original=SVGSVGElement.prototype.getCTM;
    SVGSVGElement.prototype.getCTM=function(){
      return this.matches('.lib-impression > svg')?new DOMMatrix():original.call(this);
    };
  });
  await checkPrintedBranches(room);
});

test('branches leave the inside of enlarged printed categories clear', {timeout:45_000},async t=>{
  const {page,click}=await library(t,1,{width:390,height:844},{},bundle,{deviceScaleFactor:2});
  await click('Open catalogue');
  await click('Read '+sentence);
  const picture=page.locator('.lib-tree .lib-impression svg').first();
  await picture.waitFor();
  await page.locator('.lib-tree').press('+');
  const boxes=await picture.evaluate(svg=>[...svg.querySelectorAll('text[data-category-node-id]')]
    .filter(t=>!t.closest('defs')).flatMap(t=>{
      const {x,y,width,height}=t.getBoundingClientRect();
      if(x<0||y<0||x+width>innerWidth||y+height>innerHeight)return [];
      return [{x:x+width*.175,y:y+height*.23,w:width*.65,h:height*.54,name:t.textContent}];
    }));
  assert.ok(boxes.some(r=>r.name==="C'")&&boxes.some(r=>r.name==='TP'));
  const take=async()=>'data:image/png;base64,'+(await page.screenshot()).toString('base64');
  const printed=await take();
  await picture.evaluate(svg=>svg.querySelectorAll('path[data-source-node-id]').forEach(p=>p.style.visibility='hidden'));
  const changed=await page.evaluate(async({printed,blank,boxes})=>{
    const c=document.createElement('canvas'),ctx=c.getContext('2d');
    const plates=await Promise.all([printed,blank].map(async url=>{
      const image=new Image();
      image.src=url;
      await image.decode();
      c.width=image.width;c.height=image.height;
      ctx.drawImage(image,0,0);
      return ctx.getImageData(0,0,c.width,c.height).data;
    }));
    const count=(x,y)=>Math.abs(plates[0][(c.width*y+x)*4+1]-plates[1][(c.width*y+x)*4+1])>40;
    const hits={};
    for(const b of boxes){
      for(let y=Math.ceil(b.y*devicePixelRatio);y<(b.y+b.h)*devicePixelRatio;y++){
        for(let x=Math.ceil(b.x*devicePixelRatio);x<(b.x+b.w)*devicePixelRatio;x++){
          if(count(x,y))hits[b.name]=(hits[b.name]??0)+1;
        }
      }
    }
    return {hits,total:plates[0].reduce((n,a,i)=>n+Number(i%4===1&&Math.abs(a-plates[1][i])>40),0)};
  },{printed,blank:await take(),boxes});
  assert.ok(changed.total>500,'the comparison must contain visible branches');
  assert.deepEqual(changed.hits,{});
});

test('Tree Bank restores a printed book on the first frame back from Replay', {timeout:45_000},async t=>{
  const {page,click,button}=await library(t);
  await click('Open catalogue');
  await click('Read '+sentence);
  const ink=page.locator('.lib-tree .lib-impression svg');
  await ink.waitFor();
  const words=await ink.textContent();
  await click('Replay');
  await page.locator('[data-babel-replay-panel]').waitFor();
  // Replay's controls can be ready before any of the syntax is visible.
  const opening=page.locator('svg[data-babel-tree][data-babel-rendered-step]:not([data-babel-viewport-pending]) g[data-node-group-id]>text').first();
  await opening.waitFor();
  assert.equal(await opening.textContent(),'What');
  assert.ok(await opening.evaluate(el=>{
    const r=el.getBoundingClientRect();
    return r.top>0&&r.left>0&&r.bottom<innerHeight&&r.right<innerWidth;
  }),'the first selected word is in view');
  assert.equal(await button('Back to book').count(),0,'the Tree Bank button is the return action');
  const paint=await paperClock(page);
  await button('Tree Bank, 1 saved').dispatchEvent('click');
  await page.waitForFunction(()=>document.querySelector('.lib'),null,{polling:20});
  const pageState=()=>page.evaluate(()=>{
    const page=document.querySelector('.lib-impression');
    return {ink:page?.querySelector('svg')?.textContent,opacity:page&&getComputedStyle(page).opacity,
      placeholder:!!document.querySelector('.lib-press,.lib-folio.is-flat,.lib-tree [role=status]')};
  });
  for(const time of [0,17,34,51,68]){
    assert.deepEqual(await pageState(),{ink:words,opacity:'1',placeholder:false},'book at '+time+'ms');
    await paint(time);
  }
  await page.waitForFunction(()=>document.querySelector('.lib-world')?.width>300,null,{polling:30});
  await paint(85);
  await paint(102);
  assert.deepEqual(await pageState(),{ink:words,opacity:'1',placeholder:false});
});

function clippedInOverview(svg){
  const view=svg.closest('.lib').getBoundingClientRect();
  const title=svg.closest('.lib-record').querySelector('.lib-title-edit span');
  const clipped=[title,...svg.querySelectorAll('text')].filter(t=>{
    if(t.closest('defs,mask,clipPath'))return false;
    const r=t.getBoundingClientRect();
    return r.left<view.left||r.right>view.right||r.top<view.top||r.bottom>view.bottom;
  }).map(t=>t.textContent);
  for(const button of svg.closest('.lib-folio').querySelectorAll('.lib-ribbons button')){
    const label=document.createRange();
    label.selectNodeContents(button);
    const r=label.getBoundingClientRect();
    if(r.top<view.bottom&&r.bottom>view.top&&r.left<view.right&&r.right>view.right)clipped.push(button.textContent);
  }
  return clipped;
}

test('the first tap keeps a compact tree and its heading in view on both a spread and a phone', {timeout:45_000},async t=>{
  const {page,click}=await library(t,1,{width:1440,height:900});
  await click('Open catalogue');
  await click('Read '+sentence);
  const ink=page.locator('.lib-tree .lib-impression svg');
  await ink.waitFor();
  const outside=[];
  for(const [width,height] of [[1440,900],[1250,756],[390,844]]){
    await page.setViewportSize({width,height});
    await page.locator(width===390?'.lib-folio.is-single':'.lib-folio:not(.is-single)').waitFor();
    const original=await ink.evaluate(svg=>svg.getScreenCTM().a);
    await click('Enlarge tree');
    const clipped=await ink.evaluate(clippedInOverview);
    if(clipped.length)outside.push({width,clipped});
    assert.ok(await ink.evaluate(svg=>svg.getScreenCTM().a)>original,'the book still comes closer');
    await page.keyboard.press('Escape');
  }
  assert.deepEqual(outside,[]);
});

test('a wheel and a trackpad magnify the paper under the pointer without zooming the app', {timeout:35_000},async t=>{
  const {page,tree}=await bookWithThetaGrid(t,{width:1360,height:850},'The letter seems to have been written by Mary.');
  const button=page.getByRole('button',{name:'Enlarge tree'});
  const {x,y,width,height}=await button.boundingBox();
  const cursor={x:x+width*.61,y:y+height*.48};
  const read=()=>tree.evaluate((svg,{x,y})=>{
    const m=svg.getScreenCTM();
    return {zoom:m.a,x:(x-m.e)/m.a,y:(y-m.f)/m.d};
  },cursor);
  const before=await read();
  await page.mouse.move(cursor.x,cursor.y);
  await page.mouse.wheel(0,-120);
  await page.waitForFunction(()=>document.querySelector('.lib-tree').getAttribute('aria-pressed')==='true',null,{timeout:2000});
  const wheel=await read();
  assert.ok(wheel.zoom>before.zoom);
  const gesture=init=>page.evaluate(options=>document.elementFromPoint(options.clientX,options.clientY)
    .dispatchEvent(new WheelEvent('wheel',{...options,cancelable:true,bubbles:true})),{clientX:cursor.x,clientY:cursor.y,...init});
  assert.equal(await gesture({ctrlKey:true,deltaY:-72}),false,'the browser took the pinch');
  const pinch=await read();
  assert.ok(pinch.zoom>wheel.zoom);
  for(const at of [wheel,pinch])assert.ok(Math.hypot(at.x-before.x,at.y-before.y)*at.zoom<1,'the branch slipped under the pointer');
  await gesture({deltaX:28,deltaY:3});
  assert.ok((await read()).x>pinch.x,'a sideways swipe should pan the enlarged tree');
  await page.keyboard.press('Escape');
  assert.deepEqual(await read(),before);
  // WebKit can deliver a cumulative pinch scale without pointer coordinates.
  await button.evaluate(node=>{
    for(const [name,scale] of [['gesturestart',1],['gesturechange',1.2],['gesturechange',1.6],['gestureend',1.6]]){
      node.dispatchEvent(Object.assign(new Event(name,{cancelable:true,bubbles:true}),{scale}));
    }
  });
  const native=await read();
  assert.ok(Math.abs(native.zoom/before.zoom-1.6)<.01,'native trackpad scales are relative to the start');
  assert.ok(Number.isFinite(native.x)&&Number.isFinite(native.y),'a pinch without a cursor lost the paper');
  await page.keyboard.press('Escape');
  assert.deepEqual(await read(),before);
  assert.equal(await gesture({clientY:10,ctrlKey:true,deltaY:-50}),true,'zoom outside the paper belongs to the browser');
  assert.equal(await page.locator('.lib').getAttribute('data-mode'),'reading');
});

test('a tap enlarges the tree, holding or pinching studies a detail and only the ribbon starts Replay', {timeout:55_000}, async t=>{
  const {page,click}=await library(t,1,{width:390,height:844});
  await click('Open catalogue');
  await click('Read ' + sentence);
  const tree=page.locator('.lib-tree .lib-impression svg').first();
  await tree.waitFor();
  const measure=()=>tree.evaluate(svg=>svg.getScreenCTM().a);
  const initial=await measure();
  const book=page.locator('.lib-tree');
  const rect=await book.boundingBox();
  const x=rect.x+rect.width*.45,y=rect.y+rect.height*.5;
  await page.mouse.move(x,y);
  await page.mouse.down();
  await page.mouse.move(x+44,y-12,{steps:5});
  await page.waitForFunction(a=>document.querySelector('.lib-tree .lib-impression svg').getScreenCTM().a>2*a,initial,{timeout:3000});
  assert.equal(await page.locator('.lib-record .lib-lens').count(),0);
  await page.mouse.up();
  const fitted=()=>page.waitForFunction(a=>Math.abs(document.querySelector('.lib-tree .lib-impression svg').getScreenCTM().a-a)<1e-5,initial,{timeout:3000});
  await fitted();
  // A close reading changes the foreground camera only. Count real
  // draws, including the instanced galleries behind the stationary book.
  const counts=await page.evaluateHandle(()=>{
    const gl=document.querySelector('.lib-world').getContext('webgl2');
    const count={batches:0,foreground:0};
    for(const method of ['drawElementsInstanced','drawElements']){
      const draw=gl[method].bind(gl);
      gl[method]=(...args)=>{
        if(method==='drawElementsInstanced')count.batches++;
        else count.foreground++;
        return draw(...args);
      };
    }
    return count;
  });
  await book.press('+');
  assert.ok(await measure()>initial);
  const em=await tree.evaluate(svg=>Math.max(...[...svg.querySelectorAll('g[data-node-group-id]>text[data-category-node-id]')]
    .map(t=>parseFloat(t.style.fontSize)*t.getScreenCTM().a)));
  assert.ok(em>=18&&em<30,'first close-up should still show neighbouring branches, got '+em+'px type');
  const where=()=>tree.evaluate(svg=>svg.getScreenCTM().e);
  const first=await where();
  const still=await tree.evaluate(paperPose);
  await book.press('ArrowRight');
  assert.ok(await where()<first);
  assert.deepEqual(changedInputs(still,await tree.evaluate(paperPose)),[],'panning changed the style of the tree');
  const middle=()=>tree.evaluate(svg=>{
    const view=svg.closest('.lib').getBoundingClientRect();
    const matrix=svg.getScreenCTM();
    return (view.x+view.width/2-matrix.e)/matrix.a;
  });
  const branch=await middle();
  await book.press('+');
  assert.ok(Math.abs(await middle()-branch)<1,'the same branch stays at the centre when magnified again');
  await book.press('-');
  assert.ok(Math.abs(await middle()-branch)<1);
  const draws=await counts.jsonValue();
  assert.ok(draws.foreground>0,'the physical book should move with its ink');
  assert.equal(draws.batches,0,'zooming should leave the out-of-focus shelves alone');
  await page.keyboard.press('Escape');
  await fitted();
  const client=await page.context().newCDPSession(page);
  const fingers=(distance,dx=0)=>[1,-1].map((sign,id)=>({id,x:x+dx+sign*distance,y}));
  await client.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:fingers(24)});
  await client.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:fingers(69)});
  // The browser delivers each finger separately. Read the ink after
  // both have arrived, not after the first intermediate pinch.
  await page.waitForFunction(a=>Math.abs(document.querySelector('.lib-tree .lib-impression svg')
    .getScreenCTM().a/a-69/24)<1e-4,initial,{timeout:3000});
  const pinch=await where();
  const follows=async dx=>page.waitForFunction(x=>Math.abs(document.querySelector('.lib-tree .lib-impression svg')
    .getScreenCTM().e-x)<1,pinch+dx,{timeout:3000});
  await client.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:fingers(69,28)});
  await follows(28);
  await client.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[fingers(69,28)[1]]});
  await client.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[fingers(69,2)[0]]});
  await follows(2);
  await client.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  await client.detach();
  await fitted();
  assert.equal(await page.locator('.lib').getAttribute('data-mode'),'reading');
  await page.mouse.click(x,y);
  await page.locator('.lib-tree[aria-pressed=true]').waitFor({timeout:2500});
  assert.ok(await measure()>initial);
  const at=await where();
  await page.mouse.move(x,y);
  await page.mouse.down();
  await page.mouse.move(x+26,y+1,{steps:4});
  await page.mouse.up();
  assert.ok(await where()>at+10,'the enlarged tree can be panned after letting go');
  await page.mouse.click(x,y);
  await fitted();
  await book.press('Enter');
  assert.ok(await measure()>initial);
  await book.press('Escape');
  await fitted();
  await click('Replay');
  await page.locator('svg[data-babel-tree][data-babel-rendered-step]').first().waitFor({timeout:6000});
  assert.equal(await page.locator('.lib').count(),0);
  await click('Tree Bank, 1 saved');
  await tree.waitFor({timeout:6000});
  assert.equal(await page.locator('.lib-title-edit').innerText(),sentence);
});

test('the catalogue is the only search surface and keeps input while the gallery streams in', {timeout:45_000},async t=>{
  const {page,button,click}=await library(t,8);
  assert.equal(await button('Saved tree index').count(),0);
  assert.ok(await page.locator('.library-shell').evaluate(n=>n.scrollHeight===n.clientHeight));
  let release;
  const latch=new Promise(r=>{release=r;});
  await page.route('**/library/hand.glb',async route=>{await latch;await route.continue();});
  await page.reload();
  await click('Tree Bank, 8 saved');
  await button('Open catalogue').waitFor();
  const input=page.getByRole('searchbox',{name:'Find a tree'});
  try{
    await page.keyboard.press('/');
    await page.keyboard.type('Question');
    assert.equal(await input.inputValue(),'Question');
    assert.equal(await page.locator('.lib').getAttribute('data-engine'),'waiting');
    assert.equal(await page.getByRole('searchbox').count(),1);
  }finally{release();}
  await page.locator('.lib[data-engine=scene]').waitFor();
  assert.equal(await input.inputValue(),'Question');
  assert.ok(await input.evaluate(n=>document.activeElement===n));
  await input.press('ArrowDown');
  await input.press('ArrowDown');
  await input.press('Enter');
  await page.locator('.lib[data-mode=reading] .lib-title-edit').waitFor({timeout:2000});
  assert.equal(await page.locator('.lib-title-edit').innerText(),'Question 2');
  await click('Replay');
  await page.locator('[data-babel-replay-panel]').waitFor();
  await click('Tree Bank, 8 saved');
  await page.locator('.lib-title-edit').waitFor();
  assert.equal(await page.locator('.lib-title-edit').innerText(),'Question 2');
  await click('Catalogue');
  assert.equal(await input.inputValue(),'Question');
});

test('a search started while the library code loads continues in the same catalogue', {timeout:45_000},async t=>{
  const {page,click}=await library(t,3);
  let release;
  const latch=new Promise(r=>{release=r;});
  await page.route('**/components/library/Library.tsx*',async route=>{await latch;await route.continue();});
  await page.reload();
  await click('Tree Bank, 3 saved');
  const input=page.getByRole('searchbox',{name:'Find a tree'});
  try{
    await page.locator('.library-shell .library-loading').waitFor({timeout:3000});
    await page.keyboard.press('/');
    await page.keyboard.type('Quest');
    assert.equal(await input.inputValue({timeout:1500}),'Quest');
  }finally{release();}
  await page.locator('.lib[data-mode=reading] .lib-search').waitFor({timeout:6000});
  assert.equal(await page.getByRole('searchbox').count(),1);
  await page.keyboard.type('ion 2');
  assert.equal(await input.inputValue(),'Question 2');
  await input.press('Enter');
  await page.getByRole('region',{name:'Question 2'}).waitFor({timeout:4000});
});

function firstBookFrame(page) {
  return page.evaluate(()=>new Promise(resolve=>{
    function inspect(){
      const tree=document.querySelector('.lib[data-mode=reading] [aria-label="Enlarge tree"]');
      if(!tree){requestAnimationFrame(inspect);return;}
      const print=tree.querySelector('.lib-impression');
      resolve(print&&getComputedStyle(print).opacity==='1'?print.textContent:null);
    }
    requestAnimationFrame(inspect);
  }));
}

test('a second click skips a Catalogue walk straight to the chosen printed page', {timeout:35_000},async t=>{
  const {page,click,button}=await library(t,2);
  await click('Open catalogue');
  const {x,y,width,height}=await button('Read Question 1').boundingBox();
  await page.emulateMedia({reducedMotion:'no-preference'});
  const printed=firstBookFrame(page);
  const tap=()=>page.mouse.click(x+width/2,y+height/2);
  await tap();
  await page.locator('.lib[data-mode=moving]').waitFor({timeout:1500});
  await tap();
  await page.locator('.lib[data-mode=reading] .lib-title-edit').waitFor({timeout:2500});
  assert.equal(await button('Edit title').innerText(),'Question 1');
  assert.match((await printed)??'',/Mia/,'skipping the walk exposed blank paper');
});

test('the slash shortcut accepts the first keystroke even with full motion enabled', {timeout:45_000},async t=>{
  const {page}=await library(t,2);
  await page.emulateMedia({reducedMotion:'no-preference'});
  const firstPage=page.evaluate(()=>new Promise(resolve=>{
    function inspect(){
      const image=document.querySelector('.lib-frontispiece img');
      if(!image)return requestAnimationFrame(inspect);
      resolve(image.complete&&image.naturalWidth>0);
    }
    requestAnimationFrame(inspect);
  }));
  await page.keyboard.press('/');
  await page.keyboard.type('Question');
  const input=page.getByRole('searchbox',{name:'Find a tree'});
  assert.equal(await input.inputValue({timeout:2500}),'Question');
  assert.ok(await firstPage,'the first search frame is missing its engraving');
  const printed=firstBookFrame(page);
  await input.press('Enter');
  await page.locator('.lib[data-mode=reading] .lib-title-edit').waitFor({timeout:1800});
  assert.equal(await page.locator('.lib-title-edit').innerText(),'Question 1');
  assert.match((await printed)??'',/Mia/,'a direct search opened blank paper before drawing the tree');
  const diagram=page.getByRole('button',{name:'Enlarge tree'});
  assert.ok(await diagram.evaluate(el=>el===document.activeElement),'keyboard focus was lost when the catalogue closed');
  const {x,y,height}=await diagram.boundingBox();
  const margin=()=>page.screenshot({clip:{x:x-12,y,width:13,height}});
  const opened=await margin();
  await page.keyboard.press('Enter');
  assert.equal(await diagram.getAttribute('aria-pressed'),'true');
  await page.keyboard.press('Escape');
  assert.equal(await diagram.getAttribute('aria-pressed'),'false');
  await diagram.evaluate(el=>el.blur());
  await page.waitForFunction(()=>!document.querySelector('.lib-folio').style.transform.includes('scale('));
  assert.ok((await margin()).equals(opened),'opening a book from search left a mark on the paper');
  await page.getByRole('button',{name:'Catalogue',exact:true}).press('Enter');
  await input.waitFor();
  await page.locator('.lib[data-mode=reading]').waitFor();
  assert.ok(await input.evaluate(el=>el===document.activeElement),'return to the same search by keyboard');
  assert.equal(await input.inputValue(),'Question');
});

test('search can interrupt the opening catalogue without swallowing the first letters', {timeout:45_000},async t=>{
  const {page,click}=await library(t,2);
  await page.emulateMedia({reducedMotion:'no-preference'});
  await click('Open catalogue');
  await page.locator('.lib[data-mode=moving]').waitFor();
  await page.keyboard.press('/');
  await page.keyboard.type('question');
  const field=page.getByRole('searchbox');
  assert.equal(await field.inputValue({timeout:3000}),'question');
  assert.ok(await field.evaluate(el=>el===document.activeElement));
  await field.press('Enter');
  await page.getByRole('region',{name:'Question 1'}).waitFor();
});

test('changing the search while a book is printing cancels the old choice', {timeout:35_000},async t=>{
  const {page,button}=await library(t,2);
  await page.keyboard.press('/');
  const field=page.getByRole('searchbox');
  await field.fill('Question');
  const paint=await paperClock(page);
  await field.press('Enter');
  const selected=button('Read Question 1');
  await page.locator('.lib-press').waitFor({state:'attached',timeout:4000});
  assert.equal(await selected.getAttribute('aria-busy'),'true');
  await field.fill('Mia');
  await button('Read '+sentence).waitFor();
  await page.locator('.lib-press').waitFor({state:'detached',timeout:2000});
  await paint(0);
  await paint(16);
  assert.equal(await field.inputValue(),'Mia');
  assert.equal(await button('Enlarge tree').count(),0);
});

test('Greek and Hindi titles use the book fonts and fit the same catalogue line as Latin', {timeout:45_000},async t=>{
  const {page,click}=await library(t,1,{width:1440,height:900},{channel:'chromium'});
  const samples=[
    ['relatives-and-clitics','Τον είδα τον Γιάννη.','EB Garamond'],
    ['agreement-and-case','राम ने सीता की मदद की।','Tiro Devanagari Hindi'],
  ];
  for(const [file,title] of samples){
    const {cases}=JSON.parse(await readFile(join(root,'fixtures/showcase/'+file+'.json'),'utf8'));
    const {derivationStages,framework}=cases.find(item=>item.sentence===title);
    await page.evaluate(async entry=>{
      const {saveTreeBankEntry}=await import('/services/treeBankStore.ts');
      await saveTreeBankEntry(entry);
    },{id:file,bundle:exampleBundle(title,derivationStages,framework),sentence:title,framework,activeParseIndex:0,
      createdAt:'2026-10-12T12:00:00Z',updatedAt:'2026-10-12T12:00:00Z'});
  }
  await page.reload();
  await click('Tree Bank, 3 saved');
  await click('Open catalogue');
  const titles=page.locator('button .lib-row-title');
  await titles.first().waitFor();
  const heights=await titles.evaluateAll(async list=>{
    await document.fonts.ready;
    return list.map(el=>el.getBoundingClientRect().height);
  });
  assert.equal(heights.length,3);
  assert.ok(Math.max(...heights)-Math.min(...heights)<1);
  // A declared font stack says nothing about which face drew the glyphs.
  const client=await page.context().newCDPSession(page);
  await client.send('DOM.enable');
  await client.send('CSS.enable');
  const {root:doc}=await client.send('DOM.getDocument');
  const {nodeIds}=await client.send('DOM.querySelectorAll',{nodeId:doc.nodeId,selector:'button .lib-row-title'});
  const system=[];
  for(const nodeId of nodeIds){
    const {fonts}=await client.send('CSS.getPlatformFontsForNode',{nodeId});
    system.push(...fonts.filter(f=>!f.isCustomFont).map(f=>f.familyName));
  }
  assert.deepEqual(system,[]);
  for(const [,title,family] of samples){
    const terminal='.lib-impression [data-node-group-id]>text[data-node-id]';
    // The moving page captures these measurements once. A font that
    // arrives after the first impression would make the words jump.
    const firstInk=page.evaluate(({family,terminal,title})=>new Promise(resolve=>{
      const watch=new MutationObserver(()=>{
        if(!document.querySelector(terminal))return;
        watch.disconnect();
        resolve(document.fonts.check('italic 400 16px "'+family+'"',title));
      });
      watch.observe(document.querySelector('.lib'),{childList:true,subtree:true});
    }),{family,terminal,title});
    await click('Read '+title);
    await page.locator(terminal).first().waitFor();
    assert.ok(await firstInk,'The first impression should already use '+family);
    const words=await page.locator(terminal).evaluateAll(async labels=>{
      await document.fonts.ready;
      return labels.map(el=>el.textContent);
    });
    const {nodeIds}=await client.send('DOM.querySelectorAll',{nodeId:doc.nodeId,selector:terminal});
    const native=words.flatMap((word,i)=>/[\p{Script=Greek}\p{Script=Devanagari}]/u.test(word)?[i]:[]);
    assert.ok(native.length,title);
    for(const i of native){
      const {fonts}=await client.send('CSS.getPlatformFontsForNode',{nodeId:nodeIds[i]});
      assert.ok(fonts.some(f=>f.isCustomFont&&f.familyName.startsWith(family)),words[i]+' should use '+family);
    }
    await click('Catalogue');
  }
  await client.detach();
});

test('catalogue results distinguish repeated titles and explain matches outside the title', {timeout:45_000},async t=>{
  const {page,click}=await library(t,2);
  await page.evaluate(async bundle=>{
    const {saveTreeBankEntry,editBooks}=await import('/services/treeBankStore.ts');
    await editBooks(['book-1'],{note:'Check the lower occurrence. Compare the reconstructed reading.'});
    const date='2026-11-25T02:45:00.000Z';
    await saveTreeBankEntry({id:'second',bundle,sentence:bundle.sentence,framework:'minimalism',activeParseIndex:0,createdAt:date,updatedAt:date});
  },bundle);
  await page.reload();
  await click('Tree Bank, 3 saved');
  await page.getByRole('button',{name:'Open catalogue'}).waitFor();
  await page.keyboard.press('/');
  const field=page.getByRole('searchbox');
  const rows=page.locator('.lib-title');
  await rows.first().waitFor();
  const labels=await page.getByRole('button',{name:'Read '+sentence,exact:true}).evaluateAll(list=>list.map(b=>b.getAttribute('aria-description')));
  assert.equal(labels.length,2);
  assert.ok(labels[0]&&labels[1]&&labels[0]!==labels[1],'both books look identical');
  assert.doesNotMatch(await page.locator('.lib-contents').last().innerText(),/reconstructed/);
  for(const [query,expected] of [['reconstructed',/reconstructed/iu],['head movement',/head[ _-]movement/iu],['Mia',/What did Mia see/iu]]){
    await field.fill(query);
    await page.locator('.lib-contents[aria-busy="false"]').waitFor();
    const hit=page.getByRole('button',{name:'Read Question 1'});
    assert.match(await hit.innerText(),expected);
    assert.match(await hit.getAttribute('aria-description'),expected);
    await page.setViewportSize({width:320,height:568});
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    assert.ok(await hit.evaluate(b=>b.clientHeight<=b.parentElement.clientHeight+1&&b.scrollWidth<=b.clientWidth+1),'the match fits its row');
  }
});

test('the search prompt fits a landscape phone and Privacy is legible on backup paper', {timeout:45_000},async t=>{
  const {page,click}=await library(t,1,{width:844,height:390});
  await click('Open catalogue');
  const fits=await page.getByRole('searchbox').evaluate(field=>{
    const style=getComputedStyle(field,'::placeholder');
    const pen=document.createElement('canvas').getContext('2d');
    pen.font=style.fontStyle+' '+style.fontSize+' '+style.fontFamily;
    return pen.measureText(field.placeholder).width<=field.clientWidth+1;
  });
  assert.ok(fits,'clipped search prompt');
  await click('Backups');
  const link=page.getByRole('link',{name:'Privacy'});
  await readFile(join(root,'PRIVACY.md'));
  assert.equal(await link.getAttribute('href'),'https://github.com/francisronge/sylvan-architect-babel/blob/main/PRIVACY.md');
  const colour=await link.evaluate(a=>getComputedStyle(a).color);
  assert.ok(contrast(colour,['#e4d3b2'])>=4.5,'Privacy has too little contrast');
});

async function medianColour(page,png){
  return page.evaluate(async src=>{
    const image=new Image();
    image.src=src;
    await image.decode();
    const canvas=document.createElement('canvas');
    canvas.width=image.width;
    canvas.height=image.height;
    const ctx=canvas.getContext('2d');
    ctx.drawImage(image,0,0);
    const {data}=ctx.getImageData(0,0,canvas.width,canvas.height);
    return [0,1,2].map(i=>data.filter((_,j)=>j%4===i).sort()[Math.floor(data.length/8)]);
  },'data:image/png;base64,'+png.toString('base64'));
}

test('the catalogue search prompt stays legible in the red light downstairs', {timeout:45_000},async t=>{
  const {page,click}=await library(t);
  await click('Explore library');
  await click('Spiral stair');
  await click('Down to Recently deleted');
  await click('Open catalogue');
  const field=page.getByRole('searchbox',{name:'Find a tree'});
  const ink=await field.evaluate(el=>getComputedStyle(el,'::placeholder').color);
  // The paper is lit in WebGL, beneath the transparent search field.
  // The median excludes the letters and samples the actual paper grain.
  const paper=await medianColour(page,await field.screenshot());
  const ratio=contrast(ink,[[...paper,1]]);
  assert.ok(ratio>=4.5,'search contrast '+ratio.toFixed(2)+' on paper '+paper);
});

test('a stair landing accepts input before the next frame repaints the room', {timeout:45_000},async t=>{
  const {page,button}=await library(t,1,{width:1530,height:825});
  await button('Explore library').click();
  const world=page.locator('.lib-world');
  await page.evaluate(()=>{
    // Reduced motion has already committed the destination when its
    // controls appear. Keep the old canvas on screen until after input.
    window.requestAnimationFrame=()=>0;
  });
  await button('Spiral stair').dispatchEvent('click');
  await button('Down to Recently deleted').waitFor({state:'attached',timeout:3000});
  const box=await world.boundingBox();
  await page.mouse.move(box.x+.277*box.width,box.y+.497*box.height);
  const hint=page.locator('.lib-hint');
  assert.equal(await hint.evaluate(el=>el.hidden?'':el.textContent),'Down to Recently deleted');
});

test('the treads themselves lead downstairs and back up with mouse and touch', {timeout:45_000},async t=>{
  const {page,click,button}=await library(t,1,{width:1530,height:825},{},bundle,{hasTouch:true});
  const world=page.locator('.lib-world');
  for(const [name,x,y] of [['Down to Recently deleted',.54,.91],['Up to the library',.277,.497]]){
    const room=await world.boundingBox();
    await page.mouse.move(room.x+room.width*.16,room.y+room.height*.5);
    assert.equal(await page.locator('.lib-hint').innerText(),name,'the stair should name its destination before the walk');
    await click('Explore library');
    const direction=y>.8?/down.*deleted/i:/up.*(library|saved trees)/i;
    assert.equal(await page.getByRole('button',{name:'Spiral stair',description:direction}).count(),1,
      'the stair should announce its direction even when Recently deleted is empty');
    await click('Spiral stair');
    await button(name).waitFor({timeout:2500});
    const box=await world.boundingBox();
    const at=[box.x+box.width*x,box.y+box.height*y];
    await page.mouse.move(...at);
    assert.equal(await page.locator('.lib-hint').textContent(),name);
    if(y>.8)await page.mouse.click(...at);
    else await page.touchscreen.tap(...at);
    await page.locator('.lib[data-mode=gallery]').waitFor({timeout:2500});
  }
  await click('Open catalogue');
  await button('Read '+sentence).waitFor({timeout:2500});
});

test('a slash in the room focuses the catalogue, and Escape clears a search before putting the book back', {timeout:40_000}, async t=>{
  const {page,click}=await library(t,3);
  await page.keyboard.press('/');
  const input=page.getByRole('searchbox',{name:'Find a tree'});
  await input.waitFor({timeout:5000});
  assert.equal(await input.evaluate(n=>n===document.activeElement),true);
  await page.keyboard.type('head movement');
  await page.locator('.lib-row-title').first().waitFor({timeout:6500});
  assert.equal(await page.locator('.lib-row-title').count(),3);
  await page.keyboard.press('Escape');
  assert.equal(await input.inputValue({timeout:2000}),'');
  await click('Galleries');
  await page.keyboard.press('/');
  assert.equal(await input.evaluate(n=>n===document.activeElement),true);
  await page.keyboard.type('Question /');
  assert.equal(await input.inputValue(),'Question /');
});

test('a long Catalogue can jump by date, keep a result and reach the first and last titles on a phone', {timeout:50_000},async t=>{
  const {page,button,click}=await library(t,64,{width:390,height:844});
  await click('Open catalogue');
  const slider=page.getByRole('slider',{name:'Catalogue page'});
  await slider.waitFor({timeout:2200});
  const turns=async()=>Number(await slider.getAttribute('max'));
  assert.ok(await turns()>=7);
  const bounds=await slider.boundingBox();
  assert.ok(bounds.width>85&&bounds.height>=34,JSON.stringify(bounds));
  await page.mouse.click(bounds.x+bounds.width*.59,bounds.y+bounds.height/2);
  assert.ok(+await slider.inputValue()>1&&+await slider.inputValue()<await turns());
  const active=await page.locator('.lib-row-title').first().textContent();
  await click('Read '+active);
  await click('Catalogue');
  assert.equal(await page.locator('.lib-title[aria-current=location]').getAttribute('aria-label'),'Read '+active);
  await slider.press('End');
  await button('Read Question 63').waitFor({timeout:2200});
  assert.equal(await button('Next page').isDisabled(),true);
  const stamp=page.locator('.lib-leaf.recto .lib-running span');
  assert.match(await stamp.textContent(),/Sep.*2026/);
  assert.match(await slider.getAttribute('aria-valuetext'),/Sep.*2026/);
  await slider.press('Home');
  await button('Read '+sentence).waitFor({timeout:2200});
  assert.equal(await button('Previous page').isDisabled(),true);
  await page.keyboard.press('/');
  const field=page.getByRole('searchbox');
  assert.ok(await field.evaluate(node=>node===document.activeElement));
  await field.fill('Question 63');
  await page.locator('.lib-contents[aria-busy=false]').waitFor();
  assert.equal(await slider.count(),0);
  await click('Clear search');
  await page.setViewportSize({width:1198,height:830});
  await page.locator('.lib-folio:not(.is-single)').waitFor();
  await slider.press('End');
  await button('Read Question 63').waitFor({timeout:2200});
  await slider.press('ArrowLeft');
  for(const side of ['recto','verso']){
    const leaf=page.locator('.lib-leaf.'+side);
    const numbers=(await leaf.locator('.lib-title em').allTextContents()).map(s=>parseInt(s,10));
    assert.ok(numbers.length>1);
    assert.ok((await leaf.locator('.lib-running').textContent()).includes(numbers[0]+'–'+numbers.at(-1)),
      'the running head must identify the exact entries on the '+side);
  }
});

test('the page control, backup and gallery link leave three titles readable on a short phone', {timeout:45_000},async t=>{
  const {page,click,button}=await library(t,42,{width:568,height:320});
  const gallery=await page.evaluate(async()=>{
    const bank=await import('/services/treeBankStore.ts');
    const {id}=await bank.saveGallery('Seminar');
    await bank.editBooks((await bank.library()).entries.map(book=>book.id),{gallery:id});
    return id;
  });
  await click('Open catalogue');
  const foot=page.locator('.lib-leaf.recto .lib-foot');
  for(const [where,action] of [['','Back up trees'],[gallery,'Visit gallery']]){
    await page.getByRole('combobox',{name:'Gallery'}).selectOption(where);
    await button(action).waitFor({timeout:2200});
    await page.locator('.lib-leaf.recto .lib-title').nth(2).waitFor({timeout:2000});
    const bounds=await foot.evaluate(el=>[el.clientWidth,el.scrollWidth]);
    assert.ok(bounds[1]<=bounds[0]+1,action+' '+bounds);
    const slider=page.getByRole('slider',{name:'Catalogue page'});
    const box=await slider.boundingBox({timeout:2000});
    assert.ok(box.width>=38&&box.height>=29,JSON.stringify(box));
    await slider.press('End');
    await button('Read Question 41').waitFor({timeout:2000});
  }
  await click('All trees');
  await button('Back up trees').waitFor({timeout:2200});
});

test('the catalogue remembers the search and the actual volume, including a turn from a spread to one leaf', {timeout:55_000}, async t=>{
  const {page,click,button}=await library(t,27);
  await click('Open catalogue');
  const input=page.getByRole('searchbox',{name:'Find a tree'});
  await input.fill('Question');
  await click('Next page');
  const pageTitles=()=>page.locator('.lib-row-title').allTextContents();
  const before=await pageTitles();
  const chosen=before.at(-1);
  await click('Read '+chosen);
  await button('Put back').waitFor();
  await click('Catalogue');
  await input.waitFor();
  assert.equal(await input.inputValue(),'Question');
  await button('Read '+chosen).waitFor({timeout:3000});
  assert.deepEqual(await pageTitles(),before);
  await click('Read '+chosen);
  await page.setViewportSize({width:390,height:844});
  await click('Catalogue');
  await button('Read '+chosen).waitFor({timeout:3000});
  assert.ok((await pageTitles()).includes(chosen));
  await click('Clear search');
  await button('Read '+sentence).waitFor({timeout:3000});
});

function observeWorkReads(page){
  return page.evaluateHandle(()=>{
    const get=IDBObjectStore.prototype.get;
    const reads=[];
    IDBObjectStore.prototype.get=function(key){
      if(this.name==='savedWorks')reads.push(key);
      return get.call(this,key);
    };
    return reads;
  });
}

test('returning from Replay resumes the filtered catalogue at the book, even on a different sized leaf', {timeout:45_000},async t=>{
  const {page,click}=await library(t,28);
  await click('Open catalogue');
  const field=page.getByRole('searchbox',{name:'Find a tree'});
  await field.fill('head movement');
  await page.locator('.lib-contents[aria-busy="false"]').waitFor();
  await click('Next page');
  const name=(await page.locator('.lib-row-title').allTextContents()).at(-1);
  await click('Read '+name);
  await click('Replay');
  await page.locator('[data-babel-replay-panel]').waitFor();
  await page.setViewportSize({width:390,height:844});
  const reads=await observeWorkReads(page);
  const sizes=await page.evaluateHandle(()=>{
    const pages={book:[],catalogue:[]};
    function frame(){
      // The saved book lays ink across both leaves with display:contents.
      // Measure its painted tree, then the catalogue's actual right leaf.
      const tree=document.querySelector('.lib-folio .lib-record .lib-tree');
      const leaf=document.querySelector('.lib-folio.is-catalogue .lib-leaf.recto');
      if(tree)pages.book.push(tree.getBoundingClientRect().width);
      if(leaf)pages.catalogue.push(leaf.getBoundingClientRect().width);
      if(!leaf||!document.querySelector('.lib[data-engine=scene]'))requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
    return pages;
  });
  await click('Tree Bank, 28 saved');
  await page.locator('.lib[data-engine=scene]').waitFor();
  assert.equal(await page.locator('.lib-title-edit').innerText(),name);
  assert.equal(await page.getByRole('button',{name:'Enlarge tree'}).evaluate(el=>el.matches(':focus-visible')),false,
    'a pointer return should not frame the printed tree');
  await click('Catalogue');
  assert.equal(await field.count(),1,'the catalogue returns to the search from this book');
  assert.equal(await field.inputValue(),'head movement');
  await page.locator('.lib-contents[aria-busy="false"]').waitFor();
  const found=page.locator('.lib-title[aria-current=location]');
  assert.equal(await found.getAttribute('aria-label',{timeout:2000}),'Read '+name);
  assert.ok(await found.isVisible());
  await page.waitForFunction(pages=>pages.catalogue.length,sizes);
  for(const [source,widths] of Object.entries(await sizes.jsonValue())){
    assert.ok(widths.length&&widths.every(width=>width>260),'every visible '+source+' page must be sized to the reader, got '+widths.join(', '));
  }
  if(process.env.BABEL_BROWSER_EVIDENCE)await page.screenshot({path:join(process.env.BABEL_BROWSER_EVIDENCE,'returned-catalogue.png')});
  assert.deepEqual(await reads.jsonValue(),[],'the same listing should still know its syntax after Replay');
  await click('Close catalogue');
  await click('Tree Bank, open');
  await page.locator('[data-babel-replay-panel]').waitFor();
  await click('Tree Bank, 28 saved');
  await click('Open catalogue');
  assert.equal(await field.inputValue(),'','closing a resumed search leaves it closed');
});

test('returning from Replay finds a later catalogue result after the list changes', {timeout:55_000},async t=>{
  const {page,button,click}=await library(t,34,{width:390,height:844});
  await click('Open catalogue');
  const field=page.getByRole('searchbox');
  await field.fill('Question');
  const item=page.getByRole('button',{name:'Read Question 30',exact:true});
  for(let i=0;i<33&&!await item.isVisible();i++)await field.press('PageDown');
  await item.press('Enter');
  await button('Replay').press('Enter');
  await page.locator('[data-babel-replay-panel]').waitFor();
  const destination=await page.evaluate(()=>({
    name:document.activeElement.getAttribute('aria-label'),inBook:document.activeElement.closest('main')!==null,
  }));
  assert.ok(destination.inBook&&destination.name?.includes('Replay')&&destination.name.includes(sentence),
    'keyboard entry should announce Replay and its sentence, got '+JSON.stringify(destination));
  await page.evaluate(async()=>{await (await import('/services/treeBankStore.ts')).editBooks(['book-1'],{removed:true});});
  await button('Tree Bank, 33 saved').press('Enter');
  assert.equal(await page.locator('.lib-title-edit').innerText(),'Question 30');
  assert.ok(await button('Enlarge tree').evaluate(el=>el===document.activeElement),
    'returning by keyboard should resume at the tree and its spoken outline');
  await click('Catalogue');
  assert.equal(await field.inputValue(),'Question');
  const inView=async()=>{
    await item.waitFor({timeout:2500});
    const {y,height}=await item.boundingBox();
    assert.ok(y>=0&&y+height<=844,'the original row should be visible on return, got '+y+' to '+(y+height));
  };
  await inView();
  if(process.env.BABEL_BROWSER_EVIDENCE)await page.screenshot({path:join(process.env.BABEL_BROWSER_EVIDENCE,'returned-later-title.png')});
  // Reading the book before opening Replay follows the same path back.
  await click('Read Question 30');
  await click('Replay');
  await page.locator('[data-babel-replay-panel]').waitFor();
  await click('Tree Bank, 33 saved');
  assert.equal(await page.locator('.lib-title-edit').innerText(),'Question 30');
  await click('Catalogue');
  await inView();
  await click('Close catalogue');
  await page.locator('.lib[data-engine=scene]').waitFor();
  await click('Open catalogue');
  assert.equal(await page.getByRole('searchbox',{name:'Find a tree'}).inputValue(),'');
});

test('the Catalogue can narrow a sentence by exact node case, a relation phrase and a private note', {timeout:45_000},async t=>{
  const {page,click}=await library(t);
  const other=exampleBundle(sentence,JSON.parse(JSON.stringify(saved.analyses[0].derivationStages,
    (key,value)=>key==='label'&&value==='VP'?'vP':value)));
  await page.evaluate(async bundle=>{
    const bank=await import('/services/treeBankStore.ts');
    const date='2026-11-24T12:00:00.000Z';
    await bank.saveTreeBankEntry({id:'little',bundle,sentence:bundle.sentence,framework:'minimalism',
      activeParseIndex:0,createdAt:date,updatedAt:date});
    await bank.editBooks(['little'],{title:'Light verb',note:'My private seminar reading'});
  },other);
  await page.reload();
  await click('Tree Bank, 2 saved');
  await click('Open catalogue');
  const field=page.getByRole('searchbox');
  const rows=page.locator('.lib-title');
  async function check(query,titles){
    await field.fill(query);
    await page.locator('.lib-contents[aria-busy="false"]').waitFor();
    assert.deepEqual(await page.locator('.lib-row-title').allTextContents(),titles,query);
  }
  await check('vP',['Light verb']);
  assert.equal(await rows.getAttribute('aria-description'),'Node · vP');
  await check('VP',[sentence]);
  assert.equal(await rows.getAttribute('aria-description'),'Node · VP');
  await check('vp',[sentence,'Light verb']);
  await check('Mia "head movement" vP',['Light verb']);
  assert.match(await rows.getAttribute('aria-description'),/Node · vP/);
  assert.doesNotMatch(await rows.innerText(),/seminar/);
  await check('seminar Mia vP',['Light verb']);
  await check('seminar Mia VP',[]);
  await check('"Mia did"',[]);
});

test('a note edit and a changed gallery keep the verified syntax of unchanged books', {timeout:50_000},async t=>{
  const {page,click}=await library(t,7);
  await click('Open catalogue');
  const field=page.getByRole('searchbox');
  const ready=()=>page.locator('.lib-contents[aria-busy="false"]').waitFor();
  await field.fill('head movement');
  await ready();
  const reads=await observeWorkReads(page);
  await page.evaluate(async()=>{
    const bank=await import('/services/treeBankStore.ts');
    const gallery=await bank.saveGallery('Reading group');
    await bank.editBooks(['book-1'],{title:'Seminar',note:'Compare in class',gallery:gallery.id});
  });
  await page.getByRole('button',{name:'Read Seminar'}).waitFor();
  await ready();
  assert.deepEqual(await reads.jsonValue(),[],'editing details must not reopen an entire shelf of analyses');
  await field.fill('class VP');
  await ready();
  assert.deepEqual(await page.locator('.lib-row-title').allTextContents(),['Seminar']);
  assert.deepEqual(await reads.jsonValue(),[]);
});

test('a syntax search survives reading and reopening the catalogue without rereading every save', {timeout:55_000},async t=>{
  const {page,click}=await library(t,10);
  await click('Open catalogue');
  const input=page.getByRole('searchbox',{name:'Find a tree'});
  const ready=()=>page.locator('.lib-contents[aria-busy="false"]').waitFor();
  const reads=await observeWorkReads(page);
  await input.fill('head movement');
  await ready();
  assert.equal(await page.locator('.lib-list-heading span').textContent(),'10');
  assert.equal((await reads.jsonValue()).length,10);
  await click('Read Question 1');
  await page.locator('.lib-tree .lib-impression svg').waitFor();
  await reads.evaluate(list=>{list.length=0;});
  await click('Catalogue');
  await ready();
  assert.equal(await input.inputValue(),'head movement');
  assert.equal(await page.locator('.lib-title[aria-current]').getAttribute('aria-label'),'Read Question 1');
  assert.deepEqual(await reads.jsonValue(),[]);
  await click('Close catalogue');
  await page.keyboard.press('/');
  await input.fill('head movement');
  await ready();
  await page.getByText('10 trees',{exact:true}).waitFor();
  assert.deepEqual(await reads.jsonValue(),[]);
});

test('syntax survives a reload without reopening saved trees, and a damaged cache repairs itself', {timeout:55_000},async t=>{
  const {page,click}=await library(t,8);
  await page.evaluate(async()=>{
    const bank=await import('/services/treeBankStore.ts');
    await bank.editBooks(['book-1'],{note:'Private lecture notes'});
  });
  const find=async()=>{
    await click('Open catalogue');
    const reads=await page.evaluateHandle(()=>{
      const seen=new Set(),get=IDBObjectStore.prototype.get;
      IDBObjectStore.prototype.get=function(...args){
        if(this.name==='savedWorks')seen.add(this.transaction);
        return get.apply(this,args);
      };
      return seen;
    });
    await page.getByRole('searchbox').fill('VP "head movement"');
    await page.locator('.lib-contents[aria-busy="false"]').waitFor();
    assert.equal(await page.locator('.lib-list-heading span').textContent(),'8');
    assert.match(await page.locator('.lib-title').first().getAttribute('aria-description'),/Node · VP.*Relation · /);
    return reads.evaluate(seen=>seen.size);
  };
  const reopen=async()=>{
    await page.reload();
    await click('Tree Bank, 8 saved');
    await page.locator('.lib[data-engine=scene]').waitFor();
    return find();
  };
  assert.equal(await find(),2,'one transaction per four books');
  assert.equal(await reopen(),0,'reload should reuse only the verified labels and relation names');
  const data=await page.evaluate(async()=>new Promise((resolve,reject)=>{
    const request=indexedDB.open('sylvan-architect-babel');
    request.onerror=()=>reject(request.error);
    request.onsuccess=()=>{
      const db=request.result,tx=db.transaction('syntaxTerms','readwrite');
      const store=tx.objectStore('syntaxTerms'),all=store.getAll();
      all.onsuccess=()=>store.put({...all.result[0],terms:[['Node','bogus']]});
      tx.oncomplete=()=>{db.close();resolve(all.result);};
      tx.onabort=()=>{db.close();reject(tx.error);};
    };
  }));
  assert.equal(data.length,1,'copies share one vocabulary');
  assert.deepEqual(Object.keys(data[0]).sort(),['id','sha256','terms','version']);
  // Some lexical leaves have a word as their label. Only actual node
  // labels and relation names may survive, in their original case.
  const nodes=new Set(),relations=new Set();
  function visit(node){nodes.add(node.label);node.children?.forEach(visit);}
  for(const analysis of bundle.analyses){
    visit(analysis.tree);
    analysis.finalForest?.forEach(visit);
    for(const stage of analysis.derivationStages){
      stage.workspaceForest.forEach(visit);
      stage.relations.forEach(r=>relations.add(r.relation));
    }
  }
  assert.deepEqual(new Set(data[0].terms.map(([kind,text])=>kind+' · '+text)),
    new Set([...Array.from(nodes,x=>'Node · '+x),...Array.from(relations,x=>'Relation · '+x)]));
  assert.doesNotMatch(JSON.stringify(data),/Question|What did Mia see|book-1|derivationStages|lecture notes/);
  assert.equal(await reopen(),2,'unverified labels must never decide the results');
  assert.equal(await reopen(),0);
});

test('refreshing the shelf checks the syntax of a replacement even when its ID and date match', {timeout:45_000},async t=>{
  const {page,click}=await library(t,2);
  await click('Open catalogue');
  const field=page.getByRole('searchbox',{name:'Find a tree'});
  await field.fill('head movement');
  const count=page.locator('.lib-list-heading span');
  await count.getByText('2',{exact:true}).waitFor();
  await page.evaluate(async bundle=>{
    const bank=await import('/services/treeBankStore.ts');
    const id='book-1';
    const {createdAt,updatedAt}= (await bank.loadTreeBankEntry(id)).entry;
    for(const stage of bundle.analyses[0].derivationStages)stage.relations=[];
    await bank.removeTreeBankEntry(id);
    await bank.saveTreeBankEntry({id,bundle,sentence:bundle.sentence,framework:'minimalism',
      activeParseIndex:0,createdAt,updatedAt});
    await bank.editBooks([id],{title:'A replacement'});
  },bundle);
  await field.fill('replacement');
  await page.getByRole('button',{name:'Read A replacement'}).first().waitFor();
  await field.fill('head movement');
  await page.locator('.lib-contents[aria-busy="false"]').waitFor();
  assert.equal(await count.textContent(),'1');
  assert.deepEqual(await page.locator('.lib-row-title').allTextContents(),[sentence]);
});

test('a stale Create & move keeps the current selection and leaves no empty gallery', {timeout:50_000},async t=>{
  const {page,button,click}=await library(t,3);
  await click('Open catalogue');
  await click('Select');
  await click('Select Question 1');
  await click('Select Question 2');
  await click('Move');
  const name=page.getByRole('textbox',{name:'New gallery name'});
  await name.fill('Relative clauses');
  await page.evaluate(async()=>{
    const bank=await import('/services/treeBankStore.ts');
    await bank.removeTreeBankEntry('book-1');
  });
  await click('Create & move');
  await page.getByRole('dialog').getByRole('alert').waitFor();
  const available=()=>page.evaluate(async()=>(await import('/services/treeBankStore.ts')).library());
  const after=await available();
  assert.deepEqual(after.galleries,[]);
  assert.equal(after.entries.find(b=>b.id==='book-2').gallery,null);
  await page.getByRole('dialog').getByRole('button',{name:'Close',exact:true}).click();
  assert.equal(await button('Select Question 2').getAttribute('aria-pressed'),'true');
  await page.getByText('1 selected',{exact:true}).waitFor({timeout:4000});
  await click('Move');
  await name.fill('Relative clauses');
  await click('Create & move');
  await button('Read Question 2').waitFor();
  const moved=await available();
  assert.equal(moved.galleries.length,1);
  assert.equal(moved.entries.find(b=>b.id==='book-2').gallery,moved.galleries[0].id);
});

test('Undo in the catalogue restores the last deletion without cancelling a new selection', {timeout:45_000},async t=>{
  const {page,button,click}=await library(t,3);
  await click('Open catalogue');
  await click('Select');
  await click('Select Question 1');
  await click('Delete');
  await button('Undo').waitFor();
  await click('Select');
  await click('Select Question 2');
  await click('Undo');
  await page.getByText('Restored to the library',{exact:true}).waitFor();
  assert.equal(await button('Select Question 2').count(),1);
  assert.equal(await button('Select Question 2').getAttribute('aria-pressed'),'true');
  assert.equal(await button('Select Question 1').getAttribute('aria-pressed'),'false');
});

test('Undo leaves the catalogue’s return link usable above a deleted book on a phone', {timeout:45_000},async t=>{
  const {page,button,click}=await library(t,2,{width:393,height:695},{},bundle,{isMobile:true,hasTouch:true});
  await click('Open catalogue');
  await click('Select');
  await click('Select Question 1');
  await click('Delete');
  const undo=button('Undo');
  await undo.waitFor();
  await click('Recently deleted');
  const back=button('All trees');
  await back.waitFor();
  for(const [width,height] of [[393,695],[568,320]]){
    await page.setViewportSize({width,height});
    await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
    const hit=await back.evaluate(el=>{
      const box=el.getBoundingClientRect();
      return [.15,.5,.85].every(y=>el.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height*y)));
    });
    assert.ok(hit,'the confirmation covers the way out of Recently deleted at '+width+'px');
  }
  await back.tap();
  await undo.tap();
  await button('Read Question 1').waitFor();
});

test('the catalogue can undo a deletion or restore it after reload without losing the book, note, gallery or Replay', {timeout:65_000}, async t=>{
  const {page,click}=await library(t,2);
  await page.evaluate(async()=>{
    const {editBooks,saveGallery}=await import('/services/treeBankStore.ts');
    const gallery=await saveGallery('Raising');
    await editBooks(['book-1'],{note:'Compare the lower copy',gallery:gallery.id});
  });
  await click('Open catalogue');
  const catalogue=page.getByRole('region',{name:'Catalogue of catalogues'});
  const item=catalogue.locator('li').filter({hasText:'Question 1'});
  const move=async action=>{
    await click('Select');
    await click('Select Question 1');
    await click(action);
  };
  await move('Delete');
  const history=()=>page.evaluate(async()=> (await (await import('/services/treeBankStore.ts')).library()));
  await page.getByRole('button',{name:'Undo'}).waitFor({timeout:4000});
  assert.equal((await history()).removed[0]?.title,'Question 1');
  await click('Undo');
  await item.waitFor();
  assert.equal((await history()).removed.length,0);
  await move('Delete');
  await page.getByRole('button',{name:'Undo'}).waitFor();
  await page.reload();
  await click('Tree Bank, 1 saved');
  await click('Open catalogue');
  await click('Recently deleted');
  await move('Restore');
  await page.getByText('Restored to the library',{exact:true}).waitFor();
  await click('All trees');
  const data=await history();
  assert.equal(data.entries.find(e=>e.id==='book-1').gallery,data.galleries[0].id);
  assert.equal(data.entries.find(e=>e.id==='book-1').note,'Compare the lower copy');
  await catalogue.getByRole('searchbox').fill('lower copy');
  await catalogue.locator('.lib-contents[aria-busy="false"]').waitFor();
  assert.equal(await catalogue.locator('li').count(),1);
  await catalogue.getByRole('searchbox').fill('head movement');
  await catalogue.getByRole('combobox',{name:'Gallery'}).selectOption({label:'Raising'});
  await item.waitFor();
  assert.equal(await catalogue.getByRole('searchbox').inputValue(),'head movement');
  assert.equal(await catalogue.locator('li').count(),1);
  await item.getByRole('button',{name:'Read Question 1'}).click();
  await page.locator('.lib-tree .lib-impression svg').first().waitFor();
  await click('Replay');
  await page.locator('svg[data-babel-tree][data-babel-rendered-step]').first().waitFor({timeout:5000});
});

test('reopening the same book downstairs shows its tree on the first spread', {timeout:45_000},async t=>{
  const {page,click}=await library(t);
  await click('Open catalogue');
  await click('Read '+sentence);
  const ink=page.locator('.lib-impression svg');
  await ink.waitFor();
  const words=await ink.textContent();
  await click('Delete');
  await click('Open catalogue');
  await click('Recently deleted');
  const firstSpread=firstBookFrame(page);
  await click('Read '+sentence);
  assert.equal(await firstSpread,words,'the open book flashed a blank page before reprinting the same tree');
  await click('Restore');
});

test('Erase identifies the selected copy and cannot erase it after a restore in another tab', {timeout:50_000},async t=>{
  const {page,click}=await library(t,2,{width:568,height:320});
  await page.evaluate(async()=>{
    const {editBooks}=await import('/services/treeBankStore.ts');
    await editBooks(['book-1'],{note:'For the seminar',removed:true});
  });
  await click('Open catalogue');
  await click('Recently deleted');
  await click('Read Question 1');
  await click('Erase');
  const dialog=page.getByRole('dialog',{name:'Permanently erase this tree?'});
  await dialog.waitFor();
  const text=await dialog.innerText();
  assert.match(text,/This cannot be undone\./);
  assert.ok(await dialog.evaluate(el=>[...el.querySelectorAll('button')].every(b=>b.getBoundingClientRect().bottom<=innerHeight&&b.getBoundingClientRect().right<=innerWidth)));
  assert.ok(text.includes('Question 1')&&text.includes('For the seminar')&&text.includes(sentence),text);
  assert.equal(await dialog.evaluate(el=>document.activeElement?.textContent.trim()),'Cancel');
  const second=await page.context().newPage();
  await second.goto(new URL('/',page.url()).href);
  await second.evaluate(async()=>{
    const {editBooks}=await import('/services/treeBankStore.ts');
    await editBooks(['book-1'],{removed:false});
  });
  await second.close();
  await dialog.getByRole('button',{name:'Erase permanently'}).click();
  await dialog.getByRole('alert').waitFor({timeout:3200});
  assert.equal(await page.evaluate(async()=>(await (await import('/services/treeBankStore.ts')).library()).entries.length),2);
  await click('Cancel');
  await page.locator('.lib-record .lib-slip').waitFor();
  await click('Put back');
});

test('a removed gallery falls back to All trees for results, opening and backups', {timeout:45_000},async t=>{
  const {page,click}=await library(t,2);
  const group=await page.evaluate(async()=>{
    const {editBooks,saveGallery}=await import('/services/treeBankStore.ts');
    const room=await saveGallery('Control');
    await editBooks(['book-1'],{gallery:room.id});
    return room.id;
  });
  await click('Open catalogue');
  await click('Galleries');
  await click('Browse Control');
  await page.getByRole('button',{name:'Read Question 1',exact:true}).waitFor();
  assert.equal(await page.locator('.lib-title').count(),1);
  await page.evaluate(async id=>{await (await import('/services/treeBankStore.ts')).removeGallery(id);},group);
  await page.getByRole('heading',{name:'All trees',exact:true}).waitFor();
  assert.equal(await page.locator('.lib-title').count(),2);
  await click('Backups');
  assert.equal(await page.getByRole('button',{name:'Save this gallery'}).count(),0);
  await click('Close');
  await click('Read Question 1');
  await page.locator('.lib-tree .lib-impression').waitFor();
});

test('short landscape pages make room for titles and a mixed desktop register aligns the first line', {timeout:50_000},async t=>{
  const {page,click}=await library(t,18,{width:1376,height:910});
  await page.evaluate(async()=>{
    const {editBooks}=await import('/services/treeBankStore.ts');
    await editBooks(['book-1','book-3'],{title:'Can this question fit on one line or will it run over onto a second?'});
    await editBooks(['book-3'],{title:'Another long question in the middle of the list of saved work'});
  });
  await click('Open catalogue');
  const titles=page.locator('.lib-row-title');
  await titles.filter({hasText:'Can this question'}).first().waitFor();
  const lines=await titles.evaluateAll(rows=>rows.map(row=>{
    const {top,height}=row.getBoundingClientRect();
    return {top,height};
  }));
  assert.ok(lines.some(line=>line.height>lines[0].height*1.5),'the test needs both one- and two-line titles');
  const spacing=lines.slice(1).map(({top},i)=>top-lines[i].top);
  assert.ok(Math.max(...spacing)-Math.min(...spacing)<1,'uneven spacing '+spacing);
  const gaps=spacing.map((distance,i)=>distance-lines[i].height);
  assert.ok(Math.min(...gaps)>=lines[0].height/2,'a wrapped title left less than half a line before the next entry: '+gaps);
  assert.ok(lines.length>=7,'large desktop shows '+lines.length+' titles');
  for(const [width,height] of [[568,320],[844,390]]){
    await page.setViewportSize({width,height});
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    const first=await titles.first().evaluate(row=>({width:row.clientWidth,height:row.clientHeight,needed:row.scrollHeight}));
    assert.ok(first.height>=first.needed-1,'the whole short sentence should be readable at '+width);
    assert.ok(first.width>=104,width+'px landscape left '+first.width+'px to read the sentence');
    assert.ok(await titles.count()>=(width===568?3:4),'too few titles at '+width);
    assert.ok(await page.locator('.lib-contents').evaluate(b=>b.scrollHeight<=b.clientHeight+1));
  }
});

test('a phone catalogue has legible named ribbons, large targets and space for eight titles', {timeout:55_000},async t=>{
  const {page,click}=await library(t,20,{width:390,height:844},{},bundle,{hasTouch:true,isMobile:true});
  await click('Open catalogue');
  const image=page.locator('.lib-frontispiece img');
  const folded=await image.evaluate(async img=>{await img.decode();return img.naturalWidth;});
  assert.ok(folded>0&&folded<866,'a phone downloaded the full engraving for a hidden leaf');
  const labels=page.locator('.lib-ribbons button');
  async function checkRibbons(width){
    const faults=await labels.evaluateAll(buttons=>buttons.flatMap(el=>{
      const rect=el.getBoundingClientRect();
      const ink=Number.parseFloat(getComputedStyle(el).fontSize);
      const fits=el.scrollWidth<=el.clientWidth+1&&el.scrollHeight<=el.clientHeight+1;
      const inside=rect.left>=0&&rect.right<=innerWidth+.5&&rect.bottom<=innerHeight+.5;
      return ink<13||!fits||!inside||rect.height<44||rect.width<44?[{action:el.textContent,ink,inside,fits,width:rect.width,height:rect.height}]:[];
    }));
    assert.deepEqual(faults,[],width+'px labels');
  }
  for(const [width,height,min] of [[390,844,8],[320,568,6],[430,932,9]]){
    await page.setViewportSize({width,height});
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    assert.deepEqual(await labels.allTextContents(),['Close','Galleries','Select','Backups']);
    await checkRibbons(width);
    const targets=await page.locator('.lib-contents .lib-title').evaluateAll(items=>items.map(b=>b.getBoundingClientRect().height));
    assert.ok(targets.length>=min,width+'px shows '+targets.length+' titles');
    assert.ok(targets.every(h=>h>=40),width+'px title targets '+targets);
    await click('Galleries');
    await checkRibbons(width);
    await click('Catalogue');
    await click('Select');
    await checkRibbons(width);
    await click('Cancel');
  }
  await page.setViewportSize({width:1050,height:720});
  await image.waitFor();
  await page.waitForFunction(()=>document.querySelector('.lib-frontispiece img')?.naturalWidth===866);
  assert.ok(await page.getByRole('searchbox',{name:'Find a tree'}).isVisible());
});

// iOS Safari and Android Chrome can shrink only the visual viewport.
// Playwright's mobile profiles don't open a software keyboard themselves.
async function keyboardViewport(page,height,scale=1,offsetTop=0){
  await page.evaluate(async ({height,scale,offsetTop})=>{
    const view=window.visualViewport;
    for(const [key,value] of Object.entries({height,scale,offsetTop,pageTop:offsetTop+scrollY})){
      if(height)Object.defineProperty(view,key,{configurable:true,value});
      else delete view[key];
    }
    view.dispatchEvent(new Event('resize'));
    await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(done))));
  },{height,scale,offsetTop});
}

async function penOpacity(page){
  return page.locator('.lib-pen').evaluate(async el=>{
    await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
    await Promise.all(el.getAnimations().map(a=>a.finished.catch(()=>{})));
    return Number(getComputedStyle(el).opacity);
  });
}

test('the Catalogue pen waits for writing and leaves the search prompt clear', {timeout:35_000},async t=>{
  const {page,click}=await library(t,1);
  await click('Open catalogue');
  await page.emulateMedia({reducedMotion:'no-preference'});
  const field=page.getByRole('searchbox');
  await field.click();
  await field.press('ArrowDown');
  assert.equal(await penOpacity(page),0,'navigation covered the prompt');
  await page.keyboard.insertText('M');
  assert.equal(await penOpacity(page),1,'the first letter needs the pen');
  await page.waitForFunction(()=>getComputedStyle(document.querySelector('.lib-pen')).opacity==='0',null,{timeout:3500});
  assert.equal(await field.inputValue(),'M');
  await field.blur();
  await field.focus();
  assert.equal(await penOpacity(page),0,'returning to a search is not an edit');
  for(const [letter,clear] of [['i',()=>click('Clear search')],['M',()=>field.press('Backspace')]]){
    await page.keyboard.insertText(letter);
    assert.equal(await penOpacity(page),1);
    // Waiting for the transition to finish misses the nib flashing
    // over the first word of the placeholder as the caret jumps back.
    const reset=await field.evaluateHandle(input=>({firstFrame:new Promise(resolve=>{
      requestAnimationFrame(function check(){
        if(input.value)return requestAnimationFrame(check);
        resolve(document.querySelector('.lib-pen').checkVisibility({opacityProperty:true}));
      });
    })}));
    await clear();
    assert.equal(await field.inputValue(),'');
    assert.equal(await reset.evaluate(r=>r.firstFrame),false,'pen over the prompt on clearing the search');
    await reset.dispose();
  }
});

test('the writing pen follows touch typing on the paper, including a new line and a keyboard resize', {timeout:45_000},async t=>{
  const {page,button,click}=await library(t,1,{width:393,height:695},{},bundle,{isMobile:true,hasTouch:true});
  await click('Open catalogue');
  await click('Read '+sentence);
  await button('Add a note').tap();
  const note=page.getByRole('textbox',{name:'Note',exact:true});
  const pen=page.locator('.lib-pen');
  await note.waitFor();
  assert.ok(await page.evaluate(()=>matchMedia('(pointer: coarse)').matches));
  assert.ok(await pen.locator('i').isHidden(),'respect reduced motion');
  await page.emulateMedia({reducedMotion:'no-preference'});
  await keyboardViewport(page,358);
  await note.fill('Why');
  await pen.evaluate(el=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
  assert.notEqual(await pen.evaluate(el=>getComputedStyle(el).display),'none','show the pen when typing by touch');
  async function tip(){
    return pen.evaluate(async el=>{
      await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
      await Promise.all(el.getAnimations().map(a=>a.finished.catch(()=>{})));
      const style=getComputedStyle(el),matrix=new DOMMatrix(style.transform);
      const barrel=el.querySelector('i').getBoundingClientRect();
      return {x:el.offsetLeft+matrix.e,y:el.offsetTop+matrix.f,opacity:Number(style.opacity),events:style.pointerEvents,
        top:barrel.top,right:barrel.right,length:parseFloat(style.height)};
    });
  }
  const first=await tip();
  assert.equal(first.opacity,1);
  assert.equal(first.events,'none');
  assert.ok(first.length>70&&first.top>=0&&first.right<=393,JSON.stringify(first));
  const line=await note.evaluate(el=>parseFloat(getComputedStyle(el).lineHeight));
  await page.keyboard.insertText(' does the verb move');
  const along=await tip();
  assert.ok(along.x>first.x+40&&Math.abs(along.y-first.y)<1,JSON.stringify({first,along}));
  await page.keyboard.insertText('\nWhy');
  const next=await tip();
  assert.ok(Math.abs(next.x-first.x)<1&&Math.abs(next.y-first.y-line)<1,JSON.stringify({first,next,line}));
  const before=await note.boundingBox();
  await keyboardViewport(page,0);
  const after=await note.boundingBox();
  const moved=await tip();
  assert.ok(Math.abs((moved.y-next.y)-(after.y-before.y))<1,JSON.stringify({before,after,next,moved}));
  await page.emulateMedia({reducedMotion:'reduce'});
  assert.ok(await pen.locator('i').isHidden());
  await button('Save note').tap();
  assert.equal(await button('Edit note').textContent(),'Why does the verb move\nWhy');
  assert.equal(await pen.count(),0);
});

test('the nib follows each paragraph and both sides of a change in writing direction', {timeout:45_000},async t=>{
  const {page,button,click}=await library(t,1,{width:393,height:695},{},bundle,{isMobile:true,hasTouch:true});
  await click('Open catalogue');
  await click('Read '+sentence);
  await button('Add a note').tap();
  const field=page.getByRole('textbox',{name:'Note',exact:true});
  await keyboardViewport(page,358);
  await page.emulateMedia({reducedMotion:'no-preference'});
  const pen=page.locator('.lib-pen.is-writing');
  const rtl='أين تذهب الكلمات؟', ltr='Where did Mia go?';
  async function caret(text,at=text.length){
    await field.fill(text);
    await field.evaluate((el,at)=>el.setSelectionRange(at,at),at);
    return pen.evaluate(async el=>{
      await document.fonts.ready;
      await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
      await Promise.all(el.getAnimations().map(a=>a.finished.catch(()=>{})));
      const m=new DOMMatrix(getComputedStyle(el).transform);
      return {x:m.e,y:m.f,rtl:m.b<0};
    });
  }
  const line=await field.evaluate(el=>parseFloat(getComputedStyle(el).lineHeight));
  for(const [first,second] of [[ltr,rtl],[rtl,ltr]]){
    const alone=await caret(second);
    const next=await caret(first+'\n'+second);
    assert.equal(next.rtl,second===rtl,'angle away from the current paragraph');
    assert.ok(Math.abs(next.x-alone.x)<1&&Math.abs(next.y-alone.y-line)<1,JSON.stringify({alone,next,line}));
  }
  // The browser can place the insertion point at either end of an
  // embedded run. Check the actual text offset at the painted nib.
  const mixed='A note דוגמה';
  for(const at of [7,8,10]){
    const mark=await caret(mixed,at);
    const offset=await field.evaluate((el,{x,y})=>{
      const box=el.getBoundingClientRect();
      const hit=document.caretPositionFromPoint(box.left+x,box.top+y-5);
      return hit?.offsetNode===el?hit.offset:null;
    },mark);
    assert.equal(offset,at,JSON.stringify({at,offset,mark}));
  }
  await page.keyboard.insertText('!');
  assert.equal(await field.inputValue(),mixed.slice(0,10)+'!'+mixed.slice(10));
});

test('the pen clears the surrounding words while correcting a full note on a phone', {timeout:45_000},async t=>{
  const {page,button,click}=await library(t,1,{width:393,height:695},{},bundle,{isMobile:true,hasTouch:true});
  await click('Open catalogue');
  await click('Read '+sentence);
  await button('Add a note').tap();
  const field=page.getByRole('textbox',{name:'Note',exact:true});
  await keyboardViewport(page,358);
  await page.emulateMedia({reducedMotion:'no-preference'});
  const pen=page.locator('.lib-pen.is-writing');
  const lines=['A student wanted to find','the lower copy of the noun','and explain the movement',
    'of the question word in','the syntax of this example.'];
  const full=lines.join('\n');
  await field.fill(full);
  for(const row of [3,0]){
    const at=full.indexOf(lines[row])+7;
    await field.evaluate((el,at)=>el.setSelectionRange(at,at),at);
    const pose=await pen.evaluate(async el=>{
      await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
      await Promise.all(el.getAnimations().map(a=>a.finished.catch(()=>{})));
      const style=getComputedStyle(el), m=new DOMMatrix(style.transform);
      const length=parseFloat(style.height);
      const size=parseFloat(getComputedStyle(document.activeElement).fontSize);
      return {reach:m.b*length,drop:-m.a*length,size};
    });
    // Both lines contain ink. The barrel should lie in the space between
    // them, just below the caret, without having to disappear or flip.
    assert.ok(pose.reach>pose.size*5&&pose.drop>.2*pose.size&&pose.drop<.65*pose.size,JSON.stringify({row,pose}));
  }
  assert.equal(await field.inputValue(),full);
  // A preceding line may run all the way to the right even when the
  // current sentence is short. Check both the blank and final rules.
  for(const row of [3,5]){
    await field.fill('Compare the two questions.\n'.repeat(row-2)+'أين تذهب الكلمات؟\nWhere do the words go?');
    const position=await pen.evaluate(async el=>{
      await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
      await Promise.all(el.getAnimations().map(a=>a.finished.catch(()=>{})));
      const style=getComputedStyle(el), m=new DOMMatrix(style.transform);
      return {rise:m.a*parseFloat(style.height),line:parseFloat(getComputedStyle(document.activeElement).lineHeight),
        bottom:el.querySelector('i').getBoundingClientRect().bottom,limit:document.activeElement.getBoundingClientRect().bottom};
    });
    assert.ok(position.rise<position.line*.48&&position.bottom<=position.limit+1,JSON.stringify({row,position}));
  }
});

test('correcting a title or a catalogue query keeps the next word and the controls clear', {timeout:45_000},async t=>{
  const {page,button,click}=await library(t,1,{width:393,height:695},{},bundle,{isMobile:true,hasTouch:true});
  await click('Open catalogue');
  const query=page.getByRole('searchbox');
  const sentenceToEdit='What are the lower copies?';
  async function correct(field){
    await field.tap();
    await field.fill(sentenceToEdit);
    await keyboardViewport(page,358);
    await page.emulateMedia({reducedMotion:'no-preference'});
    await field.evaluate(el=>el.setSelectionRange(13,13));
    const placement=await page.locator('.lib-pen.is-writing').evaluate(async el=>{
      await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
      await Promise.all(el.getAnimations().map(a=>a.finished.catch(()=>{})));
      const style=getComputedStyle(el),m=new DOMMatrix(style.transform);
      const text=document.activeElement,box=text.getBoundingClientRect();
      const barrel=el.querySelector('i').getBoundingClientRect();
      return {drop:-m.a*parseFloat(style.height),base:m.f,top:barrel.top-box.top,
        right:barrel.right-box.right,em:parseFloat(getComputedStyle(text).fontSize)};
    });
    assert.ok(placement.top>=placement.base-.32*placement.em&&placement.drop>0,JSON.stringify(placement));
    await page.keyboard.insertText('very ');
    assert.equal(await field.inputValue(),'What are the very lower copies?');
    await page.emulateMedia({reducedMotion:'reduce'});
    await keyboardViewport(page,0);
    return placement;
  }
  const search=await correct(query);
  assert.ok(search.right<=search.em*.5,'leave the clear button free '+JSON.stringify(search));
  await button('Clear search').tap();
  await click('Read '+sentence);
  await button('Edit title').tap();
  await correct(page.getByRole('textbox',{name:'Title',exact:true}));
  await button('Cancel').tap();
});

test('the pen lifts on a new line and reduced motion stops the ink without losing text', {timeout:45_000},async t=>{
  const {page,click}=await library(t);
  await click('Open catalogue');
  await click('Read '+sentence);
  await click('Add a note');
  const pen=page.locator('.lib-pen');
  const field=page.getByRole('textbox',{name:'Note',exact:true});
  await field.waitFor();
  await page.emulateMedia({reducedMotion:'no-preference'});
  assert.equal(await penOpacity(page),0,'an empty note should show its prompt');
  const paint=()=>page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
  await page.keyboard.insertText('B');
  await paint();
  assert.ok(await page.locator('.lib-wet-ink').count()>0);
  // The return can finish before the next round trip to the browser.
  // Keep only the new animations on the first frame of the line break.
  const turn=await field.evaluateHandle(input=>{
    const nib=document.querySelector('.lib-pen');
    const strokes=[];
    input.addEventListener('input',()=>{
      const prior=new Set(nib.getAnimations());
      requestAnimationFrame(()=>strokes.push(...nib.getAnimations().filter(a=>!prior.has(a))));
    },{once:true});
    return strokes;
  });
  await page.keyboard.press('Enter');
  await paint();
  const path=await turn.evaluate(strokes=>strokes.flatMap(a=>a.effect.getKeyframes())
    .filter(k=>k.transform).map(k=>new DOMMatrix(k.transform).f));
  await turn.dispose();
  assert.ok(path.length>2&&Math.min(...path)<path[0]-2,'nib must rise before its return '+path);
  assert.ok(path.at(-1)>path[0]+2,'nib must land on the next line '+path);
  await page.emulateMedia({reducedMotion:'reduce'});
  await paint();
  assert.equal(await page.locator('.lib-wet-ink').count(),0);
  assert.equal(await pen.evaluate(el=>el.getAnimations({subtree:true}).length),0);
  assert.equal(await field.inputValue(),'B\n');
});

test('the pen turns inside the book at the outer margin and does not flip when editing a word', {timeout:45_000},async t=>{
  const {page,click}=await library(t,1,{width:1366,height:840});
  await click('Open catalogue');
  await click('Read '+sentence);
  await click('Add a note');
  const field=page.getByRole('textbox',{name:'Note',exact:true});
  await field.waitFor();
  await page.emulateMedia({reducedMotion:'no-preference'});
  async function atRest(){
    return page.locator('.lib-pen.is-writing').evaluate(async el=>{
      await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
      await Promise.all(el.getAnimations().map(a=>a.finished.catch(()=>{})));
      const matrix=new DOMMatrix(getComputedStyle(el).transform);
      const {right}=el.querySelector('i').getBoundingClientRect();
      return {angle:Math.atan2(matrix.b,matrix.a),x:matrix.e,right,
        edge:document.querySelector('.lib-spread').getBoundingClientRect().right};
    });
  }
  await field.fill('Why does the verb move above the');
  const end=await atRest();
  assert.ok(end.right<=end.edge,'the barrel covers the ribbons '+JSON.stringify(end));
  await field.press('ArrowLeft');
  const edit=await atRest();
  assert.ok(edit.x<end.x&&Math.abs(end.angle-edit.angle)<.25,'small corrections keep the pen on the same side of the line');
});

test('overlapping keystrokes keep the nib on the line, even during the upstroke', {timeout:45_000},async t=>{
  const {page,click}=await library(t,1,{width:393,height:695},{},bundle,{isMobile:true,hasTouch:true});
  await click('Open catalogue');
  await click('Read '+sentence);
  await click('Add a note');
  const field=page.getByRole('textbox',{name:'Note',exact:true});
  await field.waitFor();
  await keyboardViewport(page,358);
  await page.emulateMedia({reducedMotion:'no-preference'});
  const pen=page.locator('.lib-pen');
  const em=await field.evaluate(el=>parseFloat(getComputedStyle(el).fontSize));
  assert.equal(await penOpacity(page),0);
  const base=await pen.evaluate(el=>new DOMMatrix(getComputedStyle(el).transform).f);
  // Capture the new stroke in the same frame as the pen's input
  // handler. A short upstroke can finish during a Playwright round trip.
  const strokes=await field.evaluateHandle(input=>{
    const nib=document.querySelector('.lib-pen');
    const queue=[];
    input.addEventListener('input',()=>{
      const prior=new Set(nib.getAnimations());
      queue.push(new Promise(done=>requestAnimationFrame(()=>{
        const move=nib.getAnimations().find(a=>!prior.has(a)&&a.effect.getKeyframes().some(k=>k.transform));
        if(move){
          move.pause();
          move.currentTime=.3*move.effect.getTiming().duration;
        }
        done(move);
      })));
    });
    return queue;
  });
  for(const char of 'Little letters'){
    await page.keyboard.insertText(char);
    const {x,y,target}=await strokes.evaluate(async (queue,key)=>{
      const move=await queue.shift();
      if(!move)throw new Error('Missing pen stroke for '+JSON.stringify(key));
      const el=move.effect.target;
      const m=new DOMMatrix(getComputedStyle(el).transform);
      return {x:m.e,y:m.f,target:new DOMMatrix(el.style.transform).e};
    },char);
    assert.ok(Math.abs(y-base)<em*.64,'the lift accumulated above the line '+JSON.stringify({y,base,em}));
    assert.ok(Math.abs(x-target)<em*1.6,'the nib fell behind the word '+JSON.stringify({x,target,em}));
  }
  await strokes.dispose();
});

test('the end of a saved note stays visible as the keyboard opens, until the reader scrolls away', {timeout:45_000},async t=>{
  const {page,button,click}=await library(t,1,{width:393,height:695},{},bundle,{hasTouch:true,isMobile:true});
  await click('Open catalogue');
  await click('Read '+sentence);
  await button('Add a note').tap();
  const note=page.getByRole('textbox',{name:'Note',exact:true});
  const long='Watch this example.\n'.repeat(18)+'Where does the verb go?';
  await note.fill(long);
  await button('Save note').tap();
  await button('Edit note').tap();
  await note.waitFor();
  const bottom=()=>note.evaluate(el=>el.scrollHeight-el.clientHeight-el.scrollTop);
  assert.ok(await bottom()<=1,'the editor placed the caret outside the visible note');
  await page.emulateMedia({reducedMotion:'no-preference'});
  await keyboardViewport(page,358);
  assert.ok(await bottom()<=1,'the keyboard hid the end of the note');
  const lines=await note.evaluate(el=>el.getBoundingClientRect().height/parseFloat(getComputedStyle(el).lineHeight));
  assert.ok(Math.abs(lines-Math.round(lines))<.01,'a partial line is cut off under the Notes heading');
  assert.equal(await penOpacity(page),0,'opening a saved note is not an edit');
  assert.equal(await note.evaluate(el=>el.selectionStart),long.length);
  await page.keyboard.insertText('!');
  assert.equal(await penOpacity(page),1);
  await note.evaluate(el=>{el.scrollTop=0;});
  assert.equal(await penOpacity(page),0,'the pen should leave with the line being edited');
  await keyboardViewport(page,0);
  assert.equal(await note.evaluate(el=>el.scrollTop),0,'keyboard dismissal should preserve the reading position');
  assert.equal(await note.inputValue(),long+'!');
});

test('a phone keyboard keeps search results and their page controls on the visible paper', {timeout:45_000},async t=>{
  const {page,button,click}=await library(t,18,{width:393,height:695},{},bundle,{isMobile:true,hasTouch:true});
  const firstList=page.evaluate(()=>new Promise(resolve=>{
    function inspect(){
      const list=document.querySelector('.lib-leaf.recto .lib-contents');
      if(!list)return requestAnimationFrame(inspect);
      resolve(list.querySelectorAll('li').length);
    }
    requestAnimationFrame(inspect);
  }));
  await click('Open catalogue');
  const input=page.getByRole('searchbox');
  const rows=page.locator('.lib-contents .lib-title:visible');
  const spread=page.locator('.lib-spread');
  await rows.nth(6).waitFor();
  const full=await rows.count(), paper=await spread.boundingBox();
  assert.equal(await firstList,full,'the first catalogue frame already has the right number of titles');
  await input.tap();
  await keyboardViewport(page,358,2);
  assert.equal(await rows.count(),full,'pinch zoom alone must not repaginate');
  // Inspect the very first layout after the keyboard rises. Waiting for
  // the next animation frame misses a flash of eight overlapping titles.
  const firstLayout=page.evaluate(()=>new Promise(resolve=>{
    const list=document.querySelector('.lib-leaf.recto .lib-contents');
    const original=list.clientHeight;
    const observer=new ResizeObserver(()=>{
      if(list.clientHeight===original)return;
      observer.disconnect();
      resolve([...list.querySelectorAll('li')].map(row=>row.getBoundingClientRect().height));
    });
    observer.observe(list);
  }));
  await keyboardViewport(page,358);
  const slots=await firstLayout;
  assert.ok(slots.length>0&&slots.every(h=>h>=40),'first frame title heights '+slots);
  const pager=await button('Next page').boundingBox();
  assert.ok(pager.y+pager.height<=350,'pager hidden behind the keyboard '+JSON.stringify(pager));
  assert.deepEqual(await spread.boundingBox(),paper,'leave the page on the binding');
  assert.ok(await rows.count()>=3&&await rows.count()<full);
  await input.fill('Question');
  await page.locator('.lib-contents[aria-busy=false]').waitFor();
  const targets=await rows.evaluateAll(nodes=>nodes.map(el=>el.getBoundingClientRect().toJSON()));
  assert.ok(targets.length>=3&&targets.every(r=>r.height>=40&&r.bottom<=pager.y),JSON.stringify(targets));
  const first=await rows.first().textContent();
  await page.emulateMedia({reducedMotion:'no-preference'});
  const turn=page.evaluate(()=>new Promise(resolve=>{
    const spread=document.querySelector('.lib-spread');
    const column=leaf=>[leaf.clientHeight,leaf.querySelector('.lib-contents').offsetTop,leaf.querySelector('.lib-contents').clientHeight];
    const original=column(spread.querySelector('.recto'));
    const observer=new MutationObserver(()=>{
      const copy=spread.querySelector('.lib-curl .lib-proof');
      if(!copy)return;
      observer.disconnect();
      resolve({original,turning:column(copy)});
    });
    observer.observe(spread,{childList:true});
  }));
  await button('Next page').tap();
  const {original,turning}=await turn;
  assert.deepEqual(turning,original,'the printed column must not stretch under the keyboard as the paper turns');
  await page.locator('.lib-curl').waitFor({state:'detached',timeout:4000});
  await page.emulateMedia({reducedMotion:'reduce'});
  assert.notEqual(await rows.first().textContent(),first);
  assert.ok(await input.evaluate(el=>el===document.activeElement),'dismissing the keyboard repaginates back to the first result');
  await button('Previous page').tap();
  assert.equal(await rows.first().textContent(),first);
  assert.ok(await input.evaluate(el=>el===document.activeElement));
  await button('Clear search').tap();
  await keyboardViewport(page,0);
  assert.equal(await rows.count(),full);
  assert.equal(await input.inputValue(),'');
});

test('a phone keyboard leaves room to edit, save or cancel a note and a title', {timeout:45_000},async t=>{
  const {page,button,click}=await library(t,1,{width:393,height:695},{},bundle,{isMobile:true,hasTouch:true});
  await click('Open catalogue');
  await click('Read '+sentence);
  for(const field of ['Note','Title']){
    const note=field==='Note';
    await button(note?'Add a note':'Edit title').tap();
    const input=page.getByRole('textbox',{name:field,exact:true});
    await input.waitFor();
    const save=button(note?'Save note':'Save title');
    const before=await save.boundingBox();
    const tree=button('Enlarge tree');
    const plate=note?null:await tree.boundingBox();
    await keyboardViewport(page,358);
    const area=await input.boundingBox();
    assert.ok(area.height>=(note?90:28)&&area.y>=0,JSON.stringify(area));
    if(plate)assert.ok((await tree.boundingBox()).height>=plate.height,'a keyboard must not shrink the tree under the title');
    assert.ok(await input.evaluate(el=>parseFloat(getComputedStyle(el).fontSize)>=16),'avoid Safari auto-zoom');
    for(const action of [save,button('Cancel')]){
      const r=await action.boundingBox();
      assert.ok(r.y+r.height<=350&&r.y>=area.y+area.height-.5&&r.height>=40,field+' control '+JSON.stringify(r));
    }
    const draft=note?'Compare this branch with the higher one.\n'.repeat(18).trim():'A question about Mia';
    await input.fill(draft);
    if(note)assert.ok(await input.evaluate(el=>el.scrollHeight>el.clientHeight));
    await keyboardViewport(page,0);
    assert.deepEqual(await save.boundingBox(),before);
    assert.equal(await input.inputValue(),draft);
    await keyboardViewport(page,335,1,23);
    await save.tap();
    await keyboardViewport(page,0);
    await button('Edit '+field.toLowerCase()).tap();
    assert.equal(await input.inputValue(),draft);
    await keyboardViewport(page,358);
    await input.fill('Discard');
    await button('Cancel').tap();
    await keyboardViewport(page,0);
    assert.ok((await button('Edit '+field.toLowerCase()).textContent()).includes(draft));
  }
});

test('landscape Safari can pan to the typing line even when only its keyboard and tabs fit', {timeout:45_000},async t=>{
  const {page,button,click}=await library(t,18,{width:734,height:283},{},bundle,{isMobile:true,hasTouch:true});
  await click('Open catalogue');
  const field=page.getByRole('searchbox');
  await field.tap();
  const leaf=page.locator('.lib-leaf.recto');
  const original=await leaf.boundingBox();
  // In a tabbed landscape window Safari may report as little as seven
  // CSS pixels between its bars. It scrolls the document to the caret.
  await keyboardViewport(page,7,1,103);
  await field.fill('Mia');
  assert.deepEqual(await leaf.boundingBox(),original,'keep the leaf intact for native scrolling');
  await field.blur();
  await keyboardViewport(page,0);
  await button('Read '+sentence).tap();
  await button('Add a note').tap();
  const note=page.getByRole('textbox',{name:'Note'});
  const area=await note.boundingBox();
  await keyboardViewport(page,7,1,98);
  await note.fill('Check the lower copy.');
  assert.deepEqual(await note.boundingBox(),area,'a keyboard cannot collapse the draft to zero height');
  await note.blur();
  await keyboardViewport(page,0);
  await button('Save note').tap();
  assert.equal(await button('Edit note').innerText(),'Check the lower copy.');
});

test('the shortest landscape catalogue keeps its back up link on the paper beside the page controls', {timeout:45_000},async t=>{
  const {page,button,click}=await library(t,18,{width:734,height:283},{},bundle,{isMobile:true,hasTouch:true});
  await click('Open catalogue');
  await button('Back up trees').waitFor();
  const foot=page.locator('.lib-leaf.recto .lib-foot');
  const bounds=await foot.evaluate(el=>[el.clientWidth,el.scrollWidth]);
  assert.ok(bounds[1]<=bounds[0]+1,'links and page controls need '+bounds[1]+'px in '+bounds[0]+'px');
});

test('the catalogue leaves a usable gallery selector and one-line header even on narrow phones', {timeout:45_000},async t=>{
  const {page,click}=await library(t,5,{width:390,height:844});
  await page.evaluate(async()=>{
    const {saveGallery}=await import('/services/treeBankStore.ts');
    await saveGallery('Binding and control '.repeat(4).trim());
    await saveGallery('A-bar dependencies');
  });
  await click('Open catalogue');
  const catalogue=page.getByRole('region',{name:'Catalogue of catalogues'});
  const gallery=catalogue.getByRole('combobox',{name:'Gallery'});
  await gallery.waitFor({state:'attached'});
  await page.keyboard.press('/');
  assert.ok(await catalogue.getByRole('searchbox').evaluate(el=>el===document.activeElement));
  for(const w of [390,320,755,768]){
    await page.setViewportSize({width:w,height:810});
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    const box=await gallery.boundingBox();
    assert.ok(box&&box.width>=95&&box.x>=0&&box.x+box.width<=w,'gallery picker on '+w+'px');
    const height=await page.locator('header .tree-bank-branch').evaluate(b=>b.closest('header').clientHeight);
    assert.ok(height<=76,'wrapped header on '+w+'px');
    assert.ok(await catalogue.locator('.lib-list-heading').evaluate(el=>el.clientWidth>=el.scrollWidth));
  }
  await gallery.selectOption({index:1});
  await catalogue.getByText('This gallery is empty').waitFor();
  await gallery.selectOption({index:0});
  await catalogue.locator('li').first().waitFor();
  await page.setViewportSize({width:1376,height:804});
  await gallery.selectOption({label:'A-bar dependencies'});
  const title=catalogue.getByRole('heading',{name:'A-bar dependencies',exact:true});
  assert.ok(await title.evaluate(el=>el.scrollWidth<=el.clientWidth+1&&el.scrollHeight<=el.clientHeight+1),
    'the open gallery should show its full name');
  await click('All trees');
  await catalogue.locator('li').first().waitFor();
});

test('turning away from an open note or title cannot lose the draft', {timeout:52_000},async t=>{
  const {page,button,click}=await library(t);
  await click('Open catalogue');
  await click('Read '+sentence);
  for(const field of ['Note','Title']){
    await click(field==='Note'?'Add a note':'Edit title');
    const editor=page.getByRole('textbox',{name:field});
    await editor.fill('A new '+field);
    const folio=page.locator('.lib-folio');
    await folio.click({position:{x:5,y:6}});
    assert.equal(await editor.inputValue({timeout:1600}),'A new '+field);
    assert.equal(await button('Put back').count(),0);
    assert.equal(await button('Catalogue').count(),0);
    await click('Save '+field.toLowerCase());
    await button('Put back').waitFor({timeout:3000});
  }
  await click('Edit note');
  const note=page.getByRole('textbox',{name:'Note'});
  await note.fill('Cancel this');
  await page.keyboard.press('Escape');
  assert.equal(await button('Edit note').innerText(),'A new Note');
  await click('Put back');
  await click('Open catalogue');
  await click('Read A new Title');
  assert.equal(await button('Edit note').innerText(),'A new Note');
});

test('leaving the library through the header protects unfinished writing', {timeout:45_000},async t=>{
  const {page,button,click}=await library(t,1,{width:390,height:844});
  const home='Babel, parse a new sentence';
  for (const [field,exit] of [['note',home],['title','Tree Bank, open']]) {
    await click('Open catalogue');
    await click('Read '+sentence);
    await click(field==='note'?'Add a note':'Edit title');
    const editor=page.getByRole('textbox',{name:new RegExp('^'+field+'$','i')});
    await editor.fill('My unfinished '+field);
    await click(exit);
    const confirm=page.getByRole('dialog',{name:'Discard changes?'});
    await confirm.waitFor({timeout:2400});
    await page.keyboard.press('Escape');
    assert.equal(await editor.inputValue(),'My unfinished '+field);
    assert.equal(await editor.evaluate(el=>document.activeElement===el),true);
    await click(exit);
    await click('Keep writing');
    assert.equal(await editor.inputValue(),'My unfinished '+field);
    await click(exit);
    await click('Discard changes');
    await page.getByRole('textbox',{name:'Sentence to analyze'}).waitFor({timeout:2400});
    await click('Tree Bank, 1 saved');
  }
  await click('Open catalogue');
  await click('Read '+sentence);
  await button('Add a note').waitFor();
  await click('Edit title');
  await click(home);
  await page.getByRole('textbox',{name:'Sentence to analyze'}).waitFor({timeout:2400});
});

test('a draft can be recovered as text after another tab erases the open book', {timeout:55_000},async t=>{
  const {page,click}=await library(t,2,{width:390,height:844});
  await click('Open catalogue');
  await click('Read '+sentence);
  await click('Add a note');
  const editor=page.getByRole('textbox',{name:'Note',exact:true});
  const text='An unfinished observation\nγράφω 🌲';
  await editor.fill(text);
  const other=await page.context().newPage();
  await other.goto(new URL('/',page.url()).href);
  await other.evaluate(async()=>{
    const bank=await import('/services/treeBankStore.ts');
    await bank.editBooks(['book-0'],{removed:true});
    await bank.removeTreeBankEntry('book-0',(await bank.library()).removed[0]);
  });
  await other.close();
  await page.getByRole('dialog',{name:'Keep your draft'}).waitFor({timeout:5000});
  assert.equal(await page.locator('.lib-write textarea').count(),1,'the draft disappeared with the book');
  const warning=page.getByRole('dialog',{name:'Keep your draft'});
  await warning.waitFor({timeout:3000});
  assert.equal(await warning.getByRole('textbox').inputValue(),text);
  for(const viewport of [{width:320,height:560},{width:568,height:320}]){
    await page.setViewportSize(viewport);
    assert.ok(await warning.evaluate(el=>el.scrollHeight<=el.clientHeight&&el.scrollWidth<=el.clientWidth),
      'the recovery choices should fit beside the draft at '+viewport.width+'px');
  }
  await page.keyboard.press('Escape');
  assert.equal(await editor.inputValue(),text);
  await page.keyboard.press('Escape');
  await click('Keep writing');
  assert.equal(await editor.inputValue(),text);
  await click('Keep draft');
  const [file]=await Promise.all([page.waitForEvent('download'),click('Download text')]);
  assert.match(file.suggestedFilename(),/\.txt$/);
  assert.equal(await readFile(await file.path(),'utf8'),text);
  await click('Discard draft');
  await page.getByRole('button',{name:'Open catalogue'}).waitFor();
  const {entries,removed}=await page.evaluate(async()=>(await import('/services/treeBankStore.ts')).library());
  assert.deepEqual(entries.map(b=>[b.id,b.note]),[['book-1','']]);
  assert.deepEqual(removed,[]);
});

test('a changed title or note stays safe while a reader compares both versions', {timeout:45_000},async t=>{
  const {page,click}=await library(t,1,{width:390,height:844});
  await click('Open catalogue');
  await click('Read '+sentence);
  const other=await page.context().newPage();
  await other.goto(new URL('/',page.url()).href);
  const write=async(field,value)=>other.evaluate(async({field,value})=>{
    await (await import('/services/treeBankStore.ts')).editBooks(['book-0'],{[field]:value});
  },{field,value});
  const read=async field=>other.evaluate(async field=>(await (await import('/services/treeBankStore.ts')).library()).entries[0][field],field);
  for(const field of ['note','title']){
    await click(field==='note'?'Add a note':'Edit title');
    const editor=page.getByRole('textbox',{name:new RegExp('^'+field+'$','i')});
    await editor.fill('Here');
    await write(field,'Elsewhere');
    await click('Save '+field);
    const compare=page.getByRole('dialog');
    await compare.waitFor({timeout:2500});
    const text=await compare.innerText();
    assert.ok(text.includes('Here')&&text.includes('Elsewhere'));
    assert.equal(await read(field),'Elsewhere');
    await page.keyboard.press('Escape');
    assert.equal(await editor.inputValue(),'Here');
    await click('Save '+field);
    if(field==='note'){
      // The first decision must already be on screen before a second
      // writer changes it. Otherwise both writes can precede this read.
      await compare.getByText('Elsewhere',{exact:true}).waitFor({timeout:2000});
      await write(field,'Elsewhere again');
      await click('Save my version');
      await compare.getByText('Elsewhere again',{exact:true}).waitFor({timeout:2000});
      await click('Save my version');
    }else await click('Use saved version');
    await compare.waitFor({state:'detached'});
    assert.equal(await read(field),field==='note'?'Here':'Elsewhere');
  }
  await other.close();
});

test('a shared link opens the actual Replay offline and writes only when its reader chooses to save', {timeout:85_000},async t=>{
  const {page,browser,click}=await library(t);
  await page.evaluate(async()=>{
    const {editBooks}=await import('/services/treeBankStore.ts');
    await editBooks(['book-0'],{note:'A private note',title:'My private title'});
    Object.defineProperty(navigator,'clipboard',{value:{writeText:async url=>{window.copiedTree=url;}}});
  });
  await click('Open catalogue');
  await click('Read My private title');
  await click('Share');
  const panel=page.getByRole('dialog',{name:'Share tree'});
  await panel.getByRole('button',{name:'Copy link'}).click({timeout:4500});
  await panel.getByText('Link copied',{exact:true}).waitFor();
  const url=await page.evaluate(()=>window.copiedTree);
  assert.equal(url.split('#')[0],page.url().split('#')[0]);
  assert.match(new URL(url).hash,/^#tree=1\./);
  const receiver=await browser.newContext({viewport:{width:390,height:844},reducedMotion:'reduce'});
  t.after(()=>receiver.close());
  const attempts=[],errors=[];
  await receiver.route('**/api/**',r=>{attempts.push(r.request().url());return r.abort();});
  const reader=await receiver.newPage();
  reader.on('pageerror',err=>errors.push(err.message));
  const route=await reader.goto(url);
  assert.equal(route.url(),url.split('#')[0]);
  const tree=reader.locator('svg[data-babel-tree][data-babel-rendered-step]');
  await tree.waitFor({timeout:14000});
  const step=Number(await tree.getAttribute('data-babel-rendered-step'));
  assert.ok(step>1);
  assert.equal(step,Number(await reader.locator('.derivation-slider').getAttribute('max')));
  assert.deepEqual(await reader.evaluate(()=>indexedDB.databases()),[]);
  await tree.evaluate(svg=>{
    window.stepsSeen=[];
    new MutationObserver(()=>{
      const n=Number(svg.dataset.babelRenderedStep);
      if(Number.isInteger(n)&&window.stepsSeen.at(-1)!==n)window.stepsSeen.push(n);
    }).observe(svg,{attributeFilter:['data-babel-rendered-step']});
  });
  await reader.getByRole('button',{name:'Replay',exact:true}).click({timeout:3000});
  await reader.waitForFunction(previous=>Number(document.querySelector('svg[data-babel-tree]')?.dataset.babelRenderedStep)<previous,step);
  await reader.waitForFunction(last=>window.stepsSeen.at(-1)===last&&window.stepsSeen.includes(0),step,{timeout:35000});
  assert.deepEqual(await reader.evaluate(()=>window.stepsSeen),Array.from({length:step+1},(_,i)=>i));
  assert.deepEqual(await reader.evaluate(()=>indexedDB.databases()),[]);
  await reader.getByRole('button',{name:'Save to Tree Bank',exact:true}).click();
  await reader.getByRole('button',{name:'Open Tree Bank',exact:true}).waitFor();
  const stored=await reader.evaluate(async()=>{
    const s=await import('/services/treeBankStore.ts');
    const {entries}=await s.library();
    return {entries,bundle:(await s.loadTreeBankEntry(entries[0].id)).bundle};
  });
  assert.equal(stored.entries.length,1);
  assert.deepEqual([stored.entries[0].title,stored.entries[0].note,stored.entries[0].gallery],['','',null]);
  assert.deepEqual(stored.bundle.analyses[0].derivationStages,bundle.analyses[0].derivationStages);
  await reader.getByRole('button',{name:'Open Tree Bank',exact:true}).click();
  await reader.getByRole('button',{name:'Open catalogue',exact:true}).waitFor({timeout:6000});
  assert.equal(new URL(reader.url()).hash,'');
  await reader.goto(url.slice(0,-8));
  await reader.getByRole('alert').filter({hasText:'link'}).waitFor({timeout:6000});
  await reader.getByRole('button',{name:'Open Babel'}).click();
  await reader.getByRole('button',{name:'Tree Bank, 1 saved'}).waitFor();
  assert.deepEqual(attempts,[]);
  assert.deepEqual(errors,[]);
});

test('an early backup leaves space for the same three trees on a short landscape page', {timeout:32_000}, async t=>{
  const {page,button,click}=await library(t,3,{width:568,height:320});
  await click('Open catalogue');
  await button('Back up trees').waitFor({timeout:4500});
  await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
  assert.equal(await page.locator('.lib-contents .lib-title').count(),3);
  assert.ok(await button('Recently deleted').isVisible());
  const ends=await page.locator('.lib-foot button').evaluateAll(items=>items.map(item=>item.getBoundingClientRect().right));
  assert.ok(ends.every(x=>x<=568),'footer action is outside the screen');
});

test('the first catalogue explains the green bindings and protects new notes without prompting for storage', {timeout:55_000},async t=>{
  const {page,click,button}=await library(t,1,{width:390,height:844});
  await click('Open catalogue');
  const guide=page.getByText('Your trees are bound in green.',{exact:true});
  assert.ok(await guide.isVisible(),'a first reader needs to know which spines are theirs');
  assert.equal(await page.getByText('Saved only in this browser.',{exact:true}).count(),0);
  assert.equal(await button('Back up trees').count(),0);
  await click('Read '+sentence);
  await click('Add a note');
  await page.getByRole('textbox',{name:'Note'}).fill('My own first note');
  await click('Save note');
  await button('Edit note').waitFor();
  await click('Catalogue');
  assert.equal(await guide.count(),0,'the first-visit tip should stay out of the way on return');
  await button('Back up trees').waitFor({timeout:4500});
  await click('Back up trees');
  await page.keyboard.press('Escape');
  assert.equal(await button('Back up trees').count(),0);
  await click('Close catalogue');
  await click('Open catalogue');
  assert.equal(await button('Back up trees').count(),0);
});

test('losing the graphics context while writing keeps the draft and the book usable', {timeout:45_000},async t=>{
  const {page,click}=await library(t,1,{width:390,height:844});
  await click('Open catalogue');
  await click('Read '+sentence);
  await click('Add a note');
  const note=page.getByRole('textbox',{name:'Note'});
  const draft='Compare the two copies of What.';
  await note.fill(draft);
  await page.locator('.lib-world').evaluate(canvas=>canvas.getContext('webgl2').getExtension('WEBGL_lose_context').loseContext());
  await page.locator('.lib[data-engine=flat]').waitFor();
  assert.equal(await note.inputValue(),draft);
  await click('Save note');
  await click('Catalogue');
  await click('Read '+sentence);
  await page.locator('.lib-impression svg').waitFor();
  await click('Edit note');
  assert.equal(await note.inputValue(),draft);
});

test('whole-library backup, scoped backup and import work without WebGL, including storage consent and a quiet follow-up', {timeout:60_000}, async t=>{
  const {page,click,button,browser}=await library(t,2);
  await page.addInitScript(()=>{
    const get=HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext=function(name,...args){return name==='webgl2'?null:get.call(this,name,...args);};
    window.requests=0;
    Object.defineProperties(navigator.storage,{
      persisted:{value:async()=>false},persist:{value:async()=>{window.requests++;return true;}},
    });
  });
  await page.evaluate(async()=>{
    const s=await import('/services/treeBankStore.ts');
    const group=await s.saveGallery('Dependency');
    await s.editBooks(['book-0'],{gallery:group.id,note:'My working note'});
    localStorage.setItem('babel.library.firstChange',String(Date.now()-8*86400000));
  });
  await page.reload();
  await click('Tree Bank, 2 saved');
  await click('Browse the catalogue');
  await button('Back up trees').click({timeout:5000});
  const panel=page.getByRole('dialog',{name:'Backups'});
  assert.equal(await page.evaluate(()=>window.requests),0);
  await click('Request persistent storage');
  await panel.getByText('Persistent storage granted.').waitFor({timeout:5000});
  assert.equal(await page.evaluate(()=>window.requests),1);
  async function save(name){
    const [download]=await Promise.all([page.waitForEvent('download',{timeout:7000}),click(name)]);
    assert.match(download.suggestedFilename(),/\.babel$/);
    return readFile(await download.path(),'utf8');
  }
  const text=await save('Save Tree Bank');
  const all=JSON.parse(text).contents;
  assert.equal(all.works.length,2);
  assert.equal(all.details.find(b=>b.id==='book-0').note,'My working note');
  await button('Close catalogue').press('Enter');
  assert.ok(await button('Browse the catalogue').evaluate(el=>el===document.activeElement),
    'without WebGL the destination must be usable, not the inactive canvas');
  await page.keyboard.press('Enter');
  await page.getByRole('searchbox',{name:'Find a tree'}).waitFor({timeout:3000});
  assert.equal(await button('Back up trees').count(),0);
  await click('Galleries');
  await page.getByRole('button',{name:/Dependency/}).first().click();
  await click('Backups');
  const single=JSON.parse(await save('Save this gallery')).contents;
  assert.deepEqual(single.works.map(work=>work.id),['book-0']);
  assert.equal(single.details.length,1);
  const context=await browser.newContext({reducedMotion:'reduce'});
  t.after(()=>context.close());
  const fresh=await context.newPage();
  await fresh.goto(page.url());
  const press=async name=>fresh.getByRole('button',{name,exact:true}).first().click({timeout:5500});
  await press('Tree Bank, 0 saved');
  await press('Open catalogue');
  await press('Backups');
  await fresh.getByLabel('Babel file',{exact:true}).setInputFiles({name:'Transfer.babel',mimeType:'application/json',buffer:Buffer.from(text)});
  const confirmation=fresh.getByRole('dialog',{name:'Import a Babel file'});
  await confirmation.getByText('Transfer.babel',{exact:true}).waitFor({timeout:3500});
  await confirmation.getByRole('button',{name:'Import',exact:true}).click();
  await press('Read '+sentence);
  assert.equal(await fresh.getByRole('button',{name:'Edit note'}).innerText(),'My working note');
  await press('Put back');
  await press('Open catalogue');
  await fresh.getByRole('button',{name:'Read Question 1'}).waitFor();
  assert.equal(await fresh.locator('.lib-title').count(),2);
});

test('an export follows the chosen painted Replay step, includes optional credit and saves portable, dark ink', {timeout:80_000},async t=>{
  const {page,click}=await library(t);
  await click('Open catalogue');
  await click('Read '+sentence);
  const original=page.locator('.lib-tree .lib-impression>svg');
  await original.waitFor();
  const finalInk=await original.innerHTML();
  await click('Export');
  const panel=page.getByRole('dialog',{name:'Export'});
  const slider=panel.getByRole('slider',{name:'Replay step'});
  await slider.waitFor({timeout:5000});
  const last=Number(await slider.getAttribute('max'));
  assert.equal(last,16);
  assert.equal(await slider.inputValue(),String(last));
  const get=async kind=>{
    await panel.getByRole('radio',{name:kind,exact:true}).check();
    const [download]=await Promise.all([page.waitForEvent('download',{timeout:10000}),click('Download '+kind)]);
    assert.ok(download.suggestedFilename().endsWith('.'+kind.toLowerCase()));
    return readExport(download);
  };
  const image=await get('PNG');
  assert.equal(image.subarray(1,4).toString(),'PNG');
  assert.deepEqual([image.readUInt32BE(16),image.readUInt32BE(20)],[3840,2160]);
  const verify=await page.evaluate(async data=>{
    const img=new Image();
    img.src=data;
    await img.decode();
    const c=document.createElement('canvas');
    c.width=960;c.height=540;
    const ctx=c.getContext('2d');
    ctx.drawImage(img,0,0,c.width,c.height);
    const {data:rgba}=ctx.getImageData(0,0,c.width,c.height);
    let lit=0;
    for(let i=0;i<rgba.length;i+=4)if(rgba[i+1]>115)lit++;
    return [rgba[1],rgba[3],lit];
  },'data:image/png;base64,'+image.toString('base64'));
  assert.ok(verify[0]<30&&verify[1]===255&&verify[2]>320,'dark background with real lettering');
  const svg=String(await get('SVG'));
  assert.match(svg,/@font-face/);
  assert.match(svg,/data:font\/woff2;base64,/);
  assert.match(svg,/SIL Open Font License/i);
  assert.match(svg,/url\(#trajectory-labels/);
  assert.match(svg,/>Mia</);
  assert.doesNotMatch(svg,/localhost|127\.0\.0\.1|\.vr-relation-hit-target|Babel · /);
  const ink = await page.evaluate(source => {
    const print = new DOMParser().parseFromString(source, 'image/svg+xml');
    const live = document.querySelector('.lib-press-export svg[data-babel-tree]');
    const strokes = selector => Array.from(print.querySelectorAll(selector), node => ({
      colour: node.style.stroke, opacity: Number(node.style.opacity) * Number(node.style.strokeOpacity)
    }));
    const arrows = root => Array.from(root.querySelectorAll('path[mask][marker-end]'), path => [
      path.getAttribute('d'), root === print ? path.style.stroke : getComputedStyle(path).stroke
    ]);
    return {
      paper: Array.from(print.querySelectorAll('#babel-background stop'), stop => stop.getAttribute('stop-color')),
      branches: strokes('path[stroke-width="4"]'),
      stems: strokes('line[stroke-dasharray="8,8"]'),
      arrows: arrows(print), original: arrows(live)
    };
  }, svg);
  assert.equal(ink.branches.length, 16);
  assert.equal(ink.stems.length, 4);
  assert.equal(ink.paper.length, 2);
  assert.ok(ink.original.length > 0);
  assert.deepEqual(ink.arrows, ink.original, 'movement paths and their ink stay as drawn in Replay');
  for (const { colour, opacity } of [...ink.branches, ...ink.stems]) {
    assert.equal(opacity, 0.6, 'preserve Replay reveal opacity');
    for (const background of ink.paper) {
      const ratio = contrast(colour, [background], opacity);
      assert.ok(ratio >= 3, 'printed syntax contrast ' + ratio.toFixed(2) + ' on ' + background);
    }
  }
  await slider.press('Home');
  await panel.getByRole('checkbox',{name:'Include credit'}).check();
  const start=String(await get('SVG'));
  assert.match(start,/Babel · /);
  assert.doesNotMatch(start,/>Mia</);
  assert.match(start,/>What</i);
  assert.ok(!start.includes('undefined'));
  await panel.getByRole('button',{name:'Close'}).click();
  assert.equal(await original.innerHTML(),finalInk,'making prints never changes the book');
});

test('export keeps the preview, step controls and download in reach in both phone orientations', {timeout:50000},async t=>{
  const {page,click}=await library(t);
  await click('Open catalogue');
  await click('Read '+sentence);
  await click('Export');
  const panel=page.getByRole('dialog',{name:'Export'});
  await panel.locator('canvas').waitFor();
  for(const [width,height] of [[844,390],[667,375],[568,320],[320,568],[390,844],[980,700]]){
    await page.setViewportSize({width,height});
    const bad=await panel.evaluate(node=>{
      const within=node.getBoundingClientRect();
      return Array.from(node.querySelectorAll('button,canvas,summary,label,input,output')).flatMap(el=>{
        const {left,top,right,bottom}=el.getBoundingClientRect();
        return left<within.left-1||top<within.top-1||right>within.right+1||bottom>within.bottom+1
          ?[el.getAttribute('aria-label')||el.textContent||el.tagName]:[];
      });
    });
    assert.deepEqual(bad,[],width+'×'+height+' should be usable without scrolling');
  }
});

test('the downloaded Replay preserves its steps, moving camera and selected print, even after cancellation', {timeout:115_000},async t=>{
  const {page,click}=await library(t);
  await click('Open catalogue');
  await click('Read '+sentence);
  await page.locator('.lib-impression svg').first().waitFor();
  await page.emulateMedia({reducedMotion:'no-preference'});
  await click('Export');
  const panel=page.getByRole('dialog',{name:'Export'});
  const slider=panel.getByRole('slider',{name:'Replay step'});
  const radio=format=>panel.getByRole('radio',{name:format,exact:true});
  const downloads=[];
  page.on('download',file=>downloads.push(file.suggestedFilename()));
  await slider.press('Home');
  await slider.press('ArrowRight');
  await slider.press('ArrowRight');
  const settled=()=>page.waitForFunction(()=>document.querySelector('.lib-press-export svg[data-babel-tree]')?.dataset.babelCameraSettledStep==='2'&&
    document.querySelector('.lib-export footer button.lib-primary:enabled'),undefined,{timeout:8000});
  await settled();
  await radio('ZIP').check();
  await click('Download ZIP');
  await click('Cancel export');
  await settled();
  assert.deepEqual(downloads,[]);
  assert.equal(await slider.inputValue(),'2');
  const save=async kind=>{
    await radio(kind).check();
    const [file]=await Promise.all([page.waitForEvent('download',{timeout:30000}),click('Download '+kind)]);
    assert.ok(file.suggestedFilename().endsWith('.'+kind.toLowerCase()));
    await settled();
    assert.equal(await slider.inputValue(),'2');
    return readExport(file);
  };
  const {unzipSync}=await import('fflate');
  const zip=unzipSync(await save('ZIP'));
  assert.deepEqual(Object.keys(zip),Array.from({length:17},(_,i)=>'Babel-'+String(i+1).padStart(4,'0')+'.png'));
  for(const [name,bytes] of Object.entries(zip)){
    const png=Buffer.from(bytes);
    assert.equal(png.subarray(1,4).toString(),'PNG');
    assert.deepEqual([png.readUInt32BE(16),png.readUInt32BE(20)],[1920,1080],name);
  }
  assert.notDeepEqual(zip['Babel-0001.png'],zip['Babel-0017.png']);
  const gif=await save('GIF');
  assert.equal(gif.subarray(0,6).toString(),'GIF89a');
  const info=await page.evaluate(async encoded=>{
    const data=Uint8Array.from(atob(encoded),x=>x.charCodeAt(0));
    const decoder=new ImageDecoder({data,type:'image/gif'});
    await decoder.tracks.ready;
    const count=decoder.tracks.selectedTrack.frameCount;
    let time=0;
    const starts=[];
    for(let i=0;i<count;i++){
      const {image}=await decoder.decode({frameIndex:i});
      if(time%1_000_000===0)starts.push(time/1_000_000);
      time+=image.duration;
      image.close();
    }
    decoder.close();
    return {starts,time,count};
  },gif.toString('base64'));
  assert.equal(info.time,18_000_000);
  assert.deepEqual(info.starts,Array.from({length:17},(_,i)=>i));
  assert.ok(info.count>17,'adjacent stages retain the painted camera glide');
  const {Input,MP4,BufferSource}=await import('mediabunny');
  const movie=new Input({formats:[MP4],source:new BufferSource(await save('MP4'))});
  try{
    const track=await movie.getPrimaryVideoTrack();
    assert.equal(await track.getDisplayWidth(),1920);
    assert.equal(await track.getDisplayHeight(),1080);
    assert.equal(await movie.computeDuration(),18);
    assert.equal((await track.computePacketStats()).packetCount,info.count);
  }finally{movie.dispose();}
  assert.equal(downloads.length,3);
  await page.evaluate(()=>{Object.defineProperty(window,'VideoEncoder',{value:undefined,configurable:true});});
  await click('Download MP4');
  await panel.getByText(/choose GIF or PNG frames/i).waitFor({timeout:6000});
  await radio('SVG').check();
  assert.match(String(await save('SVG')),/>What</i);
  assert.equal(downloads.length,4);
});

test('choosing another analysis separates legacy stills, invalid syntax, private backups and shared copies', {timeout:75_000},async t=>{
  const {page,button,click}=await library(t);
  const sentence='John left.';
  const word=(id,label,word)=>({id,label,word,children:[]});
  const john=word('name','N','John'),left=word('verb','V','left');
  const clause=(...children)=>({id:'clause',label:'S',children});
  const invalid=normalizeParseBundle({derivationStages:[{statement:'A clause.',stageRecord:'Reading order.',relations:[],
    workspaceForest:[clause(left,john)]}]},'minimalism',sentence,'gpt',true,{spellout:true});
  const bundle=JSON.parse(JSON.stringify({...invalid,sentence,ambiguityDetected:true,modelUsed:'Example model',
    analyses:[{tree:clause(john,left)},invalid.analyses[0]]}));
  await page.evaluate(async bundle=>{
    const bank=await import('/services/treeBankStore.ts');
    const date='2026-10-20T11:00:00.000Z';
    await bank.saveTreeBankEntry({id:'earlier',sentence:bundle.sentence,framework:'minimalism',bundle,activeParseIndex:0,createdAt:date,updatedAt:date});
    await bank.editBooks(['earlier'],{note:'Do not circulate',title:'My field notes'});
  },bundle);
  await click('Open catalogue');
  await click('Read My field notes');
  await page.locator('.lib-impression svg').first().waitFor({timeout:6000});
  const get=async name=>{
    const [file]=await Promise.all([page.waitForEvent('download',{timeout:9000}),click(name)]);
    return readFile(await file.path(),'utf8');
  };
  await click('Export');
  const panel=page.getByRole('dialog');
  await panel.locator('canvas').waitFor({timeout:7000});
  assert.equal(await panel.getByRole('slider').count(),0);
  assert.equal(await panel.getByRole('radio').count(),2);
  await panel.getByRole('radio',{name:'SVG'}).check();
  await panel.getByRole('checkbox',{name:'Include credit'}).check();
  const staticImage=await get('Download SVG');
  assert.match(staticImage,/>John</);
  assert.match(staticImage,/Example model/);
  assert.doesNotMatch(staticImage,/Do not circulate|My field notes|Invalid analysis/);
  await panel.getByRole('combobox',{name:'Analysis'}).selectOption('1');
  await panel.getByRole('slider').waitFor({timeout:6000});
  await panel.getByRole('radio',{name:'SVG'}).check();
  const reading=await get('Download SVG');
  assert.match(reading,/Invalid analysis/);
  assert.doesNotMatch(reading,/Do not circulate|Example model|My field notes/);
  const backup=await get('Back up book');
  assert.match(backup,/Do not circulate/);
  assert.equal(JSON.parse(backup).contents.works[0].analysisIds.length,2);
  await button('Share').waitFor();
  const picker=page.getByRole('combobox',{name:'Book analysis',exact:true});
  const warning=page.getByText('Invalid analysis',{exact:true});
  assert.equal(await warning.isVisible(),false,'the valid reading should not inherit the warning');
  await picker.selectOption('1');
  await warning.waitFor();
  assert.match(await page.locator('.lib-colophon').innerText(),/1 stage\b/);
  await picker.selectOption('0');
  await warning.waitFor({state:'hidden'});
  await click('Share');
  await panel.getByRole('combobox',{name:'Analysis'}).selectOption('1');
  const share=await get('Save Babel file');
  assert.equal(JSON.parse(share).contents.works[0].analysisIds.length,1);
  assert.match(share,/SPELLOUT_MISMATCH/);
  assert.doesNotMatch(share,/Do not circulate|Example model|My field notes|earlier/);
});

async function paperClock(page) {
  await page.evaluate(()=>{
    const draw=window.requestAnimationFrame.bind(window);
    const queue=new Map();
    let next=0;
    window.requestAnimationFrame=fn=>{queue.set(++next,fn);return next;};
    window.cancelAnimationFrame=id=>{queue.delete(id);};
    window.paintAt=ms=>new Promise(done=>draw(()=>{
      const calls=[...queue.values()];
      queue.clear();
      for(const fn of calls)fn(ms);
      draw(()=>done());
    }));
    // Drain callbacks posted before we took over. Otherwise the walk can
    // start on a native timestamp and then run backwards to frame zero.
    return new Promise(done=>draw(()=>done()));
  });
  await page.emulateMedia({reducedMotion:'no-preference'});
  return ms=>page.evaluate(time=>window.paintAt(time),ms);
}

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
  const browser=await chromium.launch({headless:true,args:['--enable-unsafe-swiftshader']});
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

async function bookWithThetaGrid(t,viewport={width:1250,height:850},question='Has John finished his work?',context={}){
  const {cases}=JSON.parse(await readFile(join(root,'fixtures/showcase/movement.json'),'utf8'));
  const {derivationStages,framework}=cases.find(item=>item.sentence===question);
  const {page,click}=await library(t,1,viewport,{channel:'chromium'},
    exampleBundle(question,derivationStages,framework),{deviceScaleFactor:2,...context});
  await click('Open catalogue');
  await click('Read '+question);
  const tree=page.locator('.lib-impression svg');
  await tree.waitFor();
  return {page,tree};
}

test('a book keeps the Replay plaques around their labels and zooms in place on a tapped grid', {timeout:40_000},async t=>{
  const {page,tree}=await bookWithThetaGrid(t,{width:1440,height:900});
  for(const [width,height] of [[1440,900],[390,844]]){
    await page.setViewportSize({width,height});
    await page.locator(width===390?'.lib-folio.is-single':'.lib-folio:not(.is-single)').waitFor();
    await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
    const ink=await tree.evaluate(svg=>{
      const plate=svg.getBoundingClientRect();
      const visible=n=>!n.closest('defs,mask,clipPath');
      const frames=[...svg.querySelectorAll('rect')].filter(visible).map(n=>n.getBoundingClientRect());
      const type=[...svg.querySelectorAll('text')].filter(visible);
      const inside=(a,b)=>a.left>=b.left-1&&a.right<=b.right+1&&a.top>=b.top-1&&a.bottom<=b.bottom+1;
      return {
        unbacked:[...svg.querySelectorAll('g[data-paper-plaque]')].filter(group=>{
          const face=group.querySelector('rect');
          if(!face)return true;
          const ink=getComputedStyle(face);
          return ink.fill==='none'||Number(ink.fillOpacity)<1;
        }).map(group=>group.textContent),
        cropped:type.filter(t=>!inside(t.getBoundingClientRect(),plate)).map(t=>t.textContent),
        inFrames:type.filter(t=>frames.some(b=>inside(t.getBoundingClientRect(),b))).map(t=>t.textContent),
        references:type.filter(t=>!t.closest('[data-node-group-id]')&&/^\d+\.?$/.test(t.textContent)).map(t=>t.textContent),
      };
    });
    assert.deepEqual(ink.unbacked,[],'the printed plaque let the fold show through its type');
    assert.deepEqual(ink.references,[],'the book invented numbered references');
    assert.deepEqual(ink.cropped,[]);
    for(const label of ['Agent','Theme','θ GRID','[Case: accusative]'])assert.ok(ink.inFrames.includes(label),label);
    await page.getByRole('button',{name:'Enlarge tree'}).click();
    const outside=await tree.evaluate(clippedInOverview);
    assert.deepEqual(outside,[],'the overview cropped the question at '+width+'px');
    await page.keyboard.press('Escape');
    const agent=tree.locator('text').filter({hasText:/^Agent$/}).first();
    const box=await agent.boundingBox();
    await page.mouse.click(box.x+box.width/2,box.y+box.height/2);
    const zoom=await agent.evaluate(label=>{
      const viewport=label.closest('.lib').getBoundingClientRect();
      const grid=label.closest('g:has(rect)');
      const vp=[...label.ownerSVGElement.querySelectorAll('text[data-category-node-id]')].find(t=>t.textContent==='VP');
      const whole=[grid,vp].every(el=>{
        const r=el.getBoundingClientRect();
        return r.left>=viewport.left&&r.right<=viewport.right&&r.top>=viewport.top&&r.bottom<=viewport.bottom;
      });
      const sizes=[...grid.querySelectorAll('text')].map(t=>parseFloat(getComputedStyle(t).fontSize)*t.getScreenCTM().d);
      return {smallest:Math.min(...sizes),whole};
    });
    assert.ok(zoom.whole,'a tap should show the entire grid and its branch at '+width+'px');
    assert.ok(zoom.smallest>=11,'grid heading is '+zoom.smallest+'px after a tap');
    await page.keyboard.press('Escape');
  }
});

test('on a phone the blank margin of a tiny plaque accepts a fingertip without taking a tap from a word', {timeout:40_000},async t=>{
  const {page,tree}=await bookWithThetaGrid(t,{width:390,height:844},
    'The letter seems to have been written by Mary.',{isMobile:true,hasTouch:true});
  // Exercise the raster-backed SVG path used by mobile Safari. Chromium
  // normally keeps transformed type sharp on its own.
  await page.evaluate(()=>{
    const supports=CSS.supports.bind(CSS);
    CSS.supports=(...args)=>args[0]==='-webkit-touch-callout'||supports(...args);
  });
  const plaque=tree.locator('g[data-paper-plaque]').filter({hasText:'oblique'}).first();
  const word=tree.locator('g[data-node-group-id]>text').filter({hasText:'Mary'}).first();
  const {x,y,width,height}=await plaque.boundingBox();
  const near=[Math.round(x+width/2),Math.ceil(y+height+5)];
  const scale=()=>tree.evaluate(svg=>svg.getScreenCTM().a);
  const print=()=>tree.evaluate(svg=>[svg.clientWidth,svg.clientHeight,svg.getAttribute('viewBox')]);
  const original=await print();
  await page.mouse.click(...near);
  const ordinary=await scale();
  await page.keyboard.press('Escape');

  await page.touchscreen.tap(...near);
  const detail=await plaque.evaluate(grid=>{
    const r=grid.getBoundingClientRect(),view=grid.closest('.lib').getBoundingClientRect();
    const sizes=[...grid.querySelectorAll('text')].map(t=>parseFloat(getComputedStyle(t).fontSize)*t.getScreenCTM().d);
    return {size:Math.min(...sizes),whole:r.left>=view.left&&r.right<=view.right&&r.top>=view.top&&r.bottom<=view.bottom};
  });
  assert.ok(detail.whole&&detail.size>=11,'missed the small plaque, '+JSON.stringify(detail));
  assert.ok(await scale()>ordinary,'a precise mouse click on bare paper should keep the usual overview');
  const [pixels,,box]=await print();
  assert.equal(box,original[2],'a close look changed the drawing');
  assert.ok(pixels+1>=(await tree.boundingBox()).width,'Safari would magnify a low-resolution print');
  await page.keyboard.press('Escape');
  assert.deepEqual(await print(),original,'a close look left the page enlarged');

  const label=await word.boundingBox();
  await page.touchscreen.tap(label.x+label.width/2,label.y+label.height/2);
  assert.equal(await scale(),ordinary,'the word beside the plaque must still open the ordinary tree view');
  const seen=await tree.evaluate(svg=>{
    const frame=svg.closest('.lib').getBoundingClientRect();
    return [...svg.querySelectorAll('g[data-node-group-id]>text')].filter(el=>{
      const r=el.getBoundingClientRect();
      return r.left>=frame.left&&r.right<=frame.right&&r.top>=frame.top&&r.bottom<=frame.bottom;
    }).map(el=>el.textContent);
  });
  assert.ok(seen.some(t=>t.includes('proper name'))&&seen.includes('by')&&seen.some(t=>t.includes('Mary')),
    'cut off the category or neighbouring word when tapping Mary: '+seen);
  await page.keyboard.press('Escape');
  const paper=await tree.boundingBox();
  await page.touchscreen.tap(paper.x+paper.width/2,paper.y+paper.height*.1);
  assert.deepEqual(await tree.evaluate(clippedInOverview),[],'a tap in the margin should show the entire figure');
  const overview=await scale();
  assert.ok(overview<ordinary);
  const detailBox=await plaque.boundingBox();
  await page.touchscreen.tap(detailBox.x+detailBox.width/2,detailBox.y+detailBox.height/2);
  assert.ok(await scale()>ordinary,'the Case plaque should be reachable in two taps');
  await page.keyboard.press('Escape');
  // This descending tree leaves a wide area of bare paper *inside*
  // the drawing's bounds. Don't jump into a blank corner.
  const room=await tree.evaluate(svg=>{
    const {x,y,width,height}=svg.viewBox.baseVal;
    const point=new DOMPoint(x+.87*width,y+.14*height).matrixTransform(svg.getScreenCTM());
    return [point.x,point.y];
  });
  await page.touchscreen.tap(...room);
  assert.deepEqual(await tree.evaluate(clippedInOverview),[],'a gap between branches should give the overview');
  await page.keyboard.press('Escape');

  await page.setViewportSize({width:844,height:390});
  // The resize observer changes from a single leaf to a spread. Take
  // the tap coordinates from the new page, after that layout is on screen.
  await page.locator('.lib-folio:not(.is-single)').waitFor();
  const centre=await tree.boundingBox();
  await page.touchscreen.tap(centre.x+centre.width/2,centre.y+centre.height/2);
  const landscape=await tree.evaluate(svg=>{
    const view=svg.closest('.lib').getBoundingClientRect();
    const labels=[...svg.querySelectorAll('g[data-node-group-id]>text')];
    const sizes=labels.map(t=>parseFloat(getComputedStyle(t).fontSize)*t.getScreenCTM().d).sort((a,b)=>a-b);
    const clipped=[...labels,...svg.querySelectorAll('g[data-paper-plaque]')].filter(el=>{
      const r=el.getBoundingClientRect();
      return r.left<view.left||r.right>view.right||r.top<view.top||r.bottom>view.bottom;
    });
    return {median:sizes[Math.floor(sizes.length/2)],clipped:clipped.map(el=>el.textContent)};
  });
  assert.deepEqual(landscape.clipped,[]);
  assert.ok(landscape.median>=11,'landscape label size '+landscape.median);
  const fitted=await scale();
  await page.keyboard.press('Escape');
  const margin=await page.getByRole('button',{name:'Enlarge tree'}).boundingBox();
  await page.touchscreen.tap(margin.x+margin.width/2,margin.y+margin.height*.1);
  assert.equal(await scale(),fitted,'the whole drawing fits at reading size even when opened from the margin');
});

test('printed binding indices clear the enlarged labels they belong to', {timeout:40_000},async t=>{
  const {tree}=await bookWithThetaGrid(t,{width:1440,height:900},'Was hat Maria gestern gekauft?');
  const gaps=await tree.evaluate(svg=>{
    const labels=[...svg.querySelectorAll('text[data-category-node-id]')];
    return [...svg.querySelectorAll('text[data-operator-variable-index-role]')].map(letter=>{
      const owner=letter.parentElement.getAttribute('data-operator-variable-'+letter.dataset.operatorVariableIndexRole);
      const node=labels.find(el=>el.dataset.categoryNodeId===owner).getBoundingClientRect();
      const mark=letter.getBoundingClientRect();
      return Math.max(mark.left-node.right,node.left-mark.right);
    });
  });
  assert.equal(gaps.length,2);
  for(const gap of gaps)assert.ok(gap>.4&&gap<5,'gap between category and index '+gap+'px');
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
