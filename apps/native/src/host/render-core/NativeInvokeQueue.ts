export type NativeInvoke = (command: string, args?: unknown) => Promise<unknown>;

interface PendingInvoke {
  command: string;
  args: unknown;
  key: string | null;
  promise: Promise<unknown>;
  resolve(value: unknown): void;
  reject(reason: unknown): void;
  causalMetadata: NativeInvokeCausalMetadata | undefined;
  superseded: NativeInvokeCausalMetadata[];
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

export class NativeInvokeQueue {
  private readonly invokeHost: NativeInvoke;
  private readonly keyFor: (command: string) => string | null;
  private readonly pending: PendingInvoke[] = [];
  private active: PendingInvoke | null = null;
  private running = false;
  private closed = false;
  private closedReason: unknown = undefined;
  private readonly onCoalesced: NativeInvokeCoalescedObserver | undefined;

  constructor(
    invokeHost: NativeInvoke,
    keyFor: (command: string) => string | null,
    onCoalesced?: NativeInvokeCoalescedObserver,
  ) {
    this.invokeHost = invokeHost;
    this.keyFor = keyFor;
    this.onCoalesced = onCoalesced;
  }

  invoke(
    command: string,
    args?: unknown,
    explicitKey?: string | null,
    causalMetadata?: NativeInvokeCausalMetadata,
  ): Promise<unknown> {
    if (this.closed) return Promise.reject(this.closedReason);
    const key = explicitKey === undefined ? this.keyFor(command) : explicitKey;
    if (key !== null) {
      for (let index = this.pending.length - 1; index >= 0; index--) {
        const queued = this.pending[index]!;
        if (queued.key === key) {
          if (queued.causalMetadata !== undefined) {
            if (queued.superseded.length < MAX_SUPERSEDED_SAMPLE) {
              queued.superseded.push(queued.causalMetadata);
            }
            queued.supersededTotal = Math.min(
              Number.MAX_SAFE_INTEGER,
              queued.supersededTotal + 1,
            );
            queued.supersededDigest = appendDigest(
              queued.supersededDigest,
              queued.causalMetadata,
            );
          }
          queued.args = args;
          queued.causalMetadata = causalMetadata;
          return queued.promise;
        }
        if (queued.key === null) break;
      }
    }

    let resolve!: (value: unknown) => void;
    let reject!: (reason: unknown) => void;
    const promise = new Promise<unknown>((resolvePromise, rejectPromise) => {
      resolve = resolvePromise;
      reject = rejectPromise;
    });
    this.pending.push({
      command,
      args,
      key,
      promise,
      resolve,
      reject,
      causalMetadata,
      superseded: [],
      supersededTotal: 0,
      supersededDigest: DIGEST_SEED,
    });
    this.drain();
    return promise;
  }

  close(reason: unknown): void {
    if (this.closed) return;
    this.closed = true;
    this.closedReason = reason;
    const active = this.active;
    this.active = null;
    active?.reject(reason);
    for (const pending of this.pending.splice(0)) pending.reject(reason);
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
    if (
      next.key !== null &&
      next.causalMetadata !== undefined &&
      next.supersededTotal > 0
    ) {
      try {
        this.onCoalesced?.({
          key: next.key,
          surviving: next.causalMetadata,
          superseded: next.superseded,
          supersededTotal: next.supersededTotal,
          supersededDigest: next.supersededDigest,
        });
      } catch {
        // Development instrumentation must never alter queue dispatch.
      }
    }
    const request = next.args === undefined
      ? this.invokeHost(next.command)
      : this.invokeHost(next.command, next.args);
    request.then(next.resolve, next.reject).finally(() => {
      if (this.active === next) this.active = null;
      this.running = false;
      this.drain();
    });
  }
}
