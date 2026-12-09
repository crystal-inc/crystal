import { describe, it, expect } from 'vitest';
import {
  resolveProgramInputs,
  readProgramInput,
  writeProgramInput,
  withProgramInput,
  ProgramInputError,
  validateProgramDefinition,
  validateProgramUsage,
  isProgramPaint,
  isProgramEffect,
  boundProgramCompileMessage,
  MAX_PROGRAM_COMPILE_MESSAGE_CHARS,
} from '../src/program';
import {
  PROGRAM_LIMITS,
  type ProgramDefinition,
  type ProgramInputSpec,
} from '../src/types/program';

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
    ...['density', 'speed', 'amplitude', 'thickness', 'softness', 'angle'].map(
      num,
    ),
    { name: 'tint', label: 'Tint', type: 'color', default: [0.1, 0.2, 0.3, 1] },
    { name: 'bg', label: 'Background', type: 'color', default: [0, 0, 0, 1] },
    {
      name: 'fade',
      label: 'Fade',
      type: 'number',
      min: 0,
      max: 10,
      default: 2,
    },
  ],
});

describe('validateProgramDefinition', () => {
  it('rejects duplicate input names', () => {
    const d = { ...lineField(), inputs: [num('a'), num('a')] };
    const r = validateProgramDefinition(d);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.join()).toMatch(/inputs\[1\]\.name/);
  });

  it('rejects a number input without min/max', () => {
    const d = {
      ...lineField(),
      inputs: [{ name: 'a', label: 'A', type: 'number', default: 1 }],
    };
    const r = validateProgramDefinition(d);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.join()).toMatch(/min/);
  });

  it('rejects source over 16 KiB', () => {
    const r = validateProgramDefinition({
      ...lineField(),
      source: 'é'.repeat(8193),
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.join()).toMatch(/source/);
    expect(
      validateProgramDefinition({ ...lineField(), source: 'é'.repeat(8192) })
        .ok,
    ).toBe(true);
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
      const r = validateProgramDefinition({
        ...lineField(),
        source: `half4 main(float2 p) { ${tag} }`,
      });
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.errors.join()).toMatch(/source/);
      const pass = validateProgramDefinition({
        ...lineField(),
        pass: { source: `x ${tag}`, resolutionScale: 1 },
      });
      expect(pass.ok).toBe(false);
      if (!pass.ok) expect(pass.errors.join()).toMatch(/pass\.source/);
    }
    expect(
      validateProgramDefinition({
        ...lineField(),
        source:
          'half4 main(float2 p) { return p.x < 1 ? half4(1) : half4(0); }',
      }).ok,
    ).toBe(true);
  });

  it('bounds the id like a document entity id', () => {
    expect(
      validateProgramDefinition({
        ...lineField(),
        id: 'x'.repeat(PROGRAM_LIMITS.idLength),
      }).ok,
    ).toBe(true);
    const long = validateProgramDefinition({
      ...lineField(),
      id: 'x'.repeat(PROGRAM_LIMITS.idLength + 1),
    });
    expect(long.ok).toBe(false);
    if (!long.ok) expect(long.errors.join()).toMatch(/^id /);
    expect(validateProgramDefinition({ ...lineField(), id: '' }).ok).toBe(
      false,
    );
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
      {
        name: 'speed',
        label: 'Speed',
        type: 'number',
        min: 0,
        max: 2,
        default: 1,
      },
      {
        name: 'tint',
        label: 'Tint',
        type: 'color',
        default: [1, 0.5, 0.25, 1],
      },
      { name: 'on', label: 'On', type: 'toggle', default: false },
      { name: 'at', label: 'At', type: 'point', default: [0.5, 0.5] },
    ],
  };

  it('flattens in spec order', () => {
    expect(resolveProgramInputs(def, { speed: 5, on: true })).toEqual([
      2, 1, 0.5, 0.25, 1, 1, 0.5, 0.5,
    ]);
  });

  it('ignores unknown names and wrong shapes', () => {
    expect(resolveProgramInputs(def, { tint: 3, nope: 1, at: [1] })).toEqual([
      1, 1, 0.5, 0.25, 1, 0, 0.5, 0.5,
    ]);
  });
});

describe('guards', () => {
  it('narrow by type', () => {
    expect(
      isProgramPaint({ type: 'program', programId: 'a', inputs: {} }),
    ).toBe(true);
    expect(
      isProgramPaint({ type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }),
    ).toBe(false);
    expect(isProgramEffect({ type: 'blur', visible: true, radius: 1 })).toBe(
      false,
    );
  });
});

describe('validateProgramUsage', () => {
  const paint = {
    type: 'program',
    programId: 'p',
    inputs: { speed: 1, on: true, at: [0.5, 0.5] },
  };
  const effect = {
    type: 'program',
    programId: 'p',
    inputs: {},
    visible: true,
    referenceId: 'e-1',
  };

  it('accepts a well-formed paint and effect usage', () => {
    expect(validateProgramUsage(paint, 'paint').ok).toBe(true);
    expect(validateProgramUsage(effect, 'effect').ok).toBe(true);
    expect(
      validateProgramUsage({ ...effect, referenceId: undefined }, 'effect').ok,
    ).toBe(true);
  });

  it('refuses an input name a definition could never declare', () => {
    const r = validateProgramUsage(
      { ...paint, inputs: { 'my speed': 1 } },
      'paint',
    );
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.join()).toMatch(/my speed/);
  });

  it('refuses unknown keys, bad ids, bad values and too many inputs', () => {
    expect(validateProgramUsage({ ...paint, extra: 1 }, 'paint').ok).toBe(
      false,
    );
    expect(validateProgramUsage({ ...paint, visible: true }, 'paint').ok).toBe(
      false,
    );
    expect(validateProgramUsage({ ...paint, programId: '' }, 'paint').ok).toBe(
      false,
    );
    expect(
      validateProgramUsage(
        { ...paint, programId: 'x'.repeat(PROGRAM_LIMITS.idLength + 1) },
        'paint',
      ).ok,
    ).toBe(false);
    expect(
      validateProgramUsage({ ...paint, inputs: { a: [1] } }, 'paint').ok,
    ).toBe(false);
    expect(
      validateProgramUsage(
        { ...paint, inputs: { a: [1, 2, 3, 4, 5] } },
        'paint',
      ).ok,
    ).toBe(false);
    expect(
      validateProgramUsage({ ...paint, inputs: { a: Number.NaN } }, 'paint').ok,
    ).toBe(false);
    expect(
      validateProgramUsage({ ...paint, inputs: { a: 'x' } }, 'paint').ok,
    ).toBe(false);
    const many = Object.fromEntries(
      Array.from({ length: PROGRAM_LIMITS.inputs + 1 }, (_, i) => [`n${i}`, 1]),
    );
    expect(validateProgramUsage({ ...paint, inputs: many }, 'paint').ok).toBe(
      false,
    );
    expect(
      validateProgramUsage({ ...effect, visible: 'yes' }, 'effect').ok,
    ).toBe(false);
    expect(
      validateProgramUsage({ ...effect, referenceId: 3 }, 'effect').ok,
    ).toBe(false);
  });
});

describe('boundProgramCompileMessage', () => {
  it('names a generic reason for an empty message', () => {
    expect(boundProgramCompileMessage('   ')).toBe(
      'render-core refused the definition',
    );
  });

  it('cuts a long message to the bound, marking the cut', () => {
    const bounded = boundProgramCompileMessage(
      'x'.repeat(MAX_PROGRAM_COMPILE_MESSAGE_CHARS + 10),
    );
    expect(bounded).toHaveLength(MAX_PROGRAM_COMPILE_MESSAGE_CHARS);
    expect(bounded.endsWith('…')).toBe(true);
    expect(MAX_PROGRAM_COMPILE_MESSAGE_CHARS).toBe(2000);
  });
});

describe('program input values', () => {
  const number: ProgramInputSpec = {
    name: 'speed',
    label: 'Speed',
    type: 'number',
    min: 0,
    max: 2,
    default: 1,
  };
  const choice: ProgramInputSpec = {
    name: 'mode',
    label: 'Mode',
    type: 'choice',
    options: [
      { label: 'A', value: 1 },
      { label: 'B', value: 2 },
    ],
    default: 2,
  };
  const point: ProgramInputSpec = {
    name: 'at',
    label: 'At',
    type: 'point',
    default: [0.5, 0.5],
  };
  const color: ProgramInputSpec = {
    name: 'tint',
    label: 'Tint',
    type: 'color',
    default: [1, 0, 0, 1],
  };

  it('choice outside options returns the default', () => {
    expect(readProgramInput(choice, 7)).toBe(2);
    expect(readProgramInput(choice, 1)).toBe(1);
  });

  it('point is clamped to 0..1 per axis', () => {
    expect(readProgramInput(point, [-0.5, 3])).toEqual([0, 1]);
    expect(writeProgramInput(point, [2, 0.25])).toEqual([1, 0.25]);
  });

  it('color keeps straight RGBA', () => {
    expect(readProgramInput(color, [0.2, 0.4, 0.6, 0.5])).toEqual([
      0.2, 0.4, 0.6, 0.5,
    ]);
  });

  it('writeProgramInput clamps and throws on a wrong shape', () => {
    expect(writeProgramInput(number, 9)).toBe(2);
    expect(() => writeProgramInput(number, true)).toThrow(ProgramInputError);
    expect(() => writeProgramInput(color, [1, 1])).toThrow(ProgramInputError);
  });

  it('withProgramInput preserves unknown keys', () => {
    const inputs = { speed: 1, legacy: 3 };
    const next = withProgramInput(inputs, number, 9);
    expect(next).toEqual({ speed: 2, legacy: 3 });
    expect(next).not.toBe(inputs);
    expect(inputs).toEqual({ speed: 1, legacy: 3 });
  });
});
