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

const TEXT_ENCODER = new TextEncoder();
const CORE_SCOPE_ID = decodeTraceScopeId(1);
const CORE_PRODUCER_ID = decodeTraceProducerId(1);
const UINT32_LIMIT = 0xffff_ffff;

export const RECORDER_CORE_GATE_POLICY = deepFreeze({
  policyVersion: 'causal-profiler-recorder-core-v1',
  timingScope: 'recorder-core-batch-mean-per-frame-v1',
  frameRateHz: 60,
  frameBudgetMs: 1000 / 60,
  gatePercent: 2,
  gateBudgetMs: 1 / 3,
  framesPerObservation: 512,
  recordsPerLightFrame: 2,
  warmupSuperblocks: 8,
  measuredSuperblocks: 128,
  quantile: 0.95,
  confidenceLevel: 0.95,
  ringLimitBytes: 8 * 1024 * 1024,
  exclusions: [
    'session lifecycle',
    'long-session eviction/GC',
    'reference-scene relative overhead',
    'end-to-end application overhead',
  ],
} as const);

export type RecorderCoreCrossoverOrientation = 'ABBA' | 'BAAB';
export type RecorderCoreMode = 'off' | 'light';
export type RecorderCoreGateStatus =
  | 'pass'
  | 'fail'
  | 'inconclusive'
  | 'invalid';

export interface RecorderCoreObservation {
  readonly mode: RecorderCoreMode;
  readonly durationMs: number;
  readonly controlChecksum: number;
  readonly encodedBytes: number;
  readonly admittedRecords: number;
  readonly drops: number;
  readonly sessionEncodedByteOccupancy: number;
}

export interface RecorderCoreSuperblock {
  readonly superblockIndex: number;
  readonly orientation: RecorderCoreCrossoverOrientation;
  readonly observations: readonly RecorderCoreObservation[];
  readonly batchMeanPerFrameDeltaMs: number;
}

export interface RecorderCoreOrderStatisticInterval {
  readonly lower: number;
  readonly upper: number;
  readonly lowerRank: number;
  readonly upperRank: number;
  readonly coverage: number;
}

export interface RecorderCoreValidityInput {
  readonly lightBatchCount: number;
  readonly expectedRecordsPerLightBatch: number;
  readonly admittedRecords: number;
  readonly encodedBytes: number;
  readonly drops: number;
  readonly maxSessionEncodedByteOccupancy: number;
  readonly ringLimitBytes: number;
}

export interface RecorderCoreValidity extends RecorderCoreValidityInput {
  readonly valid: boolean;
  readonly issues: readonly string[];
  readonly headroomBytes: number;
}

export interface RecorderCoreLightRecorder {
  startLight(context: TraceSessionContext): void;
  record(input: TraceRecordInput): TraceRef | null;
  stop(): TraceRecorderDrain;
}

export interface RunRecorderCoreOverheadGateOptions {
  readonly seed: number;
  readonly clock: () => number;
  readonly collectGarbage: () => void;
  readonly createLightRecorder?: (
    options: CanvasTraceRecorderOptions,
  ) => RecorderCoreLightRecorder;
}

export interface RecorderCoreOverheadGateResult {
  readonly policyVersion: typeof RECORDER_CORE_GATE_POLICY.policyVersion;
  readonly timingScope: typeof RECORDER_CORE_GATE_POLICY.timingScope;
  readonly status: RecorderCoreGateStatus;
  readonly frameRateHz: number;
  readonly frameBudgetMs: number;
  readonly gatePercent: number;
  readonly gateBudgetMs: number;
  readonly framesPerObservation: number;
  readonly warmupSuperblockCount: number;
  readonly measuredSuperblockCount: number;
  readonly independentUnitCount: number;
  readonly seed: number;
  readonly orientationBalance: Readonly<{
    ABBA: number;
    BAAB: number;
  }>;
  readonly p95BatchMeanPerFrameDeltaMs: number;
  readonly ci95: RecorderCoreOrderStatisticInterval;
  readonly frameBudgetPercent: Readonly<{
    point: number;
    lower: number;
    upper: number;
  }>;
  readonly validity: RecorderCoreValidity;
  readonly exclusions: readonly string[];
  readonly warmupSuperblocks: readonly RecorderCoreSuperblock[];
  readonly measuredSuperblocks: readonly RecorderCoreSuperblock[];
}

interface QuantileConfidenceOptions {
  readonly quantile: number;
  readonly confidenceLevel: number;
}

interface GateInterval {
  readonly lower: number;
  readonly upper: number;
}

interface MeasurementTotals {
  lightBatchCount: number;
  admittedRecords: number;
  encodedBytes: number;
  drops: number;
  maxSessionEncodedByteOccupancy: number;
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

function requireFinite(value: number, field: string): number {
  if (!Number.isFinite(value)) throw new TypeError(`${field} must be finite`);
  return value;
}

function requireFiniteNonNegative(value: number, field: string): number {
  requireFinite(value, field);
  if (value < 0) {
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

function requireUint32(value: number, field: string): number {
  if (!Number.isSafeInteger(value) || value < 0 || value > UINT32_LIMIT) {
    throw new TypeError(`${field} must be a uint32 integer`);
  }
  return value;
}

function createSeededRandom(seed: number): () => number {
  let state = requireUint32(seed, 'orientation seed') >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 0x1_0000_0000;
  };
}

export function createBalancedCrossoverOrientations(
  count: number,
  seed: number,
): readonly RecorderCoreCrossoverOrientation[] {
  requirePositiveInteger(count, 'orientation count');
  if (count % 2 !== 0) {
    throw new TypeError('orientation count must be a positive even integer');
  }
  const orientations: RecorderCoreCrossoverOrientation[] = [
    ...Array.from(
      { length: count / 2 },
      () => 'ABBA' as RecorderCoreCrossoverOrientation,
    ),
    ...Array.from(
      { length: count / 2 },
      () => 'BAAB' as RecorderCoreCrossoverOrientation,
    ),
  ];
  const random = createSeededRandom(seed);
  for (let index = orientations.length - 1; index > 0; index -= 1) {
    const selected = Math.floor(random() * (index + 1));
    [orientations[index], orientations[selected]] = [
      orientations[selected]!,
      orientations[index]!,
    ];
  }
  return Object.freeze(orientations);
}

function binomialProbabilities(
  sampleCount: number,
  probability: number,
): readonly number[] {
  const mode = Math.floor((sampleCount + 1) * probability);
  const weights = Array.from({ length: sampleCount + 1 }, () => 0);
  weights[mode] = 1;
  for (let successes = mode; successes > 0; successes -= 1) {
    weights[successes - 1] =
      (weights[successes]! * successes * (1 - probability)) /
      ((sampleCount - successes + 1) * probability);
  }
  for (let successes = mode; successes < sampleCount; successes += 1) {
    weights[successes + 1] =
      (weights[successes]! * (sampleCount - successes) * probability) /
      ((successes + 1) * (1 - probability));
  }
  const total = weights.reduce((sum, value) => sum + value, 0);
  return weights.map((value) => value / total);
}

export function orderStatisticQuantileConfidenceInterval(
  samples: readonly number[],
  options: QuantileConfidenceOptions,
): RecorderCoreOrderStatisticInterval {
  if (!Array.isArray(samples) || samples.length === 0) {
    throw new TypeError('samples must be a non-empty array');
  }
  const sorted = samples.map((sample, index) =>
    requireFinite(sample, `samples[${index}]`),
  );
  sorted.sort((left, right) => left - right);
  const quantile = requireFinite(options.quantile, 'quantile');
  const confidenceLevel = requireFinite(
    options.confidenceLevel,
    'confidence level',
  );
  if (quantile <= 0 || quantile >= 1) {
    throw new TypeError('quantile must be within (0, 1)');
  }
  if (confidenceLevel <= 0 || confidenceLevel >= 1) {
    throw new TypeError('confidence level must be within (0, 1)');
  }

  const probabilities = binomialProbabilities(sorted.length, quantile);
  const cumulative: number[] = [];
  let sum = 0;
  for (const probability of probabilities) {
    sum += probability;
    cumulative.push(sum);
  }
  const tail = (1 - confidenceLevel) / 2;
  let lowerRank: number | undefined;
  for (let rank = 1; rank <= sorted.length; rank += 1) {
    if (cumulative[rank - 1]! <= tail) lowerRank = rank;
  }
  let upperRank: number | undefined;
  for (let rank = 1; rank <= sorted.length; rank += 1) {
    const upperTail = 1 - cumulative[rank - 1]!;
    if (upperTail <= tail) {
      upperRank = rank;
      break;
    }
  }
  if (lowerRank === undefined || upperRank === undefined) {
    throw new TypeError(
      'sample count cannot provide a finite upper order-statistic bound',
    );
  }
  const coverage = cumulative[upperRank - 1]! - cumulative[lowerRank - 1]!;
  return deepFreeze({
    lower: sorted[lowerRank - 1]!,
    upper: sorted[upperRank - 1]!,
    lowerRank,
    upperRank,
    coverage,
  });
}

export function classifyRecorderCoreGate(
  interval: GateInterval,
  gateBudgetMs: number,
): Exclude<RecorderCoreGateStatus, 'invalid'> {
  const lower = requireFinite(interval.lower, 'confidence interval lower');
  const upper = requireFinite(interval.upper, 'confidence interval upper');
  if (lower > upper) {
    throw new TypeError('confidence interval bounds must be ordered');
  }
  const gate = requireFiniteNonNegative(gateBudgetMs, 'gate budget');
  if (upper <= gate) return 'pass';
  if (lower > gate) return 'fail';
  return 'inconclusive';
}

export function validateRecorderCoreValidity(
  input: RecorderCoreValidityInput,
): RecorderCoreValidity {
  const lightBatchCount = requirePositiveInteger(
    input.lightBatchCount,
    'light batch count',
  );
  const expectedRecordsPerLightBatch = requirePositiveInteger(
    input.expectedRecordsPerLightBatch,
    'expected records per LIGHT batch',
  );
  const admittedRecords = requireFiniteNonNegative(
    input.admittedRecords,
    'admitted records',
  );
  const encodedBytes = requireFiniteNonNegative(
    input.encodedBytes,
    'encoded bytes',
  );
  const drops = requireFiniteNonNegative(input.drops, 'drops');
  const maxSessionEncodedByteOccupancy = requireFiniteNonNegative(
    input.maxSessionEncodedByteOccupancy,
    'maximum session encoded-byte occupancy',
  );
  const ringLimitBytes = requireFiniteNonNegative(
    input.ringLimitBytes,
    'ring limit bytes',
  );
  const issues: string[] = [];
  const expectedRecords = lightBatchCount * expectedRecordsPerLightBatch;
  if (
    !Number.isSafeInteger(admittedRecords) ||
    admittedRecords !== expectedRecords
  ) {
    issues.push(
      'admitted record count does not match the fixed LIGHT workload',
    );
  }
  if (!Number.isSafeInteger(drops) || drops !== 0) {
    issues.push('recorder reported dropped records');
  }
  if (encodedBytes <= 0) {
    issues.push('measured encoded bytes must be positive');
  }
  if (ringLimitBytes <= 0) {
    issues.push('ring byte limit must be positive');
  }
  if (maxSessionEncodedByteOccupancy >= ringLimitBytes) {
    issues.push('recorder session has no strict encoded-byte headroom');
  }
  return deepFreeze({
    valid: issues.length === 0,
    issues,
    lightBatchCount,
    expectedRecordsPerLightBatch,
    admittedRecords,
    encodedBytes,
    drops,
    maxSessionEncodedByteOccupancy,
    ringLimitBytes,
    headroomBytes: ringLimitBytes - maxSessionEncodedByteOccupancy,
  });
}

export function calculateRecorderCoreSuperblockDelta(
  orientation: RecorderCoreCrossoverOrientation,
  observations: readonly Pick<RecorderCoreObservation, 'mode' | 'durationMs'>[],
  framesPerObservation: number,
): number {
  const expectedModes: readonly RecorderCoreMode[] =
    orientation === 'ABBA'
      ? ['off', 'light', 'light', 'off']
      : orientation === 'BAAB'
        ? ['light', 'off', 'off', 'light']
        : (() => {
            throw new TypeError('orientation must be ABBA or BAAB');
          })();
  requirePositiveInteger(framesPerObservation, 'frames per observation');
  if (!Array.isArray(observations) || observations.length !== 4) {
    throw new TypeError('a core superblock must contain four observations');
  }
  observations.forEach((observation, index) => {
    if (observation.mode !== expectedModes[index]) {
      throw new TypeError(
        'core superblock observations must match orientation',
      );
    }
    requireFiniteNonNegative(
      observation.durationMs,
      `observations[${index}].durationMs`,
    );
  });
  const lightMean =
    observations
      .filter(({ mode }) => mode === 'light')
      .reduce((sum, { durationMs }) => sum + durationMs, 0) / 2;
  const offMean =
    observations
      .filter(({ mode }) => mode === 'off')
      .reduce((sum, { durationMs }) => sum + durationMs, 0) / 2;
  return (lightMean - offMean) / framesPerObservation;
}

function dropTotal(drain: TraceRecorderDrain): number {
  return Object.values(drain.health.dropped).reduce(
    (total, count) => total + (count ?? 0),
    0,
  );
}

const CORE_BREADCRUMB: TraceRecordInput = deepFreeze({
  kind: 'trace-context',
  priority: 'correctness',
  scopeId: CORE_SCOPE_ID,
});
const CORE_SUMMARY: TraceRecordInput = deepFreeze({
  kind: 'frame-summary',
  priority: 'performance',
  scopeId: CORE_SCOPE_ID,
});

function runControlFrame(checksum: number, frameIndex: number): number {
  return Math.imul(checksum ^ frameIndex, 1_664_525) + 1_013_904_223;
}

function runCoreSuperblock(
  superblockIndex: number,
  orientation: RecorderCoreCrossoverOrientation,
  options: RunRecorderCoreOverheadGateOptions,
  totals: MeasurementTotals | undefined,
): RecorderCoreSuperblock {
  const modes: readonly RecorderCoreMode[] =
    orientation === 'ABBA'
      ? ['off', 'light', 'light', 'off']
      : ['light', 'off', 'off', 'light'];
  const createLightRecorder =
    options.createLightRecorder ??
    ((recorderOptions: CanvasTraceRecorderOptions) =>
      new CanvasTraceRecorder(recorderOptions));
  const observations: RecorderCoreObservation[] = [];

  for (
    let observationIndex = 0;
    observationIndex < modes.length;
    observationIndex += 1
  ) {
    const mode = modes[observationIndex]!;
    let checksum = 0x811c9dc5;
    if (mode === 'off') {
      options.collectGarbage();
      const startedAtMs = requireFiniteNonNegative(
        options.clock(),
        'clock reading',
      );
      for (
        let frameIndex = 0;
        frameIndex < RECORDER_CORE_GATE_POLICY.framesPerObservation;
        frameIndex += 1
      ) {
        checksum = runControlFrame(checksum, frameIndex);
      }
      const endedAtMs = requireFiniteNonNegative(
        options.clock(),
        'clock reading',
      );
      if (endedAtMs < startedAtMs)
        throw new TypeError('clock readings must be monotonic');
      observations.push({
        mode,
        durationMs: endedAtMs - startedAtMs,
        controlChecksum: checksum >>> 0,
        encodedBytes: 0,
        admittedRecords: 0,
        drops: 0,
        sessionEncodedByteOccupancy: 0,
      });
      continue;
    }

    let encodedBytes = 0;
    let admittedRecords = 0;
    let drain: TraceRecorderDrain | undefined;
    let stopAttempted = false;
    const recorder = createLightRecorder({
      producerId: CORE_PRODUCER_ID,
      nowMonotonicMs: options.clock,
      lightMaxAgeMs: Number.MAX_SAFE_INTEGER,
      lightMaxBytes: RECORDER_CORE_GATE_POLICY.ringLimitBytes,
      encodeRecord(record) {
        const encoded = TEXT_ENCODER.encode(JSON.stringify(record));
        encodedBytes += encoded.byteLength;
        return encoded;
      },
    });
    try {
      recorder.startLight({
        sessionId: `recorder-core-${superblockIndex}-${observationIndex}`,
      });
      options.collectGarbage();
      const startedAtMs = requireFiniteNonNegative(
        options.clock(),
        'clock reading',
      );
      for (
        let frameIndex = 0;
        frameIndex < RECORDER_CORE_GATE_POLICY.framesPerObservation;
        frameIndex += 1
      ) {
        checksum = runControlFrame(checksum, frameIndex);
        if (recorder.record(CORE_BREADCRUMB) !== null) admittedRecords += 1;
        if (recorder.record(CORE_SUMMARY) !== null) admittedRecords += 1;
      }
      const endedAtMs = requireFiniteNonNegative(
        options.clock(),
        'clock reading',
      );
      if (endedAtMs < startedAtMs)
        throw new TypeError('clock readings must be monotonic');
      stopAttempted = true;
      drain = recorder.stop();
      const drops = dropTotal(drain);
      const sessionEncodedByteOccupancy = drain.health.lightRetainedBytes;
      observations.push({
        mode,
        durationMs: endedAtMs - startedAtMs,
        controlChecksum: checksum >>> 0,
        encodedBytes,
        admittedRecords,
        drops,
        sessionEncodedByteOccupancy,
      });
      if (totals !== undefined) {
        totals.lightBatchCount += 1;
        totals.admittedRecords += admittedRecords;
        totals.encodedBytes += encodedBytes;
        totals.drops += drops;
        totals.maxSessionEncodedByteOccupancy = Math.max(
          totals.maxSessionEncodedByteOccupancy,
          sessionEncodedByteOccupancy,
        );
      }
    } finally {
      if (!stopAttempted) recorder.stop();
    }
  }

  return deepFreeze({
    superblockIndex,
    orientation,
    observations,
    batchMeanPerFrameDeltaMs: calculateRecorderCoreSuperblockDelta(
      orientation,
      observations,
      RECORDER_CORE_GATE_POLICY.framesPerObservation,
    ),
  });
}

function nearestRank(samples: readonly number[], quantile: number): number {
  const sorted = samples.map((sample, index) =>
    requireFinite(sample, `samples[${index}]`),
  );
  sorted.sort((left, right) => left - right);
  return sorted[Math.ceil(quantile * sorted.length) - 1]!;
}

export function runRecorderCoreOverheadGate(
  options: RunRecorderCoreOverheadGateOptions,
): RecorderCoreOverheadGateResult {
  if (typeof options.clock !== 'function')
    throw new TypeError('clock must be a function');
  if (typeof options.collectGarbage !== 'function') {
    throw new TypeError('collectGarbage must be a function');
  }
  if (
    options.createLightRecorder !== undefined &&
    typeof options.createLightRecorder !== 'function'
  ) {
    throw new TypeError('createLightRecorder must be a function');
  }
  const seed = requireUint32(options.seed, 'gate seed');
  const warmupOrientations = createBalancedCrossoverOrientations(
    RECORDER_CORE_GATE_POLICY.warmupSuperblocks,
    seed ^ 0x9e37_79b9,
  );
  const measuredOrientations = createBalancedCrossoverOrientations(
    RECORDER_CORE_GATE_POLICY.measuredSuperblocks,
    seed,
  );
  const warmupSuperblocks = warmupOrientations.map((orientation, index) =>
    runCoreSuperblock(index, orientation, options, undefined),
  );
  const totals: MeasurementTotals = {
    lightBatchCount: 0,
    admittedRecords: 0,
    encodedBytes: 0,
    drops: 0,
    maxSessionEncodedByteOccupancy: 0,
  };
  const measuredSuperblocks = measuredOrientations.map((orientation, index) =>
    runCoreSuperblock(index, orientation, options, totals),
  );
  const deltas = measuredSuperblocks.map(
    ({ batchMeanPerFrameDeltaMs }) => batchMeanPerFrameDeltaMs,
  );
  const p95BatchMeanPerFrameDeltaMs = nearestRank(
    deltas,
    RECORDER_CORE_GATE_POLICY.quantile,
  );
  const ci95 = orderStatisticQuantileConfidenceInterval(deltas, {
    quantile: RECORDER_CORE_GATE_POLICY.quantile,
    confidenceLevel: RECORDER_CORE_GATE_POLICY.confidenceLevel,
  });
  const validity = validateRecorderCoreValidity({
    ...totals,
    expectedRecordsPerLightBatch:
      RECORDER_CORE_GATE_POLICY.framesPerObservation *
      RECORDER_CORE_GATE_POLICY.recordsPerLightFrame,
    ringLimitBytes: RECORDER_CORE_GATE_POLICY.ringLimitBytes,
  });
  const orientationBalance = {
    ABBA: measuredOrientations.filter((orientation) => orientation === 'ABBA')
      .length,
    BAAB: measuredOrientations.filter((orientation) => orientation === 'BAAB')
      .length,
  };
  const toFrameBudgetPercent = (value: number): number =>
    (value / RECORDER_CORE_GATE_POLICY.frameBudgetMs) * 100;

  return deepFreeze({
    policyVersion: RECORDER_CORE_GATE_POLICY.policyVersion,
    timingScope: RECORDER_CORE_GATE_POLICY.timingScope,
    status: validity.valid
      ? classifyRecorderCoreGate(ci95, RECORDER_CORE_GATE_POLICY.gateBudgetMs)
      : 'invalid',
    frameRateHz: RECORDER_CORE_GATE_POLICY.frameRateHz,
    frameBudgetMs: RECORDER_CORE_GATE_POLICY.frameBudgetMs,
    gatePercent: RECORDER_CORE_GATE_POLICY.gatePercent,
    gateBudgetMs: RECORDER_CORE_GATE_POLICY.gateBudgetMs,
    framesPerObservation: RECORDER_CORE_GATE_POLICY.framesPerObservation,
    warmupSuperblockCount: RECORDER_CORE_GATE_POLICY.warmupSuperblocks,
    measuredSuperblockCount: RECORDER_CORE_GATE_POLICY.measuredSuperblocks,
    independentUnitCount: measuredSuperblocks.length,
    seed,
    orientationBalance,
    p95BatchMeanPerFrameDeltaMs,
    ci95,
    frameBudgetPercent: {
      point: toFrameBudgetPercent(p95BatchMeanPerFrameDeltaMs),
      lower: toFrameBudgetPercent(ci95.lower),
      upper: toFrameBudgetPercent(ci95.upper),
    },
    validity,
    exclusions: [...RECORDER_CORE_GATE_POLICY.exclusions],
    warmupSuperblocks,
    measuredSuperblocks,
  });
}
