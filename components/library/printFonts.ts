// The canvas and the detached plate can't inherit the binding's book face.
export const bookFace='"Crimson Pro","EB Garamond","Tiro Devanagari Hindi",Georgia,serif';

// A downloaded SVG must not depend on a stylesheet or phone home for a
// font. Read only the matching faces already supplied by this Babel build.
const families=new Map([
  ['Quicksand',()=>import('@fontsource/quicksand/LICENSE?raw')],
  ['Crimson Pro',()=>import('@fontsource/crimson-pro/LICENSE?raw')],
  ['EB Garamond',()=>import('@fontsource/eb-garamond/LICENSE?raw')],
  ['Tiro Devanagari Hindi',()=>import('@fontsource/tiro-devanagari-hindi/LICENSE?raw')],
  ['JetBrains Mono',()=>import('@fontsource/jetbrains-mono/LICENSE?raw')],
]);
const cache=new Map<string,Promise<string>>();
function embedded(href:string,base:string){
  if(href.startsWith('data:'))return Promise.resolve(href);
  const url=new URL(href,base);
  if(url.origin!==location.origin)throw new Error('Could not include the typeface.');
  let request=cache.get(url.href);
  if(!request){
    request=fetch(url).then(async response=>{
      if(!response.ok)throw new Error('Could not load the typeface.');
      const bytes=new Uint8Array(await response.arrayBuffer());
      let binary='';
      for(const byte of bytes)binary+=String.fromCharCode(byte);
      return 'data:font/woff2;base64,'+btoa(binary);
    }).catch(error=>{cache.delete(url.href);throw error;});
    cache.set(url.href,request);
  }
  return request;
}

const family=(name:string)=>name.replace(/["']/g,'').trim();
function includes(range:string,letters:Set<number>){
  if(!range)return true;
  return range.split(',').some(part=>{
    const [from,to=from]=part.trim().slice(2).split('-').map(hex=>parseInt(hex,16));
    for(const point of letters)if(point>=from&&point<=to)return true;
    return false;
  });
}

export async function printFonts(image:SVGSVGElement,notices:boolean){
  const used=new Map<string,Set<number>>();
  for(const text of image.querySelectorAll<SVGElement>('text,tspan')){
    for(const name of text.style.fontFamily.split(',').map(family)){
      if(!families.has(name))continue;
      const letters=used.get(name)??new Set<number>();
      for(const char of text.textContent??'')letters.add(char.codePointAt(0)!);
      used.set(name,letters);
    }
  }
  const rules:Promise<string>[]=[];
  const included=new Set<string>();
  for(const sheet of document.styleSheets){
    if(sheet.href&&new URL(sheet.href).origin!==location.origin)continue;
    for(const rule of sheet.cssRules){
      if(rule.type!==CSSRule.FONT_FACE_RULE)continue;
      const face=(rule as CSSFontFaceRule).style;
      const name=family(face.fontFamily);
      const letters=used.get(name);
      const range=face.getPropertyValue('unicode-range');
      if(!letters||!includes(range,letters))continue;
      const href=face.getPropertyValue('src').match(/url\(["']?([^'")]+)["']?\)/)?.[1];
      if(!href)continue;
      included.add(name);
      const adjust=face.getPropertyValue('size-adjust');
      rules.push(embedded(href,sheet.href??document.baseURI).then(data=>
        '@font-face{font-family:"'+name+'";font-weight:'+face.fontWeight+';font-style:'+face.fontStyle+
        (adjust?';size-adjust:'+adjust:'')+
        ';src:url("'+data+'") format("woff2");'+(range?'unicode-range:'+range+';':'')+'}'));
    }
  }
  if(used.size&&!rules.length)throw new Error('Babel’s fonts are still loading. Please try again.');
  const style=document.createElementNS('http://www.w3.org/2000/svg','style');
  style.textContent=(await Promise.all(rules)).join('\n');
  image.prepend(style);
  if(notices&&included.size){
    const rights=document.createElementNS('http://www.w3.org/2000/svg','metadata');
    const licenses=await Promise.all([...included].map(name=>families.get(name)!()));
    rights.textContent=licenses.map(license=>license.default).join('\n');
    image.prepend(rights);
  }
}

// Chromium can resolve decode() while the SVG is still loading an
// embedded face. Drawing then permanently drops its labels from a PNG
// or a frame of the movie. The image's load event includes those faces.
export async function printImage(drawing:SVGSVGElement,width:number,height:number){
  const svg=drawing.cloneNode(true) as SVGSVGElement;
  svg.setAttribute('width',String(width));
  svg.setAttribute('height',String(height));
  await printFonts(svg,false);
  const image=new Image();
  return new Promise<HTMLImageElement>((resolve,reject)=>{
    image.onload=()=>resolve(image);
    image.onerror=()=>reject(new Error('Could not draw the tree.'));
    image.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(new XMLSerializer().serializeToString(svg));
  });
}
