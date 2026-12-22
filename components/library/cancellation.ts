// AbortSignal.throwIfAborted came after Babel's minimum Chrome version.
export function checkCancelled(signal?:AbortSignal) {
  if(signal?.aborted)throw new DOMException('Cancelled','AbortError');
}
