const first=['label','word','silent','id'];
/** JSON laid out as the tree is: a node to a line, its daughters indented under
 * it, and a relation's parts on one line each when they do not fit on one. */
export function layout(value:unknown,indent='',top=true):string {
  if(!value||typeof value!=='object')return JSON.stringify(value);
  const inner=indent+'  ';
  if(Array.isArray(value)) {
    if(!value.some(v=>v&&typeof v==='object'))return '['+value.map(v=>JSON.stringify(v)).join(', ')+']';
    return '[\n'+value.map(v=>inner+layout(v,inner,false)).join(',\n')+'\n'+indent+']';
  }
  // A head has no daughters to write down.
  const node='label' in value&&'id' in value;
  const entries=Object.entries(value).filter(([k,v])=>v!==undefined&&!(node&&k==='children'&&!(v as unknown[]).length));
  if(node){
    const place=(k:string)=>k==='children'?9:first.includes(k)?first.indexOf(k):8;
    entries.sort(([a],[b])=>place(a)-place(b));
  }
  const parts=(at:string)=>entries.map(([k,v])=>JSON.stringify(k)+': '+layout(v,at,false));
  const line='{'+parts(indent).join(', ')+'}';
  if(!top&&(node||line.length<=58&&!line.includes('\n')))return line;
  return '{\n'+parts(inner).map(p=>inner+p).join(',\n')+'\n'+indent+'}';
}
/** Gives back the empty lists of daughters that the layout leaves out. */
export function restore<T>(value:T):T {
  if(!value||typeof value!=='object')return value;
  if(!Array.isArray(value)&&'label' in value&&'id' in value&&!('children' in value))Object.assign(value,{children:[]});
  Object.values(value).forEach(restore);
  return value;
}

/** One node or relation and where it is written. */
export type Place={start:number;end:number;node?:string;relation?:number};

/** Finds every node and relation in a stage's JSON, even while it is being
 * written: a bracket still open simply ends where the text does. */
export function places(text:string):Place[] {
  type Open=Place&{list:boolean;key?:string;count:number};
  const found:Place[]=[],open:Open[]=[];
  const close=(end:number)=>{
    const {start,node,relation}=open.pop()!;
    if(node!==undefined||relation!==undefined)found.push({start,end,node,relation});
  };
  let key:string|undefined;
  for(const {0:token,index} of text.matchAll(/"(?:\\[^\n]|[^"\\\n])*"|[{}[\],]/g)) {
    const at=open.at(-1);
    if(token==='{'||token==='[') {
      const relation=token==='{'&&at?.list&&at.key==='relations'&&open.length===2?at.count:undefined;
      open.push({start:index,end:index,list:token==='[',key,count:0,...(relation===undefined?{}:{relation})});
      key=undefined;
    } else if(token==='}'||token===']') {if(at)close(index+1);key=undefined;}
    else if(token===',') {if(at)at.count++;key=undefined;}
    else if(at&&!at.list&&key===undefined&&/^\s*:/.test(text.slice(index+token.length,index+token.length+9)))key=read(token);
    else if(at&&!at.list&&key==='id')at.node=read(token);
  }
  while(open.length)close(text.length);
  return found;
}
function read(token:string) {
  try {return JSON.parse(token) as string;}
  catch {return token.slice(1,-1);}
}
/** What the caret is on: a node named in quotes, or else the innermost node or relation around it. */
export function placeAt(text:string,at:number,all=places(text)):Place|undefined {
  const line=text.lastIndexOf('\n',at-1)+1;
  for(const {0:token,index} of text.slice(line).split('\n',1)[0].matchAll(/"(?:\\.|[^"\\])*"/g)) {
    if(line+index>at||at>line+index+token.length)continue;
    const named=all.find(p=>p.node===read(token));
    if(named&&!/^\s*:/.test(text.slice(line+index+token.length)))return named;
  }
  return all.filter(p=>p.start<=at&&at<=p.end).reduce<Place|undefined>((best,p)=>!best||p.end-p.start<best.end-best.start?p:best,undefined);
}

/** Where stage JSON stops being JSON, and what is missing there. Browsers each
 * word this differently, and some leave out the place. */
export function flaw(text:string):{at:number;says:string}|undefined {
  let i=0,end=0;
  const fail=(says:string,at=i)=>{throw {at,says};};
  const skip=()=>{while(/\s/.test(text[i]??''))i++;};
  const take=(what:RegExp)=>{
    what.lastIndex=i;
    const token=what.exec(text)?.[0]??'';
    i+=token.length;
    if(token)end=i;
    return token;
  };
  const string=(says:string)=>{
    if(text[i]!=='"')fail(says);
    if(!take(/"(?:\\[^\n]|[^"\\\n])*"/y))fail('a quote is missing');
  };
  function list(close:string,item:()=>void) {
    end=++i;skip();
    if(text[i]===close){end=++i;return;}
    for(;;) {
      skip();
      if(i===text.length)fail('a '+close+' is missing',end);
      item();skip();
      if(text[i]===close){end=++i;return;}
      if(text[i]!==',')fail(i<text.length&&!/[\]}]/.test(text[i])?'a comma is missing':'a '+close+' is missing',end);
      end=++i;
    }
  }
  function value() {
    skip();
    if(text[i]==='{')list('}',()=>{string('a name in quotes is missing');skip();if(text[i]!==':')fail('a colon is missing',end);end=++i;value();});
    else if(text[i]==='[')list(']',value);
    else if(text[i]==='"')string('');
    else if(!take(/(?:true|false|null|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)(?![\w"])/y))fail('a value is missing',/[\]},]|undefined/.test(String(text[i]))?end:i);
  }
  try {value();skip();if(i<text.length)fail('something follows the last }');}
  catch(found) {return found as {at:number;says:string};}
}
