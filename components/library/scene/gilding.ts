import { CanvasTexture, LinearFilter, LinearMipmapLinearFilter } from 'three';
import { ORDINARY_DIES, randomSource, TAU, TITLES } from './architecture.ts';
import { LINE_COUNT, PAGE_COUNT, pageText, SYMBOLS } from './libraryText.ts';

type Pen = CanvasRenderingContext2D;
export const COLS = 16, LINES = 8;

export function textureCanvas(w: number, h: number) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  return canvas.getContext('2d', { alpha: false })!;
}

export function print(c: Pen) {
  return printCanvas(c.canvas);
}
export function printCanvas(source: HTMLCanvasElement) {
  const map = new CanvasTexture(source);
  map.minFilter = LinearMipmapLinearFilter;
  map.magFilter = LinearFilter;
  map.anisotropy = 4;
  return map;
}

// Small signatures behind the open spread. Lay the actual alphabet and
// forty lines into a mipmapped sheet so they resolve even at a grazing angle.
export function signatures(){
  const w=320,h=480;
  const c=textureCanvas(4*w,2*h);
  c.fillStyle='white';
  c.fillRect(0,0,4*w,2*h);
  for(let i=0;i<8;i++){
    c.save();
    c.translate((i%4)*w,Math.floor(i/4)*h);
    c.fillStyle='#432915';
    c.font='italic 12px "Crimson Pro", serif';
    c.textAlign='center';
    c.fillText('The Library of Babel',w/2,30);
    // The signatures turn before the numbered spread. Their position in
    // the texture atlas has no relation to the reader's page number.
    c.strokeStyle=c.fillStyle;
    rosette(c,w/2,h-22,5);
    for(const side of [-1,1])rule(c,w/2+side*10,h-22,w/2+side*29,h-22,.75);
    c.fillRect(37,37,w-74,.75);
    c.fillStyle='#24170e';
    c.font='9.5px "Crimson Pro", serif';
    const lines=pageText('Babel',i+3).split('\n');
    for(const [row,line] of lines.entries()){
      c.save();
      c.translate(w/2,53+row*(h-92)/(LINE_COUNT-1));
      c.scale((w-68)/c.measureText(line).width,1);
      c.fillText(line,0,0);
      c.restore();
    }
    c.restore();
  }
  return print(c);
}

function rule(c: Pen, x: number, y: number, x2: number, y2: number, weight = 1) {
  c.lineWidth = weight;
  c.beginPath();
  c.moveTo(x, y);
  c.lineTo(x2, y2);
  c.stroke();
}

function rosette(c: Pen, x: number, y: number, radius: number, points = 6, inner = .38) {
  c.beginPath();
  for (let i = 0; i <= points * 2; i++) {
    const a = i / (points * 2) * TAU, r = (i % 2 ? inner : 1) * radius;
    c.lineTo(x + Math.sin(a) * r, y - Math.cos(a) * r);
  }
  c.fill();
}

function wheel(c: Pen, x: number, y: number, radius: number, n: number, thickness = 1, angle = 0) {
  c.lineWidth = thickness;
  c.beginPath();
  for (let i = 0; i <= n; i++) {
    const a = i / n * TAU + angle;
    c.lineTo(x + Math.sin(a) * radius, y - Math.cos(a) * radius);
  }
  c.closePath();
  c.stroke();
}

// A page has two faces but only one cut edge. The red channel resolves the
// 205 individual leaves into gatherings at a distance. Two further channels
// hold the recessed and raised edges of a punch in the catalogue's gilding.
export function pageEdges() {
  const w=1856,h=PAGE_COUNT,c=textureCanvas(w,h);
  const rand=randomSource(1717);
  let group=0,remaining=0;
  for(let i=0;i<h/2;i++){
    if(!remaining){
      remaining=6+Math.floor(rand()*5);
      group=rand()-.5;
    }
    const value=155+63*group+(rand()-.5)*81-(remaining===1?77:remaining===2?24:0);
    remaining--;
    c.fillStyle='rgb('+value+',0,0)';
    c.fillRect(0,i*2,w,2);
    c.strokeStyle='rgba(35,0,0,.76)';
    rule(c,0,i*2,w,i*2+1.24*(rand()-.5),.88);
  }
  c.globalCompositeOperation='lighter';
  for(const [colour,offset] of [['#0000cb',2.75],['#00f400',0]] as const){
    c.save();
    c.translate(w/2+offset,h/2+offset);
    c.fillStyle=c.strokeStyle=colour;
    for(const s of [-1,1]){
      for(const y of [136,151])rule(c,-w/2+67,s*y,w/2-67,s*y,4);
      for(const x of [w/2-68,w/2-83])rule(c,s*x,-151,s*x,151,4);
      for(let x=0;x<810;x+=28){
        rosette(c,s*x,-167,4,6,.8);
        rosette(c,s*x,167,4,6,.8);
      }
      for(let i=0;i<2;i++){
        const x=s*(285+i*338);
        wheel(c,x,0,27,6,4);
        rosette(c,x,0,15);
        for(const d of [-1,1]){
          rule(c,x+d*45,0,x+d*135,0,3);
          rosette(c,x+d*149,0,7,4);
        }
      }
      rosette(c,810*s,0,29,8,.23);
    }
    wheel(c,0,0,109,6,4);
    wheel(c,0,0,96,6,3);
    wheel(c,0,0,72,48,3);
    rosette(c,0,0,61,8,.28);
    c.restore();
  }
  return print(c);
}

// Red holds the die impression, green the dyed panel. Metals take
// their colour and reflections from the lighting in the gallery.
export function spineAtlas() {
  const c = textureCanvas(COLS * 96, LINES * 384);
  const rand = randomSource(451);
  const alphabet = SYMBOLS;
  c.fillStyle = '#000';
  c.fillRect(0, 0, c.canvas.width, c.canvas.height);
  for (let i = 0; i < COLS * LINES; i++) {
    c.save();
    c.translate((i % COLS) * 96 + 48, Math.floor(i / COLS) * 384);
    c.scale(.75, .75);
    const n = 3 + Math.floor(rand() * 6);
    c.fillStyle = c.strokeStyle = '#f00';
    const plain = rand() < .54;
    const title = TITLES[i - ORDINARY_DIES];
    const modest = plain || title !== undefined;
    for (const y of [23, 72, 202, 360, 447, 489]) {
      const weight = rand() * 2 + 1;
      if (!modest || y < 100 || y > 400) {
        rule(c, -55, y - 4, 55, y - 4, weight);
        rule(c, -55, y + 4, 55, y + 4, 1.5);
      }
    }
    if (rand() < .8) {
      c.fillStyle = '#00bf00';
      c.fillRect(-59, 91, 118, 96);
      c.fillStyle = '#f00';
      c.lineWidth = 1.5;
      c.strokeRect(-46, 98, 92, 82);
    }
    const randomWord = (length: number) => Array.from({ length }, () => alphabet[Math.floor(rand() * alphabet.length)]).join('');
    c.textAlign = 'center';
    c.font = 'bold 21px "Crimson Pro", Georgia, serif';
    c.fillText(randomWord(n), 0, 134, 80);
    c.font = '17px Georgia, serif';
    c.fillText(randomWord(5), 0, 157, 67);
    if (!modest) {
      const points = 4 + (i % 5);
      c.lineWidth = 1.2;
      c.strokeRect(-44, 221, 88, 121);
      if (i % 3) c.strokeRect(-38, 227, 76, 109);
      for (const x of [-32,32]) for (const y of [236,327]) rosette(c,x,y,7,4);
      wheel(c,0,282,32,points,1.5);
      wheel(c,0,282,28,points,1);
      rosette(c,0,282,16,points,.32 + rand() * .35);
      for (const y of [48,404,468]) {
        rosette(c,0,y,9,points);
        for (const x of [-28,28]) rosette(c,x,y,5,4);
      }
    } else {
      c.save();
      c.translate(1,282); c.rotate(Math.PI / 2);
      c.font = 'italic 27px "Crimson Pro", Georgia, serif';
      const word = plain ? randomWord(10) : '';
      c.fillText(title ?? word,0,7,136);
      c.restore();
    }
    if (i % 4 !== 2) {
      c.font = '20px Georgia, serif';
      c.fillText(randomWord(3),0,430);
    }
    c.restore();
  }
  return print(c);
}

// Engraved from a single die. The same branching form occurs in the
// catalogue, on the reading ribbon and in the grove beside Babel's title.
function tree(c: Pen, scale: number) {
  c.save();
  c.scale(scale, scale);
  c.lineCap = 'round';
  const rand = randomSource(701);
  // Grow the engraving from the same trunk in both directions. A fine
  // descending set of roots echoes the form of a branching syntax tree.
  function shoot(x: number, y: number, angle: number, length: number, order: number, root: boolean) {
    const bend = (rand()-.5)*.46;
    const endX=x+Math.sin(angle)*length, endY=y-Math.cos(angle)*length;
    const jointX=x+Math.sin(angle+bend)*length*.51, jointY=y-Math.cos(angle+bend)*length*.51;
    c.beginPath();
    c.moveTo(x,y);
    c.quadraticCurveTo(jointX,jointY,endX,endY);
    c.lineWidth = 1.22 + order**1.78 * (root?.39:.51);
    c.stroke();
    if(order) {
      const spread=.35+rand()*.32;
      for (const direction of [-1,1]) {
        shoot(endX,endY,angle*.78+direction*spread,length*(.62+rand()*.18),order-1,root);
      }
    } else if (!root) {
      c.beginPath();
      c.ellipse(endX,endY,2.9,7.6,angle,0,TAU);
      c.fill();
    } else rosette(c,endX,endY,2.2,5);
  }
  c.beginPath();
  c.moveTo(-26,54);
  c.bezierCurveTo(-4,47,-14,12,-6,-21);
  c.lineTo(7,-18);
  c.bezierCurveTo(0,13,4,47,25,54);
  c.fill();
  for (const s of [-1,1]) {
    shoot(0,-5,s*1.03,48,5,false);
    shoot(0,-14,s*.32,36,5,false);
    shoot(0,47,Math.PI+s*1.27,38,4,true);
    shoot(0,46,Math.PI+s*.62,37,4,true);
    c.lineWidth=1.4;
    rule(c,s*21,54,s*136,54,1.5);
    rosette(c,s*146,54,6,4);
  }
  shoot(0,47,Math.PI,31,3,true);
  c.restore();
}

// The unnumbered flyleaf opposite page one. Reuse the bookbinder's
// actual cover die, struck once in ink on the inside of the binding.
export function flyleaf(c:Pen,x:number,y:number,width:number) {
  c.save();
  c.translate(x,y);
  c.scale(width/920,width/920);
  c.strokeStyle=c.fillStyle='#705433';
  for(const s of [-1,1]){
    rosette(c,0,372*s,13,6);
    rule(c,-186,372*s,-31,372*s,1.7);
    rule(c,31,372*s,186,372*s,1.7);
  }
  wheel(c,0,0,238,6,2.5);
  wheel(c,0,0,223,6,1.4);
  wheel(c,0,0,183,100,2);
  for(let i=0;i<6;i++){
    rosette(c,0,208,6,6);
    c.rotate(TAU/6);
  }
  c.fillStyle=c.strokeStyle='#285540';
  tree(c,1);
  c.restore();
}

export function spineDie(catalogue: boolean) {
  const count=catalogue?1:8, width=catalogue?320:200;
  const c = textureCanvas(count*width,width*4);
  c.fillStyle = '#000';
  c.fillRect(0,0,c.canvas.width,c.canvas.height);
  for(let die=0;die<count;die++) {
    c.save();
    c.translate((die+.5)*width,0);
    c.scale(width/320,width/320);
    c.strokeStyle=c.fillStyle='#f00';
    for (const y of [30,104,177,504,565,880,950,1162,1242]) {
      rule(c,-149,y-7,149,y-7,2);
      rule(c,-149,y,149,y,5);
    }
    const petals=5+die%4;
    for (const y of [62,531,914,1200]) {
      for (let i=-4;i<=4;i++) rosette(c,i*31,y,i%3?6:10,petals);
    }
    c.lineWidth=3;
    c.strokeRect(-121,192,242,274);
    c.fillStyle='#005800';
    c.fillRect(-135,181,270,296);
    c.fillStyle='#ff0000';
    c.strokeRect(-114,200,228,259);
    if (catalogue) {
      c.textAlign='center';
      c.font='600 43px "Crimson Pro",Georgia,serif';
      c.fillText('Catalogue',0,311,215);
      c.font='italic 34px "Crimson Pro",Georgia,serif';
      c.fillText('of catalogues',0,369,201);
    }
    for (const y of [245,412]) rosette(c,0,y,12,6);
    const sides=[6,48,8,6,12,48,6,8][die];
    wheel(c,0,722,128,sides,4);
    wheel(c,0,722,118,sides,2);
    if (die%2) {
      for (const side of [-1,1]) for(const y of [592,850])rosette(c,side*106,y,15,4);
      c.lineWidth=2;
      c.strokeRect(-137,573,274,295);
    }
    c.save(); c.translate(0,722); tree(c,.61); c.restore();
    rosette(c,0,1052,48,(die+3)%5+5,.31+die*.027);
    if(die%3)wheel(c,0,1052,56,sides,3);
    for (const s of [-1,1]) rosette(c,s*84,1052,18,petals+1);
    c.restore();
  }
  return print(c);
}

function arabesque(c: Pen, x: number, y: number, sx: number, sy: number) {
  c.save(); c.translate(x,y); c.scale(sx,sy);
  for (let direction = 0; direction < 2; direction++) {
    c.save();
    if (direction) c.transform(0,1,1,0,0,0);
    c.beginPath(); c.moveTo(4,4);
    c.bezierCurveTo(37,77,97,112,137,65);
    c.bezierCurveTo(172,19,110,5,98,30);
    c.bezierCurveTo(86,58,121,64,126,45);
    c.moveTo(65,73); c.bezierCurveTo(110,90,149,43,182,41);
    c.bezierCurveTo(200,39,224,51,231,70);
    c.moveTo(134,61); c.bezierCurveTo(190,0,264,25,296,25);
    c.lineWidth = 2.7; c.stroke();
    for (let i = 0; i < 10; i++) {
      c.save();
      c.translate(34 + i * 12, 47 + Math.sin(i * .36) * 32);
      c.rotate(-.63 + i * .164);
      c.beginPath(); c.ellipse(1,-12,3.1,9,0,0,TAU); c.fill();
      c.restore();
    }
    rosette(c,188,51,18,7);
    rosette(c,222,41,8,4);
    rosette(c,28,26,12,5);
    c.restore();
  }
  c.restore();
}

export const titleLines=[
  {text:'Catalogue',y:-433,max:608,font:'600 132px "Crimson Pro", Georgia, serif'},
  {text:'of catalogues',y:493,max:555,font:'italic 80px "Crimson Pro", Georgia, serif'},
];

// Looking down through the well. Each storey repeats the two passages
// and four cases of the gallery above it. The broader rings survive
// the last few mip levels when seen from the other side of the shaft.
function wellDie(c:Pen) {
  c.save();
  c.globalCompositeOperation='lighter';
  c.strokeStyle=c.fillStyle='#0000ff';
  c.lineJoin='round';
  for(const s of [-1,1]){
    for(const t of [-1,1])arabesque(c,s*422,t*678,-s,-t);
    for(const r of [27,32,65])wheel(c,0,s*482,r,56,r===32?5:2);
    rosette(c,0,s*482,29,8,.56);
    for(let j=0;j<24;j++){
      const a=j*TAU/24;
      const x=Math.sin(a),y=Math.cos(a),r=j%3?54:78;
      rule(c,41*x,482*s+41*y,r*x,482*s+r*y,j%3?2:4);
    }
    for(const t of [-1,1]){
      rule(c,91*t,482*s,226*t,482*s,3);
      rosette(c,246*t,482*s,13,4);
    }
    rule(c,0,s*568,0,s*647,3);
    rosette(c,0,s*610,11,4);
  }
  for(const [r,k] of [[34,6],[45,2],[56,3],[88,5]]){
    c.lineWidth=k;c.strokeRect(-512+r,-768+r,1024-2*r,1536-2*r);
  }
  for(const [r,k] of [[350,3],[334,12],[316,3],[284,5]])wheel(c,0,0,r,6,k);
  for(let i=0;i<6;i++){
    c.rotate(TAU/6);
    rosette(c,0,-334,27,6,.58);
    rosette(c,0,-379,9,4);
    for(let j=-8;j<=8;j++)rosette(c,j*16,-260,j%3?3:7,4);
  }
  for(const r of [264,169,108,69]){
    c.globalAlpha=.29+.71*r/264;
    c.save();c.scale(r/264,r/264);
    wheel(c,0,0,264,6,9);
    wheel(c,0,0,249,6,3);
    wheel(c,0,0,183,6,5);
    for(let i=0;i<6;i++){
      c.save();c.rotate((i+.5)*TAU/6);
      for(const d of [-1,1]){
        rule(c,d*129,-222,d*86,-149,5);
        rule(c,d*113,-215,d*78,-155,2);
      }
      if(i%3===1){
        // A receding arch opens into the passage.
        rule(c,-61,-158,61,-158,3);
        for(const w of [32,45]){
          c.beginPath();c.moveTo(-w,-158);c.lineTo(-w,-178);
          c.bezierCurveTo(-w,-219,w,-219,w,-178);c.lineTo(w,-158);
          c.lineWidth=w===32?6:2;c.stroke();
        }
      }else{
        for(let row=0;row<=5;row++){
          const y=161+row*10.3;
          rule(c,-y*.507,-y,y*.507,-y,2);
        }
        for(let col=-15;col<=15;col++)rule(c,col*5.09,-161,col*6.71,-212,.95);
      }
      c.restore();
    }
    c.restore();
  }
  c.globalAlpha=1;
  rosette(c,0,0,24,4,.28);
  // Fine fan and compass lines between the two lamps and the well.
  for(const sign of [-1,1]){
    for(const side of [-1,1]){
      for(let j=0;j<=20;j++){
        const a=.50+j*.019;
        const inner=332/Math.cos(a-TAU/12);
        const r=inner+32+(20-j)*3+(j%5===0?15:0);
        rule(c,side*Math.sin(a)*inner,sign*Math.cos(a)*inner,side*Math.sin(a)*r,sign*Math.cos(a)*r,j%5?1.5:3.5);
      }
      for(let j=0;j<6;j++)rosette(c,side*(132+j*15),sign*(382-j*10),j%2===0?3:6,4);
    }
  }
  c.restore();
}

export function coverDie(catalogue: boolean) {
  const c = textureCanvas(1024, 1536);
  const rand = randomSource(41);
  c.fillStyle = '#000';
  c.fillRect(0,0,1024,1536);
  c.translate(512,768);
  // A blind-tooled diaper in the leather, under the foil.
  c.strokeStyle = '#005600';
  for (let i = -11; i <= 11; i++) for (let j = -9; j <= 9; j++) {
    const x = j * 66 + (i % 2) * 33, y = i * 58;
    wheel(c,x,y,38.2,6,2);
    wheel(c,x,y,28,6,.9);
  }
  c.strokeStyle = c.fillStyle = '#ff0000';
  for (const [k,w] of [[31,4],[40,1.5],[54,2],[76,7],[87,2],[102,1]]) {
    c.lineWidth = w;
    c.strokeRect(-512+k,-768+k,1024-2*k,1536-2*k);
  }
  for (const s of [-1,1]) {
    for (let i = -32; i <= 32; i++) rosette(c,s*447,i*21,5,4,.7);
    for (let i = -21; i <= 21; i++) rosette(c,i*21,s*703,5,4,.7);
    for (const t of [-1,1]) arabesque(c,s*422,t*678,-s,-t);
  }
  const radii = [[288,6,4],[274,6,2],[251,6,1.5],[230,128,3],[220,128,1],[190,128,1.6]];
  for (const [r,n,w] of radii) wheel(c,0,0,r,n,w);
  for (let i = 0; i < 72; i++) {
    c.save(); c.rotate(i*TAU/72);
    rule(c,0,-215,0,i%6 ? -205 : -195,i%6 ? 1.45 : 3.4);
    if (i % 12 === 0) {
      rosette(c,0,-288,15,6);
      for (let j=0;j<9;j++) {
        const length = 36 + Math.cos(j * .71) * 9;
        rule(c,0,-302,0,-302-length,1.3);
        c.rotate(TAU/72);
      }
    }
    c.restore();
  }
  for (let i=0; i<260; i++) {
    const x = (rand()-.5)*731, y = (rand()-.5)*804;
    if (Math.hypot(x,y) > 312) rosette(c,x,y,1.2+rand()*4.4,4);
  }
  c.save(); c.translate(0,15); tree(c,1.03); c.restore();
  if (catalogue) {
    c.textAlign='center';
    c.fillStyle='#ff00ff';
    for(const l of titleLines) {
      c.font=l.font;
      c.fillText(l.text,0,l.y,l.max);
    }
    c.fillStyle='#ff0000';
    for (const s of [-1,1]) {
      rule(c,-228,533*s,228,533*s,2);
      rosette(c,0,559*s,13,4);
    }
  } else {
    for (const s of [-1,1]) {
      rosette(c,0,482*s,38,8);
      rule(c,-175,482*s,-56,482*s,2);
      rule(c,175,482*s,56,482*s,2);
    }
  }
  // The unused blue channel of the ordinary board carries the
  // Catalogue's reverse. No new sampler or texture allocation.
  if(!catalogue)wellDie(c);
  return print(c);
}
