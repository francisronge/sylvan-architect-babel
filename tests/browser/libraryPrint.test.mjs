import assert from 'node:assert/strict';
import test from 'node:test';
import { library, sentence, paperClock, bookWithThetaGrid } from '../helpers/libraryBrowser.mjs';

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

test('an exported line keeps its share of the picture at every size', {timeout:45_000},async t=>{
  const {page}=await library(t);
  const share=await page.evaluate(async()=>{
    const {drawing,paint,raster}=await import('/components/library/printDrawing.ts');
    const image=new DOMParser().parseFromString('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 200"><g><g transform="scale(2)">'+
      '<path d="M20 50H180" style="stroke:#ff00ff;stroke-width:6px;stroke-dasharray:12px,4px;vector-effect:non-scaling-stroke"/></g></g></svg>','image/svg+xml').documentElement;
    const {svg}=drawing({image},'',false);
    const at=async width=>{
      const {canvas,context}=raster(width);
      await paint(svg,context);
      const {data}=context.getImageData(0,0,canvas.width,canvas.height);
      let ink=0;
      for(let i=0;i<data.length;i+=4)ink+=Math.max(0,data[i]-data[i+1])/255;
      return ink/(canvas.width*canvas.height);
    };
    return [await at(480),await at(1920),await at(3840)];
  });
  const [preview,video,full]=share;
  assert.ok(video>.001&&Math.abs(preview/video-1)<.1&&Math.abs(full/video-1)<.1,JSON.stringify(share));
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
