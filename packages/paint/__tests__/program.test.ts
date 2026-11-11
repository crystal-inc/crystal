import { describe, it, expect } from 'vitest';
import {
  resolveProgramInputs,
  validateProgramDefinition,
  isProgramPaint,
  isProgramEffect,
} from '../src/program';
import type { ProgramDefinition, ProgramInputSpec } from '../src/types/program';

const num = (name: string): ProgramInputSpec => ({
  name,
  label: name,
  type: 'number',
  min: 0,
  max: 1,
  default: 0.5,
});

const lineField = (): ProgramDefinition => ({
  id: 'line-field',
  name: 'Line field',
  role: 'fill',
  source: 'half4 main(float2 p) { return half4(1); }',
  inputs: [
    ...['density', 'speed', 'amplitude', 'thickness', 'softness', 'angle'].map(num),
    { name: 'tint', label: 'Tint', type: 'color', default: [0.1, 0.2, 0.3, 1] },
    { name: 'bg', label: 'Background', type: 'color', default: [0, 0, 0, 1] },
    { name: 'fade', label: 'Fade', type: 'number', min: 0, max: 10, default: 2 },
  ],
});

describe('validateProgramDefinition', () => {
  it('accepts the reference line field', () => {
    const r = validateProgramDefinition(lineField());
    expect(r.ok).toBe(true);
  });

  it('rejects duplicate input names', () => {
    const d = { ...lineField(), inputs: [num('a'), num('a')] };
    const r = validateProgramDefinition(d);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.join()).toMatch(/inputs\[1\]\.name/);
  });

  it('rejects a number input without min/max', () => {
    const d = { ...lineField(), inputs: [{ name: 'a', label: 'A', type: 'number', default: 1 }] };
    const r = validateProgramDefinition(d);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.join()).toMatch(/min/);
  });

  it('rejects source over 16 KiB', () => {
    const r = validateProgramDefinition({ ...lineField(), source: 'é'.repeat(8193) });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.join()).toMatch(/source/);
    expect(validateProgramDefinition({ ...lineField(), source: 'é'.repeat(8192) }).ok).toBe(true);
  });

  it('rejects pass on an effect', () => {
    const d = {
      ...lineField(),
      role: 'effect',
      pass: { source: 'x', resolutionScale: 0.5 },
    };
    const r = validateProgramDefinition(d);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.join()).toMatch(/pass/);
  });

  it('rejects a source or pass that would close its .crystal section', () => {
    for (const tag of ['</Source>', '</Pass>']) {
      const r = validateProgramDefinition({ ...lineField(), source: `half4 main(float2 p) { ${tag} }` });
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.errors.join()).toMatch(/source/);
      const pass = validateProgramDefinition({ ...lineField(), pass: { source: `x ${tag}`, resolutionScale: 1 } });
      expect(pass.ok).toBe(false);
      if (!pass.ok) expect(pass.errors.join()).toMatch(/pass\.source/);
    }
    expect(validateProgramDefinition({ ...lineField(), source: 'half4 main(float2 p) { return p.x < 1 ? half4(1) : half4(0); }' }).ok).toBe(true);
  });

  it('rejects more than 16 inputs', () => {
    const inputs = Array.from({ length: 17 }, (_, i) => num(`n${i}`));
    const r = validateProgramDefinition({ ...lineField(), inputs });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.join()).toMatch(/inputs/);
  });
});

describe('resolveProgramInputs', () => {
  const def: ProgramDefinition = {
    id: 'p',
    name: 'P',
    role: 'fill',
    source: 'x',
    inputs: [
      { name: 'speed', label: 'Speed', type: 'number', min: 0, max: 2, default: 1 },
      { name: 'tint', label: 'Tint', type: 'color', default: [1, 0.5, 0.25, 1] },
      { name: 'on', label: 'On', type: 'toggle', default: false },
      { name: 'at', label: 'At', type: 'point', default: [0.5, 0.5] },
    ],
  };

  it('flattens in spec order', () => {
    expect(resolveProgramInputs(def, { speed: 5, on: true })).toEqual([2, 1, 0.5, 0.25, 1, 1, 0.5, 0.5]);
  });

  it('ignores unknown names and wrong shapes', () => {
    expect(resolveProgramInputs(def, { tint: 3, nope: 1, at: [1] })).toEqual([
      1, 1, 0.5, 0.25, 1, 0, 0.5, 0.5,
    ]);
  });
});

describe('guards', () => {
  it('narrow by type', () => {
    expect(isProgramPaint({ type: 'program', programId: 'a', inputs: {} })).toBe(true);
    expect(isProgramPaint({ type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } })).toBe(false);
    expect(isProgramEffect({ type: 'blur', visible: true, radius: 1 })).toBe(false);
  });
});
