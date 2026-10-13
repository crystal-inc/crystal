export type NativeInvoke = (
  command: string,
  args?: unknown,
) => Promise<unknown>;

interface PendingInvoke {
  command: string;
  args: unknown;
  key: string | null;
  promise: Promise<unknown>;
  resolve(value: unknown): void;
  reject(reason: unknown): void;
  causal: PendingCausalAggregate | undefined;
  timing?: PendingTiming;
}

interface PendingCausalAggregate {
  surviving: NativeInvokeCausalMetadata | undefined;
  superseded: NativeInvokeCausalMetadata[] | undefined;
  supersededTotal: number;
  supersededDigest: number;
}

export interface NativeInvokeCausalMetadata {
  readonly producerId: number;
  readonly producerSeq: number;
}

export interface NativeInvokeCoalescedEvent {
  readonly key: string;
  readonly surviving: NativeInvokeCausalMetadata;
  readonly superseded: readonly NativeInvokeCausalMetadata[];
  readonly supersededTotal: number;
  readonly supersededDigest: number;
}

export type NativeInvokeCoalescedObserver = (
  event: NativeInvokeCoalescedEvent,
) => void;

export type NativeInvokeArgCoalescer = (
  key: string,
  queuedArgs: unknown,
  incomingArgs: unknown,
) => unknown;

/** Development-only observations; no command arguments or result data are retained. */
export interface NativeInvokeTimingEvent {
  readonly command: string;
  readonly invocationSeq: number;
  readonly phase: 'dispatch' | 'fulfilled' | 'rejected' | 'closed';
  readonly queueWaitMs: number;
  readonly survivorWaitMs: number;
  /** Dispatch-to-acknowledgement/closure time; absent while merely dispatched. */
  readonly serviceMs?: number;
  readonly totalMs: number;
  readonly backlogAtEnqueue: number;
  readonly pendingAtDispatch: number;
  readonly coalescedTotal: number;
  /** False when this invocation crossed a trace-session boundary. */
  readonly recordable: boolean;
  readonly cause?: NativeInvokeCausalMetadata;
}

export interface NativeInvokeDiagnostics {
  recordingToken(): symbol | null;
  now(): number;
  onTiming(event: NativeInvokeTimingEvent): void;
}

interface PendingTiming {
  recordingToken: symbol;
  invocationSeq: number;
  enqueuedAt: number;
  survivorAt: number;
  dispatchedAt?: number;
  backlogAtEnqueue: number;
  pendingAtDispatch: number;
  coalescedTotal: number;
  settled: boolean;
}

const MAX_SUPERSEDED_SAMPLE = 8;
const MAX_SAFE_DIGEST = (1n << 53n) - 1n;
const DIGEST_MULTIPLIER = 1_099_511_628_211n;
const DIGEST_SEED = Number(14_695_981_039_346_656_037n & MAX_SAFE_DIGEST);

function appendDigest(
  digest: number,
  metadata: NativeInvokeCausalMetadata,
): number {
  let next = BigInt(digest);
  for (const value of [metadata.producerId, metadata.producerSeq]) {
    next ^= BigInt(value);
    next = (next * DIGEST_MULTIPLIER) & MAX_SAFE_DIGEST;
  }
  return Number(next);
}

function normalizeCausalMetadata(
  metadata: NativeInvokeCausalMetadata | undefined,
): NativeInvokeCausalMetadata | undefined {
  if (metadata === undefined) return undefined;
  try {
    const producerId = metadata.producerId;
    const producerSeq = metadata.producerSeq;
    if (
      !Number.isSafeInteger(producerId) ||
      producerId <= 0 ||
      producerId > 0xffff ||
      !Number.isSafeInteger(producerSeq) ||
      producerSeq <= 0
    ) {
      return undefined;
    }
    return { producerId, producerSeq };
  } catch {
    return undefined;
  }
}

function causalAggregate(
  surviving: NativeInvokeCausalMetadata,
): PendingCausalAggregate {
  return {
    surviving,
    superseded: undefined,
    supersededTotal: 0,
    supersededDigest: DIGEST_SEED,
  };
}

function supersedeSurvivor(aggregate: PendingCausalAggregate): void {
  const superseded = aggregate.surviving;
  if (superseded === undefined) return;
  const sample = (aggregate.superseded ??= []);
  if (sample.length < MAX_SUPERSEDED_SAMPLE) sample.push(superseded);
  aggregate.supersededTotal = Math.min(
    Number.MAX_SAFE_INTEGER,
    aggregate.supersededTotal + 1,
  );
  aggregate.supersededDigest = appendDigest(
    aggregate.supersededDigest,
    superseded,
  );
}

function reportTiming(
  next: PendingInvoke,
  phase: NativeInvokeTimingEvent['phase'],
  diagnostics: NativeInvokeDiagnostics | undefined,
  pendingAtDispatch: number,
): void {
  if (!import.meta.env.DEV || diagnostics === undefined) return;
  const timing = next.timing;
  if (timing === undefined || timing.settled) return;
  try {
    const currentToken = diagnostics.recordingToken();
    if (currentToken === null || currentToken === undefined) {
      next.timing = undefined;
      return;
    }
    const recordable = timing.recordingToken === currentToken;
    const now = diagnostics.now();
    if (phase === 'dispatch') {
      timing.dispatchedAt = now;
      timing.pendingAtDispatch = pendingAtDispatch;
    } else {
      timing.settled = true;
    }
    const dispatch = timing.dispatchedAt ?? now;
    diagnostics.onTiming({
      command: next.command,
      invocationSeq: timing.invocationSeq,
      phase,
      queueWaitMs: Math.max(0, dispatch - timing.enqueuedAt),
      survivorWaitMs: Math.max(0, dispatch - timing.survivorAt),
      ...(phase === 'dispatch' || timing.dispatchedAt === undefined
        ? {}
        : { serviceMs: Math.max(0, now - dispatch) }),
      totalMs: Math.max(0, now - timing.enqueuedAt),
      backlogAtEnqueue: timing.backlogAtEnqueue,
      pendingAtDispatch: timing.pendingAtDispatch,
      coalescedTotal: timing.coalescedTotal,
      recordable,
      ...(next.causal?.surviving === undefined
        ? {}
        : { cause: next.causal.surviving }),
    });
  } catch {
    next.timing = undefined;
    // Clock/observer failures must never alter dispatch or promise settlement.
  }
}

export class NativeInvokeQueue {
  private readonly invokeHost: NativeInvoke;
  private readonly keyFor: (command: string) => string | null;
  private readonly pending: PendingInvoke[] = [];
  private active: PendingInvoke | null = null;
  private running = false;
  private closed = false;
  private closedReason: unknown = undefined;
  private readonly onCoalesced: NativeInvokeCoalescedObserver | undefined;
  private readonly coalesceArgs: NativeInvokeArgCoalescer | undefined;
  private readonly groupFor: ((key: string) => string | null) | undefined;

  declare private readonly diagnostics: NativeInvokeDiagnostics | undefined;
  declare private timingSequence: number;

  constructor(
    invokeHost: NativeInvoke,
    keyFor: (command: string) => string | null,
    onCoalesced?: NativeInvokeCoalescedObserver,
    diagnostics?: NativeInvokeDiagnostics,
    coalesceArgs?: NativeInvokeArgCoalescer,
    /** Explicitly equivalent total-state keys may compact within one pending segment. */
    groupFor?: (key: string) => string | null,
  ) {
    this.invokeHost = invokeHost;
    this.keyFor = keyFor;
    this.onCoalesced = onCoalesced;
    this.coalesceArgs = coalesceArgs;
    this.groupFor = groupFor;
    if (import.meta.env.DEV) {
      this.diagnostics = diagnostics;
      this.timingSequence = 0;
    }
  }

  invoke(
    command: string,
    args?: unknown,
    explicitKey?: string | null,
    causalMetadata?: NativeInvokeCausalMetadata,
  ): Promise<unknown> {
    if (this.closed) return Promise.reject(this.closedReason);
    const key = explicitKey === undefined ? this.keyFor(command) : explicitKey;
    const normalizedMetadata =
      this.onCoalesced === undefined
        ? undefined
        : normalizeCausalMetadata(causalMetadata);
    if (key !== null) {
      const group = this.groupFor?.(key) ?? null;
      for (let index = this.pending.length - 1; index >= 0; index--) {
        const queued = this.pending[index]!;
        if (queued.key === key) {
          const coalescedArgs = this.coalesceArgs?.(key, queued.args, args);
          if (queued.causal !== undefined) {
            supersedeSurvivor(queued.causal);
            queued.causal.surviving = normalizedMetadata;
          } else if (normalizedMetadata !== undefined) {
            queued.causal = causalAggregate(normalizedMetadata);
          }
          if (import.meta.env.DEV && queued.timing !== undefined) {
            try {
              const currentToken = this.diagnostics!.recordingToken();
              if (currentToken === null) {
                queued.timing = undefined;
              } else {
                const now = this.diagnostics!.now();
                queued.timing.recordingToken = currentToken;
                queued.timing.survivorAt = now;
                queued.timing.coalescedTotal += 1;
              }
            } catch {
              queued.timing = undefined;
            }
          }
          queued.args = this.coalesceArgs === undefined ? args : coalescedArgs;
          // Keep the survivor at its newest chronological position. Replacing
          // in its old slot could publish a new surface before an older camera.
          if (group !== null && index !== this.pending.length - 1) {
            this.pending.splice(index, 1);
            this.pending.push(queued);
          }
          return queued.promise;
        }
        // Different keys remain barriers unless the caller explicitly groups
        // equivalent total state. Unknown, content, read and lifecycle work
        // cannot be crossed by such a group's survivor.
        if (
          queued.key !== key &&
          (group === null ||
            queued.key === null ||
            this.groupFor?.(queued.key) !== group)
        )
          break;
      }
    }

    let resolve!: (value: unknown) => void;
    let reject!: (reason: unknown) => void;
    const promise = new Promise<unknown>((resolvePromise, rejectPromise) => {
      resolve = resolvePromise;
      reject = rejectPromise;
    });
    const pending: PendingInvoke = {
      command,
      args,
      key,
      promise,
      resolve,
      reject,
      causal:
        normalizedMetadata === undefined
          ? undefined
          : causalAggregate(normalizedMetadata),
    };
    if (import.meta.env.DEV && this.diagnostics !== undefined) {
      try {
        const recordingToken = this.diagnostics.recordingToken();
        if (recordingToken !== null) {
          const now = this.diagnostics.now();
          pending.timing = {
            recordingToken,
            invocationSeq: ++this.timingSequence,
            enqueuedAt: now,
            survivorAt: now,
            backlogAtEnqueue: this.pending.length + Number(this.running),
            pendingAtDispatch: 0,
            coalescedTotal: 0,
            settled: false,
          };
        }
      } catch {
        // Development instrumentation must never alter queue admission.
      }
    }
    this.pending.push(pending);
    this.drain();
    return promise;
  }

  close(reason: unknown): void {
    if (this.closed) return;
    this.closed = true;
    this.closedReason = reason;
    const active = this.active;
    this.active = null;
    if (import.meta.env.DEV && active?.timing)
      reportTiming(active, 'closed', this.diagnostics, this.pending.length);
    active?.reject(reason);
    for (const pending of this.pending.splice(0)) {
      if (import.meta.env.DEV && pending.timing)
        reportTiming(pending, 'closed', this.diagnostics, this.pending.length);
      pending.reject(reason);
    }
  }

  private drain(): void {
    if (this.running) return;
    const next = this.pending.shift();
    if (!next) return;
    if (this.closed) {
      next.reject(this.closedReason);
      this.drain();
      return;
    }
    this.running = true;
    this.active = next;
    const causal = next.causal;
    if (next.key !== null && causal?.surviving && causal.supersededTotal > 0) {
      try {
        this.onCoalesced?.({
          key: next.key,
          surviving: causal.surviving,
          superseded: causal.superseded ?? [],
          supersededTotal: causal.supersededTotal,
          supersededDigest: causal.supersededDigest,
        });
      } catch {
        // Development instrumentation must never alter queue dispatch.
      }
    }
    if (import.meta.env.DEV && next.timing !== undefined) {
      reportTiming(next, 'dispatch', this.diagnostics, this.pending.length);
    }
    const request =
      next.args === undefined
        ? this.invokeHost(next.command)
        : this.invokeHost(next.command, next.args);
    const settlement =
      import.meta.env.DEV && next.timing !== undefined
        ? request.then(
            (value) => {
              reportTiming(
                next,
                'fulfilled',
                this.diagnostics,
                this.pending.length,
              );
              next.resolve(value);
            },
            (reason) => {
              reportTiming(
                next,
                'rejected',
                this.diagnostics,
                this.pending.length,
              );
              next.reject(reason);
            },
          )
        : request.then(next.resolve, next.reject);
    settlement.finally(() => {
      if (this.active === next) this.active = null;
      this.running = false;
      this.drain();
    });
  }
}
