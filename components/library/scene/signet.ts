import {
  BufferAttribute, CylinderGeometry, DoubleSide, Matrix4, Mesh, ShaderMaterial,
  TorusGeometry, Vector3, type Bone,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// A tapered gold band and a table-cut green stone on the little finger.
// Its frame follows the proximal phalanx even as the hand turns over.
export function signet(finger: Bone,bookLight:{value:number}) {
  const material=new ShaderMaterial({
    side:DoubleSide,
    uniforms:{bookLight},
    vertexShader:`
      attribute float stone;
      varying vec3 n,p;
      varying float jade;
      varying vec2 st;
      void main(){
        n=normalMatrix*normal;
        p=(modelViewMatrix*vec4(position,1.)).xyz;
        jade=stone;
        st=position.xy/vec2(4.5,-5.04);
        gl_Position=projectionMatrix*vec4(p,1.);
      }`,
    fragmentShader:`
      uniform float bookLight;
      // Integrate both edges of a gold line over one pixel. At a
      // grazing angle the whole engraving can be only a few pixels.
      float inlay(float distanceToLine,float radius,float width){
        return smoothstep(-width,width,radius-distanceToLine)
              -smoothstep(-width,width,-radius-distanceToLine);
      }
      varying vec3 n,p;
      varying float jade;
      varying vec2 st;
      void main(){
        vec3 ray=reflect(normalize(p),normalize(n));
        float light=.5+.5*dot(ray,normalize(vec3(-.62,.43,.61)));
        vec3 band=vec3(.95,.62,.239)*(.23+.37*light+.46*smoothstep(.23,.51,ray.y));
        band+=vec3(.28,.245,.195)*pow(max(0.,1.-abs(ray.x-.21)),6.);
        float width=clamp(.296*(fwidth(st.x)+fwidth(st.y)),.026,.65);
        if(jade>.45) {
          float x=abs(st.x),y=st.y;
          float edge=max(abs(y),x*.866+abs(y)*.5);
          float tree=min(abs(x),min(abs(y-x-.025),abs(y-x+.255)));
          float foil=max(inlay(abs(edge-.722),.056,width),
            inlay(tree,.059,width)*(1.-smoothstep(.43-width,.43+width,length(st))));
          vec3 stone=vec3(.003,.126,.088)*(.72+light)+.048*ray.x;
          band=mix(stone,vec3(.996,.735,.298),foil*(1.48-.48*foil));
          float gleam=(y+x*.23+.33)*3.;
          band+=vec3(.036,.125,.07)*exp(-gleam*gleam);
        } else band+=vec3(.94,.81,.55)*smoothstep(.84,.99,light)*.30;
        band*=1.-vec3(.147,.190,.216)*(1.-bookLight);
        gl_FragColor=vec4(band,1.);
      }`,
  });
  // Match the oval of the proximal joint. The shank broadens under
  // the table, leaving a thin edge between the two curled fingers.
  const ring=new TorusGeometry(8.15,.66,10,32);
  ring.rotateX(Math.PI/2);
  const p=ring.getAttribute('position');
  for(let i=0;i<p.count;i++) {
    const radius=1+1.38*Math.max(0,p.getZ(i)/8.81)**4;
    p.setY(i,p.getY(i)*1.94*radius);
    p.setZ(i,p.getZ(i)*1.023);
  }
  ring.computeVertexNormals();
  const table=new CylinderGeometry(4.49,5.68,1.4,8).scale(1,1,1.12).rotateX(Math.PI/2).translate(0,0,10.05);
  const rim=new CylinderGeometry(5.75,4.61,1.49,8).scale(1,1,1.135).rotateX(Math.PI/2).translate(0,0,9.08);
  // The setting, stone and band always move as a single piece.
  const parts=[table,rim,ring];
  for(const part of parts){
    const mask=new Uint8Array(part.getAttribute('position').count);
    if(part===table)mask.fill(1);
    part.deleteAttribute('uv');
    part.setAttribute('stone',new BufferAttribute(mask,1));
  }
  const geometry=mergeGeometries(parts);
  const band=new Mesh(geometry,material);
  const axis=finger.children[0].position.clone().normalize();
  const across=new Vector3().crossVectors(axis,new Vector3(0,0,1)).normalize();
  const back=new Vector3().crossVectors(across,axis);
  band.quaternion.setFromRotationMatrix(new Matrix4().makeBasis(across,axis,back));
  band.position.copy(axis).multiplyScalar(.015).addScaledVector(back,-.0034).addScaledVector(across,.00055);
  band.scale.setScalar(.001);
  finger.add(band);
  return {band,dispose(){
    geometry.dispose();
    material.dispose();
    band.removeFromParent();
  }};
}
