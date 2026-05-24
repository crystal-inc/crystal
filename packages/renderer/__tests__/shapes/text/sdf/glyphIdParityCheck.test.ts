import { describe, it, expect, vi } from 'vitest';
import { glyphIdsMatch } from '../../../../src/shapes/text/sdf/glyphIdParityCheck';

describe('glyphIdsMatch', () => {
  it('returns true when both arrays are identical', () => {
    expect(glyphIdsMatch([65, 66, 67], [65, 66, 67])).toBe(true);
  });
  it('returns false when arrays differ at any position', () => {
    expect(glyphIdsMatch([65, 66, 67], [65, 66, 999])).toBe(false);
  });
  it('returns false when lengths differ', () => {
    expect(glyphIdsMatch([65, 66], [65, 66, 67])).toBe(false);
  });
  it('handles empty arrays', () => {
    expect(glyphIdsMatch([], [])).toBe(true);
  });
});
