import { flyleaf, print } from './gilding.ts';
import { insetLine, pageText } from './libraryText.ts';
import type { Volume } from './volume.ts';
import { fitLine, lineEnd } from '../printLine.ts';

type Pen=CanvasRenderingContext2D;

function font(pen:Pen,style:CSSStyleDeclaration) {
  pen.font=[style.fontStyle,style.fontWeight,style.fontSize,style.fontFamily].join(' ');
  pen.letterSpacing=style.letterSpacing==='normal'?'0px':style.letterSpacing;
  pen.fillStyle=style.color;
}

// One printed line can have several rectangles, one for each change
// of direction or font. Shape it in logical order as a single line.
function type(pen:Pen,node:Text,range:Range,style:CSSStyleDeclaration,box:DOMRect) {
  const text=node.data;
  if(!text.trim())return;
  font(pen,style);
  const metrics=pen.measureText('Mg');
  const baseline=(metrics.fontBoundingBoxAscent-metrics.fontBoundingBoxDescent)/2;
  const clamp=Number(style.webkitLineClamp)||Infinity;
  const tolerance=parseFloat(style.fontSize)*.54;
  const rtl=style.direction==='rtl';
  pen.direction=rtl?'rtl':'ltr';
  pen.textAlign='start';
  let start=0;
  for(let n=1;n<=clamp&&start<text.length;n++){
    range.setStart(node,start);
    const end=lineEnd(start,text.length,stop=>{
      range.setEnd(node,stop);
      const runs=range.getClientRects();
      if(runs.length<2)return true;
      const centre=(r:DOMRect)=>r.y+r.height/2;
      const y=centre(runs[0]);
      return Array.from(runs).every(run=>Math.abs(centre(run)-y)<tolerance);
    });
    if(end<=start)break;
    range.setEnd(node,end);
    const line=range.getBoundingClientRect();
    if(line.y+line.height/2>=box.bottom)break;
    const value=text.slice(start,end).replace(/\s+/g,' ').trim();
    const width=Math.min(line.width,box.width);
    if(value&&width){
      const clipped=n===clamp&&end<text.length;
      const ink=clipped?fitLine(pen,value,width,true):value;
      pen.fillText(ink,rtl?line.right:line.x,line.y+line.height/2+baseline,width);
    }
    start=end;
  }
}

function ordinary(pen:Pen,svg:SVGSVGElement,box:DOMRect,lines?:string[]) {
  const page=svg.viewBox.baseVal;
  const scale=Math.min(box.width/page.width,box.height/page.height);
  pen.save();
  pen.translate(box.x+(box.width-page.width*scale)/2,box.y+(box.height-page.height*scale)/2);
  pen.scale(scale,scale);
  const rows=svg.querySelectorAll('text');
  const style=getComputedStyle(rows[0]);
  font(pen,style);
  pen.fillStyle=style.fill;
  for(const [n,row] of rows.entries()){
    const line=lines?.[n]??row.textContent!;
    pen.save();
    if (line === insetLine) pen.textAlign = 'center';
    else pen.scale(page.width/pen.measureText(line).width,1);
    pen.fillText(line,line === insetLine ? page.width / 2 : 0,row.y.baseVal.getItem(0).value);
    pen.restore();
  }
  pen.restore();
}

function clip(pen:Pen,box:DOMRect) {
  pen.beginPath();
  pen.rect(box.x,box.y,box.width,box.height);
  pen.clip();
}

// Drawing one full-page mask per trajectory can stall the hand for
// several frames. The moving leaf is a single impression. Apply the
// shared cutout once, only where the whole layer uses the same space.
function shareCutout(copy:SVGSVGElement) {
  const paths=copy.querySelectorAll<SVGPathElement>('path[data-trajectory-geometry][mask]');
  if(paths.length<2)return;
  const layer=paths[0].parentElement?.parentElement;
  const ref=paths[0].getAttribute('mask')!;
  if(!layer?.matches('g:not([mask])')||!ref.startsWith('url(#')||!ref.endsWith(')'))return;
  const mask=copy.getElementById(ref.slice(5,-1));
  if(!mask?.matches('mask[maskUnits="userSpaceOnUse"]')||mask.getAttribute('maskContentUnits')==='objectBoundingBox')return;
  let count=0;
  for(const group of layer.children){
    if(group.matches('defs'))continue;
    if(!group.matches('g:not([mask]):not([transform])'))return;
    for(const stroke of group.children){
      if(!stroke.matches('path[data-trajectory-geometry]:not([transform])')||stroke.getAttribute('mask')!==ref)return;
      count++;
    }
  }
  if(count!==paths.length)return;
  for(const path of paths)path.removeAttribute('mask');
  layer.setAttribute('mask',ref);
}

// The live tree needs editable styles. The image decoded for WebGL can
// share one rule across every letter or stroke with identical paint.
function sharePaint(copy:SVGSVGElement){
  const rules=new Map<string,string>();
  for(const el of copy.querySelectorAll('[style]:not([class])')){
    const paint=el.getAttribute('style')!;
    if(!paint||/[{}]/.test(paint))continue;
    let name=rules.get(paint);
    if(!name){
      name='ink'+rules.size;
      rules.set(paint,name);
    }
    el.setAttribute('class',name);
    el.removeAttribute('style');
  }
  const style=document.createElementNS('http://www.w3.org/2000/svg','style');
  style.textContent=Array.from(rules,([paint,name])=>'.'+name+'{'+paint+'}').join('');
  copy.prepend(style);
}

// An SVG decoded as an image can't use the page's web fonts. Keep the
// paths and their masks together, but set the visible type with the
// document's own fonts. Capture the baselines now, before the paper moves.
function lettering(svg:SVGSVGElement,copy:SVGSVGElement) {
  const labels=copy.querySelectorAll('text');
  const runs:{text:string;style:CSSStyleDeclaration;matrix:DOMMatrix;start:DOMPoint;rtl:boolean}[]=[];
  for(const [i,label] of svg.querySelectorAll('text').entries()){
    if(label.closest('defs,mask,clipPath'))continue;
    const matrix=label.getScreenCTM();
    if(!matrix)continue;
    const parts=[label,...label.querySelectorAll('tspan')];
    for(const part of parts){
      const text=part.firstChild;
      if(!(text instanceof Text)||!text.data.trim()||!part.getNumberOfChars())continue;
      const start=part.getStartPositionOfChar(0);
      runs.push({text:text.data,style:part.style,matrix,start,rtl:part.getEndPositionOfChar(0).x<start.x});
    }
    labels[i].remove();
  }
  return (pen:Pen)=>{
    pen.textRendering='geometricPrecision';
    pen.textAlign='start';
    for(const {text,style,matrix:m,start:{x,y},rtl} of runs){
      pen.save();
      pen.transform(m.a,m.b,m.c,m.d,m.e,m.f);
      font(pen,style);
      pen.direction=rtl?'rtl':'ltr';
      if(style.stroke!=='none'){
        pen.lineJoin='round';
        pen.strokeStyle=style.stroke;
        pen.lineWidth=parseFloat(style.strokeWidth);
        pen.globalAlpha=+style.strokeOpacity;
        pen.strokeText(text,x,y);
      }
      if(style.fill!=='none'){
        pen.fillStyle=style.fill;
        pen.globalAlpha=+style.fillOpacity;
        pen.fillText(text,x,y);
      }
      pen.restore();
    }
  };
}

async function plate(pen:Pen,node:HTMLImageElement|SVGSVGElement,box:DOMRect,scale:number,visible:DOMRect) {
  let image:HTMLImageElement;
  let letters:ReturnType<typeof lettering>|undefined;
  if(node instanceof SVGSVGElement){
    const clone=node.cloneNode(true) as SVGSVGElement;
    const tree=node.closest('.lib-impression');
    if(tree){
      letters=lettering(node,clone);
      shareCutout(clone);
      sharePaint(clone);
    }
    clone.setAttribute('width',String(Math.ceil(box.width*scale)));
    clone.setAttribute('height',String(Math.ceil(box.height*scale)));
    clone.setAttribute('color',getComputedStyle(node).color);
    image=new Image();
    const source='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(new XMLSerializer().serializeToString(clone));
    // At the first reach there is time to show a frame between packing
    // the tree and decoding it. Closing an edited page needs its ink now.
    if(tree?.closest('.lib-folio[inert]'))await new Promise(requestAnimationFrame);
    image.src=source;
  }else image=node;
  await image.decode();
  const factor=Math.min(box.width/image.naturalWidth,box.height/image.naturalHeight);
  const w=image.naturalWidth*factor,h=image.naturalHeight*factor;
  // SVG plates finish decoding after the traversal has restored the
  // canvas. Carry the intersection of the original scroll windows.
  pen.save();
  clip(pen,visible);
  pen.drawImage(image,box.x+(box.width-w)/2,box.y+(box.height-h)/2,w,h);
  letters?.(pen);
  pen.restore();
}

// Make one impression before the boards move. The original controls stay
// in place for the reader. No layout reads or texture uploads per frame.
function capture(spread:HTMLElement) {
  const sheet=spread.getBoundingClientRect();
  const width=1664,scale=width/sheet.width;
  // Keep both axes divisible by two for the first four mip levels.
  // An unpaired row breaks thin branches into dots as the book recedes.
  const height=16*Math.round(sheet.height*scale/16);
  // Keep the same transparent paper as the live spread. Multiplying a
  // white-backed snapshot by the vellum also darkens the pale outlines
  // around the words, giving them a second, heavier stroke.
  const canvas=document.createElement('canvas');
  canvas.width=width;
  canvas.height=height;
  // The whole sheet is read back for the texture upload. On WebKit a
  // GPU-backed canvas otherwise stalls the reach waiting for its pixels.
  const pen=canvas.getContext('2d',{willReadFrequently:true})!;
  pen.scale(scale,pen.canvas.height/sheet.height);
  pen.translate(-sheet.left,-sheet.top);
  if(spread.closest('.is-single')&&!spread.querySelector(':scope>.verso.lib-folded')){
    // The reader is framed on one page. The facing page comes back
    // into view as the hands lower the volume, before it folds shut.
    const type=spread.querySelector<HTMLElement>('.lib-type');
    const page=Number(type?.dataset.leaf);
    if(type&&page>1){
      const svg=type.querySelector('svg')!;
      const box=svg.getBoundingClientRect();
      box.x=sheet.left+(sheet.width/2-box.width)/2;
      ordinary(pen,svg,box,pageText(type.dataset.address!,page-1).split('\n'));
    }else flyleaf(pen,sheet.left+sheet.width/4,sheet.top+sheet.height/2,sheet.width/2);
  }
  const range=new Range(),images:Promise<void>[]=[];
  function stamp(el:Element,visible:DOMRect) {
    if(el.matches('.lib-curl,.lib-pen,.lib-write,.sr-only,select'))return;
    // Saved books lay both pages out on one grid. Their leaf wrappers
    // group the ink but occupy no space of their own.
    if(el.matches('.lib-record>.lib-leaf')){
      for(const child of el.children)stamp(child,visible);
      return;
    }
    const rect=el.getBoundingClientRect();
    if(!rect.height||!rect.width||rect.top>=visible.bottom||rect.bottom<=visible.top||
      rect.left>=visible.right||rect.right<=visible.left)return;
    const style=getComputedStyle(el);
    if(style.visibility==='hidden')return;
    if(el instanceof HTMLImageElement||el instanceof SVGSVGElement){
      if(el instanceof SVGSVGElement&&el.closest('.lib-script'))ordinary(pen,el,rect);
      else images.push(plate(pen,el,rect,scale,visible));
      return;
    }
    pen.save();
    if(style.overflow!=='visible'){
      const x=Math.max(visible.x,rect.x),y=Math.max(visible.y,rect.y);
      visible=new DOMRect(x,y,Math.min(visible.right,rect.right)-x,Math.min(visible.bottom,rect.bottom)-y);
      clip(pen,visible);
    }
    if(el.matches('.lib-running i,.lib-leader,.lib-search')){
      pen.fillStyle=el.matches('.lib-search')?'#69451d':'#794c2980';
      pen.fillRect(rect.x,rect.bottom-1,rect.width,1);
    }
    if(el instanceof HTMLInputElement&&el.type==='search'){
      font(pen,el.value?style:getComputedStyle(el,'::placeholder'));
      pen.textBaseline='middle';
      pen.fillText(el.value||el.placeholder,rect.x,rect.y+rect.height/2,rect.width);
    }
    for(const node of el.childNodes){
      if(node instanceof Text)type(pen,node,range,style,rect);
      else if(node instanceof Element)stamp(node,visible);
    }
    pen.restore();
  }
  stamp(spread,sheet);
  return Promise.all(images).then(()=>pen);
}

export function imprint(canvas:HTMLCanvasElement) {
  // Save only the opening impression of a finished tree, for one
  // return trip. The live record owns it. Editing, refitting the type
  // or changing leaves discards it, even within the same event.
  const pages=new WeakMap<Element,{size:string;image:Promise<Pen>;watch:MutationObserver}>();
  function impression(spread:HTMLElement) {
    const record=spread.querySelector('.lib-record');
    if(!record?.querySelector('.lib-impression svg')||record.querySelector('form'))return capture(spread);
    const box=spread.getBoundingClientRect();
    const size=[box.width,box.height,innerWidth,innerHeight,spread.closest('.is-single')!==null].join('/');
    const previous=pages.get(record);
    if(previous){
      pages.delete(record);
      const changed=previous.watch.takeRecords().length>0;
      previous.watch.disconnect();
      if(!changed&&previous.size===size)return previous.image;
    }
    const image=capture(spread);
    const discard=()=>{
      watch.disconnect();
      if(pages.get(record)?.watch===watch)pages.delete(record);
    };
    const watch=new MutationObserver(discard);
    void image.catch(discard);
    watch.observe(record,{attributes:true,childList:true,characterData:true,subtree:true});
    pages.set(record,{size,image,watch});
    return image;
  }
  let current:{book:Volume}|undefined;
  // A transform inherited as a custom property makes WebKit recalculate
  // every letter and path in the tree on each frame of the opening.
  function project(transform='',opacity=0,tabs=false){
    const folio=canvas.parentElement?.querySelector<HTMLElement>('.lib-folio');
    if(!folio)return;
    const spread=folio.querySelector<HTMLElement>('.lib-spread');
    const ribbons=folio.querySelector<HTMLElement>('.lib-ribbons');
    folio.style.transform=transform;
    if(spread)spread.style.opacity=transform?String(opacity):'';
    if(ribbons)ribbons.style.opacity=transform&&tabs?'1':'';
  }
  function release(){
    project();
    if(!current)return;
    const {spread,inkWeight}=current.book.paint.uniforms;
    spread.value?.dispose();
    spread.value=null;
    inkWeight.value=0;
    current=undefined;
  }
  async function take(book:Volume,early=false){
    if(current)return;
    const folio=canvas.parentElement?.querySelector<HTMLElement>('.lib-folio');
    const spread=folio?.querySelector<HTMLElement>('.lib-spread');
    if(!folio||!spread||spread.querySelector('.lib-tree [role=status]'))return;
    const sheet=current={book};
    try{
      // Measure in reading coordinates even if the eye is still moving.
      const transform=folio.style.transform;
      const facing = spread.querySelector<HTMLTemplateElement>('template[data-facing-page]');
      const register = facing?.content.firstElementChild?.cloneNode(true) as HTMLElement | undefined;
      let result:Promise<Pen>;
      try{
        folio.style.transform='none';
        folio.dataset.printing='';
        if (register) facing?.before(register);
        result=impression(spread);
      }finally{
        register?.remove();
        folio.style.transform=transform;
        delete folio.dataset.printing;
      }
      const pen=await result;
      // A decoded SVG can still be painting into the canvas. Give it
      // one full display interval before WebGL asks for the pixels.
      // On a close, an edit or a late load the page is needed now.
      if(early&&current===sheet){
        await new Promise(requestAnimationFrame);
        await new Promise(requestAnimationFrame);
      }
      if(current===sheet){
        const texture=print(pen);
        texture.premultiplyAlpha=true;
        book.paint.uniforms.spread.value=texture;
      }
    }catch{
      // A late or unavailable plate must never hold the book shut.
    }
  }
  return {take,release,project};
}
