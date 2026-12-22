import { flushSync } from 'react-dom';

const active = new WeakMap<Element, () => void>();

/** The turning sheet is inextensible. Each narrow section follows the
 * tangent of the curl, and its far edge is the next section's hinge. The
 * two sides carry inert impressions of the actual pages, so input, search
 * results and assistive technology always belong to the live spread. */
export function turnPage(button: HTMLElement, forward: boolean, change: () => void) {
  const spread = button.closest<HTMLElement>('.lib-spread');
  if (!spread || matchMedia('(prefers-reduced-motion: reduce)').matches) {
    change();
    return;
  }
  active.get(spread)?.();
  const single = Boolean(spread.closest('.is-single'));
  const width = spread.getBoundingClientRect().width / 2;
  const side = forward ? 1 : -1;
  const printed = (right:boolean) => {
    if(single && !right) return;
    const leaf=spread.querySelector<HTMLElement>(right?'.lib-leaf.recto':'.lib-leaf.verso');
    if(!leaf)return;
    const copy=leaf.cloneNode(true) as HTMLElement;
    copy.querySelectorAll('[id]').forEach(el=>el.removeAttribute('id'));
    copy.querySelectorAll('input').forEach(el=>el.removeAttribute('name'));
    if(!('inert' in HTMLElement.prototype)){
      copy.querySelectorAll<HTMLElement>('input,button,select,textarea,a,[tabindex]').forEach(el=>{el.tabIndex=-1;});
    }
    copy.classList.add('lib-proof');
    return copy;
  };
  const layer=document.createElement('div');
  layer.inert=true;
  layer.setAttribute('aria-hidden','true');
  layer.className='lib-curl';
  layer.style.perspective=width*3.65+'px';
  const duration=521;
  const sections=12;
  const length=width/sections;
  const shade=document.createElement('div');
  shade.className='lib-cast';
  layer.append(shade);
  const strips:HTMLElement[]=[];
  const front=printed(forward);
  const held=printed(!forward);
  flushSync(change);
  const reverse=printed(!forward);
  const stationary=document.createElement('div');
  if(held) {
    stationary.className='lib-still';
    stationary.style.left=forward?'0':'50%';
    stationary.append(held);
    layer.append(stationary);
  }
  for(let i=0;i<sections;i++) {
    const strip=document.createElement('div');
    strip.className='lib-strip';
    strip.style.width=(length+.58)+'px';
    const face=(back:boolean,content?:HTMLElement)=>{
      const page=document.createElement('div');
      page.className='lib-side'+(back?' lib-reverse':'');
      if(content){
        const print=content.cloneNode(true) as HTMLElement;
        const index=(forward!==back)?i:sections-i-1;
        print.style.setProperty('--inset',-index*length+'px');
        page.append(print);
      }
      strip.append(page);
    };
    face(false,front);
    face(true,reverse);
    layer.append(strip);
    strips.push(strip);
  }
  spread.append(layer);
  let frame=0;
  const dispose = () => {
    cancelAnimationFrame(frame);
    layer.remove();
    active.delete(spread);
  };
  active.set(spread,dispose);
  let started:number|undefined;
  const draw = (now:number) => {
    started??=now;
    const t=Math.min(1,(now-started)/duration);
    if(t===1 || !spread.isConnected || spread.closest('[inert]')){dispose();return;}
    const phase=t*t*(3-2*t);
    const roll=Math.sin(Math.PI*phase);
    stationary.style.opacity=String(Math.min(1,(1-t)*10));
    let x=0, z=0;
    for(const [i,strip] of strips.entries()){
      const u=(i+.5)/sections;
      const a=Math.PI*phase+.94*roll*(u-.55);
      const dx=length*side*Math.cos(a), dz=length*Math.sin(a);
      const fold=side*a;
      const px=side>0?x:x+dx;
      const pz=side>0?z:z+dz;
      strip.style.transform='translate3d('+px+'px,0,'+pz+'px) rotateY('+(-fold)+'rad)';
      strip.style.setProperty('--wash',String(.21*Math.sin(a)**2+.15*(1-u)**4));
      x+=dx;z+=dz;
    }
    shade.style.transform='translateX('+x*.92+'px)';
    shade.style.opacity=String(roll*.72);
    frame=requestAnimationFrame(draw);
  };
  frame=requestAnimationFrame(draw);
}
