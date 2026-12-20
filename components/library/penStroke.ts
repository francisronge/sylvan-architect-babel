export type Nib = { x:number; y:number; angle:number; length:number };
export type WritingLine = {
  x:number; y:number; left:number; top:number; size:number;
  rtl:boolean; room:number; rise:number; below?:number; after:number; untilButton?:number;
};

export const minPenLength=40;

export function penLength(width:number,height:number){
  return Math.min(217,width*.36,Math.max(124,height*.249));
}

// Aim into the unwritten half of the leaf. Turn towards the margin as
// the line fills and foreshorten only when both edges are close. A small
// correction on the same line must not flip the pen over the words.
export function placePen(line:WritingLine,reach:number):Nib {
  const {x,y,rtl,below,room,rise}=line;
  const margin=reach*.095;
  const down=below!==undefined&&below>=Math.max(minPenLength+margin,reach*.36);
  const lastLines=below!==undefined&&!down;
  const span=down ? .90 : lastLines ? .997 : .95;
  const dx=Math.max(0,Math.min(room-(lastLines ? .55*margin : margin),reach*span));
  const limit=lastLines ? Math.min(rise,1.18*reach-dx) : down ? below : rise;
  const lift=Math.min(Math.sqrt(reach*reach-dx*dx),Math.max(0,limit-margin));
  // On the last rules the previous sentence may reach the very edge.
  // Stay on this rule until the head of the pen can turn in the margin.
  const turn=Math.max(0,1-dx/(reach*.6));
  const height=lastLines&&y>line.size*1.5 ? Math.min(lift,line.size*.43+lift*turn*turn) : lift;
  // When correcting a word, keep the barrel between lines, stopping
  // short of the search controls. Ease out as we approach the last
  // letter or run out of space to lay the pen along the rule.
  const lane=Math.min(dx,line.untilButton??dx,below===undefined ? line.size*6 : dx);
  const editing=Math.min(1,line.after/4,Math.max(0,(lane-minPenLength)/(.2*reach)));
  const along=dx+(lane-dx)*editing;
  const dy=(down ? -height : height)*(1-editing)-line.size*.36*editing;
  const angle=Math.atan2(along,dy);
  const baseline=y+line.size*(line.untilButton===undefined ? .12 : .2)*editing;
  return {x,y:baseline,angle:rtl ? -angle : angle,length:Math.hypot(along,dy)};
}

// Lay the pen across an unused rule. When the note fills the page, the
// outer gutter is the only place clear of text and both buttons.
export function restPen(width:number,height:number,written:number,reach:number,rtl:boolean):Nib {
  const length=Math.min(reach,width*.84);
  if(height-written>=length*.3){
    return {x:rtl ? length*1.04 : width-length*1.04, y:height-length*.2,angle:rtl ? -1.68 : 1.68,length};
  }
  const upright=Math.min(reach,height*.93);
  return {x:rtl ? -upright*.065 : width+upright*.065, y:height-upright*.025,
    angle:rtl ? -.006 : .006,length:upright};
}

export const pose=({x,y,angle}:Nib,scale=1)=>`translate3d(${x}px,${y}px,0) rotate(${angle}rad) scale(${scale})`;

// Project the raised handle back onto the paper under one fixed light.
// The nib stays in contact except when carried across a gap.
export function shadow(angle:number,air=0,rest=0){
  const c=Math.cos(angle),s=Math.sin(angle);
  const cast=.054*(1-rest);
  const lift=1+air;
  return `matrix(1,0,${(.28*c-s)*cast},${1-(.28*s+c)*cast},${s*lift},${c*lift})`;
}

// The pen can be mid-stroke when the next key lands. Start at its painted
// position, but measure the new lift from the line, never from mid-air.
export function penStroke(from:Nib,previous:Nib,to:Nib,size:number,letter:string,resting:boolean){
  const dx=to.x-from.x,dy=to.y-from.y;
  const lineBreak=Math.abs(previous.y-to.y)>.62*size;
  const lift=lineBreak||!letter.trim()||Math.abs(previous.x-to.x)>size*1.8;
  const distance=Math.hypot(dx,dy);
  const carry=lineBreak ? 0 : Math.min(1,Math.hypot(previous.x-from.x,previous.y-from.y)/(.64*size));
  const duration=resting ? 520 : lift ? Math.min(265,133+distance*.56) : Math.min(145,87+distance*3.1)-carry*32;
  const delta=Math.atan2(Math.sin(to.angle-from.angle),Math.cos(to.angle-from.angle));
  const turn=Math.min(1,Math.abs(delta)/1.5);
  const side=Math.sign(to.angle);
  const step=(offset:number,travel:number,up:number,tilt:number)=>{
    // Ease into the first stroke, keep moving through a run of letters.
    const s=travel+carry*(offset*(2-offset)-travel);
    // Stand the barrel up slightly through a wide turn. Its tip and
    // finial can each fit at both ends while the arc clips a ribbon.
    const pitch=1-.14*turn*turn*4*s*(1-s);
    const length=(from.length+(to.length-from.length)*s)*pitch;
    const hover=lineBreak ? 0 : Math.max(0,previous.y-from.y)*(1-s);
    const rise=up>0 ? Math.max(0,size*up-hover) : size*up;
    const angle=from.angle+delta*s+tilt*side*(1-carry*.8);
    const nib={x:from.x+dx*s,y:from.y+dy*s-rise,angle,length};
    return {offset,transform:pose(nib,length/to.length),shadow:shadow(angle,lift ? rise*.53 : 0,resting ? s : 0)};
  };
  const height=lineBreak ? .77 : .34;
  const crest=/[bdfhkltA-Z]/u.test(letter) ? .46 : /[.,:;!?'’]/u.test(letter) ? .15 : .29;
  const tail=/[gjpqy]/u.test(letter) ? -.17 : -.035;
  const frames=lift ? [
    step(0,0,0,0),step(.16,.06,height*.61,-.035),step(.36,.32,height,-.062),
    step(.65,.79,height*.66,-.021),step(.86,.97,height*.13,.009),step(1,1,0,0),
  ] : [
    step(0,0,0,0),step(.16,.12,crest*.68,-.017),step(.3,.32,crest,-.023),
    step(.43,.55,crest*.68,-.009),step(.63,.74,tail,.021),step(.82,.93,.043,.01),step(1,1,0,0),
  ];
  return {frames,duration};
}
