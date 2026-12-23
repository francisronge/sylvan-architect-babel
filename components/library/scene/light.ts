import {
  DoubleSide, LinearFilter, Matrix4, RepeatWrapping, ShaderMaterial, Texture, TextureLoader, Vector2, Vector3, Vector4,
} from 'three';
import {
  BASE, CEILING, DEPTH, LAMP_X, LAMP_Y, LEVEL, PITCH, ROOM, SIDE, TAN, WELL, STAIR_STEPS, STAIR_R, STAIR_X, STAIR_INNER, MIRROR_X,
  STAIR_THICKNESS, STAIR_POST_ANGLE, INNER_RAIL, OUTER_RAIL, TAU, DESK, INKWELL, LEDGE,
} from './architecture';
import { WRITING } from './quill.ts';
import { COLS, LINES, coverDie, pageEdges, signatures, spineAtlas, spineDie } from './gilding';
import { Surface } from './joinery';
import { developed } from './exposure.ts';
import { bitmapTexture, decode } from './decode.ts';

async function grain(signal?:AbortSignal):Promise<Texture[]> {
  const sources=['timber','floor','calf','light','twill','skin','bounce'];
  const result=await decode(sources,signal);
  if(result)return result.maps.map(bitmapTexture);
  // A blocked worker or a browser without bitmap transfers still gets
  // the same maps, with the loader's normal WebGL flip.
  const loader=new TextureLoader();
  return Promise.all(sources.map(name=>loader.loadAsync('/library/'+name+'.webp')));
}

// The raised edges and type on the bindings cover several million pixels.
// Let the browser paint the search field before the second set of impressions.
async function engrave(){
  // The first screen uses only some of these faces. fonts.ready alone
  // can leave the board in Georgia and the falling type in Crimson Pro.
  await Promise.allSettled(['400','600','700','italic'].map(style=>
    document.fonts.load(style+' 16px "Crimson Pro"','Catalogue of catalogues')));
  const spines=spineAtlas(), front=coverDie(true), boards=coverDie(false);
  await new Promise<void>(resume=>setTimeout(resume,0));
  const crimsonSpine=spineDie(true), greenSpine=spineDie(false);
  return {spines,front,boards,crimsonSpine,greenSpine,signaturesMap:signatures(),cut:pageEdges()};
}

export async function loadMaterials(signal?:AbortSignal) {
  const [images,dies]=await Promise.all([grain(signal),engrave()]);
  const {spines,front,boards,crimsonSpine,greenSpine,signaturesMap,cut}=dies;
  const [wood, floor, calf, field, twill, skin, cast]=images;
  for(const t of [wood,floor,calf,twill,skin]){
    t.wrapS=t.wrapT=RepeatWrapping;
    // The floor is viewed at a very shallow angle in the passage. Four
    // samples left a visible shimmer where the threshold enters the frame.
    // The renderer caps this to the device's supported value below.
    t.anisotropy=8;
  }
  for(const map of [field,cast]){
    map.flipY=false;
    map.generateMipmaps=false;
    map.minFilter=LinearFilter;
  }
  const textures=[...images, ...Object.values(dies)];
  const uniforms = {
    signaturesMap:{value:signaturesMap},pageEdges:{value:cut},
    twill:{value:twill}, skin:{value:skin},
    spineRed:{value:crimsonSpine}, spineGreen:{value:greenSpine},
    visible: { value: field }, irradiance: { value: cast }, timber: { value: wood }, floorGrain: { value: floor }, leather: { value: calf },
    dies: { value: spines }, catalogue: { value: front }, boards: { value: boards },
    litBook: { value: new Vector3(0,-100,0) }, candle: { value: 0 },
    highlight:{value:new Vector4(0,0,0,0)}, sparkle:{value:0},
    quillTaken:{value:false},
    palmShadow:{value:new Vector4(0,0,0,0)}, tipShadow:{value:new Vector3()},
    stillRoom:{value:null as Texture|null}, overStill:{value:false},freezeSpines:{value:false},
    shaftShadow:{value:null as Texture|null}, shaftProjection:{value:new Matrix4()},
    shaftSource:{value:new Vector4()}, footsteps:{value:new Vector4()},
    leftSole:{value:new Vector4()},rightSole:{value:new Vector4()},
    polish:{value:null as Texture|null}, polished:{value:new Vector4(0,0,1,1)}, headroom:{value:true}, screenSize:{value:new Vector2(1,1)},
    roomShift: { value: new Vector3() }, redRoom: { value: 0 },
  };
  const shader = (defines: Record<string, number> = {}) => new ShaderMaterial({
    vertexShader, fragmentShader, uniforms, defines, side: DoubleSide, toneMapped: false,
  });
  const solid = shader(), books = shader({ BINDINGS: 1 }), reading = shader({ READING: 1 });
  return {
    solid, books, reading, uniforms, shader, textures,
    dispose() {
      for (const t of textures) t.dispose();
      for (const m of [solid, books, reading]) m.dispose();
    },
  };
}
export type Materials = Awaited<ReturnType<typeof loadMaterials>>;

export const vertexShader = /* glsl */ `
attribute vec4 pigment;
// XY locates the light map or printed ink. On a moving book Z carries
// leaf shadow on the paper and the grain direction on the back cover.
attribute vec3 illumination;
varying vec4 ink;
varying vec2 coords;
varying vec3 pos;
varying vec3 norm;
varying vec3 local;
varying vec3 lightSample;
#ifdef BINDINGS
attribute vec4 chart;
attribute vec4 binding;
varying vec4 style;
#endif
void main() {
  vec4 p=vec4(position,1.);
  vec3 n=normal;
  local=position;
  ink=pigment;
  coords=uv;
  lightSample=illumination;
  #ifdef READING
    if(illumination.z<0.)local.z=-local.z;
  #endif
  #ifdef USE_INSTANCING
    p=instanceMatrix*p;
    n=mat3(instanceMatrix)*n;
  #endif
  #ifdef BINDINGS
    style=binding;
    lightSample.xy=chart.xy+chart.zw*clamp(uv,.0,1.);
    if(binding.w < -1.) { gl_Position=vec4(2.,2.,2.,1.); return; }
  #endif
  pos=(modelMatrix*p).xyz;
  norm=mat3(modelMatrix)*n;
  gl_Position=projectionMatrix*viewMatrix*vec4(pos,1.);
}
`;

const declarations = Object.entries(Surface).map(([name, value]) =>
  'const int ' + name.toUpperCase() + ' = ' + value + ';').join('\n');

export const lampHalo = /* glsl */ `
vec4 lampHalo(vec2 point,float depth) {
  float scale=smoothstep(.12,1.,depth)*(1.-smoothstep(3.,10.,depth));
  float r=length(point);
  float halo=max(0.,exp(-r*9.)-.011);
  float core=.67*exp(-r*r*136.);
  return vec4(1.,.59,.216,scale*(halo*.56+core*.66));
}
`;

// Looking along the well, every storey adds its lamps to the haze. The
// furthest ones run together into one light, above as below.
export const wellLight = /* glsl */ `
vec3 wellLight(float height){
  return mix(vec3(.310,.218,.102),vec3(1.05,.82,.45),smoothstep(14.,130.,height));
}
// Through the doorways the lamps of every gallery beyond add up the same way.
vec3 hallLight(float distance){
  return mix(vec3(.082,.112,.078),vec3(.80,.60,.30),smoothstep(20.,170.,distance));
}
`;

// Analytic light field repeated with the architecture. Each point sees the
// two lamps on its own floor, the light returned from the polished floor and
// a cool, indirect source in the well. The falloff is continuous at a landing.
export const fragmentShader = /* glsl */ `
uniform sampler2D visible, irradiance, timber, floorGrain, leather, dies, catalogue, boards, spineRed, spineGreen;
uniform vec3 litBook, roomShift;
#if !defined(READING) && !defined(BINDINGS)
  uniform sampler2DShadow shaftShadow;
  uniform mat4 shaftProjection;
  uniform vec4 shaftSource;
  uniform vec4 footsteps,leftSole,rightSole;
  uniform sampler2D polish;
  uniform vec4 polished;
#endif
uniform float candle, redRoom, bookLight;
uniform bool overStill;
// Drawn into the lens rather than straight to the screen.
uniform bool headroom;
uniform vec2 screenSize;
uniform vec4 highlight;
uniform float sparkle;
varying vec4 ink;
varying vec2 coords;
varying vec3 pos;
varying vec3 local;
varying vec3 norm;
varying vec3 lightSample;
#ifdef BINDINGS
varying vec4 style;
uniform sampler2D stillRoom;
uniform bool freezeSpines;
uniform vec4 palmShadow;
uniform vec3 tipShadow;
#endif
uniform bool quillTaken;
${declarations}

#ifdef READING
${lampHalo}
// The floating Catalogue has no shelf, hands, copy or fall. Fix those
// inputs before linking so the driver can skip the corresponding work.
#ifdef CATALOGUE
const float crimson=1., written=0.;
const bool falling=false;
const vec4 edition=vec4(0.,0.,0.,-1.);
#else
const float crimson=0.;
uniform float written;
uniform bool falling;
uniform vec4 edition;
#endif
uniform vec3 fingers[24];
uniform vec4 lightChart;
uniform vec4 tabShadow[8];
uniform vec3 tabView;
uniform int tabCount;
uniform mat4 inRoom;
// The amber a book keeps for a moment as it leaves the room's print.
uniform vec3 amber;
uniform float printed, bindingWeight;
uniform sampler2D impression;
uniform sampler2D spread, signaturesMap, pageEdges;
uniform float inkWeight, fan;
float handShade(vec3 p,vec3 normal,vec3 lamp,int start) {
  // Minimum separation along each axis bounds every segment, even
  // when only one finger is present. Allow 11 cm from knuckle to pad
  // and 18 cm for the furthest edge of the penumbra.
  vec3 closest=abs(p-fingers[start]);
  closest=min(closest,abs(p-fingers[start+2]));
  closest=min(closest,abs(p-fingers[start+4]));
  closest=min(closest,abs(p-fingers[start+6]));
  closest=min(closest,abs(p-fingers[start+8]));
  closest=min(closest,abs(p-fingers[start+10]));
  if(dot(closest,closest)>.29*.29)return 0.;
  float shade=0.;
  for(int j=0;j<6;j++){
    int i=start+2*j;
    vec3 base=fingers[i];
    vec3 v=fingers[i+1]-base;
    vec3 d=p-base;
    // Meet the moving segment in the projection of the lamp. Retain
    // a little depth when light grazes a finger along its full length.
    vec3 axis=v-.95*dot(v,lamp)*lamp;
    float t=clamp(dot(d,axis)/max(.000001,dot(v,axis)),0.,1.);
    vec3 q=t*v-d;
    // The palm broadens toward the knuckles. The other five segments
    // run from each knuckle to its moving pad.
    float radius=j==5 ? mix(.025,.034,t) : j==0 ? .0112 : .0097;
    float z=max(0.,dot(q,lamp));
    float gap=length(q-z*lamp)-radius;
    float soft=.003+.51*z;
    float cover=1.-smoothstep(-soft,soft,gap);
    float front=smoothstep(-.003,.006,dot(q,normal));
    cover*=front*(1.-smoothstep(0.,.136,z));
    shade=max(shade,cover);
  }
  return shade;
}

float fingerShade(vec3 p,vec3 normal) {
  vec3 lamp=normalize(vec3(-.414,.511,1.))*mat3(viewMatrix);
  return max(handShade(p,normal,lamp,0),handShade(p,normal,lamp,12));
}
#endif
${developed}
${wellLight}
const float LIGHT=3.7;
float sat(float x) {return clamp(x,0.,1.);}
float sq(float a){return a*a;}
float hex(vec2 p){p=abs(p);return max(p.y,p.x*.8660254+p.y*.5);}
float hash(vec2 p){
  return fract(52.982 * fract(dot(p,vec2(.06711,.0058388))));
}
float repeatAt(float a,float spacing){return mod(a+spacing*.5,spacing)-spacing*.5;}
float edgeLight(vec3 q,float rad,vec3 n){
  float y=min(abs(q.y),abs(q.y-${CEILING}));
  float light=.58+.42*smoothstep(.0,.31,y);
  if(rad>2.43 && abs(q.z)<2.5 && abs(n.y)>.6)light*=.58+.42*(1.-smoothstep(2.48,2.55,rad));
  return light;
}
const vec3 FLAME=vec3(1.,.818,.58);
// X is the light on a matt surface, Y the glint on a polished one.
vec2 lamp(vec3 L, vec3 V, vec3 N, float gloss, float metal){
  float d2 = dot(L,L);
  vec3 l=normalize(L);
  vec3 h=normalize(l+V);
  float nh=max(dot(N,h),0.);
  float nl=max(dot(N,l),0.);
  float soft = .19+.81*nl;
  float fres=pow(1.-sat(dot(N,V)),4.);
  float width = mix(17.,148.,gloss);
  float spec=pow(nh,width)*(.24+1.9*gloss)+pow(nh,11.)*.105;
  return vec2(soft,spec*(.093+.14*fres+metal*.61))*(2.32/(d2+.85));
}
vec3 grainNormal(vec3 n, vec2 slope) {
  vec3 U = abs(n.y)>.93 ? vec3(1.,0.,0.) : normalize(cross(vec3(0.,1.,0.),n));
  return normalize(n+slope.x*U+slope.y*cross(n,U));
}
vec3 metalReflection(vec3 view, vec3 n) {
  vec3 r=reflect(-view,n);
  float band=abs(r.y*.95+.19*r.x);
  float rail=pow(1.-sat(abs(band-.14)),12.) + pow(1.-sat(abs(band-.61)),23.);
  float streak=smoothstep(.47,.99,abs(r.z+.08*r.x))*(.35+.65*sat(r.y+.6));
  float shaft=pow(sat(dot(r,vec3(-.16,.974,-.16))),4.);
  return vec3(.041,.092,.085)+vec3(.96,.724,.42)*(rail+streak)+vec3(1.,.87,.68)*shaft;
}
// Follow a mirrored sight line to the two globes on this floor. A sharp
// core sits in a wider bloom, as it does on buffed metal and lacquer.
float globes(vec3 q,float vy,vec3 r,float tight,float stretch){
  float seen=0.;
  for(int side=-1;side<=1;side+=2){
    vec3 to=vec3(float(side)*${LAMP_X}-q.x,-vy,-q.z);
    float along=max(dot(to,r),0.);
    vec3 miss=to-along*r;
    miss.y*=stretch;
    float off=dot(miss,miss)/(1.+.12*along*along);
    // The lamp's own ribs stand against its light instead of mirroring it.
    seen+=smoothstep(.16,.75,length(to))*(exp(-off*tight)+.22*exp(-off*tight*.11))*exp(-.07*along);
  }
  return seen;
}
#if !defined(READING) && !defined(BINDINGS)
// What polished brass sees of the gallery: a dim green ceiling, the warm
// band of the lit cases, the parquet, and the cool air of the well.
vec3 galleryIn(vec3 r,float well){
  float up=smoothstep(.12,.72,r.y),down=smoothstep(.02,-.55,r.y);
  vec3 cases=vec3(.74,.47,.23)*(.55+.45*smoothstep(.93,1.,sin(r.y*27.)*.5+.5));
  vec3 room=mix(cases,vec3(.040,.115,.093),up);
  return mix(room,mix(vec3(.36,.215,.112),vec3(.050,.112,.104),well),down);
}
// In the passage the same brass sees green panels, and a warm doorway at
// either end of the hall.
vec3 passageIn(vec3 r){
  float door=exp(-sq(r.x*2.1))*smoothstep(.35,.96,abs(r.z))*(1.-smoothstep(.10,.62,abs(r.y)));
  float stile=.72+.28*smoothstep(.35,.9,sin(atan(r.x,r.z)*11.)*.5+.5);
  vec3 panels=mix(vec3(.034,.105,.082),vec3(.022,.058,.051),smoothstep(-.1,.8,r.y))*stile;
  panels=mix(panels,vec3(.155,.088,.046),smoothstep(.05,-.6,r.y));
  return panels+vec3(1.,.70,.38)*1.15*door+vec3(.62,.44,.23)*.55*pow(sat(dot(r,vec3(-.16,.974,-.16))),6.);
}
// The distance from the nearest wall between cells of a honeycomb whose cells
// lie the same way as the gallery, with one of them at its centre.
float honeycomb(vec2 p,out vec2 cell){
  p=p.yx;
  vec2 h=vec2(1.,1.7320508);
  vec2 a=mod(p,h)-h*.5,b=mod(p-h*.5,h)-h*.5;
  cell=dot(a,a)<dot(b,b)?a:b;
  vec2 g=abs(cell);
  return .5-max(g.x,dot(g,h*.5));
}
// A strip of the given half width, kept to a steady tone when it is thinner
// than a pixel.
float strip(float off,float width){
  float soft=max(fwidth(off),.0004);
  return (1.-smoothstep(width-soft*.5,width+soft,abs(off)))*min(1.,3.6*width/soft);
}
// The low railing stands between each lamp and the far walk. Walk from the
// board towards the lamp to the first side of the hexagon, and see whether
// the sight line meets the handrail, a baluster or the kerb. A globe is a
// broad source, so its shadows soften as they leave the foot of the rail.
float railShade(vec3 q,float side){
  vec2 lamp=vec2(side*${LAMP_X},0.),p=q.xz,v=lamp-p;
  float enter=0.,leave=1.;
  vec2 face=vec2(0.,1.);
  for(int i=0;i<3;i++){
    float a=float(i)*${SIDE};
    vec2 n=vec2(sin(a),cos(a));
    float c=dot(p,n),m=dot(v,n);
    if(abs(m)<.0001){if(abs(c)>${WELL})return 0.;continue;}
    float t0=(-sign(m)*${WELL}-c)/m,t1=(sign(m)*${WELL}-c)/m;
    if(t0>enter){enter=t0;face=n;}
    leave=min(leave,t1);
  }
  if(enter<=0.||enter>=leave)return 0.;
  float height=${LAMP_Y}*enter;
  if(height>.62)return 0.;
  float soft=.004+.116*enter/(1.-enter);
  float along=dot(p+v*enter,vec2(face.y,-face.x));
  float slant=max(.35,abs(dot(normalize(v),face)));
  float gap=${WELL * TAN * 2 / 8};
  float place=along/gap;
  float offset=abs(fract(place+.5)-.5)*gap*slant;
  float post=1.-step(.5,abs(mod(floor(place+.5),4.)));
  float bead=exp(-sq((height-.28)*38.))*.012;
  float width=mix(.010+bead,.027,post);
  float bars=1.-smoothstep(width-soft,width+soft,offset);
  // Conserve the light a thin bar takes away as its edge softens.
  bars*=min(1.,width/(soft*.75));
  float hand=smoothstep(.485-soft,.485+soft,height)*(1.-smoothstep(.548-soft,.548+soft,height));
  float kerb=1.-smoothstep(.078-soft*.5,.078+soft*.5,height);
  return max(max(bars*step(height,.52),hand),kerb);
}
#endif
// One of eight recessed dies frames each Library volume. The typeset
// letters come from the same alphabet as the rest of the Library.
#if defined(READING) || defined(BINDINGS)
float spineGleam(float die,float foil) {
  float band=fract(.092*sparkle+die*.73)*1.8-.44;
  return (.21+.92*foil)*exp(-sq((band-coords.y-.15*coords.x)*13.));
}
vec2 imprint(float die,vec2 p) {
  float id=mod(floor(die+.002),128.);
  // The fraction names a second die for the label, and the pair a third for
  // the foot, so that no two ordinary spines read alike.
  if(die<127.5){
    float label=floor((die+.002-id)*128.);
    id=p.y>.621?label:p.y<.229?mod(id*37.+label*11.,128.):id;
  }
  vec2 index=vec2(mod(id,${COLS}.),${LINES-1}.-floor(id/${COLS}.));
  vec2 cells=vec2(${COLS}.,${LINES}.);
  // The seams between dies would otherwise pick a blurred mip.
  vec2 letters=texture2DGradEXT(dies,(index+clamp(p,.012,.988))/cells,dFdx(p)/cells,dFdy(p)/cells).rg;
  if(die<127.5)return letters;
  vec2 uv=vec2((mod(id,8.)+clamp(p.x,.01,.99))/8.,p.y);
  vec2 stamp=texture2D(spineGreen,uv).rg;
  if(abs(p.x-.5)<.325&&p.y>.68&&p.y<.79)stamp.r=max(letters.r,stamp.r);
  return stamp;
}
#endif
// Dust in the air between the eye and a surface catches the light of the two
// lamps on this floor. The light scattered along a straight line past a small
// source has a closed form, so the haze needs no steps and has no banding.
float scattered(vec3 eye,vec3 ray,float reach,vec3 source){
  vec3 to=source-eye;
  float along=dot(to,ray);
  float miss=sqrt(max(dot(to,to)-along*along,0.)+.012);
  return (atan((reach-along)/miss)+atan(along/miss))/miss;
}
vec3 litAir(vec3 eye,vec3 ray,float reach){
  float storey=floor((eye.y+.105)/${LEVEL})*${LEVEL}+${LAMP_Y};
  float room=floor(eye.z/${ROOM}+.5)*${ROOM};
  float sum=scattered(eye,ray,reach,vec3(${LAMP_X},storey,room))
    +scattered(eye,ray,reach,vec3(-${LAMP_X},storey,room));
  // The open well is lit from every storey at once, and stands in the room
  // as a faint column of brighter air.
  vec2 off=eye.xz-vec2(0.,room);
  float a=max(dot(ray.xz,ray.xz),.0001),b=dot(off,ray.xz),c=dot(off,off)-1.75;
  float cross=sqrt(max(b*b-a*c,0.));
  float inside=max(0.,min(reach,(cross-b)/a)-max(0.,(-b-cross)/a));
  return vec3(1.,.60,.25)*.0135*sum+vec3(1.,.69,.34)*.17*(1.-exp(-.07*inside));
}
#if !defined(READING) && !defined(BINDINGS)
float boot(vec2 p,vec4 foot){
  vec2 v=foot.zw-foot.xy;
  float t=sat(dot(p-foot.xy,v)/max(dot(v,v),.00001));
  return length(p-foot.xy-v*t);
}
float penumbra(vec3 p){
  vec4 a=shaftProjection*vec4(p,1.);
  vec3 uv=a.xyz/a.w*.5+.5;
  if(a.w<=.0||uv.z>=1.||uv.z<=0.||any(greaterThan(abs(uv.xy-.5),vec2(.49))))return 0.;
  // A broad source in the passage, narrowing to a contact shadow at
  // the floor. Each hardware comparison filters four depth samples.
  float radius=mix(.0012,.0047,smoothstep(.02,.91,p.y-footsteps.y));
  float visible=0.;
  for(int i=0;i<24;i++){
    float t=float(i)*2.39996;
    vec2 off=vec2(cos(t),sin(t))*sqrt((float(i)+.5)/24.)*radius;
    visible+=texture(shaftShadow,vec3(uv.xy+off,uv.z-.00014));
  }
  return 1.-visible/24.;
}
#endif

vec3 graded(vec3 light, float red) {
  light=max(vec3(0.),(light-.036)*1.075);
  // Let the warm lamps keep their cores, gold highlights and deep
  // shadows while the unlit wood falls away in the lower gallery.
  float low=.86+.14*smoothstep(.14,.80,max(light.r,light.g));
  return mix(light,light*vec3(1.01,.917,.811)*low,red);
}

void main(){
  int surface=int(ink.a+.5);
  float alpha=1.;
  #ifdef READING
    alpha=bindingWeight;
  #endif
  #ifdef BINDINGS
    // A still exposure leaves its saved spines unlit in the alpha
    // channel. During the drift add only their changing specular light.
    float gleam=0.;
    vec4 plate;
    if(overStill){
      plate=texelFetch(stillRoom,ivec2(gl_FragCoord.xy),0);
      if(surface!=SPINE||plate.a>.99)discard;
    }
  #endif
  vec3 n=normalize(norm);
  if(!gl_FrontFacing) n=-n;
  vec3 V=normalize(cameraPosition-pos);
  vec3 q=pos+roomShift;
  vec2 lightUV=lightSample.xy;
  #ifdef READING
    if(crimson<.5){
      q=(inRoom*vec4(pos,1.)).xyz;
      lightUV=lightChart.xy+lightChart.zw*clamp(coords,0.,1.);
    }
  #endif
  #ifdef READING
    // Clear the handrail before losing the shelf's ambient occlusion.
    float descent=falling?1.-smoothstep(.58,.735,q.y):0.;
  #endif
  q.z=repeatAt(q.z,${ROOM});
  q.y=mod(q.y+.105,${LEVEL})-.105;
  float vy=q.y-${LAMP_Y};
  #ifdef READING
    if(falling)vy=repeatAt(vy,${LEVEL});
  #endif
  float x=abs(q.x);
  float z=abs(q.z);
  float rad=hex(q.xz);
  float hall=smoothstep(2.42,3.48,z);
  // The lower gallery casts amber light through the doorway. The
  // brass in the open spiral also reflects light from other storeys.
  float red=redRoom*(1.-.65*hall*smoothstep(-.53,.21,q.x));
  float well=1.-smoothstep(1.04,2.48,rad);
  vec2 uvw=coords*.78;
  float d=distance(cameraPosition,pos);
  vec3 base=ink.rgb;
  float ao=1., gloss=.2, metal=0., glow=0.;
  // The instanced cases only contain paper edges, leather and spines.
  // Compiling the unused room and page branches in that pipeline can
  // stall Metal long enough for Safari to lose the WebGL context.
  #ifndef BINDINGS
  // The inlay uses the same brass as the rails. A moving book needs
  // none of the room's timber joinery, stair treads or lamp surfaces.
  if(surface==BRASS){
    vec3 grain=texture2D(timber,uvw).rgb;
    n=grainNormal(n,(grain.gb-.5)*.28);
    base*=.67+.23*grain.r;
    metal=.89;
    gloss=.68+.26*grain.r;
    ao=edgeLight(q,rad,n);
  }
  #ifndef READING
  else if(surface==WOOD || surface==GLASS || surface==FLOOR || surface==CLOTH || surface==SOFFIT || surface==TREAD || surface==PANELLING){
    // Quarter-sawn panels have vertical grain all around the stair.
    // Across a tapered tread the grain follows the front edge at its
    // actual width, including the narrower part beside the inner rail.
    if(surface==PANELLING)uvw=vec2(.67*local.y,1.31*dot(local.xz,abs(n.zx)));
    if(surface==TREAD || surface==SOFFIT){
      vec2 board=surface==TREAD?coords.yx:coords;
      float radius=mix(${STAIR_INNER},${STAIR_R},board.x);
      float stepNo=surface==TREAD?local.y*${STAIR_STEPS/LEVEL}:
        (local.y+${STAIR_THICKNESS})*${STAIR_STEPS/LEVEL}+1.-board.y;
      uvw=vec2(.79*radius+.231*stepNo,1.16*radius*(board.y-.5)*${TAU/STAIR_STEPS}+.433*stepNo);
    }
    // Three complete repeats between corresponding thresholds. Moving
    // the origin by one room must leave the floor underfoot unchanged.
    vec3 grain = surface==FLOOR ? texture2D(floorGrain,pos.xz*(3./${ROOM})).rgb : texture2D(timber,uvw).rgb;
    n=grainNormal(n,(grain.gb-.5)*(surface==FLOOR?1.32:.82));
    base*=.60+.79*grain.r;
    if(surface==PANELLING)base*=1.13-.30*grain.r;
    if(surface==TREAD){
      float joint=min(coords.y,1.-coords.y);
      ao*=.63+.37*smoothstep(.0,.079,joint);
      ao*=.72+.28*smoothstep(.0,.22,1.-coords.x);
      float radius=mix(${STAIR_INNER},${STAIR_R},coords.y);
      float across=radius*(coords.x*${TAU/STAIR_STEPS}-${STAIR_POST_ANGLE});
      float seat=length(vec2(across,radius-${INNER_RAIL}))-.016;
      if(local.y>.01) {
        float foot=local.y<${1.5*LEVEL/STAIR_STEPS} || local.y>${LEVEL-1.5*LEVEL/STAIR_STEPS}?.051:.026;
        seat=min(seat,length(vec2(across,radius-${OUTER_RAIL}))-foot);
      }
      ao*=1.-.68*exp(-66.*max(seat,0.));
      float worn=exp(-sq(4.1*(coords.y-.52)))*smoothstep(.11,.28,coords.x);
      base+=vec3(.059,.049,.033)*worn;
    }
    gloss=surface==FLOOR?.37:surface==TREAD?.34:.18;
    if(z<2.86&&(surface==FLOOR||surface==WOOD&&norm.y*(gl_FrontFacing?1.:-1.)<-.9&&q.y>${CEILING-.02})){
      float gilt=0.;
      if(surface==FLOOR){
        // Two ebony bands with brass at their edges follow the well and the
        // cases, and stop at the thresholds.
        float open=(1.-smoothstep(.93,.95,x))*step(2.,z);
        float inner=rad-1.575,outer=rad-2.352;
        float band=max(strip(inner,.030),strip(outer,.017)*(1.-open));
        base=mix(base,vec3(.105,.062,.040)*(.7+.6*grain.r),.92*band);
        gilt=max(strip(abs(inner)-.033,.0021),strip(abs(outer)-.020,.0016)*(1.-open));
      }else{
        // The plan of the Library, hexagon against hexagon, runs over the
        // flat of the ceiling in thin gilt.
        vec2 cell;
        float wall=honeycomb(q.xz/.262,cell)*.262;
        float field=smoothstep(1.575,1.58,rad)*(1.-smoothstep(2.385,2.39,rad));
        gilt=field*max(strip(wall,.0026),strip(length(cell)*.262,.0075));
        base*=1.-.34*field*exp(-wall*95.);
        gilt=max(gilt,max(strip(rad-1.56,.0042),strip(rad-2.405,.0042)));
      }
      base=mix(base,vec3(.86,.56,.24)*(.72+.5*grain.r),gilt);
      metal=.72*gilt;
      gloss=mix(gloss,.62,gilt);
    }
    if(surface==WOOD&&z>2.87&&norm.y*(gl_FrontFacing?1.:-1.)<-.9&&q.y>${CEILING-.02}){
      // The same plan runs on over the hall, around the mouth of the stair.
      vec2 cell;
      // Set so that the border halves the outer cells and misses their centres.
      float wall=honeycomb((local.xz+vec2(.052,0.))/.262,cell)*.262;
      float edge=min(min(local.x-(${MIRROR_X}),2.12-local.x),1.879-abs(local.z));
      float mouth=length(local.xz-vec2(${STAIR_X},0.))-${STAIR_R};
      float field=smoothstep(.088,.092,min(edge,mouth));
      float gilt=max(field*max(strip(wall,.0026),strip(length(cell)*.262,.0075)),
        max(strip(edge-.09,.0042)*step(.09,mouth),strip(mouth-.09,.0042)*step(.09,edge)));
      base*=1.-.34*field*exp(-wall*95.);
      base=mix(base,vec3(.86,.56,.24)*(.72+.5*grain.r),gilt);
      metal=.72*gilt;
      gloss=mix(gloss,.62,gilt);
      // Both doorways throw the light of their galleries up off the parquet.
      glow=.62*exp(-1.35*(1.96-abs(local.z)))*(1.-.45*smoothstep(.6,1.7,abs(local.x)))+.16;
    }
    if(surface==GLASS){
      metal=.54;
      gloss=.68+.26*grain.r;
    }
    if (surface==FLOOR) {
      float rim=smoothstep(${WELL},1.49,rad);
      float wallAO=1.-smoothstep(2.11,2.56,rad);
      float door=(1.-smoothstep(.72,.94,x))*smoothstep(2.,2.5,z);
      ao=(.5+.5*rim)*mix(.41+.59*wallAO,1.,max(door,hall));
      ao*=1.-.25*exp(-sq((rad-1.36)*13.));
    } else ao*=edgeLight(q,rad,n);
  } else if(surface==LAMP){
    // Spherical fruit: amber rind, a paler flesh, and the light itself a
    // little below the middle. Faint meridians swell between the ribs.
    vec3 skin=normalize(vec3(q.x-sign(q.x)*${LAMP_X},vy,q.z));
    float facing=max(0.,dot(skin,V));
    float ripe=pow(facing,.62);
    float seed=exp(-3.1*(1.-facing)-sq((skin.y+.16)*1.1));
    float veins=.5+.5*cos(atan(skin.x,skin.z)*6.-1.08);
    vec3 colour=mix(vec3(.80,.262,.043),vec3(1.,.742,.352),ripe);
    colour=mix(colour,vec3(1.,.955,.80),seed);
    colour*=.93+.07*veins*(1.-seed);
    colour*=1.-.34*smoothstep(.55,.98,skin.y);
    // The flame stands well above white and leaves the rind amber.
    colour*=.98+1.5*pow(facing,2.4);
    gl_FragColor=vec4(mix(vec3(.30,.20,.08),colour,exp(-.020*max(d-3.,0.))),1.);
    return;
  } else if(surface==SHADE){
    base*=.24;
  } else if(surface==FEATHER) {
    if(quillTaken)discard;
    float vane=coords.y*.91+coords.x*(.058-.035*coords.y);
    float barbs=sin(vane*1460.)*(1.-smoothstep(.0009,.0028,fwidth(vane)));
    base*=.94+.05*barbs+.022*sin(vane*61.+4.*coords.x)-.22*coords.x;
    gloss=.34;
  }
  #endif
  else if(surface==VELLUM) {
    vec3 fibre=texture2D(leather,coords*vec2(.94,1.43)).rgb;
    float edge=min(1.-coords.x,min(coords.y,1.-coords.y)*1.52);
    float fox=texture2D(leather,coords*.46+.25).r;
    base=vec3(.967,.91,.774);
    base+=.038*(fibre.r-.5)+.03*(fox-.46);
    base*=1.-vec3(.09,.134,.19)*exp(-edge*22.)*(1.42-fibre.r);
    base*=.976+.024*smoothstep(0.,.018,edge);
    #ifndef READING
      base*=.62;
    #endif
    #ifdef READING
      float gutter=.37*exp(-coords.x*38.)+.077*exp(-coords.x*11.);
      // Reflected light on an open tree plate carries the dark ink
      // across the fold. Keep the sewing dark at the head and tail.
      if(edition.w>=127.5)gutter*=1.-.52*(1.-fan)*smoothstep(.015,.17,min(coords.y,1.-coords.y));
      base*=1.-gutter;
      base+=.029*exp(-sq((coords.x-.13)*13.));
      // The loose pages turn about their sewing. The exposed pair is
      // registered to the reader's spread, while the reverse of each
      // leaf has its own column, never a mirrored tree.
      bool recto=ink.r<.5;
      bool facing=gl_FrontFacing==recto;
      bool facePage=ink.r==ink.g&&facing;
      lightUV=vec2(0.);
      float edgeShade=exp(-17.*(1.-coords.x));
      base*=1.-fan*(.21*(1.-abs(dot(n,V)))+.13*edgeShade+.16*exp(-coords.x*7.));
      if(fan>.00001&&!facePage){
        float leaf=ink.r==ink.g?3.:floor(ink.b*3.+.5);
        float line=mod(leaf+(facing?0.:2.)+max(0.,floor(edition.w)),4.);
        vec2 block=vec2(line,ink.r);
        vec2 xy=vec2(gl_FrontFacing?coords.x:1.-coords.x,coords.y);
        vec3 set=texture2D(signaturesMap,(block+xy)*vec2(.25,.5)).rgb;
        base*=mix(vec3(1.),set,.94*smoothstep(.003,.11,fan));
        base*=1.-(.08+.074*(3.-leaf))*fan;
      }else if(facePage&&inkWeight>0.){
        // The live ink will cover alpha * (1 - inkWeight) of this
        // pixel. Lay down just the remaining pigment beneath it. The
        // engraving in the red catalogue is printed in multiply mode.
        vec4 inked=texture2D(spread,lightSample.xy);
        float weight=inkWeight/max(.0001,1.-inked.a*(1.-inkWeight));
        vec3 pigment=mix(inked.rgb,base*inked.rgb,crimson);
        base+=weight*(pigment-base*inked.a);
      }
      if(written>0. && facePage){
        vec2 page=vec2(.5+(.5-ink.r)*coords.x,coords.y);
        vec3 marks=texture2D(impression,page).rgb;
        // The nib crosses the spread from the head of the verso to the foot
        // of the tree. The ink runs out to either side of it.
        float advance=clamp(${WRITING.across}*(page.x-${WRITING.from[0]})+${WRITING.down}*(${WRITING.from[1]}-page.y)
          +.014*sin(page.x*41.)*sin(page.y*57.),.004,1.);
        float dry=smoothstep(advance,advance+.045,written);
        float wet=smoothstep(advance-.012,advance+.012,written)-dry;
        base*=mix(vec3(1.),marks,dry);
        base+=vec3(.54,.283,.013)*wet*(1.-marks);
      }
    #else
      // The loose stationery bears a faint impression of the binding die.
      base*=1.-.43*texture2D(boards,coords).r;
    #endif
    gloss=.03;
  } else
  #endif
  if(surface==PAPER){
    vec2 uv=coords;
    vec3 fibre=texture2D(timber,uv*vec2(1.7,18.)).rgb;
    #ifdef READING
    vec3 cut=texture2D(pageEdges,uv).rgb;
    float edge=min(uv.y,1.-uv.y);
    float wear=min(uv.x,1.-uv.x);
    float grain=.551+.858*cut.r+.175*(fibre.r-.5);
    float border=1.-.37*exp(-43.*edge)-.16*exp(-58.*wear);
    float joint=1.-.154*exp(-131.*abs(.5-uv.y));
    base*=grain*border*joint;
    if(crimson>.5) {
      float shine=pow(sat(dot(reflect(-V,n),normalize(vec3(-.56,.45,.81)))),12.);
      vec3 hide=texture2D(leather,uv*vec2(3.7,.914)).rgb;
      float patina=smoothstep(.19,.68,hide.r);
      float sheen=.33+.67*sq(sin(uv.x*4.1+V.x*1.7+V.z*2.82+uv.y*.29));
      vec3 gilt=mix(vec3(.76,.409,.121),vec3(1.,.825,.473),sheen);
      gilt+=vec3(.23,.215,.105)*shine;
      gilt*=1.-.63*cut.g;
      gilt+=vec3(.47,.416,.288)*cut.b*(1.-cut.g);
      float flash=pow(sheen,11.)*smoothstep(.43,.79,cut.r);
      base=(gilt*(.83+.25*patina)+.31*flash)*grain*border*joint;
    }
    #else
    float edgeT=uv.y;
    float texel=fwidth(edgeT);
    float lines=sin(edgeT*635.)*(1.-smoothstep(.002,.008,texel))
      +sin(edgeT*172.)*.94*(1.-smoothstep(.006,.031,texel));
    float sheet=mix(hash(vec2(floor(edgeT*210.),1.)),.5,smoothstep(.002,.011,texel));
    base*=.83+.15*fibre.r+.094*lines+.12*sheet;
    base*=1.-.27*exp(-19.*edgeT)-.26*exp(-22.*(1.-edgeT));
    base*=.86+.14*sin(edgeT*3.14159);
    gloss=.02;
    ao*=.84+.16*smoothstep(.0,.018,abs(uv.y));
    // The head of the leaves lies under the next shelf. Unshaded, a row
    // of them breaks into bright dashes across the room.
    ao*=1.-.66*smoothstep(.5,.9,abs(norm.y));
    #endif
  } else {
    vec3 grainPoint=local;
    #ifdef READING
      // The case is centred in the page block. The reading frame is
      // rotated a quarter turn with its origin on the rounded spine.
      if(surface==SPINE&&crimson<.5)grainPoint=vec3(local.z,local.y,${DEPTH/2}-local.x);
    #endif
    vec3 hide=texture2D(leather,grainPoint.xy*3.6+grainPoint.z*vec2(3.,4.)).rgb;
    float foil=0.;
    #if defined(BINDINGS) || defined(READING)
      #ifdef BINDINGS
        vec4 dye=style;
      #else
        vec4 dye=edition;
      #endif
      if(dye.w>=127.5){
        // Fallen volumes keep the emerald title ticket in oxblood
        // leather. The same dye follows the spine into the hand.
        vec2 tag=abs(coords-vec2(.5,.743));
        float ticket=surface==SPINE?(1.-smoothstep(.099,.108,tag.y))*(1.-smoothstep(.36,.38,tag.x)):0.;
        vec3 oxblood=vec3(.131+.66*dye.g,.055+.12*dye.r,.064+.23*dye.r);
        dye.rgb=mix(dye.rgb,oxblood,smoothstep(0.,.82,redRoom)*(1.-ticket));
      }
      if(dye.w>=0.)base=dye.rgb;
      if(surface==SPINE && dye.w>=0.){
        vec2 stamp=imprint(dye.w,coords);
        base*=1.-.48*stamp.g;
        foil=stamp.r;
        float edge=smoothstep(.26,.50,abs(coords.x-.5));
        base*=1.-.45*edge;
        if(dye.w>=127.5) {
          glow=.36+.16*foil;
          #ifdef BINDINGS
            gleam=spineGleam(dye.w,foil);
            if(overStill){
              if(gleam<.001)discard;
            }else if(freezeSpines)alpha=0.;
            else glow+=gleam;
          #else
            glow+=spineGleam(dye.w,foil)*(1.-bookLight);
          #endif
        }
        #ifdef BINDINGS
          float selected=highlight.w*(1.-smoothstep(.06,.105,length(pos.xz-highlight.xz)))
            *(1.-smoothstep(.17,.215,abs(pos.y-highlight.y)));
          glow+=selected*(.23+foil*.72);
        #endif
        ao*=.66+.34*smoothstep(0.,.061,min(coords.y,1.-coords.y));
        base+=vec3(.14,.079,.032)*smoothstep(.45,.495,abs(coords.x-.5))*(.44+hide.r);
      }
    #endif
    #ifdef READING
    if(surface==SPINE && edition.w<0.) {
      vec2 stamp=crimson>.5?texture2D(spineRed,coords).rg:imprint(128.,coords);
      base*=1.-.55*stamp.g;
      foil=stamp.r;
      base*=.7+.32*sin(coords.x*3.14159);
    }
    #endif
    #ifndef BINDINGS
    if(surface==FOIL){
      vec3 die = ink.b > .5 ? texture2D(catalogue,coords).rgb : texture2D(boards,coords).rgb;
      vec2 stamp=die.rg;
      base=ink.b>.5?vec3(.409,.061,.055):vec3(.022,.237,.195);
      #ifdef READING
        if(ink.r<.5 && crimson>.5 && printed<1.) {
          float rank=(coords.y>.5?.417:.574)*sat((coords.x-.2)/.60)+(coords.y>.5?.0:.426);
          stamp.r-=texture2D(catalogue,coords).b*(1.-smoothstep(rank-.066,rank+.018,printed));
        }
        if(edition.w>=0.){
          base=dye.rgb;
          if(edition.w<127.5&&length(coords-.5)<.316)stamp.r=0.;
        }
        if(ink.r>.5){
          if(crimson>.5){
            base=vec3(.347,.052,.043);
            float burnish=.72+.28*smoothstep(.2,.58,hide.r);
            stamp.r=die.b*burnish;
          }else{
            vec2 centre=abs(coords-.5)*vec2(1.,1.52);
            float inset=min(.5-centre.x,.76-centre.y);
            base*=1.-.56*stamp.r;
            stamp.r*=.055+.47*(1.-smoothstep(.04,.084,inset));
          }
        }
      #endif
      float rim=min(min(coords.x,1.-coords.x),min(coords.y,1.-coords.y)*1.52);
      base*=.79+.23*smoothstep(0.,.164,rim);
      base+=.115*vec3(.64,.35,.201)*exp(-rim*166.)*hide.r;
      base*=1.-stamp.g*.77;
      foil=stamp.r;
    }
    #endif
    n=grainNormal(n,(hide.gb-.5)*.5);
    base*=.66+.65*hide.r;
    base=mix(base,vec3(1.,.735,.322)*(.79+.32*hide.r),foil);
    gloss=.22+.48*foil;
    metal=foil*.72;
    glow+=foil*.1;
    #if defined(BINDINGS) || defined(READING)
      float above = mod(q.y-${BASE}+.001,${PITCH});
      ao *= (.74+.26*smoothstep(0.,.1,above))*(1.-.45*smoothstep(.225,.369,above));
      ao *= 1.-.41*smoothstep(2.541,2.72,rad);
    #endif
  }
  vec3 volume=vec3(1.,.92,.36);
  if(lightUV.x>0.) volume=texture2D(visible,lightUV).rgb;
  #ifdef READING
    vec3 viewNormal=n, viewEye=V;
    if(crimson<.5){n=mat3(inRoom)*n; V=mat3(inRoom)*V;}
    if(falling){
      ao=mix(ao,1.,descent);
      volume=mix(volume,vec3(1.,.92,.36),descent);
    }
  #endif
  float lightBias=(1.-hall*.38)*(.15+.85*volume.r);
  float openness=volume.g;
  ao*=.24+.76*smoothstep(.01,.93,openness);
  gloss=mix(gloss,gloss*.54,metal);
  vec3 toEast=vec3(${LAMP_X}-q.x,-vy,-q.z), toWest=vec3(-${LAMP_X}-q.x,-vy,-q.z);
  vec2 east=lamp(toEast,V,n,gloss,metal);
  vec2 west=lamp(toWest,V,n,gloss,metal);
  // The large faces carry light traced through the whole gallery, with its
  // soft shadows and the colour it picks up from the boards and the books.
  // The grain only tilts that light towards or away from the lamps.
  vec3 traced=vec3(0.);
  float mapped=0.;
  if(lightUV.x>0.){
    traced=texture2D(irradiance,lightUV).rgb;
    traced*=traced*2.;
    #ifdef READING
      vec3 plain=n;
    #else
      vec3 plain=normalize(norm)*(gl_FrontFacing?1.:-1.);
    #endif
    float across=lamp(toEast,V,plain,gloss,metal).x+lamp(toWest,V,plain,gloss,metal).x;
    traced*=(east.x+west.x)/max(across,.001);
    mapped=1.;
    #ifdef READING
      if(falling)mapped=1.-descent;
    #endif
  }
  #if !defined(READING) && !defined(BINDINGS)
  if(surface==FLOOR&&rad<2.9&&d<5.5){
    // A lamp on this side of the well shines on the board directly.
    float near=.88*(1.-smoothstep(3.6,5.5,d));
    if(q.x<.9)east.y*=1.-near*railShade(q,1.);
    if(q.x>-.9)west.y*=1.-near*railShade(q,-1.);
  }
  #endif
  // Hold back the bindings right behind a globe, which would burn out.
  traced*=LIGHT;
  traced/=1.+.34*max(traced.r,traced.g);
  vec3 matt=mix(lightBias*FLAME*(east.x+west.x),traced,mapped)*(1.-.54*metal);
  vec3 direct=base*matt+lightBias*FLAME*(east.y+west.y);
  #ifdef READING
    // The floors screen the two lamps as the next pair comes into view.
    if(falling)direct*=mix(1.,1.64*(1.-smoothstep(.24,${LEVEL/2},abs(vy))),descent);
  #endif
  vec3 indirect=mix(mix(vec3(.158,.180,.176),vec3(.205,.176,.136),hall),vec3(.264,.419,.409),well);
  indirect=mix(indirect,mix(vec3(.172,.14,.127),vec3(.351,.264,.173),well),red);
  indirect*=.63+.94*volume.b;
  // The rest of the Library is dim and cool beside the traced light.
  indirect*=1.-.56*mapped*(1.-hall);
  indirect+=vec3(.127,.082,.043)*smoothstep(.1,1.,-n.y);
  vec3 light = base*(indirect+glow)+direct;
  float corridor=exp(-sq((z-${ROOM/2})*.69));
  vec3 axis = vec3(1.19-q.x,0.,sign(q.z)*(4.82-z));
  float ring=length(axis.xz);
  float shaft = exp(-1.23*ring*ring);
  float glint = .22+.78*max(0.,dot(n,normalize(axis+vec3(.0,.45,.0))));
  light+=corridor*base*vec3(.285,.236,.176)*(.68+volume.b*.7);
  light+=shaft*glint*(base*vec3(.87,.73,.61)*(1.-.69*metal)+metal*vec3(.041,.023,.015));
  light+=metal*shaft*vec3(.57,.432,.276)*pow(sat(dot(n,normalize(normalize(axis+vec3(.0,.71,.0))+V))),32.);
  light+=base*vec3(.19,.077,.02)*exp(-sq(q.y-.2)*.85)*(.3+well);
  if(metal>0.)light+=base*metal*metalReflection(V,n)*(.51+.21*well+.18*hall);
  float fresnel=pow(1.-sat(dot(n,V)),4.);
  light+=fresnel*vec3(.056,.081,.075)*(.35+gloss);
  #if !defined(READING) && !defined(BINDINGS)
  // Metal has no colour of its own in shadow. Replace most of its painted
  // tone with the room it reflects, then let the globes run along it.
  if(surface==BRASS&&d<9.){
    vec3 r=reflect(-V,n);
    vec3 tint=mix(base/max(max(base.r,base.g),.001),vec3(1.,.82,.52),.42);
    vec3 mirrored=tint*(mix(galleryIn(r,well),passageIn(r),hall)*(.55+.45*openness)
      +vec3(1.,.80,.50)*2.1*(1.-hall)*globes(q,vy,r,34.,.55));
    mirrored+=vec3(.30,.235,.14)*pow(1.-sat(dot(n,V)),3.)*tint;
    light=mix(light,mirrored+light*.24,.80*(1.-smoothstep(4.,9.,d)));
  }
  // Rubbed lacquer on the emerald joinery and the walnut shelf edges.
  if(d<5.&&hall<.9&&(surface==WOOD||surface==PANELLING||surface==GLASS)){
    vec3 r=reflect(-V,normalize(mix(norm*sign(dot(norm,V)),n,.45)));
    float coat=(.045+.5*pow(1.-sat(dot(n,V)),4.))*(surface==GLASS?3.2:1.)*(1.-smoothstep(3.2,5.,d));
    light+=vec3(1.,.79,.50)*coat*globes(q,vy,r,surface==GLASS?60.:19.,.5)*(1.-.7*hall);
  }
  #endif
  light*=mix(ao,sqrt(ao),mapped);
  #if !defined(READING) && !defined(BINDINGS)
  // The underside sees light reflected off the previous turn of stairs.
  // Keep the lip of each board legible even in the occluded inner corner.
  if(surface==SOFFIT){
    float edge=min(coords.y,1.-coords.y);
    float joint=smoothstep(.0,.036,edge);
    float lip=exp(-sq((coords.y-.043)*36.));
    float rim=exp(-coords.x*3.9);
    vec3 bounceLight=mix(vec3(.26,.232,.214),vec3(.52,.48,.46),rim);
    light+=base*bounceLight*(.79+.21*openness);
    light=light*(.62+.38*joint)+base*vec3(.139,.101,.068)*lip;
  }
  if(surface==FLOOR && footsteps.w>0. && abs(pos.y-footsteps.y)<.035) {
    float shade=exp(-5.4*length(pos.xz-footsteps.xz));
    float contact=min(boot(pos.xz,leftSole),boot(pos.xz,rightSole));
    light*=1.-footsteps.w*(.58*exp(-sq(12.*contact))+.336*shade);
  }
  if(shaftSource.w>0. && pos.x<.31 && abs(pos.z-shaftSource.z)<1.54 && abs(pos.y-footsteps.y)<2.23){
    float shadow=footsteps.w*shaftSource.w*penumbra(pos);
    vec3 r=pos-vec3(-1.757,footsteps.y+1.15,shaftSource.z+.226);
    float cone=exp(-sq((r.y-.11)*.93)-sq((r.z+.086*r.y)*2.54)-sq(max(r.x,0.)*.87));
    float beam=shaftSource.w*cone*max(0.,dot(normalize(shaftSource.xyz-pos),n));
    float contact=exp(-23.*length(pos.xz-footsteps.xz)-max(0.,pos.y-footsteps.y)*8.);
    light*=1.-.33*shadow;
    light+=base*vec3(1.024,.873,.674)*beam*(1.-.928*shadow);
    // Reflected light reaches the desktop even under the reader's shadow.
    vec3 desk=r-vec3(.296,-.123,0.);
    float reflected=exp(-sq(desk.x*2.7)-sq(desk.y*4.9)-sq(desk.z*2.54));
    light+=shaftSource.w*base*vec3(.626,.576,.512)*reflected*(.41+.59*max(n.y,0.));
    vec2 jar=pos.xz-vec2(${MIRROR_X+INKWELL.z},shaftSource.z+.226-${INKWELL.x});
    float stand=pos.y-footsteps.y-${DESK+LEDGE};
    if(surface==WOOD&&abs(stand)<.01){
      vec2 penumbraOffset=jar+vec2(.04,-.002);
      float shade=.76*exp(-max(length(jar)-.049,0.)*98.)+.45*exp(-sq(penumbraOffset.x*14.)-sq(penumbraOffset.y*22.));
      light*=1.-min(shade,.9);
    }else if(surface==GLASS && length(jar)<.05 && abs(stand)<.095){
      // The two narrow bright edges come from the doorway.
      vec3 reflection=reflect(-V,n);
      float reflectedDoor=exp(-sq(4.6*(abs(reflection.z)-.63)))*smoothstep(-.2,.76,reflection.x);
      light+=vec3(.189,.204,.191)*reflectedDoor*(.5+.5*smoothstep(.031,.063,stand));
      light+=vec3(.032,.089,.062)*exp(-sq(42.*(stand-.05)));
    }
    light*=1.-.69*shaftSource.w*footsteps.w*contact;
  }
  #endif
  #if !defined(READING) && !defined(BINDINGS)
  // Waxed parquet. The boards of this storey mirror the room above them. No
  // two were planed quite alike, so the picture breaks from one to the next
  // and softens where the grain is open. Further floors keep the glow of
  // their lamps along the mirrored sight line.
  if(surface==FLOOR){
    vec3 bent=normalize(mix(vec3(0.,1.,0.),n,.34));
    vec3 r=reflect(-V,bent);
    float graze=.05+.95*pow(1.-sat(V.y),2.6);
    float here=polished.y*(1.-smoothstep(.03,.06,abs(pos.y-polished.x)));
    if(here<1.){
      float wax=globes(q,vy,r,30.,.30);
      float cases=smoothstep(.02,.5,r.y)*(1.-smoothstep(.5,.93,r.y));
      light+=(1.-here)*vec3(1.,.77,.49)*wax*(.16+1.15*graze)*(.4+.6*openness)*(1.-.8*hall);
      light+=(1.-here)*vec3(.21,.125,.057)*cases*graze*(1.-hall)*openness;
    }
    if(here>0.){
      vec2 at=gl_FragCoord.xy/screenSize;
      vec2 tilt=(mat3(viewMatrix)*vec3(n.x,0.,n.z)).xy;
      at=vec2(at.x,1.-at.y)+vec2(tilt.x*.030,tilt.y*.085)/(1.+.35*d);
      // Stretch the picture towards the reader, as a brushed coat does.
      vec3 seen=vec3(0.);
      float total=0.;
      for(int i=-3;i<=3;i++){
        float w=exp(-.16*float(i*i));
        vec3 s=textureLod(polish,at+vec2(0.,float(i)*.0075/(1.+.2*d)),1.2).rgb;
        seen+=w*s;total+=w;
      }
      seen/=total;
      float coat=.09+.62*pow(1.-sat(V.y),3.4);
      light=mix(light,seen,here*coat);
    }
  }
  #endif
  vec3 toBook=pos-litBook;
  light+=candle*vec3(.31,.048,.008)*exp(-2.7*length(toBook))*(.12+base);
  #ifdef READING
    n=viewNormal;V=viewEye;
    vec3 face=mat3(viewMatrix)*n;
    vec3 eye=mat3(viewMatrix)*V;
    vec3 key=normalize(vec3(-.64,.66,.82));
    float sky=.5+.54*max(0.,dot(face,key))+.075*face.y;
    float gleam=pow(sat(dot(face,normalize(key+eye))),17.);
    vec3 reading=base*vec3(1.,.965,.91)*(sky+.16+glow)+metal*vec3(.24,.19,.108);
    reading+=vec3(.177,.131,.075)*gleam*(.42+metal);
    reading+=vec3(.063,.057,.036)*pow(1.-sat(dot(n,V)),3.);
    if(surface==VELLUM) reading=base*(.88+.119*sat(face.z)+.027*face.y);
    if(surface==PAPER) reading=base*(.51+.23*max(0.,dot(face,key))+.15*face.z);
    if(surface==BRASS||surface==GLASS) {
      reading+=.58*metalReflection(V,n)*(.3+base);
    }
    if(surface==FOIL) {
      float gleamBand=exp(-sq((coords.x+coords.y*.63-.92+eye.x*.55)*2.38));
      reading+=.041*gleamBand*vec3(1.,.72,.5);
      reading+=metal*vec3(.35,.292,.144)*gleamBand;
      reading+=crimson*vec3(.063,.0,.0)*gleamBand;
    }
    light=mix(light,reading,bookLight);
    // As a book comes into reading light, let the paper lose the
    // lower room's amber cast. The leather still reflects the gallery.
    if(surface==VELLUM||surface==PAPER)red*=1.-bookLight;
    if(crimson<.5)light*=1.-vec3(.387,.454,.513)*fingerShade(pos,n);
    if (surface==PAPER || surface==LEATHER) {
      vec2 paperPoint=(gl_FragCoord.xy-tabView.xy)/tabView.z;
      for(int i=0;i<8;i++){
        if(i>=tabCount)break;
        vec4 tab=tabShadow[i];
        vec2 d=abs(paperPoint-tab.xy)-tab.zw;
        float gap=max(0.,max(d.x,d.y));
        light*=1.-.62*exp(-gap/max(1.,min(tab.z,tab.w)*.19));
      }
    }

  #endif
  float dist=max(0.,d-2.);
  float height=abs(pos.y-cameraPosition.y);
  float vertical=smoothstep(.56,.95,abs(V.y));
  #ifdef READING
    // On the separate reading camera the shaft runs mostly along Z.
    // Use the room's vertical for the same haze as the receding rails.
    if(falling){
      height=abs((mat3(inRoom)*pos).y);
      vertical=smoothstep(.56,.95,height/max(d,.001));
    }
  #endif
  float fog=exp(-dist*(mix(.020,.026,vertical)+mix(.0013,.0007,vertical)*dist));
  // At a steep angle the globes themselves disappear behind each
  // floor. Their reflection on the brass still locates each storey.
  if(surface==BRASS && abs(rad-${WELL})<.09){
    float glint=exp(-sq(7.*q.z))+.29*exp(-sq(19.*q.z));
    light+=vec3(.67,.423,.171)*glint*smoothstep(3.,7.,height);
  }
  vec3 air=mix(hallLight(d),wellLight(height),vertical);
  light*=1.-(.34-.24*vertical)*smoothstep(2.,9.,height);
  light=mix(air,light,fog);
  light+=vec3(.012,.034,.030)*min(.9,dist*.204)*fog;
  float veil=smoothstep(3.,12.,d)*fog;
  light+=vec3(.030,.044,.034)*veil;
  #ifndef READING
    light+=litAir(cameraPosition,-V,d);
  #endif
  float edge=1.-sat(dot(-V,vec3(-viewMatrix[0].z,-viewMatrix[1].z,-viewMatrix[2].z)));
  float falloff=1.-.53*edge;
  light*=falloff;
  #ifdef BINDINGS
    // Soft occlusion continues onto the neighbouring spines as the
    // fingers close on the one that is leaving the shelf.
    if(palmShadow.w>0. && d<1.1){
      vec3 p=(viewMatrix*vec4(pos,1.)).xyz-palmShadow.xyz;
      vec3 v=tipShadow-palmShadow.xyz;
      float t=sat(dot(p,v)/max(.00001,dot(v,v)));
      float nearHand=length(p-t*v);
      light*=1.-.47*palmShadow.w*exp(-sq(nearHand*mix(12.,23.,t)));
    }
    if(overStill){
      vec3 added=graded(light+base*gleam*ao*fog*falloff,red)-graded(light,red);
      gl_FragColor=vec4(plate.rgb+added*(1.-plate.a),1.);
      return;
    }
  #endif
  light=mix(graded(light,red),wellLight(height),vertical*(1.-exp(-.034*max(height-6.,0.))));
  light+=.009*(hash(gl_FragCoord.xy)-.5);
  #ifdef READING
    if(!headroom)light=developed(light);
    light+=light*amber;
    // The still exposure includes the lamps, but cannot include their
    // glimmer over the moving cover. Intersect this ray with the nearer
    // lamp's billboard, respecting the same depth test as a walk.
    if(overStill&&crimson>.5){
      vec3 source=(viewMatrix*vec4(-${LAMP_X},${LAMP_Y},0.,1.)).xyz;
      vec3 board=(viewMatrix*vec4(pos,1.)).xyz;
      if(source.z>=board.z) {
        vec4 mist=lampHalo((board.xy*(source.z/board.z)-source.xy)/2.6,-source.z);
        light+=mist.rgb*mist.a;
      }
    }
  #endif
  gl_FragColor=vec4(light,alpha);
}
`;
