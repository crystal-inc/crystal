import { expect, expectTypeOf, it } from 'vitest';
import * as rendererPublicApi from '../../src';
import {
  createSceneRasterizer,
  type SceneRasterizerApplySnapshotInputV1,
  type SceneRasterizerApplySnapshotResultV1,
  type SceneRasterizerCaptureV1,
  type SceneRasterizerHostFactoryV1,
  type SceneRasterizerHostReadinessV1,
  type SceneRasterizerHostSessionV1,
  type SceneRasterizerPrepareGeometryInputV1,
  type SceneRasterizerRegisterResourcesInputV1,
  type SceneRasterizerRootBoundsV1,
  type SceneRasterizerSettleRenderInputV1,
  type SceneRasterizerV1,
} from '../../src';

it('root-exports the narrow production host protocol without deep testing hooks', () => {
  expect(rendererPublicApi.preflightSceneRasterizerRequest).toBeTypeOf(
    'function',
  );
  expect(rendererPublicApi.createSceneRasterizer).toBeTypeOf('function');
  expect('CreateSceneRasterizerDependenciesV1' in rendererPublicApi).toBe(
    false,
  );
  expect('createSceneRasterizerForTesting' in rendererPublicApi).toBe(false);

  expectTypeOf(createSceneRasterizer)
    .parameter(0)
    .toEqualTypeOf<SceneRasterizerHostFactoryV1>();
  expectTypeOf(
    createSceneRasterizer,
  ).returns.toEqualTypeOf<SceneRasterizerV1>();
  expectTypeOf<SceneRasterizerHostSessionV1>().toHaveProperty('readiness');
  expectTypeOf<SceneRasterizerHostReadinessV1>().toHaveProperty(
    'registerResources',
  );
  expectTypeOf<SceneRasterizerHostReadinessV1>().toHaveProperty(
    'prepareGeometry',
  );
  expectTypeOf<SceneRasterizerHostReadinessV1>().toHaveProperty(
    'applySnapshot',
  );
  expectTypeOf<SceneRasterizerHostReadinessV1>().toHaveProperty('settleRender');
  expectTypeOf<SceneRasterizerRegisterResourcesInputV1>().toHaveProperty(
    'graph',
  );
  expectTypeOf<SceneRasterizerPrepareGeometryInputV1>().not.toHaveProperty(
    'graph',
  );
  expectTypeOf<SceneRasterizerApplySnapshotInputV1>().not.toHaveProperty(
    'graph',
  );
  expectTypeOf<SceneRasterizerApplySnapshotInputV1>().not.toHaveProperty(
    'source',
  );
  expectTypeOf<SceneRasterizerSettleRenderInputV1>().not.toHaveProperty(
    'capture',
  );
  expectTypeOf<SceneRasterizerApplySnapshotResultV1>().not.toHaveProperty(
    'degradations',
  );
  expectTypeOf<SceneRasterizerCaptureV1>().toHaveProperty('exportChannel');
  expectTypeOf<SceneRasterizerRootBoundsV1>().toHaveProperty('bounds');

  const factory = {} as SceneRasterizerHostFactoryV1;
  const compileNegativeOnly = (): void => {
    // @ts-expect-error Production construction accepts no policy/testing options.
    createSceneRasterizer(factory, { now: () => 0 });
    // @ts-expect-error Readiness policy injection is not part of the host factory.
    createSceneRasterizer({ ...factory, readiness: {} });
    // @ts-expect-error Aggregate prepare injection is not part of the host factory.
    createSceneRasterizer({ ...factory, prepare: () => ({ ok: true }) });
    // @ts-expect-error Clock injection is restricted to the deep test-only factory.
    createSceneRasterizer({ ...factory, now: () => 0 });
    // @ts-expect-error Geometry-stage injection is restricted to the deep test-only factory.
    createSceneRasterizer({ ...factory, projection: {} });
    // @ts-expect-error Fabricated geometry results cannot enter the production factory.
    createSceneRasterizer({ ...factory, geometryResult: { diagnostics: [] } });
    // @ts-expect-error Capture override injection is not part of the host factory.
    createSceneRasterizer({ ...factory, capture: {} });
    // @ts-expect-error Deep testing hooks are intentionally absent at the root.
    const testingHook = rendererPublicApi.createSceneRasterizerForTesting;

    const incompleteReadiness = {
      registerResources: () => [],
      applySnapshot: () => ({ rootBounds: [], diagnostics: [] }),
    };
    // @ts-expect-error Full settle evidence is a required host capability.
    const invalidReadiness: SceneRasterizerHostReadinessV1 =
      incompleteReadiness;
    void testingHook;
    void invalidReadiness;
  };
  expectTypeOf(compileNegativeOnly).toBeFunction();
});
