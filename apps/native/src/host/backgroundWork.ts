import type { ClientHost } from '@repo/product/platform';

/**
 * Holds in the shell (`background_work.rs`), each under an id of this page. The shell drops
 * them all when the page reloads or dies.
 */
export function createNativeBackgroundWork(
  invoke: (command: string, args: { id: number }) => Promise<unknown>,
): NonNullable<ClientHost['holdBackgroundWork']> {
  let lastId = 0;
  return () => {
    const id = ++lastId;
    // Without the hold the work is only slower, so a refusal is not the caller's.
    const held = invoke('hold_background_work', { id }).catch(() => undefined);
    return () => {
      void held
        .then(() => invoke('release_background_work', { id }))
        .catch(() => undefined);
    };
  };
}
