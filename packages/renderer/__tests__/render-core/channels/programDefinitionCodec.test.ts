import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { ProgramDefinition } from '@repo/paint';
import { encodeProgramDefinition } from '../../../src/render-core/channels/programDefinitionCodec';

const FIXTURE = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../../../render-core/tests/fixtures/program-definition.bin',
);

/** The definition `program-definition.bin` encodes (the Rust codec's `fixture_definition`). */
const fixtureDefinition: ProgramDefinition = {
  id: 'fixture',
  name: 'Fixture',
  role: 'fill',
  source:
    'half4 main(float2 p) { return half4(tint.rgb * state.eval(p).r * speed, 1); }',
  inputs: [
    {
      name: 'speed',
      label: 'Speed',
      type: 'number',
      min: 0,
      max: 4,
      default: 1,
    },
    { name: 'tint', label: 'Tint', type: 'color', default: [1, 0, 0, 1] },
  ],
  pass: {
    source:
      'half4 main(float2 p) { return firstFrame > 0.5 ? half4(0) : prev.eval(p) + half4(0.01); }',
    resolutionScale: 0.5,
  },
};

describe('programDefinitionCodec', () => {
  it('programDefinitionCodec matches the Rust fixture byte for byte', () => {
    const expected = new Uint8Array(readFileSync(FIXTURE));
    expect(
      Array.from(encodeProgramDefinition(fixtureDefinition, 7, [0b01])),
    ).toEqual(Array.from(expected));
  });

  it('encodes an effect without a pass: role 1, no flag, its bleed, no knobs', () => {
    const source = 'half4 main(float2 p) { return content.eval(p); }';
    const bytes = encodeProgramDefinition(
      { id: 'e', name: 'E', role: 'effect', source, inputs: [], bleed: 12.5 },
      3,
    );
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    expect(view.getUint32(0, true)).toBe(3);
    expect(view.getUint8(4)).toBe(1);
    expect(view.getUint8(5)).toBe(0);
    expect(view.getUint16(6, true)).toBe(0);
    expect(view.getFloat32(8, true)).toBe(12.5);
    expect(view.getUint32(12, true)).toBe(source.length);
    expect(view.getUint16(16 + source.length, true)).toBe(0);
    expect(bytes.byteLength).toBe(18 + source.length);
  });

  it('counts UTF-8 source bytes before the exact float widths of all five input kinds', () => {
    const def: ProgramDefinition = {
      id: 'k',
      name: 'K',
      role: 'effect',
      source: '// é\n',
      inputs: [
        { name: 'a', label: 'A', type: 'number', min: 0, max: 1, default: 0 },
        {
          name: 'b',
          label: 'B',
          type: 'choice',
          options: [{ label: 'x', value: 0 }],
          default: 0,
        },
        { name: 'c', label: 'C', type: 'toggle', default: false },
        { name: 'd', label: 'D', type: 'point', default: [0.5, 0.5] },
        { name: 'e', label: 'E', type: 'color', default: [0, 0, 0, 1] },
      ],
    };
    const bytes = encodeProgramDefinition(def, 1);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const sourceLength = 6;
    expect(view.getUint32(12, true)).toBe(sourceLength);
    expect(
      new TextDecoder().decode(bytes.subarray(16, 16 + sourceLength)),
    ).toBe(def.source);
    expect(view.getUint16(16 + sourceLength, true)).toBe(5);
    const counts: number[] = [];
    let at = 18 + sourceLength;
    for (let i = 0; i < 5; i++) {
      at += 2 + 1; // nameLen + one-letter name
      counts.push(bytes[at]!);
      at += 1;
    }
    expect(counts).toEqual([1, 1, 1, 2, 4]);
    expect(at).toBe(bytes.byteLength);
  });
});
