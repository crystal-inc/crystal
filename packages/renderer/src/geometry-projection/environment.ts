import type { BaseNode } from '@repo/engine/nodes';
import type { UnwrappedRun } from '../shapes/text/wrap';
import type { GeometryStage } from '../systems/sceneGeometry/types';
import type {
  TextMeasurementAdmission,
} from '../text-metrics/types';

/** Minimal text-measurement surface used by the pure layout pipeline. */
export interface TextMeasureContext {
  font: string;
  measureText(text: string): { readonly width: number };
}
/** Deterministic layout profile used by explicit scene-geometry projection. */
export interface GeometryProjectionEnvironment {
  /**
   * The in-thread `layoutTextDoc` pipeline's text measurer.
   *
   * **Narrowed by CRY-165.** No text is SIZED through this any more — the
   * projection receives that canonical render-core authority separately. This
   * survives because an environment may name an in-thread baseline oracle
   * (`resolveTextFirstLineBaseline`), and that oracle lays the document out;
   * the one production caller doing so is the offline candidate scorer, which
   * has font tables and neither a DOM nor a render-core. Its measurement
   * profile is hashed into the environment identity, so what measured a stored
   * result travels with it.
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
