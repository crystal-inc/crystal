import { expect, it } from 'vitest';
import * as webCapture from '../../src/index';

it('publishes the font normalizer from the root barrel', () => {
  expect(typeof webCapture.createFontNormalizer).toBe('function');
});
