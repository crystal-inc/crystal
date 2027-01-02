import { invoke } from './invokeCommand';
import { listen } from '@tauri-apps/api/event';
import type {
  AppUpdatePreferences,
  AppUpdatesHost,
} from '@repo/product/platform';

/** Listen first so a change cannot fall between reading state and subscribing.
 * A late snapshot must never bring back an update already withdrawn by an event. */
async function subscribe<T>(
  event: string,
  command: string,
  listener: (value: T) => void,
): Promise<() => void> {
  let receivedEvent = false;
  const unlisten = await listen<T>(event, ({ payload }) => {
    receivedEvent = true;
    listener(payload);
  });
  try {
    const current = await invoke<T | null>(command);
    if (!receivedEvent && current !== null) listener(current);
    return unlisten;
  } catch (error) {
    // A live event already supplied the initial state. Keep its stream so
    // later withdrawals still reach the UI even if the snapshot failed.
    if (receivedEvent) return unlisten;
    unlisten();
    throw error;
  }
}

export function createAppUpdatesHost(): AppUpdatesHost {
  return {
    subscribeReady: (listener) =>
      subscribe('crystal://app-update-ready', 'app_update_ready', listener),
    subscribePreferences: (listener) =>
      subscribe(
        'crystal://app-update-preferences',
        'app_update_preferences',
        listener,
      ),
    setChannel: (channel) =>
      invoke<AppUpdatePreferences>('app_update_set_channel', { channel }),
    async restart() {
      await invoke('app_update_restart');
    },
  };
}
