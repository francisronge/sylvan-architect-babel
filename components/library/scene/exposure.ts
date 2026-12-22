// The room is lit in more light than a screen can show. Anything brighter
// than white rolls off gently and loses its colour on the way, like a lamp on
// film. Part of the curve is taken on the brightest colour alone: rolled off
// one colour at a time, an amber spine beside a lamp turns lemon yellow.
// The hands and the book in them are drawn straight to the screen and are
// developed by their own shader with the same curve.
export const developed = /* glsl */ `
vec3 developed(vec3 light) {
  vec3 over=max(light-.68,0.);
  vec3 shown=min(light,vec3(.68))+.32*(1.-exp(-over*3.125));
  float peak=max(light.r,max(light.g,light.b));
  float top=max(shown.r,max(shown.g,shown.b));
  shown=mix(shown,light*(top/max(peak,1e-4)),.62);
  return mix(shown,vec3(1.,.972,.90),.86*(1.-exp(-.34*max(peak-1.1,0.))));
}
`;
