import type { ParseBundle, SyntaxNode } from '../../types.ts';
import type { Term } from '../../services/libraryVocabulary.ts';
import { titleOf, type Book } from '../../services/libraryShelf.ts';

// Keep case until we know whether this is a node label. The same query
// may contain ordinary prose, a category like vP and a relation name.
const normalized = (text:string) => text.normalize('NFKC').replace(/[’′]/gu,"'").replace(/[\s_–-]+/gu,' ').trim();

export function searchQuery(text:string) {
  const parts=text.replace(/[“”]/gu,'"').matchAll(/"([^"]*)"?|[^\s"]+/gu);
  return [...new Set(Array.from(parts,m=>normalized(m[1]??m[0])).filter(Boolean))];
}

type Word={kind:Term[0]|'Sentence'|'Analysis'|'Tree note';text:string;key:string;lower:string};

function analysisTerms(parse:ParseBundle['analyses'][number]) {
  const words=new Map<string,Term>();
  function add(kind:Term[0],text?:string) {
    if(typeof text==='string'&&text)words.set(kind+text,[kind,text]);
  }
  function visit(node:SyntaxNode) {
    add('Node',node.label);
    node.children?.forEach(visit);
  }
  if(parse.tree)visit(parse.tree);
  parse.finalForest?.forEach(visit);
  for(const stage of parse.derivationStages??[]) {
    stage.workspaceForest.forEach(visit);
    for(const relation of stage.relations)add('Relation',relation.relation);
  }
  return [...words.values()];
}

export function searchWords(terms:Term[],annotation?:ParseBundle['analyses'][number]['annotation']) {
  const words:Word[]=[];
  function add(kind:Word['kind'],text:string) {
    const key=normalized(text);
    if(key)words.push({kind,text,key,lower:key.toLowerCase()});
  }
  if(annotation?.sentence)add('Sentence',annotation.sentence);
  if(annotation?.name)add('Analysis',annotation.name);
  for(const [kind,text] of terms)add(kind,text);
  if(annotation && !annotation.hideNotes) {
    for(const note of annotation.notes)if(!note.hidden)add('Tree note',note.text.trim().replace(/\s+/gu,' '));
  }
  return words;
}

export function syntaxTerms(bundle:ParseBundle,save?:(index:number,terms:Term[])=>void) {
  return bundle.analyses.flatMap((parse,i)=>{
    const terms=analysisTerms(parse);
    // A cached syntax-only hit would skip the copy's notes on the next visit.
    // Keep reader-written text in memory and out of the persistent index.
    if(!parse.annotation)save?.(i,terms);
    return searchWords(terms,parse.annotation);
  });
}

// An annotated category (NP[acc]) can answer NP. The end of AdvP
// cannot answer vP, and a head and its projection stay distinct.
function category(label:string,key:string) {
  const joined=/[\p{L}\p{M}']/u;
  for(let at=label.indexOf(key);at>=0;at=label.indexOf(key,at+1)){
    if(!joined.test(label[at-1]??'')&&!joined.test(label[at+key.length]??''))return true;
  }
  return false;
}

export function syntaxMatch(words:Word[],term:string) {
  const key=normalized(term);
  if(!key)return;
  const lower=key.toLowerCase();
  let partial:Word|undefined;
  for(const word of words){
    const precise=word.kind==='Node'&&key!==lower;
    if(precise?word.key===key:word.lower===lower)return word.kind+' · '+word.text;
    if(!partial&&(precise?category(word.key,key):word.lower.includes(lower)))partial=word;
  }
  if(partial?.kind==='Tree note')return excerpt(partial.text,partial.lower.indexOf(lower),lower.length,partial.kind);
  if(partial)return partial.kind+' · '+partial.text;
}

// A title already on the page needs no gloss. Quote a private note only
// if the reader explicitly searched its contents, once for the whole row.
function excerpt(note:string,hit:number,length:number,kind='Note') {
  const from=hit>10?Math.max(0,note.lastIndexOf(' ',hit-1)+1):0;
  const end=Math.max(hit+length+34,from+48);
  return kind+' · '+(from?'…':'')+note.slice(from,end)+(note.length>end?'…':'');
}

export function matchBook(book:Book,query:string[],words?:Word[]) {
  if(!query.length)return '';
  const title=normalized(titleOf(book)).toLowerCase();
  const sentence=book.title?normalized(book.sentence).toLowerCase():'';
  const reasons=new Set<string>();
  let note:string|undefined,gloss:string|undefined,original=false;
  for(const key of query){
    const term=key.toLowerCase();
    if(title.includes(term))continue;
    if(sentence.includes(term)){original=true;continue;}
    if(book.note){
      note??=book.note.trim().replace(/\s+/gu,' ');
      const hit=normalized(note).toLowerCase().indexOf(term);
      if(hit>=0){gloss??=excerpt(note,hit,term.length);continue;}
    }
    const match=words&&syntaxMatch(words,key);
    if(!match)return;
    reasons.add(match);
  }
  return [...reasons].join(' · ')||gloss||(original?book.sentence:'');
}
