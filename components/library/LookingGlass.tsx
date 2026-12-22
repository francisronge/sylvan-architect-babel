import { Fleuron } from './Engraving';

interface Props {
  save:()=>void;
  choose:()=>void;
  drag:boolean;
}

export function LookingGlass({save,choose,drag}:Props) {
  return <div className={'lib-silver'+(drag?' has-file':'')}>
    <div className="lib-inscription">
      <button aria-description="Save a copy of the library" onClick={save}>
        <span><b>Save backup</b><Fleuron/></span>
      </button>
      <button onClick={choose}>
        <span><b>{drag?'Drop to import':'Import a file'}</b><Fleuron/></span>
      </button>
    </div>
  </div>;
}
