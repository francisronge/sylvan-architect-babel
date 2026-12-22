import { AdditiveBlending, BufferAttribute, BufferGeometry, Points, ShaderMaterial, type Vector2 } from 'three';
import { LAMP_X, LAMP_Y, LEVEL, ROOM, WELL, randomSource } from './architecture.ts';

const COUNT=230;

// Dust hangs in the open well and turns slowly in the light of the two lamps.
// Every storey of every gallery holds the same dust, so moving the cloud with
// the reader by whole storeys and whole rooms cannot be seen. It stays above
// the railing, where nothing stands between it and the eye.
export function motes(time:{value:number},screen:{value:Vector2}) {
  const next=randomSource(7),place=new Float32Array(COUNT*3),nature=new Float32Array(COUNT*3);
  for(let i=0;i<COUNT;i++){
    const angle=next()*Math.PI*2,radius=(WELL-.12)*Math.sqrt(next());
    place.set([radius*Math.sin(angle),next(),radius*Math.cos(angle)],i*3);
    nature.set([next(),next(),next()],i*3);
  }
  const geometry=new BufferGeometry();
  geometry.setAttribute('position',new BufferAttribute(place,3));
  geometry.setAttribute('nature',new BufferAttribute(nature,3));
  const material=new ShaderMaterial({
    transparent:true,depthWrite:false,blending:AdditiveBlending,
    uniforms:{time,screen},
    vertexShader:`
      attribute vec3 nature;
      uniform float time;
      uniform vec2 screen;
      varying float glow;
      void main(){
        float phase=nature.x*6.2832;
        // Warm air carries the dust up the well, a hand's breadth in ten seconds.
        float rise=fract(position.y+time*(.004+.005*nature.y));
        vec3 p=vec3(position.x+.07*sin(time*.19+phase),mix(.72,2.30,rise),position.z+.07*cos(time*.23+phase*1.7));
        vec4 eye=modelViewMatrix*vec4(p,1.);
        float depth=-eye.z;
        vec3 east=vec3(${LAMP_X},${LAMP_Y},0.)-p,west=vec3(-${LAMP_X},${LAMP_Y},0.)-p;
        float light=1./(dot(east,east)+.25)+1./(dot(west,west)+.25);
        // Each speck flashes as a flat side turns towards the reader.
        float turn=pow(.5+.5*sin(time*(.5+1.1*nature.z)+phase*3.),6.);
        float size=screen.y*(.0024+.0026*nature.y)/max(depth,.05);
        glow=light*(.10+.90*turn)*smoothstep(.9,1.8,depth)
          *smoothstep(0.,.08,rise)*(1.-smoothstep(.92,1.,rise))*min(1.,size*.8);
        gl_PointSize=clamp(size,1.5,4.5);
        gl_Position=projectionMatrix*eye;
      }
    `,
    fragmentShader:`
      varying float glow;
      void main(){
        float r=length(gl_PointCoord-.5)*2.;
        gl_FragColor=vec4(vec3(1.,.74,.40)*glow*1.5*exp(-r*r*3.2)*(1.-smoothstep(.8,1.,r)),1.);
      }
    `,
  });
  const dust=new Points(geometry,material);
  dust.frustumCulled=false;
  dust.renderOrder=3;
  return {
    dust,
    follow(eye:{y:number;z:number}){
      dust.position.set(0,Math.floor((eye.y+.105)/LEVEL)*LEVEL,Math.round(eye.z/ROOM)*ROOM);
    },
    dispose(){geometry.dispose();material.dispose();},
  };
}
