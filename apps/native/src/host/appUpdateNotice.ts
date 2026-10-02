import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { notify, type ToastHandle } from '@repo/ui-kit/feedback/notify';

/** The app owns installation; the webview only presents its completed update. */
export async function subscribeAppUpdateNotice(): Promise<() => void> {
  let shownVersion: string | null = null;
  let notice: ToastHandle | undefined;
  const show = (version: string | null): void => {
    if (version === null || version === shownVersion) return;
    shownVersion = version;
    notice?.dismiss();
    notice = notify(
      `Crystal ${version} is ready. Quit and reopen the app to use the new version.`,
      { durationMs: 0 },
    );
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
