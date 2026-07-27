import { invoke } from '@tauri-apps/api/core';

/** Root classes the native shell can stamp, one per `host_platform` value. */
const PLATFORM_CLASS: Record<string, string | undefined> = {
  macos: 'native-macos',
};

/**
 * Stamps the OS-specific root class the native chrome styles hang off (today:
 * `.native-macos`, which turns on the titlebar inset + window drag strip).
 *
 * The OS comes from the Rust `host_platform` command — compile-time `cfg`, the
 * only authority. The frontend must not sniff `navigator.platform` / the user
 * agent: iPadOS reports itself as a Mac in desktop mode, which would give an
 * iPad macOS titlebar chrome it has no traffic lights for.
 */
export function applyNativePlatformClass(document: Document): () => void {
  let applied: string | undefined;
  let disposed = false;

  void invoke<string>('host_platform')
    .then((platform) => {
      const className = PLATFORM_CLASS[platform];
      if (disposed || !className) return;
      applied = className;
      document.documentElement.classList.add(className);
    })
    .catch(() => {
      // No shell to ask (browser dev server / command unavailable) — stay on
      // the platform-neutral styling rather than guessing.
    });

  return () => {
    disposed = true;
    if (applied) document.documentElement.classList.remove(applied);
  };
}
