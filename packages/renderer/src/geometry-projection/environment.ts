import type { BaseNode } from '@repo/engine/nodes';
import type { UnwrappedRun } from '../shapes/text/wrap';
import type { GeometryStage } from '../systems/sceneGeometry/types';
import type {
  TextMeasurementAdmission,
} from '../text-metrics/types';

export interface GeometryInputDiagnostic {
  readonly code: string;
  readonly path: string;
}

/** Invalid authored/canonical data; projection must expose no provisional plan. */
export class GeometryInvalidInputError extends Error {
  readonly diagnostics: readonly GeometryInputDiagnostic[];

  constructor(diagnostics: readonly GeometryInputDiagnostic[]) {
    super("scene geometry input is invalid");
    this.name = "GeometryInvalidInputError";
    this.diagnostics = diagnostics;
  }
}

/** Required local geometry was absent from an otherwise closed snapshot. */
export class GeometryMissingBoundsError extends Error {
  readonly nodeId: string;

  constructor(nodeId: string) {
    super(`scene geometry bounds are missing: ${nodeId}`);
    this.name = "GeometryMissingBoundsError";
    this.nodeId = nodeId;
  }
}

/** A runtime dependency is not ready; geometry must remain at its last commit. */
export class GeometryResourcePendingError extends Error {
  readonly resourceKey: string;

  constructor(
    resourceKey: string,
    message = `geometry resource is pending: ${resourceKey}`,
  ) {
    super(message);
    this.name = "GeometryResourcePendingError";
    this.resourceKey = resourceKey;
  }
}

/** Minimal text-measurement surface used by the pure layout pipeline. */
export interface TextMeasureContext {
  font: string;
  measureText(text: string): {
    readonly width: number;
    readonly fontBoundingBoxAscent?: number;
    readonly fontBoundingBoxDescent?: number;
    readonly actualBoundingBoxAscent?: number;
    readonly actualBoundingBoxDescent?: number;
  };
}
/** Deterministic layout profile used by explicit scene-geometry projection. */
export interface GeometryProjectionEnvironment {
  /**
   * Text measurer for the in-thread position pipeline. Text sizing uses the
   * separately supplied canonical metrics provider.
   */
  readonly createMeasureContext: () => TextMeasureContext;
  /** Font-coverage split for the in-thread pipeline; same standing as above. */
  readonly resolveFontCoverageFallback: (
    runs: readonly UnwrappedRun[],
  ) => readonly UnwrappedRun[];
  /** Grapheme segmentation for the in-thread pipeline; same standing as above. */
  readonly segmentGraphemes: (text: string) => readonly number[];
  /**
   * Where a text node's first baseline sits below the top of its box.
   *
   * The editor canvas answers this from its canonical metrics provider (see
   * `systems/autoLayoutBaseline.ts`); an explicit environment names its own
   * oracle instead, because the answer is part of a hashed, reproducible
   * projection profile.
   */
  readonly resolveAutoLayoutBaseline: (
    node: BaseNode,
    admission: TextMeasurementAdmission,
  ) => number | null | undefined;
  readonly compareCodeUnits: (left: string, right: string) => number;
  readonly createStages: (
    environment: GeometryProjectionEnvironment,
  ) => readonly GeometryStage[];
}
