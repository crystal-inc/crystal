import { describe, expect, it } from 'vitest';
import { countNoun } from '@/features/tokens/shared/domain/countNoun';

describe('countNoun', () => {
  it('uses the singular for exactly one and the plural otherwise', () => {
    expect(countNoun(1, 'usage')).toBe('1 usage');
    expect(countNoun(0, 'usage')).toBe('0 usages');
    expect(countNoun(3, 'theme group')).toBe('3 theme groups');
  });

  it('takes an explicit plural', () => {
    expect(countNoun(2, 'entry', 'entries')).toBe('2 entries');
  });
});
