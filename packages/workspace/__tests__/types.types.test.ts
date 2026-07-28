import { describe, it, expectTypeOf } from 'vitest';
import type { UserId } from '@repo/workspace';

describe('UserId', () => {
  it('is a branded string', () => {
    expectTypeOf<UserId>().toMatchTypeOf<string>();
    const raw = 'raw' as string;
    // @ts-expect-error Plain strings do not cross the canonical UserId boundary.
    const invalid: UserId = raw;
    void invalid;
  });
});
