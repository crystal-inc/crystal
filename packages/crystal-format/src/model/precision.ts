import { isTextLayoutFormat } from '@repo/engine/nodes';

/** Pixel requests observe every rounded number. Geometry requests observe only
 * rounding that can move measured layout. */
export type ProjectionPrecision = 'exact' | 'geometry';

/** Which rounded values a projection reports, and to whom. */
export interface PrecisionPolicy {
  readonly precision: ProjectionPrecision;
  /** The loss callback for a node attribute (`geometryNeutral` from the attribute table). */
  forAttr(geometryNeutral: boolean | undefined): (() => void) | undefined;
  /** The loss callback for a text mark type or block attribute. */
  forTextFormat(key: string): (() => void) | undefined;
}

export function precisionPolicy(
  onPrecisionLoss?: () => void,
  precision: ProjectionPrecision = 'exact',
): PrecisionPolicy {
  const geometry = precision === 'geometry';
  return {
    precision,
    forAttr: (neutral) => (geometry && neutral ? undefined : onPrecisionLoss),
    forTextFormat: (key) =>
      geometry && !isTextLayoutFormat(key) ? undefined : onPrecisionLoss,
  };
}

/** Observes nothing: printing and diffing stay exact without reporting. */
export const SILENT_PRECISION: PrecisionPolicy = precisionPolicy();
