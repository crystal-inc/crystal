import { expectTypeOf } from 'vitest';
import type {
  SceneGraph,
  SceneGraphCausalSubscription,
  SceneGraphTransactionSource,
  CausalAllListener,
} from '../../src/scene';

expectTypeOf<SceneGraph>().toExtend<SceneGraphCausalSubscription>();
expectTypeOf<SceneGraphCausalSubscription['subscribeAll']>()
  .parameter(0)
  .toEqualTypeOf<CausalAllListener>();
expectTypeOf<SceneGraphCausalSubscription['subscribeAll']>()
  .parameter(1)
  .toEqualTypeOf<{ readonly causal: true }>();
expectTypeOf<SceneGraphTransactionSource>().toEqualTypeOf<{
  readonly local: boolean;
  readonly origin: unknown;
}>();
