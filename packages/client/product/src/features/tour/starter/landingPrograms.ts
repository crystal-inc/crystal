import { NOISE, fillProgram, knobColor } from './programKit';

/** The landing's three GPU programs (light field, halftone flow, pointer lens), ported to SkSL. */

export const LIGHT_FIELD_ID = 'light-field';
export const HALFTONE_FLOW_ID = 'halftone-flow';
export const POINTER_LENS_ID = 'pointer-lens';

const percent = (name: string, label: string, max: number, value: number) => ({
  name,
  label,
  type: 'number',
  min: 0,
  max,
  step: 1,
  unit: '%',
  default: value,
});

const pixels = (
  name: string,
  label: string,
  [min, max, step]: [number, number, number],
  value: number,
) => ({
  name,
  label,
  type: 'number',
  min,
  max,
  step,
  unit: 'px',
  default: value,
});

const colour = (name: string, label: string, value: number[]) => ({
  name,
  label,
  type: 'color',
  default: value,
  group: 'Colours',
});

/** Bands of light drifting over cobalt, catching colour at their crests, with film grain. */
const LIGHT_FIELD = fillProgram({
  id: LIGHT_FIELD_ID,
  name: 'Light field',
  inputs: [
    colour('deep', 'Shadow', knobColor('#0A1F7A')),
    colour('field', 'Field', knobColor('#1336C4')),
    percent('speed', 'Drift speed', 300, 100),
    percent('bandSize', 'Band size', 300, 100),
    percent('shimmer', 'Crest colour', 100, 55),
    percent('glow', 'Crest light', 100, 80),
    percent('grain', 'Grain', 100, 40),
  ],
  source: `uniform half4 deep;
uniform half4 field;
uniform float speed;
uniform float bandSize;
uniform float shimmer;
uniform float glow;
uniform float grain;

${NOISE}

half4 main(float2 p) {
  float2 uv = p / size.y;
  float t = time * 0.16 * speed / 100.0;

  // A warped plane of sine bands: each band bends where the noise pushes it.
  float2 q = uv * 2.1 * 100.0 / max(bandSize, 1.0);
  q += 0.45 * float2(noise(q * 1.3 + float2(t, 0.0)), noise(q * 1.3 + float2(0.0, -t))) - 0.22;
  float wave = sin(q.x * 2.6 + q.y * 1.9 + t * 3.0) * 0.5 + 0.5;
  float crest = pow(wave, 7.0);
  float core = pow(wave, 28.0);

  float3 col = mix(float3(deep.rgb), float3(field.rgb), smoothstep(0.0, 1.0, uv.y * 0.9 + 0.1));
  float3 tint = 0.55 + 0.45 * cos(6.2832 * (float3(0.0, 0.18, 0.36) + q.y * 0.35 + t * 0.5));
  col = mix(col, tint, crest * shimmer / 100.0);
  col = mix(col, float3(1.0), core * glow / 100.0);

  float2 cell = floor(p * pixelScale / 1.5);
  col += (hash(cell + floor(time * 12.0) * float2(17.0, 31.0)) - 0.5) * grain / 100.0 * 0.32;
  return half4(half3(clamp(col, 0.0, 1.0)), 1.0);
}`,
});

/** A halftone field in cobalt ink on paper: each dot follows a slow wave and drifting noise. */
const HALFTONE_FLOW = fillProgram({
  id: HALFTONE_FLOW_ID,
  name: 'Halftone flow',
  inputs: [
    colour('paper', 'Paper', knobColor('#F4F5F7')),
    colour('ink', 'Ink', knobColor('#1336C4')),
    pixels('cell', 'Dot spacing', [4, 40, 0.5], 11),
    percent('speed', 'Flow speed', 300, 100),
    pixels('driftSize', 'Drift size', [40, 600, 10], 170),
    percent('waveShare', 'Wave share', 100, 55),
  ],
  source: `uniform half4 paper;
uniform half4 ink;
uniform float cell;
uniform float speed;
uniform float driftSize;
uniform float waveShare;

${NOISE}

half4 main(float2 p) {
  float2 centre = (floor(p / cell) + 0.5) * cell;
  float t = time * speed / 100.0;

  float drift = noise(centre / driftSize + float2(t * 0.11, t * 0.05));
  float wave = 0.5 + 0.5 * sin(centre.x / 85.0 + centre.y / 130.0 - t * 1.1);
  float tone = smoothstep(0.18, 0.92, mix(drift, wave, waveShare / 100.0));

  float radius = cell * 0.52 * tone;
  float aa = 0.75 / pixelScale;
  float dotMark = 1.0 - smoothstep(radius - aa, radius + aa, length(p - centre));
  half4 c = mix(paper, ink, half(dotMark));
  return half4(c.rgb * c.a, c.a);
}`,
});

/**
 * The canvas's dot grid under a lens: dots swell and turn cobalt where it passes. It follows the
 * pointer; without one it rests at its point and wanders around it.
 */
const POINTER_LENS = fillProgram({
  id: POINTER_LENS_ID,
  name: 'Pointer lens',
  inputs: [
    colour('surface', 'Surface', knobColor('#FAFAFA')),
    colour('dotColor', 'Dots', knobColor('#C7C9D1')),
    colour('lensColor', 'Lens dots', knobColor('#1336C4')),
    pixels('cell', 'Dot spacing', [6, 60, 1], 18),
    pixels('dotSize', 'Dot size', [0.5, 6, 0.1], 1.3),
    pixels('swell', 'Dot swell', [0, 12, 0.1], 2.2),
    pixels('reach', 'Lens size', [20, 400, 5], 120),
    percent('zoom', 'Magnification', 90, 55),
    {
      name: 'rest',
      label: 'Resting point',
      type: 'point',
      default: [0.5, 0.5],
      group: 'Without a pointer',
    },
    { ...percent('wander', 'Wander', 100, 100), group: 'Without a pointer' },
    {
      ...percent('wanderSpeed', 'Wander speed', 300, 100),
      group: 'Without a pointer',
    },
  ],
  source: `uniform half4 surface;
uniform half4 dotColor;
uniform half4 lensColor;
uniform float cell;
uniform float dotSize;
uniform float swell;
uniform float reach;
uniform float zoom;
uniform float2 rest;
uniform float wander;
uniform float wanderSpeed;

half4 main(float2 p) {
  float t = time * wanderSpeed / 100.0;
  float2 path = float2(0.3 * sin(t * 0.5), 0.25 * sin(t * 0.7)) * wander / 100.0;
  float2 focus = pointerInside > 0.5 ? pointer : (rest + path) * size;
  float2 d = p - focus;
  float lens = exp(-dot(d, d) / (reach * reach));

  // Magnify: sample the grid nearer the focus, then measure in screen units.
  float scale = 1.0 - zoom / 100.0 * lens;
  float2 s = focus + d * scale;
  float2 centre = (floor(s / cell) + 0.5) * cell;
  float dist = length(s - centre) / scale;

  float radius = dotSize + swell * lens;
  float aa = 0.75 / pixelScale;
  float dotMark = 1.0 - smoothstep(radius - aa, radius + aa, dist);
  half4 dotTone = mix(dotColor, lensColor, half(smoothstep(0.15, 0.8, lens)));
  half4 c = mix(surface, dotTone, half(dotMark));
  return half4(c.rgb * c.a, c.a);
}`,
});

export const LANDING_PROGRAMS = [LIGHT_FIELD, HALFTONE_FLOW, POINTER_LENS];
