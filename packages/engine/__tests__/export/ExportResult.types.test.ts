import { describe, it, expectTypeOf } from 'vitest';
import type {
  ExportDegradationCode,
  ExportElementOutcome,
  ExportError,
  ExportResult,
  ExportTargetFormat,
  ResourceLimitKind,
} from '@repo/engine/export';
import type { NodeId } from '@repo/engine/nodes';

describe('ExportElementOutcome', () => {
  it('is discriminated on kind with only the four closed tags', () => {
    expectTypeOf<ExportElementOutcome['kind']>().toEqualTypeOf<
      'vector' | 'rasterized' | 'approximated' | 'omitted'
    >();
  });

  it('a vector outcome has no reason field', () => {
    type Vector = Extract<ExportElementOutcome, { kind: 'vector' }>;
    expectTypeOf<Vector>().toEqualTypeOf<{
      readonly kind: 'vector';
      readonly nodeId: NodeId;
    }>();
  });

  it('an approximated outcome carries a degradation reason', () => {
    type Approximated = Extract<ExportElementOutcome, { kind: 'approximated' }>;
    expectTypeOf<Approximated>().toHaveProperty('reason');
    expectTypeOf<Approximated>().toHaveProperty('nodeId');
  });
});

describe('ExportError', () => {
  it('is a closed union including the two new first-class tags', () => {
    expectTypeOf<ExportError['kind']>().toEqualTypeOf<
      'cancelled' | 'resource-limit' | 'failed'
    >();
  });

  it('resource-limit is tagged by the ceiling it met', () => {
    expectTypeOf<ResourceLimitKind>().toEqualTypeOf<
      'bytes' | 'pixels' | 'sides' | 'time' | 'scene'
    >();
  });
});

describe('ExportResult', () => {
  it('is discriminated on ok: a failed result still exposes a report', () => {
    type Failed = Extract<ExportResult, { ok: false }>;
    expectTypeOf<Failed>().toHaveProperty('error');
    expectTypeOf<Failed>().toHaveProperty('report');
  });
});

describe('ExportTargetFormat + ExportDegradationCode', () => {
  it('formats are the four closed targets', () => {
    expectTypeOf<ExportTargetFormat>().toEqualTypeOf<
      'svg' | 'png' | 'jpg' | 'pdf'
    >();
  });

  it('degradation codes are a closed string-literal union (never bare string)', () => {
    expectTypeOf<ExportDegradationCode>().not.toEqualTypeOf<string>();
  });
});
