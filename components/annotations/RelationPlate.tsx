import { plates } from './relationPlates';

/** A relation's drawing in the Orchard: Replay's own ink on a small tree. */
export function RelationPlate({relation}:{relation:string}) {
  const [viewBox,drawing]=plates[relation];
  return <svg className="ann-plate" viewBox={viewBox} aria-hidden="true" dangerouslySetInnerHTML={{__html:drawing}}/>;
}
