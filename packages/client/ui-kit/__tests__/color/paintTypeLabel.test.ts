import { expect, it } from 'vitest';
import { paintTypeLabel } from '../../src/color/paintTypeLabel';

it('labels program paints', () => {
  expect(paintTypeLabel('program')).toBe('Program');
});
