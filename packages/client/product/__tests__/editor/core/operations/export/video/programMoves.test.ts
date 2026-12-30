import { describe, expect, it } from 'vitest';
import type { ProgramDefinition } from '@repo/paint';
import { programMoves } from '@/features/editor/core/operations/export/video/programMoves';

const number = (name: string) =>
  ({ name, label: name, type: 'number', default: 1, min: 0, max: 2 }) as const;

const program = (expression: string, more = ''): ProgramDefinition => ({
  id: 'p',
  name: 'p',
  role: 'fill',
  source: `uniform float speed; uniform float other; ${more}
    half4 main(float2 p) { return half4(${expression}); }`,
  inputs: [number('speed'), number('other')],
});

describe('programMoves', () => {
  // The cases of render-core's `clock_rates` tests: the canvas and an export agree.
  it.each([
    'time * speed',
    'speed * time',
    'sin(time * speed / 100.0) + p.x',
    'time * 0.1 * speed',
    'time / 10. * speed',
    'speed * .5 * time',
    'p.x * time * other * speed / p.y',
  ])('%s holds still at zero and moves otherwise', (expression) => {
    const def = program(expression);
    expect(programMoves(def)({ speed: 0 })).toBe(false);
    expect(programMoves(def)({ speed: 0.5 })).toBe(true);
    expect(programMoves(def)({})).toBe(true);
  });

  it.each([
    'time',
    'time * speed + time',
    'time + speed',
    'time / speed',
    'p.x / time * speed',
    '1. / speed * time',
    'at.speed * time',
    'time * sin(speed)',
    'time * speed.x',
    'time /** a **/ * speed /* b */',
  ])('%s moves whatever the speed', (expression) => {
    expect(programMoves(program(expression))({ speed: 0 })).toBe(true);
  });

  it('moves when a local hides the input', () => {
    const hidden = program('0.');
    const source = `${hidden.source} void f() { float a, speed; set(speed); time * speed; }`;
    expect(programMoves({ ...hidden, source })({ speed: 0 })).toBe(true);
  });

  it('moves when the name may mean something else than the input', () => {
    const own = program(
      'f(1.)',
      'float f(float speed) { return time * speed; }',
    );
    expect(programMoves(own)({ speed: 0 })).toBe(true);
  });

  it('is still without the clock, which a longer name or a comment is not', () => {
    const def = program('p.x', 'float timeline = 1; // time\n/* time */');
    expect(programMoves(def)({})).toBe(false);
  });

  it('moves with a state pass that reads the clock', () => {
    const pass = { source: 'return half4(time);', resolutionScale: 1 };
    expect(programMoves({ ...program('p.x'), pass })({ speed: 0 })).toBe(true);
  });
});
