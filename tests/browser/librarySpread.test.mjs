import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { chromium } from 'playwright';
import { library, exampleBundle, bundle, sentence, server, paperPose, changedInputs, reflected, keyboardViewport, paperClock, bookWithThetaGrid } from '../helpers/libraryBrowser.mjs';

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

test('on a phone the blank margin of a tiny plaque accepts a fingertip without taking a tap from a word', {timeout:90_000},async t=>{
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
  // The book's type has no ₂ of its own, so a borrowed one printed "DP2".
  const moved=await tree.evaluate(svg=>[...svg.querySelectorAll('text[data-category-node-id]')].flatMap(label=>{
    const index=[...label.querySelectorAll('tspan')].find(span=>!span.childElementCount&&/^\d+$/.test(span.textContent));
    if(/[₀-₉]/.test(label.textContent))return [{label:label.textContent}];
    if(!index)return [];
    const [name,number]=[label,index].map(el=>parseFloat(getComputedStyle(el).fontSize));
    return [{label:label.textContent,size:number/name,drop:parseFloat(index.getAttribute('dy'))}];
  }));
  assert.ok(moved.length>1,'no moved phrase in the book');
  for(const {label,size,drop} of moved)assert.ok(size<.75&&drop>.15,label+' prints its index as part of the label');
});
