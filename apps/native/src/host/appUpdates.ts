import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import type { AppUpdatesHost } from '@repo/product/platform';

/**
 * The shell installs updates itself; the webview only learns that one is
 * ready and asks to restart into it. Presenting it is the product's.
 */
export function createAppUpdatesHost(): AppUpdatesHost {
  return {
    async subscribeReady(listener) {
      const unlisten = await listen<string>(
        'crystal://app-update-ready',
        ({ payload }) => listener(payload),
      );
      try {
        // One that completed before the listener was attached.
        const ready = await invoke<string | null>('app_update_ready');
        if (ready !== null) listener(ready);
      } catch (error) {
        unlisten();
        throw error;
      }
      return unlisten;
    },
    async restart() {
      await invoke('app_update_restart');
    },
  };
}
