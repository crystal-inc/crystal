import type { CloseBarrierHandlers } from '@repo/product/platform';

/** One host owns both the close listener and its local library. */
export interface CloseProgress {
  report?: () => void;
}
interface Ports {
  invoke(command: string, input?: Record<string, unknown>): Promise<unknown>;
  listen(listener: (payload: unknown) => void): Promise<() => void>;
}
function request(value: unknown): { owner: string; ticket: string } | null {
  if (
    typeof value !== 'object' ||
    value === null ||
    !('owner' in value) ||
    typeof value.owner !== 'string' ||
    !('ticket' in value) ||
    typeof value.ticket !== 'string'
  )
    return null;
  return { owner: value.owner, ticket: value.ticket };
}
export function createLocalCloseProtection() {
  const progress: CloseProgress = {};
  return {
    onWrite: () => progress.report?.(),
    registerLocalCloseBarrier: (ports: Ports, handlers: CloseBarrierHandlers) =>
      registerLocalCloseBarrier(ports, handlers, progress),
  };
}

export async function registerLocalCloseBarrier(
  ports: Ports,
  { beforeClose, drain, failed }: CloseBarrierHandlers,
  progress: CloseProgress = {},
): Promise<() => void> {
  let owner: string | undefined,
    disposed = false,
    running: Promise<void> | undefined;
  // Native arm takes ownership before its IPC reply reaches this page. A
  // quit in that gap has a live ticket, but is too late for the pending
  // snapshot in the reply. Match those deliveries once we know our owner.
  const arming: { owner: string; ticket: string }[] = [];
  const receive = (value: unknown) => {
    const intent = request(value);
    if (!intent || disposed || running) return;
    if (owner === undefined) {
      arming.push(intent);
      return;
    }
    if (intent.owner !== owner) return;
    // Acknowledge before tearing down React. Extend the deadline for real
    // writes only: a timer would keep firing even if drain() never settled.
    const report = () => {
      void ports.invoke('local_close_progress', intent).catch(() => {});
    };
    progress.report = report;
    report();
    running = Promise.resolve()
      .then(() => {
        beforeClose();
        return drain();
      })
      .then(async () => {
        if (!disposed) await ports.invoke('local_close_complete', intent);
      })
      .catch(async (error) => {
        if (!disposed) {
          failed?.(error);
          await ports.invoke('local_close_cancel', intent).catch(() => {});
        }
      })
      .finally(() => {
        if (progress.report === report) delete progress.report;
        running = undefined;
      });
  };
  const stop = await ports.listen(receive);
  try {
    const armed = await ports.invoke('local_close_arm');
    if (
      typeof armed !== 'object' ||
      armed === null ||
      !('owner' in armed) ||
      typeof armed.owner !== 'string'
    )
      throw Error('Could not protect local files during shutdown');
    owner = armed.owner;
    if ('pending' in armed && armed.pending) receive(armed.pending);
    for (const intent of arming) receive(intent);
    arming.length = 0;
  } catch (error) {
    stop();
    throw error;
  }
  return () => {
    if (disposed) return;
    disposed = true;
    stop();
    void Promise.resolve(running)
      .then(drain)
      .then(() => ports.invoke('local_close_disarm', { owner }))
      .catch(() => {});
  };
}
