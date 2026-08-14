export type NativeInvoke = (command: string, args?: unknown) => Promise<unknown>;

interface PendingInvoke {
  command: string;
  args: unknown;
  key: string | null;
  promise: Promise<unknown>;
  resolve(value: unknown): void;
  reject(reason: unknown): void;
}

export class NativeInvokeQueue {
  private readonly invokeHost: NativeInvoke;
  private readonly keyFor: (command: string) => string | null;
  private readonly pending: PendingInvoke[] = [];
  private active: PendingInvoke | null = null;
  private running = false;
  private closed = false;
  private closedReason: unknown = undefined;

  constructor(
    invokeHost: NativeInvoke,
    keyFor: (command: string) => string | null,
  ) {
    this.invokeHost = invokeHost;
    this.keyFor = keyFor;
  }

  invoke(command: string, args?: unknown, explicitKey?: string | null): Promise<unknown> {
    if (this.closed) return Promise.reject(this.closedReason);
    const key = explicitKey === undefined ? this.keyFor(command) : explicitKey;
    if (key !== null) {
      for (let index = this.pending.length - 1; index >= 0; index--) {
        const queued = this.pending[index]!;
        if (queued.key === key) {
          queued.args = args;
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
    this.pending.push({ command, args, key, promise, resolve, reject });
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
