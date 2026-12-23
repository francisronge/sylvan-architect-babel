import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { restore } from '../../components/annotations/json.ts';
import { normalizeParseBundle } from '../../server/babelParser/parseNormalization.js';
import { library, bundle, sentence, medianColour, keyboardViewport } from '../helpers/libraryBrowser.mjs';

async function selectCopyLabel(page,label,touch=false){
  const original=await label.boundingBox();
  if(touch)await label.tap();
  else await label.click();
  const strip=page.locator('.ann-strip');
  await strip.waitFor();
  const [menu,selected]=[await strip.boundingBox(),await label.boundingBox()];
  assert.ok(menu.x>=0&&menu.x+menu.width<=page.viewportSize().width,'the choices must stay on the screen');
  assert.ok(menu.height<=40,'the choices are one line');
  const dx=Math.max(menu.x-selected.x-selected.width,selected.x-menu.x-menu.width,0);
  const dy=Math.max(menu.y-selected.y-selected.height,selected.y-menu.y-menu.height,0);
  assert.ok(dy>0&&Math.hypot(dx,dy)<=24,'the choices must sit beside their label without covering it');
  if(touch)assert.ok(selected.height>=11,'a tap must bring a label too small to read close');
  else assert.ok(selected.height===original.height && selected.width===original.width,'selecting a label must not enlarge it');
}

async function scopeReadings(){
  const example=JSON.parse(await readFile(new URL('../../fixtures/showcase/scope-ellipsis-coordination.json',import.meta.url),'utf8')).cases[0];
  return JSON.parse(JSON.stringify({...normalizeParseBundle({analyses:example.analyses},'minimalism',
    example.sentence,'gpt',true,{inputTokens:example.inputTokens}),sentence:example.sentence}));
}

async function copyWithNote(t,phone){
  const {page,button,click}=await library(t,1,phone?{width:390,height:844}:{width:1210,height:840},{},bundle,
    {isMobile:phone,hasTouch:phone});
  const activate=el=>phone?el.tap():el.click();
  await click('Open catalogue');
  await click('Read '+sentence);
  await page.locator('.lib-tree .lib-impression svg').waitFor();
  await click('Edit');
  await click('Copy and edit');
  const graphic=page.locator('svg[data-babel-tree][data-babel-rendered-step]');
  const root=graphic.locator('.node-group .category-label').first();
  await root.waitFor();
  await activate(button('Add note'));
  await activate(root);
  const field=page.getByRole('textbox',{name:'Note text'});
  const clear=async()=>{
    const [paper,label]=await Promise.all([field.boundingBox(),root.boundingBox()]);
    assert.ok(paper.x>=label.x+label.width||paper.x+paper.width<=label.x||paper.y>=label.y+label.height||paper.y+paper.height<=label.y,
      'the note must leave the label it is about in view');
    return paper;
  };
  const empty=await clear();
  if(phone)assert.ok(empty.width<=page.viewportSize().width*.6,'leave room beside the note to see the tree on a phone');
  await field.fill('Why here?\nCompare the two readings.');
  assert.ok((await clear()).height>empty.height,'a note starts with one line and grows with its text');
  await field.fill('Why here?');
  assert.equal((await clear()).height,empty.height,'removing a line returns the space to the tree');
  await field.press('Enter');
  const note=graphic.getByRole('img',{name:'Why here?'}).locator('text').first();
  await note.waitFor();
  const typeSize=label=>label.evaluate(text=>parseFloat(getComputedStyle(text).fontSize)*text.getScreenCTM().a);
  const word=graphic.locator('.terminal-label').first();
  const [noteSize,wordSize]=await Promise.all([typeSize(note),typeSize(word)]);
  const ratio=noteSize/wordSize;
  assert.ok(ratio>=1.05 && ratio<=1.1,`a note should read slightly larger than its tree’s words (got ${ratio}×)`);
  return {page,button,root,note};
}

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
  await hint.waitFor({state:'visible'});
  assert.equal(await hint.innerText(),sentence);
  const label=await hint.boundingBox();
  assert.ok(label.y+label.height<left.y-20&&label.x>=0&&label.x+label.width<=390,'keep the name clear of the finger');
  await touch('touchMove',right);
  await hint.filter({hasText:'Question 1'}).waitFor();
  await touch('touchEnd');
  await hint.waitFor({state:'hidden'});
  assert.equal(await world.evaluate(c=>c.closest('.lib').dataset.mode),'gallery');
  await touch('touchStart',left);
  await hint.waitFor({state:'visible'});
  await touch('touchCancel');
  await hint.waitFor({state:'hidden'});
  await page.touchscreen.tap(left.x,left.y);
  await page.getByRole('region',{name:sentence,exact:true}).waitFor();
});

test('a reader can carry a saved book to Annotations, return it untouched or keep a separate copy', {timeout:80_000}, async t => {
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
  await click('Edit');
  const keep=button('Copy and edit');
  await keep.waitFor();
  assert.equal(await page.getByRole('combobox',{name:'Analysis'}).count(),0);
  assert.equal(await button('Put it back').isVisible(),true);
  assert.equal(await page.locator('.lib').getAttribute('data-mode'),'copy');
  assert.equal(await page.locator('.lib-folio').count(),0);
  assert.equal(await page.locator('.lib-world').evaluate(el=>el.getContext('webgl2').getError()),0);
  await page.keyboard.press('Escape');
  await button('Open catalogue').waitFor();
  assert.equal(await page.evaluate(async()=> (await (await import('/services/treeBankStore.ts')).library()).entries.length),1);
  await read();
  await click('Edit');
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
  const name=page.getByRole('textbox',{name:'Label',exact:true});
  await name.press('Enter');
  assert.ok(await button('Undo').isDisabled(),'an unchanged label should not add a version');
  await selectCopyLabel(page,top);
  await click('Rename');
  await name.fill('Never mind');
  await name.press('Escape');
  assert.ok(await button('Undo').isDisabled(),'Escape leaves the label as it was');
  await selectCopyLabel(page,top);
  await page.keyboard.press('Enter');
  await name.fill('My CP');
  await name.press('Enter');
  await top.filter({hasText:'My CP'}).waitFor();
  await click('Undo');
  await top.filter({hasText:before}).waitFor();
  await click('Redo');
  await top.filter({hasText:'My CP'}).waitFor();
  await top.click();
  await click('Add a relation');
  await page.keyboard.type('ca');
  await page.getByRole('option',{name:'Case',exact:true}).click();
  await page.getByRole('status').filter({hasText:'Choose the bearer'}).waitFor();
  const bearer=await graphic.locator('.node-group .category-label').nth(1).boundingBox();
  await page.mouse.click(bearer.x+bearer.width/2,bearer.y+bearer.height/2);
  await page.getByRole('textbox',{name:'Value 1'}).fill('nominative');
  await page.keyboard.press('Escape');
  await page.getByRole('textbox',{name:'Value 1'}).waitFor({state:'detached'});
  assert.equal(await graphic.locator('.babel-feature-text').filter({hasText:'nominative'}).count(),0,'Escape adds nothing');
  await top.click();
  // The arrow keys walk down to a daughter and back up.
  const chosen=page.locator('.ann-strip');
  const mother=await chosen.getAttribute('aria-label');
  await page.keyboard.press('ArrowDown');
  await page.waitForFunction(name=>document.querySelector('.ann-strip').getAttribute('aria-label')!==name,mother);
  await page.keyboard.press('ArrowUp');
  await page.waitForFunction(name=>document.querySelector('.ann-strip').getAttribute('aria-label')===name,mother);
  await page.keyboard.press('r');
  // From the keyboard: a few letters, Enter, an arrow to the other node, Enter.
  await page.keyboard.type('agr');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  // The plaque opens to be written on, and one press on Done keeps it and leaves.
  await page.getByRole('textbox',{name:'Value 1'}).press('Enter');
  await page.getByRole('alert').filter({hasText:'Fill in both sides.'}).waitFor();
  await page.getByRole('textbox',{name:'Value 1'}).fill('uφ');
  await page.getByRole('textbox',{name:'Value 2'}).fill('3sg');
  await click('Done');
  await graphic.locator('.babel-feature-text').filter({hasText:'3sg'}).first().waitFor();
  await button('Edit copy').waitFor();
  assert.equal(await page.evaluate(async()=> (await (await import('/services/treeBankStore.ts')).library()).entries.length),2);
  await click('Library, 2 saved');
  await page.locator('.lib-tree .category-label,.lib-tree text').filter({hasText:'My CP'}).first().waitFor();
  await button('Add a note').waitFor();
  await click('Replay');
  await button('Edit copy').waitFor();
  await top.filter({hasText:'My CP'}).waitFor();
  await click('Library, 2 saved');
  await button('Catalogue').waitFor();
  await click('Catalogue');
  await click('Read ' + sentence);
  assert.equal(await button('Edit note').innerText(),'Private margin');
});

test('a phone copy keeps editing controls reachable alongside the analysis picker and isolates each reading', {timeout:55_000},async t=>{
  const readings=await scopeReadings();
  const {page,button,click}=await library(t,1,{width:390,height:844},{},readings,{isMobile:true,hasTouch:true});
  await click('Open catalogue');
  await click('Read '+readings.sentence);
  await page.locator('.lib-tree .lib-impression svg').waitFor();
  await click('Edit');
  await page.getByRole('combobox',{name:'Analysis',exact:true}).selectOption({label:'All analyses'});
  await click('Copy and edit');
  const tap=name=>button(name).tap();
  const label=page.locator('svg[data-babel-tree] .node-group .category-label').first();
  await selectCopyLabel(page,label,true);
  await page.keyboard.press('Escape');
  await page.locator('.ann-strip').waitFor({state:'detached'});
  // A label deep in the tree is where the choices could end up far away.
  await tap('Fit tree');
  await selectCopyLabel(page,page.locator('svg[data-babel-tree] .node-group .category-label').nth(6),true);
  await page.keyboard.press('Escape');
  await tap('More edits');
  await tap('Name analysis');
  await page.getByRole('textbox',{name:'Analysis 1'}).fill('My first reading');
  await page.keyboard.press('Enter');
  await button('My first reading, parse 1 of 2, choose a parse').waitFor();
  await tap('Next parse');
  await tap('More edits');
  await tap('Edit JSON');
  const source=page.getByRole('textbox',{name:'Stage JSON'});
  const stage=await source.inputValue();
  assert.deepEqual(restore(JSON.parse(stage)).workspaceForest,readings.analyses[1].derivationStages.at(-1).workspaceForest);
  // One more space is enough to have something to apply.
  await source.fill(stage+' ');
  await source.focus();
  await keyboardViewport(page,425,1,80);
  for(const field of [source,button('Apply')]){
    const b=await field.boundingBox();
    assert.ok(b.y>=80 && b.y+b.height<=505,'source controls must stay above the keyboard');
  }
  await keyboardViewport(page,0);
  await source.fill('{');
  await page.getByRole('alert').filter({hasText:'Line 1: a } is missing.'}).waitFor();
  assert.ok(await button('Apply').isDisabled());
  await tap('Previous parse');
  await tap('Keep editing');
  assert.equal(await source.inputValue(),'{');
  await tap('Previous parse');
  await tap('Discard');
  await button('My first reading, parse 1 of 2, choose a parse').waitFor();
  await tap('More edits');
  await tap('Name analysis');
  await page.getByRole('textbox',{name:'Analysis 1'}).fill('');
  await page.keyboard.press('Enter');
  await button('Parse 1 of 2, choose a parse').waitFor();
  await tap('Undo');
  await button('My first reading, parse 1 of 2, choose a parse').waitFor();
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

test('one click selects a note for Delete or Backspace without intercepting text edits', {timeout:45_000},async t=>{
  const {page,button,note}=await copyWithNote(t,false);
  for(const key of ['Delete','Backspace']){
    await note.click();
    await page.keyboard.press(key);
    await note.waitFor({state:'detached'});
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
  await button('Undo').click();
  await note.waitFor({state:'detached'});
  await button('Redo').click();
  await note.waitFor();
});

test('two tree notes remain individually readable and can be hidden separately', {timeout:45_000},async t=>{
  const {page,button,note}=await copyWithNote(t,false);
  const question='Which word is pronounced here?';
  await button('Add note').click();
  const word=await page.locator('svg[data-babel-tree] .terminal-label').last().boundingBox();
  await page.mouse.click(word.x+word.width/2,word.y+word.height/2);
  await page.getByRole('textbox',{name:'Note text'}).fill(question);
  await page.keyboard.press('Enter');
  const second=page.getByRole('img',{name:question});
  await second.waitFor();
  await second.locator('[data-note-text]').first().click();
  await button('Hide note').click();
  await second.waitFor({state:'detached'});
  assert.ok(await note.isVisible());
  await button('More edits').click();
  await button('Show notes').click();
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
  await note.tap();
  const remove=button('Delete note');
  await remove.waitFor();
  assert.match(await remove.innerText(),/Delete/);
  const action=await remove.boundingBox();
  assert.ok(Math.abs(action.y+action.height/2-y)<95,'Delete should sit beside the note');
  // The pointer grip must leave the small note itself available for a second tap.
  await note.tap();
  await page.getByRole('textbox',{name:'Note text'}).press('Escape');
  await note.tap();
  await remove.tap();
  await note.waitFor({state:'detached'});
  await button('Undo').tap();
  await note.waitFor();
  await button('Done').tap();
  await button('Library, 2 saved').tap();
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

test('Annotations changes the second book and saves just the selected reading', {timeout:70_000},async t=>{
  const readings=await scopeReadings();
  const {page,click,button}=await library(t,1,{width:1100,height:800},{},readings);
  await click('Open catalogue');
  await click('Read '+readings.sentence);
  await page.locator('.lib-tree .lib-impression svg').waitFor();
  await click('Edit');
  const keep=button('Copy and edit');
  await keep.waitFor();
  const choose=page.getByRole('combobox',{name:'Analysis'});
  await choose.waitFor();
  const pages=async()=>{
    const canvas=page.locator('.lib-world');
    const {x,y,width,height}=await canvas.boundingBox();
    // The original stands behind the copy, clear of the hands and the quill.
    const clip=(from,to)=>({x:x+width*.38,y:y+height*from,width:width*.22,height:height*(to-from)});
    return [await page.screenshot({clip:clip(.18,.44)}),await page.screenshot({clip:clip(.52,.72)})];
  };
  const [original,initial]=await pages();
  await choose.selectOption('1');
  await keep.click({trial:true});
  const [above,below]=await pages();
  assert.ok(original.equals(above),'the original book changed');
  assert.ok(!initial.equals(below),'the new book still shows the first reading');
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
  await click('Library, 2 saved');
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
  await click('Edit');
  const keep=button('Copy and edit');
  await keep.waitFor();
  await page.evaluate(async()=>{await (await import('/services/treeBankStore.ts')).editBooks(['book-0'],{removed:true});});
  await keep.click();
  const alert=page.getByRole('alert').filter({hasText:/original is no longer/});
  await alert.waitFor();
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
    await click('Library, 1 saved');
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
  await click('Edit');
  const panel=page.getByRole('dialog',{name:'Edit a copy'});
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
  await ink.locator('[data-node-group-id="'+second+'"]').waitFor();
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
  await page.locator('svg[data-babel-tree] [data-node-group-id="'+second+'"]').waitFor();
  await click('Library, 1 saved');
  await ink.locator('[data-node-group-id="'+second+'"]').waitFor();
  assert.equal(await picker.inputValue(),'1');
  await click('Edit');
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

test('the writing desk itself opens the choice of an original on touch', {timeout:32_000}, async t=>{
  const {page,click,button}=await library(t,2,{width:390,height:822},{},bundle,{hasTouch:true});
  await click('Explore library');
  await click('Annotations');
  await button('Choose a book').waitFor();
  const area=await page.locator('canvas.lib-world').boundingBox();
  await page.touchscreen.tap(area.x+.5*area.width,area.y+.65*area.height);
  await button('Edit '+sentence).waitFor();
  await click('Close catalogue');
  assert.equal(await page.evaluate(async()=> (await (await import('/services/treeBankStore.ts')).library()).entries.length),2);
});

test('Annotations with no book brings the selected original straight back, and leaving the choice cancels it', {timeout:65_000}, async t => {
  const {page,button,click}=await library(t,2,{width:390,height:822});
  await click('Explore library');
  await click('Annotations');
  await click('Choose a book');
  await click('Close catalogue');
  await click('Open catalogue');
  await click('Read Question 1');
  await button('Edit').waitFor({state:'visible'});
  await click('Put back');
  await click('Explore library');
  await click('Annotations');
  await click('Choose a book');
  await click('Edit Question 1');
  await button('Copy and edit').waitFor();
  assert.equal(await page.locator('.lib').getAttribute('data-mode'),'copy');
  assert.equal(await page.locator('.lib-folio').count(),0);
  await click('Copy and edit');
  await button('Done').waitFor();
  await click('Library, 3 saved');
  await click('Catalogue');
  await button('Read Copy of Question 1').waitFor();
  assert.equal(await page.locator('.lib-title').count(),3);
  assert.deepEqual(await page.evaluate(async()=> (await (await import('/services/treeBankStore.ts')).library()).entries.map(e=>e.title).sort()),['','Copy of Question 1','Question 1']);
});

test('a phrase folds into a triangle, one that must stay open says why beside its label, and relations hide', {timeout:55_000},async t=>{
  const farmer=JSON.parse(await readFile(new URL('../../public/farmer-tree.json',import.meta.url),'utf8'));
  const {page,button,click}=await library(t,1,{width:390,height:844},{},{...farmer,sentence:'The farmer ate the pig.'},{isMobile:true,hasTouch:true});
  await click('Open catalogue');
  await click('Read The farmer ate the pig.');
  await page.locator('.lib-tree .lib-impression svg').waitFor();
  await click('Edit');
  await click('Copy and edit');
  const graphic=page.locator('svg[data-babel-tree][data-babel-rendered-step]');
  const label=name=>graphic.locator('.node-group .category-label').filter({hasText:name});
  // An arrow can end on a label. A tap there still means the label.
  const press=async at=>{
    const box=await at.boundingBox();
    await page.touchscreen.tap(box.x+box.width/2,box.y+box.height/2);
  };
  const triangles=graphic.locator('.babel-folded-phrase');
  const marks=graphic.locator('.vr-item[data-vr-relation-index]');
  await label(/^VP$/).last().tap();
  await button('Triangle').tap();
  const answer=page.getByRole('alert');
  await answer.waitFor();
  const [said,phrase]=[await answer.boundingBox(),await label(/^VP$/).last().boundingBox()];
  assert.ok(said.x>=0 && said.x+said.width<=390,'the answer must stay on the screen');
  assert.ok(said.y>phrase.y+phrase.height || said.y+said.height<phrase.y || said.x>phrase.x+phrase.width || said.x+said.width<phrase.x,
    'the answer must leave its phrase in view');
  assert.equal(await triangles.count(),0);
  await button('Fit tree').tap();
  await press(label(/^DP/).first());
  await answer.waitFor({state:'detached'});
  await page.evaluate(()=>{
    window.covers=[];
    const stage=document.querySelector('svg[data-babel-tree]').parentElement;
    new MutationObserver(()=>{
      const cover=stage.querySelector('[role=status][aria-label=Loading]')?.parentElement;
      if(cover)window.covers.push(getComputedStyle(cover).backgroundColor);
    }).observe(stage,{childList:true});
  });
  await button('Triangle').tap();
  // The subject folds where it lands and where it started.
  await page.waitForFunction(()=>document.querySelectorAll('.babel-folded-phrase').length===2);
  const covers=await page.evaluate(()=>window.covers);
  assert.ok(covers.length,'the fold should wait for its new layout');
  assert.deepEqual([...new Set(covers)],['rgba(0, 0, 0, 0)'],'the tree must stay in view while its fold is laid out');
  assert.ok(await marks.count()>0);
  // Its arrow ends under the words, not at the label through the triangle.
  const gap=await graphic.evaluate(svg=>{
    const path=svg.querySelector('.babel-trajectory-path[data-trajectory-to=DP_farmer_high]');
    const end=path.getPointAtLength(path.getTotalLength()).matrixTransform(path.getScreenCTM());
    const words=[...svg.querySelectorAll('.terminal-label')].find(el=>el.textContent.startsWith('The farmer'));
    return end.y-words.getBoundingClientRect().bottom;
  });
  assert.ok(gap>=0,'the arrow must stay below the folded words, not '+gap+' inside them');
  await button('More edits').tap();
  await button('Hide relations').tap();
  await page.waitForFunction(()=>!document.querySelector('.babel-trajectory-path,.babel-feature-plaque-shell,.babel-theta-grid-shell'));
  assert.equal(await triangles.count(),2);
  await button('Undo').tap();
  await graphic.locator('.babel-theta-grid-shell').first().waitFor();
});

test('a line pulled out of a node joins two nodes or leaves a note, and the view holds still', {timeout:55_000},async t=>{
  const farmer=JSON.parse(await readFile(new URL('../../public/farmer-tree.json',import.meta.url),'utf8'));
  const {page,button,click}=await library(t,1,{width:1000,height:760},{},{...farmer,sentence:'The farmer ate the pig.'});
  await click('Open catalogue');
  await click('Read The farmer ate the pig.');
  await page.locator('.lib-tree .lib-impression svg').waitFor();
  await click('Edit');
  await click('Copy and edit');
  const graphic=page.locator('svg[data-babel-tree][data-babel-rendered-step]');
  const label=(name,nth)=>graphic.locator('.node-group .category-label').filter({hasText:name}).nth(nth);
  const middle=async at=>{const b=await at.boundingBox();return [b.x+b.width/2,b.y+b.height/2];};
  const pull=async(from,to)=>{
    await page.mouse.move(...await middle(from));
    await page.mouse.down();
    await page.mouse.move(...to,{steps:6});
    await page.mouse.up();
  };
  await label(/^T$/,0).waitFor();
  const marks=graphic.locator('.vr-item[data-vr-relation-index]');
  const plain=await marks.count(),top=label(/^CP/,0),view=await top.boundingBox();
  await pull(label(/^T$/,0),await middle(label(/^DP/,1)));
  await page.getByRole('option',{name:'Control',exact:true}).hover();
  await page.waitForFunction(n=>document.querySelectorAll('.vr-item[data-vr-relation-index]').length>n,plain);
  assert.deepEqual(await top.boundingBox(),view,'drawing a relation must not move the tree');
  assert.ok(await button('Undo').isDisabled(),'pointing at a name saves nothing');
  await page.keyboard.press('Escape');
  await page.waitForFunction(n=>document.querySelectorAll('.vr-item[data-vr-relation-index]').length===n,plain);
  const write=async(text)=>{
    await page.getByRole('textbox',{name:'Note text'}).fill(text);
    await page.keyboard.press('Enter');
    const note=graphic.getByRole('img',{name:text});
    await note.waitFor();
    return note;
  };
  await pull(label(/^DP/,1),[470,190]);
  await write('Merged as Agent');
  await page.mouse.dblclick(90,330);
  const free=await write('Two moves'),paper=await free.boundingBox();
  assert.ok(paper.x>=80&&paper.x<=100&&paper.y<330&&paper.y+paper.height>330,'a note on empty ground stays where it was begun');
  const notes=await page.evaluate(async()=>{
    const bank=await import('/services/treeBankStore.ts');
    const {entries}=await bank.library();
    return (await bank.loadTreeBankEntry(entries.find(e=>e.id!=='book-0').id)).bundle.analyses[0].annotation.notes;
  });
  assert.ok(notes[0].tip.node,'a note pulled from a node points at it');
  assert.equal(notes[1].tip,undefined,'a note on empty ground has no tail');
  // In the JSON, a relation is found in the stage that made it, also once the changes here are given up.
  await button('More edits').click();
  await button('Edit JSON').click();
  const source=page.getByRole('textbox',{name:'Stage JSON'}),stage=page.getByRole('combobox',{name:'Stage'});
  const last=await stage.inputValue(),plaque=graphic.getByText('[Case: accusative]').first();
  const arrive=()=>page.waitForFunction(at=>{
    const text=document.querySelector('[aria-label="Stage JSON"]');
    return document.querySelector('[aria-label=Stage]').value!==at && text.selectionStart>0 && text.value.slice(text.selectionStart).trimStart().startsWith('{')
      && text.value.lastIndexOf('"relations"',text.selectionStart)>text.value.lastIndexOf('"workspaceForest"',text.selectionStart);
  },last);
  await plaque.click();
  await arrive();
  await stage.selectOption(last);
  await source.fill(await source.inputValue()+' ');
  await plaque.click();
  await button('Discard').click();
  await arrive();
});
