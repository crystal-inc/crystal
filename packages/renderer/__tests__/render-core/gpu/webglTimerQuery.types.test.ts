// packages/renderer/__tests__/render-core/gpu/webglTimerQuery.types.test.ts
//
// `TimerQueryContext` is narrowed by hand so the disjoint case can be tested
// against a double. That is only safe while a REAL `WebGL2RenderingContext`
// still satisfies it — otherwise the host would not compile and the double
// would be testing a shape nothing implements. The compiler holds that here.
import { describe, expectTypeOf, it } from 'vitest';
import type { TimerQueryContext } from '../../../src/render-core/gpu/webglTimerQuery';

describe('TimerQueryContext', () => {
  it('is satisfied by a real WebGL2 context', () => {
    expectTypeOf<WebGL2RenderingContext>().toExtend<TimerQueryContext>();
  });
});
