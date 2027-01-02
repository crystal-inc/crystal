// Statistics for the desktop measurement protocol (plan §6C).
//
// Sources:
//  - Quantiles: Hyndman & Fan (1996), "Sample Quantiles in Statistical
//    Packages", The American Statistician 50(4):361–365; type 7 (R's default):
//    Shared with the editor and native queue reports through @repo/shared/quantile.
//  - Clustered data: inputs within one turn share its process state, GC and
//    timer phase, so they are not independent. Field & Welsh (2007),
//    "Bootstrapping clustered data", JRSS B 69(3):369–390, and Davison &
//    Hinkley (1997) §3.8: resample whole clusters (turns) with replacement,
//    stratified by arm, and take the percentile interval (Efron & Tibshirani
//    1993, ch. 13) of the statistic.

import { sortedQuantile } from '@repo/shared/quantile';

/** Type-7 quantile of `values` (any order), `p` in [0, 1]. */
export function quantile7(values, p) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sortedQuantile(sorted, p);
}

/** mulberry32: a small deterministic PRNG so a reported seed reproduces the CI. */
export function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pool = (clusters) => clusters.flat();

/**
 * Cluster bootstrap of `statistic(pooledA, pooledB)`: each replicate draws
 * |A| turns from A and |B| turns from B with replacement.
 */
export function clusterBootstrap(
  a,
  b,
  statistic,
  { reps = 2000, seed = 1, level = 0.95 } = {},
) {
  const estimate = statistic(pool(a), pool(b));
  if (!a.length || !b.length || estimate === null)
    return { estimate, lower: null, upper: null, reps, seed };
  const random = seededRandom(seed);
  const draw = (clusters) =>
    Array.from(
      { length: clusters.length },
      () => clusters[Math.floor(random() * clusters.length)],
    );
  const replicates = [];
  for (let rep = 0; rep < reps; rep++) {
    const value = statistic(pool(draw(a)), pool(draw(b)));
    if (value !== null) replicates.push(value);
  }
  const tail = (1 - level) / 2;
  return {
    estimate,
    lower: quantile7(replicates, tail),
    upper: quantile7(replicates, 1 - tail),
    reps,
    seed,
  };
}

export const deltaQuantile = (p) => (a, b) => {
  const qa = quantile7(a, p);
  const qb = quantile7(b, p);
  return qa === null || qb === null ? null : qb - qa;
};

/**
 * M2: frames presented after an input reached the screen's clock that do not
 * contain it. The latest possible input time includes JS clock precision.
 * With ticketed presentations this counts only observed stale frames. A v1
 * receipt has no composition and cannot establish a zero.
 */
export function staleFramesPerInput(inputs, presentations) {
  if (
    !Array.isArray(inputs) ||
    !inputs.length ||
    !Array.isArray(presentations) ||
    !presentations.length
  )
    return null;
  const byId = new Map();
  for (const frame of presentations) {
    if (
      !Number.isSafeInteger(frame?.frameId) ||
      frame.frameId < 1 ||
      byId.has(frame.frameId) ||
      !Number.isFinite(frame.presentedAtMs) ||
      frame.presentedAtMs < 0 ||
      !Number.isSafeInteger(frame.containedInputSeq) ||
      frame.containedInputSeq < 0
    )
      return null;
    byId.set(frame.frameId, frame);
  }
  const frames = [...presentations].sort(
    (a, b) => a.presentedAtMs - b.presentedAtMs || a.frameId - b.frameId,
  );
  const counts = [];
  for (const { inputSeq, frameId, latestNativeInputMs } of inputs) {
    const receipt = byId.get(frameId);
    if (
      !Number.isSafeInteger(inputSeq) ||
      inputSeq < 1 ||
      !Number.isFinite(latestNativeInputMs) ||
      !receipt ||
      receipt.containedInputSeq < inputSeq
    )
      return null;
    let stale = 0;
    for (const frame of frames) {
      if (frame.containedInputSeq >= inputSeq) break;
      if (frame.presentedAtMs > latestNativeInputMs) stale++;
    }
    counts.push(stale);
  }
  return counts;
}

export function presentationSummary(presentation) {
  const records = presentation?.presentations;
  const demand = {};
  for (const frame of Array.isArray(records) ? records : []) {
    const known = frame?.demand;
    const name =
      known === null
        ? 'readback'
        : ['fresh', 'clock', 'continuation'].includes(known)
          ? known
          : 'unknown';
    demand[name] = (demand[name] ?? 0) + 1;
  }
  const coverage = presentation?.presentationCoverage;
  const active = presentation?.duringAgent;
  const offset = presentation?.clockOffset;
  const calibrated =
    Number.isFinite(offset?.lower) &&
    Number.isFinite(offset?.upper) &&
    offset.lower <= offset.upper;
  const counts =
    (coverage === 'all' || coverage === 'ticketed') &&
    calibrated &&
    active?.inconsistent === 0
      ? staleFramesPerInput(active.raw, records)
      : null;
  return { coverage, demand, counts };
}

const maxOf = (values) => {
  const known = values.filter((v) => typeof v === 'number');
  return known.length ? Math.max(...known) : null;
};
const mean = (values) =>
  values.length ? values.reduce((sum, v) => sum + v, 0) / values.length : null;

/** Owner-to-approve thresholds from plan §6C. `writeLatenessP95` is a factor of T. */
export const THRESHOLDS = {
  byPeriod: {
    750: { deltaP95Ms: 8, deltaCiUpperMs: 16 },
    250: { deltaP95Ms: 16 },
  },
  p99Ms: 50,
  aaDeltaP95Ms: 4,
  staleMedian: 0,
  staleP95: 1,
  staleMeanIncrease: 0.1,
  writeLatenessP95OfPeriod: 1,
  minInputsPerArm: 300,
  minTurnsPerArm: 10,
  minProcesses: 3,
};

export const EXIT = { pass: 0, threshold: 1, invalid: 2 };

/** Reduce one turn (a step of the report) to the values the protocol needs. */
export function turnSample(step, mutation) {
  const active = step?.summary?.inputPresentation?.duringAgent;
  const presentation = presentationSummary(step?.summary?.inputPresentation);
  const raw = active?.raw ?? [];
  const legStarts = new Set(mutation?.legStarts ?? []);
  const writes = mutation?.writes ?? [];
  const timerGaps = step?.summary?.timer?.gaps;
  const drawable = Object.entries(step?.summary?.engine?.fields ?? {}).find(
    ([name]) => name.endsWith('presentToPresentMs'),
  )?.[1];
  return {
    lower: raw.map((r) => r.lower),
    upper: raw.map((r) => r.upper),
    firstOfLeg: raw.filter((r) => legStarts.has(r.inputMs)).map((r) => r.upper),
    stale: presentation.counts,
    coverage: presentation.coverage,
    inconsistent: active?.inconsistent ?? 0,
    outstanding: step?.summary?.inputPresentation?.outstanding ?? null,
    lateness: writes
      .map((w) => w.latenessMs)
      .filter((v) => typeof v === 'number'),
    backlog: writes.map((w) => w.backlog),
    unfinishedWrites: writes.filter((w) => w.finishedAt === undefined).length,
    drawableGapP95: drawable?.p95 ?? null,
    drawableGapMax: drawable?.max ?? null,
    longTasks: timerGaps ? { p95: timerGaps.p95, max: timerGaps.max } : null,
    failed: Boolean(step?.failure),
  };
}

function armSummary(turns, period) {
  const all = (key) => turns.flatMap((t) => t[key] ?? []);
  const stale =
    turns.length && turns.every((t) => t.stale !== null) ? all('stale') : null;
  return {
    turns: turns.length,
    inputs: all('upper').length,
    p50: {
      lower: quantile7(all('lower'), 0.5),
      upper: quantile7(all('upper'), 0.5),
    },
    p95: {
      lower: quantile7(all('lower'), 0.95),
      upper: quantile7(all('upper'), 0.95),
    },
    p99: {
      lower: quantile7(all('lower'), 0.99),
      upper: quantile7(all('upper'), 0.99),
    },
    firstOfLegP95Upper: quantile7(all('firstOfLeg'), 0.95),
    allPresentations:
      turns.length > 0 && turns.every((t) => t.coverage === 'all'),
    stale: stale
      ? {
          median: quantile7(stale, 0.5),
          p95: quantile7(stale, 0.95),
          mean: mean(stale),
        }
      : null,
    inconsistent: turns.reduce((sum, t) => sum + t.inconsistent, 0),
    outstanding: turns.reduce((sum, t) => sum + (t.outstanding ?? 0), 0),
    writeLatenessP95: quantile7(all('lateness'), 0.95),
    writeLatenessMax: maxOf(all('lateness')),
    backlogMax: maxOf(all('backlog')),
    unfinishedWrites: turns.reduce((sum, t) => sum + t.unfinishedWrites, 0),
    drawableGapMax: maxOf(turns.map((t) => t.drawableGapMax)),
    longTaskMax: maxOf(turns.map((t) => t.longTasks?.max)),
    period,
  };
}

/**
 * Evaluate a protocol report: one comparison per (period, gesture) of the
 * `agent` arm against the `plain` arm, plus validity and threshold checks.
 */
export function evaluateProtocol(report, { reps = 2000 } = {}) {
  const protocol = report.protocol;
  const seed = protocol.seed;
  const mutations = report.agentMutations ?? {};
  const steps = new Map((report.steps ?? []).map((step) => [step.label, step]));
  const rejectedBlocks = protocol.blocks
    .filter((block) => !block.loadGate?.passed)
    .map((block) => block.index);
  const processes = new Set(
    protocol.blocks
      .filter((b) => b.loadGate?.passed)
      .map((block) => block.process),
  ).size;
  const comparisons = [];
  const invalid = [];
  const failed = [];
  const groups = new Map();
  for (const block of protocol.blocks) {
    if (!block.loadGate?.passed) continue;
    for (const turn of block.turns) {
      const key = `${turn.periodMs}|${turn.gesture}`;
      if (!groups.has(key))
        groups.set(key, {
          periodMs: turn.periodMs,
          gesture: turn.gesture,
          agent: [],
          plain: [],
          aa: [[], []],
        });
      const group = groups.get(key);
      const step = steps.get(turn.label);
      // A failed or missing turn is reported, never silently dropped.
      if (!step || step.failure)
        invalid.push(`turn ${turn.label} ${step ? 'failed' : 'missing'}`);
      const sample = turnSample(step, mutations[turn.label]);
      group[turn.arm].push(sample);
      // A/A control: the two baseline turns of each block, first vs second.
      if (turn.arm === 'plain') group.aa[turn.aaSlot].push(sample);
    }
  }
  if (rejectedBlocks.length)
    invalid.push(
      `blocks rejected by the load gate: ${rejectedBlocks.join(', ')}`,
    );
  if (processes < THRESHOLDS.minProcesses)
    invalid.push(`fresh processes ${processes} < ${THRESHOLDS.minProcesses}`);
  let index = 0;
  for (const group of groups.values()) {
    const { periodMs, gesture } = group;
    const name = `T=${periodMs} ${gesture}`;
    const arms = {
      agent: armSummary(group.agent, periodMs),
      plain: armSummary(group.plain, periodMs),
    };
    const clusters = (arm, bound) => group[arm].map((t) => t[bound]);
    const bootstrap = (bound, salt) =>
      clusterBootstrap(
        clusters('plain', bound),
        clusters('agent', bound),
        deltaQuantile(0.95),
        { reps, seed: seed + salt },
      );
    const delta = {
      lower: bootstrap('lower', 2 * index),
      upper: bootstrap('upper', 2 * index + 1),
    };
    const aaDelta = (bound) =>
      deltaQuantile(0.95)(
        group.aa[0].flatMap((t) => t[bound]),
        group.aa[1].flatMap((t) => t[bound]),
      );
    const aa = Math.max(
      Math.abs(aaDelta('lower') ?? Infinity),
      Math.abs(aaDelta('upper') ?? Infinity),
    );
    index++;
    for (const [arm, summary] of Object.entries(arms)) {
      if (summary.inputs < THRESHOLDS.minInputsPerArm)
        invalid.push(
          `${name} ${arm}: ${summary.inputs} inputs < ${THRESHOLDS.minInputsPerArm}`,
        );
      if (summary.turns < THRESHOLDS.minTurnsPerArm)
        invalid.push(
          `${name} ${arm}: ${summary.turns} turns < ${THRESHOLDS.minTurnsPerArm}`,
        );
    }
    if (!(aa < THRESHOLDS.aaDeltaP95Ms))
      invalid.push(`${name}: A/A |Δp95| ${aa} ms ≥ ${THRESHOLDS.aaDeltaP95Ms}`);
    const checks = [];
    const check = (label, value, limit) => {
      const pass = value !== null && Number.isFinite(value) && value <= limit;
      checks.push({ label, value, limit, pass });
      if (!pass) failed.push(`${name}: ${label} ${value} > ${limit}`);
    };
    // Gate on the worse of the two clock bounds.
    const worst = (a, b) => (a === null || b === null ? null : Math.max(a, b));
    const limits = THRESHOLDS.byPeriod[periodMs];
    if (limits?.deltaP95Ms !== undefined)
      check(
        'Δp95',
        worst(delta.lower.estimate, delta.upper.estimate),
        limits.deltaP95Ms,
      );
    if (limits?.deltaCiUpperMs !== undefined)
      check(
        'Δp95 CI upper',
        worst(delta.lower.upper, delta.upper.upper),
        limits.deltaCiUpperMs,
      );
    check('agent p99', arms.agent.p99.upper, THRESHOLDS.p99Ms);
    for (const [arm, summary] of Object.entries(arms))
      check(
        `${arm} write lateness p95`,
        summary.writeLatenessP95,
        THRESHOLDS.writeLatenessP95OfPeriod * periodMs,
      );
    // The full-display threshold cannot be evaluated from ticketed lower bounds.
    const m2 =
      arms.agent.allPresentations &&
      arms.plain.allPresentations &&
      arms.agent.stale &&
      arms.plain.stale;
    if (m2) {
      check('M2 median', arms.agent.stale.median, THRESHOLDS.staleMedian);
      check('M2 p95', arms.agent.stale.p95, THRESHOLDS.staleP95);
      check(
        'M2 mean increase',
        arms.agent.stale.mean - arms.plain.stale.mean,
        THRESHOLDS.staleMeanIncrease,
      );
    }
    comparisons.push({
      name,
      periodMs,
      gesture,
      arms,
      delta,
      aa,
      m2Available: Boolean(m2),
      checks,
    });
  }
  if (!comparisons.length) invalid.push('no protocol turns');
  const exitCode = invalid.length
    ? EXIT.invalid
    : failed.length
      ? EXIT.threshold
      : EXIT.pass;
  return { seed, reps, processes, comparisons, invalid, failed, exitCode };
}
