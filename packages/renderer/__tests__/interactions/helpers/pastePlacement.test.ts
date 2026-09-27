import { describe, expect, it } from 'vitest';
import {
  PASTE_OFFSET,
  pastedPosition,
} from '../../../src/interactions/helpers/pastePlacement';

describe('pastedPosition', () => {
  it('nudges a paste by the paste offset on both axes', () => {
    expect(pastedPosition({ x: 100, y: 50 })).toEqual({
      x: 100 + PASTE_OFFSET,
      y: 50 + PASTE_OFFSET,
    });
  });
});
