import {
  bytesToHex,
  type DevTraceChannel,
  type DevTraceEntry,
  type DevTraceStore,
} from '@repo/shared';

export const TRACE_RECORDING_CAPACITY = 10_000;
export const TRACE_COMPLETED_CAPACITY = 10;

export interface TraceRecording {
  readonly id: string;
  readonly startedAt: number;
  readonly endedAt: number;
  readonly durationMs: number;
  readonly channels: readonly DevTraceChannel[];
  readonly entries: readonly DevTraceEntry[];
  readonly droppedEvents: number;
}

export interface BackgroundTraceSnapshot {
  readonly capturedAt: number;
  readonly entries: readonly DevTraceEntry[];
  readonly sourceDroppedEntries: number;
  readonly firstSequence: number | null;
  readonly lastSequence: number | null;
}

export type TraceRecordingStartResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: 'already-recording' };

export type TraceRecordingStopResult =
  | { readonly ok: true; readonly recording: TraceRecording }
  | { readonly ok: false; readonly reason: 'not-recording' };

export interface TraceRecorderLifecycleSnapshot {
  readonly isRecording: boolean;
  readonly recordings: readonly TraceRecording[];
}

export interface TraceRecorderOptions {
  readonly recordingCapacity?: number;
  readonly completedCapacity?: number;
  readonly now?: () => number;
  readonly createId?: () => string;
}

export interface TraceRecorder {
  readonly recordingCapacity: number;
  readonly completedCapacity: number;
  /** Stable until start, stop, delete, clear, or active-detach changes lifecycle/list state. */
  getLifecycleSnapshot(): TraceRecorderLifecycleSnapshot;
  /** Notified for lifecycle/list changes only, never for individual trace entries. */
  subscribeLifecycle(listener: () => void): () => void;
  /** Poll-only active entry count; source events do not trigger lifecycle listeners. */
  getActiveCount(): number;
  attach(): () => void;
  start(channels: readonly DevTraceChannel[]): TraceRecordingStartResult;
  stop(): TraceRecordingStopResult;
  deleteRecording(id: string): boolean;
  clearRecordings(): void;
  snapshotBackground(): BackgroundTraceSnapshot;
}

interface ActiveRecording {
  readonly id: string;
  readonly startedAt: number;
  readonly channels: readonly DevTraceChannel[];
  readonly selectedChannels: ReadonlySet<DevTraceChannel>;
  readonly entries: (DevTraceEntry | undefined)[];
  head: number;
  size: number;
  droppedEvents: number;
}

function capacity(value: number | undefined, fallback: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.max(1, Math.floor(value));
}

function uuidFromRandomValues(
  randomSource: Pick<Crypto, 'getRandomValues'>,
): string {
  const bytes = randomSource.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytesToHex(bytes);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function localDiagnosticUuid(timestampMs: number, sequence: number): string {
  const normalizedTimestamp = Number.isFinite(timestampMs)
    ? Math.max(0, Math.floor(timestampMs))
    : 0;
  const timeHex = normalizedTimestamp.toString(16).padStart(12, '0').slice(-12);
  const sequenceHex = sequence.toString(16).padStart(12, '0').slice(-12);
  return `${timeHex.slice(4)}-${timeHex.slice(0, 4)}-4000-8000-${sequenceHex}`;
}

function createDefaultIdGenerator(now: () => number): () => string {
  let fallbackSequence = 0;
  return () => {
    const runtimeCrypto = typeof crypto === 'undefined' ? undefined : crypto;
    try {
      if (typeof runtimeCrypto?.randomUUID === 'function')
        return runtimeCrypto.randomUUID();
      if (typeof runtimeCrypto?.getRandomValues === 'function') {
        return uuidFromRandomValues(runtimeCrypto);
      }
    } catch {
      // A partially implemented WebView crypto API falls through to the local id.
    }
    // Diagnostic-only fallback: timestamp + controller-local sequence, never security-sensitive.
    return localDiagnosticUuid(now(), ++fallbackSequence);
  };
}

function copyAndFreeze(
  value: unknown,
  copies = new WeakMap<object, unknown>(),
): unknown {
  if (value === null || typeof value !== 'object') return value;
  const existing = copies.get(value);
  if (existing) return existing;
  if (Array.isArray(value)) {
    const copy: unknown[] = [];
    copies.set(value, copy);
    for (const entry of value) copy.push(copyAndFreeze(entry, copies));
    return Object.freeze(copy);
  }
  const copy: Record<string, unknown> = {};
  copies.set(value, copy);
  for (const [key, entry] of Object.entries(value)) {
    copy[key] = copyAndFreeze(entry, copies);
  }
  return Object.freeze(copy);
}

function freezeEntry(entry: DevTraceEntry): DevTraceEntry {
  return Object.freeze({
    sequence: entry.sequence,
    elapsedMs: entry.elapsedMs,
    channel: entry.channel,
    event: entry.event,
    details: copyAndFreeze(entry.details) as DevTraceEntry['details'],
  });
}

function freezeEntries(
  entries: readonly DevTraceEntry[],
): readonly DevTraceEntry[] {
  return Object.freeze(entries.map(freezeEntry));
}

function orderedActiveEntries(
  active: ActiveRecording,
): readonly DevTraceEntry[] {
  const entries = Array.from(
    { length: active.size },
    (_, index) =>
      active.entries[(active.head + index) % active.entries.length]!,
  );
  return Object.freeze(entries);
}

function makeBackgroundSnapshot(
  capturedAt: number,
  entries: readonly DevTraceEntry[],
  sourceDroppedEntries: number,
): BackgroundTraceSnapshot {
  return Object.freeze({
    capturedAt,
    entries: Object.freeze([...entries]),
    sourceDroppedEntries,
    firstSequence: entries[0]?.sequence ?? null,
    lastSequence: entries.at(-1)?.sequence ?? null,
  });
}

/**
 * Filters an already-captured background snapshot. It never reads a trace store,
 * which lets callers change channel selection without mixing in newer events.
 */
export function filterBackgroundSnapshot(
  snapshot: BackgroundTraceSnapshot,
  channels: readonly DevTraceChannel[],
): BackgroundTraceSnapshot {
  const selectedChannels = new Set(channels);
  const entries = snapshot.entries.filter((entry) =>
    selectedChannels.has(entry.channel),
  );
  return makeBackgroundSnapshot(
    snapshot.capturedAt,
    entries,
    snapshot.sourceDroppedEntries,
  );
}

/**
 * Captures selected future trace entries into bounded immutable recordings.
 * Attachment is explicit so construction remains safe during React rendering.
 * Source entries are expected to be normalized `DevTraceEntry` values from the
 * shared trace store; the recorder still copies and freezes them at capture.
 */
export function createTraceRecorder(
  source: DevTraceStore,
  options: TraceRecorderOptions = {},
): TraceRecorder {
  const recordingCapacity = capacity(
    options.recordingCapacity,
    TRACE_RECORDING_CAPACITY,
  );
  const completedCapacity = capacity(
    options.completedCapacity,
    TRACE_COMPLETED_CAPACITY,
  );
  const now = options.now ?? Date.now;
  const createId = options.createId ?? createDefaultIdGenerator(now);
  const lifecycleListeners = new Set<() => void>();
  const completed: TraceRecording[] = [];
  let recordings: readonly TraceRecording[] = Object.freeze([]);
  let lifecycleSnapshot: TraceRecorderLifecycleSnapshot = Object.freeze({
    isRecording: false,
    recordings,
  });
  let active: ActiveRecording | null = null;
  let attachment: (() => void) | null = null;

  const publishLifecycle = () => {
    recordings = Object.freeze([...completed]);
    lifecycleSnapshot = Object.freeze({
      isRecording: active !== null,
      recordings,
    });
    for (const listener of lifecycleListeners) listener();
  };

  const discardActive = () => {
    if (!active) return;
    active = null;
    publishLifecycle();
  };

  const receiveEntry = (entry: DevTraceEntry) => {
    if (!active || !active.selectedChannels.has(entry.channel)) return;
    const frozenEntry = freezeEntry(entry);
    if (active.size < recordingCapacity) {
      active.entries[(active.head + active.size) % recordingCapacity] =
        frozenEntry;
      active.size += 1;
    } else {
      active.entries[active.head] = frozenEntry;
      active.head = (active.head + 1) % recordingCapacity;
      active.droppedEvents += 1;
    }
  };

  const attach = (): (() => void) => {
    if (attachment) return attachment;
    const unsubscribe = source.subscribe(receiveEntry);
    const detach = () => {
      if (attachment !== detach) return;
      attachment = null;
      unsubscribe();
      discardActive();
    };
    attachment = detach;
    return detach;
  };

  return {
    recordingCapacity,
    completedCapacity,
    getLifecycleSnapshot() {
      return lifecycleSnapshot;
    },
    subscribeLifecycle(listener) {
      lifecycleListeners.add(listener);
      return () => lifecycleListeners.delete(listener);
    },
    getActiveCount() {
      return active?.size ?? 0;
    },
    attach,
    start(channels) {
      if (active) return { ok: false, reason: 'already-recording' };
      const frozenChannels = Object.freeze([...channels]);
      active = {
        id: createId(),
        startedAt: now(),
        channels: frozenChannels,
        selectedChannels: new Set(frozenChannels),
        entries: new Array<DevTraceEntry | undefined>(recordingCapacity),
        head: 0,
        size: 0,
        droppedEvents: 0,
      };
      publishLifecycle();
      return { ok: true };
    },
    stop() {
      if (!active) return { ok: false, reason: 'not-recording' };
      const ending = active;
      active = null;
      const endedAt = now();
      const recording: TraceRecording = Object.freeze({
        id: ending.id,
        startedAt: ending.startedAt,
        endedAt,
        durationMs: endedAt - ending.startedAt,
        channels: ending.channels,
        entries: orderedActiveEntries(ending),
        droppedEvents: ending.droppedEvents,
      });
      completed.push(recording);
      if (completed.length > completedCapacity)
        completed.splice(0, completed.length - completedCapacity);
      publishLifecycle();
      return { ok: true, recording };
    },
    deleteRecording(id) {
      const index = completed.findIndex((recording) => recording.id === id);
      if (index < 0) return false;
      completed.splice(index, 1);
      publishLifecycle();
      return true;
    },
    clearRecordings() {
      if (completed.length === 0) return;
      completed.length = 0;
      publishLifecycle();
    },
    snapshotBackground() {
      const entries = freezeEntries(source.entries);
      return makeBackgroundSnapshot(now(), entries, source.droppedEntries);
    },
  };
}
