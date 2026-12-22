import { BOARDS, CRIMSON_FORMAT, HEIGHT, WIDTH, clamp } from './architecture.ts';

export const REST_DISTANCE=.89;
export const HALF=(WIDTH-.002)/2;
export const LEAVES=HALF-BOARDS;
export const CANT=.069;
export const SHOULDER=.012;
export const sewingHeight=(s:number)=>(LEAVES-.016*s)*s;

// The spread turns about the back of the binding. Its sewn edge sits
// a few millimetres to the right and deeper into the page. Project that
// edge at reading distance for both the moving ink and the live type.
const c=Math.cos(CANT),s=Math.sin(CANT);
const seamX=(SHOULDER+LEAVES)*s*c;
const seamZ=SHOULDER*s*s-LEAVES*c*c+sewingHeight(c);

// At reading distance there is one correspondence between metres of
// paper and CSS pixels. The desktop spread and a phone's single page use
// the same binding. A narrow screen looks at one leaf without shrinking
// the type to half size.
export function readingLayout(width: number,height: number,catalogue=false) {
  const single=width<680 && height>width*.82 || width<height*.97;
  // The four longer bookmarks hang in the gaps between the shorter
  // ones. Both rows keep 44px targets, or 34px at high page zoom.
  const paired=!catalogue&&(single||Math.min(height*.885,(width-154)*.717)<458);
  const tabs=single?0:paired?clamp(width*.30,144,162):clamp(width*.104,78,130);
  const format=catalogue?CRIMSON_FORMAT:1;
  // The floating Catalogue can come closer than a book held by the
  // wrists. Frame its recto from the fold and leave the tab ends clear.
  if(single&&catalogue){
    const h=Math.min(width*1.575,Math.min(height*.875,Math.max(1,height-71))/format);
    const centre=width/2-h*.332;
    return {single,tabs,paired,unit:h/HEIGHT,h,leafHeight:h*format,centre,fold:centre,y:height/2-24};
  }
  const heightFit=catalogue&&height<410?.93:single?.805:.885;
  const tails=width<300?88:112;
  const room=single?Math.min(width*1.36,Math.max(1,height-tails))
    :paired?(width-tabs-10)*.745:(width-tabs-24)*.717;
  const h=Math.min(height*heightFit/format,room);
  const unit=h/HEIGHT;
  let centre=single?width/2-.116*unit:width/2-tabs*.32;
  // Keep the longest tips inside a short landscape screen. The
  // right edge matches the start of the native controls in library.css.
  if(paired&&!single)centre=Math.min(centre,width-tabs-h*.604*1.092);
  const y=single?Math.min(height*.465,height-h*.476-tails):height*.486;
  const fold=single||catalogue?centre:width/2+(centre-width/2+unit*seamX)*REST_DISTANCE/(REST_DISTANCE-seamZ);
  return {single,tabs,paired,unit,h,leafHeight:h*format,centre,fold,y};
}
export type ReadingLayout=ReturnType<typeof readingLayout>;
