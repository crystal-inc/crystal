import { useSyncExternalStore } from 'react';

const subscribe = () => () => {};

/** False in the server's HTML, before the page's handlers are attached. */
export function useHydrated(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
}
