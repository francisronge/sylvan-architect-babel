import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { contrast } from '../helpers/contrast.mjs';
import { library, exampleBundle, bundle, sentence, saved, root, medianColour, paperClock } from '../helpers/libraryBrowser.mjs';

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
  await page.locator('.lib[data-mode=reading] .lib-title-edit').waitFor();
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
    await page.locator('.library-shell .library-loading').waitFor();
    await page.keyboard.press('/');
    await page.keyboard.type('Quest');
    assert.equal(await input.inputValue(),'Quest');
  }finally{release();}
  await page.locator('.lib[data-mode=reading] .lib-search').waitFor();
  assert.equal(await page.getByRole('searchbox').count(),1);
  await page.keyboard.type('ion 2');
  assert.equal(await input.inputValue(),'Question 2');
  await input.press('Enter');
  await page.getByRole('region',{name:'Question 2'}).waitFor();
});

test('a tree chosen just as the room finishes loading still opens', {timeout:45_000},async t=>{
  const {page,click}=await library(t,2);
  // Hold the finished room, then hand it over in the frame that prints the
  // chosen page: the reader has left the catalogue, React has yet to draw it.
  await page.addInitScript(()=>{
    window.roomMayOpen=new Promise(open=>{
      const read=Element.prototype.getAnimations;
      Element.prototype.getAnimations=function(...args){
        if(this.closest('.lib-press'))open();
        return read.apply(this,args);
      };
    });
  });
  await page.route('**/library/scene/director.ts*',async route=>{
    const url=new URL(route.request().url());
    if(url.searchParams.has('held'))return route.continue();
    url.searchParams.set('held','');
    await route.fulfill({contentType:'text/javascript',body:`import {enterLibrary as enter} from ${JSON.stringify(url.pathname+url.search)};
      export async function enterLibrary(...args){const room=await enter(...args);window.roomBuilt=true;await window.roomMayOpen;return room;}`});
  });
  await page.reload();
  await click('Tree Bank, 2 saved');
  await click('Open catalogue');
  await page.waitForFunction(()=>window.roomBuilt);
  assert.equal(await page.locator('.lib').getAttribute('data-engine'),'waiting');
  await click('Read Question 1');
  await page.locator('.lib[data-engine=scene]').waitFor();
  await page.locator('.lib[data-mode=reading] .lib-title-edit').waitFor({timeout:4000});
  assert.equal(await page.locator('.lib-title-edit').innerText(),'Question 1');
});

test('a second click skips a Catalogue walk straight to the chosen printed page', {timeout:35_000},async t=>{
  const {page,click,button}=await library(t,2);
  await click('Open catalogue');
  const {x,y,width,height}=await button('Read Question 1').boundingBox();
  await page.emulateMedia({reducedMotion:'no-preference'});
  const printed=firstBookFrame(page);
  const tap=()=>page.mouse.click(x+width/2,y+height/2);
  await tap();
  await page.locator('.lib[data-mode=moving]').waitFor();
  await tap();
  // The whole walk takes over eight seconds.
  await page.locator('.lib[data-mode=reading] .lib-title-edit').waitFor({timeout:5000});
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
  assert.equal(await input.inputValue(),'Question');
  assert.ok(await firstPage,'the first search frame is missing its engraving');
  const printed=firstBookFrame(page);
  await input.press('Enter');
  await page.locator('.lib[data-mode=reading] .lib-title-edit').waitFor();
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
  assert.equal(await field.inputValue(),'question');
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
  await page.locator('.lib-press').waitFor({state:'attached'});
  assert.equal(await selected.getAttribute('aria-busy'),'true');
  await field.fill('Mia');
  await button('Read '+sentence).waitFor();
  await page.locator('.lib-press').waitFor({state:'detached'});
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
  assert.equal(await link.getAttribute('href'),'https://github.com/francisronge/sylvan-architect-babel/blob/main/PRIVACY.md');
  const colour=await link.evaluate(a=>getComputedStyle(a).color);
  assert.ok(contrast(colour,['#e4d3b2'])>=4.5,'Privacy has too little contrast');
});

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
  await button('Down to Recently deleted').waitFor({state:'attached'});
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
    await button(name).waitFor();
    const box=await world.boundingBox();
    const at=[box.x+box.width*x,box.y+box.height*y];
    await page.mouse.move(...at);
    assert.equal(await page.locator('.lib-hint').textContent(),name);
    if(y>.8)await page.mouse.click(...at);
    else await page.touchscreen.tap(...at);
    await page.locator('.lib[data-mode=gallery]').waitFor();
  }
  await click('Open catalogue');
  await button('Read '+sentence).waitFor();
});

test('a slash in the room focuses the catalogue, and Escape clears a search before putting the book back', {timeout:40_000}, async t=>{
  const {page,click}=await library(t,3);
  await page.keyboard.press('/');
  const input=page.getByRole('searchbox',{name:'Find a tree'});
  await input.waitFor();
  assert.equal(await input.evaluate(n=>n===document.activeElement),true);
  await page.keyboard.type('head movement');
  await page.locator('.lib-row-title').first().waitFor();
  assert.equal(await page.locator('.lib-row-title').count(),3);
  await page.keyboard.press('Escape');
  assert.equal(await input.inputValue(),'');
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
  await slider.waitFor();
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
  await button('Read Question 63').waitFor();
  assert.equal(await button('Next page').isDisabled(),true);
  const stamp=page.locator('.lib-leaf.recto .lib-running span');
  assert.match(await stamp.textContent(),/Sep.*2026/);
  assert.match(await slider.getAttribute('aria-valuetext'),/Sep.*2026/);
  await slider.press('Home');
  await button('Read '+sentence).waitFor();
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
  await button('Read Question 63').waitFor();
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
    await button(action).waitFor();
    await page.locator('.lib-leaf.recto .lib-title').nth(2).waitFor();
    const bounds=await foot.evaluate(el=>[el.clientWidth,el.scrollWidth]);
    assert.ok(bounds[1]<=bounds[0]+1,action+' '+bounds);
    const slider=page.getByRole('slider',{name:'Catalogue page'});
    const box=await slider.boundingBox();
    assert.ok(box.width>=38&&box.height>=29,JSON.stringify(box));
    await slider.press('End');
    await button('Read Question 41').waitFor();
  }
  await click('All trees');
  await button('Back up trees').waitFor();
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
  await button('Read '+chosen).waitFor();
  assert.deepEqual(await pageTitles(),before);
  await click('Read '+chosen);
  await page.setViewportSize({width:390,height:844});
  await click('Catalogue');
  await button('Read '+chosen).waitFor();
  assert.ok((await pageTitles()).includes(chosen));
  await click('Clear search');
  await button('Read '+sentence).waitFor();
});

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
  assert.equal(await found.getAttribute('aria-label'),'Read '+name);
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
    await item.waitFor();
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
  await page.getByText('1 selected',{exact:true}).waitFor();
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
  await page.getByRole('button',{name:'Undo'}).waitFor();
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
  await page.locator('svg[data-babel-tree][data-babel-rendered-step]').first().waitFor();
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
  await dialog.getByRole('alert').waitFor();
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
