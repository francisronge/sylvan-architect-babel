import type { Annotation, Point, TreeNote } from '../../services/annotations.ts';
import type { PlaybackStep } from '../../replay/types.ts';
import { TERMINAL_LABEL } from '../../replay/rendererMetrics.ts';

export const clamp = (n:number, min:number, max:number) => Math.max(min, Math.min(n, max));
const svgNS = 'http://www.w3.org/2000/svg';

// Give notes a little emphasis over the words at every zoom level.
const NOTE_FONT_SIZE = TERMINAL_LABEL.fontSize * 1.08;
export const NOTE_WRAP_WIDTH = NOTE_FONT_SIZE * 11.7;
export function noteFontSize(note:TreeNote) {
  // Older copies saved a zoom-dependent size. Preserve smaller lettering.
  return Math.min(note.size ?? NOTE_FONT_SIZE, NOTE_FONT_SIZE);
}

export function treePoint(root: SVGGElement, x: number, y: number) {
  const local = new DOMPoint(x,y).matrixTransform(root.getScreenCTM()!.inverse());
  return {x:local.x,y:local.y};
}
export function camera(root: SVGGElement, p: Point) {
  return new DOMPoint(p.x,p.y).matrixTransform(root.getScreenCTM()!);
}
export function world(svg: SVGSVGElement) {
  return svg.querySelector<SVGGElement>(':scope > g');
}
export function atFrame(note: TreeNote, step: PlaybackStep) {
  const stage = step.replayFrameIndex ?? 0;
  const frame = step.replayStageStepIndex ?? 0;
  return note.single ? stage === note.stage && frame === note.step :
    stage > note.stage || stage === note.stage && frame >= note.step;
}
export type Box = { x:number; y:number; width:number; height:number };
function inkBox(root:SVGGElement, target:Element): Box {
  const b = target.getBoundingClientRect();
  const start = treePoint(root,b.left,b.top), end = treePoint(root,b.right,b.bottom);
  return {...start,width:end.x-start.x,height:end.y-start.y};
}

export function tipPosition(root:SVGGElement, note:TreeNote) {
  const tip = note.tip;
  if (!tip?.node) return tip;
  const element = root.querySelector('[data-node-group-id="'+CSS.escape(tip.node)+'"] text');
  if (!element) return tip;
  const b = inkBox(root,element);
  const x = b.x+b.width/2, y = b.y+b.height/2;
  const dx = note.x-x, dy = note.y-y;
  const factor = 1/Math.max(1,Math.abs(dx)/(b.width/2+17),Math.abs(dy)/(b.height/2+17));
  return {x:x+dx*factor,y:y+dy*factor};
}

export function layoutNote(note:TreeNote) {
  const font = noteFontSize(note);
  const ctx = document.createElement('canvas').getContext('2d')!;
  ctx.font = '600 '+font+'px "Crimson Pro", serif';
  const lines: string[] = [];
  const inset = font*.675;
  const limit = note.fitText ? Math.min(note.width, NOTE_WRAP_WIDTH) : note.width;
  const max = Math.max(font, limit - inset*2);
  for (const paragraph of note.text.split('\n')) {
    let line = '';
    for (const word of paragraph.split(/(\s+)/u)) {
      if (line && ctx.measureText(line + word).width > max) {
        lines.push(line.trimEnd());
        line = '';
      }
      if (!word.trim() && !line) continue;
      for (const char of word) {
        if (line && ctx.measureText(line + char).width > max) { lines.push(line); line=''; }
        line += char;
      }
    }
    lines.push(line);
  }
  const line=1.98*font,height=line+(lines.length-1)*1.18*font;
  const width=note.fitText ? Math.min(limit,
    lines.reduce((w,line)=>Math.max(w,ctx.measureText(line).width+inset*2),3*font)) : note.width;
  const box={x:note.x-width/2,y:note.y-height/2,width,height};
  return {font,lines,inset,line,box,limit};
}

// The pointer starts partway from the middle of the edge to its target.
function pointerBase(along:number, length:number, inset:number) {
  return clamp(along*.6+length*.2,inset,length-inset);
}

// Build one closed outline. The pointer grows from whichever edge faces
// the target and folds back into the border when dragged inside the note.
export function noteOutline(box:Box, font:number, tip?:Point) {
  const {x,y,width:w,height:h}=box;
  const reach=tip ? [y-tip.y,tip.x-x-w,tip.y-y-h,x-tip.x] : [-1,-1,-1,-1];
  const max=Math.max(...reach);
  const side=reach.findIndex(d=>d===max);
  const r=Math.min(w/5,h/5,font*.32);
  const corners=[[x,y],[x+w,y],[x+w,y+h],[x,y+h]];
  let path='M'+(x+r)+' '+y;
  for (const [i,[ox,oy]] of corners.entries()) {
    const [a,b]=[[1,0],[0,1],[-1,0],[0,-1]][i];
    const length=i%2?h:w;
    const point=(u:number,v=0)=>(ox+a*u+b*v)+' '+(oy+b*u-a*v);
    if (i===side && tip && max>1) {
      const along=(tip.x-ox)*a+(tip.y-oy)*b;
      const half=Math.min(.59*font,length/2-r,.23*font+.14*max);
      const base=pointerBase(along,length,r+half);
      const bend=(along-base)*.28;
      const roll=Math.min(max*.25,font*.5);
      const q=Math.min(.055*font,.1*max);
      path+=' L'+point(base-half)+' C'+point(base-half*.42)+' '+point(base+bend-half*.65,roll)+' '+point(along-q,max-q)
        +' Q'+point(along,max+q)+' '+point(along+q,max-q)
        +' C'+point(base+bend+half*.65,roll)+' '+point(base+half*.42)+' '+point(base+half);
    }
    path+=' L'+point(length-r)+' Q'+point(length)+' '+point(length,-r);
  }
  return path+' Z';
}

export function noteBox(note:TreeNote) {
  return layoutNote(note).box;
}

// Project onto the two box axes and the normal to the pointer segment.
// Checking only the closest point to the label centre misses its ends.
function crossesLabel(from:Point, dx:number, dy:number, box:Box, padding:number) {
  const x=from.x+dx/2-(box.x+box.width/2),y=from.y+dy/2-(box.y+box.height/2);
  const w=box.width/2+padding,h=box.height/2+padding;
  return Math.abs(x)<=w+Math.abs(dx)/2 && Math.abs(y)<=h+Math.abs(dy)/2
    && Math.abs(x*dy-y*dx)<=w*Math.abs(dy)+h*Math.abs(dx);
}

// Choose a clear spot near the tip once, at insertion. After that the
// reader owns the position, even while the target moves through Replay.
export function positionNote(root:SVGGElement, note:TreeNote, area:Box): TreeNote {
  const {box:{width:w,height:h},font,limit}=layoutNote(note);
  const reserve=limit<=area.width?limit:Math.min(w,area.width);
  const boxes = Array.from(root.querySelectorAll('.node-group text,.babel-feature-plaque-shell,.babel-theta-grid-shell,'+
    '.babel-pf-plate-shell,.babel-pf-morphology-shell,.babel-pf-correspondence-shell,[data-note-text]'))
    .filter(el=>!el.closest('[opacity="0"],defs')).map(el=>inkBox(root,el));
  const pad = font*.65, margin=pad*.35;
  // A relation can own the path itself or a group containing several paths.
  const inverse=root.getScreenCTM()!.inverse();
  const paths=Array.from(root.querySelectorAll<SVGPathElement>('path.branch,path.babel-trajectory-path,path[data-vr-stage-index],[data-vr-stage-index] path'))
    .filter(p=>!p.closest('defs,[opacity="0"],.vr-relation-hit-target')).map(p=>{
      const length=p.getTotalLength(),matrix=p.getScreenCTM();
      if(!matrix||!length)return [];
      const local=inverse.multiply(matrix);
      const samples=clamp(Math.ceil(length/font),6,64);
      return Array.from({length:samples},(_,i)=>p.getPointAtLength(length*(i+.5)/samples).matrixTransform(local));
    });
  let best=Infinity, result=note;
  function consider(cx:number,cy:number) {
    // Leave room at the screen edge for edits up to the wrapping width.
    // Only the visible box needs to clear the surrounding syntax.
    const x=clamp(cx,area.x+reserve/2,area.x+area.width-reserve/2),y=clamp(cy,area.y+h/2,area.y+area.height-h/2);
    const left=x-w/2,top=y-h/2;
    let score=Math.abs(Math.hypot(Math.max(0,left-note.x,note.x-left-w),Math.max(0,top-note.y,note.y-top-h))-pad*3.5);
    // Prefer top and bottom pointers so the side grips stay clear.
    if (note.x<left || note.x>left+w) score+=pad;
    // The pointer leaves the near edge of a wide note. A line to its
    // centre can miss a label that sits directly under the actual pointer.
    const dx=left+pointerBase(note.x-left,w,pad)-note.x;
    const dy=top+pointerBase(note.y-top,h,pad)-note.y;
    for(const box of boxes) {
      const a=Math.min(left+w,box.x+box.width+pad)-Math.max(left,box.x-pad);
      const b=Math.min(top+h,box.y+box.height+pad)-Math.max(top,box.y-pad);
      // Hiding a label costs more than crossing any line.
      if (a>0 && b>0) score+=a*b+pad*40;
      // Keep the pointer clear of labels between the body and its target.
      if (note.x>=box.x && note.x<=box.x+box.width && note.y>=box.y && note.y<=box.y+box.height) continue;
      if(crossesLabel(note,dx,dy,box,pad*.6))score+=pad*10;
    }
    if (note.x>=left-pad && note.x<=left+w+pad && note.y>=top-pad && note.y<=top+h+pad) score+=1e6;
    // Prefer a slightly longer pointer over hiding even a short piece of ink.
    for(const path of paths) {
      if(path.some(p=>p.x>left-margin && p.x<left+w+margin && p.y>top-margin && p.y<top+h+margin))score+=pad*16;
    }
    if (score<best) { best=score; result={...note,x,y}; }
  }
  // Reach past a neighbouring plaque only if no close position is clear.
  for(const gap of [3.5,7,11,16]) {
    for(let i=0;i<18;i++)for(const f of [-1,1]) {
      const d=Math.ceil(i/2)*(i%2?1:-1)*pad;
      consider(note.x+f*(w/2+pad*gap),note.y+d);
      consider(note.x+d,note.y+f*(h/2+pad*gap));
    }
    if(best<pad*6)break;
  }
  return result;
}

export function paintTreeNotes(svg:SVGSVGElement, annotation:Annotation, step:PlaybackStep|null) {
  if (!step || annotation.hideNotes || !annotation.notes.length) return;
  const notes=annotation.notes.filter(n=>!n.hidden && atFrame(n,step));
  if (!notes.length) return;
  const layer=document.createElementNS(svgNS,'g');
  layer.setAttribute('data-tree-notes','');
  function paint() {
    const root=world(svg);
    if (!root || !svg.hasAttribute('data-babel-rendered-step')) return;
    layer.replaceChildren();
    for (const note of notes) {
      const group=document.createElementNS(svgNS,'g');
      group.setAttribute('data-tree-note',note.id);
      group.setAttribute('role','img');
      group.setAttribute('aria-label',note.text);
      const outline=document.createElementNS(svgNS,'path');
      const {font,lines,inset,box}=layoutNote(note);
      outline.setAttribute('data-note-outline','');
      outline.setAttribute('d',noteOutline(box,font,tipPosition(root,note)));
      outline.setAttribute('stroke','#55b18a');
      outline.setAttribute('fill','#09241c');
      outline.setAttribute('stroke-width',String(font*.067));
      outline.setAttribute('stroke-linejoin','round');
      group.append(outline);
      // The book can magnify every line together without treating the
      // space between a long pointer and the text as part of the note.
      const body=document.createElementNS(svgNS,'g');
      body.setAttribute('data-note-body','');
      lines.forEach((line,i)=>{
        const text=document.createElementNS(svgNS,'text');
        text.setAttribute('data-note-text','');
        text.setAttribute('x',String(box.x+inset));
        text.setAttribute('y',String(box.y+font*(1.28+1.18*i)));
        text.setAttribute('fill','#ecfdf5');
        text.style.font='600 '+font+'px "Crimson Pro",serif';
        text.textContent=line;
        body.append(text);
      });
      group.append(body);
      layer.append(group);
    }
    root.append(layer);
  }
  // Deferred relation ink and masks finish after the React commit.
  const observer=new MutationObserver(paint);
  observer.observe(svg,{attributeFilter:['data-babel-rendered-step']});
  paint();
  return ()=>{observer.disconnect();layer.remove();};
}
