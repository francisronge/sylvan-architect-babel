const characters=new Intl.Segmenter();

// Long marginalia can run to many pages. Probe a line at a time and
// search only inside the first interval that overflows.
export function lineEnd(start:number,length:number,fits:(end:number)=>boolean) {
  let lo=start,hi=Math.min(length,start+64);
  while(fits(hi)){
    if(hi===length)return hi;
    lo=hi;
    hi=Math.min(length,start+2*(hi-start));
  }
  while(hi-lo>1){
    const mid=Math.floor((lo+hi)/2);
    if(fits(mid))lo=mid;
    else hi=mid;
  }
  return lo;
}

export function fitLine(pen:CanvasRenderingContext2D,text:string,width:number,continues=false) {
  // The ellipsis replaces whole characters, including combining marks
  // and emoji joined into one glyph.
  const fits=(s:string)=>pen.measureText(s).width<=width;
  const end=lineEnd(0,text.length,n=>{
    const prefix=text.slice(0,n);
    return n===text.length&&!continues?fits(prefix):fits(prefix.trimEnd()+'…');
  });
  if(!continues&&end===text.length)return text;
  const cut=characters.segment(text).containing(end)?.index??end;
  return text.slice(0,cut).trimEnd()+'…';
}
