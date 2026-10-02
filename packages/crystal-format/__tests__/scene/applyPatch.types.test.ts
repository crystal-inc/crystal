import { expectTypeOf, test } from 'vitest'
import type { ApplyAuthority } from '../../src/scene/applyPatch'

test('an agent authority carries no ownership', () => {
  expectTypeOf<Extract<ApplyAuthority, { kind: 'agent' }>>().toEqualTypeOf<{ readonly kind: 'agent' }>()
})
