import { describe, expect, it } from 'vitest';
import {
  CANDIDATE_RENDER_LIMITS,
  createFrozenSceneResourceSource,
  preflightSceneRasterizerRequest,
} from '../../src';

describe('SceneRasterizer public surface', () => {
  it('exports the candidate contract and resource adapters from @repo/renderer', () => {
    expect(CANDIDATE_RENDER_LIMITS.maxRoots).toBeGreaterThan(0);
    expect(createFrozenSceneResourceSource).toBeTypeOf('function');
    expect(preflightSceneRasterizerRequest).toBeTypeOf('function');
  });
});
