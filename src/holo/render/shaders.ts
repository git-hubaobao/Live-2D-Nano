// Positions and sampling coordinates use the same top-left origin as Canvas 2D.
// The input is premultiplied sRGB. Blend in display space like the static
// compositor and premultiply exactly once after applying the print finish.
export const faceVertex = `
varying vec2 vCard;
varying vec2 vPrint;
uniform float uAspect;
uniform vec4 uRect;
uniform vec2 uShift;
uniform vec2 uRotation;
void main() {
  vCard = vec2(position.x / uAspect + .5, .5 - position.y);
  // Inverse rotation in physical card coordinates, before normalizing to texture space.
  vec2 extent = uRect.zw * vec2(uAspect, 1.);
  vec2 delta = (vCard - uRect.xy - uShift) * vec2(uAspect, 1.) - .5 * extent;
  vPrint = .5 + (uRotation.x * delta + uRotation.y * vec2(delta.y, -delta.x)) / extent;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
}`

export const faceFragment = `
varying vec2 vCard;
varying vec2 vPrint;
uniform sampler2D uImage;
uniform vec2 uTexel;
uniform vec3 uEye;
uniform vec4 uFinish;
uniform float uOpacity;
uniform float uTime;
uniform float uSpread;
uniform float uAspect;
uniform int uKind;
uniform bool uAlphaMask;

float randomCell(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * vec3(.1031, .11369, .13787));
  q += dot(q, q.yzx + 19.19);
  return fract((q.x + q.y) * q.z);
}
vec3 prism(float phase) {
  return .57 + .43 * cos(6.2831853 * (phase + vec3(.0, .67, .34)));
}
float glint(vec2 p, float angle) {
  vec2 grid = p * 92.;
  vec2 id = floor(grid);
  float seed = randomCell(id);
  vec2 delta = abs(fract(grid) - .24 - .52 * vec2(randomCell(id + 9.), randomCell(id + 41.)));
  float core = exp(-210. * dot(delta, delta));
  float arms = exp(-45. * min(delta.x, delta.y) - 9. * max(delta.x, delta.y));
  float pulse = .5 + .5 * sin(seed * 91. + angle * 19. + uTime * 2.5);
  return step(.80, seed) * (core + arms) * pow(pulse, 4.);
}
float ink(vec2 p) {
  vec4 c = texture2D(uImage, clamp(p, 0., 1.));
  return uAlphaMask ? c.a : max(0., c.a - dot(c.rgb, vec3(.2126,.7152,.0722)));
}
vec4 printAt(vec2 uv) {
  if (min(uv.x, uv.y) < 0. || max(uv.x, uv.y) > 1.) return vec4(0.);
  vec4 src = texture2D(uImage, uv);
  if (uKind == 4) {
    return src * uOpacity;
  }
  vec2 p = (vCard - .5) * vec2(uAspect, 1.);
  float angle = dot(uEye.xy, vec2(1.43, -.83));
  float stripe = dot(p, vec2(1.16, .53)) + angle * .73;
  float sweep = pow(.5 + .5 * cos(6.2831853 * (stripe - .21)), 16.);
  float secondary = pow(.5 + .5 * cos(6.2831853 * (stripe * 1.7 + .045)), 54.);
  float fresnel = pow(1. - abs(uEye.z), 2.);
  float phase = dot(p, vec2(1.35, -.78)) + angle
    + .075 * sin(p.y * 13. + p.x * 7. + angle * 5.);
  vec3 spectral = prism(phase);
  float bloom = uFinish.w;
  if (uKind == 3) {
    float a = ink(uv);
    vec2 s = uTexel * (1.65 + 2.5 * bloom);
    float halo = .25 * (ink(uv + vec2(s.x,0.)) + ink(uv - vec2(s.x,0.))
      + ink(uv + vec2(0.,s.y)) + ink(uv - vec2(0.,s.y)));
    float coverage = clamp(a * (.28 + .64 * sweep + .15 * fresnel) + halo * bloom * .50, 0., 1.);
    float alpha = coverage * uFinish.z * uOpacity;
    vec3 light = mix(vec3(.76,.88,1.), spectral, .32 * uFinish.x);
    alpha = mix(alpha, clamp((a * 3. + halo) * uOpacity, 0., 1.), uSpread);
    return vec4(light * alpha, alpha);
  }
  if (src.a < .001) return vec4(0.);
  vec3 printColor = clamp(src.rgb / max(src.a, .001), 0., 1.);
  float luminance = dot(printColor, vec3(.2126,.7152,.0722));
  float protection = uKind == 2 ? .42 : (uKind == 5 ? .72 : 1.);
  float foil = uFinish.x * protection;
  float light = (.19 + .88 * sweep + .42 * secondary + .32 * fresnel);
  vec3 tint = spectral * 2. - 1.;
  vec3 color = printColor + tint * printColor * (1. - printColor) * foil * light * 1.35;
  vec3 shine = mix(spectral, vec3(1.), .50);
  float spark = glint(p, angle) * uFinish.y * protection;
  float energy = foil * (.42 * sweep + .21 * secondary + .12 * fresnel)
    + spark * .88;
  energy += bloom * (energy * .55 + .13 * foil * smoothstep(.62, 1., luminance)
    * pow(max(sweep, .00001), .28));
  float ribbon = pow(.5 + .5 * cos(6.2831853 * (stripe - .21)), 4.);
  vec3 diffraction = prism(stripe * 2.25 + angle * .4 + p.y * .3);
  color += (1. - color) * (shine * energy + diffraction * ribbon * foil * .36);
  float alpha = src.a * uOpacity;
  return vec4(clamp(color, 0., 1.) * alpha, alpha);
}
void main() {
  vec4 inkColor = printAt(vPrint);
  if (uSpread > 0.) {
    // Thin tinted sheets keep transparent artwork legible on either workspace theme.
    vec2 q = abs(vCard - .5) * vec2(uAspect, 1.) - vec2(.5 * uAspect, .5) + .034;
    float d = .034 - length(max(q, 0.)) - min(max(q.x,q.y), 0.);
    float rim = 1. - smoothstep(0., max(.002, fwidth(d) * 1.8), d);
    float sheet = uKind == 3 || uKind == 4 ? .82 : (uKind == 6 ? .48 : .21);
    float alpha = mix(sheet, .95, rim) * uSpread;
    vec3 tint = mix(vec3(.09,.16,.28) + .07 * (1. - vCard.y), vec3(.52,.73,.96), rim);
    inkColor += (1. - inkColor.a) * vec4(tint * alpha, alpha);
  }
  gl_FragColor = inkColor;
}`

export const edgeVertex = `
varying vec3 vNormal;
varying vec3 vPoint;
void main() {
  vNormal = normalMatrix * normal;
  vPoint = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
}`

export const edgeFragment = `
varying vec3 vNormal;
varying vec3 vPoint;
uniform float uFoil;
void main() {
  vec3 n = normalize(vNormal);
  float ray = dot(n, normalize(vec3(-.46, .70, .54)));
  float highlight = pow(max(0., ray), 8.);
  float phase = 8. * vPoint.y + 3. * vPoint.x + 2. * n.x;
  vec3 metal = vec3(.64,.72,.85) + uFoil * .19 * cos(phase + vec3(0.,2.1,4.2));
  float band = .82 + .18 * cos(vPoint.z * 710.);
  gl_FragColor = vec4(clamp(metal * (.77 + .22 * ray) * band + highlight * .54, 0., 1.), 1.);
}`
