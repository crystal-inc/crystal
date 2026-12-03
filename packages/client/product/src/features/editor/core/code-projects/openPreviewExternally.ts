import { devTrace } from '@repo/shared';
import type { CodeProjectPreview } from './codeProjectPreviews';

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * Neither the in-app preview nor the helper bounds a start; a tab shows its
 * progress instead. With no tab, stop waiting after a first dependency install
 * plus a dev server boot could reasonably take.
 */
export const EXTERNAL_PREVIEW_START_TIMEOUT_MS = 5 * 60_000;

/** One pending external opening per preview entry; a second request joins it. */
const pending = new WeakSet<CodeProjectPreview>();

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

type ExternalOpenFailure =
  | 'start-failed'
  | 'start-timeout'
  | 'not-loopback'
  | 'opener-rejected';

function traceFailure(
  preview: CodeProjectPreview | null,
  reason: ExternalOpenFailure,
  error: unknown,
) {
  devTrace('code-project.external-open.failed', () => ({
    projectId: preview?.ref.id ?? null,
    workspaceId: preview?.ref.workspaceId ?? null,
    reason,
    error: (error instanceof Error ? error.message : String(error ?? '')).slice(
      0,
      500,
    ),
  }));
}

/** Opens a loopback preview address in the system browser; anything else is refused. */
export function openLoopbackPreview(
  address: string,
  openExternal: (url: string) => Promise<void>,
  preview: CodeProjectPreview | null = null,
): boolean {
  const url = loopbackPreviewUrl(address);
  if (!url) {
    traceFailure(preview, 'not-loopback', address);
    return false;
  }
  openExternal(url).catch((error: unknown) =>
    traceFailure(preview, 'opener-rejected', error),
  );
  return true;
}

/**
 * Holds the preview until the attempt it observes next settles, then hands a
 * ready loopback address to the system browser. Earlier observations are ignored.
 */
export function openPreviewExternally(
  preview: CodeProjectPreview,
  openExternal: (url: string) => Promise<void>,
): void {
  if (pending.has(preview)) return;
  pending.add(preview);
  const previous = preview.getSnapshot().runtime;
  const release = preview.acquire();
  const settle = () => {
    pending.delete(preview);
    clearTimeout(timer);
    stop();
    release();
  };
  const timer = setTimeout(() => {
    settle();
    traceFailure(preview, 'start-timeout', preview.getSnapshot().runtime.step);
  }, EXTERNAL_PREVIEW_START_TIMEOUT_MS);
  const stop = preview.subscribe(() => {
    const { runtime } = preview.getSnapshot();
    if (!pending.has(preview) || runtime === previous) return;
    if (runtime.phase === 'ready' && runtime.url) {
      settle();
      openLoopbackPreview(runtime.url, openExternal, preview);
    } else if (runtime.phase === 'failed' || runtime.phase === 'stopped') {
      settle();
      if (runtime.phase === 'failed')
        traceFailure(preview, 'start-failed', runtime.error);
    }
  });
}
