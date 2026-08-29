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

export const CANVAS_TRACE_DIAGNOSTIC_POLICY = Object.freeze({
  policyVersion: 'causal-profiler-canvas-diagnostic-v1' as const,
  timingScope: 'inner-scene-build-v1' as const,
  measuredSweeps: 8,
  warmupSweeps: 1,
  bootstrapResamples: 512,
  bootstrapSeed: 0xcafef00d,
});

const MAX_CASES = 64;
const MAX_CASE_ID_LENGTH = 128;
const DIAGNOSTIC_SCOPE_ID = decodeTraceScopeId(1);
const TEXT_ENCODER = new TextEncoder();

export type CanvasTraceDiagnosticMode = 'off' | 'light';
export type CanvasTraceDiagnosticPhase = 'warmup' | 'measured';

export interface CanvasTraceDiagnosticWorkloadContext<
  CaseId extends string = string,
> {
  readonly mode: CanvasTraceDiagnosticMode;
  readonly phase: CanvasTraceDiagnosticPhase;
  readonly sweepIndex: number;
  readonly caseIndex: number;
  readonly caseId: CaseId;
}

export interface CanvasTraceDiagnosticWorkloadResult {
  readonly allocations?: number;
}

export interface CanvasTraceDiagnosticRecorderObservation {
  readonly phase: CanvasTraceDiagnosticPhase;
  readonly sweepIndex: number;
}

export interface CanvasTraceDiagnosticLightRecorder {
  startLight(context: TraceSessionContext): void;
  record(input: TraceRecordInput): TraceRef | null;
  stop(): TraceRecorderDrain;
}

export interface CanvasTraceDiagnosticObservation {
  readonly durationMs: number;
  readonly allocations: number | null;
}

export interface CanvasTraceDiagnosticLightObservation extends CanvasTraceDiagnosticObservation {
  readonly profilerEncodedBytes: number;
  readonly profilerDrops: number;
}

export interface CanvasTraceDiagnosticPair {
  readonly sweepIndex: number;
  readonly caseIndex: number;
  readonly caseId: string;
  readonly executionOrder: readonly [
    CanvasTraceDiagnosticMode,
    CanvasTraceDiagnosticMode,
  ];
  readonly off: CanvasTraceDiagnosticObservation;
  readonly light: CanvasTraceDiagnosticLightObservation;
}

export interface CanvasTraceDiagnosticSweep {
  readonly sweepIndex: number;
  readonly pairs: readonly CanvasTraceDiagnosticPair[];
}

export interface CanvasTraceDiagnosticAdjacentSuperblock {
  readonly superblockIndex: number;
  readonly sweepIndices: readonly [number, number];
  readonly sweeps: readonly [
    CanvasTraceDiagnosticSweep,
    CanvasTraceDiagnosticSweep,
  ];
}

export interface CanvasTraceDiagnosticSummary {
  readonly sampleCount: number;
  readonly median: number;
  readonly p95: number;
}

export interface CanvasTraceDiagnosticConfidenceInterval {
  readonly lower: number;
  readonly upper: number;
}

export interface CanvasTraceDiagnosticResult {
  readonly policyVersion: typeof CANVAS_TRACE_DIAGNOSTIC_POLICY.policyVersion;
  readonly timingScope: typeof CANVAS_TRACE_DIAGNOSTIC_POLICY.timingScope;
  readonly measuredSweepCount: number;
  readonly warmupSweepCount: number;
  readonly bootstrapResamples: number;
  readonly caseIds: readonly string[];
  readonly warmupSweeps: readonly CanvasTraceDiagnosticSweep[];
  readonly sweeps: readonly CanvasTraceDiagnosticSweep[];
  readonly off: CanvasTraceDiagnosticSummary;
  readonly light: CanvasTraceDiagnosticSummary;
  readonly marginalP95RegressionPercent: number;
  readonly adjacentSuperblockBootstrapCi95: CanvasTraceDiagnosticConfidenceInterval;
  readonly allocations: Readonly<{
    off: CanvasTraceDiagnosticSummary;
    light: CanvasTraceDiagnosticSummary;
  }> | null;
  readonly profiler: Readonly<{
    encodedBytes: number;
    drops: number;
  }>;
}

export interface RunCanvasTraceDiagnosticOptions<
  CaseId extends string = string,
> {
  readonly caseIds: readonly CaseId[];
  readonly clock: () => number;
  readonly beforeObservation?: (
    context: CanvasTraceDiagnosticWorkloadContext<CaseId>,
  ) => void | Promise<void>;
  readonly afterObservation?: (
    context: CanvasTraceDiagnosticWorkloadContext<CaseId>,
  ) => void | Promise<void>;
  readonly workload: (
    context: CanvasTraceDiagnosticWorkloadContext<CaseId>,
  ) =>
    | void
    | CanvasTraceDiagnosticWorkloadResult
    | Promise<void | CanvasTraceDiagnosticWorkloadResult>;
  readonly createLightRecorder?: (
    options: CanvasTraceRecorderOptions,
    observation: CanvasTraceDiagnosticRecorderObservation,
  ) => CanvasTraceDiagnosticLightRecorder;
}

export interface CanvasTraceDiagnosticBootstrapOptions {
  readonly seed: number;
  readonly resamples: number;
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
  candidate: readonly CaseId[],
): readonly CaseId[] {
  if (!Array.isArray(candidate) || candidate.length === 0) {
    throw new TypeError('case IDs must be a non-empty array');
  }
  if (candidate.length > MAX_CASES) {
    throw new TypeError(`case IDs must contain at most ${MAX_CASES} entries`);
  }
  const unique = new Set<string>();
  return candidate.map((caseId, index): CaseId => {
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

function nearestRankPercentile(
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

export function summarizeCanvasTraceDiagnosticDurations(
  samples: readonly number[],
): CanvasTraceDiagnosticSummary {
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
  value: CanvasTraceDiagnosticPair,
  index: number,
): CanvasTraceDiagnosticPair {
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
  sweeps: readonly CanvasTraceDiagnosticSweep[],
): readonly CanvasTraceDiagnosticSweep[] {
  if (!Array.isArray(sweeps) || sweeps.length === 0) {
    throw new TypeError('sweeps must be a non-empty array');
  }
  let expectedCaseIds: readonly string[] | undefined;
  return sweeps.map((sweep, sweepPosition) => {
    requireNonNegativeInteger(
      sweep.sweepIndex,
      `sweeps[${sweepPosition}].sweepIndex`,
    );
    const pairs: readonly CanvasTraceDiagnosticPair[] = sweep.pairs;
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

function marginalP95RegressionPercent(
  pairs: readonly CanvasTraceDiagnosticPair[],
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

export function groupAdjacentCanvasTraceDiagnosticSuperblocks(
  sweeps: readonly CanvasTraceDiagnosticSweep[],
): readonly CanvasTraceDiagnosticAdjacentSuperblock[] {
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

export function bootstrapAdjacentCanvasTraceDiagnosticP95ConfidenceInterval(
  sweeps: readonly CanvasTraceDiagnosticSweep[],
  options: CanvasTraceDiagnosticBootstrapOptions,
): CanvasTraceDiagnosticConfidenceInterval {
  const superblocks = groupAdjacentCanvasTraceDiagnosticSuperblocks(sweeps);
  const resamples = requirePositiveInteger(
    options.resamples,
    'bootstrap resamples',
  );
  const random = createSeededRandom(options.seed);
  const regressions: number[] = [];
  for (let sampleIndex = 0; sampleIndex < resamples; sampleIndex += 1) {
    const sample: CanvasTraceDiagnosticPair[] = [];
    for (let drawIndex = 0; drawIndex < superblocks.length; drawIndex += 1) {
      const selected = superblocks[Math.floor(random() * superblocks.length)]!;
      for (const sweep of selected.sweeps) sample.push(...sweep.pairs);
    }
    regressions.push(marginalP95RegressionPercent(sample));
  }
  return {
    lower: finitePercentile(regressions, 0.025, 'bootstrap regressions'),
    upper: finitePercentile(regressions, 0.975, 'bootstrap regressions'),
  };
}

function allocationSample(
  result: void | CanvasTraceDiagnosticWorkloadResult,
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

function diagnosticBreadcrumb(): TraceRecordInput {
  return {
    kind: 'trace-context',
    priority: 'correctness',
    scopeId: DIAGNOSTIC_SCOPE_ID,
  };
}

function diagnosticSummary(): TraceRecordInput {
  return {
    kind: 'frame-summary',
    priority: 'performance',
    scopeId: DIAGNOSTIC_SCOPE_ID,
  };
}

export async function runCanvasTraceDiagnostic<CaseId extends string = string>(
  options: RunCanvasTraceDiagnosticOptions<CaseId>,
): Promise<CanvasTraceDiagnosticResult> {
  const caseIds = validateCaseIds(options.caseIds);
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
  let activeRecordClockReading: number | undefined;
  const readRecordClock = (): number => {
    // One admission asks for time both for its record and ring maintenance.
    // Take one real validated sample per record and reuse only that sample.
    activeRecordClockReading ??= readClock();
    return activeRecordClockReading;
  };

  const runSweep = async (
    phase: CanvasTraceDiagnosticPhase,
    sweepIndex: number,
  ): Promise<CanvasTraceDiagnosticSweep> => {
    const executionOrder: readonly [
      CanvasTraceDiagnosticMode,
      CanvasTraceDiagnosticMode,
    ] = sweepIndex % 2 === 0 ? ['off', 'light'] : ['light', 'off'];
    const off: CanvasTraceDiagnosticObservation[] = [];
    const light: CanvasTraceDiagnosticLightObservation[] = [];

    for (const mode of executionOrder) {
      if (mode === 'off') {
        for (let caseIndex = 0; caseIndex < caseIds.length; caseIndex += 1) {
          const context: CanvasTraceDiagnosticWorkloadContext<CaseId> = {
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
          nowMonotonicMs: readRecordClock,
          encodeRecord(record) {
            const encoded = TEXT_ENCODER.encode(JSON.stringify(record));
            encodedBytes += encoded.byteLength;
            return encoded;
          },
        },
        { phase, sweepIndex },
      );
      const recordWithFreshClock = (
        input: TraceRecordInput,
      ): TraceRef | null => {
        activeRecordClockReading = undefined;
        try {
          return recorder.record(input);
        } finally {
          activeRecordClockReading = undefined;
        }
      };
      try {
        recorder.startLight({
          sessionId: `canvas-diagnostic-${phase}-${sweepIndex}`,
        });
        for (let caseIndex = 0; caseIndex < caseIds.length; caseIndex += 1) {
          const context: CanvasTraceDiagnosticWorkloadContext<CaseId> = {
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
            if (recordWithFreshClock(diagnosticBreadcrumb()) === null) {
              caseDrops += 1;
            }
            const workloadResult = await options.workload(context);
            if (recordWithFreshClock(diagnosticSummary()) === null) {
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

  const warmupSweeps: CanvasTraceDiagnosticSweep[] = [];
  for (
    let sweepIndex = 0;
    sweepIndex < CANVAS_TRACE_DIAGNOSTIC_POLICY.warmupSweeps;
    sweepIndex += 1
  ) {
    warmupSweeps.push(await runSweep('warmup', sweepIndex));
  }
  const sweeps: CanvasTraceDiagnosticSweep[] = [];
  for (
    let sweepIndex = 0;
    sweepIndex < CANVAS_TRACE_DIAGNOSTIC_POLICY.measuredSweeps;
    sweepIndex += 1
  ) {
    sweeps.push(await runSweep('measured', sweepIndex));
  }
  const pairs = sweeps.flatMap((sweep) => sweep.pairs);
  const hasAllocations = pairs.every(
    (value) =>
      value.off.allocations !== null && value.light.allocations !== null,
  );
  const allocations = hasAllocations
    ? {
        off: summarizeCanvasTraceDiagnosticDurations(
          pairs.map((value) => value.off.allocations!),
        ),
        light: summarizeCanvasTraceDiagnosticDurations(
          pairs.map((value) => value.light.allocations!),
        ),
      }
    : null;

  return deepFreeze({
    policyVersion: CANVAS_TRACE_DIAGNOSTIC_POLICY.policyVersion,
    timingScope: CANVAS_TRACE_DIAGNOSTIC_POLICY.timingScope,
    measuredSweepCount: CANVAS_TRACE_DIAGNOSTIC_POLICY.measuredSweeps,
    warmupSweepCount: CANVAS_TRACE_DIAGNOSTIC_POLICY.warmupSweeps,
    bootstrapResamples: CANVAS_TRACE_DIAGNOSTIC_POLICY.bootstrapResamples,
    caseIds: [...caseIds],
    warmupSweeps,
    sweeps,
    off: summarizeCanvasTraceDiagnosticDurations(
      pairs.map((value) => value.off.durationMs),
    ),
    light: summarizeCanvasTraceDiagnosticDurations(
      pairs.map((value) => value.light.durationMs),
    ),
    marginalP95RegressionPercent: marginalP95RegressionPercent(pairs),
    adjacentSuperblockBootstrapCi95:
      bootstrapAdjacentCanvasTraceDiagnosticP95ConfidenceInterval(sweeps, {
        seed: CANVAS_TRACE_DIAGNOSTIC_POLICY.bootstrapSeed,
        resamples: CANVAS_TRACE_DIAGNOSTIC_POLICY.bootstrapResamples,
      }),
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
