import { NOISE, fillProgram, knobColor, programFill } from './programKit';

/** The step frames' paper texture: faint outlines of keyboard keys, some wide, some tall. */

export const KEY_TEXTURE_ID = 'key-texture';

const number = (
  name: string,
  label: string,
  [min, max, step]: [number, number, number],
  value: number,
  unit?: string,
) => ({
  name,
  label,
  type: 'number',
  min,
  max,
  step,
  ...(unit ? { unit } : {}),
  default: value,
});

export const KEY_TEXTURE_PROGRAM = fillProgram({
  id: KEY_TEXTURE_ID,
  name: 'Key texture',
  inputs: [
    {
      name: 'lineColor',
      label: 'Outline',
      type: 'color',
      default: knobColor('#0A0A0D', 0.035),
    },
    number('cell', 'Key size', [24, 120, 1], 48, 'px'),
    number('inset', 'Key gap', [0, 16, 0.5], 3, 'px'),
    number('corner', 'Corner radius', [0, 24, 1], 10, 'px'),
    number('lineWidth', 'Line width', [0.5, 4, 0.25], 1, 'px'),
    number('wide', 'Wide keys', [0, 60, 1], 16, '%'),
    number('tall', 'Tall keys', [0, 40, 1], 10, '%'),
    number('pattern', 'Arrangement', [0, 100, 1], 11),
    number('fade', 'Edge fade', [0, 100, 1], 100, '%'),
  ],
  source: `uniform half4 lineColor;
uniform float cell;
uniform float inset;
uniform float corner;
uniform float lineWidth;
uniform float wide;
uniform float tall;
uniform float pattern;
uniform float fade;

${NOISE}

float rnd(float2 c, float salt) {
  return hash(c + float2(pattern * 7.13 + salt * 19.7, pattern * 3.71 + salt * 41.3));
}

// A wide key pairs two columns; each row starts its pairs on an even or an odd column.
float wideStart(float c, float r) {
  float shift = step(0.5, rnd(float2(0.0, r), 1.0));
  float start = floor((c + shift) * 0.5) * 2.0 - shift;
  return rnd(float2(start, r), 2.0) < wide / 100.0 ? start : -1.0e5;
}

// A tall key pairs two rows, where neither of its cells already belongs to a wide key.
float tallStart(float c, float r) {
  float shift = step(0.5, rnd(float2(c, 0.0), 3.0));
  float start = floor((r + shift) * 0.5) * 2.0 - shift;
  bool open = wideStart(c, start) < -1.0e4 && wideStart(c, start + 1.0) < -1.0e4;
  return open && rnd(float2(c, start), 4.0) < tall / 100.0 ? start : -1.0e5;
}

half4 main(float2 p) {
  float2 c = floor(p / cell);
  float2 lo = c;
  float2 span = float2(1.0);
  float ws = wideStart(c.x, c.y);
  float ts = tallStart(c.x, c.y);
  if (ws > -1.0e4) {
    lo.x = ws;
    span.x = 2.0;
  } else if (ts > -1.0e4) {
    lo.y = ts;
    span.y = 2.0;
  }
  float2 a = lo * cell + inset;
  float2 b = (lo + span) * cell - inset;

  float2 centre = (a + b) * 0.5;
  float2 q = abs(p - centre) - (b - a) * 0.5 + corner;
  float d = length(max(q, float2(0.0))) + min(max(q.x, q.y), 0.0) - corner;
  float aa = 0.75 / pixelScale;
  float ink = 1.0 - smoothstep(lineWidth * 0.5 - aa, lineWidth * 0.5 + aa, abs(d));

  float2 off = centre / size - 0.5;
  float edge = clamp(1.5 - length(float2(off.x, off.y * 0.9)) * 1.5, 0.0, 1.0);
  float alpha = float(lineColor.a) * ink * mix(1.0, max(0.35, edge), fade / 100.0);
  return half4(half3(lineColor.rgb) * half(alpha), half(alpha));
}`,
});

/** A white sheet (its paint bound to `paper`) with the key outlines drawn over it. */
export function keyPaperFill(paper: string): string {
  const [texture] = JSON.parse(programFill(KEY_TEXTURE_ID)) as unknown[];
  const sheet = {
    referenceId: 'paper',
    paint: { type: 'solid', color: { r: 1, g: 1, b: 1, a: 1 } },
    opacity: 1,
    visible: true,
  };
  return `fill={${JSON.stringify([sheet, texture])}} bind={{"fill:paper:paint":{"source":"${paper}"}}}`;
}
