import { expectTypeOf, test } from 'vitest';
import type { ApplyAuthority } from '../../src/scene/applyPatch';
import type { TokenSetWriteGrant } from '../../src/diff/writeScope';

test('an agent authority may carry a write scope without ownership', () => {
  expectTypeOf<Extract<ApplyAuthority, { kind: 'agent' }>>().toEqualTypeOf<{
    readonly kind: 'agent';
    readonly scopeRootId?: string;
    readonly scopeRootIds?: readonly string[];
    readonly scopeTokenSets?: readonly TokenSetWriteGrant[];
  }>();
});
