import type { DerivationStageRelation } from '../types.ts';

// The picker offers an existing Babel relation and the participants it asks for.
// Replay still determines all classification, persistence and ink.
export type Symbol = 'arrow'|'agree'|'case'|'rows'|'domain'|'pair'|'index'|'theta'|'cut'|'phase'|'blocked'|'fan';
export type Recipe = {
  title:string;
  relation:string;
  symbol:Symbol;
  roles:string[];
  fields?:string[];
  initial?:Record<string,string>;
  witness?:boolean;
  list?:string;
  extra?:string;
};
export const recipes:Recipe[] = [
  {title:'Movement',relation:'AbarMove',symbol:'arrow',roles:['source','target'],witness:true},
  {title:'Agree',relation:'Agree',symbol:'agree',roles:['probe','goal'],fields:['probe','goal']},
  {title:'Case',relation:'CaseAssignment',symbol:'case',roles:['assigner','bearer'],fields:['case']},
  {title:'Feature bundle',relation:'FeatureBundle',symbol:'rows',roles:['host'],fields:[''],extra:'plaque'},
  {title:'Theta role',relation:'ThetaAssignment',symbol:'theta',roles:['predicate','argument'],fields:['role']},
  {title:'Identity',relation:'Identity',symbol:'index',roles:['first','second']},
  {title:'Coreference',relation:'Coreference',symbol:'index',roles:['antecedent','dependent']},
  {title:'Binding',relation:'Binding',symbol:'domain',roles:['binder','bound','domain']},
  {title:'Control',relation:'Control',symbol:'pair',roles:['controller','controllee']},
  {title:'Predication',relation:'Predication',symbol:'pair',roles:['predicand','predicate']},
  {title:'Head movement',relation:'HeadMove',symbol:'arrow',roles:['source','target']},
  {title:'A-movement',relation:'AMove',symbol:'arrow',roles:['source','target'],witness:true},
  {title:'Lowering',relation:'Lowering',symbol:'arrow',roles:['source','target']},
  {title:'Scrambling',relation:'Scrambling',symbol:'arrow',roles:['source','target'],witness:true},
  {title:'Pair Merge',relation:'PairMerge',symbol:'fan',roles:['host','adjunct']},
  {title:'Multiple Agree',relation:'MultipleAgree',symbol:'fan',roles:['probe','goal','second goal'],list:'goals'},
  {title:'Feature sharing',relation:'FeatureSharing',symbol:'agree',roles:['bearer','second bearer'],list:'bearers'},
  {title:'Dependent Case',relation:'DependentCase',symbol:'case',roles:['probe','goal'],fields:['case']},
  {title:'Operator binding',relation:'OperatorVariableBinding',symbol:'pair',roles:['operator','variable']},
  {title:'Phase',relation:'Phase',symbol:'phase',roles:['phase']},
  {title:'Ellipsis',relation:'Ellipsis',symbol:'cut',roles:['domain']},
  {title:'Intervention',relation:'Intervention',symbol:'blocked',roles:['probe','intervener','target'],fields:['outcome'],initial:{outcome:'blocked'}},
  {title:'Blocked extraction',relation:'BlockedExtraction',symbol:'blocked',roles:['source','target','domain']},
  {title:'Illicit analysis',relation:'IllicitAnalysis',symbol:'blocked',roles:['analysis'],fields:['judgment'],initial:{judgment:'*'}},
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
