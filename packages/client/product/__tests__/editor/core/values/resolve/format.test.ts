import { describe, expect, it } from 'vitest';
import type { TokenValue } from '@repo/engine/tokens';
import { tokenValueToSourceText } from '@/features/editor/core/values/resolve/format';

const shadows = (count: number) =>
  ({
    type: 'shadow',
    parts: Array.from({ length: count }, () => ({})),
  }) as unknown as TokenValue;

describe('tokenValueToSourceText', () => {
  it('counts a multi-shadow value with the shared count phrase', () => {
    expect(tokenValueToSourceText(shadows(1))).toBe('1 shadow');
    expect(tokenValueToSourceText(shadows(3))).toBe('3 shadows');
  });
});
