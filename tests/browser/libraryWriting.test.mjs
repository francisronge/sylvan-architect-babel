import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { library, bundle, sentence, keyboardViewport } from '../helpers/libraryBrowser.mjs';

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
  await page.waitForFunction(()=>getComputedStyle(document.querySelector('.lib-pen')).opacity==='0');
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
  await page.locator('.lib-curl').waitFor({state:'detached'});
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
    assert.equal(await editor.inputValue(),'A new '+field);
    assert.equal(await button('Put back').count(),0);
    assert.equal(await button('Catalogue').count(),0);
    await click('Save '+field.toLowerCase());
    await button('Put back').waitFor();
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
    await confirm.waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await editor.inputValue(),'My unfinished '+field);
    assert.equal(await editor.evaluate(el=>document.activeElement===el),true);
    await click(exit);
    await click('Keep writing');
    assert.equal(await editor.inputValue(),'My unfinished '+field);
    await click(exit);
    // A share link opened in this tab asks too, through the browser.
    await click('Keep writing');
    const asked=page.waitForEvent('dialog');
    await page.evaluate(()=>{location.hash='#tree=1.x';});
    const leaving=await asked;
    assert.equal(leaving.type(),'beforeunload');
    await leaving.dismiss();
    assert.equal(await editor.inputValue(),'My unfinished '+field);
    await page.evaluate(()=>history.replaceState(history.state,'','/'));
    await click(exit);
    await click('Discard changes');
    await page.getByRole('textbox',{name:'Sentence to analyse'}).waitFor();
    await click('Tree Bank, 1 saved');
  }
  await click('Open catalogue');
  await click('Read '+sentence);
  await button('Add a note').waitFor();
  await click('Edit title');
  await click(home);
  await page.getByRole('textbox',{name:'Sentence to analyse'}).waitFor();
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
  await page.getByRole('dialog',{name:'Keep your draft'}).waitFor();
  assert.equal(await page.locator('.lib-write textarea').count(),1,'the draft disappeared with the book');
  const warning=page.getByRole('dialog',{name:'Keep your draft'});
  await warning.waitFor();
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
    await compare.waitFor();
    const text=await compare.innerText();
    assert.ok(text.includes('Here')&&text.includes('Elsewhere'));
    assert.equal(await read(field),'Elsewhere');
    await page.keyboard.press('Escape');
    assert.equal(await editor.inputValue(),'Here');
    await click('Save '+field);
    if(field==='note'){
      // The first decision must already be on screen before a second
      // writer changes it. Otherwise both writes can precede this read.
      await compare.getByText('Elsewhere',{exact:true}).waitFor();
      await write(field,'Elsewhere again');
      await click('Save my version');
      await compare.getByText('Elsewhere again',{exact:true}).waitFor();
      await click('Save my version');
    }else await click('Use saved version');
    await compare.waitFor({state:'detached'});
    assert.equal(await read(field),field==='note'?'Here':'Elsewhere');
  }
  await other.close();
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
  await button('Back up trees').waitFor();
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
