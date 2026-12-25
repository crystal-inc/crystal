/** Shared pieces of the welcome canvas's fill programs: knob colours, noise, definitions, uses. */

/** A `#RRGGBB` colour as a colour knob's straight 0–1 RGBA default. */
export function knobColor(hex: string, alpha = 1): number[] {
  const value = Number.parseInt(hex.slice(1), 16);
  const channel = (shift: number) =>
    Math.round((((value >> shift) & 255) / 255) * 1000) / 1000;
  return [channel(16), channel(8), channel(0), alpha];
}

/** The landing's sin-free hash and value noise, in SkSL. */
export const NOISE = `float hash(float2 q) {
  float3 p3 = fract(float3(q.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float noise(float2 q) {
  float2 i = floor(q);
  float2 f = fract(q);
  float2 u = f * f * (3.0 - 2.0 * f);
  float a = mix(hash(i), hash(i + float2(1.0, 0.0)), u.x);
  float b = mix(hash(i + float2(0.0, 1.0)), hash(i + float2(1.0, 1.0)), u.x);
  return mix(a, b, u.y);
}`;

export interface ProgramSpec {
  id: string;
  name: string;
  inputs: readonly Record<string, unknown>[];
  source: string;
}

/** A stateless fill program's `<Program>` definition. */
export function fillProgram({ id, name, inputs, source }: ProgramSpec) {
  return `<Program id="${id}" name="${name}" role="fill" inputs={${JSON.stringify(inputs)}}>
    <Source>${source}</Source>
  </Program>`;
}

/** A fill list drawing one program, with some knobs tuned for this use. */
export function programFill(
  programId: string,
  inputs: Record<string, number | number[]> = {},
): string {
  return JSON.stringify([
    {
      paint: { type: 'program', programId, inputs },
      opacity: 1,
      visible: true,
    },
  ]);
}
