import { STEP_DELAY_MS } from '../../replay/playbackFormatting.ts';
import { animateReplayCamera, CAMERA_GLIDE_MS } from '../replayCameraMotion.ts';
import { paint, place, png, raster, serialize, type Drawing } from './printDrawing.ts';
import { checkCancelled } from './cancellation.ts';

export type Format='PNG'|'SVG'|'ZIP'|'GIF'|'MP4';
export const single=(format:Format)=>format==='PNG'||format==='SVG';
type Frames=(index:number)=>Promise<Drawing>;

export async function still(frame:SVGSVGElement,format:Format){
  if(format==='SVG')return new Blob([await serialize(frame,true)],{type:'image/svg+xml;charset=utf-8'});
  const {context,canvas}=raster(3840);
  await paint(frame,context);
  return png(canvas);
}

interface Writer{
  add:(index:number,ms:number)=>Promise<void>;
  finish:()=>Promise<Blob>;
  cancel:()=>void|Promise<void>;
}
async function images(canvas:HTMLCanvasElement):Promise<Writer>{
  const {Zip,ZipPassThrough}=await import('fflate');
  const chunks:BlobPart[]=[];
  const zip=new Zip((error,chunk)=>{
    if(error)throw error;
    chunks.push(chunk);
  });
  return {
    async add(index){
      const frame=new ZipPassThrough('Babel-'+String(index+1).padStart(4,'0')+'.png');
      zip.add(frame);
      frame.push(new Uint8Array(await (await png(canvas)).arrayBuffer()),true);
    },
    async finish(){zip.end();return new Blob(chunks,{type:'application/zip'});},
    cancel(){zip.terminate();},
  };
}

async function animated(context:CanvasRenderingContext2D):Promise<Writer>{
  const {GIFEncoder,quantize,applyPalette}=await import('gifenc');
  const gif=GIFEncoder();
  const {width,height}=context.canvas;
  return {
    async add(_,delay){
      const {data}=context.getImageData(0,0,width,height);
      const palette=quantize(data,256);
      gif.writeFrame(applyPalette(data,palette),width,height,{palette,delay,repeat:0});
    },
    async finish(){gif.finish();return new Blob([gif.bytes()],{type:'image/gif'});},
    cancel(){gif.reset();},
  };
}

async function video(canvas:HTMLCanvasElement):Promise<Writer>{
  const unavailable='This browser can’t encode MP4. Choose GIF or PNG frames.';
  if(typeof VideoEncoder==='undefined')throw new Error(unavailable);
  const {BufferTarget,CanvasSource,Mp4OutputFormat,Output,canEncodeVideo,QUALITY_HIGH}=await import('mediabunny');
  for(const codec of ['avc','hevc','vp9','av1'] as const){
    if(!await canEncodeVideo(codec,{width:canvas.width,height:canvas.height,quality:QUALITY_HIGH}))continue;
    const output=new Output({format:new Mp4OutputFormat({fastStart:'in-memory'}),target:new BufferTarget()});
    const source=new CanvasSource(canvas,{codec,quality:QUALITY_HIGH});
    output.addVideoTrack(source);
    await output.start();
    let t=0;
    return {
      async add(_,ms){await source.add(t/1000,ms/1000);t+=ms;},
      async finish(){await output.finalize();return new Blob([output.target.buffer!],{type:'video/mp4'});},
      cancel(){return output.cancel();},
    };
  }
  throw new Error(unavailable);
}

// Sample the real camera motion at 25 fps, an exact number of GIF
// centiseconds. The syntax itself stays fixed on each painted plate.
async function pan({svg,move}:Drawing,write:(ms:number)=>Promise<void>){
  if(!move)return 0;
  let tick:((time:number)=>void)|undefined,elapsed=0;
  animateReplayCamera(move.from,move.to,CAMERA_GLIDE_MS,pose=>place(svg,pose),()=>{tick=undefined;},{
    now:()=>0,request:next=>{tick=next;return 1;},cancel:()=>{tick=undefined;},
  });
  while(tick){
    await write(40);
    tick(elapsed+=40);
  }
  return elapsed;
}

// Every step keeps Replay's timing. The extra final beat leaves time
// to read the complete tree. The archive contains only settled prints.
export async function sequence(format:Format,count:number,frame:Frames,signal:AbortSignal,progress:(count:number)=>void){
  const {canvas,context}=raster(format==='GIF'?1280:1920,format==='GIF');
  const writer=await (format==='ZIP'?images(canvas):format==='GIF'?animated(context):video(canvas));
  try{
    for(let i=0;i<count;i++){
      checkCancelled(signal);
      const next=await frame(i);
      async function write(ms:number){
        checkCancelled(signal);
        await paint(next.svg,context);
        checkCancelled(signal);
        await writer.add(i,ms);
      }
      const moving=i&&format!=='ZIP'?await pan(next,write):0;
      await write(STEP_DELAY_MS*(i===count-1?2:1)-moving);
      if(!signal.aborted)progress(i+1);
    }
    checkCancelled(signal);
    return await writer.finish();
  }catch(error){
    await writer.cancel();
    throw error;
  }finally{
    canvas.width=canvas.height=0;
  }
}
