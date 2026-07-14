import fc from 'fast-check';
import { createNativeSceneResourceBundle, type NativeSceneSnapshotV1 } from '@repo/engine/serialization';
import { describe, expect, it } from 'vitest';
import { preflightSceneRasterizerRequest, type SceneRasterizerRequest } from '../../../src/render-core/SceneRasterizer';
import {
  CANDIDATE_RENDER_LIMITS,
  isCandidateDimensionWithinLimits,
  isCandidateOutputBytesWithinLimits,
  isCandidatePixelCountWithinLimits,
  isCandidateResourceBudgetWithinLimits,
  isCandidateRootCountWithinLimits,
  isCandidateScaleWithinLimits,
  isCandidateWallTimeWithinLimits,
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
  it('checks every scalar predicate at its actual limit -1/limit/+1', () => {
    const cases = [
      { predicate: isCandidateScaleWithinLimits, limit: CANDIDATE_RENDER_LIMITS.maxScale },
      { predicate: isCandidateDimensionWithinLimits, limit: CANDIDATE_RENDER_LIMITS.maxDimension },
      { predicate: isCandidateOutputBytesWithinLimits, limit: CANDIDATE_RENDER_LIMITS.maxOutputBytes },
      { predicate: isCandidateRootCountWithinLimits, limit: CANDIDATE_RENDER_LIMITS.maxRoots },
      { predicate: isCandidateWallTimeWithinLimits, limit: CANDIDATE_RENDER_LIMITS.maxWallTimeMs },
    ] as const;
    fc.assert(fc.property(fc.constantFrom(...cases), ({ predicate, limit }) => {
      expect(predicate(limit - 1)).toBe(true);
      expect(predicate(limit)).toBe(true);
      expect(predicate(limit + 1)).toBe(false);
    }), { numRuns: cases.length });
  });

  it('checks the exact pixel-product limit -1/limit/+1', () => {
    fc.assert(fc.property(fc.constant(CANDIDATE_RENDER_LIMITS.maxPixels), (limit) => {
      expect(isCandidatePixelCountWithinLimits(1, limit - 1)).toBe(true);
      expect(isCandidatePixelCountWithinLimits(1, limit)).toBe(true);
      expect(isCandidatePixelCountWithinLimits(1, limit + 1)).toBe(false);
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

  it('uses the shared predicates in representative end-to-end preflight', () => {
    expect(accepted(request({ scale: CANDIDATE_RENDER_LIMITS.maxScale }))).toBe(true);
    expect(accepted(request({ scale: CANDIDATE_RENDER_LIMITS.maxScale + 1 }))).toBe(false);
    expect(accepted(request({ width: CANDIDATE_RENDER_LIMITS.maxDimension + 1 }))).toBe(false);
    expect(accepted({ ...request(), timeoutMs: CANDIDATE_RENDER_LIMITS.maxWallTimeMs + 1 })).toBe(false);

    const sparseBytes: number[] = [];
    sparseBytes.length = CANDIDATE_RENDER_LIMITS.maxInputResourceBytes + 1;
    const oversizedBytes = {
      ...emptyResources,
      fonts: [{ id: 'font', family: 'Inter', weight: 400, style: 'normal', bytes: sparseBytes }],
    } as unknown as SceneRasterizerRequest['resources'];
    expect(preflightSceneRasterizerRequest({ ...request(), resources: oversizedBytes }).ok).toBe(false);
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
