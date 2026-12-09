/**
 * Task 9d.1 — PURE metric reducers for the flip GATE harness (axes 2,3,4).
 *
 * The flip's go/no-go scorecard rests on four axes; axis 1 (SSIM parity) is the
 * 9c shadow harness. THIS module is the reducer math behind the OTHER three:
 *
 *   - Axis 2 — caret latency: input→caret-paint p50/p95/p99 (gate: p95 < 20ms).
 *   - Axis 4 — frame-pacing: the rAF inter-frame delta distribution (% < 16.7ms),
 *     the render-core Partial-RATIO carve-out (a Partial frame is render-core
 *     legitimately CONTINUING timesliced work, not a dropped frame — so it must
 *     NOT count against the pacing %), and the idle-frame count (render-on-demand
 *     discipline: 0 frames with no input).
 *   - Axis 3 — IME: functional pass/fail per path (CJK / dead-key / emoji),
 *     assembled in the harness; the reducer here only aggregates the verdicts.
 *
 * Everything here is PURE (no DOM, no Performance API, no Skia) so it can be
 * unit-tested against synthetic sample arrays that pin the percentile + bucket +
 * carve-out math — exactly the math a noisy browser run can't be trusted to
 * exercise deterministically. The browser harness (`FlipGateSpikeScreen`) feeds
 * these reducers REAL samples and assembles `window.__FLIP_GATE__`.
 */

/** A single frame's timing sample, as the browser harness records it. */
export interface FrameSample {
  /** Inter-frame delta (ms) since the previous rAF callback. */
  deltaMs: number;
  /**
   * render-core's `render()` outcome for this frame: `0` Full (schedule
   * drained), `1` Partial (timesliced — legitimately continuing), `-1` uninit,
   * or `null` if the frame ran no render-core render (for example a frame that
   * short-circuited). Drives the Partial-ratio carve-out.
   */
  frameType: number | null;
  /**
   * Variant snapshots re-baked this frame (render-core `instanceRebakes`,
   * 9b.11). Elevated rebakes/frame mean instances thrashing their snapshot
   * cache — surfaced in the pacing readout, NOT a gate threshold.
   */
  instanceRebakes: number;
  /**
   * Measured main-thread WORK of the frame's engine pass (ms): the TS-engine
   * stage total (`TsEngineTiming.totalMs` — serialize/viewport/chrome/presence/
   * background) + the wasm `core.render` call duration. This is the DIRECT
   * "does the work fit the frame budget" measure — inter-frame deltas can't
   * distinguish scheduler jitter from real work (pacing diagnosis 2026-07-03),
   * so the budget intent is gated on THIS number (p95 < FRAME_BUDGET_MS), not
   * on callback timestamps. Optional: older samples / non-instrumented frames.
   */
  workMs?: number;
}

/** Default frame-budget boundary (ms) — 60fps. A frame at/under this is on-time. */
export const FRAME_BUDGET_MS = 16.7;

/**
 * Vsync-jitter headroom for the ON-TIME classification (render-core audit,
 * flip-gate pacing diagnosis 2026-07-03; measured on a 60Hz Apple M1, hardware
 * Metal AND SwiftShader identically):
 *   - CONTROL (bare rAF loop, engine asleep, ZERO work): 49% of deltas already
 *     exceed a razor-sharp 16.7ms (p50=16.70, p99=17.7, max 18.4) — pure rAF
 *     callback jitter; the sharp gate is unpassable on 60Hz even with an empty
 *     main thread (it only ever passed on 120Hz, where deltas sit at ~8.3ms).
 *   - EDIT frames add a REAL 2–4ms callback slip (p99 20.6, max 21.4) — but
 *     ZERO deltas reach even 25ms, and 99/106 late callbacks are followed by a
 *     correspondingly SHORT one: the vsync train never drops a frame, so the
 *     user-visible cadence stays a locked 60fps.
 * The semantic this axis wants is "did we MISS a vsync": a missed vsync lands
 * at ~2 periods (~33ms). The standard dropped-frame boundary of 1.5× the
 * period (25ms) sits in the empty gap between the two measured populations
 * (max observed slip 21.4 ↔ missed vsync 33) — it tolerates clock jitter and
 * still catches every real 30fps-style stutter. The e2e gate ALSO asserts
 * deltaStats.p99 < the same boundary, so even the worst paced frames must stay
 * inside the vsync train — the intent ("nothing may blow the frame") is kept
 * sharp, not loosened.
 */
export const ON_TIME_VSYNC_HEADROOM = 1.5;

/** Axis-2 gate: caret input→paint p95 must be strictly under this (ms). */
export const CARET_P95_GATE_MS = 20;

/** Axis-4 gate: at least this FRACTION of (non-carve-out) frames must be on-time. */
export const PACING_PASS_RATIO = 0.95;

/**
 * B#7 — Partial-ratio ceiling. The Partial carve-out (a Partial frame is
 * timesliced work CONTINUING, not a dropped frame) is correct in isolation, but
 * exempting ALL Partial frames means a run that's mostly Partial DURING
 * interaction sails through pacing — even though the renderer never actually
 * finished a frame for the user. A run whose Partial fraction exceeds this
 * ceiling FAILS pacing: the carve-out is for the occasional tail of a timeslice,
 * not for a renderer that spends the whole interaction never reaching Full.
 */
export const PACING_PARTIAL_RATIO_CEILING = 0.5;

/**
 * B#7 — Partial-frame max-delta gate. A SINGLE Partial frame whose inter-frame
 * delta is at/over this is perceptible jank regardless of the overall ratio: a
 * 40ms+ frame is a visible hitch even if it's "legitimately" a long timeslice.
 * The carve-out keeps it out of the on-time %, but the worst Partial-frame delta
 * is gated separately so a low-ratio-but-janky run can't pass. 40ms ≈ 2.4 missed
 * 60fps budgets — the threshold above which a single frame reads as a stutter.
 */
export const PACING_PARTIAL_MAX_DELTA_MS = 40;

/**
 * The percentile of a sorted-ascending numeric sample, by the
 * nearest-rank method (Excel `PERCENTILE.INC` style, linear interpolation
 * between ranks). `p` is in [0, 1]. Returns `0` for an empty sample.
 *
 * Nearest-rank-with-interpolation is the standard for latency percentiles: it
 * never reports a value outside the observed range and degrades gracefully on
 * tiny samples (a 1-element sample reports that element for every percentile).
 */
export function percentile(samples: readonly number[], p: number): number {
  if (samples.length === 0) return 0;
  if (samples.length === 1) return samples[0]!;
  const sorted = [...samples].sort((a, b) => a - b);
  const clampedP = Math.min(1, Math.max(0, p));
  // Rank in [0, n-1] space; interpolate between the two straddling samples.
  const rank = clampedP * (sorted.length - 1);
  const lo = Math.floor(rank);
  const hi = Math.ceil(rank);
  if (lo === hi) return sorted[lo]!;
  const frac = rank - lo;
  return sorted[lo]! * (1 - frac) + sorted[hi]! * frac;
}

/** p50 / p95 / p99 + count + min/max of a latency sample (ms). */
export interface LatencyStats {
  count: number;
  p50: number;
  p95: number;
  p99: number;
  min: number;
  max: number;
  mean: number;
}

/** Reduce a latency sample (ms) to its p50/p95/p99 + min/max/mean. */
export function latencyStats(samples: readonly number[]): LatencyStats {
  if (samples.length === 0) {
    return { count: 0, p50: 0, p95: 0, p99: 0, min: 0, max: 0, mean: 0 };
  }
  let min = Infinity;
  let max = -Infinity;
  let sum = 0;
  for (const s of samples) {
    if (s < min) min = s;
    if (s > max) max = s;
    sum += s;
  }
  return {
    count: samples.length,
    p50: percentile(samples, 0.5),
    p95: percentile(samples, 0.95),
    p99: percentile(samples, 0.99),
    min,
    max,
    mean: sum / samples.length,
  };
}

/** The frame-pacing readout — the on-time %, the Partial carve-out, rebakes. */
export interface PacingStats {
  /** Total frames sampled. */
  totalFrames: number;
  /**
   * Frames render-core returned Partial (`frameType === 1`) — the carve-out.
   * These are EXCLUDED from the pacing denominator: a Partial frame is
   * timesliced work continuing, not jank.
   */
  partialFrames: number;
  /** `partialFrames / totalFrames` — reported separately so a long timeslice
   * doesn't read as dropped frames. */
  partialRatio: number;
  /** Frames counted toward the pacing % (total − Partial). */
  pacedFrames: number;
  /** Of `pacedFrames`, how many hit the next vsync — `deltaMs <= budgetMs × ON_TIME_VSYNC_HEADROOM`. */
  onTimeFrames: number;
  /** `onTimeFrames / pacedFrames` — the axis-4 number (1 when no paced frames). */
  onTimeRatio: number;
  /** p50/p95/p99 of the paced (non-Partial) inter-frame deltas (ms). */
  deltaStats: LatencyStats;
  /**
   * B#7 — the worst (max) inter-frame delta among the carved-out Partial frames
   * (ms; `0` when there are no Partial frames). A long Partial frame is
   * perceptible jank even though it's excluded from the on-time %, so this is
   * gated separately against {@link PACING_PARTIAL_MAX_DELTA_MS}.
   */
  maxPartialDeltaMs: number;
  /** p50/p95/p99 of the measured per-frame engine WORK (ms) — the direct
   * frame-budget gate (`workStats.p95 < FRAME_BUDGET_MS`); zeros when no
   * samples carried `workMs`. */
  workStats: LatencyStats;
  /** Max `instanceRebakes` seen on any single frame (cache-thrash signal). */
  maxInstanceRebakes: number;
  /** Total `instanceRebakes` across all sampled frames. */
  totalInstanceRebakes: number;
}

/**
 * Reduce per-frame samples to the pacing readout. The Partial-ratio carve-out is
 * the key correctness point: a render-core frame that returned Partial is
 * legitimately continuing a timesliced tile schedule, so its (possibly long)
 * inter-frame delta is NOT a dropped frame. Such frames are removed from BOTH the
 * on-time numerator and denominator, and reported separately as `partialRatio`.
 *
 * Frames whose `frameType` is `0` (Full), `-1` (uninit), or `null` (no
 * render-core render — e.g. an idle wake) ARE counted toward pacing: only an
 * explicit Partial (`1`) is carved out.
 */
export function pacingStats(
  samples: readonly FrameSample[],
  budgetMs: number = FRAME_BUDGET_MS,
): PacingStats {
  const total = samples.length;
  let partial = 0;
  let onTime = 0;
  let maxRebakes = 0;
  let totalRebakes = 0;
  let maxPartialDelta = 0;
  const pacedDeltas: number[] = [];
  const workSamples: number[] = [];
  for (const s of samples) {
    if (s.workMs !== undefined) workSamples.push(s.workMs);
    if (s.instanceRebakes > maxRebakes) maxRebakes = s.instanceRebakes;
    totalRebakes += s.instanceRebakes;
    if (s.frameType === 1) {
      // Partial — carve out: not a paced frame, not on-time, not dropped. We
      // still track the worst Partial delta (B#7) so a long Partial frame is
      // gated even though it's excluded from the on-time %.
      partial++;
      if (s.deltaMs > maxPartialDelta) maxPartialDelta = s.deltaMs;
      continue;
    }
    pacedDeltas.push(s.deltaMs);
    // On-time = hit the next vsync (within jitter headroom), NOT `<= budget`
    // razor-sharp — see ON_TIME_VSYNC_HEADROOM for the 60Hz-jitter rationale.
    if (s.deltaMs <= budgetMs * ON_TIME_VSYNC_HEADROOM) onTime++;
  }
  const paced = pacedDeltas.length;
  return {
    totalFrames: total,
    partialFrames: partial,
    partialRatio: total > 0 ? partial / total : 0,
    pacedFrames: paced,
    onTimeFrames: onTime,
    // A run with NO paced frames (all Partial, or empty) is vacuously on-time —
    // there's no evidence of jank to fail on.
    onTimeRatio: paced > 0 ? onTime / paced : 1,
    deltaStats: latencyStats(pacedDeltas),
    workStats: latencyStats(workSamples),
    maxPartialDeltaMs: maxPartialDelta,
    maxInstanceRebakes: maxRebakes,
    totalInstanceRebakes: totalRebakes,
  };
}

/** One LoAF (Long Animation Frame) entry the harness captured. */
export interface LoafEntry {
  /** The animation frame's total duration (ms). */
  durationMs: number;
  /** Total blocking time (ms) over the 50ms LoAF threshold. */
  blockingDurationMs: number;
}

/** A LoAF summary — count + worst + total blocking. */
export interface LoafStats {
  count: number;
  maxDurationMs: number;
  totalBlockingMs: number;
}

/** Reduce captured LoAF entries to count + worst-duration + total blocking. */
export function loafStats(entries: readonly LoafEntry[]): LoafStats {
  let maxDuration = 0;
  let totalBlocking = 0;
  for (const e of entries) {
    if (e.durationMs > maxDuration) maxDuration = e.durationMs;
    totalBlocking += e.blockingDurationMs;
  }
  return {
    count: entries.length,
    maxDurationMs: maxDuration,
    totalBlockingMs: totalBlocking,
  };
}

/** Per-IME-path functional verdict (axis 3). */
export interface ImePathResult {
  /** The path label: `'cjk'` / `'dead-key'` / `'emoji'`. */
  path: string;
  /**
   * Did the composition→doc→repaint PIPELINE succeed (committed string landed in
   * the doc AND render-core re-rasterized the changed tile)? This is the honest
   * meaning of `pass` (B#6): it asserts the pipeline, NOT that the right GLYPHS
   * drew. A tile re-rastering is "something repainted", which is true even when
   * render-core draws tofu for an unbundled script (the 9R-2 CJK finding) — so a
   * `pass` here must NOT be read as glyph-correctness. See `glyphChecked`.
   */
  pass: boolean;
  /** What was committed (for the scorecard's audit trail). */
  committed: string;
  /** What the path was expected to commit. */
  expected: string;
  /**
   * `true` when this path could ONLY be hand-verified (a real OS IME isn't
   * drivable headlessly) — the harness simulated the composition events. A
   * simulated PASS proves the composition→doc→repaint PIPELINE, not the OS IME.
   */
  simulated: boolean;
  /**
   * B#6 — `true` ONLY when GLYPH-CORRECTNESS was actually asserted (the painted ink
   * was verified to be the EXPECTED glyphs, not tofu / a wrong rasterization). A
   * headless harness cannot do this: `tilesRerastered > 0` proves "a tile
   * repainted", but render-core paints tofu for an unbundled script (no CJK font),
   * which re-rasters a tile just the same — so the pipeline `pass` is true while the
   * glyph is WRONG. Left `false` by the headless harness; the axis surfaces it so a
   * green pipeline-PASS never overstates as glyph-verified. A real font + OS-IME
   * hand-verify (or a future expected-glyph pixel oracle) sets it true.
   */
  glyphChecked: boolean;
}

/** The axis-3 IME verdict: every path's PIPELINE must pass. */
export interface ImeAxisResult {
  /**
   * Every path's composition→doc→repaint PIPELINE succeeded. This is NOT a
   * glyph-correctness claim (B#6) — see `glyphCorrectnessAsserted`.
   */
  pass: boolean;
  /**
   * `true` only when EVERY path also asserted glyph-correctness (no tofu blind
   * spot). When `false`, the axis is "composition-pipeline verified; glyph-
   * correctness NOT asserted (needs font + OS-IME hand-verify)" — the honest label
   * for a headless run, so the green pipeline checkmark doesn't imply the right
   * glyphs drew.
   */
  glyphCorrectnessAsserted: boolean;
  paths: ImePathResult[];
}

/**
 * Aggregate per-path IME results into the axis verdict. `pass` means every path's
 * PIPELINE succeeded; `glyphCorrectnessAsserted` is true only when every path also
 * verified the painted GLYPHS (B#6 — a headless run leaves this false, so a
 * pipeline-PASS is never mistaken for glyph-verified, even when render-core drew
 * tofu for an unbundled script).
 */
export function imeAxis(paths: readonly ImePathResult[]): ImeAxisResult {
  return {
    pass: paths.length > 0 && paths.every((p) => p.pass),
    glyphCorrectnessAsserted:
      paths.length > 0 && paths.every((p) => p.glyphChecked),
    paths: [...paths],
  };
}

/** The four-axis (here: three-axis) gate scorecard. */
export interface FlipGateScorecard {
  /** Axis 2 — caret input→paint latency. */
  caret: {
    pass: boolean;
    /** Whether the FIRST edit frame's caret was correct (first-frame correctness). */
    firstFrameCorrect: boolean;
    stats: LatencyStats;
    gateMs: number;
  };
  /** A separate gesture→paint latency readout (informational; not a gate). */
  gesture: {
    stats: LatencyStats;
  };
  /** Axis 4 — frame-pacing + idle discipline. */
  pacing: {
    pass: boolean;
    stats: PacingStats;
    loaf: LoafStats;
    /** Frames produced over the idle window — must be 0. */
    idleFrames: number;
    passRatioGate: number;
    /** B#7 — the Partial-fraction ceiling the run's `partialRatio` is gated against. */
    partialRatioCeiling: number;
    /** B#7 — the max-delta (ms) any single Partial frame is gated against. */
    partialMaxDeltaGateMs: number;
  };
  /** Axis 3 — IME functional matrix. */
  ime: ImeAxisResult;
  /** All measured axes pass. */
  pass: boolean;
}

/** Inputs the harness hands the scorecard assembler. */
export interface ScorecardInput {
  caretLatencies: readonly number[];
  /** First-frame correctness flag from the harness's first-edit probe. */
  caretFirstFrameCorrect: boolean;
  gestureLatencies: readonly number[];
  frames: readonly FrameSample[];
  loaf: readonly LoafEntry[];
  /** Frames produced during the no-input idle window (axis-4 idle test). */
  idleFrames: number;
  imePaths: readonly ImePathResult[];
  budgetMs?: number;
}

/**
 * Assemble the full gate scorecard from raw harness samples. Each axis applies
 * its threshold:
 *   - caret: p95 < {@link CARET_P95_GATE_MS} AND first-frame correct.
 *   - pacing: on-time ratio ≥ {@link PACING_PASS_RATIO} (Partial carved out) AND
 *     idle frames === 0 AND (B#7) Partial ratio ≤
 *     {@link PACING_PARTIAL_RATIO_CEILING} AND worst Partial-frame delta &lt;
 *     {@link PACING_PARTIAL_MAX_DELTA_MS}.
 *   - ime: every path passed.
 * The top-level `pass` is the AND of all three.
 */
export function assembleScorecard(input: ScorecardInput): FlipGateScorecard {
  const budgetMs = input.budgetMs ?? FRAME_BUDGET_MS;

  const caretStats = latencyStats(input.caretLatencies);
  const caretPass =
    caretStats.count > 0 &&
    caretStats.p95 < CARET_P95_GATE_MS &&
    input.caretFirstFrameCorrect;

  const pacing = pacingStats(input.frames, budgetMs);
  const pacingPass =
    pacing.pacedFrames > 0 &&
    pacing.onTimeRatio >= PACING_PASS_RATIO &&
    input.idleFrames === 0 &&
    // B#7 — the Partial carve-out can't be a blanket exemption: a mostly-Partial
    // interaction (the renderer never reaching Full) and a single perceptibly-long
    // Partial frame are both jank the on-time % alone wouldn't catch.
    pacing.partialRatio <= PACING_PARTIAL_RATIO_CEILING &&
    pacing.maxPartialDeltaMs < PACING_PARTIAL_MAX_DELTA_MS;

  const ime = imeAxis(input.imePaths);

  return {
    caret: {
      pass: caretPass,
      firstFrameCorrect: input.caretFirstFrameCorrect,
      stats: caretStats,
      gateMs: CARET_P95_GATE_MS,
    },
    gesture: { stats: latencyStats(input.gestureLatencies) },
    pacing: {
      pass: pacingPass,
      stats: pacing,
      loaf: loafStats(input.loaf),
      idleFrames: input.idleFrames,
      passRatioGate: PACING_PASS_RATIO,
      partialRatioCeiling: PACING_PARTIAL_RATIO_CEILING,
      partialMaxDeltaGateMs: PACING_PARTIAL_MAX_DELTA_MS,
    },
    ime,
    pass: caretPass && pacingPass && ime.pass,
  };
}
