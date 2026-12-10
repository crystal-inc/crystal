/**
 * The welcome canvas's background: Crystal's cobalt fog with film grain. It drifts on its own and
 * smudges under the pointer like wet paint, settling back after it passes.
 */

export const COBALT_FIELD_ID = 'cobalt-field';

/** Largest smudge the state buffer holds, in element units: 8 bits per axis. */
const MAX_SMUDGE = 220;

function color(hex: string): number[] {
  const value = Number.parseInt(hex.slice(1), 16);
  const channel = (shift: number) =>
    Math.round((((value >> shift) & 255) / 255) * 1000) / 1000;
  return [channel(16), channel(8), channel(0), 1];
}

const INPUTS = [
  {
    name: 'deep',
    label: 'Shadow',
    type: 'color',
    default: color('#101B6B'),
    group: 'Colours',
  },
  {
    name: 'cobalt',
    label: 'Cobalt',
    type: 'color',
    default: color('#2A3BD6'),
    group: 'Colours',
  },
  {
    name: 'mist',
    label: 'Light',
    type: 'color',
    default: color('#B3BCF4'),
    group: 'Colours',
  },
  {
    name: 'scale',
    label: 'Cloud size',
    type: 'number',
    min: 200,
    max: 2000,
    step: 10,
    unit: 'px',
    default: 820,
  },
  {
    name: 'speed',
    label: 'Drift speed',
    type: 'number',
    min: 0,
    max: 200,
    step: 1,
    unit: '%',
    default: 35,
  },
  {
    name: 'warp',
    label: 'Swirl',
    type: 'number',
    min: 0,
    max: 200,
    step: 1,
    unit: '%',
    default: 90,
  },
  {
    name: 'light',
    label: 'Light wash',
    type: 'number',
    min: 0,
    max: 100,
    step: 1,
    unit: '%',
    default: 55,
  },
  {
    name: 'lightAngle',
    label: 'Light direction',
    type: 'number',
    min: 0,
    max: 360,
    step: 1,
    unit: 'deg',
    default: 20,
  },
  {
    name: 'grain',
    label: 'Grain',
    type: 'number',
    min: 0,
    max: 40,
    step: 0.5,
    unit: '%',
    default: 11,
  },
  {
    name: 'brush',
    label: 'Smudge size',
    type: 'number',
    min: 40,
    max: 600,
    step: 10,
    unit: 'px',
    default: 170,
    group: 'Pointer',
  },
  {
    name: 'smudge',
    label: 'Smudge strength',
    type: 'number',
    min: 0,
    max: 300,
    step: 5,
    unit: '%',
    default: 55,
    group: 'Pointer',
  },
  {
    name: 'settle',
    label: 'Settle speed',
    type: 'number',
    min: 1,
    max: 100,
    step: 1,
    unit: '%',
    default: 24,
    group: 'Pointer',
    description: 'How fast smudged fog drifts back into place.',
  },
];

const KNOBS = `uniform half4 deep;
uniform half4 cobalt;
uniform half4 mist;
uniform float scale;
uniform float speed;
uniform float warp;
uniform float light;
uniform float lightAngle;
uniform float grain;
uniform float brush;
uniform float smudge;
uniform float settle;
`;

const FILL = `${KNOBS}
float hash(float2 q) { return fract(sin(dot(q, float2(127.1, 311.7))) * 43758.5453); }

float noise(float2 q) {
  float2 i = floor(q);
  float2 f = fract(q);
  float2 u = f * f * (3.0 - 2.0 * f);
  float a = mix(hash(i), hash(i + float2(1.0, 0.0)), u.x);
  float b = mix(hash(i + float2(0.0, 1.0)), hash(i + float2(1.0, 1.0)), u.x);
  return mix(a, b, u.y);
}

float fbm(float2 q) {
  float v = 0.0;
  float amp = 0.5;
  for (int k = 0; k < 5; k++) {
    v += amp * noise(q);
    q = q * 2.03 + float2(17.0, 9.0);
    amp *= 0.5;
  }
  return v;
}

half4 main(float2 p) {
  // The smudge left here, read smoothly: fog at p is drawn from where it was dragged from.
  float2 b = p * bufSize / size - 0.5;
  float2 f = fract(b);
  float2 c = floor(b) + 0.5;
  float2 stored = mix(
    mix(float2(state.eval(c).rg), float2(state.eval(c + float2(1.0, 0.0)).rg), f.x),
    mix(float2(state.eval(c + float2(0.0, 1.0)).rg), float2(state.eval(c + float2(1.0, 1.0)).rg), f.x),
    f.y);
  float2 at = p - (stored - 0.5) * 2.0 * ${MAX_SMUDGE}.0;

  float t = time * speed / 100.0 * 0.12;
  float2 q = at / scale;
  float2 w = float2(fbm(q + float2(0.0, t)), fbm(q + float2(5.2, 1.3) - t * 0.8));
  float n = fbm(q + w * warp / 100.0 * 1.6 + float2(t * 0.4, 0.0));

  float a = radians(lightAngle);
  float sweep = clamp(dot(at / size - 0.5, float2(cos(a), -sin(a))) + 0.5, 0.0, 1.0);
  float3 col = mix(float3(deep.rgb), float3(cobalt.rgb), smoothstep(0.18, 0.62, n));
  col = mix(col, float3(mist.rgb), smoothstep(0.45, 1.0, n * 0.55 + sweep * 0.75) * light / 100.0);

  // Film grain fixed to screen pixels; a sin-free hash, so no pattern at any zoom.
  float3 h = fract(float3(floor(p * pixelScale).xyx) * 0.1031);
  h += dot(h, h.yzx + 33.33);
  col += (fract((h.x + h.y) * h.z) - 0.5) * grain / 100.0;

  return half4(half3(clamp(col, 0.0, 1.0)), 1.0);
}`;

const PASS = `${KNOBS}
float segmentDistance(float2 q, float2 a, float2 b) {
  float2 ab = b - a;
  float h = clamp(dot(q - a, ab) / max(dot(ab, ab), 0.0001), 0.0, 1.0);
  return distance(q, a + ab * h);
}

half4 main(float2 p) {
  if (firstFrame > 0.5) { return half4(0.5, 0.5, 0.0, 1.0); }
  float2 e = p * size / bufSize;
  float2 moved = (float2(prev.eval(p).rg) - 0.5) * 2.0 * ${MAX_SMUDGE}.0;

  // Settle back by a share each frame, never less than one stored step, so it comes to rest.
  float len = length(moved);
  float fade = max(len * settle / 100.0 * 0.12, ${((MAX_SMUDGE * 2) / 255).toFixed(3)} * 0.6);
  moved = len > 0.0 ? moved * max(len - fade, 0.0) / len : moved;

  // The pointer drags the fog along its path this frame.
  float d = segmentDistance(e, prevPointer, pointer);
  float reach = brush * 0.5;
  moved += (pointer - prevPointer) * smudge / 100.0 * pointerInside * exp(-(d * d) / (reach * reach));
  moved = clamp(moved, -${MAX_SMUDGE}.0, ${MAX_SMUDGE}.0);

  // Reads the clock so the buffer keeps settling once the pointer stops.
  float2 encoded = moved / (2.0 * ${MAX_SMUDGE}.0) + 0.5 + time * 0.0;
  return half4(half2(encoded), 0.0, 1.0);
}`;

export const COBALT_FIELD_PROGRAM = `<Program id="${COBALT_FIELD_ID}" name="Cobalt field" role="fill" inputs={${JSON.stringify(INPUTS)}}>
    <Source>${FILL}</Source>
    <Pass resolutionScale={0.5}>${PASS}</Pass>
  </Program>`;

/** A fill item drawing the field, with some knobs tuned for this use. */
export function cobaltFieldFill(inputs: Record<string, number> = {}): string {
  return JSON.stringify([
    {
      paint: { type: 'program', programId: COBALT_FIELD_ID, inputs },
      opacity: 1,
      visible: true,
    },
  ]);
}
