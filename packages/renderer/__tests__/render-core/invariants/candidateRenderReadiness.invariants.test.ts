import { fc, it } from '@fast-check/vitest';
import { expect, vi } from 'vitest';
import { CANDIDATE_RENDER_LIMITS } from '../../../src/render-core/candidateRenderLimits';
import {
  reduceCandidateRenderCollectionDiagnostics,
  reduceCandidateRenderResourceAcknowledgements,
} from '../../../src/render-core/candidateRenderReadiness';
import {
  acknowledgementScenarioArb,
  collectionDiagnosticsArb,
  readyAcknowledgement,
  requiredResourcesArb,
  rotate,
  validBijectionArb,
} from './_candidateRenderReadinessArbitraries';

it.prop([acknowledgementScenarioArb, fc.nat()], { numRuns: 100 })(
  'resource acknowledgement reduction is invariant under host-order permutation',
  ({ requiredResources, acknowledgements }, offset) => {
    const forward = reduceCandidateRenderResourceAcknowledgements(
      requiredResources,
      acknowledgements,
    );
    const permuted = reduceCandidateRenderResourceAcknowledgements(
      requiredResources,
      rotate([...acknowledgements].reverse(), offset),
    );

    expect(permuted).toEqual(forward);
  },
);

it.prop([collectionDiagnosticsArb, fc.nat()], { numRuns: 100 })(
  'collection reduction is invariant under reference-order permutation',
  (diagnostics, offset) => {
    const forward = reduceCandidateRenderCollectionDiagnostics(diagnostics);
    const permuted = reduceCandidateRenderCollectionDiagnostics(
      rotate([...diagnostics].reverse(), offset),
    );

    expect(permuted).toEqual(forward);
  },
);

it.prop(
  [
    fc.integer({
      min: 0,
      max: CANDIDATE_RENDER_LIMITS.maxResources + 1,
    }),
  ],
  { numRuns: 30 },
)(
  'the exact acknowledgement count bound accepts maxResources plus one and reflects no entry beyond it',
  (count) => {
    const acknowledgements = Array.from({ length: count }, (_, index) => ({
      status: 'ready' as const,
      kind: 'font' as const,
      id: `extra-${index}`,
      contentHash: `sha256:${'a'.repeat(64)}`,
      byteLength: 1,
    }));

    const result = reduceCandidateRenderResourceAcknowledgements(
      [],
      acknowledgements,
    );

    expect(result.failures).toHaveLength(count);
    expect(result.degradations).toEqual([]);
  },
);

it.prop([acknowledgementScenarioArb], { numRuns: 100 })(
  'resource acknowledgement reduction is deterministic and owns frozen outputs',
  ({ requiredResources, acknowledgements }) => {
    const first = reduceCandidateRenderResourceAcknowledgements(
      requiredResources,
      acknowledgements,
    );
    const second = reduceCandidateRenderResourceAcknowledgements(
      requiredResources,
      acknowledgements,
    );

    expect(second).toEqual(first);
    expect(second).not.toBe(first);
    expect(Object.isFrozen(first)).toBe(true);
    expect(Object.isFrozen(first.failures)).toBe(true);
    expect(Object.isFrozen(first.degradations)).toBe(true);
    for (const failure of first.failures)
      expect(Object.isFrozen(failure)).toBe(true);
    for (const degradation of first.degradations) {
      expect(Object.isFrozen(degradation)).toBe(true);
    }
  },
);

it.prop([validBijectionArb, fc.nat()], { numRuns: 100 })(
  'every generated mixed font/image exact bijection is accepted in arbitrary order',
  ({ requiredResources, acknowledgements }, offset) => {
    const result = reduceCandidateRenderResourceAcknowledgements(
      requiredResources,
      rotate(acknowledgements, offset),
    );

    expect(result).toEqual({ failures: [], degradations: [] });
  },
);

it.prop([requiredResourcesArb], { numRuns: 50 })(
  'an oversized acknowledgement array rejects before reflecting any entry',
  (requiredResources) => {
    const getter = vi.fn(() => {
      throw new Error('entry getter must not run');
    });
    const acknowledgements = new Array(
      CANDIDATE_RENDER_LIMITS.maxResources + 2,
    );
    Object.defineProperty(acknowledgements, '0', {
      enumerable: true,
      get: getter,
    });
    const first = requiredResources[0];
    if (first) {
      Object.defineProperty(acknowledgements, '1', {
        enumerable: true,
        value: readyAcknowledgement(first),
      });
    }

    expect(() =>
      reduceCandidateRenderResourceAcknowledgements(
        requiredResources,
        acknowledgements,
      ),
    ).toThrow();
    expect(getter).not.toHaveBeenCalled();
  },
);
