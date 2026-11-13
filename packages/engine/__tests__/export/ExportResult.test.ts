import { describe, it, expect } from 'vitest';
import {
  approximatedOutcome,
  createExportReportBuilder,
  degradation,
  exportError,
  exportMatrixCell,
  exportOk,
  omittedOutcome,
  rasterizedOutcome,
  vectorOutcome,
  EXPORT_DEGRADATION_CODES,
  EXPORT_FEATURES,
  EXPORT_FEATURE_MATRIX,
  type ExportDegradationCode,
  type ExportElementOutcome,
  type ExportError,
  type ExportMatrixOutcome,
  type ExportResult,
} from '@repo/engine/export';

/** Local exhaustiveness helper — the compile-time proof a union is closed. If a
 *  member is added to `ExportElementOutcome`/`ExportError` without a matching
 *  branch, the `never` operand fails to typecheck and the build breaks. */
function assertNever(x: never): never {
  throw new Error(`unhandled case: ${x as unknown as string}`);
}

describe('ExportElementOutcome', () => {
  it('is a closed union — every kind is handled (assertNever proves it)', () => {
    const describeOutcome = (o: ExportElementOutcome): string => {
      switch (o.kind) {
        case 'vector':
          return `vector:${o.nodeId}`;
        case 'rasterized':
          return `rasterized:${o.nodeId}:${o.reason.code}`;
        case 'approximated':
          return `approximated:${o.nodeId}:${o.reason.code}`;
        case 'omitted':
          return `omitted:${o.nodeId}:${o.reason.code}`;
        default:
          return assertNever(o);
      }
    };

    expect(describeOutcome(vectorOutcome('n1'))).toBe('vector:n1');
    expect(
      describeOutcome(rasterizedOutcome('n2', degradation('angular-gradient-flattened'))),
    ).toBe('rasterized:n2:angular-gradient-flattened');
    expect(
      describeOutcome(approximatedOutcome('n4', degradation('stroke-alignment-approximated'))),
    ).toBe('approximated:n4:stroke-alignment-approximated');
    expect(describeOutcome(omittedOutcome('n3', degradation('unsupported-node')))).toBe(
      'omitted:n3:unsupported-node',
    );
  });

  it('a vector outcome carries no degradation reason; rasterized/approximated/omitted always do', () => {
    const v = vectorOutcome('a');
    expect('reason' in v).toBe(false);

    const r = rasterizedOutcome('b', degradation('effect-rasterized', 'drop shadow baked'));
    expect(r.kind).toBe('rasterized');
    expect(r.reason.code).toBe('effect-rasterized');
    expect(r.reason.detail).toBe('drop shadow baked');

    const o = omittedOutcome('c', degradation('backdrop-unsupported'));
    expect(o.reason.code).toBe('backdrop-unsupported');
    expect(o.reason.detail).toBeUndefined();
  });

  it('an approximated outcome is a still-drawn lossy substitute carrying its reason', () => {
    const a = approximatedOutcome('sq', degradation('squircle-approximated', 'smoothing as rounded'));
    expect(a.kind).toBe('approximated');
    expect(a.nodeId).toBe('sq');
    expect(a.reason.code).toBe('squircle-approximated');
    expect(a.reason.detail).toBe('smoothing as rounded');
  });
});

describe('ExportError', () => {
  it('is a closed union — cancelled / resource-limit / failed are all handled', () => {
    const describeError = (e: ExportError): string => {
      switch (e.kind) {
        case 'cancelled':
          return 'cancelled';
        case 'resource-limit':
          return `resource-limit:${e.limit}`;
        case 'failed':
          return `failed:${e.detail ?? ''}`;
        default:
          return assertNever(e);
      }
    };

    expect(describeError({ kind: 'cancelled' })).toBe('cancelled');
    expect(describeError({ kind: 'resource-limit', limit: 'bytes' })).toBe('resource-limit:bytes');
    expect(describeError({ kind: 'resource-limit', limit: 'pixels' })).toBe('resource-limit:pixels');
    expect(describeError({ kind: 'resource-limit', limit: 'time' })).toBe('resource-limit:time');
    expect(describeError({ kind: 'resource-limit', limit: 'scene' })).toBe('resource-limit:scene');
    expect(describeError({ kind: 'failed', detail: 'encoder trap' })).toBe('failed:encoder trap');
  });

  it('constructs the two brand-new error tags cancelled + resource-limit explicitly', () => {
    const cancelled: ExportError = { kind: 'cancelled' };
    expect(cancelled.kind).toBe('cancelled');

    const limit: ExportError = { kind: 'resource-limit', limit: 'pixels', detail: '> maxPixels' };
    expect(limit).toEqual({ kind: 'resource-limit', limit: 'pixels', detail: '> maxPixels' });
  });
});

describe('EXPORT_DEGRADATION_CODES', () => {
  it('lists every closed degradation code exactly once', () => {
    const expected: ExportDegradationCode[] = [
      'angular-gradient-flattened',
      'diamond-gradient-flattened',
      'stroke-alignment-approximated',
      'squircle-approximated',
      'blend-mode-unsupported',
      'backdrop-unsupported',
      'arrowhead-unsupported',
      'image-attributes-dropped',
      'text-unpositioned',
      'effect-rasterized',
      'effect-rasterization-failed',
      'effect-property-unsupported',
      'gradient-transform-approximated',
      'stroke-gradient-flattened',
      'image-asset-missing',
      'image-budget-rejected',
      'instance-not-vectorized',
      'instance-rasterized',
      'text-outlines-deferred',
      'unconverted-glyphs',
      'program-unsupported',
      'unsupported-node',
    ];
    expect([...EXPORT_DEGRADATION_CODES].sort()).toEqual([...expected].sort());
    expect(new Set(EXPORT_DEGRADATION_CODES).size).toBe(EXPORT_DEGRADATION_CODES.length);
  });
});

describe('ExportReport ordering', () => {
  const sequence: ExportElementOutcome[] = [
    vectorOutcome('a'),
    omittedOutcome('b', degradation('backdrop-unsupported')),
    rasterizedOutcome('c', degradation('effect-rasterized')),
    vectorOutcome('d'),
  ];

  it('preserves insertion (scene-traversal) order', () => {
    const builder = createExportReportBuilder();
    for (const outcome of sequence) builder.add(outcome);
    const report = builder.build();
    expect(report.outcomes.map((o) => o.nodeId)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('two builds from the same sequence are deep-equal (deterministic order)', () => {
    const b1 = createExportReportBuilder();
    const b2 = createExportReportBuilder();
    for (const outcome of sequence) {
      b1.add(outcome);
      b2.add(outcome);
    }
    expect(b1.build()).toEqual(b2.build());
  });

  it('a built report is independent of later adds to the same builder', () => {
    const builder = createExportReportBuilder();
    builder.add(vectorOutcome('a'));
    const first = builder.build();
    builder.add(vectorOutcome('b'));
    expect(first.outcomes.map((o) => o.nodeId)).toEqual(['a']);
  });
});

describe('ExportResult', () => {
  const report = createExportReportBuilder().add(vectorOutcome('a')).build();

  it('an ok result carries bytes + the report', () => {
    const bytes = new Uint8Array([1, 2, 3]);
    const result: ExportResult = exportOk(bytes, report);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.bytes).toBe(bytes);
      expect(result.report).toBe(report);
    }
  });

  it('a failed export STILL carries the partial report alongside the error', () => {
    const result: ExportResult = exportError({ kind: 'cancelled' }, report);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.kind).toBe('cancelled');
      expect(result.report).toBe(report);
    }
  });
});

describe('EXPORT_FEATURE_MATRIX', () => {
  it('svg flattens an angular gradient as a degradation (rasterized|omitted) with the angular reason', () => {
    const cell = exportMatrixCell('svg', 'angular-gradient');
    expect(cell.kind === 'rasterized' || cell.kind === 'omitted').toBe(true);
    if (cell.kind !== 'vector') expect(cell.reason).toBe('angular-gradient-flattened');
  });

  it('pdf flattens a diamond gradient and reports the diamond reason', () => {
    const cell = exportMatrixCell('pdf', 'diamond-gradient');
    expect(cell.kind === 'rasterized' || cell.kind === 'omitted').toBe(true);
    if (cell.kind !== 'vector') expect(cell.reason).toBe('diamond-gradient-flattened');
  });

  it('a raster export (png/jpg) renders every feature faithfully (vector, no degradation)', () => {
    for (const feature of EXPORT_FEATURES) {
      expect(exportMatrixCell('png', feature)).toEqual({ kind: 'vector' } as ExportMatrixOutcome);
      expect(exportMatrixCell('jpg', feature)).toEqual({ kind: 'vector' } as ExportMatrixOutcome);
    }
  });

  it('pdf approximates an inside/outside stroke as a centered stroke (not native vector)', () => {
    // The PDF emitter draws a non-center stroke CENTERED and records
    // `stroke-alignment-approximated` (it does not emit a border-region path),
    // so the cell is `approximated`, matching the emitter + the SVG cell — NOT
    // faithful `vector`. (Corrected: the prior `vector` claim over-stated PDF fidelity.)
    expect(exportMatrixCell('pdf', 'inside-outside-stroke')).toEqual({
      kind: 'approximated',
      reason: 'stroke-alignment-approximated',
    });
  });

  it('svg draws an inside/outside stroke as an APPROXIMATED (still-drawn, centered) outcome', () => {
    expect(exportMatrixCell('svg', 'inside-outside-stroke')).toEqual({
      kind: 'approximated',
      reason: 'stroke-alignment-approximated',
    });
  });

  it('svg draws corner smoothing (squircle) as an APPROXIMATED (still-drawn, rounded) outcome', () => {
    expect(exportMatrixCell('svg', 'corner-smoothing')).toEqual({
      kind: 'approximated',
      reason: 'squircle-approximated',
    });
  });

  it('svg OMITS an angular/diamond gradient — the serializer drops it (no vector equivalent, cannot bake)', () => {
    expect(exportMatrixCell('svg', 'angular-gradient')).toEqual({
      kind: 'omitted',
      reason: 'angular-gradient-flattened',
    });
    expect(exportMatrixCell('svg', 'diamond-gradient')).toEqual({
      kind: 'omitted',
      reason: 'diamond-gradient-flattened',
    });
  });

  it('svg OMITS an unapplied blend mode and dropped image adjustments', () => {
    expect(exportMatrixCell('svg', 'blend-mode')).toEqual({
      kind: 'omitted',
      reason: 'blend-mode-unsupported',
    });
    expect(exportMatrixCell('svg', 'image-adjustments')).toEqual({
      kind: 'omitted',
      reason: 'image-attributes-dropped',
    });
  });

  it('svg cannot represent a background (backdrop) blur — it is omitted with backdrop-unsupported', () => {
    expect(exportMatrixCell('svg', 'background-blur')).toEqual({
      kind: 'omitted',
      reason: 'backdrop-unsupported',
    });
  });

  it('is total: every (format × feature) cell is present and internally consistent', () => {
    const codes = new Set<ExportDegradationCode>(EXPORT_DEGRADATION_CODES);
    for (const format of ['svg', 'png', 'jpg', 'pdf'] as const) {
      for (const feature of EXPORT_FEATURES) {
        const cell = EXPORT_FEATURE_MATRIX[format][feature];
        expect(cell).toBeDefined();
        if (cell.kind === 'vector') {
          // a faithful cell carries no reason
          expect('reason' in cell).toBe(false);
        } else {
          // any degradation names a valid closed reason code
          expect(codes.has(cell.reason)).toBe(true);
        }
      }
    }
  });
});
