import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { IDBFactory } from 'fake-indexeddb';
import { deflateSync, inflateSync } from 'fflate';
import { createTreeBankStore } from '../services/treeBankStore.ts';
import { shareFile } from '../services/libraryFiles.ts';
import { shareTree, shareFragment, openFragment } from '../services/libraryShare.ts';
import { attribution } from '../components/library/credit.ts';
import { prepareReplay } from '../replay/prepareReplay.ts';
import { normalizeParseBundle } from '../server/babelParser/parseNormalization.js';
import { backupDue, changedLibrary, forgetfulBrowser, requestedFullBackup, sawBackups } from '../services/libraryStorage.ts';

const sentence='What did Mia see?';
const load=async file=>JSON.parse(await readFile(new URL('../fixtures/'+file+'.json',import.meta.url),'utf8'));
const saved=await load('normalized/what-did-mia-see.xbar');
const source=JSON.parse(JSON.stringify(normalizeParseBundle({
  analyses:[{derivationStages:saved.analyses[0].derivationStages}],
},'minimalism',sentence,'gpt',true)));
const original=source.analyses[0];
const analysis={...original,provenance:{provider:'private provider',timestamp:'2026-12-22T09:41:07.000Z'},review:'do not share'};
const input={
  entry:{sentence,framework:'minimalism',title:'private title',note:'private margin',id:'private id',gallery:'private gallery'},
  bundle:{...source,sentence,generationRecord:{timing:'private timing'},ambiguityNote:'private explanation',
    rawModelOutput:'private output',modelUsed:'Claude Opus 5.6',analyses:[{tree:{label:'private alternative'}},analysis]},
};
const tree=shareTree(input,1);
const fragment=await shareFragment(tree);
const compressed=hash=>Buffer.from(hash.split('.')[2],'base64url');

test('a share contains the selected analysis alone, including its full Replay',async()=>{
  assert.match(fragment,/^#tree=1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]+$/);
  const raw=new TextDecoder().decode(inflateSync(compressed(fragment)));
  assert.doesNotMatch(raw,/private|do not share|rawModelOutput|provenance|09:41/);
  const share=await openFragment(fragment);
  assert.deepEqual(share,tree);
  assert.equal(share.bundle.analyses.length,1);
  assert.equal(share.bundle.ambiguityDetected,false);
  assert.equal(share.activeParseIndex,0);
  const actual=share.bundle.analyses[0];
  assert.deepEqual(actual.derivationStages,original.derivationStages);
  assert.deepEqual(actual.finalForest,original.finalForest);
  const playback=(a,b)=>prepareReplay({sentence,inputTokens:b.inputTokens,derivationStages:a.derivationStages,includePlayback:true}).playbackSteps;
  assert.deepEqual(playback(actual,share.bundle),playback(original,source));
  assert.equal(input.bundle.analyses[1].review,'do not share');
});

test('sharing keeps lexical IDs, free relation roles, realization groups and Unicode in older or new trees',async()=>{
  const token='昨日';
  const word={word:token,label:'副詞',id:'y',children:[],tokenIndex:0,surfaceSpan:[0,1],silent:false};
  const stage={statement:'A state',stageRecord:'אני כאן',relations:[{
    relation:'New relation',anchors:{'next role':['y']},values:{label:'α'},priorAnchors:{target:'x'},
  }],workspaceForest:[word],realizations:[{nodeIds:['y'],tokenIndices:[0]}]};
  for(const selected of [{tree:word},{finalForest:[word],derivationStages:[stage]}]){
    const value=shareTree({entry:{framework:'xbar',sentence:token},bundle:{analyses:[selected],inputTokens:[token]}},0);
    assert.deepEqual((await openFragment(await shareFragment(value))).bundle.analyses[0],selected);
  }
});

test('a shared file imports independently with no private records, previews, titles or galleries',async()=>{
  const text=await shareFile(tree);
  assert.doesNotMatch(text,/private|do not share|rawModelOutput|09:41/);
  const bank=createTreeBankStore(new IDBFactory(),'recipient');
  assert.deepEqual(await bank.restore(text),{added:1,skipped:0});
  assert.deepEqual(await bank.restore(text),{added:0,skipped:1});
  const {entries:[copy],galleries}=await bank.library();
  assert.deepEqual([copy.title,copy.note,copy.gallery,galleries],['','',null,[]]);
  assert.deepEqual((await bank.loadTreeBankEntry(copy.id)).bundle,tree.bundle);
});

test('a broken or overlarge link is rejected, and a long analysis can still travel by file',async()=>{
  const pack=async value=>{
    const bytes=deflateSync(new TextEncoder().encode(JSON.stringify(value)));
    const hash=Buffer.from(await crypto.subtle.digest('SHA-256',bytes)).subarray(0,12).toString('base64url');
    return '#tree=1.'+hash+'.'+Buffer.from(bytes).toString('base64url');
  };
  const raw=JSON.parse(new TextDecoder().decode(inflateSync(compressed(fragment))));
  const huge={...raw,sentence:'a'.repeat(2*1024*1024)};
  const long=shareTree({entry:huge,bundle:tree.bundle},0);
  assert.equal(await shareFragment(long),null);
  assert.ok((await shareFile(long)).length>huge.sentence.length);
  for(const hash of [fragment.slice(0,-9),fragment.replace('1.','2.'),fragment+'.',fragment+'!!',
    fragment+'a'.repeat(140000),await pack(huge),await pack({...raw,analysis:{tree:{label:'TP',children:[[]]}}}),
    await pack({...raw,framework:'unknown'}),await pack({...raw,analysis:{}})]){
    await assert.rejects(openFragment(hash),/link/);
  }
});

test('the file and link each project the chosen analysis even when called with a full saved bundle',async()=>{
  const work={...input.entry,bundle:input.bundle,activeParseIndex:1,createdAt:'private date'};
  const shared=await openFragment(await shareFragment(work));
  assert.deepEqual(shared,tree);
  const file=await shareFile(work);
  assert.doesNotMatch(file,/private|do not share|rawModelOutput|09:41/);
  const bank=createTreeBankStore(new IDBFactory(),'only the chosen analysis');
  await bank.restore(file);
  const [copy]=(await bank.library()).entries;
  assert.deepEqual((await bank.loadTreeBankEntry(copy.id)).bundle,tree.bundle);
});

test('a shared tree keeps the model that wrote it and the day it answered, by link and by file',async()=>{
  const credit=({bundle},createdAt='')=>attribution({entry:{activeParseIndex:0,createdAt},bundle});
  const received=await openFragment(fragment);
  assert.deepEqual([credit(received).byline,credit(received).date],['Generated by Claude Opus 5.6','22 December 2026']);
  const bank=createTreeBankStore(new IDBFactory(),'credited');
  await bank.restore(await shareFile(tree));
  const [copy]=(await bank.library()).entries;
  assert.equal(credit(await bank.loadTreeBankEntry(copy.id)).byline,'Generated by Claude Opus 5.6');
  // Links made before the credit travelled still open.
  const bare={...tree,bundle:{sentence,analyses:[original],ambiguityDetected:false,inputTokens:source.inputTokens}};
  assert.equal(credit(await openFragment(await shareFragment(bare))).model,undefined);
});

const day=86400000;
const books=[{note:''},{note:''},{note:''}];

function browser(t){
  const dates=new Map();
  const clock=Date.UTC(2026,11,14);
  t.mock.timers.enable({apis:['Date'],now:clock});
  globalThis.window={};
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
    getItem:key=>dates.get(key)??null,setItem:(key,value)=>dates.set(key,value),removeItem:key=>dates.delete(key),
  }});
  t.after(()=>{delete globalThis.window;delete globalThis.localStorage;});
  return dates;
}

test('a first note or a third saved tree offers an early backup without storing its contents',t=>{
  const dates=browser(t);
  assert.equal(backupDue(books),false);
  changedLibrary();
  assert.equal(backupDue(books.slice(0,2)),false);
  assert.equal(backupDue([{note:'  '}]),false);
  assert.equal(backupDue([{note:'private note'}]),true);
  assert.equal(backupDue(Array.from({length:12},(_,i)=>({id:'hexagon-'+i,note:'Babel’s own'}))),false);
  assert.equal(backupDue(books),true);
  assert.ok([...dates.values()].every(value=>Number.isFinite(Number(value))));
  sawBackups();
  assert.equal(backupDue(books),false);
  t.mock.timers.tick(7*day);
  assert.equal(backupDue(books),true);
});

test('a browser that deletes unvisited sites offers a backup after the first saved tree',t=>{
  const forgets={
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15':true,
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/140.0 Mobile/15E148 Safari/604.1':true,
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36':false,
    'Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0':false,
  };
  for(const [agent,expected] of Object.entries(forgets))assert.equal(forgetfulBrowser(agent),expected,agent);
  browser(t);
  t.mock.getter(navigator,'userAgent',()=>Object.keys(forgets)[0]);
  assert.equal(backupDue(books),false);
  changedLibrary();
  assert.equal(backupDue([]),false);
  assert.equal(backupDue(books.slice(0,1)),true);
  sawBackups();
  assert.equal(backupDue(books),false);
});

test('a full backup from the mirror postpones the reminder and preserves a later change from another tab',t=>{
  browser(t);
  changedLibrary();
  const started=Date.now();
  t.mock.timers.tick(2*day);
  changedLibrary();
  requestedFullBackup(started);
  assert.equal(backupDue(books),false);
  t.mock.timers.tick(6*day);
  assert.equal(backupDue(books),false);
  t.mock.timers.tick(day);
  assert.equal(backupDue(books),true);
  requestedFullBackup(Date.now());
  t.mock.timers.tick(30*day);
  assert.equal(backupDue(books),false);
  changedLibrary();
  assert.equal(backupDue(books),false,'an existing collection gets a week after the next change');
  t.mock.timers.tick(7*day);
  assert.equal(backupDue(books.slice(0,1)),true);
});

test('a browser that disallows preferences can still change the library',t=>{
  browser(t);
  Object.defineProperty(globalThis,'localStorage',{configurable:true,get(){throw new Error('unavailable');}});
  changedLibrary();
  assert.equal(backupDue(books),false);
  sawBackups();
  requestedFullBackup(Date.now());
});
