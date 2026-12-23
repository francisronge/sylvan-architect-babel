import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { normalizeParseBundle } from '../../server/babelParser/parseNormalization.js';
import { contrast } from '../helpers/contrast.mjs';
import { library, readExport, bundle, sentence } from '../helpers/libraryBrowser.mjs';

test('a shared link opens the actual Replay offline and writes only when its reader chooses to save', {timeout:85_000},async t=>{
  const {page,browser,click}=await library(t,1,undefined,{},{...bundle,modelUsed:'Claude Opus 5.6'});
  await page.evaluate(async()=>{
    const {editBooks}=await import('/services/treeBankStore.ts');
    await editBooks(['book-0'],{note:'A private note',title:'My private title'});
    Object.defineProperty(navigator,'clipboard',{value:{writeText:async url=>{window.copiedTree=url;}}});
  });
  await click('Open catalogue');
  await click('Read My private title');
  await click('Share');
  const panel=page.getByRole('dialog',{name:'Share tree'});
  await panel.getByRole('button',{name:'Copy link'}).click();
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
  assert.equal(await reader.getByText('Claude Opus').count(),0,'the shared page leaves the model to the saved book');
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
  await reader.getByRole('button',{name:'Replay',exact:true}).click();
  await reader.waitForFunction(previous=>Number(document.querySelector('svg[data-babel-tree]')?.dataset.babelRenderedStep)<previous,step);
  await reader.waitForFunction(last=>window.stepsSeen.at(-1)===last&&window.stepsSeen.includes(0),step,{timeout:35000});
  assert.deepEqual(await reader.evaluate(()=>window.stepsSeen),Array.from({length:step+1},(_,i)=>i));
  assert.deepEqual(await reader.evaluate(()=>indexedDB.databases()),[]);
  await reader.getByRole('button',{name:'Save to Library',exact:true}).click();
  await reader.getByRole('button',{name:'Open the Library',exact:true}).waitFor();
  const stored=await reader.evaluate(async()=>{
    const s=await import('/services/treeBankStore.ts');
    const {entries}=await s.library();
    return {entries,bundle:(await s.loadTreeBankEntry(entries[0].id)).bundle};
  });
  assert.equal(stored.entries.length,1);
  assert.deepEqual([stored.entries[0].title,stored.entries[0].note,stored.entries[0].gallery],['','',null]);
  assert.equal(stored.bundle.modelUsed,'Claude Opus 5.6');
  assert.deepEqual(stored.bundle.analyses[0].derivationStages,bundle.analyses[0].derivationStages);
  await reader.getByRole('button',{name:'Open the Library',exact:true}).click();
  await reader.getByRole('button',{name:'Open catalogue',exact:true}).waitFor();
  assert.equal(new URL(reader.url()).hash,'');
  await reader.goto(url.slice(0,-8));
  await reader.getByRole('alert').filter({hasText:'link'}).waitFor();
  await reader.getByRole('button',{name:'Open Babel'}).click();
  await reader.getByRole('button',{name:'Library, 1 saved'}).waitFor();
  assert.deepEqual(attempts,[]);
  assert.deepEqual(errors,[]);
});

test('an early backup leaves space for the same three trees on a short landscape page', {timeout:32_000}, async t=>{
  const {page,button,click}=await library(t,3,{width:568,height:320});
  await click('Open catalogue');
  await button('Back up trees').waitFor();
  await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
  assert.equal(await page.locator('.lib-contents .lib-title').count(),3);
  assert.ok(await button('Recently deleted').isVisible());
  const ends=await page.locator('.lib-foot button').evaluateAll(items=>items.map(item=>item.getBoundingClientRect().right));
  assert.ok(ends.every(x=>x<=568),'footer action is outside the screen');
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
  await click('Library, 2 saved');
  await click('Browse the catalogue');
  await button('Back up trees').click();
  const panel=page.getByRole('dialog',{name:'Backups'});
  assert.equal(await page.evaluate(()=>window.requests),0);
  await click('Request persistent storage');
  await panel.getByText('Persistent storage granted.').waitFor();
  assert.equal(await page.evaluate(()=>window.requests),1);
  async function save(name){
    const [download]=await Promise.all([page.waitForEvent('download'),click(name)]);
    assert.match(download.suggestedFilename(),/\.babel$/);
    return readFile(await download.path(),'utf8');
  }
  const text=await save('Save the whole Library');
  const all=JSON.parse(text).contents;
  assert.equal(all.works.length,2);
  assert.equal(all.details.find(b=>b.id==='book-0').note,'My working note');
  await button('Close catalogue').press('Enter');
  assert.ok(await button('Browse the catalogue').evaluate(el=>el===document.activeElement),
    'without WebGL the destination must be usable, not the inactive canvas');
  await page.keyboard.press('Enter');
  await page.getByRole('searchbox',{name:'Find a tree'}).waitFor();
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
  const press=async name=>fresh.getByRole('button',{name,exact:true}).first().click();
  await press('Library, 0 saved');
  await press('Open catalogue');
  await press('Backups');
  await fresh.getByLabel('Babel file',{exact:true}).setInputFiles({name:'Transfer.babel',mimeType:'application/json',buffer:Buffer.from(text)});
  const confirmation=fresh.getByRole('dialog',{name:'Import a Babel file'});
  await confirmation.getByText('Transfer.babel',{exact:true}).waitFor();
  await confirmation.getByRole('button',{name:'Import',exact:true}).click();
  await press('Read '+sentence);
  const note=fresh.getByRole('button',{name:'Edit note'});
  await note.waitFor();
  assert.equal(await note.innerText(),'My working note');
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
  await slider.waitFor();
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
    let left=c.width,right=0,top=c.height,bottom=0;
    for(let i=0;i<rgba.length;i+=4)if(rgba[i+1]>115){
      const x=i/4%c.width,y=Math.floor(i/4/c.width);
      lit++;left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y);
    }
    return [rgba[1],rgba[3],lit,Math.max((right-left)/c.width,(bottom-top)/c.height)];
  },'data:image/png;base64,'+image.toString('base64'));
  assert.ok(verify[0]<30&&verify[1]===255&&verify[2]>320,'dark background with real lettering');
  assert.ok(verify[3]>.8,'a figure should fill its image, not keep the room Replay leaves around its panel');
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

test('an export whose drawing fails says so once and draws on another try', {timeout:40_000},async t=>{
  const {page,click}=await library(t);
  await click('Open catalogue');
  await click('Read What did Mia see?');
  await page.getByRole('button',{name:'Export',exact:true}).waitFor();
  await page.locator('.lib-press').waitFor({state:'detached'});
  // The page already holds this book's layout. Break the next drawing where any cause would show.
  await page.evaluate(()=>{
    window.breaking=new MutationObserver(()=>{
      const press=document.querySelector('.lib-press-export');
      if(!press||press.querySelector('[role=alert]'))return;
      const failure=document.createElement('div');
      failure.setAttribute('role','alert');
      failure.innerHTML='<p>Could not lay out this tree.</p><button>Retry</button>';
      press.append(failure);
    });
    window.breaking.observe(document.body,{childList:true,subtree:true});
  });
  await click('Export');
  const panel=page.locator('.lib-export');
  await panel.getByRole('alert').waitFor();
  assert.equal(await panel.getByRole('alert').innerText(),'Could not lay out this tree. Try again');
  assert.equal(await panel.getByText('Drawing the tree…').count(),0);
  await page.evaluate(()=>window.breaking.disconnect());
  await panel.getByRole('button',{name:'Try again'}).click();
  await panel.locator('.lib-proof canvas').waitFor();
  assert.equal(await panel.getByRole('alert').count(),0);
  assert.ok(await panel.getByRole('button',{name:'Download PNG'}).isEnabled());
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
    // A preview drawn larger and squeezed to fit loses its fine lines.
    await page.waitForFunction(()=>{
      const canvas=document.querySelector('.lib-export .lib-proof canvas');
      return Math.abs(canvas.width-canvas.getBoundingClientRect().width*devicePixelRatio)<=1;
    });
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
    document.querySelector('.lib-export footer button.lib-primary:enabled'));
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
      if(time%1_300_000===0)starts.push(time/1_300_000);
      time+=image.duration;
      image.close();
    }
    decoder.close();
    return {starts,time,count};
  },gif.toString('base64'));
  assert.equal(info.time,18*1_300_000);
  assert.deepEqual(info.starts,Array.from({length:17},(_,i)=>i));
  assert.ok(info.count>17,'adjacent stages retain the painted camera glide');
  const {Input,MP4,BufferSource}=await import('mediabunny');
  const movie=new Input({formats:[MP4],source:new BufferSource(await save('MP4'))});
  try{
    const track=await movie.getPrimaryVideoTrack();
    assert.equal(await track.getDisplayWidth(),1920);
    assert.equal(await track.getDisplayHeight(),1080);
    assert.equal(await movie.computeDuration(),23.4);
    assert.equal((await track.computePacketStats()).packetCount,info.count);
  }finally{movie.dispose();}
  assert.equal(downloads.length,3);
  await page.evaluate(()=>{Object.defineProperty(window,'VideoEncoder',{value:undefined,configurable:true});});
  await click('Download MP4');
  await panel.getByText(/choose GIF or PNG frames/i).waitFor();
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
  await page.locator('.lib-impression svg').first().waitFor();
  const get=async name=>{
    const [file]=await Promise.all([page.waitForEvent('download'),click(name)]);
    return readFile(await file.path(),'utf8');
  };
  await click('Export');
  const panel=page.getByRole('dialog');
  await panel.locator('canvas').waitFor();
  assert.equal(await panel.getByRole('slider').count(),0);
  assert.equal(await panel.getByRole('radio').count(),2);
  await panel.getByRole('radio',{name:'SVG'}).check();
  await panel.getByRole('checkbox',{name:'Include credit'}).check();
  const staticImage=await get('Download SVG');
  assert.match(staticImage,/>John</);
  assert.match(staticImage,/Example model/);
  assert.doesNotMatch(staticImage,/Do not circulate|My field notes|Invalid analysis/);
  await panel.getByRole('combobox',{name:'Analysis'}).selectOption('1');
  await panel.getByRole('slider').waitFor();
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
  assert.doesNotMatch(share,/Do not circulate|My field notes|earlier/);
  assert.match(share,/Example model/,'a shared copy keeps its author');
});
