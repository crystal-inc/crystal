import { devTrace } from '@repo/shared';
import type { CodeProjectPreview } from './codeProjectPreviews';

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * Neither the in-app preview nor the helper bounds a start; a tab shows its
 * progress instead. With no tab, stop waiting after a first dependency install
 * plus a dev server boot could reasonably take.
 */
export const EXTERNAL_PREVIEW_START_TIMEOUT_MS = 5 * 60_000;

type ExternalOpenFailure =
  | 'start-failed'
  | 'start-timeout'
  | 'not-loopback'
  | 'opener-rejected';

export type ExternalPreviewOutcome =
  | { readonly ok: true; readonly url: string }
  | {
      readonly ok: false;
      /** `unavailable`: the account's previews were disposed; nothing to report. */
      readonly reason: ExternalOpenFailure | 'stopped' | 'unavailable';
    };

/**
 * One pending external opening per preview entry; a second request joins it.
 * `waiters` counts the callers still interested; the opening is stopped once
 * every one of them has withdrawn.
 */
interface PendingOpening {
  readonly outcome: Promise<ExternalPreviewOutcome>;
  waiters: number;
  readonly stop: () => void;
}
const pending = new WeakMap<CodeProjectPreview, PendingOpening>();

const STOPPED: ExternalPreviewOutcome = { ok: false, reason: 'stopped' };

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

function fail(
  preview: CodeProjectPreview | null,
  reason: ExternalOpenFailure,
  error: unknown,
): ExternalPreviewOutcome {
  devTrace('code-project.external-open.failed', () => ({
    projectId: preview?.ref.id ?? null,
    workspaceId: preview?.ref.workspaceId ?? null,
    reason,
    error: (error instanceof Error ? error.message : String(error ?? '')).slice(
      0,
      500,
    ),
  }));
  return { ok: false, reason };
}

/**
 * Opens a loopback preview address in the system browser. Anything else is
 * refused at once (`null`); the opening itself resolves to its outcome and never rejects.
 */
export function openLoopbackPreview(
  address: string,
  openExternal: (url: string) => Promise<void>,
  preview: CodeProjectPreview | null = null,
): Promise<ExternalPreviewOutcome> | null {
  const url = loopbackPreviewUrl(address);
  if (!url) {
    fail(preview, 'not-loopback', address);
    return null;
  }
  return openExternal(url).then(
    (): ExternalPreviewOutcome => ({ ok: true, url }),
    (error: unknown) => fail(preview, 'opener-rejected', error),
  );
}

/**
 * Holds the preview until the attempt it observes next settles, then hands a
 * ready loopback address to the system browser. Earlier observations are ignored.
 * Resolves to what happened; never rejects.
 *
 * `signal` withdraws this caller: its promise resolves `stopped` at once, and
 * once every caller of a shared opening has withdrawn the opening stops,
 * releasing the preview, so nothing opens after the request was cancelled.
 * A caller without a signal stays until the opening settles.
 */
export function openPreviewExternally(
  preview: CodeProjectPreview,
  openExternal: (url: string) => Promise<void>,
  signal?: AbortSignal,
): Promise<ExternalPreviewOutcome> {
  if (signal?.aborted) return Promise.resolve(STOPPED);
  const opening = pending.get(preview) ?? start(preview, openExternal);
  if (!opening) return Promise.resolve({ ok: false, reason: 'unavailable' });
  opening.waiters += 1;
  if (!signal) return opening.outcome;
  return new Promise<ExternalPreviewOutcome>((resolve) => {
    const withdraw = () => {
      resolve(STOPPED);
      opening.waiters -= 1;
      if (opening.waiters === 0) opening.stop();
    };
    signal.addEventListener('abort', withdraw, { once: true });
    opening.outcome.then((result) => {
      signal.removeEventListener('abort', withdraw);
      resolve(result);
    });
  });
}

function start(
  preview: CodeProjectPreview,
  openExternal: (url: string) => Promise<void>,
): PendingOpening | null {
  let release: () => void;
  try {
    release = preview.acquire();
  } catch {
    return null;
  }
  const previous = preview.getSnapshot().runtime;
  let stop!: () => void;
  const outcome = new Promise<ExternalPreviewOutcome>((resolve) => {
    let settled = false;
    const settle = (
      result: ExternalPreviewOutcome | Promise<ExternalPreviewOutcome>,
    ) => {
      if (settled) return;
      settled = true;
      pending.delete(preview);
      clearTimeout(timer);
      preview.signal.removeEventListener('abort', dispose);
      unsubscribe();
      release();
      resolve(result);
    };
    stop = () => settle(STOPPED);
    const dispose = () => settle({ ok: false, reason: 'unavailable' });
    const timer = setTimeout(
      () =>
        settle(
          fail(preview, 'start-timeout', preview.getSnapshot().runtime.step),
        ),
      EXTERNAL_PREVIEW_START_TIMEOUT_MS,
    );
    const unsubscribe = preview.subscribe(() => {
      const { runtime } = preview.getSnapshot();
      if (runtime === previous) return;
      if (runtime.phase === 'ready' && runtime.url)
        settle(
          openLoopbackPreview(runtime.url, openExternal, preview) ??
            ({ ok: false, reason: 'not-loopback' } as const),
        );
      else if (runtime.phase === 'failed')
        settle(fail(preview, 'start-failed', runtime.error));
      else if (runtime.phase === 'stopped') settle(STOPPED);
    });
    preview.signal.addEventListener('abort', dispose, { once: true });
  });
  const opening: PendingOpening = { outcome, waiters: 0, stop };
  pending.set(preview, opening);
  return opening;
}
