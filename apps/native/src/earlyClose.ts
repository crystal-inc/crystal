import { listen } from '@tauri-apps/api/event';

// Subscribe before evaluation of the editor. Only the normal close barrier arms the owner.
// A pending close is still obtained from local_close_arm after the subscriber takes over.
type Receive = (message: unknown) => void;
export function prepareCloseListener(
  subscribe: (receive: Receive) => Promise<() => void>,
) {
  let receiver: Receive | undefined;
  let early: Promise<() => void> | undefined = subscribe((value) =>
    receiver?.(value),
  );
  // Browser preview does not have the plugin. Preserve the rejection for the owner.
  void early.catch(() => {});
  return async (next: Receive) => {
    const current = early;
    if (!current) return subscribe(next);
    early = undefined;
    receiver = next;
    try {
      const stop = await current;
      return () => {
        receiver = undefined;
        stop();
      };
    } catch (error) {
      receiver = undefined;
      throw error;
    }
  };
}

export const takeCloseListener = prepareCloseListener(async (receive) =>
  listen('crystal:close-requested', (event) => receive(event.payload)),
);
