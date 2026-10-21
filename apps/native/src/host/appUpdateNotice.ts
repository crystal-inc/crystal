import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { notify, type ToastHandle } from '@repo/ui-kit/feedback/notify';

/** The app owns installation; the webview only presents its completed update. */
export async function subscribeAppUpdateNotice(): Promise<() => void> {
  let shownVersion: string | null = null;
  let notice: ToastHandle | undefined;
  let restarting = false;
  const restart = (): false => {
    if (!restarting) {
      restarting = true;
      void invoke('app_update_restart')
        .catch((error: unknown) => {
          console.warn('[crystal-native] restart unavailable', error);
          notify('Couldn’t restart. Close and reopen the app to update.', {
            severity: 'error',
          });
        })
        .finally(() => {
          restarting = false;
        });
    }
    return false;
  };
  const show = (version: string | null): void => {
    if (version === null || version === shownVersion) return;
    shownVersion = version;
    notice?.dismiss();
    notice = notify('Update ready. Restart the app to use the new version.', {
      durationMs: 0,
      placement: 'bottom-right',
      dismissible: true,
      button: { text: 'Restart now', variant: 'primary', action: restart },
    });
  };
  const unlisten = await listen<string>(
    'crystal://app-update-ready',
    ({ payload }) => show(payload),
  );
  try {
    show(await invoke<string | null>('app_update_ready'));
  } catch (error) {
    unlisten();
    notice?.dismiss();
    throw error;
  }
  return () => {
    unlisten();
    notice?.dismiss();
  };
}
