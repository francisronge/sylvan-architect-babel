import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { normalizeParseBundle } from '../../server/babelParser/parseNormalization.js';
import { startBrowserTestServer } from './browserTestServer.mjs';

process.env.BABEL_APP = 'public';
export const root = fileURLToPath(new URL('../../', import.meta.url));
export const saved = JSON.parse(await readFile(new URL('../../fixtures/normalized/what-did-mia-see.xbar.json', import.meta.url), 'utf8'));
export const sentence = 'What did Mia see?';
export function exampleBundle(sentence,derivationStages,framework='minimalism'){
  return JSON.parse(JSON.stringify({
    ...normalizeParseBundle({analyses:[{derivationStages}]},framework,sentence,'gpt',true),sentence,
  }));
}
export const bundle = exampleBundle(sentence,saved.analyses[0].derivationStages);

export async function readExport(file) {
  if (process.env.BABEL_BROWSER_EVIDENCE) {
    const dir = join(process.env.BABEL_BROWSER_EVIDENCE, 'library-exports');
    await mkdir(dir, { recursive: true });
    await file.saveAs(join(dir, file.suggestedFilename()));
  }
  return readFile(await file.path());
}

// The room takes about five times longer to draw without a graphics chip.
export const launchArgs = process.platform === 'darwin'
  ? ['--use-angle=metal', '--enable-gpu']
  : ['--enable-unsafe-swiftshader'];

// All cases exercise the same public app. Reuse Vite's compilation cache and
// one running browser per set of launch options, whose compiled shaders later
// cases find ready. Each case still has its own profile, IndexedDB and WebGL
// contexts; one that times the first shaders launches a browser of its own.
export let server;
const browsers=new Map();
let compiled=false;
const sharedBrowser=async options=>{
  const key=JSON.stringify(options);
  if(!browsers.get(key)?.isConnected())browsers.set(key,await chromium.launch(options));
  // Vite compiles the app at its first visit, which no case should be timing.
  if(!compiled){
    const page=await browsers.get(key).newPage();
    await page.goto(server.url,{waitUntil:'networkidle'});
    await page.close();
    compiled=true;
  }
  return browsers.get(key);
};
test.before(async()=>{server=await startBrowserTestServer({root});});
test.after(async()=>{
  await Promise.all([...browsers.values()].map(browser=>browser.close()));
  await server?.close();
});

export async function library(t, count = 1, viewport = {width: 960, height: 760}, launch = {}, example = bundle, {onRequest, init, ...context} = {}) {
  const browser = await sharedBrowser({headless:true,args:launchArgs,...launch});
  const profile = await browser.newContext({viewport,reducedMotion:'reduce',...context});
  t.after(() => profile.close());
  if(onRequest)profile.on('request',onRequest);
  if(init)await profile.addInitScript(init);
  const page = await profile.newPage();
  const errors = [];
  profile.on('weberror', e => errors.push(e.error().message));
  await profile.route('**/api/**', route => { errors.push(route.request().url()); return route.abort(); });
  t.after(() => assert.deepEqual(errors, []));
  const button = name => page.getByRole('button', {name,exact:true}).first();
  const click = name => button(name).click({timeout:6000});
  // Fill the shelf from an empty page of the same site, so the app loads once.
  const shelf = new URL('empty-shelf', server.url).href;
  await profile.route(shelf, route => route.fulfill({contentType:'text/html',body:'<!doctype html><title>Shelf</title>'}));
  await page.goto(shelf);
  await page.evaluate(async ({bundle,count}) => {
    const {saveTreeBankEntry,editBooks} = await import('/services/treeBankStore.ts');
    for (let i = 0; i < count; i++) {
      const date = new Date(Date.UTC(2026,10,25-i)).toISOString();
      const id = 'book-' + i;
      await saveTreeBankEntry({id,bundle,sentence:bundle.sentence,framework:bundle.analyses[0].provenance?.framework??'minimalism',activeParseIndex:0,createdAt:date,updatedAt:date});
      if(i) await editBooks([id], {title:'Question ' + i});
    }
  }, {bundle:example,count});
  await page.goto(server.url);
  // The first press can meet a slow machine still compiling the app.
  await button('Library, ' + count + ' saved').click({timeout:20_000});
  await page.locator('.lib[data-engine=scene]').waitFor();
  return {page,button,click,browser};
}

export function coverHeight(page) {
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

// Inherited motion variables make WebKit resolve the style of every path
// and letter again. Read the actual inputs in two different paper poses.
export function paperPose(path){
  const ink=getComputedStyle(path);
  const inputs=Object.fromEntries([...ink].filter(k=>k.startsWith('--')).map(k=>[k,ink.getPropertyValue(k)]));
  return {inputs,transform:getComputedStyle(path.closest('.lib-folio')).transform};
}

export function changedInputs(a,b){
  const inputs=new Set([...Object.keys(a.inputs),...Object.keys(b.inputs)]);
  return [...inputs].filter(name=>a.inputs[name]!==b.inputs[name]);
}

// Sample the shaded head against the two lit edges of the stair. A dark
// loading canvas, empty glass and the old brightly lit face all fail.
export async function reflected(canvas){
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

export async function medianColour(page,png){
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

// iOS Safari and Android Chrome can shrink only the visual viewport.
// Playwright's mobile profiles don't open a software keyboard themselves.
export async function keyboardViewport(page,height,scale=1,offsetTop=0){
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

export async function paperClock(page) {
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

export async function bookWithThetaGrid(t,viewport={width:1250,height:850},question='Has John finished his work?',context={}){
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
