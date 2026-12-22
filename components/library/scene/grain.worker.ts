async function bitmap(name:string) {
  const response=await fetch('/library/'+name+'.webp');
  if(!response.ok)throw new Error('Missing library texture');
  // WebGL ignores UNPACK_FLIP_Y for bitmaps. Only the two light
  // maps were generated in the same orientation as their coordinates.
  return createImageBitmap(await response.blob(),name==='light'||name==='bounce'?{}:{imageOrientation:'flipY'});
}

self.onmessage=async ({data}:MessageEvent<string[]>)=>{
  try {
    const maps=await Promise.all(data.map(bitmap));
    self.postMessage({maps},{transfer:maps});
  } catch {
    self.postMessage(null);
  }
};
