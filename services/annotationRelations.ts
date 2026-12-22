import type { DerivationStageRelation } from '../types.ts';

// The picker offers an existing Babel relation and the participants it asks for.
// Replay still determines all classification, persistence and ink.
export type Symbol = 'arrow'|'agree'|'case'|'rows'|'domain'|'pair'|'index'|'theta'|'cut'|'phase'|'blocked'|'fan';
export const recipeGroups = ['Movement','Features','Reference','Structure','Limits'] as const;
export type Recipe = {
  group:typeof recipeGroups[number];
  title:string;
  relation:string;
  symbol:Symbol;
  roles:string[];
  fields?:string[];
  initial?:Record<string,string>;
  /** What each field's value could be, shown until it has one. */
  examples?:string[];
  witness?:boolean;
  list?:string;
  extra?:string;
};
export const recipes:Recipe[] = [
  {group:'Movement',title:'Movement',relation:'AbarMove',symbol:'arrow',roles:['source','target'],witness:true},
  {group:'Movement',title:'A-movement',relation:'AMove',symbol:'arrow',roles:['source','target'],witness:true},
  {group:'Movement',title:'Head movement',relation:'HeadMove',symbol:'arrow',roles:['source','target']},
  {group:'Movement',title:'Lowering',relation:'Lowering',symbol:'arrow',roles:['source','target']},
  {group:'Movement',title:'Scrambling',relation:'Scrambling',symbol:'arrow',roles:['source','target'],witness:true},
  {group:'Features',title:'Agree',relation:'Agree',symbol:'agree',roles:['probe','goal'],fields:['probe','goal'],examples:['uφ', '3sg']},
  {group:'Features',title:'Case',relation:'CaseAssignment',symbol:'case',roles:['assigner','bearer'],fields:['case'],examples:['accusative']},
  {group:'Features',title:'Feature bundle',relation:'FeatureBundle',symbol:'rows',roles:['host'],fields:[''],extra:'plaque',examples:['sg']},
  {group:'Features',title:'Theta role',relation:'ThetaAssignment',symbol:'theta',roles:['predicate','argument'],fields:['role'],examples:['Agent']},
  {group:'Features',title:'Multiple Agree',relation:'MultipleAgree',symbol:'fan',roles:['probe','goal','second goal'],list:'goals'},
  {group:'Features',title:'Feature sharing',relation:'FeatureSharing',symbol:'agree',roles:['bearer','second bearer'],list:'bearers',fields:['feature','value'],examples:['number','pl']},
  {group:'Features',title:'Dependent Case',relation:'DependentCase',symbol:'case',roles:['probe','goal'],fields:['probeLabel','goalLabel'],examples:['UNM/DEP','DEP']},
  {group:'Reference',title:'Identity',relation:'Identity',symbol:'index',roles:['first','second']},
  {group:'Reference',title:'Coreference',relation:'Coreference',symbol:'index',roles:['antecedent','dependent']},
  {group:'Reference',title:'Binding',relation:'Binding',symbol:'domain',roles:['binder','bound','domain']},
  {group:'Reference',title:'Control',relation:'Control',symbol:'pair',roles:['controller','controllee']},
  {group:'Reference',title:'Operator binding',relation:'OperatorVariableBinding',symbol:'pair',roles:['operator','variable']},
  {group:'Reference',title:'Predication',relation:'Predication',symbol:'pair',roles:['predicand','predicate']},
  {group:'Structure',title:'Pair Merge',relation:'PairMerge',symbol:'fan',roles:['host','adjunct']},
  {group:'Structure',title:'Phase',relation:'Phase',symbol:'phase',roles:['phase']},
  {group:'Structure',title:'Ellipsis',relation:'Ellipsis',symbol:'cut',roles:['domain']},
  {group:'Limits',title:'Intervention',relation:'Intervention',symbol:'blocked',roles:['probe','intervener','target'],fields:['outcome'],initial:{outcome:'blocked'},examples:['blocked']},
  {group:'Limits',title:'Blocked extraction',relation:'BlockedExtraction',symbol:'blocked',roles:['source','target','domain']},
  {group:'Limits',title:'Illicit analysis',relation:'IllicitAnalysis',symbol:'blocked',roles:['analysis'],fields:['judgment'],initial:{judgment:'*'},examples:['*']},
];

export function relationName(claim:DerivationStageRelation) {
  return recipes.find(r=>r.relation===claim.relation)?.title??claim.relation;
}
export type Row={key:string;value:string};
export function values(rows:Row[]){
  const map=new Map<string,string[]>();
  for (const {key,value} of rows) map.set(key,[...(map.get(key)??[]),value]);
  return Object.fromEntries([...map].map(([key,v])=>[key,v.length===1?v[0]:v]));
}

export function composeRelation(recipe:Recipe,ordered:string[],rows:Row[]):DerivationStageRelation {
    let anchors:DerivationStageRelation['anchors']=Object.fromEntries(recipe.roles.map((key,i)=>[key,ordered[i]]));
    if (recipe.witness) anchors.traceWitness=ordered[0];
    if (recipe.list==='goals') anchors={probe:ordered[0],goals:ordered.slice(1)};
    if (recipe.list==='bearers') anchors={bearers:ordered};
    if (recipe.symbol==='theta' && rows[0]) {
      if(rows[0].value==='predicate') throw new Error('Choose a role other than predicate.');
      anchors={predicate:ordered[0],[rows[0].value]:ordered[1]};
    }
    return {relation:recipe.relation,anchors,...(rows.length && recipe.symbol!=='theta'?{values:values(rows)}:{})};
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
