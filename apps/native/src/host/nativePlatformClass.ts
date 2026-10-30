import { invoke } from '@tauri-apps/api/core';
import { trackWindowControlsVisibility } from './windowControlsVisibility';

/** Root classes the native shell can stamp, one per `host_platform` value. */
const PLATFORM_CLASS: Record<string, string | undefined> = {
  macos: 'native-macos',
};

/** Platforms whose window draws its own controls into the titlebar. */
const HAS_WINDOW_CONTROLS: Record<string, boolean | undefined> = {
  macos: true,
};

/**
 * Stamps the OS-specific root class the native chrome styles hang off (today:
 * `.native-macos`, which turns on the titlebar inset + window drag strip), and
 * on a platform with window controls follows whether they are on screen.
 *
 * The OS comes from the Rust `host_platform` command — compile-time `cfg`, the
 * only authority. The frontend must not sniff `navigator.platform` / the user
 * agent: iPadOS reports itself as a Mac in desktop mode, which would give an
 * iPad macOS titlebar chrome it has no traffic lights for.
 */
export function applyNativePlatformClass(document: Document): () => void {
  let applied: string | undefined;
  let stopTracking: (() => void) | undefined;
  let disposed = false;

  void invoke<string>('host_platform')
    .then((platform) => {
      if (disposed) return;
      if (HAS_WINDOW_CONTROLS[platform])
        stopTracking = trackWindowControlsVisibility(document);
      const className = PLATFORM_CLASS[platform];
      if (!className) return;
      applied = className;
      document.documentElement.classList.add(className);
    })
    .catch(() => {
      // No shell to ask (browser dev server / command unavailable) — stay on
      // the platform-neutral styling rather than guessing.
    });

  return () => {
    disposed = true;
    stopTracking?.();
    if (applied) document.documentElement.classList.remove(applied);
  };
}
