import type { Print, View } from './Press';
import { printFonts, printImage } from './printFonts.ts';

const NS='http://www.w3.org/2000/svg';
const WIDTH=1920,HEIGHT=1080;
function element<T extends keyof SVGElementTagNameMap>(tag:T,attributes:Record<string,string|number>){
  const node=document.createElementNS(NS,tag);
  for(const [key,value] of Object.entries(attributes))node.setAttribute(key,String(value));
  return node;
}
function background(){
  const gradient=element('linearGradient',{id:'babel-background',x1:0,y1:0,x2:0,y2:1});
  gradient.append(element('stop',{offset:0,'stop-color':'#04140e'}),element('stop',{offset:1,'stop-color':'#020806'}));
  const defs=element('defs',{});
  defs.append(gradient);
  const rect=element('rect',{width:WIDTH,height:HEIGHT,fill:'url(#babel-background)'});
  return [defs,rect];
}

type Pose={x:number;y:number;k:number};
export type Drawing={svg:SVGSVGElement;move?:{from:Pose;to:Pose}};
export function place(svg:SVGSVGElement,{x,y,k}:Pose){
  svg.querySelector(':scope > g')!.setAttribute('transform','translate('+x+' '+y+') scale('+k+')');
}

/**
 * On screen a relation's lines keep their thickness as the tree zooms. A
 * picture has one size, however large it is saved or shown, so give each line
 * its thickness in the picture's own units. Otherwise a 4K image halves it, and
 * the arrowheads, which grow with their line, swallow a small preview.
 */
function fixStrokes(group:SVGGElement,k:number){
  const thin=(value:string,scale:number)=>value.replace(/-?[\d.]+(?:px)?/g,length=>parseFloat(length)/scale+'px');
  const visit=(element:SVGElement,scale:number)=>{
    const own=element!==group&&element instanceof SVGGraphicsElement?element.transform.baseVal.consolidate()?.matrix:undefined;
    const size=own?scale*Math.sqrt(Math.abs(own.a*own.d-own.b*own.c)):scale;
    const {style}=element;
    if(style?.vectorEffect==='non-scaling-stroke'){
      style.vectorEffect='none';
      element.removeAttribute('vector-effect');
      for(const name of ['stroke-width','stroke-dasharray','stroke-dashoffset']){
        const value=style.getPropertyValue(name);
        if(value&&size)style.setProperty(name,thin(value,size));
      }
    }
    for(const child of element.children)if(child instanceof SVGElement)visit(child,size);
  };
  visit(group,k);
}

/** A figure is one tree filling its image. Otherwise each step keeps the
 * framing it shares with the rest of its Replay. */
export function drawing({image,view,opening}:Print,credit:string,invalid:boolean,figure=false):Drawing{
  const svg=image.cloneNode(true) as SVGSVGElement;
  const group=svg.querySelector<SVGGElement>(':scope > g');
  const band=credit||invalid?64:0;
  let move:Drawing['move'];
  if(group){
    // The natural view box includes the visible bounds of the plaques.
    // Allow a particularly wide tree more room without throwing away
    // the shared framing of a stage's smaller, earlier steps.
    const [x,y,w,h]=svg.getAttribute('viewBox')!.split(' ').map(Number);
    function fit(frame?:View):Pose {
      const left=Math.min(frame?.left??x,x),top=Math.min(frame?.top??y,y);
      const right=Math.max(frame?frame.left+frame.width:x+w,x+w);
      const bottom=Math.max(frame?frame.top+frame.height:y+h,y+h);
      // One word must not fill a whole figure.
      const k=Math.min((WIDTH-64)/(right-left),(HEIGHT-band-64)/(bottom-top),figure?1.6:Infinity);
      return {x:(WIDTH-k*(left+right))/2,y:(HEIGHT-band-k*(top+bottom))/2,k};
    }
    const to=fit(figure?undefined:view);
    if(!figure&&opening&&view)move={from:fit(opening),to};
    place(svg,to);
    fixStrokes(group,to.k);
  }else svg.replaceChildren();
  svg.setAttribute('width',String(WIDTH));
  svg.setAttribute('height',String(HEIGHT));
  svg.setAttribute('viewBox','0 0 '+WIDTH+' '+HEIGHT);
  svg.querySelectorAll('.vr-relation-hit-target').forEach(target=>target.remove());
  // At figure size Replay's fine brown strokes disappear into the dark
  // gradient. Lighten just the structural ink on this copy. Keep reveal
  // opacity and every overlaid relation exactly as the renderer drew them.
  const structure = 'path.branch, g[data-node-group-id] > line[stroke-dasharray="8,8"]';
  for (const stroke of svg.querySelectorAll<SVGElement>(structure)) {
    stroke.style.stroke = '#c29d65';
    stroke.setAttribute('stroke', stroke.style.stroke);
  }
  for(const node of [svg,...svg.querySelectorAll<SVGElement>('*')]){
    node.removeAttribute('class');
    for(const name of node.getAttributeNames())if(name.startsWith('data-'))node.removeAttribute(name);
    node.style.removeProperty('transition');
    node.style.removeProperty('animation');
  }
  svg.prepend(...background());
  if(band){
    const caption=element('text',{x:WIDTH/2,y:HEIGHT-35,'text-anchor':'middle'});
    const words=[invalid?'Invalid analysis':'',credit].filter(Boolean).join(' · ');
    caption.textContent=words;
    caption.style.font='600 26px Quicksand, sans-serif';
    caption.style.fill=invalid?'#f3ba73':'#afd6c3';
    if(words.length>100){caption.setAttribute('textLength','1740');caption.setAttribute('lengthAdjust','spacingAndGlyphs');}
    svg.append(caption);
  }
  return {svg,move};
}

export async function serialize(drawing:SVGSVGElement,standalone=false){
  const copy=drawing.cloneNode(true) as SVGSVGElement;
  await printFonts(copy,standalone);
  return new XMLSerializer().serializeToString(copy);
}

export function raster(width:number,frequent=false){
  const canvas=document.createElement('canvas');
  canvas.width=width;
  canvas.height=width*HEIGHT/WIDTH;
  const context=canvas.getContext('2d',{alpha:false,willReadFrequently:frequent});
  if(!context)throw new Error('This browser cannot draw the image. Try SVG.');
  return {canvas,context};
}
export async function paint(drawing:SVGSVGElement,context:CanvasRenderingContext2D){
  const {width,height}=context.canvas;
  const image=await printImage(drawing,width,height);
  context.drawImage(image,0,0,width,height);
}
export function png(canvas:HTMLCanvasElement){
  return new Promise<Blob>((resolve,reject)=>{
    canvas.toBlob(data=>data?resolve(data):reject(new Error('Could not save the image. Try SVG.')),'image/png');
  });
}
