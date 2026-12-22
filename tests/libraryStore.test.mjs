import assert from 'node:assert/strict';
import test from 'node:test';
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { createTreeBankStore } from '../services/treeBankStore.ts';
import { recordEdit } from '../services/annotations.ts';
import { renameNode } from '../services/annotationEdits.ts';

const stamp = '2026-11-22T08:22:00.000Z';
const input = (id, sentence = 'Mia laughed.') => ({
  id, sentence, framework: 'minimalism', activeParseIndex: 0, createdAt: stamp, updatedAt: stamp,
  view: 'derivation', replayStep: 5,
  bundle: { sentence, ambiguityDetected: false, analyses: [{
    tree: { id: 'y', label: 'vP', word: sentence }, derivationStages: [],
  }] },
});
const db = () => createTreeBankStore(new IDBFactory(), 'books');

test('gallery numbers stay with the room through alphabetical insertions, edits, removal and concurrent moves',async()=>{
  const factory=new IDBFactory();
  const a=createTreeBankStore(factory,'books'),b=createTreeBankStore(factory,'books');
  await a.saveTreeBankEntry(input('a'));
  const first=await a.saveGallery('Raising');
  const other=await b.moveToNewGallery('Agreement',['a']);
  const [x,y]=await Promise.all([a.saveGallery('Scope'),b.saveGallery('Binding')]);
  assert.deepEqual([first.number,other.number],[1,2]);
  assert.deepEqual([x.number,y.number].sort(),[3,4]);
  await b.removeGallery(first.id);
  assert.equal((await a.saveGallery('Movement',other.id)).number,2);
  const view=await b.library();
  assert.deepEqual(view.galleries.map(g=>g.name),['Binding','Movement','Scope']);
  assert.deepEqual(view.galleries.map(g=>g.number),[y.number,2,x.number]);
  assert.equal(view.entries[0].gallery,other.id);
  assert.equal((await b.saveGallery('Adjunction')).number,5);
});

test('gallery numbers are assigned once to earlier rooms, leaving damaged data visible as an issue',async()=>{
  const factory=new IDBFactory();
  await new Promise((resolve,reject)=>{
    const r=factory.open('books',4);
    r.onupgradeneeded=()=>{
      for(const name of ['treeBank','savedWorks','records','previews','bookDetails','syntaxTerms']){
        const store=r.result.createObjectStore(name,{keyPath:'id'});
        if(name==='savedWorks')store.createIndex('updatedAt','updatedAt');
        if(name==='bookDetails')store.createIndex('gallery','gallery');
      }
      const rooms=r.result.createObjectStore('galleries',{keyPath:'id'});
      rooms.add({id:'gallery-a',name:'Raising'});
      rooms.add({id:'gallery-b',name:'Agreement'});
      rooms.add({id:'gallery-c',name:42});
    };
    r.onerror=()=>reject(r.error);
    r.onsuccess=()=>{r.result.close();resolve();};
  });
  const bank=createTreeBankStore(factory,'books');
  const view=await bank.library();
  assert.deepEqual(view.galleries.map(r=>[r.name,r.number]),[['Agreement',1],['Raising',2]]);
  assert.deepEqual(view.issues.map(i=>i.id),['gallery-c']);
  await assert.rejects(bank.backup(),/gallery/i);
  await bank.removeGallery('gallery-c');
  await bank.saveGallery('Alternations','gallery-a');
  const reopened=await createTreeBankStore(factory,'books').library();
  assert.deepEqual(reopened.galleries.map(r=>[r.name,r.number]),[['Agreement',1],['Alternations',2]]);
});

test('gallery numbers stay local while a version-one backup keeps room order and merges without renumbering',async()=>{
  const a=db(),b=db();
  for(const name of ['Raising','Agreement','Control'])await a.saveGallery(name);
  const file=await a.backup();
  const {contents}=JSON.parse(file);
  assert.equal(contents.version,1);
  assert.deepEqual(contents.galleries.map(g=>g.name),['Raising','Agreement','Control']);
  for(const entry of contents.galleries)assert.deepEqual(Object.keys(entry).sort(),['id','name']);
  const local=await b.saveGallery('Agreement');
  await b.saveGallery('Scope');
  await b.restore(file);
  await b.restore(file);
  const {galleries}=await b.library();
  assert.deepEqual(galleries.map(g=>[g.name,g.number]),[['Agreement',1],['Control',4],['Raising',3],['Scope',2]]);
  assert.deepEqual(galleries[0],local);
  const {checksum}=await import('../services/libraryFiles.ts');
  contents.galleries[0].number=1;
  await assert.rejects(b.restore(JSON.stringify({contents,sha256:await checksum(contents)})),/gallery/i);
  assert.deepEqual((await b.library()).galleries,galleries);
});

test('title, note, location and removal belong to a saved copy, never to the shared syntax', async () => {
  const bank = db();
  for (const id of ['a','b']) await bank.saveTreeBankEntry(input(id));
  const first = await bank.loadTreeBankEntry('a');
  const room = await bank.saveGallery('Wh movement');
  await bank.editBooks(['a','b'], { gallery: room.id });
  await bank.editBooks(['a'], { title:'The island', note:'She laughed \n雪' });
  await bank.editBooks(['a','b'], { removed: true });
  const { entries, removed } = await bank.library();
  assert.equal(entries.length, 0);
  assert.equal(removed.length, 2);
  assert.equal(removed.find(e=>e.id==='a').title,'The island');
  assert.equal(removed.find(e=>e.id==='b').title, '');
  await bank.editBooks(['a'], { removed: false });
  assert.deepEqual(await bank.loadTreeBankEntry('a'), first);
  assert.equal((await bank.library()).entries[0].note, 'She laughed \n雪');
  await bank.removeGallery(room.id);
  assert.equal((await bank.library()).entries[0].gallery, null);
  await bank.removeTreeBankEntry('a');
  await bank.saveTreeBankEntry(input('a'));
  assert.equal((await bank.library()).entries[0].note, '');
});

test('books deleted together keep catalogue order even when the writes land at different times',async t=>{
  const bank=db();
  for(const id of ['a','b','c'])await bank.saveTreeBankEntry(input(id));
  t.mock.timers.enable({apis:['Date'],now:Date.parse(stamp)});
  const put=IDBObjectStore.prototype.put;
  t.mock.method(IDBObjectStore.prototype,'put',function(...args){
    if(this.name==='bookDetails')t.mock.timers.tick(2);
    return put.apply(this,args);
  });
  await bank.editBooks(['a','b'],{removed:true});
  await bank.editBooks(['c'],{removed:true});
  assert.deepEqual((await bank.library()).removed.map(book=>book.id),['c','a','b']);
});

test('a stale folder or missing selection aborts every edit and simultaneous changes preserve other fields', async () => {
  const f=new IDBFactory(), a=createTreeBankStore(f), b=createTreeBankStore(f);
  await a.saveTreeBankEntry(input('one'));
  await assert.rejects(a.editBooks(['one','stale'],{removed:true}),/not found|no longer/);
  assert.equal((await a.library()).entries.length,1);
  const room=await a.saveGallery('Syntax');
  await assert.rejects(b.saveGallery('  syntax  '),/already/);
  for(const name of ['All trees',' ALL  ','recently deleted','all TREES']){
    await assert.rejects(b.saveGallery(name),/already/);
  }
  await b.removeGallery(room.id);
  await assert.rejects(a.editBooks(['one'],{gallery:room.id}),/gallery/i);
  await Promise.all([a.editBooks(['one'],{title:'Title'}), b.editBooks(['one'],{note:'Note'})]);
  const [book]=(await a.library()).entries;
  assert.deepEqual([book.title,book.note],['Title','Note']);
});

test('Create & move is one commit, including a selection deleted or erased in another tab',async()=>{
  const factory=new IDBFactory(),a=createTreeBankStore(factory),b=createTreeBankStore(factory);
  for(const id of ['one','two','three'])await a.saveTreeBankEntry(input(id));
  await a.editBooks(['one'],{note:'Private note',title:'Question'});
  await b.editBooks(['three'],{removed:true});
  await b.removeTreeBankEntry('two');
  const original=await a.library();
  let notifications=0;
  const stop=a.subscribeTreeBankChanges(()=>notifications++);
  for(const id of ['two','three']){
    await assert.rejects(a.moveToNewGallery('Raising',['one',id]),/not found|removed|no longer/i);
    assert.deepEqual(await b.library(),original);
  }
  assert.equal(notifications,0);
  const group=await a.moveToNewGallery('Raising',['one','one']);
  const after=await b.library();
  assert.deepEqual(after.galleries,[group]);
  assert.deepEqual(after.entries,[{...original.entries[0],gallery:group.id}]);
  assert.equal(notifications,1);
  await assert.rejects(a.moveToNewGallery(' raising ',['one']),/already/);
  await assert.rejects(a.moveToNewGallery('Empty',[]),/choose|select/i);
  assert.deepEqual(await b.library(),after);
  assert.equal(notifications,1);
  stop();
});

test('editing one inscription detects a competing draft without blocking independent fields',async()=>{
  const factory=new IDBFactory(),a=createTreeBankStore(factory),b=createTreeBankStore(factory);
  await a.saveTreeBankEntry(input('one'));
  await a.editBooks(['one'],{note:'Draft A'},{field:'note',value:''});
  await b.editBooks(['one'],{title:'Title B'},{field:'title',value:''});
  await assert.rejects(b.editBooks(['one'],{note:'Draft B'},{field:'note',value:''}),
    err=>err.current==='Draft A'&&/changed/.test(err.message));
  const read=async()=>(await b.library()).entries[0];
  assert.equal((await read()).note,'Draft A');
  await a.editBooks(['one'],{note:'Second version'});
  await assert.rejects(b.editBooks(['one'],{note:'Draft B'},{field:'note',value:'Draft A'}),/changed/);
  await b.editBooks(['one'],{note:'Draft B'},{field:'note',value:'Second version'});
  assert.equal((await read()).note,'Draft B');
  assert.equal((await read()).title,'Title B');
});

test('a pending note cannot be saved to a different analysis restored at the same address',async()=>{
  const factory=new IDBFactory(),writer=createTreeBankStore(factory),other=createTreeBankStore(factory);
  await writer.saveTreeBankEntry(input('one'));
  const [book]=(await writer.library()).entries;
  await other.removeTreeBankEntry(book.id);
  const replacement=input('one');
  replacement.bundle.analyses[0].tree.label='TP';
  await other.saveTreeBankEntry(replacement);
  await assert.rejects(writer.editBooks([book.id],{note:'Pending'},{field:'note',value:'',book}),/changed|replaced/);
  assert.equal((await writer.library()).entries[0].note,'');
});

test('an erase confirmation is valid only for the discarded copy the reader saw',async()=>{
  const factory=new IDBFactory(),reader=createTreeBankStore(factory),other=createTreeBankStore(factory);
  await reader.saveTreeBankEntry(input('one'));
  await reader.editBooks(['one'],{title:'Raising',note:'Lower copy',removed:true});
  const [discarded]=(await reader.library()).removed;
  await other.editBooks(['one'],{removed:false});
  const restored=await reader.library();
  await assert.rejects(reader.removeTreeBankEntry('one',discarded),/restored|changed/);
  assert.deepEqual(await other.library(),restored);
  await other.editBooks(['one'],{note:'New note',removed:true});
  const later=await reader.library();
  await assert.rejects(reader.removeTreeBankEntry('one',{...later.removed[0],note:discarded.note}),/changed/);
  assert.deepEqual(await other.library(),later);
  await reader.removeTreeBankEntry('one',later.removed[0]);
  assert.equal((await other.library()).removed.length,0);
});

test('a verified file recovers a fresh library including notes, empty galleries and the saved Replay step', async () => {
  const a=db(), b=db();
  const group=await a.saveGallery('Wh movement');
  await a.saveGallery('Empty gallery');
  for(const id of ['a','b','c'])await a.saveTreeBankEntry(input(id));
  await a.editBooks(['a','b'],{gallery:group.id});
  await a.editBooks(['b'],{title:'B',note:'<b>Plain text</b>'});
  await a.editBooks(['c'],{removed:true});
  const file=await a.backup();
  assert.deepEqual(await b.restore(file),{added:3,skipped:0});
  assert.deepEqual(await a.library(),await b.library());
  assert.deepEqual(await a.loadTreeBankEntry('b'),await b.loadTreeBankEntry('b'));
  await b.editBooks(['a'],{title:'Keep local'});
  assert.deepEqual(await b.restore(file),{added:0,skipped:3});
  assert.equal((await b.library()).entries.find(e=>e.id==='a').title,'Keep local');
  const c=db();
  assert.deepEqual(await c.restore(await b.backup({ids:['a']})),{added:1,skipped:0});
  assert.equal((await c.library()).galleries.length,1);
  const d=db();
  assert.deepEqual(await d.restore(await b.backup({gallery:group.id})),{added:2,skipped:0});
  assert.equal((await d.library()).removed.length,0);
});

test('bad hashes and truncated files leave the receiving library untouched', async () => {
  const a=db(), b=db();
  await a.saveGallery('New');
  await a.saveTreeBankEntry(input('a'));
  await b.saveTreeBankEntry(input('b','Other text.'));
  const file=await a.backup(), before=await b.library();
  await assert.rejects(b.restore(file.replace('Mia','Nia')),/integrity/i);
  await assert.rejects(b.restore(file.slice(0,-16)));
  assert.deepEqual(await b.library(),before);
  assert.deepEqual((await b.loadTreeBankEntry('b')).bundle,input('b','Other text.').bundle);
});

test('a backup made before a copy was edited still recovers an erased book, and keeps both versions of the copy', async () => {
  const bank=db();
  const tree={id:'clause',label:'TP',word:'Mia laughed.'};
  const original=input('original');
  original.bundle.analyses=[{tree,derivationStages:[{statement:'Build TP.',stageRecord:'TP.',workspaceForest:[tree],relations:[]}]}];
  original.replayStep=null;
  await bank.saveTreeBankEntry(original);
  await bank.saveTreeBankEntry(input('erased'));
  const copy=await bank.copyAndEdit('original');
  await bank.editBooks([copy.id],{note:'Before'});
  const file=await bank.backup();
  const opened=await bank.loadTreeBankEntry(copy.id), reading=opened.bundle.analyses[0];
  await bank.saveAnnotation(opened,0,recordEdit(reading,renameNode(reading,0,'clause','label','CP'),'Rename'),0);
  await bank.removeTreeBankEntry('erased');
  assert.deepEqual(await bank.restore(file),{added:2,skipped:1});
  const {entries}=await bank.library();
  assert.ok(entries.some(e=>e.id==='erased'),'the erased book is back');
  const label=async id=>(await bank.loadTreeBankEntry(id)).bundle.analyses[0].derivationStages[0].workspaceForest[0].label;
  const earlier=entries.find(e=>e.id.startsWith(copy.id+'-'));
  assert.deepEqual([await label(copy.id),await label(earlier.id)],['CP','TP']);
  assert.equal(earlier.note,'Before');
  assert.deepEqual(await bank.restore(file),{added:0,skipped:3},'a second import adds nothing');
  // Editing the version that came in does not bring it in a third time.
  const second=await bank.loadTreeBankEntry(earlier.id), again=second.bundle.analyses[0];
  await bank.saveAnnotation(second,0,recordEdit(again,renameNode(again,0,'clause','label','DP'),'Rename'),0);
  assert.deepEqual(await bank.restore(file),{added:0,skipped:3});
});

test('one damaged book is left out of a backup, and the rest are saved', async () => {
  const factory=new IDBFactory(), bank=createTreeBankStore(factory,'books');
  await bank.saveTreeBankEntry(input('good'));
  await bank.saveTreeBankEntry(input('bad','Mia left.'));
  await bank.editBooks(['bad'],{note:'Its note'});
  await new Promise(resolve=>{
    const open=factory.open('books');
    open.onsuccess=()=>{
      const tx=open.result.transaction('savedWorks','readwrite'), works=tx.objectStore('savedWorks');
      works.get('bad').onsuccess=({target})=>works.put({...target.result,stageCounts:[99]});
      tx.oncomplete=()=>{open.result.close();resolve();};
    };
  });
  let missing=0;
  const file=await bank.backup(undefined,books=>{missing=books;});
  assert.equal(missing,1);
  const elsewhere=db();
  assert.deepEqual(await elsewhere.restore(file),{added:1,skipped:0});
  assert.equal((await elsewhere.library()).entries[0].id,'good');
  await assert.rejects(bank.backup({ids:['bad']}),/integrity|Invalid/i,'a file of nothing is refused');
});

test('keeping a facsimile gives it its own blank note, preserving the original analysis and Replay', async () => {
  const bank=db(), room=await bank.saveGallery('Passives');
  await bank.saveTreeBankEntry({...input('original'),kept:true,treeSnapshotDataUrl:'data:image/png;base64,YQ=='});
  await bank.editBooks(['original'],{gallery:room.id,title:'Passive subject',note:'Only in this copy'});
  const saved=await bank.loadTreeBankEntry('original');
  const copy=await bank.copyTreeBankEntry('original');
  assert.notEqual(copy.id,'original');
  const {entries}=await bank.library();
  assert.equal(entries.length,2);
  const fresh=entries.find(e=>e.id===copy.id);
  assert.deepEqual([fresh.title,fresh.note,fresh.gallery,fresh.kept],['Copy of Passive subject','',room.id,false]);
  const opened=await bank.loadTreeBankEntry(copy.id);
  assert.deepEqual(opened.bundle,saved.bundle);
  assert.equal(opened.replayStep,5);
  assert.equal(opened.entry.previewId,saved.entry.previewId);
  await bank.editBooks([copy.id],{note:'New argument',title:'A different reading'});
  assert.deepEqual(await bank.loadTreeBankEntry('original'),saved);
  assert.equal((await bank.library()).entries.find(e=>e.id==='original').note,'Only in this copy');
  await bank.removeTreeBankEntry('original');
  assert.deepEqual(await bank.loadTreeBankEntry(copy.id),opened);
  assert.equal(await bank.readTreeBankPreview(fresh.previewId),'data:image/png;base64,YQ==');
});

test('copying one reading keeps its derivation through backup without borrowing the other reading’s frame or preview', async () => {
  const bank=db(), original=input('original');
  original.bundle.ambiguityDetected=true;
  original.bundle.ambiguityNote='Two possible attachments.';
  original.bundle.modelUsed='Source model';
  const tree={id:'clause',label:'TP',word:original.sentence};
  const alternative={tree,derivationStages:[{statement:'Raise the subject.',stageRecord:'TP.',
    workspaceForest:[tree],relations:[]}]};
  original.bundle.analyses.push(alternative);
  await bank.saveTreeBankEntry({...original,treeSnapshotDataUrl:'data:image/png;base64,YQ=='});
  await bank.editBooks(['original'],{title:'Attachment',note:'Private note'});
  const before=await bank.loadTreeBankEntry('original');
  const copy=await bank.copyTreeBankEntry('original',1);
  const opened=await bank.loadTreeBankEntry(copy.id);
  assert.deepEqual(opened.bundle.analyses,[alternative]);
  assert.equal(opened.bundle.modelUsed,'Source model');
  assert.equal(opened.bundle.ambiguityDetected,false);
  assert.equal(opened.bundle.ambiguityNote,undefined);
  assert.equal(opened.entry.activeParseIndex,0);
  assert.equal(opened.entry.stageCount,1);
  assert.equal(opened.replayStep,null);
  assert.equal(opened.entry.previewId,undefined);
  assert.deepEqual(await bank.loadTreeBankEntry('original'),before);
  const book=(await bank.library()).entries.find(e=>e.id===copy.id);
  assert.match(book.title,/Parse 2.*Attachment/);
  assert.equal(book.note,'');
  const elsewhere=db();
  await elsewhere.restore(await bank.backup({ids:[copy.id]}));
  assert.deepEqual(await elsewhere.loadTreeBankEntry(copy.id),opened);
  const same=await bank.copyTreeBankEntry('original',0);
  const first=await bank.loadTreeBankEntry(same.id);
  assert.deepEqual(first.bundle.analyses,[original.bundle.analyses[0]]);
  assert.equal(first.replayStep,5);
  assert.equal(first.entry.previewId,before.entry.previewId);
  const complete=await bank.copyTreeBankEntry('original');
  assert.deepEqual((await bank.loadTreeBankEntry(complete.id)).bundle,original.bundle);
});

test('a version-one original can be copied at another reading or in full with its saved choice',async()=>{
  const bank=db(), legacy=input('legacy');
  legacy.bundle.analyses.push({tree:{id:'s',label:'S',word:legacy.sentence}});
  legacy.activeParseIndex=1;
  const {contents}=JSON.parse(await bank.backup());
  const {checksum}=await import('../services/libraryFiles.ts');
  contents.legacy=[legacy];
  await bank.restore(JSON.stringify({contents,sha256:await checksum(contents)}));
  const source=await bank.loadTreeBankEntry('legacy');
  const single=await bank.copyTreeBankEntry(source,0);
  assert.deepEqual((await bank.loadTreeBankEntry(single.id)).bundle.analyses,[legacy.bundle.analyses[0]]);
  const whole=await bank.copyTreeBankEntry(source);
  assert.equal(whole.activeParseIndex,1);
  assert.deepEqual((await bank.loadTreeBankEntry(whole.id)).bundle,legacy.bundle);
});

test('a copy rejects a missing analysis or a replacement book at the same address',async()=>{
  const bank=db();
  await bank.saveTreeBankEntry(input('source'));
  const first=await bank.loadTreeBankEntry('source');
  await assert.rejects(bank.copyTreeBankEntry('source',1),/analysis/i);
  await bank.removeTreeBankEntry('source');
  await bank.saveTreeBankEntry(input('source','Mia left.'));
  await assert.rejects(bank.copyTreeBankEntry(first,0),/changed/i);
  assert.deepEqual((await bank.library()).entries.map(e=>e.sentence),['Mia left.']);
});

test('a removed or missing volume leaves no half-written facsimile', async () => {
  const bank=db();
  await bank.saveTreeBankEntry(input('source'));
  await bank.editBooks(['source'],{removed:true});
  await assert.rejects(bank.copyTreeBankEntry('source'),/removed|no longer|not found/i);
  await assert.rejects(bank.copyTreeBankEntry('missing'),/not found/i);
  const {entries,removed}=await bank.library();
  assert.equal(entries.length,0);
  assert.equal(removed.length,1);
});

test('a second import tolerates a local star change and keeps a different work beside the local one',async()=>{
  const original=db(),destination=db();
  await original.saveTreeBankEntry(input('local'));
  const file=await original.backup();
  await destination.restore(file);
  await destination.setTreeBankEntryKept('local',true);
  await destination.editBooks(['local'],{note:'Local annotation'});
  assert.deepEqual(await destination.restore(file),{added:0,skipped:1});
  const [local]=(await destination.library()).entries;
  assert.equal(local.kept,true);
  assert.equal(local.note,'Local annotation');
  const other=db();
  await other.saveTreeBankEntry({...input('local'),replayStep:2,kept:true});
  assert.deepEqual(await destination.restore(await other.backup()),{added:1,skipped:0});
  assert.equal((await destination.loadTreeBankEntry('local')).replayStep,5);
});

test('the erase confirmation cannot apply to different syntax with identical details and removal time',async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.parse(stamp)});
  const factory=new IDBFactory(),reader=createTreeBankStore(factory),other=createTreeBankStore(factory);
  await reader.saveTreeBankEntry(input('one'));
  await reader.editBooks(['one'],{removed:true});
  const [confirmation]=(await reader.library()).removed;
  await other.removeTreeBankEntry('one');
  await other.saveTreeBankEntry(input('one','Mia walked.'));
  await other.editBooks(['one'],{removed:true});
  const [replacement]=(await other.library()).removed;
  assert.equal(confirmation.removedAt,replacement.removedAt);
  assert.notEqual(confirmation.workHash,replacement.workHash);
  await assert.rejects(reader.removeTreeBankEntry('one',confirmation),/changed|replaced/);
  assert.deepEqual((await other.library()).removed,[replacement]);
  assert.equal((await other.loadTreeBankEntry('one')).entry.sentence,'Mia walked.');
});

test('the last copy takes its search terms with it, even if a search finishes after erasure',async()=>{
  const factory=new IDBFactory(),a=createTreeBankStore(factory),b=createTreeBankStore(factory);
  const save=input('original');
  await a.saveTreeBankEntry(save);
  const copy=await b.copyTreeBankEntry('original');
  const before=await a.backup();
  const key=JSON.parse(before).contents.works[0].analysisIds[0];
  const terms=new Map([[key,[['Node','vP']]]]);
  assert.equal((await a.readSyntax([key])).size,0,'a save alone need not build a vocabulary');
  await a.rememberSyntax(terms);
  assert.deepEqual(await b.readSyntax([key]),terms);
  assert.deepEqual(JSON.parse(await a.backup()),JSON.parse(before));
  await b.removeTreeBankEntry('original');
  assert.deepEqual(await a.readSyntax([key]),terms);
  await b.removeTreeBankEntry(copy.id);
  assert.equal((await a.readSyntax([key])).size,0);
  await a.rememberSyntax(terms);
  assert.equal((await b.readSyntax([key])).size,0,'late writes must not leave orphaned labels');
});

test('a cold Catalogue batch reads shared content once and isolates damaged or missing books',async t=>{
  const bank=db();
  const saves=['a','b','c'].map(id=>input(id));
  for(const work of saves)await bank.saveTreeBankEntry(work);
  const get=IDBObjectStore.prototype.get,reads=[],transactions=new Set();
  t.mock.method(IDBObjectStore.prototype,'get',function(key){
    if(this.name==='savedWorks')transactions.add(this.transaction);
    if(this.name==='records')reads.push(key);
    return get.call(this,key);
  });
  const results=await bank.loadTreeBankBatch(['b','gone','a','c']);
  assert.equal(transactions.size,1);
  assert.equal(reads.length,2,'one analysis and one context');
  assert.deepEqual(results.map(r=>r.status==='fulfilled'?r.value.entry.id:r.status),['b','rejected','a','c']);
  assert.deepEqual(results[2].value.bundle,saves[0].bundle);
});

test('a full disk cannot spoil a verified search, the save or its backup',async t=>{
  const bank=db();
  await bank.saveTreeBankEntry(input('a'));
  const before=await bank.backup();
  const key=JSON.parse(before).contents.works[0].analysisIds[0];
  const put=IDBObjectStore.prototype.put;
  t.mock.method(IDBObjectStore.prototype,'put',function(...args){
    if(this.name==='syntaxTerms')throw new DOMException('Storage quota exceeded','QuotaExceededError');
    return put.apply(this,args);
  });
  await bank.rememberSyntax(new Map([[key,[['Node','vP']]]]));
  assert.equal((await bank.readSyntax([key])).size,0);
  assert.equal(await bank.backup(),before);
  assert.deepEqual((await bank.loadTreeBankEntry('a')).bundle,input('a').bundle);
});
