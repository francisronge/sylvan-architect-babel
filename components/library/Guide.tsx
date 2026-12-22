import { useId, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import type { Destination } from './scene/pick';
import { Fleuron } from './Engraving';

// An axonometric cut through the gallery, looking along the passage on
// the left at arrival. Each reference and its key are one button.
const places = [
  {letter:'A',name:'The well',goal:{kind:'well'},x:99,y:398,u:190,v:333,
    zone:'M150 255H265L312 321L267 404H140L99 319Z'},
  {letter:'B',name:'Annotations',goal:{kind:'copy',side:-1},x:267,y:79,u:345,v:200,
    zone:'M296 137L376 117V250L315 269Z'},
  {letter:'C',name:'Mirror & backups',goal:{kind:'mirror',side:-1},x:378,y:45,u:406,v:159,
    zone:'M376 117L426 98L435 222L376 248Z'},
  {letter:'D',name:'Spiral stair',goal:{kind:'stair',side:-1},x:565,y:332,u:482,v:241,
    zone:'M429 43H506L538 119V276L479 341H420V226L439 194Z'},
  {letter:'E',name:'Next gallery',goal:{kind:'passage',side:-1},x:664,y:279,u:646,v:161,
    zone:'M536 53L687 17L740 26V221L591 266L541 182Z'},
] as const;

export function Guide({travel,stair,next,below}:{
  travel:(place:Destination)=>void; stair?:string; next:string; below:boolean;
}) {
  const id=useId();
  const [open,setOpen]=useState<string>();
  const notes={
    well:'Look up or down the shaft. Deleted books fall through it.',
    copy:'Edit a copy: nodes, relations, triangles and notes.',
    mirror:'Save your Tree Bank to a file or import a backup.',
    stair:below?'Climb back up to your saved trees.':'Go down to restore deleted trees or erase them for good.',
    passage:next,
  };
  return <div className="lib-atlas" onKeyDown={e=>{
    if(e.key==='Escape'&&open){e.preventDefault();setOpen(undefined);}
  }}>
    <img width={1480} height={1048} src="/library/itinerary.webp" alt="" draggable={false}/>
    <div className="lib-key">
      <Fleuron/>
      {places.map(({letter,name,goal,x,y,u,v,zone})=>{
        const expanded=open===letter;
        const noteId=id+letter;
        const about=name.toLowerCase();
        return <div key={letter} className="lib-place">
          <button onClick={()=>travel(goal)} aria-label={name} aria-describedby={noteId}>
            <i aria-hidden="true">{letter}</i>
            {goal.kind==='stair'&&stair?<span className="lib-route">{name}<em>{stair}</em></span>:name}
            <span className="lib-key-plate" aria-hidden="true">
              <svg viewBox="0 0 740 524">
                <path d={`M${x} ${y} L${u} ${v}`} stroke="#f8edd3" strokeWidth="4"/>
                <path d={`M${x} ${y} L${u} ${v}`} stroke="currentColor" strokeWidth="1.7"/>
                <circle cx={u} cy={v} r="5" fill="currentColor" stroke="#f8edd3" strokeWidth="2"/>
                <path d={zone} fill="transparent" pointerEvents="all"/>
                <path d={`M${x} ${y} L${u} ${v}`} stroke="transparent" strokeWidth="29" pointerEvents="stroke"/>
              </svg>
              <span className="lib-landmark" style={{left:x/740*100+'%',top:y/524*100+'%'}}><i>{letter}</i></span>
            </span>
          </button>
          <button className="lib-disclosure" aria-label={'About '+(name==='Annotations'||about.startsWith('the ')?about:'the '+about)}
            aria-expanded={expanded} aria-controls={noteId} onClick={e=>{
              // WebKit leaves focus on the dialog after a tap, so Escape
              // would close the entire map along with the note.
              e.currentTarget.focus({preventScroll:true});
              setOpen(expanded?undefined:letter);
            }}>
            <ChevronDown size="0.88em" strokeWidth={1.7} aria-hidden="true"/>
          </button>
          <p id={noteId} dir="auto" hidden={!expanded}>{notes[goal.kind]}</p>
        </div>;
      })}
    </div>
  </div>;
}
