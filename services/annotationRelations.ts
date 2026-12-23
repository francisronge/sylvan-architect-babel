import type { DerivationStageRelation } from '../types.ts';

// The picker offers an existing Babel relation and the participants it asks for.
// Replay still determines all classification, persistence and ink.
export type Recipe = {
  title:string;
  relation:string;
  roles:string[];
  /** The everyday relations stand first in the list. */
  common?:boolean;
  fields?:string[];
  initial?:Record<string,string>;
  /** What each field's value could be, shown until it has one. */
  examples?:string[];
  witness?:boolean;
  list?:string;
  extra?:string;
};
export const recipes:Recipe[] = [
  {common:true,title:'Ā-movement',relation:'AbarMove',roles:['source','target'],witness:true,extra:'a-bar abar movement wh'},
  {common:true,title:'A-movement',relation:'AMove',roles:['source','target'],witness:true,extra:'raising passive'},
  {common:true,title:'Head movement',relation:'HeadMove',roles:['source','target']},
  {common:true,title:'Agree',relation:'Agree',roles:['probe','goal'],fields:['probe','goal'],examples:['uφ', '3sg'],extra:'agreement'},
  {common:true,title:'Case',relation:'CaseAssignment',roles:['assigner','bearer'],fields:['Case'],examples:['accusative']},
  {common:true,title:'Theta role',relation:'ThetaAssignment',roles:['predicate','argument'],fields:['role'],examples:['Agent'],extra:'θ role thematic'},
  {common:true,title:'Binding',relation:'Binding',roles:['binder','bound','domain']},
  {title:'Lowering',relation:'Lowering',roles:['source','target']},
  {title:'Scrambling',relation:'Scrambling',roles:['source','target'],witness:true},
  {title:'Feature bundle',relation:'FeatureBundle',roles:['host'],fields:[''],extra:'plaque',examples:['sg']},
  {title:'Feature sharing',relation:'FeatureSharing',roles:['bearer','second bearer'],list:'bearers',fields:['feature','value'],examples:['number','pl']},
  {title:'Multiple Agree',relation:'MultipleAgree',roles:['probe','goal','second goal'],list:'goals'},
  {title:'Dependent Case',relation:'DependentCase',roles:['probe','goal'],fields:['probeLabel','goalLabel'],examples:['UNM/DEP','DEP']},
  {title:'Identity',relation:'Identity',roles:['first','second']},
  {title:'Coreference',relation:'Coreference',roles:['antecedent','dependent']},
  {title:'Control',relation:'Control',roles:['controller','controllee']},
  {title:'Operator binding',relation:'OperatorVariableBinding',roles:['operator','variable']},
  {title:'Predication',relation:'Predication',roles:['predicand','predicate']},
  {title:'Pair Merge',relation:'PairMerge',roles:['host','adjunct']},
  {title:'Phase',relation:'Phase',roles:['phase']},
  {title:'Ellipsis',relation:'Ellipsis',roles:['domain']},
  {title:'Intervention',relation:'Intervention',roles:['probe','intervener','target'],fields:['outcome'],initial:{outcome:'blocked'},examples:['blocked']},
  {title:'Blocked extraction',relation:'BlockedExtraction',roles:['source','target','domain'],extra:'island'},
  {title:'Illicit analysis',relation:'IllicitAnalysis',roles:['analysis'],fields:['judgment'],initial:{judgment:'*'},examples:['*']},
];

export function relationName(claim:DerivationStageRelation) {
  return recipes.find(r=>r.relation===claim.relation)?.title??claim.relation;
}
export type Row={key:string;value:string};
function values(rows:Row[]){
  const map=new Map<string,string[]>();
  for (const {key,value} of rows) map.set(key,[...(map.get(key)??[]),value]);
  return Object.fromEntries([...map].map(([key,v])=>[key,v.length===1?v[0]:v]));
}

export function composeRelation(recipe:Recipe,ordered:string[],rows:Row[]):DerivationStageRelation {
    let anchors:DerivationStageRelation['anchors']=Object.fromEntries(recipe.roles.map((key,i)=>[key,ordered[i]]));
    if (recipe.witness) anchors.traceWitness=ordered[0];
    if (recipe.list==='goals') anchors={probe:ordered[0],goals:ordered.slice(1)};
    if (recipe.list==='bearers') anchors={bearers:ordered};
    if (recipe.relation==='ThetaAssignment' && rows[0]) {
      if(rows[0].value==='predicate') throw new Error('Choose a role other than predicate.');
      anchors={predicate:ordered[0],[rows[0].value]:ordered[1]};
    }
    return {relation:recipe.relation,anchors,...(rows.length && recipe.relation!=='ThetaAssignment'?{values:values(rows)}:{})};
}

// A theta grid prints its role from the claim's anchors. Every other plaque
// prints the claim's values.
const thetaRoles=(claim:DerivationStageRelation)=>claim.relation!=='ThetaAssignment'||claim.values?[]:
  Object.keys(claim.anchors).filter(role=>role!=='predicate'&&typeof claim.anchors[role]==='string');

/** The rows a claim prints on its plaque, if it has one. */
export function plaqueRows(claim:DerivationStageRelation):Row[]|undefined {
  const roles=thetaRoles(claim);
  if(roles.length)return roles.map(value=>({key:'role',value}));
  const rows=Object.entries(claim.values??{}).flatMap(([key,val])=>[val].flat().map(value=>({key,value})));
  return rows.length||recipes.find(r=>r.relation===claim.relation)?.fields ? rows : undefined;
}
/** The same claim with its plaque rewritten. */
export function withRows(claim:DerivationStageRelation,rows:Row[]):DerivationStageRelation {
  const roles=thetaRoles(claim);
  if(roles.length){
    const named=rows.map(row=>row.value);
    if(named.includes('predicate'))throw new Error('Choose a role other than predicate.');
    if(new Set(named).size<named.length)throw new Error('Give each argument its own role.');
    return {...claim,anchors:Object.fromEntries(Object.entries(claim.anchors).map(([role,id])=>[named[roles.indexOf(role)]??role,id]))};
  }
  const {values:_before,...rest}=claim;
  if(!rows.length&&claim.relation==='FeatureBundle')throw new Error('Add at least one feature.');
  return {...rest,...(rows.length?{values:values(rows)}:{})};
}

/** The same relation between the same two nodes, the other way round. */
export function reversed(claim:DerivationStageRelation):DerivationStageRelation|undefined {
  const recipe=recipes.find(r=>r.relation===claim.relation);
  const ends=Object.entries(claim.anchors).filter(([role])=>role!=='traceWitness');
  if(!recipe||recipe.roles.length!==2||ends.length!==2||ends.some(([,id])=>typeof id!=='string'))return;
  const theta=claim.relation==='ThetaAssignment';
  if(!theta&&recipe.roles.some(role=>!(role in claim.anchors)))return;
  const [[one,a],[two,b]]=ends as [string,string][];
  const anchors={...claim.anchors,[one]:b,[two]:a};
  if('traceWitness' in anchors)anchors.traceWitness=anchors.source;
  return {...claim,anchors};
}
/** The nodes a relation joins, in the order it names them. */
export function endsOf(claim:DerivationStageRelation):string[] {
  return [...new Set(Object.entries(claim.anchors).filter(([role])=>role!=='traceWitness').flatMap(([,id])=>id as string|string[]))];
}
