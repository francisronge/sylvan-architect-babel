import { BufferAttribute, type BufferGeometry, DynamicDrawUsage, type TypedArray } from 'three';

// Paper and cloth keep the same indexed triangles throughout the shot.
// Accumulate their area-weighted normals in the upload buffer as they bend.
export function surfaceNormals(geometry:BufferGeometry,verticesPerRing=0){
  const p=geometry.attributes.position.array;
  const faces=geometry.index!.array;
  const n=new Float32Array(p.length);
  const normal=new BufferAttribute(n,3).setUsage(DynamicDrawUsage);
  geometry.setAttribute('normal',normal);
  if(verticesPerRing)return sleeveNormals(p,normal,verticesPerRing);
  return ()=>{
    n.fill(0);
    for(let i=0;i<faces.length;i+=3){
      const a=3*faces[i],b=3*faces[i+1],c=3*faces[i+2];
      const ux=p[c]-p[b],uy=p[c+1]-p[b+1],uz=p[c+2]-p[b+2];
      const vx=p[a]-p[b],vy=p[a+1]-p[b+1],vz=p[a+2]-p[b+2];
      const x=uy*vz-uz*vy,y=uz*vx-ux*vz,z=ux*vy-uy*vx;
      n[a]+=x;n[a+1]+=y;n[a+2]+=z;
      n[b]+=x;n[b+1]+=y;n[b+2]+=z;
      n[c]+=x;n[c+1]+=y;n[c+2]+=z;
    }
    for(let i=0;i<n.length;i+=3){
      const x=n[i],y=n[i+1],z=n[i+2];
      const k=1/(Math.sqrt(x*x+y*y+z*z)||1);
      n[i]=k*x;n[i+1]=k*y;n[i+2]=k*z;
    }
    normal.needsUpdate=true;
  };
}

// The sleeve is a grid of quads with the same diagonal. At each point,
// its six incident triangles form a hexagon A B C D E F. The two quads
// ABCF and CDEF have the same total area vector as the fan, using just
// two crosses of opposite diagonals. Collapse missing faces at the hems.
function sleeveNormals(p:TypedArray,normal:BufferAttribute,verticesPerRing:number){
  const n=normal.array, stride=verticesPerRing*3;

  return ()=>{
    for(let start=0;start<p.length;start+=stride){
      const seam=start+stride-3,first=start===0,last=seam+3===p.length;
      for(let i=start;i<seam;i+=3){
        const a=last?i:i+stride,b=i+3;
        const c=first?i:b-stride,d=first?i:i-stride;
        const e=i===start?seam-3:i-3,f=last?i:e+stride;

        const ux=p[a]-p[c],uy=p[a+1]-p[c+1],uz=p[a+2]-p[c+2];
        const vx=p[b]-p[f],vy=p[b+1]-p[f+1],vz=p[b+2]-p[f+2];
        const rx=p[c]-p[e],ry=p[c+1]-p[e+1],rz=p[c+2]-p[e+2];
        const sx=p[d]-p[f],sy=p[d+1]-p[f+1],sz=p[d+2]-p[f+2];
        const x=uy*vz-uz*vy+ry*sz-rz*sy;
        const y=uz*vx-ux*vz+rz*sx-rx*sz;
        const z=ux*vy-uy*vx+rx*sy-ry*sx;
        const inv=1/(Math.sqrt(x*x+y*y+z*z)||1);
        n[i]=x*inv;n[i+1]=y*inv;n[i+2]=z*inv;
      }
      // The UV seam has two vertices with one position and normal.
      n[seam]=n[start];n[seam+1]=n[start+1];n[seam+2]=n[start+2];
    }
    normal.needsUpdate=true;
  };
}
