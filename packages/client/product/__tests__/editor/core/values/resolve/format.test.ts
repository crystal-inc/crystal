import { describe, expect, it } from 'vitest';
import {
  tokenValueToSourceText,
  formatResolved,
} from '@/features/editor/core/values/resolve/format';

describe('tokenValueToSourceText', () => {
  it('describes a single effect and its authored radius', () => {
    expect(
      tokenValueToSourceText({
        type: 'effect',
        parts: { type: 'backgroundBlur', radius: '12px' },
      }),
    ).toBe('type: backgroundBlur, radius: 12px');
  });

  it('keeps an effect alias as a source reference', () => {
    expect(
      tokenValueToSourceText({ type: 'effect', source: '{effects.glass}' }),
    ).toBe('{effects.glass}');
  });

  it('describes resolved effect aliases with their kind and radius', () => {
    expect(formatResolved({ type: 'backgroundBlur', radius: 12 })).toBe(
      'Background blur · 12',
    );
  });
});
