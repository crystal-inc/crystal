// packages/renderer/src/core/frameTiming.ts
//
// The shared vocabulary for "how long one NAMED piece of a frame took". Two
// layers speak it and neither owns it: the systems layer, which brackets each
// registered system (and the geometry fixpoint's stages), and the render-core
// shell, which assembles them into the per-frame profiler sample. It lives here
// so the systems layer never has to import from the render-core integration
// boundary to describe its own cost.

/**
 * One named sub-stage of a frame's TypeScript work, in milliseconds.
 *
 * NAMED, and a list rather than a fixed record, because the set is not fixed:
 * systems are registered by the composition root, and a stage list that had to
 * be declared in advance would quietly stop covering the frame the first time
 * someone registered a system nobody updated the type for. A list cannot drift
 * out of date — an unnamed stage is one that did not run.
 */
export interface StageTiming {
  /** The system's or stage's registered name. */
  readonly name: string;
  /** Wall time it took this frame (ms). */
  readonly ms: number;
}

/** The empty stage list — shared so an unmeasured frame allocates nothing. */
export const NO_STAGE_TIMINGS: readonly StageTiming[] = Object.freeze([]);

/** Σ of a stage list's milliseconds. */
export function totalStageMs(stages: readonly StageTiming[]): number {
  let total = 0;
  for (const stage of stages) total += stage.ms;
  return total;
}
