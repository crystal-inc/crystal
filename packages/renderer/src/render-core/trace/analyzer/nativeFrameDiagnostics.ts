export interface NativeDiagnosticMetric {
  readonly id: number;
  readonly name: string;
  readonly unit: string;
  /** Total declared by the first native profile catalog containing this metric. */
  readonly addedInSampleTotal?: number;
}

export interface NativeMetricSummary {
  readonly unit: string;
  readonly samples: number;
  readonly p50: number;
  readonly p95: number;
  readonly p99: number;
}

export interface NativeDiagnosticFrame {
  readonly key: string;
  readonly sessionId: string;
  readonly producerId: number;
  readonly nativeFrameId: number;
  readonly complete: boolean;
  readonly issues: readonly string[];
  readonly metrics: Readonly<Record<string, number>>;
}

export interface NativeDurationSample {
  readonly key: string;
  readonly durationUs: number;
}

export interface NativeQueueEvent {
  readonly sessionId: string;
  readonly producerId: number;
  readonly producerSeq?: number;
  readonly phase: number;
  readonly originalWaitMs: number;
  readonly survivingWaitMs: number;
  readonly ipcServiceMs?: number;
  readonly totalAgeMs: number;
  readonly backlogAtEnqueue: number;
  readonly pendingAtDispatch?: number;
  readonly coalescedTotal: number;
  readonly commandClass: number;
  readonly queueSequence: number;
}

export interface NativeFrameDiagnosticAnalysis {
  readonly issues: readonly string[];
  readonly frames: readonly NativeDiagnosticFrame[];
  readonly incompleteFrameCount: number;
  readonly nativeDurations: readonly NativeDurationSample[];
  readonly nativeDurationPercentiles?: Omit<NativeMetricSummary, 'unit'> & {
    readonly unit: 'us';
  };
  readonly phasePercentiles: Readonly<Record<string, NativeMetricSummary>>;
  readonly queueEvents: readonly NativeQueueEvent[];
}

export interface NativeFunctionHotspot {
  readonly name: string;
  readonly calls?: NativeMetricSummary;
  readonly inclusiveUs?: NativeMetricSummary;
  readonly selfUs?: NativeMetricSummary;
  readonly maxUs?: NativeMetricSummary;
}

export interface NativePhaseHotspot {
  readonly name: string;
  readonly timing: NativeMetricSummary;
}

export interface NativeQueueSummary {
  readonly events: number;
  readonly originalWaitMs: NativeMetricSummary;
  readonly survivingWaitMs: NativeMetricSummary;
  readonly serviceMs?: NativeMetricSummary;
  readonly totalAgeMs: NativeMetricSummary;
  readonly backlogAtEnqueue: NativeMetricSummary;
  readonly pendingAtDispatch?: NativeMetricSummary;
  readonly coalescedTotal: NativeMetricSummary;
}

export interface NativeFrameDiagnosticSummary {
  readonly integrity: {
    readonly totalFrames: number;
    readonly completeFrames: number;
    readonly incompleteFrames: number;
    readonly issues: readonly string[];
  };
  readonly nativeFrame?: NativeFrameDiagnosticAnalysis['nativeDurationPercentiles'];
  readonly functions: readonly NativeFunctionHotspot[];
  readonly phases: readonly NativePhaseHotspot[];
  readonly frameCommitQueue?: NativeQueueSummary;
}

interface Sample {
  subjectId: number;
  score: number;
}

interface MutableFrame {
  sessionId: string;
  producerId: number;
  nativeFrameId: number;
  shards: Map<number, { samples: readonly Sample[]; sampleTotal?: number }>;
  issues: string[];
}

const DETAILS_SITE_ID = 19;
const QUEUE_SITE_ID = 18;
const SAMPLES_PER_SHARD = 16;

function object(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function finite(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value)
    ? value
    : undefined;
}

function positiveInteger(value: unknown): number | undefined {
  const number = finite(value);
  return number !== undefined && Number.isSafeInteger(number) && number > 0
    ? number
    : undefined;
}

function coordinates(value: Record<string, unknown>) {
  const sessionId =
    typeof value.sessionId === 'string' ? value.sessionId : undefined;
  const producerId = positiveInteger(value.producerId);
  const nativeFrameId = positiveInteger(value.nativeFrameId);
  return sessionId && producerId && nativeFrameId
    ? { sessionId, producerId, nativeFrameId }
    : undefined;
}

function frameKey(
  sessionId: string,
  producerId: number,
  nativeFrameId: number,
): string {
  return `${sessionId}:${producerId}:${nativeFrameId}`;
}

function parseSamples(value: unknown): readonly Sample[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    const sample = object(entry);
    const subjectId = positiveInteger(sample?.subjectId);
    const score = finite(sample?.score);
    return subjectId && score !== undefined ? [{ subjectId, score }] : [];
  });
}

function parseQueueFacts(value: Record<string, unknown>): readonly Sample[] {
  const payload = object(value.payload);
  if (payload?.kind !== 'metrics' || !Array.isArray(payload.facts)) {
    return parseSamples(value.samples);
  }
  return payload.facts.flatMap((entry) => {
    const fact = object(entry);
    const subjectId = positiveInteger(fact?.metricId);
    const score = finite(fact?.value);
    return fact?.kind === 'number' && subjectId && score !== undefined
      ? [{ subjectId, score }]
      : [];
  });
}

function percentile(values: readonly number[], probability: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  if (sorted.length === 1) return sorted[0]!;
  const position = (sorted.length - 1) * probability;
  const lower = Math.floor(position);
  const fraction = position - lower;
  return (
    sorted[lower]! + (sorted[Math.ceil(position)]! - sorted[lower]!) * fraction
  );
}

function summarize(
  values: readonly number[],
  unit: string,
): NativeMetricSummary {
  return {
    unit,
    samples: values.length,
    p50: percentile(values, 0.5),
    p95: percentile(values, 0.95),
    p99: percentile(values, 0.99),
  };
}

function parseQueueEvent(
  value: Record<string, unknown>,
): NativeQueueEvent | undefined {
  if (value.siteId !== QUEUE_SITE_ID) return undefined;
  const sessionId =
    typeof value.sessionId === 'string' ? value.sessionId : undefined;
  const producerId = positiveInteger(value.producerId);
  const byId = new Map(
    parseQueueFacts(value).map((sample) => [sample.subjectId, sample.score]),
  );
  const alwaysRequired = [1, 2, 3, 5, 6, 8, 9, 10];
  if (!sessionId || !producerId || alwaysRequired.some((id) => !byId.has(id))) {
    return undefined;
  }
  return {
    sessionId,
    producerId,
    ...(positiveInteger(value.producerSeq) === undefined
      ? {}
      : { producerSeq: positiveInteger(value.producerSeq) }),
    phase: byId.get(1)!,
    originalWaitMs: byId.get(2)!,
    survivingWaitMs: byId.get(3)!,
    ...(byId.has(4) ? { ipcServiceMs: byId.get(4)! } : {}),
    totalAgeMs: byId.get(5)!,
    backlogAtEnqueue: byId.get(6)!,
    ...(byId.has(7) ? { pendingAtDispatch: byId.get(7)! } : {}),
    coalescedTotal: byId.get(8)!,
    commandClass: byId.get(9)!,
    queueSequence: byId.get(10)!,
  };
}

export function analyzeNativeFrameDiagnostics(
  records: readonly unknown[],
  catalog: readonly NativeDiagnosticMetric[],
): NativeFrameDiagnosticAnalysis {
  const catalogById = new Map(catalog.map((metric) => [metric.id, metric]));
  const catalogNames = new Set(catalog.map((metric) => metric.name));
  if (
    catalogById.size !== catalog.length ||
    catalogNames.size !== catalog.length ||
    catalog.some(
      (metric) =>
        !Number.isSafeInteger(metric.id) ||
        metric.id <= 0 ||
        typeof metric.name !== 'string' ||
        metric.name.trim() === '' ||
        typeof metric.unit !== 'string' ||
        metric.unit.trim() === '',
    )
  ) {
    throw new TypeError('native diagnostic metric catalog is invalid');
  }
  // V2 published sampleTotal before its catalog acquired new metrics. Recover
  // those exact catalogs while retaining strict shard and metric validation.
  const original = catalog.filter(
    (metric) => metric.addedInSampleTotal === undefined,
  );
  const layouts = new Map<number, readonly NativeDiagnosticMetric[]>([
    [original.length, original],
    [catalog.length, catalog],
  ]);
  for (const total of new Set(
    catalog.map((metric) => metric.addedInSampleTotal),
  )) {
    if (total === undefined) continue;
    const layout = catalog.filter(
      (metric) => (metric.addedInSampleTotal ?? 0) <= total,
    );
    if (layout.length !== total)
      throw new TypeError('native diagnostic catalog size is invalid');
    layouts.set(total, layout);
  }
  const mutableFrames = new Map<string, MutableFrame>();
  const nativeDurationByKey = new Map<string, number>();
  const summaryCoordinates = new Map<
    string,
    { sessionId: string; producerId: number; nativeFrameId: number }
  >();
  const deepStreams = new Set<string>();
  const analysisIssues: string[] = [];
  const queueEvents: NativeQueueEvent[] = [];

  for (const raw of records) {
    const value = object(raw);
    if (!value) continue;
    const queue = parseQueueEvent(value);
    if (queue) queueEvents.push(queue);
    const position = coordinates(value);
    if (!position) continue;
    const key = frameKey(
      position.sessionId,
      position.producerId,
      position.nativeFrameId,
    );
    if (value.kind === 'frame-summary') {
      summaryCoordinates.set(key, position);
      const durationUs = finite(value.durationUs);
      if (durationUs !== undefined) {
        const previous = nativeDurationByKey.get(key);
        if (previous === undefined) nativeDurationByKey.set(key, durationUs);
        else if (previous !== durationUs) {
          analysisIssues.push(
            `conflicting native duration for ${key}: ${previous}us and ${durationUs}us`,
          );
        }
      }
    }
    if (value.kind !== 'canvas-event' || value.siteId !== DETAILS_SITE_ID)
      continue;
    deepStreams.add(`${position.sessionId}:${position.producerId}`);
    let frame = mutableFrames.get(key);
    if (!frame) {
      frame = {
        ...position,
        shards: new Map(),
        issues: [],
      };
      mutableFrames.set(key, frame);
    }
    const shard = positiveInteger(value.count);
    const total = positiveInteger(value.sampleTotal);
    if (!shard) {
      frame.issues.push('invalid diagnostic shard ordinal');
      continue;
    }
    if (frame.shards.has(shard))
      frame.issues.push(`duplicate diagnostic shard ${shard}`);
    else
      frame.shards.set(shard, {
        samples: parseSamples(value.samples),
        sampleTotal: total,
      });
  }

  for (const [key, position] of summaryCoordinates) {
    if (
      deepStreams.has(`${position.sessionId}:${position.producerId}`) &&
      !mutableFrames.has(key)
    ) {
      mutableFrames.set(key, { ...position, shards: new Map(), issues: [] });
    }
  }

  const frames = [...mutableFrames.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, frame]): NativeDiagnosticFrame => {
      const issues = [...frame.issues];
      const declaredTotal = frame.shards.values().next().value?.sampleTotal;
      const layout = layouts.get(declaredTotal ?? catalog.length) ?? catalog;
      const expectedShards = Math.ceil(layout.length / SAMPLES_PER_SHARD);
      for (let shard = 1; shard <= expectedShards; shard++) {
        if (!frame.shards.has(shard))
          issues.push(`missing diagnostic shard ${shard}`);
      }
      for (const shard of frame.shards.keys()) {
        if (shard > expectedShards)
          issues.push(`unexpected diagnostic shard ${shard}`);
      }
      const values = new Map<number, number>();
      for (const shard of [...frame.shards.keys()].sort((a, b) => a - b)) {
        const chunk = frame.shards.get(shard)!;
        const expectedSize =
          shard < expectedShards
            ? SAMPLES_PER_SHARD
            : layout.length - SAMPLES_PER_SHARD * (expectedShards - 1);
        if (chunk.sampleTotal !== layout.length) {
          issues.push(
            `diagnostic shard ${shard} sampleTotal is ${chunk.sampleTotal ?? 'missing'}; expected ${layout.length}`,
          );
        }
        if (shard <= expectedShards && chunk.samples.length !== expectedSize) {
          issues.push(
            `diagnostic shard ${shard} has ${chunk.samples.length} samples; expected ${expectedSize}`,
          );
        }
        for (const sample of chunk.samples) {
          if (!catalogById.has(sample.subjectId)) {
            issues.push(`unknown diagnostic metric id ${sample.subjectId}`);
          } else if (values.has(sample.subjectId)) {
            issues.push(`duplicate diagnostic metric id ${sample.subjectId}`);
          } else {
            values.set(sample.subjectId, sample.score);
          }
        }
      }
      if (frame.shards.size > 0) {
        for (const metric of layout) {
          if (!values.has(metric.id))
            issues.push(`missing diagnostic metric id ${metric.id}`);
        }
      }
      const metrics = Object.fromEntries(
        catalog.flatMap((metric) =>
          values.has(metric.id) ? [[metric.name, values.get(metric.id)!]] : [],
        ),
      );
      return {
        key,
        sessionId: frame.sessionId,
        producerId: frame.producerId,
        nativeFrameId: frame.nativeFrameId,
        complete: issues.length === 0,
        issues,
        metrics,
      };
    });

  const complete = frames.filter((frame) => frame.complete);
  const phasePercentiles = Object.fromEntries(
    catalog.flatMap((metric) => {
      const values = complete
        .map((frame) => frame.metrics[metric.name])
        .filter((value) => value !== undefined);
      return values.length
        ? [[metric.name, summarize(values, metric.unit)]]
        : [];
    }),
  );
  const nativeDurations = [...nativeDurationByKey]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, durationUs]) => ({ key, durationUs }));
  const durationValues = nativeDurations.map(({ durationUs }) => durationUs);

  return {
    issues: analysisIssues,
    frames,
    incompleteFrameCount: frames.length - complete.length,
    nativeDurations,
    ...(durationValues.length
      ? {
          nativeDurationPercentiles: summarize(
            durationValues,
            'us',
          ) as NativeFrameDiagnosticAnalysis['nativeDurationPercentiles'],
        }
      : {}),
    phasePercentiles,
    queueEvents,
  };
}

const FUNCTION_METRIC =
  /^function\.([^.]+)\.(calls|inclusive_us|self_us|max_us)$/;

/**
 * Turns the loss-aware raw analysis into the short report used while profiling.
 * Function rows are ranked by exclusive p95 time, because inclusive timing
 * double-counts nested scopes and cannot identify the owner of work by itself.
 * Queue age stays separate from renderer time so a blocked IPC request cannot
 * be mistaken for slow drawing.
 */
export function summarizeNativeFrameDiagnostics(
  report: NativeFrameDiagnosticAnalysis,
  limit = 15,
): NativeFrameDiagnosticSummary {
  if (!Number.isSafeInteger(limit) || limit <= 0) {
    throw new RangeError('summary limit must be a positive integer');
  }

  const byFunction = new Map<string, NativeFunctionHotspot>();
  for (const [metricName, value] of Object.entries(report.phasePercentiles)) {
    const match = FUNCTION_METRIC.exec(metricName);
    if (!match) continue;
    const [, name, field] = match;
    const previous = byFunction.get(name!) ?? { name: name! };
    const property = {
      calls: 'calls',
      inclusive_us: 'inclusiveUs',
      self_us: 'selfUs',
      max_us: 'maxUs',
    }[field!] as 'calls' | 'inclusiveUs' | 'selfUs' | 'maxUs';
    byFunction.set(name!, { ...previous, [property]: value });
  }

  const functions = [...byFunction.values()]
    .filter((entry) => (entry.calls?.p95 ?? 0) > 0)
    .sort(
      (left, right) =>
        (right.selfUs?.p95 ?? 0) - (left.selfUs?.p95 ?? 0) ||
        (right.inclusiveUs?.p95 ?? 0) - (left.inclusiveUs?.p95 ?? 0) ||
        left.name.localeCompare(right.name),
    )
    .slice(0, limit);

  const phases = Object.entries(report.phasePercentiles)
    .filter(
      ([name, value]) => !name.startsWith('function.') && value.unit === 'us',
    )
    .map(([name, timing]) => ({ name, timing }))
    .sort(
      (left, right) =>
        right.timing.p95 - left.timing.p95 ||
        left.name.localeCompare(right.name),
    )
    .slice(0, limit);

  // phase 2 = fulfilled, command class 1 = frame_commit (schema site 18).
  const frameCommits = report.queueEvents.filter(
    (event) => event.phase === 2 && event.commandClass === 1,
  );
  const service = frameCommits.flatMap((event) =>
    event.ipcServiceMs === undefined ? [] : [event.ipcServiceMs],
  );
  const pending = frameCommits.flatMap((event) =>
    event.pendingAtDispatch === undefined ? [] : [event.pendingAtDispatch],
  );
  const frameCommitQueue = frameCommits.length
    ? {
        events: frameCommits.length,
        originalWaitMs: summarize(
          frameCommits.map((event) => event.originalWaitMs),
          'ms',
        ),
        survivingWaitMs: summarize(
          frameCommits.map((event) => event.survivingWaitMs),
          'ms',
        ),
        ...(service.length ? { serviceMs: summarize(service, 'ms') } : {}),
        totalAgeMs: summarize(
          frameCommits.map((event) => event.totalAgeMs),
          'ms',
        ),
        backlogAtEnqueue: summarize(
          frameCommits.map((event) => event.backlogAtEnqueue),
          'count',
        ),
        ...(pending.length
          ? { pendingAtDispatch: summarize(pending, 'count') }
          : {}),
        coalescedTotal: summarize(
          frameCommits.map((event) => event.coalescedTotal),
          'count',
        ),
      }
    : undefined;

  return {
    integrity: {
      totalFrames: report.frames.length,
      completeFrames: report.frames.length - report.incompleteFrameCount,
      incompleteFrames: report.incompleteFrameCount,
      issues: report.issues,
    },
    ...(report.nativeDurationPercentiles
      ? { nativeFrame: report.nativeDurationPercentiles }
      : {}),
    functions,
    phases,
    ...(frameCommitQueue ? { frameCommitQueue } : {}),
  };
}
