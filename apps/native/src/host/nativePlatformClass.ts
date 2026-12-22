import { isDesktopPlatform } from '@repo/api-contracts';
import { invoke } from '@tauri-apps/api/core';
import { trackWindowControlsVisibility } from './windowControlsVisibility';

export function readNativePlatform(): Promise<string> {
  return invoke<string>('host_platform');
}

export { isDesktopPlatform };

/**
 * Stamps the desktop OS class on the document root. On macOS, also tracks the
 * visibility of the titlebar controls for the inset and window drag strip.
 *
 * The OS comes from the Rust `host_platform` command: compile-time `cfg`, the
 * only authority. The frontend must not sniff `navigator.platform` / the user
 * agent: iPadOS reports itself as a Mac in desktop mode, which would give an
 * iPad macOS titlebar chrome it has no traffic lights for.
 */
export function applyNativePlatformClass(
  document: Document,
  knownPlatform?: string,
): () => void {
  let applied: string | undefined;
  let stopTracking: (() => void) | undefined;
  let disposed = false;

  const platformResult =
    knownPlatform === undefined
      ? readNativePlatform()
      : Promise.resolve(knownPlatform);
  void platformResult
    .then((platform) => {
      if (disposed) return;
      if (!isDesktopPlatform(platform)) return;
      if (platform === 'macos')
        stopTracking = trackWindowControlsVisibility(document);
      applied = `native-${platform}`;
      document.documentElement.classList.add(applied);
    })
    .catch(() => {
      // No shell to ask (browser dev server / command unavailable): stay on
      // the platform-neutral styling rather than guessing.
    });

  return () => {
    disposed = true;
    stopTracking?.();
    if (applied) document.documentElement.classList.remove(applied);
  };
}
