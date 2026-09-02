import { describe, expect, it } from 'vitest';
import {
  CanvasGenerationIngressError,
  createCanvasGenerationIngress,
  type CanvasGenerationRunEvent,
} from '@/features/canvas-work/canvasGenerationIngress';

const event = (runId: string, seq: number): CanvasGenerationRunEvent => ({
  kind: 'activity',
  runId,
  seq,
  itemId: `${runId}:activity:${seq}`,
  provenance: 'host',
  activityId: `activity-${seq}`,
  phase: 'started',
  label: 'Designing',
});

describe('canvas generation ingress', () => {
  it('accepts one contiguous provider-neutral run sequence', () => {
    const ingress = createCanvasGenerationIngress();

    expect(ingress.accept(event('run-1', 1))).toBe('accepted');
    expect(ingress.accept(event('run-1', 2))).toBe('accepted');
  });

  it('rejects duplicate and stale events idempotently', () => {
    const ingress = createCanvasGenerationIngress();
    ingress.accept(event('run-1', 1));
    ingress.accept(event('run-1', 2));

    expect(ingress.accept(event('run-1', 2))).toBe('rejected');
    expect(ingress.accept(event('run-1', 1))).toBe('rejected');
  });

  it('fails sequence gaps and cross-run events with precise codes', () => {
    const gap = createCanvasGenerationIngress();
    expect(() => gap.accept(event('run-1', 2))).toThrowError(
      expect.objectContaining<Partial<CanvasGenerationIngressError>>({
        code: 'sequence-gap',
      }),
    );

    const crossed = createCanvasGenerationIngress();
    crossed.accept(event('run-1', 1));
    expect(() => crossed.accept(event('run-2', 2))).toThrowError(
      expect.objectContaining<Partial<CanvasGenerationIngressError>>({
        code: 'cross-run-event',
      }),
    );
  });
});
