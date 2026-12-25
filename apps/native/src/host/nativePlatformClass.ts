import { isDesktopPlatform } from '@repo/api-contracts';
import { invoke } from '@tauri-apps/api/core';
import {
  releaseWindowControlsReserve,
  trackWindowControlsVisibility,
} from './windowControlsVisibility';

export function readNativePlatform(): Promise<string> {
  return invoke<string>('host_platform');
}

export { isDesktopPlatform };

/**
 * Stamps the desktop OS class on the document root, and keeps the titlebar's
 * reserve for the window's controls only where they stand in it: on macOS, while
 * they are on screen.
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
  let releaseControls: (() => void) | undefined;
  let disposed = false;

  const platformResult =
    knownPlatform === undefined
      ? readNativePlatform()
      : Promise.resolve(knownPlatform);
  void platformResult
    .then((platform) => {
      if (disposed) return;
      if (!isDesktopPlatform(platform)) return;
      releaseControls =
        platform === 'macos'
          ? trackWindowControlsVisibility(document)
          : releaseWindowControlsReserve(document);
      applied = `native-${platform}`;
      document.documentElement.classList.add(applied);
    })
    .catch(() => {
      // No shell to ask (browser dev server / command unavailable): stay on
      // the platform-neutral styling rather than guessing.
    });

  return () => {
    disposed = true;
    releaseControls?.();
    if (applied) document.documentElement.classList.remove(applied);
  };
}
