'use client';

import { useCallback, type JSX } from 'react';
import { BRAND_NOISE, connectShaderCanvas } from './shader-canvas';

/**
 * Drifting white fog over cobalt with film grain: a port of the
 * `field-grain-fog` canvas program from the Crystal brand file. The calm area
 * keeps the fog thin where copy sits.
 */
export type GrainFogSettings = {
  /** Calm area centre as a fraction of the surface. */
  readonly calmPoint: readonly [number, number];
  readonly calmRadius: number;
  readonly calmStrength: number;
  readonly depth: number;
  readonly fogAmount: number;
  readonly fogScale: number;
  readonly grain: number;
};

const DEFAULTS = { softness: 65, grainSize: 1.5, speed: 18 } as const;

const SOURCE = `
uniform float fogAmount;
uniform float fogScale;
uniform float softness;
uniform float depth;
uniform float grain;
uniform float grainSize;
uniform float speed;
uniform vec2 calmPoint;
uniform float calmRadius;
uniform float calmStrength;

const vec3 baseColor = vec3(0.0745, 0.2118, 0.7686);
const vec3 deepColor = vec3(0.0392, 0.1216, 0.4784);
const vec3 hazeColor = vec3(0.7882, 0.8314, 0.9686);
const vec3 fogColor = vec3(1.0);
${BRAND_NOISE}
float fbm(vec2 q) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 5; i++) {
    v += a * noise(q);
    q = vec2(1.6 * q.x + 1.2 * q.y, -1.2 * q.x + 1.6 * q.y) + vec2(3.1, 1.7);
    a *= 0.5;
  }
  return v;
}

void main() {
  vec2 p = fragPoint();
  float t = time * speed / fogScale;
  vec2 uv = p / fogScale;
  vec2 warp = vec2(fbm(uv + vec2(t, 0.3 * t)), fbm(uv + vec2(5.2, 1.3) - vec2(0.2 * t, 0.5 * t)));
  float f = fbm(uv + 1.7 * warp + vec2(0.4 * t, -0.2 * t));
  float s = mix(0.03, 0.3, softness / 100.0);
  float d = smoothstep(0.48 - s, 0.62 + s, f);
  float core = smoothstep(0.6 - s * 0.5, 0.78 + s * 0.5, f);
  float dist = distance(p, calmPoint * size);
  float calm = 1.0 - (calmStrength / 100.0) * (1.0 - smoothstep(calmRadius * 0.35, calmRadius, dist));
  float amt = fogAmount / 100.0;
  d *= amt * calm;
  core *= amt * calm;
  float shade = (1.0 - smoothstep(0.25, 0.55, f)) * depth / 100.0;
  vec3 col = baseColor;
  col = mix(col, deepColor, shade * mix(1.0, 0.4, 1.0 - calm));
  col = mix(col, hazeColor, d * 0.75);
  col = mix(col, fogColor, core * 0.85);
  vec2 cell = floor(p * pixelScale / grainSize);
  float n = hash(cell + floor(time * 12.0) * vec2(17.0, 31.0)) - 0.5;
  float n2 = hash(cell * 1.37 + 7.0) - 0.5;
  col += (n * 0.8 + n2 * 0.4) * (grain / 100.0) * 0.32;
  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

export function GrainFog({
  className,
  settings,
  still = false,
}: {
  className?: string;
  settings: GrainFogSettings;
  /** One frame of the fog, not drifting (ShaderProgram.still). */
  still?: boolean;
}): JSX.Element {
  const connect = useCallback(
    (canvas: HTMLCanvasElement | null) => {
      if (!canvas) return;
      return connectShaderCanvas(canvas, {
        source: SOURCE,
        still,
        update: ({ gl, uniform }) => {
          gl.uniform1f(uniform('fogAmount'), settings.fogAmount);
          gl.uniform1f(uniform('fogScale'), settings.fogScale);
          gl.uniform1f(uniform('softness'), DEFAULTS.softness);
          gl.uniform1f(uniform('depth'), settings.depth);
          gl.uniform1f(uniform('grain'), settings.grain);
          gl.uniform1f(uniform('grainSize'), DEFAULTS.grainSize);
          gl.uniform1f(uniform('speed'), DEFAULTS.speed);
          gl.uniform2f(uniform('calmPoint'), ...settings.calmPoint);
          gl.uniform1f(uniform('calmRadius'), settings.calmRadius);
          gl.uniform1f(uniform('calmStrength'), settings.calmStrength);
        },
      });
    },
    [settings, still],
  );

  return <canvas aria-hidden='true' className={className} ref={connect} />;
}
