import type { ClientHost } from '@repo/product/platform';
import { devTrace } from '@repo/shared';

/**
 * Holds in the shell (`background_work.rs`), each under an id of this page. The shell drops
 * them all when the page reloads or dies.
 */
export function createNativeBackgroundWork(
  invoke: (command: string, args: { id: number }) => Promise<unknown>,
): NonNullable<ClientHost['holdBackgroundWork']> {
  let lastId = 0;
  // Without the hold the work is only slower, so a refusal is not the caller's: it goes to the trace.
  const send = (command: string, id: number) =>
    invoke(command, { id }).catch((error: unknown) =>
      devTrace('design-agent.background-work-refused', () => ({
        command,
        reason: String(error),
      })),
    );
  return () => {
    const id = ++lastId;
    const held = send('hold_background_work', id);
    return () => {
      void held.then(() => send('release_background_work', id));
    };
  };
}
