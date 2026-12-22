// A miniature on paper needs a different optical size from a full-screen
// diagram. Measure the actual printer's type once, in the plate's coordinates.
// A label can expand only into space that still fits it AND its neighbour.
// A branch meets the edge of the printed type at its original horizontal
// anchor. Movement paths and the diagram's viewBox stay exact.
type Measure={at:number;before:number;after:number};
type Box={x:Measure;y:Measure};
type Label=Box&{el:SVGGraphicsElement;limit:number;leading:number;drop:number};
export const bookTypeScale=1.29;
const sourceSize=1/bookTypeScale;
const largest=1.83;
const clearance=13;

// Each branch is a monotone curve between rows, in the coordinates of
// the plate. Fit that same curve between the two lines of type. Clipping
// a curve at the side of a wide label loses the turn into its centre.
function branchFit(svg:SVGSVGElement) {
  const lines=Array.from(svg.querySelectorAll<SVGPathElement>(':scope > g > path[data-source-node-id]'),el=>{
    const {y,width,height}=el.getBBox();
    return {el,y,height,curved:width>0,source:el.dataset.sourceNodeId!,target:el.dataset.targetNodeId!};
  });
  const weights=new Map<SVGElement,number>();
  return (type:Map<string,{top:number;bottom:number}>)=>{
    weights.clear();
    for(const {el,y,height,curved,source,target} of lines){
      el.style.strokeLinecap='round';
      const start=type.get(source)?.bottom??y;
      const end=type.get(target)?.top??(y+height);
      if(!height||end<=start)continue;
      const k=(end-start)/height;
      el.setAttribute('transform',`matrix(1 0 0 ${k} 0 ${start-k*y})`);
      // Shortening a curve thins only its horizontal stroke. Split the
      // correction between that stroke and the tips, with a cap on boldness.
      if(curved&&k<1)weights.set(el,1/Math.sqrt(Math.max(.5,k)));
    }
    return weights;
  };
}

export function opticalSize(scale:number){
  return Math.min(largest,Math.max(1,.192/scale));
}
function gap(a:Measure,b:Measure,fixed:boolean) {
  const ahead=b.at>=a.at;
  const here=ahead?a.after:a.before;
  const there=ahead?b.before:b.after;
  return (Math.abs(b.at-a.at)-clearance-(fixed?there:0))/(here+(fixed?0:there));
}

// A word just above a two-line category may leave too little room to
// enlarge either about its baseline. Use the leading below instead.
// All branch centres and plaque frames stay where Replay put them.
function fitLeading(letters:Label[],frames:Box[],outer:DOMRectReadOnly){
  if(!letters.some(line=>line.limit===sourceSize))return;
  const placed=frames.slice();
  const reserve=(m:Measure,k:number)=>({at:m.at,before:m.before*k,after:m.after*k});
  const crowded=letters.flatMap(line=>{
    // Aim for the same minimum type size. Words start a third larger.
    const height=largest*(line.el.dataset.categoryNodeId?.8:.6);
    const k=Math.min(largest,line.limit);
    const {x,y}=line;
    const size=Math.max(height,k);
    const start=y.at-y.before*size;
    let top=start;
    // Keep a line of space under an overhanging plaque for the
    // incoming branch, up to the original type's top edge.
    if(line.el.dataset.categoryNodeId)for(const frame of frames){
      if(frame.y.at>=y.at||Math.abs(frame.x.at-x.at)>=frame.x.before)continue;
      const edge=frame.y.at+frame.y.after+clearance;
      top=Math.max(top,Math.min(y.at-y.before*sourceSize,edge+y.before+y.after));
    }
    if(top>start||k<height)return [{line,height:size,width:size,drop:0,top}];
    placed.push({x:reserve(line.x,k),y:reserve(line.y,k)});
    return [];
  }).sort((a,b)=>a.line.y.at-b.line.y.at);
  // Reserve each line from top to bottom. Keep the original fit if
  // any line would run into its neighbour or beyond the paper.
  for(const run of crowded){
    const {line:{x,y},height}=run;
    let top=Math.max(outer.y+6,run.top);
    for(const other of placed){
      if(other.y.at>=y.at||gap(x,other.x,true)>=1)continue;
      top=Math.max(top,other.y.at+other.y.after+clearance);
    }
    const row={...y,at:top+y.before*height};
    if(row.at-y.at>(y.before+y.after)*.75||row.at+y.after*height>outer.y+outer.height-6)return;
    let width=Math.min(height,(x.at-outer.x-6)/x.before,(outer.x+outer.width-x.at-6)/x.after);
    for(const other of placed){
      if(gap(row,other.y,true)<height-1e-6)width=Math.min(width,gap(x,other.x,true));
    }
    if(width<1)return;
    run.width=width;
    run.drop=row.at-y.at;
    placed.push({x:reserve(x,width),y:reserve(row,height)});
  }
  for(const {line,width,height,drop} of crowded){
    line.limit=width;
    line.leading=Math.min(height,width*1.4);
    line.drop=drop;
  }
}

// Find the nearest gap between labels wide enough for the binding.
// Shift the entire impression together, keeping the diagram intact.
function acrossFold(letters:Measure[],width:number,spare:number) {
  const limit=Math.min(width*.065,spare);
  const spans=letters.map(({at,before,after})=>[at-before,at+after]).sort((a,b)=>a[0]-b[0]);
  let previous=-Infinity,shift=0,clearance=0,score=-Infinity;
  const clear=width*.018;
  // The crease belongs in the middle of a narrow channel. In a wide
  // channel, keep the diagram centred once there's enough clearance.
  for(const [left,right] of [...spans,[Infinity,Infinity]]){
    if(left>previous){
      const middle=(left+previous)/2;
      const target=left-previous<clear*2?middle:Math.max(previous+clear,Math.min(0,left-clear));
      const fold=Math.max(-limit,Math.min(limit,target));
      const gap=Math.min(fold-previous,left-fold,clear);
      const value=gap-Math.abs(fold)*.055;
      if(gap>1&&value>score){score=value;shift=-fold;clearance=gap;}
    }
    previous=Math.max(previous,right);
  }
  return {shift,clearance};
}

const maxInkScale=2.05;

// WebKit redraws every glyph in a mask when the turning leaf first
// exposes the live page. On this copy the routes and the mask are fixed.
// A letter can hide a curve only if a stroke wide enough to cover the
// letter reaches its centre. Keep the whole glyph whenever in doubt.
function trimCutouts(svg:SVGSVGElement) {
  const users=Array.from(svg.querySelectorAll<SVGElement>('[mask]'));
  if(!users.length||typeof Path2D==='undefined'||typeof SVGTransform==='undefined')return;
  const pen=document.createElement('canvas').getContext('2d');
  if(!pen)return;
  pen.lineCap=pen.lineJoin='round';
  const unused:SVGGElement[]=[];
  for(const mask of svg.querySelectorAll('mask[maskUnits="userSpaceOnUse"]')){
    if(mask.getAttribute('maskContentUnits')==='objectBoundingBox')continue;
    const arrows=users.filter(el=>el.getAttribute('mask')==='url(#'+mask.id+')');
    if(!arrows.length||arrows.some(el=>!el.matches('path[data-trajectory-geometry][d^="M"]:not([transform])')))continue;
    const lines=new Set(arrows.map(el=>el.getAttribute('d')!));
    const curves=new Path2D([...lines].join(' '));
    // The fixed markers fit in 64 units. The scalable arrow is seven
    // stroke widths square. Include its diagonal and the mask outline.
    const reach=13+Math.max(64,...arrows.map(el=>10*maxInkScale*parseFloat(el.style.strokeWidth)));
    if(!Number.isFinite(reach))continue;
    for(const group of mask.querySelectorAll<SVGGElement>(':scope > g')){
      if(group.childElementCount!==1||group.firstElementChild?.localName!=='text')continue;
      const transforms=group.transform.baseVal;
      if(transforms.numberOfItems!==1||transforms.getItem(0).type!==SVGTransform.SVG_TRANSFORM_TRANSLATE)continue;
      const {e,f}=transforms.getItem(0).matrix;
      const {x,y,width,height}=group.getBBox();
      if(!width||!height)continue;
      // The image used by WebGL may use a wider fallback typeface.
      pen.lineWidth=2*reach+Math.hypot(width*1.25,height);
      if(!pen.isPointInStroke(curves,e+x+width/2,f+y+height/2))unused.push(group);
    }
  }
  for(const group of unused)group.remove();
}

function prepare(svg:SVGSVGElement,matrix:DOMMatrix) {
  const outer=svg.viewBox.baseVal;
  const local=matrix.inverse();
  const items=Array.from(svg.querySelectorAll<SVGGraphicsElement>('g[data-node-group-id]>text, rect'))
    .filter(el=>!el.closest('defs,mask,clipPath'))
    .flatMap(el=>{
      const placement=el.getCTM();
      if(!placement)return [];
      const {x,y,width,height}=el.getBBox();
      const tx=x+width/2,ty=y+height*(el.hasAttribute('data-category-node-id')?.70:.5);
      const frame=local.multiply(placement);
      return [{el,tx,ty,unit:frame.d,fixed:el.localName!=='text',
        x:{at:frame.a*tx+frame.e,before:frame.a*(tx-x),after:frame.a*(x+width-tx)},
        y:{at:frame.d*ty+frame.f,before:frame.d*(ty-y),after:frame.d*(y+height-ty)},
      }];
    }).filter(r=>r.x.before>0&&r.y.before>0);
  // Operator and variable indices live outside the node, in the claim
  // group. They still follow the printed right edge of their category.
  const indices=new Map<string,SVGTextElement[]>();
  for(const letter of svg.querySelectorAll<SVGTextElement>('text[data-operator-variable-index-role]')){
    const host=letter.closest('[data-operator-variable-operator]');
    const role=letter.dataset.operatorVariableIndexRole;
    const owner=host?.getAttribute('data-operator-variable-'+role);
    if(!owner||role==='variable'&&host?.getAttribute('data-operator-variable-witness'))continue;
    indices.set(owner,[...indices.get(owner)??[],letter]);
  }
  // Read every box before reordering labels or painting rounded ends.
  // Otherwise each path forces a new layout of the entire drawing.
  const fitBranches=branchFit(svg);
  trimCutouts(svg);
  const boxes=items.filter(item=>item.fixed);
  const letters=items.filter(item=>!item.fixed).map(item=>{
    const {el,x,y}=item;
    let limit=Math.min((x.at-outer.x-6)/x.before,(outer.x+outer.width-x.at-6)/x.after,
      (y.at-outer.y-6)/y.before,(outer.y+outer.height-y.at-6)/y.after);
    for(const other of items){
      if(other===item)continue;
      // A transfer outline intentionally encloses its own category.
      if(other.fixed&&other.el.hasAttribute('data-transfer-edge-node')
        &&other.el.dataset.transferEdgeNode===el.dataset.categoryNodeId){
        limit=Math.min(limit,1);
        continue;
      }
      const room=Math.max(gap(x,other.x,other.fixed),gap(y,other.y,other.fixed));
      limit=Math.min(limit,room);
    }
    // On paper, set the labels over the linework. The existing knockout
    // around each glyph then protects it even at the larger optical size.
    const node=el.parentElement!;
    node.parentNode!.appendChild(node);
    node.appendChild(el);
    // Two-line labels sometimes need to give back the extra size of
    // the book face. Keep them at least as large as the source type.
    return {...item,limit:Math.max(sourceSize,limit),leading:0,drop:0,original:el.getAttribute('transform')};
  });
  fitLeading(letters,boxes,outer);
  const rules=Array.from(svg.querySelectorAll<SVGElement>('path,line,polyline'))
    .filter(el=>el.style.stroke!=='none'&&!el.closest('defs,mask,clipPath'))
    .map(el=>({el,width:parseFloat(el.style.strokeWidth)})).filter(rule=>Number.isFinite(rule.width));
  return (width:number,height:number)=>{
    const natural=Math.min(width/outer.width,height/outer.height);
    if(!natural)return;
    let scale=natural,ideal=opticalSize(natural);
    const centre=outer.x+outer.width/2;
    const spare=(width-outer.width*scale)/2;
    const needed=width*.01;
    let shift=0,minimum=ideal;
    if(!svg.closest('.is-single,.is-writing-note')){
      const wide=spare<1;
      const room=wide?width*.03:spare;
      // A plaque has its own inset. Let its border meet the crease.
      // If no gap fits all the frames, keep the words clear first.
      const inset=wide?0:needed;
      const frames=boxes.map(({x})=>({
        at:(x.at-centre)*scale,
        before:Math.max(0,x.before*scale-inset),after:Math.max(0,x.after*scale-inset),
      }));
      const fit=(zoom:number,withFrames:boolean)=>acrossFold(letters.map(({x,limit})=>{
        const k=Math.min(zoom,limit)*scale;
        return {at:(x.at-centre)*scale,before:x.before*k,after:x.after*k};
      }).concat(withFrames?frames:[]),width,room);
      if(wide){
        // A full-width plate has no spare margin. Allow a small uniform
        // reduction only if a gap clears both labels and frames. Reserve
        // the lettering at the largest optical size that can result.
        const best=fit(opticalSize(natural*width/(width+2*room)),true);
        if(best.shift&&best.clearance>=width*.003){
          const k=width/(width+2*Math.abs(best.shift));
          shift=best.shift*k;
          scale=natural*k;
          ideal=minimum=opticalSize(scale);
        }
      }else{
        let best=fit(ideal,true);
        if(best.clearance<needed&&frames.length){
          const narrow=fit(sourceSize,true);
          if(narrow.clearance>=needed){best=narrow;minimum=sourceSize;}
          else best=fit(ideal,false);
        }
        if(best.clearance<needed&&ideal>1){
          const trial=fit(Math.max(1,.8*ideal),false);
          if(trial.clearance>=needed){best=trial;minimum=1;}
        }
        shift=best.shift;
      }
    }
    const type=new Map<string,{top:number;bottom:number}>();
    for(const {el,tx,ty,x,y,limit,original,unit,leading,drop} of letters){
      const full=Math.min(ideal,limit);
      let horizontal=full;
      if(minimum<ideal){
        // Give back only the enlargement that would cross the crease.
        const offset=(x.at-centre)*scale+shift;
        const edge=offset>0?x.before:x.after;
        horizontal=Math.min(full,Math.max(minimum,(Math.abs(offset)-needed)/(edge*scale)));
      }
      // In a tight channel condense the word while keeping its x-height.
      const vertical=leading?Math.min(ideal,leading):Math.min(full,Math.max(1,horizontal));
      if(horizontal===1&&vertical===1&&!drop&&!original)el.removeAttribute('transform');
      else el.setAttribute('transform',(original??'')+'translate('+tx+' '+(ty+drop/unit)+')scale('+horizontal+' '+vertical+')translate('+(-tx)+' '+(-ty)+')');
      if(el.dataset.categoryNodeId){
        const edge=x.at+x.after*horizontal;
        for(const index of indices.get(el.dataset.categoryNodeId)??[]){
          index.setAttribute('x',String(edge+10));
          index.style.fontSize=String(Math.max(28*vertical,Math.min(46,8.7/scale)))+'px';
        }
        // Set the rounded tips just inside the leading at both ends.
        const inset=.035*(y.before+y.after)*vertical;
        type.set(el.dataset.categoryNodeId,{top:y.at+drop-y.before*vertical+inset,bottom:y.at+drop+y.after*vertical-inset});
      }
    }
    const holder=svg.closest<HTMLElement>('.lib-print-area');
    if(holder){
      holder.style.transform=shift?'translateX('+shift+'px) scale('+(scale/natural)+')':'';
    }
    const weights=fitBranches(type);
    for(const {el,width} of rules){
      const pen=Math.max(width,Math.min(width*maxInkScale,.87/scale));
      el.style.strokeWidth=pen*(weights.get(el)??1)+'px';
    }
  };
}

const plates=new WeakMap<SVGSVGElement,ReturnType<typeof prepare>>();
export function sizeOnPaper(svg:SVGSVGElement) {
  // A close reading may increase the SVG's resolution. The sheet still
  // decides how much space the type has, even during a pinch.
  const sheet=svg.closest<HTMLElement>('.lib-print-area')??svg;
  function fit(){
    // On a phone taking a note hides the entire plate, sometimes before
    // the press has finished. Measure it on the first visible resize.
    const width=sheet.clientWidth,height=sheet.clientHeight;
    if(!width||!height)return;
    let print=plates.get(svg);
    if(!print){
      // The viewBox lives on the first group in some engines, while the
      // outer SVG reports identity. Use the frame shared by paths and type.
      const matrix=svg.querySelector<SVGGElement>(':scope > g')?.getCTM();
      if(!matrix?.a||!matrix.d)return;
      print=prepare(svg,matrix);
      plates.set(svg,print);
    }
    print(width,height);
  }
  fit();
  const observer=new ResizeObserver(fit);
  observer.observe(sheet);
  return ()=>observer.disconnect();
}
