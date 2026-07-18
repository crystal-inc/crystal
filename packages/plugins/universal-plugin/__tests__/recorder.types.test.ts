import { expectTypeOf, test } from 'vitest';
import type { Staged } from '../src/frontends/universal/recorder';
import type { ImageNodePropertiesPatch } from '../src/index';

test('Staged<"rect"> exposes fills / strokes / cornerRadius', () => {
  expectTypeOf<Staged<'rect'>>().toHaveProperty('fills');
  expectTypeOf<Staged<'rect'>>().toHaveProperty('strokes');
  expectTypeOf<Staged<'rect'>>().toHaveProperty('cornerRadius');
});

test('Staged<"line"> narrows away fills (strokes only)', () => {
  expectTypeOf<Staged<'line'>>().not.toHaveProperty('fills');
  expectTypeOf<Staged<'line'>>().not.toHaveProperty('cornerRadius');
  expectTypeOf<Staged<'line'>>().toHaveProperty('strokes');
});

test('Staged<"text"> has fills but no cornerRadius', () => {
  expectTypeOf<Staged<'text'>>().toHaveProperty('fills');
  expectTypeOf<Staged<'text'>>().not.toHaveProperty('cornerRadius');
});

test('the wide default Staged exposes every writable property', () => {
  expectTypeOf<Staged>().toHaveProperty('fills');
  expectTypeOf<Staged>().toHaveProperty('strokes');
  expectTypeOf<Staged>().toHaveProperty('cornerRadius');
  expectTypeOf<Staged>().toHaveProperty('ref');
});

test('the public barrel exposes the neutral image-node patch contract', () => {
  expectTypeOf<ImageNodePropertiesPatch>().toHaveProperty('fit');
  expectTypeOf<ImageNodePropertiesPatch>().toHaveProperty('adjustments');
});
