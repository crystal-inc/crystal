import {
  CanvasTraceRecorder,
  type CanvasTraceRecorderOptions,
  type TraceRecorderDrain,
  type TraceRecordInput,
  type TraceSessionContext,
} from './CanvasTraceRecorder';
import {
  decodeTraceProducerId,
  decodeTraceScopeId,
  type TraceRef,
} from './traceTypes';

export const TRACE_OVERHEAD_POLICY_VERSION =
  'causal-profiler-foundation-v1' as const;

const MAX_RETRY_STEPS = 8;
const MAX_CASES = 64;
const MAX_CASE_ID_LENGTH = 128;
const DEFAULT_CASE_ID = 'anonymous';
const FOUNDATION_SCOPE_ID = decodeTraceScopeId(1);
const TEXT_ENCODER = new TextEncoder();

export type TraceOverheadMode = 'off' | 'light';
export type TraceOverheadPhase = 'warmup' | 'measured';
export type TraceOverheadGateStatus = 'pass' | 'fail' | 'inconclusive';

export interface TraceOverheadWorkloadContext<CaseId extends string = string> {
  readonly mode: TraceOverheadMode;
  readonly phase: TraceOverheadPhase;
  readonly sweepIndex: number;
  readonly caseIndex: number;
  readonly caseId: CaseId;
}

export interface TraceOverheadWorkloadResult {
  readonly allocations?: number;
}

export interface TraceOverheadRecorderObservation {
  readonly phase: TraceOverheadPhase;
  readonly sweepIndex: number;
}

export interface TraceOverheadLightRecorder {
  startLight(context: TraceSessionContext): void;
  record(input: TraceRecordInput): TraceRef | null;
  stop(): TraceRecorderDrain;
}

export interface TraceOverheadObservation {
  readonly durationMs: number;
  readonly allocations: number | null;
}

export interface TraceOverheadLightObservation extends TraceOverheadObservation {
  readonly profilerEncodedBytes: number;
  readonly profilerDrops: number;
}

export interface TraceOverheadPair {
  readonly sweepIndex: number;
  readonly caseIndex: number;
  readonly caseId: string;
  readonly executionOrder: readonly [TraceOverheadMode, TraceOverheadMode];
  readonly off: TraceOverheadObservation;
  readonly light: TraceOverheadLightObservation;
}

export interface TraceOverheadSweep {
  readonly sweepIndex: number;
  readonly pairs: readonly TraceOverheadPair[];
}

export interface TraceOverheadAdjacentSuperblock {
  readonly superblockIndex: number;
  readonly sweepIndices: readonly [number, number];
  readonly sweeps: readonly [TraceOverheadSweep, TraceOverheadSweep];
}

export interface TraceOverheadSummary {
  readonly sampleCount: number;
  readonly median: number;
  readonly p95: number;
}

export interface TraceOverheadConfidenceInterval {
  readonly lower: number;
  readonly upper: number;
}

export interface TraceOverheadHarnessResult {
  readonly policyVersion: typeof TRACE_OVERHEAD_POLICY_VERSION;
  readonly repetitions: number;
  readonly warmups: number;
  readonly bootstrapResamples: number;
  readonly bootstrapSeed: number;
  readonly stabilizerConfigured: boolean;
  readonly teardownConfigured: boolean;
  readonly caseIds: readonly string[];
  readonly warmupSweeps: readonly TraceOverheadSweep[];
  readonly sweeps: readonly TraceOverheadSweep[];
  readonly off: TraceOverheadSummary;
  readonly light: TraceOverheadSummary;
  readonly paired: Readonly<{
    p95RegressionPercent: number;
    ci95: TraceOverheadConfidenceInterval;
  }>;
  readonly allocations: Readonly<{
    off: TraceOverheadSummary;
    light: TraceOverheadSummary;
  }> | null;
  readonly profiler: Readonly<{
    encodedBytes: number;
    drops: number;
  }>;
}

export interface RunTraceOverheadHarnessOptions<
  CaseId extends string = string,
> {
  readonly repetitions: number;
  readonly warmups: number;
  readonly caseIds?: readonly CaseId[];
  readonly bootstrapResamples: number;
  readonly bootstrapSeed: number;
  readonly clock: () => number;
  readonly beforeObservation?: (
    context: TraceOverheadWorkloadContext<CaseId>,
  ) => void | Promise<void>;
  readonly afterObservation?: (
    context: TraceOverheadWorkloadContext<CaseId>,
  ) => void | Promise<void>;
  readonly workload: (
    context: TraceOverheadWorkloadContext<CaseId>,
  ) =>
    | void
    | TraceOverheadWorkloadResult
    | Promise<void | TraceOverheadWorkloadResult>;
  readonly createLightRecorder?: (
    options: CanvasTraceRecorderOptions,
    observation: TraceOverheadRecorderObservation,
  ) => TraceOverheadLightRecorder;
}

interface BootstrapOptions {
  readonly seed: number;
  readonly resamples: number;
}

interface GateMeasurement<Result> {
  readonly result: Result;
  readonly ci95: TraceOverheadConfidenceInterval;
}

export interface TraceOverheadRetryHistoryEntry {
  readonly repetitions: number;
  readonly status: TraceOverheadGateStatus;
  readonly ci95: TraceOverheadConfidenceInterval;
}

export interface RunBoundedTraceOverheadGateOptions<Result> {
  readonly gatePercent: number;
  readonly repetitionCounts: readonly number[];
  readonly measure: (
    repetitions: number,
  ) => GateMeasurement<Result> | Promise<GateMeasurement<Result>>;
}

export interface BoundedTraceOverheadGateResult<Result> {
  readonly status: TraceOverheadGateStatus;
  readonly result: Result;
  readonly retryHistory: readonly TraceOverheadRetryHistoryEntry[];
}

function requireFiniteNonNegative(value: number, field: string): number {
  if (!Number.isFinite(value) || value < 0) {
    throw new TypeError(`${field} must be a finite non-negative number`);
  }
  return value;
}

function requirePositiveInteger(value: number, field: string): number {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new TypeError(`${field} must be a positive integer`);
  }
  return value;
}

function requireNonNegativeInteger(value: number, field: string): number {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new TypeError(`${field} must be a non-negative integer`);
  }
  return value;
}

function containsControlCharacter(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

function validateCaseIds<CaseId extends string>(
  candidate: readonly CaseId[] | undefined,
): readonly CaseId[] {
  const caseIds =
    candidate ?? ([DEFAULT_CASE_ID] as unknown as readonly CaseId[]);
  if (!Array.isArray(caseIds) || caseIds.length === 0) {
    throw new TypeError('case IDs must be a non-empty array');
  }
  if (caseIds.length > MAX_CASES) {
    throw new TypeError(`case IDs must contain at most ${MAX_CASES} entries`);
  }
  const unique = new Set<string>();
  return caseIds.map((caseId, index): CaseId => {
    const checkedCaseId: string = caseId;
    if (
      typeof checkedCaseId !== 'string' ||
      checkedCaseId.length === 0 ||
      checkedCaseId.length > MAX_CASE_ID_LENGTH ||
      /[/\\]/u.test(checkedCaseId) ||
      containsControlCharacter(checkedCaseId)
    ) {
      throw new TypeError(
        `case IDs[${index}] must be a non-empty safe string of at most ${MAX_CASE_ID_LENGTH} characters`,
      );
    }
    if (unique.has(checkedCaseId)) {
      throw new TypeError('case IDs must be unique');
    }
    unique.add(checkedCaseId);
    return caseId;
  });
}

function deepFreeze<T>(value: T): T {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) {
    return value;
  }
  for (const key of Reflect.ownKeys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (descriptor && 'value' in descriptor) deepFreeze(descriptor.value);
  }
  return Object.freeze(value);
}

function validateSamples(
  samples: readonly number[],
  field: string,
): readonly number[] {
  if (!Array.isArray(samples) || samples.length === 0) {
    throw new TypeError(`${field} must be a non-empty array`);
  }
  return samples.map((sample, index) =>
    requireFiniteNonNegative(sample, `${field}[${index}]`),
  );
}

function finitePercentile(
  samples: readonly number[],
  percentile: number,
  field: string,
): number {
  if (!Array.isArray(samples) || samples.length === 0) {
    throw new TypeError(`${field} must be a non-empty array`);
  }
  if (!Number.isFinite(percentile) || percentile <= 0 || percentile > 1) {
    throw new TypeError('percentile must be finite and within (0, 1]');
  }
  const sorted = samples.map((sample, index) => {
    if (!Number.isFinite(sample)) {
      throw new TypeError(`${field}[${index}] must be finite`);
    }
    return sample;
  });
  sorted.sort((left, right) => left - right);
  return sorted[Math.ceil(percentile * sorted.length) - 1]!;
}

export function nearestRankPercentile(
  samples: readonly number[],
  percentile: number,
): number {
  const validated = validateSamples(samples, 'samples');
  if (!Number.isFinite(percentile) || percentile <= 0 || percentile > 1) {
    throw new TypeError('percentile must be finite and within (0, 1]');
  }
  const sorted = [...validated].sort((left, right) => left - right);
  return sorted[Math.ceil(percentile * sorted.length) - 1]!;
}

export function summarizeDurations(
  samples: readonly number[],
): TraceOverheadSummary {
  const validated = validateSamples(samples, 'duration samples');
  const sorted = [...validated].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  const median =
    sorted.length % 2 === 1
      ? sorted[middle]!
      : (sorted[middle - 1]! + sorted[middle]!) / 2;
  return {
    sampleCount: sorted.length,
    median,
    p95: nearestRankPercentile(sorted, 0.95),
  };
}

function validatePair(
  value: TraceOverheadPair,
  index: number,
): TraceOverheadPair {
  requireFiniteNonNegative(
    value.off.durationMs,
    `pairs[${index}].OFF duration`,
  );
  if (value.off.durationMs <= 0) {
    throw new TypeError(`pairs[${index}].OFF duration must be positive`);
  }
  requireFiniteNonNegative(
    value.light.durationMs,
    `pairs[${index}].LIGHT duration`,
  );
  return value;
}

function validateSweeps(
  sweeps: readonly TraceOverheadSweep[],
): readonly TraceOverheadSweep[] {
  if (!Array.isArray(sweeps) || sweeps.length === 0) {
    throw new TypeError('sweeps must be a non-empty array');
  }
  let expectedCaseIds: readonly string[] | undefined;
  return sweeps.map((sweep, sweepPosition) => {
    requireNonNegativeInteger(
      sweep.sweepIndex,
      `sweeps[${sweepPosition}].sweepIndex`,
    );
    const pairs: readonly TraceOverheadPair[] = sweep.pairs;
    if (!Array.isArray(pairs) || pairs.length === 0) {
      throw new TypeError(
        `sweeps[${sweepPosition}].pairs must be a non-empty array`,
      );
    }
    if (pairs.length > MAX_CASES) {
      throw new TypeError(
        `sweeps[${sweepPosition}].pairs must contain at most ${MAX_CASES} entries`,
      );
    }
    const caseIds = pairs.map((pair, caseIndex) => {
      if (pair.sweepIndex !== sweep.sweepIndex) {
        throw new TypeError(
          `sweeps[${sweepPosition}].pairs[${caseIndex}].sweepIndex must match its sweep`,
        );
      }
      if (pair.caseIndex !== caseIndex) {
        throw new TypeError(
          `sweeps[${sweepPosition}].pairs[${caseIndex}].caseIndex must match its position`,
        );
      }
      return validatePair(pair, caseIndex).caseId;
    });
    validateCaseIds(caseIds);
    if (
      expectedCaseIds !== undefined &&
      (caseIds.length !== expectedCaseIds.length ||
        caseIds.some((caseId, index) => caseId !== expectedCaseIds![index]))
    ) {
      throw new TypeError('all sweeps must use the same ordered case IDs');
    }
    expectedCaseIds ??= caseIds;
    return sweep;
  });
}

function validateAbsoluteSweepPrefix(
  sweeps: readonly TraceOverheadSweep[],
  expectedLength: number,
  field: string,
): void {
  if (sweeps.length !== expectedLength) {
    throw new TypeError(
      `${field} must contain exactly ${expectedLength} sweep entries`,
    );
  }
  for (let index = 0; index < sweeps.length; index += 1) {
    if (sweeps[index]!.sweepIndex !== index) {
      throw new TypeError(
        `${field} sweep indices must form an absolute contiguous prefix`,
      );
    }
  }
  if (sweeps.length > 0) validateSweeps(sweeps);
}

function equalStrings(
  left: readonly string[],
  right: readonly string[],
): boolean {
  return (
    left.length === right.length &&
    left.every((value, index) => value === right[index])
  );
}

function pairedP95RegressionPercent(
  pairs: readonly TraceOverheadPair[],
): number {
  if (!Array.isArray(pairs) || pairs.length === 0) {
    throw new TypeError('pairs must be a non-empty array');
  }
  const validated = pairs.map(validatePair);
  const offP95 = nearestRankPercentile(
    validated.map(({ off }) => off.durationMs),
    0.95,
  );
  const lightP95 = nearestRankPercentile(
    validated.map(({ light }) => light.durationMs),
    0.95,
  );
  return ((lightP95 - offP95) / offP95) * 100;
}

function createSeededRandom(seed: number): () => number {
  if (!Number.isSafeInteger(seed) || seed < 0 || seed > 0xffff_ffff) {
    throw new TypeError('bootstrap seed must be a uint32 integer');
  }
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 0x1_0000_0000;
  };
}

export function bootstrapPairedP95ConfidenceInterval(
  sweeps: readonly TraceOverheadSweep[],
  options: BootstrapOptions,
): TraceOverheadConfidenceInterval {
  const validated = validateSweeps(sweeps);
  const evenSweeps = validated.filter(({ sweepIndex }) => sweepIndex % 2 === 0);
  const oddSweeps = validated.filter(({ sweepIndex }) => sweepIndex % 2 === 1);
  if (evenSweeps.length === 0 || oddSweeps.length === 0) {
    throw new TypeError(
      'bootstrap requires non-zero even and odd sweep strata',
    );
  }
  if (evenSweeps.length !== oddSweeps.length) {
    throw new TypeError('bootstrap requires equal even and odd sweep strata');
  }
  const resamples = requirePositiveInteger(
    options.resamples,
    'bootstrap resamples',
  );
  const random = createSeededRandom(options.seed);
  const regressions: number[] = [];
  for (let sampleIndex = 0; sampleIndex < resamples; sampleIndex += 1) {
    const sample: TraceOverheadPair[] = [];
    for (const stratum of [evenSweeps, oddSweeps]) {
      for (let drawIndex = 0; drawIndex < stratum.length; drawIndex += 1) {
        const selected = stratum[Math.floor(random() * stratum.length)]!;
        sample.push(...selected.pairs);
      }
    }
    regressions.push(pairedP95RegressionPercent(sample));
  }
  return {
    lower: finitePercentile(regressions, 0.025, 'bootstrap regressions'),
    upper: finitePercentile(regressions, 0.975, 'bootstrap regressions'),
  };
}

export function groupAdjacentTraceOverheadSuperblocks(
  sweeps: readonly TraceOverheadSweep[],
): readonly TraceOverheadAdjacentSuperblock[] {
  if (!Array.isArray(sweeps) || sweeps.length === 0) {
    throw new TypeError('sweeps must be a non-empty array');
  }
  if (sweeps.length % 2 !== 0) {
    throw new TypeError(
      'diagnostic requires an even number of adjacent sweeps',
    );
  }
  for (let index = 0; index < sweeps.length; index += 1) {
    if (sweeps[index]!.sweepIndex !== index) {
      throw new TypeError(
        'diagnostic requires absolute contiguous sweep indices',
      );
    }
  }
  const validated = validateSweeps(sweeps);
  return deepFreeze(
    Array.from({ length: validated.length / 2 }, (_, superblockIndex) => {
      const first = validated[superblockIndex * 2]!;
      const second = validated[superblockIndex * 2 + 1]!;
      return {
        superblockIndex,
        sweepIndices: [first.sweepIndex, second.sweepIndex] as const,
        sweeps: [first, second] as const,
      };
    }),
  );
}

export function bootstrapAdjacentSuperblockP95ConfidenceInterval(
  sweeps: readonly TraceOverheadSweep[],
  options: BootstrapOptions,
): TraceOverheadConfidenceInterval {
  const superblocks = groupAdjacentTraceOverheadSuperblocks(sweeps);
  const resamples = requirePositiveInteger(
    options.resamples,
    'bootstrap resamples',
  );
  const random = createSeededRandom(options.seed);
  const regressions: number[] = [];
  for (let sampleIndex = 0; sampleIndex < resamples; sampleIndex += 1) {
    const sample: TraceOverheadPair[] = [];
    for (let drawIndex = 0; drawIndex < superblocks.length; drawIndex += 1) {
      const selected = superblocks[Math.floor(random() * superblocks.length)]!;
      for (const sweep of selected.sweeps) sample.push(...sweep.pairs);
    }
    regressions.push(pairedP95RegressionPercent(sample));
  }
  return {
    lower: finitePercentile(regressions, 0.025, 'bootstrap regressions'),
    upper: finitePercentile(regressions, 0.975, 'bootstrap regressions'),
  };
}

function validateConfidenceInterval(
  interval: TraceOverheadConfidenceInterval,
): TraceOverheadConfidenceInterval {
  if (!Number.isFinite(interval.lower) || !Number.isFinite(interval.upper)) {
    throw new TypeError('confidence interval bounds must be finite');
  }
  if (interval.lower > interval.upper) {
    throw new TypeError('confidence interval bounds must be ordered');
  }
  return interval;
}

export function classifyTraceOverheadGate(
  interval: TraceOverheadConfidenceInterval,
  gatePercent: number,
): TraceOverheadGateStatus {
  const validated = validateConfidenceInterval(interval);
  const gate = requireFiniteNonNegative(gatePercent, 'gate percent');
  if (validated.lower > gate) return 'fail';
  if (validated.upper <= gate) return 'pass';
  return 'inconclusive';
}

function allocationSample(
  result: void | TraceOverheadWorkloadResult,
): number | null {
  if (result === undefined || result.allocations === undefined) return null;
  return requireFiniteNonNegative(result.allocations, 'workload allocations');
}

function dropTotal(drain: TraceRecorderDrain): number {
  return Object.values(drain.health.dropped).reduce(
    (total, count) => total + (count ?? 0),
    0,
  );
}

function foundationBreadcrumb(): TraceRecordInput {
  return {
    kind: 'trace-context',
    priority: 'correctness',
    scopeId: FOUNDATION_SCOPE_ID,
  };
}

function foundationSummary(): TraceRecordInput {
  return {
    kind: 'frame-summary',
    priority: 'performance',
    scopeId: FOUNDATION_SCOPE_ID,
  };
}

async function measureTraceOverheadHarness<CaseId extends string = string>(
  options: RunTraceOverheadHarnessOptions<CaseId>,
  previous?: TraceOverheadHarnessResult,
): Promise<TraceOverheadHarnessResult> {
  const repetitions = requirePositiveInteger(
    options.repetitions,
    'repetitions',
  );
  if (repetitions % 2 !== 0) {
    throw new TypeError('repetitions must be an even positive integer');
  }
  const warmups = requireNonNegativeInteger(options.warmups, 'warmups');
  const bootstrapResamples = requirePositiveInteger(
    options.bootstrapResamples,
    'bootstrap resamples',
  );
  const caseIds = validateCaseIds(options.caseIds);
  if (previous !== undefined) {
    if (previous.policyVersion !== TRACE_OVERHEAD_POLICY_VERSION) {
      throw new TypeError('incremental policy version must match');
    }
    if (repetitions <= previous.repetitions) {
      throw new TypeError(
        'incremental repetitions must be greater than the prior prefix',
      );
    }
    if (warmups !== previous.warmups) {
      throw new TypeError('incremental warmups must match');
    }
    if (bootstrapResamples !== previous.bootstrapResamples) {
      throw new TypeError('incremental bootstrap resamples must match');
    }
    if (options.bootstrapSeed !== previous.bootstrapSeed) {
      throw new TypeError('incremental bootstrap seed must match');
    }
    if (
      (options.beforeObservation !== undefined) !==
      previous.stabilizerConfigured
    ) {
      throw new TypeError('incremental stabilizer configuration must match');
    }
    if (
      (options.afterObservation !== undefined) !==
      previous.teardownConfigured
    ) {
      throw new TypeError('incremental teardown configuration must match');
    }
    const previousCaseIds = validateCaseIds(previous.caseIds);
    if (!equalStrings(caseIds, previousCaseIds)) {
      throw new TypeError('incremental case IDs must match');
    }
    validateAbsoluteSweepPrefix(
      previous.warmupSweeps,
      previous.warmups,
      'incremental warmup',
    );
    validateAbsoluteSweepPrefix(
      previous.sweeps,
      previous.repetitions,
      'incremental measured',
    );
    for (const sweep of [...previous.warmupSweeps, ...previous.sweeps]) {
      if (
        !equalStrings(
          caseIds,
          sweep.pairs.map(({ caseId }) => caseId),
        )
      ) {
        throw new TypeError('incremental case IDs must match every sweep');
      }
    }
  }
  if (typeof options.clock !== 'function') {
    throw new TypeError('clock must be a function');
  }
  if (typeof options.workload !== 'function') {
    throw new TypeError('workload must be a function');
  }

  let lastClockReading = 0;
  let hasClockReading = false;
  const readClock = (): number => {
    const reading = requireFiniteNonNegative(options.clock(), 'clock reading');
    if (hasClockReading && reading < lastClockReading) {
      throw new TypeError('clock readings must be monotonic');
    }
    hasClockReading = true;
    lastClockReading = reading;
    return reading;
  };
  const createLightRecorder =
    options.createLightRecorder ??
    ((recorderOptions: CanvasTraceRecorderOptions) =>
      new CanvasTraceRecorder(recorderOptions));

  const runSweep = async (
    phase: TraceOverheadPhase,
    sweepIndex: number,
  ): Promise<TraceOverheadSweep> => {
    const executionOrder: readonly [TraceOverheadMode, TraceOverheadMode] =
      sweepIndex % 2 === 0 ? ['off', 'light'] : ['light', 'off'];
    const off: TraceOverheadObservation[] = [];
    const light: TraceOverheadLightObservation[] = [];

    for (const mode of executionOrder) {
      if (mode === 'off') {
        for (let caseIndex = 0; caseIndex < caseIds.length; caseIndex += 1) {
          const context: TraceOverheadWorkloadContext<CaseId> = {
            mode,
            phase,
            sweepIndex,
            caseIndex,
            caseId: caseIds[caseIndex]!,
          };
          await options.beforeObservation?.(context);
          try {
            const startedAtMs = readClock();
            const workloadResult = await options.workload(context);
            const endedAtMs = readClock();
            off[caseIndex] = {
              durationMs: endedAtMs - startedAtMs,
              allocations: allocationSample(workloadResult),
            };
          } finally {
            await options.afterObservation?.(context);
          }
        }
        continue;
      }

      let encodedBytes = 0;
      let stopAttempted = false;
      let observedDrops = 0;
      const recorder = createLightRecorder(
        {
          producerId: decodeTraceProducerId(1),
          nowMonotonicMs: () => lastClockReading,
          encodeRecord(record) {
            const encoded = TEXT_ENCODER.encode(JSON.stringify(record));
            encodedBytes += encoded.byteLength;
            return encoded;
          },
        },
        { phase, sweepIndex },
      );
      try {
        recorder.startLight({
          sessionId: `foundation-${phase}-${sweepIndex}`,
        });
        for (let caseIndex = 0; caseIndex < caseIds.length; caseIndex += 1) {
          const context: TraceOverheadWorkloadContext<CaseId> = {
            mode,
            phase,
            sweepIndex,
            caseIndex,
            caseId: caseIds[caseIndex]!,
          };
          await options.beforeObservation?.(context);
          try {
            const startedAtMs = readClock();
            const encodedBefore = encodedBytes;
            let caseDrops = 0;
            if (recorder.record(foundationBreadcrumb()) === null) {
              caseDrops += 1;
            }
            const workloadResult = await options.workload(context);
            if (recorder.record(foundationSummary()) === null) {
              caseDrops += 1;
            }
            const endedAtMs = readClock();
            observedDrops += caseDrops;
            light[caseIndex] = {
              durationMs: endedAtMs - startedAtMs,
              allocations: allocationSample(workloadResult),
              profilerEncodedBytes: encodedBytes - encodedBefore,
              profilerDrops: caseDrops,
            };
          } finally {
            await options.afterObservation?.(context);
          }
        }
        stopAttempted = true;
        const drain = recorder.stop();
        if (dropTotal(drain) !== observedDrops) {
          throw new Error('recorder per-case drop accounting mismatch');
        }
      } finally {
        if (!stopAttempted) {
          stopAttempted = true;
          recorder.stop();
        }
      }
    }

    return {
      sweepIndex,
      pairs: caseIds.map((caseId, caseIndex) => ({
        sweepIndex,
        caseIndex,
        caseId,
        executionOrder,
        off: off[caseIndex]!,
        light: light[caseIndex]!,
      })),
    };
  };

  const warmupSweeps: TraceOverheadSweep[] = previous
    ? [...previous.warmupSweeps]
    : [];
  if (previous === undefined) {
    for (let sweepIndex = 0; sweepIndex < warmups; sweepIndex += 1) {
      warmupSweeps.push(await runSweep('warmup', sweepIndex));
    }
  }
  const sweeps: TraceOverheadSweep[] = previous ? [...previous.sweeps] : [];
  for (
    let sweepIndex = previous?.repetitions ?? 0;
    sweepIndex < repetitions;
    sweepIndex += 1
  ) {
    sweeps.push(await runSweep('measured', sweepIndex));
  }
  const pairs = sweeps.flatMap((sweep) => sweep.pairs);

  const off = summarizeDurations(pairs.map((value) => value.off.durationMs));
  const light = summarizeDurations(
    pairs.map((value) => value.light.durationMs),
  );
  const pairedRegression = pairedP95RegressionPercent(pairs);
  const ci95 = bootstrapAdjacentSuperblockP95ConfidenceInterval(sweeps, {
    seed: options.bootstrapSeed,
    resamples: bootstrapResamples,
  });
  const hasAllocations = pairs.every(
    (value) =>
      value.off.allocations !== null && value.light.allocations !== null,
  );
  const allocations = hasAllocations
    ? {
        off: summarizeDurations(pairs.map((value) => value.off.allocations!)),
        light: summarizeDurations(
          pairs.map((value) => value.light.allocations!),
        ),
      }
    : null;

  return deepFreeze({
    policyVersion: TRACE_OVERHEAD_POLICY_VERSION,
    repetitions,
    warmups,
    bootstrapResamples,
    bootstrapSeed: options.bootstrapSeed,
    stabilizerConfigured: options.beforeObservation !== undefined,
    teardownConfigured: options.afterObservation !== undefined,
    caseIds: [...caseIds],
    warmupSweeps,
    sweeps,
    off,
    light,
    paired: { p95RegressionPercent: pairedRegression, ci95 },
    allocations,
    profiler: {
      encodedBytes: pairs.reduce(
        (total, value) => total + value.light.profilerEncodedBytes,
        0,
      ),
      drops: pairs.reduce(
        (total, value) => total + value.light.profilerDrops,
        0,
      ),
    },
  });
}

export function runTraceOverheadHarness<CaseId extends string = string>(
  options: RunTraceOverheadHarnessOptions<CaseId>,
): Promise<TraceOverheadHarnessResult> {
  return measureTraceOverheadHarness(options);
}

export function extendTraceOverheadHarness<CaseId extends string = string>(
  previous: TraceOverheadHarnessResult,
  options: RunTraceOverheadHarnessOptions<CaseId>,
): Promise<TraceOverheadHarnessResult> {
  return measureTraceOverheadHarness(options, previous);
}

export async function runBoundedTraceOverheadGate<Result>(
  options: RunBoundedTraceOverheadGateOptions<Result>,
): Promise<BoundedTraceOverheadGateResult<Result>> {
  const counts = options.repetitionCounts;
  if (!Array.isArray(counts) || counts.length === 0) {
    throw new TypeError('repetition counts must be a non-empty array');
  }
  if (counts.length > MAX_RETRY_STEPS) {
    throw new TypeError(
      `repetition counts must contain at most ${MAX_RETRY_STEPS} steps`,
    );
  }
  let previous = 0;
  for (const count of counts) {
    requirePositiveInteger(count, 'repetition count');
    if (count % 2 !== 0) {
      throw new TypeError('repetition counts must contain only even integers');
    }
    if (count <= previous) {
      throw new TypeError('repetition counts must be strictly increasing');
    }
    previous = count;
  }
  if (typeof options.measure !== 'function') {
    throw new TypeError('measure must be a function');
  }

  const history: TraceOverheadRetryHistoryEntry[] = [];
  for (let index = 0; index < counts.length; index += 1) {
    const repetitions = counts[index]!;
    const measurement = await options.measure(repetitions);
    const ci95 = validateConfidenceInterval(measurement.ci95);
    const status = classifyTraceOverheadGate(ci95, options.gatePercent);
    history.push({ repetitions, status, ci95: { ...ci95 } });
    if (status !== 'inconclusive' || index === counts.length - 1) {
      return deepFreeze({
        status,
        result: measurement.result,
        retryHistory: history,
      });
    }
  }
  throw new Error('bounded overhead gate exhausted without a result');
}
