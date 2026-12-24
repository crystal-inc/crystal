import { expect, it } from 'vitest';
import { describeRasterFailure } from '../../../src/features/detached-render/rasterFailure';

it('names the resource a render could not find', () => {
  expect(
    describeRasterFailure({
      kind: 'missing-font',
      resourceId: '["Inter",375,"normal"]',
    }),
  ).toBe('missing-font ["Inter",375,"normal"]');
});
