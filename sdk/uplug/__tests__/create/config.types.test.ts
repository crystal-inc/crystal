import { expectTypeOf, test } from 'vitest';
import type { RectConfig, EllipseConfig, LineConfig, TextConfig } from '../../src/frontends/universal/create/config';

test('RectConfig accepts fills / strokes / cornerRadius', () => {
  expectTypeOf<RectConfig>().toHaveProperty('fills');
  expectTypeOf<RectConfig>().toHaveProperty('strokes');
  expectTypeOf<RectConfig>().toHaveProperty('cornerRadius');
});

test('LineConfig rejects fills (strokes-only paintable surface)', () => {
  expectTypeOf<LineConfig>().not.toHaveProperty('fills');
  expectTypeOf<LineConfig>().not.toHaveProperty('cornerRadius');
  expectTypeOf<LineConfig>().toHaveProperty('strokes');
});

test('EllipseConfig has fills but no cornerRadius; TextConfig has characters', () => {
  expectTypeOf<EllipseConfig>().toHaveProperty('fills');
  expectTypeOf<EllipseConfig>().not.toHaveProperty('cornerRadius');
  expectTypeOf<TextConfig>().toHaveProperty('characters');
});

test('every config shares the BaseConfig transform fields', () => {
  expectTypeOf<LineConfig>().toHaveProperty('x');
  expectTypeOf<LineConfig>().toHaveProperty('rotation');
  expectTypeOf<LineConfig>().toHaveProperty('opacity');
});
