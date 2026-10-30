import type { CloseBarrierHandlers } from '@repo/product/platform';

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
export async function registerLocalCloseBarrier(
  ports: Ports,
  { beforeClose, drain, failed }: CloseBarrierHandlers,
): Promise<() => void> {
  let owner: string | undefined,
    disposed = false,
    running: Promise<void> | undefined;
  const receive = (value: unknown) => {
    const intent = request(value);
    if (!intent || intent.owner !== owner || disposed || running) return;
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
