import type { NativeQueueAdmission } from '@repo/product/platform';
import { CANVAS_PROFILER_BUILD } from '@repo/renderer/render-core/latency';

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
  hasCamera?: boolean;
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

/** Lets requests leave before the ones ahead of them are answered. */
export interface NativeInvokeOverlap {
  mayFollow(
    next: { readonly command: string; readonly args: unknown },
    onTheWay: readonly { readonly command: string; readonly args: unknown }[],
  ): boolean;
  /** Dispatched at the end of the running task, so equal keys merge first. */
  gathers(command: string): boolean;
}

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
  onAdmission?(sample: NativeQueueAdmission): void;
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
  if (!CANVAS_PROFILER_BUILD || diagnostics === undefined) return;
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
  /** Dispatched and unanswered, oldest first. */
  private readonly onTheWay: PendingInvoke[] = [];
  private closed = false;
  private closedReason: unknown = undefined;
  private readonly onCoalesced: NativeInvokeCoalescedObserver | undefined;
  private readonly coalesceArgs: NativeInvokeArgCoalescer | undefined;
  private readonly groupFor: ((key: string) => string | null) | undefined;

  private readonly mergeAdjacentKeys:
    ((queued: string, incoming: string) => string | null) | undefined;

  private readonly overlap: NativeInvokeOverlap | undefined;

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
    /** A combined key for unlike but composable adjacent commands, or null at a barrier. */
    mergeAdjacentKeys?: (queued: string, incoming: string) => string | null,
    /** Without it one request is on the way at a time. */
    overlap?: NativeInvokeOverlap,
  ) {
    this.invokeHost = invokeHost;
    this.keyFor = keyFor;
    this.onCoalesced = onCoalesced;
    this.coalesceArgs = coalesceArgs;
    this.groupFor = groupFor;
    this.mergeAdjacentKeys = mergeAdjacentKeys;
    this.overlap = overlap;
    if (CANVAS_PROFILER_BUILD) {
      this.diagnostics = diagnostics;
      this.timingSequence = 0;
    }
  }

  invoke(
    command: string,
    args?: unknown,
    explicitKey?: string | null,
    causalMetadata?: NativeInvokeCausalMetadata,
    hasCamera = false,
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
        const mergedKey =
          queued.key === key
            ? key
            : index === this.pending.length - 1 && queued.key !== null
              ? this.mergeAdjacentKeys?.(queued.key, key)
              : null;
        if (mergedKey != null) {
          const coalescedArgs = this.coalesceArgs?.(
            mergedKey,
            queued.args,
            args,
          );
          queued.key = mergedKey;
          if (queued.causal !== undefined) {
            supersedeSurvivor(queued.causal);
            queued.causal.surviving = normalizedMetadata;
          } else if (normalizedMetadata !== undefined) {
            queued.causal = causalAggregate(normalizedMetadata);
          }
          if (CANVAS_PROFILER_BUILD && queued.timing !== undefined) {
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
          if (CANVAS_PROFILER_BUILD && this.diagnostics?.onAdmission) {
            const replacedCamera = hasCamera && queued.hasCamera === true;
            queued.hasCamera ||= hasCamera;
            this.observeAdmission(command, true, hasCamera, replacedCamera);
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
    if (CANVAS_PROFILER_BUILD && this.diagnostics !== undefined) {
      try {
        const recordingToken = this.diagnostics.recordingToken();
        if (recordingToken !== null) {
          const now = this.diagnostics.now();
          pending.timing = {
            recordingToken,
            invocationSeq: ++this.timingSequence,
            enqueuedAt: now,
            survivorAt: now,
            backlogAtEnqueue: this.pending.length + this.onTheWay.length,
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
    if (CANVAS_PROFILER_BUILD && this.diagnostics?.onAdmission) {
      pending.hasCamera = hasCamera;
      this.observeAdmission(command, false, hasCamera, false);
    }
    // Registrations of one run gather first, so they cross together.
    if (this.overlap?.gathers(command)) queueMicrotask(() => this.drain());
    else this.drain();
    return promise;
  }

  close(reason: unknown): void {
    if (this.closed) return;
    this.closed = true;
    this.closedReason = reason;
    for (const pending of [
      ...this.onTheWay.splice(0),
      ...this.pending.splice(0),
    ]) {
      if (CANVAS_PROFILER_BUILD && pending.timing)
        reportTiming(pending, 'closed', this.diagnostics, this.pending.length);
      pending.reject(reason);
    }
  }

  private observeAdmission(
    command: string,
    replaced: boolean,
    hasCamera: boolean,
    replacedCamera: boolean,
  ): void {
    try {
      this.diagnostics?.onAdmission?.({
        command,
        depth: this.pending.length + this.onTheWay.length,
        replaced,
        hasCamera,
        replacedCamera,
      });
    } catch {
      // An observer cannot interrupt a queued command.
    }
  }

  private drain(): void {
    while (
      this.pending.length > 0 &&
      (this.onTheWay.length === 0 ||
        this.overlap?.mayFollow(this.pending[0]!, this.onTheWay))
    )
      this.dispatch(this.pending.shift()!);
  }

  private dispatch(next: PendingInvoke): void {
    this.onTheWay.push(next);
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
    if (CANVAS_PROFILER_BUILD && next.timing !== undefined) {
      reportTiming(next, 'dispatch', this.diagnostics, this.pending.length);
    }
    const request =
      next.args === undefined
        ? this.invokeHost(next.command)
        : this.invokeHost(next.command, next.args);
    const settlement =
      CANVAS_PROFILER_BUILD && next.timing !== undefined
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
      const index = this.onTheWay.indexOf(next);
      if (index !== -1) this.onTheWay.splice(index, 1);
      this.drain();
    });
  }
}
