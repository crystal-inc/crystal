import { readHostPlatform, type HostPlatform } from './hostPlatform';

/** Root classes the native shell can stamp, one per platform. */
const PLATFORM_CLASS: Partial<Record<HostPlatform, string>> = {
  macos: 'native-macos',
};

/**
 * Stamps the OS-specific root class the native chrome styles hang off (today:
 * `.native-macos`, which turns on the titlebar inset + window drag strip).
 *
 * The OS comes from the shell, through `readHostPlatform` — compile-time `cfg`
 * in Rust, the only authority. The frontend must not sniff `navigator.platform`
 * / the user agent: iPadOS reports itself as a Mac in desktop mode, which would
 * give an iPad macOS titlebar chrome it has no traffic lights for.
 */
export function applyNativePlatformClass(document: Document): () => void {
  let applied: string | undefined;
  let disposed = false;

  // `readHostPlatform` already answers `'other'` when there is no shell to ask
  // (a browser dev server), which stays on the platform-neutral styling rather
  // than guessing.
  void readHostPlatform().then((platform) => {
    const className = PLATFORM_CLASS[platform];
    if (disposed || className === undefined) return;
    applied = className;
    document.documentElement.classList.add(className);
  });

  return () => {
    disposed = true;
    if (applied) document.documentElement.classList.remove(applied);
  };
}
