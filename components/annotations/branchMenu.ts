import { clamp } from './noteInk';

type Label = {x:number;y:number;width:number;height:number};
type Fan = {x:number;y:number;left:boolean;start:number;rise:number;lead:number;bend:number;tail:number};

// Work in viewport coordinates up to the last translation. The menu can
// fit in a clear spot and still draw its leaders straight through a word.
export function placeBranches(svg:SVGSVGElement,label:Label,outer:DOMRect,ink:DOMRect[],controls:DOMRect[]) {
  const menu=svg.parentElement!;
  const {width:w,height:h,top:menuTop}=menu.getBoundingClientRect();
  const rows=Array.from(menu.querySelectorAll('button,p'),b=>{
    const {top,width,height}=b.getBoundingClientRect();
    return {top:top-menuTop,width,height};
  });
  const ends=rows.map(row=>row.top+row.height/2);
  const {x:cx,y:cy,width,height}=label;
  const half=width/2,tall=height/2;
  const compact=outer.width<620;
  const clearance=compact?1:2;
  // A phone tree is small, so its menu keeps close in the same proportion.
  const reach=compact?26:52;
  let best=Infinity;
  let fan:Fan|undefined;
  function consider(left:boolean,gap:number,top:number,bias:number) {
    const sign=left?-1:1;
    const preferred=cx+sign*(half+gap)-(left?w:0);
    const x=clamp(preferred,outer.left+12,outer.right-w-12);
    const y=clamp(top,outer.top+12,outer.bottom-h-12);
    const origin=left?x+w:x;
    let score=bias+Math.abs(preferred-x)*.55+Math.abs(top-y)*.15;
    if(score>=best)return;
    const hits=(b:DOMRect)=>b.right+5>x && b.left-5<x+w && b.bottom+5>y && b.top-5<y+h;
    // Beside a short row the menu's box is empty, and the tree can show there.
    const covers=(b:DOMRect)=>hits(b) && rows.some(row=>{
      const from=left?x+w-row.width:x;
      return b.right>from && b.left<from+row.width && b.bottom>y+row.top && b.top<y+row.top+row.height;
    });
    if(cx+half+4>x && cx-half-4<x+w && cy+tall+4>y && cy-tall-4<y+h)score+=5000;
    if(controls.some(hits))score+=1000;
    for(const b of ink)if(covers(b))score+=180;
    // At small scales the only clear path past another word can leave
    // from one of the rounded corners of the label's outline.
    for(const route of ['side','end','wide','narrow','near','far']){
      const vertical=route!=='side'&&route!=='wide';
      if(vertical && (cy+tall>y && cy-tall<y+h))continue;
      const corner=route==='near'?1:route==='far'?-1:0;
      const dy=corner?tall*Math.SQRT1_2:tall;
      const dx=vertical?corner*(half-tall+dy):half;
      const start=(cx-origin)*sign+dx;
      const rise=cy-y+(vertical?Math.sign(y+h/2-cy)*dy:0);
      // A label on the words' side of the dots would bend every branch back.
      if(start>-12)continue;
      const lead=route==='narrow'?start+8:route==='wide'?0:vertical?start:start*.54;
      const bend=vertical?rise+Math.sign(h/2-rise)*Math.min(56,Math.abs(h/2-rise)*.45):rise;
      const tail=Math.min(-15,start*.67);
      let cost=score+(route==='side'?0:route==='end'?2:8);
      if(cost>=best)continue;
      // Long curves can step right over a small, zoomed-out letter.
      const span=Math.max(Math.abs(start),Math.abs(rise),Math.abs(h-rise));
      const samples=clamp(Math.ceil(span/2),32,192);
      // All three cubics have the same x at any given t. Sample only
      // obstacles inside their joint bounds, before touching the DOM.
      const x1=origin+sign*Math.min(start,lead,tail,-2);
      const x2=origin+sign*Math.max(start,lead,tail,-2);
      for(const b of ink) {
        if(b.left>Math.max(x1,x2)+2 || b.right<Math.min(x1,x2)-2 ||
          b.top>Math.max(cy,y+h)+2 || b.bottom<Math.min(cy,y)-2)continue;
        for(let i=1;i<samples;i++){
          const t=i/samples,s=1-t;
          const u=origin+sign*(s*s*s*start+3*s*s*t*lead+3*s*t*t*tail-2*t*t*t);
          if(u<b.left-clearance||u>b.right+clearance)continue;
          const v=y+s*s*s*rise+3*s*s*t*bend;
          if(ends.some(end=>Math.abs(v+t*t*(3-2*t)*end-b.top-b.height/2)<b.height/2+clearance)){
            cost+=90;break;
          }
        }
        if(cost>=best)break;
      }
      if(cost<best){best=cost;fan={x,y,left,start,rise,lead,bend,tail};}
    }
  }
  if(compact && ink.length){
    const above=Math.min(...ink.map(b=>b.top))-h-10,below=Math.max(...ink.map(b=>b.bottom))+5;
    for(const top of [above,below]){
      if(top<outer.top+12 || top+h>outer.bottom-12)continue;
      // The margin beyond the tree is for a label with no clear space beside it.
      for(const gap of [26,16,52,72,92,112])for(const left of [false,true]){
        consider(left,gap,top,40+Math.abs(top+h/2-cy)*.10+Math.abs(gap-reach)*.14);
      }
    }
  }
  for(const gap of compact?[26,18,36,52,78,110,150]:[52,36,24,78,110,150,192,244]){
    const distance=Math.abs(gap-reach)*.18;
    if(distance>=best)break;
    for(let i=-12;i<=12;i++){
      const offset=i*h/8;
      const bias=distance+Math.abs(offset)*.12;
      const top=cy-2*h/3+offset;
      consider(false,gap,top,bias);
      consider(true,gap,top,bias+1);
    }
  }
  if(!fan)return;
  const {x,y,left,start,rise,lead,bend,tail}=fan;
  menu.classList.toggle('ann-left',left);
  const dots=svg.querySelectorAll('circle');
  const curves=ends.map((end,i)=>{
    dots[i].setAttribute('cx','-2');
    dots[i].setAttribute('cy',String(end));
    return `M${start} ${rise}C${lead} ${bend} ${tail} ${end} -2 ${end}`;
  });
  svg.querySelector('path')!.setAttribute('d',curves.join(' '));
  return {x:x-outer.left,y:y-outer.top};
}

/** The toolbar's own choices hang from their button, like a branch from its bough. */
export function hangBranches(svg:SVGSVGElement,button:DOMRect,outer:DOMRect) {
  const menu=svg.parentElement!;
  const {width,height,top}=menu.getBoundingClientRect();
  const trunk=button.left+button.width/2;
  const below=button.bottom+height+14<=outer.bottom;
  const y=below?button.bottom+9:button.top-height-9;
  const x=Math.max(outer.left+12,trunk-width-13);
  menu.classList.add('ann-left');
  const start=x+width-trunk,rise=(below?button.bottom:button.top)-y;
  const dots=svg.querySelectorAll('circle');
  const curves=Array.from(menu.querySelectorAll('button'),(row,i)=>{
    const box=row.getBoundingClientRect(),end=box.top-top+box.height/2;
    dots[i].setAttribute('cx','-2');
    dots[i].setAttribute('cy',String(end));
    const turn=end-Math.sign(end-rise)*Math.min(12,Math.abs(end-rise));
    return `M${start} ${rise}L${start} ${turn}Q${start} ${end} -2 ${end}`;
  });
  svg.querySelector('path')!.setAttribute('d',curves.join(' '));
  return {x:x-outer.left,y:y-outer.top};
}
