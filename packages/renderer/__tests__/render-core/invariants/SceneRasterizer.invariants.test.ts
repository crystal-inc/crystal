import fc from 'fast-check';
import { createNativeSceneResourceBundle, type NativeSceneSnapshotV1 } from '@repo/engine/serialization';
import { describe, expect, it } from 'vitest';
import { preflightSceneRasterizerRequest, type SceneRasterizerRequest } from '../../../src/render-core/SceneRasterizer';
import {
  CANDIDATE_RENDER_LIMITS,
  isCandidateResourceBudgetWithinLimits,
} from '../../../src/render-core/candidateRenderLimits';

function snapshot(rootCount = 1): NativeSceneSnapshotV1 {
  const nodes = Array.from({ length: rootCount }, (_, index) => ({
    id: `root-${index}`,
    type: 'rect' as const,
    name: `Root ${index}`,
    parentId: null,
    components: {
      transform: { x: index, y: 0, width: 1, height: 1, rotation: 0 },
      appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' as const },
    },
  }));
  return { schemaVersion: 1, nodes, rootIds: nodes.map(({ id }) => id) };
}

const emptyResources = createNativeSceneResourceBundle({
  schemaVersion: 1, fonts: [], images: [], variableSets: [], variableModes: [],
  variableCollections: [], activeVariableModes: [],
});

function request(overrides: Partial<SceneRasterizerRequest['options']> = {}, rootCount = 1): SceneRasterizerRequest {
  const scene = snapshot(rootCount);
  return {
    snapshot: scene,
    resources: emptyResources,
    options: {
      rootIds: scene.rootIds,
      scale: 1,
      width: 1,
      height: 1,
      contentsOnly: true,
      background: { kind: 'transparent' },
      maxOutputBytes: CANDIDATE_RENDER_LIMITS.maxOutputBytes,
      ...overrides,
    },
    timeoutMs: CANDIDATE_RENDER_LIMITS.defaultWallTimeMs,
  };
}

function accepted(value: SceneRasterizerRequest): boolean {
  return preflightSceneRasterizerRequest(value).ok;
}

describe('SceneRasterizer candidate-bound invariants', () => {
  it('checks every numeric bound at the actual boundary and +/- 1', () => {
    const cases = [
      { field: 'scale', limit: CANDIDATE_RENDER_LIMITS.maxScale },
      { field: 'width', limit: CANDIDATE_RENDER_LIMITS.maxDimension },
      { field: 'height', limit: CANDIDATE_RENDER_LIMITS.maxDimension },
      { field: 'maxOutputBytes', limit: CANDIDATE_RENDER_LIMITS.maxOutputBytes },
    ] as const;
    fc.assert(fc.property(fc.constantFrom(...cases), ({ field, limit }) => {
      expect(accepted(request({ [field]: limit }))).toBe(true);
      expect(accepted(request({ [field]: limit + 1 }))).toBe(false);
      expect(accepted(request({ [field]: 0 }))).toBe(false);
    }), { numRuns: cases.length });
  });

  it('checks the pixel bound exactly and at +1 without probabilistic branching', () => {
    const width = CANDIDATE_RENDER_LIMITS.maxDimension;
    const height = Math.floor(CANDIDATE_RENDER_LIMITS.maxPixels / width);
    fc.assert(fc.property(fc.constant({ width, height }), (size) => {
      expect(size.width * size.height).toBeLessThanOrEqual(CANDIDATE_RENDER_LIMITS.maxPixels);
      expect(accepted(request(size))).toBe(true);
      expect(accepted(request({ width: size.width, height: size.height + 1 }))).toBe(false);
    }), { numRuns: 1 });
  });

  it('checks root-count and timeout count boundaries at limit +/-1', () => {
    fc.assert(fc.property(fc.constant(CANDIDATE_RENDER_LIMITS.maxRoots), (limit) => {
      expect(accepted(request({}, limit))).toBe(true);
      expect(accepted(request({}, limit + 1))).toBe(false);
      expect(accepted({ ...request(), timeoutMs: CANDIDATE_RENDER_LIMITS.minWallTimeMs })).toBe(true);
      expect(accepted({ ...request(), timeoutMs: CANDIDATE_RENDER_LIMITS.minWallTimeMs - 1 })).toBe(false);
      expect(accepted({ ...request(), timeoutMs: CANDIDATE_RENDER_LIMITS.maxWallTimeMs })).toBe(true);
      expect(accepted({ ...request(), timeoutMs: CANDIDATE_RENDER_LIMITS.maxWallTimeMs + 1 })).toBe(false);
    }), { numRuns: 1 });
  });

  it('checks total resource-count and exact input-byte boundaries at limit +/-1', () => {
    fc.assert(fc.property(fc.constant(CANDIDATE_RENDER_LIMITS.maxResources), (limit) => {
      expect(isCandidateResourceBudgetWithinLimits(limit - 1, 0)).toBe(true);
      expect(isCandidateResourceBudgetWithinLimits(limit, 0)).toBe(true);
      expect(isCandidateResourceBudgetWithinLimits(limit + 1, 0)).toBe(false);
      expect(isCandidateResourceBudgetWithinLimits(0, CANDIDATE_RENDER_LIMITS.maxInputResourceBytes - 1)).toBe(true);
      expect(isCandidateResourceBudgetWithinLimits(0, CANDIDATE_RENDER_LIMITS.maxInputResourceBytes)).toBe(true);
      expect(isCandidateResourceBudgetWithinLimits(0, CANDIDATE_RENDER_LIMITS.maxInputResourceBytes + 1)).toBe(false);
    }), { numRuns: 1 });
  });

  it('is deterministic and never mutates arbitrary valid request options', () => {
    fc.assert(fc.property(
      fc.record({
        scale: fc.integer({ min: 1, max: CANDIDATE_RENDER_LIMITS.maxScale }),
        width: fc.integer({ min: 1, max: 100 }),
        height: fc.integer({ min: 1, max: 100 }),
        contentsOnly: fc.boolean(),
      }),
      (options) => {
        const input = request(options);
        const before = JSON.stringify(input);
        expect(preflightSceneRasterizerRequest(input)).toEqual(preflightSceneRasterizerRequest(input));
        expect(JSON.stringify(input)).toBe(before);
      },
    ));
  });
});
