import { describe, expect, it } from 'vitest';
import { resolvePillPress } from '@/features/tokens/panel/domain/pillGesture';

describe('resolvePillPress', () => {
  it.each([
    [{ hasSelection: true, applicable: true, modifier: false }, 'apply'],
    [{ hasSelection: true, applicable: false, modifier: false }, 'none'],
    [{ hasSelection: false, applicable: true, modifier: false }, 'edit'],
    [{ hasSelection: false, applicable: false, modifier: false }, 'edit'],
    [{ hasSelection: true, applicable: true, modifier: true }, 'edit'],
  ] as const)('%o → %s', (input, expected) => {
    expect(resolvePillPress(input)).toBe(expected);
  });
});
