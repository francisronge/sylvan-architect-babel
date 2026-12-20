import { Texture } from 'three';
import { checkCancelled } from '../cancellation.ts';

type Decoded={maps:ImageBitmap[]};
type DecodeResult=Decoded|null;
export async function decode(sources:string[],signal?:AbortSignal) {
  checkCancelled(signal);
  const result=await new Promise<DecodeResult>((resolve)=>{
    const worker = new Worker(new URL('./grain.worker.ts', import.meta.url), { type: 'module' });
    function stop(pixels:DecodeResult) {
      signal?.removeEventListener('abort',cancel);
      worker.terminate();
      resolve(pixels);
    }
    function cancel(){stop(null);}
    worker.onmessage=({data})=>stop(data);
    worker.onerror=event=>{event.preventDefault();cancel();};
    worker.onmessageerror=cancel;
    signal?.addEventListener('abort',cancel,{once:true});
    try {worker.postMessage(sources);} catch {cancel();}
  }).catch(()=>null);
  if(signal?.aborted&&result)result.maps.forEach(map=>map.close());
  checkCancelled(signal);
  return result;
}

export function bitmapTexture(pixels:ImageBitmap){
  const texture=new Texture(pixels);
  texture.needsUpdate=true;
  texture.addEventListener('dispose',()=>pixels.close());
  return texture;
}
