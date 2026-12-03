import type { CodeProjectPreview } from './codeProjectPreviews';

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/** A preview address another app may open: http(s) on this machine, without credentials. */
export function loopbackPreviewUrl(value: string): string | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  return (url.protocol === 'http:' || url.protocol === 'https:') &&
    LOOPBACK_HOSTS.has(url.hostname) &&
    !url.username &&
    !url.password
    ? url.href
    : null;
}

/**
 * Holds the preview until the attempt it observes next settles, then hands a
 * ready loopback address to the system browser. Earlier observations are ignored.
 */
export function openPreviewExternally(
  preview: CodeProjectPreview,
  openExternal: (url: string) => Promise<void>,
): void {
  const previous = preview.getSnapshot().runtime;
  const release = preview.acquire();
  let settled = false;
  const stop = preview.subscribe(() => {
    const { runtime } = preview.getSnapshot();
    if (settled || runtime === previous) return;
    if (runtime.phase === 'ready' && runtime.url) {
      settled = true;
      stop();
      release();
      const url = loopbackPreviewUrl(runtime.url);
      if (url) openExternal(url).catch(() => undefined);
    } else if (runtime.phase === 'failed' || runtime.phase === 'stopped') {
      settled = true;
      stop();
      release();
    }
  });
}
