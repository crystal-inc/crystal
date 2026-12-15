import { BRAND_NOISE, type ShaderProgram } from '../shader-canvas';

/**
 * Bands of light drifting over cobalt, catching colour at their crests, with
 * the brand's film grain: a fill no gradient can make.
 */
const SOURCE = `
const vec3 deep = vec3(0.0392, 0.1216, 0.4784);
const vec3 field = vec3(0.0745, 0.2118, 0.7686);
const float speed = 0.16;
const float grain = 0.4;
${BRAND_NOISE}
void main() {
  vec2 p = fragPoint();
  vec2 uv = p / size.y;
  float t = time * speed;

  // A warped plane of sine bands: each band bends where the noise pushes it.
  vec2 q = uv * 2.1;
  q += 0.45 * vec2(noise(q * 1.3 + vec2(t, 0.0)), noise(q * 1.3 + vec2(0.0, -t))) - 0.22;
  float wave = sin(q.x * 2.6 + q.y * 1.9 + t * 3.0) * 0.5 + 0.5;
  float crest = pow(wave, 7.0);
  float core = pow(wave, 28.0);

  vec3 col = mix(deep, field, smoothstep(0.0, 1.0, uv.y * 0.9 + 0.1));
  vec3 tint = 0.55 + 0.45 * cos(6.2832 * (vec3(0.0, 0.18, 0.36) + q.y * 0.35 + t * 0.5));
  col = mix(col, tint, crest * 0.55);
  col = mix(col, vec3(1.0), core * 0.8);

  vec2 cell = floor(p * pixelScale / 1.5);
  col += (hash(cell + floor(time * 12.0) * vec2(17.0, 31.0)) - 0.5) * grain * 0.32;
  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

export const lightField = (): ShaderProgram => ({ source: SOURCE });
