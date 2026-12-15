import { BRAND_NOISE, type ShaderProgram } from '../shader-canvas';

/**
 * A halftone field in cobalt ink on paper: every dot's size follows a slow
 * wave and drifting noise, so the pattern flows across the surface.
 */
const SOURCE = `
const vec3 paper = vec3(0.957, 0.961, 0.969);
const vec3 ink = vec3(0.0745, 0.2118, 0.7686);
const float cell = 11.0;
const float speed = 1.1;
${BRAND_NOISE}
void main() {
  vec2 p = fragPoint();
  vec2 centre = (floor(p / cell) + 0.5) * cell;

  float drift = noise(centre / 170.0 + vec2(time * 0.11, time * 0.05));
  float wave = 0.5 + 0.5 * sin(centre.x / 85.0 + centre.y / 130.0 - time * speed);
  float tone = smoothstep(0.18, 0.92, mix(drift, wave, 0.55));

  float radius = cell * 0.52 * tone;
  float aa = 0.75 / pixelScale;
  float mark = 1.0 - smoothstep(radius - aa, radius + aa, length(p - centre));
  gl_FragColor = vec4(mix(paper, ink, mark), 1.0);
}
`;

export const halftoneFlow = (): ShaderProgram => ({ source: SOURCE });
