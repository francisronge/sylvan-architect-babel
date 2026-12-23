import type { ReactNode } from 'react';

// Each relation as Replay draws it, small enough to stand beside its name:
// a word is a dot, a branch is bark, a plaque is a box.
const word=(x:number,y:number)=><circle className="w" cx={x} cy={y} r="1.5"/>;
const head=(x:number,y:number,turn:number)=><path className="h" transform={`translate(${x} ${y})rotate(${turn})`} d="M1 0L-3.6 -2.1V2.1Z"/>;
const box=(x:number,y:number,w:number,h:number)=><rect className="b" x={x} y={y} width={w} height={h} rx="1.2"/>;
const row=(x:number,y:number,w:number)=><path className="t" d={`M${x} ${y}h${w}`}/>;
const arc=<><path d="M25 4.5Q15 16.5 4.2 6"/>{head(3.8,5.5,-132)}{word(26,3)}{word(3,2.5)}</>;

const drawings:Record<string,ReactNode>={
  AbarMove:arc,
  AMove:<><path d="M21 5Q13 14 7.2 6.5"/>{head(6.8,6,-130)}{word(22,3.5)}{word(6,3)}</>,
  HeadMove:<><path d="M20 7Q14 12 8.3 7.8"/>{head(7.9,7.5,-142)}{word(21,5)}{word(7,5)}<path className="k" d="M7 4L10.5 1.5 14 4"/></>,
  Lowering:<><path d="M5 4.5Q10 13 18.7 11.3"/>{head(19.2,11.2,-10)}{word(4,3)}{word(22,10.5)}</>,
  Scrambling:arc,
  Agree:<>{word(3,3)}{box(6,4,11,8)}{row(8,7,7)}{row(8,9.5,5)}<path className="d" d="M18 8H24"/>{word(25.5,8)}</>,
  CaseAssignment:<>{word(5,3)}<path d="M5 5.5Q5 9 8.6 9"/>{head(9.5,9,0)}{box(11,5.5,13,7)}{row(13.5,9,8)}</>,
  ThetaAssignment:<>{box(6,2.5,16,10)}<path d="M6 7.5H22M14 2.5V12.5"/>{row(8,5,4)}{row(16,5,4)}</>,
  Binding:<><ellipse className="b" cx="14" cy="7.5" rx="12" ry="5.8"/>{word(9,7.5)}{word(19,7.5)}</>,
  FeatureBundle:<>{word(5,4)}{box(8,3.5,15,8)}{row(10.5,6.5,10)}{row(10.5,9,6)}</>,
  FeatureSharing:<>{word(5,2.5)}{word(23,2.5)}<path d="M5 5Q5 7.5 14 7.5T23 5"/>{box(9,7.5,10,5.5)}{row(11.5,10.3,5)}</>,
  MultipleAgree:<>{word(4,3)}<path d="M4 5Q5 7.5 10.5 7.5M4 5Q5 12.5 19 9.5"/>{head(11.5,7.5,0)}{head(20,9.2,-14)}{word(14.5,7.5)}{word(23.5,8)}</>,
  DependentCase:<>{box(2.5,2,9,5)}{row(4.5,4.5,5)}<path d="M7 7V11.5H17"/>{box(17,8.5,9,5)}{row(19,11,5)}</>,
  Identity:<>{word(5,5)}<path className="d" d="M8 5H20"/>{word(23,5)}<path className="i" d="M8 10v2.5M23 10v2.5"/></>,
  Coreference:<>{word(5,5)}{word(23,5)}<path className="i" d="M8 8v3M26 8v3"/></>,
  Control:<><path className="d" d="M23 5V11H5V6.5"/>{head(5,5.5,-90)}{word(23,3.5)}{word(5,2)}</>,
  OperatorVariableBinding:<><path d="M23 10Q19 3 8 4"/>{head(7,4.1,176)}{word(23,12)}{word(4,4.5)}</>,
  Predication:<>{word(5,4)}{word(23,4)}<path className="d" d="M5 6.5V11H23V6.5"/></>,
  PairMerge:<><path className="d" d="M14 2.5Q14 6 6 10.5M14 2.5Q14 6 22 10.5"/>{word(5,12)}{word(23,12)}</>,
  Phase:<><path d="M3 9Q14 -2.5 25 9"/><path className="k" d="M14 6L8 12M14 6L20 12"/></>,
  Ellipsis:<><path className="k q" d="M14 3L7 10M14 3L21 10"/><g className="q">{word(6.5,12)}{word(21.5,12)}</g></>,
  Intervention:<><path className="d" d="M24 9.5H4V5"/>{head(4,4,-90)}<path d="M12 7.3l4.4 4.4M16.4 7.3l-4.4 4.4"/>{word(25,7)}</>,
  BlockedExtraction:<><path d="M24 5Q15 14.5 5 5.5"/>{head(4.5,5,-132)}<path d="M13 5.5V13.5"/>{word(25,3.5)}{word(3.5,2.5)}</>,
  IllicitAnalysis:<><path d="M9 4.5v6M6.4 6l5.2 3M6.4 9l5.2-3"/>{word(18,7.5)}</>,
};

export const RelationInk=({relation}:{relation:string})=><svg className="ann-ink-mark" viewBox="0 0 28 15" aria-hidden="true">{drawings[relation]}</svg>;
