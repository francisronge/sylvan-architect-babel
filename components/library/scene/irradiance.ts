import { BufferAttribute, type BufferGeometry, Vector3 } from 'three';
import { COLUMNS, HEIGHT, ROWS, WALLS, WIDTH } from './architecture.ts';
import { Surface } from './joinery.ts';

// A single, repeating light map covers the long flat faces, including the
// entire front of each shelf. A shelf gets one chart, independent of its
// collection, so sorting a catalogue never moves a shadow.
export const MAP_SIZE = 2048;
export type Chart = { x: number; y: number; w: number; h: number; group: number; first: number };

export function mapSurfaces(meshes: BufferGeometry[]) {
  const charts: Chart[] = [];
  const a = new Vector3(), b = new Vector3(), d = new Vector3();
  function chart(group: number, first: number, width: number, height: number, scale = 70) {
    const w=Math.max(2,Math.ceil(width*scale)), h=Math.max(2,Math.ceil(height*scale));
    charts.push({group,first,x:0,y:0,w,h});
  }
  const fields=meshes.map((g,group)=>{
    const {position, pigment}=g.attributes;
    const field=new Float32Array(position.count*2);
    g.setAttribute('illumination',new BufferAttribute(field,2));
    const indices=g.index!.array;
    const end=g.userData.chartEnd??indices.length;
    for (let n=0; n<end; n+=6) {
      const first=indices[n];
      const grid=g.userData.grids?.[first];
      // Measure the chord at the original corners. Extra triangles never
      // move a neighbour's rectangle in the precomputed texture.
      if(grid)n+=6*(grid.cols*grid.rows-1);
      else if (indices[n+1]!==first+1 || indices[n+5]!==first+3) continue;
      a.fromBufferAttribute(position,first);
      b.fromBufferAttribute(position,first+(grid?grid.cols:1));
      d.fromBufferAttribute(position,first+(grid?(grid.cols+1)*grid.rows:3));
      const w=a.distanceTo(b), h=a.distanceTo(d);
      if (w*h<.002 || pigment.getW(first)===Surface.brass) continue;
      chart(group, first, w, h);
    }
    return field;
  });
  for (let i=0;i<WALLS.length*ROWS;i++) chart(-1,i,WIDTH*COLUMNS,HEIGHT,144);
  const shelves: Chart[]=[];
  let x=1,y=1,row=0;
  charts.sort((a,b)=>b.h-a.h || b.w-a.w);
  for (const c of charts) {
    if (x+c.w+2>MAP_SIZE) { y+=row+2; x=1; row=0; }
    if (y+c.h+1>MAP_SIZE) throw new Error('Gallery light map overflow.');
    c.x=x; c.y=y;
    x+=c.w+2;
    row=Math.max(row,c.h);
    if (c.group<0) {shelves[c.first]=c;continue;}
    const u=c.x/MAP_SIZE,v=c.y/MAP_SIZE,r=(c.x+c.w)/MAP_SIZE,t=(c.y+c.h)/MAP_SIZE;
    const grid=meshes[c.group].userData.grids?.[c.first];
    const field=fields[c.group];
    if(!grid)field.set([u,v,r,v,r,t,u,t],c.first*2);
    else {
      let offset=c.first*2;
      for(let j=0;j<=grid.rows;j++)for(let i=0;i<=grid.cols;i++){
        field[offset++]=u+(r-u)*i/grid.cols;
        field[offset++]=v+(t-v)*j/grid.rows;
      }
    }
  }
  return {charts,shelves};
}
