import { titleOf, type Book } from '../../services/libraryShelf.ts';
import { fitLine } from './printLine.ts';
import { bookFace, printImage } from './printFonts.ts';

// The actual plate from the open book becomes ink on the two moving
// surfaces in the recess. Only the original carries the reader's note.
export async function facsimile(book:Book,plate:SVGSVGElement) {
  const page=document.createElement('canvas');
  page.width=1800;
  page.height=1392;
  const pen=page.getContext('2d')!;
  pen.fillStyle='#fff';
  pen.fillRect(0,0,page.width,page.height);
  pen.fillStyle='#754b23';
  pen.strokeStyle='#936541';
  pen.lineWidth=2;
  pen.font='italic 39px '+bookFace;
  for (const offset of [0,900]) {
    const left=offset+73,right=offset+827;
    pen.textAlign=offset?'left':'right';
    pen.fillText(offset?'Syntax Trees':'The Library of Babel',offset?left:right,86);
    pen.beginPath();
    pen.moveTo(left,112);
    pen.lineTo(right,112);
    pen.stroke();
    pen.textAlign='center';
    pen.fillText(offset?'2':'1',offset+450,1317);
  }

  const type=(str:string,x:number,y:number,width:number)=>{
    // Trim for the pocket-size heading without condensing a long sentence.
    const text=str.replace(/\s+/g,' ').trim();
    const sample=document.createElement('bdi');
    sample.dir='auto';
    sample.textContent=text;
    sample.hidden=true;
    document.body.append(sample);
    const rtl=getComputedStyle(sample).direction==='rtl';
    sample.remove();
    pen.save();
    pen.direction=rtl?'rtl':'ltr';
    pen.textAlign='start';
    pen.fillText(fitLine(pen,text,width),rtl?x+width:x,y);
    pen.restore();
  };
  pen.textAlign='left';
  pen.fillStyle='#3b1d0a';
  pen.font='italic 65px '+bookFace;
  type(titleOf(book),72,218,770);
  pen.fillStyle='#875228';
  pen.font='italic 39px '+bookFace;
  const date=new Date(book.updatedAt);
  if(Number.isFinite(+date)) pen.fillText(date.toLocaleDateString('en-GB',{day:'numeric',month:'long',year:'numeric'}),72,1203);
  pen.fillText(book.stageCount+(book.stageCount===1?' stage':' stages'),72,1148);
  // A fleuron repeated at the head of the second page.
  pen.save();
  pen.translate(1350,193);
  pen.fillRect(-180,-1,360,2);
  for(let i=0;i<6;i++){
    pen.rotate(Math.PI/3);
    pen.beginPath();
    pen.ellipse(18,0,23,7,0,0,2*Math.PI);
    pen.fill();
  }
  pen.restore();
  const {width,height}=plate.viewBox.baseVal;
  const scale=Math.min(1620/width,812/height);
  const w=width*scale,h=height*scale;
  const img=await printImage(plate,Math.round(w*1.5),Math.round(h*1.5));
  pen.drawImage(img,900-w/2,674-h/2,w,h);

  if(!book.note)return {book,page,copy:page};
  const copy=document.createElement('canvas');
  copy.width=page.width;
  copy.height=page.height;
  copy.getContext('2d')!.drawImage(page,0,0);
  pen.fillStyle='#eee5ce';
  pen.fillRect(979,1104,733,131);
  pen.fillStyle='#654022';
  type(book.note,1013,1180,664);
  return {book,page,copy};
}
export type Plates=Awaited<ReturnType<typeof facsimile>>;
