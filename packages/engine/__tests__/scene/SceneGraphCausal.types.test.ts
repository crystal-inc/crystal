import { expectTypeOf, test } from 'vitest';
import type {
  SceneGraph,
  SceneGraphCausalSubscription,
  SceneChangeSource,
  SceneChangeSourceClassifier,
  SceneGraphCausalBatchInfo,
  SceneChangeFact,
  CausalAllListener,
} from '../../src/scene';

test('causal subscriptions expose classified sources', () => {
  expectTypeOf<SceneGraph>().toExtend<SceneGraphCausalSubscription>();
  expectTypeOf<SceneGraphCausalSubscription['subscribeAll']>()
    .parameter(0)
    .toEqualTypeOf<CausalAllListener>();
  expectTypeOf<SceneGraphCausalSubscription['subscribeAll']>()
    .parameter(1)
    .toEqualTypeOf<{ readonly causal: true }>();
  // Subscribers see a classified source, never a raw transaction origin.
  expectTypeOf<
    SceneGraphCausalBatchInfo['source']
  >().toEqualTypeOf<SceneChangeSource>();
  expectTypeOf<SceneChangeSource>().toEqualTypeOf<{
    readonly kind:
      | 'local-authored'
      | 'local-undo'
      | 'local-derived'
      | 'remote'
      | 'agent'
      | 'bootstrap';
  }>();
  expectTypeOf<SceneGraphCausalBatchInfo['facts']>().toEqualTypeOf<
    readonly SceneChangeFact[]
  >();
  expectTypeOf<SceneGraph['setChangeSourceClassifier']>()
    .parameter(0)
    .toEqualTypeOf<SceneChangeSourceClassifier | null>();
});
