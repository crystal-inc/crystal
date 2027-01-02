import { describe, expect, it } from 'vitest';
import type { ProgramDefinition } from '@repo/paint';
import { programMoves } from '@/features/editor/core/operations/export/video/programMoves';

const program = (expression: string): ProgramDefinition => ({
  id: 'p',
  name: 'p',
  role: 'fill',
  source: `uniform float speed; uniform float seed;
    half4 main(float2 p) { return half4(sin(${expression})); }`,
  inputs: ['speed', 'seed'].map((name) => ({
    name,
    label: name,
    type: 'number',
    default: 1,
  })),
});

describe('programMoves', () => {
  it('follows the inputs of a use, and their defaults', () => {
    const moves = programMoves(program('time * speed + seed'));
    expect(moves({ speed: 0 })).toBe(false);
    expect(moves({ speed: 0.5 })).toBe(true);
    expect(moves({})).toBe(true);
  });

  it('moves whatever the inputs when they may not stop the clock', () => {
    expect(programMoves(program('time + speed'))({ speed: 0 })).toBe(true);
  });

  it('is still without the clock, however large an input is', () => {
    expect(programMoves(program('seed'))({ seed: 5e7 })).toBe(false);
  });

  it('moves with a state pass that reads the clock', () => {
    const pass = { source: 'return half4(time);', resolutionScale: 1 };
    expect(programMoves({ ...program('seed'), pass })({})).toBe(true);
  });
});
