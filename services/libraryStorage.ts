import { STARTER_BOOK } from './starterGallery.ts';

// Store only dates outside IndexedDB. A private window may allow saving
// trees while refusing preferences. A reminder must never break a save.
const FIRST='babel.library.firstChange';
const LAST='babel.library.lastChange';
const LATER='babel.library.reminded';
const INTERVAL=7*24*60*60*1000;

export function changedLibrary(){
  if(typeof window==='undefined')return;
  try{
    const now=String(Date.now());
    if(!localStorage.getItem(FIRST))localStorage.setItem(FIRST,now);
    localStorage.setItem(LAST,now);
  }catch{ /* unavailable */ }
}

export function backupDue(shelved:readonly {id?:string;note:string}[]){
  const books=shelved.filter(book=>!book.id?.startsWith(STARTER_BOOK));
  try{
    const first=Number(localStorage.getItem(FIRST));
    const reminded=Number(localStorage.getItem(LATER));
    if(!first)return false;
    // A new collection may already be valuable on its first day. Once
    // the reader has opened Backups, keep the ordinary weekly cadence.
    if(!reminded&&(books.length>=3||books.some(book=>book.note?.trim())))return true;
    return Date.now()-Math.max(first,reminded)>=INTERVAL;
  }catch{return false;}
}

export function sawBackups(){
  try{localStorage.setItem(LATER,String(Date.now()));}catch{ /* unavailable */ }
}

export function requestedFullBackup(started:number){
  try{
    // A download via the mirror bypasses the Backups dialog.
    sawBackups();
    // Another tab may have saved new work after the snapshot was taken.
    const last=Number(localStorage.getItem(LAST));
    if(last>started)localStorage.setItem(FIRST,String(last));
    else localStorage.removeItem(FIRST);
  }catch{ /* unavailable */ }
}
