import assert from 'node:assert/strict';
import { Ray, Vector3 } from 'three';

// Index the receiving surface by height, so we can test real posed
// geometry in the offline suite without comparing every pair of faces.
export function assertClear(edges,panels,label){
  assert.ok(edges.length&&panels.length,'missing geometry at '+label);
  const band=y=>Math.floor(y*80);
  const rows=new Map();
  for(const face of panels){
    const [a,b,c]=face;
    const end=band(Math.max(a.y,b.y,c.y));
    for(let j=band(Math.min(a.y,b.y,c.y));j<=end;j++){
      if(!rows.has(j))rows.set(j,[]);
      rows.get(j).push(face);
    }
  }
  const ray=new Ray(),hit=new Vector3();
  for(const [p,q] of edges){
    ray.origin.copy(p);
    ray.direction.subVectors(q,p);
    const end=band(Math.max(p.y,q.y)),length=p.distanceToSquared(q);
    for(let j=band(Math.min(p.y,q.y));j<=end;j++)for(const [a,b,c] of rows.get(j)??[]){
      if(ray.intersectTriangle(a,b,c,false,hit)&&hit.distanceToSquared(p)<length){
        assert.fail(label+' at '+hit.toArray().map(n=>n.toFixed(3)).join(', '));
      }
    }
  }
}
