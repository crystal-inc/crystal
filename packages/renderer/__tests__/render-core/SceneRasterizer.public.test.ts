import { expect, it } from 'vitest';
import * as rendererPublicApi from '../../src';

it('root-exports preflight and DTOs without publishing the internal lifecycle factory', () => {
  expect(rendererPublicApi.preflightSceneRasterizerRequest).toBeTypeOf(
    'function',
  );
  expect('createSceneRasterizer' in rendererPublicApi).toBe(false);
  expect('CreateSceneRasterizerDependenciesV1' in rendererPublicApi).toBe(
    false,
  );
  expect('SceneRasterizerHostSessionV1' in rendererPublicApi).toBe(false);
});
