// packages/renderer/src/rendering/HalftoneWaveFilter.ts
//
// A custom PixiJS 8 fragment-shader Filter that paints a flowing grey↔pink
// HALFTONE DOT-WAVE over whatever Graphics/Sprite it is applied to. It IGNORES
// the source texture's colour entirely — the source rect is only a stencil that
// gives the filter its bounds + screen position. The dot field is generated
// per-fragment in GLSL, so a frame's worth of dots costs one full-screen-ish
// pass on the GPU regardless of dot count.
//
// WebGL only: the app initializes PixiJS with the default renderer preference
// (`new Application().init({...})` with no `preference`), which is WebGL in
// PixiJS 8. So a `GlProgram` is sufficient — no WGSL program is provided. If the
// host ever switches to `preference: 'webgpu'`, this filter would need a
// matching `GpuProgram` (or be swapped for a Mesh-based approach).
//
// Wave field (per dot cell):
//   w = 0.5 + 0.5 * sin(dot(cell, freq1) + t)            // diagonal primary
//   w mixed with a slower cross wave for an organic flow
//   radius = maxR * w           → low wave = tiny dim grey, high = big pink
//   colour = mix(colorLo, AI_PINK, w)
//   alpha  = dotCoverage * intensity   (AA via smoothstep on the edge)
//
// The wave lives in GLSL (not unit-testable, by design — see the file's tests
// note). The pure, testable bits stay in `generatingOverlayPhase.ts`.

import { Filter, GlProgram } from 'pixi.js';
import {
  AI_PINK,
  HALFTONE_COLOR_LO_R,
  HALFTONE_COLOR_LO_G,
  HALFTONE_COLOR_LO_B,
  HALFTONE_MAX_RADIUS_FRAC,
  HALFTONE_INTENSITY,
  HALFTONE_FREQ_X,
  HALFTONE_FREQ_Y,
  HALFTONE_FREQ2_X,
  HALFTONE_FREQ2_Y,
} from '../config';

/** AI_PINK (0xRRGGBB) → normalized [r, g, b] for a GLSL uniform. */
function hexToRgbVec(hex: number): [number, number, number] {
  return [((hex >> 16) & 0xff) / 255, ((hex >> 8) & 0xff) / 255, (hex & 0xff) / 255];
}

const PINK = hexToRgbVec(AI_PINK);

// PixiJS 8 filter vertex shader (standard full-quad mapping). `aPosition` spans
// the filter's input frame; we forward both the 0..1 texture coord (for sampling
// the stencil's alpha) and a screen-pixel coord (for a viewport-stable grid).
const VERTEX = /* glsl */ `
in vec2 aPosition;
out vec2 vTextureCoord;
out vec2 vScreenCoord;

uniform vec4 uInputSize;
uniform vec4 uOutputFrame;
uniform vec4 uOutputTexture;

vec4 filterVertexPosition(void) {
  vec2 position = aPosition * uOutputFrame.zw + uOutputFrame.xy;
  position.x = position.x * (2.0 / uOutputTexture.x) - 1.0;
  position.y = position.y * (2.0 * uOutputTexture.z / uOutputTexture.y) - uOutputTexture.z;
  return vec4(position, 0.0, 1.0);
}

vec2 filterTextureCoord(void) {
  return aPosition * (uOutputFrame.zw * uInputSize.zw);
}

void main(void) {
  gl_Position = filterVertexPosition();
  vTextureCoord = filterTextureCoord();
  // Screen-space pixel coord of this fragment within the input frame, so the
  // dot grid stays anchored to the frame (not to the screen) as the rect moves.
  vScreenCoord = aPosition * uOutputFrame.zw;
}
`;

const FRAGMENT = /* glsl */ `
in vec2 vTextureCoord;
in vec2 vScreenCoord;
out vec4 finalColor;

uniform sampler2D uTexture;     // the stencil rect — we use ONLY its alpha
uniform float uTime;            // seconds
uniform float uSpacing;         // cell pitch in screen px
uniform vec3  uColorLo;         // dim grey (low wave)
uniform vec3  uColorHi;         // AI_PINK (high wave)
uniform float uMaxRadiusFrac;   // max dot radius as fraction of cell pitch
uniform float uIntensity;       // overall peak alpha
uniform float uFade;            // removal-fade multiplier (0..1)
uniform vec2  uFreq1;           // diagonal primary wave frequency (rad/cell)
uniform vec2  uFreq2;           // slower cross wave frequency (rad/cell)

void main(void) {
  // Stencil: only paint inside the rect the filter is applied to.
  float stencil = texture(uTexture, vTextureCoord).a;
  if (stencil < 0.01) { discard; }

  // Cell coordinate (which dot) and position inside the cell (0..1).
  vec2 grid = vScreenCoord / uSpacing;
  vec2 cell = floor(grid);
  vec2 inCell = fract(grid);

  // Flowing wave field: a diagonal primary + a slower cross wave, blended.
  float w1 = 0.5 + 0.5 * sin(dot(cell, uFreq1) + uTime);
  float w2 = 0.5 + 0.5 * sin(dot(cell, uFreq2) - uTime * 0.6);
  float w = mix(w1, w2, 0.5);

  // Dot radius (in cell units) driven by the wave.
  float radius = uMaxRadiusFrac * w;

  // Distance from cell centre, anti-aliased edge.
  float dist = distance(inCell, vec2(0.5));
  float edge = fwidth(dist) + 0.004;
  float coverage = 1.0 - smoothstep(radius - edge, radius + edge, dist);

  if (coverage < 0.001) { discard; }

  vec3 color = mix(uColorLo, uColorHi, w);
  float alpha = coverage * uIntensity * uFade * stencil;

  // Premultiplied output (PixiJS filters expect premultiplied alpha).
  finalColor = vec4(color * alpha, alpha);
}
`;

/**
 * Self-generating halftone dot-wave filter. Construct once per overlay and reuse
 * across frames — update `uTime` each tick and `uSpacing` / `uFade` as needed.
 */
export class HalftoneWaveFilter extends Filter {
  constructor(spacing: number) {
    const glProgram = GlProgram.from({ vertex: VERTEX, fragment: FRAGMENT, name: 'halftone-wave' });
    super({
      glProgram,
      resources: {
        halftoneUniforms: {
          uTime: { value: 0, type: 'f32' },
          uSpacing: { value: spacing, type: 'f32' },
          uColorLo: {
            value: [HALFTONE_COLOR_LO_R, HALFTONE_COLOR_LO_G, HALFTONE_COLOR_LO_B],
            type: 'vec3<f32>',
          },
          uColorHi: { value: PINK, type: 'vec3<f32>' },
          uMaxRadiusFrac: { value: HALFTONE_MAX_RADIUS_FRAC, type: 'f32' },
          uIntensity: { value: HALFTONE_INTENSITY, type: 'f32' },
          uFade: { value: 1, type: 'f32' },
          uFreq1: { value: [HALFTONE_FREQ_X, HALFTONE_FREQ_Y], type: 'vec2<f32>' },
          uFreq2: { value: [HALFTONE_FREQ2_X, HALFTONE_FREQ2_Y], type: 'vec2<f32>' },
        },
      },
    });
  }

  private get uniforms(): Record<string, unknown> {
    return this.resources.halftoneUniforms.uniforms;
  }

  /** Advance the wave clock (seconds). */
  setTime(seconds: number): void {
    this.uniforms.uTime = seconds;
  }

  /** Removal-fade multiplier (0..1) applied to the whole field. */
  setFade(fade: number): void {
    this.uniforms.uFade = fade;
  }

  /** Cell pitch in screen px (kept viewport-stable by the caller — constant). */
  setSpacing(spacing: number): void {
    this.uniforms.uSpacing = spacing;
  }
}
