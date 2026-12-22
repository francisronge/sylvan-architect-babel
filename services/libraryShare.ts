import { sharedAnnotation, validateEdition } from './annotations.ts';
import { deflateSync, inflateSync } from 'fflate';
import { requirePlainRecord } from '../derivationalDatabase/jsonData.js';
import type { DerivationStageRelation, ParseBundle, ParseResult, SentenceCheck, SyntaxNode } from '../types.ts';
import type { TreeBankSaveInput } from './treeBankRecords.ts';
import { deriveAnalysisDisplay, originOf } from './analysisDisplay.ts';

type Framework=TreeBankSaveInput['framework'];
type Message={sentence:string;framework:Framework;inputTokens?:string[];analysis:ParseResult;model?:string;date?:string};
export type SharedTree=Pick<TreeBankSaveInput,'bundle'|'framework'|'sentence'|'activeParseIndex'>;

function valid(value:unknown):asserts value {
  if(!value)throw new Error('This tree is incomplete.');
}
function text(value:string) {
  valid(typeof value==='string');
  return value;
}
function position(value:number) {
  valid(Number.isSafeInteger(value)&&value>=0);
  return value;
}
function span(value:[number,number]):[number,number] {
  valid(Array.isArray(value)&&value.length===2);
  return [position(value[0]),position(value[1])];
}
function node(source:SyntaxNode,depth=0):SyntaxNode {
  valid(depth<256);
  const out:SyntaxNode={id:text(source.id),label:text(source.label)};
  if(source.word!==undefined)out.word=text(source.word);
  if(source.silent!==undefined){valid(typeof source.silent==='boolean');out.silent=source.silent;}
  if(source.aliasIds!==undefined)out.aliasIds=source.aliasIds.map(text);
  if(source.lineageId!==undefined)out.lineageId=text(source.lineageId);
  if(source.tokenIndex!==undefined)out.tokenIndex=position(source.tokenIndex);
  if(source.surfaceSpan!==undefined)out.surfaceSpan=span(source.surfaceSpan);
  if(source.children!==undefined)out.children=source.children.map(child=>node(child,depth+1));
  return out;
}
function roles(anchors:DerivationStageRelation['anchors']) {
  requirePlainRecord(anchors,'anchors');
  return Object.fromEntries(Object.entries(anchors).map(([role,value])=>
    [role,Array.isArray(value)?value.map(text):text(value)]));
}
function relation(source:DerivationStageRelation):DerivationStageRelation {
  const out:DerivationStageRelation={relation:text(source.relation),anchors:roles(source.anchors)};
  if(source.values)out.values=roles(source.values);
  if(source.priorAnchors)out.priorAnchors=roles(source.priorAnchors);
  if(source.relationContractFailure)out.relationContractFailure={
    raw:null,issues:source.relationContractFailure.issues.map(issue=>({fieldPath:text(issue.fieldPath),message:text(issue.message)})),
  };
  return out;
}
function sentenceCheck(check:SentenceCheck,sentence:string):SentenceCheck {
  valid(check.status==='failed'&&check.ruleId==='SPELLOUT_MISMATCH'&&check.sentence===sentence&&typeof check.spaced==='boolean');
  return {status:check.status,ruleId:check.ruleId,sentence,treeReading:text(check.treeReading),spaced:check.spaced,
    inputTokens:check.inputTokens.map(text),words:check.words.map(word=>{
      valid(typeof word.outOfOrder==='boolean');
      return {text:text(word.text),sentenceIndex:position(word.sentenceIndex),span:span(word.span),
        outOfOrder:word.outOfOrder,nodeIds:word.nodeIds.map(text)};
    })};
}

// Project both directions through the same fields. The model and the day it
// answered go along, so a tree keeps its author. No work address, other provenance, raw response, private notes, version history or alternative analysis
// can hitch a ride in either a shared link or its downloadable equivalent.
function project({sentence,framework,inputTokens,analysis,model,date}:Message):Message {
  valid(text(sentence).trim()&&(framework==='xbar'||framework==='minimalism'));
  valid(model===undefined||text(model).trim()&&model.length<=120);
  valid(date===undefined||/^\d{4}-\d\d-\d\d$/.test(text(date))&&Number.isFinite(Date.parse(date)));
  const selected:ParseResult={};
  if(analysis.tree)selected.tree=node(analysis.tree);
  if(analysis.finalForest)selected.finalForest=analysis.finalForest.map(root=>node(root));
  if(analysis.derivationStages)selected.derivationStages=analysis.derivationStages.map(stage=>({
    statement:text(stage.statement),stageRecord:text(stage.stageRecord),
    workspaceForest:stage.workspaceForest.map(root=>node(root)),
    relations:stage.relations.map(relation),
    ...(stage.realizations?{realizations:stage.realizations.map(group=>({
      nodeIds:group.nodeIds.map(text),tokenIndices:group.tokenIndices.map(position),
    }))}:{}),
  }));
  if(analysis.annotation){
    selected.annotation=sharedAnnotation(analysis.annotation,sentence,inputTokens);
    validateEdition(selected.annotation,selected.derivationStages!);
  }
  if(analysis.sentenceCheck)selected.sentenceCheck=sentenceCheck(analysis.sentenceCheck,sentence);
  return {sentence,framework,analysis:selected,...(inputTokens?{inputTokens:inputTokens.map(text)}:{}),
    ...(model?{model}:{}),...(date?{date}:{})};
}
function unpack({sentence,framework,inputTokens,analysis,model,date}:Message):SharedTree {
  if(date)analysis.provenance={timestamp:date};
  const bundle:ParseBundle={sentence,analyses:[analysis],ambiguityDetected:false,
    ...(inputTokens?{inputTokens}:{}),...(model?{modelUsed:model}:{})};
  valid(deriveAnalysisDisplay(bundle,analysis,sentence).displayTree);
  return {sentence,framework,activeParseIndex:0,bundle};
}
function origin(bundle:ParseBundle,index:number) {
  const {model,answered}=originOf(bundle,index);
  return {model,date:answered&&new Date(answered).toISOString().slice(0,10)};
}
export function shareTree({entry,bundle}:{entry:Pick<SharedTree,'sentence'|'framework'>;bundle:ParseBundle},index:number) {
  const analysis=bundle.analyses[index];
  const message=project({sentence:analysis.annotation?.sentence??entry.sentence,framework:entry.framework,
    analysis,inputTokens:analysis.annotation?.tokens??bundle.inputTokens,...origin(bundle,index)});
  return unpack(message);
}

const PREFIX='#tree=1.';
const MAX_HASH=128*1024;
const MAX_BYTES=2*1024*1024;
function encode(bytes:Uint8Array){
  let binary='';
  for(const byte of bytes)binary+=String.fromCharCode(byte);
  return btoa(binary).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
}
const digest=async (bytes:Uint8Array<ArrayBuffer>)=>encode(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes),0,12));

// Fragments never reach the server. The short digest catches links cut
// by a mail or messaging client before we try to inflate them.
export async function shareFragment({sentence,framework,bundle,activeParseIndex}:SharedTree) {
  const message=project({sentence,framework,analysis:bundle.analyses[activeParseIndex],inputTokens:bundle.inputTokens,
    ...origin(bundle,activeParseIndex)});
  const bytes=new TextEncoder().encode(JSON.stringify(message));
  if(bytes.length>MAX_BYTES)return null;
  const compressed=deflateSync(bytes,{level:9});
  if(compressed.length>MAX_HASH*.75)return null;
  const hash=PREFIX+await digest(compressed)+'.'+encode(compressed);
  return hash.length<=MAX_HASH?hash:null;
}
export async function openFragment(hash:string):Promise<SharedTree>{
  try {
    valid(hash.startsWith(PREFIX)&&hash.length<=MAX_HASH);
    const [check,encoded,extra]=hash.slice(PREFIX.length).split('.');
    valid(extra===undefined&&check.length===16&&encoded&&/^[\w-]+$/.test(encoded));
    const data=atob(encoded.replaceAll('-','+').replaceAll('_','/'));
    const compressed=Uint8Array.from(data,ch=>ch.charCodeAt(0));
    valid(encode(compressed)===encoded&&check===await digest(compressed));
    // A supplied output buffer caps allocation even for very compressible trees.
    const bytes=inflateSync(compressed,{out:new Uint8Array(MAX_BYTES+1)});
    valid(bytes.length<=MAX_BYTES);
    return unpack(project(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))));
  }catch{
    throw new Error('This link is incomplete or unsupported. Ask for a fresh link or a Babel file.');
  }
}
