import type { ReactNode } from 'react';

// Small examples for the picker. They describe the relation, leaving the
// actual marks and their geometry to Replay.
function node(x:number,y:number,text:string,sub?:string) {
  return <text x={x} y={y}>{text}{sub&&<tspan dy="4">{sub}</tspan>}</text>;
}
function word(x:number,y:number,text:string,sub?:string) {
  return <g className="sample-word">{node(x,y,text,sub)}</g>;
}
function arrow(x:number,y:number,angle:number) {
  return <path className="sample-tip" d="M0 0 -7 -3 -5.5 0 -7 3Z" transform={`translate(${x} ${y}) rotate(${angle})`}/>;
}
function fork(x:number,y:number,span=22,h=10) {
  return <path className="sample-bough" d={[-span,span].map(d=>
    `M${x} ${y} c0 ${h*.5} ${d} ${h*.5} ${d} ${h}`).join(' ')}/>;
}
function plate(x:number,y:number,w:number,text:string) {
  return <g className="sample-plaque">
    <rect x={x} y={y} width={w} height="17" rx="3"/>
    {node(x+w/2,y+12,text)}
  </g>;
}
function cross(x:number,y:number) {
  return <path className="sample-stop" d={`M${x-4} ${y-4}l8 8m-8 0 8-8`}/>;
}

const drawings:Record<string,ReactNode>={
  AbarMove:<>
    {node(41,10,'CP')}
    <path className="sample-bough" d="M16 17C16 14 41 16 41 12C41 16 64 14 64 17"/>
    <path className="sample-bough" strokeDasharray="1 3" d="M64 17L74 28"/>
    {word(16,28,'who')}<g opacity=".56">{word(74,39,'who')}</g>
    <path d="M65 41Q29 52 18 34"/>{arrow(16,31,-122)}
  </>,
  Agree:<>
    {node(17,16,'T')}{node(74,16,'DP')}
    {plate(2,23,30,'uφ')}{plate(58,23,32,'3sg')}
    <path d="M35 32H50"/>{arrow(55,32,0)}
  </>,
  CaseAssignment:<>
    {node(14,40,'v')}{node(69,41,'DP')}
    {plate(39,4,50,'ACC')}
    <path d="M14 28Q14 12 33 12"/>{arrow(37,12,0)}
    <path className="sample-dash" d="M64 23v6"/>
  </>,
  FeatureBundle:<g className="sample-plaque">
    <rect x="17" y="6" width="58" height="36" rx="3"/>
    {node(46,20,'[pers:3]')}{node(46,35,'[num:sg]')}
  </g>,
  ThetaAssignment:<g className="sample-plaque">
    <rect x="5" y="7" width="82" height="34" rx="3"/>
    <path d="M5 24H87M46 7V41"/>{node(25,19,'Agent')}{node(66,19,'Theme')}
    {word(25,36,'i')}{word(66,36,'j')}
  </g>,
  Identity:<>
    {node(15,18,'DP','i')}<g opacity=".68">{node(77,38,'DP','i')}</g>
    <path className="sample-bough" d="M31 13C46 13 46 33 60 33" strokeDasharray="1 4"/>
  </>,
  Coreference:<>
    {word(18,30,'Mia','i')}{word(73,30,'she','i')}
    <path className="sample-bough" strokeDasharray="1 4" d="M37 27H55"/>
  </>,
  Binding:<>
    <path className="sample-domain" d="M45 3C34 3 3 21 3 33Q3 45 15 45H77Q89 45 89 33C89 21 57 3 45 3Z"/>
    {node(46,16,'TP')}{word(20,36,'Mia','i')}{word(66,36,'herself','i')}
  </>,
  Control:<>
    {node(17,21,'DP','i')}{node(71,21,'PRO','i')}
    <path className="sample-dash" d="M17 26C26 45 59 45 70 27"/>
    <path d="M62 29l9-3-1 9"/>
  </>,
  Predication:<>
    {node(46,12,'PredP')}{fork(46,15,26,8)}
    {word(20,34,'Mia')}{word(72,34,'tall')}
    <path strokeDasharray="1 4" d="M21 39Q46 51 71 39"/>
  </>,
  HeadMove:<>
    {node(28,15,'v')}{fork(28,18,18,11)}{node(10,41,'V')}{node(46,41,'v')}
    {node(80,41,'V')}<path d="M80 28C79 5 54 4 38 10"/>{arrow(35,11,160)}
  </>,
  AMove:<>
    {node(43,11,'TP')}{fork(43,14,24,6)}{node(19,31,'DP')}{node(67,31,'VP')}
    <path className="sample-bough" d="M67 33l7 4"/><g opacity=".62">{node(80,46,'DP')}</g>
    <path d="M68 43C45 47 24 44 20 36"/>{arrow(19,33,-115)}
  </>,
  Lowering:<>
    {node(15,13,'T')}{node(65,13,'V')}{fork(65,16,16,10)}{node(49,39,'V')}{word(81,39,'-ed')}
    <path d="M15 17C15 47 35 46 62 38"/>{arrow(67,36,-20)}
  </>,
  Scrambling:<>
    {node(16,16,'DP','j')}{node(48,16,'DP','i')}{node(78,16,'V')}
    <path className="sample-bough" d="M48 23Q48 37 32 40M78 20Q78 38 66 40"/>
    <path d="M60 40C43 42 17 42 16 26"/>{arrow(16,22,-95)}
  </>,
  PairMerge:<>
    {node(46,13,'VP')}<path className="sample-bough" d="M46 16c0 6-24 6-24 13"/>
    {node(22,41,'VP')}{node(70,41,'AdvP')}
    <path className="sample-dash" d="M46 16c0 6 24 6 24 13"/>
  </>,
  MultipleAgree:<>
    {node(46,12,'T')}{node(14,42,'DP')}{node(78,42,'DP')}
    <path d="M46 16C46 24 14 15 14 25M46 16C46 24 78 15 78 25"/>
    {arrow(14,29,90)}{arrow(78,29,90)}
  </>,
  FeatureSharing:<>
    {plate(27,4,38,'num')}{node(14,44,'D')}{node(78,44,'N')}
    <path d="M14 31C14 17 35 34 35 21M78 31C78 17 57 34 57 21"/>
  </>,
  DependentCase:<>
    {node(18,12,'DP')}{node(76,43,'DP')}
    <path d="M18 18V39H59"/><circle cx="18" cy="18" r="2"/><circle cx="59" cy="39" r="2"/>
    {plate(40,13,44,'ACC')}
  </>,
  OperatorVariableBinding:<>
    {node(16,24,'Op','i')}{word(76,24,'x','i')}
    <path d="M16 30Q46 56 73 32"/>{arrow(75,30,-38)}
    <path className="sample-bough" d="M40 11H35V26H40M53 11H58V26H53"/>
  </>,
  Phase:<>
    <path d="M6 38C6-6 86-6 86 38"/>
    {node(46,22,'CP')}{fork(46,25,20,7)}{node(26,43,'C')}{node(66,43,'TP')}
  </>,
  Ellipsis:<>
    <path d="M17 7H10V42H17M75 7H82V42H75"/>
    <g opacity=".6">{node(46,17,'VP')}{fork(46,19,18,7)}{node(28,38,'V')}{node(64,38,'DP')}</g>
    <path d="M26 43L66 5"/>
  </>,
  Intervention:<>
    {node(12,16,'T')}{node(46,16,'DP')}{node(80,16,'DP')}
    <path d="M12 20Q12 34 37 34"/><path className="sample-dash" d="M55 34Q80 34 80 20"/>
    {cross(46,34)}
  </>,
  BlockedExtraction:<>
    <path className="sample-domain" d="M47 42V23Q47 11 67 11T87 23V42Z"/>
    {node(68,31,'DP')}{word(17,18,'who')}
    <path d="M68 34Q65 39 55 38M38 35Q20 33 17 25"/>{arrow(17,21,-100)}
    {cross(47,37)}
  </>,
  IllicitAnalysis:<>
    <text className="sample-judgment" x="16" y="40">*</text>
    {node(55,14,'TP')}{fork(55,17,21,10)}{node(34,40,'DP')}{node(76,40,'T')}
  </>,
};

export function RelationIllustration({relation}:{relation:string}) {
  const drawing=drawings[relation];
  if(!drawing)return null;
  return <svg className="ann-example" viewBox="0 0 92 48" aria-hidden="true" fill="none" stroke="currentColor"
    strokeWidth="1.45" strokeLinecap="round" strokeLinejoin="round" textAnchor="middle">{drawing}</svg>;
}
