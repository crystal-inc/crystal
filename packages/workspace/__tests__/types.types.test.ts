import { describe, it, expectTypeOf } from 'vitest';
import type { UserId } from '@repo/workspace';

describe('UserId', () => {
  it('is a string alias', () => {
    expectTypeOf<UserId>().toEqualTypeOf<string>();
  });
});
