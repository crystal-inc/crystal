import type { ShaderProgram } from '../shader-canvas';

/**
 * The canvas's dot grid under a lens that follows the pointer: dots swell
 * and turn cobalt where it passes. Without a pointer the lens drifts on its
 * own path. The lens eases after its target, so it glides between the two.
 */
const SOURCE = `
uniform vec2 focus;
const vec3 surface = vec3(0.98);
const vec3 dotGrey = vec3(0.78, 0.79, 0.82);
const vec3 cobalt = vec3(0.0745, 0.2118, 0.7686);
const float cell = 18.0;
const float reach = 120.0;
const float zoom = 0.55;

void main() {
  vec2 p = fragPoint();
  vec2 d = p - focus;
  float lens = exp(-dot(d, d) / (reach * reach));

  // Magnify: sample the grid nearer the focus, then measure in screen pixels.
  float scale = 1.0 - zoom * lens;
  vec2 s = focus + d * scale;
  vec2 centre = (floor(s / cell) + 0.5) * cell;
  float dist = length(s - centre) / scale;

  float radius = 1.3 + 2.2 * lens;
  float aa = 0.75 / pixelScale;
  float mark = 1.0 - smoothstep(radius - aa, radius + aa, dist);
  vec3 col = mix(surface, mix(dotGrey, cobalt, smoothstep(0.15, 0.8, lens)), mark);
  gl_FragColor = vec4(col, 1.0);
}
`;

/** Per second, the share of the way left to its target the lens covers. */
const EASE = 6;

export const pointerLens = (): ShaderProgram => {
  let focus: { x: number; y: number } | undefined;
  let last = 0;

  return {
    source: SOURCE,
    pointer: true,
    // It follows the hand: smoother than the brand's slow programs need.
    frameRate: 60,
    update: ({ gl, uniform, width, height, time, pointer }) => {
      const target = pointer.inside
        ? pointer
        : {
            x: width * (0.5 + 0.3 * Math.cos(time * 0.5)),
            y: height * (0.5 + 0.25 * Math.sin(time * 0.7)),
          };
      const step = Math.min(1, (time - last) * EASE);
      last = time;
      focus = focus
        ? {
            x: focus.x + (target.x - focus.x) * step,
            y: focus.y + (target.y - focus.y) * step,
          }
        : { x: target.x, y: target.y };
      gl.uniform2f(uniform('focus'), focus.x, focus.y);
    },
  };
};
