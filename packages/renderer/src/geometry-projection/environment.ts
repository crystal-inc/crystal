import type { BaseNode } from "@repo/engine/nodes";
import type { UnwrappedRun } from "../shapes/text/wrap";
import type { GeometryStage } from "../systems/sceneGeometry/types";
import type { TextLayoutMetricsProvider } from "../text-metrics/types";

/** Minimal text-measurement surface used by the pure layout pipeline. */
export interface TextMeasureContext {
  font: string;
  measureText(text: string): { readonly width: number };
}
/**
 * Every runtime-sensitive input used by explicit scene-geometry projection.
 * Callers that omit it retain the renderer's compatibility behavior.
 */
export interface GeometryProjectionEnvironment {
  readonly createMeasureContext: () => TextMeasureContext;
  readonly resolveFontCoverageFallback: (
    runs: readonly UnwrappedRun[],
  ) => readonly UnwrappedRun[];
  readonly segmentGraphemes: (text: string) => readonly number[];
  readonly resolveAutoLayoutBaseline: (
    node: BaseNode,
  ) => number | null | undefined;
  readonly compareCodeUnits: (left: string, right: string) => number;
  readonly createStages: (
    environment: GeometryProjectionEnvironment,
  ) => readonly GeometryStage[];
  /**
   * The canonical deep text-layout metrics seam (sizing only — see
   * `text-metrics/types.ts` and `createFontTableTextLayoutMetricsProvider` in
   * `./fontTableMeasure.ts`). Required, not optional: every explicit
   * projection environment must name an authority for text intrinsic sizing,
   * the same way it must name one for grapheme segmentation or font-coverage
   * fallback. Production installs the canonical render-core-backed provider;
   * tests install a deterministic fixture at the same seam.
   */
  readonly textLayoutMetrics: TextLayoutMetricsProvider;
}
