// In the old silver only the light from the two ends of the passage
// catches the reader. The head stays in shadow even at arm's length.
export const silhouette=/* glsl */ `
  uniform vec3 galleryLamp,stairLamp;
  varying vec3 point,normalWorld;
  varying float height,occlusion;
  void main(){
    vec3 n=normalize(normalWorld);
    vec3 eye=normalize(cameraPosition-point);
    vec3 north=normalize(galleryLamp-point);
    vec3 south=normalize(stairLamp-point);
    float edge=1.-abs(dot(n,eye));
    float light=smoothstep(.26,.97,dot(n,north));
    float bounce=smoothstep(.26,.97,dot(n,south));
    float coat=smoothstep(.71,.99,height)*(1.-smoothstep(1.29,1.39,height));
    float lit=.24+.76*occlusion;
    float grazing=coat*(.052+.079*max(n.y,0.))+edge*edge*(.29+.085*coat);
    vec3 rim=vec3(.282,.205,.117)*light+vec3(.097,.225,.184)*bounce;
    vec3 shade=vec3(.022,.036,.031)+vec3(.012,.016,.014)*lit;
    shade+=rim*lit*grazing;
    // The lamps in the galleries at both ends draw a thin gilded line down
    // the hair, shoulders and sleeves.
    float line=edge*edge*edge*lit;
    shade+=line*(vec3(1.05,.66,.28)*light+vec3(.52,.43,.22)*bounce);
    shade+=coat*lit*(vec3(.085,.055,.026)*max(dot(n,north),0.)+vec3(.030,.040,.026)*max(dot(n,south),0.));
    gl_FragColor=vec4(shade,0.);
  }
`;

export const silhouetteVertex=/* glsl */ `
  #include <common>
  #include <skinning_pars_vertex>
  attribute vec4 color;
  varying vec3 point,normalWorld;
  varying float height,occlusion;
  void main(){
    #include <skinbase_vertex>
    #include <beginnormal_vertex>
    #include <skinnormal_vertex>
    #include <begin_vertex>
    #include <skinning_vertex>
    height=position.y;
    occlusion=color.r;
    normalWorld=mat3(modelMatrix)*objectNormal;
    vec4 world=modelMatrix*vec4(transformed,1.);
    point=world.xyz;
    gl_Position=projectionMatrix*viewMatrix*world;
  }
`;
