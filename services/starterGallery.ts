// The Crimson Hexagon: twelve finished trees on the shelves of a new Library.
// They arrive once, as ordinary saved books a reader can annotate, move or
// delete, and an erased one stays erased. scripts/buildStarterGallery.mjs
// binds the file.
export const STARTER_FILE='/library/crimson-hexagon.json';
export const STARTER_BOOK='hexagon-';
const SHELVED='babel.library.starter';

export function starterShelved(){
  try{return localStorage.getItem(SHELVED)==='1';}catch{return false;}
}

export async function shelveStarter(){
  const response=await fetch(STARTER_FILE,{signal:AbortSignal.timeout(10_000)});
  if(!response.ok)throw new Error(`The Crimson Hexagon did not load (${response.status}).`);
  const {restore}=await import('./treeBankStore.ts');
  await restore(await response.text(),false);
  try{localStorage.setItem(SHELVED,'1');}catch{ /* Existing books are skipped next time. */ }
}
