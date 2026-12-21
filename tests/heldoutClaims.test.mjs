import assert from 'node:assert/strict';
import fs, { readFileSync } from 'node:fs';
import test from 'node:test';
import { prepareReplay } from '../replay/prepareReplay.ts';
import { normalizeParseBundle } from '../server/babelParser/parseNormalization.js';
import { convertSpelloutPayload } from '../server/babelParser/spellout.js';
import { buildReplayPlayback } from '../replay/replaySnapshot.ts';
import { planSpelloutAttempts } from '../contractQualification/spelloutArtifacts.js';
import { createTreeBankBundleSnapshot, loadTreeBankBundleSnapshot } from '../services/treeBankSnapshot.js';
import { treeLabelRunsForStep } from '../replay/treeLabelRuns.ts';
import { plaqueIdentity } from '../replay/relations/plaquePlacement.ts';
import { checkOneLetterPerLabel, checkPlanIdentityUnique } from './helpers/replayInvariants.mjs';
import { checkMovementUnrendered } from './helpers/replayContractWarnings.mjs';
import { recoverMovementEvidence } from '../replay/relations/movementEvidence.ts';
import { dispatchStageRelations, dispatchRelationClaims } from '../replay/relations/tier2RelationDispatch.ts';
import { compileRelationRenderPlan } from '../replay/relations/renderPlanCompiler.ts';

/* Defects of the 29 October 2026 held-out batch and the 30 October confirmation
 * batch, each reproduced from its saved analysis (tests/data/heldoutDefectRecords.json). */

const records = JSON.parse(readFileSync(new URL('./data/heldoutDefectRecords.json', import.meta.url), 'utf8'));
const prepare = key => {
  const { sentence, inputTokens, derivationStages } = records[key];
  return prepareReplay({ sentence, inputTokens, derivationStages: structuredClone(derivationStages), includePlayback: true });
};
const runsAt = (replay, step) => treeLabelRunsForStep(replay, step - 1, undefined, { includeRelationIndices: true });

test('Opus h1-030: a leaf labelled I with the word i shows its category above its word', () => {
  const replay = prepare('opus-h1-030-a1'), last = replay.playbackSteps.length;
  const runs = runsAt(replay, last);
  assert.deepEqual(runs.get('i1')?.map(run => [run.kind, run.text]), [['category', 'I']]);
  assert.deepEqual(runs.get('i1::__leaf')?.map(run => [run.kind, run.text]), [['terminal', 'i']]);
});

test('Opus h1-014: the words of a moved wh-phrase carry no operator-variable link number', () => {
  // The binding painter letters the operator and its variable; the words of
  // [DP Which cake]₂ used to show the link's position among the stage's links.
  const replay = prepare('opus-h1-014-a1');
  for (const step of [101, 102]) for (const includeRelationIndices of [true, false]) {
    const runs = treeLabelRunsForStep(replay, step - 1, undefined, { includeRelationIndices });
    assert.deepEqual([...new Set(runs.get('D_which::__leaf').map(run => run.text))], ['Which'], `step ${step}`);
    assert.deepEqual([...new Set(runs.get('N_cake::__leaf').map(run => run.text))], ['cake'], `step ${step}`);
    assert.deepEqual([...new Set(runs.get('DP_wh').map(run => run.text))], ['DP₂'], `step ${step}`);
    assert.deepEqual([...new Set(runs.get('I1::__leaf').map(run => run.text))], ['did₃'], `step ${step}`);
  }
});

test('Sol h1-070: a theta letter and an equal binding letter on one trace show the letter once', () => {
  // The allocator gives the argument rop the letter i of its relative chain, so
  // its theta letter and the operator-variable letter are one index; from step
  // 44 the label read ropᵢᵢ. The binding letter now decorates the label that
  // already writes it, as it does for a written subscript.
  for (const key of ['sol-h1-070-a1', 'sol-h1-070-a2']) assert.deepEqual(checkOneLetterPerLabel(prepare(key)), [], key);
});

test('Opus h1-093: a word that spells its token across a space times alike on every load path, never at an unrelated relation', () => {
  // Erg1's word inw spells the token "in w". The spelling conversion records
  // that as a single-leaf group; it used to add it to the final stage only, so
  // Replay reported REALIZATION_MISSING_OWNER and activated it at the stage's
  // last relation, which says nothing about it.
  const { sentence, authoredPayload } = records['opus-h1-093-a1'];
  const [converted] = convertSpelloutPayload(structuredClone(authoredPayload), sentence);
  assert.ok(converted.ok, JSON.stringify(converted.diagnostics));
  const group = { nodeIds: ['Erg1'], tokenIndices: [1] }, key = JSON.stringify(group);
  assert.deepEqual(converted.spellingGroups, [group]);
  // Erg1 first stands, pronounced inw, in stage 7.
  assert.deepEqual(converted.analysis.derivationStages.map(stage => (stage.realizations ?? []).some(entry => JSON.stringify(entry) === key)),
    [false, false, false, false, false, false, true, true]);
  const live = normalizeParseBundle(structuredClone(authoredPayload), 'minimalism', sentence, 'claude', true, { spellout: true });
  const [attempt] = planSpelloutAttempts(authoredPayload, [converted]).attempts;
  const qualification = normalizeParseBundle(structuredClone(attempt.payload), 'minimalism', sentence, 'claude', true,
    { inputTokens: attempt.inputTokens });
  const saved = loadTreeBankBundleSnapshot(createTreeBankBundleSnapshot({ ...live, sentence }));
  const timing = bundle => buildReplayPlayback({ ...bundle, sentence, inputTokens: bundle.inputTokens ?? converted.inputTokens }).steps
    .map(step => [(step.replayRealizations ?? []).some(entry => JSON.stringify(entry) === key), step.replayRealizationDiagnostics ?? []]);
  const expected = timing(live);
  assert.deepEqual(timing(qualification), expected, 'qualification normalization');
  assert.deepEqual(timing(saved), expected, 'Tree Bank snapshot');
  assert.deepEqual(expected.flatMap(([, diagnostics]) => diagnostics), []);
  // It turns on only where a stage starts or at a relation that covers Erg1.
  const steps = buildReplayPlayback({ ...live, sentence }).steps;
  const stages = live.analyses[0].derivationStages;
  steps.forEach((step, index) => {
    if (!expected[index][0] || expected[index - 1]?.[0] || steps[index - 1]?.replayFrameIndex !== step.replayFrameIndex) return;
    const relation = stages[step.replayFrameIndex].relations[step.replayRelationIdentity?.relationIndex];
    assert.ok(step.replayKind === 'relation' && Object.values(relation.anchors).flat().includes('Erg1'), `step ${index + 1}`);
  });
  // The saved record, which holds the group in the final stage only, has it from that stage's start.
  const old = prepare('opus-h1-093-a1');
  assert.deepEqual(old.playbackSteps.flatMap(step => step.replayRealizationDiagnostics ?? []), []);
  old.playbackSteps.forEach((step, index) => assert.equal((step.replayRealizations ?? []).some(entry => JSON.stringify(entry) === key),
    step.replayFrameIndex === 7, `saved step ${index + 1}`));
});

test('Sol c1-013: a relation recovered as Case and as agreement with the same Case draws one Case path', () => {
  // wil agrees with jan and licenses its Case. Both recoveries drew the same
  // nominative path and plaque under one identity, and from frame 19 one
  // plaque took its twin's pocket. The agreement claim owns every authored
  // item of the Case claim, so it alone draws.
  const replay = prepare('sol-c1-013-a1');
  assert.deepEqual(checkPlanIdentityUnique(replay), []);
  const paths = (stageIndex, from) => replay.relationRenderPlan.frames[stageIndex].items
    .filter(item => item.kind === 'directed-path' && item.relationRef.stageIndex === stageIndex && item.fromNodeId === from)
    .map(item => `${item.pathStyle} ${item.toNodeId}`);
  assert.deepEqual(paths(3, 'wil').filter(path => path.startsWith('case-assignment')), ['case-assignment jan']);
  assert.deepEqual(paths(8, 'mt').filter(path => path.startsWith('case-assignment')), ['case-assignment ik']);
});

test('Sol c1-028: a fused head landing over a VP the same stage built draws its head movement', () => {
  // In bare labels látta moves from V to v as the fused head v+V, which
  // projects v over a VP that the same stage first joined with the locative
  // adjunct. That complement did not exist before the stage, so no landing
  // was read and the V-to-v hop drew nothing (MOVEMENT_CONTEXT_UNRESOLVED).
  for (const [key, source, landing] of [['sol-c1-028-a1', 'fV', 'fvHead'], ['sol-c1-028-a2', 'tV', 'tvHead']]) {
    const replay = prepare(key), record = records[key];
    const hops = replay.relationRenderPlan.frames.flatMap(frame => frame.items)
      .filter(item => item.kind === 'trajectory' && item.relationRef.stageIndex === 1 && item.relationRef.relationIndex === 3)
      .map(item => `${item.trajectoryKind} ${item.sourceNodeId}->${item.targetNodeId}`);
    assert.deepEqual([...new Set(hops)], [`head ${source}->${landing}`], key);
    assert.deepEqual(checkMovementUnrendered(replay, record), [], key);
  }
});

test('marks that request no plaque may share an identity, as two trajectories to one shared landing do', () => {
  const { sentence, inputTokens, analyses } = JSON.parse(readFileSync(new URL('../fixtures/movement/shared-landing.json', import.meta.url), 'utf8'));
  const replay = prepareReplay({ sentence, inputTokens, derivationStages: structuredClone(analyses[0].derivationStages), includePlayback: true });
  const shared = replay.relationRenderPlan.frames.some(frame => {
    const identities = frame.items.map(plaqueIdentity);
    return identities.length !== new Set(identities).size;
  });
  assert.equal(shared, true, 'the fixture still has marks sharing an identity');
  assert.deepEqual(checkPlanIdentityUnique(replay), []);
});

const cases = JSON.parse(fs.readFileSync(new URL('../fixtures/movement/holdout-transitions.json', import.meta.url)));
const fixture = id => structuredClone(cases.find(c => c.id === id));
const recover = (c, index) => recoverMovementEvidence(c.derivationStages[1].relations[index],
  c.derivationStages[1].workspaceForest, c.derivationStages[0].workspaceForest);
const find = (forest, id) => {
  for (const node of forest) {
    if (node.id === id) return node;
    const match = find(node.children ?? [], id);
    if (match) return match;
  }
};

for (const [id, movementIndex, laterIndex, trace] of [
  ['successive-trace', 0, 2, 'tEdge'], ['raising-completion', 1, 2, 'matrixSubjectTrace']
]) test(`${id}: a completed-chain claim cannot take ownership of a new lower witness`, () => {
  const c = fixture(id), original = structuredClone(c);
  assert.equal(recover(c, movementIndex).movement?.transition, true);
  assert.ok(!recover(c, laterIndex).movement?.transition);
  const steps = prepareReplay({ ...c, includePlayback: true }).playbackSteps;
  const moment = steps.findIndex(s => s.replayRelationIdentity?.stageIndex === 1
    && s.replayRelationIdentity.relationIndex === movementIndex);
  assert(moment > 0);
  assert(!steps[moment - 1].replayVisibleNodeIds.includes(trace));
  assert(steps[moment].replayVisibleNodeIds.includes(trace));
  const later = steps.find(s => s.replayRelationIdentity?.stageIndex === 1
    && s.replayRelationIdentity.relationIndex === laterIndex);
  assert(later.replayVisibleNodeIds.includes(trace));
  assert.deepEqual(c, original);
});

for (const rebuiltIds of [['eCP'], ['eCP', 'mVbar']]) test(`rebuilt ${rebuiltIds.join(' and ')} retains lower-trace ownership in its unchanged ancestor slot`, () => {
  const c = fixture('successive-trace');
  for (const id of rebuiltIds) find(c.derivationStages[1].workspaceForest, id).id = `rebuilt-${id}`;
  assert.equal(recover(c, 0).movement?.transition, true);
  assert.equal(recover(c, 2).failure, 'MOVEMENT_TARGET_IS_LOWER_WITNESS');
  const steps = prepareReplay({ ...c, includePlayback: true }).playbackSteps;
  const moment = steps.findIndex(step => step.replayRelationIdentity?.stageIndex === 1
    && step.replayRelationIdentity.relationIndex === 0);
  assert(moment > 0);
  assert(!steps[moment - 1].replayVisibleNodeIds.includes('tEdge'));
  assert(steps[moment].replayVisibleNodeIds.includes('tEdge'));
});

test('a lexical member inside a moved head complex is not mistaken for an unmoved lower witness', () => {
  // Reduced topology of expansion-german-concord: verbI becomes verbC inside
  // the moved inflComplex/inflC, retaining its sister but changing clause slot.
  const node = (id, label, children = [], lineageId) => ({ id, label, children, ...(lineageId ? { lineageId } : {}) });
  const features = node('inflFeatures', 'I [finite, present, indicative, 3PL]');
  const verbTrace = node('verbTrace', 'V (head trace)', [], 'verbChain');
  const vp = node('vp', 'VP', [node('experiencer', 'DP'), node('vbar', 'V′', [node('themeTrace', 'DP'), verbTrace])]);
  const inflection = (id, member) => node(id, 'I', [node(member, 'V', [], 'verbChain'), features], 'inflChain');
  const clause = head => node('ip', 'IP', [node('subjectIP', 'DP'), node('ibar', 'I′', [vp, head])]);
  const prior = [clause(inflection('inflComplex', 'verbI'))];
  const current = [node('cp', 'CP', [node('cbar', 'C′', [
    node('cHead', 'C', [inflection('inflC', 'verbC')]),
    clause(node('inflTrace', 'I (head trace)', [], 'inflChain'))
  ])])];
  const relation = {
    relation: 'Successive head chain',
    anchors: { basePosition: 'verbTrace', intermediatePosition: 'inflTrace', lexicalHead: 'verbC' },
    values: { headMovementConstraint: 'satisfied by successive movement through I' }
  };
  const movement = recoverMovementEvidence(relation, current, prior).movement;
  assert.equal(movement?.sourceNodeId, 'verbTrace');
  assert.equal(movement?.targetNodeId, 'verbC');
  assert.equal(movement?.transition, true);
});

test('a chain extension uses its explicit preceding occurrence, retaining earlier chain members', () => {
  const c = fixture('raising-hop');
  const movement = recover(c, 0).movement;
  assert.equal(movement?.sourceNodeId, 'embeddedSubjectTrace');
  assert.equal(movement?.targetNodeId, 'matrixSubjectDP');
  assert.equal(movement?.priorSourceNodeId, 'embeddedSubjectDP');
  assert.equal(movement?.transition, true);
  const steps = prepareReplay({ ...c, includePlayback: true }).playbackSteps;
  const moment = steps.find(s => s.replayRelationIdentity?.stageIndex === 1 && s.replayRelationIdentity.relationIndex === 0);
  assert(moment.replayVisibleNodeIds.includes('embeddedSubjectTrace'));
  assert(moment.replayVisibleNodeIds.includes('matrixSubjectDP'));
  assert(moment.replayVisibleNodeIds.includes('objectTrace'));
});

for (const id of ['covert-object-low', 'covert-object-high']) test(`${id}: a contained operator does not compete with its explicit landing occurrence`, () => {
  const c = fixture(id), original = structuredClone(c);
  const movement = recover(c, 0).movement;
  assert.equal(movement?.sourceNodeId, 'ok');
  assert.equal(movement?.targetNodeId, 'okh');
  assert.equal(movement?.transition, true);
  const dispatch = dispatchStageRelations(c.derivationStages)[1][0];
  assert(dispatch.claims.some(claim => claim.tier === 2 && claim.facet.recipe.id === 'scope.movement'));
  assert.deepEqual(c, original);
  c.derivationStages[1].relations[0].anchors.operator = 'sqh';
  assert.equal(recover(c, 0).movement, undefined, 'an unrelated competing operator stays ambiguous');
});

for (const id of ['head-trace', 'complex-head-trace']) test(`${id}: synonymous trace witness roles resolve the exact head-movement signature`, () => {
  const c = fixture(id);
  const result = dispatchStageRelations(c.derivationStages)[1][0];
  assert(result.claims.some(claim => claim.tier === 1 && claim.registryEntryId === 'trajectory.head'),
    JSON.stringify(result.tier1Dispatch.signatureIssues));
});

const leaf=(id,label,word=id)=>({id,label,word});
const forest=[{id:'clause',label:'TP',children:[
 {id:'nominal',label:'D',children:[leaf('det','D'),{id:'nominalCore',label:'N',children:[leaf('adj','A'),leaf('noun','N')]}]},
 leaf('subject','DP'),leaf('object','DP'),leaf('trace','DP'),leaf('inflection','I⁰'),leaf('verb','V'),leaf('otherVerb','V'),leaf('neg','Neg'),leaf('adv','Adv'),
 {id:'complement',label:'CP',children:[leaf('c','C'),leaf('embedded','TP')]}
]}];
const dispatch=(relation,currentForest=forest)=>dispatchRelationClaims({relation,currentForest,stageIndex:0,relationIndex:0});
const plan=(relation,currentForest=forest)=>compileRelationRenderPlan([{statement:'',stageRecord:'',workspaceForest:currentForest,relations:[relation]}]).frames[0].items;
const recipes=(relation,currentForest=forest)=>dispatch(relation,currentForest).claims.filter(c=>c.tier===2).map(c=>c.facet.recipe.id);
const paths=relation=>plan(relation).filter(item=>item.kind==='directed-path');
const theta=relation=>plan(relation).find(item=>item.plaqueStyle==='theta-grid');

test('explicit theta scopes retain generic governors, selected complements and exact thematic occurrences',()=>{
 for(const relation of [
  {relation:'internal theta assignment',anchors:{governor:'verb',argument:'object'},values:{thetaRole:'Theme'}},
  {relation:'selected complement theta assignment',anchors:{selector:'verb',complement:'complement'},values:{thetaRole:'propositional Content'}},
  {relation:'argument dependency',anchors:{predicate:'verb',thematicOccurrence:'trace'},values:{argumentRole:'theme of this predicate'}}
 ]){
  const before=structuredClone(relation);assert(theta(relation),JSON.stringify(relation));assert.deepEqual(relation,before);
 }
 const mixed={relation:'argument-chain licensing',anchors:{lexicalLicensor:'verb',thetaAndCasePosition:'trace',chainHead:'object'},values:{thetaRole:'Theme',case:'accusative'}};
 assert.deepEqual(theta(mixed).thetaRoles.map(r=>r.nodeId),['trace']);
 assert(paths(mixed).some(p=>p.fromNodeId==='verb'&&p.toNodeId==='trace'&&p.pathStyle==='case-assignment'));
});

test('theta meaning is not inferred from bare selection, prose, uncertain assertions or competing owners',()=>{
 const base={relation:'internal theta assignment',anchors:{governor:'verb',argument:'object'},values:{thetaRole:'Theme'}};
 for(const r of [
  {...base,relation:'complement selection'}, {...base,relation:'possible internal theta assignment'},
  {...base,relation:'no internal theta assignment'}, {...base,anchors:{...base.anchors,selector:'otherVerb'}},
  {...base,values:{description:'Theme'}}, {...base,anchors:{governor:'verb',argument:'missing'}},
  {...base,values:{thetaRole:['Theme','Agent']}}
 ])assert(!theta(r),JSON.stringify(r));
});

test('qualified Case fields keep independently paired literal rows and exact endpoints',()=>{
 const r={relation:'government and internal-argument Case licensing',anchors:{governor:'verb',accusativeArgument:'object',dativeArgument:'subject'},values:{accusativeArgument:'accusative',dativeArgument:'lexically selected dative'}};
 const original=structuredClone(r),p=paths(r);assert.equal(p.length,2);assert.deepEqual(p.map(x=>x.toNodeId).sort(),['object','subject']);assert.deepEqual(r,original);
 const open={relation:'matrix Case licensing',anchors:{objectLicensor:'verb',objectNP:'object'},values:{objectNP:'abstract object Case without an overt suffix'}};
 // Babel does not parse prose (lead decision, 30 Oct 2026): a Case value with "without" draws no Case path.
 assert(!paths(open).some(x=>x.toNodeId==='object'));
 const finite={relation:'nominative Case licensing',anchors:{finiteLicenser:'inflection',subject:'subject'},values:{case:'nominative'}};
 assert(paths(finite).some(x=>x.fromNodeId==='inflection'&&x.toNodeId==='subject'));
});

test('same-key Case scopes reject missing or ambiguous pairings and denied claims',()=>{
 const base={relation:'Case licensing',anchors:{governor:'verb',dativeArgument:'object'},values:{dativeArgument:'dative'}};
 for(const r of [
  {...base,anchors:{...base.anchors,licensor:'otherVerb'}}, {...base,values:{otherArgument:'dative'}},
  {...base,values:{dativeArgument:['dative','accusative']}}, {...base,relation:'possible Case licensing'},
  {...base,relation:'no Case licensing'}, {...base,anchors:{governor:'verb',dativeArgument:'missing'}},
  {...base,relation:'an observation about nouns'}
 ])assert.equal(paths(r).length,0,JSON.stringify(r));
});

test('nominal controller and plural targets retain direction with exact item ownership',()=>{
 const r={relation:'Nominal concord',anchors:{controller:'noun',targets:['det','adj']},values:{features:'feminine singular'}};
 assert.deepEqual(recipes(r),['feature.dependency']);
 const claim=dispatch(r).claims.find(c=>c.tier===2);
 const targets=claim.consumedEvidence.find(x=>x.field==='anchors'&&x.key==='targets');
 assert(targets);assert.deepEqual(targets.itemIndices??[0,1],[0,1]);
 assert.equal(plan(r).filter(x=>x.linkStyle==='feature-sharing').length,0);
 assert.deepEqual(paths(r).map(x=>[x.fromNodeId,x.toNodeId]),[['noun','det'],['noun','adj']]);
 for(const bad of [
  {...r,relation:'Control'}, {...r,relation:'possible Nominal concord'}, {...r,relation:'failed Nominal concord'},
  {...r,anchors:{controller:'verb',targets:['det','adj']}}, {...r,anchors:{controller:'noun',targets:['det','det']}},
  {...r,anchors:{controller:'noun',targets:['det','subject']}}, {...r,values:{features:''}},
  {...r,values:{features:'feminine singular',outcome:'pending'}}
 ])assert(!recipes(bad).includes('feature.dependency'),JSON.stringify(bad));
});

test('category-proven inflection and literal feature domains recover without head movement',()=>{
 for(const r of [
  {relation:'finite subject licensing',anchors:{finiteInflection:'inflection',subject:'subject'},values:{agreement:'third-person singular',case:'nominative'}},
  {relation:'null-subject licensing',anchors:{agreement:'inflection',subject:'subject',inflectedPredicate:'verb'},values:{agreement:'third-person singular'}},
  {relation:'tense agreement',anchors:{tenseHead:'inflection',inflectedVerb:'verb'},values:{tense:'past'}},
  {relation:'jussive licensing',anchors:{licenser:'neg',target:'verb',finiteHead:'inflection'},values:{mood:'jussive',form:'x'}}
 ]){assert(recipes(r).includes('feature.dependency'),JSON.stringify(r));assert(!recipes(r).includes('movement.path'));}
 const badCategory=structuredClone(forest);badCategory[0].children.find(x=>x.id==='inflection').label='N';
 assert(!recipes({relation:'finite subject licensing',anchors:{finiteInflection:'inflection',subject:'subject'},values:{agreement:'third-person singular'}},badCategory).includes('feature.dependency'));
 for(const name of ['possible tense agreement','no tense agreement','failed tense agreement']){
  const r={relation:name,anchors:{tenseHead:'inflection',inflectedVerb:'verb'},values:{tense:'past'}};
  assert(!paths(r).some(p=>!p.outcome),name);
 }
});

test('polarity dependent is recovered only inside an asserted polarity licensing claim',()=>{
 const base={relation:'temporal polarity licensing',anchors:{licenser:'neg',dependent:'adv'},values:{reading:'yet'}};
 assert(recipes(base).includes('polarity.licensing'));
 for(const r of [
  {...base,relation:'temporal licensing'}, {...base,relation:'possible temporal polarity licensing'},
  {...base,relation:'no temporal polarity licensing'}, {...base,anchors:{licenser:'neg',dependent:'missing'}},
  {...base,values:{reading:'yet',outcome:'failed'}}
 ])assert(!recipes(r).includes('polarity.licensing'),JSON.stringify(r));
});

test('explicit nominal comparison failure keeps its negative outcome and excludes contextual NP',()=>{
 const r={relation:'Nominal number-concord violation',anchors:{demonstrative:'det',nominal:'nominal',noun:'noun'},values:{demonstrativeNumber:'plural',nounNumber:'singular',status:'incompatible in standard English'}};
 const p=paths(r);assert.equal(p.length,2);assert(p.every(x=>x.outcome==='blocked'&&x.fromNodeId==='det'&&x.toNodeId==='noun'));
 assert.deepEqual(p.map(x=>x.featureRow),[{label:'demonstrativeNumber',value:'plural'},{label:'nounNumber',value:'singular'}]);
 for(const bad of [
  {...r,relation:'Nominal concord'}, {...r,values:{...r.values,status:'compatible'}},
  {...r,values:{...r.values,status:'not incompatible'}}, {...r,values:{...r.values,status:'incompatible but possible'}},
  {...r,values:{...r.values,nominalNumber:'plural'}}, {...r,values:{demonstrativeNumber:'plural',status:'failed'}}
 ])assert(!recipes(bad).includes('feature.dependency'),JSON.stringify(bad));
});

test('qualified recovery requires a complete asserted clause and preserves independent siblings',()=>{
 const caseRecord={relation:'matrix Case licensing',anchors:{governor:'verb',dativeArgument:'object'},values:{dativeArgument:'dative'}};
 for(const name of ['no internal-argument Case licensing','possible matrix Case licensing','not matrix Case licensing',
  'no lexical Case licensing','failed matrix Case licensing','an inquiry about matrix Case licensing'])
  assert.equal(paths({...caseRecord,relation:name}).length,0,name);
 const thematic={relation:'argument dependency',anchors:{predicate:'verb',thematicOccurrence:'trace'},values:{thetaRole:'Theme'}};
 for(const prefix of ['Possible','No','rejected','denied','absence of','whether there is'])
  assert(!theta({...thematic,relation:`${prefix} argument dependency`}),prefix);
 for(const relation of ['theme role assignment; failed agreement','theme role assignment; no Case licensing'])
  assert(theta({relation,anchors:{predicate:'verb',argument:'object'},values:{role:'Theme'}}),relation);
 const mood={relation:'jussive licensing',anchors:{licenser:'neg',target:'verb',finiteHead:'inflection'},values:{mood:'jussive'}};
 const polarity={relation:'temporal polarity licensing',anchors:{licenser:'neg',dependent:'adv'},values:{reading:'yet'}};
 for(const prefix of ['unlicensed','rejected','denied','absence of','whether there is','an inquiry about']){
  assert(!recipes({...mood,relation:`${prefix} ${mood.relation}`}).includes('feature.dependency'),prefix);
  assert(!recipes({...polarity,relation:`${prefix} ${polarity.relation}`}).includes('polarity.licensing'),prefix);
 }
});

test('inflectional head evidence does not flatten projection levels or infer compound heads',()=>{
 const record={relation:'tense agreement',anchors:{tenseHead:'inflection',inflectedVerb:'verb'},values:{tense:'past'}};
 for(const label of ['T′','Agr′','TP','T+V']){
  const changed=structuredClone(forest);changed[0].children.find(n=>n.id==='inflection').label=label;
  assert(!recipes(record,changed).includes('feature.dependency'),label);
 }
 for(const label of ['T','T°','T⁰','T0','I^0','Agr']){
  const changed=structuredClone(forest);changed[0].children.find(n=>n.id==='inflection').label=label;
  assert(recipes(record,changed).includes('feature.dependency'),label);
 }
 const subjectAgreement={relation:'subject-verb agreement',anchors:{finiteHead:'inflection',inflectedVerb:'verb',subject:'subject'},values:{number:'singular',person:'third'}};
 assert.deepEqual(paths(subjectAgreement).map(p=>p.toNodeId),['subject','subject']);
});

const node = (id, label, children = [], extra = {}) => ({ id, label, children, ...extra });
const stage = (workspaceForest, relations = []) => ({
  statement: 'Authored state', stageRecord: '', workspaceForest, relations
});
const inspect = (relation, currentForest, priorForest) => {
  const dispatch = dispatchRelationClaims({
    relation, currentForest, priorForest, stageIndex: priorForest ? 1 : 0, relationIndex: 0
  });
  const stages = [...(priorForest ? [stage(priorForest)] : []), stage(currentForest, [relation])];
  return { dispatch, items: compileRelationRenderPlan(stages).frames.at(-1).items };
};
const hasFacet = (result, id) => result.dispatch.facets.some(facet => facet.recipe.id === id);

const ellipsisForest = (silent = true) => [
  node('first-clause', 'IP', [
    node('first-i', 'I'),
    node('antecedent', 'VP', [node('first-v', 'V', [], { word: 'read' })])
  ]),
  node('second-clause', 'IP', [
    node('licensing-i', 'I', [], { word: 'did' }),
    node('elided', 'VP', [
      node('elided-v', 'V', [], { word: 'read' }),
      node('elided-object', 'DP', [node('elided-n', 'N', [], { word: 'books' })])
    ], silent ? { silent: true } : {})
  ])
];
const ellipsisRelation = (role = 'elidedVP') => ({
  relation: 'An authored relation',
  anchors: { antecedentVP: 'antecedent', [role]: 'elided', licensor: 'licensing-i' }
});

test('an explicit elided VP earns ghosting of its exact silent subtree', () => {
  const relation = ellipsisRelation();
  const forest = ellipsisForest();
  const before = structuredClone({ relation, forest });
  const result = inspect(relation, forest);
  assert(hasFacet(result, 'ellipsis.site'));
  const ghosts = result.items.filter(item => item.kind === 'ellipsis-site');
  assert.equal(ghosts.length, 1);
  assert.equal(ghosts[0].tier2FacetId, 'ellipsis.site');
  assert.deepEqual(ghosts[0].ghostNodeIds, ['elided', 'elided-v', 'elided-object', 'elided-n']);
  assert.equal(result.dispatch.primaryRelation.anchors?.licensor, 'licensing-i');
  assert(result.dispatch.claims.some(claim => claim.tier === 3
    && claim.consumedEvidence.some(ref => ref.field === 'anchors' && ref.key === 'licensor')));
  assert(!hasFacet(result, 'feature.dependency'), 'a generic licensor does not establish Case or agreement');
  assert(!result.items.some(item => item.kind === 'directed-path' || item.kind === 'trajectory'));
  assert.deepEqual({ relation, forest }, before);
});

test('an elided VP role does not ghost an overt subtree', () => {
  const result = inspect(ellipsisRelation(), ellipsisForest(false));
  assert(!hasFacet(result, 'ellipsis.site'));
  assert(!result.items.some(item => item.kind === 'ellipsis-site'));
});

test('nearby role spellings do not assert ellipsis', () => {
  for (const role of ['elidedVPContext', 'possibleElidedVP', 'VP']) {
    const result = inspect(ellipsisRelation(role), ellipsisForest());
    assert(!hasFacet(result, 'ellipsis.site'), role);
    assert(!result.items.some(item => item.kind === 'ellipsis-site'), role);
  }
});

const occurrence = (id, silent = false) => node(id, 'DP', [], {
  word: 'which', lineageId: 'object', ...(silent ? { silent: true } : {})
});
const movementForest = moved => [node('cp', 'CP', [
  ...(moved ? [occurrence('upper')] : []),
  node('cbar', 'C′', [
    node('c', 'C', [], { word: 'that' }),
    node('tp', 'TP', [
      node('t', 'T'),
      node('vp', 'VP', [node('v', 'V', [], { word: 'read' }), occurrence('lower', moved)])
    ])
  ])
])];

test('movement to a clause edge does not independently assert a phase edge', () => {
  const relation = {
    relation: 'An authored relation',
    anchors: { edge: 'upper', lower: 'lower' },
    priorAnchors: { source: 'lower' }
  };
  const result = inspect(relation, movementForest(true), movementForest(false));
  const paths = result.items.filter(item => item.kind === 'trajectory');
  assert.equal(paths.length, 1);
  assert.equal(paths[0].sourceNodeId, 'lower');
  assert.equal(paths[0].targetNodeId, 'upper');
  assert(!hasFacet(result, 'phase.edge'));
  assert(!result.items.some(item => item.domainStyle === 'transfer-edge'));
});

test('an explicit phase-edge role preserves its existing outline', () => {
  const relation = { relation: 'An authored relation', anchors: { phaseEdge: 'upper' } };
  const result = inspect(relation, movementForest(true));
  assert(hasFacet(result, 'phase.edge'));
  const outlines = result.items.filter(item => item.domainStyle === 'transfer-edge');
  assert.equal(outlines.length, 1);
  assert.equal(outlines[0].rootNodeId, 'upper');
  assert.deepEqual(outlines[0].memberNodeIds, ['upper']);
});

test('a phase anchor qualifies its explicitly associated edge', () => {
  const relation = { relation: 'An authored relation', anchors: { phase: 'cp', edge: 'upper' } };
  const result = inspect(relation, movementForest(true));
  assert(hasFacet(result, 'phase.edge'));
  const outlines = result.items.filter(item => item.domainStyle === 'transfer-edge');
  assert.equal(outlines.length, 1);
  assert.equal(outlines[0].rootNodeId, 'upper');
});

test('a similar phase-edge field does not earn an outline', () => {
  const relation = { relation: 'An authored relation', anchors: { phaseEdgeComment: 'upper' } };
  const result = inspect(relation, movementForest(true));
  assert(!hasFacet(result, 'phase.edge'));
  assert(!result.items.some(item => item.domainStyle === 'transfer-edge'));
});
